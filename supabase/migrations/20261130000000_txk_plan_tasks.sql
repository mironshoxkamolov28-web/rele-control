-- ════════════════════════════════════════════════════════════════════════════
-- v1.1 — Rele TXK: oylik plan-grafik, topshiriqlar, ishchi tasdiqlashi,
-- rahbar (admin) qabul qilishi, kuzatuvchi roli.
--
-- Xavfsizlik modeli:
--   • Admin — Supabase Auth orqali kiradi (authenticated rol): txk_* jadvallarga
--     to'liq kirish RLS orqali, holat o'zgarishlari esa RPC orqali.
--   • Ishchi (mexanik) va kuzatuvchi — Supabase Auth'siz; login paytida
--     txk_sessions jadvalida token yaratiladi (30 kun faolsizlikdan keyin
--     eskiradi). Ular faqat token bilan SECURITY DEFINER funksiyalarni
--     chaqira oladi; jadvallarga to'g'ridan-to'g'ri kirish yo'q.
--   • Ishchi faqat o'ziga biriktirilgan topshiriqlarni ko'radi (server tekshiradi).
--   • 5 marta noto'g'ri parol → 15 daqiqa bloklash.
-- ════════════════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ── Relelar: tekshirish davriyligi (oy) ─────────────────────────────────────
alter table public.relays add column if not exists period_months integer
  check (period_months is null or period_months between 1 and 240);

-- ── Jadvallar ───────────────────────────────────────────────────────────────
create table if not exists public.txk_plans (
  id           bigint generated always as identity primary key,
  year         integer not null,
  month        integer not null check (month between 1 and 12),
  status       text    not null default 'draft' check (status in ('draft', 'approved', 'closed')),
  created_at   timestamptz not null default now(),
  approved_at  timestamptz,
  approved_by  text,
  unique (year, month)
);

create table if not exists public.txk_tasks (
  id             bigint generated always as identity primary key,
  plan_id        bigint not null references public.txk_plans(id) on delete cascade,
  relay_id       bigint not null references public.relays(id) on delete cascade,
  mexanik_id     text references public.mexaniklar(id) on delete set null,
  due_date       date,
  -- unassigned: planda, hali hech kimga berilmagan
  -- new / in_progress / pending_review / returned / accepted / failed — TZ 4-bo'lim
  -- removed: rahbar plandan sabab bilan olib tashlagan
  status         text not null default 'unassigned' check (status in
                   ('unassigned', 'new', 'in_progress', 'pending_review', 'returned', 'accepted', 'failed', 'removed')),
  carried_over   boolean not null default false,  -- muddati o'tib ketgan / oldingi oydan qolgan
  manual         boolean not null default false,  -- rahbar qo'lda qo'shgan
  change_reason  text,                            -- qo'lda qo'shish / olib tashlash sababi
  started_at     timestamptz,
  completed_at   timestamptz,
  result         text check (result is null or result in ('ok', 'faulty', 'adjusted')),
  measured       text,
  comment        text,
  fail_reason    text,
  review_comment text,
  reviewed_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (plan_id, relay_id)
);
create index if not exists txk_tasks_mexanik_idx on public.txk_tasks (mexanik_id, status);
create index if not exists txk_tasks_relay_idx   on public.txk_tasks (relay_id);

create table if not exists public.txk_observers (
  id            bigint generated always as identity primary key,
  name          text not null,
  username      text not null unique,
  password_hash text not null,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists public.txk_sessions (
  token       uuid primary key default gen_random_uuid(),
  role        text not null check (role in ('mexanik', 'observer')),
  subject_id  text not null,
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);
create index if not exists txk_sessions_subject_idx on public.txk_sessions (role, subject_id);

create table if not exists public.txk_login_attempts (
  key           text primary key,
  fails         integer not null default 0,
  locked_until  timestamptz
);

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table public.txk_plans          enable row level security;
alter table public.txk_tasks          enable row level security;
alter table public.txk_observers      enable row level security;
alter table public.txk_sessions       enable row level security;
alter table public.txk_login_attempts enable row level security;

drop policy if exists txk_plans_admin_read on public.txk_plans;
create policy txk_plans_admin_read on public.txk_plans for select to authenticated using (true);
drop policy if exists txk_tasks_admin_read on public.txk_tasks;
create policy txk_tasks_admin_read on public.txk_tasks for select to authenticated using (true);
drop policy if exists txk_observers_admin_read on public.txk_observers;
create policy txk_observers_admin_read on public.txk_observers for select to authenticated using (true);
-- Yozish faqat quyidagi funksiyalar orqali. txk_sessions va txk_login_attempts
-- uchun policy yo'q — hech kim to'g'ridan-to'g'ri o'qiy olmaydi.

-- password_hash admin uchun ham ko'rinmasin
-- (jadval darajasidagi SELECT olib tashlanadi, faqat xavfsiz ustunlar qaytariladi)
revoke all on public.txk_observers from anon, authenticated;
grant select (id, name, username, active, created_at) on public.txk_observers to authenticated;
revoke all on public.txk_sessions, public.txk_login_attempts from anon, authenticated;

-- ── Yordamchi funksiyalar ───────────────────────────────────────────────────
create or replace function public.txk_try_date(v text) returns date
language plpgsql stable as $$
begin
  return v::date;
exception when others then
  return null;
end $$;

create or replace function public.txk_require_admin() returns void
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
end $$;

create or replace function public.txk_session_subject(p_token uuid, p_role text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_subject text;
begin
  update txk_sessions set last_seen = now()
   where token = p_token and role = p_role and last_seen > now() - interval '30 days'
  returning subject_id into v_subject;
  if v_subject is null then
    raise exception 'SESSION_EXPIRED' using errcode = '28000';
  end if;
  return v_subject;
end $$;

create or replace function public.txk_log(p_actor_id text, p_actor_name text, p_action text, p_label text, p_details jsonb)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  -- details ustuni text yoki jsonb bo'lishi mumkin — ikkalasini ham qo'llab-quvvatlaymiz
  begin
    insert into activity_log (actor_id, actor_name, action, entity_type, entity_label, details)
    values (p_actor_id, p_actor_name, p_action, 'txk_task', p_label, p_details::text);
  exception when datatype_mismatch then
    insert into activity_log (actor_id, actor_name, action, entity_type, entity_label, details)
    values (p_actor_id, p_actor_name, p_action, 'txk_task', p_label, p_details);
  end;
exception when others then
  null; -- jurnal xatosi asosiy amalni to'xtatmasin
end $$;

create or replace function public.txk_relay_label(p_relay_id bigint) returns text
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(r.name, '') || ' (' || coalesce(r.num, '') || ')' from relays r where r.id = p_relay_id
$$;

-- Bloklash tekshiruvi: true = hozir bloklangan
create or replace function public.txk_is_locked(p_key text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from txk_login_attempts where key = p_key and locked_until > now())
$$;

create or replace function public.txk_register_fail(p_key text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v_fails integer; v_locked timestamptz;
begin
  select fails, locked_until into v_fails, v_locked from txk_login_attempts where key = p_key;
  if v_fails is null or (v_locked is not null and v_locked <= now()) then v_fails := 0; end if;
  v_fails := v_fails + 1;
  insert into txk_login_attempts (key, fails, locked_until)
  values (p_key, v_fails, case when v_fails >= 5 then now() + interval '15 minutes' end)
  on conflict (key) do update set fails = excluded.fails, locked_until = excluded.locked_until;
end $$;

-- ── Kirish / chiqish ────────────────────────────────────────────────────────
-- Xato bo'lsa exception emas, `error` maydoni qaytariladi — aks holda
-- noto'g'ri urinishlar hisobi tranzaksiya bilan birga bekor bo'lib ketadi.
create or replace function public.txk_mexanik_login(p_id text, p_username text, p_password text)
returns table (token uuid, id text, name text, error text)
language plpgsql security definer set search_path = public, extensions as $$
declare v_key text := 'mexanik:' || p_id; v_id text; v_name text; v_token uuid;
begin
  if txk_is_locked(v_key) then
    return query select null::uuid, null::text, null::text, 'LOCKED'::text; return;
  end if;
  select v.id::text, v.name::text into v_id, v_name
    from verify_mexanik_login(p_id, p_username, p_password) v limit 1;
  if v_id is null then
    perform txk_register_fail(v_key);
    return query select null::uuid, null::text, null::text, 'INVALID'::text; return;
  end if;
  delete from txk_login_attempts where key = v_key;
  insert into txk_sessions (role, subject_id) values ('mexanik', v_id) returning txk_sessions.token into v_token;
  return query select v_token, v_id, v_name, null::text;
end $$;

create or replace function public.txk_observer_login(p_username text, p_password text)
returns table (token uuid, id text, name text, error text)
language plpgsql security definer set search_path = public, extensions as $$
declare v_key text := 'observer:' || lower(p_username); o txk_observers; v_token uuid;
begin
  if txk_is_locked(v_key) then
    return query select null::uuid, null::text, null::text, 'LOCKED'::text; return;
  end if;
  select * into o from txk_observers
   where lower(username) = lower(p_username) and active
     and password_hash = crypt(p_password, password_hash);
  if o.id is null then
    perform txk_register_fail(v_key);
    return query select null::uuid, null::text, null::text, 'INVALID'::text; return;
  end if;
  delete from txk_login_attempts where key = v_key;
  insert into txk_sessions (role, subject_id) values ('observer', o.id::text) returning txk_sessions.token into v_token;
  return query select v_token, o.id::text, o.name, null::text;
end $$;

create or replace function public.txk_logout(p_token uuid) returns void
language sql security definer set search_path = public, extensions as $$
  delete from txk_sessions where token = p_token
$$;

-- ── Admin: kuzatuvchilar ────────────────────────────────────────────────────
create or replace function public.txk_admin_save_observer(p_id bigint, p_name text, p_username text, p_password text, p_active boolean)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint;
begin
  perform txk_require_admin();
  if p_password is not null and length(p_password) < 8 then
    raise exception 'PASSWORD_TOO_SHORT';
  end if;
  if p_id is null then
    if p_password is null then raise exception 'PASSWORD_REQUIRED'; end if;
    insert into txk_observers (name, username, password_hash, active)
    values (p_name, p_username, crypt(p_password, gen_salt('bf')), coalesce(p_active, true))
    returning id into v_id;
  else
    update txk_observers set
      name = p_name, username = p_username, active = coalesce(p_active, active),
      password_hash = case when p_password is null then password_hash else crypt(p_password, gen_salt('bf')) end
    where id = p_id returning id into v_id;
    if p_active is false or p_password is not null then
      delete from txk_sessions where role = 'observer' and subject_id = p_id::text;
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.txk_admin_delete_observer(p_id bigint) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform txk_require_admin();
  delete from txk_sessions where role = 'observer' and subject_id = p_id::text;
  delete from txk_observers where id = p_id;
end $$;

-- ── Admin: plan-grafik ──────────────────────────────────────────────────────
-- Oy uchun plan yaratadi (yoki qoralama bo'lsa yangi relelarni qo'shadi):
-- keyingi tekshirish sanasi shu oy oxirigacha bo'lgan barcha relelar.
-- Oy boshidan oldingi sanalar — muddati o'tgan (carried_over).
create or replace function public.txk_generate_plan(p_year integer, p_month integer)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_plan txk_plans; v_start date; v_end date; v_added integer;
begin
  perform txk_require_admin();
  v_start := make_date(p_year, p_month, 1);
  v_end   := (v_start + interval '1 month')::date;

  insert into txk_plans (year, month) values (p_year, p_month)
  on conflict (year, month) do nothing;
  select * into v_plan from txk_plans where year = p_year and month = p_month;
  if v_plan.status <> 'draft' then
    raise exception 'PLAN_NOT_DRAFT';
  end if;

  insert into txk_tasks (plan_id, relay_id, carried_over)
  select v_plan.id, r.id, txk_try_date(r.next_check::text) < v_start
    from relays r
   where txk_try_date(r.next_check::text) < v_end
  on conflict (plan_id, relay_id) do nothing;
  get diagnostics v_added = row_count;

  perform txk_log('admin', 'ADMIN', 'plan_generate', p_year || '-' || lpad(p_month::text, 2, '0'),
                  jsonb_build_object('added', v_added));
  return jsonb_build_object('plan_id', v_plan.id, 'added', v_added);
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
  if p_status = 'draft' and exists (select 1 from txk_tasks where plan_id = p_plan_id and status not in ('unassigned', 'removed')) then
    raise exception 'PLAN_HAS_ASSIGNED_TASKS';
  end if;
  update txk_plans set status = p_status,
    approved_at = case when p_status = 'approved' and v_old = 'draft' then now() else approved_at end,
    approved_by = case when p_status = 'approved' and v_old = 'draft' then 'ADMIN' else approved_by end
  where id = p_plan_id;
  perform txk_log('admin', 'ADMIN', 'plan_' || p_status, p_plan_id::text, null);
end $$;

create or replace function public.txk_add_relay(p_plan_id bigint, p_relay_id bigint, p_reason text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  perform txk_require_admin();
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  if (select status from txk_plans where id = p_plan_id) = 'closed' then raise exception 'PLAN_CLOSED'; end if;
  insert into txk_tasks (plan_id, relay_id, manual, change_reason)
  values (p_plan_id, p_relay_id, true, p_reason)
  on conflict (plan_id, relay_id) do update
    set status = 'unassigned', manual = true, change_reason = excluded.change_reason, updated_at = now()
    where txk_tasks.status = 'removed';
  perform txk_log('admin', 'ADMIN', 'task_add', txk_relay_label(p_relay_id), jsonb_build_object('reason', p_reason));
end $$;

create or replace function public.txk_remove_task(p_task_id bigint, p_reason text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v txk_tasks;
begin
  perform txk_require_admin();
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  select * into v from txk_tasks where id = p_task_id for update;
  if v.status not in ('unassigned', 'new', 'failed') then raise exception 'BAD_TRANSITION'; end if;
  update txk_tasks set status = 'removed', change_reason = p_reason, mexanik_id = null, updated_at = now()
   where id = p_task_id;
  perform txk_log('admin', 'ADMIN', 'task_remove', txk_relay_label(v.relay_id), jsonb_build_object('reason', p_reason));
end $$;

-- Biriktirish yoki boshqa ishchiga qayta biriktirish (plan tasdiqlangan bo'lishi shart)
create or replace function public.txk_assign(p_task_ids bigint[], p_mexanik_id text, p_due date)
returns integer language plpgsql security definer set search_path = public, extensions as $$
declare v_count integer;
begin
  perform txk_require_admin();
  if p_mexanik_id is null then raise exception 'MEXANIK_REQUIRED'; end if;
  update txk_tasks t set
      mexanik_id = p_mexanik_id,
      due_date = coalesce(p_due, t.due_date),
      status = 'new', started_at = null, updated_at = now()
    from txk_plans p
   where t.plan_id = p.id and p.status = 'approved'
     and t.id = any(p_task_ids)
     and t.status in ('unassigned', 'new', 'in_progress', 'returned', 'failed');
  get diagnostics v_count = row_count;
  perform txk_log('admin', 'ADMIN', 'task_assign', p_mexanik_id,
                  jsonb_build_object('count', v_count, 'due', p_due));
  return v_count;
end $$;

-- Rahbar qarori: qabul qilish yoki izoh bilan qaytarish.
-- Qabul qilinganda relening oxirgi/keyingi tekshirish sanasi yangilanadi.
create or replace function public.txk_review(p_task_id bigint, p_accept boolean, p_comment text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v txk_tasks; r relays; v_done date; v_last date; v_next date; v_new_next date;
begin
  perform txk_require_admin();
  select * into v from txk_tasks where id = p_task_id for update;
  if v.status <> 'pending_review' then raise exception 'BAD_TRANSITION'; end if;

  if not p_accept then
    if coalesce(trim(p_comment), '') = '' then raise exception 'REASON_REQUIRED'; end if;
    update txk_tasks set status = 'returned', review_comment = p_comment, reviewed_at = now(), updated_at = now()
     where id = p_task_id;
    perform txk_log('admin', 'ADMIN', 'task_return', txk_relay_label(v.relay_id), jsonb_build_object('comment', p_comment));
    return;
  end if;

  update txk_tasks set status = 'accepted', review_comment = nullif(trim(coalesce(p_comment, '')), ''),
         reviewed_at = now(), updated_at = now()
   where id = p_task_id;

  select * into r from relays where id = v.relay_id for update;
  v_done := coalesce(v.completed_at, now())::date;
  v_last := txk_try_date(r.last_check::text);
  v_next := txk_try_date(r.next_check::text);
  if r.period_months is not null then
    v_new_next := (v_done + make_interval(months => r.period_months))::date;
  elsif v_last is not null and v_next is not null and v_next > v_last then
    v_new_next := v_done + (v_next - v_last);       -- avvalgi oraliqni saqlaymiz
  else
    v_new_next := (v_done + interval '12 months')::date;
  end if;
  update relays set last_check = v_done, next_check = v_new_next where id = v.relay_id;

  -- Shu rele uchun boshqa planlardagi ochiq topshiriqlar endi keraksiz
  update txk_tasks set status = 'removed', change_reason = 'Boshqa topshiriq orqali bajarildi (#' || p_task_id || ')',
         updated_at = now()
   where relay_id = v.relay_id and id <> p_task_id
     and status in ('unassigned', 'new', 'in_progress', 'returned', 'failed');

  perform txk_log('admin', 'ADMIN', 'task_accept', txk_relay_label(v.relay_id),
                  jsonb_build_object('last_check', v_done, 'next_check', v_new_next));
end $$;

-- ── Ishchi ──────────────────────────────────────────────────────────────────
-- Ishchiga tegishli topshiriqlar: ochiq ishlar + so'nggi 60 kunda yopilganlar.
create or replace function public.txk_worker_tasks(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.due_date nulls last, x.id)
    from (
      select t.id, t.plan_id, p.year, p.month, t.relay_id, t.due_date, t.status, t.carried_over,
             t.started_at, t.completed_at, t.result, t.measured, t.comment, t.fail_reason,
             t.review_comment, t.reviewed_at, t.updated_at,
             r.name as relay_name, r.num as relay_num, r.stativ as relay_stativ,
             r.station_id, s.name as station_name, r.manzil as relay_manzil, r.object as relay_object,
             r.last_check, r.next_check,
             (select jsonb_build_object('result', pt.result, 'completed_at', pt.completed_at, 'comment', pt.comment)
                from txk_tasks pt where pt.relay_id = t.relay_id and pt.status = 'accepted' and pt.id <> t.id
               order by pt.completed_at desc nulls last limit 1) as previous
        from txk_tasks t
        join txk_plans p on p.id = t.plan_id
        join relays r on r.id = t.relay_id
        left join stations s on s.id = r.station_id
       where t.mexanik_id = v_mex
         and p.status in ('approved', 'closed')
         and (t.status in ('new', 'in_progress', 'returned', 'pending_review')
              or (t.status in ('accepted', 'failed') and t.updated_at > now() - interval '60 days'))
    ) x
  ), '[]'::jsonb);
end $$;

-- Ishchi amali. Offline navbatdan qayta yuborilsa ham xavfsiz (idempotent).
-- p_action: start | complete | fail
create or replace function public.txk_worker_action(p_token uuid, p_task_id bigint, p_action text, p_payload jsonb, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_name text; v txk_tasks; v_at timestamptz;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  select name into v_name from mexaniklar where id = v_mex;
  select * into v from txk_tasks where id = p_task_id for update;
  if v.id is null or v.mexanik_id is distinct from v_mex then
    return jsonb_build_object('ok', false, 'error', 'NOT_YOUR_TASK');
  end if;
  -- Qurilma soati noto'g'ri bo'lsa kelajakdagi vaqtni qabul qilmaymiz
  v_at := least(coalesce(p_at, now()), now());

  if p_action = 'start' then
    if v.status = 'in_progress' then return jsonb_build_object('ok', true, 'status', v.status); end if;
    if v.status not in ('new', 'returned') then return jsonb_build_object('ok', false, 'error', 'BAD_TRANSITION', 'status', v.status); end if;
    update txk_tasks set status = 'in_progress', started_at = v_at, updated_at = now() where id = p_task_id;

  elsif p_action = 'complete' then
    if v.status = 'pending_review' then return jsonb_build_object('ok', true, 'status', v.status); end if;
    if v.status not in ('new', 'in_progress', 'returned') then return jsonb_build_object('ok', false, 'error', 'BAD_TRANSITION', 'status', v.status); end if;
    if coalesce(p_payload->>'result', '') not in ('ok', 'faulty', 'adjusted') then
      return jsonb_build_object('ok', false, 'error', 'RESULT_REQUIRED');
    end if;
    update txk_tasks set status = 'pending_review',
        started_at = coalesce(started_at, v_at), completed_at = v_at,
        result = p_payload->>'result',
        measured = nullif(trim(coalesce(p_payload->>'measured', '')), ''),
        comment = nullif(trim(coalesce(p_payload->>'comment', '')), ''),
        fail_reason = null, updated_at = now()
     where id = p_task_id;

  elsif p_action = 'fail' then
    if v.status = 'failed' then return jsonb_build_object('ok', true, 'status', v.status); end if;
    if v.status not in ('new', 'in_progress', 'returned') then return jsonb_build_object('ok', false, 'error', 'BAD_TRANSITION', 'status', v.status); end if;
    if coalesce(trim(p_payload->>'reason'), '') = '' then
      return jsonb_build_object('ok', false, 'error', 'REASON_REQUIRED');
    end if;
    update txk_tasks set status = 'failed', completed_at = v_at, fail_reason = trim(p_payload->>'reason'), updated_at = now()
     where id = p_task_id;
  else
    return jsonb_build_object('ok', false, 'error', 'UNKNOWN_ACTION');
  end if;

  perform txk_log(v_mex, coalesce(v_name, v_mex), 'task_' || p_action, txk_relay_label(v.relay_id), p_payload);
  select * into v from txk_tasks where id = p_task_id;
  return jsonb_build_object('ok', true, 'status', v.status);
end $$;

-- ── Kuzatuvchi (faqat o'qish) ───────────────────────────────────────────────
create or replace function public.txk_observer_data(p_token uuid, p_plan_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_plan_id bigint;
begin
  perform txk_session_subject(p_token, 'observer');
  v_plan_id := coalesce(p_plan_id, (
    select id from txk_plans order by year desc, month desc limit 1));
  return jsonb_build_object(
    'plans', coalesce((select jsonb_agg(row_to_json(p) order by p.year desc, p.month desc) from txk_plans p), '[]'::jsonb),
    'plan_id', v_plan_id,
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'relay_id', t.relay_id, 'mexanik_id', t.mexanik_id, 'due_date', t.due_date,
        'status', t.status, 'carried_over', t.carried_over, 'result', t.result,
        'completed_at', t.completed_at))
      from txk_tasks t where t.plan_id = v_plan_id), '[]'::jsonb)
  );
end $$;

-- ── Ruxsatlar ───────────────────────────────────────────────────────────────
revoke all on function public.txk_session_subject(uuid, text) from public, anon, authenticated;
revoke all on function public.txk_register_fail(text) from public, anon, authenticated;
revoke all on function public.txk_is_locked(text) from public, anon, authenticated;
revoke all on function public.txk_log(text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.txk_relay_label(bigint) from public, anon, authenticated;

grant execute on function public.txk_mexanik_login(text, text, text) to anon, authenticated;
grant execute on function public.txk_observer_login(text, text) to anon, authenticated;
grant execute on function public.txk_logout(uuid) to anon, authenticated;
grant execute on function public.txk_worker_tasks(uuid) to anon, authenticated;
grant execute on function public.txk_worker_action(uuid, bigint, text, jsonb, timestamptz) to anon, authenticated;
grant execute on function public.txk_observer_data(uuid, bigint) to anon, authenticated;

revoke all on function public.txk_admin_save_observer(bigint, text, text, text, boolean) from public, anon;
revoke all on function public.txk_admin_delete_observer(bigint) from public, anon;
revoke all on function public.txk_generate_plan(integer, integer) from public, anon;
revoke all on function public.txk_set_plan_status(bigint, text) from public, anon;
revoke all on function public.txk_add_relay(bigint, bigint, text) from public, anon;
revoke all on function public.txk_remove_task(bigint, text) from public, anon;
revoke all on function public.txk_assign(bigint[], text, date) from public, anon;
revoke all on function public.txk_review(bigint, boolean, text) from public, anon;
grant execute on function public.txk_admin_save_observer(bigint, text, text, text, boolean) to authenticated;
grant execute on function public.txk_admin_delete_observer(bigint) to authenticated;
grant execute on function public.txk_generate_plan(integer, integer) to authenticated;
grant execute on function public.txk_set_plan_status(bigint, text) to authenticated;
grant execute on function public.txk_add_relay(bigint, bigint, text) to authenticated;
grant execute on function public.txk_remove_task(bigint, text) to authenticated;
grant execute on function public.txk_assign(bigint[], text, date) to authenticated;
grant execute on function public.txk_review(bigint, boolean, text) to authenticated;
