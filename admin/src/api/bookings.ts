import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { broadcastDataChange } from '../lib/broadcast';
import {
  doesGuestNameLookDuplicate,
  isOtaSource,
  resolveEnforcedBookingDueDate,
  resolveEnforcedPaymentDate,
} from '../lib/bookingHelpers';
import type { Database } from '../lib/database.types';

export type BookingOverview = Database['public']['Views']['booking_overview']['Row'];
export type Booking = Database['public']['Tables']['bookings']['Row'];
export type BookingInsert = Database['public']['Tables']['bookings']['Insert'];
export type BookingUpdate = Database['public']['Tables']['bookings']['Update'];
export type BookingSource = Database['public']['Tables']['booking_sources']['Row'];
export type AuditLogEntry = Database['public']['Tables']['audit_log']['Row'];

export interface BookingFilters {
  from?: string;
  to?: string;
  status?: string;
  source?: string;
  payment_status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface ListBookingsResult {
  bookings: BookingOverview[];
  total: number;
}

export async function fetchBookingSources(): Promise<BookingSource[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('booking_sources')
    .select('*')
    .order('sort_order', { ascending: true });

  if (error) throw error;
  return data || [];
}

export async function updateBookingSource(
  code: string,
  updates: Partial<BookingSource>
): Promise<BookingSource> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('booking_sources')
    .update(updates)
    .eq('code', code)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function listBookings(filters: BookingFilters = {}): Promise<ListBookingsResult> {
  if (!supabase) throw new Error('Supabase not configured');

  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 50;
  const fromIndex = (page - 1) * pageSize;
  const toIndex = fromIndex + pageSize - 1;

  let query = supabase
    .from('booking_overview')
    .select('*', { count: 'exact' });

  // Date range overlap: check_in < to AND check_out > from
  if (filters.to) {
    query = query.lt('check_in', filters.to);
  }
  if (filters.from) {
    query = query.gt('check_out', filters.from);
  }

  if (filters.status && filters.status !== 'all') {
    query = query.eq('status', filters.status);
  }

  if (filters.source && filters.source !== 'all') {
    query = query.eq('source_code', filters.source);
  }

  if (filters.payment_status && filters.payment_status !== 'all') {
    query = query.eq('payment_status', filters.payment_status);
  }

  if (filters.search && filters.search.trim()) {
    const q = filters.search.replace(/[%(),]/g, ' ').trim();
    if (q) {
      query = query.or(`code.ilike.%${q}%,guest_name.ilike.%${q}%,ota_reference.ilike.%${q}%`);
    }
  }

  query = query.order('check_in', { ascending: false }).range(fromIndex, toIndex);

  const { data, error, count } = await query;
  if (error) throw error;

  return {
    bookings: data || [],
    total: count || 0,
  };
}

export async function fetchAllBookingsForExport(filters: BookingFilters = {}): Promise<BookingOverview[]> {
  if (!supabase) throw new Error('Supabase not configured');

  let query = supabase.from('booking_overview').select('*');

  if (filters.to) {
    query = query.lt('check_in', filters.to);
  }
  if (filters.from) {
    query = query.gt('check_out', filters.from);
  }
  if (filters.status && filters.status !== 'all') {
    query = query.eq('status', filters.status);
  }
  if (filters.source && filters.source !== 'all') {
    query = query.eq('source_code', filters.source);
  }
  if (filters.payment_status && filters.payment_status !== 'all') {
    query = query.eq('payment_status', filters.payment_status);
  }
  if (filters.search && filters.search.trim()) {
    const q = filters.search.replace(/[%(),]/g, ' ').trim();
    if (q) {
      query = query.or(`code.ilike.%${q}%,guest_name.ilike.%${q}%,ota_reference.ilike.%${q}%`);
    }
  }

  query = query.order('check_in', { ascending: false });

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function fetchBooking(id: string): Promise<BookingOverview> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('booking_overview')
    .select('*')
    .eq('id', id)
    .single();

  if (error) throw error;
  return data;
}

export async function createBooking(
  input: BookingInsert,
  firstPayment?: {
    amount: number;
    method: 'cash' | 'transfer' | 'app' | 'other';
    reference?: string;
    notes?: string;
    paid_on?: string;
  }
): Promise<{ booking: Booking; paymentError?: Error }> {
  if (!supabase) throw new Error('Supabase not configured');

  const normalizedInput: BookingInsert = {
    ...input,
    due_date: resolveEnforcedBookingDueDate({
      sourceCode: input.source_code,
      checkIn: input.check_in,
      requestedDueDate: input.due_date,
    }),
  };

  const { data: booking, error: bookingErr } = await supabase
    .from('bookings')
    .insert(normalizedInput)
    .select()
    .single();

  if (bookingErr) throw bookingErr;

  let paymentError: Error | undefined;

  if (firstPayment && firstPayment.amount > 0) {
    const enforcedPaidOn = resolveEnforcedPaymentDate({
      method: firstPayment.method,
      bookingCheckIn: booking.check_in,
      requestedPaidOn: firstPayment.paid_on,
    });

    const { error: pErr } = await supabase.from('payments').insert({
      booking_id: booking.id,
      paid_on: enforcedPaidOn,
      amount: firstPayment.amount,
      method: firstPayment.method,
      reference: firstPayment.reference || null,
      notes: firstPayment.notes || null,
    });

    if (pErr) {
      console.error('Failed to create first payment:', pErr);
      paymentError = pErr;
    }
  }

  return { booking, paymentError };
}

export async function updateBooking(id: string, updates: BookingUpdate): Promise<Booking> {
  if (!supabase) throw new Error('Supabase not configured');

  const normalizedUpdates: BookingUpdate = { ...updates };
  if (
    normalizedUpdates.source_code &&
    isOtaSource(normalizedUpdates.source_code) &&
    normalizedUpdates.check_in
  ) {
    normalizedUpdates.due_date = normalizedUpdates.check_in;
  }

  const { data, error } = await supabase
    .from('bookings')
    .update(normalizedUpdates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;

  let finalBooking = data;

  // Enforce OTA due_date === check_in even on partial updates (e.g., check_in-only or source_code-only edits)
  if (
    isOtaSource(finalBooking.source_code) &&
    finalBooking.check_in &&
    finalBooking.due_date !== finalBooking.check_in
  ) {
    const { data: dueSynced } = await supabase
      .from('bookings')
      .update({ due_date: finalBooking.check_in })
      .eq('id', id)
      .select()
      .single();
    if (dueSynced) {
      finalBooking = dueSynced;
    }
  }

  // Keep existing app/OTA payments aligned with the booking's arrival date when check_in or source changes
  if (
    (updates.check_in !== undefined || updates.source_code !== undefined) &&
    finalBooking.check_in
  ) {
    const { error: syncErr } = await supabase
      .from('payments')
      .update({ paid_on: finalBooking.check_in })
      .eq('booking_id', finalBooking.id)
      .eq('method', 'app')
      .neq('paid_on', finalBooking.check_in);

    if (syncErr) {
      console.warn('Could not sync app payment dates to updated check_in:', syncErr);
    }
  }

  return finalBooking;
}

export async function deleteBooking(id: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.from('bookings').delete().eq('id', id);
  if (error) throw error;
}

export async function clearNeedsReview(id: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase
    .from('bookings')
    .update({ needs_review: false })
    .eq('id', id);

  if (error) throw error;
}

export async function fetchBookingAuditLog(bookingId: string): Promise<AuditLogEntry[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('audit_log')
    .select('*')
    .or(`row_id.eq.${bookingId},new_data->>booking_id.eq.${bookingId},old_data->>booking_id.eq.${bookingId}`)
    .order('at', { ascending: false });

  if (error) throw error;
  return data || [];
}

export interface DuplicateBookingMatch {
  id: string;
  code: string;
  guest_name: string | null;
  unit_name: string | null;
  check_in: string;
  check_out: string;
  source_code: string | null;
  ota_reference: string | null;
  total_amount: number;
  status: string;
  matchType: 'reference' | 'guest_and_date' | 'both';
}

export async function findPotentialDuplicateBookings(params: {
  guestId?: string | null;
  guestName?: string | null;
  checkIn: string;
  sourceCode: string;
  otaReference?: string | null;
  excludeBookingId?: string;
}): Promise<DuplicateBookingMatch[]> {
  if (!supabase) return [];
  const { guestId, guestName, checkIn, sourceCode, otaReference, excludeBookingId } = params;
  const trimmedRef = (otaReference || '').trim();
  const hasRef = sourceCode !== 'walk_in' && trimmedRef.length > 0;
  const hasGuestAndDate = Boolean((guestId || (guestName && guestName.trim())) && checkIn && checkIn.length >= 10);

  if (!hasRef && !hasGuestAndDate) return [];

  const matches = new Map<string, DuplicateBookingMatch>();

  if (hasRef) {
    let refQuery = supabase
      .from('booking_overview')
      .select('id, code, guest_id, guest_name, unit_name, check_in, check_out, source_code, ota_reference, total_amount, status')
      .eq('source_code', sourceCode)
      .eq('ota_reference', trimmedRef)
      .neq('status', 'cancelled')
      .limit(10);

    if (excludeBookingId) {
      refQuery = refQuery.neq('id', excludeBookingId);
    }

    const { data, error } = await refQuery;
    if (!error && data) {
      for (const row of data) {
        if (!row.id) continue;
        matches.set(row.id, {
          id: row.id,
          code: row.code || '',
          guest_name: row.guest_name,
          unit_name: row.unit_name,
          check_in: row.check_in || '',
          check_out: row.check_out || '',
          source_code: row.source_code,
          ota_reference: row.ota_reference,
          total_amount: Number(row.total_amount || 0),
          status: row.status || '',
          matchType: 'reference',
        });
      }
    }
  }

  if (hasGuestAndDate) {
    let dayQuery = supabase
      .from('booking_overview')
      .select('id, code, guest_id, guest_name, unit_name, check_in, check_out, source_code, ota_reference, total_amount, status')
      .eq('check_in', checkIn)
      .eq('source_code', sourceCode)
      .neq('status', 'cancelled')
      .limit(50);

    if (excludeBookingId) {
      dayQuery = dayQuery.neq('id', excludeBookingId);
    }

    const { data, error } = await dayQuery;
    if (!error && data) {
      for (const row of data) {
        if (!row.id) continue;
        const isSameGuest =
          (Boolean(guestId) && row.guest_id === guestId) ||
          doesGuestNameLookDuplicate(guestName, row.guest_name);
        if (!isSameGuest) continue;

        const existing = matches.get(row.id);
        if (existing) {
          existing.matchType = 'both';
        } else {
          matches.set(row.id, {
            id: row.id,
            code: row.code || '',
            guest_name: row.guest_name,
            unit_name: row.unit_name,
            check_in: row.check_in || '',
            check_out: row.check_out || '',
            source_code: row.source_code,
            ota_reference: row.ota_reference,
            total_amount: Number(row.total_amount || 0),
            status: row.status || '',
            matchType: 'guest_and_date',
          });
        }
      }
    }
  }

  return Array.from(matches.values());
}

export async function fetchExpiredPaidBookings(referenceDate: string): Promise<BookingOverview[]> {
  if (!supabase || !referenceDate) return [];
  const { data, error } = await supabase
    .from('booking_overview')
    .select('*')
    .in('status', ['confirmed', 'checked_in'])
    .lt('check_out', referenceDate)
    .lte('balance', 0)
    .order('check_out', { ascending: true })
    .limit(200);

  if (error) throw error;
  return (data || []) as BookingOverview[];
}

export async function closeExpiredPaidBookings(ids: string[]): Promise<number> {
  if (!supabase) throw new Error('Supabase not configured');
  if (ids.length === 0) return 0;

  const { error } = await supabase
    .from('bookings')
    .update({ status: 'checked_out' })
    .in('id', ids)
    .in('status', ['confirmed', 'checked_in']);

  if (error) throw error;
  return ids.length;
}

export function useExpiredPaidBookings(referenceDate: string) {
  return useQuery({
    queryKey: ['bookings', 'expired-paid', referenceDate],
    queryFn: () => fetchExpiredPaidBookings(referenceDate),
    enabled: Boolean(referenceDate),
    staleTime: 1000 * 60 * 2,
  });
}

export function useCloseExpiredPaidBookings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: closeExpiredPaidBookings,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
      queryClient.invalidateQueries({ queryKey: ['available-units'] });
      broadcastDataChange('bookings');
    },
  });
}

export function useBookingSources() {
  return useQuery({
    queryKey: ['booking-sources'],
    queryFn: fetchBookingSources,
    staleTime: (query) =>
      Array.isArray(query.state.data) && query.state.data.length === 0
        ? 0
        : 1000 * 60 * 30, // 30 min — sources rarely change, unless empty
  });
}

export function useBookings(filters: BookingFilters = {}) {
  return useQuery({
    queryKey: ['bookings', filters],
    queryFn: () => listBookings(filters),
  });
}

export function useBooking(id: string | undefined) {
  return useQuery({
    queryKey: ['booking', id],
    queryFn: () => (id ? fetchBooking(id) : Promise.reject('No booking ID')),
    enabled: Boolean(id),
  });
}

export function useBookingAuditLog(bookingId: string | undefined) {
  return useQuery({
    queryKey: ['booking-audit', bookingId],
    queryFn: () => (bookingId ? fetchBookingAuditLog(bookingId) : Promise.resolve([])),
    enabled: Boolean(bookingId),
  });
}

export function useCreateBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      input,
      firstPayment,
    }: {
      input: BookingInsert;
      firstPayment?: {
        amount: number;
        method: 'cash' | 'transfer' | 'app' | 'other';
        reference?: string;
        notes?: string;
        paid_on?: string;
      };
    }) => createBooking(input, firstPayment),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-arrivals-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-departures-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-inhouse-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-unpaid-today'] });
      queryClient.invalidateQueries({ queryKey: ['today'] });
      queryClient.invalidateQueries({ queryKey: ['units', 'available'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily'] });
      queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
      queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
      broadcastDataChange('bookings');
    },
  });
}

export function useUpdateBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: BookingUpdate }) =>
      updateBooking(id, updates),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['booking', variables.id] });
      queryClient.invalidateQueries({ queryKey: ['payments', variables.id] });
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-arrivals-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-departures-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-inhouse-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-unpaid-today'] });
      queryClient.invalidateQueries({ queryKey: ['today'] });
      queryClient.invalidateQueries({ queryKey: ['units', 'available'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily'] });
      queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
      queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
      broadcastDataChange('bookings');
      if (variables.updates.check_in !== undefined || variables.updates.source_code !== undefined) {
        broadcastDataChange('payments');
      }
    },
  });
}

export function useUpdateBookingSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ code, updates }: { code: string; updates: Partial<BookingSource> }) =>
      updateBookingSource(code, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['booking-sources'] });
      broadcastDataChange('units');
    },
  });
}

export function useDeleteBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteBooking,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-arrivals-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-departures-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-inhouse-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-unpaid-today'] });
      queryClient.invalidateQueries({ queryKey: ['today'] });
      queryClient.invalidateQueries({ queryKey: ['units', 'available'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily'] });
      queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
      queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
      broadcastDataChange('bookings');
    },
  });
}
