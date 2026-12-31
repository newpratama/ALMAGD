import React, { useEffect, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import {
  subscribeToCrossTabSync,
  isRecentLocalMutation,
  type SyncDomain,
} from '../../lib/broadcast';
import { encryptedCache } from '../../lib/encryptedStorage';
import { useAuth } from '../../auth/AuthProvider';

function invalidateDomainQueries(queryClient: QueryClient, domain: SyncDomain) {
  if (domain === 'all') {
    void queryClient.invalidateQueries();
    return;
  }

  if (domain === 'bookings') {
    void queryClient.invalidateQueries({ queryKey: ['bookings'] });
    void queryClient.invalidateQueries({ queryKey: ['booking'] });
    void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    void queryClient.invalidateQueries({ queryKey: ['today'] });
    void queryClient.invalidateQueries({ queryKey: ['units', 'available'] });
    void queryClient.invalidateQueries({ queryKey: ['report-daily'] });
    void queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
    void queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
    void queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
    return;
  }

  if (domain === 'payments') {
    void queryClient.invalidateQueries({ queryKey: ['payments'] });
    void queryClient.invalidateQueries({ queryKey: ['booking'] });
    void queryClient.invalidateQueries({ queryKey: ['bookings'] });
    void queryClient.invalidateQueries({ queryKey: ['today'] });
    void queryClient.invalidateQueries({ queryKey: ['report-daily'] });
    void queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
    void queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
    void queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
    return;
  }

  if (domain === 'guests') {
    void queryClient.invalidateQueries({ queryKey: ['guests'] });
    void queryClient.invalidateQueries({ queryKey: ['guest'] });
    return;
  }

  if (domain === 'units' || domain === 'blocks') {
    void queryClient.invalidateQueries({ queryKey: ['units'] });
    void queryClient.invalidateQueries({ queryKey: ['units', 'available'] });
    void queryClient.invalidateQueries({ queryKey: ['booking-sources'] });
    void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    void queryClient.invalidateQueries({ queryKey: ['today'] });
    void queryClient.invalidateQueries({ queryKey: ['blocks'] });
    return;
  }

  if (domain === 'closing') {
    void queryClient.invalidateQueries({ queryKey: ['daily-close'] });
    void queryClient.invalidateQueries({ queryKey: ['daily-closes'] });
    void queryClient.invalidateQueries({ queryKey: ['archive-files'] });
    return;
  }

  void queryClient.invalidateQueries({ queryKey: [domain] });
}

export const DataSyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const { staff } = useAuth();
  const domainTimersRef = useRef<Map<SyncDomain, ReturnType<typeof setTimeout>>>(new Map());
  const attendanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Initialize encrypted session cache when staff user is active & auto-heal empty reference caches
  useEffect(() => {
    if (staff?.id) {
      void encryptedCache.init(staff.id);
      const cachedSources = queryClient.getQueryData<unknown[]>(['booking-sources']);
      if (Array.isArray(cachedSources) && cachedSources.length === 0) {
        void queryClient.invalidateQueries({ queryKey: ['booking-sources'] });
      }
      const cachedUnits = queryClient.getQueryData<unknown[]>(['units']);
      if (Array.isArray(cachedUnits) && cachedUnits.length === 0) {
        void queryClient.invalidateQueries({ queryKey: ['units'] });
      }
    } else {
      void encryptedCache.clear();
    }
  }, [staff?.id, queryClient]);

  // 1. Cross-tab synchronization via BroadcastChannel (Same browser, multiple tabs)
  useEffect(() => {
    const unsubscribe = subscribeToCrossTabSync((domain: SyncDomain) => {
      invalidateDomainQueries(queryClient, domain);
    });

    return () => {
      unsubscribe();
    };
  }, [queryClient]);

  // 2. Realtime Multi-Device synchronization via Supabase Realtime WebSocket
  // Coalesces per-domain bursts and skips self-echo invalidation right after local mutations.
  useEffect(() => {
    if (!supabase) return;

    const triggerInvalidation = (domain: SyncDomain) => {
      if (isRecentLocalMutation(domain, 1500)) {
        return;
      }

      const prevTimer = domainTimersRef.current.get(domain);
      if (prevTimer) clearTimeout(prevTimer);

      const nextTimer = setTimeout(() => {
        domainTimersRef.current.delete(domain);
        invalidateDomainQueries(queryClient, domain);
      }, 350);

      domainTimersRef.current.set(domain, nextTimer);
    };

    const realtimeChannel = supabase
      .channel('almagd-db-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
        triggerInvalidation('bookings');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => {
        triggerInvalidation('payments');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'guests' }, () => {
        triggerInvalidation('guests');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'units' }, () => {
        triggerInvalidation('units');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'booking_sources' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['booking-sources'] });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_logs' }, () => {
        // Biometric sync uploads in batches: coalesce bursts into one refetch
        if (attendanceTimerRef.current) clearTimeout(attendanceTimerRef.current);
        attendanceTimerRef.current = setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: ['attendance-logs'] });
        }, 500);
      })
      .subscribe();

    return () => {
      for (const timer of domainTimersRef.current.values()) {
        clearTimeout(timer);
      }
      domainTimersRef.current.clear();
      if (attendanceTimerRef.current) {
        clearTimeout(attendanceTimerRef.current);
      }
      if (supabase) {
        void supabase.removeChannel(realtimeChannel);
      }
    };
  }, [queryClient]);

  return <>{children}</>;
};
