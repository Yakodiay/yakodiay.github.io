-- Yaltris V50 : avant de créer un compte, prévenir si l'entreprise existe déjà (éviter les comptes en double)
create or replace function public.company_taken(p_company text) returns boolean
language sql stable security definer set search_path = public as $$
  select length(public.company_key(p_company)) >= 3 and exists (
    select 1 from public.shops s
     where s.deleted_at is null and public.company_key(s.company) = public.company_key(p_company))
$$;
revoke all on function public.company_taken(text) from public;
grant execute on function public.company_taken(text) to anon, authenticated;
notify pgrst, 'reload schema';
select 'V50 installée : alerte entreprise déjà inscrite' as resultat;
