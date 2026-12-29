-- Mise à jour : Pro Max voit et modifie les prestations des boutiques (comme les produits)

-- la liste des articles d'une boutique indique maintenant le type (produit / prestation) et la durée
create or replace function public.admin_shop_products(p_shop uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price', p.price, 'stock', p.stock,
            'photo', p.photo, 'archived', p.archived, 'kind', p.kind, 'duration_min', p.duration_min) order by p.archived, p.name)
    from public.products p where p.shop_id = p_shop), '[]'::jsonb);
end $$;
revoke execute on function public.admin_shop_products(uuid) from public, anon;
grant execute on function public.admin_shop_products(uuid) to authenticated;

-- ajouter ou modifier une prestation (sans stock) ; en ajouter une active « Je vends aussi des prestations » pour la boutique
create or replace function public.admin_save_service(p_shop uuid, p_id uuid, p_name text, p_price integer, p_duration integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_prod public.products; v_name text := trim(coalesce(p_name, ''));
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if not exists (select 1 from public.shops where user_id = p_shop) then raise exception 'Boutique introuvable.'; end if;
  if v_name = '' then raise exception 'Saisissez le nom de la prestation.'; end if;
  if length(v_name) > 120 then raise exception 'Nom trop long.'; end if;
  if p_price is null or p_price < 0 then raise exception 'Prix invalide.'; end if;
  if p_duration is null or p_duration < 5 or p_duration > 1440 then raise exception 'Durée invalide.'; end if;
  perform public.lock_shop(p_shop);
  if p_id is null then
    insert into public.products (shop_id, name, price, stock, kind, duration_min)
    values (p_shop, v_name, p_price, null, 'service', p_duration) returning * into v_prod;
    update public.shops set sells_services = true where user_id = p_shop and not sells_services;
  else
    update public.products set name = v_name, price = p_price, duration_min = p_duration, updated_at = now()
     where id = p_id and shop_id = p_shop and kind = 'service'
     returning * into v_prod;
    if not found then raise exception 'Prestation introuvable.'; end if;
  end if;
  return jsonb_build_object('id', v_prod.id, 'name', v_prod.name, 'price', v_prod.price, 'kind', v_prod.kind,
                            'duration_min', v_prod.duration_min, 'archived', v_prod.archived);
end $$;
revoke all on function public.admin_save_service(uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.admin_save_service(uuid, uuid, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
