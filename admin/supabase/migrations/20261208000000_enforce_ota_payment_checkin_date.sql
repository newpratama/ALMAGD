-- Enforce mandatory arrival date (`check_in`) for OTA / App bookings (`due_date`)
-- and all app payments (`method = 'app'` -> `paid_on = bookings.check_in`).
-- Walk-in / Other bookings and cash/transfer reception payments remain untouched.

create or replace function public.is_ota_source(p_source text) returns boolean
language sql immutable as $$
  select lower(coalesce(p_source, '')) in ('tiket', 'booking', 'agoda', 'traveloka');
$$;

-- 1. Force `due_date = check_in` for OTA bookings on insert/update
create or replace function public.enforce_ota_booking_due_date() returns trigger
language plpgsql as $$
begin
  if public.is_ota_source(new.source_code) then
    new.due_date := new.check_in;
  end if;
  return new;
end $$;

drop trigger if exists bookings_enforce_ota_due_date on public.bookings;
create trigger bookings_enforce_ota_due_date
  before insert or update of source_code, check_in, due_date on public.bookings
  for each row execute function public.enforce_ota_booking_due_date();

-- 2. Force `paid_on = bookings.check_in` for all `method = 'app'` payments on insert/update
create or replace function public.enforce_app_payment_paid_on() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_check_in date;
begin
  if lower(coalesce(new.method, '')) = 'app' then
    select b.check_in into v_check_in
    from public.bookings b
    where b.id = new.booking_id;

    if v_check_in is not null then
      new.paid_on := v_check_in;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists payments_enforce_app_paid_on on public.payments;
create trigger payments_enforce_app_paid_on
  before insert or update of booking_id, method, paid_on on public.payments
  for each row execute function public.enforce_app_payment_paid_on();

-- 3. Auto-sync existing `method = 'app'` payments whenever a booking's `check_in` (or `source_code`) changes.
-- Runs as SECURITY DEFINER so reception staff editing a booking's arrival date also syncs its app payment date.
create or replace function public.sync_app_payments_on_booking_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.check_in is distinct from old.check_in or new.source_code is distinct from old.source_code then
    update public.payments
       set paid_on = new.check_in
     where booking_id = new.id
       and lower(coalesce(method, '')) = 'app'
       and paid_on is distinct from new.check_in;
  end if;
  return new;
end $$;

drop trigger if exists bookings_sync_app_payments on public.bookings;
create trigger bookings_sync_app_payments
  after update of check_in, source_code on public.bookings
  for each row execute function public.sync_app_payments_on_booking_change();
