-- =====================================================================
-- Yaltris : chat instantané avec Yaltris (séparé des avis)
-- Les messages ont un type : 'chat' (aide en direct) ou 'avis' (ressenti + note).
-- À exécuter APRÈS mise-a-jour-avis.sql (sans risque si relancé)
-- =====================================================================
alter table public.feedback_messages add column if not exists kind text not null default 'avis';
do $$ begin
  alter table public.feedback_messages add constraint feedback_kind_check check (kind in ('avis', 'chat'));
exception when duplicate_object then null; end $$;
create index if not exists feedback_kind_idx on public.feedback_messages (shop_id, kind, created_at);
update public.feedback_messages set author = 'Yaltris' where sender = 'admin' and author = 'Madeyla';

drop function if exists public.send_feedback(text, smallint);
create or replace function public.send_feedback(p_body text, p_rating smallint default null, p_kind text default 'avis')
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_shop uuid;
  v_author text;
  v_body text := trim(coalesce(p_body, ''));
  v_kind text := coalesce(p_kind, 'avis');
begin
  if v_uid is null then raise exception 'Non connecté'; end if;
  if v_kind not in ('avis', 'chat') then raise exception 'Type inconnu.'; end if;
  select st.shop_id, st.name into v_shop, v_author from public.staff st where st.user_id = v_uid and st.active limit 1;
  if v_shop is null then
    v_shop := v_uid;
    select company into v_author from public.shops where user_id = v_uid;
  end if;
  if v_kind = 'chat' and v_body = '' then raise exception 'Écrivez un message.'; end if;
  if v_body = '' and p_rating is null then raise exception 'Écrivez un message.'; end if;
  if length(v_body) > 2000 then raise exception 'Message trop long (2000 caractères maximum).'; end if;
  if p_rating is not null and (p_rating < 1 or p_rating > 5) then raise exception 'Note invalide.'; end if;
  if (select count(*) from public.feedback_messages where shop_id = v_shop and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Trop de messages en peu de temps. Réessayez plus tard.';
  end if;
  insert into public.feedback_messages (shop_id, sender, author, body, rating, kind)
  values (v_shop, 'shop', coalesce(v_author, ''), case when v_body = '' then 'Note : ' || p_rating || '/5' else v_body end,
          case when v_kind = 'avis' then p_rating end, v_kind);
end $$;
revoke execute on function public.send_feedback(text, smallint, text) from public, anon;
grant execute on function public.send_feedback(text, smallint, text) to authenticated;

drop function if exists public.feedback_mark_read();
create or replace function public.feedback_mark_read(p_kind text default null) returns void
language sql security definer set search_path = public as $$
  update public.feedback_messages set read_at = now()
   where shop_id = public.my_shop() and sender = 'admin' and read_at is null and (p_kind is null or kind = p_kind);
$$;
grant execute on function public.feedback_mark_read(text) to authenticated;

drop function if exists public.admin_feedback_threads();
create or replace function public.admin_feedback_threads(p_kind text default 'avis')
returns table(shop_id uuid, shop_name text, shop_email text, last_body text, last_sender text, last_at timestamptz,
              unread bigint, avg_rating numeric, nb bigint)
language plpgsql stable security definer set search_path = public as $$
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
  where f.kind = p_kind
  group by f.shop_id, s.company, u.email
  order by max(f.created_at) desc;
end $$;
revoke execute on function public.admin_feedback_threads(text) from public, anon;
grant execute on function public.admin_feedback_threads(text) to authenticated;

drop function if exists public.admin_feedback_thread(uuid);
create or replace function public.admin_feedback_thread(p_shop uuid, p_kind text default 'avis')
returns setof public.feedback_messages
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  update public.feedback_messages set read_at = now() where shop_id = p_shop and kind = p_kind and sender = 'shop' and read_at is null;
  return query select * from public.feedback_messages where shop_id = p_shop and kind = p_kind order by created_at;
end $$;
revoke execute on function public.admin_feedback_thread(uuid, text) from public, anon;
grant execute on function public.admin_feedback_thread(uuid, text) to authenticated;

drop function if exists public.admin_feedback_reply(uuid, text);
create or replace function public.admin_feedback_reply(p_shop uuid, p_body text, p_kind text default 'avis')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Écrivez un message.'; end if;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  values (p_shop, 'admin', 'Yaltris', left(trim(p_body), 2000), case when p_kind = 'chat' then 'chat' else 'avis' end);
end $$;
revoke execute on function public.admin_feedback_reply(uuid, text, text) from public, anon;
grant execute on function public.admin_feedback_reply(uuid, text, text) to authenticated;

-- le tableau de bord compte les messages de chat non lus à part
notify pgrst, 'reload schema';
