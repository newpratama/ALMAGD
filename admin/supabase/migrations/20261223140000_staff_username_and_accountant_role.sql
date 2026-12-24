-- ============================================================================
-- ALMAGD Admin — Staff Username Login, Forced First-Login Password Change,
-- & Third Role: accountant (read-only access to reports & archive vault)
-- ============================================================================

-- 1. Extend public.staff columns
alter table public.staff
  add column if not exists username text,
  add column if not exists must_change_password boolean not null default false,
  add column if not exists last_login_at timestamptz;

-- 2. Backfill username for existing staff rows safely (e.g. omar -> omar)
update public.staff
   set username = case
     when regexp_replace(lower(trim(full_name)), '[^a-z0-9._-]', '', 'g') <> ''
       then regexp_replace(lower(trim(full_name)), '[^a-z0-9._-]', '', 'g')
     else 'staff-' || substr(id::text, 1, 6)
   end
 where username is null;

create unique index if not exists staff_username_lower_uidx
  on public.staff (lower(username))
  where username is not null;

-- 3. Allow 'accountant' role alongside 'manager' and 'reception'
do $$
declare
  v_con text;
begin
  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'public.staff'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%role%'
  loop
    execute format('alter table public.staff drop constraint %I', v_con);
  end loop;
  alter table public.staff
    add constraint staff_role_check
    check (role in ('manager', 'reception', 'accountant'));
end $$;

-- 4. RBAC Helper Functions
create or replace function public.is_operator() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff
    where id = auth.uid() and active and role in ('manager', 'reception')
  );
$$;

create or replace function public.can_view_reports() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff
    where id = auth.uid() and active and role in ('manager', 'accountant')
  );
$$;

-- 5. Update report RPCs to permit both manager and accountant
create or replace function public.report_daily(p_from date, p_to date)
returns table(
  day date, rooms_total int, rooms_occupied int, rooms_blocked int, revenue numeric,
  paid_cash bigint, paid_transfer bigint, paid_app bigint, paid_other bigint
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_view_reports() then raise exception 'forbidden' using errcode = '42501'; end if;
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

create or replace function public.report_by_source(p_from date, p_to date)
returns table(source_code text, label text, color text, bookings int, nights int, revenue numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_view_reports() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with n as (
    select b.id, b.source_code, gs::date as day,
           b.total_amount::numeric / (b.check_out - b.check_in) as rate
    from bookings b
    cross join generate_series(greatest(b.check_in, p_from), least(b.check_out - 1, p_to), interval '1 day') gs
    where b.status not in ('cancelled','no_show')
  )
  select s.code, s.label, s.color,
         count(distinct n.id)::int, count(n.day)::int, coalesce(sum(n.rate), 0)
  from booking_sources s
  left join n on n.source_code = s.code
  group by s.code, s.label, s.color, s.sort_order
  order by s.sort_order;
end $$;

-- 6. Tighten RLS so 'accountant' is strictly read-only on operational tables
--    while having read access to reports, archives, and audit_log.
do $$
begin
  execute 'drop policy if exists audit_select on public.audit_log';
  execute 'create policy audit_select on public.audit_log for select to authenticated using (public.can_view_reports())';

  execute 'drop policy if exists guests_insert on public.guests';
  execute 'create policy guests_insert on public.guests for insert to authenticated with check (public.is_operator())';

  execute 'drop policy if exists guests_update on public.guests';
  execute 'create policy guests_update on public.guests for update to authenticated using (public.is_operator()) with check (public.is_operator())';

  execute 'drop policy if exists bookings_insert on public.bookings';
  execute 'create policy bookings_insert on public.bookings for insert to authenticated with check (public.is_operator())';

  execute 'drop policy if exists bookings_update on public.bookings';
  execute 'create policy bookings_update on public.bookings for update to authenticated using (public.is_operator()) with check (public.is_operator())';

  execute 'drop policy if exists payments_insert on public.payments';
  execute 'create policy payments_insert on public.payments for insert to authenticated with check (public.is_operator())';

  execute 'drop policy if exists daily_closes_insert on public.daily_closes';
  execute 'create policy daily_closes_insert on public.daily_closes for insert to authenticated with check (public.is_operator())';

  execute 'drop policy if exists daily_close_versions_insert on public.daily_close_versions';
  execute 'create policy daily_close_versions_insert on public.daily_close_versions for insert to authenticated with check (public.is_operator())';

  execute 'drop policy if exists guest_ids_insert on storage.objects';
  execute 'create policy guest_ids_insert on storage.objects for insert to authenticated with check (bucket_id = ''guest-ids'' and public.is_operator())';

  execute 'drop policy if exists guest_ids_select on storage.objects';
  execute 'create policy guest_ids_select on storage.objects for select to authenticated using (bucket_id = ''guest-ids'' and public.can_view_reports())';
end $$;

-- 7. Audit trigger on public.staff
do $$
begin
  if not exists (
    select 1 from pg_trigger
    where not tgisinternal and tgname = 'audit_staff' and tgrelid = 'public.staff'::regclass
  ) then
    create trigger audit_staff
      after insert or update or delete on public.staff
      for each row execute function public.audit_trigger();
  end if;
end $$;
