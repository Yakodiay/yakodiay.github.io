-- =====================================================================
-- Yakodiay : mise à jour du 7 décembre
-- 1. Abonnements : plus de forfait gratuit. 7 jours d'essai, puis
--    Pro (5 000 FCFA/mois) ou Premium (10 000 FCFA/mois, vitrine publique).
-- 2. Remise au moment de la vente
-- 3. Geste commercial après la vente (depuis la fiche client)
-- À exécuter une fois dans Supabase > SQL Editor, APRÈS mise-a-jour-pro.sql
-- et mise-a-jour-6-decembre.sql (sans risque si relancé)
-- =====================================================================

-- 1. Abonnements ---------------------------------------------------------
alter table public.shops drop constraint if exists shops_plan_check;
-- Les boutiques existantes en « gratuit » reçoivent 7 jours d'essai (aujourd'hui compris)
-- (le verrou des abonnements est coupé le temps de cette mise à jour)
alter table public.shops disable trigger user;
update public.shops set plan = 'trial', plan_until = current_date + 6
 where plan is null or plan not in ('trial', 'pro', 'premium');
alter table public.shops enable trigger user;
alter table public.shops alter column plan set default 'trial';
alter table public.shops add constraint shops_plan_check check (plan in ('trial', 'pro', 'premium'));

-- Une boutique ne peut pas changer elle-même son abonnement
create or replace function public.protect_plan() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.is_admin() then
    if tg_op = 'INSERT' and new.plan_until is null then
      new.plan := 'trial';
      new.plan_until := current_date + 6;
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.plan := 'trial';
    new.plan_until := current_date + 6;
  else
    new.plan := old.plan;
    new.plan_until := old.plan_until;
  end if;
  return new;
end $$;
drop trigger if exists shops_protect_plan on public.shops;
create trigger shops_protect_plan before insert or update on public.shops
  for each row execute function public.protect_plan();

-- Abonnement en cours (essai, Pro ou Premium) ?
create or replace function public.is_active(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select plan_until is null or plan_until >= current_date
                   from public.shops where user_id = p_shop), true);
$$;
grant execute on function public.is_active(uuid) to authenticated;

-- Gardé pour compatibilité : « Pro » = un abonnement en cours
create or replace function public.is_pro(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_active(p_shop);
$$;
grant execute on function public.is_pro(uuid) to authenticated;

-- Premium (ou essai) : vitrine publique
create or replace function public.is_premium(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select plan in ('premium', 'trial') and (plan_until is null or plan_until >= current_date)
                   from public.shops where user_id = p_shop), false);
$$;
grant execute on function public.is_premium(uuid) to authenticated, anon;

-- Abonnement terminé : on garde toutes les données, mais plus de nouvelles ventes,
-- de nouveaux produits ni de nouvelles vendeuses tant qu'il n'est pas renouvelé.
create or replace function public.require_active() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() or public.is_active(new.shop_id) then return new; end if;
  raise exception 'Votre essai gratuit ou votre abonnement est terminé. Choisissez Pro ou Premium dans Réglages pour continuer.';
end $$;

drop trigger if exists products_limit_free on public.products;
drop trigger if exists staff_limit_free on public.staff;
drop function if exists public.limit_free_products();
drop function if exists public.limit_free_staff();
drop trigger if exists products_require_active on public.products;
create trigger products_require_active before insert on public.products
  for each row execute function public.require_active();
drop trigger if exists staff_require_active on public.staff;
create trigger staff_require_active before insert on public.staff
  for each row execute function public.require_active();
drop trigger if exists sales_require_active on public.sales;
create trigger sales_require_active before insert on public.sales
  for each row execute function public.require_active();

-- Admin : activer / prolonger Pro ou Premium, ou arrêter l'abonnement
drop function if exists public.admin_set_plan(uuid, integer);
create or replace function public.admin_set_plan(p_shop uuid, p_plan text, p_months integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_old public.shops;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  if p_months is null or p_months < 0 or p_months > 36 then raise exception 'Durée invalide.'; end if;
  select * into v_old from public.shops where user_id = p_shop;
  if not found then raise exception 'Boutique introuvable'; end if;
  if p_months = 0 then
    update public.shops set plan_until = current_date - 1 where user_id = p_shop;
  else
    if p_plan not in ('pro', 'premium') then raise exception 'Abonnement inconnu.'; end if;
    update public.shops
       set plan = p_plan,
           plan_until = (case when v_old.plan = 'trial' then current_date
                             else greatest(current_date, coalesce(v_old.plan_until, current_date)) end)
                        + make_interval(months => p_months)
     where user_id = p_shop;
  end if;
  return (select jsonb_build_object('plan', plan, 'plan_until', plan_until) from public.shops where user_id = p_shop);
end $$;
revoke execute on function public.admin_set_plan(uuid, text, integer) from public, anon;
grant execute on function public.admin_set_plan(uuid, text, integer) to authenticated;

-- Vitrine publique : seulement pour Premium (et pendant l'essai)
create or replace function public.vitrine(p_slug text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', s.company,
    'phone', s.phone,
    'address', s.address,
    'message', s.vitrine_message,
    'pro', true,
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
    and public.is_premium(s.user_id)
  limit 1;
$$;
grant execute on function public.vitrine(text) to anon, authenticated;

-- 2. Remise et geste commercial -------------------------------------------
alter table public.sales add column if not exists discount integer not null default 0;
alter table public.sales add column if not exists goodwill integer not null default 0;
alter table public.sales add column if not exists goodwill_note text not null default '';
do $$ begin
  alter table public.sales add constraint sales_discount_check check (discount >= 0 and goodwill >= 0);
exception when duplicate_object then null; end $$;

drop function if exists public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text);
create or replace function public.create_sale(
  p_items            jsonb,
  p_customer_name    text,
  p_customer_phone   text default null,
  p_payment          text default 'especes',
  p_staff_id         uuid default null,
  p_client_ref       uuid default null,
  p_due_date         date default null,
  p_deposit          integer default 0,
  p_delivery         boolean default false,
  p_delivery_zone    text default '',
  p_delivery_address text default '',
  p_discount         integer default 0
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_shop  uuid := auth.uid();
  v_sale  public.sales;
  v_staff public.staff;
  v_prod  public.products;
  v_item  jsonb;
  v_qty   integer;
  v_num   integer;
  v_total integer := 0;
  v_phone text := public.norm_phone(p_customer_phone);
  v_name  text := trim(coalesce(p_customer_name, ''));
  v_zone  text := trim(coalesce(p_delivery_zone, ''));
  v_addr  text := trim(coalesce(p_delivery_address, ''));
  v_cust  uuid;
  v_disc  integer := coalesce(p_discount, 0);
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);

  if p_client_ref is not null then
    select * into v_sale from public.sales where shop_id = v_shop and client_ref = p_client_ref;
    if found then return public.sale_json(v_sale.id); end if;
  end if;

  if v_name = '' then raise exception 'Saisissez le nom du client.'; end if;
  if length(v_name) > 120 or length(v_zone) > 80 or length(v_addr) > 200 then raise exception 'Texte trop long.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Le panier est vide.';
  end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'Panier trop grand.'; end if;
  if p_payment not in ('especes', 'wave', 'orange_money', 'free_money', 'carte', 'credit') then
    raise exception 'Moyen de paiement inconnu.';
  end if;
  if coalesce(p_deposit, 0) < 0 then raise exception 'Acompte invalide.'; end if;
  if v_disc < 0 then raise exception 'Remise invalide.'; end if;
  if p_staff_id is not null then
    select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop and active;
    if not found then raise exception 'Vendeuse inconnue.'; end if;
  end if;

  if v_phone is not null then
    select id into v_cust from public.customers where shop_id = v_shop and phone = v_phone;
  else
    select id into v_cust from public.customers
      where shop_id = v_shop and (phone is null or phone = '') and lower(name) = lower(v_name) limit 1;
  end if;
  if v_cust is null then
    insert into public.customers (shop_id, name, phone, zone, address)
    values (v_shop, v_name, v_phone, v_zone, v_addr) returning id into v_cust;
  else
    update public.customers
       set name = v_name,
           zone = case when v_zone <> '' then v_zone else zone end,
           address = case when v_addr <> '' then v_addr else address end
     where id = v_cust;
  end if;

  select coalesce(max(number), 0) + 1 into v_num from public.sales where shop_id = v_shop;
  insert into public.sales (shop_id, number, client_ref, customer_id, customer_name, customer_phone,
                            staff_id, staff_name, payment_method, total, due_date,
                            delivery_status, delivery_zone, delivery_address)
  values (v_shop, v_num, p_client_ref, v_cust, v_name, v_phone, v_staff.id, v_staff.name, p_payment, 0,
          case when p_payment = 'credit' then coalesce(p_due_date, current_date + 30) end,
          case when p_delivery then 'validee' end,
          case when p_delivery then v_zone else '' end,
          case when p_delivery then v_addr else '' end)
  returning * into v_sale;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'qty')::integer;
    if v_qty is null or v_qty <= 0 or v_qty > 100000 then raise exception 'Quantité invalide.'; end if;
    select * into v_prod from public.products
      where id = (v_item ->> 'product_id')::uuid and shop_id = v_shop and not archived for update;
    if not found then raise exception 'Un produit du panier n''existe plus.'; end if;
    if v_prod.stock is not null and v_prod.stock < v_qty then
      raise exception 'Stock insuffisant pour % (reste %).', v_prod.name, v_prod.stock;
    end if;
    insert into public.sale_items (sale_id, shop_id, product_id, name, unit_price, qty, line_total)
    values (v_sale.id, v_shop, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
    if v_prod.stock is not null then
      update public.products set stock = stock - v_qty, updated_at = now() where id = v_prod.id;
    end if;
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
    values (v_shop, v_prod.id, v_prod.name, 'vente', -v_qty, 'Reçu n°' || v_num);
  end loop;

  if v_disc > v_total then raise exception 'La remise dépasse le montant de la vente.'; end if;
  v_total := v_total - v_disc;
  if p_payment = 'credit' and coalesce(p_deposit, 0) > v_total then
    raise exception 'L''acompte dépasse le total de la vente.';
  end if;
  update public.sales
     set total = v_total, discount = v_disc,
         amount_paid = case when p_payment = 'credit' then coalesce(p_deposit, 0) else v_total end
   where id = v_sale.id;
  if p_payment = 'credit' and coalesce(p_deposit, 0) > 0 then
    insert into public.payments (shop_id, customer_id, sale_id, amount, method)
    values (v_shop, v_cust, v_sale.id, p_deposit, 'acompte');
  end if;

  delete from public.prospects
   where shop_id = v_shop
     and ((v_phone is not null and public.norm_phone(phone) = v_phone) or lower(trim(name)) = lower(v_name));

  return public.sale_json(v_sale.id);
end $$;
revoke execute on function
  public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text, integer)
from public, anon;
grant execute on function
  public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text, integer)
to authenticated;

-- Geste commercial : baisse le montant d'une vente déjà faite
create or replace function public.add_goodwill(p_sale_id uuid, p_amount integer, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_shop uuid := auth.uid();
  v_sale public.sales;
  v_note text := trim(coalesce(p_note, ''));
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Saisissez un montant supérieur à 0.'; end if;
  if length(v_note) > 200 then raise exception 'Texte trop long.'; end if;
  perform public.lock_shop(v_shop);
  select * into v_sale from public.sales where id = p_sale_id and shop_id = v_shop for update;
  if not found then raise exception 'Vente introuvable.'; end if;
  if v_sale.status = 'cancelled' then raise exception 'Cette vente est annulée.'; end if;
  if p_amount > v_sale.total then raise exception 'Le geste dépasse le montant de la vente (%).', v_sale.total; end if;
  update public.sales
     set goodwill = goodwill + p_amount,
         goodwill_note = case when v_note <> '' then v_note else goodwill_note end,
         total = total - p_amount,
         amount_paid = case when payment_method = 'credit' then least(amount_paid, total - p_amount) else total - p_amount end
   where id = v_sale.id;
  return public.sale_json(v_sale.id);
end $$;
revoke execute on function public.add_goodwill(uuid, integer, text) from public, anon;
grant execute on function public.add_goodwill(uuid, integer, text) to authenticated;

-- L'annulation d'une partie de la vente garde la remise et le geste
create or replace function public.cancel_sale_items(p_sale_id uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_shop uuid := auth.uid();
  v_sale public.sales;
  v_line public.sale_items;
  v_it jsonb;
  v_qty integer;
  v_total integer;
  v_n integer := 0;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Choisissez au moins un produit à annuler.';
  end if;
  perform public.lock_shop(v_shop);
  select * into v_sale from public.sales where id = p_sale_id and shop_id = v_shop for update;
  if not found then raise exception 'Vente introuvable.'; end if;
  if v_sale.status = 'cancelled' then raise exception 'Cette vente est déjà annulée.'; end if;

  for v_it in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_it ->> 'qty')::integer;
    if v_qty is null or v_qty <= 0 then continue; end if;
    select * into v_line from public.sale_items
      where id = (v_it ->> 'id')::bigint and sale_id = v_sale.id for update;
    if not found then raise exception 'Produit introuvable dans cette vente.'; end if;
    if v_qty > v_line.qty - v_line.cancelled_qty then
      raise exception 'Quantité à annuler trop grande pour %.', v_line.name;
    end if;
    update public.sale_items set cancelled_qty = cancelled_qty + v_qty where id = v_line.id;
    update public.products set stock = stock + v_qty, updated_at = now()
     where id = v_line.product_id and stock is not null;
    if v_line.product_id is not null then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (v_shop, v_line.product_id, v_line.name, 'annulation', v_qty, 'Reçu n°' || v_sale.number);
    end if;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Choisissez au moins un produit à annuler.'; end if;

  select coalesce(sum((qty - cancelled_qty) * unit_price), 0) into v_total
    from public.sale_items where sale_id = v_sale.id;
  if v_total > 0 then
    v_total := greatest(0, v_total - v_sale.discount - v_sale.goodwill);
    if v_total = 0 then
      update public.sales set total = 0, amount_paid = 0 where id = v_sale.id;
      return public.sale_json(v_sale.id);
    end if;
  end if;
  if v_total = 0 then
    update public.sales set status = 'cancelled', cancelled_at = now(), total = 0,
           amount_paid = 0 where id = v_sale.id;
  else
    update public.sales
       set total = v_total,
           amount_paid = case when payment_method = 'credit' then least(amount_paid, v_total) else v_total end
     where id = v_sale.id;
  end if;
  return public.sale_json(v_sale.id);
end $$;
