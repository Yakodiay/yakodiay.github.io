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
