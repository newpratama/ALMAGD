import { describe, expect, it } from 'vitest';
import {
  allocateMultiUnitAmounts,
  buildBookingFinalNotes,
  calculateOverpaymentExcess,
  doesGuestNameLookDuplicate,
  getInitialBookingPricingState,
  hasUnitHierarchyConflict,
  isEligibleForAutoCheckout,
  isOtaCommissionableSource,
  validateBookingAmounts,
  validateOtaReference,
} from './bookingHelpers';
import { calcOtaNetPayout, formatIDRWithCommas } from './money';

describe('bookingHelpers OTA edit protection', () => {
  it('identifies booking and agoda as commissionable OTA sources', () => {
    expect(isOtaCommissionableSource('booking')).toBe(true);
    expect(isOtaCommissionableSource('agoda')).toBe(true);
    expect(isOtaCommissionableSource('walk_in')).toBe(false);
    expect(isOtaCommissionableSource('traveloka')).toBe(false);
    expect(isOtaCommissionableSource(null)).toBe(false);
  });

  it('defaults edit mode for Booking.com and Agoda to net without re-deducting 17.871%', () => {
    const voucher = 1452500;
    const net = calcOtaNetPayout(voucher).netPayout;

    for (const source of ['agoda', 'booking'] as const) {
      const state = getInitialBookingPricingState({
        source_code: source,
        total_amount: net,
        check_in: '2026-12-31',
        check_out: '2027-01-02',
        notes: `[سند ${source === 'booking' ? 'Booking.com' : 'Agoda'}: المبلغ الاسمي Rp 1,452,500 | الصافي للبنك ${formatIDRWithCommas(net)}]`,
      });

      expect(state.otaEntryMode).toBe('net');
      expect(state.totalAmount).toBe(net);
      expect(state.commissionableInput).toBe(voucher);
      expect(state.pricePerNight).toBe(Math.round(net / 2));
      // Switching to commissionable with initial commissionableInput preserves exact net
      expect(calcOtaNetPayout(state.commissionableInput).netPayout).toBe(net);
    }
  });

  it('inverts saved net total in edit mode when no matching audit note exists', () => {
    const state = getInitialBookingPricingState({
      source_code: 'agoda',
      total_amount: 1166771,
      check_in: '2026-12-31',
      check_out: '2027-01-01',
      notes: null,
    });

    expect(state.otaEntryMode).toBe('net');
    expect(state.totalAmount).toBe(1166771);
    expect(calcOtaNetPayout(state.commissionableInput).netPayout).toBe(1166771);
  });

  it('does not append duplicate audit notes when editing in net mode or unchanged total', () => {
    const existingNote = '[سند Agoda: المبلغ الاسمي Rp 1,452,500 | الصافي للبنك Rp 1,301,371]';

    expect(
      buildBookingFinalNotes({
        rawNotes: existingNote,
        isEdit: true,
        initialTotalAmount: 1301371,
        sourceCode: 'agoda',
        otaEntryMode: 'net',
        commissionableInput: 1452500,
        totalAmount: 1301371,
      })
    ).toBe(existingNote);

    expect(
      buildBookingFinalNotes({
        rawNotes: existingNote,
        isEdit: true,
        initialTotalAmount: 1301371,
        sourceCode: 'agoda',
        otaEntryMode: 'commissionable',
        commissionableInput: 1452500,
        totalAmount: 1301371,
      })
    ).toBe(existingNote);

    // When user intentionally enters a new voucher and changes totalAmount, audit note is appended
    const newNet = calcOtaNetPayout(2000000).netPayout;
    const updatedNotes = buildBookingFinalNotes({
      rawNotes: existingNote,
      isEdit: true,
      initialTotalAmount: 1301371,
      sourceCode: 'agoda',
      otaEntryMode: 'commissionable',
      commissionableInput: 2000000,
      totalAmount: newNet,
    });
    expect(updatedNotes).toContain(existingNote);
    expect(updatedNotes).toContain(`المبلغ الاسمي Rp 2,000,000 | الصافي للبنك ${formatIDRWithCommas(newNet)}`);
  });
});

describe('bookingHelpers error-prevention utilities', () => {
  it('validates OTA reference presence and detects Tiket.com Order ID vs Itinerary ID format', () => {
    expect(validateOtaReference('walk_in', '')).toEqual({ valid: true });
    expect(validateOtaReference('tiket', '')).toEqual({
      valid: false,
      errorKey: 'booking.otaReferenceRequired',
    });
    expect(validateOtaReference('tiket', '80588305')).toEqual({ valid: true });
    expect(validateOtaReference('tiket', '1367546505')).toEqual({
      valid: true,
      warningKey: 'booking.tiketRefOrderIdWarning',
    });
    expect(validateOtaReference('tiket', '8084082')).toEqual({
      valid: true,
      warningKey: 'booking.tiketRefFormatWarning',
    });
    expect(validateOtaReference('booking', '5727100486')).toEqual({ valid: true });
    expect(validateOtaReference('booking', '12345')).toEqual({
      valid: true,
      warningKey: 'booking.bookingRefFormatWarning',
    });
    // Legacy empty reference on edit emits warning instead of blocking unrelated edits
    expect(
      validateOtaReference('tiket', '', {
        isEdit: true,
        initialOtaReference: null,
        initialSourceCode: 'tiket',
      })
    ).toEqual({
      valid: true,
      warningKey: 'booking.otaReferenceMissingLegacyWarning',
    });
    // Clearing an existing reference on edit is blocked
    expect(
      validateOtaReference('tiket', '', {
        isEdit: true,
        initialOtaReference: '80588305',
        initialSourceCode: 'tiket',
      })
    ).toEqual({
      valid: false,
      errorKey: 'booking.otaReferenceRequired',
    });
  });

  it('detects potential duplicate guest names like B00205/B00207 and B00206/B00208', () => {
    expect(doesGuestNameLookDuplicate('yulianto', 'yulianto yulianto')).toBe(true);
    expect(doesGuestNameLookDuplicate('andri prastyo', 'andri agusetyono')).toBe(true);
    expect(doesGuestNameLookDuplicate('Mr. Budi Santoso', 'Budi Santoso')).toBe(true);
    expect(doesGuestNameLookDuplicate('Wildan Rizky', 'yulianto')).toBe(false);
    expect(doesGuestNameLookDuplicate('Ali Hasan', 'Aliya Putri')).toBe(false);
    expect(doesGuestNameLookDuplicate(null, 'yulianto')).toBe(false);
  });

  it('calculates exact overpayment excess for room upgrades like B00339', () => {
    // B00339: paid 280,000 via Tiket, adds 120,000 cash room upgrade
    expect(
      calculateOverpaymentExcess({
        bookingTotalAmount: 280000,
        currentPaidAmount: 280000,
        paymentAmount: 120000,
        isRefund: false,
      })
    ).toBe(120000);

    // Partial payment + payment exceeding remaining balance
    expect(
      calculateOverpaymentExcess({
        bookingTotalAmount: 300000,
        currentPaidAmount: 200000,
        paymentAmount: 150000,
        isRefund: false,
      })
    ).toBe(50000);

    // Exact remaining payment -> 0 excess
    expect(
      calculateOverpaymentExcess({
        bookingTotalAmount: 300000,
        currentPaidAmount: 200000,
        paymentAmount: 100000,
        isRefund: false,
      })
    ).toBe(0);

    // Refund -> always 0 excess
    expect(
      calculateOverpaymentExcess({
        bookingTotalAmount: 280000,
        currentPaidAmount: 280000,
        paymentAmount: 120000,
        isRefund: true,
      })
    ).toBe(0);

    // Editing an existing 100,000 payment to 150,000 on a 300,000 booking with 300,000 paid -> 50,000 excess
    expect(
      calculateOverpaymentExcess({
        bookingTotalAmount: 300000,
        currentPaidAmount: 300000,
        paymentAmount: 150000,
        editingPreviousAmount: 100000,
        isRefund: false,
      })
    ).toBe(50000);
  });

  it('determines eligibility for bulk closing expired fully-paid bookings', () => {
    expect(
      isEligibleForAutoCheckout(
        { status: 'checked_in', check_out: '2026-11-30', balance: 0 },
        '2026-12-02'
      )
    ).toBe(true);
    expect(
      isEligibleForAutoCheckout(
        { status: 'confirmed', check_out: '2026-11-29', balance: 0 },
        '2026-12-02'
      )
    ).toBe(true);
    // Unpaid balance > 0 -> NOT eligible
    expect(
      isEligibleForAutoCheckout(
        { status: 'checked_in', check_out: '2026-11-30', balance: 50000 },
        '2026-12-02'
      )
    ).toBe(false);
    // Checkout today or future -> NOT eligible
    expect(
      isEligibleForAutoCheckout(
        { status: 'checked_in', check_out: '2026-12-02', balance: 0 },
        '2026-12-02'
      )
    ).toBe(false);
    // Already checked_out or cancelled -> NOT eligible
    expect(
      isEligibleForAutoCheckout(
        { status: 'checked_out', check_out: '2026-11-30', balance: 0 },
        '2026-12-02'
      )
    ).toBe(false);
  });

  it('prevents total/first-payment mismatches, zero totals, overpayments, and missing-zero typos', () => {
    // Blocks 0 total on new booking
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 0,
        hasFirstPayment: true,
        paymentAmount: 0,
      })
    ).toEqual({
      totalErrorKey: 'booking.totalMustBePositive',
      suspiciousLowTotal: false,
    });

    // Blocks first payment exceeding total (e.g. extra zero typo: 3,500,000 vs 350,000)
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 350000,
        hasFirstPayment: true,
        paymentAmount: 3500000,
        isOta: false,
        firstPaymentMode: 'partial',
      })
    ).toEqual({
      paymentErrorKey: 'booking.firstPaymentExceedsTotal',
      suspiciousLowTotal: false,
    });

    // Blocks zero/negative partial deposit
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 500000,
        hasFirstPayment: true,
        paymentAmount: 0,
        isOta: false,
        firstPaymentMode: 'partial',
      })
    ).toEqual({
      paymentErrorKey: 'booking.firstPaymentMustBePositive',
      suspiciousLowTotal: false,
    });

    // Flags suspicious low total (< Rp 50,000, e.g. 350 instead of 350,000)
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 350,
        hasFirstPayment: true,
        paymentAmount: 350,
        isOta: false,
        firstPaymentMode: 'full',
      })
    ).toEqual({
      suspiciousLowTotal: true,
    });

    // Clean valid partial deposit
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 1000000,
        hasFirstPayment: true,
        paymentAmount: 500000,
        isOta: false,
        firstPaymentMode: 'partial',
      })
    ).toEqual({
      suspiciousLowTotal: false,
    });
  });

  it('allocates multi-unit totals & payments with exact integer sums and detects villa/room conflicts', () => {
    // Even 2-room Tiket.com split (600,400 -> 300,200 + 300,200)
    expect(allocateMultiUnitAmounts(2, 600400, 600400)).toEqual({
      unitTotals: [300200, 300200],
      unitPayments: [300200, 300200],
    });

    // Odd 3-unit split with partial deposit (sum matches exact rupiah)
    const split3 = allocateMultiUnitAmounts(3, 1000000, 500000);
    expect(split3.unitTotals).toEqual([333334, 333333, 333333]);
    expect(split3.unitTotals.reduce((a, b) => a + b, 0)).toBe(1000000);
    expect(split3.unitPayments).toEqual([166667, 166667, 166666]);
    expect(split3.unitPayments.reduce((a, b) => a + b, 0)).toBe(500000);

    // Hierarchy conflict checks
    expect(hasUnitHierarchyConflict({ id: 1, parent_id: null }, { id: 2, parent_id: 1 })).toBe(true);
    expect(hasUnitHierarchyConflict({ id: 2, parent_id: 1 }, { id: 1, parent_id: null })).toBe(true);
    expect(hasUnitHierarchyConflict({ id: 2, parent_id: 1 }, { id: 3, parent_id: 1 })).toBe(false);
    expect(hasUnitHierarchyConflict({ id: 1, parent_id: null }, { id: 10, parent_id: null })).toBe(false);
  });
});
