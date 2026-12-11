-- ── Statistika: admin va kuzatuvchi (rahbariyat) uchun bitta o'qish funksiyasi ──
-- Ma'lumotni o'zgartirmaydi (faqat kuzatuvchi sessiyasining last_seen vaqti yangilanadi — shuning uchun "stable" emas). p_token berilsa — kuzatuvchi sessiyasi, bo'lmasa — admin (Supabase Auth).
-- Qaytaradi: tanlangan oy (ikkala sex) rejalari, topshiriqlar, ishlar; plombirda kutayotganlar;
-- keyingi 3 oy yuklamasi; muddati o'tgan relelar (stansiyalar bo'yicha).

create or replace function public.txk_stats_data(p_token uuid, p_year integer default null, p_month integer default null)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_year integer; v_month integer; v_start date; v_today date := (now() at time zone 'Asia/Tashkent')::date;
begin
  if p_token is not null then
    perform txk_session_subject(p_token, 'observer');
  else
    perform txk_require_admin();
  end if;

  if p_year is null or p_month is null then
    select year, month into v_year, v_month from txk_plans order by year desc, month desc limit 1;
    if v_year is null then v_year := extract(year from v_today); v_month := extract(month from v_today); end if;
  else
    v_year := p_year; v_month := p_month;
  end if;
  v_start := make_date(v_year, v_month, 1);

  return jsonb_build_object(
    'year', v_year, 'month', v_month, 'today', v_today,
    'months', coalesce((select jsonb_agg(jsonb_build_object('year', y, 'month', m) order by y desc, m desc)
                          from (select distinct year y, month m from txk_plans) x), '[]'::jsonb),
    'plans', coalesce((select jsonb_agg(to_jsonb(p)) from txk_plans p where p.year = v_year and p.month = v_month), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(to_jsonb(i)) from txk_plan_items i join txk_plans p on p.id = i.plan_id
                        where p.year = v_year and p.month = v_month), '[]'::jsonb),
    'quotas', coalesce((select jsonb_agg(to_jsonb(q)) from txk_quotas q join txk_plans p on p.id = q.plan_id
                         where p.year = v_year and p.month = v_month), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', j.id, 'plan_id', j.plan_id, 'relay_id', j.relay_id, 'relay_type', j.relay_type,
                 'repairer_id', j.repairer_id, 'repaired_at', j.repaired_at, 'plombir_id', j.plombir_id,
                 'status', j.status, 'result', j.result, 'closed_at', j.closed_at, 'relay_num', r.num))
               from txk_jobs j join txk_plans p on p.id = j.plan_id left join relays r on r.id = j.relay_id
              where p.year = v_year and p.month = v_month), '[]'::jsonb),
    -- Ta'mirlangan, lekin plombir hali yopmagan (qaysi oy rejasidan bo'lishidan qat'i nazar)
    'waiting', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', j.id, 'relay_type', j.relay_type, 'relay_num', r.num, 'repairer_id', j.repairer_id,
                 'plombir_id', j.plombir_id, 'repaired_at', j.repaired_at, 'sex', p.sex) order by j.repaired_at)
               from txk_jobs j join txk_plans p on p.id = j.plan_id left join relays r on r.id = j.relay_id
              where j.status = 'repaired'), '[]'::jsonb),
    -- Keyingi 3 oy: rejaga tushadigan relelar (plan-grafik qoidasi bilan bir xil: KIP/ZAMENA zaxirasi va "kuyguncha" kirmaydi)
    'forecast', coalesce((select jsonb_agg(jsonb_build_object('month', mon, 'sex', sex, 'type', t, 'count', c))
               from (select to_char(date_trunc('month', d), 'YYYY-MM') mon,
                            case ty.toifa when 'kontaktsiz' then 'grzamena' when 'kontaktli' then 'kip-smb' else 'none' end sex,
                            r.name t, count(*)::int c
                       from (select r.*, txk_try_date(r.next_check::text) d from relays r) r
                       left join stations s on s.id = r.station_id
                       left join txk_relay_types ty on ty.type = r.name
                      where not txk_is_excluded_station(r.station_id, s.name)
                        and coalesce(ty.period_mode, '') <> 'burnout'
                        and r.d >= (v_start + interval '1 month') and r.d < (v_start + interval '4 month')
                      group by 1, 2, 3) f), '[]'::jsonb),
    -- Bugungi kunda muddati o'tgan relelar — stansiyalar bo'yicha
    'overdue', coalesce((select jsonb_agg(jsonb_build_object('station_id', station_id, 'station', sname, 'sex', sex, 'count', c, 'oldest', oldest))
               from (select r.station_id, max(s.name) sname,
                            case ty.toifa when 'kontaktsiz' then 'grzamena' when 'kontaktli' then 'kip-smb' else 'none' end sex,
                            count(*)::int c, min(r.d) oldest
                       from (select r.*, txk_try_date(r.next_check::text) d from relays r) r
                       left join stations s on s.id = r.station_id
                       left join txk_relay_types ty on ty.type = r.name
                      where not txk_is_excluded_station(r.station_id, s.name)
                        and coalesce(ty.period_mode, '') <> 'burnout'
                        and r.d < v_today
                      group by r.station_id, 3) o), '[]'::jsonb)
  );
end $$;

revoke all on function public.txk_stats_data(uuid, integer, integer) from public;
grant execute on function public.txk_stats_data(uuid, integer, integer) to anon, authenticated;
