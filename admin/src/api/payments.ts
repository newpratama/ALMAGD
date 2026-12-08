import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { broadcastDataChange } from '../lib/broadcast';
import { isAppPaymentDateLocked, resolveEnforcedPaymentDate } from '../lib/bookingHelpers';
import type { Database } from '../lib/database.types';

export type Payment = Database['public']['Tables']['payments']['Row'];
export type PaymentInsert = Database['public']['Tables']['payments']['Insert'];
export type PaymentUpdate = Database['public']['Tables']['payments']['Update'];

export async function fetchPayments(bookingId: string): Promise<Payment[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('payments')
    .select('*')
    .eq('booking_id', bookingId)
    .order('paid_on', { ascending: true })
    .order('created_at', { ascending: true });

  if (error) throw error;
  return data || [];
}

export async function createPayment(input: PaymentInsert): Promise<Payment> {
  if (!supabase) throw new Error('Supabase not configured');

  let normalizedInput: PaymentInsert = input;
  if ((input.method || '').toLowerCase() === 'app' && input.booking_id) {
    const { data: booking } = await supabase
      .from('bookings')
      .select('check_in')
      .eq('id', input.booking_id)
      .single();

    if (booking?.check_in) {
      normalizedInput = {
        ...input,
        paid_on: resolveEnforcedPaymentDate({
          method: input.method,
          bookingCheckIn: booking.check_in,
          requestedPaidOn: input.paid_on,
        }),
      };
    }
  }

  const { data, error } = await supabase
    .from('payments')
    .insert(normalizedInput)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updatePayment(id: string, updates: PaymentUpdate): Promise<Payment> {
  if (!supabase) throw new Error('Supabase not configured');

  let normalizedUpdates: PaymentUpdate = updates;
  if (updates.method !== undefined || updates.paid_on !== undefined) {
    const { data: existing } = await supabase
      .from('payments')
      .select('method, booking_id, bookings(check_in)')
      .eq('id', id)
      .single();

    if (existing) {
      const effectiveMethod = updates.method ?? existing.method;
      const bookingCheckIn = (existing.bookings as { check_in?: string | null } | null)?.check_in;
      if (isAppPaymentDateLocked(effectiveMethod, bookingCheckIn) && bookingCheckIn) {
        normalizedUpdates = {
          ...updates,
          paid_on: bookingCheckIn,
        };
      }
    }
  }

  const { data, error } = await supabase
    .from('payments')
    .update(normalizedUpdates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function deletePayment(id: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.from('payments').delete().eq('id', id);
  if (error) throw error;
}

export async function deleteBookingPayments(bookingId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.from('payments').delete().eq('booking_id', bookingId);
  if (error) throw error;
}

export function usePayments(bookingId: string | undefined) {
  return useQuery({
    queryKey: ['payments', bookingId],
    queryFn: () => (bookingId ? fetchPayments(bookingId) : Promise.resolve([])),
    enabled: Boolean(bookingId),
  });
}

export function useCreatePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createPayment,
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['payments', variables.booking_id] });
      queryClient.invalidateQueries({ queryKey: ['booking', variables.booking_id] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['today'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily'] });
      queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
      queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
      broadcastDataChange('payments');
    },
  });
}

export function useUpdatePayment(bookingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: PaymentUpdate }) =>
      updatePayment(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments', bookingId] });
      queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['today'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily'] });
      queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
      queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
      broadcastDataChange('payments');
    },
  });
}

export function useDeletePayment(bookingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deletePayment,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments', bookingId] });
      queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['today'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily'] });
      queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
      queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
      queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
      broadcastDataChange('payments');
    },
  });
}
