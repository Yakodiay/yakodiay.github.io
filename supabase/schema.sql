-- =====================================================================
-- Yakodiay v2 : base de données
-- À coller dans Supabase > SQL Editor, puis "Run".
-- Peut être relancé sans risque (ne supprime aucune donnée).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Boutique (une par compte)
-- ---------------------------------------------------------------------
create table if not exists public.shops (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  company    text not null default '',
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.shops add column if not exists phone text not null default '';
alter table public.shops add column if not exists address text not null default '';
alter table public.shops add column if not exists receipt_note text not null default 'Merci pour votre achat !';
-- Messages WhatsApp automatiques (modifiables dans Réglages)
alter table public.shops add column if not exists msg_receipt text not null default
  'Bonjour {cliente} 😊 Merci pour votre achat chez {boutique} ! Voici votre reçu n° {recu} d''un montant de {montant}. Au plaisir de vous revoir très bientôt !';
alter table public.shops add column if not exists msg_client text not null default
  'Bonjour {cliente}, j''espère que vous allez bien ! C''est {boutique}. Cela fait un moment qu''on ne vous a pas vue : nous avons reçu de nouveaux articles qui pourraient vous plaire. Voulez-vous que je vous envoie des photos ?';
alter table public.shops add column if not exists msg_prospect text not null default
  'Bonjour {cliente}, c''est {boutique}. Merci encore pour notre échange au sujet de {interet} ! C''est toujours disponible : souhaitez-vous que je vous le réserve ?';

-- ---------------------------------------------------------------------
-- Produits
-- ---------------------------------------------------------------------
create table if not exists public.products (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (length(trim(name)) > 0),
  price      integer not null check (price >= 0),
  barcode    text,
  photo      text,
  stock      integer,                       -- null = stock illimité
  low_stock  integer not null default 3,
  archived   boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists products_barcode_uniq
  on public.products (shop_id, barcode) where barcode is not null and barcode <> '' and not archived;
create index if not exists products_shop_idx on public.products (shop_id);

-- ---------------------------------------------------------------------
-- Clientes et prospects
-- ---------------------------------------------------------------------
create table if not exists public.customers (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null,
  phone      text,                          -- chiffres uniquement, ex. 221771234567
  notes      text not null default '',
  follow_up  date,
  created_at timestamptz not null default now()
);
create unique index if not exists customers_phone_uniq
  on public.customers (shop_id, phone) where phone is not null and phone <> '';

create table if not exists public.prospects (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null,
  phone      text,
  interest   text not null default '',
  notes      text not null default '',
  follow_up  date,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Équipe (codes PIN stockés chiffrés, jamais lisibles par l'app)
-- ---------------------------------------------------------------------
create table if not exists public.staff (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null,
  pin_hash        text not null,
  failed_attempts integer not null default 0,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (shop_id, name)
);

-- ---------------------------------------------------------------------
-- Ventes, lignes de vente, mouvements de stock
-- ---------------------------------------------------------------------
create table if not exists public.sales (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  number         integer not null,
  client_ref     uuid,
  customer_id    uuid references public.customers (id) on delete set null,
  customer_name  text not null,
  customer_phone text,
  staff_id       uuid references public.staff (id) on delete set null,
  staff_name     text,
  payment_method text not null default 'especes',
  total          integer not null default 0,
  status         text not null default 'paid' check (status in ('paid', 'cancelled')),
  created_at     timestamptz not null default now(),
  cancelled_at   timestamptz,
  unique (shop_id, number),
  unique (shop_id, client_ref)
);
create index if not exists sales_shop_date_idx on public.sales (shop_id, created_at desc);

create table if not exists public.sale_items (
  id         bigint generated always as identity primary key,
  sale_id    uuid not null references public.sales (id) on delete cascade,
  shop_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  name       text not null,
  unit_price integer not null,
  qty        integer not null check (qty > 0),
  line_total integer not null
);
create index if not exists sale_items_sale_idx on public.sale_items (sale_id);

create table if not exists public.stock_moves (
  id           bigint generated always as identity primary key,
  shop_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  product_id   uuid references public.products (id) on delete cascade,
  product_name text not null,
  type         text not null,              -- initial, vente, reassort, annulation, correction
  qty          integer not null,
  ref          text not null default '',
  created_at   timestamptz not null default now()
);
create index if not exists stock_moves_shop_date_idx on public.stock_moves (shop_id, created_at desc);

-- ---------------------------------------------------------------------
-- Sécurité : chaque compte ne voit que SA boutique
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['products','customers','prospects','staff','sales','sale_items','stock_moves'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "Ma boutique" on public.%I', t);
    execute format('create policy "Ma boutique" on public.%I for all to authenticated
                    using (shop_id = (select auth.uid())) with check (shop_id = (select auth.uid()))', t);
  end loop;
end $$;

alter table public.shops enable row level security;
drop policy if exists "Lire sa boutique" on public.shops;
drop policy if exists "Créer sa boutique" on public.shops;
drop policy if exists "Modifier sa boutique" on public.shops;
drop policy if exists "Ma boutique" on public.shops;
create policy "Ma boutique" on public.shops for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Droits : lecture partout ; écriture directe seulement là où c'est sans risque.
-- Les ventes, le stock et les codes passent par les fonctions ci-dessous.
revoke all on public.shops, public.products, public.customers, public.prospects,
              public.staff, public.sales, public.sale_items, public.stock_moves from anon, authenticated;

grant select, insert, update on public.shops to authenticated;
grant select on public.products to authenticated;
grant insert (name, price, barcode, photo, stock, low_stock) on public.products to authenticated;
grant update (name, price, barcode, photo, low_stock, archived, updated_at) on public.products to authenticated;
grant select, insert, update, delete on public.customers to authenticated;
grant select, insert, update, delete on public.prospects to authenticated;
grant select (id, shop_id, name, failed_attempts, active, created_at) on public.staff to authenticated;
grant select on public.sales, public.sale_items, public.stock_moves to authenticated;

-- ---------------------------------------------------------------------
-- Fonctions utilitaires
-- ---------------------------------------------------------------------
create or replace function public.norm_phone(p text) returns text
language sql immutable as $$
  select case
    when nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '') is null then null
    when length(regexp_replace(p, '\D', '', 'g')) = 9 then '221' || regexp_replace(p, '\D', '', 'g')
    else regexp_replace(p, '\D', '', 'g')
  end
$$;

create or replace function public.lock_shop(p_shop uuid) returns void
language sql as $$ select pg_advisory_xact_lock(hashtextextended(p_shop::text, 0)) $$;

create or replace function public.sale_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(s) || jsonb_build_object('sale_items',
           coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.sale_items i where i.sale_id = s.id), '[]'::jsonb))
  from public.sales s
  where s.id = p_id and s.shop_id = auth.uid()
$$;

-- Stock initial noté dans l'historique à la création d'un produit
create or replace function public.products_initial_move() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.stock is not null and new.stock <> 0 then
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
    values (new.shop_id, new.id, new.name, 'initial', new.stock, 'Création');
  end if;
  return new;
end $$;
drop trigger if exists products_initial_move on public.products;
create trigger products_initial_move after insert on public.products
  for each row execute function public.products_initial_move();

-- ---------------------------------------------------------------------
-- Vente (atomique : numéro, stock, cliente, historique en une seule fois)
-- ---------------------------------------------------------------------
create or replace function public.create_sale(
  p_items          jsonb,
  p_customer_name  text,
  p_customer_phone text default null,
  p_payment        text default 'especes',
  p_staff_id       uuid default null,
  p_client_ref     uuid default null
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
  v_cust  uuid;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);

  if p_client_ref is not null then
    select * into v_sale from public.sales where shop_id = v_shop and client_ref = p_client_ref;
    if found then return public.sale_json(v_sale.id); end if;
  end if;

  if v_name = '' then raise exception 'Saisissez le nom de la cliente.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Le panier est vide.';
  end if;
  if p_payment not in ('especes', 'wave', 'orange_money', 'free_money', 'carte', 'credit') then
    raise exception 'Moyen de paiement inconnu.';
  end if;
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
    insert into public.customers (shop_id, name, phone) values (v_shop, v_name, v_phone) returning id into v_cust;
  else
    update public.customers set name = v_name where id = v_cust;
  end if;

  select coalesce(max(number), 0) + 1 into v_num from public.sales where shop_id = v_shop;
  insert into public.sales (shop_id, number, client_ref, customer_id, customer_name, customer_phone,
                            staff_id, staff_name, payment_method, total)
  values (v_shop, v_num, p_client_ref, v_cust, v_name, v_phone, v_staff.id, v_staff.name, p_payment, 0)
  returning * into v_sale;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'qty')::integer;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantité invalide.'; end if;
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

  update public.sales set total = v_total where id = v_sale.id;

  delete from public.prospects
   where shop_id = v_shop
     and ((v_phone is not null and public.norm_phone(phone) = v_phone) or lower(trim(name)) = lower(v_name));

  return public.sale_json(v_sale.id);
end $$;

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
  for v_item in select * from public.sale_items where sale_id = v_sale.id loop
    update public.products set stock = stock + v_item.qty, updated_at = now()
     where id = v_item.product_id and stock is not null;
    if v_item.product_id is not null then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (v_shop, v_item.product_id, v_item.name, 'annulation', v_item.qty, 'Reçu n°' || v_sale.number);
    end if;
  end loop;
  return public.sale_json(v_sale.id);
end $$;

-- ---------------------------------------------------------------------
-- Stock
-- ---------------------------------------------------------------------
create or replace function public.restock(p_product_id uuid, p_qty integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_shop uuid := auth.uid(); v_prod public.products;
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
end $$;

create or replace function public.set_stock(p_product_id uuid, p_stock integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_shop uuid := auth.uid(); v_prod public.products; v_old integer;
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
end $$;

-- ---------------------------------------------------------------------
-- Équipe et codes PIN
-- ---------------------------------------------------------------------
create or replace function public.add_staff(p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_shop uuid := auth.uid(); v_row public.staff;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if trim(coalesce(p_name, '')) = '' then raise exception 'Saisissez un nom.'; end if;
  if p_pin !~ '^\d{4}$' then raise exception 'Le code doit comporter 4 chiffres.'; end if;
  if exists (select 1 from public.staff where shop_id = v_shop and lower(name) = lower(trim(p_name))) then
    raise exception 'Cette personne est déjà dans l''équipe.';
  end if;
  insert into public.staff (shop_id, name, pin_hash) values (v_shop, trim(p_name), crypt(p_pin, gen_salt('bf')))
  returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'name', v_row.name, 'failed_attempts', 0, 'active', true);
end $$;

create or replace function public.set_staff_pin(p_staff_id uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  if p_pin !~ '^\d{4}$' then raise exception 'Le code doit comporter 4 chiffres.'; end if;
  update public.staff set pin_hash = crypt(p_pin, gen_salt('bf')), failed_attempts = 0
   where id = p_staff_id and shop_id = auth.uid();
  if not found then raise exception 'Membre introuvable.'; end if;
end $$;

create or replace function public.verify_staff_pin(p_staff_id uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_row public.staff;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  select * into v_row from public.staff where id = p_staff_id and shop_id = auth.uid() and active for update;
  if not found then raise exception 'Membre introuvable.'; end if;
  if v_row.failed_attempts >= 5 then
    return jsonb_build_object('ok', false, 'locked', true, 'remaining', 0);
  end if;
  if crypt(coalesce(p_pin, ''), v_row.pin_hash) = v_row.pin_hash then
    update public.staff set failed_attempts = 0 where id = v_row.id;
    return jsonb_build_object('ok', true, 'locked', false, 'remaining', 5);
  end if;
  update public.staff set failed_attempts = failed_attempts + 1 where id = v_row.id;
  return jsonb_build_object('ok', false, 'locked', v_row.failed_attempts + 1 >= 5,
                            'remaining', greatest(0, 4 - v_row.failed_attempts));
end $$;

create or replace function public.remove_staff(p_staff_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.staff where id = p_staff_id and shop_id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- Tout effacer (bouton dans Réglages, avec confirmation)
-- ---------------------------------------------------------------------
create or replace function public.reset_shop() returns void
language plpgsql security definer set search_path = public as $$
declare v_shop uuid := auth.uid();
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  perform public.lock_shop(v_shop);
  delete from public.sale_items  where shop_id = v_shop;
  delete from public.sales       where shop_id = v_shop;
  delete from public.stock_moves where shop_id = v_shop;
  delete from public.products    where shop_id = v_shop;
  delete from public.customers   where shop_id = v_shop;
  delete from public.prospects   where shop_id = v_shop;
  delete from public.staff       where shop_id = v_shop;
end $$;

-- Seules les personnes connectées peuvent appeler ces fonctions
revoke execute on function
  public.lock_shop(uuid), public.sale_json(uuid), public.products_initial_move(),
  public.create_sale(jsonb, text, text, text, uuid, uuid), public.cancel_sale(uuid),
  public.restock(uuid, integer), public.set_stock(uuid, integer),
  public.add_staff(text, text), public.set_staff_pin(uuid, text), public.verify_staff_pin(uuid, text),
  public.remove_staff(uuid), public.reset_shop()
from public, anon;
grant execute on function
  public.create_sale(jsonb, text, text, text, uuid, uuid), public.cancel_sale(uuid),
  public.restock(uuid, integer), public.set_stock(uuid, integer),
  public.add_staff(text, text), public.set_staff_pin(uuid, text), public.verify_staff_pin(uuid, text),
  public.remove_staff(uuid), public.reset_shop(), public.norm_phone(text)
to authenticated;

-- ---------------------------------------------------------------------
-- Synchronisation en direct entre téléphones (Supabase Realtime)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['sales','products','customers','prospects'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when others then null;  -- déjà ajoutée, ou Realtime indisponible
    end;
  end loop;
end $$;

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

-- ---- mise à jour du 8 décembre : vitrine = Premium payé
create or replace function public.is_premium(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select plan = 'premium' and (plan_until is null or plan_until >= current_date)
                   from public.shops where user_id = p_shop), false);
$$;
grant execute on function public.is_premium(uuid) to authenticated, anon;

-- ---- Yaltis : admin conseil@madeyla.com, suppression de boutique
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

-- ---- Comptes administrateurs : Premium illimité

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

-- ---- Administrateurs : seynabou.mare7@gmail.com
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



-- ---- Comptes employés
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


-- ---- Discussion avec les adhérents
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


-- ---- Espace des créateurs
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
    'feedback_unread', (select count(*) from public.feedback_messages where sender = 'shop' and read_at is null),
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

-- >>>>>>>>>>>>>>>>>>>> Espace « Pro Max » : seulement Seynabou et Momo
delete from public.admins where email not in ('seynabou.mare7@gmail.com', 'maremouhamed77@gmail.com');
insert into public.admins (email) values ('seynabou.mare7@gmail.com'), ('maremouhamed77@gmail.com') on conflict do nothing;
alter table public.shops disable trigger user;
update public.shops set plan = 'premium', plan_until = null where public.is_admin_shop(user_id);
alter table public.shops enable trigger user;
notify pgrst, 'reload schema';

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
