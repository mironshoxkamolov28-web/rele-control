-- Yangi Supabase loyihalarida jadvallarga ruxsatlar avtomatik berilmaydi.
-- Admin (authenticated) reja jadvallarini o'qiydi; kimni nima o'qishi RLS qoidalari bilan cheklangan.
grant select on public.txk_plans, public.txk_plan_items, public.txk_quotas, public.txk_jobs, public.txk_plan_relays
  to authenticated;
