-- Rappels des rendez-vous la veille : option par boutique, notification chaque soir à 18h (heure de Dakar = UTC)
alter table public.shops add column if not exists auto_reminders boolean not null default false;
alter table public.appointments add column if not exists reminded_at timestamptz;

create or replace function public.send_rdv_reminders()
returns integer language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare r record; v_n integer := 0; v_tomorrow date := (now() at time zone 'Africa/Dakar')::date + 1;
begin
  for r in
    select a.shop_id, count(*) as n,
           string_agg(a.customer_name || ' ' || to_char(a.starts_at at time zone 'Africa/Dakar', 'HH24:MI'), ', ' order by a.starts_at) as who
      from public.appointments a
      join public.shops s on s.user_id = a.shop_id
     where s.auto_reminders and s.deleted_at is null
       and a.status = 'prevu' and coalesce(trim(a.customer_phone), '') <> '' and a.reminded_at is null
       and (a.starts_at at time zone 'Africa/Dakar')::date = v_tomorrow
       and exists (select 1 from public.push_subscriptions p where p.shop_id = a.shop_id)
     group by a.shop_id
  loop
    begin
      perform net.http_post(
        url := 'https://dtzzimzymgkycadbhisl.supabase.co/functions/v1/push-send',
        body := jsonb_build_object('shop_id', r.shop_id,
          'title', case when r.n = 1 then '1 rappel à envoyer pour demain' else r.n || ' rappels à envoyer pour demain' end,
          'body', left(r.who, 120) || '. Touchez pour envoyer les rappels WhatsApp.', 'tab', 'agenda'),
        headers := jsonb_build_object('Content-Type', 'application/json',
          'x-yak-secret', (select value #>> '{}' from public.app_config where key = 'push_secret')));
      v_n := v_n + 1;
    exception when others then null; -- une boutique en erreur ne bloque pas les autres
    end;
  end loop;
  return v_n;
end $function$;
revoke all on function public.send_rdv_reminders() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.schedule('rappels-rdv-veille', '0 18 * * *', 'select public.send_rdv_reminders()');
