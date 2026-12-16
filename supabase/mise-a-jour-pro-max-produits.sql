-- V42 : Pro Max — modifier les produits d'une boutique à sa demande
-- (nom, prix, stock du chef d'entreprise, archiver), ajouter des produits ou importer une liste
create or replace function public.admin_save_product(p_shop uuid, p_id uuid, p_name text, p_price integer,
                                                     p_stock integer default null, p_set_stock boolean default true)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_prod public.products; v_name text := trim(coalesce(p_name, ''));
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  if not exists (select 1 from public.shops where user_id = p_shop) then raise exception 'Boutique introuvable.'; end if;
  if v_name = '' then raise exception 'Saisissez le nom du produit.'; end if;
  if length(v_name) > 120 then raise exception 'Nom trop long.'; end if;
  if p_price is null or p_price < 0 then raise exception 'Prix invalide.'; end if;
  if p_stock is not null and p_stock < 0 then raise exception 'Le stock ne peut pas être négatif.'; end if;
  perform public.lock_shop(p_shop);
  if p_id is null then
    insert into public.products (shop_id, name, price, stock) values (p_shop, v_name, p_price, p_stock) returning * into v_prod;
    if coalesce(p_stock, 0) > 0 then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (p_shop, v_prod.id, v_prod.name, 'initial', p_stock, 'Ajouté par Yaltris');
    end if;
  else
    select * into v_prod from public.products where id = p_id and shop_id = p_shop for update;
    if not found then raise exception 'Produit introuvable.'; end if;
    update public.products
       set name = v_name, price = p_price,
           stock = case when p_set_stock then p_stock else stock end,
           updated_at = now()
     where id = p_id;
    if p_set_stock and coalesce(p_stock, 0) <> coalesce(v_prod.stock, 0) then
      insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref)
      values (p_shop, p_id, v_name, 'correction', coalesce(p_stock, 0) - coalesce(v_prod.stock, 0), 'Corrigé par Yaltris');
    end if;
    select * into v_prod from public.products where id = p_id;
  end if;
  return jsonb_build_object('id', v_prod.id, 'name', v_prod.name, 'price', v_prod.price, 'stock', v_prod.stock,
                            'photo', v_prod.photo, 'archived', v_prod.archived);
end $function$;
revoke all on function public.admin_save_product(uuid, uuid, text, integer, integer, boolean) from public, anon;
grant execute on function public.admin_save_product(uuid, uuid, text, integer, integer, boolean) to authenticated;

create or replace function public.admin_archive_product(p_shop uuid, p_id uuid, p_archived boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  update public.products set archived = coalesce(p_archived, true), updated_at = now() where id = p_id and shop_id = p_shop;
  if not found then raise exception 'Produit introuvable.'; end if;
end $function$;
revoke all on function public.admin_archive_product(uuid, uuid, boolean) from public, anon;
grant execute on function public.admin_archive_product(uuid, uuid, boolean) to authenticated;

select 'Modification des produits par Pro Max installée' as resultat;
