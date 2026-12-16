-- V42 : Pro Max — ajuster la fin d'une période d'essai ou d'un abonnement (au jour près)
create or replace function public.admin_set_until(p_shop uuid, p_until date)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  if p_until is null then raise exception 'Choisissez une date.'; end if;
  if p_until < current_date - 1 or p_until > current_date + interval '3 years' then raise exception 'Date invalide.'; end if;
  update public.shops set plan_until = p_until where user_id = p_shop;
  if not found then raise exception 'Boutique introuvable'; end if;
  return (select jsonb_build_object('plan', plan, 'plan_until', plan_until) from public.shops where user_id = p_shop);
end $function$;
revoke all on function public.admin_set_until(uuid, date) from public, anon;
grant execute on function public.admin_set_until(uuid, date) to authenticated;

select 'Ajustement des jours installé' as resultat;
