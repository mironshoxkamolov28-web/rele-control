-- mexaniklar jadvalida ruxsatlar ustun darajasida berilgan — yangi `lavozim`
-- ustunini ham o'qish (login sahifasi, ishchi ro'yxati) va admin uchun
-- yozish ruxsatini beramiz.
grant select (lavozim) on public.mexaniklar to anon, authenticated;
grant insert (lavozim), update (lavozim) on public.mexaniklar to authenticated;
