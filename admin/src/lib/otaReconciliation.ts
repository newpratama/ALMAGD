import * as XLSX from 'xlsx';
import { doesGuestNameLookDuplicate } from './bookingHelpers';

export type OtaChannelCode = 'tiket' | 'booking' | 'agoda';

export interface StatementItem {
  rowNumber: number;
  reference: string;
  guestName: string | null;
  checkIn: string;
  checkOut: string;
  paymentDate: string | null;
  rooms: number;
  netAmount: number;
  grossAmount: number | null;
  roomPlan: string | null;
  rawStatus: string | null;
}

export interface ParsedStatementResult {
  channel: OtaChannelCode;
  detectedAutomatically: boolean;
  items: StatementItem[];
  skippedRows: number;
  minCheckIn: string | null;
  maxCheckIn: string | null;
  totalNetAmount: number;
  totalRooms: number;
}

export interface DbBookingForReconciliation {
  id: string;
  code: string;
  guestName: string | null;
  unitName: string | null;
  checkIn: string;
  checkOut: string;
  sourceCode: string;
  otaReference: string | null;
  totalAmount: number;
  appPaidAmount: number;
  allPaidAmount: number;
  status: string;
}

export type ReconciliationRowStatus =
  | 'matched'
  | 'price_mismatch'
  | 'date_mismatch'
  | 'price_and_date_mismatch'
  | 'missing_in_db'
  | 'duplicate_in_db'
  | 'extra_in_db';

export interface ReconciliationRow {
  key: string;
  status: ReconciliationRowStatus;
  reference: string;
  statementItem: StatementItem | null;
  dbBookings: DbBookingForReconciliation[];
  statementAmount: number;
  dbAmount: number;
  diff: number; // dbAmount - statementAmount
  statementCheckIn: string | null;
  dbCheckIn: string | null;
  missingOtaRefInDb: boolean;
  refTypoInDb: boolean;
}

export interface ReconciliationSummary {
  channel: OtaChannelCode;
  statementTotal: number;
  statementCount: number;
  statementRooms: number;
  dbTotal: number;
  dbCount: number;
  netDifference: number; // dbTotal - statementTotal
  matchedCount: number;
  priceMismatchCount: number;
  dateMismatchCount: number;
  missingInDbCount: number;
  duplicateInDbCount: number;
  extraInDbCount: number;
  rows: ReconciliationRow[];
}

const MONTH_MAP: Record<string, number> = {
  // English
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
  // Indonesian
  januari: 1,
  februari: 2,
  maret: 3,
  mei: 5,
  juni: 6,
  juli: 7,
  agu: 8, agust: 8, agustus: 8,
  okt: 10, oktober: 10,
  nop: 11, nopember: 11,
  des: 12, desember: 12,
  // Arabic (standard + Levant/Maghreb variants)
  'يناير': 1, 'كانون الثاني': 1, 'جانفي': 1,
  'فبراير': 2, 'شباط': 2, 'فيفري': 2,
  'مارس': 3, 'آذار': 3,
  'أبريل': 4, 'ابريل': 4, 'نيسان': 4, 'أفريل': 4,
  'مايو': 5, 'أيار': 5, 'ماي': 5,
  'يونيو': 6, 'حزيران': 6, 'جوان': 6,
  'يوليو': 7, 'تموز': 7, 'جويلية': 7,
  'أغسطس': 8, 'اغسطس': 8, 'آب': 8, 'أوت': 8,
  'سبتمبر': 9, 'أيلول': 9, 'ايلول': 9,
  'أكتوبر': 10, 'اكتوبر': 10, 'تشرين الأول': 10, 'تشرين الاول': 10,
  'نوفمبر': 11, 'تشرين الثاني': 11,
  'ديسمبر': 12, 'كانون الأول': 12, 'كانون الاول': 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildIso(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Parses statement date strings across ISO, Excel serial numbers, Arabic ("31 أكتوبر 2026"),
 * English ("31 Oct 2026"), Indonesian ("31 Okt 2026"), and slash/dash formats.
 */
export function parseStatementDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 25000 && raw < 80000) {
    // Excel serial date (epoch 1899-12-30)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(raw) * 86400000;
    const d = new Date(utcMs);
    return buildIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  const s = String(raw)
    .replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '')
    .trim();
  if (!s) return null;

  // ISO YYYY-MM-DD (optionally with timestamp)
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return buildIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]);
    const b = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    // Disambiguate DD/MM vs MM/DD: default DD/MM (Indonesian/Arabic convention) unless second > 12
    if (b > 12 && a <= 12) return buildIso(year, a, b);
    return buildIso(year, b, a);
  }

  // Named month: "31 أكتوبر 2026" / "31 Oct 2026" / "Oct 31, 2026" / "31 تشرين الأول 2026"
  const cleaned = s.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  const dMyMatch = cleaned.match(/^(\d{1,2})\s+(.+?)\s+(\d{4})$/);
  if (dMyMatch) {
    const day = Number(dMyMatch[1]);
    const monthToken = dMyMatch[2].trim().toLowerCase();
    const year = Number(dMyMatch[3]);
    const month = MONTH_MAP[monthToken] ?? MONTH_MAP[dMyMatch[2].trim()];
    if (month) return buildIso(year, month, day);
  }

  const mDyMatch = cleaned.match(/^([A-Za-z\u0600-\u06ff]+)\s+(\d{1,2})\s+(\d{4})$/);
  if (mDyMatch) {
    const monthToken = mDyMatch[1].trim().toLowerCase();
    const day = Number(mDyMatch[2]);
    const year = Number(mDyMatch[3]);
    const month = MONTH_MAP[monthToken] ?? MONTH_MAP[mDyMatch[1].trim()];
    if (month) return buildIso(year, month, day);
  }

  return null;
}

/**
 * Parses IDR / decimal numeric strings from OTA statements.
 */
export function parseStatementAmount(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : 0;
  }
  const s = String(raw ?? '')
    .replace(/[\u200e\u200f\ufeff]/g, '')
    .replace(/rp\.?|idr/gi, '')
    .trim();
  if (!s) return 0;

  const isNegative = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'));
  const stripped = s.replace(/[()+-]/g, '').replace(/\s/g, '');
  if (!stripped) return 0;

  let normalized = stripped;
  // Detect decimal vs thousands separators:
  // e.g. "1,371,734.00" or "320000.00" vs "1.371.734" or "1.371.734,00"
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(stripped)) {
    normalized = stripped.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(stripped)) {
    normalized = stripped.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(stripped)) {
    normalized = stripped.replace(',', '.');
  } else {
    normalized = stripped.replace(/,/g, '');
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return 0;
  return Math.round(isNegative ? -Math.abs(num) : num);
}

function normalizeHeader(h: string): string {
  return String(h || '')
    .replace(/[\u200e\u200f\ufeff]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function findColumnKey(headers: string[], candidates: string[]): string | null {
  const normMap = new Map<string, string>();
  for (const h of headers) {
    normMap.set(normalizeHeader(h), h);
  }
  for (const cand of candidates) {
    const exact = normMap.get(normalizeHeader(cand));
    if (exact) return exact;
  }
  for (const cand of candidates) {
    const nc = normalizeHeader(cand);
    for (const [nh, orig] of normMap.entries()) {
      if (nh.includes(nc)) return orig;
    }
  }
  return null;
}

export function detectOtaChannel(
  headers: string[],
  sampleRows: Record<string, unknown>[]
): { channel: OtaChannelCode; confident: boolean } {
  const normHeaders = headers.map(normalizeHeader);
  const joinedHeaders = normHeaders.join(' | ');

  // 1. Tiket.com signature: "itinerary id" + ("room and rate plan" or "vcc currency" or "total price")
  if (
    normHeaders.some((h) => h.includes('itinerary id')) ||
    normHeaders.some((h) => h.includes('room and rate plan'))
  ) {
    return { channel: 'tiket', confident: true };
  }

  // 2. Booking.com signature: Arabic or English/Indonesian statement headers or provider column containing Booking.com
  const hasBookingHeader =
    normHeaders.some(
      (h) =>
        h === 'رقم الحجز' ||
        h === 'الصافي' ||
        h === 'reference number' ||
        h === 'nomor referensi' ||
        h === 'reservation number' ||
        h.includes('vat for online platform')
    ) ||
    sampleRows.slice(0, 5).some((r) =>
      Object.values(r).some((v) =>
        String(v || '')
          .toLowerCase()
          .includes('booking.com')
      )
    );
  if (hasBookingHeader) {
    return { channel: 'booking', confident: true };
  }

  // 3. Agoda signature
  const hasAgodaHeader =
    joinedHeaders.includes('agoda') ||
    normHeaders.some(
      (h) =>
        h === 'bookingid' ||
        h === 'booking id' ||
        h.includes('reference sell') ||
        h.includes('net rate') ||
        h.includes('agoda')
    ) ||
    sampleRows.slice(0, 5).some((r) =>
      Object.values(r).some((v) =>
        String(v || '')
          .toLowerCase()
          .includes('agoda')
      )
    );
  if (hasAgodaHeader) {
    return { channel: 'agoda', confident: true };
  }

  return { channel: 'tiket', confident: false };
}

/**
 * Repairs double-encoded UTF-8 mojibake (common in Booking.com Arabic CSV exports,
 * e.g. "Ø§Ù„Ù†ÙˆØ¹" -> "النوع", "31 Ø£ÙƒØªÙˆØ¨Ø± 2026" -> "31 أكتوبر 2026").
 */
export function repairMojibake(text: string): string {
  if (!text || !/[ØÙâ][\u0080-\u00bf]/.test(text)) return text;
  try {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code > 0xff) return text;
      bytes[i] = code;
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return text;
  }
}

function repairRowStrings(row: Record<string, unknown>): Record<string, unknown> {
  const repaired: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row || {})) {
    const rk = repairMojibake(k);
    repaired[rk] = typeof v === 'string' ? repairMojibake(v) : v;
  }
  return repaired;
}

/**
 * Parses already-extracted sheet rows into normalized `StatementItem[]`.
 */
export function parseOtaStatementRows(
  inputRows: Record<string, unknown>[],
  overrideChannel?: OtaChannelCode
): ParsedStatementResult {
  const rawRows = (inputRows || []).map(repairRowStrings);
  if (rawRows.length === 0) {
    return {
      channel: overrideChannel || 'tiket',
      detectedAutomatically: !overrideChannel,
      items: [],
      skippedRows: 0,
      minCheckIn: null,
      maxCheckIn: null,
      totalNetAmount: 0,
      totalRooms: 0,
    };
  }

  const headers = Array.from(
    new Set(rawRows.flatMap((row) => Object.keys(row || {})))
  );
  const detected = detectOtaChannel(headers, rawRows);
  const channel = overrideChannel || detected.channel;

  const refKey =
    findColumnKey(headers, [
      'Itinerary ID',
      'رقم الحجز',
      'Reference number',
      'Reservation number',
      'Nomor referensi',
      'Booking ID',
      'BookingID',
      'Booking Reference',
      'Order ID',
    ]) || '';

  const checkInKey =
    findColumnKey(headers, [
      'Check in Date',
      'تسجيل الوصول',
      'Check-in',
      'Check in',
      'Arrival',
      'Arrival Date',
      'Tanggal Check-in',
    ]) || '';

  const checkOutKey =
    findColumnKey(headers, [
      'Check out Date',
      'Checkout',
      'Check-out',
      'Check out',
      'Departure',
      'Departure Date',
      'تسجيل المغادرة',
      'Tanggal Check-out',
    ]) || '';

  const paymentDateKey =
    findColumnKey(headers, [
      'Payment Date',
      'تاريخ الدفعة',
      'Payout date',
      'Tanggal pembayaran',
      'Settlement Date',
    ]) || '';

  const guestKey =
    findColumnKey(headers, [
      'اسم الضيف',
      'Guest name',
      'Guest Name',
      'Nama tamu',
      'Customer Name',
      'Customer',
    ]) || '';

  const roomsKey =
    findColumnKey(headers, ['Room', 'Rooms', 'No. of rooms', 'Jumlah kamar']) || '';

  const roomPlanKey =
    findColumnKey(headers, ['Room and Rate Plan', 'Room Type', 'Room name']) || '';

  const typeKey = findColumnKey(headers, ['النوع', 'Type', 'Jenis']) || '';
  const statusKey =
    findColumnKey(headers, ['حالة الحجز', 'Reservation status', 'Status', 'Booking Status']) || '';

  const netKey =
    channel === 'booking'
      ? findColumnKey(headers, [
          'الصافي',
          'Net',
          'Net amount',
          'Bersih',
          'Payout amount',
          'Total Price',
        ]) || ''
      : channel === 'agoda'
      ? findColumnKey(headers, [
          'Net Rate',
          'Net Amount',
          'Payout Amount',
          'Reference Sell Inclusive',
          'Amount',
          'Total Price',
          'Net',
        ]) || ''
      : findColumnKey(headers, ['Total Price', 'Net', 'Net Amount', 'Amount', 'الصافي']) || '';

  const grossKey =
    findColumnKey(headers, [
      'المبلغ',
      'Amount',
      'Gross',
      'Reference Sell Inclusive',
      'Total Price',
    ]) || '';

  const items: StatementItem[] = [];
  let skippedRows = 0;

  rawRows.forEach((row, idx) => {
    const rawType = typeKey ? String(row[typeKey] ?? '').trim().toLowerCase() : '';
    // Skip non-reservation payout/transfer summary lines in Booking.com statements
    if (
      rawType &&
      (rawType === 'payout' ||
        rawType === 'transfer' ||
        rawType === 'دفع' ||
        rawType === 'دفعة' ||
        rawType === 'pembayaran')
    ) {
      skippedRows++;
      return;
    }

    const reference = refKey
      ? String(row[refKey] ?? '')
          .replace(/[\u200e\u200f\ufeff]/g, '')
          .trim()
      : '';
    const checkIn = checkInKey ? parseStatementDate(row[checkInKey]) : null;
    const checkOut = checkOutKey ? parseStatementDate(row[checkOutKey]) : null;
    const netAmount = netKey ? parseStatementAmount(row[netKey]) : 0;

    if (!reference || !checkIn) {
      skippedRows++;
      return;
    }

    const rawRooms = roomsKey ? parseInt(String(row[roomsKey] ?? '1'), 10) : 1;
    const rooms = Number.isFinite(rawRooms) && rawRooms >= 1 ? rawRooms : 1;
    const grossAmount = grossKey && grossKey !== netKey ? parseStatementAmount(row[grossKey]) : null;

    items.push({
      rowNumber: idx + 2,
      reference,
      guestName: guestKey ? String(row[guestKey] ?? '').trim() || null : null,
      checkIn,
      checkOut: checkOut || checkIn,
      paymentDate: paymentDateKey ? parseStatementDate(row[paymentDateKey]) : null,
      rooms,
      netAmount,
      grossAmount,
      roomPlan: roomPlanKey ? String(row[roomPlanKey] ?? '').trim() || null : null,
      rawStatus: statusKey ? String(row[statusKey] ?? '').trim() || null : null,
    });
  });

  let minCheckIn: string | null = null;
  let maxCheckIn: string | null = null;
  let totalNetAmount = 0;
  let totalRooms = 0;

  for (const item of items) {
    totalNetAmount += item.netAmount;
    totalRooms += item.rooms;
    if (!minCheckIn || item.checkIn < minCheckIn) minCheckIn = item.checkIn;
    if (!maxCheckIn || item.checkIn > maxCheckIn) maxCheckIn = item.checkIn;
  }

  return {
    channel,
    detectedAutomatically: !overrideChannel && detected.confident,
    items,
    skippedRows,
    minCheckIn,
    maxCheckIn,
    totalNetAmount,
    totalRooms,
  };
}

/**
 * Parses an uploaded `.xlsx`, `.xls`, or UTF-8 `.csv` ArrayBuffer into normalized statement items.
 */
export function parseOtaStatementArrayBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  overrideChannel?: OtaChannelCode
): ParsedStatementResult {
  const lower = fileName.toLowerCase();
  let workbook: XLSX.WorkBook;

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    // Decode UTF-8 explicitly and auto-repair Booking.com Arabic mojibake before parsing
    const text = repairMojibake(new TextDecoder('utf-8').decode(new Uint8Array(buffer)));
    workbook = XLSX.read(text, { type: 'string', raw: true });
  } else {
    workbook = XLSX.read(buffer, { type: 'array', raw: true });
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return parseOtaStatementRows([], overrideChannel);
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });

  return parseOtaStatementRows(rawRows, overrideChannel);
}

function getEffectiveDbAmount(b: DbBookingForReconciliation): number {
  // Prefer actual `app` payment total (so cash room upgrades like B00339 don't skew OTA totals)
  if (b.appPaidAmount > 0) return Math.round(b.appPaidAmount);
  if (b.allPaidAmount > 0) return Math.round(b.allPaidAmount);
  return Math.round(b.totalAmount);
}

function daysApart(dateA: string, dateB: string): number {
  const a = Date.parse(`${dateA}T00:00:00Z`);
  const b = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.abs(Math.round((a - b) / 86400000));
}

function isNearRefTypo(refA: string, refB: string): boolean {
  const a = refA.trim();
  const b = refB.trim();
  if (!a || !b || a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  // One-character substitution
  if (a.length === b.length) {
    let diffs = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) diffs++;
      if (diffs > 2) return false;
    }
    return diffs <= 2 && a.slice(0, 4) === b.slice(0, 4);
  }
  // One-character deletion/insertion (e.g. 8084082 vs 80847082)
  const shorter = a.length < b.length ? a : b;
  const longer = a.length < b.length ? b : a;
  let i = 0;
  let j = 0;
  let skips = 0;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else {
      skips++;
      j++;
      if (skips > 1) return false;
    }
  }
  return shorter.length >= 6;
}

/**
 * Reconciles parsed OTA statement items against live PMS bookings for that channel.
 */
export function reconcileOtaStatement(
  channel: OtaChannelCode,
  statementItems: StatementItem[],
  dbBookings: DbBookingForReconciliation[],
  options?: {
    checkInWindow?: { from: string; to: string };
  }
): ReconciliationSummary {
  // Keep all active bookings, plus cancelled bookings that carry real non-refundable OTA payouts (paid > 0)
  const activeDb = dbBookings.filter(
    (b) => b.status !== 'cancelled' || b.appPaidAmount > 0 || b.allPaidAmount > 0
  );
  const usedDbIds = new Set<string>();
  const matchedByItemIndex = new Map<number, DbBookingForReconciliation[]>();

  // Pass 1: Exact OTA reference match (supports multi-room rows sharing one Itinerary ID)
  statementItems.forEach((item, idx) => {
    const exactMatches = activeDb.filter(
      (b) => !usedDbIds.has(b.id) && (b.otaReference || '').trim() === item.reference
    );
    if (exactMatches.length > 0) {
      // Take up to item.rooms if multiple exist; if more than item.rooms, extra stays unmatched for duplicate detection
      const chosen = exactMatches.slice(0, Math.max(1, item.rooms));
      chosen.forEach((b) => usedDbIds.add(b.id));
      matchedByItemIndex.set(idx, chosen);
    }
  });

  // Pass 2: Near-reference typo match (e.g. 80002206 vs 80082206 or 8084082 vs 80847082)
  statementItems.forEach((item, idx) => {
    if (matchedByItemIndex.has(idx)) return;
    const typoCandidate = activeDb.find(
      (b) =>
        !usedDbIds.has(b.id) &&
        Boolean(b.otaReference) &&
        isNearRefTypo(item.reference, b.otaReference || '') &&
        daysApart(item.checkIn, b.checkIn) <= 2
    );
    if (typoCandidate) {
      usedDbIds.add(typoCandidate.id);
      matchedByItemIndex.set(idx, [typoCandidate]);
    }
  });

  // Pass 3: Exact check-in + exact amount match (for bookings with missing OTA reference)
  statementItems.forEach((item, idx) => {
    const existing = matchedByItemIndex.get(idx) || [];
    const remainingRoomsNeeded = item.rooms - existing.length;
    if (remainingRoomsNeeded <= 0) return;

    const perRoomTarget = Math.round(item.netAmount / item.rooms);
    const candidates = activeDb.filter(
      (b) =>
        !usedDbIds.has(b.id) &&
        b.checkIn === item.checkIn &&
        getEffectiveDbAmount(b) === perRoomTarget &&
        !(b.otaReference || '').trim()
    );

    if (candidates.length >= remainingRoomsNeeded) {
      const chosen = candidates.slice(0, remainingRoomsNeeded);
      chosen.forEach((b) => usedDbIds.add(b.id));
      matchedByItemIndex.set(idx, [...existing, ...chosen]);
    }
  });

  // Pass 4: Fallback for unmatched items — same check-in + similar guest name OR exact amount within ±2 days (date shift)
  statementItems.forEach((item, idx) => {
    const existing = matchedByItemIndex.get(idx) || [];
    const remainingRoomsNeeded = item.rooms - existing.length;
    if (remainingRoomsNeeded <= 0) return;

    // 4a. Same check-in & similar guest name (Booking.com / Agoda)
    if (item.guestName) {
      const guestMatch = activeDb.find(
        (b) =>
          !usedDbIds.has(b.id) &&
          daysApart(item.checkIn, b.checkIn) <= 2 &&
          doesGuestNameLookDuplicate(item.guestName, b.guestName)
      );
      if (guestMatch) {
        usedDbIds.add(guestMatch.id);
        matchedByItemIndex.set(idx, [...existing, guestMatch]);
        return;
      }
    }

    // 4b. Multi-room or single-room with slight price/rounding error on exact same check-in & missing ref
    const perRoomTarget = Math.round(item.netAmount / item.rooms);
    const closePriceCandidates = activeDb
      .filter(
        (b) =>
          !usedDbIds.has(b.id) &&
          b.checkIn === item.checkIn &&
          Math.abs(getEffectiveDbAmount(b) - perRoomTarget) <= Math.max(25000, Math.round(perRoomTarget * 0.1))
      )
      .sort(
        (a, b) =>
          Math.abs(getEffectiveDbAmount(a) - perRoomTarget) -
          Math.abs(getEffectiveDbAmount(b) - perRoomTarget)
      );

    if (closePriceCandidates.length >= remainingRoomsNeeded) {
      const chosen = closePriceCandidates.slice(0, remainingRoomsNeeded);
      chosen.forEach((b) => usedDbIds.add(b.id));
      matchedByItemIndex.set(idx, [...existing, ...chosen]);
      return;
    }

    // 4c. Exact amount shifted by ±1..2 days (date shift like B00305 / B00315)
    if (remainingRoomsNeeded === 1 && existing.length === 0) {
      const dateShiftCandidate = activeDb.find(
        (b) =>
          !usedDbIds.has(b.id) &&
          daysApart(item.checkIn, b.checkIn) > 0 &&
          daysApart(item.checkIn, b.checkIn) <= 2 &&
          getEffectiveDbAmount(b) === item.netAmount
      );
      if (dateShiftCandidate) {
        usedDbIds.add(dateShiftCandidate.id);
        matchedByItemIndex.set(idx, [dateShiftCandidate]);
      }
    }
  });

  const rows: ReconciliationRow[] = [];

  // Build rows for all statement items
  statementItems.forEach((item, idx) => {
    const matched = matchedByItemIndex.get(idx) || [];
    if (matched.length === 0) {
      rows.push({
        key: `stmt-${item.rowNumber}-${item.reference}`,
        status: 'missing_in_db',
        reference: item.reference,
        statementItem: item,
        dbBookings: [],
        statementAmount: item.netAmount,
        dbAmount: 0,
        diff: -item.netAmount,
        statementCheckIn: item.checkIn,
        dbCheckIn: null,
        missingOtaRefInDb: false,
        refTypoInDb: false,
      });
      return;
    }

    const dbAmount = matched.reduce((s, b) => s + getEffectiveDbAmount(b), 0);
    const diff = dbAmount - item.netAmount;
    const hasPriceDiff = diff !== 0 || matched.length !== item.rooms;
    const hasDateDiff = matched.some((b) => b.checkIn !== item.checkIn);
    const missingOtaRefInDb = matched.some((b) => !(b.otaReference || '').trim());
    const refTypoInDb = matched.some(
      (b) => Boolean((b.otaReference || '').trim()) && (b.otaReference || '').trim() !== item.reference
    );

    let status: ReconciliationRowStatus = 'matched';
    if (hasPriceDiff && hasDateDiff) {
      status = 'price_and_date_mismatch';
    } else if (hasPriceDiff) {
      status = 'price_mismatch';
    } else if (hasDateDiff) {
      status = 'date_mismatch';
    }

    rows.push({
      key: `stmt-${item.rowNumber}-${item.reference}`,
      status,
      reference: item.reference,
      statementItem: item,
      dbBookings: matched,
      statementAmount: item.netAmount,
      dbAmount,
      diff,
      statementCheckIn: item.checkIn,
      dbCheckIn: matched[0]?.checkIn || null,
      missingOtaRefInDb,
      refTypoInDb,
    });
  });

  // Classify remaining unmatched DB bookings (duplicate vs extra), ignoring buffer bookings outside statement window
  const matchedDbList = Array.from(matchedByItemIndex.values()).flat();
  const windowFrom = options?.checkInWindow?.from;
  const windowTo = options?.checkInWindow?.to;
  const unmatchedDb = activeDb.filter((b) => {
    if (usedDbIds.has(b.id)) return false;
    if (windowFrom && b.checkIn < windowFrom) return false;
    if (windowTo && b.checkIn > windowTo) return false;
    return true;
  });

  for (const b of unmatchedDb) {
    const dbAmt = getEffectiveDbAmount(b);
    const looksLikeDuplicate = matchedDbList.some(
      (m) =>
        (Boolean(b.otaReference) &&
          (b.otaReference || '').trim() === (m.otaReference || '').trim()) ||
        (m.checkIn === b.checkIn &&
          (doesGuestNameLookDuplicate(b.guestName, m.guestName) ||
            (getEffectiveDbAmount(m) === dbAmt && !(b.otaReference || '').trim())))
    );

    rows.push({
      key: `db-extra-${b.id}`,
      status: looksLikeDuplicate ? 'duplicate_in_db' : 'extra_in_db',
      reference: b.otaReference || '—',
      statementItem: null,
      dbBookings: [b],
      statementAmount: 0,
      dbAmount: dbAmt,
      diff: dbAmt,
      statementCheckIn: null,
      dbCheckIn: b.checkIn,
      missingOtaRefInDb: !(b.otaReference || '').trim(),
      refTypoInDb: false,
    });
  }

  // Sort rows so issues appear FIRST (missing, duplicate, price/date mismatch, extra, then matched)
  const priority: Record<ReconciliationRowStatus, number> = {
    duplicate_in_db: 1,
    missing_in_db: 2,
    price_and_date_mismatch: 3,
    price_mismatch: 4,
    date_mismatch: 5,
    extra_in_db: 6,
    matched: 7,
  };
  rows.sort((a, b) => {
    const pDiff = priority[a.status] - priority[b.status];
    if (pDiff !== 0) return pDiff;
    const dateA = a.statementCheckIn || a.dbCheckIn || '';
    const dateB = b.statementCheckIn || b.dbCheckIn || '';
    return dateA.localeCompare(dateB);
  });

  const statementTotal = statementItems.reduce((s, i) => s + i.netAmount, 0);
  const statementRooms = statementItems.reduce((s, i) => s + i.rooms, 0);
  const accountedDbBookings = [...matchedDbList, ...unmatchedDb];
  const dbTotal = accountedDbBookings.reduce((s, b) => s + getEffectiveDbAmount(b), 0);

  return {
    channel,
    statementTotal,
    statementCount: statementItems.length,
    statementRooms,
    dbTotal,
    dbCount: accountedDbBookings.length,
    netDifference: dbTotal - statementTotal,
    matchedCount: rows.filter((r) => r.status === 'matched').length,
    priceMismatchCount: rows.filter(
      (r) => r.status === 'price_mismatch' || r.status === 'price_and_date_mismatch'
    ).length,
    dateMismatchCount: rows.filter(
      (r) => r.status === 'date_mismatch' || r.status === 'price_and_date_mismatch'
    ).length,
    missingInDbCount: rows.filter((r) => r.status === 'missing_in_db').length,
    duplicateInDbCount: rows.filter((r) => r.status === 'duplicate_in_db').length,
    extraInDbCount: rows.filter((r) => r.status === 'extra_in_db').length,
    rows,
  };
}
