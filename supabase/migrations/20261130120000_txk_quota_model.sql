-- ════════════════════════════════════════════════════════════════════════════
-- v1.1 (2-qism) — Reja rele TURI va SONI bo'yicha.
--
-- Jarayon:
--   1. Oylik reja: KIP SMB va GR ZAMENA'dan tashqari stansiyalardagi muddati
--      kelgan relelar turi bo'yicha sanaladi (txk_plan_items).
--   2. Rahbar (admin) ishchilarga tur bo'yicha SON beradi (txk_quotas).
--   3. Ishchi KIP SMB'dagi zaxira relelardan tekshirganini tanlab yuboradi
--      (txk_checks, holat: pending_review).
--   4. Admin qabul qiladi → relening oxirgi/keyingi tekshirish sanasi va
--      "kim tekshirgan" (note) yangilanadi. Yoki izoh bilan qaytaradi.
--   Almashtirish (stansiyaga qo'yish) tizimda qayd etilmaydi.
--
-- Diqqat: 1-qismdagi txk_tasks jadvali va undagi SINOV ma'lumotlari hamda
-- sinov planlari o'chiriladi. Kuzatuvchilar va sessiyalar saqlanadi.
-- ════════════════════════════════════════════════════════════════════════════

-- ── Eski (rele raqami bo'yicha) model ───────────────────────────────────────
drop function if exists public.txk_add_relay(bigint, bigint, text);
drop function if exists public.txk_remove_task(bigint, text);
drop function if exists public.txk_assign(bigint[], text, date);
drop function if exists public.txk_review(bigint, boolean, text);
drop function if exists public.txk_worker_tasks(uuid);
drop function if exists public.txk_worker_action(uuid, bigint, text, jsonb, timestamptz);
drop function if exists public.txk_observer_data(uuid, bigint);
drop table if exists public.txk_tasks cascade;
delete from public.txk_plans;

-- ── Yordamchilar ────────────────────────────────────────────────────────────
-- Rele turini normallashtirish. Ilovadagi normalizeRelayName() bilan bir xil:
-- bo'shliqlar olib tashlanadi, tire belgilari bir xil, katta harf,
-- kiril+lotin aralash bo'lsa lotin "o'xshash" harflar kirilga.
create or replace function public.txk_norm_type(p text) returns text
language plpgsql immutable as $$
declare n text;
begin
  n := regexp_replace(coalesce(p, ''), '\s+', '', 'g');
  n := regexp_replace(n, '[‐‑‒–—―−]', '-', 'g');
  n := upper(n);
  -- lokal sozlamasidan qat'i nazar kirill kichik harflarini ham kattalashtiramiz
  n := translate(n, 'абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳ', 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯЎҚҒҲ');
  if n ~ '[А-ЯЁ]' and n ~ '[A-Z]' then
    n := translate(n, 'ABEKMHOPCTXY', 'АВЕКМНОРСТХУ');
  end if;
  return coalesce(nullif(n, ''), '—');
end $$;

-- Rejaga kirmaydigan stansiyalar (ilovadagi HIDDEN_STATION_KEYWORDS bilan bir xil)
create or replace function public.txk_is_excluded_station(p_id text, p_name text) returns boolean
language sql immutable as $$
  select lower(coalesce(p_id, '') || ' ' || coalesce(p_name, '')) ~ '(kip|zamena)'
$$;

-- Zaxira relelar turadigan stansiya(lar): KIP SMB
create or replace function public.txk_is_kip_station(p_id text, p_name text) returns boolean
language sql immutable as $$
  select lower(coalesce(p_id, '') || ' ' || coalesce(p_name, '')) ~ 'kip'
$$;

-- ── Jadvallar ───────────────────────────────────────────────────────────────
create table if not exists public.txk_plan_items (
  id             bigint generated always as identity primary key,
  plan_id        bigint not null references public.txk_plans(id) on delete cascade,
  relay_type     text   not null,
  due_count      integer not null default 0,   -- avtomatik: shu oy oxirigacha muddati keladigan
  overdue_count  integer not null default 0,   -- shundan oy boshigacha muddati o'tib ketgan
  adjust         integer not null default 0,   -- rahbarning qo'lda tuzatishi (+/-)
  adjust_reason  text,
  stations       jsonb  not null default '{}'::jsonb,  -- { station_id: soni }
  unique (plan_id, relay_type)
);

create table if not exists public.txk_quotas (
  id          bigint generated always as identity primary key,
  plan_id     bigint not null references public.txk_plans(id) on delete cascade,
  mexanik_id  text   not null references public.mexaniklar(id) on delete cascade,
  relay_type  text   not null,
  quantity    integer not null check (quantity > 0),
  due_date    date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (plan_id, mexanik_id, relay_type)
);

create table if not exists public.txk_checks (
  id              bigint generated always as identity primary key,
  plan_id         bigint not null references public.txk_plans(id) on delete cascade,
  mexanik_id      text references public.mexaniklar(id) on delete set null,
  relay_id        bigint not null references public.relays(id) on delete cascade,
  relay_type      text   not null,
  status          text   not null default 'pending_review' check (status in ('pending_review', 'accepted', 'returned')),
  result          text   not null check (result in ('ok', 'faulty', 'adjusted')),
  measured        text,
  comment         text,
  checked_at      timestamptz not null default now(),
  review_comment  text,
  reviewed_at     timestamptz,
  client_id       text unique,       -- offline navbatdan qayta yuborishda takrorlanmaslik uchun
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- Bitta rele bitta planda faqat bir marta "faol" tekshiruvda bo'ladi (qaytarilganlar hisobga olinmaydi)
create unique index if not exists txk_checks_active_relay on public.txk_checks (plan_id, relay_id) where status <> 'returned';
create index if not exists txk_checks_mexanik_idx on public.txk_checks (mexanik_id, plan_id);

alter table public.txk_plan_items enable row level security;
alter table public.txk_quotas     enable row level security;
alter table public.txk_checks     enable row level security;
drop policy if exists txk_plan_items_admin_read on public.txk_plan_items;
create policy txk_plan_items_admin_read on public.txk_plan_items for select to authenticated using (true);
drop policy if exists txk_quotas_admin_read on public.txk_quotas;
create policy txk_quotas_admin_read on public.txk_quotas for select to authenticated using (true);
drop policy if exists txk_checks_admin_read on public.txk_checks;
create policy txk_checks_admin_read on public.txk_checks for select to authenticated using (true);

-- ── Admin: reja ─────────────────────────────────────────────────────────────
create or replace function public.txk_generate_plan(p_year integer, p_month integer)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_plan txk_plans; v_start date; v_end date; v_types integer; v_total integer;
begin
  perform txk_require_admin();
  v_start := make_date(p_year, p_month, 1);
  v_end   := (v_start + interval '1 month')::date;

  insert into txk_plans (year, month) values (p_year, p_month) on conflict (year, month) do nothing;
  select * into v_plan from txk_plans where year = p_year and month = p_month;
  if v_plan.status <> 'draft' then raise exception 'PLAN_NOT_DRAFT'; end if;

  drop table if exists _due;
  create temp table _due on commit drop as
    select txk_norm_type(r.name) as t, r.station_id, txk_try_date(r.next_check::text) as d
      from relays r left join stations s on s.id = r.station_id
     where not txk_is_excluded_station(r.station_id, s.name)
       and txk_try_date(r.next_check::text) < v_end;

  insert into txk_plan_items (plan_id, relay_type, due_count, overdue_count, stations)
  select v_plan.id, a.t, a.total, coalesce(o.cnt, 0), a.st
    from (select t, sum(c)::int as total, jsonb_object_agg(coalesce(station_id, '—'), c) as st
            from (select t, station_id, count(*)::int as c from _due group by t, station_id) ps
           group by t) a
    left join (select t, count(*)::int as cnt from _due where d < v_start group by t) o on o.t = a.t
  on conflict (plan_id, relay_type) do update
    set due_count = excluded.due_count, overdue_count = excluded.overdue_count, stations = excluded.stations;

  -- Endi muddati kelmaydigan turlar (masalan, qo'lda tahrirlangan relelar)
  update txk_plan_items set due_count = 0, overdue_count = 0, stations = '{}'::jsonb
   where plan_id = v_plan.id and relay_type not in (select distinct t from _due);
  delete from txk_plan_items where plan_id = v_plan.id and due_count = 0 and adjust = 0;

  select count(*), coalesce(sum(due_count), 0) into v_types, v_total from txk_plan_items where plan_id = v_plan.id;
  perform txk_log('admin', 'ADMIN', 'plan_generate', p_year || '-' || lpad(p_month::text, 2, '0'),
                  jsonb_build_object('types', v_types, 'relays', v_total));
  return jsonb_build_object('plan_id', v_plan.id, 'types', v_types, 'relays', v_total);
end $$;

create or replace function public.txk_set_plan_status(p_plan_id bigint, p_status text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_old text;
begin
  perform txk_require_admin();
  select status into v_old from txk_plans where id = p_plan_id for update;
  if not ((v_old = 'draft' and p_status = 'approved')
       or (v_old = 'approved' and p_status in ('closed', 'draft'))
       or (v_old = 'closed' and p_status = 'approved')) then
    raise exception 'BAD_TRANSITION';
  end if;
  if p_status = 'draft' and exists (select 1 from txk_quotas where plan_id = p_plan_id) then
    raise exception 'PLAN_HAS_ASSIGNED_TASKS';
  end if;
  update txk_plans set status = p_status,
    approved_at = case when p_status = 'approved' and v_old = 'draft' then now() else approved_at end,
    approved_by = case when p_status = 'approved' and v_old = 'draft' then 'ADMIN' else approved_by end
  where id = p_plan_id;
  perform txk_log('admin', 'ADMIN', 'plan_' || p_status, p_plan_id::text, null);
end $$;

-- Tur bo'yicha sonni qo'lda tuzatish (yoki yangi tur qo'shish). Sabab majburiy.
create or replace function public.txk_adjust_item(p_plan_id bigint, p_relay_type text, p_adjust integer, p_reason text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_type text := txk_norm_type(p_relay_type);
begin
  perform txk_require_admin();
  if (select status from txk_plans where id = p_plan_id) = 'closed' then raise exception 'PLAN_CLOSED'; end if;
  if coalesce(p_adjust, 0) <> 0 and coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  insert into txk_plan_items (plan_id, relay_type, adjust, adjust_reason)
  values (p_plan_id, v_type, coalesce(p_adjust, 0), nullif(trim(coalesce(p_reason, '')), ''))
  on conflict (plan_id, relay_type) do update set adjust = excluded.adjust, adjust_reason = excluded.adjust_reason;
  delete from txk_plan_items where plan_id = p_plan_id and relay_type = v_type and due_count = 0 and adjust = 0;
  perform txk_log('admin', 'ADMIN', 'plan_adjust', v_type, jsonb_build_object('adjust', p_adjust, 'reason', p_reason));
end $$;

-- Ishchiga tur bo'yicha son berish. quantity = 0 → olib tashlash.
create or replace function public.txk_set_quota(p_plan_id bigint, p_mexanik_id text, p_relay_type text, p_quantity integer, p_due date)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_type text := txk_norm_type(p_relay_type);
begin
  perform txk_require_admin();
  if (select status from txk_plans where id = p_plan_id) is distinct from 'approved' then raise exception 'PLAN_NOT_APPROVED'; end if;
  if coalesce(p_quantity, 0) <= 0 then
    delete from txk_quotas where plan_id = p_plan_id and mexanik_id = p_mexanik_id and relay_type = v_type;
  else
    insert into txk_quotas (plan_id, mexanik_id, relay_type, quantity, due_date)
    values (p_plan_id, p_mexanik_id, v_type, p_quantity, p_due)
    on conflict (plan_id, mexanik_id, relay_type) do update
      set quantity = excluded.quantity, due_date = coalesce(excluded.due_date, txk_quotas.due_date), updated_at = now();
  end if;
  perform txk_log('admin', 'ADMIN', 'quota_set', v_type,
                  jsonb_build_object('mexanik', p_mexanik_id, 'quantity', p_quantity, 'due', p_due));
end $$;

-- Tekshiruvni qabul qilish / qaytarish.
-- Qabul: "nosoz" bo'lmasa — relening oxirgi/keyingi sanasi va note (kim tekshirgan) yangilanadi.
create or replace function public.txk_review_check(p_check_id bigint, p_accept boolean, p_comment text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare c txk_checks; r relays; v_done date; v_last date; v_next date; v_new_next date; v_name text;
begin
  perform txk_require_admin();
  select * into c from txk_checks where id = p_check_id for update;
  if c.status is distinct from 'pending_review' then raise exception 'BAD_TRANSITION'; end if;

  if not p_accept then
    if coalesce(trim(p_comment), '') = '' then raise exception 'REASON_REQUIRED'; end if;
    update txk_checks set status = 'returned', review_comment = p_comment, reviewed_at = now(), updated_at = now()
     where id = p_check_id;
    perform txk_log('admin', 'ADMIN', 'check_return', txk_relay_label(c.relay_id), jsonb_build_object('comment', p_comment));
    return;
  end if;

  update txk_checks set status = 'accepted', review_comment = nullif(trim(coalesce(p_comment, '')), ''),
         reviewed_at = now(), updated_at = now()
   where id = p_check_id;

  if c.result <> 'faulty' then
    select * into r from relays where id = c.relay_id for update;
    select name into v_name from mexaniklar where id = c.mexanik_id;
    v_done := c.checked_at::date;
    v_last := txk_try_date(r.last_check::text);
    v_next := txk_try_date(r.next_check::text);
    if r.period_months is not null then
      v_new_next := (v_done + make_interval(months => r.period_months))::date;
    elsif v_last is not null and v_next is not null and v_next > v_last then
      v_new_next := v_done + (v_next - v_last);
    else
      v_new_next := (v_done + interval '12 months')::date;
    end if;
    update relays set last_check = v_done, next_check = v_new_next, note = coalesce(v_name, note)
     where id = c.relay_id;
  end if;

  perform txk_log('admin', 'ADMIN', 'check_accept', txk_relay_label(c.relay_id),
                  jsonb_build_object('result', c.result, 'next_check', v_new_next));
end $$;

-- ── Ishchi ──────────────────────────────────────────────────────────────────
-- Ishchi ma'lumotlari: tasdiqlangan planlardagi o'z sonlari, so'nggi tekshiruvlari
-- va shu turlar bo'yicha KIP SMB'dagi zaxira relelar.
create or replace function public.txk_worker_data(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_result jsonb;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');

  with q as (
    select q.*, p.year, p.month
      from txk_quotas q join txk_plans p on p.id = q.plan_id
     where q.mexanik_id = v_mex and p.status = 'approved'
  ), my_checks as (
    select c.*, r.num as relay_num, r.name as relay_name, r.stativ as relay_stativ
      from txk_checks c join relays r on r.id = c.relay_id
     where c.mexanik_id = v_mex
       and (c.plan_id in (select plan_id from q) or c.updated_at > now() - interval '60 days')
  ), kip as (
    select r.id, r.num, r.name, r.stativ, r.last_check, r.next_check, txk_norm_type(r.name) as relay_type
      from relays r join stations s on s.id = r.station_id
     where txk_is_kip_station(s.id, s.name)
  )
  select jsonb_build_object(
    'quotas', coalesce((select jsonb_agg(to_jsonb(q) order by q.due_date nulls last, q.relay_type) from q), '[]'::jsonb),
    'checks', coalesce((select jsonb_agg(to_jsonb(c) order by c.checked_at desc) from my_checks c), '[]'::jsonb),
    'kip_relays', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id, 'num', k.num, 'name', k.name, 'stativ', k.stativ, 'last_check', k.last_check,
        'next_check', k.next_check, 'relay_type', k.relay_type,
        -- shu planlarda (istalgan ishchi tomonidan) faol tekshiruvda bo'lganlar
        'taken_plans', (select jsonb_agg(distinct c.plan_id) from txk_checks c
                         where c.relay_id = k.id and c.status <> 'returned' and c.plan_id in (select plan_id from q))
      ) order by k.relay_type, k.num)
      from kip k where k.relay_type in (select relay_type from q)
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- Ishchi tekshiruvni yuboradi. Offline navbatdan qayta kelsa (client_id) — takrorlanmaydi.
create or replace function public.txk_worker_check(
  p_token uuid, p_client_id text, p_plan_id bigint, p_relay_id bigint,
  p_result text, p_measured text, p_comment text, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_name text; v_type text; v_station text; v_station_name text; v_id bigint;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  if exists (select 1 from txk_checks where client_id = p_client_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if (select status from txk_plans where id = p_plan_id) is distinct from 'approved' then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_APPROVED');
  end if;
  if p_result not in ('ok', 'faulty', 'adjusted') then
    return jsonb_build_object('ok', false, 'error', 'RESULT_REQUIRED');
  end if;
  select txk_norm_type(r.name), r.station_id, s.name into v_type, v_station, v_station_name
    from relays r left join stations s on s.id = r.station_id where r.id = p_relay_id;
  if v_type is null or not txk_is_kip_station(v_station, v_station_name) then
    return jsonb_build_object('ok', false, 'error', 'NOT_KIP_RELAY');
  end if;
  if not exists (select 1 from txk_quotas where plan_id = p_plan_id and mexanik_id = v_mex and relay_type = v_type) then
    return jsonb_build_object('ok', false, 'error', 'NO_QUOTA');
  end if;
  begin
    insert into txk_checks (plan_id, mexanik_id, relay_id, relay_type, result, measured, comment, checked_at, client_id)
    values (p_plan_id, v_mex, p_relay_id, v_type, p_result,
            nullif(trim(coalesce(p_measured, '')), ''), nullif(trim(coalesce(p_comment, '')), ''),
            least(coalesce(p_at, now()), now()), p_client_id)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'ALREADY_CHECKED');
  end;
  select name into v_name from mexaniklar where id = v_mex;
  perform txk_log(v_mex, coalesce(v_name, v_mex), 'check_submit', txk_relay_label(p_relay_id),
                  jsonb_build_object('result', p_result));
  return jsonb_build_object('ok', true, 'id', v_id);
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
    'checks', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', c.id, 'mexanik_id', c.mexanik_id, 'relay_type', c.relay_type, 'status', c.status,
                 'result', c.result, 'checked_at', c.checked_at))
               from txk_checks c where c.plan_id = v_plan_id), '[]'::jsonb)
  );
end $$;

-- ── Ruxsatlar ───────────────────────────────────────────────────────────────
grant execute on function public.txk_worker_data(uuid) to anon, authenticated;
grant execute on function public.txk_worker_check(uuid, text, bigint, bigint, text, text, text, timestamptz) to anon, authenticated;
grant execute on function public.txk_observer_data(uuid, bigint) to anon, authenticated;

revoke all on function public.txk_generate_plan(integer, integer) from public, anon;
revoke all on function public.txk_set_plan_status(bigint, text) from public, anon;
revoke all on function public.txk_adjust_item(bigint, text, integer, text) from public, anon;
revoke all on function public.txk_set_quota(bigint, text, text, integer, date) from public, anon;
revoke all on function public.txk_review_check(bigint, boolean, text) from public, anon;
grant execute on function public.txk_generate_plan(integer, integer) to authenticated;
grant execute on function public.txk_set_plan_status(bigint, text) to authenticated;
grant execute on function public.txk_adjust_item(bigint, text, integer, text) to authenticated;
grant execute on function public.txk_set_quota(bigint, text, text, integer, date) to authenticated;
grant execute on function public.txk_review_check(bigint, boolean, text) to authenticated;
