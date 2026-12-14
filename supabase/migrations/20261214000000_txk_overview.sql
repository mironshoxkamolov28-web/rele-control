-- ── Umumiy holat: rahbariyat (va admin) uchun relelar soni stansiyalar bo'yicha ──
-- Faqat o'qiydi (kuzatuvchi sessiyasining last_seen vaqti yangilanadi — shuning uchun "stable" emas).
-- Holat ilovadagi getRelayStatusFromDate bilan bir xil: muddati o'tgan (< bugun) = red, 30 kun ichida = yellow.
-- KIP SMB / GR ZAMENA (zaxira) stansiyalarida faqat jami soni beriladi.

create or replace function public.txk_overview_data(p_token uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_today date := (now() at time zone 'Asia/Tashkent')::date;
begin
  if p_token is not null then
    perform txk_session_subject(p_token, 'observer');
  else
    perform txk_require_admin();
  end if;

  return (
    with r as (
      select r.id, r.name, r.num, r.stativ, r.station_id, s.name sname,
             txk_is_excluded_station(r.station_id, s.name) reserve,
             txk_try_date(r.next_check::text) nc
        from relays r join stations s on s.id = r.station_id
       where s.id <> 'admin'
    ), x as (
      select *, case when reserve or nc is null then 'green'
                     when nc < v_today then 'red'
                     when nc <= v_today + 30 then 'yellow'
                     else 'green' end st
        from r
    )
    select jsonb_build_object(
      'today', v_today,
      'stations', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'reserve', txk_is_excluded_station(s.id, s.name),
                 'total', coalesce(c.total, 0), 'yellow', coalesce(c.yellow, 0), 'red', coalesce(c.red, 0)) order by s.name)
          from stations s
          left join (select station_id, count(*) total, count(*) filter (where st = 'yellow') yellow, count(*) filter (where st = 'red') red
                       from x group by station_id) c on c.station_id = s.id
         where s.id <> 'admin'), '[]'::jsonb),
      'relays', coalesce((
        select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'num', num, 'stativ', stativ, 'station_id', station_id,
                 'next_check', nc, 'status', st) order by nc)
          from x where st <> 'green'), '[]'::jsonb)
    ) from (select 1) one
  );
end $$;

revoke all on function public.txk_overview_data(uuid) from public;
grant execute on function public.txk_overview_data(uuid) to anon, authenticated;
