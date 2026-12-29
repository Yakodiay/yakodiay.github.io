-- Mise à jour : prestations (services) et rendez-vous
-- 1) La boutique peut cocher « Je vends aussi des prestations » (Réglages)
-- 2) Un article du catalogue est un produit ou une prestation (sans stock, avec une durée)
-- 3) Rendez-vous des clients : date, heure, durée, prestation, acompte, statut

alter table public.shops add column if not exists sells_services boolean not null default false;

alter table public.products add column if not exists kind text not null default 'product';
alter table public.products add column if not exists duration_min integer;
do $$ begin
  alter table public.products add constraint products_kind_check check (kind in ('product', 'service'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.products add constraint products_duration_check check (duration_min is null or duration_min between 5 and 1440);
exception when duplicate_object then null; end $$;
grant select (kind, duration_min) on public.products to authenticated;
grant insert (kind, duration_min) on public.products to authenticated;
grant update (kind, duration_min) on public.products to authenticated;

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.my_shop() references auth.users(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text not null check (length(trim(customer_name)) between 1 and 120),
  customer_phone text not null default '' check (length(customer_phone) <= 30),
  service_id uuid references public.products(id) on delete set null,
  service_name text not null default '' check (length(service_name) <= 120),
  starts_at timestamptz not null,
  duration_min integer not null default 60 check (duration_min between 5 and 1440),
  price integer not null default 0 check (price between 0 and 100000000),
  deposit integer not null default 0 check (deposit between 0 and 100000000),
  status text not null default 'prevu' check (status in ('prevu', 'fait', 'annule', 'absent')),
  notes text not null default '' check (length(notes) <= 500),
  staff_id uuid default public.my_staff() references public.staff(id) on delete set null,
  sale_id uuid references public.sales(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists appointments_shop_starts on public.appointments (shop_id, starts_at);

alter table public.appointments enable row level security;
drop policy if exists "Ma boutique" on public.appointments;
-- tout le monde dans la boutique voit l'agenda (pour éviter les doubles réservations)
create policy "Ma boutique" on public.appointments for all to authenticated
  using (shop_id = (select public.my_shop()))
  with check (shop_id = (select public.my_shop()));

revoke all on public.appointments from anon;
revoke all on public.appointments from authenticated;
grant select, insert, update, delete on public.appointments to authenticated;

drop trigger if exists appointments_require_active on public.appointments;
create trigger appointments_require_active before insert on public.appointments
  for each row execute function public.require_active();

-- la boutique et le créateur ne changent pas après coup
create or replace function public.appointment_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.shop_id := public.my_shop();
    new.staff_id := public.my_staff();
  else
    new.shop_id := old.shop_id;
    new.staff_id := old.staff_id;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists appointments_guard on public.appointments;
create trigger appointments_guard before insert or update on public.appointments
  for each row execute function public.appointment_guard();

notify pgrst, 'reload schema';
