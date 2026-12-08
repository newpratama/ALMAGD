import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { nightsBetween } from '../lib/dates';
import {
  buildChannelBreakdown,
  type ChannelBreakdownBucket,
} from '../lib/reportChannels';

export interface DailyReportRow {
  day: string;
  rooms_total: number;
  rooms_occupied: number;
  rooms_blocked: number;
  revenue: number;
  paid_cash: number;
  paid_transfer: number;
  paid_app: number;
  paid_other: number;
}

export interface SourceReportRow {
  source_code: string;
  label: string;
  color: string;
  bookings: number;
  nights: number;
  revenue: number;
}

export interface ChannelCollectionSummary {
  bySource: Record<string, number>;
  buckets: ChannelBreakdownBucket[];
  totalsByCategory: {
    cash: number;
    transfer: number;
    app: number;
    other: number;
  };
  total: number;
}

export async function fetchReportDaily(from: string, to: string): Promise<DailyReportRow[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('report_daily', {
    p_from: from,
    p_to: to,
  });

  if (error) throw error;
  return (data || []) as DailyReportRow[];
}

export async function fetchReportBySource(from: string, to: string): Promise<SourceReportRow[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('report_by_source', {
    p_from: from,
    p_to: to,
  });

  if (error) throw error;
  return (data || []) as SourceReportRow[];
}

export async function fetchReportChannelCollections(from: string, to: string): Promise<ChannelCollectionSummary> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('payments')
    .select('amount, method, paid_on, booking_id, bookings(id, source_code, check_in, check_out, status)')
    .gte('paid_on', from)
    .lte('paid_on', to);

  if (error) throw error;

  const normalized = (data || []).map((p) => {
    const b = p.bookings as any;
    const isCancelledOrNoShow = b?.status === 'cancelled' || b?.status === 'no_show';
    const nights =
      !isCancelledOrNoShow && b?.check_in && b?.check_out
        ? Math.max(1, nightsBetween(b.check_in, b.check_out))
        : 0;
    return {
      amount: Number(p.amount || 0),
      method: p.method,
      bookingId: p.booking_id || b?.id || null,
      sourceCode: b?.source_code || 'walk_in',
      nights,
    };
  });

  return buildChannelBreakdown(normalized);
}

export function useReportDaily(from: string, to: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['report-daily', from, to],
    queryFn: () => fetchReportDaily(from, to),
    enabled: options?.enabled !== false && Boolean(from && to && to >= from),
    staleTime: 1000 * 60 * 5, // 5 min cache
  });
}

export function useReportBySource(from: string, to: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['report-source', from, to],
    queryFn: () => fetchReportBySource(from, to),
    enabled: options?.enabled !== false && Boolean(from && to && to >= from),
    staleTime: 1000 * 60 * 5, // 5 min cache
  });
}

export function useReportChannelCollections(from: string, to: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['report-channel-collections', from, to],
    queryFn: () => fetchReportChannelCollections(from, to),
    enabled: options?.enabled !== false && Boolean(from && to && to >= from),
    staleTime: 1000 * 60 * 5, // 5 min cache
  });
}
