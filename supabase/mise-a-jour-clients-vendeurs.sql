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
