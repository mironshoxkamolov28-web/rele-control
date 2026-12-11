-- ════════════════════════════════════════════════════════════════════════════
-- "Relelar haqida ma'lumot" — rele turlari ma'lumotnomasi (har bir tur kartasi).
--   type          — turning to'g'ri nomi (relays.name bilan bir xil, masalan "ИМШ1-0.3")
--   aliases       — admin qo'shgan boshqa yozilishlari (masalan "ЗБДСШ" → "ЗБ-ДСШ")
--   period_years  — necha yilda bir marta tekshiriladi
--   period_auto   — muddat relelar sanalaridan taxmin qilingan (admin hali tasdiqlamagan)
--   roles         — kim tekshiradi: elektromontyor / elektromexanik / pravaplombir
--   specs         — texnik xarakteristikalar: [{ "k": "Род тока", "v": "постоянный" }, ...]
-- O'qish — hammaga (ishchi telefonida xarakteristikalar ko'rinadi), o'zgartirish — faqat admin.
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists public.txk_relay_types (
  type          text primary key,
  aliases       text[]  not null default '{}',
  period_years  numeric(4,1) check (period_years is null or (period_years > 0 and period_years <= 50)),
  period_auto   boolean not null default true,
  roles         text[]  not null default '{}'
                check (roles <@ array['elektromontyor', 'elektromexanik', 'pravaplombir']::text[]),
  specs         jsonb   not null default '[]'::jsonb,
  updated_at    timestamptz not null default now(),
  updated_by    text
);

alter table public.txk_relay_types enable row level security;
drop policy if exists txk_relay_types_read on public.txk_relay_types;
create policy txk_relay_types_read on public.txk_relay_types for select to anon, authenticated using (true);
drop policy if exists txk_relay_types_admin_insert on public.txk_relay_types;
create policy txk_relay_types_admin_insert on public.txk_relay_types for insert to authenticated with check (is_admin());
drop policy if exists txk_relay_types_admin_update on public.txk_relay_types;
create policy txk_relay_types_admin_update on public.txk_relay_types for update to authenticated using (is_admin()) with check (is_admin());
drop policy if exists txk_relay_types_admin_delete on public.txk_relay_types;
create policy txk_relay_types_admin_delete on public.txk_relay_types for delete to authenticated using (is_admin());

revoke all on public.txk_relay_types from anon, authenticated;
grant select on public.txk_relay_types to anon, authenticated;
grant insert, update, delete on public.txk_relay_types to authenticated;

-- Bazadagi barcha rele nomlari uchun karta. Muddat — oxirgi va keyingi tekshirish orasidagi
-- yillarning eng ko'p uchraydigan qiymati (taxminiy, admin tasdiqlaydi).
insert into public.txk_relay_types (type, period_years, period_auto)
select r.name,
       mode() within group (order by case
         when txk_try_date(r.next_check::text) > txk_try_date(r.last_check::text)
         then greatest(1, round((txk_try_date(r.next_check::text) - txk_try_date(r.last_check::text)) / 365.25))
       end),
       true
  from public.relays r
 where coalesce(trim(r.name), '') <> ''
 group by r.name
on conflict (type) do nothing;
