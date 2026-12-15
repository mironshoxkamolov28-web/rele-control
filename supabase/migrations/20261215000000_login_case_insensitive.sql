-- Login: katta-kichik harf farqlanmaydi, boshi-oxiridagi bo'sh joy olib tashlanadi.
-- Parol avvalgidek aniq tekshiriladi.

create or replace function public.verify_mexanik_login(p_id text, p_username text, p_password text)
returns table(id text, name text, username text)
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
begin
  return query
    select m.id, m.name, m.username
    from mexaniklar m
    where m.id = p_id
      and lower(trim(m.username)) = lower(trim(p_username))
      and m.password_hash = crypt(p_password, m.password_hash);
end;
$function$;

create or replace function public.txk_observer_login(p_username text, p_password text)
returns table(token uuid, id text, name text, error text)
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
declare v_key text := 'observer:' || lower(trim(p_username)); o txk_observers; v_token uuid;
begin
  if txk_is_locked(v_key) then
    return query select null::uuid, null::text, null::text, 'LOCKED'::text; return;
  end if;
  select * into o from txk_observers
   where lower(trim(username)) = lower(trim(p_username)) and active
     and password_hash = crypt(p_password, password_hash);
  if o.id is null then
    perform txk_register_fail(v_key);
    return query select null::uuid, null::text, null::text, 'INVALID'::text; return;
  end if;
  delete from txk_login_attempts where key = v_key;
  insert into txk_sessions (role, subject_id) values ('observer', o.id::text) returning txk_sessions.token into v_token;
  return query select v_token, o.id::text, o.name, null::text;
end $function$;
