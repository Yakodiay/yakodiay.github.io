-- Yaltris : connexion collaborateur plus tolérante sur le nom de l'entreprise
-- * accents, majuscules, espaces et ponctuation ignorés (« Végéta by Nanou » = « vegeta by nanou »)
-- * un morceau du nom suffit s'il ne correspond qu'à une seule entreprise (« Vegeta » → Vegeta by Nanou)
-- * suggestions pendant la saisie (3 lettres minimum, 5 résultats maximum)
create or replace function public.norm_shop_name(t text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(
           translate(lower(coalesce(t, '')),
                     'àâäáãåāçćčéèêëēęíìîïīñńóòôöõøōúùûüūýÿž',
                     'aaaaaaaccceeeeeeiiiiinnoooooooouuuuuyyz'),
           '[^a-z0-9]+', '', 'g')
$$;

create or replace function public.find_shop(p_ident text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v text := public.norm_shop_name(p_ident); n int; r uuid;
begin
  if v = '' then raise exception 'Saisissez le nom de l''entreprise.'; end if;
  -- le code de la boutique marche toujours
  select user_id into r from public.shops where code = upper(trim(p_ident));
  if r is not null then return r; end if;
  -- nom exact (sans accents, espaces ni majuscules)
  select count(*), min(user_id::text)::uuid into n, r from public.shops where public.norm_shop_name(company) = v;
  if n = 1 then return r; end if;
  if n > 1 then raise exception 'Plusieurs entreprises portent ce nom : demandez à votre chef d''entreprise son code (Réglages > Équipe).'; end if;
  -- un morceau du nom, s'il est assez long et ne désigne qu'une entreprise
  if length(v) >= 4 then
    select count(*), min(user_id::text)::uuid into n, r from public.shops where public.norm_shop_name(company) like '%' || v || '%';
    if n = 1 then return r; end if;
    if n > 1 then raise exception 'Plusieurs entreprises correspondent : choisissez la bonne dans la liste, ou tapez le nom complet.'; end if;
  end if;
  raise exception 'Aucune entreprise ne porte ce nom. Vérifiez l''orthographe auprès de votre chef d''entreprise.';
end $$;

create or replace function public.search_shops(p_q text)
returns table (company text) language sql stable security definer set search_path = public as $$
  select s.company from public.shops s
   where length(public.norm_shop_name(p_q)) >= 3
     and public.norm_shop_name(s.company) like '%' || public.norm_shop_name(p_q) || '%'
   order by (public.norm_shop_name(s.company) like public.norm_shop_name(p_q) || '%') desc, s.company
   limit 5
$$;
revoke execute on function public.search_shops(text) from public;
grant execute on function public.search_shops(text) to anon, authenticated;

notify pgrst, 'reload schema';
select 'Recherche du nom d''entreprise améliorée' as resultat;
