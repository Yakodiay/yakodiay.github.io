-- =====================================================================
-- Yaltris V52 : notifications push (même appli fermée) pour les messages de l'équipe Yaltris
-- =====================================================================
create extension if not exists pg_net with schema extensions;

create table if not exists public.push_subscriptions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  shop_id    uuid not null,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_shop on public.push_subscriptions (shop_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, delete on public.push_subscriptions to service_role;
grant select on public.app_config to service_role;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_shop() is null then raise exception 'Non connecté'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Abonnement invalide.'; end if;
  insert into public.push_subscriptions (user_id, shop_id, endpoint, p256dh, auth)
  values (auth.uid(), public.my_shop(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, shop_id = excluded.shop_id,
    p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  -- au plus 10 appareils par personne
  delete from public.push_subscriptions where user_id = auth.uid() and id not in
    (select id from public.push_subscriptions where user_id = auth.uid() order by created_at desc limit 10);
end $$;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
$$;
revoke all on function public.remove_push_subscription(text) from public, anon;
grant execute on function public.remove_push_subscription(text) to authenticated;

-- secret partagé entre la base et la fonction d'envoi
insert into public.app_config (key, value)
values ('push_secret', to_jsonb(encode(extensions.gen_random_bytes(24), 'hex')))
on conflict (key) do nothing;

-- Quand l'équipe Yaltris écrit dans le chat d'une boutique : notification push
create or replace function public.push_on_admin_message() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.sender <> 'admin' then return new; end if;
  if not exists (select 1 from public.push_subscriptions where shop_id = new.shop_id) then return new; end if;
  perform net.http_post(
    url := 'https://dtzzimzymgkycadbhisl.supabase.co/functions/v1/push-send',
    body := jsonb_build_object('shop_id', new.shop_id, 'title', 'Yaltris vous a écrit',
                               'body', left(regexp_replace(new.body, '\s+', ' ', 'g'), 160), 'tab', 'messages'),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-yak-secret', (select value #>> '{}' from public.app_config where key = 'push_secret')));
  return new;
exception when others then
  return new; -- une notification ratée ne doit jamais bloquer le message
end $$;
drop trigger if exists push_on_admin_message on public.feedback_messages;
create trigger push_on_admin_message after insert on public.feedback_messages
  for each row execute function public.push_on_admin_message();

notify pgrst, 'reload schema';
select 'V52 installée : notifications push' as resultat;
