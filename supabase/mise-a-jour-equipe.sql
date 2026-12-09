-- =====================================================================
-- Yaltris by Madeyla : comptes employés
-- - Chaque entreprise a un « identifiant de l'entreprise » (ex. YAL4K7P2)
-- - Un employé demande un accès avec cet identifiant, son nom, son identifiant
--   personnel et son mot de passe. Seul le chef d'entreprise valide la demande.
-- - L'employé se connecte avec : identifiant entreprise + son identifiant + mot de passe.
-- - L'employé ne voit que ses propres ventes ; le chef voit toute l'équipe.
-- - L'admin Yaltris peut voir les produits des boutiques (jamais les ventes).
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

-- 1. Identifiant de l'entreprise -----------------------------------------
alter table public.shops add column if not exists code text;
create or replace function public.new_shop_code() returns text
language plpgsql volatile set search_path = public as $$
declare v text; chars text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  loop
    v := 'YAL';
    for i in 1..5 loop v := v || substr(chars, 1 + floor(random() * length(chars))::int, 1); end loop;
    exit when not exists (select 1 from public.shops where code = v);
  end loop;
  return v;
end $$;
alter table public.shops disable trigger user;
update public.shops set code = public.new_shop_code() where code is null;
alter table public.shops enable trigger user;
alter table public.shops alter column code set default public.new_shop_code();
create unique index if not exists shops_code_key on public.shops (code);

-- 2. Employés reliés à un compte ------------------------------------------
alter table public.staff add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.staff add column if not exists login text;
alter table public.staff alter column pin_hash set default '';
create unique index if not exists staff_user_key on public.staff (user_id) where user_id is not null;
create unique index if not exists staff_login_key on public.staff (shop_id, login) where login is not null;

-- Demandes d'accès des employés, en attente de validation
create table if not exists public.staff_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(name) between 2 and 80),
  login text not null check (login ~ '^[a-z0-9._-]{3,30}$'),
  pw_hash text not null,
  created_at timestamptz not null default now(),
  unique (shop_id, login)
);
alter table public.staff_requests enable row level security;
drop policy if exists "Chef d'entreprise" on public.staff_requests;
create policy "Chef d'entreprise" on public.staff_requests for all
  using (shop_id = (select auth.uid())) with check (shop_id = (select auth.uid()));
revoke all on public.staff_requests from anon;
grant select, delete on public.staff_requests to authenticated;

-- Boutique de la personne connectée (la sienne, ou celle de son employeur)
create or replace function public.my_shop() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select shop_id from public.staff where user_id = auth.uid() and active limit 1), auth.uid());
$$;
-- Fiche employé de la personne connectée (vide pour le chef d'entreprise)
create or replace function public.my_staff() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.staff where user_id = auth.uid() and active limit 1;
$$;
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.my_staff() is null
     and not exists (select 1 from public.staff where user_id = auth.uid());
$$;
grant execute on function public.my_shop() to authenticated;
grant execute on function public.my_staff() to authenticated;
grant execute on function public.is_owner() to authenticated;

-- Qui suis-je ? (utilisé par l'application au démarrage)
create or replace function public.my_context() returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when st.id is not null then jsonb_build_object('role', 'staff', 'shop_id', st.shop_id, 'staff_id', st.id, 'staff_name', st.name)
    when exists (select 1 from public.staff x where x.user_id = auth.uid()) then jsonb_build_object('role', 'disabled')
    else jsonb_build_object('role', 'owner', 'shop_id', auth.uid())
  end
  from (select 1) d
  left join public.staff st on st.user_id = auth.uid() and st.active;
$$;
grant execute on function public.my_context() to authenticated;

-- 3. Règles d'accès ---------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['customers', 'payments', 'products', 'prospects', 'stock_moves'] loop
    execute format('drop policy if exists "Ma boutique" on public.%I', t);
    execute format('create policy "Ma boutique" on public.%I for all using (shop_id = (select public.my_shop())) with check (shop_id = (select public.my_shop()))', t);
    execute format('alter table public.%I alter column shop_id set default public.my_shop()', t);
  end loop;
end $$;
-- Ventes : le chef voit tout, l'employé seulement ses ventes
drop policy if exists "Ma boutique" on public.sales;
create policy "Ma boutique" on public.sales for all
  using (shop_id = (select public.my_shop()) and ((select public.my_staff()) is null or staff_id = (select public.my_staff())))
  with check (shop_id = (select public.my_shop()));
alter table public.sales alter column shop_id set default public.my_shop();
drop policy if exists "Ma boutique" on public.sale_items;
create policy "Ma boutique" on public.sale_items for all
  using (shop_id = (select public.my_shop()) and ((select public.my_staff()) is null
         or exists (select 1 from public.sales x where x.id = sale_id and x.staff_id = (select public.my_staff()))))
  with check (shop_id = (select public.my_shop()));
alter table public.sale_items alter column shop_id set default public.my_shop();
-- Équipe : l'employé voit les noms, seul le chef modifie
drop policy if exists "Ma boutique" on public.staff;
drop policy if exists "Équipe : lecture" on public.staff;
drop policy if exists "Équipe : chef" on public.staff;
create policy "Équipe : lecture" on public.staff for select using (shop_id = (select public.my_shop()));
create policy "Équipe : chef" on public.staff for all using (shop_id = (select auth.uid())) with check (shop_id = (select auth.uid()));
-- Boutique : l'employé la voit, seul le chef la modifie
drop policy if exists "Ma boutique" on public.shops;
drop policy if exists "Boutique : lecture" on public.shops;
drop policy if exists "Boutique : chef" on public.shops;
create policy "Boutique : lecture" on public.shops for select using (user_id = (select public.my_shop()));
create policy "Boutique : chef" on public.shops for all using (user_id = (select auth.uid()) and (select public.is_owner()))
  with check (user_id = (select auth.uid()) and (select public.is_owner()));

-- 4. Demande d'accès (sans être connecté) ----------------------------------
create or replace function public.request_staff_access(p_code text, p_name text, p_login text, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_shop uuid; v_login text := lower(trim(coalesce(p_login, ''))); v_name text := trim(coalesce(p_name, ''));
begin
  select user_id into v_shop from public.shops where code = upper(trim(coalesce(p_code, '')));
  if v_shop is null then raise exception 'Identifiant de l''entreprise inconnu.'; end if;
  if length(v_name) < 2 then raise exception 'Saisissez votre nom.'; end if;
  if v_login !~ '^[a-z0-9._-]{3,30}$' then raise exception 'Identifiant : 3 à 30 lettres ou chiffres, sans espace.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  if exists (select 1 from public.staff where shop_id = v_shop and login = v_login) then
    raise exception 'Cet identifiant est déjà utilisé dans cette entreprise.';
  end if;
  if (select count(*) from public.staff_requests where shop_id = v_shop) >= 30 then
    raise exception 'Trop de demandes en attente pour cette entreprise.';
  end if;
  insert into public.staff_requests (shop_id, name, login, pw_hash)
  values (v_shop, v_name, v_login, crypt(p_password, gen_salt('bf')))
  on conflict (shop_id, login) do update set name = excluded.name, pw_hash = excluded.pw_hash, created_at = now();
end $$;
revoke execute on function public.request_staff_access(text, text, text, text) from public;
grant execute on function public.request_staff_access(text, text, text, text) to anon, authenticated;

-- 5. Le chef valide une demande : création du compte de l'employé -----------
create or replace function public.approve_staff_request(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare r public.staff_requests; v_code text; v_uid uuid := gen_random_uuid(); v_email text; v_staff uuid;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut valider.'; end if;
  select * into r from public.staff_requests where id = p_id and shop_id = auth.uid();
  if not found then raise exception 'Demande introuvable.'; end if;
  select code into v_code from public.shops where user_id = auth.uid();
  v_email := r.login || '@' || lower(v_code) || '.yaltris.app';
  if exists (select 1 from auth.users where lower(email) = v_email) then raise exception 'Cet identifiant existe déjà.'; end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', v_email, r.pw_hash, now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('name', r.name, 'staff_of', auth.uid()), now(), now(), '', '', '', '');
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_uid::text, v_uid, jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());
  -- s'il existait déjà un vendeur du même nom, on garde son historique
  update public.staff set user_id = v_uid, login = r.login, active = true
   where shop_id = auth.uid() and lower(name) = lower(r.name) and user_id is null
   returning id into v_staff;
  if v_staff is null then
    insert into public.staff (shop_id, name, pin_hash, user_id, login)
    values (auth.uid(), r.name, '', v_uid, r.login) returning id into v_staff;
  end if;
  delete from public.staff_requests where id = r.id;
  return jsonb_build_object('staff_id', v_staff, 'login', r.login);
end $$;
revoke execute on function public.approve_staff_request(uuid) from public, anon;
grant execute on function public.approve_staff_request(uuid) to authenticated;

-- Le chef change le mot de passe d'un employé
create or replace function public.set_employee_password(p_staff_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_uid uuid;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut faire cela.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  select user_id into v_uid from public.staff where id = p_staff_id and shop_id = auth.uid();
  if v_uid is null then raise exception 'Employé introuvable.'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now() where id = v_uid;
end $$;
revoke execute on function public.set_employee_password(uuid, text) from public, anon;
grant execute on function public.set_employee_password(uuid, text) to authenticated;

-- Retirer un vendeur : son compte de connexion est supprimé aussi
create or replace function public.remove_staff(p_staff_id uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
declare v_uid uuid;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut faire cela.'; end if;
  select user_id into v_uid from public.staff where id = p_staff_id and shop_id = auth.uid();
  if exists (select 1 from public.sales where staff_id = p_staff_id) then
    -- il a déjà vendu : on garde son nom dans l'historique, mais il ne peut plus se connecter
    update public.staff set active = false, user_id = null, login = null where id = p_staff_id and shop_id = auth.uid();
  else
    delete from public.staff where id = p_staff_id and shop_id = auth.uid();
  end if;
  if v_uid is not null then delete from auth.users where id = v_uid; end if;
end $$;

-- 6. Fonctions de vente : elles travaillent sur la boutique de l'employeur ----

CREATE OR REPLACE FUNCTION public.add_goodwill(p_sale_id uuid, p_amount integer, p_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_shop uuid := public.my_shop();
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
end $function$;

CREATE OR REPLACE FUNCTION public.cancel_sale(p_sale_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_shop uuid := public.my_shop();
  v_sale public.sales;
  v_item public.sale_items;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);
  select * into v_sale from public.sales where id = p_sale_id and shop_id = v_shop for update;
  if not found then raise exception 'Vente introuvable.'; end if;
  if v_sale.status = 'cancelled' then return public.sale_json(v_sale.id); end if;
  update public.sales set status = 'cancelled', cancelled_at = now() where id = v_sale.id;
  for v_item in select * from public.sale_items where sale_id = v_sale.id and qty > cancelled_qty loop
    update public.products set stock = stock + (v_item.qty - v_item.cancelled_qty), updated_at = now()
     where id = v_item.product_id and stock is not null;
    if v_item.product_id is not null then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (v_shop, v_item.product_id, v_item.name, 'annulation', v_item.qty - v_item.cancelled_qty, 'Reçu n°' || v_sale.number);
    end if;
  end loop;
  update public.sale_items set cancelled_qty = qty where sale_id = v_sale.id;
  return public.sale_json(v_sale.id);
end $function$;

CREATE OR REPLACE FUNCTION public.cancel_sale_items(p_sale_id uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_shop uuid := public.my_shop();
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
end $function$;

CREATE OR REPLACE FUNCTION public.create_sale(p_items jsonb, p_customer_name text, p_customer_phone text DEFAULT NULL::text, p_payment text DEFAULT 'especes'::text, p_staff_id uuid DEFAULT NULL::uuid, p_client_ref uuid DEFAULT NULL::uuid, p_due_date date DEFAULT NULL::date, p_deposit integer DEFAULT 0, p_delivery boolean DEFAULT false, p_delivery_zone text DEFAULT ''::text, p_delivery_address text DEFAULT ''::text, p_discount integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_shop  uuid := public.my_shop();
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
  -- un employé connecté vend toujours en son propre nom
  if public.my_staff() is not null then p_staff_id := public.my_staff(); end if;
  if p_staff_id is not null then
    select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop and active;
    if not found then raise exception 'Vendeur inconnu.'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.record_payment(p_customer_id uuid, p_amount integer, p_method text DEFAULT 'especes'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_shop uuid := public.my_shop();
  v_left integer := p_amount;
  v_debt integer;
  v_sale public.sales;
  v_part integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Saisissez un montant supérieur à 0.'; end if;
  if p_method not in ('especes', 'wave', 'orange_money', 'free_money', 'carte') then
    raise exception 'Moyen de paiement inconnu.';
  end if;
  perform public.lock_shop(v_shop);
  select coalesce(sum(total - amount_paid), 0) into v_debt
    from public.sales where shop_id = v_shop and customer_id = p_customer_id and status = 'paid' and amount_paid < total;
  if v_debt = 0 then raise exception 'Cette cliente n''a pas de dette.'; end if;
  if p_amount > v_debt then raise exception 'Le montant dépasse la dette (%).', v_debt; end if;

  for v_sale in
    select * from public.sales
     where shop_id = v_shop and customer_id = p_customer_id and status = 'paid' and amount_paid < total
     order by coalesce(due_date, created_at::date), created_at
     for update
  loop
    exit when v_left <= 0;
    v_part := least(v_left, v_sale.total - v_sale.amount_paid);
    update public.sales set amount_paid = amount_paid + v_part where id = v_sale.id;
    insert into public.payments (shop_id, customer_id, sale_id, amount, method)
    values (v_shop, p_customer_id, v_sale.id, v_part, p_method);
    v_left := v_left - v_part;
  end loop;
  return v_debt - p_amount;
end $function$;

CREATE OR REPLACE FUNCTION public.restock(p_product_id uuid, p_qty integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_shop uuid := public.my_shop(); v_prod public.products;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Saisissez une quantité supérieure à 0.'; end if;
  perform public.lock_shop(v_shop);
  select * into v_prod from public.products where id = p_product_id and shop_id = v_shop for update;
  if not found then raise exception 'Produit introuvable.'; end if;
  update public.products set stock = coalesce(stock, 0) + p_qty, updated_at = now()
   where id = v_prod.id returning * into v_prod;
  insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
  values (v_shop, v_prod.id, v_prod.name, 'reassort', p_qty, 'Réception');
  return to_jsonb(v_prod);
end $function$;

CREATE OR REPLACE FUNCTION public.sale_json(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select to_jsonb(s) || jsonb_build_object('sale_items',
           coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.sale_items i where i.sale_id = s.id), '[]'::jsonb))
  from public.sales s
  where s.id = p_id and s.shop_id = public.my_shop()
$function$;

CREATE OR REPLACE FUNCTION public.set_delivery_status(p_sale_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.my_shop() is null then raise exception 'Non connecté'; end if;
  if p_status is not null and p_status not in ('validee', 'en_livraison', 'livree') then
    raise exception 'Statut inconnu.';
  end if;
  update public.sales
     set delivery_status = p_status,
         delivered_at = case when p_status = 'livree' then now() else null end
   where id = p_sale_id and shop_id = public.my_shop();
  if not found then raise exception 'Commande introuvable.'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.set_stock(p_product_id uuid, p_stock integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_shop uuid := public.my_shop(); v_prod public.products; v_old integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if p_stock is not null and p_stock < 0 then raise exception 'Le stock ne peut pas être négatif.'; end if;
  perform public.lock_shop(v_shop);
  select * into v_prod from public.products where id = p_product_id and shop_id = v_shop for update;
  if not found then raise exception 'Produit introuvable.'; end if;
  v_old := v_prod.stock;
  update public.products set stock = p_stock, updated_at = now() where id = v_prod.id returning * into v_prod;
  if coalesce(p_stock, 0) <> coalesce(v_old, 0) then
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
    values (v_shop, v_prod.id, v_prod.name, 'correction', coalesce(p_stock, 0) - coalesce(v_old, 0), 'Inventaire');
  end if;
  return to_jsonb(v_prod);
end $function$;


-- La remise à zéro reste réservée au chef d'entreprise
do $$ begin
  if exists (select 1 from pg_proc where proname = 'reset_shop' and pronamespace = 'public'::regnamespace) then
    execute 'revoke execute on function public.reset_shop() from public, anon';
  end if;
end $$;

-- 7. Admin : les comptes employés n'apparaissent pas comme des boutiques -----
drop function if exists public.admin_shops();
create or replace function public.admin_shops()
returns table(shop_id uuid, shop_email text, shop_name text, shop_phone text, shop_address text,
              signed_up_at timestamptz, last_login_at timestamptz, nb_products bigint, nb_customers bigint,
              nb_staff bigint, nb_sales bigint, nb_sales_30d bigint, last_sale_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select u.id, u.email::text, coalesce(s.company, ''), coalesce(s.phone, ''), coalesce(s.address, ''),
    u.created_at, u.last_sign_in_at,
    (select count(*) from public.products p where p.shop_id = u.id and not p.archived),
    (select count(*) from public.customers c where c.shop_id = u.id),
    (select count(*) from public.staff st where st.shop_id = u.id),
    (select count(*) from public.sales x where x.shop_id = u.id and x.status = 'paid'),
    (select count(*) from public.sales x where x.shop_id = u.id and x.status = 'paid' and x.created_at > now() - interval '30 days'),
    (select max(x.created_at) from public.sales x where x.shop_id = u.id)
  from auth.users u
  left join public.shops s on s.user_id = u.id
  where not exists (select 1 from public.staff st where st.user_id = u.id)
  order by u.created_at desc;
end $$;
revoke execute on function public.admin_shops() from public, anon;
grant execute on function public.admin_shops() to authenticated;

-- L'admin peut voir les produits d'une boutique (jamais ses ventes ni ses clients)
create or replace function public.admin_shop_products(p_shop uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price', p.price, 'stock', p.stock,
            'photo', p.photo, 'archived', p.archived) order by p.archived, p.name)
    from public.products p where p.shop_id = p_shop), '[]'::jsonb);
end $$;
revoke execute on function public.admin_shop_products(uuid) from public, anon;
grant execute on function public.admin_shop_products(uuid) to authenticated;

notify pgrst, 'reload schema';

-- Le chef désactive / réactive le compte d'un collaborateur (ses ventes restent)
create or replace function public.set_staff_active(p_staff_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut faire cela.'; end if;
  update public.staff set active = coalesce(p_active, false) where id = p_staff_id and shop_id = auth.uid();
  if not found then raise exception 'Collaborateur introuvable.'; end if;
end $$;
revoke execute on function public.set_staff_active(uuid, boolean) from public, anon;
grant execute on function public.set_staff_active(uuid, boolean) to authenticated;
notify pgrst, 'reload schema';

-- L'identifiant de l'entreprise = son nom (le code reste accepté en secours)
create or replace function public.find_shop(p_ident text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v text := lower(regexp_replace(trim(coalesce(p_ident, '')), '\s+', ' ', 'g')); n int; r uuid;
begin
  if v = '' then raise exception 'Saisissez le nom de l''entreprise.'; end if;
  select user_id into r from public.shops where code = upper(v);
  if r is not null then return r; end if;
  select count(*), min(user_id::text)::uuid into n, r from public.shops
   where lower(regexp_replace(trim(company), '\s+', ' ', 'g')) = v;
  if n = 0 then raise exception 'Aucune entreprise ne porte ce nom. Vérifiez l''orthographe auprès de votre chef d''entreprise.'; end if;
  if n > 1 then raise exception 'Plusieurs entreprises portent ce nom : demandez à votre chef d''entreprise son code (Réglages > Équipe).'; end if;
  return r;
end $$;
revoke execute on function public.find_shop(text) from public, anon, authenticated;

create or replace function public.request_staff_access(p_code text, p_name text, p_login text, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_shop uuid; v_login text := lower(trim(coalesce(p_login, ''))); v_name text := trim(coalesce(p_name, ''));
begin
  v_shop := public.find_shop(p_code);
  if length(v_name) < 2 then raise exception 'Saisissez votre nom.'; end if;
  if v_login !~ '^[a-z0-9._-]{3,30}$' then raise exception 'Identifiant : 3 à 30 lettres ou chiffres, sans espace.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  if exists (select 1 from public.staff where shop_id = v_shop and login = v_login) then
    raise exception 'Cet identifiant est déjà utilisé dans cette entreprise.';
  end if;
  if (select count(*) from public.staff_requests where shop_id = v_shop) >= 30 then
    raise exception 'Trop de demandes en attente pour cette entreprise.';
  end if;
  insert into public.staff_requests (shop_id, name, login, pw_hash)
  values (v_shop, v_name, v_login, crypt(p_password, gen_salt('bf')))
  on conflict (shop_id, login) do update set name = excluded.name, pw_hash = excluded.pw_hash, created_at = now();
end $$;
revoke execute on function public.request_staff_access(text, text, text, text) from public;
grant execute on function public.request_staff_access(text, text, text, text) to anon, authenticated;

-- Connexion d'un collaborateur : retrouve son adresse de connexion à partir du nom de l'entreprise
create or replace function public.staff_login_email(p_company text, p_login text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_shop uuid; v_code text;
begin
  v_shop := public.find_shop(p_company);
  select code into v_code from public.shops where user_id = v_shop;
  return lower(trim(coalesce(p_login, ''))) || '@' || lower(v_code) || '.yaltris.app';
end $$;
revoke execute on function public.staff_login_email(text, text) from public;
grant execute on function public.staff_login_email(text, text) to anon, authenticated;
notify pgrst, 'reload schema';
