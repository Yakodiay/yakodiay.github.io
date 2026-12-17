-- V44 : corbeille — toute suppression est gardée 30 jours et peut être restaurée
-- Boutiques (Pro Max), clients, prospects, produits, collaborateurs, prospects Pro Max, messages proposés, notes de test.

create table if not exists public.trash (
  id bigint generated always as identity primary key,
  shop_id uuid,                       -- boutique concernée (null pour les éléments Pro Max)
  scope text not null default 'shop', -- 'shop' : visible par la boutique ; 'admin' : visible par Pro Max
  kind text not null,                 -- customers, prospects, products, staff, shop, admin_leads, group_templates, admin_notes
  ref uuid,                           -- identifiant de l'élément (produit, collaborateur, boutique)
  label text not null default '',
  data jsonb not null default '{}'::jsonb,
  deleted_by uuid default auth.uid(),
  deleted_at timestamptz not null default now(),
  restore_until timestamptz not null default now() + interval '30 days'
);
create index if not exists trash_shop_idx on public.trash (shop_id, deleted_at desc);
alter table public.trash enable row level security;
revoke all on public.trash from anon, authenticated;

alter table public.shops add column if not exists deleted_at timestamptz;
alter table public.staff add column if not exists removed_at timestamptz;

-- Copie de la ligne supprimée dans la corbeille (sauf pendant la purge définitive)
create or replace function public.trash_row() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v jsonb := to_jsonb(old); v_extra jsonb := '{}'::jsonb; v_scope text := 'shop';
begin
  if coalesce(current_setting('yak.purge', true), '') = '1' then return old; end if;
  if tg_table_name in ('admin_leads', 'group_templates', 'admin_notes') then v_scope := 'admin'; end if;
  if tg_table_name = 'customers' then
    v_extra := jsonb_build_object(
      'sales', coalesce((select jsonb_agg(id) from public.sales where customer_id = old.id), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(id) from public.payments where customer_id = old.id), '[]'::jsonb));
  end if;
  insert into public.trash (shop_id, scope, kind, ref, label, data)
  values (case when v ? 'shop_id' then (v->>'shop_id')::uuid end, v_scope, tg_table_name,
          case when (v->>'id') ~ '^[0-9a-f-]{36}$' then (v->>'id')::uuid end,
          left(coalesce(nullif(v->>'name', ''), nullif(v->>'title', ''), nullif(v->>'company', ''), nullif(v->>'body', ''), tg_table_name), 120),
          jsonb_build_object('row', v) || v_extra);
  return old;
end $function$;

drop trigger if exists customers_trash on public.customers;
create trigger customers_trash before delete on public.customers for each row execute function public.trash_row();
drop trigger if exists prospects_trash on public.prospects;
create trigger prospects_trash before delete on public.prospects for each row execute function public.trash_row();
drop trigger if exists admin_leads_trash on public.admin_leads;
create trigger admin_leads_trash before delete on public.admin_leads for each row execute function public.trash_row();
drop trigger if exists group_templates_trash on public.group_templates;
create trigger group_templates_trash before delete on public.group_templates for each row execute function public.trash_row();
drop trigger if exists admin_notes_trash on public.admin_notes;
create trigger admin_notes_trash before delete on public.admin_notes for each row execute function public.trash_row();

-- Produit supprimé (archivé) : il va dans la corbeille ; remis en vente : il en sort
create or replace function public.trash_product() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.archived and not old.archived then
    insert into public.trash (shop_id, kind, ref, label, data)
    values (new.shop_id, 'products', new.id, left(new.name, 120), jsonb_build_object('price', new.price));
  elsif old.archived and not new.archived then
    delete from public.trash where kind = 'products' and ref = new.id;
  end if;
  return new;
end $function$;
drop trigger if exists products_trash on public.products;
create trigger products_trash after update of archived on public.products for each row execute function public.trash_product();

-- Collaborateur retiré : son accès est bloqué, il reste restaurable 30 jours
create or replace function public.remove_staff(p_staff_id uuid)
returns void language plpgsql security definer set search_path to 'public', 'auth' as $function$
declare v public.staff;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut faire cela.'; end if;
  select * into v from public.staff where id = p_staff_id and shop_id = auth.uid();
  if not found then raise exception 'Collaborateur introuvable.'; end if;
  update public.staff set active = false, removed_at = now() where id = v.id;
  if v.user_id is not null then update auth.users set banned_until = 'infinity' where id = v.user_id; end if;
  insert into public.trash (shop_id, kind, ref, label, data)
  values (v.shop_id, 'staff', v.id, left(coalesce(v.name, 'Collaborateur'), 120), jsonb_build_object('user_id', v.user_id, 'was_active', v.active));
end $function$;

-- Boutique supprimée par Pro Max : mise de côté 30 jours (connexion bloquée, données gardées)
create or replace function public.admin_delete_shop(p_shop uuid)
returns void language plpgsql security definer set search_path to 'public', 'auth' as $function$
declare v_email text; v_users jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  if p_shop = auth.uid() then raise exception 'Vous ne pouvez pas supprimer votre propre compte.'; end if;
  select lower(email) into v_email from auth.users where id = p_shop;
  if not found then raise exception 'Boutique introuvable'; end if;
  if exists (select 1 from public.admins a where a.email = v_email) then
    raise exception 'Impossible de supprimer un compte administrateur.';
  end if;
  if exists (select 1 from public.shops where user_id = p_shop and deleted_at is not null) then return; end if;
  -- comptes à bloquer : le chef et ses collaborateurs pas encore bloqués
  select jsonb_agg(u.id) into v_users from auth.users u
   where (u.id = p_shop or u.id in (select user_id from public.staff where shop_id = p_shop and user_id is not null))
     and (u.banned_until is null or u.banned_until < now());
  update auth.users set banned_until = 'infinity' where id in (select (jsonb_array_elements_text(coalesce(v_users, '[]'::jsonb)))::uuid);
  update public.shops set deleted_at = now() where user_id = p_shop;
  insert into public.trash (shop_id, scope, kind, ref, label, data)
  values (p_shop, 'admin', 'shop', p_shop,
          left(coalesce((select nullif(company, '') from public.shops where user_id = p_shop), v_email), 120),
          jsonb_build_object('email', v_email, 'users', coalesce(v_users, '[]'::jsonb)));
end $function$;

-- Purge définitive après 30 jours
create or replace function public.purge_trash() returns void
language plpgsql security definer set search_path to 'public', 'auth' as $function$
declare t public.trash;
begin
  perform set_config('yak.purge', '1', true);
  for t in select * from public.trash where restore_until < now() loop
    if t.kind = 'shop' then
      delete from auth.users where id = t.ref and exists (select 1 from public.shops where user_id = t.ref and deleted_at is not null);
    elsif t.kind = 'staff' then
      if (t.data->>'user_id') is not null then delete from auth.users where id = (t.data->>'user_id')::uuid; end if;
      if exists (select 1 from public.sales where staff_id = t.ref) then
        update public.staff set user_id = null, login = null where id = t.ref;
      else
        delete from public.staff where id = t.ref and removed_at is not null;
      end if;
    end if;
    delete from public.trash where id = t.id;
  end loop;
  perform set_config('yak.purge', '', true);
end $function$;
revoke all on function public.purge_trash() from public, anon, authenticated;

-- Corbeille de la boutique (le chef voit tout ; un vendeur voit ce qu'il a supprimé)
create or replace function public.my_trash()
returns table(id bigint, kind text, label text, deleted_at timestamptz, restore_until timestamptz)
language plpgsql security definer set search_path to 'public' as $function$
begin
  if public.my_shop() is null then raise exception 'Non connecté'; end if;
  perform public.purge_trash();
  return query select t.id, t.kind, t.label, t.deleted_at, t.restore_until from public.trash t
   where t.scope = 'shop' and t.shop_id = public.my_shop()
     and (public.my_staff() is null or (t.deleted_by = auth.uid() and t.kind in ('customers', 'prospects')))
   order by t.deleted_at desc limit 300;
end $function$;

-- Corbeille Pro Max
create or replace function public.admin_trash()
returns table(id bigint, kind text, label text, deleted_at timestamptz, restore_until timestamptz, shop_name text)
language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  perform public.purge_trash();
  return query select t.id, t.kind, t.label, t.deleted_at, t.restore_until,
         coalesce((select s.company from public.shops s where s.user_id = t.shop_id), '')
    from public.trash t where t.scope = 'admin' order by t.deleted_at desc limit 300;
end $function$;

-- Restaurer un élément
create or replace function public.restore_trash(p_id bigint)
returns text language plpgsql security definer set search_path to 'public', 'auth' as $function$
declare t public.trash; v_row jsonb;
begin
  select * into t from public.trash where id = p_id for update;
  if not found then raise exception 'Cet élément n''est plus dans la corbeille.'; end if;
  if t.scope = 'admin' then
    if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  elsif t.shop_id is distinct from public.my_shop()
     or (public.my_staff() is not null and (t.deleted_by is distinct from auth.uid() or t.kind not in ('customers', 'prospects'))) then
    raise exception 'Vous ne pouvez pas restaurer cet élément.';
  end if;
  v_row := t.data->'row';
  if t.kind = 'customers' then
    insert into public.customers select * from jsonb_populate_record(null::public.customers, v_row) on conflict do nothing;
    update public.sales set customer_id = t.ref
     where customer_id is null and id in (select (jsonb_array_elements_text(coalesce(t.data->'sales', '[]'::jsonb)))::uuid);
    update public.payments set customer_id = t.ref
     where customer_id is null and id::text in (select jsonb_array_elements_text(coalesce(t.data->'payments', '[]'::jsonb)));
  elsif t.kind = 'prospects' then
    insert into public.prospects select * from jsonb_populate_record(null::public.prospects, v_row) on conflict do nothing;
  elsif t.kind = 'admin_leads' then
    insert into public.admin_leads select * from jsonb_populate_record(null::public.admin_leads, v_row) on conflict do nothing;
  elsif t.kind = 'group_templates' then
    insert into public.group_templates select * from jsonb_populate_record(null::public.group_templates, v_row) on conflict do nothing;
  elsif t.kind = 'admin_notes' then
    insert into public.admin_notes overriding system value select * from jsonb_populate_record(null::public.admin_notes, v_row) on conflict do nothing;
  elsif t.kind = 'products' then
    delete from public.trash where id = t.id;
    update public.products set archived = false, updated_at = now() where id = t.ref;
    return t.label;
  elsif t.kind = 'staff' then
    update public.staff set removed_at = null, active = coalesce((t.data->>'was_active')::boolean, true) where id = t.ref;
    if (t.data->>'user_id') is not null then update auth.users set banned_until = null where id = (t.data->>'user_id')::uuid; end if;
  elsif t.kind = 'shop' then
    update public.shops set deleted_at = null where user_id = t.ref;
    update auth.users set banned_until = null where id in (select (jsonb_array_elements_text(coalesce(t.data->'users', '[]'::jsonb)))::uuid);
  end if;
  delete from public.trash where id = t.id;
  return t.label;
end $function$;

revoke all on function public.my_trash() from public, anon;
revoke all on function public.admin_trash() from public, anon;
revoke all on function public.restore_trash(bigint) from public, anon;
grant execute on function public.my_trash() to authenticated;
grant execute on function public.admin_trash() to authenticated;
grant execute on function public.restore_trash(bigint) to authenticated;


-- Les boutiques dans la corbeille n'apparaissent plus nulle part
CREATE OR REPLACE FUNCTION public.admin_shops()
 RETURNS TABLE(shop_id uuid, shop_email text, shop_name text, shop_phone text, shop_address text, signed_up_at timestamp with time zone, last_login_at timestamp with time zone, nb_products bigint, nb_customers bigint, nb_staff bigint, nb_sales bigint, nb_sales_30d bigint, last_sale_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select u.id, u.email::text, coalesce(s.company, ''), coalesce(s.phone, ''), coalesce(s.address, ''),
    u.created_at, u.last_sign_in_at,
    (select count(*) from public.products p where p.shop_id = u.id and not p.archived),
    (select count(*) from public.customers c where c.shop_id = u.id),
    (select count(*) from public.staff st where st.shop_id = u.id),
    (select count(*) from public.sales x where x.shop_id = u.id and x.status = 'paid'),
    (select count(*) from public.sales x where x.shop_id = u.id and x.status = 'paid' and x.created_at > now() - interval '30 days'),
    (select max(x.created_at) from public.sales x where x.shop_id = u.id)
  from auth.users u
  left join public.shops s on s.user_id = u.id
  where not exists (select 1 from public.staff st where st.user_id = u.id)
    and s.deleted_at is null
  order by u.created_at desc;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  with shops_ as (
    select s.*, u.created_at as signed_up, u.last_sign_in_at
    from public.shops s join auth.users u on u.id = s.user_id
    where not exists (select 1 from public.staff st where st.user_id = s.user_id)
      and s.deleted_at is null
  )
  select jsonb_build_object(
    'shops', (select count(*) from shops_),
    'new_7d', (select count(*) from shops_ where signed_up > now() - interval '7 days'),
    'active_7d', (select count(distinct x.shop_id) from public.sales x where x.created_at > now() - interval '7 days'),
    'logged_today', (select count(*) from auth.users where last_sign_in_at > date_trunc('day', now())),
    'trial', (select count(*) from shops_ where plan = 'trial' and (plan_until is null or plan_until >= current_date)),
    'pro', (select count(*) from shops_ where plan = 'pro' and (plan_until is null or plan_until >= current_date)),
    'premium', (select count(*) from shops_ where plan = 'premium' and (plan_until is null or plan_until >= current_date)),
    'expired', (select count(*) from shops_ where plan_until < current_date),
    'paying_pro', (select count(*) from shops_ where plan = 'pro' and plan_until >= current_date and not public.is_admin_shop(user_id)),
    'paying_premium', (select count(*) from shops_ where plan = 'premium' and plan_until >= current_date and not public.is_admin_shop(user_id)),
    'ending_7d', (select count(*) from shops_ where plan_until between current_date and current_date + 7),
    'collaborators', (select count(*) from public.staff where user_id is not null and active),
    'pending_requests', (select count(*) from public.staff_requests),
    'sales_today', (select count(*) from public.sales where status = 'paid' and created_at > date_trunc('day', now())),
    'sales_7d', (select count(*) from public.sales where status = 'paid' and created_at > now() - interval '7 days'),
    'products', (select count(*) from public.products where not archived),
    'vitrines', (select count(*) from shops_ where vitrine and plan = 'premium'),
    'feedback_unread', (select count(*) from public.feedback_messages where sender = 'shop' and read_at is null and kind = 'avis'),
    'chat_unread', (select count(*) from public.feedback_messages where sender = 'shop' and read_at is null and kind = 'chat'),
    'rating', (select round(avg(rating), 1) from public.feedback_messages where rating is not null),
    'ratings', (select count(*) from public.feedback_messages where rating is not null),
    'issues', (select count(*) from public.admin_notes where status = 'ko'),
    'signups', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d) from (
        select date_trunc('day', signed_up)::date d, count(*) n from shops_
        where signed_up > now() - interval '30 days' group by 1) z), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d) from (
        select date_trunc('day', created_at)::date d, count(*) n from public.sales
        where status = 'paid' and created_at > now() - interval '14 days' group by 1) z), '[]'::jsonb)
  ) into r;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_plans()
 RETURNS TABLE(shop_id uuid, plan text, plan_until date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  return query select s.user_id, s.plan, s.plan_until from public.shops s where s.deleted_at is null;
end $function$;

CREATE OR REPLACE FUNCTION public.find_shop(p_ident text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v text := public.norm_shop_name(p_ident); n int; r uuid;
begin
  if v = '' then raise exception 'Saisissez le nom de l''entreprise.'; end if;
  select user_id into r from public.shops where code = upper(trim(p_ident)) and deleted_at is null;
  if r is not null then return r; end if;
  select count(*), min(user_id::text)::uuid into n, r from public.shops where public.norm_shop_name(company) = v and deleted_at is null;
  if n = 1 then return r; end if;
  if n > 1 then raise exception 'Plusieurs entreprises portent ce nom : demandez à votre chef d''entreprise son code (Réglages > Équipe).'; end if;
  if length(v) >= 4 then
    select count(*), min(user_id::text)::uuid into n, r from public.shops where public.norm_shop_name(company) like '%' || v || '%' and deleted_at is null;
    if n = 1 then return r; end if;
    if n > 1 then raise exception 'Plusieurs entreprises correspondent : choisissez la bonne dans la liste, ou tapez le nom complet.'; end if;
  end if;
  raise exception 'Aucune entreprise ne porte ce nom. Vérifiez l''orthographe auprès de votre chef d''entreprise.';
end $function$;

CREATE OR REPLACE FUNCTION public.search_shops(p_q text)
 RETURNS TABLE(company text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.company from public.shops s
   where s.deleted_at is null and length(public.norm_shop_name(p_q)) >= 3
     and public.norm_shop_name(s.company) like '%' || public.norm_shop_name(p_q) || '%'
   order by (public.norm_shop_name(s.company) like public.norm_shop_name(p_q) || '%') desc, s.company
   limit 5
$function$;

CREATE OR REPLACE FUNCTION public.vitrine(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'name', s.company,
    'phone', s.phone,
    'address', s.address,
    'message', s.vitrine_message,
    'pro', true,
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
  where s.deleted_at is null and s.vitrine and s.slug is not null and lower(s.slug) = lower(trim(p_slug))
    and public.is_premium(s.user_id)
  limit 1;
$function$;

CREATE OR REPLACE FUNCTION public.admin_feedback_threads(p_kind text DEFAULT 'avis'::text)
 RETURNS TABLE(shop_id uuid, shop_name text, shop_email text, last_body text, last_sender text, last_at timestamp with time zone, unread bigint, avg_rating numeric, nb bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select f.shop_id, coalesce(s.company, ''), u.email::text,
    (select body from public.feedback_messages x where x.shop_id = f.shop_id and x.kind = p_kind order by x.created_at desc limit 1),
    (select sender from public.feedback_messages x where x.shop_id = f.shop_id and x.kind = p_kind order by x.created_at desc limit 1),
    max(f.created_at),
    count(*) filter (where f.sender = 'shop' and f.read_at is null),
    round(avg(f.rating), 1),
    count(*)
  from public.feedback_messages f
  left join public.shops s on s.user_id = f.shop_id
  left join auth.users u on u.id = f.shop_id
  where f.kind = p_kind and s.deleted_at is null
  group by f.shop_id, s.company, u.email
  order by max(f.created_at) desc;
end $function$;

create or replace function public.admin_broadcast(p_body text, p_shops uuid[] default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_n integer;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Écrivez un message.'; end if;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  select s.user_id, 'admin', 'Yaltris',
         left(replace(replace(trim(p_body), '{boutique}', coalesce(nullif(trim(s.company), ''), 'votre boutique')),
                      '{nom}', coalesce(nullif(trim(s.owner_name), ''), nullif(trim(s.company), ''), '')), 2000),
         'chat'
    from public.shops s
   where not public.is_admin_shop(s.user_id) and s.deleted_at is null
     and (p_shops is null or s.user_id = any(p_shops));
  get diagnostics v_n = row_count;
  return v_n;
end $function$;

select 'Corbeille installée' as resultat;
