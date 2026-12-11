-- ════════════════════════════════════════════════════════════════════════════
-- Reja faqat shu oyda muddati keladigan relelardan tuziladi.
-- Muddati o'tganlar oldingi oy rejasida bajarilgan (ta'mirlangan, almashtirishni
-- kutmoqda) — shuning uchun ular qayta qo'shilmaydi. Har bir rejaga kirgan
-- relelar txk_plan_relays'da saqlanadi; ixtiyoriy ravishda hech qaysi rejaga
-- kirmagan muddati o'tganlarni qo'shish mumkin (p_include_overdue).
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists public.txk_plan_relays (
  plan_id   bigint not null references public.txk_plans(id) on delete cascade,
  relay_id  bigint not null references public.relays(id) on delete cascade,
  overdue   boolean not null default false,
  primary key (plan_id, relay_id)
);
create index if not exists txk_plan_relays_relay_idx on public.txk_plan_relays (relay_id);
alter table public.txk_plan_relays enable row level security;
drop policy if exists txk_plan_relays_admin_read on public.txk_plan_relays;
create policy txk_plan_relays_admin_read on public.txk_plan_relays for select to authenticated using (true);

drop function if exists public.txk_generate_plan(integer, integer);

create or replace function public.txk_generate_plan(p_year integer, p_month integer, p_include_overdue boolean default false)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_plan txk_plans; v_start date; v_end date; v_types integer; v_total integer; v_over_skipped integer;
begin
  perform txk_require_admin();
  v_start := make_date(p_year, p_month, 1);
  v_end   := (v_start + interval '1 month')::date;

  insert into txk_plans (year, month) values (p_year, p_month) on conflict (year, month) do nothing;
  select * into v_plan from txk_plans where year = p_year and month = p_month;
  -- Qoralama va tasdiqlangan rejani qayta hisoblash mumkin (ishchilarga berilgan sonlar o'zgarmaydi)
  if v_plan.status = 'closed' then raise exception 'PLAN_CLOSED'; end if;

  -- Shu rejaga kiradigan relelar ro'yxatini qaytadan tuzamiz
  delete from txk_plan_relays where plan_id = v_plan.id;
  insert into txk_plan_relays (plan_id, relay_id, overdue)
  select v_plan.id, r.id, txk_try_date(r.next_check::text) < v_start
    from relays r left join stations s on s.id = r.station_id
   where not txk_is_excluded_station(r.station_id, s.name)
     and txk_try_date(r.next_check::text) < v_end
     and (
       txk_try_date(r.next_check::text) >= v_start
       or (p_include_overdue and not exists (
             select 1 from txk_plan_relays pr join txk_plans p on p.id = pr.plan_id
              where pr.relay_id = r.id and (p.year, p.month) < (p_year, p_month)))
     );

  select count(*) into v_over_skipped
    from relays r left join stations s on s.id = r.station_id
   where not txk_is_excluded_station(r.station_id, s.name)
     and txk_try_date(r.next_check::text) < v_start
     and not exists (select 1 from txk_plan_relays pr where pr.plan_id = v_plan.id and pr.relay_id = r.id);

  drop table if exists _due;
  create temp table _due on commit drop as
    select txk_norm_type(r.name) as t, r.station_id, pr.overdue
      from txk_plan_relays pr join relays r on r.id = pr.relay_id
     where pr.plan_id = v_plan.id;

  -- Avtomatik sonlarni yangilaymiz, qo'lda tuzatishlar (adjust) saqlanadi
  update txk_plan_items set due_count = 0, overdue_count = 0, stations = '{}'::jsonb where plan_id = v_plan.id;
  insert into txk_plan_items (plan_id, relay_type, due_count, overdue_count, stations)
  select v_plan.id, a.t, a.total, coalesce(o.cnt, 0), a.st
    from (select t, sum(c)::int as total, jsonb_object_agg(coalesce(station_id, '—'), c) as st
            from (select t, station_id, count(*)::int as c from _due group by t, station_id) ps
           group by t) a
    left join (select t, count(*)::int as cnt from _due where overdue group by t) o on o.t = a.t
  on conflict (plan_id, relay_type) do update
    set due_count = excluded.due_count, overdue_count = excluded.overdue_count, stations = excluded.stations;
  delete from txk_plan_items where plan_id = v_plan.id and due_count = 0 and adjust = 0;

  select count(*), coalesce(sum(due_count), 0) into v_types, v_total from txk_plan_items where plan_id = v_plan.id;
  perform txk_log('admin', 'ADMIN', 'plan_generate', p_year || '-' || lpad(p_month::text, 2, '0'),
                  jsonb_build_object('types', v_types, 'relays', v_total, 'include_overdue', p_include_overdue, 'overdue_skipped', v_over_skipped));
  return jsonb_build_object('plan_id', v_plan.id, 'types', v_types, 'relays', v_total, 'overdue_skipped', v_over_skipped);
end $$;

revoke all on function public.txk_generate_plan(integer, integer, boolean) from public, anon;
grant execute on function public.txk_generate_plan(integer, integer, boolean) to authenticated;

-- Mavjud rejani yangi qoida bilan qayta hisoblash uchun ilovada "Qayta hisoblash" tugmasini bosing.
