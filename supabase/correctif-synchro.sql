-- Correctif Yaltris : « Erreur de synchronisation »
-- La table des collaborateurs (staff) avait des droits de lecture limités à certaines colonnes ;
-- les nouvelles colonnes (identifiant, compte) n'étaient pas lisibles, donc l'appli échouait au démarrage.
-- Les anciens codes PIN ne servent plus : on les efface, puis on autorise la lecture de la table.
-- Chaque boutique ne voit toujours que ses propres collaborateurs (règles de sécurité inchangées).
update public.staff set pin_hash = '' where pin_hash is distinct from '';
grant select on public.staff to authenticated;
notify pgrst, 'reload schema';
select 'Correctif appliqué : rouvrez l''application.' as resultat;
