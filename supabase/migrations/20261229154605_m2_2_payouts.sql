-- M2.2: commission settlement. An owed-pool view + a per-shop payout batch + three admin RPCs.
-- Settlement is derived from bookings.payout_id: paid + NULL = owed; set = in that payout.

create table if not exists public.payouts (
  id                    uuid primary key default gen_random_uuid(),
  shop_id               uuid not null references public.profiles(id) on delete cascade, -- NOT unique
  shop_name             text,                          -- snapshot of profiles.display_name
  status                text not null default 'pending_transfer'
                          check (status in ('pending_transfer','transferred','cancelled')),
  gross                 integer not null default 0,
  platform_pct          numeric(5,4) not null,         -- effective rate of the batch
  platform_cut          integer not null default 0,
  shop_cut              integer not null default 0,
  bookings_count        integer not null default 0,
  note                  text,
  bank_reference        text,
  created_by            uuid references public.profiles(id),
  created_at            timestamptz not null default now(),
  marked_transferred_at timestamptz,
  transferred_by        uuid references public.profiles(id),
  constraint payouts_split_sums check (platform_cut + shop_cut = gross)
);
create index if not exists idx_payouts_shop   on public.payouts(shop_id);
create index if not exists idx_payouts_status on public.payouts(status);

-- M1.2 created payout_id as a bare uuid because payouts did not exist yet.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bookings'::regclass and conname = 'bookings_payout_id_fkey'
  ) then
    alter table public.bookings
      add constraint bookings_payout_id_fkey
      foreign key (payout_id) references public.payouts(id) on delete set null;
  end if;
end $$;
create index if not exists idx_bookings_payout on public.bookings(payout_id);

-- The live owed pool: one row per paid booking not yet in a payout.
-- security_invoker is REQUIRED, otherwise the view bypasses RLS and leaks across shops.
create view public.owed_bookings with (security_invoker = true) as
select b.id as booking_id, b.price, b.paid_at, b.customer_id,
       c.email as customer_email,                    -- NULL for a shop (RLS hides the customer)
       s.name as service_name,
       bar.shop_id, bar.id as barber_id, bar.name as barber_name,
       p.display_name as shop_name,
       r.platform_pct,
       round(b.price * r.platform_pct)::int             as platform_cut,
       (b.price - round(b.price * r.platform_pct))::int as shop_cut
from public.bookings b
join public.services s  on s.id = b.service_id
join public.barbers bar on bar.id = s.barber_id
join public.profiles p  on p.id = bar.shop_id
left join public.profiles c on c.id = b.customer_id
cross join lateral (
  select platform_pct from public.commission_rates
  where effective_from <= coalesce(b.paid_at::date, current_date)
  order by effective_from desc limit 1
) r
where b.status = 'paid' and b.payout_id is null;
revoke all on public.owed_bookings from anon, authenticated;
grant select on public.owed_bookings to authenticated, service_role;

alter table public.payouts enable row level security;
create policy "bookings_select_admin" on public.bookings for select using (public.is_admin());
create policy "payouts_select_admin_or_owner" on public.payouts
  for select using (public.is_admin() or shop_id = auth.uid());
-- No write policy on purpose: payouts change only through the RPCs below, so a transferred
-- payout stays immutable even for an admin calling the REST API directly.
revoke all on public.payouts from anon, authenticated;
grant select on public.payouts to authenticated;
grant all on public.payouts to service_role;

-- A) Build a payout from owed bookings of ONE shop.
create or replace function public.build_payout(p_booking_ids uuid[], p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_shop_count int; v_shop_id uuid; v_shop_name text;
  v_gross int; v_platform_cut int; v_count int; v_min_pct numeric; v_max_pct numeric;
  v_payout_id uuid;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;

  select array_agg(distinct x) into v_ids from unnest(p_booking_ids) x where x is not null;
  if v_ids is null then raise exception 'no owed bookings in selection'; end if;

  -- Lock the rows so two concurrent builds cannot both take the same booking.
  perform 1 from public.bookings where id = any(v_ids) order by id for update;

  -- Sum the same per-booking figures the admin saw on screen, so the total always matches.
  -- (There is no min(uuid) aggregate, hence array_agg.)
  select count(distinct shop_id), (array_agg(distinct shop_id))[1], max(shop_name),
         coalesce(sum(price), 0), coalesce(sum(platform_cut), 0), count(*),
         min(platform_pct), max(platform_pct)
    into v_shop_count, v_shop_id, v_shop_name, v_gross, v_platform_cut, v_count, v_min_pct, v_max_pct
  from public.owed_bookings where booking_id = any(v_ids);

  if v_count = 0 then raise exception 'no owed bookings in selection'; end if;
  if v_shop_count <> 1 then
    raise exception 'all selected bookings must belong to the SAME shop (got % shops)', v_shop_count;
  end if;
  if v_count <> cardinality(v_ids) then
    raise exception 'some selected bookings are no longer owed — refresh and select again';
  end if;

  insert into public.payouts
    (shop_id, shop_name, gross, platform_pct, platform_cut, shop_cut, bookings_count, note, created_by)
  values
    (v_shop_id, v_shop_name, v_gross,
     case when v_min_pct = v_max_pct or v_gross = 0 then v_max_pct
          else round(v_platform_cut::numeric / v_gross, 4) end,
     v_platform_cut, v_gross - v_platform_cut, v_count, nullif(trim(p_note), ''), auth.uid())
  returning id into v_payout_id;

  update public.bookings set payout_id = v_payout_id
  where id = any(v_ids) and status = 'paid' and payout_id is null;

  return v_payout_id;
end;
$$;

-- B) Record that the bank transfer was made. Bookings are untouched.
create or replace function public.mark_payout_transferred(p_payout_id uuid, p_bank_reference text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.payouts
  set status = 'transferred', marked_transferred_at = now(), transferred_by = auth.uid(),
      bank_reference = coalesce(nullif(trim(p_bank_reference), ''), bank_reference)
  where id = p_payout_id and status = 'pending_transfer';
  if not found then
    raise exception 'payout not found or not pending_transfer (a transferred/cancelled payout is immutable)';
  end if;
end;
$$;

-- C) Cancel a payout that has not been transferred. The row is kept for audit.
create or replace function public.cancel_payout(p_payout_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.payouts set status = 'cancelled'
  where id = p_payout_id and status = 'pending_transfer';
  if not found then
    raise exception 'payout not found or not pending_transfer (a transferred payout is immutable)';
  end if;
  update public.bookings set payout_id = null where payout_id = p_payout_id;
end;
$$;

revoke execute on function public.build_payout(uuid[], text)          from public, anon;
revoke execute on function public.mark_payout_transferred(uuid, text) from public, anon;
revoke execute on function public.cancel_payout(uuid)                 from public, anon;
grant execute on function public.build_payout(uuid[], text)          to authenticated;
grant execute on function public.mark_payout_transferred(uuid, text) to authenticated;
grant execute on function public.cancel_payout(uuid)                 to authenticated;
