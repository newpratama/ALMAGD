-- Multi-Tenant SaaS Foundation & Platform Owner (Super Admin) Console
-- Strictly additive migration (zero DROP statements)

create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  slug text unique not null,
  business_type text not null default 'hotel'
    check (business_type in ('hotel', 'villa_complex', 'resort', 'restaurant', 'cafe', 'apartments', 'other')),
  status text not null default 'active'
    check (status in ('active', 'trial', 'suspended', 'expired', 'archived')),
  plan text not null default 'pro'
    check (plan in ('starter', 'pro', 'enterprise', 'custom')),
  billing_cycle text not null default 'monthly'
    check (billing_cycle in ('monthly', 'quarterly', 'annual')),
  monthly_price bigint not null default 0,
  currency text not null default 'IDR',
  country text not null default 'Indonesia',
  city text,
  branches_count integer not null default 1,
  units_capacity integer not null default 0,
  max_staff integer not null default 10,
  owner_name text,
  owner_phone text,
  owner_email text,
  custom_domain text,
  subscription_start date not null default current_date,
  subscription_end date,
  payment_status text not null default 'paid'
    check (payment_status in ('paid', 'due_soon', 'overdue', 'trial')),
  modules jsonb not null default '{"calendar":true,"closing":true,"attendance":true,"reports":true,"ota_reconcile":true,"whatsapp":true,"accountant_role":true}'::jsonb,
  last_active_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tenant_invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  invoice_no text unique not null,
  amount bigint not null default 0,
  currency text not null default 'IDR',
  period_from date not null,
  period_to date not null,
  status text not null default 'pending'
    check (status in ('paid', 'pending', 'overdue', 'void')),
  paid_at timestamptz,
  payment_method text,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.platform_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  severity text not null default 'info'
    check (severity in ('info', 'warning', 'maintenance', 'release')),
  target_type text not null default 'all',
  active boolean not null default true,
  expires_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);

alter table public.staff
  add column if not exists is_super_admin boolean not null default false,
  add column if not exists tenant_id uuid references public.tenants(id);

alter table public.units add column if not exists tenant_id uuid references public.tenants(id);
alter table public.guests add column if not exists tenant_id uuid references public.tenants(id);
alter table public.bookings add column if not exists tenant_id uuid references public.tenants(id);
alter table public.payments add column if not exists tenant_id uuid references public.tenants(id);
alter table public.unit_blocks add column if not exists tenant_id uuid references public.tenants(id);
alter table public.daily_closes add column if not exists tenant_id uuid references public.tenants(id);
alter table public.archive_files add column if not exists tenant_id uuid references public.tenants(id);
alter table public.attendance_logs add column if not exists tenant_id uuid references public.tenants(id);

insert into public.tenants (
  code, name, slug, business_type, status, plan, billing_cycle,
  monthly_price, currency, country, city, branches_count, units_capacity,
  max_staff, owner_name, custom_domain, subscription_start, subscription_end,
  payment_status, last_active_at
)
values (
  'CMP-001',
  'مجمع نيو براتاما الفندقي — New Pratama Villa Complex',
  'new-pratama',
  'villa_complex',
  'active',
  'enterprise',
  'monthly',
  2500000,
  'IDR',
  'Indonesia',
  'Puncak',
  1,
  96,
  15,
  'Omar',
  'almagd.pages.dev',
  current_date,
  (current_date + interval '1 year')::date,
  'paid',
  now()
)
on conflict (slug) do nothing;

do $$
declare
  v_tenant_id uuid;
begin
  select id into v_tenant_id from public.tenants where slug = 'new-pratama' limit 1;
  if v_tenant_id is not null then
    update public.staff set tenant_id = v_tenant_id where tenant_id is null;
    update public.staff set is_super_admin = true where lower(coalesce(username, '')) = 'omar' or role = 'manager';
    update public.units set tenant_id = v_tenant_id where tenant_id is null;
    update public.guests set tenant_id = v_tenant_id where tenant_id is null;
    update public.bookings set tenant_id = v_tenant_id where tenant_id is null;
    update public.payments set tenant_id = v_tenant_id where tenant_id is null;
    update public.unit_blocks set tenant_id = v_tenant_id where tenant_id is null;
    update public.daily_closes set tenant_id = v_tenant_id where tenant_id is null;
    update public.archive_files set tenant_id = v_tenant_id where tenant_id is null;
    update public.attendance_logs set tenant_id = v_tenant_id where tenant_id is null;
  end if;
end $$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.staff
    where id = auth.uid() and active and is_super_admin = true
  );
$$;

create or replace function public.current_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select tenant_id from public.staff where id = auth.uid() and active limit 1;
$$;

alter table public.tenants enable row level security;
alter table public.tenant_invoices enable row level security;
alter table public.platform_announcements enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='tenants' and policyname='tenants_super_admin_all') then
    create policy tenants_super_admin_all on public.tenants for all to authenticated
      using (public.is_super_admin()) with check (public.is_super_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='tenants' and policyname='tenants_own_select') then
    create policy tenants_own_select on public.tenants for select to authenticated
      using (id = public.current_tenant_id());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='tenant_invoices' and policyname='tenant_invoices_super_admin_all') then
    create policy tenant_invoices_super_admin_all on public.tenant_invoices for all to authenticated
      using (public.is_super_admin()) with check (public.is_super_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='platform_announcements' and policyname='platform_announcements_super_admin_all') then
    create policy platform_announcements_super_admin_all on public.platform_announcements for all to authenticated
      using (public.is_super_admin()) with check (public.is_super_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='platform_announcements' and policyname='platform_announcements_staff_select') then
    create policy platform_announcements_staff_select on public.platform_announcements for select to authenticated
      using (public.is_staff() and active = true and (expires_at is null or expires_at > now()));
  end if;
end $$;

create or replace function public.get_platform_tenants_with_usage()
returns table (
  id uuid,
  code text,
  name text,
  slug text,
  business_type text,
  status text,
  plan text,
  billing_cycle text,
  monthly_price bigint,
  currency text,
  country text,
  city text,
  branches_count integer,
  units_capacity integer,
  max_staff integer,
  owner_name text,
  owner_phone text,
  owner_email text,
  custom_domain text,
  subscription_start date,
  subscription_end date,
  payment_status text,
  modules jsonb,
  last_active_at timestamptz,
  notes text,
  created_at timestamptz,
  updated_at timestamptz,
  staff_count bigint,
  active_staff_count bigint,
  units_count bigint,
  bookings_count bigint,
  bookings_30d bigint,
  archives_count bigint,
  last_login_at timestamptz,
  last_booking_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'forbidden: super_admin only';
  end if;

  return query
  select
    t.id, t.code, t.name, t.slug, t.business_type, t.status, t.plan, t.billing_cycle,
    t.monthly_price, t.currency, t.country, t.city, t.branches_count, t.units_capacity,
    t.max_staff, t.owner_name, t.owner_phone, t.owner_email, t.custom_domain,
    t.subscription_start, t.subscription_end, t.payment_status, t.modules,
    t.last_active_at, t.notes, t.created_at, t.updated_at,
    (select count(*) from public.staff s where s.tenant_id = t.id) as staff_count,
    (select count(*) from public.staff s where s.tenant_id = t.id and s.active) as active_staff_count,
    (select count(*) from public.units u where u.tenant_id = t.id) as units_count,
    (select count(*) from public.bookings b where b.tenant_id = t.id) as bookings_count,
    (select count(*) from public.bookings b where b.tenant_id = t.id and b.created_at >= now() - interval '30 days') as bookings_30d,
    (select count(*) from public.archive_files a where a.tenant_id = t.id) as archives_count,
    (select max(s.last_login_at) from public.staff s where s.tenant_id = t.id) as last_login_at,
    (select max(b.created_at) from public.bookings b where b.tenant_id = t.id) as last_booking_at
  from public.tenants t
  order by t.created_at asc;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_tenants') then
    create trigger audit_tenants after insert or update or delete on public.tenants
      for each row execute function public.audit_trigger();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'audit_tenant_invoices') then
    create trigger audit_tenant_invoices after insert or update or delete on public.tenant_invoices
      for each row execute function public.audit_trigger();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'audit_platform_announcements') then
    create trigger audit_platform_announcements after insert or update or delete on public.platform_announcements
      for each row execute function public.audit_trigger();
  end if;
end $$;
