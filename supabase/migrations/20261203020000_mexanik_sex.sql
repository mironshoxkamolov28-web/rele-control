-- Ishchining sexi: 'kip-smb' (kontaktli relelar) yoki 'grzamena' (kontaktsiz relelar).
-- Qiymatlar zaxira stansiyalarining id'si bilan bir xil.
alter table public.mexaniklar add column if not exists sex text;
alter table public.mexaniklar drop constraint if exists mexaniklar_sex_check;
alter table public.mexaniklar add constraint mexaniklar_sex_check check (sex is null or sex in ('kip-smb', 'grzamena'));

-- Mavjud ishchilar — qog'ozdagi "КИП СМБ цехининг иш режаси" bo'yicha KIP SMB
update public.mexaniklar set sex = 'kip-smb' where sex is null;

-- mexaniklar jadvalida ruxsatlar ustun darajasida
grant select (sex) on public.mexaniklar to anon, authenticated;
grant insert (sex), update (sex) on public.mexaniklar to authenticated;
