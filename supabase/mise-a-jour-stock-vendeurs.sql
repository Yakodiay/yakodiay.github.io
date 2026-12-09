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
