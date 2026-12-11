-- ════════════════════════════════════════════════════════════════════════════
-- Rele turini normallashtirish: tire bilan/tiresiz yozilgan nomlar bitta tur.
--   "ТШ65" = "ТШ-65", "ДСШ12" = "ДСШ-12", "МТ1" = "МТ-1".
-- Qoida: nomda tire bo'lmasa — bosh harflar va birinchi raqam orasiga tire qo'yiladi.
-- Tire bor nomlar o'zgarmaydi ("КШ1-280"). Ilovadagi txkType() bilan bir xil.
-- Mavjud reja, sonlar va ishlar yangi nomlarga ko'chiriladi (dublikatlar qo'shiladi).
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.txk_norm_type(p text) returns text
language plpgsql immutable as $$
declare n text;
begin
  n := regexp_replace(coalesce(p, ''), '\s+', '', 'g');
  n := regexp_replace(n, '[‐‑‒–—―−]', '-', 'g');
  n := upper(n);
  n := translate(n, 'абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳ', 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯЎҚҒҲ');
  if n ~ '[А-ЯЁ]' and n ~ '[A-Z]' then
    n := translate(n, 'ABEKMHOPCTXY', 'АВЕКМНОРСТХУ');
  end if;
  if position('-' in n) = 0 then
    n := regexp_replace(n, '^([^0-9]+)([0-9])', '\1-\2');
  end if;
  return coalesce(nullif(n, ''), '—');
end $$;

-- ── Mavjud ma'lumotlarni yangi nomlarga ko'chirish ──────────────────────────
-- Reja qatorlari: bir xil bo'lib qolganlarini qo'shib birlashtiramiz
drop table if exists _items;
create temp table _items as
with norm as (
  select i.*, txk_norm_type(i.relay_type) as t from public.txk_plan_items i
), st as (
  select plan_id, t, jsonb_object_agg(k, v) as stations
    from (select n.plan_id, n.t, e.key as k, sum(e.value::int) as v
            from norm n, jsonb_each_text(n.stations) e
           group by n.plan_id, n.t, e.key) x
   group by plan_id, t
), sums as (
  select plan_id, t, sum(due_count)::int as due_count, sum(overdue_count)::int as overdue_count,
         sum(adjust)::int as adjust, string_agg(adjust_reason, '; ') as adjust_reason
    from norm group by plan_id, t
)
select s.plan_id, s.t, s.due_count, s.overdue_count, s.adjust, s.adjust_reason, coalesce(st.stations, '{}'::jsonb) as stations
  from sums s left join st on st.plan_id = s.plan_id and st.t = s.t;
delete from public.txk_plan_items;
insert into public.txk_plan_items (plan_id, relay_type, due_count, overdue_count, adjust, adjust_reason, stations)
select plan_id, t, due_count, overdue_count, adjust, adjust_reason, stations from _items;

-- Ishchilarga berilgan sonlar
drop table if exists _quotas;
create temp table _quotas as
select plan_id, mexanik_id, txk_norm_type(relay_type) as t, sum(quantity)::int as quantity, min(due_date) as due_date
  from public.txk_quotas group by plan_id, mexanik_id, txk_norm_type(relay_type);
delete from public.txk_quotas;
insert into public.txk_quotas (plan_id, mexanik_id, relay_type, quantity, due_date)
select plan_id, mexanik_id, t, quantity, due_date from _quotas;

-- Ishlar
update public.txk_jobs set relay_type = txk_norm_type(relay_type) where relay_type <> txk_norm_type(relay_type);

drop table if exists _items;
drop table if exists _quotas;
