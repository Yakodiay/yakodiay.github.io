-- V38 : messages groupés
-- Proposés par Yaltris (Pro Max) dans group_templates ; chaque boutique choisit un message proposé
-- (shops.msg_group_tpl, mis à jour automatiquement) ou écrit le sien (shops.msg_group).
create table if not exists public.group_templates (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  body text not null check (length(body) between 1 and 2000),
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.group_templates enable row level security;
drop policy if exists "Messages groupés : lecture" on public.group_templates;
create policy "Messages groupés : lecture" on public.group_templates for select to authenticated using (true);
drop policy if exists "Messages groupés : Pro Max" on public.group_templates;
create policy "Messages groupés : Pro Max" on public.group_templates for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.group_templates to authenticated;
revoke all on public.group_templates from anon;

alter table public.shops add column if not exists msg_group text not null default '';
alter table public.shops add column if not exists msg_group_tpl uuid references public.group_templates(id) on delete set null;

insert into public.group_templates (title, body, sort)
select * from (values
  ('Remerciement', 'Bonjour {cliente} 😊 Toute l''équipe de {boutique} vous remercie pour votre fidélité ! Passez nous voir : de nouveaux articles vous attendent.', 1),
  ('Nouveautés', 'Bonjour {cliente} ! {boutique} vient de recevoir de nouveaux articles. Voulez-vous que je vous envoie des photos ?', 2),
  ('Fêtes de fin d''année', 'Bonjour {cliente} 🎉 {boutique} vous souhaite de belles fêtes de fin d''année ! Merci d''avoir été à nos côtés cette année.', 3)
) v(title, body, sort)
where not exists (select 1 from public.group_templates);

select 'Messages groupés installés' as resultat;
