-- Durée d'abonnement au choix : 1, 3, 6 ou 12 mois (paiement Wave signalé par la boutique)
alter table public.payment_claims add column if not exists months integer not null default 1;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'payment_claims_months_chk') then
    alter table public.payment_claims add constraint payment_claims_months_chk check (months in (1, 3, 6, 12));
  end if;
end $$;

create or replace function public.claim_payment_months(p_plan text, p_amount integer, p_promo text default '', p_months integer default 1)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_shop uuid := auth.uid(); v_name text;
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise paie l''abonnement.'; end if;
  if p_plan not in ('pro', 'premium') or coalesce(p_amount, 0) <= 0 or p_amount > 1000000 then raise exception 'Paiement invalide.'; end if;
  if coalesce(p_months, 0) not in (1, 3, 6, 12) then raise exception 'Durée invalide.'; end if;
  if (select count(*) from public.payment_claims where shop_id = v_shop and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Paiement déjà signalé. Nous le vérifions.';
  end if;
  insert into public.payment_claims (shop_id, plan, amount, promo, months) values (v_shop, p_plan, p_amount, left(coalesce(p_promo, ''), 30), p_months);
  select coalesce(nullif(trim(owner_name), ''), nullif(trim(company), ''), 'Boutique') into v_name from public.shops where user_id = v_shop;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  values (v_shop, 'shop', coalesce(v_name, 'Boutique'),
          'Paiement Wave signalé : abonnement ' || initcap(p_plan) || ' ' || p_months || ' mois, ' || p_amount || ' F'
          || case when coalesce(p_promo, '') <> '' then ' (code ' || upper(p_promo) || ')' else '' end
          || '. Merci de vérifier et d''activer.', 'chat');
end $function$;
revoke all on function public.claim_payment_months(text, integer, text, integer) from public, anon;
grant execute on function public.claim_payment_months(text, integer, text, integer) to authenticated;

create or replace function public.admin_payment_claims_v2()
returns table(id bigint, shop_id uuid, shop_name text, plan text, amount integer, promo text, months integer, created_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select c.id, c.shop_id, coalesce(s.company, ''), c.plan, c.amount, c.promo, c.months, c.created_at
    from public.payment_claims c left join public.shops s on s.user_id = c.shop_id
   where c.status = 'pending' and s.deleted_at is null
   order by c.created_at;
end $function$;
revoke all on function public.admin_payment_claims_v2() from public, anon;
grant execute on function public.admin_payment_claims_v2() to authenticated;

create or replace function public.admin_resolve_claim(p_id bigint, p_activate boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare c public.payment_claims; r jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  select * into c from public.payment_claims where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Paiement déjà traité.'; end if;
  if p_activate then
    r := public.admin_set_plan(c.shop_id, c.plan, coalesce(c.months, 1));
    insert into public.feedback_messages (shop_id, sender, author, body, kind)
    values (c.shop_id, 'admin', 'Yaltris', 'Paiement reçu, merci ! Votre abonnement ' || initcap(c.plan) || ' est actif jusqu''au '
            || to_char((r ->> 'plan_until')::date, 'DD/MM/YYYY') || '.', 'chat');
  end if;
  update public.payment_claims set status = case when p_activate then 'done' else 'ignored' end, done_at = now() where id = c.id;
  return r;
end $function$;
