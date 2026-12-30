-- Yaltris Market : tous les produits des boutiques Premium réunis, commande en ligne, paiement à la réception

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
        body := jsonb_build_object('shop_id', v_shop.user_id, 'title', 'Nouvelle commande Yaltris Market',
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
