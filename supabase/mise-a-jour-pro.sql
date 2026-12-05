-- =====================================================================
-- Yakodiay : forfaits Gratuit / Pro
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- Gratuit : 30 produits, 1 vendeuse. Pro : illimité (activé par l'admin).
-- Seul l'administrateur peut changer le forfait d'une boutique.
-- =====================================================================
alter table public.shops add column if not exists plan text not null default 'free';
alter table public.shops add column if not exists plan_until date;
do $$ begin
  alter table public.shops add constraint shops_plan_check check (plan in ('free', 'pro'));
exception when duplicate_object then null; end $$;

-- Une boutique ne peut pas se mettre elle-même en Pro
create or replace function public.protect_plan() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.plan := 'free';
    new.plan_until := null;
  else
    new.plan := old.plan;
    new.plan_until := old.plan_until;
  end if;
  return new;
end $$;
drop trigger if exists shops_protect_plan on public.shops;
create trigger shops_protect_plan before insert or update on public.shops
  for each row execute function public.protect_plan();

create or replace function public.is_pro(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select plan = 'pro' and (plan_until is null or plan_until >= current_date)
                   from public.shops where user_id = p_shop), false);
$$;
grant execute on function public.is_pro(uuid) to authenticated;

-- Limites du forfait Gratuit
create or replace function public.limit_free_products() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pro(new.shop_id)
     and (select count(*) from public.products where shop_id = new.shop_id and not archived) >= 30 then
    raise exception 'Forfait Gratuit : 30 produits maximum. Passez au forfait Pro pour en ajouter davantage.';
  end if;
  return new;
end $$;
drop trigger if exists products_limit_free on public.products;
create trigger products_limit_free before insert on public.products
  for each row execute function public.limit_free_products();

create or replace function public.limit_free_staff() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pro(new.shop_id)
     and (select count(*) from public.staff where shop_id = new.shop_id and active) >= 1 then
    raise exception 'Forfait Gratuit : 1 vendeuse maximum. Passez au forfait Pro pour ajouter toute votre équipe.';
  end if;
  return new;
end $$;
drop trigger if exists staff_limit_free on public.staff;
create trigger staff_limit_free before insert on public.staff
  for each row execute function public.limit_free_staff();

-- Admin : activer / prolonger / arrêter le Pro d'une boutique
create or replace function public.admin_set_plan(p_shop uuid, p_months integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_until date;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  if p_months is null or p_months < 0 or p_months > 36 then raise exception 'Durée invalide.'; end if;
  if p_months = 0 then
    update public.shops set plan = 'free', plan_until = null where user_id = p_shop;
  else
    select greatest(current_date, coalesce(plan_until, current_date)) + make_interval(months => p_months)
      into v_until from public.shops where user_id = p_shop;
    if v_until is null then raise exception 'Boutique introuvable'; end if;
    update public.shops set plan = 'pro', plan_until = v_until where user_id = p_shop;
  end if;
  return (select jsonb_build_object('plan', plan, 'plan_until', plan_until) from public.shops where user_id = p_shop);
end $$;
revoke execute on function public.admin_set_plan(uuid, integer) from public, anon;
grant execute on function public.admin_set_plan(uuid, integer) to authenticated;

create or replace function public.admin_plans()
returns table (shop_id uuid, plan text, plan_until date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  return query select s.user_id, s.plan, s.plan_until from public.shops s;
end $$;
revoke execute on function public.admin_plans() from public, anon;
grant execute on function public.admin_plans() to authenticated;

-- Vitrine : indique si la boutique est Pro (pour retirer la mention Yakodiay)
create or replace function public.vitrine(p_slug text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', s.company,
    'phone', s.phone,
    'address', s.address,
    'message', s.vitrine_message,
    'pro', public.is_pro(s.user_id),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'price', p.price, 'photo', p.photo,
        'available', (p.stock is null or p.stock > 0),
        'new', p.created_at > now() - interval '7 days'
      ) order by p.created_at desc)
      from (select * from public.products
            where shop_id = s.user_id and not archived
            order by created_at desc limit 300) p
    ), '[]'::jsonb)
  )
  from public.shops s
  where s.vitrine and s.slug is not null and lower(s.slug) = lower(trim(p_slug))
  limit 1;
$$;
grant execute on function public.vitrine(text) to anon, authenticated;
