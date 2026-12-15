-- V37 : Pro Max — message à tous les chefs d'entreprise (arrive dans le chat Yaltris de chaque boutique)
-- {boutique} = nom de l'entreprise, {nom} = nom du chef (ou de l'entreprise s'il n'est pas renseigné)
create or replace function public.admin_broadcast(p_body text, p_shops uuid[] default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_n integer;
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Écrivez un message.'; end if;
  insert into public.feedback_messages (shop_id, sender, author, body, kind)
  select s.user_id, 'admin', 'Yaltris',
         left(replace(replace(trim(p_body), '{boutique}', coalesce(nullif(trim(s.company), ''), 'votre boutique')),
                      '{nom}', coalesce(nullif(trim(s.owner_name), ''), nullif(trim(s.company), ''), '')), 2000),
         'chat'
    from public.shops s
   where not public.is_admin_shop(s.user_id)
     and (p_shops is null or s.user_id = any(p_shops));
  get diagnostics v_n = row_count;
  return v_n;
end $function$;
revoke all on function public.admin_broadcast(text, uuid[]) from public, anon;
grant execute on function public.admin_broadcast(text, uuid[]) to authenticated;

select 'Message à tous installé' as resultat;
