import type { FirstPaymentDecision, PaymentMethodCode } from './bookingHelpers';

export const NEW_BOOKING_DRAFT_STORAGE_KEY = 'almagd_new_booking_draft_v1';
export const NEW_BOOKING_DRAFT_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export function normalizeDirtyValue(value: unknown): unknown {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') {
    return Number.isNaN(value) ? 0 : value;
  }
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.map(normalizeDirtyValue);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = normalizeDirtyValue((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return String(value);
}

export function isSnapshotDirty(
  baseline: Record<string, unknown>,
  current: Record<string, unknown>
): boolean {
  const keys = new Set([...Object.keys(baseline), ...Object.keys(current)]);
  for (const key of keys) {
    const bVal = JSON.stringify(normalizeDirtyValue(baseline[key]));
    const cVal = JSON.stringify(normalizeDirtyValue(current[key]));
    if (bVal !== cVal) return true;
  }
  return false;
}

export interface BookingDirtyBaseline {
  guestId: string | null;
  unitId: number | null;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  sourceCode: string;
  otaReference: string;
  dueDate: string;
  notes: string;
  totalAmount: number;
  pricePerNight: number;
  commissionableInput: number;
  firstPaymentMode: 'full' | 'partial';
  paymentMethod: '' | PaymentMethodCode;
  paymentPaidOn: string;
  paymentRef: string;
}

export interface BookingDirtyCurrent extends BookingDirtyBaseline {
  isManualPrice: boolean;
  extraUnitCount: number;
  paymentDecision: FirstPaymentDecision;
  paymentAmount: number;
  inlineGuestDirty?: boolean;
}

export function isBookingFormDirty(params: {
  isEdit: boolean;
  baseline: BookingDirtyBaseline;
  current: BookingDirtyCurrent;
}): boolean {
  const { isEdit, baseline, current } = params;

  if (isEdit) {
    return isSnapshotDirty(
      {
        guestId: baseline.guestId,
        unitId: baseline.unitId,
        checkIn: baseline.checkIn,
        checkOut: baseline.checkOut,
        adults: baseline.adults,
        children: baseline.children,
        sourceCode: baseline.sourceCode,
        otaReference: baseline.otaReference,
        dueDate: baseline.dueDate,
        notes: baseline.notes,
        totalAmount: baseline.totalAmount,
      },
      {
        guestId: current.guestId,
        unitId: current.unitId,
        checkIn: current.checkIn,
        checkOut: current.checkOut,
        adults: current.adults,
        children: current.children,
        sourceCode: current.sourceCode,
        otaReference: current.otaReference,
        dueDate: current.dueDate,
        notes: current.notes,
        totalAmount: current.totalAmount,
      }
    );
  }

  // Create mode
  if (current.extraUnitCount > 0) return true;
  if (current.paymentDecision !== null) return true;
  if (current.inlineGuestDirty) return true;

  const baseCompare = isSnapshotDirty(
    {
      guestId: baseline.guestId,
      unitId: baseline.unitId,
      checkIn: baseline.checkIn,
      checkOut: baseline.checkOut,
      adults: baseline.adults,
      children: baseline.children,
      sourceCode: baseline.sourceCode,
      otaReference: baseline.otaReference,
      dueDate: baseline.dueDate,
      notes: baseline.notes,
      firstPaymentMode: baseline.firstPaymentMode,
      paymentMethod: baseline.paymentMethod,
      paymentPaidOn: baseline.paymentPaidOn,
      paymentRef: baseline.paymentRef,
    },
    {
      guestId: current.guestId,
      unitId: current.unitId,
      checkIn: current.checkIn,
      checkOut: current.checkOut,
      adults: current.adults,
      children: current.children,
      sourceCode: current.sourceCode,
      otaReference: current.otaReference,
      dueDate: current.dueDate,
      notes: current.notes,
      firstPaymentMode: current.firstPaymentMode,
      paymentMethod: current.paymentMethod,
      paymentPaidOn: current.paymentPaidOn,
      paymentRef: current.paymentRef,
    }
  );
  if (baseCompare) return true;

  // Only treat price changes as dirty when staff manually modified price
  // (avoids false positives when unit default_rate loads asynchronously)
  if (current.isManualPrice) {
    return isSnapshotDirty(
      {
        totalAmount: baseline.totalAmount,
        pricePerNight: baseline.pricePerNight,
        commissionableInput: baseline.commissionableInput,
      },
      {
        totalAmount: current.totalAmount,
        pricePerNight: current.pricePerNight,
        commissionableInput: current.commissionableInput,
      }
    );
  }

  return false;
}

export interface NewBookingDraftData {
  guestId: string | null;
  guestName: string | null;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  unitId: number | null;
  extraUnitIds: Array<number | null>;
  isManualPrice: boolean;
  priceMode: 'per_night' | 'total';
  pricePerNight: number;
  commissionableInput: number;
  totalAmount: number;
  sourceCode: string;
  otaReference: string;
  dueDate: string;
  notes: string;
  paymentDecision: FirstPaymentDecision;
  firstPaymentMode: 'full' | 'partial';
  paymentAmount: number;
  paymentMethod: '' | PaymentMethodCode;
  paymentPaidOn: string;
  paymentRef: string;
}

interface StoredNewBookingDraft {
  version: 1;
  scopeKey: string;
  savedAt: number;
  data: NewBookingDraftData;
}

export function buildNewBookingDraftScopeKey(params: {
  unitId?: number | null;
  from?: string | null;
  to?: string | null;
  guestId?: string | null;
  source?: string | null;
  otaRef?: string | null;
}): string {
  return JSON.stringify({
    u: params.unitId ?? null,
    f: params.from || '',
    t: params.to || '',
    g: params.guestId || '',
    s: params.source || '',
    r: params.otaRef || '',
  });
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveNewBookingDraft(
  scopeKey: string,
  data: NewBookingDraftData,
  storage?: Storage
): void {
  const store = storage ?? getDefaultStorage();
  if (!store) return;
  try {
    const payload: StoredNewBookingDraft = {
      version: 1,
      scopeKey,
      savedAt: Date.now(),
      data,
    };
    store.setItem(NEW_BOOKING_DRAFT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadNewBookingDraft(
  scopeKey: string,
  storage?: Storage,
  nowMs: number = Date.now()
): { savedAt: number; data: NewBookingDraftData } | null {
  const store = storage ?? getDefaultStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(NEW_BOOKING_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredNewBookingDraft> | null;
    if (
      !parsed ||
      parsed.version !== 1 ||
      parsed.scopeKey !== scopeKey ||
      typeof parsed.savedAt !== 'number' ||
      !parsed.data ||
      typeof parsed.data !== 'object'
    ) {
      return null;
    }
    if (nowMs - parsed.savedAt > NEW_BOOKING_DRAFT_TTL_MS || parsed.savedAt > nowMs + 60_000) {
      store.removeItem(NEW_BOOKING_DRAFT_STORAGE_KEY);
      return null;
    }
    return { savedAt: parsed.savedAt, data: parsed.data };
  } catch {
    return null;
  }
}

export function clearNewBookingDraft(scopeKey?: string, storage?: Storage): void {
  const store = storage ?? getDefaultStorage();
  if (!store) return;
  try {
    if (!scopeKey) {
      store.removeItem(NEW_BOOKING_DRAFT_STORAGE_KEY);
      return;
    }
    const raw = store.getItem(NEW_BOOKING_DRAFT_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<StoredNewBookingDraft> | null;
    if (!parsed || parsed.scopeKey === scopeKey) {
      store.removeItem(NEW_BOOKING_DRAFT_STORAGE_KEY);
    }
  } catch {
    try {
      store.removeItem(NEW_BOOKING_DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
