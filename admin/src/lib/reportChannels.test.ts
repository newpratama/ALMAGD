import { describe, expect, it } from 'vitest';
import {
  buildChannelBreakdown,
  filterOperationalRowsByPayment,
  formatUnitNameForLang,
} from './reportChannels';

describe('reportChannels', () => {
  it('splits walk-in payments into cash and transfer buckets and separates each OTA app', () => {
    const result = buildChannelBreakdown([
      { amount: 1_500_000, method: 'cash', bookingId: 'b1', sourceCode: 'walk_in', nights: 2 },
      { amount: 500_000, method: 'cash', bookingId: 'b1', sourceCode: 'walk_in', nights: 2 },
      { amount: 3_000_000, method: 'transfer', bookingId: 'b2', sourceCode: 'walk_in', nights: 3 },
      { amount: 2_200_000, method: 'app', bookingId: 'b3', sourceCode: 'booking', nights: 2 },
      { amount: 1_800_000, method: 'app', bookingId: 'b4', sourceCode: 'tiket', nights: 1 },
      { amount: 1_000_000, method: 'app', bookingId: 'b5', sourceCode: 'agoda', nights: 1 },
      { amount: 1_500_000, method: 'app', bookingId: 'b6', sourceCode: 'trip', nights: 2 },
    ]);

    expect(result.total).toBe(11_500_000);
    // Backwards-compatible bySource totals preserved
    expect(result.bySource.walk_in).toBe(5_000_000);
    expect(result.bySource.booking).toBe(2_200_000);
    expect(result.bySource.tiket).toBe(1_800_000);
    expect(result.bySource.agoda).toBe(1_000_000);
    expect(result.bySource.trip).toBe(1_500_000);

    // Cash & Transfer split
    const cashBucket = result.buckets.find((b) => b.key === 'cash');
    const transferBucket = result.buckets.find((b) => b.key === 'transfer');
    const bookingBucket = result.buckets.find((b) => b.key === 'app:booking');
    const tiketBucket = result.buckets.find((b) => b.key === 'app:tiket');
    const agodaBucket = result.buckets.find((b) => b.key === 'app:agoda');
    const tripBucket = result.buckets.find((b) => b.key === 'app:trip');

    expect(cashBucket).toMatchObject({ collected: 2_000_000, bookings: 1, nights: 2, paymentsCount: 2 });
    expect(transferBucket).toMatchObject({ collected: 3_000_000, bookings: 1, nights: 3, paymentsCount: 1 });
    expect(bookingBucket).toMatchObject({ collected: 2_200_000, bookings: 1, nights: 2, appCode: 'booking' });
    expect(tiketBucket).toMatchObject({ collected: 1_800_000, bookings: 1, nights: 1, appCode: 'tiket' });
    expect(agodaBucket).toMatchObject({ collected: 1_000_000, bookings: 1, nights: 1, appCode: 'agoda' });
    expect(tripBucket).toMatchObject({ collected: 1_500_000, bookings: 1, nights: 2, appCode: 'trip' });

    // Sum of all buckets equals total
    const bucketSum = result.buckets.reduce((s, b) => s + b.collected, 0);
    expect(bucketSum).toBe(result.total);
  });

  it('filters operational rows by cash, transfer, all apps, and specific app accurately', () => {
    const rows = [
      {
        id: 'r1',
        isVacant: false,
        sourceCode: 'walk_in',
        todayCollected: 2_500_000,
        payments: [
          { id: 'p1', amount: 1_000_000, method: 'cash', seq: 1 },
          { id: 'p2', amount: 1_500_000, method: 'transfer', seq: 2 },
        ],
      },
      {
        id: 'r2',
        isVacant: false,
        sourceCode: 'booking',
        todayCollected: 3_000_000,
        payments: [{ id: 'p3', amount: 3_000_000, method: 'app', seq: 1 }],
      },
      {
        id: 'r3',
        isVacant: false,
        sourceCode: 'tiket',
        todayCollected: 1_200_000,
        payments: [{ id: 'p4', amount: 1_200_000, method: 'app', seq: 1 }],
      },
      {
        id: 'r4',
        isVacant: true,
        sourceCode: 'walk_in',
        todayCollected: 0,
        payments: [],
      },
    ];

    // All returns untouched rows
    expect(filterOperationalRowsByPayment(rows, 'all')).toHaveLength(4);

    // Cash only keeps r1 with ONLY cash payment & cash total
    const cashRows = filterOperationalRowsByPayment(rows, 'cash');
    expect(cashRows).toHaveLength(1);
    expect(cashRows[0].id).toBe('r1');
    expect(cashRows[0].todayCollected).toBe(1_000_000);
    expect(cashRows[0].payments).toHaveLength(1);

    // Transfer only keeps r1 with ONLY transfer payment & transfer total
    const transferRows = filterOperationalRowsByPayment(rows, 'transfer');
    expect(transferRows).toHaveLength(1);
    expect(transferRows[0].todayCollected).toBe(1_500_000);

    // All apps keeps Booking.com and Tiket.com
    const allAppRows = filterOperationalRowsByPayment(rows, 'app', 'all');
    expect(allAppRows.map((r) => r.id)).toEqual(['r2', 'r3']);

    // Specific app: Booking.com only
    const bookingOnly = filterOperationalRowsByPayment(rows, 'app', 'booking');
    expect(bookingOnly.map((r) => r.id)).toEqual(['r2']);
    expect(bookingOnly[0].todayCollected).toBe(3_000_000);

    // Specific app: Tiket.com only
    const tiketOnly = filterOperationalRowsByPayment(rows, 'app', 'tiket');
    expect(tiketOnly.map((r) => r.id)).toEqual(['r3']);
  });

  it('localizes Indonesian unit names cleanly in Arabic mode and preserves Indonesian mode', () => {
    expect(formatUnitNameForLang('Villa 12', 'ar')).toBe('فيلا 12');
    expect(formatUnitNameForLang('Villa 5 - Kamar 2', 'ar')).toBe('فيلا 5 - غرفة 2');
    expect(formatUnitNameForLang('Kamar Lepas 3', 'ar')).toBe('غرفة مستقلة 3');
    expect(formatUnitNameForLang('Villa 12', 'id')).toBe('Villa 12');
    expect(formatUnitNameForLang('Kamar Lepas 3', 'id')).toBe('Kamar Lepas 3');
  });
});
