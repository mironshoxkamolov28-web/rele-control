-- Takroriy relelar o'chirilganda eski ID → qoldirilgan ID.
-- O'chirilgan nusxaning QR kodi skanerlansa, qoldirilgan rele ochiladi.

create table if not exists public.relay_redirects (
  old_id     bigint primary key,
  new_id     bigint not null,
  note       text,
  created_at timestamptz not null default now()
);
alter table public.relay_redirects enable row level security;
-- To'g'ridan-to'g'ri o'qish/yozish yo'q: faqat quyidagi funksiya orqali.
revoke all on public.relay_redirects from anon, authenticated;

-- Eski ID bo'yicha hozirgi (mavjud) relening ID'si; zanjir bo'lsa oxirigacha boradi.
create or replace function public.relay_redirect_target(p_id bigint)
returns bigint
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare v bigint := p_id; i int := 0;
begin
  while i < 10 loop
    if exists (select 1 from relays where id = v) then
      return case when v = p_id then null else v end;
    end if;
    select new_id into v from relay_redirects where old_id = v;
    if v is null then return null; end if;
    i := i + 1;
  end loop;
  return null;
end $function$;

revoke all on function public.relay_redirect_target(bigint) from public;
grant execute on function public.relay_redirect_target(bigint) to anon, authenticated;
