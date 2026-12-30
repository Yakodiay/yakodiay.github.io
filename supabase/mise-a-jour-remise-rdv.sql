-- Remise accordée à la cliente sur un rendez-vous (FCFA)
alter table public.appointments add column if not exists discount integer not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'appointments_discount_chk') then
    alter table public.appointments add constraint appointments_discount_chk check (discount >= 0 and discount <= 100000000);
  end if;
end $$;
