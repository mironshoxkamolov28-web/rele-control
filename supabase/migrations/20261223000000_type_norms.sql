-- Rele turi kartasi: ta'mirlash/tekshirish me'yoriy vaqti (daqiqada), lavozim bo'yicha.
-- Masalan: {"elektromontyor": 80, "elektromexanik": 30, "pravaplombir": 10}. Faqat ma'lumot uchun.

alter table public.txk_relay_types add column if not exists norms jsonb not null default '{}'::jsonb;

-- Ishchi telefoniga kartadagi vaqtlarni ham yuboramiz
create or replace function public.txk_worker_data(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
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
    -- Ishchining turlari kartalari (xarakteristikalar, muddat, me'yoriy vaqt) — telefonda ko'rsatish uchun
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', ty.type, 'specs', ty.specs, 'period_mode', ty.period_mode,
                          'period_years', ty.period_years, 'toifa', ty.toifa, 'roles', ty.roles, 'norms', ty.norms))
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
end $function$;
