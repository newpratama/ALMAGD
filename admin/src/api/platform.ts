import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { addDaysISO, todayISO } from '../lib/dates';
import {
  DEFAULT_TENANT_MODULES,
  type BillingCycle,
  type BusinessType,
  type PlatformAnnouncement,
  type PlatformTenant,
  type TenantInvoice,
  type TenantModules,
  type TenantPaymentStatus,
  type TenantPlan,
  type TenantStatus,
} from '../lib/platformHelpers';

export interface TenantInput {
  code: string;
  name: string;
  slug: string;
  business_type: BusinessType;
  status: TenantStatus;
  plan: TenantPlan;
  billing_cycle: BillingCycle;
  monthly_price: number;
  currency?: string;
  country: string;
  city?: string | null;
  branches_count: number;
  units_capacity: number;
  max_staff: number;
  owner_name?: string | null;
  owner_phone?: string | null;
  owner_email?: string | null;
  custom_domain?: string | null;
  subscription_start: string;
  subscription_end?: string | null;
  payment_status: TenantPaymentStatus;
  modules?: TenantModules;
  notes?: string | null;
}

function normalizeTenantRow(row: Record<string, unknown>): PlatformTenant {
  return {
    ...(row as unknown as PlatformTenant),
    monthly_price: Number(row.monthly_price || 0),
    branches_count: Number(row.branches_count || 1),
    units_capacity: Number(row.units_capacity || 0),
    max_staff: Number(row.max_staff || 10),
    staff_count: row.staff_count !== undefined ? Number(row.staff_count) : undefined,
    active_staff_count:
      row.active_staff_count !== undefined ? Number(row.active_staff_count) : undefined,
    units_count: row.units_count !== undefined ? Number(row.units_count) : undefined,
    bookings_count:
      row.bookings_count !== undefined ? Number(row.bookings_count) : undefined,
    bookings_30d: row.bookings_30d !== undefined ? Number(row.bookings_30d) : undefined,
    archives_count:
      row.archives_count !== undefined ? Number(row.archives_count) : undefined,
    modules: {
      ...DEFAULT_TENANT_MODULES,
      ...((row.modules as Partial<TenantModules> | null) || {}),
    },
  };
}

export async function fetchPlatformTenants(): Promise<PlatformTenant[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const rpcRes = await (supabase as any).rpc('get_platform_tenants_with_usage');
  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    return rpcRes.data.map((r: Record<string, unknown>) => normalizeTenantRow(r));
  }

  const { data, error } = await (supabase as any)
    .from('tenants')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []).map((r: Record<string, unknown>) => normalizeTenantRow(r));
}

export async function createTenant(input: TenantInput): Promise<PlatformTenant> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await (supabase as any)
    .from('tenants')
    .insert({
      ...input,
      currency: input.currency || 'IDR',
      modules: input.modules || DEFAULT_TENANT_MODULES,
      last_active_at: new Date().toISOString(),
    })
    .select('*')
    .single();
  if (error) throw error;
  return normalizeTenantRow(data);
}

export async function updateTenant(
  id: string,
  updates: Partial<TenantInput> & { last_active_at?: string | null }
): Promise<PlatformTenant> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await (supabase as any)
    .from('tenants')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return normalizeTenantRow(data);
}

export async function renewTenantSubscription(params: {
  tenant: PlatformTenant;
  months: number;
  amount: number;
  paymentMethod: string;
  notes?: string;
}): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const today = todayISO();
  const baseDate =
    params.tenant.subscription_end && params.tenant.subscription_end > today
      ? params.tenant.subscription_end
      : today;
  const newEnd = addDaysISO(baseDate, params.months * 30);

  await updateTenant(params.tenant.id, {
    status: 'active',
    payment_status: 'paid',
    subscription_end: newEnd,
  });

  const invoiceNo = `INV-${params.tenant.code}-${Date.now().toString().slice(-6)}`;
  const { error } = await (supabase as any).from('tenant_invoices').insert({
    tenant_id: params.tenant.id,
    invoice_no: invoiceNo,
    amount: Math.max(0, Math.round(params.amount)),
    currency: params.tenant.currency || 'IDR',
    period_from: baseDate,
    period_to: newEnd,
    status: 'paid',
    paid_at: new Date().toISOString(),
    payment_method: params.paymentMethod || 'transfer',
    notes: params.notes || null,
  });
  if (error) throw error;
}

export async function fetchTenantInvoices(): Promise<TenantInvoice[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await (supabase as any)
    .from('tenant_invoices')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map((inv: Record<string, unknown>) => ({
    ...(inv as unknown as TenantInvoice),
    amount: Number(inv.amount || 0),
  }));
}

export async function createTenantInvoice(input: {
  tenant_id: string;
  invoice_no: string;
  amount: number;
  currency?: string;
  period_from: string;
  period_to: string;
  status: 'paid' | 'pending' | 'overdue' | 'void';
  payment_method?: string | null;
  notes?: string | null;
}): Promise<TenantInvoice> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await (supabase as any)
    .from('tenant_invoices')
    .insert({
      ...input,
      currency: input.currency || 'IDR',
      paid_at: input.status === 'paid' ? new Date().toISOString() : null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return { ...(data as TenantInvoice), amount: Number(data.amount || 0) };
}

export async function markInvoicePaid(id: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await (supabase as any)
    .from('tenant_invoices')
    .update({ status: 'paid', paid_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function fetchPlatformAnnouncements(
  activeOnly = false
): Promise<PlatformAnnouncement[]> {
  if (!supabase) return [];
  let query = (supabase as any)
    .from('platform_announcements')
    .select('*')
    .order('created_at', { ascending: false });
  if (activeOnly) {
    query = query.eq('active', true);
  }
  const { data, error } = await query;
  if (error) return [];
  const nowIso = new Date().toISOString();
  const rows = (data || []) as PlatformAnnouncement[];
  if (!activeOnly) return rows;
  return rows.filter((a) => !a.expires_at || a.expires_at > nowIso);
}

export async function createPlatformAnnouncement(input: {
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'maintenance' | 'release';
  target_type: string;
  expires_at?: string | null;
  created_by?: string | null;
}): Promise<PlatformAnnouncement> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await (supabase as any)
    .from('platform_announcements')
    .insert({
      ...input,
      active: true,
      expires_at: input.expires_at || null,
      created_by: input.created_by || null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data as PlatformAnnouncement;
}

export async function togglePlatformAnnouncement(
  id: string,
  active: boolean
): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await (supabase as any)
    .from('platform_announcements')
    .update({ active })
    .eq('id', id);
  if (error) throw error;
}

export async function deletePlatformAnnouncement(id: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await (supabase as any)
    .from('platform_announcements')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// React Query Hooks
// ---------------------------------------------------------------------------
export function usePlatformTenants(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['platform', 'tenants'],
    queryFn: fetchPlatformTenants,
    enabled: options?.enabled !== false,
    staleTime: 1000 * 60,
  });
}

export function useTenantInvoices(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['platform', 'invoices'],
    queryFn: fetchTenantInvoices,
    enabled: options?.enabled !== false,
    staleTime: 1000 * 60,
  });
}

export function usePlatformAnnouncements(activeOnly = false, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['platform', 'announcements', activeOnly ? 'active' : 'all'],
    queryFn: () => fetchPlatformAnnouncements(activeOnly),
    enabled: options?.enabled !== false,
    staleTime: 1000 * 60 * 2,
  });
}

export function useCreateTenant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createTenant,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });
}

export function useUpdateTenant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      updates,
    }: {
      id: string;
      updates: Partial<TenantInput>;
    }) => updateTenant(id, updates),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });
}

export function useRenewTenantSubscription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: renewTenantSubscription,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });
}

export function useCreateTenantInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createTenantInvoice,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });
}

export function useMarkInvoicePaid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: markInvoicePaid,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });
}

export function useCreatePlatformAnnouncement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createPlatformAnnouncement,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform', 'announcements'] });
    },
  });
}

export function useTogglePlatformAnnouncement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      togglePlatformAnnouncement(id, active),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform', 'announcements'] });
    },
  });
}

export function useDeletePlatformAnnouncement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deletePlatformAnnouncement,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['platform', 'announcements'] });
    },
  });
}
