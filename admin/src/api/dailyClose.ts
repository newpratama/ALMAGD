import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { broadcastDataChange } from '../lib/broadcast';
import { addDaysISO, nightsBetween } from '../lib/dates';
import type { BookingOverview } from './bookings';
import {
  calculateDailyAttendance,
  fetchAttendanceLogs,
  fetchAttendanceSettings,
} from './attendance';
import { fetchStaffList } from './staff';
import {
  buildArchiveFileName,
  buildArchiveStoragePath,
  buildCloseCode,
  calculateCashReconciliation,
  computeSha256Hex,
  evaluatePreCloseReadiness,
  isDailyCloseTableMissingError,
  type ArchiveFileFormat,
  type DailyCloseSnapshot,
  type DailyCloseSnapshotAttendance,
  type DailyCloseSnapshotAuditItem,
  type DailyCloseSnapshotBooking,
  type DailyCloseSnapshotPayment,
  type DailyCloseStatus,
  type PreCloseChecklistResult,
} from '../lib/dailyCloseHelpers';
import { buildDailyCloseJsonBytes, buildDailyCloseWorkbook, workbookToUint8Array } from '../lib/archiveExport';

export const DAILY_CLOSE_MIGRATION_FILE =
  'admin/supabase/migrations/20261223000000_daily_close_and_archiving.sql';

export interface DailyCloseRecord {
  id: string;
  business_date: string;
  close_code: string;
  version: number;
  status: DailyCloseStatus;
  needs_rearchive: boolean;
  post_close_edit_count: number;
  last_post_close_edit_at: string | null;
  last_post_close_edit_by: string | null;
  rooms_total: number;
  rooms_occupied: number;
  rooms_blocked: number;
  occupancy_rate: number;
  adr: number;
  revpar: number;
  accrued_revenue: number;
  expected_cash: number;
  counted_cash: number;
  cash_variance: number;
  variance_note: string | null;
  expected_transfer: number;
  expected_app: number;
  expected_other: number;
  refunds_total: number;
  total_collected: number;
  arrivals_count: number;
  departures_count: number;
  in_house_count: number;
  cancellations_count: number;
  no_show_count: number;
  unpaid_balance_total: number;
  handover_notes: string | null;
  closed_by: string | null;
  closed_by_name: string | null;
  closed_at: string;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  snapshot_json: DailyCloseSnapshot;
  checksum_sha256: string | null;
  xlsx_path: string | null;
  json_path: string | null;
  created_at: string;
  updated_at: string;
}

export interface DailyCloseVersionRecord {
  id: string;
  daily_close_id: string;
  business_date: string;
  close_code: string;
  version: number;
  version_reason: string | null;
  counted_cash: number;
  expected_cash: number;
  cash_variance: number;
  variance_note: string | null;
  total_collected: number;
  accrued_revenue: number;
  occupancy_rate: number;
  snapshot_json: DailyCloseSnapshot;
  checksum_sha256: string | null;
  xlsx_path: string | null;
  json_path: string | null;
  issued_by: string | null;
  issued_by_name: string | null;
  issued_at: string;
}

export interface ArchiveFileRecord {
  id: string;
  archive_type: 'daily_close' | 'monthly' | 'annual' | 'custom';
  period_from: string;
  period_to: string;
  version: number;
  archive_code: string;
  title: string;
  file_name: string;
  file_format: ArchiveFileFormat;
  storage_path: string | null;
  file_size_bytes: number | null;
  checksum_sha256: string | null;
  daily_close_id: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
}

export interface DailyClosePreviewData {
  businessDate: string;
  closeCode: string;
  schemaReady: boolean;
  metrics: {
    roomsTotal: number;
    roomsOccupied: number;
    roomsBlocked: number;
    occupancyRate: number;
    adr: number;
    revpar: number;
    accruedRevenue: number;
    expectedCash: number;
    expectedTransfer: number;
    expectedApp: number;
    expectedOther: number;
    refundsTotal: number;
    totalCollected: number;
  };
  channelsBySource: Record<string, number>;
  arrivals: BookingOverview[];
  departures: BookingOverview[];
  inHouse: BookingOverview[];
  cancellations: BookingOverview[];
  overdue: BookingOverview[];
  unpaidActive: BookingOverview[];
  needsReviewBookings: BookingOverview[];
  payments: DailyCloseSnapshotPayment[];
  attendance: DailyCloseSnapshotAttendance[];
  auditSummary: DailyCloseSnapshotAuditItem[];
  readiness: PreCloseChecklistResult;
}

function toSnapshotBooking(b: BookingOverview): DailyCloseSnapshotBooking {
  return {
    id: b.id || '',
    code: b.code || '—',
    guestName: b.guest_name || '—',
    guestPhone: b.guest_phone || null,
    unitName: b.unit_name || '—',
    unitKind: b.unit_kind || 'room',
    checkIn: b.check_in || '—',
    checkOut: b.check_out || '—',
    nights: Number(b.nights || (b.check_in && b.check_out ? Math.max(1, nightsBetween(b.check_in, b.check_out)) : 1)),
    sourceCode: b.source_code || 'walk_in',
    otaReference: b.ota_reference || null,
    status: b.status || 'confirmed',
    paymentStatus: b.payment_status || 'unpaid',
    totalAmount: Number(b.total_amount || 0),
    paid: Number(b.paid || 0),
    balance: Number(b.balance || 0),
    needsReview: Boolean(b.needs_review),
  };
}

export async function fetchDailyClosePreview(
  businessDate: string,
  isManager: boolean
): Promise<DailyClosePreviewData> {
  if (!supabase) throw new Error('Supabase not configured');
  const client = supabase;
  const nextDate = addDaysISO(businessDate, 1);

  const [
    rpcRes,
    unitsRes,
    occRes,
    arrivalsRes,
    departuresRes,
    inHouseRes,
    cancellationsRes,
    overdueRes,
    unpaidRes,
    reviewRes,
    paymentsRes,
    auditRes,
  ] = await Promise.all([
    (client as any).rpc('get_daily_close_metrics', { p_date: businessDate }),
    client.from('units').select('id, kind, active'),
    client
      .from('room_occupancy')
      .select('room_id, booking_id, block_id')
      .overlaps('stay', `[${businessDate},${nextDate})`),
    client
      .from('booking_overview')
      .select('*')
      .eq('check_in', businessDate)
      .not('status', 'in', '(cancelled,no_show)')
      .order('unit_name', { ascending: true }),
    client
      .from('booking_overview')
      .select('*')
      .eq('check_out', businessDate)
      .not('status', 'in', '(cancelled,no_show)')
      .order('unit_name', { ascending: true }),
    client
      .from('booking_overview')
      .select('*')
      .lte('check_in', businessDate)
      .gt('check_out', businessDate)
      .not('status', 'in', '(cancelled,no_show)')
      .order('unit_name', { ascending: true }),
    client
      .from('booking_overview')
      .select('*')
      .eq('check_in', businessDate)
      .in('status', ['cancelled', 'no_show'])
      .order('unit_name', { ascending: true }),
    client
      .from('booking_overview')
      .select('*')
      .or(
        `and(status.eq.checked_in,check_out.lt.${businessDate}),and(status.eq.confirmed,check_in.lt.${businessDate})`
      )
      .order('check_out', { ascending: true }),
    client
      .from('booking_overview')
      .select('*')
      .gt('balance', 0)
      .in('status', ['confirmed', 'checked_in'])
      .order('check_in', { ascending: true })
      .limit(100),
    client
      .from('booking_overview')
      .select('*')
      .eq('needs_review', true)
      .not('status', 'in', '(cancelled,no_show)')
      .order('check_in', { ascending: true })
      .limit(50),
    client
      .from('payments')
      .select(
        'id, booking_id, amount, method, paid_on, reference, notes, created_at, bookings(id, code, source_code, guests(full_name), units(name))'
      )
      .eq('paid_on', businessDate)
      .order('created_at', { ascending: true }),
    isManager
      ? client
          .from('audit_log')
          .select('id, at, table_name, row_id, action, actor')
          .gte('at', `${businessDate}T00:00:00`)
          .lte('at', `${businessDate}T23:59:59.999`)
          .order('at', { ascending: false })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const arrivals = (arrivalsRes.data || []) as BookingOverview[];
  const departures = (departuresRes.data || []) as BookingOverview[];
  const inHouse = (inHouseRes.data || []) as BookingOverview[];
  const cancellations = (cancellationsRes.data || []) as BookingOverview[];
  const overdue = (overdueRes.data || []) as BookingOverview[];
  const unpaidActive = (unpaidRes.data || []) as BookingOverview[];
  const needsReviewBookings = (reviewRes.data || []) as BookingOverview[];

  const rawPayments = (paymentsRes.data || []) as any[];
  const payments: DailyCloseSnapshotPayment[] = rawPayments.map((p) => ({
    id: p.id,
    bookingId: p.booking_id,
    bookingCode: p.bookings?.code || '—',
    guestName: p.bookings?.guests?.full_name || '—',
    unitName: p.bookings?.units?.name || '—',
    sourceCode: p.bookings?.source_code || 'walk_in',
    method: p.method || 'other',
    amount: Number(p.amount || 0),
    paidOn: p.paid_on,
    reference: p.reference || null,
    notes: p.notes || null,
    createdAt: p.created_at,
  }));

  const channelsBySource: Record<string, number> = {};
  for (const p of payments) {
    channelsBySource[p.sourceCode] = (channelsBySource[p.sourceCode] || 0) + p.amount;
  }

  let roomsTotal = 0;
  let roomsOccupied = 0;
  let roomsBlocked = 0;
  let accruedRevenue = 0;
  let expectedCash = 0;
  let expectedTransfer = 0;
  let expectedApp = 0;
  let expectedOther = 0;
  let refundsTotal = 0;
  let schemaReady = true;

  if (!rpcRes.error && Array.isArray(rpcRes.data) && rpcRes.data[0]) {
    const m = rpcRes.data[0];
    roomsTotal = Number(m.rooms_total || 0);
    roomsOccupied = Number(m.rooms_occupied || 0);
    roomsBlocked = Number(m.rooms_blocked || 0);
    accruedRevenue = Number(m.accrued_revenue || 0);
    expectedCash = Number(m.paid_cash || 0);
    expectedTransfer = Number(m.paid_transfer || 0);
    expectedApp = Number(m.paid_app || 0);
    expectedOther = Number(m.paid_other || 0);
    refundsTotal = Number(m.refunds_total || 0);
  } else {
    if (rpcRes.error && isDailyCloseTableMissingError(rpcRes.error)) {
      schemaReady = false;
    }
    const units = unitsRes.data || [];
    const activeRooms = units.filter((u) => u.kind === 'room' && u.active);
    roomsTotal = activeRooms.length || 66;
    const occRows = occRes.data || [];
    const occBookSet = new Set(occRows.filter((o) => o.booking_id).map((o) => o.room_id));
    const occBlockSet = new Set(occRows.filter((o) => o.block_id).map((o) => o.room_id));
    roomsOccupied = occBookSet.size;
    roomsBlocked = occBlockSet.size;

    for (const b of inHouse) {
      const n = Math.max(1, Number(b.nights || 1));
      accruedRevenue += Number(b.total_amount || 0) / n;
    }
    for (const c of cancellations) {
      if (Number(c.total_amount || 0) > 0) {
        accruedRevenue += Number(c.total_amount || 0);
      }
    }
    for (const p of payments) {
      if (p.amount < 0) refundsTotal += Math.abs(p.amount);
      if (p.method === 'cash') expectedCash += p.amount;
      else if (p.method === 'transfer') expectedTransfer += p.amount;
      else if (p.method === 'app') expectedApp += p.amount;
      else expectedOther += p.amount;
    }
  }

  const totalCollected = expectedCash + expectedTransfer + expectedApp + expectedOther;
  const occupancyRate =
    roomsTotal > 0 ? Math.round((roomsOccupied / roomsTotal) * 10000) / 100 : 0;
  const adr = roomsOccupied > 0 ? Math.round(accruedRevenue / roomsOccupied) : 0;
  const revpar = roomsTotal > 0 ? Math.round(accruedRevenue / roomsTotal) : 0;

  // Non-blocking attendance summary
  let attendance: DailyCloseSnapshotAttendance[] = [];
  try {
    const [attSettings, staffList] = await Promise.all([
      fetchAttendanceSettings(),
      fetchStaffList(),
    ]);
    const attLogs = await fetchAttendanceLogs(businessDate, attSettings);
    const calc = calculateDailyAttendance(businessDate, staffList, attLogs, attSettings);
    attendance = calc.map((r) => ({
      staffId: r.staffId,
      staffName: r.staffName,
      role: r.role,
      pin: r.pin,
      firstIn: r.firstIn,
      lastOut: r.lastOut,
      totalHours: r.totalHours,
      lateMinutes: r.lateMinutes,
      status: r.status,
    }));
  } catch {
    attendance = [];
  }

  const auditSummary: DailyCloseSnapshotAuditItem[] = ((auditRes as any)?.data || []).map(
    (a: any) => ({
      id: Number(a.id),
      at: a.at,
      tableName: a.table_name,
      rowId: a.row_id,
      action: a.action,
      actor: a.actor || null,
    })
  );

  const readiness = evaluatePreCloseReadiness({
    businessDate,
    arrivals,
    departures,
    overdue,
    unpaidActive,
    needsReviewBookings,
  });

  return {
    businessDate,
    closeCode: buildCloseCode(businessDate),
    schemaReady,
    metrics: {
      roomsTotal,
      roomsOccupied,
      roomsBlocked,
      occupancyRate,
      adr,
      revpar,
      accruedRevenue: Math.round(accruedRevenue),
      expectedCash,
      expectedTransfer,
      expectedApp,
      expectedOther,
      refundsTotal,
      totalCollected,
    },
    channelsBySource,
    arrivals,
    departures,
    inHouse,
    cancellations,
    overdue,
    unpaidActive,
    needsReviewBookings,
    payments,
    attendance,
    auditSummary,
    readiness,
  };
}

export function buildSnapshotFromPreview(params: {
  preview: DailyClosePreviewData;
  version: number;
  status: DailyCloseStatus;
  countedCash: number;
  varianceNote: string;
  handoverNotes: string;
  versionReason?: string | null;
  closedByName: string;
  closedAt?: string;
  approvedByName?: string | null;
  approvedAt?: string | null;
}): DailyCloseSnapshot {
  const { preview } = params;
  const recon = calculateCashReconciliation({
    expectedCash: preview.metrics.expectedCash,
    countedCash: params.countedCash,
    expectedTransfer: preview.metrics.expectedTransfer,
    expectedApp: preview.metrics.expectedApp,
    expectedOther: preview.metrics.expectedOther,
    refundsTotal: preview.metrics.refundsTotal,
  });
  const nowIso = new Date().toISOString();
  const unpaidBalanceTotal = preview.unpaidActive.reduce(
    (sum, b) => sum + Number(b.balance || 0),
    0
  );

  return {
    schemaVersion: 1,
    businessDate: preview.businessDate,
    closeCode: preview.closeCode,
    version: params.version,
    status: params.status,
    generatedAt: nowIso,
    versionReason: params.versionReason || null,
    kpis: {
      roomsTotal: preview.metrics.roomsTotal,
      roomsOccupied: preview.metrics.roomsOccupied,
      roomsBlocked: preview.metrics.roomsBlocked,
      occupancyRate: preview.metrics.occupancyRate,
      adr: preview.metrics.adr,
      revpar: preview.metrics.revpar,
      accruedRevenue: preview.metrics.accruedRevenue,
      totalCollected: recon.totalCollected,
      refundsTotal: preview.metrics.refundsTotal,
      arrivalsCount: preview.arrivals.length,
      departuresCount: preview.departures.length,
      inHouseCount: preview.inHouse.length,
      cancellationsCount: preview.cancellations.filter((c) => c.status === 'cancelled').length,
      noShowCount: preview.cancellations.filter((c) => c.status === 'no_show').length,
      unpaidBalanceTotal,
    },
    cashier: {
      expectedCash: preview.metrics.expectedCash,
      countedCash: Math.round(Number(params.countedCash || 0)),
      cashVariance: recon.cashVariance,
      varianceStatus: recon.varianceStatus,
      varianceNote: params.varianceNote.trim(),
      handoverNotes: params.handoverNotes.trim(),
    },
    channels: {
      cash: preview.metrics.expectedCash,
      transfer: preview.metrics.expectedTransfer,
      app: preview.metrics.expectedApp,
      other: preview.metrics.expectedOther,
      refunds: preview.metrics.refundsTotal,
      bySource: preview.channelsBySource,
    },
    arrivals: preview.arrivals.map(toSnapshotBooking),
    departures: preview.departures.map(toSnapshotBooking),
    inHouse: preview.inHouse.map(toSnapshotBooking),
    cancellations: preview.cancellations.map(toSnapshotBooking),
    payments: preview.payments,
    unpaidBookings: preview.unpaidActive.map(toSnapshotBooking),
    exceptions: {
      pendingArrivals:
        preview.readiness.items.find((i) => i.key === 'pendingArrivals')?.items.map(toSnapshotBooking) || [],
      unclosedDepartures:
        preview.readiness.items.find((i) => i.key === 'unclosedDepartures')?.items.map(toSnapshotBooking) || [],
      overdueStays: preview.overdue.map(toSnapshotBooking),
      needsReview: preview.needsReviewBookings.map(toSnapshotBooking),
    },
    attendance: preview.attendance,
    auditSummary: preview.auditSummary,
    signoff: {
      closedByName: params.closedByName,
      closedAt: params.closedAt || nowIso,
      approvedByName: params.approvedByName || null,
      approvedAt: params.approvedAt || null,
    },
  };
}

export async function fetchDailyCloseByDate(date: string): Promise<DailyCloseRecord | null> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await (supabase as any)
    .from('daily_closes')
    .select('*')
    .eq('business_date', date)
    .maybeSingle();

  if (error) {
    if (isDailyCloseTableMissingError(error)) return null;
    throw error;
  }
  return (data || null) as DailyCloseRecord | null;
}

export async function fetchDailyClosesRange(from: string, to: string): Promise<DailyCloseRecord[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await (supabase as any)
    .from('daily_closes')
    .select('*')
    .gte('business_date', from)
    .lte('business_date', to)
    .order('business_date', { ascending: false });

  if (error) {
    if (isDailyCloseTableMissingError(error)) return [];
    throw error;
  }
  return (data || []) as DailyCloseRecord[];
}

export async function fetchDailyCloseVersions(date: string): Promise<DailyCloseVersionRecord[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await (supabase as any)
    .from('daily_close_versions')
    .select('*')
    .eq('business_date', date)
    .order('version', { ascending: false });

  if (error) {
    if (isDailyCloseTableMissingError(error)) return [];
    throw error;
  }
  return (data || []) as DailyCloseVersionRecord[];
}

export async function fetchArchiveFiles(params?: {
  from?: string;
  to?: string;
}): Promise<ArchiveFileRecord[]> {
  if (!supabase) throw new Error('Supabase not configured');
  let query = (supabase as any)
    .from('archive_files')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  if (params?.from) query = query.gte('period_from', params.from);
  if (params?.to) query = query.lte('period_to', params.to);
  const { data, error } = await query;
  if (error) {
    if (isDailyCloseTableMissingError(error)) return [];
    throw error;
  }
  return (data || []) as ArchiveFileRecord[];
}

export interface ExecuteDailyCloseInput {
  snapshot: DailyCloseSnapshot;
  existingRecord: DailyCloseRecord | null;
  staffId: string | null;
  staffName: string;
  isManager: boolean;
  versionReason?: string | null;
  lang: 'ar' | 'id';
}

export async function executeDailyClose(input: ExecuteDailyCloseInput): Promise<{
  record: DailyCloseRecord;
  storageUploaded: boolean;
}> {
  if (!supabase) throw new Error('Supabase not configured');
  const client = supabase;
  const { snapshot, existingRecord, staffId, staffName, isManager, versionReason, lang } = input;
  const nowIso = new Date().toISOString();

  // Compute Excel + JSON bytes & checksum
  const jsonInfo = await buildDailyCloseJsonBytes(snapshot);
  const xlsxWb = buildDailyCloseWorkbook(snapshot, lang);
  const xlsxBytes = workbookToUint8Array(xlsxWb);
  const xlsxHash = await computeSha256Hex(xlsxBytes);
  const xlsxFileName = buildArchiveFileName({
    kind: 'daily',
    periodFrom: snapshot.businessDate,
    periodTo: snapshot.businessDate,
    closeCode: snapshot.closeCode,
    version: snapshot.version,
    ext: 'xlsx',
  });

  const xlsxStoragePath = buildArchiveStoragePath({
    kind: 'daily',
    businessDateOrFrom: snapshot.businessDate,
    fileName: xlsxFileName,
  });
  const jsonStoragePath = buildArchiveStoragePath({
    kind: 'daily',
    businessDateOrFrom: snapshot.businessDate,
    fileName: jsonInfo.fileName,
  });

  let storageUploaded = false;
  try {
    const [u1, u2] = await Promise.all([
      client.storage
        .from('archives')
        .upload(jsonStoragePath, jsonInfo.bytes, {
          contentType: 'application/json',
          upsert: false,
        }),
      client.storage
        .from('archives')
        .upload(xlsxStoragePath, xlsxBytes, {
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          upsert: false,
        }),
    ]);
    storageUploaded = !u1.error && !u2.error;
  } catch {
    storageUploaded = false;
  }

  const nextStatus: DailyCloseStatus =
    isManager && snapshot.status === 'approved' ? 'approved' : 'closed';

  const rowPayload = {
    business_date: snapshot.businessDate,
    close_code: snapshot.closeCode,
    version: snapshot.version,
    status: nextStatus,
    needs_rearchive: false,
    post_close_edit_count: 0,
    rooms_total: snapshot.kpis.roomsTotal,
    rooms_occupied: snapshot.kpis.roomsOccupied,
    rooms_blocked: snapshot.kpis.roomsBlocked,
    occupancy_rate: snapshot.kpis.occupancyRate,
    adr: snapshot.kpis.adr,
    revpar: snapshot.kpis.revpar,
    accrued_revenue: snapshot.kpis.accruedRevenue,
    expected_cash: snapshot.cashier.expectedCash,
    counted_cash: snapshot.cashier.countedCash,
    cash_variance: snapshot.cashier.cashVariance,
    variance_note: snapshot.cashier.varianceNote || null,
    expected_transfer: snapshot.channels.transfer,
    expected_app: snapshot.channels.app,
    expected_other: snapshot.channels.other,
    refunds_total: snapshot.channels.refunds,
    total_collected: snapshot.kpis.totalCollected,
    arrivals_count: snapshot.kpis.arrivalsCount,
    departures_count: snapshot.kpis.departuresCount,
    in_house_count: snapshot.kpis.inHouseCount,
    cancellations_count: snapshot.kpis.cancellationsCount,
    no_show_count: snapshot.kpis.noShowCount,
    unpaid_balance_total: snapshot.kpis.unpaidBalanceTotal,
    handover_notes: snapshot.cashier.handoverNotes || null,
    closed_by: existingRecord ? existingRecord.closed_by : staffId,
    closed_by_name: existingRecord ? existingRecord.closed_by_name : staffName,
    closed_at: existingRecord ? existingRecord.closed_at : nowIso,
    approved_by: nextStatus === 'approved' ? staffId : null,
    approved_by_name: nextStatus === 'approved' ? staffName : null,
    approved_at: nextStatus === 'approved' ? nowIso : null,
    snapshot_json: snapshot,
    checksum_sha256: jsonInfo.sha256,
    xlsx_path: storageUploaded ? xlsxStoragePath : null,
    json_path: storageUploaded ? jsonStoragePath : null,
  };

  let saved: DailyCloseRecord;
  if (existingRecord) {
    const { data, error } = await (client as any)
      .from('daily_closes')
      .update(rowPayload)
      .eq('id', existingRecord.id)
      .select()
      .single();
    if (error) throw error;
    saved = data as DailyCloseRecord;
  } else {
    const { data, error } = await (client as any)
      .from('daily_closes')
      .insert(rowPayload)
      .select()
      .single();
    if (error) throw error;
    saved = data as DailyCloseRecord;
  }

  // Insert immutable version row
  await (client as any).from('daily_close_versions').insert({
    daily_close_id: saved.id,
    business_date: snapshot.businessDate,
    close_code: snapshot.closeCode,
    version: snapshot.version,
    version_reason: versionReason || (existingRecord ? 'post_close_rearchive' : 'initial_close'),
    counted_cash: snapshot.cashier.countedCash,
    expected_cash: snapshot.cashier.expectedCash,
    cash_variance: snapshot.cashier.cashVariance,
    variance_note: snapshot.cashier.varianceNote || null,
    total_collected: snapshot.kpis.totalCollected,
    accrued_revenue: snapshot.kpis.accruedRevenue,
    occupancy_rate: snapshot.kpis.occupancyRate,
    snapshot_json: snapshot,
    checksum_sha256: jsonInfo.sha256,
    xlsx_path: storageUploaded ? xlsxStoragePath : null,
    json_path: storageUploaded ? jsonStoragePath : null,
    issued_by: staffId,
    issued_by_name: staffName,
    issued_at: nowIso,
  });

  // Catalog files inside archive_files
  await (client as any).from('archive_files').insert([
    {
      archive_type: 'daily_close',
      period_from: snapshot.businessDate,
      period_to: snapshot.businessDate,
      version: snapshot.version,
      archive_code: `${snapshot.closeCode}-v${snapshot.version}`,
      title: `Daily Close ${snapshot.businessDate} (v${snapshot.version})`,
      file_name: xlsxFileName,
      file_format: 'xlsx',
      storage_path: storageUploaded ? xlsxStoragePath : null,
      file_size_bytes: xlsxBytes.byteLength,
      checksum_sha256: xlsxHash,
      daily_close_id: saved.id,
      created_by: staffId,
      created_by_name: staffName,
    },
    {
      archive_type: 'daily_close',
      period_from: snapshot.businessDate,
      period_to: snapshot.businessDate,
      version: snapshot.version,
      archive_code: `${snapshot.closeCode}-v${snapshot.version}`,
      title: `Daily Close ${snapshot.businessDate} (v${snapshot.version})`,
      file_name: jsonInfo.fileName,
      file_format: 'json',
      storage_path: storageUploaded ? jsonStoragePath : null,
      file_size_bytes: jsonInfo.bytes.byteLength,
      checksum_sha256: jsonInfo.sha256,
      daily_close_id: saved.id,
      created_by: staffId,
      created_by_name: staffName,
    },
  ]);

  broadcastDataChange('closing');
  return { record: saved, storageUploaded };
}

export async function approveDailyClose(params: {
  record: DailyCloseRecord;
  approverId: string | null;
  approverName: string;
}): Promise<DailyCloseRecord> {
  if (!supabase) throw new Error('Supabase not configured');
  const nowIso = new Date().toISOString();
  const updatedSnapshot: DailyCloseSnapshot = {
    ...params.record.snapshot_json,
    status: 'approved',
    signoff: {
      ...params.record.snapshot_json.signoff,
      approvedByName: params.approverName,
      approvedAt: nowIso,
    },
  };
  const { data, error } = await (supabase as any)
    .from('daily_closes')
    .update({
      status: 'approved',
      approved_by: params.approverId,
      approved_by_name: params.approverName,
      approved_at: nowIso,
      snapshot_json: updatedSnapshot,
    })
    .eq('id', params.record.id)
    .select()
    .single();
  if (error) throw error;
  broadcastDataChange('closing');
  return data as DailyCloseRecord;
}

export async function recordArchiveDownloadLog(params: {
  archiveType: 'daily_close' | 'monthly' | 'annual';
  periodFrom: string;
  periodTo: string;
  version: number;
  archiveCode: string;
  title: string;
  fileName: string;
  fileFormat: ArchiveFileFormat;
  fileSizeBytes: number;
  checksumSha256: string;
  dailyCloseId?: string | null;
  createdBy?: string | null;
  createdByName?: string | null;
}): Promise<void> {
  if (!supabase) return;
  try {
    await (supabase as any).from('archive_files').insert({
      archive_type: params.archiveType,
      period_from: params.periodFrom,
      period_to: params.periodTo,
      version: params.version,
      archive_code: params.archiveCode,
      title: params.title,
      file_name: params.fileName,
      file_format: params.fileFormat,
      file_size_bytes: params.fileSizeBytes,
      checksum_sha256: params.checksumSha256,
      daily_close_id: params.dailyCloseId || null,
      created_by: params.createdBy || null,
      created_by_name: params.createdByName || null,
    });
    broadcastDataChange('closing');
  } catch {
    // Non-blocking catalog log
  }
}

// ---------------------------------------------------------------------------
// React Query Hooks
// ---------------------------------------------------------------------------
export function useDailyClosePreview(businessDate: string, isManager: boolean) {
  return useQuery({
    queryKey: ['daily-close', 'preview', businessDate, isManager],
    queryFn: () => fetchDailyClosePreview(businessDate, isManager),
    enabled: Boolean(businessDate && businessDate.length >= 10),
    staleTime: 30_000,
  });
}

export function useDailyCloseByDate(businessDate: string) {
  return useQuery({
    queryKey: ['daily-close', 'record', businessDate],
    queryFn: () => fetchDailyCloseByDate(businessDate),
    enabled: Boolean(businessDate && businessDate.length >= 10),
  });
}

export function useDailyClosesRange(from: string, to: string) {
  return useQuery({
    queryKey: ['daily-closes', 'range', from, to],
    queryFn: () => fetchDailyClosesRange(from, to),
    enabled: Boolean(from && to && to >= from),
  });
}

export function useDailyCloseVersions(businessDate: string) {
  return useQuery({
    queryKey: ['daily-close', 'versions', businessDate],
    queryFn: () => fetchDailyCloseVersions(businessDate),
    enabled: Boolean(businessDate && businessDate.length >= 10),
  });
}

export function useArchiveFiles(from?: string, to?: string) {
  return useQuery({
    queryKey: ['archive-files', from || '', to || ''],
    queryFn: () => fetchArchiveFiles({ from, to }),
  });
}

export function useExecuteDailyClose() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: executeDailyClose,
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: ['daily-close'] });
      void qc.invalidateQueries({ queryKey: ['daily-closes'] });
      void qc.invalidateQueries({ queryKey: ['archive-files'] });
      void qc.invalidateQueries({ queryKey: ['daily-close', 'record', vars.snapshot.businessDate] });
      void qc.invalidateQueries({ queryKey: ['daily-close', 'versions', vars.snapshot.businessDate] });
    },
  });
}

export function useApproveDailyClose() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: approveDailyClose,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['daily-close'] });
      void qc.invalidateQueries({ queryKey: ['daily-closes'] });
    },
  });
}
