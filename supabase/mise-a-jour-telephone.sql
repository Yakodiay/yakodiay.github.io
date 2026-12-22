-- =====================================================================
-- Yaltris V46
-- 1. Connexion et inscription par numéro de téléphone (code SMS quand Twilio est branché)
-- 2. Le chef d'entreprise crée lui-même les comptes de ses collaborateurs
--    (mot de passe provisoire à changer à la première connexion)
-- 3. Un collaborateur peut partager son stock avec d'autres collaborateurs ou avec le chef
-- 4. « Avez-vous payé ? » au retour de Wave : paiement déclaré, validé dans Pro Max
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- réglages
create table if not exists public.app_config (key text primary key, value jsonb not null);
alter table public.app_config enable row level security;
revoke all on public.app_config from public, anon, authenticated;
insert into public.app_config (key, value) values ('sms_required', 'false') on conflict (key) do nothing;

create or replace function public.sms_required() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from public.app_config where key = 'sms_required'), false)
$$;
revoke all on function public.sms_required() from public;
grant execute on function public.sms_required() to anon, authenticated;

-- ---------------------------------------------------------------- numéro → adresse de connexion
-- 77 123 45 67 → 221771234567 ; +221 77… → 221771234567
create or replace function public.tel_norm(p text) returns text
language sql immutable set search_path = public as $$
  select case
    when d is null then null
    when d ~ '^00' then substr(d, 3)
    when length(d) = 9 then '221' || d
    else d end
  from (select nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '') as d) x
$$;
create or replace function public.tel_email(p text) returns text
language sql immutable set search_path = public as $$
  select public.tel_norm(p) || '@tel.yaltris.app'
$$;
create or replace function public.tel_check(p text) returns text
language plpgsql immutable set search_path = public as $$
declare v text := public.tel_norm(p);
begin
  if v is null or v !~ '^[1-9][0-9]{9,14}$' or (v like '221%' and v !~ '^221[0-9]{9}$') then
    raise exception 'Numéro de téléphone invalide.';
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- codes SMS
create table if not exists public.sms_codes (
  id          bigint generated always as identity primary key,
  phone       text not null,
  purpose     text not null check (purpose in ('signup', 'link', 'reset')),
  code_hash   text not null,
  attempts    integer not null default 0,
  verified_at timestamptz,
  user_id     uuid,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '10 minutes'
);
create index if not exists sms_codes_phone on public.sms_codes (phone, purpose, created_at desc);
alter table public.sms_codes enable row level security;
revoke all on public.sms_codes from public, anon, authenticated;

-- Appelée par la fonction serveur « sms-code » seulement : crée un code et le renvoie pour l'envoyer par SMS
create or replace function public.store_sms_code(p_phone text, p_purpose text, p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); v_code text; v_exists boolean;
begin
  if p_purpose not in ('signup', 'link', 'reset') then raise exception 'Demande inconnue.'; end if;
  select exists (select 1 from auth.users where lower(email) = public.tel_email(v_phone)) into v_exists;
  if p_purpose in ('signup', 'link') and v_exists then raise exception 'Un compte existe déjà avec ce numéro.'; end if;
  if p_purpose = 'reset' and not v_exists then raise exception 'Aucun compte avec ce numéro.'; end if;
  if p_purpose = 'link' and p_user is null then raise exception 'Connectez-vous d''abord.'; end if;
  if (select count(*) from public.sms_codes where phone = v_phone and created_at > now() - interval '15 minutes') >= 3
     or (select count(*) from public.sms_codes where phone = v_phone and created_at > now() - interval '1 day') >= 8 then
    raise exception 'Trop de codes demandés pour ce numéro. Réessayez plus tard.';
  end if;
  v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  insert into public.sms_codes (phone, purpose, code_hash, user_id) values (v_phone, p_purpose, crypt(v_code, gen_salt('bf')), p_user);
  delete from public.sms_codes where created_at < now() - interval '2 days';
  return jsonb_build_object('phone', v_phone, 'code', v_code);
end $$;
revoke all on function public.store_sms_code(text, text, uuid) from public, anon, authenticated;
grant execute on function public.store_sms_code(text, text, uuid) to service_role;

-- Vérifie un code (5 essais maximum) : false si le code est faux
create or replace function public.use_sms_code(p_phone text, p_purpose text, p_code text, p_user uuid default null)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare r public.sms_codes;
begin
  select * into r from public.sms_codes
   where phone = public.tel_norm(p_phone) and purpose = p_purpose and expires_at > now() and verified_at is null
     and (p_user is null or user_id = p_user)
   order by created_at desc limit 1 for update;
  if not found then raise exception 'Code expiré : demandez un nouveau code.'; end if;
  if r.attempts >= 5 then raise exception 'Trop d''essais : demandez un nouveau code.'; end if;
  if r.code_hash <> crypt(trim(coalesce(p_code, '')), r.code_hash) then
    -- pas d'erreur ici, sinon le compteur d'essais serait annulé
    update public.sms_codes set attempts = attempts + 1 where id = r.id;
    return false;
  end if;
  update public.sms_codes set verified_at = now() where id = r.id;
  return true;
end $$;
revoke all on function public.use_sms_code(text, text, text, uuid) from public, anon, authenticated;

-- Inscription : le code est vérifié avant de créer le compte
create or replace function public.check_signup_code(p_phone text, p_code text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  return public.use_sms_code(public.tel_check(p_phone), 'signup', p_code);
end $$;
revoke all on function public.check_signup_code(text, text) from public;
grant execute on function public.check_signup_code(text, text) to anon, authenticated;

-- Contrôle à la création d'un compte téléphone : code SMS validé (si le SMS est activé)
create or replace function public.guard_tel_signup() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare v_phone text;
begin
  if new.email is null or lower(new.email) not like '%@tel.yaltris.app' then return new; end if;
  if coalesce(current_setting('yak.trusted', true), '') = '1' then return new; end if;
  if not public.sms_required() then return new; end if;
  v_phone := split_part(lower(new.email), '@', 1);
  if not exists (select 1 from public.sms_codes where phone = v_phone and purpose = 'signup'
                  and verified_at > now() - interval '30 minutes') then
    raise exception 'Validez d''abord le code reçu par SMS.';
  end if;
  delete from public.sms_codes where phone = v_phone and purpose = 'signup';
  return new;
end $$;
drop trigger if exists guard_tel_signup on auth.users;
create trigger guard_tel_signup before insert on auth.users for each row execute function public.guard_tel_signup();

-- ---------------------------------------------------------------- anciens comptes : ajouter son numéro
create or replace function public.link_my_phone(p_phone text, p_code text default null)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare v_phone text := public.tel_check(p_phone); v_new text; v_old text; v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Connectez-vous d''abord.'; end if;
  v_new := public.tel_email(v_phone);
  select email into v_old from auth.users where id = v_uid;
  if lower(v_old) = v_new then return jsonb_build_object('phone', v_phone); end if;
  if exists (select 1 from auth.users where lower(email) = v_new and id <> v_uid) then
    raise exception 'Ce numéro est déjà utilisé par un autre compte.';
  end if;
  if public.sms_required() and not public.use_sms_code(v_phone, 'link', p_code, v_uid) then
    return jsonb_build_object('error', 'Code incorrect.');
  end if;
  update auth.users
     set email = v_new, email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
           || jsonb_build_object('phone', v_phone)
           || case when lower(v_old) like '%@tel.yaltris.app' then '{}'::jsonb else jsonb_build_object('contact_email', v_old) end
   where id = v_uid;
  update auth.identities set identity_data = identity_data || jsonb_build_object('email', v_new), updated_at = now()
   where user_id = v_uid and provider = 'email';
  update public.admins set email = v_new where email = lower(v_old);
  update public.staff set login = v_phone where user_id = v_uid;
  return jsonb_build_object('phone', v_phone);
end $$;
revoke all on function public.link_my_phone(text, text) from public, anon;
grant execute on function public.link_my_phone(text, text) to authenticated;

-- Mot de passe oublié : avec le code reçu par SMS
drop function if exists public.reset_password_sms(text, text, text);
create or replace function public.reset_password_sms(p_phone text, p_code text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone);
begin
  if length(coalesce(p_password, '')) < 8 or p_password !~ '[0-9]' or p_password !~ '[A-Za-z]' then
    raise exception 'Au moins 8 caractères, avec des lettres et des chiffres.';
  end if;
  if not public.use_sms_code(v_phone, 'reset', p_code) then return jsonb_build_object('error', 'Code incorrect.'); end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'must_change'
   where lower(email) = public.tel_email(v_phone);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.reset_password_sms(text, text, text) from public;
grant execute on function public.reset_password_sms(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------- le chef crée un collaborateur
create or replace function public.create_staff_account(p_name text, p_phone text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); v_name text := trim(coalesce(p_name, ''));
        v_uid uuid := gen_random_uuid(); v_email text; v_staff uuid;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut créer un collaborateur.'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Saisissez le nom du collaborateur.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  if (select count(*) from public.staff where shop_id = auth.uid() and removed_at is null) >= 50 then
    raise exception 'Trop de collaborateurs.';
  end if;
  v_email := public.tel_email(v_phone);
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Un compte existe déjà avec ce numéro.';
  end if;
  if exists (select 1 from public.staff where shop_id = auth.uid() and lower(name) = lower(v_name) and user_id is not null and removed_at is null) then
    raise exception 'Un collaborateur porte déjà ce nom : ajoutez une initiale.';
  end if;
  perform set_config('yak.trusted', '1', true);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', v_email,
          crypt(p_password, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('name', v_name, 'staff_of', auth.uid(), 'phone', v_phone, 'must_change', true),
          now(), now(), '', '', '', '');
  perform set_config('yak.trusted', '', true);
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_uid::text, v_uid, jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());
  -- s'il existait déjà un vendeur du même nom sans compte, on garde son historique
  update public.staff set user_id = v_uid, login = v_phone, active = true, removed_at = null
   where shop_id = auth.uid() and lower(name) = lower(v_name) and user_id is null
   returning id into v_staff;
  if v_staff is null then
    insert into public.staff (shop_id, name, pin_hash, user_id, login)
    values (auth.uid(), v_name, '', v_uid, v_phone) returning id into v_staff;
  end if;
  return jsonb_build_object('staff_id', v_staff, 'phone', v_phone);
end $$;
revoke all on function public.create_staff_account(text, text, text) from public, anon;
grant execute on function public.create_staff_account(text, text, text) to authenticated;

-- Nouveau mot de passe donné par le chef : à changer à la prochaine connexion
create or replace function public.set_employee_password(p_staff_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_uid uuid;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut faire cela.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  select user_id into v_uid from public.staff where id = p_staff_id and shop_id = auth.uid();
  if v_uid is null then raise exception 'Employé introuvable.'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"must_change": true}'::jsonb
   where id = v_uid;
end $$;
revoke execute on function public.set_employee_password(uuid, text) from public, anon;
grant execute on function public.set_employee_password(uuid, text) to authenticated;

-- Pro Max : nouveau mot de passe provisoire pour un chef d'entreprise qui l'a oublié
create or replace function public.admin_set_password(p_shop uuid, p_password text)
returns void language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Mot de passe : 6 caractères minimum.'; end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"must_change": true}'::jsonb
   where id = p_shop;
  if not found then raise exception 'Boutique introuvable.'; end if;
end $$;
revoke all on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

-- ---------------------------------------------------------------- partage du stock d'un collaborateur
alter table public.staff add column if not exists share_all boolean not null default false;
alter table public.staff add column if not exists share_chef boolean not null default false;
alter table public.staff add column if not exists share_to uuid[] not null default '{}';
create table if not exists public.seller_shared (
  staff_id   uuid not null references public.staff(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  primary key (staff_id, product_id)
);
alter table public.seller_shared enable row level security;
revoke all on public.seller_shared from public, anon, authenticated;

-- Le collaborateur p_from partage-t-il ce produit avec p_to (null = le chef) ?
create or replace function public.seller_shares(p_from uuid, p_to uuid, p_product uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff t
     where t.id = p_from and t.active and t.removed_at is null
       and (case when p_to is null then t.share_chef else p_to = any(t.share_to) end)
       and (t.share_all or exists (select 1 from public.seller_shared x where x.staff_id = t.id and x.product_id = p_product)))
$$;
revoke all on function public.seller_shares(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.my_stock_share() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('all', st.share_all, 'chef', st.share_chef, 'to', to_jsonb(st.share_to),
           'products', coalesce((select jsonb_agg(product_id) from public.seller_shared where staff_id = st.id), '[]'::jsonb))
    from public.staff st where st.id = public.my_staff()
$$;
revoke all on function public.my_stock_share() from public, anon;
grant execute on function public.my_stock_share() to authenticated;

create or replace function public.set_my_stock_share(p_all boolean, p_products uuid[], p_chef boolean, p_to uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me uuid := public.my_staff(); v_shop uuid := public.my_shop(); v_to uuid[];
begin
  if v_me is null then raise exception 'Réservé aux collaborateurs.'; end if;
  select coalesce(array_agg(id), '{}') into v_to from public.staff
   where shop_id = v_shop and id <> v_me and id = any(coalesce(p_to, '{}'));
  update public.staff set share_all = coalesce(p_all, false), share_chef = coalesce(p_chef, false), share_to = v_to where id = v_me;
  delete from public.seller_shared where staff_id = v_me;
  if not coalesce(p_all, false) then
    insert into public.seller_shared (staff_id, product_id)
    select v_me, p.id from public.products p where p.shop_id = v_shop and p.id = any(coalesce(p_products, '{}'))
    on conflict do nothing;
  end if;
  return public.my_stock_share();
end $$;
revoke all on function public.set_my_stock_share(boolean, uuid[], boolean, uuid[]) from public, anon;
grant execute on function public.set_my_stock_share(boolean, uuid[], boolean, uuid[]) to authenticated;

-- Ce que chacun voit. shared = « je peux vendre ce stock en plus du mien »
drop function if exists public.stock_view();
create function public.stock_view()
returns table(product_id uuid, staff_id uuid, holder text, qty integer, unlimited boolean, shared boolean)
language sql stable security definer set search_path to 'public' as $function$
  with ctx as (
    select public.my_shop() as shop, public.my_staff() as me,
           coalesce((select share_stock from public.shops where user_id = public.my_shop()), false) as share_all
  )
  select p.id, null::uuid, 'Chef d''entreprise'::text, coalesce(p.stock, 0), p.stock is null, (ctx.share_all or p.shared)
    from public.products p, ctx
   where p.shop_id = ctx.shop and not p.archived
     and (ctx.me is null or p.stock is null or ctx.share_all or p.shared)
  union all
  select s.product_id, s.staff_id, st.name, s.qty, false,
         case when s.staff_id = ctx.me then false else public.seller_shares(s.staff_id, ctx.me, s.product_id) end
    from public.seller_stock s
    join public.staff st on st.id = s.staff_id
    join public.products p on p.id = s.product_id and not p.archived, ctx
   where s.shop_id = ctx.shop
     and (ctx.me is null or s.staff_id = ctx.me or public.seller_shares(s.staff_id, ctx.me, s.product_id))
$function$;
revoke all on function public.stock_view() from public, anon;
grant execute on function public.stock_view() to authenticated;

-- D'où vient le stock vendu, dans l'ordre : le sien, puis celui des collègues qui partagent, puis celui du chef
create or replace function public.sale_sources(p_shop uuid, p_product uuid, p_me uuid, p_chef_shared boolean)
returns table(ord integer, staff_id uuid, holder text, qty integer)
language sql stable security definer set search_path = public as $$
  -- vendeur : son stock
  select 1, s.staff_id, st.name, s.qty from public.seller_stock s join public.staff st on st.id = s.staff_id
   where p_me is not null and s.product_id = p_product and s.staff_id = p_me and s.qty > 0
  union all
  -- chef : son stock
  select 1, null::uuid, 'Chef d''entreprise', p.stock from public.products p
   where p_me is null and p.id = p_product and p.stock > 0
  union all
  -- collègues qui partagent avec moi (ou avec le chef)
  select 2, s.staff_id, st.name, s.qty from public.seller_stock s join public.staff st on st.id = s.staff_id
   where s.shop_id = p_shop and s.product_id = p_product and s.qty > 0
     and s.staff_id is distinct from p_me and public.seller_shares(s.staff_id, p_me, p_product)
  union all
  -- vendeur : stock partagé du chef
  select 3, null::uuid, 'Chef d''entreprise', p.stock from public.products p
   where p_me is not null and p_chef_shared and p.id = p_product and p.stock > 0
$$;
revoke all on function public.sale_sources(uuid, uuid, uuid, boolean) from public, anon, authenticated;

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
  v_passage boolean := false;
  v_share_all boolean := false;
  v_avail integer;
  v_left  integer;
  v_take  integer;
  v_src   record;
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
  if public.my_staff() is not null then p_staff_id := public.my_staff(); end if;
  if p_staff_id is not null then
    select * into v_staff from public.staff where id = p_staff_id and shop_id = v_shop and active;
    if not found then raise exception 'Vendeur inconnu.'; end if;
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

  if not v_passage then
    delete from public.prospects
     where shop_id = v_shop
       and ((v_phone is not null and public.norm_phone(phone) = v_phone) or lower(trim(name)) = lower(v_name));
  end if;

  return public.sale_json(v_sale.id);
end $function$;

-- ---------------------------------------------------------------- paiements Wave déclarés
create table if not exists public.payment_claims (
  id         bigint generated always as identity primary key,
  shop_id    uuid not null references auth.users(id) on delete cascade,
  plan       text not null check (plan in ('pro', 'premium')),
  amount     integer not null,
  promo      text not null default '',
  status     text not null default 'pending' check (status in ('pending', 'done', 'ignored')),
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists payment_claims_pending on public.payment_claims (status, created_at desc);
alter table public.payment_claims enable row level security;
revoke all on public.payment_claims from public, anon, authenticated;

create or replace function public.claim_payment(p_plan text, p_amount integer, p_promo text default '')
returns void language plpgsql security definer set search_path = public as $$
declare v_shop uuid := auth.uid(); v_name text;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise paie l''abonnement.'; end if;
  if p_plan not in ('pro', 'premium') or coalesce(p_amount, 0) <= 0 or p_amount > 1000000 then raise exception 'Paiement invalide.'; end if;
  if (select count(*) from public.payment_claims where shop_id = v_shop and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Paiement déjà signalé. Nous le vérifions.';
  end if;
  insert into public.payment_claims (shop_id, plan, amount, promo) values (v_shop, p_plan, p_amount, left(coalesce(p_promo, ''), 30));
  select coalesce(nullif(trim(owner_name), ''), nullif(trim(company), ''), 'Boutique') into v_name from public.shops where user_id = v_shop;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  values (v_shop, 'shop', coalesce(v_name, 'Boutique'),
          'Paiement Wave signalé : abonnement ' || initcap(p_plan) || ', ' || p_amount || ' F'
          || case when coalesce(p_promo, '') <> '' then ' (code ' || upper(p_promo) || ')' else '' end
          || '. Merci de vérifier et d''activer.', 'chat');
end $$;
revoke all on function public.claim_payment(text, integer, text) from public, anon;
grant execute on function public.claim_payment(text, integer, text) to authenticated;

create or replace function public.admin_payment_claims()
returns table(id bigint, shop_id uuid, shop_name text, plan text, amount integer, promo text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select c.id, c.shop_id, coalesce(s.company, ''), c.plan, c.amount, c.promo, c.created_at
    from public.payment_claims c left join public.shops s on s.user_id = c.shop_id
   where c.status = 'pending' and s.deleted_at is null
   order by c.created_at;
end $$;
revoke all on function public.admin_payment_claims() from public, anon;
grant execute on function public.admin_payment_claims() to authenticated;

create or replace function public.admin_resolve_claim(p_id bigint, p_activate boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.payment_claims; r jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  select * into c from public.payment_claims where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Paiement déjà traité.'; end if;
  if p_activate then
    r := public.admin_set_plan(c.shop_id, c.plan, 1);
    insert into public.feedback_messages (shop_id, sender, author, body, kind)
    values (c.shop_id, 'admin', 'Yaltris', 'Paiement reçu, merci ! Votre abonnement ' || initcap(c.plan) || ' est actif jusqu''au '
            || to_char((r ->> 'plan_until')::date, 'DD/MM/YYYY') || '.', 'chat');
  end if;
  update public.payment_claims set status = case when p_activate then 'done' else 'ignored' end, done_at = now() where id = c.id;
  return r;
end $$;
revoke all on function public.admin_resolve_claim(bigint, boolean) from public, anon;
grant execute on function public.admin_resolve_claim(bigint, boolean) to authenticated;

notify pgrst, 'reload schema';
select 'V46 installée : téléphone, comptes collaborateurs, partage de stock, paiements Wave' as resultat;
