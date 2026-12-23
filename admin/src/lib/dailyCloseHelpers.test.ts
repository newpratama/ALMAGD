import { describe, expect, it } from 'vitest';
import type { BookingOverview } from '../api/bookings';
import {
  buildArchiveFileName,
  buildArchiveStoragePath,
  buildCloseCode,
  calculateCashReconciliation,
  computeSha256Hex,
  computeVersionDiffSummary,
  evaluatePreCloseReadiness,
  isDailyCloseTableMissingError,
  type DailyCloseSnapshot,
} from './dailyCloseHelpers';

const makeBooking = (overrides: Partial<BookingOverview> = {}): BookingOverview =>
  ({
    id: 'b-1',
    code: 'B00001',
    guest_name: 'Omar',
    unit_name: 'Villa 1',
    check_in: '2026-12-23',
    check_out: '2026-12-24',
    nights: 1,
    total_amount: 1000000,
    paid: 0,
    balance: 1000000,
    status: 'confirmed',
    payment_status: 'unpaid',
    source_code: 'walk_in',
    needs_review: false,
    ...overrides,
  }) as BookingOverview;

const makeSnapshot = (overrides: Partial<DailyCloseSnapshot> = {}): DailyCloseSnapshot => ({
  schemaVersion: 1,
  businessDate: '2026-12-23',
  closeCode: 'DC-20261223',
  version: 1,
  status: 'closed',
  generatedAt: '2026-12-23T20:00:00Z',
  kpis: {
    roomsTotal: 66,
    roomsOccupied: 30,
    roomsBlocked: 2,
    occupancyRate: 45.45,
    adr: 800000,
    revpar: 363636,
    accruedRevenue: 24000000,
    totalCollected: 15000000,
    refundsTotal: 0,
    arrivalsCount: 5,
    departuresCount: 4,
    inHouseCount: 12,
    cancellationsCount: 1,
    noShowCount: 0,
    unpaidBalanceTotal: 2000000,
  },
  cashier: {
    expectedCash: 5000000,
    countedCash: 5000000,
    cashVariance: 0,
    varianceStatus: 'exact',
    varianceNote: '',
    handoverNotes: '',
  },
  channels: {
    cash: 5000000,
    transfer: 4000000,
    app: 6000000,
    other: 0,
    refunds: 0,
    bySource: { walk_in: 9000000, booking: 6000000 },
  },
  arrivals: [],
  departures: [],
  inHouse: [],
  cancellations: [],
  payments: [],
  unpaidBookings: [],
  exceptions: {
    pendingArrivals: [],
    unclosedDepartures: [],
    overdueStays: [],
    needsReview: [],
  },
  attendance: [],
  auditSummary: [],
  signoff: {
    closedByName: 'Reception',
    closedAt: '2026-12-23T20:00:00Z',
    approvedByName: null,
    approvedAt: null,
  },
  ...overrides,
});

describe('buildCloseCode & archive paths', () => {
  it('formats close code and ISO archive file names/paths consistently', () => {
    expect(buildCloseCode('2026-12-23')).toBe('DC-20261223');

    const dailyName = buildArchiveFileName({
      kind: 'daily',
      periodFrom: '2026-12-23',
      periodTo: '2026-12-23',
      version: 2,
      ext: 'pdf',
    });
    expect(dailyName).toBe('ALMAGD_DailyClose_2026-12-23_DC-20261223-v2.pdf');
    expect(
      buildArchiveStoragePath({ kind: 'daily', businessDateOrFrom: '2026-12-23', fileName: dailyName })
    ).toBe('2026/2026-12/daily/ALMAGD_DailyClose_2026-12-23_DC-20261223-v2.pdf');

    const monthlyName = buildArchiveFileName({
      kind: 'monthly',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-31',
      ext: 'zip',
    });
    expect(monthlyName).toBe('ALMAGD_MonthlyArchive_2026-12.zip');
    expect(
      buildArchiveStoragePath({ kind: 'monthly', businessDateOrFrom: '2026-12-01', fileName: monthlyName })
    ).toBe('2026/2026-12/monthly/ALMAGD_MonthlyArchive_2026-12.zip');

    const annualName = buildArchiveFileName({
      kind: 'annual',
      periodFrom: '2026-01-01',
      periodTo: '2026-12-31',
      ext: 'zip',
    });
    expect(annualName).toBe('ALMAGD_AnnualArchive_2026.zip');
    expect(
      buildArchiveStoragePath({ kind: 'annual', businessDateOrFrom: '2026-01-01', fileName: annualName })
    ).toBe('2026/annual/ALMAGD_AnnualArchive_2026.zip');
  });
});

describe('calculateCashReconciliation', () => {
  it('handles exact, shortage, and overage cash counts', () => {
    expect(
      calculateCashReconciliation({
        expectedCash: 5000000,
        countedCash: 5000000,
        expectedTransfer: 2000000,
        expectedApp: 3000000,
        expectedOther: 0,
        refundsTotal: 0,
      })
    ).toEqual({
      cashVariance: 0,
      varianceStatus: 'exact',
      totalCollected: 10000000,
      requiresVarianceNote: false,
    });

    const shortage = calculateCashReconciliation({
      expectedCash: 5000000,
      countedCash: 4900000,
      expectedTransfer: 0,
      expectedApp: 0,
      expectedOther: 0,
      refundsTotal: 0,
    });
    expect(shortage.cashVariance).toBe(-100000);
    expect(shortage.varianceStatus).toBe('shortage');
    expect(shortage.requiresVarianceNote).toBe(true);

    const overage = calculateCashReconciliation({
      expectedCash: 5000000,
      countedCash: 5150000,
      expectedTransfer: 0,
      expectedApp: 0,
      expectedOther: 0,
      refundsTotal: 0,
    });
    expect(overage.cashVariance).toBe(150000);
    expect(overage.varianceStatus).toBe('overage');
    expect(overage.requiresVarianceNote).toBe(true);
  });
});

describe('evaluatePreCloseReadiness', () => {
  it('reports all clear when no pending exceptions exist', () => {
    const res = evaluatePreCloseReadiness({
      businessDate: '2026-12-23',
      arrivals: [makeBooking({ status: 'checked_in' })],
      departures: [makeBooking({ status: 'checked_out', balance: 0 })],
      overdue: [],
      unpaidActive: [],
      needsReviewBookings: [],
    });
    expect(res.isAllClear).toBe(true);
    expect(res.warningsCount).toBe(0);
  });

  it('flags pending arrivals, unclosed departures, overdue, unpaid departures, and needsReview', () => {
    const res = evaluatePreCloseReadiness({
      businessDate: '2026-12-23',
      arrivals: [makeBooking({ id: 'a1', status: 'confirmed' })],
      departures: [makeBooking({ id: 'd1', status: 'checked_in', balance: 500000 })],
      overdue: [makeBooking({ id: 'o1' })],
      unpaidActive: [],
      needsReviewBookings: [makeBooking({ id: 'r1', needs_review: true })],
    });
    expect(res.isAllClear).toBe(false);
    expect(res.warningsCount).toBe(5);
  });
});

describe('computeVersionDiffSummary', () => {
  it('returns only changed numeric metrics between versions', () => {
    const v1 = makeSnapshot({ version: 1 });
    const v2 = makeSnapshot({
      version: 2,
      kpis: { ...v1.kpis, totalCollected: 16000000 },
      cashier: { ...v1.cashier, expectedCash: 6000000, countedCash: 6000000 },
    });
    const diffs = computeVersionDiffSummary(v1, v2);
    expect(diffs).toEqual([
      { field: 'totalCollected', prevValue: 15000000, nextValue: 16000000, delta: 1000000 },
      { field: 'expectedCash', prevValue: 5000000, nextValue: 6000000, delta: 1000000 },
      { field: 'countedCash', prevValue: 5000000, nextValue: 6000000, delta: 1000000 },
    ]);
  });
});

describe('computeSha256Hex', () => {
  it('matches known SHA-256 test vector', async () => {
    const hash = await computeSha256Hex('abc');
    expect(hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('isDailyCloseTableMissingError', () => {
  it('detects missing table and RPC codes accurately', () => {
    expect(isDailyCloseTableMissingError({ code: '42P01' })).toBe(true);
    expect(isDailyCloseTableMissingError({ code: 'PGRST205' })).toBe(true);
    expect(isDailyCloseTableMissingError({ code: 'PGRST202' })).toBe(true);
    expect(
      isDailyCloseTableMissingError({ message: 'relation "public.daily_closes" does not exist' })
    ).toBe(true);
    expect(isDailyCloseTableMissingError({ code: '23P01' })).toBe(false);
  });
});
