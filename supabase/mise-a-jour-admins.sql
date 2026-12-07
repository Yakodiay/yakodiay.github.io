-- =====================================================================
-- Yaltris by Madeyla : changement d'administrateur
-- 1. seynabou.mare7@gmail.com devient administratrice
-- 2. Le compte de la boutique « Vegeta » n'est plus administrateur
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- =====================================================================
insert into public.admins (email) values ('seynabou.mare7@gmail.com') on conflict do nothing;

delete from public.admins
 where email <> 'seynabou.mare7@gmail.com'
   and email in (
     select lower(u.email) from auth.users u
       join public.shops s on s.user_id = u.id
      where s.company ilike '%vegeta%'
   );

-- Si le compte seynabou.mare7@gmail.com existe déjà : Premium illimité
alter table public.shops disable trigger user;
update public.shops set plan = 'premium', plan_until = null
 where public.is_admin_shop(user_id);
alter table public.shops enable trigger user;

notify pgrst, 'reload schema';

-- Liste des administrateurs après la mise à jour
select email as administrateurs from public.admins order by email;
