-- Kartasida pravaplombir belgilanmagan turni ta'mirlovchining o'zi yopadi (GR ZAMENA: ПР-5А, ПР-2А, ПР-3А).
-- Ishchi telefoniga tur kartasidagi "Kim tekshiradi" ham yuboriladi.

create or replace function public.txk_worker_data(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_lav text; v_sex text; v_result jsonb;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  select lavozim, coalesce(sex, 'kip-smb') into v_lav, v_sex from mexaniklar where id = v_mex;

  with q as (
    select q.*, p.year, p.month
      from txk_quotas q join txk_plans p on p.id = q.plan_id
     where q.mexanik_id = v_mex and p.status = 'approved'
  ), my_jobs as (
    select j.*, r.num as relay_num, r.name as relay_name, r.stativ as relay_stativ, r.joylashuv as relay_joylashuv,
           r.last_check, r.next_check,
           (select name from mexaniklar m where m.id = j.repairer_id) as repairer_name,
           (select name from mexaniklar m where m.id = j.plombir_id)  as plombir_name
      from txk_jobs j join relays r on r.id = j.relay_id
     where (j.repairer_id = v_mex or j.plombir_id = v_mex)
       and (j.status = 'repaired' or j.plan_id in (select plan_id from q) or j.updated_at > now() - interval '60 days')
  ), kip as (
    select r.id, r.num, r.name, r.stativ, r.joylashuv, r.last_check, r.next_check, txk_norm_type(r.name) as relay_type
      from relays r where r.station_id = v_sex
  )
  select jsonb_build_object(
    'lavozim', v_lav,
    'sex', v_sex,
    'quotas', coalesce((select jsonb_agg(to_jsonb(q) order by q.due_date nulls last, q.relay_type) from q), '[]'::jsonb),
    'jobs',   coalesce((select jsonb_agg(to_jsonb(j) order by coalesce(j.closed_at, j.repaired_at, j.created_at) desc) from my_jobs j), '[]'::jsonb),
    'plombirs', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.name)
                            from mexaniklar m
                           where m.lavozim = 'pravaplombir' and not m.on_leave and m.id <> v_mex
                             and coalesce(m.sex, 'kip-smb') = v_sex), '[]'::jsonb),
    -- Ishchining turlari kartalari (xarakteristikalar, muddat) — telefonda ko'rsatish uchun
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', ty.type, 'specs', ty.specs, 'period_mode', ty.period_mode,
                          'period_years', ty.period_years, 'toifa', ty.toifa, 'roles', ty.roles))
                         from txk_relay_types ty where ty.type in (select relay_type from q)), '[]'::jsonb),
    'kip_relays', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id, 'num', k.num, 'name', k.name, 'stativ', k.stativ, 'joylashuv', k.joylashuv, 'last_check', k.last_check,
        'next_check', k.next_check, 'relay_type', k.relay_type,
        'taken_plans', (select jsonb_agg(distinct j.plan_id) from txk_jobs j
                         where j.relay_id = k.id and j.plan_id in (select plan_id from q))
      ) order by k.relay_type, k.num)
      from kip k where k.relay_type in (select relay_type from q)
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

create or replace function public.txk_worker_close(
  p_token uuid, p_client_id text, p_job_id bigint, p_plan_id bigint, p_relay_id bigint,
  p_result text, p_measured text, p_comment text, p_num text, p_stativ text, p_at timestamptz, p_joylashuv text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_mex text; v_name text; v_lav text; j txk_jobs; v_type text; v_err text; v_at timestamptz; v_names text; v_next date;
begin
  v_mex := txk_session_subject(p_token, 'mexanik');
  select name, lavozim into v_name, v_lav from mexaniklar where id = v_mex;
  -- Yopish: pravaplombir, yoki kartasida pravaplombir belgilanmagan turda — ta'mirlovchining o'zi
  -- (masalan GR ZAMENA'da ПР-5А: elektromexanik o'zi tekshirib yopadi)
  if not txk_is_plombir(v_lav) then
    if p_job_id is not null then return jsonb_build_object('ok', false, 'error', 'NOT_PLOMBIR'); end if;
    if exists (select 1 from relays r join txk_relay_types ty on ty.type = txk_norm_type(r.name)
                where r.id = p_relay_id and 'pravaplombir' = any(ty.roles)) then
      return jsonb_build_object('ok', false, 'error', 'NOT_PLOMBIR');
    end if;
  end if;
  if exists (select 1 from txk_jobs where close_client_id = p_client_id or (p_job_id is null and client_id = p_client_id)) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if p_result not in ('ok', 'faulty', 'adjusted') then return jsonb_build_object('ok', false, 'error', 'RESULT_REQUIRED'); end if;
  v_at := least(coalesce(p_at, now()), now());

  if p_job_id is not null then
    select * into j from txk_jobs where id = p_job_id for update;
    if j.id is null or j.plombir_id is distinct from v_mex then return jsonb_build_object('ok', false, 'error', 'NOT_YOUR_TASK'); end if;
    if j.status = 'closed' then return jsonb_build_object('ok', true, 'duplicate', true); end if;
    update txk_jobs set status = 'closed', result = p_result,
        measured = nullif(trim(coalesce(p_measured, '')), ''), comment = nullif(trim(coalesce(p_comment, '')), ''),
        closed_at = v_at, close_client_id = p_client_id, updated_at = now()
     where id = p_job_id returning * into j;
  else
    select o_type, o_error into v_type, v_err from txk_check_kip_quota(v_mex, p_plan_id, p_relay_id);
    if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
    begin
      insert into txk_jobs (plan_id, relay_id, relay_type, plombir_id, status, result, measured, comment, closed_at, client_id, close_client_id)
      values (p_plan_id, p_relay_id, v_type, v_mex, 'closed', p_result,
              nullif(trim(coalesce(p_measured, '')), ''), nullif(trim(coalesce(p_comment, '')), ''), v_at, p_client_id, p_client_id)
      returning * into j;
    exception when unique_violation then
      return jsonb_build_object('ok', false, 'error', 'ALREADY_CHECKED');
    end;
  end if;

  select string_agg(n, ', ') into v_names from (
    select (select name from mexaniklar where id = j.repairer_id) as n where j.repairer_id is not null
    union all select v_name) x where n is not null;
  v_next := txk_apply_close(j.relay_id, v_at::date, v_names, p_result = 'faulty', p_num, p_stativ, p_joylashuv);
  perform txk_log(v_mex, coalesce(v_name, v_mex), 'relay_closed', txk_relay_label(j.relay_id),
                  jsonb_build_object('result', p_result, 'next_check', v_next, 'repairer', j.repairer_id));
  return jsonb_build_object('ok', true, 'id', j.id, 'next_check', v_next);
end $$;
