-- M2.1: the versioned commission ratio + the Stripe reconciliation pointer.
-- "The rate for a booking" = the row with the greatest effective_from <= its paid date.
-- To change the rate, INSERT a row with a later effective_from; never edit an old one.
create table if not exists public.commission_rates (
  id             uuid primary key default gen_random_uuid(),
  effective_from date not null unique,
  platform_pct   numeric(5,4) not null check (platform_pct >= 0 and platform_pct < 1),
  note           text
);
insert into public.commission_rates (effective_from, platform_pct, note)
  values ('2026-01-01', 0.20, 'default 20% platform / 80% shop')
  on conflict (effective_from) do nothing;

alter table public.commission_rates enable row level security;
create policy "commission_rates_select_public" on public.commission_rates for select using (true);
create policy "commission_rates_write_admin" on public.commission_rates for all
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.commission_rates from anon, authenticated;
grant select on public.commission_rates to anon, authenticated;
grant insert, update, delete on public.commission_rates to authenticated;
grant all on public.commission_rates to service_role;

-- Stamped by the webhook. UNIQUE backs up the status guard against a concurrent double-fire.
alter table public.bookings add column if not exists stripe_payment_intent_id text;
create unique index if not exists uniq_bookings_pi on public.bookings(stripe_payment_intent_id);
