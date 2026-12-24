import { describe, expect, it } from 'vitest';
import {
  allocateMultiUnitAmounts,
  buildBookingFinalNotes,
  calculateOverpaymentExcess,
  doesGuestNameLookDuplicate,
  getInitialBookingPricingState,
  hasUnitHierarchyConflict,
  isAppPaymentDateLocked,
  isEligibleForAutoCheckout,
  isManualPaymentDateRequired,
  isOtaCommissionableSource,
  isValidPaymentMethod,
  resolveCancelledFinancialState,
  resolveEnforcedBookingDueDate,
  resolveEnforcedPaymentDate,
  resolveUnitSystemPrice,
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

  it('resolves cancelled & no-show financial states cleanly (non-refundable fee vs refund due vs free cancel)', () => {
    // Non-refundable OTA cancellation compensation (like B0127: 229,059 paid & retained)
    expect(
      resolveCancelledFinancialState({
        status: 'cancelled',
        total_amount: 229059,
        paid: 229059,
        balance: 0,
        payment_status: 'refund_due',
      })
    ).toEqual({
      isCancelledOrNoShow: true,
      retainedFee: 229059,
      paidAmount: 229059,
      refundDueAmount: 0,
      feeBalanceDue: 0,
      hasNonRefundableFee: true,
      isNonRefundableSettled: true,
      effectivePaymentStatus: 'non_refundable',
    });

    // Cancelled with money owed back to guest (total_amount = 0, paid = 500,000)
    expect(
      resolveCancelledFinancialState({
        status: 'cancelled',
        total_amount: 0,
        paid: 500000,
        balance: -500000,
        payment_status: 'refund_due',
      })
    ).toMatchObject({
      isCancelledOrNoShow: true,
      refundDueAmount: 500000,
      isNonRefundableSettled: false,
      effectivePaymentStatus: 'refund_due',
    });

    // Free / fully refunded cancellation (total_amount = 0, paid = 0)
    expect(
      resolveCancelledFinancialState({
        status: 'cancelled',
        total_amount: 0,
        paid: 0,
        balance: 0,
        payment_status: 'cancelled',
      })
    ).toMatchObject({
      isCancelledOrNoShow: true,
      refundDueAmount: 0,
      feeBalanceDue: 0,
      isNonRefundableSettled: false,
      effectivePaymentStatus: 'cancelled',
    });

    // Partial refund not yet issued (total_amount = 200k retained fee, paid = 500k -> 300k refund due)
    expect(
      resolveCancelledFinancialState({
        status: 'cancelled',
        total_amount: 200000,
        paid: 500000,
      })
    ).toMatchObject({
      retainedFee: 200000,
      refundDueAmount: 300000,
      effectivePaymentStatus: 'refund_due',
    });

    // Unpaid non-refundable cancellation fee (total_amount = 229,059, paid = 0)
    expect(
      resolveCancelledFinancialState({
        status: 'cancelled',
        total_amount: 229059,
        paid: 0,
      })
    ).toMatchObject({
      retainedFee: 229059,
      feeBalanceDue: 229059,
      isNonRefundableSettled: false,
      effectivePaymentStatus: 'unpaid',
    });
  });

  it('enforces mandatory check-in date for OTA bookings and app payments only', () => {
    // App payment method is strictly locked to booking check_in
    expect(isAppPaymentDateLocked('app', '2026-12-12')).toBe(true);
    expect(isAppPaymentDateLocked('APP', '2026-12-12')).toBe(true);
    expect(isAppPaymentDateLocked('app', null)).toBe(false);
    expect(isAppPaymentDateLocked('cash', '2026-12-12')).toBe(false);
    expect(isAppPaymentDateLocked('transfer', '2026-12-12')).toBe(false);
    expect(isAppPaymentDateLocked('other', '2026-12-12')).toBe(false);

    // App payments always override requested date (e.g. booking creation day 2026-12-07) with check_in (2026-12-12)
    expect(
      resolveEnforcedPaymentDate({
        method: 'app',
        bookingCheckIn: '2026-12-12',
        requestedPaidOn: '2026-12-07',
      })
    ).toBe('2026-12-12');

    // Cash and transfer payments preserve their real collection date (e.g. walk-in deposit or reception upgrade)
    expect(
      resolveEnforcedPaymentDate({
        method: 'cash',
        bookingCheckIn: '2026-12-12',
        requestedPaidOn: '2026-12-07',
      })
    ).toBe('2026-12-07');
    expect(
      resolveEnforcedPaymentDate({
        method: 'transfer',
        bookingCheckIn: '2026-12-12',
        requestedPaidOn: '2026-12-07',
      })
    ).toBe('2026-12-07');

    // OTA due_date is strictly forced to check_in across all 5 OTA channels
    for (const ota of ['booking', 'tiket', 'agoda', 'traveloka', 'trip']) {
      expect(
        resolveEnforcedBookingDueDate({
          sourceCode: ota,
          checkIn: '2026-12-12',
          requestedDueDate: '2026-12-07',
        })
      ).toBe('2026-12-12');
    }

    // Non-OTA due_date remains freely editable
    expect(
      resolveEnforcedBookingDueDate({
        sourceCode: 'walk_in',
        checkIn: '2026-12-12',
        requestedDueDate: '2026-12-07',
      })
    ).toBe('2026-12-07');
    expect(
      resolveEnforcedBookingDueDate({
        sourceCode: 'other',
        checkIn: '2026-12-12',
        requestedDueDate: null,
      })
    ).toBeNull();
  });

  it('defaults new booking amount to 0 or system unit rate and enforces mandatory payment decision', () => {
    // New booking pricing starts at 0 (no hardcoded placeholder amount)
    expect(getInitialBookingPricingState(undefined)).toEqual({
      otaEntryMode: 'net',
      commissionableInput: 0,
      totalAmount: 0,
      pricePerNight: 0,
    });

    // System unit rate helper returns 0 when unit has no rate, or rate * nights when configured
    expect(resolveUnitSystemPrice(null, 2)).toEqual({ pricePerNight: 0, totalAmount: 0 });
    expect(resolveUnitSystemPrice(0, 3)).toEqual({ pricePerNight: 0, totalAmount: 0 });
    expect(resolveUnitSystemPrice(450000, 2)).toEqual({ pricePerNight: 450000, totalAmount: 900000 });

    // Unselected payment decision (null) is blocked on new bookings
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 900000,
        hasFirstPayment: false,
        paymentAmount: 0,
        paymentDecision: null,
      })
    ).toMatchObject({
      paymentDecisionErrorKey: 'booking.paymentDecisionRequired',
    });

    // Explicit "no payment" decision passes when total > 0
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 900000,
        hasFirstPayment: false,
        paymentAmount: 0,
        paymentDecision: 'no',
      })
    ).toEqual({
      suspiciousLowTotal: false,
    });

    // Explicit "yes" decision with partial payment = 0 is blocked
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 900000,
        hasFirstPayment: true,
        paymentAmount: 0,
        isOta: false,
        firstPaymentMode: 'partial',
        paymentDecision: 'yes',
      })
    ).toMatchObject({
      paymentErrorKey: 'booking.firstPaymentMustBePositive',
    });

    // Cash and transfer require manual due/payment date selection; app and other do not
    expect(isManualPaymentDateRequired('cash')).toBe(true);
    expect(isManualPaymentDateRequired('transfer')).toBe(true);
    expect(isManualPaymentDateRequired('app')).toBe(false);
    expect(isManualPaymentDateRequired('other')).toBe(false);

    for (const method of ['cash', 'transfer'] as const) {
      expect(
        validateBookingAmounts({
          isEdit: false,
          totalAmount: 900000,
          hasFirstPayment: true,
          paymentAmount: 900000,
          isOta: false,
          firstPaymentMode: 'full',
          paymentDecision: 'yes',
          paymentMethod: method,
          paymentDueDate: '',
        })
      ).toMatchObject({
        dueDateErrorKey: 'booking.dueDateRequiredForCashTransfer',
      });

      expect(
        validateBookingAmounts({
          isEdit: false,
          totalAmount: 900000,
          hasFirstPayment: true,
          paymentAmount: 900000,
          isOta: false,
          firstPaymentMode: 'full',
          paymentDecision: 'yes',
          paymentMethod: method,
          paymentDueDate: '2026-12-09',
        })
      ).toEqual({
        suspiciousLowTotal: false,
      });
    }

    // OTA/app payment does not trigger manual cash/transfer dueDate error
    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 900000,
        hasFirstPayment: true,
        paymentAmount: 900000,
        isOta: true,
        firstPaymentMode: 'full',
        paymentDecision: 'yes',
        paymentMethod: 'app',
        paymentDueDate: '',
      })
    ).toEqual({
      suspiciousLowTotal: false,
    });

    // Payment method must be explicitly chosen (not empty) when recording a non-OTA first payment
    expect(isValidPaymentMethod('')).toBe(false);
    expect(isValidPaymentMethod(null)).toBe(false);
    expect(isValidPaymentMethod('cash')).toBe(true);
    expect(isValidPaymentMethod('transfer')).toBe(true);
    expect(isValidPaymentMethod('app')).toBe(true);
    expect(isValidPaymentMethod('other')).toBe(true);

    expect(
      validateBookingAmounts({
        isEdit: false,
        totalAmount: 900000,
        hasFirstPayment: true,
        paymentAmount: 900000,
        isOta: false,
        firstPaymentMode: 'full',
        paymentDecision: 'yes',
        paymentMethod: '',
        paymentDueDate: '',
      })
    ).toMatchObject({
      paymentMethodErrorKey: 'booking.paymentMethodRequired',
    });
  });
});
