import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { broadcastDataChange } from '../lib/broadcast';
import {
  extractGuestSearchTokens,
  normalizeGuestPhone,
  rankSimilarGuests,
  type SimilarGuestMatch,
} from '../lib/guestSimilarity';
import type { Database } from '../lib/database.types';

export type Guest = Database['public']['Tables']['guests']['Row'];
export type GuestInsert = Database['public']['Tables']['guests']['Insert'];
export type GuestUpdate = Database['public']['Tables']['guests']['Update'];
export type BookingOverview = Database['public']['Views']['booking_overview']['Row'];

export interface GuestListItem extends Guest {
  bookings?: { id: string; check_in: string; status: string }[];
}

function sanitizeSearchQuery(q: string): string {
  // Escape commas, parentheses, and percent signs for PostgREST .or() filter
  return q.replace(/[%(),]/g, ' ').trim();
}

export async function searchGuests(q: string): Promise<GuestListItem[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const cleaned = sanitizeSearchQuery(q);

  if (cleaned.length < 2) {
    const { data, error } = await supabase
      .from('guests')
      .select('*, bookings(id, check_in, status)')
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw error;
    return (data as unknown as GuestListItem[]) || [];
  }

  const tokens = extractGuestSearchTokens(cleaned);
  const orClauses: string[] = [
    `full_name.ilike.%${cleaned}%`,
    `phone.ilike.%${cleaned}%`,
    `id_number.ilike.%${cleaned}%`,
  ];
  for (const tok of tokens) {
    if (tok !== cleaned) {
      orClauses.push(`full_name.ilike.%${tok}%`);
    }
  }
  const phoneDigits = normalizeGuestPhone(cleaned);
  if (phoneDigits.length >= 6) {
    orClauses.push(`phone.ilike.%${phoneDigits.slice(-8)}%`);
  }

  const { data, error } = await supabase
    .from('guests')
    .select('*, bookings(id, check_in, status)')
    .or(orClauses.join(','))
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) throw error;
  const rows = (data as unknown as GuestListItem[]) || [];

  // Rank exact/closest matches to the top while preserving all returned candidates
  const ranked = rankSimilarGuests(
    { fullName: cleaned, phone: cleaned, idNumber: cleaned },
    rows,
    30
  );
  const rankedIds = new Set(ranked.map((r) => r.guest.id));
  return [...ranked.map((r) => r.guest), ...rows.filter((r) => !rankedIds.has(r.id))].slice(0, 20);
}

export async function findSimilarGuests(params: {
  fullName?: string | null;
  phone?: string | null;
  idNumber?: string | null;
  excludeGuestId?: string;
}): Promise<SimilarGuestMatch<GuestListItem>[]> {
  if (!supabase) return [];

  const orClauses: string[] = [];
  const nameTokens = extractGuestSearchTokens(params.fullName || '');
  for (const tok of nameTokens) {
    orClauses.push(`full_name.ilike.%${tok}%`);
  }

  const phoneDigits = normalizeGuestPhone(params.phone);
  if (phoneDigits.length >= 7) {
    orClauses.push(`phone.ilike.%${phoneDigits.slice(-8)}%`);
  }

  const cleanedId = sanitizeSearchQuery(params.idNumber || '');
  if (cleanedId.length >= 5) {
    orClauses.push(`id_number.ilike.%${cleanedId}%`);
  }

  if (orClauses.length === 0) return [];

  let query = supabase
    .from('guests')
    .select('*, bookings(id, check_in, status)')
    .or(orClauses.join(','))
    .order('created_at', { ascending: false })
    .limit(40);

  if (params.excludeGuestId) {
    query = query.neq('id', params.excludeGuestId);
  }

  const { data, error } = await query;
  if (error || !data) return [];

  return rankSimilarGuests(
    {
      fullName: params.fullName,
      phone: params.phone,
      idNumber: params.idNumber,
      excludeGuestId: params.excludeGuestId,
    },
    data as unknown as GuestListItem[],
    5
  );
}

export async function fetchGuest(id: string): Promise<Guest> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('guests')
    .select('*')
    .eq('id', id)
    .single();

  if (error) throw error;
  return data;
}

export async function fetchGuestHistory(guestId: string): Promise<BookingOverview[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('booking_overview')
    .select('*')
    .eq('guest_id', guestId)
    .order('check_in', { ascending: false });

  if (error) throw error;
  return data || [];
}

export async function createGuest(input: GuestInsert): Promise<Guest> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('guests')
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateGuest(id: string, updates: GuestUpdate): Promise<Guest> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('guests')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function deleteGuest(id: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.from('guests').delete().eq('id', id);
  if (error) throw error;
}

export async function fetchAllGuestsForDuplicateScan(): Promise<GuestListItem[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('guests')
    .select('*, bookings(id, check_in, status)')
    .order('created_at', { ascending: false })
    .limit(1000);

  if (error) throw error;
  return (data as unknown as GuestListItem[]) || [];
}

/**
 * Safely merges duplicate guest rows into a single primary guest:
 * 1. Preserves any non-empty phone/email/nationality/id_number/id_photo_path/tags/notes on primary
 * 2. Reassigns all bookings from duplicateIds -> primaryId
 * 3. Deletes duplicate guest rows
 */
export async function mergeDuplicateGuests(params: {
  primaryGuest: Guest;
  duplicates: Guest[];
}): Promise<{ movedBookings: number; deletedCount: number }> {
  if (!supabase) throw new Error('Supabase not configured');
  const { primaryGuest, duplicates } = params;
  const dupIds = duplicates.map((d) => d.id).filter((id) => id !== primaryGuest.id);
  if (dupIds.length === 0) return { movedBookings: 0, deletedCount: 0 };

  const mergedTags = Array.from(
    new Set([
      ...(primaryGuest.tags || []),
      ...duplicates.flatMap((d) => d.tags || []),
    ])
  );
  const mergedNotes = [primaryGuest.notes, ...duplicates.map((d) => d.notes)]
    .map((n) => (n || '').trim())
    .filter(Boolean);
  const uniqueNotes = Array.from(new Set(mergedNotes)).join('\n');

  const updates: GuestUpdate = {
    phone: primaryGuest.phone || duplicates.find((d) => d.phone)?.phone || null,
    email: primaryGuest.email || duplicates.find((d) => d.email)?.email || null,
    nationality:
      primaryGuest.nationality || duplicates.find((d) => d.nationality)?.nationality || null,
    id_type: primaryGuest.id_type || duplicates.find((d) => d.id_type)?.id_type || null,
    id_number: primaryGuest.id_number || duplicates.find((d) => d.id_number)?.id_number || null,
    id_photo_path:
      primaryGuest.id_photo_path || duplicates.find((d) => d.id_photo_path)?.id_photo_path || null,
    tags: mergedTags,
    notes: uniqueNotes || null,
  };

  await updateGuest(primaryGuest.id, updates);

  const { data: movedRows, error: moveErr } = await supabase
    .from('bookings')
    .update({ guest_id: primaryGuest.id })
    .in('guest_id', dupIds)
    .select('id');

  if (moveErr) throw moveErr;

  const { error: delErr } = await supabase.from('guests').delete().in('id', dupIds);
  if (delErr) throw delErr;

  return {
    movedBookings: movedRows?.length || 0,
    deletedCount: dupIds.length,
  };
}

export function useMergeDuplicateGuests() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: mergeDuplicateGuests,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['guests'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
      broadcastDataChange('guests');
    },
  });
}

export async function uploadGuestIdPhoto(guestId: string, file: File): Promise<string> {
  if (!supabase) throw new Error('Supabase not configured');
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const filePath = `guest-ids/${guestId}/${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from('guest-ids')
    .upload(filePath, file, {
      cacheControl: '3600',
      upsert: false,
    });

  if (uploadError) throw uploadError;

  // Update guest row with the new photo path
  await updateGuest(guestId, { id_photo_path: filePath });

  return filePath;
}

export async function getGuestIdPhotoUrl(path: string): Promise<string> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.storage
    .from('guest-ids')
    .createSignedUrl(path, 60);

  if (error) throw error;
  return data.signedUrl;
}

export async function deleteGuestIdPhoto(guestId: string, path: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error: storageError } = await supabase.storage
    .from('guest-ids')
    .remove([path]);

  if (storageError) throw storageError;

  await updateGuest(guestId, { id_photo_path: null });
}

export function useGuests(search = '') {
  return useQuery({
    queryKey: ['guests', search],
    queryFn: () => searchGuests(search),
  });
}

export function useGuest(id: string | undefined) {
  return useQuery({
    queryKey: ['guest', id],
    queryFn: () => (id ? fetchGuest(id) : Promise.reject('No guest ID')),
    enabled: Boolean(id),
  });
}

export function useGuestHistory(guestId: string | undefined) {
  return useQuery({
    queryKey: ['guest-history', guestId],
    queryFn: () => (guestId ? fetchGuestHistory(guestId) : Promise.resolve([])),
    enabled: Boolean(guestId),
  });
}

export function useCreateGuest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createGuest,
    onSuccess: (created) => {
      queryClient.setQueryData(['guest', created.id], created);
      queryClient.invalidateQueries({ queryKey: ['guests'] });
      broadcastDataChange('guests');
    },
  });
}

export function useUpdateGuest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: GuestUpdate }) =>
      updateGuest(id, updates),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['guests'] });
      queryClient.invalidateQueries({ queryKey: ['guest', variables.id] });
      broadcastDataChange('guests');
    },
  });
}

export function useDeleteGuest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteGuest,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['guests'] });
      broadcastDataChange('guests');
    },
  });
}
