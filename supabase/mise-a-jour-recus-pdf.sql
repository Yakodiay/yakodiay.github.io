-- Yaltris : reçus PDF envoyés directement sur le WhatsApp du client
-- Crée l'espace « recus » où l'appli range le PDF de chaque reçu.
-- Chaque boutique (chef et vendeurs) ne peut déposer des reçus que dans son propre dossier.
-- Le lien d'un reçu est impossible à deviner : seul le client qui le reçoit peut l'ouvrir.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recus', 'recus', true, 1048576, array['application/pdf'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['application/pdf'];

drop policy if exists "Recus : lire les siens" on storage.objects;
create policy "Recus : lire les siens" on storage.objects for select to authenticated
  using (bucket_id = 'recus' and (storage.foldername(name))[1] = (select public.my_shop())::text);

drop policy if exists "Recus : deposer" on storage.objects;
create policy "Recus : deposer" on storage.objects for insert to authenticated
  with check (bucket_id = 'recus' and (storage.foldername(name))[1] = (select public.my_shop())::text);

drop policy if exists "Recus : remplacer" on storage.objects;
create policy "Recus : remplacer" on storage.objects for update to authenticated
  using (bucket_id = 'recus' and (storage.foldername(name))[1] = (select public.my_shop())::text)
  with check (bucket_id = 'recus' and (storage.foldername(name))[1] = (select public.my_shop())::text);

select 'Espace des reçus PDF prêt' as resultat;
