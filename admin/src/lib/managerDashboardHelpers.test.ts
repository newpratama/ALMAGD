import { describe, expect, it } from 'vitest';
import {
  buildCloseComplianceStrip,
  buildGovernanceAlerts,
  computePercentDelta,
  extractAuditDiff,
  resolveManagerPeriodRange,
  summarizeDailyReportMetrics,
} from './managerDashboardHelpers';

describe('managerDashboardHelpers', () => {
  it('resolves today, 7d, and month period ranges with comparison windows', () => {
    expect(resolveManagerPeriodRange('today', '2026-12-31')).toEqual({
      from: '2026-12-31',
      to: '2026-12-31',
      prevFrom: '2026-12-30',
      prevTo: '2026-12-30',
      days: 1,
    });

    expect(resolveManagerPeriodRange('7d', '2026-12-31')).toEqual({
      from: '2026-12-25',
      to: '2026-12-31',
      prevFrom: '2026-12-18',
      prevTo: '2026-12-24',
      days: 7,
    });

    // Clamps Feb comparison cleanly when current month has 31 days
    expect(resolveManagerPeriodRange('month', '2026-03-31')).toEqual({
      from: '2026-03-01',
      to: '2026-03-31',
      prevFrom: '2026-02-01',
      prevTo: '2026-02-28',
      days: 31,
    });
  });

  it('computes rounded percent deltas safely', () => {
    expect(computePercentDelta(150, 100)).toBe(50);
    expect(computePercentDelta(80, 100)).toBe(-20);
    expect(computePercentDelta(0, 0)).toBeNull();
    expect(computePercentDelta(250, 0)).toBe(100);
    expect(computePercentDelta(115, 100)).toBe(15);
  });

  it('summarizes daily report metrics accurately', () => {
    const summary = summarizeDailyReportMetrics([
      {
        day: '2026-12-30',
        rooms_total: 20,
        rooms_occupied: 10,
        rooms_blocked: 2,
        revenue: 5000000,
        paid_cash: 2000000,
        paid_transfer: 1000000,
        paid_app: 1500000,
        paid_other: 0,
      },
      {
        day: '2026-12-31',
        rooms_total: 20,
        rooms_occupied: 15,
        rooms_blocked: 0,
        revenue: 7500000,
        paid_cash: 3000000,
        paid_transfer: 500000,
        paid_app: 2000000,
        paid_other: 100000,
      },
    ]);

    expect(summary.accruedRevenue).toBe(12500000);
    expect(summary.totalCollected).toBe(10100000);
    expect(summary.paidCash).toBe(5000000);
    expect(summary.paidTransfer).toBe(1500000);
    expect(summary.paidApp).toBe(3500000);
    expect(summary.paidOther).toBe(100000);
    expect(summary.avgOccupancyRate).toBe(62.5);
    expect(summary.adr).toBe(500000);
    expect(summary.revpar).toBe(312500);
  });

  it('extracts clean audit diffs while ignoring noisy fields', () => {
    const diffs = extractAuditDiff(
      {
        status: 'confirmed',
        total_amount: 1000000,
        updated_at: '2026-12-30T10:00:00Z',
        snapshot_json: { a: 1 },
        notes: 'old',
      },
      {
        status: 'checked_in',
        total_amount: 1000000,
        updated_at: '2026-12-31T10:00:00Z',
        snapshot_json: { a: 2 },
        notes: 'new',
      }
    );

    expect(diffs).toEqual([
      { field: 'status', before: 'confirmed', after: 'checked_in' },
      { field: 'notes', before: 'old', after: 'new' },
    ]);
  });

  it('builds 7-day close compliance strip accurately', () => {
    const strip = buildCloseComplianceStrip(
      '2026-12-31',
      [
        {
          id: 'c1',
          business_date: '2026-12-28',
          status: 'closed',
          approved_at: '2026-12-28T23:00:00Z',
          needs_rearchive: false,
          cash_variance: 0,
        },
        {
          id: 'c2',
          business_date: '2026-12-29',
          status: 'closed',
          approved_at: null,
          needs_rearchive: false,
          cash_variance: -50000,
        },
        {
          id: 'c3',
          business_date: '2026-12-30',
          status: 'closed',
          approved_at: '2026-12-30T23:00:00Z',
          needs_rearchive: true,
          cash_variance: 0,
        },
      ],
      4
    );

    expect(strip.map((d) => d.date)).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);
    expect(strip.map((d) => d.status)).toEqual([
      'approved',
      'pending_approval',
      'needs_rearchive',
      'open',
    ]);
    expect(strip[1].cashVariance).toBe(-50000);
  });

  it('builds governance alerts sorted by severity (critical -> warning -> info)', () => {
    const alerts = buildGovernanceAlerts({
      unapprovedClosesCount: 2,
      needsRearchiveCount: 1,
      cashVarianceClosesCount: 1,
      totalAbsCashVariance: 75000,
      needsReviewCount: 3,
      overdueCheckoutsCount: 1,
      activeBlocksCount: 2,
      inactiveUnitsCount: 1,
      tempPasswordsCount: 2,
    });

    expect(alerts.map((a) => a.severity)).toEqual([
      'critical',
      'critical',
      'warning',
      'warning',
      'warning',
      'info',
      'info',
    ]);
    expect(alerts[0].code).toBe('needs_rearchive');
    expect(alerts[1].detailValue).toBe(75000);
    expect(alerts[5].count).toBe(3); // 2 blocks + 1 inactive
  });

  it('returns empty alerts list when everything is clear', () => {
    const alerts = buildGovernanceAlerts({
      unapprovedClosesCount: 0,
      needsRearchiveCount: 0,
      cashVarianceClosesCount: 0,
      totalAbsCashVariance: 0,
      needsReviewCount: 0,
      overdueCheckoutsCount: 0,
      activeBlocksCount: 0,
      inactiveUnitsCount: 0,
      tempPasswordsCount: 0,
    });
    expect(alerts).toEqual([]);
  });
});
