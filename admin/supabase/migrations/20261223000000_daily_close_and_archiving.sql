-- ============================================================================
-- ALMAGD Admin — Institutional Daily Close (Night Audit) & Enterprise Archiving
-- Policy:
--   1. Soft Lock (قفل مرن):
--        - Reception CANNOT insert/update/delete payments or financial booking
--          fields on a closed/approved date.
--        - Manager CAN edit on a closed/approved date; the day is automatically
--          flagged `needs_rearchive = true` and `post_close_edit_count` increments
--          so the Manager can issue an updated version (v2, v3, ...) while keeping
--          all prior snapshots intact in `daily_close_versions`.
--   2. Maker–Checker:
--        - Both Reception and Manager can run Daily Close & record cashier count.
--        - Manager approves (`status = 'approved'`) and issues revised versions.
--   3. WORM Archive Vault:
--        - No DELETE policies on `daily_closes`, `daily_close_versions`,
--          `archive_files`, or storage bucket `archives`.
-- ============================================================================

-- ---------- 1. daily_closes ----------
create table if not exists public.daily_closes (
  id uuid primary key default gen_random_uuid(),
  business_date date not null unique,
  close_code text not null,
  version int not null default 1,
  status text not null default 'closed'
    check (status in ('open','closed','approved')),
  needs_rearchive boolean not null default false,
  post_close_edit_count int not null default 0,
  last_post_close_edit_at timestamptz,
  last_post_close_edit_by uuid references auth.users(id),

  -- KPI & occupancy snapshot
  rooms_total int not null default 0,
  rooms_occupied int not null default 0,
  rooms_blocked int not null default 0,
  occupancy_rate numeric(6,2) not null default 0,
  adr numeric(14,2) not null default 0,
  revpar numeric(14,2) not null default 0,
  accrued_revenue numeric(14,2) not null default 0,

  -- Cashier & financial reconciliation
  expected_cash bigint not null default 0,
  counted_cash bigint not null default 0,
  cash_variance bigint not null default 0,
  variance_note text,
  expected_transfer bigint not null default 0,
  expected_app bigint not null default 0,
  expected_other bigint not null default 0,
  refunds_total bigint not null default 0,
  total_collected bigint not null default 0,

  -- Movement counters
  arrivals_count int not null default 0,
  departures_count int not null default 0,
  in_house_count int not null default 0,
  cancellations_count int not null default 0,
  no_show_count int not null default 0,
  unpaid_balance_total bigint not null default 0,

  -- Handover notes & dual sign-off (Maker–Checker)
  handover_notes text,
  closed_by uuid references auth.users(id),
  closed_by_name text,
  closed_at timestamptz not null default now(),
  approved_by uuid references auth.users(id),
  approved_by_name text,
  approved_at timestamptz,

  -- Frozen snapshot & archive metadata
  snapshot_json jsonb not null default '{}'::jsonb,
  checksum_sha256 text,
  xlsx_path text,
  json_path text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists daily_closes_date_idx on public.daily_closes (business_date desc);
create index if not exists daily_closes_status_idx on public.daily_closes (status);

drop trigger if exists daily_closes_updated on public.daily_closes;
create trigger daily_closes_updated before update on public.daily_closes
  for each row execute function public.set_updated_at();

-- ---------- 2. daily_close_versions (append-only version history) ----------
create table if not exists public.daily_close_versions (
  id uuid primary key default gen_random_uuid(),
  daily_close_id uuid not null references public.daily_closes(id) on delete cascade,
  business_date date not null,
  close_code text not null,
  version int not null,
  version_reason text,
  counted_cash bigint not null default 0,
  expected_cash bigint not null default 0,
  cash_variance bigint not null default 0,
  variance_note text,
  total_collected bigint not null default 0,
  accrued_revenue numeric(14,2) not null default 0,
  occupancy_rate numeric(6,2) not null default 0,
  snapshot_json jsonb not null default '{}'::jsonb,
  checksum_sha256 text,
  xlsx_path text,
  json_path text,
  issued_by uuid references auth.users(id),
  issued_by_name text,
  issued_at timestamptz not null default now(),
  unique (business_date, version)
);

create index if not exists daily_close_versions_date_idx
  on public.daily_close_versions (business_date desc, version desc);

-- ---------- 3. archive_files (unified enterprise archive catalog) ----------
create table if not exists public.archive_files (
  id uuid primary key default gen_random_uuid(),
  archive_type text not null check (archive_type in ('daily_close','monthly','annual','custom')),
  period_from date not null,
  period_to date not null,
  version int not null default 1,
  archive_code text not null,
  title text not null,
  file_name text not null,
  file_format text not null check (file_format in ('pdf','xlsx','json','zip')),
  storage_path text,
  file_size_bytes bigint,
  checksum_sha256 text,
  daily_close_id uuid references public.daily_closes(id) on delete set null,
  created_by uuid references auth.users(id),
  created_by_name text,
  created_at timestamptz not null default now()
);

create index if not exists archive_files_period_idx
  on public.archive_files (period_from desc, period_to desc);

-- ---------- 4. RPC: single-day close metrics (accessible to all active staff) ----------
create or replace function public.get_daily_close_metrics(p_date date)
returns table(
  business_date date,
  rooms_total int,
  rooms_occupied int,
  rooms_blocked int,
  accrued_revenue numeric,
  paid_cash bigint,
  paid_transfer bigint,
  paid_app bigint,
  paid_other bigint,
  refunds_total bigint
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    p_date,
    (select count(*)::int from public.units where kind = 'room' and active),
    (select count(*)::int from public.room_occupancy o where o.booking_id is not null and o.stay @> p_date),
    (select count(*)::int from public.room_occupancy o where o.block_id is not null and o.stay @> p_date),
    (
      (select coalesce(sum(b.total_amount::numeric / greatest(1, b.check_out - b.check_in)), 0)
         from public.bookings b
        where b.status not in ('cancelled','no_show')
          and p_date >= b.check_in and p_date < b.check_out)
      +
      (select coalesce(sum(b.total_amount::numeric), 0)
         from public.bookings b
        where b.status in ('cancelled','no_show')
          and b.total_amount > 0
          and p_date = b.check_in)
    ),
    (select coalesce(sum(p.amount), 0)::bigint from public.payments p where p.paid_on = p_date and p.method = 'cash'),
    (select coalesce(sum(p.amount), 0)::bigint from public.payments p where p.paid_on = p_date and p.method = 'transfer'),
    (select coalesce(sum(p.amount), 0)::bigint from public.payments p where p.paid_on = p_date and p.method = 'app'),
    (select coalesce(sum(p.amount), 0)::bigint from public.payments p where p.paid_on = p_date and p.method = 'other'),
    (select coalesce(sum(abs(p.amount)), 0)::bigint from public.payments p where p.paid_on = p_date and p.amount < 0);
end $$;

revoke execute on function public.get_daily_close_metrics(date) from public, anon;
grant execute on function public.get_daily_close_metrics(date) to authenticated;

-- ---------- 5. Soft-Lock Triggers (قفل مرن) ----------
create or replace function public.guard_closed_day_payments() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old_closed boolean := false;
  v_new_closed boolean := false;
begin
  if tg_op in ('UPDATE','DELETE') and old.paid_on is not null then
    select exists (
      select 1 from public.daily_closes
      where business_date = old.paid_on
        and status in ('closed','approved')
    ) into v_old_closed;
  end if;

  if tg_op in ('INSERT','UPDATE') and new.paid_on is not null then
    select exists (
      select 1 from public.daily_closes
      where business_date = new.paid_on
        and status in ('closed','approved')
    ) into v_new_closed;
  end if;

  if v_old_closed or v_new_closed then
    if not public.is_manager() then
      raise exception 'DAILY_CLOSE_LOCKED:%',
        coalesce(case when v_new_closed then new.paid_on else old.paid_on end, current_date)
        using errcode = 'P0001';
    end if;

    if v_old_closed then
      update public.daily_closes
         set needs_rearchive = true,
             post_close_edit_count = post_close_edit_count + 1,
             last_post_close_edit_at = now(),
             last_post_close_edit_by = auth.uid()
       where business_date = old.paid_on
         and status in ('closed','approved');
    end if;

    if v_new_closed and (tg_op = 'INSERT' or new.paid_on is distinct from old.paid_on) then
      update public.daily_closes
         set needs_rearchive = true,
             post_close_edit_count = post_close_edit_count + 1,
             last_post_close_edit_at = now(),
             last_post_close_edit_by = auth.uid()
       where business_date = new.paid_on
         and status in ('closed','approved');
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

drop trigger if exists payments_guard_closed_day on public.payments;
create trigger payments_guard_closed_day
  before insert or update or delete on public.payments
  for each row execute function public.guard_closed_day_payments();

create or replace function public.guard_closed_day_bookings() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_financial_change boolean := false;
  v_old_closed boolean := false;
  v_new_closed boolean := false;
begin
  if tg_op = 'DELETE' then
    v_financial_change := true;
  else
    -- Only lock financial/stay-identity changes; normal check-out on an open day is NEVER blocked!
    v_financial_change := (
      new.total_amount is distinct from old.total_amount
      or new.check_in is distinct from old.check_in
      or new.source_code is distinct from old.source_code
      or new.unit_id is distinct from old.unit_id
    );
  end if;

  if not v_financial_change then
    return new;
  end if;

  if old.check_in is not null then
    select exists (
      select 1 from public.daily_closes
      where business_date = old.check_in
        and status in ('closed','approved')
    ) into v_old_closed;
  end if;

  if tg_op = 'UPDATE' and new.check_in is not null and new.check_in is distinct from old.check_in then
    select exists (
      select 1 from public.daily_closes
      where business_date = new.check_in
        and status in ('closed','approved')
    ) into v_new_closed;
  end if;

  if v_old_closed or v_new_closed then
    if not public.is_manager() then
      raise exception 'DAILY_CLOSE_LOCKED:%',
        coalesce(case when v_old_closed then old.check_in else new.check_in end, current_date)
        using errcode = 'P0001';
    end if;

    if v_old_closed then
      update public.daily_closes
         set needs_rearchive = true,
             post_close_edit_count = post_close_edit_count + 1,
             last_post_close_edit_at = now(),
             last_post_close_edit_by = auth.uid()
       where business_date = old.check_in
         and status in ('closed','approved');
    end if;

    if v_new_closed then
      update public.daily_closes
         set needs_rearchive = true,
             post_close_edit_count = post_close_edit_count + 1,
             last_post_close_edit_at = now(),
             last_post_close_edit_by = auth.uid()
       where business_date = new.check_in
         and status in ('closed','approved');
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

drop trigger if exists bookings_guard_closed_day on public.bookings;
create trigger bookings_guard_closed_day
  before update or delete on public.bookings
  for each row execute function public.guard_closed_day_bookings();

-- ---------- 6. Audit Triggers ----------
drop trigger if exists audit_daily_closes on public.daily_closes;
create trigger audit_daily_closes
  after insert or update or delete on public.daily_closes
  for each row execute function public.audit_trigger();

drop trigger if exists audit_daily_close_versions on public.daily_close_versions;
create trigger audit_daily_close_versions
  after insert or update or delete on public.daily_close_versions
  for each row execute function public.audit_trigger();

-- ---------- 7. Row Level Security (WORM — no DELETE policies) ----------
alter table public.daily_closes         enable row level security;
alter table public.daily_close_versions enable row level security;
alter table public.archive_files        enable row level security;

drop policy if exists daily_closes_select on public.daily_closes;
create policy daily_closes_select on public.daily_closes
  for select to authenticated using (public.is_staff());

drop policy if exists daily_closes_insert on public.daily_closes;
create policy daily_closes_insert on public.daily_closes
  for insert to authenticated with check (public.is_staff());

drop policy if exists daily_closes_update on public.daily_closes;
create policy daily_closes_update on public.daily_closes
  for update to authenticated using (public.is_manager()) with check (public.is_manager());

drop policy if exists daily_close_versions_select on public.daily_close_versions;
create policy daily_close_versions_select on public.daily_close_versions
  for select to authenticated using (public.is_staff());

drop policy if exists daily_close_versions_insert on public.daily_close_versions;
create policy daily_close_versions_insert on public.daily_close_versions
  for insert to authenticated with check (public.is_staff());

drop policy if exists archive_files_select on public.archive_files;
create policy archive_files_select on public.archive_files
  for select to authenticated using (public.is_staff());

drop policy if exists archive_files_insert on public.archive_files;
create policy archive_files_insert on public.archive_files
  for insert to authenticated with check (public.is_staff());

-- ---------- 8. Storage Bucket: archives (private, WORM) ----------
insert into storage.buckets (id, name, public)
values ('archives', 'archives', false)
on conflict (id) do nothing;

drop policy if exists archives_insert on storage.objects;
create policy archives_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'archives' and public.is_staff());

drop policy if exists archives_select on storage.objects;
create policy archives_select on storage.objects
  for select to authenticated
  using (bucket_id = 'archives' and public.is_staff());
