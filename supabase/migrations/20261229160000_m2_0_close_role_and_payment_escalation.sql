-- Close privilege-escalation paths BEFORE any admin account or real payment exists.
-- Found while preparing M2.1:
--   1. handle_new_user() copied ANY role from sign-up metadata, including 'admin'.
--   2. profiles_update_own let a user change their own profiles.role.
--   3. A customer could INSERT/UPDATE a booking as status='paid' with any price, or set payout_id.
--   4. A customer could write booking_slots directly, bypassing create_booking().

-- 1) Sign-up can only ever produce customer | shop.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, role)
  values (
    new.id,
    new.email,
    case when new.raw_user_meta_data->>'role' = 'shop' then 'shop' else 'customer' end
  );
  return new;
end;
$$;

-- 2) Users may edit only these three columns of their own profile.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (display_name, bank_account_name, bank_account_number) on public.profiles to authenticated;

-- 3) Bookings are created only by create_booking() and become paid only through the
--    server (service role). A customer may only cancel their own unpaid booking.
revoke insert, update, delete on public.bookings from anon, authenticated;
grant update (status) on public.bookings to authenticated;
drop policy if exists "bookings_insert_own" on public.bookings;
drop policy if exists "bookings_update_own" on public.bookings;
drop policy if exists "bookings_cancel_own_unpaid" on public.bookings;
create policy "bookings_cancel_own_unpaid" on public.bookings
  for update to authenticated
  using (auth.uid() = customer_id and status = 'pending_payment')
  with check (auth.uid() = customer_id and status = 'cancelled');

-- 4) booking_slots is written only by create_booking() and the cancel trigger.
revoke insert, update, delete on public.booking_slots from anon, authenticated;
drop policy if exists "booking_slots_write_own" on public.booking_slots;
