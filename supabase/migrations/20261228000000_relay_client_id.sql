-- Yangi rele qo'shilganda dastur beradigan noyob belgi.
-- Internet yomonligida so'rov qayta yuborilsa ham, bir xil belgili rele ikkinchi marta yozilmaydi.
alter table public.relays add column if not exists client_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'relays_client_id_key') then
    alter table public.relays add constraint relays_client_id_key unique (client_id);
  end if;
end $$;
