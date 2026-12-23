-- =====================================================================
-- Yaltris V47
-- 1. Connexion : nom de l'entreprise + numéro + mot de passe
-- 2. Un même numéro peut servir pour plusieurs comptes (chef ou collaborateur, plusieurs entreprises)
-- 3. Numéro validé par code (SMS ou WhatsApp) ; modifiable dans les Réglages
-- À installer après mise-a-jour-telephone.sql (V46)
-- =====================================================================

create extension if not exists unaccent with schema extensions;

-- Numéro de chaque compte (plusieurs comptes peuvent avoir le même numéro)
create table if not exists public.account_phones (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  phone       text not null,
  verified    boolean not null default false,
  updated_at  timestamptz not null default now()
);
create index if not exists account_phones_phone on public.account_phones (phone);
alter table public.account_phones enable row level security;
revoke all on public.account_phones from public, anon, authenticated;

-- Adresse interne unique par compte : 221771234567.ab12cd@tel.yaltris.app
create or replace function public.tel_email_for(p_phone text, p_uid uuid) returns text
language sql immutable set search_path = public, extensions as $$
  select public.tel_norm(p_phone) || '.' || substr(md5(p_uid::text), 1, 6) || '@tel.yaltris.app'
$$;
-- Numéro contenu dans une adresse interne (ancienne forme 221…@ ou nouvelle 221….xxxxxx@)
create or replace function public.tel_of_email(p_email text) returns text
language sql immutable set search_path = public as $$
  select case when lower(coalesce(p_email, '')) like '%@tel.yaltris.app'
              then split_part(split_part(lower(p_email), '@', 1), '.', 1) end
$$;

-- Comptes déjà passés au téléphone (V46)
insert into public.account_phones (user_id, phone, verified)
select id, public.tel_of_email(email), false from auth.users
 where public.tel_of_email(email) is not null
on conflict (user_id) do nothing;

-- Nom d'entreprise comparé sans accents, espaces ni majuscules
create or replace function public.company_key(p text) returns text
language sql immutable set search_path = public, extensions as $$
  select regexp_replace(lower(extensions.unaccent(coalesce(p, ''))), '[^a-z0-9]', '', 'g')
$$;

-- Entreprise d'un compte (chef : sa boutique ; collaborateur : celle de son chef)
create or replace function public.account_shop(p_uid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select st.shop_id from public.staff st where st.user_id = p_uid and st.removed_at is null limit 1),
                  (select s.user_id from public.shops s where s.user_id = p_uid))
$$;
revoke all on function public.account_shop(uuid) from public, anon, authenticated;

-- Comptes correspondant à « entreprise + numéro » (pour la connexion)
create or replace function public.login_lookup(p_company text, p_phone text)
returns table(email text) language plpgsql stable security definer set search_path = public, auth as $$
declare a text := public.company_key(p_company); v_phone text := public.tel_norm(p_phone);
begin
  if v_phone is null or length(a) < 2 then return; end if;
  return query
  select u.email::text
    from public.account_phones ap
    join auth.users u on u.id = ap.user_id
    join public.shops s on s.user_id = public.account_shop(ap.user_id)
   where ap.phone = v_phone and s.deleted_at is null
     and (public.company_key(s.company) = a or upper(trim(p_company)) = upper(coalesce(s.code, ''))
          or (length(a) >= 3 and position(a in public.company_key(s.company)) > 0)
          or (length(public.company_key(s.company)) >= 3 and position(public.company_key(s.company) in a) > 0))
   order by (public.company_key(s.company) = a) desc, u.last_sign_in_at desc nulls last
   limit 5;
end $$;
revoke all on function public.login_lookup(text, text) from public;
grant execute on function public.login_lookup(text, text) to anon, authenticated;

-- Codes : un numéro peut avoir plusieurs comptes, on ne bloque plus l'inscription
create or replace function public.store_sms_code(p_phone text, p_purpose text, p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); v_code text;
begin
  if p_purpose not in ('signup', 'link', 'reset') then raise exception 'Demande inconnue.'; end if;
  if p_purpose = 'reset' and not exists (select 1 from public.account_phones where phone = v_phone) then
    raise exception 'Aucun compte avec ce numéro.';
  end if;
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

-- Création d'un compte téléphone : code validé (obligatoire quand le SMS est activé)
create or replace function public.guard_tel_signup() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare v_phone text := public.tel_of_email(new.email); v_ok boolean;
begin
  if v_phone is null then return new; end if;
  if coalesce(current_setting('yak.trusted', true), '') = '1' then return new; end if;
  v_ok := exists (select 1 from public.sms_codes where phone = v_phone and purpose = 'signup'
                   and verified_at > now() - interval '30 minutes');
  if not v_ok and public.sms_required() then raise exception 'Validez d''abord le code reçu par SMS.'; end if;
  if v_ok then
    new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb) || '{"phone_verified": true}'::jsonb;
    delete from public.sms_codes where phone = v_phone and purpose = 'signup';
  end if;
  return new;
end $$;

create or replace function public.track_tel_account() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare v_phone text := public.tel_of_email(new.email);
begin
  if v_phone is null then return new; end if;
  insert into public.account_phones (user_id, phone, verified)
  values (new.id, v_phone, coalesce((new.raw_app_meta_data ->> 'phone_verified')::boolean, false))
  on conflict (user_id) do update set phone = excluded.phone, updated_at = now();
  return new;
end $$;
drop trigger if exists track_tel_account on auth.users;
create trigger track_tel_account after insert on auth.users for each row execute function public.track_tel_account();

-- Mon numéro : pour l'écran « Ajoutez / validez votre numéro » et les Réglages
create or replace function public.my_phone() returns jsonb
language sql stable security definer set search_path = public, auth as $$
  select jsonb_build_object(
    'phone', ap.phone, 'verified', coalesce(ap.verified, false), 'sms_required', public.sms_required(),
    'company', (select company from public.shops where user_id = public.account_shop(auth.uid())),
    'owner', exists (select 1 from public.shops where user_id = auth.uid()) and not exists (select 1 from public.staff where user_id = auth.uid()))
  from (select 1) d left join public.account_phones ap on ap.user_id = auth.uid()
$$;
revoke all on function public.my_phone() from public, anon;
grant execute on function public.my_phone() to authenticated;

-- Ajouter ou changer son numéro (et confirmer le nom de l'entreprise)
drop function if exists public.link_my_phone(text, text);
create or replace function public.link_my_phone(p_phone text, p_code text default null, p_company text default null)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare v_phone text := public.tel_check(p_phone); v_uid uuid := auth.uid(); v_old text; v_new text;
        v_verified boolean := false; v_company text := trim(coalesce(p_company, ''));
begin
  if v_uid is null then raise exception 'Connectez-vous d''abord.'; end if;
  if nullif(trim(coalesce(p_code, '')), '') is not null then
    if not public.use_sms_code(v_phone, 'link', p_code, v_uid) then return jsonb_build_object('error', 'Code incorrect.'); end if;
    v_verified := true;
  elsif public.sms_required() then
    return jsonb_build_object('error', 'Saisissez le code reçu.');
  end if;
  -- le chef d'entreprise confirme ou corrige le nom de son entreprise
  if v_company <> '' and length(v_company) <= 80
     and exists (select 1 from public.shops where user_id = v_uid) and not exists (select 1 from public.staff where user_id = v_uid) then
    update public.shops set company = v_company, updated_at = now() where user_id = v_uid and coalesce(company, '') <> v_company;
  end if;
  select email into v_old from auth.users where id = v_uid;
  v_new := public.tel_email_for(v_phone, v_uid);
  if lower(v_old) <> v_new then
    update auth.users
       set email = v_new, email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now(),
           raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
             || jsonb_build_object('phone', v_phone)
             || case when public.tel_of_email(v_old) is not null then '{}'::jsonb else jsonb_build_object('contact_email', v_old) end
     where id = v_uid;
    update auth.identities set identity_data = identity_data || jsonb_build_object('email', v_new), updated_at = now()
     where user_id = v_uid and provider = 'email';
    update public.admins set email = v_new where email = lower(v_old);
  end if;
  insert into public.account_phones (user_id, phone, verified) values (v_uid, v_phone, v_verified)
  on conflict (user_id) do update
    set verified = case when account_phones.phone = excluded.phone then account_phones.verified or excluded.verified else excluded.verified end,
        phone = excluded.phone, updated_at = now();
  update public.staff set login = v_phone where user_id = v_uid;
  return jsonb_build_object('phone', v_phone, 'verified', v_verified);
end $$;
revoke all on function public.link_my_phone(text, text, text) from public, anon;
grant execute on function public.link_my_phone(text, text, text) to authenticated;

-- Mot de passe oublié : entreprise + numéro + code
drop function if exists public.reset_password_sms(text, text, text);
create or replace function public.reset_password_sms(p_company text, p_phone text, p_code text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_phone text := public.tel_check(p_phone); n integer;
begin
  if length(coalesce(p_password, '')) < 8 or p_password !~ '[0-9]' or p_password !~ '[A-Za-z]' then
    raise exception 'Au moins 8 caractères, avec des lettres et des chiffres.';
  end if;
  if not exists (select 1 from public.login_lookup(p_company, v_phone)) then
    raise exception 'Aucun compte avec ce numéro dans cette entreprise.';
  end if;
  if not public.use_sms_code(v_phone, 'reset', p_code) then return jsonb_build_object('error', 'Code incorrect.'); end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'must_change'
   where lower(email) in (select lower(l.email) from public.login_lookup(p_company, v_phone) l);
  get diagnostics n = row_count;
  update public.account_phones set verified = true
   where user_id in (select u.id from auth.users u where lower(u.email) in (select lower(l.email) from public.login_lookup(p_company, v_phone) l));
  return jsonb_build_object('ok', true, 'n', n);
end $$;
revoke all on function public.reset_password_sms(text, text, text, text) from public;
grant execute on function public.reset_password_sms(text, text, text, text) to anon, authenticated;

-- Le chef crée un collaborateur : le numéro peut déjà servir ailleurs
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
  if exists (select 1 from public.staff st join public.account_phones ap on ap.user_id = st.user_id
              where st.shop_id = auth.uid() and st.removed_at is null and ap.phone = v_phone) then
    raise exception 'Un collaborateur de votre entreprise a déjà ce numéro.';
  end if;
  if exists (select 1 from public.staff where shop_id = auth.uid() and lower(name) = lower(v_name) and user_id is not null and removed_at is null) then
    raise exception 'Un collaborateur porte déjà ce nom : ajoutez une initiale.';
  end if;
  v_email := public.tel_email_for(v_phone, v_uid);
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

notify pgrst, 'reload schema';
select 'V47 installée : entreprise + numéro, numéro partagé entre comptes, validation par code' as resultat;
