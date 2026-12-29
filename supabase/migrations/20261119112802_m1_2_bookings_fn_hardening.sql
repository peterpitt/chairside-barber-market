-- create_booking needs auth.uid() → callable by authenticated only (anon can never succeed).
-- A plain `revoke from anon` leaves the implicit PUBLIC grant, so revoke from PUBLIC too.
revoke execute on function public.create_booking(uuid, uuid) from public, anon;
grant  execute on function public.create_booking(uuid, uuid) to authenticated;
-- free_slots_on_cancel is a TRIGGER function — nobody should call it directly.
revoke execute on function public.free_slots_on_cancel() from public, anon, authenticated;
