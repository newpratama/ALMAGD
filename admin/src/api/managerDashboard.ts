import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { addDaysISO } from '../lib/dates';
import { isOtaSource } from '../lib/bookingHelpers';
import type { BookingOverview } from './bookings';

export interface AuditLogFeedRow {
  id: number;
  at: string;
  actor: string | null;
  table_name: string;
  row_id: string;
  action: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
}

export interface ManagerCloseSummaryRow {
  id: string;
  business_date: string;
  close_code: string;
  version: number;
  status: string;
  approved_at: string | null;
  needs_rearchive: boolean;
  post_close_edit_count: number;
  cash_variance: number;
  counted_cash: number;
  expected_cash: number;
  total_collected: number;
  closed_by_name: string | null;
  approved_by_name: string | null;
}

export interface ManagerGovernanceData {
  needsReviewBookings: BookingOverview[];
  overdueBookings: BookingOverview[];
  openReceivables: {
    directTotal: number;
    directCount: number;
    otaTotal: number;
    otaCount: number;
  };
  recentCloses: ManagerCloseSummaryRow[];
  archivesCount: number;
}

export interface AuditLogFeedFilters {
  tableName?: string;
  action?: string;
  limit?: number;
}

export async function fetchManagerGovernanceData(
  today: string
): Promise<ManagerGovernanceData> {
  if (!supabase) throw new Error('Supabase not configured');
  const fromCloses = addDaysISO(today, -14);

  const [reviewRes, overdueRes, receivablesRes, closesRes, archivesRes] = await Promise.all([
    supabase
      .from('booking_overview')
      .select('*')
      .eq('needs_review', true)
      .neq('status', 'cancelled')
      .order('updated_at', { ascending: false })
      .limit(15),
    supabase
      .from('booking_overview')
      .select('*')
      .eq('status', 'checked_in')
      .lte('check_out', today)
      .order('check_out', { ascending: true })
      .limit(25),
    supabase
      .from('booking_overview')
      .select('source_code, balance')
      .gt('balance', 0)
      .in('status', ['confirmed', 'checked_in']),
    (supabase as any)
      .from('daily_closes')
      .select(
        'id, business_date, close_code, version, status, approved_at, needs_rearchive, post_close_edit_count, cash_variance, counted_cash, expected_cash, total_collected, closed_by_name, approved_by_name'
      )
      .gte('business_date', fromCloses)
      .order('business_date', { ascending: false }),
    (supabase as any)
      .from('archive_files')
      .select('id', { count: 'exact', head: true }),
  ]);

  if (reviewRes.error) throw reviewRes.error;
  if (overdueRes.error) throw overdueRes.error;
  if (receivablesRes.error) throw receivablesRes.error;

  const openReceivables = {
    directTotal: 0,
    directCount: 0,
    otaTotal: 0,
    otaCount: 0,
  };
  for (const row of receivablesRes.data || []) {
    const bal = Math.max(0, Number((row as { balance?: number }).balance || 0));
    if (bal <= 0) continue;
    const src = (row as { source_code?: string }).source_code || 'walk_in';
    if (isOtaSource(src)) {
      openReceivables.otaTotal += bal;
      openReceivables.otaCount += 1;
    } else {
      openReceivables.directTotal += bal;
      openReceivables.directCount += 1;
    }
  }

  return {
    needsReviewBookings: (reviewRes.data || []) as BookingOverview[],
    overdueBookings: (overdueRes.data || []) as BookingOverview[],
    openReceivables,
    recentCloses: (closesRes?.error ? [] : closesRes?.data || []) as ManagerCloseSummaryRow[],
    archivesCount: archivesRes?.error ? 0 : Number(archivesRes?.count || 0),
  };
}

export async function fetchAuditLogFeed(
  filters: AuditLogFeedFilters = {}
): Promise<AuditLogFeedRow[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const limit = filters.limit ?? 40;

  let query = supabase
    .from('audit_log')
    .select('id, at, actor, table_name, row_id, action, old_data, new_data')
    .order('at', { ascending: false })
    .limit(limit);

  if (filters.tableName && filters.tableName !== 'all') {
    query = query.eq('table_name', filters.tableName);
  }
  if (filters.action && filters.action !== 'all') {
    query = query.eq('action', filters.action);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data || []) as AuditLogFeedRow[];
}

export function useManagerGovernanceData(today: string) {
  return useQuery({
    queryKey: ['manager-dashboard', 'governance', today],
    queryFn: () => fetchManagerGovernanceData(today),
    staleTime: 1000 * 60 * 2,
  });
}

export function useAuditLogFeed(filters: AuditLogFeedFilters = {}) {
  return useQuery({
    queryKey: [
      'manager-dashboard',
      'audit-log',
      filters.tableName || 'all',
      filters.action || 'all',
      filters.limit || 40,
    ],
    queryFn: () => fetchAuditLogFeed(filters),
    staleTime: 1000 * 60,
  });
}
