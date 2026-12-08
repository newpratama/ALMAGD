-- Distinguish non-refundable cancellation fees from refund_due in booking_overview
-- and include earned non-refundable cancellation fee revenue in report_daily.

create or replace view public.booking_overview with (security_invoker = true) as
select
  b.*,
  (b.check_out - b.check_in) as nights,
  coalesce(p.paid, 0)::bigint as paid,
  (b.total_amount - coalesce(p.paid, 0))::bigint as balance,
  case
    when b.status in ('cancelled', 'no_show') and coalesce(p.paid, 0) > greatest(b.total_amount, 0) then 'refund_due'
    when b.status in ('cancelled', 'no_show') and b.total_amount > 0 and coalesce(p.paid, 0) >= b.total_amount then 'non_refundable'
    when b.status in ('cancelled', 'no_show') and b.total_amount > 0 and coalesce(p.paid, 0) > 0 then 'partial'
    when b.status in ('cancelled', 'no_show') and b.total_amount > 0 then 'unpaid'
    when b.status in ('cancelled', 'no_show') then 'cancelled'
    when coalesce(p.paid, 0) >= b.total_amount then 'paid'
    when coalesce(p.paid, 0) > 0 then 'partial'
    else 'unpaid'
  end as payment_status,
  g.full_name as guest_name,
  g.phone as guest_phone,
  g.tags as guest_tags,
  u.name as unit_name,
  u.kind as unit_kind
from public.bookings b
left join (select booking_id, sum(amount) as paid from public.payments group by booking_id) p
  on p.booking_id = b.id
left join public.guests g on g.id = b.guest_id
join public.units u on u.id = b.unit_id;

create or replace function public.report_daily(p_from date, p_to date)
returns table(
  day date, rooms_total int, rooms_occupied int, rooms_blocked int, revenue numeric,
  paid_cash bigint, paid_transfer bigint, paid_app bigint, paid_other bigint
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with days as (select d::date as day from generate_series(p_from, p_to, interval '1 day') d)
  select
    d.day,
    (select count(*)::int from units where kind = 'room' and active),
    (select count(*)::int from room_occupancy o where o.booking_id is not null and o.stay @> d.day),
    (select count(*)::int from room_occupancy o where o.block_id is not null and o.stay @> d.day),
    (
      (select coalesce(sum(b.total_amount::numeric / (b.check_out - b.check_in)), 0)
         from bookings b
        where b.status not in ('cancelled','no_show') and d.day >= b.check_in and d.day < b.check_out)
      +
      (select coalesce(sum(b.total_amount::numeric), 0)
         from bookings b
        where b.status in ('cancelled','no_show') and b.total_amount > 0 and d.day = b.check_in)
    ),
    (select coalesce(sum(amount), 0)::bigint from payments p where p.paid_on = d.day and p.method = 'cash'),
    (select coalesce(sum(amount), 0)::bigint from payments p where p.paid_on = d.day and p.method = 'transfer'),
    (select coalesce(sum(amount), 0)::bigint from payments p where p.paid_on = d.day and p.method = 'app'),
    (select coalesce(sum(amount), 0)::bigint from payments p where p.paid_on = d.day and p.method = 'other')
  from days d
  order by d.day;
end $$;
