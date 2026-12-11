-- ════════════════════════════════════════════════════════════════════════════
-- Ikki rele turini birlashtirish (masalan "ИМШ-1700" → "ИМШ1-1700"). Faqat admin.
--   • relelar nomi yangi turga o'tadi (asl nom name_original'da saqlangan);
--   • eski nom yangi kartaning "boshqa yozilishlari"ga qo'shiladi, eski karta o'chadi;
--     yangi kartada bo'sh maydonlar (toifa, muddat, kim tekshiradi, xarakteristikalar) eski kartadan olinadi;
--   • rejadagi sonlar, ishchilarga berilgan sonlar va ishlar ham birlashtiriladi.
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.txk_merge_types(p_from text, p_to text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_relays integer; s txk_relay_types; it record; q record;
begin
  perform txk_require_admin();
  if p_from is null or p_to is null or p_from = p_to then raise exception 'BAD_MERGE'; end if;

  update relays set name = p_to where name = p_from;
  get diagnostics v_relays = row_count;

  -- Karta
  insert into txk_relay_types (type) values (p_to) on conflict (type) do nothing;
  select * into s from txk_relay_types where type = p_from;
  if s.type is not null then
    update txk_relay_types t set
      aliases = (select array_agg(distinct a) from unnest(t.aliases || s.aliases || array[p_from]) a where a is not null and a <> p_to),
      toifa = coalesce(t.toifa, s.toifa),
      roles = case when cardinality(t.roles) = 0 then s.roles else t.roles end,
      specs = case when jsonb_array_length(t.specs) = 0 then s.specs else t.specs end,
      period_years = case when t.period_mode = 'fixed' and t.period_years is null then s.period_years else t.period_years end,
      updated_at = now(), updated_by = 'ADMIN'
     where t.type = p_to;
    delete from txk_relay_types where type = p_from;
  else
    update txk_relay_types set aliases = (select array_agg(distinct a) from unnest(aliases || array[p_from]) a), updated_at = now()
     where type = p_to and not (p_from = any(aliases));
  end if;

  -- Reja qatorlari
  for it in select * from txk_plan_items where relay_type = p_from loop
    insert into txk_plan_items (plan_id, relay_type, due_count, overdue_count, adjust, adjust_reason, stations)
    values (it.plan_id, p_to, it.due_count, it.overdue_count, it.adjust, it.adjust_reason, it.stations)
    on conflict (plan_id, relay_type) do update set
      due_count = txk_plan_items.due_count + excluded.due_count,
      overdue_count = txk_plan_items.overdue_count + excluded.overdue_count,
      adjust = txk_plan_items.adjust + excluded.adjust,
      stations = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (
                    select key k, sum(value::int) v from (
                      select * from jsonb_each_text(txk_plan_items.stations) union all select * from jsonb_each_text(excluded.stations)) u
                    group by key) z);
    delete from txk_plan_items where id = it.id;
  end loop;

  -- Ishchilarga berilgan sonlar
  for q in select * from txk_quotas where relay_type = p_from loop
    insert into txk_quotas (plan_id, mexanik_id, relay_type, quantity, due_date)
    values (q.plan_id, q.mexanik_id, p_to, q.quantity, q.due_date)
    on conflict (plan_id, mexanik_id, relay_type) do update set quantity = txk_quotas.quantity + excluded.quantity, updated_at = now();
    delete from txk_quotas where id = q.id;
  end loop;

  update txk_jobs set relay_type = p_to, updated_at = now() where relay_type = p_from;

  perform txk_log('admin', 'ADMIN', 'type_merge', p_from || ' → ' || p_to, jsonb_build_object('relays', v_relays));
  return jsonb_build_object('relays', v_relays);
end $$;
revoke all on function public.txk_merge_types(text, text) from public, anon;
grant execute on function public.txk_merge_types(text, text) to authenticated;
