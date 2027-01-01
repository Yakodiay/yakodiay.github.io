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
