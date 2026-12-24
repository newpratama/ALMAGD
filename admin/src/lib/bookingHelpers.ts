import { differenceInCalendarDays, parseISO } from 'date-fns';
import {
  extractOtaVoucherFromNotes,
  formatIDRWithCommas,
  invertOtaNetPayout,
} from './money';

export const OTA_SOURCES = ['tiket', 'booking', 'agoda', 'traveloka', 'trip'] as const;
export const OTA_COMMISSIONABLE_SOURCES = ['booking', 'agoda'] as const;

export type OtaEntryMode = 'commissionable' | 'net';

export function isOtaSource(sourceCode: string | null | undefined): boolean {
  if (!sourceCode) return false;
  return OTA_SOURCES.includes(sourceCode.toLowerCase() as any);
}

export function isOtaCommissionableSource(sourceCode: string | null | undefined): boolean {
  if (!sourceCode) return false;
  return OTA_COMMISSIONABLE_SOURCES.includes(sourceCode.toLowerCase() as any);
}

/**
 * Returns true when a payment's `paid_on` date MUST be locked to the booking's `check_in` date.
 * Applies strictly to app/OTA collections (`method === 'app'`). Cash, transfer, and other methods
 * remain freely editable (e.g., cash/transfer walk-in payments or extra cash upgrades at reception).
 */
export function isAppPaymentDateLocked(
  paymentMethod: string | null | undefined,
  bookingCheckIn?: string | null
): boolean {
  return (paymentMethod || '').toLowerCase() === 'app' && Boolean(bookingCheckIn);
}

/**
 * Returns true when the user MUST manually choose the payment/due date (no silent today default).
 * Applies strictly to cash (`cash`) and bank transfer (`transfer`) payments.
 */
export function isManualPaymentDateRequired(
  paymentMethod: string | null | undefined
): boolean {
  const m = (paymentMethod || '').toLowerCase();
  return m === 'cash' || m === 'transfer';
}

export const VALID_PAYMENT_METHODS = ['cash', 'transfer', 'app', 'other'] as const;
export type PaymentMethodCode = (typeof VALID_PAYMENT_METHODS)[number];

/**
 * Returns true when `paymentMethod` is an explicitly chosen valid payment method.
 */
export function isValidPaymentMethod(
  paymentMethod: string | null | undefined
): paymentMethod is PaymentMethodCode {
  if (!paymentMethod) return false;
  return VALID_PAYMENT_METHODS.includes(paymentMethod.toLowerCase() as PaymentMethodCode);
}

/**
 * Resolves the mandatory `paid_on` date for a payment.
 * For `method === 'app'` payments, ALWAYS enforces `bookingCheckIn` (arrival date).
 * For non-app methods (`cash`, `transfer`, `other`), preserves `requestedPaidOn`.
 */
export function resolveEnforcedPaymentDate(params: {
  method: string | null | undefined;
  bookingCheckIn: string | null | undefined;
  requestedPaidOn?: string | null;
  fallbackDate?: string;
}): string {
  const { method, bookingCheckIn, requestedPaidOn, fallbackDate = '' } = params;
  if (isAppPaymentDateLocked(method, bookingCheckIn) && bookingCheckIn) {
    return bookingCheckIn;
  }
  return requestedPaidOn || bookingCheckIn || fallbackDate;
}

/**
 * Resolves the mandatory `due_date` for a booking.
 * For OTA / App bookings (`tiket`, `booking`, `agoda`, `traveloka`, `trip`), ALWAYS enforces `checkIn`.
 * For non-OTA bookings (`walk_in`, `other`), preserves `requestedDueDate`.
 */
export function resolveEnforcedBookingDueDate(params: {
  sourceCode: string | null | undefined;
  checkIn: string | null | undefined;
  requestedDueDate?: string | null;
}): string | null {
  const { sourceCode, checkIn, requestedDueDate } = params;
  if (isOtaSource(sourceCode) && checkIn) {
    return checkIn;
  }
  return requestedDueDate || null;
}

export interface InitialBookingPricingState {
  otaEntryMode: OtaEntryMode;
  commissionableInput: number;
  totalAmount: number;
  pricePerNight: number;
}

/**
 * Computes initial OTA/pricing state for `BookingForm`.
 * For new bookings, defaults to `0` (or the selected unit's system rate when chosen)
 * so staff never accidentally save a hardcoded placeholder price.
 * In edit mode (`initialBooking` provided), `total_amount` in DB is already the saved
 * net bank amount, so `otaEntryMode` always defaults to `'net'` to prevent double deduction.
 */
export function getInitialBookingPricingState(
  initialBooking?: {
    source_code?: string | null;
    total_amount?: number | null;
    notes?: string | null;
    check_in?: string | null;
    check_out?: string | null;
  } | null,
  defaultAmount = 0
): InitialBookingPricingState {
  if (!initialBooking) {
    const safeDefault = Math.max(0, Math.round(Number(defaultAmount || 0)));
    return {
      otaEntryMode: 'net',
      commissionableInput: safeDefault,
      totalAmount: safeDefault,
      pricePerNight: safeDefault,
    };
  }

  const savedTotal = Math.max(0, Math.round(Number(initialBooking.total_amount ?? 0)));
  const isCommissionable = isOtaCommissionableSource(initialBooking.source_code);

  let nights = 1;
  if (
    initialBooking.check_in &&
    initialBooking.check_out &&
    initialBooking.check_out > initialBooking.check_in
  ) {
    try {
      const diff = differenceInCalendarDays(
        parseISO(initialBooking.check_out),
        parseISO(initialBooking.check_in)
      );
      if (diff >= 1) nights = diff;
    } catch {
      nights = 1;
    }
  }

  const commissionableInput = isCommissionable
    ? extractOtaVoucherFromNotes(initialBooking.notes, savedTotal) ??
      invertOtaNetPayout(savedTotal)
    : savedTotal;

  return {
    otaEntryMode: 'net',
    commissionableInput,
    totalAmount: savedTotal,
    pricePerNight: Math.round(savedTotal / nights),
  };
}

/**
 * Builds final booking notes, appending an OTA voucher audit trail only when
 * creating a commissionable OTA booking or when editing and changing the net amount
 * via commissionable mode (never duplicating identical audit lines).
 */
export function buildBookingFinalNotes(params: {
  rawNotes: string;
  isEdit: boolean;
  initialTotalAmount?: number | null;
  sourceCode: string;
  otaEntryMode: OtaEntryMode;
  commissionableInput: number;
  totalAmount: number;
}): string | null {
  const {
    rawNotes,
    isEdit,
    initialTotalAmount,
    sourceCode,
    otaEntryMode,
    commissionableInput,
    totalAmount,
  } = params;

  const trimmedNotes = rawNotes.trim();
  if (!isOtaCommissionableSource(sourceCode) || otaEntryMode !== 'commissionable') {
    return trimmedNotes || null;
  }

  if (
    isEdit &&
    initialTotalAmount !== undefined &&
    initialTotalAmount !== null &&
    Math.round(Number(initialTotalAmount)) === Math.round(totalAmount)
  ) {
    return trimmedNotes || null;
  }

  const channelLabel = sourceCode.toLowerCase() === 'booking' ? 'Booking.com' : 'Agoda';
  const otaAuditNote = `[سند ${channelLabel}: المبلغ الاسمي ${formatIDRWithCommas(commissionableInput)} | الصافي للبنك ${formatIDRWithCommas(totalAmount)}]`;

  if (!trimmedNotes) return otaAuditNote;
  if (trimmedNotes.endsWith(otaAuditNote)) return trimmedNotes;
  return `${trimmedNotes}\n${otaAuditNote}`;
}

export function formatLeadTime(checkInDate: string | null | undefined, baseDate: string, lang: 'id' | 'ar'): string | null {
  if (!checkInDate) return null;
  try {
    const days = differenceInCalendarDays(parseISO(checkInDate), parseISO(baseDate));
    if (days <= 0) return null;
    
    if (lang === 'ar') {
      if (days === 1) return 'غداً';
      if (days === 2) return 'بعد يومين';
      if (days >= 3 && days <= 10) return `بعد ${days} أيام`;
      if (days >= 11 && days <= 16) return 'بعد أسبوعين تقريباً';
      if (days >= 17 && days <= 24) return 'بعد 3 أسابيع';
      if (days >= 25 && days <= 35) return 'بعد شهر';
      return `بعد ${days} يوماً`;
    }

    if (days === 1) return 'Besok';
    if (days === 2) return 'Lusa';
    if (days === 7) return '1 minggu lagi';
    if (days === 14) return '2 minggu lagi';
    return `Dalam ${days} hari`;
  } catch {
    return null;
  }
}

export interface OtaReferenceValidationResult {
  valid: boolean;
  errorKey?: string;
  warningKey?: string;
}

/**
 * Validates OTA reference presence and checks channel-specific format conventions.
 * Empty OTA references are blocked on new OTA bookings (and when switching to an OTA
 * source or clearing an existing reference), while format mismatches emit a soft warning
 * (e.g., entering a 10-digit Tiket.com Order ID instead of an 8-digit Itinerary ID).
 */
export function validateOtaReference(
  sourceCode: string | null | undefined,
  otaReference: string | null | undefined,
  options?: {
    isEdit?: boolean;
    initialOtaReference?: string | null;
    initialSourceCode?: string | null;
  }
): OtaReferenceValidationResult {
  if (!isOtaSource(sourceCode)) {
    return { valid: true };
  }

  const normalizedSource = (sourceCode || '').toLowerCase();
  const trimmed = (otaReference || '').trim();
  const isLegacyEmptyOnEdit = Boolean(
    options?.isEdit &&
      !(options.initialOtaReference || '').trim() &&
      (options.initialSourceCode || '').toLowerCase() === normalizedSource
  );

  if (!trimmed) {
    if (isLegacyEmptyOnEdit) {
      return { valid: true, warningKey: 'booking.otaReferenceMissingLegacyWarning' };
    }
    return { valid: false, errorKey: 'booking.otaReferenceRequired' };
  }

  if (normalizedSource === 'tiket') {
    if (/^\d{10,}$/.test(trimmed)) {
      return { valid: true, warningKey: 'booking.tiketRefOrderIdWarning' };
    }
    if (!/^\d{8}$/.test(trimmed)) {
      return { valid: true, warningKey: 'booking.tiketRefFormatWarning' };
    }
  } else if (normalizedSource === 'booking') {
    if (!/^\d{10}$/.test(trimmed)) {
      return { valid: true, warningKey: 'booking.bookingRefFormatWarning' };
    }
  } else if (normalizedSource === 'agoda') {
    if (trimmed.length < 6) {
      return { valid: true, warningKey: 'booking.otaRefShortWarning' };
    }
  }

  return { valid: true };
}

/**
 * Computes how much a non-refund payment would exceed the booking's current `total_amount`,
 * e.g. when a guest pays an extra cash/transfer room upgrade on top of an already-paid OTA stay.
 */
export function calculateOverpaymentExcess(params: {
  bookingTotalAmount?: number | null;
  currentPaidAmount?: number | null;
  paymentAmount: number;
  isRefund?: boolean;
  editingPreviousAmount?: number | null;
}): number {
  const {
    bookingTotalAmount,
    currentPaidAmount,
    paymentAmount,
    isRefund = false,
    editingPreviousAmount = 0,
  } = params;

  if (
    isRefund ||
    !Number.isFinite(paymentAmount) ||
    paymentAmount <= 0 ||
    bookingTotalAmount === undefined ||
    bookingTotalAmount === null ||
    currentPaidAmount === undefined ||
    currentPaidAmount === null
  ) {
    return 0;
  }

  const priorPaid = Math.max(0, Number(currentPaidAmount) - Number(editingPreviousAmount || 0));
  const projectedPaid = priorPaid + paymentAmount;
  const excess = Math.round(projectedPaid - Number(bookingTotalAmount));
  return excess > 0 ? excess : 0;
}

/**
 * Returns true if a booking is past checkout (`check_out < referenceDate`),
 * still open (`confirmed` or `checked_in`), and fully paid (`balance <= 0`).
 */
export function isEligibleForAutoCheckout(
  booking: {
    status?: string | null;
    check_out?: string | null;
    balance?: number | null;
  },
  referenceDate: string
): boolean {
  if (booking.status !== 'confirmed' && booking.status !== 'checked_in') {
    return false;
  }
  if (!booking.check_out || booking.check_out >= referenceDate) {
    return false;
  }
  return Number(booking.balance ?? 0) <= 0;
}

const GUEST_TITLE_STOPWORDS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'ibu', 'pak', 'bpk', 'tn', 'ny', 'sdr', 'sdri']);

function normalizeGuestTokens(name: string | null | undefined): string[] {
  if (!name) return [];
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff\s]/gi, ' ')
    .split(/\s+/)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length >= 2 && !GUEST_TITLE_STOPWORDS.has(tok));
}

/**
 * Checks whether two guest names on the same check-in date and channel look like
 * potential duplicates (e.g. "yulianto" vs "yulianto yulianto", or "andri prastyo" vs "andri agusetyono").
 */
export function doesGuestNameLookDuplicate(
  nameA: string | null | undefined,
  nameB: string | null | undefined
): boolean {
  const tokensA = normalizeGuestTokens(nameA);
  const tokensB = normalizeGuestTokens(nameB);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const joinedA = tokensA.join(' ');
  const joinedB = tokensB.join(' ');
  if (joinedA === joinedB) return true;

  if (
    (joinedA.length >= 4 && joinedB.includes(joinedA)) ||
    (joinedB.length >= 4 && joinedA.includes(joinedB))
  ) {
    return true;
  }

  // First substantial name token match (min 4 chars) on the same date & channel
  if (tokensA[0].length >= 4 && tokensA[0] === tokensB[0]) {
    return true;
  }

  return false;
}

export const MIN_TYPICAL_BOOKING_AMOUNT_IDR = 50000;

export type FirstPaymentDecision = 'yes' | 'no' | null;

/**
 * Computes the system-defined price for a booking based on a unit's configured `default_rate`
 * and number of nights. Returns `0` when no unit is selected or the unit has no rate configured.
 */
export function resolveUnitSystemPrice(
  unitDefaultRate: number | string | null | undefined,
  nights: number
): { pricePerNight: number; totalAmount: number } {
  const rate = Number(unitDefaultRate ?? 0);
  if (!Number.isFinite(rate) || rate <= 0) {
    return { pricePerNight: 0, totalAmount: 0 };
  }
  const roundedRate = Math.round(rate);
  const effectiveNights = Math.max(1, Math.floor(nights || 1));
  return {
    pricePerNight: roundedRate,
    totalAmount: roundedRate * effectiveNights,
  };
}

export interface BookingAmountsValidationResult {
  totalErrorKey?: string;
  paymentDecisionErrorKey?: string;
  paymentMethodErrorKey?: string;
  paymentErrorKey?: string;
  dueDateErrorKey?: string;
  suspiciousLowTotal: boolean;
}

/**
 * Validates booking total_amount, mandatory first-payment decision (yes/no), mandatory payment method,
 * optional first payment amount, and mandatory manual date selection for cash/transfer payments:
 * - Blocks total <= 0 on new bookings
 * - Requires explicit yes/no choice for first payment on new bookings (when `paymentDecision` is provided)
 * - Requires explicit payment method (`cash`, `transfer`, `app`, `other`) when first payment is enabled
 * - Blocks first payment <= 0 when enabled
 * - Blocks first payment > total_amount (prevents extra-zero typos / negative balances)
 * - Requires user-selected due/payment date when first payment method is `cash` or `transfer`
 * - Flags suspiciously low totals (< Rp 50,000, e.g. typing 350 instead of 350,000)
 */
export function validateBookingAmounts(params: {
  isEdit: boolean;
  totalAmount: number;
  hasFirstPayment: boolean;
  paymentAmount: number;
  isOta?: boolean;
  firstPaymentMode?: 'full' | 'partial';
  paymentDecision?: FirstPaymentDecision;
  paymentMethod?: string | null;
  paymentDueDate?: string | null;
}): BookingAmountsValidationResult {
  const {
    isEdit,
    totalAmount,
    hasFirstPayment,
    paymentAmount,
    isOta = false,
    firstPaymentMode = 'full',
    paymentDecision,
    paymentMethod,
    paymentDueDate,
  } = params;

  const result: BookingAmountsValidationResult = {
    suspiciousLowTotal:
      Number.isFinite(totalAmount) &&
      totalAmount > 0 &&
      totalAmount < MIN_TYPICAL_BOOKING_AMOUNT_IDR,
  };

  if (!isEdit && paymentDecision === null) {
    result.paymentDecisionErrorKey = 'booking.paymentDecisionRequired';
  }

  if (
    !isEdit &&
    hasFirstPayment &&
    !isOta &&
    paymentMethod !== undefined &&
    !isValidPaymentMethod(paymentMethod)
  ) {
    result.paymentMethodErrorKey = 'booking.paymentMethodRequired';
  }

  if (
    !isEdit &&
    hasFirstPayment &&
    isManualPaymentDateRequired(paymentMethod) &&
    !(paymentDueDate || '').trim()
  ) {
    result.dueDateErrorKey = 'booking.dueDateRequiredForCashTransfer';
  }

  if (!Number.isFinite(totalAmount) || totalAmount < 0) {
    result.totalErrorKey = 'booking.totalMustBePositive';
    return result;
  }

  if (!isEdit && totalAmount <= 0) {
    result.totalErrorKey = 'booking.totalMustBePositive';
    return result;
  }

  if (!isEdit && hasFirstPayment && !isOta && firstPaymentMode === 'partial') {
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      result.paymentErrorKey = 'booking.firstPaymentMustBePositive';
    } else if (paymentAmount > totalAmount) {
      result.paymentErrorKey = 'booking.firstPaymentExceedsTotal';
    }
  } else if (!isEdit && hasFirstPayment && !isOta && paymentAmount > totalAmount) {
    result.paymentErrorKey = 'booking.firstPaymentExceedsTotal';
  }

  return result;
}

/**
 * Checks whether two units conflict in the villa/room hierarchy
 * (same unit, or one is the parent villa of the other room).
 */
export function hasUnitHierarchyConflict(
  unitA: { id: number; parent_id?: number | null },
  unitB: { id: number; parent_id?: number | null }
): boolean {
  if (unitA.id === unitB.id) return true;
  if (unitA.parent_id && unitA.parent_id === unitB.id) return true;
  if (unitB.parent_id && unitB.parent_id === unitA.id) return true;
  return false;
}

/**
 * Splits a multi-unit booking's grand total and optional first payment across `unitCount` units
 * with exact integer rounding so the sum ALWAYS equals grandTotal and paidTotal to the single rupiah.
 */
export function allocateMultiUnitAmounts(
  unitCount: number,
  grandTotal: number,
  paidTotal: number
): { unitTotals: number[]; unitPayments: number[] } {
  const n = Math.max(1, Math.floor(unitCount));
  const totalInt = Math.max(0, Math.round(grandTotal));
  const paidInt = Math.max(0, Math.min(totalInt, Math.round(paidTotal)));

  const baseTotal = Math.floor(totalInt / n);
  const remTotal = totalInt - baseTotal * n;
  const unitTotals = Array.from({ length: n }, (_, i) => baseTotal + (i < remTotal ? 1 : 0));

  const basePaid = Math.floor(paidInt / n);
  const remPaid = paidInt - basePaid * n;
  const unitPayments = Array.from({ length: n }, (_, i) =>
    Math.min(unitTotals[i], basePaid + (i < remPaid ? 1 : 0))
  );

  return { unitTotals, unitPayments };
}

export interface CancelledFinancialState {
  isCancelledOrNoShow: boolean;
  retainedFee: number;
  paidAmount: number;
  refundDueAmount: number;
  feeBalanceDue: number;
  hasNonRefundableFee: boolean;
  isNonRefundableSettled: boolean;
  effectivePaymentStatus: string;
}

/**
 * Resolves the accurate accounting state for a booking, distinguishing between:
 * - Cancelled & refunded / free (`total_amount = 0, paid <= 0`) -> `'cancelled'`
 * - Cancelled with money owed back to guest (`paid > total_amount`) -> `'refund_due'`
 * - Cancelled / No-Show with non-refundable fee retained (`total_amount > 0, paid >= total_amount`) -> `'non_refundable'`
 * - Cancelled / No-Show with non-refundable fee partially/unpaid (`total_amount > 0, paid < total_amount`) -> `'partial'` / `'unpaid'`
 */
export function resolveCancelledFinancialState(booking: {
  status?: string | null;
  total_amount?: number | null;
  paid?: number | null;
  balance?: number | null;
  payment_status?: string | null;
}): CancelledFinancialState {
  const status = (booking.status || '').toLowerCase();
  const isCancelledOrNoShow = status === 'cancelled' || status === 'no_show';
  const retainedFee = Math.max(0, Math.round(Number(booking.total_amount ?? 0)));
  const paidAmount = Math.round(Number(booking.paid ?? 0));
  const refundDueAmount = Math.max(0, paidAmount - retainedFee);
  const feeBalanceDue = Math.max(0, retainedFee - paidAmount);

  if (!isCancelledOrNoShow) {
    const fallbackStatus =
      paidAmount >= retainedFee && retainedFee > 0
        ? 'paid'
        : paidAmount > 0
        ? 'partial'
        : 'unpaid';
    return {
      isCancelledOrNoShow: false,
      retainedFee,
      paidAmount,
      refundDueAmount,
      feeBalanceDue,
      hasNonRefundableFee: false,
      isNonRefundableSettled: false,
      effectivePaymentStatus: booking.payment_status || fallbackStatus,
    };
  }

  let effectivePaymentStatus: string;
  if (refundDueAmount > 0) {
    effectivePaymentStatus = 'refund_due';
  } else if (retainedFee > 0 && paidAmount >= retainedFee) {
    effectivePaymentStatus = 'non_refundable';
  } else if (retainedFee > 0 && paidAmount > 0) {
    effectivePaymentStatus = 'partial';
  } else if (retainedFee > 0) {
    effectivePaymentStatus = 'unpaid';
  } else {
    effectivePaymentStatus = 'cancelled';
  }

  return {
    isCancelledOrNoShow: true,
    retainedFee,
    paidAmount,
    refundDueAmount,
    feeBalanceDue,
    hasNonRefundableFee: retainedFee > 0,
    isNonRefundableSettled: retainedFee > 0 && paidAmount >= retainedFee && refundDueAmount === 0,
    effectivePaymentStatus,
  };
}
