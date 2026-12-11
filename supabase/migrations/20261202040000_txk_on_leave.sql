-- ════════════════════════════════════════════════════════════════════════════
-- Ishchini "ta'tilda" deb belgilash: u biriktirish oynalarida va
-- pravaplombirga topshirish ro'yxatida chiqmaydi.
-- ════════════════════════════════════════════════════════════════════════════

alter table public.mexaniklar add column if not exists on_leave boolean not null default false;
grant select (on_leave) on public.mexaniklar to anon, authenticated;
grant insert (on_leave), update (on_leave) on public.mexaniklar to authenticated;

-- Ishchi ma'lumotlari: topshirish ro'yxatidan ta'tildagi pravaplombirlar chiqariladi
create or replace function public.txk_worker_data(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_lav text; v_result jsonb;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  select lavozim into v_lav from mexaniklar where id = v_mex;

  with q as (
    select q.*, p.year, p.month
      from txk_quotas q join txk_plans p on p.id = q.plan_id
     where q.mexanik_id = v_mex and p.status = 'approved'
  ), my_jobs as (
    select j.*, r.num as relay_num, r.name as relay_name, r.stativ as relay_stativ,
           r.last_check, r.next_check,
           (select name from mexaniklar m where m.id = j.repairer_id) as repairer_name,
           (select name from mexaniklar m where m.id = j.plombir_id)  as plombir_name
      from txk_jobs j join relays r on r.id = j.relay_id
     where (j.repairer_id = v_mex or j.plombir_id = v_mex)
       and (j.status = 'repaired' or j.plan_id in (select plan_id from q) or j.updated_at > now() - interval '60 days')
  ), kip as (
    select r.id, r.num, r.name, r.stativ, r.last_check, r.next_check, txk_norm_type(r.name) as relay_type
      from relays r join stations s on s.id = r.station_id
     where txk_is_kip_station(s.id, s.name)
  )
  select jsonb_build_object(
    'lavozim', v_lav,
    'quotas', coalesce((select jsonb_agg(to_jsonb(q) order by q.due_date nulls last, q.relay_type) from q), '[]'::jsonb),
    'jobs',   coalesce((select jsonb_agg(to_jsonb(j) order by coalesce(j.closed_at, j.repaired_at, j.created_at) desc) from my_jobs j), '[]'::jsonb),
    'plombirs', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.name)
                            from mexaniklar m
                           where m.lavozim = 'pravaplombir' and not m.on_leave and m.id <> v_mex), '[]'::jsonb),
    'kip_relays', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id, 'num', k.num, 'name', k.name, 'stativ', k.stativ, 'last_check', k.last_check,
        'next_check', k.next_check, 'relay_type', k.relay_type,
        'taken_plans', (select jsonb_agg(distinct j.plan_id) from txk_jobs j
                         where j.relay_id = k.id and j.plan_id in (select plan_id from q))
      ) order by k.relay_type, k.num)
      from kip k where k.relay_type in (select relay_type from q)
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- Ta'tildagi pravaplombirga topshirib bo'lmaydi
create or replace function public.txk_worker_repair(
  p_token uuid, p_client_id text, p_plan_id bigint, p_relay_id bigint, p_plombir_id text, p_comment text, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_name text; v_type text; v_err text; v_id bigint;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  if exists (select 1 from txk_jobs where client_id = p_client_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if not exists (select 1 from mexaniklar where id = p_plombir_id and lavozim = 'pravaplombir' and not on_leave) then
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
  perform txk_log(v_mex, coalesce(v_name, v_mex), 'relay_repaired', txk_relay_label(p_relay_id),
                  jsonb_build_object('plombir', p_plombir_id));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
