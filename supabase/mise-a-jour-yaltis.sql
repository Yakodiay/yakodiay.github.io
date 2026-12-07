-- =====================================================================
-- Yaltis by Madeyla : mise à jour
-- 1. conseil@madeyla.com devient administrateur
-- 2. L'administrateur peut supprimer une boutique dont on n'a plus besoin
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- =====================================================================
insert into public.admins (email) values ('conseil@madeyla.com') on conflict do nothing;

-- Supprime définitivement une boutique : son compte et toutes ses données
-- (produits, ventes, clients, prospects, équipe...). Impossible sur un compte administrateur.
create or replace function public.admin_delete_shop(p_shop uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
declare v_email text;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  if p_shop = auth.uid() then raise exception 'Vous ne pouvez pas supprimer votre propre compte.'; end if;
  select lower(email) into v_email from auth.users where id = p_shop;
  if not found then raise exception 'Boutique introuvable'; end if;
  if exists (select 1 from public.admins a where a.email = v_email) then
    raise exception 'Impossible de supprimer un compte administrateur.';
  end if;
  -- les tables de la boutique sont reliées au compte : tout part avec lui
  delete from auth.users where id = p_shop;
end $$;
revoke execute on function public.admin_delete_shop(uuid) from public, anon;
grant execute on function public.admin_delete_shop(uuid) to authenticated;

-- Recharge la liste des fonctions pour que le site les trouve tout de suite
notify pgrst, 'reload schema';
