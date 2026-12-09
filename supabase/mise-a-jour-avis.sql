-- =====================================================================
-- Yaltris by Madeyla : discussion directe avec les adhérents
-- Chaque boutique peut écrire à Madeyla (avis, idées, problèmes) et noter
-- l'application ; l'administrateur répond depuis l'espace Admin.
-- À exécuter une fois dans Supabase > SQL Editor, APRÈS mise-a-jour-equipe.sql (sans risque si relancé)
-- =====================================================================
create table if not exists public.feedback_messages (
  id bigint generated always as identity primary key,
  shop_id uuid not null references auth.users(id) on delete cascade,
  sender text not null check (sender in ('shop', 'admin')),
  author text not null default '',
  body text not null check (length(body) between 1 and 2000),
  rating smallint check (rating between 1 and 5),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists feedback_shop_idx on public.feedback_messages (shop_id, created_at);
alter table public.feedback_messages enable row level security;
drop policy if exists "Ma discussion" on public.feedback_messages;
create policy "Ma discussion" on public.feedback_messages for select
  using (shop_id = (select public.my_shop()));
revoke insert, update, delete on public.feedback_messages from anon, authenticated;
grant select on public.feedback_messages to authenticated;

-- La boutique écrit à Madeyla
create or replace function public.send_feedback(p_body text, p_rating smallint default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_shop uuid;
  v_author text;
  v_body text := trim(coalesce(p_body, ''));
begin
  if v_uid is null then raise exception 'Non connecté'; end if;
  select st.shop_id, st.name into v_shop, v_author from public.staff st where st.user_id = v_uid and st.active limit 1;
  if v_shop is null then
    v_shop := v_uid;
    select company into v_author from public.shops where user_id = v_uid;
  end if;
  if v_body = '' and p_rating is null then raise exception 'Écrivez un message.'; end if;
  if length(v_body) > 2000 then raise exception 'Message trop long (2000 caractères maximum).'; end if;
  if p_rating is not null and (p_rating < 1 or p_rating > 5) then raise exception 'Note invalide.'; end if;
  if (select count(*) from public.feedback_messages where shop_id = v_shop and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Trop de messages en peu de temps. Réessayez plus tard.';
  end if;
  insert into public.feedback_messages (shop_id, sender, author, body, rating)
  values (v_shop, 'shop', coalesce(v_author, ''), case when v_body = '' then 'Note : ' || p_rating || '/5' else v_body end, p_rating);
end $$;
revoke execute on function public.send_feedback(text, smallint) from public, anon;
grant execute on function public.send_feedback(text, smallint) to authenticated;

-- La boutique a lu les réponses de Madeyla
create or replace function public.feedback_mark_read() returns void
language sql security definer set search_path = public as $$
  update public.feedback_messages set read_at = now()
   where shop_id = public.my_shop() and sender = 'admin' and read_at is null;
$$;
grant execute on function public.feedback_mark_read() to authenticated;

-- Admin : liste des discussions
create or replace function public.admin_feedback_threads()
returns table(shop_id uuid, shop_name text, shop_email text, last_body text, last_sender text, last_at timestamptz,
              unread bigint, avg_rating numeric, nb bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query
  select f.shop_id, coalesce(s.company, ''), u.email::text,
    (select body from public.feedback_messages x where x.shop_id = f.shop_id order by x.created_at desc limit 1),
    (select sender from public.feedback_messages x where x.shop_id = f.shop_id order by x.created_at desc limit 1),
    max(f.created_at),
    count(*) filter (where f.sender = 'shop' and f.read_at is null),
    round(avg(f.rating), 1),
    count(*)
  from public.feedback_messages f
  left join public.shops s on s.user_id = f.shop_id
  left join auth.users u on u.id = f.shop_id
  group by f.shop_id, s.company, u.email
  order by max(f.created_at) desc;
end $$;
revoke execute on function public.admin_feedback_threads() from public, anon;
grant execute on function public.admin_feedback_threads() to authenticated;

-- Admin : une discussion (marque les messages de la boutique comme lus)
create or replace function public.admin_feedback_thread(p_shop uuid)
returns setof public.feedback_messages
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  update public.feedback_messages set read_at = now() where shop_id = p_shop and sender = 'shop' and read_at is null;
  return query select * from public.feedback_messages where shop_id = p_shop order by created_at;
end $$;
revoke execute on function public.admin_feedback_thread(uuid) from public, anon;
grant execute on function public.admin_feedback_thread(uuid) to authenticated;

-- Admin : répondre
create or replace function public.admin_feedback_reply(p_shop uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Écrivez un message.'; end if;
  insert into public.feedback_messages (shop_id, sender, author, body) values (p_shop, 'admin', 'Madeyla', left(trim(p_body), 2000));
end $$;
revoke execute on function public.admin_feedback_reply(uuid, text) from public, anon;
grant execute on function public.admin_feedback_reply(uuid, text) to authenticated;

notify pgrst, 'reload schema';
