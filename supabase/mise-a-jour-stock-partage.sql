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
