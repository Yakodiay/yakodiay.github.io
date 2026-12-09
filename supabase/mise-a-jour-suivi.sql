-- =====================================================================
-- Yaltris by Madeyla : tableau de suivi partagé entre les administrateurs
-- (ce qui marche, ce qui ne marche pas, ce qu'il reste à tester)
-- À exécuter une fois dans Supabase > SQL Editor (sans risque si relancé)
-- =====================================================================
create table if not exists public.admin_notes (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 1 and 200),
  status text not null default 'todo' check (status in ('ok', 'ko', 'todo')),
  note text not null default '' check (length(note) <= 2000),
  author text not null default '',
  updated_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.admin_notes enable row level security;
drop policy if exists "Admins seulement" on public.admin_notes;
create policy "Admins seulement" on public.admin_notes for all
  using ((select public.is_admin())) with check ((select public.is_admin()));
grant select, insert, update, delete on public.admin_notes to authenticated;

-- Qui a écrit / modifié : rempli automatiquement avec l'email de l'admin
create or replace function public.admin_notes_stamp() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare v text := coalesce((select email from auth.users where id = auth.uid()), '');
begin
  if tg_op = 'INSERT' then new.author := v; new.created_at := now(); end if;
  new.updated_by := v;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists admin_notes_stamp on public.admin_notes;
create trigger admin_notes_stamp before insert or update on public.admin_notes
  for each row execute function public.admin_notes_stamp();

-- Liste de départ : les essais de la phase test
insert into public.admin_notes (title, note)
select t, n from (values
  ('Vérifier l''installation (Admin)', 'Tout doit être vert'),
  ('Créer un produit avec photo', ''),
  ('Faire une vente et envoyer le reçu sur WhatsApp', ''),
  ('Vente à crédit puis encaissement dans la fiche client', ''),
  ('Remise pendant la vente / geste commercial après', ''),
  ('Demande d''accès collaborateur, validation, connexion', ''),
  ('Désactiver puis réactiver un collaborateur', ''),
  ('Note vocale et dictée (Android et iPhone)', ''),
  ('Vente sans internet puis retour du réseau', ''),
  ('Avis : message d''un adhérent et réponse', ''),
  ('Abonnement : essai, Pro, Premium, vitrine', '')
) as x(t, n)
where not exists (select 1 from public.admin_notes);

notify pgrst, 'reload schema';

-- Tableau de bord des créateurs : vue d'ensemble (aucun montant de vente des boutiques)
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  with shops_ as (
    select s.*, u.created_at as signed_up, u.last_sign_in_at
    from public.shops s join auth.users u on u.id = s.user_id
    where not exists (select 1 from public.staff st where st.user_id = s.user_id)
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
end $$;
revoke execute on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;
notify pgrst, 'reload schema';
