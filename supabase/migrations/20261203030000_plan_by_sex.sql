-- ════════════════════════════════════════════════════════════════════════════
-- Plan-grafik sexlar bo'yicha (KIP SMB — kontaktli, GR ZAMENA — kontaktsiz),
-- tur kartalari asosida; zaxira va pravaplombirlar — ishchining o'z sexidan;
-- yopilganda sana kartadagi muddat bo'yicha; ta'tilga chiqqanning qoldig'i o'tkaziladi.
-- ════════════════════════════════════════════════════════════════════════════

-- ── Reja: sex ───────────────────────────────────────────────────────────────
alter table public.txk_plans add column if not exists sex text not null default 'kip-smb';
alter table public.txk_plans drop constraint if exists txk_plans_sex_check;
alter table public.txk_plans add constraint txk_plans_sex_check check (sex in ('kip-smb', 'grzamena'));
alter table public.txk_plans drop constraint if exists txk_plans_year_month_key;
alter table public.txk_plans drop constraint if exists txk_plans_year_month_sex_key;
alter table public.txk_plans add constraint txk_plans_year_month_sex_key unique (year, month, sex);

create or replace function public.txk_sex_toifa(p_sex text) returns text
language sql immutable as $$ select case p_sex when 'grzamena' then 'kontaktsiz' else 'kontaktli' end $$;

-- ── Tur kaliti: avval ma'lumotnomadagi kartadan (to'g'ri nom yoki boshqa yozilishi) ──
create or replace function public.txk_norm_type(p text) returns text
language plpgsql stable set search_path = public, extensions as $$
declare n text; v text;
begin
  if p is null then return '—'; end if;
  select type into v from txk_relay_types where type = p;
  if v is not null then return v; end if;
  select type into v from txk_relay_types where p = any(aliases) limit 1;
  if v is not null then return v; end if;
  n := regexp_replace(p, '\s+', '', 'g');
  n := regexp_replace(n, '[‐‑‒–—―−]', '-', 'g');
  n := replace(n, ',', '.');
  n := upper(n);
  n := translate(n, 'абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳ', 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯЎҚҒҲ');
  if n ~ '[А-ЯЁ]' and n ~ '[A-Z]' then n := translate(n, 'ABEKMHOPCTXY', 'АВЕКМНОРСТХУ'); end if;
  if position('-' in n) = 0 then n := regexp_replace(n, '^([^0-9]+)([0-9])', '\1-\2'); end if;
  select type into v from txk_relay_types where type = n;
  return coalesce(v, nullif(n, ''), '—');
end $$;

-- ── Reja tuzish (sex bo'yicha, kartalar asosida) ────────────────────────────
drop function if exists public.txk_generate_plan(integer, integer, boolean);
create or replace function public.txk_generate_plan(p_year integer, p_month integer, p_include_overdue boolean default false, p_sex text default 'kip-smb')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_plan txk_plans; v_start date; v_end date; v_types integer; v_total integer; v_over_skipped integer; v_no_toifa integer;
        v_toifa text := txk_sex_toifa(p_sex);
begin
  perform txk_require_admin();
  if p_sex not in ('kip-smb', 'grzamena') then raise exception 'BAD_SEX'; end if;
  v_start := make_date(p_year, p_month, 1);
  v_end   := (v_start + interval '1 month')::date;

  insert into txk_plans (year, month, sex) values (p_year, p_month, p_sex) on conflict (year, month, sex) do nothing;
  select * into v_plan from txk_plans where year = p_year and month = p_month and sex = p_sex;
  if v_plan.status = 'closed' then raise exception 'PLAN_CLOSED'; end if;

  delete from txk_plan_relays where plan_id = v_plan.id;
  insert into txk_plan_relays (plan_id, relay_id, overdue)
  select v_plan.id, r.id, txk_try_date(r.next_check::text) < v_start
    from relays r
    left join stations s on s.id = r.station_id
    join txk_relay_types ty on ty.type = r.name
   where not txk_is_excluded_station(r.station_id, s.name)
     and ty.toifa = v_toifa and ty.period_mode <> 'burnout'
     and txk_try_date(r.next_check::text) < v_end
     and (txk_try_date(r.next_check::text) >= v_start
          or (p_include_overdue and not exists (
                select 1 from txk_plan_relays pr join txk_plans p on p.id = pr.plan_id
                 where pr.relay_id = r.id and (p.year, p.month) < (p_year, p_month))));

  -- Shu oy muddati keladigan, lekin toifasi belgilanmagan relelar (ikkala rejaga ham kirmaydi)
  select count(*) into v_no_toifa
    from relays r left join stations s on s.id = r.station_id
    left join txk_relay_types ty on ty.type = r.name
   where not txk_is_excluded_station(r.station_id, s.name)
     and (ty.type is null or ty.toifa is null)
     and txk_try_date(r.next_check::text) >= v_start and txk_try_date(r.next_check::text) < v_end;

  select count(*) into v_over_skipped
    from relays r left join stations s on s.id = r.station_id join txk_relay_types ty on ty.type = r.name
   where not txk_is_excluded_station(r.station_id, s.name) and ty.toifa = v_toifa and ty.period_mode <> 'burnout'
     and txk_try_date(r.next_check::text) < v_start
     and not exists (select 1 from txk_plan_relays pr where pr.plan_id = v_plan.id and pr.relay_id = r.id);

  drop table if exists _due;
  create temp table _due on commit drop as
    select r.name as t, r.station_id, pr.overdue
      from txk_plan_relays pr join relays r on r.id = pr.relay_id where pr.plan_id = v_plan.id;

  update txk_plan_items set due_count = 0, overdue_count = 0, stations = '{}'::jsonb where plan_id = v_plan.id;
  insert into txk_plan_items (plan_id, relay_type, due_count, overdue_count, stations)
  select v_plan.id, a.t, a.total, coalesce(o.cnt, 0), a.st
    from (select t, sum(c)::int as total, jsonb_object_agg(coalesce(station_id, '—'), c) as st
            from (select t, station_id, count(*)::int as c from _due group by t, station_id) ps group by t) a
    left join (select t, count(*)::int as cnt from _due where overdue group by t) o on o.t = a.t
  on conflict (plan_id, relay_type) do update
    set due_count = excluded.due_count, overdue_count = excluded.overdue_count, stations = excluded.stations;
  delete from txk_plan_items where plan_id = v_plan.id and due_count = 0 and adjust = 0;

  select count(*), coalesce(sum(due_count), 0) into v_types, v_total from txk_plan_items where plan_id = v_plan.id;
  perform txk_log('admin', 'ADMIN', 'plan_generate', p_sex || ' ' || p_year || '-' || lpad(p_month::text, 2, '0'),
                  jsonb_build_object('types', v_types, 'relays', v_total, 'overdue_skipped', v_over_skipped, 'no_toifa', v_no_toifa));
  return jsonb_build_object('plan_id', v_plan.id, 'types', v_types, 'relays', v_total,
                            'overdue_skipped', v_over_skipped, 'no_toifa', v_no_toifa);
end $$;
revoke all on function public.txk_generate_plan(integer, integer, boolean, text) from public, anon;
grant execute on function public.txk_generate_plan(integer, integer, boolean, text) to authenticated;

-- ── Zaxira: ishchining o'z sexi stansiyasidan ───────────────────────────────
create or replace function public.txk_worker_stock(p_mex text) returns text
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select sex from mexaniklar where id = p_mex), 'kip-smb')
$$;

create or replace function public.txk_check_kip_quota(p_mex text, p_plan_id bigint, p_relay_id bigint, out o_type text, out o_error text)
language plpgsql stable security definer set search_path = public, extensions as $$
declare v_station text;
begin
  if (select status from txk_plans where id = p_plan_id) is distinct from 'approved' then
    o_error := 'PLAN_NOT_APPROVED'; return;
  end if;
  select txk_norm_type(r.name), r.station_id into o_type, v_station from relays r where r.id = p_relay_id;
  if o_type is null or v_station is distinct from txk_worker_stock(p_mex) then
    o_error := 'NOT_KIP_RELAY'; return;
  end if;
  if not exists (select 1 from txk_quotas where plan_id = p_plan_id and mexanik_id = p_mex and relay_type = o_type) then
    o_error := 'NO_QUOTA'; return;
  end if;
end $$;
revoke all on function public.txk_check_kip_quota(text, bigint, bigint) from public, anon, authenticated;

create or replace function public.txk_worker_data(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_lav text; v_sex text; v_result jsonb;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  select lavozim, coalesce(sex, 'kip-smb') into v_lav, v_sex from mexaniklar where id = v_mex;

  with q as (
    select q.*, p.year, p.month
      from txk_quotas q join txk_plans p on p.id = q.plan_id
     where q.mexanik_id = v_mex and p.status = 'approved'
  ), my_jobs as (
    select j.*, r.num as relay_num, r.name as relay_name, r.stativ as relay_stativ, r.joylashuv as relay_joylashuv,
           r.last_check, r.next_check,
           (select name from mexaniklar m where m.id = j.repairer_id) as repairer_name,
           (select name from mexaniklar m where m.id = j.plombir_id)  as plombir_name
      from txk_jobs j join relays r on r.id = j.relay_id
     where (j.repairer_id = v_mex or j.plombir_id = v_mex)
       and (j.status = 'repaired' or j.plan_id in (select plan_id from q) or j.updated_at > now() - interval '60 days')
  ), kip as (
    select r.id, r.num, r.name, r.stativ, r.joylashuv, r.last_check, r.next_check, txk_norm_type(r.name) as relay_type
      from relays r where r.station_id = v_sex
  )
  select jsonb_build_object(
    'lavozim', v_lav,
    'sex', v_sex,
    'quotas', coalesce((select jsonb_agg(to_jsonb(q) order by q.due_date nulls last, q.relay_type) from q), '[]'::jsonb),
    'jobs',   coalesce((select jsonb_agg(to_jsonb(j) order by coalesce(j.closed_at, j.repaired_at, j.created_at) desc) from my_jobs j), '[]'::jsonb),
    'plombirs', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.name)
                            from mexaniklar m
                           where m.lavozim = 'pravaplombir' and not m.on_leave and m.id <> v_mex
                             and coalesce(m.sex, 'kip-smb') = v_sex), '[]'::jsonb),
    -- Ishchining turlari kartalari (xarakteristikalar, muddat) — telefonda ko'rsatish uchun
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', ty.type, 'specs', ty.specs, 'period_mode', ty.period_mode,
                          'period_years', ty.period_years, 'toifa', ty.toifa))
                         from txk_relay_types ty where ty.type in (select relay_type from q)), '[]'::jsonb),
    'kip_relays', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id, 'num', k.num, 'name', k.name, 'stativ', k.stativ, 'joylashuv', k.joylashuv, 'last_check', k.last_check,
        'next_check', k.next_check, 'relay_type', k.relay_type,
        'taken_plans', (select jsonb_agg(distinct j.plan_id) from txk_jobs j
                         where j.relay_id = k.id and j.plan_id in (select plan_id from q))
      ) order by k.relay_type, k.num)
      from kip k where k.relay_type in (select relay_type from q)
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- Topshirish: pravaplombir shu sexdan bo'lishi kerak
create or replace function public.txk_worker_repair(
  p_token uuid, p_client_id text, p_plan_id bigint, p_relay_id bigint, p_plombir_id text, p_comment text, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_name text; v_type text; v_err text; v_id bigint;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  if exists (select 1 from txk_jobs where client_id = p_client_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if not exists (select 1 from mexaniklar where id = p_plombir_id and lavozim = 'pravaplombir' and not on_leave
                   and coalesce(sex, 'kip-smb') = txk_worker_stock(v_mex)) then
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
  perform txk_log(v_mex, coalesce(v_name, v_mex), 'relay_repaired', txk_relay_label(p_relay_id), jsonb_build_object('plombir', p_plombir_id));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- ── Yopilganda sana: kartadagi muddat bo'yicha ──────────────────────────────
drop function if exists public.txk_apply_close(bigint, date, text, boolean, text, text);
create or replace function public.txk_apply_close(p_relay_id bigint, p_done date, p_names text, p_faulty boolean,
                                                   p_num text, p_stativ text, p_joylashuv text default null)
returns date language plpgsql security definer set search_path = public, extensions as $$
declare r relays; ty txk_relay_types; v_loc text; v_last date; v_next date; v_new_next date;
begin
  select * into r from relays where id = p_relay_id for update;
  select * into ty from txk_relay_types where type = txk_norm_type(r.name);
  v_loc := coalesce(nullif(p_joylashuv, ''), r.joylashuv);
  if not p_faulty then
    if ty.period_mode = 'burnout' then
      v_new_next := null;
    elsif ty.period_mode = 'location' and v_loc is not null then
      v_new_next := (p_done + make_interval(years => case v_loc when 'stansiya' then 15 else 10 end))::date;
    elsif ty.period_mode = 'fixed' and ty.period_years is not null then
      v_new_next := (p_done + make_interval(months => round(ty.period_years * 12)::int))::date;
    else
      -- karta to'ldirilmagan — eski oraliqni saqlaymiz
      v_last := txk_try_date(r.last_check::text);
      v_next := txk_try_date(r.next_check::text);
      if v_last is not null and v_next is not null and v_next > v_last then v_new_next := p_done + (v_next - v_last);
      else v_new_next := (p_done + interval '12 months')::date; end if;
    end if;
    update relays set last_check = p_done, next_check = v_new_next, note = coalesce(nullif(p_names, ''), note) where id = p_relay_id;
  end if;
  update relays set
    num = coalesce(nullif(trim(coalesce(p_num, '')), ''), num),
    stativ = case when p_stativ is null then stativ else nullif(trim(p_stativ), '') end,
    joylashuv = coalesce(v_loc, joylashuv)
  where id = p_relay_id;
  return v_new_next;
end $$;
revoke all on function public.txk_apply_close(bigint, date, text, boolean, text, text, text) from public, anon, authenticated;

drop function if exists public.txk_worker_close(uuid, text, bigint, bigint, bigint, text, text, text, text, text, timestamptz);
create or replace function public.txk_worker_close(
  p_token uuid, p_client_id text, p_job_id bigint, p_plan_id bigint, p_relay_id bigint,
  p_result text, p_measured text, p_comment text, p_num text, p_stativ text, p_at timestamptz, p_joylashuv text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_name text; v_lav text; j txk_jobs; v_type text; v_err text; v_at timestamptz; v_names text; v_next date;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  select name, lavozim into v_name, v_lav from mexaniklar where id = v_mex;
  if not txk_is_plombir(v_lav) then return jsonb_build_object('ok', false, 'error', 'NOT_PLOMBIR'); end if;
  if exists (select 1 from txk_jobs where close_client_id = p_client_id or (p_job_id is null and client_id = p_client_id)) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if p_result not in ('ok', 'faulty', 'adjusted') then return jsonb_build_object('ok', false, 'error', 'RESULT_REQUIRED'); end if;
  v_at := least(coalesce(p_at, now()), now());

  if p_job_id is not null then
    select * into j from txk_jobs where id = p_job_id for update;
    if j.id is null or j.plombir_id is distinct from v_mex then return jsonb_build_object('ok', false, 'error', 'NOT_YOUR_TASK'); end if;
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
              nullif(trim(coalesce(p_measured, '')), ''), nullif(trim(coalesce(p_comment, '')), ''), v_at, p_client_id, p_client_id)
      returning * into j;
    exception when unique_violation then
      return jsonb_build_object('ok', false, 'error', 'ALREADY_CHECKED');
    end;
  end if;

  select string_agg(n, ', ') into v_names from (
    select (select name from mexaniklar where id = j.repairer_id) as n where j.repairer_id is not null
    union all select v_name) x where n is not null;
  v_next := txk_apply_close(j.relay_id, v_at::date, v_names, p_result = 'faulty', p_num, p_stativ, p_joylashuv);
  perform txk_log(v_mex, coalesce(v_name, v_mex), 'relay_closed', txk_relay_label(j.relay_id),
                  jsonb_build_object('result', p_result, 'next_check', v_next, 'repairer', j.repairer_id));
  return jsonb_build_object('ok', true, 'id', j.id, 'next_check', v_next);
end $$;
grant execute on function public.txk_worker_close(uuid, text, bigint, bigint, bigint, text, text, text, text, text, timestamptz, text) to anon, authenticated;

-- ── Ta'tilga chiqqan ishchining qoldig'ini o'tkazish ────────────────────────
-- Tasdiqlangan rejalardagi har bir soni: bajarilganicha qoladi, qoldig'i shu sex va
-- lavozimdagi ta'tilda bo'lmagan ishchilarga (eng kam yuklamaliga birma-bir) o'tadi.
create or replace function public.txk_transfer_leave(p_mexanik_id text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare q record; v_lav text; v_sex text; v_done integer; v_rest integer; v_to text; v_moved integer := 0; v_targets integer;
begin
  perform txk_require_admin();
  select lavozim, coalesce(sex, 'kip-smb') into v_lav, v_sex from mexaniklar where id = p_mexanik_id;
  for q in select qq.* from txk_quotas qq join txk_plans p on p.id = qq.plan_id
            where qq.mexanik_id = p_mexanik_id and p.status = 'approved' loop
    select count(*) into v_done from txk_jobs j
     where j.plan_id = q.plan_id and j.relay_type = q.relay_type
       and (case when txk_is_plombir(v_lav) then j.plombir_id = p_mexanik_id and j.status = 'closed' else j.repairer_id = p_mexanik_id end);
    v_rest := q.quantity - v_done;
    if v_rest <= 0 then continue; end if;
    select count(*) into v_targets from mexaniklar m
     where m.id <> p_mexanik_id and not m.on_leave and m.lavozim is not distinct from v_lav and coalesce(m.sex, 'kip-smb') = v_sex;
    if v_targets = 0 then continue; end if; -- o'tkazadigan odam yo'q — o'zida qoladi
    if v_done = 0 then delete from txk_quotas where id = q.id;
    else update txk_quotas set quantity = v_done, updated_at = now() where id = q.id; end if;
    for i in 1..v_rest loop
      select m.id into v_to from mexaniklar m
       where m.id <> p_mexanik_id and not m.on_leave and m.lavozim is not distinct from v_lav and coalesce(m.sex, 'kip-smb') = v_sex
       order by (select coalesce(sum(x.quantity), 0) from txk_quotas x where x.plan_id = q.plan_id and x.mexanik_id = m.id), m.name
       limit 1;
      insert into txk_quotas (plan_id, mexanik_id, relay_type, quantity, due_date)
      values (q.plan_id, v_to, q.relay_type, 1, q.due_date)
      on conflict (plan_id, mexanik_id, relay_type) do update set quantity = txk_quotas.quantity + 1, updated_at = now();
      v_moved := v_moved + 1;
    end loop;
  end loop;
  perform txk_log('admin', 'ADMIN', 'leave_transfer', p_mexanik_id, jsonb_build_object('moved', v_moved));
  return jsonb_build_object('moved', v_moved);
end $$;
revoke all on function public.txk_transfer_leave(text) from public, anon;
grant execute on function public.txk_transfer_leave(text) to authenticated;
