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
