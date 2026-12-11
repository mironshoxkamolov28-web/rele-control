-- ════════════════════════════════════════════════════════════════════════════
-- Rele turi: toifa (kontaktli → KIP SMB, kontaktsiz → GR ZAMENA) va muddat turi.
--   period_mode: 'fixed'    — kartadagi period_years (1, 3, 5, 10, 15)
--                'location' — "10/15 joyiga qarab": stansiyada 15, peregonda 10 yil
--                'burnout'  — "Kuyguncha": rejaga kirmaydi, sana qo'yilmaydi
-- Rele: joylashuv — 'stansiya' (15 yil) / 'peregon' (10 yil).
-- ════════════════════════════════════════════════════════════════════════════

alter table public.txk_relay_types add column if not exists toifa text;
alter table public.txk_relay_types drop constraint if exists txk_relay_types_toifa_check;
alter table public.txk_relay_types add constraint txk_relay_types_toifa_check check (toifa is null or toifa in ('kontaktli', 'kontaktsiz'));

alter table public.txk_relay_types add column if not exists period_mode text not null default 'fixed';
alter table public.txk_relay_types drop constraint if exists txk_relay_types_period_mode_check;
alter table public.txk_relay_types add constraint txk_relay_types_period_mode_check check (period_mode in ('fixed', 'location', 'burnout'));

alter table public.relays add column if not exists joylashuv text;
alter table public.relays drop constraint if exists relays_joylashuv_check;
alter table public.relays add constraint relays_joylashuv_check check (joylashuv is null or joylashuv in ('stansiya', 'peregon'));

-- Joylashuvni qo'lda kiritilgan sanalardan aniqlash: 15 yil → stansiya, 10 yil → peregon
-- (14/16 va 11 yil — sana kiritishdagi kichik xatolar deb hisoblanadi)
with iv as (
  select id, round((txk_try_date(next_check::text) - txk_try_date(last_check::text)) / 365.25) y
    from public.relays
   where txk_try_date(next_check::text) > txk_try_date(last_check::text)
)
update public.relays r
   set joylashuv = case when iv.y between 14 and 16 then 'stansiya' when iv.y between 10 and 11 then 'peregon' end
  from iv
 where iv.id = r.id and r.joylashuv is null and (iv.y between 14 and 16 or iv.y between 10 and 11);

-- Bitta turda ham 10, ham 15 yillik relelar bo'lsa — muddat "joyiga qarab" (taxminiy, admin tasdiqlaydi)
update public.txk_relay_types t
   set period_mode = 'location', period_years = null
 where t.period_auto
   and (select count(*) from public.relays r where r.name = t.type and r.joylashuv = 'stansiya') >= 2
   and (select count(*) from public.relays r where r.name = t.type and r.joylashuv = 'peregon') >= 2;

-- Rele tahrirlash funksiyasi joylashuvni ham saqlaydi.
-- p_joylashuv: null — o'zgartirilmaydi, '' — o'chiriladi, 'stansiya'/'peregon' — yoziladi.
drop function if exists public.update_relay_anon(bigint, text, text, text, text, date, date, text, text, text);
create or replace function public.update_relay_anon(
  p_id bigint, p_station_id text, p_name text, p_num text, p_stativ text default null,
  p_last_check date default null, p_next_check date default null, p_note text default null,
  p_object text default null, p_manzil text default null, p_joylashuv text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update relays set
    station_id = p_station_id, name = p_name, num = p_num, stativ = p_stativ,
    last_check = p_last_check, next_check = p_next_check, note = p_note,
    object = p_object, manzil = p_manzil,
    joylashuv = case when p_joylashuv is null then joylashuv when p_joylashuv = '' then null else p_joylashuv end
  where id = p_id;
end $$;
grant execute on function public.update_relay_anon(bigint, text, text, text, text, date, date, text, text, text, text) to anon, authenticated;
