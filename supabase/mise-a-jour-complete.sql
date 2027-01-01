-- =====================================================================
-- Yaltris by Madeyla : MISE À JOUR COMPLÈTE (9 décembre, avec les comptes employés et la discussion avec les adhérents)
-- Regroupe TOUTES les mises à jour, dans le bon ordre. Sans risque si
-- certaines ont déjà été lancées : rien n'est perdu, tout est remis à jour.
-- À coller en entier dans Supabase > SQL Editor, puis « Run ».
-- =====================================================================


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-4-decembre.sql
-- (la liste admin des boutiques est recréée plus bas dans sa version finale)
drop function if exists public.admin_shops();
-- =====================================================================
-- Yakodiay : espace Admin + renforcement de la sécurité
-- À coller UNE FOIS dans Supabase > SQL Editor, puis "Run".
-- Peut être relancé sans risque (ne supprime aucune donnée).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Administrateurs (adresse email qui voit l'espace Admin)
--    Pour changer d'adresse : modifiez l'email ci-dessous et relancez,
--    ou exécutez :  delete from public.admins where email = 'ancienne@adresse.com';
-- ---------------------------------------------------------------------
create table if not exists public.admins (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

insert into public.admins (email) values ('maremouhamed77@gmail.com') on conflict do nothing;

-- Vrai seulement pour un compte connecté, à l'email confirmé, présent dans la liste
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from auth.users u
    join public.admins a on a.email = lower(u.email)
    where u.id = auth.uid() and u.email_confirmed_at is not null
  )
$$;

-- ---------------------------------------------------------------------
-- 2. Vue d'ensemble des boutiques (chiffres seulement, pas le détail
--    des ventes ni les clientes des boutiques)
-- ---------------------------------------------------------------------
create or replace function public.admin_shops()
returns table (
  shop_id        uuid,
  shop_email     text,
  shop_name      text,
  shop_phone     text,
  shop_address   text,
  signed_up_at   timestamptz,
  last_login_at  timestamptz,
  nb_products    bigint,
  nb_customers   bigint,
  nb_staff       bigint,
  nb_sales       bigint,
  revenue        bigint,
  nb_sales_30d   bigint,
  revenue_30d    bigint,
  last_sale_at   timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Accès réservé à l''administrateur.';
  end if;
  return query
  select
    u.id,
    u.email::text,
    coalesce(s.company, ''),
    coalesce(s.phone, ''),
    coalesce(s.address, ''),
    u.created_at,
    u.last_sign_in_at,
    (select count(*) from public.products p where p.shop_id = u.id and not p.archived),
    (select count(*) from public.customers c where c.shop_id = u.id),
    (select count(*) from public.staff st where st.shop_id = u.id),
    (select count(*) from public.sales x where x.shop_id = u.id and x.status = 'paid'),
    (select coalesce(sum(x.total), 0) from public.sales x where x.shop_id = u.id and x.status = 'paid')::bigint,
    (select count(*) from public.sales x where x.shop_id = u.id and x.status = 'paid' and x.created_at > now() - interval '30 days'),
    (select coalesce(sum(x.total), 0) from public.sales x
      where x.shop_id = u.id and x.status = 'paid' and x.created_at > now() - interval '30 days')::bigint,
    (select max(x.created_at) from public.sales x where x.shop_id = u.id)
  from auth.users u
  left join public.shops s on s.user_id = u.id
  order by u.created_at desc;
end $$;

-- ---------------------------------------------------------------------
-- 3. Prospects de Yakodiay (les boutiques que vous démarchez)
-- ---------------------------------------------------------------------
create table if not exists public.admin_leads (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) between 1 and 120),
  contact    text not null default '' check (length(contact) <= 120),
  phone      text check (phone is null or length(phone) <= 20),
  city       text not null default '' check (length(city) <= 80),
  status     text not null default 'a_contacter'
             check (status in ('a_contacter', 'contacte', 'demo', 'client', 'perdu')),
  notes      text not null default '' check (length(notes) <= 2000),
  follow_up  date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.admin_leads enable row level security;
drop policy if exists "Admin seulement" on public.admin_leads;
create policy "Admin seulement" on public.admin_leads for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.admin_leads from anon, authenticated;
grant select, insert, update, delete on public.admin_leads to authenticated;

-- ---------------------------------------------------------------------
-- 4. Sécurité : limites de taille (empêche de remplir la base avec des
--    textes ou photos géantes). NOT VALID = les données existantes ne
--    sont pas bloquées, seules les nouvelles sont contrôlées.
-- ---------------------------------------------------------------------
do $$
declare
  c record;
begin
  for c in
    select * from (values
      ('products',   'products_name_len',      'check (length(name) <= 120)'),
      ('products',   'products_barcode_len',   'check (barcode is null or length(barcode) <= 64)'),
      ('products',   'products_photo_len',     'check (photo is null or length(photo) <= 600000)'),
      ('products',   'products_price_max',     'check (price <= 1000000000)'),
      ('products',   'products_stock_range',   'check (stock is null or stock between 0 and 10000000)'),
      ('products',   'products_low_stock_rng', 'check (low_stock between 0 and 100000)'),
      ('customers',  'customers_name_len',     'check (length(name) <= 120)'),
      ('customers',  'customers_phone_len',    'check (phone is null or length(phone) <= 20)'),
      ('customers',  'customers_notes_len',    'check (length(notes) <= 2000)'),
      ('prospects',  'prospects_name_len',     'check (length(name) <= 120)'),
      ('prospects',  'prospects_phone_len',    'check (phone is null or length(phone) <= 20)'),
      ('prospects',  'prospects_interest_len', 'check (length(interest) <= 200)'),
      ('prospects',  'prospects_notes_len',    'check (length(notes) <= 2000)'),
      ('staff',      'staff_name_len',         'check (length(name) <= 80)'),
      ('sale_items', 'sale_items_qty_max',     'check (qty <= 100000)'),
      ('shops',      'shops_company_len',      'check (length(company) <= 120)'),
      ('shops',      'shops_phone_len',        'check (length(phone) <= 30)'),
      ('shops',      'shops_address_len',      'check (length(address) <= 200)'),
      ('shops',      'shops_note_len',         'check (length(receipt_note) <= 300)'),
      ('shops',      'shops_msgs_len',         'check (length(msg_receipt) <= 1000 and length(msg_client) <= 1000 and length(msg_prospect) <= 1000)')
    ) as t(tbl, name, def)
  loop
    if not exists (select 1 from pg_constraint where conname = c.name) then
      execute format('alter table public.%I add constraint %I %s not valid', c.tbl, c.name, c.def);
    end if;
  end loop;
end $$;

-- Fonctions : chemin de recherche figé (recommandé par le contrôle de sécurité Supabase)
alter function public.norm_phone(text) set search_path = public;
alter function public.lock_shop(uuid) set search_path = public;

-- Droits d'exécution
revoke execute on function public.is_admin(), public.admin_shops() from public, anon;
grant execute on function public.is_admin(), public.admin_shops() to authenticated;

-- =====================================================================
-- 5. Zones de livraison, notes vocales, alertes d'inactivité
-- =====================================================================
alter table public.customers add column if not exists zone text not null default '';
alter table public.customers add column if not exists address text not null default '';
alter table public.customers add column if not exists voice_note text;
alter table public.prospects add column if not exists zone text not null default '';
alter table public.prospects add column if not exists voice_note text;
alter table public.prospects add column if not exists updated_at timestamptz not null default now();
alter table public.shops add column if not exists inactivity_days integer not null default 30;
alter table public.shops add column if not exists msg_promo text not null default
  'Bonjour {cliente} ! {boutique} organise une livraison groupée à {zone} : profitez-en, la livraison est à petit prix. Souhaitez-vous que je vous réserve quelque chose ?';

-- =====================================================================
-- 6. Ardoise (ventes à crédit, paiements) et suivi des commandes
-- =====================================================================
alter table public.sales add column if not exists amount_paid integer not null default 0;
alter table public.sales add column if not exists due_date date;
alter table public.sales add column if not exists delivery_status text;
alter table public.sales add column if not exists delivery_zone text not null default '';
alter table public.sales add column if not exists delivery_address text not null default '';
alter table public.sales add column if not exists delivered_at timestamptz;

-- Les ventes déjà payées comptant sont « à jour »
update public.sales set amount_paid = total where payment_method <> 'credit' and amount_paid = 0;

create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  customer_id uuid references public.customers (id) on delete set null,
  sale_id     uuid references public.sales (id) on delete set null,
  amount      integer not null check (amount > 0),
  method      text not null default 'especes',
  created_at  timestamptz not null default now()
);
create index if not exists payments_shop_idx on public.payments (shop_id, created_at desc);
alter table public.payments enable row level security;
drop policy if exists "Ma boutique" on public.payments;
create policy "Ma boutique" on public.payments for all to authenticated
  using (shop_id = (select auth.uid())) with check (shop_id = (select auth.uid()));
revoke all on public.payments from anon, authenticated;
grant select on public.payments to authenticated;

do $$
declare
  c record;
begin
  for c in
    select * from (values
      ('customers', 'customers_zone_len',    'check (length(zone) <= 80 and length(address) <= 200)'),
      ('customers', 'customers_voice_len',   'check (voice_note is null or length(voice_note) <= 1500000)'),
      ('prospects', 'prospects_zone_len',    'check (length(zone) <= 80)'),
      ('prospects', 'prospects_voice_len',   'check (voice_note is null or length(voice_note) <= 1500000)'),
      ('shops',     'shops_inactivity_days', 'check (inactivity_days in (30, 60, 90))'),
      ('shops',     'shops_promo_len',       'check (length(msg_promo) <= 1000)'),
      ('sales',     'sales_delivery_status', 'check (delivery_status is null or delivery_status in (''validee'', ''en_livraison'', ''livree''))'),
      ('sales',     'sales_delivery_len',    'check (length(delivery_zone) <= 80 and length(delivery_address) <= 200)'),
      ('sales',     'sales_amount_paid',     'check (amount_paid >= 0)')
    ) as t(tbl, name, def)
  loop
    if not exists (select 1 from pg_constraint where conname = c.name) then
      execute format('alter table public.%I add constraint %I %s not valid', c.tbl, c.name, c.def);
    end if;
  end loop;
end $$;

-- Nouvelle version de la vente : échéance, acompte, livraison
drop function if exists public.create_sale(jsonb, text, text, text, uuid, uuid);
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
  p_delivery_address text default ''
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
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);

  if p_client_ref is not null then
    select * into v_sale from public.sales where shop_id = v_shop and client_ref = p_client_ref;
    if found then return public.sale_json(v_sale.id); end if;
  end if;

  if v_name = '' then raise exception 'Saisissez le nom de la cliente.'; end if;
  if length(v_name) > 120 or length(v_zone) > 80 or length(v_addr) > 200 then raise exception 'Texte trop long.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Le panier est vide.';
  end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'Panier trop grand.'; end if;
  if p_payment not in ('especes', 'wave', 'orange_money', 'free_money', 'carte', 'credit') then
    raise exception 'Moyen de paiement inconnu.';
  end if;
  if coalesce(p_deposit, 0) < 0 then raise exception 'Acompte invalide.'; end if;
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

  if p_payment = 'credit' and coalesce(p_deposit, 0) > v_total then
    raise exception 'L''acompte dépasse le total de la vente.';
  end if;
  update public.sales
     set total = v_total,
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

-- Paiement d'une dette : réparti sur les ventes à crédit les plus anciennes
create or replace function public.record_payment(p_customer_id uuid, p_amount integer, p_method text default 'especes')
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_shop uuid := auth.uid();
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
end $$;

-- Suivi des commandes : validée → en cours de livraison → livrée
create or replace function public.set_delivery_status(p_sale_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  if p_status is not null and p_status not in ('validee', 'en_livraison', 'livree') then
    raise exception 'Statut inconnu.';
  end if;
  update public.sales
     set delivery_status = p_status,
         delivered_at = case when p_status = 'livree' then now() else null end
   where id = p_sale_id and shop_id = auth.uid();
  if not found then raise exception 'Commande introuvable.'; end if;
end $$;

revoke execute on function
  public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text),
  public.record_payment(uuid, integer, text), public.set_delivery_status(uuid, text)
from public, anon;
grant execute on function
  public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text),
  public.record_payment(uuid, integer, text), public.set_delivery_status(uuid, text)
to authenticated;

-- Mise à jour en direct des paiements entre téléphones
do $$
begin
  execute 'alter publication supabase_realtime add table public.payments';
exception when others then null;
end $$;


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-admin-detail.sql
-- =====================================================================
-- Yakodiay : fiche détaillée d'une boutique dans l'espace Admin
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- Les noms et numéros des clientes des boutiques ne sont jamais renvoyés.
-- =====================================================================
create or replace function public.admin_shop_detail(p_shop uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r jsonb;
begin
  if not public.is_admin() then
    raise exception 'Accès réservé à l''administrateur';
  end if;

  select jsonb_build_object(
    'shop', (select jsonb_build_object(
        'email', u.email, 'signed_up_at', u.created_at, 'last_login_at', u.last_sign_in_at,
        'confirmed', u.email_confirmed_at is not null,
        'name', s.company, 'phone', s.phone, 'address', s.address,
        'inactivity_days', s.inactivity_days)
      from auth.users u left join public.shops s on s.user_id = u.id where u.id = p_shop),
    'counts', jsonb_build_object(
      'products',    (select count(*) from public.products where shop_id = p_shop and not archived),
      'out_of_stock',(select count(*) from public.products where shop_id = p_shop and not archived and stock is not null and stock <= 0),
      'customers',   (select count(*) from public.customers where shop_id = p_shop),
      'prospects',   (select count(*) from public.prospects where shop_id = p_shop),
      'staff',       (select count(*) from public.staff where shop_id = p_shop and active),
      'sales',       (select count(*) from public.sales where shop_id = p_shop and status = 'paid'),
      'cancelled',   (select count(*) from public.sales where shop_id = p_shop and status = 'cancelled'),
      'revenue',     (select coalesce(sum(total), 0) from public.sales where shop_id = p_shop and status = 'paid'),
      'debt',        (select coalesce(sum(total - amount_paid), 0) from public.sales where shop_id = p_shop and status = 'paid' and total > amount_paid),
      'to_deliver',  (select count(*) from public.sales where shop_id = p_shop and status = 'paid' and delivery_status in ('validee', 'en_livraison')),
      'delivered',   (select count(*) from public.sales where shop_id = p_shop and status = 'paid' and delivery_status = 'livree'),
      'first_sale',  (select min(created_at) from public.sales where shop_id = p_shop),
      'last_sale',   (select max(created_at) from public.sales where shop_id = p_shop)
    ),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n, 't', t) order by d)
      from (select (created_at at time zone 'UTC')::date d, count(*) n, sum(total) t
            from public.sales where shop_id = p_shop and status = 'paid' and created_at > now() - interval '30 days'
            group by 1) x), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('method', payment_method, 'n', n, 't', t) order by t desc)
      from (select payment_method, count(*) n, sum(total) t from public.sales
            where shop_id = p_shop and status = 'paid' group by 1) x), '[]'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'q', q, 't', t) order by t desc)
      from (select i.name, sum(i.qty) q, sum(i.line_total) t from public.sale_items i
            join public.sales s on s.id = i.sale_id
            where s.shop_id = p_shop and s.status = 'paid' group by i.name order by 3 desc limit 5) x), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'price', price, 'stock', stock) order by name)
      from (select name, price, stock from public.products where shop_id = p_shop and not archived order by name limit 60) x), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('at', created_at, 'total', total, 'payment', payment_method,
              'status', status, 'items', items, 'seller', staff_name) order by created_at desc)
      from (select s.created_at, s.total, s.payment_method, s.status, s.staff_name,
                   (select coalesce(sum(qty), 0) from public.sale_items where sale_id = s.id) items
            from public.sales s where s.shop_id = p_shop order by s.created_at desc limit 10) x), '[]'::jsonb)
  ) into r;
  return r;
end $$;

revoke execute on function public.admin_shop_detail(uuid) from public, anon;
grant execute on function public.admin_shop_detail(uuid) to authenticated;


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-vitrine.sql
-- =====================================================================
-- Yakodiay : vitrine publique de chaque boutique (catalogue à partager)
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- La vitrine montre seulement : nom de la boutique, téléphone, adresse,
-- message d'accueil et produits (nom, prix, photo, disponible ou non).
-- Jamais les clientes, les ventes, les stocks exacts ni les codes-barres.
-- =====================================================================
alter table public.shops add column if not exists vitrine boolean not null default false;
alter table public.shops add column if not exists slug text;
alter table public.shops add column if not exists vitrine_message text not null default '';

create unique index if not exists shops_slug_uniq on public.shops (lower(slug)) where slug is not null and slug <> '';

do $$ begin
  alter table public.shops add constraint shops_slug_format
    check (slug is null or slug = '' or slug ~ '^[a-z0-9-]{3,40}$') not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.shops add constraint shops_vitrine_message_len
    check (length(vitrine_message) <= 300) not valid;
exception when duplicate_object then null; end $$;

create or replace function public.vitrine(p_slug text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', s.company,
    'phone', s.phone,
    'address', s.address,
    'message', s.vitrine_message,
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

revoke execute on function public.vitrine(text) from public;
grant execute on function public.vitrine(text) to anon, authenticated;


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-pro.sql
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


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-6-decembre.sql
-- =====================================================================
-- Yakodiay : mise à jour du 6 décembre
-- 1. Annulation d'une partie d'une vente (produit par produit)
-- 2. L'espace Admin ne voit plus aucun chiffre de vente des boutiques
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- =====================================================================

-- 1. Annulation partielle ------------------------------------------------
alter table public.sale_items add column if not exists cancelled_qty integer not null default 0;
do $$ begin
  alter table public.sale_items add constraint sale_items_cancelled_qty_check
    check (cancelled_qty >= 0 and cancelled_qty <= qty);
exception when duplicate_object then null; end $$;

-- p_items = [{ "id": <id de la ligne>, "qty": <quantité à annuler> }, ...]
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
revoke execute on function public.cancel_sale_items(uuid, jsonb) from public, anon;
grant execute on function public.cancel_sale_items(uuid, jsonb) to authenticated;

-- L'annulation complète marque aussi chaque produit comme annulé
create or replace function public.cancel_sale(p_sale_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_shop uuid := auth.uid();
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
end $$;

-- 2. Admin sans chiffres de vente ----------------------------------------
drop function if exists public.admin_shops();
create function public.admin_shops()
returns table (
  shop_id        uuid,
  shop_email     text,
  shop_name      text,
  shop_phone     text,
  shop_address   text,
  signed_up_at   timestamptz,
  last_login_at  timestamptz,
  nb_products    bigint,
  nb_customers   bigint,
  nb_staff       bigint,
  nb_sales       bigint,
  nb_sales_30d   bigint,
  last_sale_at   timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Accès réservé à l''administrateur.';
  end if;
  return query
  select
    u.id, u.email::text, coalesce(s.company, ''), coalesce(s.phone, ''), coalesce(s.address, ''),
    u.created_at, u.last_sign_in_at,
    (select count(*) from public.products p where p.shop_id = u.id and not p.archived),
    (select count(*) from public.customers c where c.shop_id = u.id),
    (select count(*) from public.staff st where st.shop_id = u.id),
    (select count(*) from public.sales x where x.shop_id = u.id and x.status = 'paid'),
    (select count(*) from public.sales x where x.shop_id = u.id and x.status = 'paid' and x.created_at > now() - interval '30 days'),
    (select max(x.created_at) from public.sales x where x.shop_id = u.id)
  from auth.users u
  left join public.shops s on s.user_id = u.id
  order by u.created_at desc;
end $$;
revoke execute on function public.admin_shops() from public, anon;
grant execute on function public.admin_shops() to authenticated;

create or replace function public.admin_shop_detail(p_shop uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_admin() then
    raise exception 'Accès réservé à l''administrateur';
  end if;
  select jsonb_build_object(
    'shop', (select jsonb_build_object(
        'email', u.email, 'signed_up_at', u.created_at, 'last_login_at', u.last_sign_in_at,
        'confirmed', u.email_confirmed_at is not null,
        'name', s.company, 'phone', s.phone, 'address', s.address,
        'vitrine', coalesce(s.vitrine, false), 'slug', s.slug)
      from auth.users u left join public.shops s on s.user_id = u.id where u.id = p_shop),
    'counts', jsonb_build_object(
      'products',    (select count(*) from public.products where shop_id = p_shop and not archived),
      'out_of_stock',(select count(*) from public.products where shop_id = p_shop and not archived and stock is not null and stock <= 0),
      'customers',   (select count(*) from public.customers where shop_id = p_shop),
      'prospects',   (select count(*) from public.prospects where shop_id = p_shop),
      'staff',       (select count(*) from public.staff where shop_id = p_shop and active),
      'sales',       (select count(*) from public.sales where shop_id = p_shop and status = 'paid'),
      'first_sale',  (select min(created_at) from public.sales where shop_id = p_shop),
      'last_sale',   (select max(created_at) from public.sales where shop_id = p_shop)
    ),
    -- Nombre de ventes par jour (aucun montant)
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d)
      from (select (created_at at time zone 'UTC')::date d, count(*) n
            from public.sales where shop_id = p_shop and status = 'paid' and created_at > now() - interval '30 days'
            group by 1) x), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke execute on function public.admin_shop_detail(uuid) from public, anon;
grant execute on function public.admin_shop_detail(uuid) to authenticated;


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-7-decembre.sql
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


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-8-decembre.sql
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


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-yaltis.sql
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


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-admin-premium.sql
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


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-admins.sql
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



-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-equipe.sql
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


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-avis.sql
-- =====================================================================
-- Yaltris by Madeyla : discussion directe avec les adhérents
-- Chaque boutique peut écrire à Madeyla (avis, idées, problèmes) et noter
-- l'application ; l'administrateur répond depuis l'espace Admin.
-- À exécuter une fois dans Supabase > SQL Editor, APRÈS mise-a-jour-equipe.sql (sans risque si relancé)
-- =====================================================================
create table if not exists public.feedback_messages (
  id bigint generated always as identity primary key,
  shop_id uuid not null references auth.users(id) on delete cascade,
  sender text not null check (sender in ('shop', 'admin')),
  author text not null default '',
  body text not null check (length(body) between 1 and 2000),
  rating smallint check (rating between 1 and 5),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists feedback_shop_idx on public.feedback_messages (shop_id, created_at);
alter table public.feedback_messages enable row level security;
drop policy if exists "Ma discussion" on public.feedback_messages;
create policy "Ma discussion" on public.feedback_messages for select
  using (shop_id = (select public.my_shop()));
revoke insert, update, delete on public.feedback_messages from anon, authenticated;
grant select on public.feedback_messages to authenticated;

-- La boutique écrit à Madeyla
create or replace function public.send_feedback(p_body text, p_rating smallint default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_shop uuid;
  v_author text;
  v_body text := trim(coalesce(p_body, ''));
begin
  if v_uid is null then raise exception 'Non connecté'; end if;
  select st.shop_id, st.name into v_shop, v_author from public.staff st where st.user_id = v_uid and st.active limit 1;
  if v_shop is null then
    v_shop := v_uid;
    select company into v_author from public.shops where user_id = v_uid;
  end if;
  if v_body = '' and p_rating is null then raise exception 'Écrivez un message.'; end if;
  if length(v_body) > 2000 then raise exception 'Message trop long (2000 caractères maximum).'; end if;
  if p_rating is not null and (p_rating < 1 or p_rating > 5) then raise exception 'Note invalide.'; end if;
  if (select count(*) from public.feedback_messages where shop_id = v_shop and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Trop de messages en peu de temps. Réessayez plus tard.';
  end if;
  insert into public.feedback_messages (shop_id, sender, author, body, rating)
  values (v_shop, 'shop', coalesce(v_author, ''), case when v_body = '' then 'Note : ' || p_rating || '/5' else v_body end, p_rating);
end $$;
revoke execute on function public.send_feedback(text, smallint) from public, anon;
grant execute on function public.send_feedback(text, smallint) to authenticated;

-- La boutique a lu les réponses de Madeyla
create or replace function public.feedback_mark_read() returns void
language sql security definer set search_path = public as $$
  update public.feedback_messages set read_at = now()
   where shop_id = public.my_shop() and sender = 'admin' and read_at is null;
$$;
grant execute on function public.feedback_mark_read() to authenticated;

-- Admin : liste des discussions
create or replace function public.admin_feedback_threads()
returns table(shop_id uuid, shop_name text, shop_email text, last_body text, last_sender text, last_at timestamptz,
              unread bigint, avg_rating numeric, nb bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select f.shop_id, coalesce(s.company, ''), u.email::text,
    (select body from public.feedback_messages x where x.shop_id = f.shop_id order by x.created_at desc limit 1),
    (select sender from public.feedback_messages x where x.shop_id = f.shop_id order by x.created_at desc limit 1),
    max(f.created_at),
    count(*) filter (where f.sender = 'shop' and f.read_at is null),
    round(avg(f.rating), 1),
    count(*)
  from public.feedback_messages f
  left join public.shops s on s.user_id = f.shop_id
  left join auth.users u on u.id = f.shop_id
  group by f.shop_id, s.company, u.email
  order by max(f.created_at) desc;
end $$;
revoke execute on function public.admin_feedback_threads() from public, anon;
grant execute on function public.admin_feedback_threads() to authenticated;

-- Admin : une discussion (marque les messages de la boutique comme lus)
create or replace function public.admin_feedback_thread(p_shop uuid)
returns setof public.feedback_messages
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  update public.feedback_messages set read_at = now() where shop_id = p_shop and sender = 'shop' and read_at is null;
  return query select * from public.feedback_messages where shop_id = p_shop order by created_at;
end $$;
revoke execute on function public.admin_feedback_thread(uuid) from public, anon;
grant execute on function public.admin_feedback_thread(uuid) to authenticated;

-- Admin : répondre
create or replace function public.admin_feedback_reply(p_shop uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Écrivez un message.'; end if;
  insert into public.feedback_messages (shop_id, sender, author, body) values (p_shop, 'admin', 'Madeyla', left(trim(p_body), 2000));
end $$;
revoke execute on function public.admin_feedback_reply(uuid, text) from public, anon;
grant execute on function public.admin_feedback_reply(uuid, text) to authenticated;

notify pgrst, 'reload schema';


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-chat.sql
-- =====================================================================
-- Yaltris : chat instantané avec Yaltris (séparé des avis)
-- Les messages ont un type : 'chat' (aide en direct) ou 'avis' (ressenti + note).
-- À exécuter APRÈS mise-a-jour-avis.sql (sans risque si relancé)
-- =====================================================================
alter table public.feedback_messages add column if not exists kind text not null default 'avis';
do $$ begin
  alter table public.feedback_messages add constraint feedback_kind_check check (kind in ('avis', 'chat'));
exception when duplicate_object then null; end $$;
create index if not exists feedback_kind_idx on public.feedback_messages (shop_id, kind, created_at);
update public.feedback_messages set author = 'Yaltris' where sender = 'admin' and author = 'Madeyla';

drop function if exists public.send_feedback(text, smallint);
create or replace function public.send_feedback(p_body text, p_rating smallint default null, p_kind text default 'avis')
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_shop uuid;
  v_author text;
  v_body text := trim(coalesce(p_body, ''));
  v_kind text := coalesce(p_kind, 'avis');
begin
  if v_uid is null then raise exception 'Non connecté'; end if;
  if v_kind not in ('avis', 'chat') then raise exception 'Type inconnu.'; end if;
  select st.shop_id, st.name into v_shop, v_author from public.staff st where st.user_id = v_uid and st.active limit 1;
  if v_shop is null then
    v_shop := v_uid;
    select company into v_author from public.shops where user_id = v_uid;
  end if;
  if v_kind = 'chat' and v_body = '' then raise exception 'Écrivez un message.'; end if;
  if v_body = '' and p_rating is null then raise exception 'Écrivez un message.'; end if;
  if length(v_body) > 2000 then raise exception 'Message trop long (2000 caractères maximum).'; end if;
  if p_rating is not null and (p_rating < 1 or p_rating > 5) then raise exception 'Note invalide.'; end if;
  if (select count(*) from public.feedback_messages where shop_id = v_shop and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Trop de messages en peu de temps. Réessayez plus tard.';
  end if;
  insert into public.feedback_messages (shop_id, sender, author, body, rating, kind)
  values (v_shop, 'shop', coalesce(v_author, ''), case when v_body = '' then 'Note : ' || p_rating || '/5' else v_body end,
          case when v_kind = 'avis' then p_rating end, v_kind);
end $$;
revoke execute on function public.send_feedback(text, smallint, text) from public, anon;
grant execute on function public.send_feedback(text, smallint, text) to authenticated;

drop function if exists public.feedback_mark_read();
create or replace function public.feedback_mark_read(p_kind text default null) returns void
language sql security definer set search_path = public as $$
  update public.feedback_messages set read_at = now()
   where shop_id = public.my_shop() and sender = 'admin' and read_at is null and (p_kind is null or kind = p_kind);
$$;
grant execute on function public.feedback_mark_read(text) to authenticated;

drop function if exists public.admin_feedback_threads();
create or replace function public.admin_feedback_threads(p_kind text default 'avis')
returns table(shop_id uuid, shop_name text, shop_email text, last_body text, last_sender text, last_at timestamptz,
              unread bigint, avg_rating numeric, nb bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select f.shop_id, coalesce(s.company, ''), u.email::text,
    (select body from public.feedback_messages x where x.shop_id = f.shop_id and x.kind = p_kind order by x.created_at desc limit 1),
    (select sender from public.feedback_messages x where x.shop_id = f.shop_id and x.kind = p_kind order by x.created_at desc limit 1),
    max(f.created_at),
    count(*) filter (where f.sender = 'shop' and f.read_at is null),
    round(avg(f.rating), 1),
    count(*)
  from public.feedback_messages f
  left join public.shops s on s.user_id = f.shop_id
  left join auth.users u on u.id = f.shop_id
  where f.kind = p_kind
  group by f.shop_id, s.company, u.email
  order by max(f.created_at) desc;
end $$;
revoke execute on function public.admin_feedback_threads(text) from public, anon;
grant execute on function public.admin_feedback_threads(text) to authenticated;

drop function if exists public.admin_feedback_thread(uuid);
create or replace function public.admin_feedback_thread(p_shop uuid, p_kind text default 'avis')
returns setof public.feedback_messages
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  update public.feedback_messages set read_at = now() where shop_id = p_shop and kind = p_kind and sender = 'shop' and read_at is null;
  return query select * from public.feedback_messages where shop_id = p_shop and kind = p_kind order by created_at;
end $$;
revoke execute on function public.admin_feedback_thread(uuid, text) from public, anon;
grant execute on function public.admin_feedback_thread(uuid, text) to authenticated;

drop function if exists public.admin_feedback_reply(uuid, text);
create or replace function public.admin_feedback_reply(p_shop uuid, p_body text, p_kind text default 'avis')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Écrivez un message.'; end if;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  values (p_shop, 'admin', 'Yaltris', left(trim(p_body), 2000), case when p_kind = 'chat' then 'chat' else 'avis' end);
end $$;
revoke execute on function public.admin_feedback_reply(uuid, text, text) from public, anon;
grant execute on function public.admin_feedback_reply(uuid, text, text) to authenticated;

-- le tableau de bord compte les messages de chat non lus à part
notify pgrst, 'reload schema';


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-suivi.sql
-- =====================================================================
-- Yaltris by Madeyla : tableau de suivi partagé entre les administrateurs
-- (ce qui marche, ce qui ne marche pas, ce qu'il reste à tester)
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- =====================================================================
create table if not exists public.admin_notes (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 1 and 200),
  status text not null default 'todo' check (status in ('ok', 'ko', 'todo')),
  note text not null default '' check (length(note) <= 2000),
  author text not null default '',
  updated_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.admin_notes enable row level security;
drop policy if exists "Admins seulement" on public.admin_notes;
create policy "Admins seulement" on public.admin_notes for all
  using ((select public.is_admin())) with check ((select public.is_admin()));
grant select, insert, update, delete on public.admin_notes to authenticated;

-- Qui a écrit / modifié : rempli automatiquement avec l'email de l'admin
create or replace function public.admin_notes_stamp() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare v text := coalesce((select email from auth.users where id = auth.uid()), '');
begin
  if tg_op = 'INSERT' then new.author := v; new.created_at := now(); end if;
  new.updated_by := v;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists admin_notes_stamp on public.admin_notes;
create trigger admin_notes_stamp before insert or update on public.admin_notes
  for each row execute function public.admin_notes_stamp();

-- Liste de départ : les essais de la phase test
insert into public.admin_notes (title, note)
select t, n from (values
  ('Vérifier l''installation (Admin)', 'Tout doit être vert'),
  ('Créer un produit avec photo', ''),
  ('Faire une vente et envoyer le reçu sur WhatsApp', ''),
  ('Vente à crédit puis encaissement dans la fiche client', ''),
  ('Remise pendant la vente / geste commercial après', ''),
  ('Demande d''accès collaborateur, validation, connexion', ''),
  ('Désactiver puis réactiver un collaborateur', ''),
  ('Note vocale et dictée (Android et iPhone)', ''),
  ('Vente sans internet puis retour du réseau', ''),
  ('Avis : message d''un adhérent et réponse', ''),
  ('Abonnement : essai, Pro, Premium, vitrine', '')
) as x(t, n)
where not exists (select 1 from public.admin_notes);

notify pgrst, 'reload schema';

-- Tableau de bord des créateurs : vue d'ensemble (aucun montant de vente des boutiques)
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  with shops_ as (
    select s.*, u.created_at as signed_up, u.last_sign_in_at
    from public.shops s join auth.users u on u.id = s.user_id
    where not exists (select 1 from public.staff st where st.user_id = s.user_id)
  )
  select jsonb_build_object(
    'shops', (select count(*) from shops_),
    'new_7d', (select count(*) from shops_ where signed_up > now() - interval '7 days'),
    'active_7d', (select count(distinct x.shop_id) from public.sales x where x.created_at > now() - interval '7 days'),
    'logged_today', (select count(*) from auth.users where last_sign_in_at > date_trunc('day', now())),
    'trial', (select count(*) from shops_ where plan = 'trial' and (plan_until is null or plan_until >= current_date)),
    'pro', (select count(*) from shops_ where plan = 'pro' and (plan_until is null or plan_until >= current_date)),
    'premium', (select count(*) from shops_ where plan = 'premium' and (plan_until is null or plan_until >= current_date)),
    'expired', (select count(*) from shops_ where plan_until < current_date),
    'paying_pro', (select count(*) from shops_ where plan = 'pro' and plan_until >= current_date and not public.is_admin_shop(user_id)),
    'paying_premium', (select count(*) from shops_ where plan = 'premium' and plan_until >= current_date and not public.is_admin_shop(user_id)),
    'ending_7d', (select count(*) from shops_ where plan_until between current_date and current_date + 7),
    'collaborators', (select count(*) from public.staff where user_id is not null and active),
    'pending_requests', (select count(*) from public.staff_requests),
    'sales_today', (select count(*) from public.sales where status = 'paid' and created_at > date_trunc('day', now())),
    'sales_7d', (select count(*) from public.sales where status = 'paid' and created_at > now() - interval '7 days'),
    'products', (select count(*) from public.products where not archived),
    'vitrines', (select count(*) from shops_ where vitrine and plan = 'premium'),
    'feedback_unread', (select count(*) from public.feedback_messages where sender = 'shop' and read_at is null and kind = 'avis'),
    'chat_unread', (select count(*) from public.feedback_messages where sender = 'shop' and read_at is null and kind = 'chat'),
    'rating', (select round(avg(rating), 1) from public.feedback_messages where rating is not null),
    'ratings', (select count(*) from public.feedback_messages where rating is not null),
    'issues', (select count(*) from public.admin_notes where status = 'ko'),
    'signups', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d) from (
        select date_trunc('day', signed_up)::date d, count(*) n from shops_
        where signed_up > now() - interval '30 days' group by 1) z), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d) from (
        select date_trunc('day', created_at)::date d, count(*) n from public.sales
        where status = 'paid' and created_at > now() - interval '14 days' group by 1) z), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke execute on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;
notify pgrst, 'reload schema';

-- >>>>>>>>>>>>>>>>>>>> Pro Max : voir l'équipe d'une entreprise
create or replace function public.admin_shop_staff(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', st.name, 'login', st.login, 'active', st.active,
            'account', st.user_id is not null, 'since', st.created_at,
            'last_login', (select u.last_sign_in_at from auth.users u where u.id = st.user_id)) order by st.created_at)
    from public.staff st where st.shop_id = p_shop), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object('name', r.name, 'login', r.login, 'pending', true, 'since', r.created_at))
    from public.staff_requests r where r.shop_id = p_shop), '[]'::jsonb);
end $$;
revoke execute on function public.admin_shop_staff(uuid) from public, anon;
grant execute on function public.admin_shop_staff(uuid) to authenticated;
notify pgrst, 'reload schema';


-- >>>>>>>>>>>>>>>>>>>> Espace « Pro Max » : seulement Seynabou et Momo
delete from public.admins where email not in ('seynabou.mare7@gmail.com', 'maremouhamed77@gmail.com');
insert into public.admins (email) values ('seynabou.mare7@gmail.com'), ('maremouhamed77@gmail.com') on conflict do nothing;
alter table public.shops disable trigger user;
update public.shops set plan = 'premium', plan_until = null where public.is_admin_shop(user_id);
alter table public.shops enable trigger user;
notify pgrst, 'reload schema';


-- >>>>>>>>>>>>>>>>>>>> Nom de la boutique « Momo boutique » → « Yaltris Boutique »
update public.shops set company = 'Yaltris Boutique' where lower(trim(company)) = 'momo boutique';

notify pgrst, 'reload schema';

-- Vérification : administrateurs et abonnements
select a.email as administrateur, s.company as boutique, s.plan as abonnement, s.plan_until as jusqu_au
  from public.admins a
  left join auth.users u on lower(u.email) = a.email
  left join public.shops s on s.user_id = u.id
 order by a.email;
-- Correctif Yaltris : « Erreur de synchronisation »
-- La table des collaborateurs (staff) avait des droits de lecture limités à certaines colonnes ;
-- les nouvelles colonnes (identifiant, compte) n'étaient pas lisibles, donc l'appli échouait au démarrage.
-- Les anciens codes PIN ne servent plus : on les efface, puis on autorise la lecture de la table.
-- Chaque boutique ne voit toujours que ses propres collaborateurs (règles de sécurité inchangées).
update public.staff set pin_hash = '' where pin_hash is distinct from '';
grant select on public.staff to authenticated;
notify pgrst, 'reload schema';
select 'Correctif appliqué : rouvrez l''application.' as resultat;
-- Yaltris : reçus PDF envoyés directement sur le WhatsApp du client
-- Crée l'espace « recus » où l'appli range le PDF de chaque reçu.
-- Chaque boutique (chef et vendeurs) ne peut déposer des reçus que dans son propre dossier.
-- Le lien d'un reçu est impossible à deviner : seul le client qui le reçoit peut l'ouvrir.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recus', 'recus', true, 1048576, array['application/pdf'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['application/pdf'];

drop policy if exists "Recus : lire les siens" on storage.objects;
create policy "Recus : lire les siens" on storage.objects for select to authenticated
  using (bucket_id = 'recus' and (storage.foldername(name))[1] = (select public.my_shop())::text);

drop policy if exists "Recus : deposer" on storage.objects;
create policy "Recus : deposer" on storage.objects for insert to authenticated
  with check (bucket_id = 'recus' and (storage.foldername(name))[1] = (select public.my_shop())::text);

drop policy if exists "Recus : remplacer" on storage.objects;
create policy "Recus : remplacer" on storage.objects for update to authenticated
  using (bucket_id = 'recus' and (storage.foldername(name))[1] = (select public.my_shop())::text)
  with check (bucket_id = 'recus' and (storage.foldername(name))[1] = (select public.my_shop())::text);

select 'Espace des reçus PDF prêt' as resultat;
-- =====================================================================
-- Yaltris : un stock par vendeur
-- * Les produits restent partagés entre le chef et les vendeurs.
-- * Chaque vendeur a SON stock : il vend dessus, peut l'ajuster, et le chef peut lui en donner.
-- * Un vendeur ne voit jamais le stock des autres vendeurs.
-- * Le chef voit le stock de toute l'équipe, et peut montrer le sien aux vendeurs (interrupteur).
-- =====================================================================

alter table public.shops add column if not exists share_stock boolean not null default false;
alter table public.stock_moves add column if not exists staff_id uuid references public.staff(id) on delete set null;

create table if not exists public.seller_stock (
  shop_id    uuid not null,
  product_id uuid not null references public.products(id) on delete cascade,
  staff_id   uuid not null references public.staff(id) on delete cascade,
  qty        integer not null default 0 check (qty >= 0),
  updated_at timestamptz not null default now(),
  primary key (product_id, staff_id)
);
create index if not exists seller_stock_shop on public.seller_stock (shop_id);
alter table public.seller_stock enable row level security;
revoke all on public.seller_stock from public, anon, authenticated;  -- accès uniquement par les fonctions ci-dessous

-- Le stock du chef (colonne products.stock) n'est plus lisible directement : il passe par stock_view().
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'products' and column_name <> 'stock';
  execute 'revoke select on public.products from anon, authenticated';
  execute format('grant select (%s) on public.products to authenticated', v_cols);
end $$;

-- Un vendeur ne peut pas toucher directement au stock du chef
create or replace function public.guard_owner_stock() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and public.my_staff() is not null then
    if tg_op = 'INSERT' then
      new.stock := case when new.stock is null then null else 0 end;
    elsif new.stock is distinct from old.stock then
      new.stock := old.stock;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_owner_stock on public.products;
create trigger guard_owner_stock before insert or update on public.products
  for each row execute function public.guard_owner_stock();

-- Mouvements de stock : un vendeur ne voit que les siens
drop policy if exists "Mouvements : vendeur" on public.stock_moves;
create policy "Mouvements : vendeur" on public.stock_moves as restrictive for select to authenticated
  using (public.my_staff() is null or staff_id = public.my_staff());

-- Ce que chacun a le droit de voir
create or replace function public.stock_view()
returns table (product_id uuid, staff_id uuid, holder text, qty integer, unlimited boolean)
language sql stable security definer set search_path = public as $$
  with ctx as (
    select public.my_shop() as shop, public.my_staff() as me,
           coalesce((select share_stock from public.shops where user_id = public.my_shop()), false) as shared
  )
  select p.id, null::uuid, 'Chef d''entreprise'::text, coalesce(p.stock, 0), p.stock is null
    from public.products p, ctx
   where p.shop_id = ctx.shop and not p.archived
     and (ctx.me is null or p.stock is null or ctx.shared)
  union all
  select s.product_id, s.staff_id, st.name, s.qty, false
    from public.seller_stock s
    join public.staff st on st.id = s.staff_id
    join public.products p on p.id = s.product_id and not p.archived, ctx
   where s.shop_id = ctx.shop and (ctx.me is null or s.staff_id = ctx.me)
$$;
revoke execute on function public.stock_view() from public, anon;
grant execute on function public.stock_view() to authenticated;

-- Remet du stock à qui l'avait (annulation de vente)
create or replace function public.give_back_stock(p_shop uuid, p_product uuid, p_staff uuid, p_qty integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_product is null or coalesce(p_qty, 0) <= 0 then return; end if;
  if not exists (select 1 from public.products where id = p_product and stock is not null) then return; end if;
  if p_staff is not null and exists (select 1 from public.staff where id = p_staff and shop_id = p_shop) then
    insert into public.seller_stock (shop_id, product_id, staff_id, qty) values (p_shop, p_product, p_staff, p_qty)
    on conflict (product_id, staff_id) do update set qty = public.seller_stock.qty + excluded.qty, updated_at = now();
  else
    update public.products set stock = stock + p_qty, updated_at = now() where id = p_product and stock is not null;
  end if;
end $$;
revoke execute on function public.give_back_stock(uuid, uuid, uuid, integer) from public, anon, authenticated;

-- Réception de marchandise : sur le stock de celui qui la saisit
create or replace function public.restock(p_product_id uuid, p_qty integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public.my_shop(); v_me uuid := public.my_staff(); v_prod public.products; v_new integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Saisissez une quantité supérieure à 0.'; end if;
  perform public.lock_shop(v_shop);
  select * into v_prod from public.products where id = p_product_id and shop_id = v_shop and not archived for update;
  if not found then raise exception 'Produit introuvable.'; end if;
  if v_me is not null then
    if v_prod.stock is null then raise exception 'Ce produit est en stock illimité.'; end if;
    insert into public.seller_stock (shop_id, product_id, staff_id, qty) values (v_shop, v_prod.id, v_me, p_qty)
    on conflict (product_id, staff_id) do update set qty = public.seller_stock.qty + excluded.qty, updated_at = now()
    returning qty into v_new;
  else
    update public.products set stock = coalesce(stock, 0) + p_qty, updated_at = now()
     where id = v_prod.id returning stock into v_new;
  end if;
  insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
  values (v_shop, v_prod.id, v_prod.name, 'reassort', p_qty, 'Réception', v_me);
  return jsonb_build_object('id', v_prod.id, 'stock', v_new);
end $$;

-- Inventaire : corrige le stock de celui qui le saisit
create or replace function public.set_stock(p_product_id uuid, p_stock integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public.my_shop(); v_me uuid := public.my_staff(); v_prod public.products; v_old integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if p_stock is not null and p_stock < 0 then raise exception 'Le stock ne peut pas être négatif.'; end if;
  perform public.lock_shop(v_shop);
  select * into v_prod from public.products where id = p_product_id and shop_id = v_shop and not archived for update;
  if not found then raise exception 'Produit introuvable.'; end if;
  if v_me is not null then
    if v_prod.stock is null then return jsonb_build_object('id', v_prod.id, 'stock', null); end if;
    select qty into v_old from public.seller_stock where product_id = v_prod.id and staff_id = v_me for update;
    insert into public.seller_stock (shop_id, product_id, staff_id, qty) values (v_shop, v_prod.id, v_me, coalesce(p_stock, 0))
    on conflict (product_id, staff_id) do update set qty = excluded.qty, updated_at = now();
    if coalesce(p_stock, 0) <> coalesce(v_old, 0) then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'correction', coalesce(p_stock, 0) - coalesce(v_old, 0), 'Inventaire', v_me);
    end if;
    return jsonb_build_object('id', v_prod.id, 'stock', coalesce(p_stock, 0));
  end if;
  v_old := v_prod.stock;
  update public.products set stock = p_stock, updated_at = now() where id = v_prod.id;
  if coalesce(p_stock, 0) <> coalesce(v_old, 0) then
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
    values (v_shop, v_prod.id, v_prod.name, 'correction', coalesce(p_stock, 0) - coalesce(v_old, 0), 'Inventaire');
  end if;
  return jsonb_build_object('id', v_prod.id, 'stock', p_stock);
end $$;

-- Le chef donne du stock à un vendeur (quantité positive) ou le reprend (quantité négative)
create or replace function public.transfer_stock(p_product_id uuid, p_staff_id uuid, p_qty integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public.my_shop(); v_prod public.products; v_staff public.staff; v_have integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if public.my_staff() is not null then raise exception 'Seul le chef d''entreprise peut répartir le stock.'; end if;
  if p_qty is null or p_qty = 0 then raise exception 'Saisissez une quantité.'; end if;
  perform public.lock_shop(v_shop);
  select * into v_prod from public.products where id = p_product_id and shop_id = v_shop and not archived for update;
  if not found then raise exception 'Produit introuvable.'; end if;
  if v_prod.stock is null then raise exception 'Ce produit est en stock illimité : rien à répartir.'; end if;
  select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop;
  if not found then raise exception 'Vendeur introuvable.'; end if;
  select coalesce(qty, 0) into v_have from public.seller_stock where product_id = v_prod.id and staff_id = v_staff.id for update;
  v_have := coalesce(v_have, 0);
  if p_qty > 0 and v_prod.stock < p_qty then
    raise exception 'Votre stock de % est insuffisant (reste %).', v_prod.name, v_prod.stock;
  end if;
  if p_qty < 0 and v_have < -p_qty then
    raise exception '% n''a que % % en stock.', v_staff.name, v_have, v_prod.name;
  end if;
  update public.products set stock = stock - p_qty, updated_at = now() where id = v_prod.id;
  insert into public.seller_stock (shop_id, product_id, staff_id, qty) values (v_shop, v_prod.id, v_staff.id, p_qty)
  on conflict (product_id, staff_id) do update set qty = public.seller_stock.qty + excluded.qty, updated_at = now();
  insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id) values
    (v_shop, v_prod.id, v_prod.name, 'transfert', -p_qty, case when p_qty > 0 then 'Donné à ' else 'Repris à ' end || v_staff.name, null),
    (v_shop, v_prod.id, v_prod.name, 'transfert', p_qty, case when p_qty > 0 then 'Reçu du chef' else 'Rendu au chef' end, v_staff.id);
  return jsonb_build_object('product_id', v_prod.id, 'staff_id', v_staff.id, 'owner_stock', v_prod.stock - p_qty, 'staff_stock', v_have + p_qty);
end $$;
revoke execute on function public.transfer_stock(uuid, uuid, integer) from public, anon;
grant execute on function public.transfer_stock(uuid, uuid, integer) to authenticated;

-- Ventes : le vendeur vend sur son stock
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
  v_have  integer;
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
    if v_prod.stock is not null then
      if v_staff.id is not null then
        -- un vendeur vend sur son propre stock
        select qty into v_have from public.seller_stock
         where product_id = v_prod.id and staff_id = v_staff.id for update;
        if coalesce(v_have, 0) < v_qty then
          raise exception 'Stock insuffisant pour % (votre stock : %).', v_prod.name, coalesce(v_have, 0);
        end if;
      elsif v_prod.stock < v_qty then
        raise exception 'Stock insuffisant pour % (reste %).', v_prod.name, v_prod.stock;
      end if;
    end if;
    insert into public.sale_items (sale_id, shop_id, product_id, name, unit_price, qty, line_total)
    values (v_sale.id, v_shop, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
    if v_prod.stock is not null then
      if v_staff.id is not null then
        update public.seller_stock set qty = qty - v_qty, updated_at = now()
         where product_id = v_prod.id and staff_id = v_staff.id;
      else
        update public.products set stock = stock - v_qty, updated_at = now() where id = v_prod.id;
      end if;
    end if;
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
    values (v_shop, v_prod.id, v_prod.name, 'vente', -v_qty, 'Reçu n°' || v_num, v_staff.id);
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

-- Annulations : le stock revient à qui l'avait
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
    perform public.give_back_stock(v_shop, v_line.product_id, v_sale.staff_id, v_qty);
    if v_line.product_id is not null then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_line.product_id, v_line.name, 'annulation', v_qty, 'Reçu n°' || v_sale.number, v_sale.staff_id);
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
    perform public.give_back_stock(v_shop, v_item.product_id, v_sale.staff_id, v_item.qty - v_item.cancelled_qty);
    if v_item.product_id is not null then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_item.product_id, v_item.name, 'annulation', v_item.qty - v_item.cancelled_qty, 'Reçu n°' || v_sale.number, v_sale.staff_id);
    end if;
  end loop;
  update public.sale_items set cancelled_qty = qty where sale_id = v_sale.id;
  return public.sale_json(v_sale.id);
end $function$;

notify pgrst, 'reload schema';
select 'Stock par vendeur installé' as resultat;
-- Yaltris : connexion collaborateur plus tolérante sur le nom de l'entreprise
-- * accents, majuscules, espaces et ponctuation ignorés (« Végéta by Nanou » = « vegeta by nanou »)
-- * un morceau du nom suffit s'il ne correspond qu'à une seule entreprise (« Vegeta » → Vegeta by Nanou)
-- * suggestions pendant la saisie (3 lettres minimum, 5 résultats maximum)
create or replace function public.norm_shop_name(t text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(
           translate(lower(coalesce(t, '')),
                     'àâäáãåāçćčéèêëēęíìîïīñńóòôöõøōúùûüūýÿž',
                     'aaaaaaaccceeeeeeiiiiinnoooooooouuuuuyyz'),
           '[^a-z0-9]+', '', 'g')
$$;

create or replace function public.find_shop(p_ident text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v text := public.norm_shop_name(p_ident); n int; r uuid;
begin
  if v = '' then raise exception 'Saisissez le nom de l''entreprise.'; end if;
  -- le code de la boutique marche toujours
  select user_id into r from public.shops where code = upper(trim(p_ident));
  if r is not null then return r; end if;
  -- nom exact (sans accents, espaces ni majuscules)
  select count(*), min(user_id::text)::uuid into n, r from public.shops where public.norm_shop_name(company) = v;
  if n = 1 then return r; end if;
  if n > 1 then raise exception 'Plusieurs entreprises portent ce nom : demandez à votre chef d''entreprise son code (Réglages > Équipe).'; end if;
  -- un morceau du nom, s'il est assez long et ne désigne qu'une entreprise
  if length(v) >= 4 then
    select count(*), min(user_id::text)::uuid into n, r from public.shops where public.norm_shop_name(company) like '%' || v || '%';
    if n = 1 then return r; end if;
    if n > 1 then raise exception 'Plusieurs entreprises correspondent : choisissez la bonne dans la liste, ou tapez le nom complet.'; end if;
  end if;
  raise exception 'Aucune entreprise ne porte ce nom. Vérifiez l''orthographe auprès de votre chef d''entreprise.';
end $$;

create or replace function public.search_shops(p_q text)
returns table (company text) language sql stable security definer set search_path = public as $$
  select s.company from public.shops s
   where length(public.norm_shop_name(p_q)) >= 3
     and public.norm_shop_name(s.company) like '%' || public.norm_shop_name(p_q) || '%'
   order by (public.norm_shop_name(s.company) like public.norm_shop_name(p_q) || '%') desc, s.company
   limit 5
$$;
revoke execute on function public.search_shops(text) from public;
grant execute on function public.search_shops(text) to anon, authenticated;

notify pgrst, 'reload schema';
select 'Recherche du nom d''entreprise améliorée' as resultat;
-- =====================================================================
-- Yaltris : chaque vendeur a SES clients ; le chef voit les siens + le nombre de clients par vendeur.
--           Le chef d'entreprise peut mettre son nom (affiché sur ses reçus).
-- =====================================================================
alter table public.shops add column if not exists owner_name text not null default '';
alter table public.customers add column if not exists staff_id uuid references public.staff(id) on delete set null;
create index if not exists customers_staff on public.customers (shop_id, staff_id);
-- un même numéro peut être client du chef ET d'un vendeur (chacun sa fiche)
drop index if exists public.customers_phone_uniq;
create unique index if not exists customers_phone_uniq on public.customers (shop_id, staff_id, phone) nulls not distinct
  where phone is not null and phone <> '';

-- Clients existants : ils appartiennent à celui qui leur a vendu en premier (sinon au chef)
update public.customers c
   set staff_id = (select s.staff_id from public.sales s where s.customer_id = c.id order by s.created_at limit 1)
 where c.staff_id is null
   and exists (select 1 from public.sales s where s.customer_id = c.id and s.staff_id is not null);

-- Un client ajouté par un vendeur (à la main ou depuis ses contacts) est à lui
create or replace function public.customer_owner() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' then
    new.staff_id := public.my_staff();
  end if;
  return new;
end $$;
drop trigger if exists customer_owner on public.customers;
create trigger customer_owner before insert on public.customers
  for each row execute function public.customer_owner();

-- Chacun ne voit, ne modifie et ne supprime que SES clients
drop policy if exists "Clients : chacun les siens" on public.customers;
create policy "Clients : chacun les siens" on public.customers as restrictive for all to authenticated
  using (staff_id is not distinct from public.my_staff())
  with check (staff_id is not distinct from public.my_staff());

-- Pour le chef : le nombre de clients de chaque vendeur (sans leurs coordonnées)
create or replace function public.team_client_counts()
returns table (staff_id uuid, name text, clients bigint, active boolean)
language sql stable security definer set search_path = public as $$
  select st.id, st.name, count(c.id), st.active
    from public.staff st
    left join public.customers c on c.staff_id = st.id
   where st.shop_id = public.my_shop() and public.my_staff() is null
   group by st.id, st.name, st.active
   order by count(c.id) desc, st.name
$$;
revoke execute on function public.team_client_counts() from public, anon;
grant execute on function public.team_client_counts() to authenticated;

-- Ventes : le client est cherché (ou créé) dans le fichier de celui qui vend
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
  v_have  integer;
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
    select id into v_cust from public.customers
      where shop_id = v_shop and phone = v_phone and staff_id is not distinct from v_staff.id limit 1;
  else
    select id into v_cust from public.customers
      where shop_id = v_shop and (phone is null or phone = '') and lower(name) = lower(v_name)
        and staff_id is not distinct from v_staff.id limit 1;
  end if;
  if v_cust is null then
    insert into public.customers (shop_id, name, phone, zone, address, staff_id)
    values (v_shop, v_name, v_phone, v_zone, v_addr, v_staff.id) returning id into v_cust;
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
    if v_prod.stock is not null then
      if v_staff.id is not null then
        -- un vendeur vend sur son propre stock
        select qty into v_have from public.seller_stock
         where product_id = v_prod.id and staff_id = v_staff.id for update;
        if coalesce(v_have, 0) < v_qty then
          raise exception 'Stock insuffisant pour % (votre stock : %).', v_prod.name, coalesce(v_have, 0);
        end if;
      elsif v_prod.stock < v_qty then
        raise exception 'Stock insuffisant pour % (reste %).', v_prod.name, v_prod.stock;
      end if;
    end if;
    insert into public.sale_items (sale_id, shop_id, product_id, name, unit_price, qty, line_total)
    values (v_sale.id, v_shop, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
    if v_prod.stock is not null then
      if v_staff.id is not null then
        update public.seller_stock set qty = qty - v_qty, updated_at = now()
         where product_id = v_prod.id and staff_id = v_staff.id;
      else
        update public.products set stock = stock - v_qty, updated_at = now() where id = v_prod.id;
      end if;
    end if;
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
    values (v_shop, v_prod.id, v_prod.name, 'vente', -v_qty, 'Reçu n°' || v_num, v_staff.id);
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

notify pgrst, 'reload schema';
select 'Clients par vendeur et nom du chef installés' as resultat;


-- V36 : vente possible sans coordonnées client (« Client de passage »)
-- Sans nom ni numéro, aucune fiche client n'est créée. Le crédit exige toujours un nom.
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
  v_have  integer;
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
  v_passage boolean := false;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);

  if p_client_ref is not null then
    select * into v_sale from public.sales where shop_id = v_shop and client_ref = p_client_ref;
    if found then return public.sale_json(v_sale.id); end if;
  end if;

  -- Sans nom ni numéro : client de passage, aucune fiche client
  if v_phone is null and (v_name = '' or lower(v_name) = 'client de passage') then
    if p_payment = 'credit' then raise exception 'Pour une vente à crédit, saisissez le nom du client.'; end if;
    v_name := 'Client de passage';
    v_passage := true;
  elsif v_name = '' then
    v_name := 'Client';
  end if;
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
  if public.my_staff() is not null then p_staff_id := public.my_staff(); end if;
  if p_staff_id is not null then
    select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop and active;
    if not found then raise exception 'Vendeur inconnu.'; end if;
  end if;

  if not v_passage then
    if v_phone is not null then
      select id into v_cust from public.customers
        where shop_id = v_shop and phone = v_phone and staff_id is not distinct from v_staff.id limit 1;
    else
      select id into v_cust from public.customers
        where shop_id = v_shop and (phone is null or phone = '') and lower(name) = lower(v_name)
          and staff_id is not distinct from v_staff.id limit 1;
    end if;
    if v_cust is null then
      insert into public.customers (shop_id, name, phone, zone, address, staff_id)
      values (v_shop, v_name, v_phone, v_zone, v_addr, v_staff.id) returning id into v_cust;
    else
      update public.customers
         set name = case when v_name <> 'Client' then v_name else name end,
             zone = case when v_zone <> '' then v_zone else zone end,
             address = case when v_addr <> '' then v_addr else address end
       where id = v_cust;
    end if;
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
    if v_prod.stock is not null then
      if v_staff.id is not null then
        select qty into v_have from public.seller_stock
         where product_id = v_prod.id and staff_id = v_staff.id for update;
        if coalesce(v_have, 0) < v_qty then
          raise exception 'Stock insuffisant pour % (votre stock : %).', v_prod.name, coalesce(v_have, 0);
        end if;
      elsif v_prod.stock < v_qty then
        raise exception 'Stock insuffisant pour % (reste %).', v_prod.name, v_prod.stock;
      end if;
    end if;
    insert into public.sale_items (sale_id, shop_id, product_id, name, unit_price, qty, line_total)
    values (v_sale.id, v_shop, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
    if v_prod.stock is not null then
      if v_staff.id is not null then
        update public.seller_stock set qty = qty - v_qty, updated_at = now()
         where product_id = v_prod.id and staff_id = v_staff.id;
      else
        update public.products set stock = stock - v_qty, updated_at = now() where id = v_prod.id;
      end if;
    end if;
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
    values (v_shop, v_prod.id, v_prod.name, 'vente', -v_qty, 'Reçu n°' || v_num, v_staff.id);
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

  if not v_passage then
    delete from public.prospects
     where shop_id = v_shop
       and ((v_phone is not null and public.norm_phone(phone) = v_phone) or lower(trim(name)) = lower(v_name));
  end if;

  return public.sale_json(v_sale.id);
end $function$;

select 'Vente sans client (client de passage) installée' as resultat;


-- V37 : Pro Max — message à tous les chefs d'entreprise (arrive dans le chat Yaltris de chaque boutique)
-- {boutique} = nom de l'entreprise, {nom} = nom du chef (ou de l'entreprise s'il n'est pas renseigné)
create or replace function public.admin_broadcast(p_body text, p_shops uuid[] default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_n integer;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Écrivez un message.'; end if;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  select s.user_id, 'admin', 'Yaltris',
         left(replace(replace(trim(p_body), '{boutique}', coalesce(nullif(trim(s.company), ''), 'votre boutique')),
                      '{nom}', coalesce(nullif(trim(s.owner_name), ''), nullif(trim(s.company), ''), '')), 2000),
         'chat'
    from public.shops s
   where not public.is_admin_shop(s.user_id)
     and (p_shops is null or s.user_id = any(p_shops));
  get diagnostics v_n = row_count;
  return v_n;
end $function$;
revoke all on function public.admin_broadcast(text, uuid[]) from public, anon;
grant execute on function public.admin_broadcast(text, uuid[]) to authenticated;

select 'Message à tous installé' as resultat;


-- V38 : messages groupés
-- Proposés par Yaltris (Pro Max) dans group_templates ; chaque boutique choisit un message proposé
-- (shops.msg_group_tpl, mis à jour automatiquement) ou écrit le sien (shops.msg_group).
create table if not exists public.group_templates (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  body text not null check (length(body) between 1 and 2000),
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.group_templates enable row level security;
drop policy if exists "Messages groupés : lecture" on public.group_templates;
create policy "Messages groupés : lecture" on public.group_templates for select to authenticated using (true);
drop policy if exists "Messages groupés : Pro Max" on public.group_templates;
create policy "Messages groupés : Pro Max" on public.group_templates for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.group_templates to authenticated;
revoke all on public.group_templates from anon;

alter table public.shops add column if not exists msg_group text not null default '';
alter table public.shops add column if not exists msg_group_tpl uuid references public.group_templates(id) on delete set null;

insert into public.group_templates (title, body, sort)
select * from (values
  ('Remerciement', 'Bonjour {cliente} 😊 Toute l''équipe de {boutique} vous remercie pour votre fidélité ! Passez nous voir : de nouveaux articles vous attendent.', 1),
  ('Nouveautés', 'Bonjour {cliente} ! {boutique} vient de recevoir de nouveaux articles. Voulez-vous que je vous envoie des photos ?', 2),
  ('Fêtes de fin d''année', 'Bonjour {cliente} 🎉 {boutique} vous souhaite de belles fêtes de fin d''année ! Merci d''avoir été à nos côtés cette année.', 3)
) v(title, body, sort)
where not exists (select 1 from public.group_templates);

select 'Messages groupés installés' as resultat;


-- V41 : stock partagé du chef d'entreprise, vendable par les vendeurs
-- Le chef partage tout son stock (shops.share_stock) ou seulement certains produits (products.shared).
-- Les vendeurs voient ce stock et peuvent le vendre : on retire d'abord leur propre stock, puis celui du chef.
alter table public.products add column if not exists shared boolean not null default false;

drop function if exists public.stock_view();
create function public.stock_view()
returns table(product_id uuid, staff_id uuid, holder text, qty integer, unlimited boolean, shared boolean)
language sql stable security definer set search_path to 'public' as $function$
  with ctx as (
    select public.my_shop() as shop, public.my_staff() as me,
           coalesce((select share_stock from public.shops where user_id = public.my_shop()), false) as share_all
  )
  select p.id, null::uuid, 'Chef d''entreprise'::text, coalesce(p.stock, 0), p.stock is null, (ctx.share_all or p.shared)
    from public.products p, ctx
   where p.shop_id = ctx.shop and not p.archived
     and (ctx.me is null or p.stock is null or ctx.share_all or p.shared)
  union all
  select s.product_id, s.staff_id, st.name, s.qty, false, false
    from public.seller_stock s
    join public.staff st on st.id = s.staff_id
    join public.products p on p.id = s.product_id and not p.archived, ctx
   where s.shop_id = ctx.shop and (ctx.me is null or s.staff_id = ctx.me)
$function$;
revoke all on function public.stock_view() from public, anon;
grant execute on function public.stock_view() to authenticated;

-- Le chef choisit : tout partager, ou une liste de produits (p_all = false)
create or replace function public.set_shared_stock(p_all boolean, p_products uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_shop uuid := public.my_shop(); v_n integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if public.my_staff() is not null then raise exception 'Seul le chef d''entreprise peut partager son stock.'; end if;
  update public.shops set share_stock = coalesce(p_all, false) where user_id = v_shop;
  update public.products set shared = (id = any(coalesce(p_products, '{}'))) where shop_id = v_shop
     and shared is distinct from (id = any(coalesce(p_products, '{}')));
  select count(*) into v_n from public.products where shop_id = v_shop and shared and not archived;
  return jsonb_build_object('all', coalesce(p_all, false), 'products', v_n);
end $function$;
revoke all on function public.set_shared_stock(boolean, uuid[]) from public, anon;
grant execute on function public.set_shared_stock(boolean, uuid[]) to authenticated;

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
  v_have  integer;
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
  v_passage boolean := false;
  v_share_all boolean := false;
  v_chef  integer;
  v_from_me integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);
  select coalesce(share_stock, false) into v_share_all from public.shops where user_id = v_shop;

  if p_client_ref is not null then
    select * into v_sale from public.sales where shop_id = v_shop and client_ref = p_client_ref;
    if found then return public.sale_json(v_sale.id); end if;
  end if;

  -- Sans nom ni numéro : client de passage, aucune fiche client
  if v_phone is null and (v_name = '' or lower(v_name) = 'client de passage') then
    if p_payment = 'credit' then raise exception 'Pour une vente à crédit, saisissez le nom du client.'; end if;
    v_name := 'Client de passage';
    v_passage := true;
  elsif v_name = '' then
    v_name := 'Client';
  end if;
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
  if public.my_staff() is not null then p_staff_id := public.my_staff(); end if;
  if p_staff_id is not null then
    select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop and active;
    if not found then raise exception 'Vendeur inconnu.'; end if;
  end if;

  if not v_passage then
    if v_phone is not null then
      select id into v_cust from public.customers
        where shop_id = v_shop and phone = v_phone and staff_id is not distinct from v_staff.id limit 1;
    else
      select id into v_cust from public.customers
        where shop_id = v_shop and (phone is null or phone = '') and lower(name) = lower(v_name)
          and staff_id is not distinct from v_staff.id limit 1;
    end if;
    if v_cust is null then
      insert into public.customers (shop_id, name, phone, zone, address, staff_id)
      values (v_shop, v_name, v_phone, v_zone, v_addr, v_staff.id) returning id into v_cust;
    else
      update public.customers
         set name = case when v_name <> 'Client' then v_name else name end,
             zone = case when v_zone <> '' then v_zone else zone end,
             address = case when v_addr <> '' then v_addr else address end
       where id = v_cust;
    end if;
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
    if v_prod.stock is not null then
      if v_staff.id is not null then
        select qty into v_have from public.seller_stock
         where product_id = v_prod.id and staff_id = v_staff.id for update;
        v_have := coalesce(v_have, 0);
        -- stock du chef partagé (tout ou ce produit) : le vendeur peut aussi le vendre
        v_chef := case when v_share_all or v_prod.shared then greatest(v_prod.stock, 0) else 0 end;
        if v_have + v_chef < v_qty then
          if v_chef > 0 then
            raise exception 'Stock insuffisant pour % (votre stock : %, stock partagé du chef : %).', v_prod.name, v_have, v_chef;
          end if;
          raise exception 'Stock insuffisant pour % (votre stock : %).', v_prod.name, v_have;
        end if;
      elsif v_prod.stock < v_qty then
        raise exception 'Stock insuffisant pour % (reste %).', v_prod.name, v_prod.stock;
      end if;
    end if;
    insert into public.sale_items (sale_id, shop_id, product_id, name, unit_price, qty, line_total)
    values (v_sale.id, v_shop, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
    if v_prod.stock is not null then
      if v_staff.id is not null then
        -- d'abord le stock du vendeur, puis le stock partagé du chef
        v_from_me := least(v_have, v_qty);
        if v_from_me > 0 then
          update public.seller_stock set qty = qty - v_from_me, updated_at = now()
           where product_id = v_prod.id and staff_id = v_staff.id;
        end if;
        if v_qty > v_from_me then
          update public.products set stock = stock - (v_qty - v_from_me), updated_at = now() where id = v_prod.id;
        end if;
      else
        update public.products set stock = stock - v_qty, updated_at = now() where id = v_prod.id;
      end if;
    end if;
    if v_staff.id is not null and v_prod.stock is not null and v_qty > v_from_me then
      if v_from_me > 0 then
        insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
        values (v_shop, v_prod.id, v_prod.name, 'vente', -v_from_me, 'Reçu n°' || v_num, v_staff.id);
      end if;
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'vente', -(v_qty - v_from_me), 'Reçu n°' || v_num || ' · stock du chef vendu par ' || v_staff.name, null);
    else
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'vente', -v_qty, 'Reçu n°' || v_num, v_staff.id);
    end if;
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

  if not v_passage then
    delete from public.prospects
     where shop_id = v_shop
       and ((v_phone is not null and public.norm_phone(phone) = v_phone) or lower(trim(name)) = lower(v_name));
  end if;

  return public.sale_json(v_sale.id);
end $function$;


select 'Stock partagé vendable installé' as resultat;


-- V42 : Pro Max — ajuster la fin d'une période d'essai ou d'un abonnement (au jour près)
create or replace function public.admin_set_until(p_shop uuid, p_until date)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  if p_until is null then raise exception 'Choisissez une date.'; end if;
  if p_until < current_date - 1 or p_until > current_date + interval '3 years' then raise exception 'Date invalide.'; end if;
  update public.shops set plan_until = p_until where user_id = p_shop;
  if not found then raise exception 'Boutique introuvable'; end if;
  return (select jsonb_build_object('plan', plan, 'plan_until', plan_until) from public.shops where user_id = p_shop);
end $function$;
revoke all on function public.admin_set_until(uuid, date) from public, anon;
grant execute on function public.admin_set_until(uuid, date) to authenticated;

select 'Ajustement des jours installé' as resultat;


-- V42 : Pro Max — modifier les produits d'une boutique à sa demande
-- (nom, prix, stock du chef d'entreprise, archiver), ajouter des produits ou importer une liste
create or replace function public.admin_save_product(p_shop uuid, p_id uuid, p_name text, p_price integer,
                                                     p_stock integer default null, p_set_stock boolean default true)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_prod public.products; v_name text := trim(coalesce(p_name, ''));
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if not exists (select 1 from public.shops where user_id = p_shop) then raise exception 'Boutique introuvable.'; end if;
  if v_name = '' then raise exception 'Saisissez le nom du produit.'; end if;
  if length(v_name) > 120 then raise exception 'Nom trop long.'; end if;
  if p_price is null or p_price < 0 then raise exception 'Prix invalide.'; end if;
  if p_stock is not null and p_stock < 0 then raise exception 'Le stock ne peut pas être négatif.'; end if;
  perform public.lock_shop(p_shop);
  if p_id is null then
    insert into public.products (shop_id, name, price, stock) values (p_shop, v_name, p_price, p_stock) returning * into v_prod;
    if coalesce(p_stock, 0) > 0 then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (p_shop, v_prod.id, v_prod.name, 'initial', p_stock, 'Ajouté par Yaltris');
    end if;
  else
    select * into v_prod from public.products where id = p_id and shop_id = p_shop for update;
    if not found then raise exception 'Produit introuvable.'; end if;
    update public.products
       set name = v_name, price = p_price,
           stock = case when p_set_stock then p_stock else stock end,
           updated_at = now()
     where id = p_id;
    if p_set_stock and coalesce(p_stock, 0) <> coalesce(v_prod.stock, 0) then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (p_shop, p_id, v_name, 'correction', coalesce(p_stock, 0) - coalesce(v_prod.stock, 0), 'Corrigé par Yaltris');
    end if;
    select * into v_prod from public.products where id = p_id;
  end if;
  return jsonb_build_object('id', v_prod.id, 'name', v_prod.name, 'price', v_prod.price, 'stock', v_prod.stock,
                            'photo', v_prod.photo, 'archived', v_prod.archived);
end $function$;
revoke all on function public.admin_save_product(uuid, uuid, text, integer, integer, boolean) from public, anon;
grant execute on function public.admin_save_product(uuid, uuid, text, integer, integer, boolean) to authenticated;

create or replace function public.admin_archive_product(p_shop uuid, p_id uuid, p_archived boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  update public.products set archived = coalesce(p_archived, true), updated_at = now() where id = p_id and shop_id = p_shop;
  if not found then raise exception 'Produit introuvable.'; end if;
end $function$;
revoke all on function public.admin_archive_product(uuid, uuid, boolean) from public, anon;
grant execute on function public.admin_archive_product(uuid, uuid, boolean) to authenticated;

select 'Modification des produits par Pro Max installée' as resultat;


-- V44 : corbeille — toute suppression est gardée 30 jours et peut être restaurée
-- Boutiques (Pro Max), clients, prospects, produits, collaborateurs, prospects Pro Max, messages proposés, notes de test.

create table if not exists public.trash (
  id bigint generated always as identity primary key,
  shop_id uuid,                       -- boutique concernée (null pour les éléments Pro Max)
  scope text not null default 'shop', -- 'shop' : visible par la boutique ; 'admin' : visible par Pro Max
  kind text not null,                 -- customers, prospects, products, staff, shop, admin_leads, group_templates, admin_notes
  ref uuid,                           -- identifiant de l'élément (produit, collaborateur, boutique)
  label text not null default '',
  data jsonb not null default '{}'::jsonb,
  deleted_by uuid default auth.uid(),
  deleted_at timestamptz not null default now(),
  restore_until timestamptz not null default now() + interval '30 days'
);
create index if not exists trash_shop_idx on public.trash (shop_id, deleted_at desc);
alter table public.trash enable row level security;
revoke all on public.trash from anon, authenticated;

alter table public.shops add column if not exists deleted_at timestamptz;
alter table public.staff add column if not exists removed_at timestamptz;

-- Copie de la ligne supprimée dans la corbeille (sauf pendant la purge définitive)
create or replace function public.trash_row() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v jsonb := to_jsonb(old); v_extra jsonb := '{}'::jsonb; v_scope text := 'shop';
begin
  if coalesce(current_setting('yak.purge', true), '') = '1' then return old; end if;
  if tg_table_name in ('admin_leads', 'group_templates', 'admin_notes') then v_scope := 'admin'; end if;
  if tg_table_name = 'customers' then
    v_extra := jsonb_build_object(
      'sales', coalesce((select jsonb_agg(id) from public.sales where customer_id = old.id), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(id) from public.payments where customer_id = old.id), '[]'::jsonb));
  end if;
  insert into public.trash (shop_id, scope, kind, ref, label, data)
  values (case when v ? 'shop_id' then (v->>'shop_id')::uuid end, v_scope, tg_table_name,
          case when (v->>'id') ~ '^[0-9a-f-]{36}$' then (v->>'id')::uuid end,
          left(coalesce(nullif(v->>'name', ''), nullif(v->>'title', ''), nullif(v->>'company', ''), nullif(v->>'body', ''), tg_table_name), 120),
          jsonb_build_object('row', v) || v_extra);
  return old;
end $function$;

drop trigger if exists customers_trash on public.customers;
create trigger customers_trash before delete on public.customers for each row execute function public.trash_row();
drop trigger if exists prospects_trash on public.prospects;
create trigger prospects_trash before delete on public.prospects for each row execute function public.trash_row();
drop trigger if exists admin_leads_trash on public.admin_leads;
create trigger admin_leads_trash before delete on public.admin_leads for each row execute function public.trash_row();
drop trigger if exists group_templates_trash on public.group_templates;
create trigger group_templates_trash before delete on public.group_templates for each row execute function public.trash_row();
drop trigger if exists admin_notes_trash on public.admin_notes;
create trigger admin_notes_trash before delete on public.admin_notes for each row execute function public.trash_row();

-- Produit supprimé (archivé) : il va dans la corbeille ; remis en vente : il en sort
create or replace function public.trash_product() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.archived and not old.archived then
    insert into public.trash (shop_id, kind, ref, label, data)
    values (new.shop_id, 'products', new.id, left(new.name, 120), jsonb_build_object('price', new.price));
  elsif old.archived and not new.archived then
    delete from public.trash where kind = 'products' and ref = new.id;
  end if;
  return new;
end $function$;
drop trigger if exists products_trash on public.products;
create trigger products_trash after update of archived on public.products for each row execute function public.trash_product();

-- Collaborateur retiré : son accès est bloqué, il reste restaurable 30 jours
create or replace function public.remove_staff(p_staff_id uuid)
returns void language plpgsql security definer set search_path to 'public', 'auth' as $function$
declare v public.staff;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut faire cela.'; end if;
  select * into v from public.staff where id = p_staff_id and shop_id = auth.uid();
  if not found then raise exception 'Collaborateur introuvable.'; end if;
  update public.staff set active = false, removed_at = now() where id = v.id;
  if v.user_id is not null then update auth.users set banned_until = 'infinity' where id = v.user_id; end if;
  insert into public.trash (shop_id, kind, ref, label, data)
  values (v.shop_id, 'staff', v.id, left(coalesce(v.name, 'Collaborateur'), 120), jsonb_build_object('user_id', v.user_id, 'was_active', v.active));
end $function$;

-- Boutique supprimée par Pro Max : mise de côté 30 jours (connexion bloquée, données gardées)
create or replace function public.admin_delete_shop(p_shop uuid)
returns void language plpgsql security definer set search_path to 'public', 'auth' as $function$
declare v_email text; v_users jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  if p_shop = auth.uid() then raise exception 'Vous ne pouvez pas supprimer votre propre compte.'; end if;
  select lower(email) into v_email from auth.users where id = p_shop;
  if not found then raise exception 'Boutique introuvable'; end if;
  if exists (select 1 from public.admins a where a.email = v_email) then
    raise exception 'Impossible de supprimer un compte administrateur.';
  end if;
  if exists (select 1 from public.shops where user_id = p_shop and deleted_at is not null) then return; end if;
  -- comptes à bloquer : le chef et ses collaborateurs pas encore bloqués
  select jsonb_agg(u.id) into v_users from auth.users u
   where (u.id = p_shop or u.id in (select user_id from public.staff where shop_id = p_shop and user_id is not null))
     and (u.banned_until is null or u.banned_until < now());
  update auth.users set banned_until = 'infinity' where id in (select (jsonb_array_elements_text(coalesce(v_users, '[]'::jsonb)))::uuid);
  update public.shops set deleted_at = now() where user_id = p_shop;
  insert into public.trash (shop_id, scope, kind, ref, label, data)
  values (p_shop, 'admin', 'shop', p_shop,
          left(coalesce((select nullif(company, '') from public.shops where user_id = p_shop), v_email), 120),
          jsonb_build_object('email', v_email, 'users', coalesce(v_users, '[]'::jsonb)));
end $function$;

-- Purge définitive après 30 jours
create or replace function public.purge_trash() returns void
language plpgsql security definer set search_path to 'public', 'auth' as $function$
declare t public.trash;
begin
  perform set_config('yak.purge', '1', true);
  for t in select * from public.trash where restore_until < now() loop
    if t.kind = 'shop' then
      delete from auth.users where id = t.ref and exists (select 1 from public.shops where user_id = t.ref and deleted_at is not null);
    elsif t.kind = 'staff' then
      if (t.data->>'user_id') is not null then delete from auth.users where id = (t.data->>'user_id')::uuid; end if;
      if exists (select 1 from public.sales where staff_id = t.ref) then
        update public.staff set user_id = null, login = null where id = t.ref;
      else
        delete from public.staff where id = t.ref and removed_at is not null;
      end if;
    end if;
    delete from public.trash where id = t.id;
  end loop;
  perform set_config('yak.purge', '', true);
end $function$;
revoke all on function public.purge_trash() from public, anon, authenticated;

-- Corbeille de la boutique (le chef voit tout ; un vendeur voit ce qu'il a supprimé)
create or replace function public.my_trash()
returns table(id bigint, kind text, label text, deleted_at timestamptz, restore_until timestamptz)
language plpgsql security definer set search_path to 'public' as $function$
begin
  if public.my_shop() is null then raise exception 'Non connecté'; end if;
  perform public.purge_trash();
  return query select t.id, t.kind, t.label, t.deleted_at, t.restore_until from public.trash t
   where t.scope = 'shop' and t.shop_id = public.my_shop()
     and (public.my_staff() is null or (t.deleted_by = auth.uid() and t.kind in ('customers', 'prospects')))
   order by t.deleted_at desc limit 300;
end $function$;

-- Corbeille Pro Max
create or replace function public.admin_trash()
returns table(id bigint, kind text, label text, deleted_at timestamptz, restore_until timestamptz, shop_name text)
language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  perform public.purge_trash();
  return query select t.id, t.kind, t.label, t.deleted_at, t.restore_until,
         coalesce((select s.company from public.shops s where s.user_id = t.shop_id), '')
    from public.trash t where t.scope = 'admin' order by t.deleted_at desc limit 300;
end $function$;

-- Restaurer un élément
create or replace function public.restore_trash(p_id bigint)
returns text language plpgsql security definer set search_path to 'public', 'auth' as $function$
declare t public.trash; v_row jsonb;
begin
  select * into t from public.trash where id = p_id for update;
  if not found then raise exception 'Cet élément n''est plus dans la corbeille.'; end if;
  if t.scope = 'admin' then
    if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  elsif t.shop_id is distinct from public.my_shop()
     or (public.my_staff() is not null and (t.deleted_by is distinct from auth.uid() or t.kind not in ('customers', 'prospects'))) then
    raise exception 'Vous ne pouvez pas restaurer cet élément.';
  end if;
  v_row := t.data->'row';
  if t.kind = 'customers' then
    insert into public.customers select * from jsonb_populate_record(null::public.customers, v_row) on conflict do nothing;
    update public.sales set customer_id = t.ref
     where customer_id is null and id in (select (jsonb_array_elements_text(coalesce(t.data->'sales', '[]'::jsonb)))::uuid);
    update public.payments set customer_id = t.ref
     where customer_id is null and id::text in (select jsonb_array_elements_text(coalesce(t.data->'payments', '[]'::jsonb)));
  elsif t.kind = 'prospects' then
    insert into public.prospects select * from jsonb_populate_record(null::public.prospects, v_row) on conflict do nothing;
  elsif t.kind = 'admin_leads' then
    insert into public.admin_leads select * from jsonb_populate_record(null::public.admin_leads, v_row) on conflict do nothing;
  elsif t.kind = 'group_templates' then
    insert into public.group_templates select * from jsonb_populate_record(null::public.group_templates, v_row) on conflict do nothing;
  elsif t.kind = 'admin_notes' then
    insert into public.admin_notes overriding system value select * from jsonb_populate_record(null::public.admin_notes, v_row) on conflict do nothing;
  elsif t.kind = 'products' then
    delete from public.trash where id = t.id;
    update public.products set archived = false, updated_at = now() where id = t.ref;
    return t.label;
  elsif t.kind = 'staff' then
    update public.staff set removed_at = null, active = coalesce((t.data->>'was_active')::boolean, true) where id = t.ref;
    if (t.data->>'user_id') is not null then update auth.users set banned_until = null where id = (t.data->>'user_id')::uuid; end if;
  elsif t.kind = 'shop' then
    update public.shops set deleted_at = null where user_id = t.ref;
    update auth.users set banned_until = null where id in (select (jsonb_array_elements_text(coalesce(t.data->'users', '[]'::jsonb)))::uuid);
  end if;
  delete from public.trash where id = t.id;
  return t.label;
end $function$;

revoke all on function public.my_trash() from public, anon;
revoke all on function public.admin_trash() from public, anon;
revoke all on function public.restore_trash(bigint) from public, anon;
grant execute on function public.my_trash() to authenticated;
grant execute on function public.admin_trash() to authenticated;
grant execute on function public.restore_trash(bigint) to authenticated;


-- Les boutiques dans la corbeille n'apparaissent plus nulle part
CREATE OR REPLACE FUNCTION public.admin_shops()
 RETURNS TABLE(shop_id uuid, shop_email text, shop_name text, shop_phone text, shop_address text, signed_up_at timestamp with time zone, last_login_at timestamp with time zone, nb_products bigint, nb_customers bigint, nb_staff bigint, nb_sales bigint, nb_sales_30d bigint, last_sale_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    and s.deleted_at is null
  order by u.created_at desc;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  with shops_ as (
    select s.*, u.created_at as signed_up, u.last_sign_in_at
    from public.shops s join auth.users u on u.id = s.user_id
    where not exists (select 1 from public.staff st where st.user_id = s.user_id)
      and s.deleted_at is null
  )
  select jsonb_build_object(
    'shops', (select count(*) from shops_),
    'new_7d', (select count(*) from shops_ where signed_up > now() - interval '7 days'),
    'active_7d', (select count(distinct x.shop_id) from public.sales x where x.created_at > now() - interval '7 days'),
    'logged_today', (select count(*) from auth.users where last_sign_in_at > date_trunc('day', now())),
    'trial', (select count(*) from shops_ where plan = 'trial' and (plan_until is null or plan_until >= current_date)),
    'pro', (select count(*) from shops_ where plan = 'pro' and (plan_until is null or plan_until >= current_date)),
    'premium', (select count(*) from shops_ where plan = 'premium' and (plan_until is null or plan_until >= current_date)),
    'expired', (select count(*) from shops_ where plan_until < current_date),
    'paying_pro', (select count(*) from shops_ where plan = 'pro' and plan_until >= current_date and not public.is_admin_shop(user_id)),
    'paying_premium', (select count(*) from shops_ where plan = 'premium' and plan_until >= current_date and not public.is_admin_shop(user_id)),
    'ending_7d', (select count(*) from shops_ where plan_until between current_date and current_date + 7),
    'collaborators', (select count(*) from public.staff where user_id is not null and active),
    'pending_requests', (select count(*) from public.staff_requests),
    'sales_today', (select count(*) from public.sales where status = 'paid' and created_at > date_trunc('day', now())),
    'sales_7d', (select count(*) from public.sales where status = 'paid' and created_at > now() - interval '7 days'),
    'products', (select count(*) from public.products where not archived),
    'vitrines', (select count(*) from shops_ where vitrine and plan = 'premium'),
    'feedback_unread', (select count(*) from public.feedback_messages where sender = 'shop' and read_at is null and kind = 'avis'),
    'chat_unread', (select count(*) from public.feedback_messages where sender = 'shop' and read_at is null and kind = 'chat'),
    'rating', (select round(avg(rating), 1) from public.feedback_messages where rating is not null),
    'ratings', (select count(*) from public.feedback_messages where rating is not null),
    'issues', (select count(*) from public.admin_notes where status = 'ko'),
    'signups', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d) from (
        select date_trunc('day', signed_up)::date d, count(*) n from shops_
        where signed_up > now() - interval '30 days' group by 1) z), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d) from (
        select date_trunc('day', created_at)::date d, count(*) n from public.sales
        where status = 'paid' and created_at > now() - interval '14 days' group by 1) z), '[]'::jsonb)
  ) into r;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_plans()
 RETURNS TABLE(shop_id uuid, plan text, plan_until date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  return query select s.user_id, s.plan, s.plan_until from public.shops s where s.deleted_at is null;
end $function$;

CREATE OR REPLACE FUNCTION public.find_shop(p_ident text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v text := public.norm_shop_name(p_ident); n int; r uuid;
begin
  if v = '' then raise exception 'Saisissez le nom de l''entreprise.'; end if;
  select user_id into r from public.shops where code = upper(trim(p_ident)) and deleted_at is null;
  if r is not null then return r; end if;
  select count(*), min(user_id::text)::uuid into n, r from public.shops where public.norm_shop_name(company) = v and deleted_at is null;
  if n = 1 then return r; end if;
  if n > 1 then raise exception 'Plusieurs entreprises portent ce nom : demandez à votre chef d''entreprise son code (Réglages > Équipe).'; end if;
  if length(v) >= 4 then
    select count(*), min(user_id::text)::uuid into n, r from public.shops where public.norm_shop_name(company) like '%' || v || '%' and deleted_at is null;
    if n = 1 then return r; end if;
    if n > 1 then raise exception 'Plusieurs entreprises correspondent : choisissez la bonne dans la liste, ou tapez le nom complet.'; end if;
  end if;
  raise exception 'Aucune entreprise ne porte ce nom. Vérifiez l''orthographe auprès de votre chef d''entreprise.';
end $function$;

CREATE OR REPLACE FUNCTION public.search_shops(p_q text)
 RETURNS TABLE(company text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.company from public.shops s
   where s.deleted_at is null and length(public.norm_shop_name(p_q)) >= 3
     and public.norm_shop_name(s.company) like '%' || public.norm_shop_name(p_q) || '%'
   order by (public.norm_shop_name(s.company) like public.norm_shop_name(p_q) || '%') desc, s.company
   limit 5
$function$;

CREATE OR REPLACE FUNCTION public.vitrine(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  where s.deleted_at is null and s.vitrine and s.slug is not null and lower(s.slug) = lower(trim(p_slug))
    and public.is_premium(s.user_id)
  limit 1;
$function$;

CREATE OR REPLACE FUNCTION public.admin_feedback_threads(p_kind text DEFAULT 'avis'::text)
 RETURNS TABLE(shop_id uuid, shop_name text, shop_email text, last_body text, last_sender text, last_at timestamp with time zone, unread bigint, avg_rating numeric, nb bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select f.shop_id, coalesce(s.company, ''), u.email::text,
    (select body from public.feedback_messages x where x.shop_id = f.shop_id and x.kind = p_kind order by x.created_at desc limit 1),
    (select sender from public.feedback_messages x where x.shop_id = f.shop_id and x.kind = p_kind order by x.created_at desc limit 1),
    max(f.created_at),
    count(*) filter (where f.sender = 'shop' and f.read_at is null),
    round(avg(f.rating), 1),
    count(*)
  from public.feedback_messages f
  left join public.shops s on s.user_id = f.shop_id
  left join auth.users u on u.id = f.shop_id
  where f.kind = p_kind and s.deleted_at is null
  group by f.shop_id, s.company, u.email
  order by max(f.created_at) desc;
end $function$;

create or replace function public.admin_broadcast(p_body text, p_shops uuid[] default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_n integer;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Écrivez un message.'; end if;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  select s.user_id, 'admin', 'Yaltris',
         left(replace(replace(trim(p_body), '{boutique}', coalesce(nullif(trim(s.company), ''), 'votre boutique')),
                      '{nom}', coalesce(nullif(trim(s.owner_name), ''), nullif(trim(s.company), ''), '')), 2000),
         'chat'
    from public.shops s
   where not public.is_admin_shop(s.user_id) and s.deleted_at is null
     and (p_shops is null or s.user_id = any(p_shops));
  get diagnostics v_n = row_count;
  return v_n;
end $function$;

select 'Corbeille installée' as resultat;


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-telephone.sql
-- =====================================================================
-- Yaltris V46
-- 1. Connexion et inscription par numéro de téléphone (code SMS quand Twilio est branché)
-- 2. Le chef d'entreprise crée lui-même les comptes de ses collaborateurs
--    (mot de passe provisoire à changer à la première connexion)
-- 3. Un collaborateur peut partager son stock avec d'autres collaborateurs ou avec le chef
-- 4. « Avez-vous payé ? » au retour de Wave : paiement déclaré, validé dans Pro Max
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- réglages
create table if not exists public.app_config (key text primary key, value jsonb not null);
alter table public.app_config enable row level security;
revoke all on public.app_config from public, anon, authenticated;
insert into public.app_config (key, value) values ('sms_required', 'false') on conflict (key) do nothing;

create or replace function public.sms_required() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from public.app_config where key = 'sms_required'), false)
$$;
revoke all on function public.sms_required() from public;
grant execute on function public.sms_required() to anon, authenticated;

-- ---------------------------------------------------------------- numéro → adresse de connexion
-- 77 123 45 67 → 221771234567 ; +221 77… → 221771234567
create or replace function public.tel_norm(p text) returns text
language sql immutable set search_path = public as $$
  select case
    when d is null then null
    when d ~ '^00' then substr(d, 3)
    when length(d) = 9 then '221' || d
    else d end
  from (select nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '') as d) x
$$;
create or replace function public.tel_email(p text) returns text
language sql immutable set search_path = public as $$
  select public.tel_norm(p) || '@tel.yaltris.app'
$$;
create or replace function public.tel_check(p text) returns text
language plpgsql immutable set search_path = public as $$
declare v text := public.tel_norm(p);
begin
  if v is null or v !~ '^[1-9][0-9]{9,14}$' or (v like '221%' and v !~ '^221[0-9]{9}$') then
    raise exception 'Numéro de téléphone invalide.';
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- codes SMS
create table if not exists public.sms_codes (
  id          bigint generated always as identity primary key,
  phone       text not null,
  purpose     text not null check (purpose in ('signup', 'link', 'reset')),
  code_hash   text not null,
  attempts    integer not null default 0,
  verified_at timestamptz,
  user_id     uuid,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '10 minutes'
);
create index if not exists sms_codes_phone on public.sms_codes (phone, purpose, created_at desc);
alter table public.sms_codes enable row level security;
revoke all on public.sms_codes from public, anon, authenticated;

-- Appelée par la fonction serveur « sms-code » seulement : crée un code et le renvoie pour l'envoyer par SMS
create or replace function public.store_sms_code(p_phone text, p_purpose text, p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); v_code text; v_exists boolean;
begin
  if p_purpose not in ('signup', 'link', 'reset') then raise exception 'Demande inconnue.'; end if;
  select exists (select 1 from auth.users where lower(email) = public.tel_email(v_phone)) into v_exists;
  if p_purpose in ('signup', 'link') and v_exists then raise exception 'Un compte existe déjà avec ce numéro.'; end if;
  if p_purpose = 'reset' and not v_exists then raise exception 'Aucun compte avec ce numéro.'; end if;
  if p_purpose = 'link' and p_user is null then raise exception 'Connectez-vous d''abord.'; end if;
  if (select count(*) from public.sms_codes where phone = v_phone and created_at > now() - interval '15 minutes') >= 3
     or (select count(*) from public.sms_codes where phone = v_phone and created_at > now() - interval '1 day') >= 8 then
    raise exception 'Trop de codes demandés pour ce numéro. Réessayez plus tard.';
  end if;
  v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  insert into public.sms_codes (phone, purpose, code_hash, user_id) values (v_phone, p_purpose, crypt(v_code, gen_salt('bf')), p_user);
  delete from public.sms_codes where created_at < now() - interval '2 days';
  return jsonb_build_object('phone', v_phone, 'code', v_code);
end $$;
revoke all on function public.store_sms_code(text, text, uuid) from public, anon, authenticated;
grant execute on function public.store_sms_code(text, text, uuid) to service_role;

-- Vérifie un code (5 essais maximum) : false si le code est faux
create or replace function public.use_sms_code(p_phone text, p_purpose text, p_code text, p_user uuid default null)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare r public.sms_codes;
begin
  select * into r from public.sms_codes
   where phone = public.tel_norm(p_phone) and purpose = p_purpose and expires_at > now() and verified_at is null
     and (p_user is null or user_id = p_user)
   order by created_at desc limit 1 for update;
  if not found then raise exception 'Code expiré : demandez un nouveau code.'; end if;
  if r.attempts >= 5 then raise exception 'Trop d''essais : demandez un nouveau code.'; end if;
  if r.code_hash <> crypt(trim(coalesce(p_code, '')), r.code_hash) then
    -- pas d'erreur ici, sinon le compteur d'essais serait annulé
    update public.sms_codes set attempts = attempts + 1 where id = r.id;
    return false;
  end if;
  update public.sms_codes set verified_at = now() where id = r.id;
  return true;
end $$;
revoke all on function public.use_sms_code(text, text, text, uuid) from public, anon, authenticated;

-- Inscription : le code est vérifié avant de créer le compte
create or replace function public.check_signup_code(p_phone text, p_code text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  return public.use_sms_code(public.tel_check(p_phone), 'signup', p_code);
end $$;
revoke all on function public.check_signup_code(text, text) from public;
grant execute on function public.check_signup_code(text, text) to anon, authenticated;

-- Contrôle à la création d'un compte téléphone : code SMS validé (si le SMS est activé)
create or replace function public.guard_tel_signup() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare v_phone text;
begin
  if new.email is null or lower(new.email) not like '%@tel.yaltris.app' then return new; end if;
  if coalesce(current_setting('yak.trusted', true), '') = '1' then return new; end if;
  if not public.sms_required() then return new; end if;
  v_phone := split_part(lower(new.email), '@', 1);
  if not exists (select 1 from public.sms_codes where phone = v_phone and purpose = 'signup'
                  and verified_at > now() - interval '30 minutes') then
    raise exception 'Validez d''abord le code reçu par SMS.';
  end if;
  delete from public.sms_codes where phone = v_phone and purpose = 'signup';
  return new;
end $$;
drop trigger if exists guard_tel_signup on auth.users;
create trigger guard_tel_signup before insert on auth.users for each row execute function public.guard_tel_signup();

-- ---------------------------------------------------------------- anciens comptes : ajouter son numéro
create or replace function public.link_my_phone(p_phone text, p_code text default null)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare v_phone text := public.tel_check(p_phone); v_new text; v_old text; v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Connectez-vous d''abord.'; end if;
  v_new := public.tel_email(v_phone);
  select email into v_old from auth.users where id = v_uid;
  if lower(v_old) = v_new then return jsonb_build_object('phone', v_phone); end if;
  if exists (select 1 from auth.users where lower(email) = v_new and id <> v_uid) then
    raise exception 'Ce numéro est déjà utilisé par un autre compte.';
  end if;
  if public.sms_required() and not public.use_sms_code(v_phone, 'link', p_code, v_uid) then
    return jsonb_build_object('error', 'Code incorrect.');
  end if;
  update auth.users
     set email = v_new, email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
           || jsonb_build_object('phone', v_phone)
           || case when lower(v_old) like '%@tel.yaltris.app' then '{}'::jsonb else jsonb_build_object('contact_email', v_old) end
   where id = v_uid;
  update auth.identities set identity_data = identity_data || jsonb_build_object('email', v_new), updated_at = now()
   where user_id = v_uid and provider = 'email';
  update public.admins set email = v_new where email = lower(v_old);
  update public.staff set login = v_phone where user_id = v_uid;
  return jsonb_build_object('phone', v_phone);
end $$;
revoke all on function public.link_my_phone(text, text) from public, anon;
grant execute on function public.link_my_phone(text, text) to authenticated;

-- Mot de passe oublié : avec le code reçu par SMS
drop function if exists public.reset_password_sms(text, text, text);
create or replace function public.reset_password_sms(p_phone text, p_code text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone);
begin
  if length(coalesce(p_password, '')) < 8 or p_password !~ '[0-9]' or p_password !~ '[A-Za-z]' then
    raise exception 'Au moins 8 caractères, avec des lettres et des chiffres.';
  end if;
  if not public.use_sms_code(v_phone, 'reset', p_code) then return jsonb_build_object('error', 'Code incorrect.'); end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'must_change'
   where lower(email) = public.tel_email(v_phone);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.reset_password_sms(text, text, text) from public;
grant execute on function public.reset_password_sms(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------- le chef crée un collaborateur
create or replace function public.create_staff_account(p_name text, p_phone text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); v_name text := trim(coalesce(p_name, ''));
        v_uid uuid := gen_random_uuid(); v_email text; v_staff uuid;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut créer un collaborateur.'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Saisissez le nom du collaborateur.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  if (select count(*) from public.staff where shop_id = auth.uid() and removed_at is null) >= 50 then
    raise exception 'Trop de collaborateurs.';
  end if;
  v_email := public.tel_email(v_phone);
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Un compte existe déjà avec ce numéro.';
  end if;
  if exists (select 1 from public.staff where shop_id = auth.uid() and lower(name) = lower(v_name) and user_id is not null and removed_at is null) then
    raise exception 'Un collaborateur porte déjà ce nom : ajoutez une initiale.';
  end if;
  perform set_config('yak.trusted', '1', true);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', v_email,
          crypt(p_password, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('name', v_name, 'staff_of', auth.uid(), 'phone', v_phone, 'must_change', true),
          now(), now(), '', '', '', '');
  perform set_config('yak.trusted', '', true);
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_uid::text, v_uid, jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());
  -- s'il existait déjà un vendeur du même nom sans compte, on garde son historique
  update public.staff set user_id = v_uid, login = v_phone, active = true, removed_at = null
   where shop_id = auth.uid() and lower(name) = lower(v_name) and user_id is null
   returning id into v_staff;
  if v_staff is null then
    insert into public.staff (shop_id, name, pin_hash, user_id, login)
    values (auth.uid(), v_name, '', v_uid, v_phone) returning id into v_staff;
  end if;
  return jsonb_build_object('staff_id', v_staff, 'phone', v_phone);
end $$;
revoke all on function public.create_staff_account(text, text, text) from public, anon;
grant execute on function public.create_staff_account(text, text, text) to authenticated;

-- Nouveau mot de passe donné par le chef : à changer à la prochaine connexion
create or replace function public.set_employee_password(p_staff_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_uid uuid;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut faire cela.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  select user_id into v_uid from public.staff where id = p_staff_id and shop_id = auth.uid();
  if v_uid is null then raise exception 'Employé introuvable.'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"must_change": true}'::jsonb
   where id = v_uid;
end $$;
revoke execute on function public.set_employee_password(uuid, text) from public, anon;
grant execute on function public.set_employee_password(uuid, text) to authenticated;

-- Pro Max : nouveau mot de passe provisoire pour un chef d'entreprise qui l'a oublié
create or replace function public.admin_set_password(p_shop uuid, p_password text)
returns void language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"must_change": true}'::jsonb
   where id = p_shop;
  if not found then raise exception 'Boutique introuvable.'; end if;
end $$;
revoke all on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

-- ---------------------------------------------------------------- partage du stock d'un collaborateur
alter table public.staff add column if not exists share_all boolean not null default false;
alter table public.staff add column if not exists share_chef boolean not null default false;
alter table public.staff add column if not exists share_to uuid[] not null default '{}';
create table if not exists public.seller_shared (
  staff_id   uuid not null references public.staff(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  primary key (staff_id, product_id)
);
alter table public.seller_shared enable row level security;
revoke all on public.seller_shared from public, anon, authenticated;

-- Le collaborateur p_from partage-t-il ce produit avec p_to (null = le chef) ?
create or replace function public.seller_shares(p_from uuid, p_to uuid, p_product uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff t
     where t.id = p_from and t.active and t.removed_at is null
       and (case when p_to is null then t.share_chef else p_to = any(t.share_to) end)
       and (t.share_all or exists (select 1 from public.seller_shared x where x.staff_id = t.id and x.product_id = p_product)))
$$;
revoke all on function public.seller_shares(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.my_stock_share() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('all', st.share_all, 'chef', st.share_chef, 'to', to_jsonb(st.share_to),
           'products', coalesce((select jsonb_agg(product_id) from public.seller_shared where staff_id = st.id), '[]'::jsonb))
    from public.staff st where st.id = public.my_staff()
$$;
revoke all on function public.my_stock_share() from public, anon;
grant execute on function public.my_stock_share() to authenticated;

create or replace function public.set_my_stock_share(p_all boolean, p_products uuid[], p_chef boolean, p_to uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me uuid := public.my_staff(); v_shop uuid := public.my_shop(); v_to uuid[];
begin
  if v_me is null then raise exception 'Réservé aux collaborateurs.'; end if;
  select coalesce(array_agg(id), '{}') into v_to from public.staff
   where shop_id = v_shop and id <> v_me and id = any(coalesce(p_to, '{}'));
  update public.staff set share_all = coalesce(p_all, false), share_chef = coalesce(p_chef, false), share_to = v_to where id = v_me;
  delete from public.seller_shared where staff_id = v_me;
  if not coalesce(p_all, false) then
    insert into public.seller_shared (staff_id, product_id)
    select v_me, p.id from public.products p where p.shop_id = v_shop and p.id = any(coalesce(p_products, '{}'))
    on conflict do nothing;
  end if;
  return public.my_stock_share();
end $$;
revoke all on function public.set_my_stock_share(boolean, uuid[], boolean, uuid[]) from public, anon;
grant execute on function public.set_my_stock_share(boolean, uuid[], boolean, uuid[]) to authenticated;

-- Ce que chacun voit. shared = « je peux vendre ce stock en plus du mien »
drop function if exists public.stock_view();
create function public.stock_view()
returns table(product_id uuid, staff_id uuid, holder text, qty integer, unlimited boolean, shared boolean)
language sql stable security definer set search_path to 'public' as $function$
  with ctx as (
    select public.my_shop() as shop, public.my_staff() as me,
           coalesce((select share_stock from public.shops where user_id = public.my_shop()), false) as share_all
  )
  select p.id, null::uuid, 'Chef d''entreprise'::text, coalesce(p.stock, 0), p.stock is null, (ctx.share_all or p.shared)
    from public.products p, ctx
   where p.shop_id = ctx.shop and not p.archived
     and (ctx.me is null or p.stock is null or ctx.share_all or p.shared)
  union all
  select s.product_id, s.staff_id, st.name, s.qty, false,
         case when s.staff_id = ctx.me then false else public.seller_shares(s.staff_id, ctx.me, s.product_id) end
    from public.seller_stock s
    join public.staff st on st.id = s.staff_id
    join public.products p on p.id = s.product_id and not p.archived, ctx
   where s.shop_id = ctx.shop
     and (ctx.me is null or s.staff_id = ctx.me or public.seller_shares(s.staff_id, ctx.me, s.product_id))
$function$;
revoke all on function public.stock_view() from public, anon;
grant execute on function public.stock_view() to authenticated;

-- D'où vient le stock vendu, dans l'ordre : le sien, puis celui des collègues qui partagent, puis celui du chef
create or replace function public.sale_sources(p_shop uuid, p_product uuid, p_me uuid, p_chef_shared boolean)
returns table(ord integer, staff_id uuid, holder text, qty integer)
language sql stable security definer set search_path = public as $$
  -- vendeur : son stock
  select 1, s.staff_id, st.name, s.qty from public.seller_stock s join public.staff st on st.id = s.staff_id
   where p_me is not null and s.product_id = p_product and s.staff_id = p_me and s.qty > 0
  union all
  -- chef : son stock
  select 1, null::uuid, 'Chef d''entreprise', p.stock from public.products p
   where p_me is null and p.id = p_product and p.stock > 0
  union all
  -- collègues qui partagent avec moi (ou avec le chef)
  select 2, s.staff_id, st.name, s.qty from public.seller_stock s join public.staff st on st.id = s.staff_id
   where s.shop_id = p_shop and s.product_id = p_product and s.qty > 0
     and s.staff_id is distinct from p_me and public.seller_shares(s.staff_id, p_me, p_product)
  union all
  -- vendeur : stock partagé du chef
  select 3, null::uuid, 'Chef d''entreprise', p.stock from public.products p
   where p_me is not null and p_chef_shared and p.id = p_product and p.stock > 0
$$;
revoke all on function public.sale_sources(uuid, uuid, uuid, boolean) from public, anon, authenticated;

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
  v_passage boolean := false;
  v_share_all boolean := false;
  v_avail integer;
  v_left  integer;
  v_take  integer;
  v_src   record;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);
  select coalesce(share_stock, false) into v_share_all from public.shops where user_id = v_shop;

  if p_client_ref is not null then
    select * into v_sale from public.sales where shop_id = v_shop and client_ref = p_client_ref;
    if found then return public.sale_json(v_sale.id); end if;
  end if;

  -- Sans nom ni numéro : client de passage, aucune fiche client
  if v_phone is null and (v_name = '' or lower(v_name) = 'client de passage') then
    if p_payment = 'credit' then raise exception 'Pour une vente à crédit, saisissez le nom du client.'; end if;
    v_name := 'Client de passage';
    v_passage := true;
  elsif v_name = '' then
    v_name := 'Client';
  end if;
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
  if public.my_staff() is not null then p_staff_id := public.my_staff(); end if;
  if p_staff_id is not null then
    select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop and active;
    if not found then raise exception 'Vendeur inconnu.'; end if;
  end if;

  if not v_passage then
    if v_phone is not null then
      select id into v_cust from public.customers
        where shop_id = v_shop and phone = v_phone and staff_id is not distinct from v_staff.id limit 1;
    else
      select id into v_cust from public.customers
        where shop_id = v_shop and (phone is null or phone = '') and lower(name) = lower(v_name)
          and staff_id is not distinct from v_staff.id limit 1;
    end if;
    if v_cust is null then
      insert into public.customers (shop_id, name, phone, zone, address, staff_id)
      values (v_shop, v_name, v_phone, v_zone, v_addr, v_staff.id) returning id into v_cust;
    else
      update public.customers
         set name = case when v_name <> 'Client' then v_name else name end,
             zone = case when v_zone <> '' then v_zone else zone end,
             address = case when v_addr <> '' then v_addr else address end
       where id = v_cust;
    end if;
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
    insert into public.sale_items (sale_id, shop_id, product_id, name, unit_price, qty, line_total)
    values (v_sale.id, v_shop, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
    if v_prod.stock is null then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'vente', -v_qty, 'Reçu n°' || v_num, v_staff.id);
      continue;
    end if;
    -- stock disponible : le sien + celui que les autres partagent
    select coalesce(sum(s.qty), 0) into v_avail
      from public.sale_sources(v_shop, v_prod.id, v_staff.id, v_share_all or v_prod.shared) s;
    if v_avail < v_qty then
      raise exception 'Stock insuffisant pour % (disponible : %).', v_prod.name, v_avail;
    end if;
    v_left := v_qty;
    for v_src in select * from public.sale_sources(v_shop, v_prod.id, v_staff.id, v_share_all or v_prod.shared) s
                 order by s.ord, s.holder loop
      exit when v_left <= 0;
      v_take := least(v_src.qty, v_left);
      if v_take <= 0 then continue; end if;
      if v_src.staff_id is null then
        update public.products set stock = stock - v_take, updated_at = now() where id = v_prod.id;
      else
        update public.seller_stock set qty = qty - v_take, updated_at = now()
         where product_id = v_prod.id and staff_id = v_src.staff_id;
      end if;
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'vente', -v_take,
              'Reçu n°' || v_num || case when v_src.staff_id is distinct from v_staff.id
                then ' · stock de ' || v_src.holder || ' vendu par ' || coalesce(v_staff.name, 'le chef d''entreprise') else '' end,
              v_src.staff_id);
      v_left := v_left - v_take;
    end loop;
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

  if not v_passage then
    delete from public.prospects
     where shop_id = v_shop
       and ((v_phone is not null and public.norm_phone(phone) = v_phone) or lower(trim(name)) = lower(v_name));
  end if;

  return public.sale_json(v_sale.id);
end $function$;

-- ---------------------------------------------------------------- paiements Wave déclarés
create table if not exists public.payment_claims (
  id         bigint generated always as identity primary key,
  shop_id    uuid not null references auth.users(id) on delete cascade,
  plan       text not null check (plan in ('pro', 'premium')),
  amount     integer not null,
  promo      text not null default '',
  status     text not null default 'pending' check (status in ('pending', 'done', 'ignored')),
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists payment_claims_pending on public.payment_claims (status, created_at desc);
alter table public.payment_claims enable row level security;
revoke all on public.payment_claims from public, anon, authenticated;

create or replace function public.claim_payment(p_plan text, p_amount integer, p_promo text default '')
returns void language plpgsql security definer set search_path = public as $$
declare v_shop uuid := auth.uid(); v_name text;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise paie l''abonnement.'; end if;
  if p_plan not in ('pro', 'premium') or coalesce(p_amount, 0) <= 0 or p_amount > 1000000 then raise exception 'Paiement invalide.'; end if;
  if (select count(*) from public.payment_claims where shop_id = v_shop and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Paiement déjà signalé. Nous le vérifions.';
  end if;
  insert into public.payment_claims (shop_id, plan, amount, promo) values (v_shop, p_plan, p_amount, left(coalesce(p_promo, ''), 30));
  select coalesce(nullif(trim(owner_name), ''), nullif(trim(company), ''), 'Boutique') into v_name from public.shops where user_id = v_shop;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  values (v_shop, 'shop', coalesce(v_name, 'Boutique'),
          'Paiement Wave signalé : abonnement ' || initcap(p_plan) || ', ' || p_amount || ' F'
          || case when coalesce(p_promo, '') <> '' then ' (code ' || upper(p_promo) || ')' else '' end
          || '. Merci de vérifier et d''activer.', 'chat');
end $$;
revoke all on function public.claim_payment(text, integer, text) from public, anon;
grant execute on function public.claim_payment(text, integer, text) to authenticated;

create or replace function public.admin_payment_claims()
returns table(id bigint, shop_id uuid, shop_name text, plan text, amount integer, promo text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select c.id, c.shop_id, coalesce(s.company, ''), c.plan, c.amount, c.promo, c.created_at
    from public.payment_claims c left join public.shops s on s.user_id = c.shop_id
   where c.status = 'pending' and s.deleted_at is null
   order by c.created_at;
end $$;
revoke all on function public.admin_payment_claims() from public, anon;
grant execute on function public.admin_payment_claims() to authenticated;

create or replace function public.admin_resolve_claim(p_id bigint, p_activate boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.payment_claims; r jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  select * into c from public.payment_claims where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Paiement déjà traité.'; end if;
  if p_activate then
    r := public.admin_set_plan(c.shop_id, c.plan, 1);
    insert into public.feedback_messages (shop_id, sender, author, body, kind)
    values (c.shop_id, 'admin', 'Yaltris', 'Paiement reçu, merci ! Votre abonnement ' || initcap(c.plan) || ' est actif jusqu''au '
            || to_char((r ->> 'plan_until')::date, 'DD/MM/YYYY') || '.', 'chat');
  end if;
  update public.payment_claims set status = case when p_activate then 'done' else 'ignored' end, done_at = now() where id = c.id;
  return r;
end $$;
revoke all on function public.admin_resolve_claim(bigint, boolean) from public, anon;
grant execute on function public.admin_resolve_claim(bigint, boolean) to authenticated;

notify pgrst, 'reload schema';
select 'V46 installée : téléphone, comptes collaborateurs, partage de stock, paiements Wave' as resultat;


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-telephone-entreprise.sql
-- =====================================================================
-- Yaltris V47
-- 1. Connexion : nom de l'entreprise + numéro + mot de passe
-- 2. Un même numéro peut servir pour plusieurs comptes (chef ou collaborateur, plusieurs entreprises)
-- 3. Numéro validé par code (SMS ou WhatsApp) ; modifiable dans les Réglages
-- À installer après mise-a-jour-telephone.sql (V46)
-- =====================================================================

create extension if not exists unaccent with schema extensions;

-- Numéro de chaque compte (plusieurs comptes peuvent avoir le même numéro)
create table if not exists public.account_phones (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  phone       text not null,
  verified    boolean not null default false,
  updated_at  timestamptz not null default now()
);
create index if not exists account_phones_phone on public.account_phones (phone);
alter table public.account_phones enable row level security;
revoke all on public.account_phones from public, anon, authenticated;

-- Adresse interne unique par compte : 221771234567.ab12cd@tel.yaltris.app
create or replace function public.tel_email_for(p_phone text, p_uid uuid) returns text
language sql immutable set search_path = public, extensions as $$
  select public.tel_norm(p_phone) || '.' || substr(md5(p_uid::text), 1, 6) || '@tel.yaltris.app'
$$;
-- Numéro contenu dans une adresse interne (ancienne forme 221…@ ou nouvelle 221….xxxxxx@)
create or replace function public.tel_of_email(p_email text) returns text
language sql immutable set search_path = public as $$
  select case when lower(coalesce(p_email, '')) like '%@tel.yaltris.app'
              then split_part(split_part(lower(p_email), '@', 1), '.', 1) end
$$;

-- Comptes déjà passés au téléphone (V46)
insert into public.account_phones (user_id, phone, verified)
select id, public.tel_of_email(email), false from auth.users
 where public.tel_of_email(email) is not null
on conflict (user_id) do nothing;

-- Nom d'entreprise comparé sans accents, espaces ni majuscules
create or replace function public.company_key(p text) returns text
language sql immutable set search_path = public, extensions as $$
  select regexp_replace(lower(extensions.unaccent(coalesce(p, ''))), '[^a-z0-9]', '', 'g')
$$;

-- Entreprise d'un compte (chef : sa boutique ; collaborateur : celle de son chef)
create or replace function public.account_shop(p_uid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select st.shop_id from public.staff st where st.user_id = p_uid and st.removed_at is null limit 1),
                  (select s.user_id from public.shops s where s.user_id = p_uid))
$$;
revoke all on function public.account_shop(uuid) from public, anon, authenticated;

-- Comptes correspondant à « entreprise + numéro » (pour la connexion)
create or replace function public.login_lookup(p_company text, p_phone text)
returns table(email text) language plpgsql stable security definer set search_path = public, auth as $$
declare a text := public.company_key(p_company); v_phone text := public.tel_norm(p_phone);
begin
  if v_phone is null or length(a) < 2 then return; end if;
  return query
  select u.email::text
    from public.account_phones ap
    join auth.users u on u.id = ap.user_id
    join public.shops s on s.user_id = public.account_shop(ap.user_id)
   where ap.phone = v_phone and s.deleted_at is null
     and (public.company_key(s.company) = a or upper(trim(p_company)) = upper(coalesce(s.code, ''))
          or (length(a) >= 3 and position(a in public.company_key(s.company)) > 0)
          or (length(public.company_key(s.company)) >= 3 and position(public.company_key(s.company) in a) > 0))
   order by (public.company_key(s.company) = a) desc, u.last_sign_in_at desc nulls last
   limit 5;
end $$;
revoke all on function public.login_lookup(text, text) from public;
grant execute on function public.login_lookup(text, text) to anon, authenticated;

-- Codes : un numéro peut avoir plusieurs comptes, on ne bloque plus l'inscription
create or replace function public.store_sms_code(p_phone text, p_purpose text, p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); v_code text;
begin
  if p_purpose not in ('signup', 'link', 'reset') then raise exception 'Demande inconnue.'; end if;
  if p_purpose = 'reset' and not exists (select 1 from public.account_phones where phone = v_phone) then
    raise exception 'Aucun compte avec ce numéro.';
  end if;
  if p_purpose = 'link' and p_user is null then raise exception 'Connectez-vous d''abord.'; end if;
  if (select count(*) from public.sms_codes where phone = v_phone and created_at > now() - interval '15 minutes') >= 3
     or (select count(*) from public.sms_codes where phone = v_phone and created_at > now() - interval '1 day') >= 8 then
    raise exception 'Trop de codes demandés pour ce numéro. Réessayez plus tard.';
  end if;
  v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  insert into public.sms_codes (phone, purpose, code_hash, user_id) values (v_phone, p_purpose, crypt(v_code, gen_salt('bf')), p_user);
  delete from public.sms_codes where created_at < now() - interval '2 days';
  return jsonb_build_object('phone', v_phone, 'code', v_code);
end $$;
revoke all on function public.store_sms_code(text, text, uuid) from public, anon, authenticated;
grant execute on function public.store_sms_code(text, text, uuid) to service_role;

-- Création d'un compte téléphone : code validé (obligatoire quand le SMS est activé)
create or replace function public.guard_tel_signup() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare v_phone text := public.tel_of_email(new.email); v_ok boolean;
begin
  if v_phone is null then return new; end if;
  if coalesce(current_setting('yak.trusted', true), '') = '1' then return new; end if;
  v_ok := exists (select 1 from public.sms_codes where phone = v_phone and purpose = 'signup'
                   and verified_at > now() - interval '30 minutes');
  if not v_ok and public.sms_required() then raise exception 'Validez d''abord le code reçu par SMS.'; end if;
  if v_ok then
    new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb) || '{"phone_verified": true}'::jsonb;
    delete from public.sms_codes where phone = v_phone and purpose = 'signup';
  end if;
  return new;
end $$;

create or replace function public.track_tel_account() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare v_phone text := public.tel_of_email(new.email);
begin
  if v_phone is null then return new; end if;
  insert into public.account_phones (user_id, phone, verified)
  values (new.id, v_phone, coalesce((new.raw_app_meta_data ->> 'phone_verified')::boolean, false))
  on conflict (user_id) do update set phone = excluded.phone, updated_at = now();
  return new;
end $$;
drop trigger if exists track_tel_account on auth.users;
create trigger track_tel_account after insert on auth.users for each row execute function public.track_tel_account();

-- Mon numéro : pour l'écran « Ajoutez / validez votre numéro » et les Réglages
create or replace function public.my_phone() returns jsonb
language sql stable security definer set search_path = public, auth as $$
  select jsonb_build_object(
    'phone', ap.phone, 'verified', coalesce(ap.verified, false), 'sms_required', public.sms_required(),
    'company', (select company from public.shops where user_id = public.account_shop(auth.uid())),
    'owner', exists (select 1 from public.shops where user_id = auth.uid()) and not exists (select 1 from public.staff where user_id = auth.uid()))
  from (select 1) d left join public.account_phones ap on ap.user_id = auth.uid()
$$;
revoke all on function public.my_phone() from public, anon;
grant execute on function public.my_phone() to authenticated;

-- Ajouter ou changer son numéro (et confirmer le nom de l'entreprise)
drop function if exists public.link_my_phone(text, text);
create or replace function public.link_my_phone(p_phone text, p_code text default null, p_company text default null)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare v_phone text := public.tel_check(p_phone); v_uid uuid := auth.uid(); v_old text; v_new text;
        v_verified boolean := false; v_company text := trim(coalesce(p_company, ''));
begin
  if v_uid is null then raise exception 'Connectez-vous d''abord.'; end if;
  if nullif(trim(coalesce(p_code, '')), '') is not null then
    if not public.use_sms_code(v_phone, 'link', p_code, v_uid) then return jsonb_build_object('error', 'Code incorrect.'); end if;
    v_verified := true;
  elsif public.sms_required() then
    return jsonb_build_object('error', 'Saisissez le code reçu.');
  end if;
  -- le chef d'entreprise confirme ou corrige le nom de son entreprise
  if v_company <> '' and length(v_company) <= 80
     and exists (select 1 from public.shops where user_id = v_uid) and not exists (select 1 from public.staff where user_id = v_uid) then
    update public.shops set company = v_company, updated_at = now() where user_id = v_uid and coalesce(company, '') <> v_company;
  end if;
  select email into v_old from auth.users where id = v_uid;
  v_new := public.tel_email_for(v_phone, v_uid);
  if lower(v_old) <> v_new then
    update auth.users
       set email = v_new, email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now(),
           raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
             || jsonb_build_object('phone', v_phone)
             || case when public.tel_of_email(v_old) is not null then '{}'::jsonb else jsonb_build_object('contact_email', v_old) end
     where id = v_uid;
    update auth.identities set identity_data = identity_data || jsonb_build_object('email', v_new), updated_at = now()
     where user_id = v_uid and provider = 'email';
    update public.admins set email = v_new where email = lower(v_old);
  end if;
  insert into public.account_phones (user_id, phone, verified) values (v_uid, v_phone, v_verified)
  on conflict (user_id) do update
    set verified = case when account_phones.phone = excluded.phone then account_phones.verified or excluded.verified else excluded.verified end,
        phone = excluded.phone, updated_at = now();
  update public.staff set login = v_phone where user_id = v_uid;
  return jsonb_build_object('phone', v_phone, 'verified', v_verified);
end $$;
revoke all on function public.link_my_phone(text, text, text) from public, anon;
grant execute on function public.link_my_phone(text, text, text) to authenticated;

-- Mot de passe oublié : entreprise + numéro + code
drop function if exists public.reset_password_sms(text, text, text);
create or replace function public.reset_password_sms(p_company text, p_phone text, p_code text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); n integer;
begin
  if length(coalesce(p_password, '')) < 8 or p_password !~ '[0-9]' or p_password !~ '[A-Za-z]' then
    raise exception 'Au moins 8 caractères, avec des lettres et des chiffres.';
  end if;
  if not exists (select 1 from public.login_lookup(p_company, v_phone)) then
    raise exception 'Aucun compte avec ce numéro dans cette entreprise.';
  end if;
  if not public.use_sms_code(v_phone, 'reset', p_code) then return jsonb_build_object('error', 'Code incorrect.'); end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'must_change'
   where lower(email) in (select lower(l.email) from public.login_lookup(p_company, v_phone) l);
  get diagnostics n = row_count;
  update public.account_phones set verified = true
   where user_id in (select u.id from auth.users u where lower(u.email) in (select lower(l.email) from public.login_lookup(p_company, v_phone) l));
  return jsonb_build_object('ok', true, 'n', n);
end $$;
revoke all on function public.reset_password_sms(text, text, text, text) from public;
grant execute on function public.reset_password_sms(text, text, text, text) to anon, authenticated;

-- Le chef crée un collaborateur : le numéro peut déjà servir ailleurs
create or replace function public.create_staff_account(p_name text, p_phone text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); v_name text := trim(coalesce(p_name, ''));
        v_uid uuid := gen_random_uuid(); v_email text; v_staff uuid;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut créer un collaborateur.'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Saisissez le nom du collaborateur.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  if (select count(*) from public.staff where shop_id = auth.uid() and removed_at is null) >= 50 then
    raise exception 'Trop de collaborateurs.';
  end if;
  if exists (select 1 from public.staff st join public.account_phones ap on ap.user_id = st.user_id
              where st.shop_id = auth.uid() and st.removed_at is null and ap.phone = v_phone) then
    raise exception 'Un collaborateur de votre entreprise a déjà ce numéro.';
  end if;
  if exists (select 1 from public.staff where shop_id = auth.uid() and lower(name) = lower(v_name) and user_id is not null and removed_at is null) then
    raise exception 'Un collaborateur porte déjà ce nom : ajoutez une initiale.';
  end if;
  v_email := public.tel_email_for(v_phone, v_uid);
  perform set_config('yak.trusted', '1', true);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', v_email,
          crypt(p_password, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('name', v_name, 'staff_of', auth.uid(), 'phone', v_phone, 'must_change', true),
          now(), now(), '', '', '', '');
  perform set_config('yak.trusted', '', true);
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_uid::text, v_uid, jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());
  update public.staff set user_id = v_uid, login = v_phone, active = true, removed_at = null
   where shop_id = auth.uid() and lower(name) = lower(v_name) and user_id is null
   returning id into v_staff;
  if v_staff is null then
    insert into public.staff (shop_id, name, pin_hash, user_id, login)
    values (auth.uid(), v_name, '', v_uid, v_phone) returning id into v_staff;
  end if;
  return jsonb_build_object('staff_id', v_staff, 'phone', v_phone);
end $$;
revoke all on function public.create_staff_account(text, text, text) from public, anon;
grant execute on function public.create_staff_account(text, text, text) to authenticated;

notify pgrst, 'reload schema';
select 'V47 installée : entreprise + numéro, numéro partagé entre comptes, validation par code' as resultat;


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-doublons.sql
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


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-suppressions.sql
-- =====================================================================
-- Yaltris V51 : supprimer des clients et des ventes (une, plusieurs ou toutes)
-- Par le chef d'entreprise (appui long) et par l'administrateur (Pro Max), pour une boutique.
-- Tout part dans la corbeille 30 jours. Une vente supprimée rend son stock ; restaurée, elle le reprend.
-- =====================================================================

-- Clients ----------------------------------------------------------------
create or replace function public._delete_customers(p_shop uuid, p_ids uuid[], p_all boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.customers
   where shop_id = p_shop and (coalesce(p_all, false) or id = any(coalesce(p_ids, '{}')));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public._delete_customers(uuid, uuid[], boolean) from public, anon, authenticated;

create or replace function public.delete_customers(p_ids uuid[], p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut supprimer des clients.'; end if;
  return public._delete_customers(auth.uid(), p_ids, p_all);
end $$;
revoke all on function public.delete_customers(uuid[], boolean) from public, anon;
grant execute on function public.delete_customers(uuid[], boolean) to authenticated;

create or replace function public.admin_delete_customers(p_shop uuid, p_ids uuid[], p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return public._delete_customers(p_shop, p_ids, p_all);
end $$;
revoke all on function public.admin_delete_customers(uuid, uuid[], boolean) from public, anon;
grant execute on function public.admin_delete_customers(uuid, uuid[], boolean) to authenticated;

-- Ventes -----------------------------------------------------------------
create or replace function public._delete_sales(p_shop uuid, p_ids uuid[], p_all boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare v_sale public.sales; v_item public.sale_items; v_list jsonb := '[]'::jsonb; n integer := 0; v_label text;
begin
  perform public.lock_shop(p_shop);
  for v_sale in select * from public.sales
                 where shop_id = p_shop and (coalesce(p_all, false) or id = any(coalesce(p_ids, '{}')))
                 order by number for update loop
    -- le stock de la vente revient (comme une annulation)
    if v_sale.status <> 'cancelled' then
      for v_item in select * from public.sale_items where sale_id = v_sale.id and qty > cancelled_qty loop
        perform public.give_back_stock(p_shop, v_item.product_id, v_sale.staff_id, v_item.qty - v_item.cancelled_qty);
        if v_item.product_id is not null then
          insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
          values (p_shop, v_item.product_id, v_item.name, 'annulation', v_item.qty - v_item.cancelled_qty,
                  'Reçu n°' || v_sale.number || ' supprimé', v_sale.staff_id);
        end if;
      end loop;
    end if;
    v_list := v_list || jsonb_build_array(jsonb_build_object(
      'row', to_jsonb(v_sale),
      'items', coalesce((select jsonb_agg(to_jsonb(i)) from public.sale_items i where i.sale_id = v_sale.id), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(to_jsonb(p)) from public.payments p where p.sale_id = v_sale.id), '[]'::jsonb)));
    delete from public.payments where sale_id = v_sale.id;
    delete from public.sales where id = v_sale.id;
    n := n + 1;
  end loop;
  if n = 0 then return 0; end if;
  if n = 1 then
    v_label := 'Vente n°' || (v_list -> 0 -> 'row' ->> 'number') || ' · ' || coalesce(v_list -> 0 -> 'row' ->> 'customer_name', '');
  else
    v_label := n || ' ventes' || case when coalesce(p_all, false) then ' (toutes les ventes)' else '' end;
  end if;
  insert into public.trash (shop_id, kind, ref, label, data)
  values (p_shop, 'sales', case when n = 1 then (v_list -> 0 -> 'row' ->> 'id')::uuid end, left(v_label, 120),
          jsonb_build_object('sales', v_list));
  return n;
end $$;
revoke all on function public._delete_sales(uuid, uuid[], boolean) from public, anon, authenticated;

create or replace function public.delete_sales(p_ids uuid[], p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut supprimer des ventes.'; end if;
  return public._delete_sales(auth.uid(), p_ids, p_all);
end $$;
revoke all on function public.delete_sales(uuid[], boolean) from public, anon;
grant execute on function public.delete_sales(uuid[], boolean) to authenticated;

create or replace function public.admin_delete_sales(p_shop uuid, p_ids uuid[], p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return public._delete_sales(p_shop, p_ids, p_all);
end $$;
revoke all on function public.admin_delete_sales(uuid, uuid[], boolean) from public, anon;
grant execute on function public.admin_delete_sales(uuid, uuid[], boolean) to authenticated;

-- Pro Max : clients et ventes d'une boutique (sans aucun montant)
create or replace function public.admin_shop_customers(p_shop uuid)
returns table(id uuid, name text, phone text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query select c.id, c.name, coalesce(c.phone, ''), c.created_at from public.customers c
   where c.shop_id = p_shop order by lower(c.name) limit 2000;
end $$;
revoke all on function public.admin_shop_customers(uuid) from public, anon;
grant execute on function public.admin_shop_customers(uuid) to authenticated;

create or replace function public.admin_shop_sales(p_shop uuid)
returns table(id uuid, number integer, customer_name text, created_at timestamptz, status text, items bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query select s.id, s.number, s.customer_name, s.created_at, s.status,
         (select coalesce(sum(i.qty), 0) from public.sale_items i where i.sale_id = s.id)::bigint
    from public.sales s where s.shop_id = p_shop order by s.created_at desc limit 2000;
end $$;
revoke all on function public.admin_shop_sales(uuid) from public, anon;
grant execute on function public.admin_shop_sales(uuid) to authenticated;

-- Restaurer : on ajoute les ventes à la restauration de la corbeille
create or replace function public._restore_sales(t public.trash)
returns void language plpgsql security definer set search_path = public as $$
declare e jsonb; v_row jsonb; v_num integer; it jsonb; v_left integer; v_seller integer; v_take integer;
begin
  perform public.lock_shop(t.shop_id);
  for e in select * from jsonb_array_elements(coalesce(t.data -> 'sales', '[]'::jsonb)) loop
    v_row := e -> 'row';
    if exists (select 1 from public.sales where id = (v_row ->> 'id')::uuid) then continue; end if;
    v_num := (v_row ->> 'number')::integer;
    if exists (select 1 from public.sales where shop_id = t.shop_id and number = v_num) then
      select coalesce(max(number), 0) + 1 into v_num from public.sales where shop_id = t.shop_id;
      v_row := v_row || jsonb_build_object('number', v_num);
    end if;
    if (v_row ->> 'customer_id') is not null and not exists (select 1 from public.customers where id = (v_row ->> 'customer_id')::uuid) then
      v_row := v_row || '{"customer_id": null}'::jsonb;
    end if;
    insert into public.sales select * from jsonb_populate_record(null::public.sales, v_row);
    insert into public.sale_items overriding system value select * from jsonb_populate_recordset(null::public.sale_items, coalesce(e -> 'items', '[]'::jsonb));
    insert into public.payments
    select * from jsonb_populate_recordset(null::public.payments,
      (select coalesce(jsonb_agg(case when (p ->> 'customer_id') is not null
                                       and not exists (select 1 from public.customers c where c.id = (p ->> 'customer_id')::uuid)
                                      then p || '{"customer_id": null}'::jsonb else p end), '[]'::jsonb)
         from jsonb_array_elements(coalesce(e -> 'payments', '[]'::jsonb)) p))
    on conflict do nothing;
    -- la vente reprend son stock (vendeur d'abord, puis chef)
    if (v_row ->> 'status') <> 'cancelled' then
      for it in select * from jsonb_array_elements(coalesce(e -> 'items', '[]'::jsonb)) loop
        v_left := (it ->> 'qty')::integer - coalesce((it ->> 'cancelled_qty')::integer, 0);
        if v_left <= 0 or (it ->> 'product_id') is null then continue; end if;
        if not exists (select 1 from public.products where id = (it ->> 'product_id')::uuid and stock is not null) then continue; end if;
        if (v_row ->> 'staff_id') is not null then
          select qty into v_seller from public.seller_stock
           where product_id = (it ->> 'product_id')::uuid and staff_id = (v_row ->> 'staff_id')::uuid;
          v_take := least(coalesce(v_seller, 0), v_left);
          if v_take > 0 then
            update public.seller_stock set qty = qty - v_take, updated_at = now()
             where product_id = (it ->> 'product_id')::uuid and staff_id = (v_row ->> 'staff_id')::uuid;
            v_left := v_left - v_take;
          end if;
        end if;
        if v_left > 0 then
          update public.products set stock = greatest(stock - v_left, 0), updated_at = now() where id = (it ->> 'product_id')::uuid;
        end if;
        insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
        values (t.shop_id, (it ->> 'product_id')::uuid, it ->> 'name', 'vente',
                -((it ->> 'qty')::integer - coalesce((it ->> 'cancelled_qty')::integer, 0)),
                'Reçu n°' || v_num || ' restauré', (v_row ->> 'staff_id')::uuid);
      end loop;
    end if;
  end loop;
end $$;
revoke all on function public._restore_sales(public.trash) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.restore_trash(p_id bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare t public.trash; v_row jsonb;
begin
  select * into t from public.trash where id = p_id for update;
  if not found then raise exception 'Cet élément n''est plus dans la corbeille.'; end if;
  if t.scope = 'admin' or public.is_admin() then
    if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  elsif t.shop_id is distinct from public.my_shop()
     or (public.my_staff() is not null and (t.deleted_by is distinct from auth.uid() or t.kind not in ('customers', 'prospects'))) then
    raise exception 'Vous ne pouvez pas restaurer cet élément.';
  end if;
  v_row := t.data->'row';
  if t.kind = 'customers' then
    insert into public.customers select * from jsonb_populate_record(null::public.customers, v_row) on conflict do nothing;
    update public.sales set customer_id = t.ref
     where customer_id is null and id in (select (jsonb_array_elements_text(coalesce(t.data->'sales', '[]'::jsonb)))::uuid);
    update public.payments set customer_id = t.ref
     where customer_id is null and id::text in (select jsonb_array_elements_text(coalesce(t.data->'payments', '[]'::jsonb)));
  elsif t.kind = 'sales' then
    perform public._restore_sales(t);
  elsif t.kind = 'prospects' then
    insert into public.prospects select * from jsonb_populate_record(null::public.prospects, v_row) on conflict do nothing;
  elsif t.kind = 'admin_leads' then
    insert into public.admin_leads select * from jsonb_populate_record(null::public.admin_leads, v_row) on conflict do nothing;
  elsif t.kind = 'group_templates' then
    insert into public.group_templates select * from jsonb_populate_record(null::public.group_templates, v_row) on conflict do nothing;
  elsif t.kind = 'admin_notes' then
    insert into public.admin_notes overriding system value select * from jsonb_populate_record(null::public.admin_notes, v_row) on conflict do nothing;
  elsif t.kind = 'products' then
    delete from public.trash where id = t.id;
    update public.products set archived = false, updated_at = now() where id = t.ref;
    return t.label;
  elsif t.kind = 'staff' then
    update public.staff set removed_at = null, active = coalesce((t.data->>'was_active')::boolean, true) where id = t.ref;
    if (t.data->>'user_id') is not null then update auth.users set banned_until = null where id = (t.data->>'user_id')::uuid; end if;
  elsif t.kind = 'shop' then
    update public.shops set deleted_at = null where user_id = t.ref;
    update auth.users set banned_until = null where id in (select (jsonb_array_elements_text(coalesce(t.data->'users', '[]'::jsonb)))::uuid);
  end if;
  delete from public.trash where id = t.id;
  return t.label;
end $function$;

-- Pro Max : corbeille d'une boutique (pour restaurer ce que l'administrateur a supprimé)
create or replace function public.admin_shop_trash(p_shop uuid)
returns table(id bigint, kind text, label text, deleted_at timestamptz, restore_until timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query select t.id, t.kind, t.label, t.deleted_at, t.restore_until from public.trash t
   where t.scope = 'shop' and t.shop_id = p_shop and t.kind in ('customers', 'sales')
   order by t.deleted_at desc limit 300;
end $$;
revoke all on function public.admin_shop_trash(uuid) from public, anon;
grant execute on function public.admin_shop_trash(uuid) to authenticated;

notify pgrst, 'reload schema';
select 'V51 installée : suppression de clients et de ventes (corbeille 30 jours)' as resultat;


-- >>>>>>>>>>>>>>>>>>>> mise-a-jour-push.sql (les clés VAPID sont ajoutées à part, hors dépôt)
-- =====================================================================
-- Yaltris V52 : notifications push (même appli fermée) pour les messages de l'équipe Yaltris
-- =====================================================================
create extension if not exists pg_net with schema extensions;

create table if not exists public.push_subscriptions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  shop_id    uuid not null,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_shop on public.push_subscriptions (shop_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, delete on public.push_subscriptions to service_role;
grant select on public.app_config to service_role;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_shop() is null then raise exception 'Non connecté'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Abonnement invalide.'; end if;
  insert into public.push_subscriptions (user_id, shop_id, endpoint, p256dh, auth)
  values (auth.uid(), public.my_shop(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, shop_id = excluded.shop_id,
    p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  -- au plus 10 appareils par personne
  delete from public.push_subscriptions where user_id = auth.uid() and id not in
    (select id from public.push_subscriptions where user_id = auth.uid() order by created_at desc limit 10);
end $$;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
$$;
revoke all on function public.remove_push_subscription(text) from public, anon;
grant execute on function public.remove_push_subscription(text) to authenticated;

-- secret partagé entre la base et la fonction d'envoi
insert into public.app_config (key, value)
values ('push_secret', to_jsonb(encode(extensions.gen_random_bytes(24), 'hex')))
on conflict (key) do nothing;

-- Quand l'équipe Yaltris écrit dans le chat d'une boutique : notification push
create or replace function public.push_on_admin_message() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.sender <> 'admin' then return new; end if;
  if not exists (select 1 from public.push_subscriptions where shop_id = new.shop_id) then return new; end if;
  perform net.http_post(
    url := 'https://dtzzimzymgkycadbhisl.supabase.co/functions/v1/push-send',
    body := jsonb_build_object('shop_id', new.shop_id, 'title', 'Yaltris vous a écrit',
                               'body', left(regexp_replace(new.body, '\s+', ' ', 'g'), 160), 'tab', 'messages'),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-yak-secret', (select value #>> '{}' from public.app_config where key = 'push_secret')));
  return new;
exception when others then
  return new; -- une notification ratée ne doit jamais bloquer le message
end $$;
drop trigger if exists push_on_admin_message on public.feedback_messages;
create trigger push_on_admin_message after insert on public.feedback_messages
  for each row execute function public.push_on_admin_message();

notify pgrst, 'reload schema';
select 'V52 installée : notifications push' as resultat;


-- ===== V54 : Premium factures, logo, achats et bénéfice =====
-- =====================================================================
-- Yaltris V54 (Premium)
-- 1. Infos entreprise : logo, NINEA, RCCM, signature (modifiables par le chef)
-- 2. Factures : numéro FAC-AAAA-0001 attribué à la demande sur une vente
-- 3. Achats : prix d'achat des produits, achats fournisseurs (ajoutent du stock), dépenses, bénéfice
--    Réservé au chef d'entreprise (les collaborateurs ne voient ni prix d'achat ni bénéfice)
-- =====================================================================

-- 1. Infos entreprise ------------------------------------------------------
alter table public.shops add column if not exists logo text;
alter table public.shops add column if not exists signature text;
alter table public.shops add column if not exists ninea text;
alter table public.shops add column if not exists rccm text;
alter table public.shops add column if not exists invoice_seq jsonb not null default '{}'::jsonb;
grant select (logo, signature, ninea, rccm, invoice_seq) on public.shops to authenticated;
grant update (logo, signature, ninea, rccm) on public.shops to authenticated;
grant insert (logo, signature, ninea, rccm) on public.shops to authenticated;
alter table public.shops drop constraint if exists shops_brand_size;
alter table public.shops add constraint shops_brand_size check (
  coalesce(length(logo), 0) <= 400000 and coalesce(length(signature), 0) <= 300000
  and coalesce(length(ninea), 0) <= 40 and coalesce(length(rccm), 0) <= 60) not valid;

create or replace function public.shop_premium(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shops where user_id = p_shop and plan = 'premium' and plan_until >= current_date)
      or public.is_admin_shop(p_shop)
$$;
revoke all on function public.shop_premium(uuid) from public, anon;
grant execute on function public.shop_premium(uuid) to authenticated;

-- 2. Factures ----------------------------------------------------------------
alter table public.sales add column if not exists invoice_no text;
grant select (invoice_no) on public.sales to authenticated;
create unique index if not exists sales_invoice_no on public.sales (shop_id, invoice_no) where invoice_no is not null;

-- Donne un numéro de facture à une vente (une seule fois) et le renvoie
create or replace function public.make_invoice(p_sale uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public.my_shop(); v_sale public.sales; v_year text; v_n integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if not public.shop_premium(v_shop) then raise exception 'Les factures sont réservées à l''abonnement Premium.'; end if;
  perform public.lock_shop(v_shop);
  select * into v_sale from public.sales where id = p_sale and shop_id = v_shop
     and (public.my_staff() is null or staff_id = public.my_staff()) for update;
  if not found then raise exception 'Vente introuvable.'; end if;
  if v_sale.invoice_no is not null then return v_sale.invoice_no; end if;
  if v_sale.status = 'cancelled' then raise exception 'Vente annulée : pas de facture.'; end if;
  v_year := to_char(coalesce(v_sale.created_at, now()) at time zone 'UTC', 'YYYY');
  select coalesce((invoice_seq ->> v_year)::integer, 0) + 1 into v_n from public.shops where user_id = v_shop;
  update public.shops set invoice_seq = invoice_seq || jsonb_build_object(v_year, v_n) where user_id = v_shop;
  update public.sales set invoice_no = 'FAC-' || v_year || '-' || lpad(v_n::text, 4, '0') where id = v_sale.id;
  return 'FAC-' || v_year || '-' || lpad(v_n::text, 4, '0');
end $$;
revoke all on function public.make_invoice(uuid) from public, anon;
grant execute on function public.make_invoice(uuid) to authenticated;

-- 3. Achats et bénéfice --------------------------------------------------------
create table if not exists public.product_costs (
  product_id uuid primary key references public.products(id) on delete cascade,
  shop_id    uuid not null references auth.users(id) on delete cascade,
  cost       integer not null check (cost >= 0 and cost <= 100000000),
  updated_at timestamptz not null default now()
);
alter table public.product_costs enable row level security;
revoke all on public.product_costs from public, anon, authenticated;
grant select on public.product_costs to authenticated;
drop policy if exists "Prix d'achat : chef" on public.product_costs;
create policy "Prix d'achat : chef" on public.product_costs for select
  using (shop_id = auth.uid() and public.is_owner());

create table if not exists public.purchases (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null references auth.users(id) on delete cascade,
  bought_on   date not null default current_date,
  supplier    text not null default '',
  product_id  uuid references public.products(id) on delete set null,
  name        text not null,
  qty         integer not null check (qty > 0 and qty <= 1000000),
  unit_cost   integer not null check (unit_cost >= 0 and unit_cost <= 100000000),
  total       integer not null,
  note        text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists purchases_shop on public.purchases (shop_id, bought_on desc);
alter table public.purchases enable row level security;
revoke all on public.purchases from public, anon, authenticated;
grant select on public.purchases to authenticated;
drop policy if exists "Achats : chef" on public.purchases;
create policy "Achats : chef" on public.purchases for select using (shop_id = auth.uid() and public.is_owner());

create table if not exists public.expenses (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references auth.users(id) on delete cascade,
  spent_on   date not null default current_date,
  category   text not null default 'Autre',
  label      text not null default '',
  amount     integer not null check (amount > 0 and amount <= 1000000000),
  created_at timestamptz not null default now()
);
create index if not exists expenses_shop on public.expenses (shop_id, spent_on desc);
alter table public.expenses enable row level security;
revoke all on public.expenses from public, anon, authenticated;
grant select on public.expenses to authenticated;
drop policy if exists "Dépenses : chef" on public.expenses;
create policy "Dépenses : chef" on public.expenses for select using (shop_id = auth.uid() and public.is_owner());

create or replace function public._premium_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Réservé au chef d''entreprise.'; end if;
  if not public.shop_premium(auth.uid()) then raise exception 'Les achats et le bénéfice sont réservés à l''abonnement Premium.'; end if;
  return auth.uid();
end $$;
revoke all on function public._premium_owner() from public, anon, authenticated;

create or replace function public.set_product_cost(p_product uuid, p_cost integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner();
begin
  if not exists (select 1 from public.products where id = p_product and shop_id = v_shop) then raise exception 'Produit introuvable.'; end if;
  if p_cost is null then delete from public.product_costs where product_id = p_product; return; end if;
  if p_cost < 0 then raise exception 'Prix invalide.'; end if;
  insert into public.product_costs (product_id, shop_id, cost) values (p_product, v_shop, p_cost)
  on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
end $$;
revoke all on function public.set_product_cost(uuid, integer) from public, anon;
grant execute on function public.set_product_cost(uuid, integer) to authenticated;

-- Achat chez un fournisseur : ajoute le stock au chef et met à jour le prix d'achat du produit
create or replace function public.add_purchase(p_product uuid, p_name text, p_qty integer, p_unit_cost integer,
  p_supplier text default '', p_note text default '', p_date date default null, p_update_cost boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner(); v_name text := trim(coalesce(p_name, '')); v_id uuid; v_prod public.products;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'Quantité invalide.'; end if;
  if coalesce(p_unit_cost, -1) < 0 then raise exception 'Prix d''achat invalide.'; end if;
  if p_product is not null then
    select * into v_prod from public.products where id = p_product and shop_id = v_shop for update;
    if not found then raise exception 'Produit introuvable.'; end if;
    v_name := v_prod.name;
  end if;
  if v_name = '' then raise exception 'Indiquez ce que vous avez acheté.'; end if;
  insert into public.purchases (shop_id, bought_on, supplier, product_id, name, qty, unit_cost, total, note)
  values (v_shop, coalesce(p_date, current_date), left(trim(coalesce(p_supplier, '')), 80), p_product, left(v_name, 120),
          p_qty, p_unit_cost, p_qty * p_unit_cost, left(trim(coalesce(p_note, '')), 200))
  returning id into v_id;
  if p_product is not null then
    if v_prod.stock is not null then
      update public.products set stock = stock + p_qty, updated_at = now() where id = p_product;
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (v_shop, p_product, v_name, 'entree', p_qty, 'Achat' || case when trim(coalesce(p_supplier, '')) <> '' then ' · ' || trim(p_supplier) else '' end);
    end if;
    if p_update_cost then
      insert into public.product_costs (product_id, shop_id, cost) values (p_product, v_shop, p_unit_cost)
      on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
    end if;
  end if;
  return v_id;
end $$;
revoke all on function public.add_purchase(uuid, text, integer, integer, text, text, date, boolean) from public, anon;
grant execute on function public.add_purchase(uuid, text, integer, integer, text, text, date, boolean) to authenticated;

-- Supprimer un achat : le stock ajouté est retiré
create or replace function public.delete_purchase(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner(); p public.purchases;
begin
  select * into p from public.purchases where id = p_id and shop_id = v_shop for update;
  if not found then raise exception 'Achat introuvable.'; end if;
  if p.product_id is not null and exists (select 1 from public.products where id = p.product_id and stock is not null) then
    update public.products set stock = greatest(stock - p.qty, 0), updated_at = now() where id = p.product_id;
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
    values (v_shop, p.product_id, p.name, 'correction', -p.qty, 'Achat supprimé');
  end if;
  delete from public.purchases where id = p.id;
end $$;
revoke all on function public.delete_purchase(uuid) from public, anon;
grant execute on function public.delete_purchase(uuid) to authenticated;

create or replace function public.add_expense(p_category text, p_label text, p_amount integer, p_date date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner(); v_id uuid;
begin
  if coalesce(p_amount, 0) <= 0 then raise exception 'Montant invalide.'; end if;
  insert into public.expenses (shop_id, spent_on, category, label, amount)
  values (v_shop, coalesce(p_date, current_date), left(coalesce(nullif(trim(p_category), ''), 'Autre'), 40),
          left(trim(coalesce(p_label, '')), 120), p_amount)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.add_expense(text, text, integer, date) from public, anon;
grant execute on function public.add_expense(text, text, integer, date) to authenticated;

create or replace function public.delete_expense(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner();
begin
  delete from public.expenses where id = p_id and shop_id = v_shop;
  if not found then raise exception 'Dépense introuvable.'; end if;
end $$;
revoke all on function public.delete_expense(uuid) from public, anon;
grant execute on function public.delete_expense(uuid) to authenticated;

-- Synthèse du bénéfice sur une période
create or replace function public.profit_summary(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner(); r jsonb;
begin
  with lines as (
    select i.product_id, i.name, (i.qty - i.cancelled_qty) as q, i.unit_price, pc.cost
      from public.sale_items i
      join public.sales s on s.id = i.sale_id
      left join public.product_costs pc on pc.product_id = i.product_id
     where s.shop_id = v_shop and s.status <> 'cancelled'
       and (s.created_at at time zone 'UTC')::date between p_from and p_to
       and i.qty - i.cancelled_qty > 0
  ), sales_tot as (
    select coalesce(sum(total), 0) as revenue, count(*) as n
      from public.sales where shop_id = v_shop and status <> 'cancelled'
       and (created_at at time zone 'UTC')::date between p_from and p_to
  )
  select jsonb_build_object(
    'revenue', (select revenue from sales_tot),
    'sales', (select n from sales_tot),
    'cogs', coalesce((select sum(q * cost) from lines where cost is not null), 0),
    'revenue_without_cost', coalesce((select sum(q * unit_price) from lines where cost is null), 0),
    'missing', coalesce((select jsonb_agg(distinct jsonb_build_object('id', product_id, 'name', name)) from lines where cost is null and product_id is not null), '[]'::jsonb),
    'purchases', coalesce((select sum(total) from public.purchases where shop_id = v_shop and bought_on between p_from and p_to), 0),
    'expenses', coalesce((select sum(amount) from public.expenses where shop_id = v_shop and spent_on between p_from and p_to), 0),
    'by_category', coalesce((select jsonb_object_agg(category, s) from (select category, sum(amount) s from public.expenses
                     where shop_id = v_shop and spent_on between p_from and p_to group by category) x), '{}'::jsonb),
    'top', coalesce((select jsonb_agg(t order by t.profit desc) from (
              select name, sum(q) qty, sum(q * unit_price) revenue, sum(q * (unit_price - cost)) profit
                from lines where cost is not null group by name order by 4 desc limit 5) t), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke all on function public.profit_summary(date, date) from public, anon;
grant execute on function public.profit_summary(date, date) to authenticated;

notify pgrst, 'reload schema';
select 'V54 installée : factures Premium, achats et bénéfice' as resultat;


-- ===== Livraison dans le panier (frais de livraison) =====
-- Mise à jour : frais de livraison dans le panier (ligne « Livraison » ajoutée au total)
alter table public.sales add column if not exists delivery_fee integer not null default 0;
do $$ begin
  alter table public.sales add constraint sales_delivery_fee_ok check (delivery_fee >= 0 and delivery_fee <= 1000000);
exception when duplicate_object then null; end $$;
grant select (delivery_fee) on public.sales to authenticated;

drop function if exists public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text, integer);
CREATE OR REPLACE FUNCTION public.create_sale(p_items jsonb, p_customer_name text, p_customer_phone text DEFAULT NULL::text, p_payment text DEFAULT 'especes'::text, p_staff_id uuid DEFAULT NULL::uuid, p_client_ref uuid DEFAULT NULL::uuid, p_due_date date DEFAULT NULL::date, p_deposit integer DEFAULT 0, p_delivery boolean DEFAULT false, p_delivery_zone text DEFAULT ''::text, p_delivery_address text DEFAULT ''::text, p_discount integer DEFAULT 0, p_delivery_fee integer DEFAULT 0)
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
  v_fee   integer := coalesce(p_delivery_fee, 0);
  v_passage boolean := false;
  v_share_all boolean := false;
  v_avail integer;
  v_left  integer;
  v_take  integer;
  v_src   record;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);
  select coalesce(share_stock, false) into v_share_all from public.shops where user_id = v_shop;

  if p_client_ref is not null then
    select * into v_sale from public.sales where shop_id = v_shop and client_ref = p_client_ref;
    if found then return public.sale_json(v_sale.id); end if;
  end if;

  -- Sans nom ni numéro : client de passage, aucune fiche client
  if v_phone is null and (v_name = '' or lower(v_name) = 'client de passage') then
    if p_payment = 'credit' then raise exception 'Pour une vente à crédit, saisissez le nom du client.'; end if;
    v_name := 'Client de passage';
    v_passage := true;
  elsif v_name = '' then
    v_name := 'Client';
  end if;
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
  if v_fee < 0 or v_fee > 1000000 then raise exception 'Prix de livraison invalide.'; end if;
  if public.my_staff() is not null then p_staff_id := public.my_staff(); end if;
  if p_staff_id is not null then
    select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop and active;
    if not found then raise exception 'Vendeur inconnu.'; end if;
  end if;

  if not v_passage then
    if v_phone is not null then
      select id into v_cust from public.customers
        where shop_id = v_shop and phone = v_phone and staff_id is not distinct from v_staff.id limit 1;
    else
      select id into v_cust from public.customers
        where shop_id = v_shop and (phone is null or phone = '') and lower(name) = lower(v_name)
          and staff_id is not distinct from v_staff.id limit 1;
    end if;
    if v_cust is null then
      insert into public.customers (shop_id, name, phone, zone, address, staff_id)
      values (v_shop, v_name, v_phone, v_zone, v_addr, v_staff.id) returning id into v_cust;
    else
      update public.customers
         set name = case when v_name <> 'Client' then v_name else name end,
             zone = case when v_zone <> '' then v_zone else zone end,
             address = case when v_addr <> '' then v_addr else address end
       where id = v_cust;
    end if;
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
    insert into public.sale_items (sale_id, shop_id, product_id, name, unit_price, qty, line_total)
    values (v_sale.id, v_shop, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
    if v_prod.stock is null then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'vente', -v_qty, 'Reçu n°' || v_num, v_staff.id);
      continue;
    end if;
    -- stock disponible : le sien + celui que les autres partagent
    select coalesce(sum(s.qty), 0) into v_avail
      from public.sale_sources(v_shop, v_prod.id, v_staff.id, v_share_all or v_prod.shared) s;
    if v_avail < v_qty then
      raise exception 'Stock insuffisant pour % (disponible : %).', v_prod.name, v_avail;
    end if;
    v_left := v_qty;
    for v_src in select * from public.sale_sources(v_shop, v_prod.id, v_staff.id, v_share_all or v_prod.shared) s
                 order by s.ord, s.holder loop
      exit when v_left <= 0;
      v_take := least(v_src.qty, v_left);
      if v_take <= 0 then continue; end if;
      if v_src.staff_id is null then
        update public.products set stock = stock - v_take, updated_at = now() where id = v_prod.id;
      else
        update public.seller_stock set qty = qty - v_take, updated_at = now()
         where product_id = v_prod.id and staff_id = v_src.staff_id;
      end if;
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'vente', -v_take,
              'Reçu n°' || v_num || case when v_src.staff_id is distinct from v_staff.id
                then ' · stock de ' || v_src.holder || ' vendu par ' || coalesce(v_staff.name, 'le chef d''entreprise') else '' end,
              v_src.staff_id);
      v_left := v_left - v_take;
    end loop;
  end loop;

  if v_disc > v_total then raise exception 'La remise dépasse le montant de la vente.'; end if;
  v_total := v_total - v_disc + v_fee;
  if p_payment = 'credit' and coalesce(p_deposit, 0) > v_total then
    raise exception 'L''acompte dépasse le total de la vente.';
  end if;
  update public.sales
     set total = v_total, discount = v_disc, delivery_fee = v_fee,
         amount_paid = case when p_payment = 'credit' then coalesce(p_deposit, 0) else v_total end
   where id = v_sale.id;
  if p_payment = 'credit' and coalesce(p_deposit, 0) > 0 then
    insert into public.payments (shop_id, customer_id, sale_id, amount, method)
    values (v_shop, v_cust, v_sale.id, p_deposit, 'acompte');
  end if;

  if not v_passage then
    delete from public.prospects
     where shop_id = v_shop
       and ((v_phone is not null and public.norm_phone(phone) = v_phone) or lower(trim(name)) = lower(v_name));
  end if;

  return public.sale_json(v_sale.id);
end $function$;

revoke all on function public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text, integer, integer) from public, anon;
grant execute on function public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text, integer, integer) to authenticated;
notify pgrst, 'reload schema';

-- Mise à jour : date de la vente modifiable par le chef d'entreprise (7 jours max), avec traçabilité
-- created_at = date de la vente ; entered_at = date et heure réelles de saisie ; date_changed = date modifiée
alter table public.sales add column if not exists entered_at timestamptz;
alter table public.sales add column if not exists date_changed boolean not null default false;
update public.sales set entered_at = created_at where entered_at is null;
alter table public.sales alter column entered_at set default now();
alter table public.sales alter column entered_at set not null;
grant select (entered_at, date_changed) on public.sales to authenticated;

drop function if exists public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text, integer, integer);
CREATE OR REPLACE FUNCTION public.create_sale(p_items jsonb, p_customer_name text, p_customer_phone text DEFAULT NULL::text, p_payment text DEFAULT 'especes'::text, p_staff_id uuid DEFAULT NULL::uuid, p_client_ref uuid DEFAULT NULL::uuid, p_due_date date DEFAULT NULL::date, p_deposit integer DEFAULT 0, p_delivery boolean DEFAULT false, p_delivery_zone text DEFAULT ''::text, p_delivery_address text DEFAULT ''::text, p_discount integer DEFAULT 0, p_delivery_fee integer DEFAULT 0, p_sale_date date DEFAULT NULL::date)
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
  v_fee   integer := coalesce(p_delivery_fee, 0);
  v_passage boolean := false;
  v_share_all boolean := false;
  v_avail integer;
  v_left  integer;
  v_take  integer;
  v_src   record;
  v_today date := (now() at time zone 'Africa/Dakar')::date;
  v_when  timestamptz := now();
  v_changed boolean := false;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);
  select coalesce(share_stock, false) into v_share_all from public.shops where user_id = v_shop;

  if p_client_ref is not null then
    select * into v_sale from public.sales where shop_id = v_shop and client_ref = p_client_ref;
    if found then return public.sale_json(v_sale.id); end if;
  end if;

  -- Sans nom ni numéro : client de passage, aucune fiche client
  if v_phone is null and (v_name = '' or lower(v_name) = 'client de passage') then
    if p_payment = 'credit' then raise exception 'Pour une vente à crédit, saisissez le nom du client.'; end if;
    v_name := 'Client de passage';
    v_passage := true;
  elsif v_name = '' then
    v_name := 'Client';
  end if;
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
  if v_fee < 0 or v_fee > 1000000 then raise exception 'Prix de livraison invalide.'; end if;
  if public.my_staff() is not null then p_staff_id := public.my_staff(); end if;
  if p_staff_id is not null then
    select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop and active;
    if not found then raise exception 'Vendeur inconnu.'; end if;
  end if;
  -- Date de la vente modifiée : chef d'entreprise uniquement, 7 jours en arrière maximum
  if p_sale_date is not null and p_sale_date <> v_today then
    if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut changer la date de la vente.'; end if;
    if p_sale_date > v_today then raise exception 'La date de la vente ne peut pas être dans le futur.'; end if;
    if p_sale_date < v_today - 7 then raise exception 'La date de la vente peut remonter de 7 jours au maximum.'; end if;
    v_when := (p_sale_date + (now() at time zone 'Africa/Dakar')::time) at time zone 'Africa/Dakar';
    v_changed := true;
  end if;

  if not v_passage then
    if v_phone is not null then
      select id into v_cust from public.customers
        where shop_id = v_shop and phone = v_phone and staff_id is not distinct from v_staff.id limit 1;
    else
      select id into v_cust from public.customers
        where shop_id = v_shop and (phone is null or phone = '') and lower(name) = lower(v_name)
          and staff_id is not distinct from v_staff.id limit 1;
    end if;
    if v_cust is null then
      insert into public.customers (shop_id, name, phone, zone, address, staff_id)
      values (v_shop, v_name, v_phone, v_zone, v_addr, v_staff.id) returning id into v_cust;
    else
      update public.customers
         set name = case when v_name <> 'Client' then v_name else name end,
             zone = case when v_zone <> '' then v_zone else zone end,
             address = case when v_addr <> '' then v_addr else address end
       where id = v_cust;
    end if;
  end if;

  select coalesce(max(number), 0) + 1 into v_num from public.sales where shop_id = v_shop;
  insert into public.sales (shop_id, number, client_ref, customer_id, customer_name, customer_phone,
                            staff_id, staff_name, payment_method, total, due_date,
                            delivery_status, delivery_zone, delivery_address,
                            created_at, entered_at, date_changed)
  values (v_shop, v_num, p_client_ref, v_cust, v_name, v_phone, v_staff.id, v_staff.name, p_payment, 0,
          case when p_payment = 'credit' then coalesce(p_due_date, current_date + 30) end,
          case when p_delivery then 'validee' end,
          case when p_delivery then v_zone else '' end,
          case when p_delivery then v_addr else '' end,
          v_when, now(), v_changed)
  returning * into v_sale;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'qty')::integer;
    if v_qty is null or v_qty <= 0 or v_qty > 100000 then raise exception 'Quantité invalide.'; end if;
    select * into v_prod from public.products
      where id = (v_item ->> 'product_id')::uuid and shop_id = v_shop and not archived for update;
    if not found then raise exception 'Un produit du panier n''existe plus.'; end if;
    insert into public.sale_items (sale_id, shop_id, product_id, name, unit_price, qty, line_total)
    values (v_sale.id, v_shop, v_prod.id, v_prod.name, v_prod.price, v_qty, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
    if v_prod.stock is null then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'vente', -v_qty, 'Reçu n°' || v_num, v_staff.id);
      continue;
    end if;
    -- stock disponible : le sien + celui que les autres partagent
    select coalesce(sum(s.qty), 0) into v_avail
      from public.sale_sources(v_shop, v_prod.id, v_staff.id, v_share_all or v_prod.shared) s;
    if v_avail < v_qty then
      raise exception 'Stock insuffisant pour % (disponible : %).', v_prod.name, v_avail;
    end if;
    v_left := v_qty;
    for v_src in select * from public.sale_sources(v_shop, v_prod.id, v_staff.id, v_share_all or v_prod.shared) s
                 order by s.ord, s.holder loop
      exit when v_left <= 0;
      v_take := least(v_src.qty, v_left);
      if v_take <= 0 then continue; end if;
      if v_src.staff_id is null then
        update public.products set stock = stock - v_take, updated_at = now() where id = v_prod.id;
      else
        update public.seller_stock set qty = qty - v_take, updated_at = now()
         where product_id = v_prod.id and staff_id = v_src.staff_id;
      end if;
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
      values (v_shop, v_prod.id, v_prod.name, 'vente', -v_take,
              'Reçu n°' || v_num || case when v_src.staff_id is distinct from v_staff.id
                then ' · stock de ' || v_src.holder || ' vendu par ' || coalesce(v_staff.name, 'le chef d''entreprise') else '' end,
              v_src.staff_id);
      v_left := v_left - v_take;
    end loop;
  end loop;

  if v_disc > v_total then raise exception 'La remise dépasse le montant de la vente.'; end if;
  v_total := v_total - v_disc + v_fee;
  if p_payment = 'credit' and coalesce(p_deposit, 0) > v_total then
    raise exception 'L''acompte dépasse le total de la vente.';
  end if;
  update public.sales
     set total = v_total, discount = v_disc, delivery_fee = v_fee,
         amount_paid = case when p_payment = 'credit' then coalesce(p_deposit, 0) else v_total end
   where id = v_sale.id;
  if p_payment = 'credit' and coalesce(p_deposit, 0) > 0 then
    insert into public.payments (shop_id, customer_id, sale_id, amount, method)
    values (v_shop, v_cust, v_sale.id, p_deposit, 'acompte');
  end if;

  if not v_passage then
    delete from public.prospects
     where shop_id = v_shop
       and ((v_phone is not null and public.norm_phone(phone) = v_phone) or lower(trim(name)) = lower(v_name));
  end if;

  return public.sale_json(v_sale.id);
end $function$;

revoke all on function public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text, integer, integer, date) from public, anon;
grant execute on function public.create_sale(jsonb, text, text, text, uuid, uuid, date, integer, boolean, text, text, integer, integer, date) to authenticated;
notify pgrst, 'reload schema';

-- Mise à jour : prestations (services) et rendez-vous
-- 1) La boutique peut cocher « Je vends aussi des prestations » (Réglages)
-- 2) Un article du catalogue est un produit ou une prestation (sans stock, avec une durée)
-- 3) Rendez-vous des clients : date, heure, durée, prestation, acompte, statut

alter table public.shops add column if not exists sells_services boolean not null default false;

alter table public.products add column if not exists kind text not null default 'product';
alter table public.products add column if not exists duration_min integer;
do $$ begin
  alter table public.products add constraint products_kind_check check (kind in ('product', 'service'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.products add constraint products_duration_check check (duration_min is null or duration_min between 5 and 1440);
exception when duplicate_object then null; end $$;
grant select (kind, duration_min) on public.products to authenticated;
grant insert (kind, duration_min) on public.products to authenticated;
grant update (kind, duration_min) on public.products to authenticated;

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.my_shop() references auth.users(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text not null check (length(trim(customer_name)) between 1 and 120),
  customer_phone text not null default '' check (length(customer_phone) <= 30),
  service_id uuid references public.products(id) on delete set null,
  service_name text not null default '' check (length(service_name) <= 120),
  starts_at timestamptz not null,
  duration_min integer not null default 60 check (duration_min between 5 and 1440),
  price integer not null default 0 check (price between 0 and 100000000),
  deposit integer not null default 0 check (deposit between 0 and 100000000),
  status text not null default 'prevu' check (status in ('prevu', 'fait', 'annule', 'absent')),
  notes text not null default '' check (length(notes) <= 500),
  staff_id uuid default public.my_staff() references public.staff(id) on delete set null,
  sale_id uuid references public.sales(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists appointments_shop_starts on public.appointments (shop_id, starts_at);

alter table public.appointments enable row level security;
drop policy if exists "Ma boutique" on public.appointments;
-- tout le monde dans la boutique voit l'agenda (pour éviter les doubles réservations)
create policy "Ma boutique" on public.appointments for all to authenticated
  using (shop_id = (select public.my_shop()))
  with check (shop_id = (select public.my_shop()));

revoke all on public.appointments from anon;
revoke all on public.appointments from authenticated;
grant select, insert, update, delete on public.appointments to authenticated;

drop trigger if exists appointments_require_active on public.appointments;
create trigger appointments_require_active before insert on public.appointments
  for each row execute function public.require_active();

-- la boutique et le créateur ne changent pas après coup
create or replace function public.appointment_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.shop_id := public.my_shop();
    new.staff_id := public.my_staff();
  else
    new.shop_id := old.shop_id;
    new.staff_id := old.staff_id;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists appointments_guard on public.appointments;
create trigger appointments_guard before insert or update on public.appointments
  for each row execute function public.appointment_guard();

notify pgrst, 'reload schema';

-- Mise à jour : Pro Max voit et modifie les prestations des boutiques (comme les produits)

-- la liste des articles d'une boutique indique maintenant le type (produit / prestation) et la durée
create or replace function public.admin_shop_products(p_shop uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price', p.price, 'stock', p.stock,
            'photo', p.photo, 'archived', p.archived, 'kind', p.kind, 'duration_min', p.duration_min) order by p.archived, p.name)
    from public.products p where p.shop_id = p_shop), '[]'::jsonb);
end $$;
revoke execute on function public.admin_shop_products(uuid) from public, anon;
grant execute on function public.admin_shop_products(uuid) to authenticated;

-- ajouter ou modifier une prestation (sans stock) ; en ajouter une active « Je vends aussi des prestations » pour la boutique
create or replace function public.admin_save_service(p_shop uuid, p_id uuid, p_name text, p_price integer, p_duration integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_prod public.products; v_name text := trim(coalesce(p_name, ''));
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if not exists (select 1 from public.shops where user_id = p_shop) then raise exception 'Boutique introuvable.'; end if;
  if v_name = '' then raise exception 'Saisissez le nom de la prestation.'; end if;
  if length(v_name) > 120 then raise exception 'Nom trop long.'; end if;
  if p_price is null or p_price < 0 then raise exception 'Prix invalide.'; end if;
  if p_duration is null or p_duration < 5 or p_duration > 1440 then raise exception 'Durée invalide.'; end if;
  perform public.lock_shop(p_shop);
  if p_id is null then
    insert into public.products (shop_id, name, price, stock, kind, duration_min)
    values (p_shop, v_name, p_price, null, 'service', p_duration) returning * into v_prod;
    update public.shops set sells_services = true where user_id = p_shop and not sells_services;
  else
    update public.products set name = v_name, price = p_price, duration_min = p_duration, updated_at = now()
     where id = p_id and shop_id = p_shop and kind = 'service'
     returning * into v_prod;
    if not found then raise exception 'Prestation introuvable.'; end if;
  end if;
  return jsonb_build_object('id', v_prod.id, 'name', v_prod.name, 'price', v_prod.price, 'kind', v_prod.kind,
                            'duration_min', v_prod.duration_min, 'archived', v_prod.archived);
end $$;
revoke all on function public.admin_save_service(uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.admin_save_service(uuid, uuid, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
-- Durée d'abonnement au choix : 1, 3, 6 ou 12 mois (paiement Wave signalé par la boutique)
alter table public.payment_claims add column if not exists months integer not null default 1;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'payment_claims_months_chk') then
    alter table public.payment_claims add constraint payment_claims_months_chk check (months in (1, 3, 6, 12));
  end if;
end $$;

create or replace function public.claim_payment_months(p_plan text, p_amount integer, p_promo text default '', p_months integer default 1)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_shop uuid := auth.uid(); v_name text;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise paie l''abonnement.'; end if;
  if p_plan not in ('pro', 'premium') or coalesce(p_amount, 0) <= 0 or p_amount > 1000000 then raise exception 'Paiement invalide.'; end if;
  if coalesce(p_months, 0) not in (1, 3, 6, 12) then raise exception 'Durée invalide.'; end if;
  if (select count(*) from public.payment_claims where shop_id = v_shop and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Paiement déjà signalé. Nous le vérifions.';
  end if;
  insert into public.payment_claims (shop_id, plan, amount, promo, months) values (v_shop, p_plan, p_amount, left(coalesce(p_promo, ''), 30), p_months);
  select coalesce(nullif(trim(owner_name), ''), nullif(trim(company), ''), 'Boutique') into v_name from public.shops where user_id = v_shop;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  values (v_shop, 'shop', coalesce(v_name, 'Boutique'),
          'Paiement Wave signalé : abonnement ' || initcap(p_plan) || ' ' || p_months || ' mois, ' || p_amount || ' F'
          || case when coalesce(p_promo, '') <> '' then ' (code ' || upper(p_promo) || ')' else '' end
          || '. Merci de vérifier et d''activer.', 'chat');
end $function$;
revoke all on function public.claim_payment_months(text, integer, text, integer) from public, anon;
grant execute on function public.claim_payment_months(text, integer, text, integer) to authenticated;

create or replace function public.admin_payment_claims_v2()
returns table(id bigint, shop_id uuid, shop_name text, plan text, amount integer, promo text, months integer, created_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select c.id, c.shop_id, coalesce(s.company, ''), c.plan, c.amount, c.promo, c.months, c.created_at
    from public.payment_claims c left join public.shops s on s.user_id = c.shop_id
   where c.status = 'pending' and s.deleted_at is null
   order by c.created_at;
end $function$;
revoke all on function public.admin_payment_claims_v2() from public, anon;
grant execute on function public.admin_payment_claims_v2() to authenticated;

create or replace function public.admin_resolve_claim(p_id bigint, p_activate boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare c public.payment_claims; r jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  select * into c from public.payment_claims where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Paiement déjà traité.'; end if;
  if p_activate then
    r := public.admin_set_plan(c.shop_id, c.plan, coalesce(c.months, 1));
    insert into public.feedback_messages (shop_id, sender, author, body, kind)
    values (c.shop_id, 'admin', 'Yaltris', 'Paiement reçu, merci ! Votre abonnement ' || initcap(c.plan) || ' est actif jusqu''au '
            || to_char((r ->> 'plan_until')::date, 'DD/MM/YYYY') || '.', 'chat');
  end if;
  update public.payment_claims set status = case when p_activate then 'done' else 'ignored' end, done_at = now() where id = c.id;
  return r;
end $function$;
-- Remise accordée à la cliente sur un rendez-vous (FCFA)
alter table public.appointments add column if not exists discount integer not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'appointments_discount_chk') then
    alter table public.appointments add constraint appointments_discount_chk check (discount >= 0 and discount <= 100000000);
  end if;
end $$;
-- Rappels des rendez-vous la veille : option par boutique, notification chaque soir à 18h (heure de Dakar = UTC)
alter table public.shops add column if not exists auto_reminders boolean not null default false;
alter table public.appointments add column if not exists reminded_at timestamptz;

create or replace function public.send_rdv_reminders()
returns integer language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare r record; v_n integer := 0; v_tomorrow date := (now() at time zone 'Africa/Dakar')::date + 1;
begin
  for r in
    select a.shop_id, count(*) as n,
           string_agg(a.customer_name || ' ' || to_char(a.starts_at at time zone 'Africa/Dakar', 'HH24:MI'), ', ' order by a.starts_at) as who
      from public.appointments a
      join public.shops s on s.user_id = a.shop_id
     where s.auto_reminders and s.deleted_at is null
       and a.status = 'prevu' and coalesce(trim(a.customer_phone), '') <> '' and a.reminded_at is null
       and (a.starts_at at time zone 'Africa/Dakar')::date = v_tomorrow
       and exists (select 1 from public.push_subscriptions p where p.shop_id = a.shop_id)
     group by a.shop_id
  loop
    begin
      perform net.http_post(
        url := 'https://dtzzimzymgkycadbhisl.supabase.co/functions/v1/push-send',
        body := jsonb_build_object('shop_id', r.shop_id,
          'title', case when r.n = 1 then '1 rappel à envoyer pour demain' else r.n || ' rappels à envoyer pour demain' end,
          'body', left(r.who, 120) || '. Touchez pour envoyer les rappels WhatsApp.', 'tab', 'agenda'),
        headers := jsonb_build_object('Content-Type', 'application/json',
          'x-yak-secret', (select value #>> '{}' from public.app_config where key = 'push_secret')));
      v_n := v_n + 1;
    exception when others then null; -- une boutique en erreur ne bloque pas les autres
    end;
  end loop;
  return v_n;
end $function$;
revoke all on function public.send_rdv_reminders() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.schedule('rappels-rdv-veille', '0 18 * * *', 'select public.send_rdv_reminders()');
-- Yaltris Marché : tous les produits des boutiques Premium réunis, commande en ligne, paiement à la réception

-- 1. Catégorie de chaque produit (choisie par la boutique)
alter table public.products add column if not exists category text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'products_category_chk') then
    alter table public.products add constraint products_category_chk check (category is null or category in
      ('mode', 'beaute', 'accessoires', 'alimentation', 'maison', 'electronique', 'enfants', 'prestations', 'autres'));
  end if;
end $$;
grant select (category) on public.products to authenticated;
grant insert (category) on public.products to authenticated;
grant update (category) on public.products to authenticated;

-- 2. Identifiant public de la boutique sur le marché (jamais l'identifiant du compte)
alter table public.shops add column if not exists market_id uuid not null default gen_random_uuid();
create unique index if not exists shops_market_id_uniq on public.shops (market_id);

-- 3. Commandes reçues du marché
create table if not exists public.market_orders (
  id bigint generated always as identity primary key,
  code text not null,
  shop_id uuid not null references public.shops (user_id) on delete cascade,
  customer_name text not null check (char_length(customer_name) between 1 and 80),
  customer_phone text not null check (char_length(customer_phone) between 6 and 20),
  address text not null check (char_length(address) between 2 and 200),
  note text not null default '' check (char_length(note) <= 300),
  items jsonb not null,
  total integer not null check (total >= 0),
  status text not null default 'nouvelle' check (status in ('nouvelle', 'acceptee', 'livree', 'annulee')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists market_orders_shop_idx on public.market_orders (shop_id, created_at desc);
create index if not exists market_orders_phone_idx on public.market_orders (customer_phone, created_at desc);
alter table public.market_orders enable row level security;
revoke all on public.market_orders from public, anon, authenticated;
grant select on public.market_orders to authenticated;
grant update (status, updated_at) on public.market_orders to authenticated;
drop policy if exists "Ma boutique" on public.market_orders;
create policy "Ma boutique" on public.market_orders for all to authenticated
  using (shop_id = public.my_shop()) with check (shop_id = public.my_shop());

-- Libellé lisible des catégories (aussi utilisé pour les prestations)
create or replace function public.market_cat(p public.products) returns text
language sql immutable set search_path to 'public' as $$
  select case when p.kind = 'service' then 'prestations'
              when p.category is not null then p.category
              -- sans catégorie choisie : devinée à partir du nom du produit
              when lower(p.name) ~ '(robe|boubou|pagne|wax|bazin|chemise|pantalon|jupe|t-shirt|tshirt|tenue|ensemble|abaya|voile|hijab|foulard|chaussure|sandale|basket|vetement|vêtement|laine|taille basse|kimono|jean|veste)' then 'mode'
              when lower(p.name) ~ '(savon|creme|crème|lait de corps|parfum|huile|beurre de karit|karité|maquillage|rouge a l|rouge à l|vernis|perruque|meche|mèche|greffe|tissage|gommage|shampo|cosm|thiouraye|encens|soin)' then 'beaute'
              when lower(p.name) ~ '(sac|bijou|collier|bracelet|boucle|bague|montre|lunette|ceinture|portefeuille|pochette|chapeau|casquette)' then 'accessoires'
              when lower(p.name) ~ '(thiakry|bissap|jus|gingembre|bouye|biscuit|gateau|gâteau|cake|riz|huile d|sucre|cafe|café|the |thé|lait|yaourt|fromage|poisson|viande|poulet|epice|épice|assaisonnement|vegeta|piment|sauce|farine|miel|confiture|chocolat|bonbon|arachide|cacahu|fruit|legume|légume|pain|beignet|fataya|pastel|repas|plat|thieb|yassa|mafe|mafé|cereale|céréale|chips)' then 'alimentation'
              when lower(p.name) ~ '(drap|couette|rideau|coussin|nappe|assiette|verre|tasse|marmite|casserole|ustensile|deco|déco|bougie|tapis|serviette|meuble|lampe|vase|panier|plateau)' then 'maison'
              when lower(p.name) ~ '(enceinte|telephone|téléphone|ecouteur|écouteur|casque|chargeur|cable|câble|power ?bank|batterie|tv|tele|télé|ordinateur|tablette|radio|ventilateur|bluetooth|usb|montre connect)' then 'electronique'
              when lower(p.name) ~ '(bebe|bébé|enfant|couche|biberon|jouet|poupee|poupée|layette|tetine|tétine)' then 'enfants'
              else 'autres' end
$$;

-- 4. Accueil du marché : boutiques Premium (logo) et catégories disponibles
create or replace function public.market_home()
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with shops as (
    select s.market_id, s.company, s.logo, s.user_id
      from public.shops s
     where s.deleted_at is null and public.is_premium(s.user_id)
       and exists (select 1 from public.products p where p.shop_id = s.user_id and not p.archived and p.price > 0)
  )
  select jsonb_build_object(
    'shops', coalesce((select jsonb_agg(jsonb_build_object('id', market_id, 'name', company, 'logo', logo,
                'count', (select count(*) from public.products p where p.shop_id = shops.user_id and not p.archived and p.price > 0))
              order by company) from shops), '[]'::jsonb),
    'categories', coalesce((select jsonb_object_agg(c, n) from (
                select public.market_cat(p) c, count(*) n from public.products p join shops on shops.user_id = p.shop_id
                 where not p.archived and p.price > 0 group by 1) x), '{}'::jsonb)
  )
$function$;

-- 5. Produits du marché : par catégorie, par boutique ou par recherche, 24 à la fois
create or replace function public.market_products(p_category text default null, p_shop uuid default null, p_search text default null, p_offset integer default 0)
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'name', p.name, 'price', p.price, 'photo', p.photo, 'kind', p.kind,
           'available', (p.stock is null or p.stock > 0), 'category', public.market_cat(p),
           'shop', s.market_id, 'shop_name', s.company, 'shop_logo', s.logo)
         order by p.created_at desc), '[]'::jsonb)
    from (select p.* from public.products p join public.shops s on s.user_id = p.shop_id
           where not p.archived and p.price > 0 and s.deleted_at is null and public.is_premium(s.user_id)
             and (p_category is null or public.market_cat(p) = p_category)
             and (p_shop is null or s.market_id = p_shop)
             and (coalesce(trim(p_search), '') = '' or p.name ilike '%' || left(trim(p_search), 40) || '%' or s.company ilike '%' || left(trim(p_search), 40) || '%')
           order by p.created_at desc
           offset greatest(0, least(coalesce(p_offset, 0), 2000)) limit 24) p
    join public.shops s on s.user_id = p.shop_id
$function$;

-- 6. Passer une commande (une par boutique) : prix relus en base, paiement à la réception
create or replace function public.market_order(p_shop uuid, p_items jsonb, p_name text, p_phone text, p_address text, p_note text default '')
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare v_shop public.shops; v_items jsonb := '[]'::jsonb; v_total integer := 0; v_n integer := 0;
        it jsonb; v_p public.products; v_qty integer; v_code text; v_phone text; v_id bigint;
begin
  select * into v_shop from public.shops where market_id = p_shop and deleted_at is null;
  if not found or not public.is_premium(v_shop.user_id) then raise exception 'Cette boutique ne prend pas de commandes en ce moment.'; end if;
  v_phone := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(v_phone) < 8 or length(v_phone) > 15 then raise exception 'Numéro de téléphone invalide.'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Indiquez votre prénom.'; end if;
  if char_length(trim(coalesce(p_address, ''))) < 2 then raise exception 'Indiquez votre adresse de livraison.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then raise exception 'Panier invalide.'; end if;
  -- anti-abus : 8 commandes par numéro et par heure, 40 par boutique et par heure
  if (select count(*) from public.market_orders where customer_phone = v_phone and created_at > now() - interval '1 hour') >= 8
     or (select count(*) from public.market_orders where shop_id = v_shop.user_id and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'Trop de commandes en peu de temps. Réessayez plus tard.';
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := least(greatest(coalesce((it ->> 'qty')::integer, 1), 1), 50);
    select * into v_p from public.products where id = (it ->> 'id')::uuid and shop_id = v_shop.user_id and not archived and price > 0;
    if not found then raise exception 'Un article n''est plus disponible. Rechargez la page.'; end if;
    if v_p.stock is not null and v_p.stock <= 0 then raise exception '« % » est épuisé.', v_p.name; end if;
    v_items := v_items || jsonb_build_object('id', v_p.id, 'name', v_p.name, 'price', v_p.price, 'qty', v_qty, 'kind', v_p.kind);
    v_total := v_total + v_p.price * v_qty; v_n := v_n + v_qty;
  end loop;
  v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
  insert into public.market_orders (code, shop_id, customer_name, customer_phone, address, note, items, total)
  values (v_code, v_shop.user_id, left(trim(p_name), 80), v_phone, left(trim(p_address), 200), left(trim(coalesce(p_note, '')), 300), v_items, v_total)
  returning id into v_id;
  -- notification à la boutique (une notification ratée ne bloque jamais la commande)
  begin
    if exists (select 1 from public.push_subscriptions where shop_id = v_shop.user_id) then
      perform net.http_post(
        url := 'https://dtzzimzymgkycadbhisl.supabase.co/functions/v1/push-send',
        body := jsonb_build_object('shop_id', v_shop.user_id, 'title', 'Nouvelle commande Yaltris Marché',
          'body', left(trim(p_name), 40) || ' : ' || v_n || case when v_n > 1 then ' articles, ' else ' article, ' end || v_total || ' F. Touchez pour gérer la livraison.', 'tab', 'commandes'),
        headers := jsonb_build_object('Content-Type', 'application/json',
          'x-yak-secret', (select value #>> '{}' from public.app_config where key = 'push_secret')));
    end if;
  exception when others then null;
  end;
  return jsonb_build_object('code', v_code, 'total', v_total, 'shop', v_shop.company, 'phone', v_shop.phone);
end $function$;

revoke all on function public.market_home() from public;
revoke all on function public.market_products(text, uuid, text, integer) from public;
revoke all on function public.market_order(uuid, jsonb, text, text, text, text) from public;
grant execute on function public.market_home() to anon, authenticated;
grant execute on function public.market_products(text, uuid, text, integer) to anon, authenticated;
grant execute on function public.market_order(uuid, jsonb, text, text, text, text) to anon, authenticated;

-- 7. Suppression automatique des commandes de plus de 12 mois (chaque nuit à 3h)
create or replace function public.purge_market_orders() returns integer
language sql security definer set search_path to 'public' as $$
  with d as (delete from public.market_orders where created_at < now() - interval '12 months' returning 1) select count(*)::integer from d
$$;
revoke all on function public.purge_market_orders() from public, anon, authenticated;
select cron.schedule('purge-commandes-marche', '7 3 * * *', 'select public.purge_market_orders()');
-- « Ce que je vends » : produits seulement, prestations seulement, ou les deux
alter table public.shops add column if not exists services_only boolean not null default false;

-- Un article est montré sur Yaltris Market seulement s'il correspond à l'activité choisie par la boutique
create or replace function public.market_kind_ok(p_kind text, p_sells_services boolean, p_services_only boolean) returns boolean
language sql immutable as $$
  select case when not coalesce(p_sells_services, false) then p_kind is distinct from 'service'
              when coalesce(p_services_only, false) then p_kind = 'service'
              else true end
$$;

create or replace function public.market_home()
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with shops as (
    select s.market_id, s.company, s.logo, s.user_id, s.sells_services, s.services_only
      from public.shops s
     where s.deleted_at is null and public.is_premium(s.user_id)
  ), items as (
    select p.* from public.products p join shops on shops.user_id = p.shop_id
     where not p.archived and p.price > 0 and public.market_kind_ok(p.kind, shops.sells_services, shops.services_only)
  )
  select jsonb_build_object(
    'shops', coalesce((select jsonb_agg(jsonb_build_object('id', shops.market_id, 'name', company, 'logo', logo,
                'count', (select count(*) from items where items.shop_id = shops.user_id))
              order by company) from shops where exists (select 1 from items where items.shop_id = shops.user_id)), '[]'::jsonb),
    'categories', coalesce((select jsonb_object_agg(c, n) from (
                select public.market_cat(items::public.products) c, count(*) n from items group by 1) x), '{}'::jsonb)
  )
$function$;

create or replace function public.market_products(p_category text default null, p_shop uuid default null, p_search text default null, p_offset integer default 0)
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'name', p.name, 'price', p.price, 'photo', p.photo, 'kind', p.kind,
           'available', (p.stock is null or p.stock > 0), 'category', public.market_cat(p),
           'shop', s.market_id, 'shop_name', s.company, 'shop_logo', s.logo)
         order by p.created_at desc), '[]'::jsonb)
    from (select p.* from public.products p join public.shops s on s.user_id = p.shop_id
           where not p.archived and p.price > 0 and s.deleted_at is null and public.is_premium(s.user_id)
             and public.market_kind_ok(p.kind, s.sells_services, s.services_only)
             and (p_category is null or public.market_cat(p) = p_category)
             and (p_shop is null or s.market_id = p_shop)
             and (coalesce(trim(p_search), '') = '' or p.name ilike '%' || left(trim(p_search), 40) || '%' or s.company ilike '%' || left(trim(p_search), 40) || '%')
           order by p.created_at desc
           offset greatest(0, least(coalesce(p_offset, 0), 2000)) limit 24) p
    join public.shops s on s.user_id = p.shop_id
$function$;
