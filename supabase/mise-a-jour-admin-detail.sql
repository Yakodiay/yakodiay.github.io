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
