import React, { useState, useEffect, useRef } from 'react';
import { z } from 'zod';
import { useI18n } from '../../i18n/I18nProvider';
import {
  findPotentialDuplicateBookings,
  useBookingSources,
  useCreateBooking,
  useUpdateBooking,
} from '../../api/bookings';
import type {
  Booking,
  BookingInsert,
  BookingUpdate,
  DuplicateBookingMatch,
} from '../../api/bookings';
import { useUnits, type Unit } from '../../api/units';
import { todayISO, addDaysISO, nightsBetween, formatDateHuman } from '../../lib/dates';
import {
  allocateMultiUnitAmounts,
  buildBookingFinalNotes,
  getInitialBookingPricingState,
  isManualPaymentDateRequired,
  isOtaCommissionableSource,
  isOtaSource,
  isValidPaymentMethod,
  resolveEnforcedBookingDueDate,
  resolveEnforcedPaymentDate,
  resolveUnitSystemPrice,
  validateBookingAmounts,
  validateOtaReference,
  type FirstPaymentDecision,
  type PaymentMethodCode,
} from '../../lib/bookingHelpers';
import {
  calcOtaNetPayout,
  extractOtaVoucherFromNotes,
  formatIDRWithCommas,
  invertOtaNetPayout,
} from '../../lib/money';
import { focusFirstInvalidField, formatMissingFieldsMessage } from '../../lib/validation';
import { MoneyInput } from '../ui/MoneyInput';
import { friendlyError } from '../../lib/errors';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Textarea } from '../ui/Textarea';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { GuestPicker } from './GuestPicker';
import { UnitPicker } from './UnitPicker';
import { useToast } from '../ui/Toast';
import { useOptionalUnsavedChanges } from '../ui/UnsavedChangesProvider';
import {
  clearNewBookingDraft,
  isBookingFormDirty,
  loadNewBookingDraft,
  saveNewBookingDraft,
  type BookingDirtyBaseline,
} from '../../lib/unsavedChanges';

export interface BookingFormProps {
  initialBooking?: Booking;
  preselectedUnitId?: number | null;
  preselectedFrom?: string | null;
  preselectedTo?: string | null;
  preselectedGuestId?: string | null;
  preselectedSource?: string | null;
  preselectedOtaRef?: string | null;
  onSuccess: (bookingId: string) => void;
  onCancel?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  enableDraftPersistence?: boolean;
  draftScopeKey?: string;
}

interface ExtraUnitSlot {
  key: string;
  unitId: number | null;
  unit: Unit | null;
}

export const BookingForm: React.FC<BookingFormProps> = ({
  initialBooking,
  preselectedUnitId,
  preselectedFrom,
  preselectedTo,
  preselectedGuestId,
  preselectedSource,
  preselectedOtaRef,
  onSuccess,
  onCancel,
  onDirtyChange,
  enableDraftPersistence = false,
  draftScopeKey,
}) => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { allowNextNavigation } = useOptionalUnsavedChanges();

  const isEdit = Boolean(initialBooking);

  // Price mode: 'per_night' or 'total'
  const [initialPricing] = useState(() => getInitialBookingPricingState(initialBooking));

  // Capture clean baseline defaults once on mount
  const [initialBaseline] = useState<BookingDirtyBaseline>(() => {
    const defaultCheckIn = initialBooking?.check_in || preselectedFrom || todayISO();
    const defaultCheckOut =
      initialBooking?.check_out ||
      (preselectedTo && preselectedTo > (preselectedFrom || todayISO())
        ? preselectedTo
        : addDaysISO(preselectedFrom || todayISO(), 1));
    const defaultSource = initialBooking?.source_code || preselectedSource || 'walk_in';
    const defaultDueDate =
      initialBooking && isOtaSource(initialBooking.source_code)
        ? initialBooking.check_in
        : initialBooking?.due_date ||
          (preselectedSource && isOtaSource(preselectedSource)
            ? preselectedFrom || todayISO()
            : '');
    return {
      guestId: initialBooking?.guest_id || preselectedGuestId || null,
      unitId: initialBooking?.unit_id || preselectedUnitId || null,
      checkIn: defaultCheckIn,
      checkOut: defaultCheckOut,
      adults: initialBooking?.adults ?? 1,
      children: initialBooking?.children ?? 0,
      sourceCode: defaultSource,
      otaReference: initialBooking?.ota_reference || preselectedOtaRef || '',
      dueDate: defaultDueDate,
      notes: initialBooking?.notes || '',
      totalAmount: initialPricing.totalAmount,
      pricePerNight: initialPricing.pricePerNight,
      commissionableInput: initialPricing.commissionableInput,
      firstPaymentMode: 'full',
      paymentMethod: isOtaSource(initialBooking?.source_code || preselectedSource) ? 'app' : '',
      paymentPaidOn: '',
      paymentRef: initialBooking?.ota_reference || preselectedOtaRef || '',
    };
  });

  // Restore saved session draft once on mount (for NewBookingPage only)
  const [restoredDraft] = useState(() => {
    if (!enableDraftPersistence || isEdit || !draftScopeKey) return null;
    return loadNewBookingDraft(draftScopeKey);
  });
  const [draftRestored, setDraftRestored] = useState<boolean>(Boolean(restoredDraft));
  const [inlineGuestDirty, setInlineGuestDirty] = useState<boolean>(false);

  // Form states (hydrated from restoredDraft when present)
  const [guestId, setGuestId] = useState<string | null>(
    restoredDraft ? restoredDraft.data.guestId : initialBaseline.guestId
  );
  const [guestName, setGuestName] = useState<string | null>(
    restoredDraft ? restoredDraft.data.guestName : null
  );
  const [duplicateMatches, setDuplicateMatches] = useState<DuplicateBookingMatch[]>([]);
  const [duplicateConfirmOpen, setDuplicateConfirmOpen] = useState(false);
  const [pendingDuplicateMatches, setPendingDuplicateMatches] = useState<DuplicateBookingMatch[]>([]);

  useEffect(() => {
    if (!initialBooking && preselectedGuestId && !guestId && !draftRestored) {
      setGuestId(preselectedGuestId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectedGuestId, initialBooking]);
  const [checkIn, setCheckIn] = useState<string>(
    restoredDraft ? restoredDraft.data.checkIn : initialBaseline.checkIn
  );
  const [checkOut, setCheckOut] = useState<string>(
    restoredDraft ? restoredDraft.data.checkOut : initialBaseline.checkOut
  );
  const [adults, setAdults] = useState<number>(
    restoredDraft ? restoredDraft.data.adults : initialBaseline.adults
  );
  const [children, setChildren] = useState<number>(
    restoredDraft ? restoredDraft.data.children : initialBaseline.children
  );
  const [unitId, setUnitId] = useState<number | null>(
    restoredDraft ? restoredDraft.data.unitId : initialBaseline.unitId
  );
  const [primaryUnit, setPrimaryUnit] = useState<Unit | null>(null);
  const [extraUnits, setExtraUnits] = useState<ExtraUnitSlot[]>(() => {
    if (!restoredDraft || !Array.isArray(restoredDraft.data.extraUnitIds)) return [];
    return restoredDraft.data.extraUnitIds.map((uid, idx) => ({
      key: `draft-${idx}-${uid ?? 'empty'}`,
      unitId: uid ?? null,
      unit: null,
    }));
  });
  const [isManualPrice, setIsManualPrice] = useState<boolean>(
    restoredDraft ? restoredDraft.data.isManualPrice : isEdit
  );

  const [priceMode, setPriceMode] = useState<'per_night' | 'total'>(
    restoredDraft ? restoredDraft.data.priceMode : 'total'
  );
  const [pricePerNight, setPricePerNight] = useState<number>(
    restoredDraft ? restoredDraft.data.pricePerNight : initialBaseline.pricePerNight
  );
  const [sourceCode, setSourceCode] = useState<string>(
    restoredDraft ? restoredDraft.data.sourceCode : initialBaseline.sourceCode
  );
  const isOtaCommissionable = isOtaCommissionableSource(sourceCode);
  const [commissionableInput, setCommissionableInput] = useState<number>(
    restoredDraft ? restoredDraft.data.commissionableInput : initialBaseline.commissionableInput
  );
  const [totalAmount, setTotalAmount] = useState<number>(
    restoredDraft ? restoredDraft.data.totalAmount : initialBaseline.totalAmount
  );

  const [otaReference, setOtaReference] = useState<string>(
    restoredDraft ? restoredDraft.data.otaReference : initialBaseline.otaReference
  );
  const [dueDate, setDueDate] = useState<string>(
    restoredDraft ? restoredDraft.data.dueDate : initialBaseline.dueDate
  );
  const [notes, setNotes] = useState<string>(
    restoredDraft ? restoredDraft.data.notes : initialBaseline.notes
  );

  // First payment (mandatory explicit yes/no choice on new bookings so staff never forget to enter payment/amount)
  const [paymentDecision, setPaymentDecision] = useState<FirstPaymentDecision>(
    restoredDraft ? restoredDraft.data.paymentDecision : null
  );
  const hasFirstPayment = !isEdit && paymentDecision === 'yes';
  const [firstPaymentMode, setFirstPaymentMode] = useState<'full' | 'partial'>(
    restoredDraft ? restoredDraft.data.firstPaymentMode : 'full'
  );
  const [paymentAmount, setPaymentAmount] = useState<number>(
    restoredDraft
      ? restoredDraft.data.paymentAmount
      : initialBooking
      ? Number(initialBooking.total_amount)
      : 0
  );
  const [paymentMethod, setPaymentMethod] = useState<'' | PaymentMethodCode>(
    restoredDraft ? restoredDraft.data.paymentMethod : initialBaseline.paymentMethod
  );
  const [paymentPaidOn, setPaymentPaidOn] = useState<string>(
    restoredDraft ? restoredDraft.data.paymentPaidOn : initialBaseline.paymentPaidOn
  );
  const [paymentRef, setPaymentRef] = useState<string>(
    restoredDraft ? restoredDraft.data.paymentRef : initialBaseline.paymentRef
  );
  const [lowTotalConfirmOpen, setLowTotalConfirmOpen] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sources & Units queries
  const { data: sources = [] } = useBookingSources();
  const { data: allUnits = [] } = useUnits();
  const isOta = isOtaSource(sourceCode);
  const sourceObj = sources.find((s) => s.code === sourceCode);

  const otaRefValidation = validateOtaReference(sourceCode, otaReference, {
    isEdit,
    initialOtaReference: initialBooking?.ota_reference,
    initialSourceCode: initialBooking?.source_code,
  });

  // For all OTA bookings or Full Payment mode, first payment is automatically locked to totalAmount
  const isFirstPaymentLockedToTotal = isOta || firstPaymentMode === 'full';
  const effectivePaymentAmount = hasFirstPayment
    ? isFirstPaymentLockedToTotal
      ? totalAmount
      : paymentAmount
    : 0;
  const effectivePaymentMethod: '' | PaymentMethodCode = isOta
    ? 'app'
    : paymentMethod;
  const isReceiptDateMandatory =
    !isEdit && hasFirstPayment && isManualPaymentDateRequired(effectivePaymentMethod);

  const amountValidation = validateBookingAmounts({
    isEdit,
    totalAmount,
    hasFirstPayment,
    paymentAmount: effectivePaymentAmount,
    isOta,
    firstPaymentMode,
    paymentDecision: isEdit ? undefined : paymentDecision,
    paymentMethod: effectivePaymentMethod,
    paymentDueDate: paymentPaidOn,
  });

  // Live debounced duplicate check (checks same OTA ref or same guest/name + check-in + source)
  useEffect(() => {
    const trimmedRef = otaReference.trim();
    const shouldCheck =
      (isOta && trimmedRef.length >= 4) ||
      (Boolean(guestId || (guestName && guestName.trim())) && checkIn.length >= 10);

    if (!shouldCheck) {
      setDuplicateMatches([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const matches = await findPotentialDuplicateBookings({
          guestId,
          guestName,
          checkIn,
          sourceCode,
          otaReference: trimmedRef,
          excludeBookingId: initialBooking?.id,
        });
        if (!cancelled) {
          setDuplicateMatches(matches);
        }
      } catch {
        // Non-blocking background hint; submit will re-check cleanly.
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [guestId, guestName, checkIn, sourceCode, otaReference, isOta, initialBooking?.id]);

  // Mutations
  const createBookingMutation = useCreateBooking();
  const updateBookingMutation = useUpdateBooking();

  // Nights calculation
  const nights =
    checkIn.length >= 10 && checkOut.length >= 10 && checkOut > checkIn
      ? nightsBetween(checkIn, checkOut)
      : 0;

  const totalUnitSlots = isEdit ? 1 : 1 + extraUnits.length;
  const multiUnitAllocation = allocateMultiUnitAmounts(
    totalUnitSlots,
    totalAmount,
    hasFirstPayment ? effectivePaymentAmount : 0
  );

  // Sync total when price per night, nights, or unit count change in 'per_night' mode
  useEffect(() => {
    if (priceMode !== 'per_night') return;
    const calculated = pricePerNight * Math.max(1, nights) * totalUnitSlots;
    if (isOtaCommissionable) {
      setCommissionableInput(calculated);
      const calc = calcOtaNetPayout(calculated);
      setTotalAmount(calc.netPayout);
      if (!isEdit && hasFirstPayment) {
        setPaymentAmount(calc.netPayout);
      }
    } else {
      setTotalAmount(calculated);
      setCommissionableInput(calculated);
      if (!isEdit && hasFirstPayment) {
        setPaymentAmount(calculated);
      }
    }
  }, [
    priceMode,
    pricePerNight,
    nights,
    totalUnitSlots,
    isEdit,
    hasFirstPayment,
    isOtaCommissionable,
  ]);

  const applyUnitSystemRate = (unit: Unit | null, effectiveNights: number) => {
    const { pricePerNight: sysRate, totalAmount: sysTotal } = resolveUnitSystemPrice(
      unit?.default_rate,
      effectiveNights
    );
    setPricePerNight(sysRate);
    setCommissionableInput(sysTotal);
    if (isOtaCommissionable) {
      const nextNet = sysTotal > 0 ? calcOtaNetPayout(sysTotal).netPayout : 0;
      setTotalAmount(nextNet);
      if (isOta || firstPaymentMode === 'full') {
        setPaymentAmount(nextNet);
      }
    } else {
      setTotalAmount(sysTotal);
      if (firstPaymentMode === 'full') {
        setPaymentAmount(sysTotal);
      }
    }
  };

  // Resolve extra unit objects after draft restore once allUnits finishes loading
  useEffect(() => {
    if (allUnits.length === 0) return;
    if (!extraUnits.some((s) => s.unitId !== null && s.unit === null)) return;
    setExtraUnits((prev) =>
      prev.map((slot) =>
        slot.unitId !== null && slot.unit === null
          ? { ...slot, unit: allUnits.find((u) => u.id === slot.unitId) || null }
          : slot
      )
    );
  }, [allUnits, extraUnits]);

  // Dirty-state detection & reporting
  const isDirty =
    draftRestored ||
    isBookingFormDirty({
      isEdit,
      baseline: initialBaseline,
      current: {
        guestId,
        unitId,
        checkIn,
        checkOut,
        adults,
        children,
        sourceCode,
        otaReference,
        dueDate,
        notes,
        totalAmount,
        pricePerNight,
        commissionableInput,
        firstPaymentMode,
        paymentMethod,
        paymentPaidOn,
        paymentRef,
        isManualPrice,
        extraUnitCount: extraUnits.length,
        paymentDecision,
        paymentAmount,
        inlineGuestDirty,
      },
    });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // Debounced draft persistence for NewBookingPage
  useEffect(() => {
    if (!enableDraftPersistence || isEdit || !draftScopeKey || isSubmitting) return;
    if (!isDirty) {
      if (!draftRestored) {
        clearNewBookingDraft(draftScopeKey);
      }
      return;
    }
    const timer = window.setTimeout(() => {
      saveNewBookingDraft(draftScopeKey, {
        guestId,
        guestName,
        checkIn,
        checkOut,
        adults,
        children,
        unitId,
        extraUnitIds: extraUnits.map((s) => s.unitId),
        isManualPrice,
        priceMode,
        pricePerNight,
        commissionableInput,
        totalAmount,
        sourceCode,
        otaReference,
        dueDate,
        notes,
        paymentDecision,
        firstPaymentMode,
        paymentAmount,
        paymentMethod,
        paymentPaidOn,
        paymentRef,
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    enableDraftPersistence,
    isEdit,
    draftScopeKey,
    isSubmitting,
    isDirty,
    draftRestored,
    guestId,
    guestName,
    checkIn,
    checkOut,
    adults,
    children,
    unitId,
    extraUnits,
    isManualPrice,
    priceMode,
    pricePerNight,
    commissionableInput,
    totalAmount,
    sourceCode,
    otaReference,
    dueDate,
    notes,
    paymentDecision,
    firstPaymentMode,
    paymentAmount,
    paymentMethod,
    paymentPaidOn,
    paymentRef,
  ]);

  const handleDiscardDraft = () => {
    clearNewBookingDraft(draftScopeKey);
    setDraftRestored(false);
    setGuestId(initialBaseline.guestId);
    setGuestName(null);
    setCheckIn(initialBaseline.checkIn);
    setCheckOut(initialBaseline.checkOut);
    setAdults(initialBaseline.adults);
    setChildren(initialBaseline.children);
    setUnitId(initialBaseline.unitId);
    setPrimaryUnit(null);
    setExtraUnits([]);
    setIsManualPrice(false);
    setPriceMode('total');
    setPricePerNight(initialBaseline.pricePerNight);
    setCommissionableInput(initialBaseline.commissionableInput);
    setTotalAmount(initialBaseline.totalAmount);
    setSourceCode(initialBaseline.sourceCode);
    setOtaReference(initialBaseline.otaReference);
    setDueDate(initialBaseline.dueDate);
    setNotes(initialBaseline.notes);
    setPaymentDecision(null);
    setFirstPaymentMode('full');
    setPaymentAmount(0);
    setPaymentMethod(initialBaseline.paymentMethod);
    setPaymentPaidOn(initialBaseline.paymentPaidOn);
    setPaymentRef(initialBaseline.paymentRef);
    setInlineGuestDirty(false);
    setErrors({});
    onDirtyChange?.(false);
    showToast('info', t('unsaved.draftClearedToast'));
  };

  // Resolve preselected unit (e.g. from Calendar cell click) and apply its system default_rate (or 0)
  useEffect(() => {
    if (isEdit || !unitId || primaryUnit || allUnits.length === 0) return;
    const matched = allUnits.find((u) => u.id === unitId) || null;
    if (!matched) return;
    setPrimaryUnit(matched);
    if (!isManualPrice && extraUnits.length === 0) {
      applyUnitSystemRate(matched, nights);
    }
  }, [isEdit, unitId, primaryUnit, allUnits, isManualPrice, extraUnits.length, nights]);

  // Keep system unit rate synced when nights change (unless staff manually entered a custom price)
  useEffect(() => {
    if (isEdit || isManualPrice || priceMode !== 'total' || extraUnits.length > 0) return;
    if (!primaryUnit) return;
    applyUnitSystemRate(primaryUnit, nights);
  }, [isEdit, isManualPrice, priceMode, extraUnits.length, primaryUnit, nights, isOtaCommissionable]);

  // When check-in changes and check-out <= check-in, set check-out to check-in + 1
  const handleCheckInChange = (newIn: string) => {
    setCheckIn(newIn);
    if (newIn.length >= 10) {
      if (!checkOut || checkOut <= newIn) {
        setCheckOut(addDaysISO(newIn, 1));
      }
      if (isOtaSource(sourceCode)) {
        setDueDate(newIn);
      }
    }
  };

  const handleUnitSelect = (id: number | null, unit: Unit | null) => {
    setUnitId(id);
    setPrimaryUnit(unit);
    setErrors((prev) => ({ ...prev, unitId: '' }));
    if (!isEdit && extraUnits.length === 0) {
      if (unit?.default_rate && Number(unit.default_rate) > 0) {
        setIsManualPrice(false);
        applyUnitSystemRate(unit, nights);
      } else if (!isManualPrice) {
        applyUnitSystemRate(null, nights);
      }
    }
  };

  const handleAddExtraUnit = () => {
    setExtraUnits((prev) => [
      ...prev,
      { key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, unitId: null, unit: null },
    ]);
  };

  const handleExtraUnitSelect = (key: string, id: number | null, unit: Unit | null) => {
    setExtraUnits((prev) =>
      prev.map((slot) => (slot.key === key ? { ...slot, unitId: id, unit } : slot))
    );
    setErrors((prev) => ({ ...prev, [`extraUnit_${key}`]: '' }));
  };

  const handleRemoveExtraUnit = (key: string) => {
    setExtraUnits((prev) => prev.filter((slot) => slot.key !== key));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[`extraUnit_${key}`];
      return next;
    });
  };

  const handleSourceChange = (val: string) => {
    const wasOtaCommissionable = isOtaCommissionableSource(sourceCode);
    const nextOtaCommissionable = isOtaCommissionableSource(val);
    setSourceCode(val);

    if (isEdit) {
      // Preserve saved bank net total when switching channel on edit — never double-deduct.
      if (nextOtaCommissionable) {
        const matchedVoucher =
          extractOtaVoucherFromNotes(initialBooking?.notes, totalAmount) ??
          invertOtaNetPayout(totalAmount);
        setCommissionableInput(matchedVoucher);
      } else {
        setCommissionableInput(totalAmount);
      }
    } else if (nextOtaCommissionable) {
      if (!wasOtaCommissionable) {
        const baseVoucher =
          priceMode === 'per_night'
            ? pricePerNight * Math.max(1, nights)
            : commissionableInput;
        setCommissionableInput(baseVoucher);
        const calc = calcOtaNetPayout(baseVoucher);
        setTotalAmount(calc.netPayout);
        if (hasFirstPayment) setPaymentAmount(calc.netPayout);
      }
    } else {
      const restoredAmount =
        priceMode === 'per_night'
          ? pricePerNight * Math.max(1, nights)
          : wasOtaCommissionable
          ? commissionableInput
          : totalAmount;
      setCommissionableInput(restoredAmount);
      setTotalAmount(restoredAmount);
      if (hasFirstPayment) setPaymentAmount(restoredAmount);
    }

    if (isOtaSource(val)) {
      setDueDate(checkIn);
      setErrors((prev) => ({ ...prev, paymentPaidOn: '' }));
    } else if (!isEdit && isOtaSource(sourceCode)) {
      setDueDate('');
    }

    if (!isEdit) {
      if (isOtaSource(val)) {
        setPaymentMethod('app');
        setErrors((prev) => ({ ...prev, paymentMethod: '', paymentPaidOn: '' }));
        if (otaReference) setPaymentRef(otaReference);
      } else if (paymentMethod === 'app') {
        setPaymentMethod('');
        setPaymentPaidOn('');
        setPaymentRef('');
      }
    }
  };

  const handlePriceModeChange = (nextPriceMode: 'total' | 'per_night') => {
    if (nextPriceMode === priceMode) return;
    if (nextPriceMode === 'per_night') {
      const baseTotal = isOtaCommissionable ? commissionableInput : totalAmount;
      setPricePerNight(Math.round(baseTotal / Math.max(1, nights)));
    }
    setPriceMode(nextPriceMode);
  };

  const persistBooking = async () => {
    setIsSubmitting(true);
    try {
      const finalNotes = buildBookingFinalNotes({
        rawNotes: notes,
        isEdit,
        initialTotalAmount: initialBooking?.total_amount,
        sourceCode,
        otaEntryMode: isOtaCommissionable ? 'commissionable' : 'net',
        commissionableInput,
        totalAmount,
      });

      if (isEdit && initialBooking) {
        const updatePayload: BookingUpdate = {
          guest_id: guestId,
          unit_id: unitId!,
          check_in: checkIn,
          check_out: checkOut,
          adults,
          children,
          source_code: sourceCode,
          ota_reference: sourceCode !== 'walk_in' ? otaReference.trim() || null : null,
          total_amount: totalAmount,
          due_date: resolveEnforcedBookingDueDate({
            sourceCode,
            checkIn,
            requestedDueDate: dueDate,
          }),
          notes: finalNotes,
        };
        const updated = await updateBookingMutation.mutateAsync({
          id: initialBooking.id,
          updates: updatePayload,
        });
        showToast('success', t('booking.bookingSaved'));
        onDirtyChange?.(false);
        allowNextNavigation();
        onSuccess(updated.id);
      } else {
        const selectedUnitIds: number[] = [
          unitId!,
          ...extraUnits
            .map((s) => s.unitId)
            .filter((uid): uid is number => Boolean(uid)),
        ];

        const { unitTotals, unitPayments } = allocateMultiUnitAmounts(
          selectedUnitIds.length,
          totalAmount,
          hasFirstPayment ? effectivePaymentAmount : 0
        );

        const createdBookings: Booking[] = [];
        let anyPaymentError: Error | undefined;

        for (let idx = 0; idx < selectedUnitIds.length; idx++) {
          const targetUnitId = selectedUnitIds[idx];
          const unitTotal = unitTotals[idx];
          const unitPay = unitPayments[idx];
          const multiTag =
            selectedUnitIds.length > 1
              ? t('booking.multiUnitNoteTag', {
                  index: idx + 1,
                  total: selectedUnitIds.length,
                })
              : null;
          const unitNotes = multiTag
            ? finalNotes
              ? `${finalNotes}\n${multiTag}`
              : multiTag
            : finalNotes;

          const insertPayload: BookingInsert = {
            guest_id: guestId,
            unit_id: targetUnitId,
            check_in: checkIn,
            check_out: checkOut,
            adults,
            children,
            source_code: sourceCode,
            ota_reference: sourceCode !== 'walk_in' ? otaReference.trim() || null : null,
            total_amount: unitTotal,
            due_date: resolveEnforcedBookingDueDate({
              sourceCode,
              checkIn,
              requestedDueDate: dueDate,
            }),
            notes: unitNotes,
            status: 'confirmed',
          };

          const firstPaymentPayload =
            hasFirstPayment && unitPay > 0 && isValidPaymentMethod(effectivePaymentMethod)
              ? {
                  amount: unitPay,
                  method: effectivePaymentMethod,
                  paid_on: resolveEnforcedPaymentDate({
                    method: effectivePaymentMethod,
                    bookingCheckIn: checkIn,
                    requestedPaidOn: isManualPaymentDateRequired(effectivePaymentMethod)
                      ? paymentPaidOn
                      : paymentPaidOn || checkIn,
                  }),
                  reference:
                    paymentRef.trim() ||
                    (isOta && otaReference.trim() ? otaReference.trim() : undefined),
                }
              : undefined;

          const result = await createBookingMutation.mutateAsync({
            input: insertPayload,
            firstPayment: firstPaymentPayload,
          });
          createdBookings.push(result.booking);
          if (result.paymentError) {
            anyPaymentError = result.paymentError;
          }
        }

        if (createdBookings.length > 1) {
          showToast(
            'success',
            t('booking.multiUnitCreatedSuccess', {
              count: createdBookings.length,
              codes: createdBookings.map((b) => b.code).join(', '),
            })
          );
        } else {
          showToast('success', t('booking.bookingSaved'));
        }
        if (anyPaymentError) {
          showToast('error', t(friendlyError(anyPaymentError)));
        }
        clearNewBookingDraft(draftScopeKey);
        setDraftRestored(false);
        onDirtyChange?.(false);
        allowNextNavigation();
        onSuccess(createdBookings[0].id);
      }
    } catch (err: unknown) {
      const errObj = err as { code?: string; message?: string };
      if (errObj?.code === '23P01') {
        showToast('error', t('errors.unitNotAvailable'));
        setErrors((prev) => ({ ...prev, unitId: t('booking.unitTaken') }));
      } else {
        showToast('error', t(friendlyError(err)));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const runDuplicateCheckAndPersist = async () => {
    setIsSubmitting(true);
    try {
      const freshMatches = await findPotentialDuplicateBookings({
        guestId,
        guestName,
        checkIn,
        sourceCode,
        otaReference: otaReference.trim(),
        excludeBookingId: initialBooking?.id,
      });
      setDuplicateMatches(freshMatches);
      if (freshMatches.length > 0) {
        setPendingDuplicateMatches(freshMatches);
        setDuplicateConfirmOpen(true);
        setIsSubmitting(false);
        return;
      }
    } catch {
      // Do not block saving if duplicate check fails transiently
    }

    await persistBooking();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    // Zod validation
    const allowEmptyGuest = isEdit && !initialBooking?.guest_id;
    const schema = z
      .object({
        guestId: allowEmptyGuest
          ? z.string().optional()
          : z.string().min(1, t('booking.guestRequired')),
        unitId: z.number().int().positive(t('booking.unitRequired')),
        checkIn: z
          .string()
          .min(10, t('validation.fieldRequired', { field: t('booking.checkIn') })),
        checkOut: z
          .string()
          .min(10, t('validation.fieldRequired', { field: t('booking.checkOut') })),
        adults: z
          .number()
          .int()
          .min(1, t('validation.invalidValue', { field: t('booking.adults') })),
        children: z.number().int().min(0),
        totalAmount: z
          .number()
          .int()
          .min(0, t('validation.invalidValue', { field: t('booking.totalPrice') })),
      })
      .refine((d) => !d.checkIn || !d.checkOut || d.checkOut > d.checkIn, {
        message: t('booking.invalidDates'),
        path: ['checkOut'],
      });

    const parsed = schema.safeParse({
      guestId: guestId || '',
      unitId: unitId || 0,
      checkIn,
      checkOut,
      adults,
      children,
      totalAmount,
    });

    const fieldErrors: Record<string, string> = {};
    const missingFields: string[] = [];
    const extraDetails: string[] = [];
    const fieldLabelMap: Record<string, string> = {
      guestId: t('booking.guest'),
      unitId: t('booking.unit'),
      checkIn: t('booking.checkIn'),
      checkOut: t('booking.checkOut'),
      adults: t('booking.adults'),
      totalAmount: t('booking.totalPrice'),
      otaReference: t('booking.otaReference'),
    };

    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] || '');
        if (!fieldErrors[key]) {
          fieldErrors[key] = issue.message;
        }
        if (key === 'checkOut' && issue.message === t('booking.invalidDates')) {
          extraDetails.push(t('booking.invalidDates'));
        } else if (fieldLabelMap[key]) {
          missingFields.push(fieldLabelMap[key]);
        } else if (issue.message) {
          extraDetails.push(issue.message);
        }
      }
    }

    // Required OTA reference check
    if (!otaRefValidation.valid && otaRefValidation.errorKey) {
      fieldErrors.otaReference = t(otaRefValidation.errorKey);
      missingFields.push(t('booking.otaReference'));
    }

    // Validate extra unit slots in multi-unit mode
    if (!isEdit) {
      for (const slot of extraUnits) {
        if (!slot.unitId) {
          fieldErrors[`extraUnit_${slot.key}`] = t('booking.unitRequired');
          if (!missingFields.includes(t('booking.unit'))) {
            missingFields.push(t('booking.unit'));
          }
        }
      }
    }

    // Strict Total, Mandatory Payment Decision & First Payment guardrail validation
    if (amountValidation.totalErrorKey) {
      fieldErrors.totalAmount = t(amountValidation.totalErrorKey);
      extraDetails.push(t(amountValidation.totalErrorKey));
    }
    if (amountValidation.paymentDecisionErrorKey) {
      fieldErrors.paymentDecision = t(amountValidation.paymentDecisionErrorKey);
      missingFields.push(t('booking.paymentDecisionLabel'));
      extraDetails.push(t(amountValidation.paymentDecisionErrorKey));
    }
    if (amountValidation.paymentMethodErrorKey) {
      fieldErrors.paymentMethod = t(amountValidation.paymentMethodErrorKey);
      missingFields.push(t('booking.method'));
      extraDetails.push(t(amountValidation.paymentMethodErrorKey));
    }
    if (amountValidation.paymentErrorKey) {
      fieldErrors.paymentAmount = t(amountValidation.paymentErrorKey);
      extraDetails.push(t(amountValidation.paymentErrorKey));
    }
    if (amountValidation.dueDateErrorKey) {
      fieldErrors.paymentPaidOn = t(amountValidation.dueDateErrorKey);
      missingFields.push(t('booking.receiptDate'));
      extraDetails.push(t(amountValidation.dueDateErrorKey));
    }

    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      showToast('error', formatMissingFieldsMessage(missingFields, t, extraDetails));
      requestAnimationFrame(() => focusFirstInvalidField(formRef.current));
      return;
    }

    // Confirm if total is suspiciously low (< Rp 50,000, e.g. missing trailing zeros)
    if (amountValidation.suspiciousLowTotal) {
      setLowTotalConfirmOpen(true);
      return;
    }

    await runDuplicateCheckAndPersist();
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-6 text-start" noValidate>
      {/* Restored Draft Banner (NewBookingPage only) */}
      {draftRestored && !isEdit && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="text-lg shrink-0">💾</span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-amber-950">
                {t('unsaved.draftRestoredTitle')}
              </div>
              <p className="text-xs text-amber-900/90 mt-0.5 leading-relaxed">
                {t('unsaved.draftRestoredDesc')}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleDiscardDraft}
            className="shrink-0 border-amber-400 text-amber-950 hover:bg-amber-100 font-bold text-xs"
          >
            {t('unsaved.discardDraftBtn')}
          </Button>
        </div>
      )}

      {/* 1. Guest Section */}
      <Card>
        <h3 className="text-base font-bold text-navy mb-4">
          1. {t('booking.guest')}
        </h3>
        <GuestPicker
          selectedGuestId={guestId}
          onSelectGuest={(g) => {
            setGuestId(g ? g.id : null);
            setGuestName(g ? g.full_name : null);
            setErrors((prev) => ({ ...prev, guestId: '' }));
          }}
          onInlineDirtyChange={setInlineGuestDirty}
          error={errors.guestId}
        />
        {isEdit && !guestId && (
          <p className="mt-2 text-xs text-muted italic">
            ℹ️ {t('booking.unassignedGuest')}
          </p>
        )}
      </Card>

      {/* 2. Stay Section */}
      <Card>
        <h3 className="text-base font-bold text-navy mb-4">
          2. {t('booking.checkIn')} &amp; {t('booking.checkOut')}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          <Field label={t('booking.checkIn')} required error={errors.checkIn}>
            <Input
              type="date"
              error={Boolean(errors.checkIn)}
              value={checkIn}
              onChange={(e) => {
                handleCheckInChange(e.target.value);
                setErrors((prev) => ({ ...prev, checkIn: '', checkOut: '' }));
              }}
            />
          </Field>

          <Field label={t('booking.checkOut')} required error={errors.checkOut}>
            <Input
              type="date"
              error={Boolean(errors.checkOut)}
              value={checkOut}
              onChange={(e) => {
                setCheckOut(e.target.value);
                setErrors((prev) => ({ ...prev, checkOut: '' }));
              }}
            />
          </Field>

          <Field label={t('booking.adults')} required error={errors.adults}>
            <Input
              type="number"
              min={1}
              error={Boolean(errors.adults)}
              value={adults}
              onChange={(e) => {
                setAdults(Math.max(1, parseInt(e.target.value) || 1));
                setErrors((prev) => ({ ...prev, adults: '' }));
              }}
            />
          </Field>

          <Field label={t('booking.children')}>
            <Input
              type="number"
              min={0}
              value={children}
              onChange={(e) => setChildren(Math.max(0, parseInt(e.target.value) || 0))}
            />
          </Field>
        </div>

        {nights > 0 && (
          <p className="mt-3 text-xs font-semibold text-navy">
            🌙 {t('booking.nightsCount', { count: nights })}
          </p>
        )}
      </Card>

      {/* 3. Unit Section (supports Single & Multi-Unit bookings for 2+ rooms/villas) */}
      <Card>
        <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
          <h3 className="text-base font-bold text-navy">
            3. {t('booking.unit')}
            {!isEdit && totalUnitSlots > 1 && (
              <span className="ms-2 text-xs px-2.5 py-0.5 rounded-full bg-navy text-white font-mono">
                ×{totalUnitSlots}
              </span>
            )}
          </h3>
          {!isEdit && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleAddExtraUnit}
              className="text-xs font-bold"
            >
              + {t('booking.addAnotherUnitBtn')}
            </Button>
          )}
        </div>

        <div className="space-y-4">
          <UnitPicker
            checkIn={checkIn}
            checkOut={checkOut}
            selectedUnitId={unitId}
            onSelectUnit={handleUnitSelect}
            preselectedUnitId={preselectedUnitId}
            excludeBookingId={initialBooking?.id}
            excludeUnitIds={extraUnits
              .map((s) => s.unitId)
              .filter((uid): uid is number => Boolean(uid))}
            labelOverride={
              !isEdit && extraUnits.length > 0
                ? t('booking.unitSlotLabel', { index: 1 })
                : undefined
            }
            error={errors.unitId}
          />

          {!isEdit &&
            extraUnits.map((slot, idx) => {
              const otherSelectedIds = [
                unitId,
                ...extraUnits.filter((s) => s.key !== slot.key).map((s) => s.unitId),
              ].filter((uid): uid is number => Boolean(uid));

              return (
                <div
                  key={slot.key}
                  className="p-3.5 rounded-xl bg-stone/30 border border-line space-y-2 relative"
                >
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => handleRemoveExtraUnit(slot.key)}
                      className="text-xs font-bold text-danger hover:underline px-2 py-0.5 rounded"
                    >
                      ✕ {t('booking.removeUnitSlot')}
                    </button>
                  </div>
                  <UnitPicker
                    checkIn={checkIn}
                    checkOut={checkOut}
                    selectedUnitId={slot.unitId}
                    onSelectUnit={(id, u) => handleExtraUnitSelect(slot.key, id, u)}
                    excludeUnitIds={otherSelectedIds}
                    labelOverride={t('booking.unitSlotLabel', { index: idx + 2 })}
                    hideHeaderCount
                    error={errors[`extraUnit_${slot.key}`]}
                  />
                </div>
              );
            })}

          {!isEdit && extraUnits.length > 0 && (() => {
            const selectedUnitObjs = [primaryUnit, ...extraUnits.map((s) => s.unit)];
            const sumDefaultRates = selectedUnitObjs.reduce(
              (sum, u) => sum + (u?.default_rate ? Number(u.default_rate) * Math.max(1, nights) : 0),
              0
            );
            const allHaveDefaultRate = selectedUnitObjs.every((u) => Boolean(u?.default_rate));

            return (
              <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-950 space-y-2">
                <div className="font-bold text-navy flex items-center gap-1.5">
                  <span>🏘️</span>
                  <span>{t('booking.multiUnitBannerTitle', { count: totalUnitSlots })}</span>
                </div>
                <p className="text-[11px] text-blue-900/90 leading-relaxed">
                  {t('booking.multiUnitBannerHint')}
                </p>
                {allHaveDefaultRate && sumDefaultRates > 0 && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="text-xs font-bold"
                    onClick={() => {
                      setPriceMode('total');
                      if (isOtaCommissionable) {
                        setCommissionableInput(sumDefaultRates);
                        const calc = calcOtaNetPayout(sumDefaultRates);
                        setTotalAmount(calc.netPayout);
                        if (hasFirstPayment) setPaymentAmount(calc.netPayout);
                      } else {
                        setTotalAmount(sumDefaultRates);
                        setCommissionableInput(sumDefaultRates);
                        if (hasFirstPayment) setPaymentAmount(sumDefaultRates);
                      }
                    }}
                  >
                    🧮{' '}
                    {t('booking.sumSelectedUnitsRateBtn', {
                      amount: formatIDRWithCommas(sumDefaultRates),
                    })}
                  </Button>
                )}
              </div>
            );
          })()}
        </div>
      </Card>

      {/* 4. Price & Details Section */}
      <Card>
        <h3 className="text-base font-bold text-navy mb-4">
          4. {t('booking.totalPrice')} &amp; {t('booking.source')}
        </h3>

        <div className="space-y-4">
          {/* Price Mode Toggle */}
          <div className="flex items-center gap-2 p-1 bg-stone/50 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => handlePriceModeChange('total')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                priceMode === 'total'
                  ? 'bg-navy text-white shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {t('booking.priceModeTotal')}
            </button>
            <button
              type="button"
              onClick={() => handlePriceModeChange('per_night')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                priceMode === 'per_night'
                  ? 'bg-navy text-white shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {t('booking.priceModePerNight')}
            </button>
          </div>

          {/* 1. Source and Reference Selection FIRST */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 pb-3 border-b border-line">
            <Field label={t('booking.source')} required>
              <Select
                value={sourceCode}
                onChange={(e) => handleSourceChange(e.target.value)}
              >
                {sources.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>

            {sourceCode !== 'walk_in' ? (
              <Field
                label={t('booking.otaReference')}
                required={isOta && (!isEdit || Boolean(initialBooking?.ota_reference) || initialBooking?.source_code !== sourceCode)}
                error={errors.otaReference}
              >
                <Input
                  type="text"
                  error={Boolean(errors.otaReference)}
                  placeholder={t('booking.otaReferencePlaceholder')}
                  value={otaReference}
                  onChange={(e) => {
                    const val = e.target.value;
                    setOtaReference(val);
                    if (errors.otaReference) {
                      setErrors((prev) => ({ ...prev, otaReference: '' }));
                    }
                    if (!isEdit && paymentMethod === 'app') {
                      setPaymentRef(val);
                    }
                  }}
                />
                {!errors.otaReference && otaRefValidation.warningKey && (
                  <p className="mt-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-1 leading-snug">
                    ⚠️ {t(otaRefValidation.warningKey)}
                  </p>
                )}
              </Field>
            ) : (
              <Field label={t('booking.dueDate')}>
                <Input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </Field>
            )}

            {sourceCode !== 'walk_in' && (
              <Field label={t('booking.dueDate')}>
                <Input
                  type="date"
                  value={isOta ? checkIn : dueDate}
                  disabled={isOta}
                  className={isOta ? 'bg-stone/50 text-muted cursor-not-allowed' : undefined}
                  onChange={(e) => {
                    if (!isOta) {
                      setDueDate(e.target.value);
                    }
                  }}
                />
                {isOta && (
                  <p className="mt-1 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md px-2 py-1 leading-snug">
                    🔒 {t('booking.otaDateLockedToCheckIn')}
                  </p>
                )}
              </Field>
            )}
          </div>

          {/* 2. Unified Booking.com & Agoda Banner (single foolproof input -> bank net only) */}
          {isOtaCommissionable && (
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-950 space-y-1 text-start">
              <div className="flex items-center gap-2 font-bold text-navy">
                <span className="text-base">🏛️</span>
                <span>
                  {t('booking.otaUnifiedTitle', {
                    source: sourceCode === 'booking' ? 'Booking.com' : 'Agoda',
                  })}
                </span>
              </div>
              <p className="text-[11px] text-emerald-900/90 leading-relaxed">
                {t('booking.otaUnifiedInputHint')}
              </p>
            </div>
          )}

          {/* 3. Amount Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {priceMode === 'per_night' ? (
              <Field
                label={
                  isOtaCommissionable
                    ? `${t('booking.pricePerNight')} (${t('booking.otaUnifiedInputLabel')})`
                    : t('booking.pricePerNight')
                }
                required
                error={errors.totalAmount}
              >
                <MoneyInput
                  value={pricePerNight}
                  error={Boolean(errors.totalAmount)}
                  onChange={(val) => {
                    setIsManualPrice(true);
                    setPricePerNight(val);
                    setErrors((prev) => ({ ...prev, totalAmount: '' }));
                  }}
                />
              </Field>
            ) : (
              <Field
                label={
                  isOtaCommissionable
                    ? t('booking.otaUnifiedInputLabel')
                    : t('booking.totalPrice')
                }
                required
                error={errors.totalAmount}
              >
                <MoneyInput
                  value={isOtaCommissionable ? commissionableInput : totalAmount}
                  error={Boolean(errors.totalAmount)}
                  onChange={(val) => {
                    setIsManualPrice(true);
                    setErrors((prev) => ({ ...prev, totalAmount: '' }));
                    if (isOtaCommissionable) {
                      setCommissionableInput(val);
                      const calc = calcOtaNetPayout(val);
                      setTotalAmount(calc.netPayout);
                      if (!isEdit && hasFirstPayment && isFirstPaymentLockedToTotal) {
                        setPaymentAmount(calc.netPayout);
                      }
                    } else {
                      setTotalAmount(val);
                      setCommissionableInput(val);
                      if (!isEdit && hasFirstPayment && isFirstPaymentLockedToTotal) {
                        setPaymentAmount(val);
                      }
                    }
                  }}
                />
              </Field>
            )}
          </div>

          {/* 4. Final Bank Payout Summary Bar (shows ONLY the net amount reaching bank for Booking.com/Agoda) */}
          <div
            className={`p-3.5 rounded-xl flex flex-wrap items-center justify-between gap-3 border ${
              isOtaCommissionable
                ? 'bg-emerald-50 border-emerald-300'
                : 'bg-stone/40 border-line/60'
            }`}
          >
            <div className="space-y-0.5">
              <span
                className={`text-xs font-bold block ${
                  isOtaCommissionable ? 'text-emerald-950' : 'text-muted font-normal'
                }`}
              >
                {isOtaCommissionable
                  ? `🟢 ${t('booking.otaUnifiedNetOnlyLabel')}`
                  : t('booking.totalPrice')}
              </span>
              {!isOtaCommissionable && priceMode === 'per_night' && nights > 0 && (
                <span className="text-[11px] text-muted">
                  {nights} {t('booking.nightsCount', { count: nights })} × {formatIDRWithCommas(pricePerNight)}
                </span>
              )}
            </div>
            <div className="text-end">
              <span className="font-mono font-black text-emerald-800 text-lg sm:text-xl tracking-tight block">
                {formatIDRWithCommas(totalAmount)}
              </span>
              {isOtaCommissionable && (
                <span className="text-[10px] text-emerald-700 font-bold block">
                  {t('booking.otaActualBankNetBadge')}
                </span>
              )}
            </div>
          </div>

          {/* Low-total typo warning (< Rp 50,000, e.g. missing trailing zeros) */}
          {amountValidation.suspiciousLowTotal && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900 flex items-center gap-2">
              <span className="text-base shrink-0">⚠️</span>
              <span>
                {t('booking.suspiciousLowTotalWarning', {
                  amount: formatIDRWithCommas(totalAmount),
                })}
              </span>
            </div>
          )}

          {/* Multi-unit per-unit allocation preview */}
          {!isEdit && totalUnitSlots > 1 && totalAmount > 0 && (
            <div className="p-3 rounded-xl bg-stone/30 border border-line text-xs space-y-1.5">
              <div className="font-bold text-navy">{t('booking.multiUnitDistributionTitle')}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {multiUnitAllocation.unitTotals.map((amt, idx) => {
                  const slotUnit = idx === 0 ? primaryUnit : extraUnits[idx - 1]?.unit;
                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-line/70"
                    >
                      <span className="font-semibold text-ink truncate">
                        {slotUnit?.name || t('booking.unitSlotLabel', { index: idx + 1 })}
                      </span>
                      <span className="font-mono font-bold text-navy shrink-0">
                        {formatIDRWithCommas(amt)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <Field label={t('booking.notes')}>
            <Textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </div>
      </Card>

      {/* 5. Payment / OTA Settlement Section (Mandatory explicit yes/no choice on new bookings) */}
      {!isEdit && (
        <Card
          className={
            errors.paymentDecision
              ? 'border-2 border-danger bg-rose-50/20 shadow-xs'
              : isOta
              ? 'border-blue-200 bg-blue-50/20 shadow-xs'
              : ''
          }
        >
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-navy">
                5. {isOta ? t('booking.otaPaymentSectionTitle') : t('booking.paymentDecisionLabel')}{' '}
                <span className="text-danger">*</span>
              </h3>
              {isOta && (
                <span className="text-[11px] px-2.5 py-0.5 rounded-full font-bold bg-blue-100 text-blue-800 border border-blue-200">
                  {sourceObj?.label || sourceCode.toUpperCase()}
                </span>
              )}
            </div>
          </div>

          {/* Mandatory 2-option decision cards: Has Payment vs No Payment */}
          <div
            data-invalid={errors.paymentDecision ? 'true' : undefined}
            className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4"
          >
            <button
              type="button"
              onClick={() => {
                setPaymentDecision('yes');
                setErrors((prev) => ({ ...prev, paymentDecision: '' }));
                if (isOta || firstPaymentMode === 'full') {
                  setPaymentAmount(totalAmount);
                }
              }}
              className={`p-3.5 rounded-xl border-2 text-start transition-all flex items-start gap-3 ${
                paymentDecision === 'yes'
                  ? 'bg-emerald-50 border-emerald-500 text-emerald-950 shadow-xs ring-2 ring-emerald-500/15'
                  : errors.paymentDecision
                  ? 'bg-white border-danger/60 text-ink hover:border-emerald-400'
                  : 'bg-white border-line text-ink hover:border-navy/40'
              }`}
            >
              <span className="text-lg shrink-0 mt-0.5">
                {paymentDecision === 'yes' ? '✅' : isOta ? '📱' : '💵'}
              </span>
              <span className="space-y-0.5">
                <span className="block text-xs font-extrabold">
                  {isOta ? t('booking.paymentDecisionOtaYesTitle') : t('booking.paymentDecisionYesTitle')}
                </span>
                <span className="block text-[11px] text-muted leading-snug">
                  {isOta ? t('booking.paymentDecisionOtaYesDesc') : t('booking.paymentDecisionYesDesc')}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPaymentDecision('no');
                setErrors((prev) => ({
                  ...prev,
                  paymentDecision: '',
                  paymentMethod: '',
                  paymentAmount: '',
                  paymentPaidOn: '',
                }));
              }}
              className={`p-3.5 rounded-xl border-2 text-start transition-all flex items-start gap-3 ${
                paymentDecision === 'no'
                  ? 'bg-amber-50 border-amber-500 text-amber-950 shadow-xs ring-2 ring-amber-500/15'
                  : errors.paymentDecision
                  ? 'bg-white border-danger/60 text-ink hover:border-amber-400'
                  : 'bg-white border-line text-ink hover:border-navy/40'
              }`}
            >
              <span className="text-lg shrink-0 mt-0.5">
                {paymentDecision === 'no' ? '⏳' : isOta ? '🏨' : '⏳'}
              </span>
              <span className="space-y-0.5">
                <span className="block text-xs font-extrabold">
                  {isOta ? t('booking.paymentDecisionOtaNoTitle') : t('booking.paymentDecisionNoTitle')}
                </span>
                <span className="block text-[11px] text-muted leading-snug">
                  {isOta ? t('booking.paymentDecisionOtaNoDesc') : t('booking.paymentDecisionNoDesc')}
                </span>
              </span>
            </button>
          </div>

          {errors.paymentDecision ? (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-danger/50 text-xs font-bold text-danger flex items-center gap-2">
              <span>⚠️</span>
              <span>{errors.paymentDecision}</span>
            </div>
          ) : paymentDecision === null ? (
            <div className="mb-4 p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-xs font-semibold text-amber-900 flex items-center gap-2">
              <span>👇</span>
              <span>{t('booking.paymentDecisionPromptHint')}</span>
            </div>
          ) : null}

          {/* Explanation banner for OTA */}
          {isOta && paymentDecision === 'yes' && (
            <div className="mb-4 p-3.5 rounded-xl bg-blue-50/90 border border-blue-200 text-xs text-blue-900 leading-relaxed space-y-1.5 text-start">
              <div className="font-semibold flex items-center gap-2">
                <span className="text-base shrink-0">📱</span>
                <span>
                  {t('booking.otaPaymentExplanation', {
                    source: sourceObj?.label || sourceCode.toUpperCase(),
                    checkIn: checkIn ? formatDateHuman(checkIn, lang) : '—',
                  })}
                </span>
              </div>
              <div className="text-[11px] text-blue-700/90 font-medium flex items-center gap-2 ps-6">
                <span>🗓️</span>
                <span>{t('booking.otaPaymentPaidOnHint', { checkIn: checkIn ? formatDateHuman(checkIn, lang) : '—' })}</span>
              </div>
            </div>
          )}

          {paymentDecision === 'yes' ? (
            <div className="space-y-4">
              {/* Walk-in / Direct: Clear 2-option Full Payment vs Partial Deposit switch */}
              {!isOta && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFirstPaymentMode('full');
                      setPaymentAmount(totalAmount);
                      setErrors((prev) => ({ ...prev, paymentAmount: '' }));
                    }}
                    className={`p-3 rounded-xl border-2 text-start text-xs font-bold transition-all flex items-center justify-between gap-2 ${
                      firstPaymentMode === 'full'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-950 shadow-xs'
                        : 'bg-white border-line text-muted hover:border-navy/40 hover:text-ink'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span>{firstPaymentMode === 'full' ? '🟢' : '⚪'}</span>
                      <span>{t('booking.firstPaymentModeFull')}</span>
                    </span>
                    <span className="font-mono text-emerald-800">
                      {formatIDRWithCommas(totalAmount)}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFirstPaymentMode('partial');
                      if (paymentAmount >= totalAmount) {
                        setPaymentAmount(0);
                      }
                      setErrors((prev) => ({ ...prev, paymentAmount: '' }));
                    }}
                    className={`p-3 rounded-xl border-2 text-start text-xs font-bold transition-all flex items-center gap-2 ${
                      firstPaymentMode === 'partial'
                        ? 'bg-amber-50 border-amber-500 text-amber-950 shadow-xs'
                        : 'bg-white border-line text-muted hover:border-navy/40 hover:text-ink'
                    }`}
                  >
                    <span>{firstPaymentMode === 'partial' ? '🟡' : '⚪'}</span>
                    <span>{t('booking.firstPaymentModePartial')}</span>
                  </button>
                </div>
              )}

              <div
                className={`grid grid-cols-1 gap-4 ${
                  isReceiptDateMandatory ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'
                }`}
              >
                <Field
                  label={
                    isOtaCommissionable
                      ? t('booking.otaUnifiedNetOnlyLabel')
                      : isOta
                      ? t('booking.otaFirstPayApprovedLabel')
                      : t('booking.amount')
                  }
                  required
                  error={errors.paymentAmount}
                >
                  {isFirstPaymentLockedToTotal ? (
                    <div className="space-y-1">
                      <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-lg text-sm font-mono font-black text-emerald-800 flex items-center justify-between">
                        <span>🟢 {formatIDRWithCommas(totalAmount)}</span>
                      </div>
                      <p className="text-[10px] text-emerald-800/90 font-medium">
                        {t('booking.firstPaymentAutoMatchedNote')}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <MoneyInput
                        value={paymentAmount}
                        error={Boolean(errors.paymentAmount) || paymentAmount > totalAmount}
                        onChange={(val) => {
                          setPaymentAmount(val);
                          setErrors((prev) => ({ ...prev, paymentAmount: '' }));
                        }}
                        fullAmountButton={
                          totalAmount > 0
                            ? {
                                amount: Math.round(totalAmount / 2),
                                label: t('booking.halfDeposit'),
                              }
                            : undefined
                        }
                      />
                      {!errors.paymentAmount && paymentAmount > totalAmount && (
                        <p className="text-[11px] font-bold text-danger">
                          ⚠️ {t('booking.firstPaymentExceedsTotal')}
                        </p>
                      )}
                    </div>
                  )}
                </Field>

                <Field
                  label={t('booking.method')}
                  required
                  error={errors.paymentMethod}
                >
                  <Select
                    value={effectivePaymentMethod}
                    disabled={isOta}
                    error={Boolean(errors.paymentMethod)}
                    onChange={(e) => {
                      const newM = e.target.value as '' | PaymentMethodCode;
                      setPaymentMethod(newM);
                      if (errors.paymentMethod) {
                        setErrors((prev) => ({ ...prev, paymentMethod: '' }));
                      }
                      if (!isManualPaymentDateRequired(newM) && errors.paymentPaidOn) {
                        setErrors((prev) => ({ ...prev, paymentPaidOn: '' }));
                      }
                      if (newM === 'app' && otaReference && !paymentRef) {
                        setPaymentRef(otaReference);
                      } else if (newM === 'cash' && !paymentRef) {
                        setPaymentRef('CSH-01');
                      } else if (newM === 'transfer' || newM === '') {
                        setPaymentRef('');
                      } else if (newM === 'other') {
                        if (
                          paymentRef.startsWith('CSH-') ||
                          paymentRef.startsWith('APP-') ||
                          (otaReference && paymentRef === otaReference)
                        ) {
                          setPaymentRef('');
                        }
                      }
                    }}
                  >
                    <option value="">-- {t('booking.selectPaymentMethodPlaceholder')} --</option>
                    <option value="cash">{t('paymentMethod.cash')}</option>
                    <option value="transfer">{t('paymentMethod.transfer')}</option>
                    {isOta && <option value="app">{t('paymentMethod.app')}</option>}
                    <option value="other">{t('paymentMethod.other')}</option>
                  </Select>
                  {isOta && (
                    <p className="mt-1 text-[10px] text-blue-700">
                      {t('booking.otaUnifiedMethodLockedNote')}
                    </p>
                  )}
                </Field>

                {isReceiptDateMandatory && (
                  <Field label={t('booking.receiptDate')} required error={errors.paymentPaidOn}>
                    <Input
                      type="date"
                      error={Boolean(errors.paymentPaidOn)}
                      value={paymentPaidOn}
                      onChange={(e) => {
                        setPaymentPaidOn(e.target.value);
                        if (errors.paymentPaidOn) setErrors((prev) => ({ ...prev, paymentPaidOn: '' }));
                      }}
                    />
                    {!errors.paymentPaidOn && !paymentPaidOn && (
                      <p className="mt-1 text-[10px] font-medium text-amber-800">
                        📅 {t('booking.selectDateManuallyHint')}
                      </p>
                    )}
                  </Field>
                )}

                <Field
                  label={
                    effectivePaymentMethod === 'app'
                      ? `${t('booking.reference')} (${t('booking.refAppHint')})`
                      : effectivePaymentMethod === 'transfer'
                      ? `${t('booking.reference')} (${t('booking.refTransferHint')})`
                      : effectivePaymentMethod === 'cash'
                      ? `${t('booking.reference')} (${t('booking.refCashHint')})`
                      : t('booking.reference')
                  }
                >
                  <Input
                    type="text"
                    placeholder={
                      effectivePaymentMethod === 'cash'
                        ? t('booking.refCashPlaceholder')
                        : effectivePaymentMethod === 'app'
                        ? otaReference || t('booking.refAppPlaceholder')
                        : effectivePaymentMethod === 'transfer'
                        ? t('booking.refTransferPlaceholder')
                        : t('booking.refDefaultPlaceholder')
                    }
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                  />
                </Field>
              </div>

              {/* Live remaining balance calculation badge */}
              <div
                className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                  effectivePaymentAmount > totalAmount
                    ? 'bg-rose-50 border-rose-300'
                    : 'bg-stone/30 border-line/60'
                }`}
              >
                <span className="font-medium text-ink">
                  {isOta ? t('booking.otaRemainingAtReception') : `${t('booking.remainingBalance')}:`}
                </span>
                <span
                  className={`font-bold px-2 py-0.5 rounded text-xs ${
                    effectivePaymentAmount > totalAmount
                      ? 'bg-danger/15 text-danger'
                      : totalAmount - effectivePaymentAmount === 0
                      ? 'bg-success/15 text-success'
                      : 'bg-warning/15 text-warning'
                  }`}
                >
                  {effectivePaymentAmount > totalAmount
                    ? `⚠️ ${t('booking.firstPaymentExceedsTotal')}`
                    : totalAmount - effectivePaymentAmount === 0
                    ? isOta
                      ? t('booking.otaFullyPaidViaApp')
                      : t('booking.fullyPaidBadge')
                    : `${formatIDRWithCommas(Math.max(0, totalAmount - effectivePaymentAmount))}`}
                </span>
              </div>
            </div>
          ) : paymentDecision === 'no' ? (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5 text-start">
              <span className="text-base shrink-0">{isOta ? '⚠️' : '⏳'}</span>
              <span className="leading-relaxed">
                {isOta
                  ? t('booking.otaPayAtHotelWarning')
                  : t('booking.noPaymentConfirmedNotice', {
                      amount: formatIDRWithCommas(totalAmount),
                    })}
              </span>
            </div>
          ) : null}
        </Card>
      )}

      {/* Potential Duplicate Booking Live Warning Banner */}
      {duplicateMatches.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-50 border-2 border-amber-400 text-amber-950 space-y-2.5 text-start shadow-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-amber-900">
            <span className="text-lg shrink-0">⚠️</span>
            <span>{t('booking.duplicateWarningTitle')}</span>
          </div>
          <p className="text-xs text-amber-900/90 leading-relaxed">
            {t('booking.duplicateWarningHint')}
          </p>
          <ul className="space-y-1.5">
            {duplicateMatches.map((m) => (
              <li
                key={m.id}
                className="text-xs bg-white/90 border border-amber-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold text-navy">{m.code}</span>
                  <span className="font-semibold text-ink">{m.guest_name || '—'}</span>
                  <span className="text-muted">({m.unit_name || '—'})</span>
                  {m.ota_reference && (
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-stone/60 text-navy">
                      #{m.ota_reference}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-navy">
                    {formatIDRWithCommas(m.total_amount)}
                  </span>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                    {m.matchType === 'both'
                      ? t('booking.duplicateMatchBoth')
                      : m.matchType === 'reference'
                      ? t('booking.duplicateMatchRef')
                      : t('booking.duplicateMatchGuestDate')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Pre-Save Financial Summary Bar (prevents Total vs Paid mistakes at a glance) */}
      {!isEdit && (
        <div className="p-4 rounded-2xl bg-navy/5 border border-navy/20 space-y-2.5 text-start">
          <div className="text-xs font-bold text-navy flex items-center gap-1.5">
            <span>🧾</span>
            <span>{t('booking.preSaveSummaryTitle')}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="bg-white rounded-xl p-3 border border-line/80">
              <div className="text-[11px] text-muted font-medium">{t('booking.totalPrice')}</div>
              <div className="font-mono text-base font-black text-navy mt-0.5">
                {formatIDRWithCommas(totalAmount)}
              </div>
            </div>
            <div className="bg-white rounded-xl p-3 border border-line/80">
              <div className="text-[11px] text-muted font-medium flex items-center justify-between gap-1">
                <span>{t('booking.preSavePaidNow')}</span>
                {hasFirstPayment && effectivePaymentMethod && (
                  <span className="text-[10px] font-bold text-navy">
                    ({t(`paymentMethod.${effectivePaymentMethod}`)})
                  </span>
                )}
              </div>
              <div
                className={`font-mono text-base font-black mt-0.5 ${
                  paymentDecision === null
                    ? 'text-amber-700'
                    : effectivePaymentAmount > totalAmount
                    ? 'text-danger'
                    : 'text-emerald-700'
                }`}
              >
                {paymentDecision === null
                  ? `⚠️ ${t('booking.preSaveDecisionPending')}`
                  : formatIDRWithCommas(effectivePaymentAmount)}
              </div>
            </div>
            <div className="bg-white rounded-xl p-3 border border-line/80">
              <div className="text-[11px] text-muted font-medium">{t('booking.preSaveRemaining')}</div>
              <div
                className={`font-mono text-base font-black mt-0.5 ${
                  paymentDecision === null
                    ? 'text-muted'
                    : effectivePaymentAmount > totalAmount
                    ? 'text-danger'
                    : totalAmount - effectivePaymentAmount === 0
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                }`}
              >
                {paymentDecision === null
                  ? '—'
                  : effectivePaymentAmount > totalAmount
                  ? '⚠️'
                  : formatIDRWithCommas(Math.max(0, totalAmount - effectivePaymentAmount))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Submit Buttons */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          {isDirty && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
              {t('unsaved.badge')}
            </span>
          )}
        </div>
        <div className="flex items-center justify-end gap-3">
          {onCancel && (
            <Button type="button" variant="ghost" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
          )}
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? t('common.loading') : isEdit ? t('booking.editTitle') : t('booking.createTitle')}
          </Button>
        </div>
      </div>

      {/* Suspicious Low Total Confirmation Dialog (< Rp 50,000) */}
      <ConfirmDialog
        isOpen={lowTotalConfirmOpen}
        onClose={() => setLowTotalConfirmOpen(false)}
        onConfirm={async () => {
          setLowTotalConfirmOpen(false);
          await runDuplicateCheckAndPersist();
        }}
        title={t('booking.suspiciousLowTotalConfirmTitle')}
        message={t('booking.suspiciousLowTotalConfirmMsg', {
          amount: formatIDRWithCommas(totalAmount),
        })}
        variant="danger"
        loading={isSubmitting}
      />

      {/* Pre-Submit Duplicate Confirmation Dialog */}
      <ConfirmDialog
        isOpen={duplicateConfirmOpen}
        onClose={() => setDuplicateConfirmOpen(false)}
        onConfirm={async () => {
          setDuplicateConfirmOpen(false);
          await persistBooking();
        }}
        title={t('booking.duplicateConfirmTitle')}
        message={t('booking.duplicateConfirmMsg', {
          details: pendingDuplicateMatches
            .map(
              (m) =>
                `• ${m.code} | ${m.guest_name || '—'} | ${m.unit_name || '—'} | ${m.check_in}${
                  m.ota_reference ? ` | #${m.ota_reference}` : ''
                } | ${formatIDRWithCommas(m.total_amount)}`
            )
            .join('\n'),
        })}
        variant="danger"
        loading={isSubmitting}
      />
    </form>
  );
};
