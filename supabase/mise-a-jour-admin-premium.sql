-- =====================================================================
-- Yaltis by Madeyla : les comptes administrateurs n'ont jamais d'essai
-- ni de date de fin. Leur boutique est en Premium illimité (vitrine comprise).
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- =====================================================================

-- Boutique d'un compte administrateur ?
create or replace function public.is_admin_shop(p_shop uuid) returns boolean
language sql stable security definer set search_path = public, auth as $$
  select exists (
    select 1 from auth.users u join public.admins a on a.email = lower(u.email)
    where u.id = p_shop
  );
$$;

-- Les boutiques des administrateurs passent en Premium sans date de fin
alter table public.shops disable trigger user;
update public.shops set plan = 'premium', plan_until = null
 where public.is_admin_shop(user_id);
alter table public.shops enable trigger user;

-- À la création d'une boutique : essai de 7 jours, sauf pour un administrateur
create or replace function public.protect_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if public.is_admin_shop(new.user_id) then
      new.plan := 'premium';
      new.plan_until := null;
    elsif not public.is_admin() or new.plan_until is null then
      new.plan := 'trial';
      new.plan_until := current_date + 6;
    end if;
    return new;
  end if;
  if public.is_admin() then return new; end if;
  new.plan := old.plan;
  new.plan_until := old.plan_until;
  return new;
end $$;
