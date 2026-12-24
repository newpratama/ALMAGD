-- ============================================================================
-- ALMAGD Admin — Add Trip.com ('trip') as an official OTA booking source
-- & enforce arrival-date (`check_in`) due_date/paid_on rules for Trip.com.
-- ============================================================================

-- 1. Register 'trip' in booking_sources and keep 'other' last
update public.booking_sources
   set sort_order = 7
 where code = 'other';

insert into public.booking_sources (code, label, color, sort_order, active)
values ('trip', 'Trip.com', '#287DFA', 6, true)
on conflict (code) do update
  set label = excluded.label,
      color = excluded.color,
      sort_order = excluded.sort_order,
      active = true;

-- 2. Include 'trip' in public.is_ota_source() so existing triggers enforce check_in dates
create or replace function public.is_ota_source(p_source text) returns boolean
language sql immutable as $$
  select lower(coalesce(p_source, '')) in ('tiket', 'booking', 'agoda', 'traveloka', 'trip');
$$;

-- 3. Reclassify existing 'other' bookings that came through app payments / Trip.com?
--    NOTE: Run this SELECT first in Supabase SQL Editor to verify before updating:
--      select id, code, source_code, ota_reference, check_in, total_amount, notes
--      from public.bookings
--      where source_code = 'other'
--         or lower(coalesce(notes, '')) like '%trip%';
--
--    If all 'other' app bookings belong to Trip.com, run:
--      update public.bookings
--         set source_code = 'trip',
--             due_date = check_in
--       where source_code = 'other'
--         and (
--           lower(coalesce(notes, '')) like '%trip%'
--           or exists (
--             select 1 from public.payments p
--              where p.booking_id = bookings.id
--                and lower(p.method) = 'app'
--           )
--         );
