-- =====================================================================
-- Yaltris V54 (Premium)
-- 1. Infos entreprise : logo, NINEA, RCCM, signature (modifiables par le chef)
-- 2. Factures : numéro FAC-AAAA-0001 attribué à la demande sur une vente
-- 3. Achats : prix d'achat des produits, achats fournisseurs (ajoutent du stock), dépenses, bénéfice
--    Réservé au chef d'entreprise (les collaborateurs ne voient ni prix d'achat ni bénéfice)
-- =====================================================================

-- 1. Infos entreprise ------------------------------------------------------
alter table public.shops add column if not exists logo text;
alter table public.shops add column if not exists signature text;
alter table public.shops add column if not exists ninea text;
alter table public.shops add column if not exists rccm text;
alter table public.shops add column if not exists invoice_seq jsonb not null default '{}'::jsonb;
grant select (logo, signature, ninea, rccm, invoice_seq) on public.shops to authenticated;
grant update (logo, signature, ninea, rccm) on public.shops to authenticated;
grant insert (logo, signature, ninea, rccm) on public.shops to authenticated;
alter table public.shops drop constraint if exists shops_brand_size;
alter table public.shops add constraint shops_brand_size check (
  coalesce(length(logo), 0) <= 400000 and coalesce(length(signature), 0) <= 300000
  and coalesce(length(ninea), 0) <= 40 and coalesce(length(rccm), 0) <= 60) not valid;

create or replace function public.shop_premium(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shops where user_id = p_shop and plan = 'premium' and plan_until >= current_date)
      or public.is_admin_shop(p_shop)
$$;
revoke all on function public.shop_premium(uuid) from public, anon;
grant execute on function public.shop_premium(uuid) to authenticated;

-- 2. Factures ----------------------------------------------------------------
alter table public.sales add column if not exists invoice_no text;
grant select (invoice_no) on public.sales to authenticated;
create unique index if not exists sales_invoice_no on public.sales (shop_id, invoice_no) where invoice_no is not null;

-- Donne un numéro de facture à une vente (une seule fois) et le renvoie
create or replace function public.make_invoice(p_sale uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public.my_shop(); v_sale public.sales; v_year text; v_n integer;
begin
  if v_shop is null then raise exception 'Non connecté'; end if;
  if not public.shop_premium(v_shop) then raise exception 'Les factures sont réservées à l''abonnement Premium.'; end if;
  perform public.lock_shop(v_shop);
  select * into v_sale from public.sales where id = p_sale and shop_id = v_shop
     and (public.my_staff() is null or staff_id = public.my_staff()) for update;
  if not found then raise exception 'Vente introuvable.'; end if;
  if v_sale.invoice_no is not null then return v_sale.invoice_no; end if;
  if v_sale.status = 'cancelled' then raise exception 'Vente annulée : pas de facture.'; end if;
  v_year := to_char(coalesce(v_sale.created_at, now()) at time zone 'UTC', 'YYYY');
  select coalesce((invoice_seq ->> v_year)::integer, 0) + 1 into v_n from public.shops where user_id = v_shop;
  update public.shops set invoice_seq = invoice_seq || jsonb_build_object(v_year, v_n) where user_id = v_shop;
  update public.sales set invoice_no = 'FAC-' || v_year || '-' || lpad(v_n::text, 4, '0') where id = v_sale.id;
  return 'FAC-' || v_year || '-' || lpad(v_n::text, 4, '0');
end $$;
revoke all on function public.make_invoice(uuid) from public, anon;
grant execute on function public.make_invoice(uuid) to authenticated;

-- 3. Achats et bénéfice --------------------------------------------------------
create table if not exists public.product_costs (
  product_id uuid primary key references public.products(id) on delete cascade,
  shop_id    uuid not null references auth.users(id) on delete cascade,
  cost       integer not null check (cost >= 0 and cost <= 100000000),
  updated_at timestamptz not null default now()
);
alter table public.product_costs enable row level security;
revoke all on public.product_costs from public, anon, authenticated;
grant select on public.product_costs to authenticated;
drop policy if exists "Prix d'achat : chef" on public.product_costs;
create policy "Prix d'achat : chef" on public.product_costs for select
  using (shop_id = auth.uid() and public.is_owner());

create table if not exists public.purchases (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null references auth.users(id) on delete cascade,
  bought_on   date not null default current_date,
  supplier    text not null default '',
  product_id  uuid references public.products(id) on delete set null,
  name        text not null,
  qty         integer not null check (qty > 0 and qty <= 1000000),
  unit_cost   integer not null check (unit_cost >= 0 and unit_cost <= 100000000),
  total       integer not null,
  note        text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists purchases_shop on public.purchases (shop_id, bought_on desc);
alter table public.purchases enable row level security;
revoke all on public.purchases from public, anon, authenticated;
grant select on public.purchases to authenticated;
drop policy if exists "Achats : chef" on public.purchases;
create policy "Achats : chef" on public.purchases for select using (shop_id = auth.uid() and public.is_owner());

create table if not exists public.expenses (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references auth.users(id) on delete cascade,
  spent_on   date not null default current_date,
  category   text not null default 'Autre',
  label      text not null default '',
  amount     integer not null check (amount > 0 and amount <= 1000000000),
  created_at timestamptz not null default now()
);
create index if not exists expenses_shop on public.expenses (shop_id, spent_on desc);
alter table public.expenses enable row level security;
revoke all on public.expenses from public, anon, authenticated;
grant select on public.expenses to authenticated;
drop policy if exists "Dépenses : chef" on public.expenses;
create policy "Dépenses : chef" on public.expenses for select using (shop_id = auth.uid() and public.is_owner());

create or replace function public._premium_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Réservé au chef d''entreprise.'; end if;
  if not public.shop_premium(auth.uid()) then raise exception 'Les achats et le bénéfice sont réservés à l''abonnement Premium.'; end if;
  return auth.uid();
end $$;
revoke all on function public._premium_owner() from public, anon, authenticated;

create or replace function public.set_product_cost(p_product uuid, p_cost integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner();
begin
  if not exists (select 1 from public.products where id = p_product and shop_id = v_shop) then raise exception 'Produit introuvable.'; end if;
  if p_cost is null then delete from public.product_costs where product_id = p_product; return; end if;
  if p_cost < 0 then raise exception 'Prix invalide.'; end if;
  insert into public.product_costs (product_id, shop_id, cost) values (p_product, v_shop, p_cost)
  on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
end $$;
revoke all on function public.set_product_cost(uuid, integer) from public, anon;
grant execute on function public.set_product_cost(uuid, integer) to authenticated;

-- Achat chez un fournisseur : ajoute le stock au chef et met à jour le prix d'achat du produit
create or replace function public.add_purchase(p_product uuid, p_name text, p_qty integer, p_unit_cost integer,
  p_supplier text default '', p_note text default '', p_date date default null, p_update_cost boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner(); v_name text := trim(coalesce(p_name, '')); v_id uuid; v_prod public.products;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'Quantité invalide.'; end if;
  if coalesce(p_unit_cost, -1) < 0 then raise exception 'Prix d''achat invalide.'; end if;
  if p_product is not null then
    select * into v_prod from public.products where id = p_product and shop_id = v_shop for update;
    if not found then raise exception 'Produit introuvable.'; end if;
    v_name := v_prod.name;
  end if;
  if v_name = '' then raise exception 'Indiquez ce que vous avez acheté.'; end if;
  insert into public.purchases (shop_id, bought_on, supplier, product_id, name, qty, unit_cost, total, note)
  values (v_shop, coalesce(p_date, current_date), left(trim(coalesce(p_supplier, '')), 80), p_product, left(v_name, 120),
          p_qty, p_unit_cost, p_qty * p_unit_cost, left(trim(coalesce(p_note, '')), 200))
  returning id into v_id;
  if p_product is not null then
    if v_prod.stock is not null then
      update public.products set stock = stock + p_qty, updated_at = now() where id = p_product;
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (v_shop, p_product, v_name, 'entree', p_qty, 'Achat' || case when trim(coalesce(p_supplier, '')) <> '' then ' · ' || trim(p_supplier) else '' end);
    end if;
    if p_update_cost then
      insert into public.product_costs (product_id, shop_id, cost) values (p_product, v_shop, p_unit_cost)
      on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
    end if;
  end if;
  return v_id;
end $$;
revoke all on function public.add_purchase(uuid, text, integer, integer, text, text, date, boolean) from public, anon;
grant execute on function public.add_purchase(uuid, text, integer, integer, text, text, date, boolean) to authenticated;

-- Supprimer un achat : le stock ajouté est retiré
create or replace function public.delete_purchase(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner(); p public.purchases;
begin
  select * into p from public.purchases where id = p_id and shop_id = v_shop for update;
  if not found then raise exception 'Achat introuvable.'; end if;
  if p.product_id is not null and exists (select 1 from public.products where id = p.product_id and stock is not null) then
    update public.products set stock = greatest(stock - p.qty, 0), updated_at = now() where id = p.product_id;
    insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
    values (v_shop, p.product_id, p.name, 'correction', -p.qty, 'Achat supprimé');
  end if;
  delete from public.purchases where id = p.id;
end $$;
revoke all on function public.delete_purchase(uuid) from public, anon;
grant execute on function public.delete_purchase(uuid) to authenticated;

create or replace function public.add_expense(p_category text, p_label text, p_amount integer, p_date date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner(); v_id uuid;
begin
  if coalesce(p_amount, 0) <= 0 then raise exception 'Montant invalide.'; end if;
  insert into public.expenses (shop_id, spent_on, category, label, amount)
  values (v_shop, coalesce(p_date, current_date), left(coalesce(nullif(trim(p_category), ''), 'Autre'), 40),
          left(trim(coalesce(p_label, '')), 120), p_amount)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.add_expense(text, text, integer, date) from public, anon;
grant execute on function public.add_expense(text, text, integer, date) to authenticated;

create or replace function public.delete_expense(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner();
begin
  delete from public.expenses where id = p_id and shop_id = v_shop;
  if not found then raise exception 'Dépense introuvable.'; end if;
end $$;
revoke all on function public.delete_expense(uuid) from public, anon;
grant execute on function public.delete_expense(uuid) to authenticated;

-- Synthèse du bénéfice sur une période
create or replace function public.profit_summary(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_shop uuid := public._premium_owner(); r jsonb;
begin
  with lines as (
    select i.product_id, i.name, (i.qty - i.cancelled_qty) as q, i.unit_price, pc.cost
      from public.sale_items i
      join public.sales s on s.id = i.sale_id
      left join public.product_costs pc on pc.product_id = i.product_id
     where s.shop_id = v_shop and s.status <> 'cancelled'
       and (s.created_at at time zone 'UTC')::date between p_from and p_to
       and i.qty - i.cancelled_qty > 0
  ), sales_tot as (
    select coalesce(sum(total), 0) as revenue, count(*) as n
      from public.sales where shop_id = v_shop and status <> 'cancelled'
       and (created_at at time zone 'UTC')::date between p_from and p_to
  )
  select jsonb_build_object(
    'revenue', (select revenue from sales_tot),
    'sales', (select n from sales_tot),
    'cogs', coalesce((select sum(q * cost) from lines where cost is not null), 0),
    'revenue_without_cost', coalesce((select sum(q * unit_price) from lines where cost is null), 0),
    'missing', coalesce((select jsonb_agg(distinct jsonb_build_object('id', product_id, 'name', name)) from lines where cost is null and product_id is not null), '[]'::jsonb),
    'purchases', coalesce((select sum(total) from public.purchases where shop_id = v_shop and bought_on between p_from and p_to), 0),
    'expenses', coalesce((select sum(amount) from public.expenses where shop_id = v_shop and spent_on between p_from and p_to), 0),
    'by_category', coalesce((select jsonb_object_agg(category, s) from (select category, sum(amount) s from public.expenses
                     where shop_id = v_shop and spent_on between p_from and p_to group by category) x), '{}'::jsonb),
    'top', coalesce((select jsonb_agg(t order by t.profit desc) from (
              select name, sum(q) qty, sum(q * unit_price) revenue, sum(q * (unit_price - cost)) profit
                from lines where cost is not null group by name order by 4 desc limit 5) t), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke all on function public.profit_summary(date, date) from public, anon;
grant execute on function public.profit_summary(date, date) to authenticated;

notify pgrst, 'reload schema';
select 'V54 installée : factures Premium, achats et bénéfice' as resultat;
