-- =====================================================================
-- Yakodiay : mise à jour du 8 décembre
-- La vitrine publique ne s'ouvre qu'avec l'abonnement Premium payé
-- (plus pendant l'essai gratuit).
-- À exécuter une fois dans Supabase > SQL Editor, APRÈS mise-a-jour-7-decembre.sql
-- =====================================================================
create or replace function public.is_premium(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select plan = 'premium' and (plan_until is null or plan_until >= current_date)
                   from public.shops where user_id = p_shop), false);
$$;
grant execute on function public.is_premium(uuid) to authenticated, anon;
