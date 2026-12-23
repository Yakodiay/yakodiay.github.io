-- =====================================================================
-- Yaltris V51 : supprimer des clients et des ventes (une, plusieurs ou toutes)
-- Par le chef d'entreprise (appui long) et par l'administrateur (Pro Max), pour une boutique.
-- Tout part dans la corbeille 30 jours. Une vente supprimée rend son stock ; restaurée, elle le reprend.
-- =====================================================================

-- Clients ----------------------------------------------------------------
create or replace function public._delete_customers(p_shop uuid, p_ids uuid[], p_all boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.customers
   where shop_id = p_shop and (coalesce(p_all, false) or id = any(coalesce(p_ids, '{}')));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public._delete_customers(uuid, uuid[], boolean) from public, anon, authenticated;

create or replace function public.delete_customers(p_ids uuid[], p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut supprimer des clients.'; end if;
  return public._delete_customers(auth.uid(), p_ids, p_all);
end $$;
revoke all on function public.delete_customers(uuid[], boolean) from public, anon;
grant execute on function public.delete_customers(uuid[], boolean) to authenticated;

create or replace function public.admin_delete_customers(p_shop uuid, p_ids uuid[], p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return public._delete_customers(p_shop, p_ids, p_all);
end $$;
revoke all on function public.admin_delete_customers(uuid, uuid[], boolean) from public, anon;
grant execute on function public.admin_delete_customers(uuid, uuid[], boolean) to authenticated;

-- Ventes -----------------------------------------------------------------
create or replace function public._delete_sales(p_shop uuid, p_ids uuid[], p_all boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare v_sale public.sales; v_item public.sale_items; v_list jsonb := '[]'::jsonb; n integer := 0; v_label text;
begin
  perform public.lock_shop(p_shop);
  for v_sale in select * from public.sales
                 where shop_id = p_shop and (coalesce(p_all, false) or id = any(coalesce(p_ids, '{}')))
                 order by number for update loop
    -- le stock de la vente revient (comme une annulation)
    if v_sale.status <> 'cancelled' then
      for v_item in select * from public.sale_items where sale_id = v_sale.id and qty > cancelled_qty loop
        perform public.give_back_stock(p_shop, v_item.product_id, v_sale.staff_id, v_item.qty - v_item.cancelled_qty);
        if v_item.product_id is not null then
          insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
          values (p_shop, v_item.product_id, v_item.name, 'annulation', v_item.qty - v_item.cancelled_qty,
                  'Reçu n°' || v_sale.number || ' supprimé', v_sale.staff_id);
        end if;
      end loop;
    end if;
    v_list := v_list || jsonb_build_array(jsonb_build_object(
      'row', to_jsonb(v_sale),
      'items', coalesce((select jsonb_agg(to_jsonb(i)) from public.sale_items i where i.sale_id = v_sale.id), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(to_jsonb(p)) from public.payments p where p.sale_id = v_sale.id), '[]'::jsonb)));
    delete from public.payments where sale_id = v_sale.id;
    delete from public.sales where id = v_sale.id;
    n := n + 1;
  end loop;
  if n = 0 then return 0; end if;
  if n = 1 then
    v_label := 'Vente n°' || (v_list -> 0 -> 'row' ->> 'number') || ' · ' || coalesce(v_list -> 0 -> 'row' ->> 'customer_name', '');
  else
    v_label := n || ' ventes' || case when coalesce(p_all, false) then ' (toutes les ventes)' else '' end;
  end if;
  insert into public.trash (shop_id, kind, ref, label, data)
  values (p_shop, 'sales', case when n = 1 then (v_list -> 0 -> 'row' ->> 'id')::uuid end, left(v_label, 120),
          jsonb_build_object('sales', v_list));
  return n;
end $$;
revoke all on function public._delete_sales(uuid, uuid[], boolean) from public, anon, authenticated;

create or replace function public.delete_sales(p_ids uuid[], p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Seul le chef d''entreprise peut supprimer des ventes.'; end if;
  return public._delete_sales(auth.uid(), p_ids, p_all);
end $$;
revoke all on function public.delete_sales(uuid[], boolean) from public, anon;
grant execute on function public.delete_sales(uuid[], boolean) to authenticated;

create or replace function public.admin_delete_sales(p_shop uuid, p_ids uuid[], p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return public._delete_sales(p_shop, p_ids, p_all);
end $$;
revoke all on function public.admin_delete_sales(uuid, uuid[], boolean) from public, anon;
grant execute on function public.admin_delete_sales(uuid, uuid[], boolean) to authenticated;

-- Pro Max : clients et ventes d'une boutique (sans aucun montant)
create or replace function public.admin_shop_customers(p_shop uuid)
returns table(id uuid, name text, phone text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query select c.id, c.name, coalesce(c.phone, ''), c.created_at from public.customers c
   where c.shop_id = p_shop order by lower(c.name) limit 2000;
end $$;
revoke all on function public.admin_shop_customers(uuid) from public, anon;
grant execute on function public.admin_shop_customers(uuid) to authenticated;

create or replace function public.admin_shop_sales(p_shop uuid)
returns table(id uuid, number integer, customer_name text, created_at timestamptz, status text, items bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query select s.id, s.number, s.customer_name, s.created_at, s.status,
         (select coalesce(sum(i.qty), 0) from public.sale_items i where i.sale_id = s.id)::bigint
    from public.sales s where s.shop_id = p_shop order by s.created_at desc limit 2000;
end $$;
revoke all on function public.admin_shop_sales(uuid) from public, anon;
grant execute on function public.admin_shop_sales(uuid) to authenticated;

-- Restaurer : on ajoute les ventes à la restauration de la corbeille
create or replace function public._restore_sales(t public.trash)
returns void language plpgsql security definer set search_path = public as $$
declare e jsonb; v_row jsonb; v_num integer; it jsonb; v_left integer; v_seller integer; v_take integer;
begin
  perform public.lock_shop(t.shop_id);
  for e in select * from jsonb_array_elements(coalesce(t.data -> 'sales', '[]'::jsonb)) loop
    v_row := e -> 'row';
    if exists (select 1 from public.sales where id = (v_row ->> 'id')::uuid) then continue; end if;
    v_num := (v_row ->> 'number')::integer;
    if exists (select 1 from public.sales where shop_id = t.shop_id and number = v_num) then
      select coalesce(max(number), 0) + 1 into v_num from public.sales where shop_id = t.shop_id;
      v_row := v_row || jsonb_build_object('number', v_num);
    end if;
    if (v_row ->> 'customer_id') is not null and not exists (select 1 from public.customers where id = (v_row ->> 'customer_id')::uuid) then
      v_row := v_row || '{"customer_id": null}'::jsonb;
    end if;
    insert into public.sales select * from jsonb_populate_record(null::public.sales, v_row);
    insert into public.sale_items overriding system value select * from jsonb_populate_recordset(null::public.sale_items, coalesce(e -> 'items', '[]'::jsonb));
    insert into public.payments
    select * from jsonb_populate_recordset(null::public.payments,
      (select coalesce(jsonb_agg(case when (p ->> 'customer_id') is not null
                                       and not exists (select 1 from public.customers c where c.id = (p ->> 'customer_id')::uuid)
                                      then p || '{"customer_id": null}'::jsonb else p end), '[]'::jsonb)
         from jsonb_array_elements(coalesce(e -> 'payments', '[]'::jsonb)) p))
    on conflict do nothing;
    -- la vente reprend son stock (vendeur d'abord, puis chef)
    if (v_row ->> 'status') <> 'cancelled' then
      for it in select * from jsonb_array_elements(coalesce(e -> 'items', '[]'::jsonb)) loop
        v_left := (it ->> 'qty')::integer - coalesce((it ->> 'cancelled_qty')::integer, 0);
        if v_left <= 0 or (it ->> 'product_id') is null then continue; end if;
        if not exists (select 1 from public.products where id = (it ->> 'product_id')::uuid and stock is not null) then continue; end if;
        if (v_row ->> 'staff_id') is not null then
          select qty into v_seller from public.seller_stock
           where product_id = (it ->> 'product_id')::uuid and staff_id = (v_row ->> 'staff_id')::uuid;
          v_take := least(coalesce(v_seller, 0), v_left);
          if v_take > 0 then
            update public.seller_stock set qty = qty - v_take, updated_at = now()
             where product_id = (it ->> 'product_id')::uuid and staff_id = (v_row ->> 'staff_id')::uuid;
            v_left := v_left - v_take;
          end if;
        end if;
        if v_left > 0 then
          update public.products set stock = greatest(stock - v_left, 0), updated_at = now() where id = (it ->> 'product_id')::uuid;
        end if;
        insert into public.stock_moves (shop_id, product_id, product_name, type, qty, ref, staff_id)
        values (t.shop_id, (it ->> 'product_id')::uuid, it ->> 'name', 'vente',
                -((it ->> 'qty')::integer - coalesce((it ->> 'cancelled_qty')::integer, 0)),
                'Reçu n°' || v_num || ' restauré', (v_row ->> 'staff_id')::uuid);
      end loop;
    end if;
  end loop;
end $$;
revoke all on function public._restore_sales(public.trash) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.restore_trash(p_id bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare t public.trash; v_row jsonb;
begin
  select * into t from public.trash where id = p_id for update;
  if not found then raise exception 'Cet élément n''est plus dans la corbeille.'; end if;
  if t.scope = 'admin' or public.is_admin() then
    if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  elsif t.shop_id is distinct from public.my_shop()
     or (public.my_staff() is not null and (t.deleted_by is distinct from auth.uid() or t.kind not in ('customers', 'prospects'))) then
    raise exception 'Vous ne pouvez pas restaurer cet élément.';
  end if;
  v_row := t.data->'row';
  if t.kind = 'customers' then
    insert into public.customers select * from jsonb_populate_record(null::public.customers, v_row) on conflict do nothing;
    update public.sales set customer_id = t.ref
     where customer_id is null and id in (select (jsonb_array_elements_text(coalesce(t.data->'sales', '[]'::jsonb)))::uuid);
    update public.payments set customer_id = t.ref
     where customer_id is null and id::text in (select jsonb_array_elements_text(coalesce(t.data->'payments', '[]'::jsonb)));
  elsif t.kind = 'sales' then
    perform public._restore_sales(t);
  elsif t.kind = 'prospects' then
    insert into public.prospects select * from jsonb_populate_record(null::public.prospects, v_row) on conflict do nothing;
  elsif t.kind = 'admin_leads' then
    insert into public.admin_leads select * from jsonb_populate_record(null::public.admin_leads, v_row) on conflict do nothing;
  elsif t.kind = 'group_templates' then
    insert into public.group_templates select * from jsonb_populate_record(null::public.group_templates, v_row) on conflict do nothing;
  elsif t.kind = 'admin_notes' then
    insert into public.admin_notes overriding system value select * from jsonb_populate_record(null::public.admin_notes, v_row) on conflict do nothing;
  elsif t.kind = 'products' then
    delete from public.trash where id = t.id;
    update public.products set archived = false, updated_at = now() where id = t.ref;
    return t.label;
  elsif t.kind = 'staff' then
    update public.staff set removed_at = null, active = coalesce((t.data->>'was_active')::boolean, true) where id = t.ref;
    if (t.data->>'user_id') is not null then update auth.users set banned_until = null where id = (t.data->>'user_id')::uuid; end if;
  elsif t.kind = 'shop' then
    update public.shops set deleted_at = null where user_id = t.ref;
    update auth.users set banned_until = null where id in (select (jsonb_array_elements_text(coalesce(t.data->'users', '[]'::jsonb)))::uuid);
  end if;
  delete from public.trash where id = t.id;
  return t.label;
end $function$;

-- Pro Max : corbeille d'une boutique (pour restaurer ce que l'administrateur a supprimé)
create or replace function public.admin_shop_trash(p_shop uuid)
returns table(id bigint, kind text, label text, deleted_at timestamptz, restore_until timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur.'; end if;
  return query select t.id, t.kind, t.label, t.deleted_at, t.restore_until from public.trash t
   where t.scope = 'shop' and t.shop_id = p_shop and t.kind in ('customers', 'sales')
   order by t.deleted_at desc limit 300;
end $$;
revoke all on function public.admin_shop_trash(uuid) from public, anon;
grant execute on function public.admin_shop_trash(uuid) to authenticated;

notify pgrst, 'reload schema';
select 'V51 installée : suppression de clients et de ventes (corbeille 30 jours)' as resultat;
