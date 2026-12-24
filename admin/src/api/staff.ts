import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { Database } from '../lib/database.types';
import type { StaffRole } from '../lib/staffAuth';

export type StaffMember = Database['public']['Tables']['staff']['Row'];
export type StaffInsert = Database['public']['Tables']['staff']['Insert'];
export type StaffUpdate = Database['public']['Tables']['staff']['Update'];

export interface ManagedStaffMember {
  id: string;
  full_name: string;
  username: string | null;
  role: StaffRole;
  active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  email: string | null;
}

export class StaffEdgeError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message || code);
    this.code = code;
  }
}

async function invokeManageStaff<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.functions.invoke('manage-staff', { body });
  if (error) {
    // Try extracting JSON error code from FunctionsHttpError context
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') {
        const errBody = (await ctx.json()) as { error?: string };
        if (errBody?.error) {
          throw new StaffEdgeError(errBody.error);
        }
      }
    } catch (inner) {
      if (inner instanceof StaffEdgeError) throw inner;
    }
    throw error;
  }
  if (data && typeof data === 'object' && 'error' in data && data.error) {
    throw new StaffEdgeError(String(data.error));
  }
  return data as T;
}

export async function fetchStaffList(): Promise<StaffMember[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('staff')
    .select('*')
    .eq('active', true)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return data || [];
}

export async function fetchAllStaffList(): Promise<ManagedStaffMember[]> {
  if (!supabase) throw new Error('Supabase not configured');
  try {
    const res = await invokeManageStaff<{ staff: ManagedStaffMember[] }>({ action: 'list' });
    return res.staff || [];
  } catch {
    // Graceful fallback if manage-staff Edge Function isn't deployed yet
    const { data, error } = await supabase
      .from('staff')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data || []).map((row) => ({
      id: row.id,
      full_name: row.full_name,
      username: row.username ?? null,
      role: (row.role as StaffRole) || 'reception',
      active: row.active,
      must_change_password: Boolean(row.must_change_password),
      last_login_at: row.last_login_at ?? null,
      created_at: row.created_at,
      email: null,
    }));
  }
}

export async function createStaffAccount(input: {
  full_name: string;
  username: string;
  password: string;
  role: StaffRole;
  email?: string | null;
  must_change_password: boolean;
}): Promise<ManagedStaffMember> {
  const res = await invokeManageStaff<{ staff: ManagedStaffMember }>({
    action: 'create',
    full_name: input.full_name,
    username: input.username,
    password: input.password,
    role: input.role,
    email: input.email || undefined,
    must_change_password: input.must_change_password,
  });
  return res.staff;
}

export async function updateStaffAccount(input: {
  id: string;
  full_name: string;
  username: string;
  role: StaffRole;
  email?: string | null;
}): Promise<ManagedStaffMember> {
  const res = await invokeManageStaff<{ staff: ManagedStaffMember }>({
    action: 'update',
    id: input.id,
    full_name: input.full_name,
    username: input.username,
    role: input.role,
    email: input.email || undefined,
  });
  return res.staff;
}

export async function resetStaffPassword(input: {
  id: string;
  password: string;
  must_change_password: boolean;
}): Promise<void> {
  await invokeManageStaff<{ ok: boolean }>({
    action: 'reset_password',
    id: input.id,
    password: input.password,
    must_change_password: input.must_change_password,
  });
}

export async function toggleStaffActive(input: {
  id: string;
  active: boolean;
}): Promise<ManagedStaffMember> {
  const res = await invokeManageStaff<{ staff: ManagedStaffMember }>({
    action: 'toggle_active',
    id: input.id,
    active: input.active,
  });
  return res.staff;
}

export async function completeOwnPasswordChange(): Promise<void> {
  await invokeManageStaff<{ ok: boolean }>({ action: 'complete_password_change' });
}

export async function createStaff(input: StaffInsert): Promise<StaffMember> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.from('staff').insert(input).select().single();
  if (error) throw error;
  return data;
}

export async function updateStaff(id: string, updates: StaffUpdate): Promise<StaffMember> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('staff')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export function useStaffList() {
  return useQuery({
    queryKey: ['staff'],
    queryFn: fetchStaffList,
  });
}

export function useManagedStaffList() {
  return useQuery({
    queryKey: ['staff', 'managed'],
    queryFn: fetchAllStaffList,
  });
}

export function useCreateStaffAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createStaffAccount,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff'] });
    },
  });
}

export function useUpdateStaffAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: updateStaffAccount,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff'] });
    },
  });
}

export function useResetStaffPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: resetStaffPassword,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff'] });
    },
  });
}

export function useToggleStaffActive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: toggleStaffActive,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff'] });
    },
  });
}

export function useCreateStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createStaff,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['staff'] });
    },
  });
}

export function useUpdateStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: StaffUpdate }) =>
      updateStaff(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['staff'] });
    },
  });
}
