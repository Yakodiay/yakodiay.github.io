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
