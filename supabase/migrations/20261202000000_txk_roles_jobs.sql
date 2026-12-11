-- ════════════════════════════════════════════════════════════════════════════
-- v1.1 (3-qism) — Lavozimlar va "ta'mirlash → topshirish → yopish" jarayoni.
--
--   • Elektromontyor / elektromexanik: rejadagi sonidan KIP SMB relesini
--     ta'mirlaydi va aniq pravaplombirga topshiradi (status 'repaired').
--   • Pravaplombir: topshirilgan releni tekshiradi, ma'lumotini tahrirlaydi,
--     QR chiqaradi va YOPADI (status 'closed'). O'z rejasidagi relelarni
--     ta'mirsiz o'zi tekshirib o'zi yopadi.
--   • Yopilgan zahoti (nosoz bo'lmasa) relening oxirgi/keyingi tekshirish sanasi
--     va "kim tekshirgan" (note: ta'mirlovchi, pravaplombir) yangilanadi.
--     Admin alohida tasdiqlamaydi — reja bajarilishini kuzatadi.
--
-- Diqqat: 2-qismdagi txk_checks jadvali (sinov tekshiruvlari) o'chiriladi.
-- Rejalar va ishchilarga berilgan sonlar saqlanadi.
-- ════════════════════════════════════════════════════════════════════════════

-- ── Ishchi lavozimi ─────────────────────────────────────────────────────────
alter table public.mexaniklar add column if not exists lavozim text;
alter table public.mexaniklar drop constraint if exists mexaniklar_lavozim_check;
alter table public.mexaniklar add constraint mexaniklar_lavozim_check
  check (lavozim is null or lavozim in ('elektromontyor', 'elektromexanik', 'pravaplombir'));

-- Lavozimi kiritilmagan ishchi pravaplombir kabi ishlaydi (o'zi tekshirib o'zi yopadi)
create or replace function public.txk_is_plombir(p_lavozim text) returns boolean
language sql immutable as $$ select coalesce(p_lavozim, 'pravaplombir') = 'pravaplombir' $$;

-- ── Eski (admin qabul qiladigan) model ──────────────────────────────────────
drop function if exists public.txk_review_check(bigint, boolean, text);
drop function if exists public.txk_worker_check(uuid, text, bigint, bigint, text, text, text, timestamptz);
drop table if exists public.txk_checks cascade;

-- ── Ish (bitta rele, bitta plan) ────────────────────────────────────────────
create table if not exists public.txk_jobs (
  id               bigint generated always as identity primary key,
  plan_id          bigint not null references public.txk_plans(id) on delete cascade,
  relay_id         bigint not null references public.relays(id) on delete cascade,
  relay_type       text   not null,
  repairer_id      text references public.mexaniklar(id) on delete set null,  -- null = pravaplombirning o'z relesi
  repaired_at      timestamptz,
  repair_comment   text,
  plombir_id       text references public.mexaniklar(id) on delete set null,
  status           text not null check (status in ('repaired', 'closed')),
  result           text check (result is null or result in ('ok', 'faulty', 'adjusted')),
  measured         text,
  comment          text,
  closed_at        timestamptz,
  client_id        text unique,   -- yaratgan amal (offline takrorlanmasligi uchun)
  close_client_id  text unique,   -- yopish amali
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (plan_id, relay_id)
);
create index if not exists txk_jobs_repairer_idx on public.txk_jobs (repairer_id, plan_id);
create index if not exists txk_jobs_plombir_idx  on public.txk_jobs (plombir_id, status);

alter table public.txk_jobs enable row level security;
drop policy if exists txk_jobs_admin_read on public.txk_jobs;
create policy txk_jobs_admin_read on public.txk_jobs for select to authenticated using (true);

-- Admin reja oynasida turdan ishchiga son berganda: ishchining kvotasi qanchasi
-- bajarilganini hisoblash uchun ishlatiladi (ta'mirlovchi uchun ta'mirlagani,
-- pravaplombir uchun o'zi yopgan o'z relelari).

-- ── Ishchi ma'lumotlari ─────────────────────────────────────────────────────
create or replace function public.txk_worker_data(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_lav text; v_result jsonb;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  select lavozim into v_lav from mexaniklar where id = v_mex;

  with q as (
    select q.*, p.year, p.month
      from txk_quotas q join txk_plans p on p.id = q.plan_id
     where q.mexanik_id = v_mex and p.status = 'approved'
  ), my_jobs as (
    select j.*, r.num as relay_num, r.name as relay_name, r.stativ as relay_stativ,
           r.last_check, r.next_check,
           (select name from mexaniklar m where m.id = j.repairer_id) as repairer_name,
           (select name from mexaniklar m where m.id = j.plombir_id)  as plombir_name
      from txk_jobs j join relays r on r.id = j.relay_id
     where (j.repairer_id = v_mex or j.plombir_id = v_mex)
       and (j.status = 'repaired' or j.plan_id in (select plan_id from q) or j.updated_at > now() - interval '60 days')
  ), kip as (
    select r.id, r.num, r.name, r.stativ, r.last_check, r.next_check, txk_norm_type(r.name) as relay_type
      from relays r join stations s on s.id = r.station_id
     where txk_is_kip_station(s.id, s.name)
  )
  select jsonb_build_object(
    'lavozim', v_lav,
    'quotas', coalesce((select jsonb_agg(to_jsonb(q) order by q.due_date nulls last, q.relay_type) from q), '[]'::jsonb),
    'jobs',   coalesce((select jsonb_agg(to_jsonb(j) order by coalesce(j.closed_at, j.repaired_at, j.created_at) desc) from my_jobs j), '[]'::jsonb),
    'plombirs', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.name)
                            from mexaniklar m where m.lavozim = 'pravaplombir' and m.id <> v_mex), '[]'::jsonb),
    'kip_relays', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id, 'num', k.num, 'name', k.name, 'stativ', k.stativ, 'last_check', k.last_check,
        'next_check', k.next_check, 'relay_type', k.relay_type,
        'taken_plans', (select jsonb_agg(distinct j.plan_id) from txk_jobs j
                         where j.relay_id = k.id and j.plan_id in (select plan_id from q))
      ) order by k.relay_type, k.num)
      from kip k where k.relay_type in (select relay_type from q)
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- Ichki: KIP relesi va ishchi kvotasini tekshirish. Xato kodi yoki null qaytaradi.
create or replace function public.txk_check_kip_quota(p_mex text, p_plan_id bigint, p_relay_id bigint, out o_type text, out o_error text)
language plpgsql stable security definer set search_path = public, extensions as $$
declare v_station text; v_station_name text;
begin
  if (select status from txk_plans where id = p_plan_id) is distinct from 'approved' then
    o_error := 'PLAN_NOT_APPROVED'; return;
  end if;
  select txk_norm_type(r.name), r.station_id, s.name into o_type, v_station, v_station_name
    from relays r left join stations s on s.id = r.station_id where r.id = p_relay_id;
  if o_type is null or not txk_is_kip_station(v_station, v_station_name) then
    o_error := 'NOT_KIP_RELAY'; return;
  end if;
  if not exists (select 1 from txk_quotas where plan_id = p_plan_id and mexanik_id = p_mex and relay_type = o_type) then
    o_error := 'NO_QUOTA'; return;
  end if;
end $$;

-- Relening sanalari, note'ini va (ixtiyoriy) raqam/stativini yangilash
create or replace function public.txk_apply_close(p_relay_id bigint, p_done date, p_names text, p_faulty boolean, p_num text, p_stativ text)
returns date language plpgsql security definer set search_path = public, extensions as $$
declare r relays; v_last date; v_next date; v_new_next date;
begin
  select * into r from relays where id = p_relay_id for update;
  if not p_faulty then
    v_last := txk_try_date(r.last_check::text);
    v_next := txk_try_date(r.next_check::text);
    if r.period_months is not null then
      v_new_next := (p_done + make_interval(months => r.period_months))::date;
    elsif v_last is not null and v_next is not null and v_next > v_last then
      v_new_next := p_done + (v_next - v_last);
    else
      v_new_next := (p_done + interval '12 months')::date;
    end if;
    update relays set last_check = p_done, next_check = v_new_next, note = coalesce(nullif(p_names, ''), note) where id = p_relay_id;
  end if;
  update relays set
    num    = coalesce(nullif(trim(coalesce(p_num, '')), ''), num),
    stativ = case when p_stativ is null then stativ else nullif(trim(p_stativ), '') end
  where id = p_relay_id;
  return v_new_next;
end $$;

-- Montyor / mexanik: ta'mirladi va pravaplombirga topshirdi
create or replace function public.txk_worker_repair(
  p_token uuid, p_client_id text, p_plan_id bigint, p_relay_id bigint, p_plombir_id text, p_comment text, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_name text; v_type text; v_err text; v_id bigint;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  if exists (select 1 from txk_jobs where client_id = p_client_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if not exists (select 1 from mexaniklar where id = p_plombir_id and lavozim = 'pravaplombir') then
    return jsonb_build_object('ok', false, 'error', 'PLOMBIR_REQUIRED');
  end if;
  select o_type, o_error into v_type, v_err from txk_check_kip_quota(v_mex, p_plan_id, p_relay_id);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  begin
    insert into txk_jobs (plan_id, relay_id, relay_type, repairer_id, repaired_at, repair_comment, plombir_id, status, client_id)
    values (p_plan_id, p_relay_id, v_type, v_mex, least(coalesce(p_at, now()), now()),
            nullif(trim(coalesce(p_comment, '')), ''), p_plombir_id, 'repaired', p_client_id)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'ALREADY_CHECKED');
  end;
  select name into v_name from mexaniklar where id = v_mex;
  perform txk_log(v_mex, coalesce(v_name, v_mex), 'relay_repaired', txk_relay_label(p_relay_id),
                  jsonb_build_object('plombir', p_plombir_id));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Pravaplombir: yopish. p_job_id berilsa — topshirilgan releni yopadi,
-- aks holda o'z rejasidagi releni (p_plan_id, p_relay_id) yopadi.
create or replace function public.txk_worker_close(
  p_token uuid, p_client_id text, p_job_id bigint, p_plan_id bigint, p_relay_id bigint,
  p_result text, p_measured text, p_comment text, p_num text, p_stativ text, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_name text; v_lav text; j txk_jobs; v_type text; v_err text; v_at timestamptz;
        v_names text; v_next date;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  select name, lavozim into v_name, v_lav from mexaniklar where id = v_mex;
  if not txk_is_plombir(v_lav) then return jsonb_build_object('ok', false, 'error', 'NOT_PLOMBIR'); end if;
  if exists (select 1 from txk_jobs where close_client_id = p_client_id or (p_job_id is null and client_id = p_client_id)) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if p_result not in ('ok', 'faulty', 'adjusted') then
    return jsonb_build_object('ok', false, 'error', 'RESULT_REQUIRED');
  end if;
  v_at := least(coalesce(p_at, now()), now());

  if p_job_id is not null then
    select * into j from txk_jobs where id = p_job_id for update;
    if j.id is null or j.plombir_id is distinct from v_mex then
      return jsonb_build_object('ok', false, 'error', 'NOT_YOUR_TASK');
    end if;
    if j.status = 'closed' then return jsonb_build_object('ok', true, 'duplicate', true); end if;
    update txk_jobs set status = 'closed', result = p_result,
        measured = nullif(trim(coalesce(p_measured, '')), ''), comment = nullif(trim(coalesce(p_comment, '')), ''),
        closed_at = v_at, close_client_id = p_client_id, updated_at = now()
     where id = p_job_id returning * into j;
  else
    select o_type, o_error into v_type, v_err from txk_check_kip_quota(v_mex, p_plan_id, p_relay_id);
    if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
    begin
      insert into txk_jobs (plan_id, relay_id, relay_type, plombir_id, status, result, measured, comment, closed_at, client_id, close_client_id)
      values (p_plan_id, p_relay_id, v_type, v_mex, 'closed', p_result,
              nullif(trim(coalesce(p_measured, '')), ''), nullif(trim(coalesce(p_comment, '')), ''),
              v_at, p_client_id, p_client_id)
      returning * into j;
    exception when unique_violation then
      return jsonb_build_object('ok', false, 'error', 'ALREADY_CHECKED');
    end;
  end if;

  -- "Kim tekshirgan": ta'mirlovchi, pravaplombir (bazadagi mavjud yozuvlar bilan bir xil ko'rinish)
  select string_agg(n, ', ') into v_names from (
    select (select name from mexaniklar where id = j.repairer_id) as n where j.repairer_id is not null
    union all select v_name
  ) x where n is not null;
  v_next := txk_apply_close(j.relay_id, v_at::date, v_names, p_result = 'faulty', p_num, p_stativ);

  perform txk_log(v_mex, coalesce(v_name, v_mex), 'relay_closed', txk_relay_label(j.relay_id),
                  jsonb_build_object('result', p_result, 'next_check', v_next, 'repairer', j.repairer_id));
  return jsonb_build_object('ok', true, 'id', j.id, 'next_check', v_next);
end $$;

-- ── Kuzatuvchi ──────────────────────────────────────────────────────────────
create or replace function public.txk_observer_data(p_token uuid, p_plan_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_plan_id bigint;
begin
  perform txk_session_subject(p_token, 'observer');
  v_plan_id := coalesce(p_plan_id, (select id from txk_plans order by year desc, month desc limit 1));
  return jsonb_build_object(
    'plans',  coalesce((select jsonb_agg(to_jsonb(p) order by p.year desc, p.month desc) from txk_plans p), '[]'::jsonb),
    'plan_id', v_plan_id,
    'items',  coalesce((select jsonb_agg(to_jsonb(i)) from txk_plan_items i where i.plan_id = v_plan_id), '[]'::jsonb),
    'quotas', coalesce((select jsonb_agg(to_jsonb(q)) from txk_quotas q where q.plan_id = v_plan_id), '[]'::jsonb),
    'jobs',   coalesce((select jsonb_agg(jsonb_build_object(
                 'id', j.id, 'relay_type', j.relay_type, 'repairer_id', j.repairer_id, 'plombir_id', j.plombir_id,
                 'status', j.status, 'result', j.result, 'closed_at', j.closed_at))
               from txk_jobs j where j.plan_id = v_plan_id), '[]'::jsonb)
  );
end $$;

-- ── Ruxsatlar ───────────────────────────────────────────────────────────────
revoke all on function public.txk_check_kip_quota(text, bigint, bigint) from public, anon, authenticated;
revoke all on function public.txk_apply_close(bigint, date, text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.txk_worker_data(uuid) to anon, authenticated;
grant execute on function public.txk_worker_repair(uuid, text, bigint, bigint, text, text, timestamptz) to anon, authenticated;
grant execute on function public.txk_worker_close(uuid, text, bigint, bigint, bigint, text, text, text, text, text, timestamptz) to anon, authenticated;
grant execute on function public.txk_observer_data(uuid, bigint) to anon, authenticated;
