import { addDaysISO } from './dates';
import type { DailyReportRow } from '../api/reports';

export type ManagerPeriodPreset = 'today' | '7d' | 'month';
export type ManagerAlertSeverity = 'critical' | 'warning' | 'info';

export interface PeriodRangeWithPrev {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  days: number;
}

export interface DailyReportSummary {
  accruedRevenue: number;
  totalCollected: number;
  paidCash: number;
  paidTransfer: number;
  paidApp: number;
  paidOther: number;
  avgOccupancyRate: number;
  adr: number;
  revpar: number;
  occupiedRoomNights: number;
  totalRoomNights: number;
}

export interface AuditDiffEntry {
  field: string;
  before: string;
  after: string;
}

export interface DailyCloseComplianceDay {
  date: string;
  status: 'approved' | 'pending_approval' | 'needs_rearchive' | 'open';
  cashVariance: number;
  closeId?: string;
}

export interface ManagerGovernanceAlert {
  id: string;
  severity: ManagerAlertSeverity;
  code:
    | 'unapproved_closes'
    | 'needs_rearchive'
    | 'cash_variance'
    | 'needs_review'
    | 'overdue_checkouts'
    | 'maintenance_blocks'
    | 'temp_passwords';
  count: number;
  to: string;
  detailValue?: number;
}

const NOISY_AUDIT_FIELDS = new Set([
  'updated_at',
  'created_at',
  'snapshot_json',
  'checksum_sha256',
  'xlsx_path',
  'json_path',
]);

function lastDayOfMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function resolveManagerPeriodRange(
  preset: ManagerPeriodPreset,
  today: string
): PeriodRangeWithPrev {
  if (preset === 'today') {
    const yesterday = addDaysISO(today, -1);
    return {
      from: today,
      to: today,
      prevFrom: yesterday,
      prevTo: yesterday,
      days: 1,
    };
  }

  if (preset === '7d') {
    const from = addDaysISO(today, -6);
    const prevTo = addDaysISO(from, -1);
    const prevFrom = addDaysISO(prevTo, -6);
    return {
      from,
      to: today,
      prevFrom,
      prevTo,
      days: 7,
    };
  }

  // 'month': month-to-date compared with the matching day range of previous month
  const [yStr, mStr, dStr] = today.split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1-12
  const day = Number(dStr);
  const from = `${yStr}-${mStr}-01`;

  const prevMonthIndex0 = month - 2; // JS 0-indexed previous month
  const prevYear = prevMonthIndex0 < 0 ? year - 1 : year;
  const normPrevMonth0 = (prevMonthIndex0 + 12) % 12;
  const prevMonthDays = lastDayOfMonth(prevYear, normPrevMonth0);
  const prevEndDay = Math.min(day, prevMonthDays);
  const prevFrom = `${prevYear}-${pad2(normPrevMonth0 + 1)}-01`;
  const prevTo = `${prevYear}-${pad2(normPrevMonth0 + 1)}-${pad2(prevEndDay)}`;

  return {
    from,
    to: today,
    prevFrom,
    prevTo,
    days: Math.max(1, day),
  };
}

export function computePercentDelta(current: number, previous: number): number | null {
  const c = Number(current || 0);
  const p = Number(previous || 0);
  if (p === 0) {
    if (c === 0) return null;
    return c > 0 ? 100 : -100;
  }
  const delta = ((c - p) / Math.abs(p)) * 100;
  return Math.round(delta * 10) / 10;
}

export function summarizeDailyReportMetrics(rows: DailyReportRow[]): DailyReportSummary {
  let accruedRevenue = 0;
  let paidCash = 0;
  let paidTransfer = 0;
  let paidApp = 0;
  let paidOther = 0;
  let occupiedRoomNights = 0;
  let totalRoomNights = 0;

  for (const r of rows) {
    accruedRevenue += Number(r.revenue || 0);
    paidCash += Number(r.paid_cash || 0);
    paidTransfer += Number(r.paid_transfer || 0);
    paidApp += Number(r.paid_app || 0);
    paidOther += Number(r.paid_other || 0);
    occupiedRoomNights += Number(r.rooms_occupied || 0);
    totalRoomNights += Number(r.rooms_total || 0);
  }

  const totalCollected = paidCash + paidTransfer + paidApp + paidOther;
  const avgOccupancyRate =
    totalRoomNights > 0
      ? Math.round((occupiedRoomNights / totalRoomNights) * 1000) / 10
      : 0;
  const adr = occupiedRoomNights > 0 ? Math.round(accruedRevenue / occupiedRoomNights) : 0;
  const revpar = totalRoomNights > 0 ? Math.round(accruedRevenue / totalRoomNights) : 0;

  return {
    accruedRevenue: Math.round(accruedRevenue),
    totalCollected: Math.round(totalCollected),
    paidCash: Math.round(paidCash),
    paidTransfer: Math.round(paidTransfer),
    paidApp: Math.round(paidApp),
    paidOther: Math.round(paidOther),
    avgOccupancyRate,
    adr,
    revpar,
    occupiedRoomNights,
    totalRoomNights,
  };
}

function formatAuditValue(val: unknown): string {
  if (val === undefined || val === null) return '—';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'string' || typeof val === 'number') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export function extractAuditDiff(
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null
): AuditDiffEntry[] {
  const keys = new Set<string>([
    ...Object.keys(oldData || {}),
    ...Object.keys(newData || {}),
  ]);

  const diffs: AuditDiffEntry[] = [];
  for (const field of keys) {
    if (NOISY_AUDIT_FIELDS.has(field)) continue;
    const beforeRaw = oldData ? oldData[field] : undefined;
    const afterRaw = newData ? newData[field] : undefined;
    const before = formatAuditValue(beforeRaw);
    const after = formatAuditValue(afterRaw);
    if (before !== after) {
      diffs.push({ field, before, after });
    }
  }
  return diffs;
}

export function buildCloseComplianceStrip(
  today: string,
  closes: Array<{
    id?: string;
    business_date: string;
    status: string;
    approved_at: string | null;
    needs_rearchive: boolean;
    cash_variance: number;
  }>,
  days = 7
): DailyCloseComplianceDay[] {
  const byDate = new Map<
    string,
    {
      id?: string;
      status: string;
      approved_at: string | null;
      needs_rearchive: boolean;
      cash_variance: number;
    }
  >();
  for (const c of closes) {
    byDate.set(c.business_date, c);
  }

  const out: DailyCloseComplianceDay[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = addDaysISO(today, -offset);
    const rec = byDate.get(date);
    if (!rec) {
      out.push({ date, status: 'open', cashVariance: 0 });
      continue;
    }
    const variance = Number(rec.cash_variance || 0);
    if (rec.needs_rearchive) {
      out.push({ date, status: 'needs_rearchive', cashVariance: variance, closeId: rec.id });
    } else if (rec.status === 'closed' && rec.approved_at) {
      out.push({ date, status: 'approved', cashVariance: variance, closeId: rec.id });
    } else if (rec.status === 'closed') {
      out.push({ date, status: 'pending_approval', cashVariance: variance, closeId: rec.id });
    } else {
      out.push({ date, status: 'open', cashVariance: variance, closeId: rec.id });
    }
  }
  return out;
}

export function buildGovernanceAlerts(params: {
  unapprovedClosesCount: number;
  needsRearchiveCount: number;
  cashVarianceClosesCount: number;
  totalAbsCashVariance: number;
  needsReviewCount: number;
  overdueCheckoutsCount: number;
  activeBlocksCount: number;
  inactiveUnitsCount: number;
  tempPasswordsCount: number;
}): ManagerGovernanceAlert[] {
  const alerts: ManagerGovernanceAlert[] = [];

  if (params.needsRearchiveCount > 0) {
    alerts.push({
      id: 'needs-rearchive',
      severity: 'critical',
      code: 'needs_rearchive',
      count: params.needsRearchiveCount,
      to: '/closing',
    });
  }

  if (params.cashVarianceClosesCount > 0) {
    alerts.push({
      id: 'cash-variance',
      severity: 'critical',
      code: 'cash_variance',
      count: params.cashVarianceClosesCount,
      detailValue: Math.round(params.totalAbsCashVariance),
      to: '/closing',
    });
  }

  if (params.unapprovedClosesCount > 0) {
    alerts.push({
      id: 'unapproved-closes',
      severity: 'warning',
      code: 'unapproved_closes',
      count: params.unapprovedClosesCount,
      to: '/closing',
    });
  }

  if (params.overdueCheckoutsCount > 0) {
    alerts.push({
      id: 'overdue-checkouts',
      severity: 'warning',
      code: 'overdue_checkouts',
      count: params.overdueCheckoutsCount,
      to: '/calendar',
    });
  }

  if (params.needsReviewCount > 0) {
    alerts.push({
      id: 'needs-review',
      severity: 'warning',
      code: 'needs_review',
      count: params.needsReviewCount,
      to: '/bookings',
    });
  }

  const maintenanceCount = params.activeBlocksCount + params.inactiveUnitsCount;
  if (maintenanceCount > 0) {
    alerts.push({
      id: 'maintenance-blocks',
      severity: 'info',
      code: 'maintenance_blocks',
      count: maintenanceCount,
      to: '/settings?tab=blocks',
    });
  }

  if (params.tempPasswordsCount > 0) {
    alerts.push({
      id: 'temp-passwords',
      severity: 'info',
      code: 'temp_passwords',
      count: params.tempPasswordsCount,
      to: '/settings?tab=staff',
    });
  }

  const rank: Record<ManagerAlertSeverity, number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
