import React, { useState, useRef } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import type { Payment, PaymentInsert, PaymentUpdate } from '../../api/payments';
import { todayISO } from '../../lib/dates';
import {
  calculateOverpaymentExcess,
  isAppPaymentDateLocked,
  isManualPaymentDateRequired,
  isOtaSource,
  isValidPaymentMethod,
  resolveEnforcedPaymentDate,
  type PaymentMethodCode,
} from '../../lib/bookingHelpers';
import { formatIDRWithCommas } from '../../lib/money';
import { focusFirstInvalidField, formatMissingFieldsMessage } from '../../lib/validation';
import { isSnapshotDirty } from '../../lib/unsavedChanges';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';
import { MoneyInput } from '../ui/MoneyInput';
import { Select } from '../ui/Select';
import { Textarea } from '../ui/Textarea';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

export interface PaymentSubmitOptions {
  increaseBookingTotalBy?: number;
}

export interface PaymentFormProps {
  bookingId: string;
  bookingCode?: string | null;
  bookingCheckIn?: string | null;
  bookingSourceCode?: string | null;
  bookingTotalAmount?: number;
  currentPaidAmount?: number;
  defaultOtaRef?: string | null;
  defaultMethod?: 'cash' | 'transfer' | 'app' | 'other';
  defaultPaidOn?: string | null;
  initialPayment?: Payment;
  defaultAmount?: number;
  onSubmit: (data: PaymentInsert | PaymentUpdate, options?: PaymentSubmitOptions) => Promise<void>;
  loading?: boolean;
  onCancel?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const PaymentForm: React.FC<PaymentFormProps> = ({
  bookingId,
  bookingCode,
  bookingCheckIn,
  bookingSourceCode,
  bookingTotalAmount,
  currentPaidAmount,
  defaultOtaRef,
  defaultMethod,
  defaultPaidOn,
  initialPayment,
  defaultAmount = 0,
  onSubmit,
  loading = false,
  onCancel,
  onDirtyChange,
}) => {
  const { t } = useI18n();
  const { showToast } = useToast();
  const formRef = useRef<HTMLFormElement>(null);

  const isEdit = Boolean(initialPayment);
  const initialAmount = initialPayment ? Math.abs(Number(initialPayment.amount)) : defaultAmount;
  const initialIsRefund = initialPayment ? Number(initialPayment.amount) < 0 : false;

  type SelectedMethodType = '' | PaymentMethodCode;
  const initialMethod: SelectedMethodType = isEdit
    ? ((initialPayment?.method as PaymentMethodCode) || '')
    : defaultMethod || '';

  const computeDefaultRef = (m: SelectedMethodType): string => {
    if (m === 'cash') return bookingCode ? `CSH-${bookingCode}` : 'CSH-01';
    if (m === 'app') return defaultOtaRef || (bookingCode ? `APP-${bookingCode}` : '');
    if (m === 'transfer') return '';
    return '';
  };

  const [isRefund, setIsRefund] = useState(initialIsRefund);
  const [amount, setAmount] = useState<number>(initialAmount > 0 ? initialAmount : 0);
  const [method, setMethod] = useState<SelectedMethodType>(initialMethod);
  const [paidOn, setPaidOn] = useState<string>(() => {
    if (isEdit && initialPayment?.paid_on) {
      return resolveEnforcedPaymentDate({
        method: initialMethod,
        bookingCheckIn,
        requestedPaidOn: initialPayment.paid_on,
      });
    }
    if (isAppPaymentDateLocked(initialMethod, bookingCheckIn) && bookingCheckIn) {
      return bookingCheckIn;
    }
    if (!initialMethod || isManualPaymentDateRequired(initialMethod)) {
      return '';
    }
    return defaultPaidOn || todayISO();
  });
  const [reference, setReference] = useState<string>(
    initialPayment?.reference || (!isEdit ? computeDefaultRef(initialMethod) : '')
  );
  const [notes, setNotes] = useState<string>(initialPayment?.notes || '');
  const [amountError, setAmountError] = useState<string | null>(null);
  const [methodError, setMethodError] = useState<string | null>(null);
  const [paidOnError, setPaidOnError] = useState<string | null>(null);
  const [addOverpaymentToTotal, setAddOverpaymentToTotal] = useState<boolean>(!isEdit);

  // Capture initial baseline snapshot once at mount
  const baselineRef = useRef({
    isRefund: initialIsRefund,
    amount: initialAmount > 0 ? initialAmount : 0,
    method: initialMethod,
    paidOn:
      isEdit && initialPayment?.paid_on
        ? resolveEnforcedPaymentDate({
            method: initialMethod,
            bookingCheckIn,
            requestedPaidOn: initialPayment.paid_on,
          })
        : isAppPaymentDateLocked(initialMethod, bookingCheckIn) && bookingCheckIn
        ? bookingCheckIn
        : !initialMethod || isManualPaymentDateRequired(initialMethod)
        ? ''
        : defaultPaidOn || todayISO(),
    reference: initialPayment?.reference || (!isEdit ? computeDefaultRef(initialMethod) : ''),
    notes: initialPayment?.notes || '',
  });

  const isDirty = isSnapshotDirty(baselineRef.current, {
    isRefund,
    amount,
    method,
    paidOn,
    reference,
    notes,
  });

  React.useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const isDateLocked = isAppPaymentDateLocked(method, bookingCheckIn);
  const isManualDate = !isEdit && isManualPaymentDateRequired(method);
  const effectivePaidOn = isDateLocked && bookingCheckIn ? bookingCheckIn : paidOn;

  const overpaymentExcess = calculateOverpaymentExcess({
    bookingTotalAmount,
    currentPaidAmount,
    paymentAmount: amount,
    isRefund,
    editingPreviousAmount: initialPayment ? Number(initialPayment.amount) : 0,
  });

  const handleMethodChange = (newMethod: SelectedMethodType) => {
    const wasLocked = isAppPaymentDateLocked(method, bookingCheckIn);
    const nextLocked = isAppPaymentDateLocked(newMethod, bookingCheckIn);
    setMethod(newMethod);
    if (methodError) setMethodError(null);
    if (nextLocked && bookingCheckIn) {
      setPaidOn(bookingCheckIn);
      if (paidOnError) setPaidOnError(null);
    } else if (!isEdit && (!newMethod || (isManualPaymentDateRequired(newMethod) && (wasLocked || !isManualPaymentDateRequired(method))))) {
      setPaidOn('');
      if (paidOnError) setPaidOnError(null);
    } else if (!isEdit && newMethod === 'other' && !paidOn) {
      setPaidOn(defaultPaidOn || todayISO());
    } else if (wasLocked && !nextLocked && !isEdit) {
      setPaidOn(todayISO());
    }
    if (!isEdit) {
      if (newMethod === 'app') {
        setReference(defaultOtaRef || (bookingCode ? `APP-${bookingCode}` : ''));
      } else if (newMethod === 'cash') {
        setReference(bookingCode ? `CSH-${bookingCode}` : 'CSH-01');
      } else if (newMethod === 'transfer' || newMethod === '') {
        setReference('');
      } else if (newMethod === 'other') {
        if (reference.startsWith('CSH-') || reference.startsWith('APP-') || reference === defaultOtaRef) {
          setReference('');
        }
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAmountError(null);
    setMethodError(null);
    setPaidOnError(null);

    const numAmount = amount;
    const missingFields: string[] = [];

    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      missingFields.push(t('booking.amount'));
      setAmountError(t('validation.fieldRequired', { field: t('booking.amount') }));
    }

    if (!isValidPaymentMethod(method)) {
      missingFields.push(t('booking.method'));
      setMethodError(t('booking.paymentMethodRequired'));
    }

    const finalPaidOn =
      isDateLocked && bookingCheckIn
        ? bookingCheckIn
        : effectivePaidOn.trim();

    if (!finalPaidOn) {
      missingFields.push(t('booking.receiptDate'));
      setPaidOnError(
        isManualPaymentDateRequired(method)
          ? t('booking.dueDateRequiredForCashTransfer')
          : t('validation.fieldRequired', { field: t('booking.receiptDate') })
      );
    }

    if (missingFields.length > 0 || !isValidPaymentMethod(method)) {
      showToast('error', formatMissingFieldsMessage(missingFields, t));
      requestAnimationFrame(() => focusFirstInvalidField(formRef.current));
      return;
    }

    const finalAmount = isRefund ? -Math.abs(numAmount) : Math.abs(numAmount);
    const submitOptions: PaymentSubmitOptions | undefined =
      !isRefund && overpaymentExcess > 0 && addOverpaymentToTotal
        ? { increaseBookingTotalBy: overpaymentExcess }
        : undefined;

    if (isEdit) {
      const payload: PaymentUpdate = {
        amount: finalAmount,
        method,
        paid_on: finalPaidOn,
        reference: reference.trim() || null,
        notes: notes.trim() || null,
      };
      onDirtyChange?.(false);
      await onSubmit(payload, submitOptions);
    } else {
      const payload: PaymentInsert = {
        booking_id: bookingId,
        amount: finalAmount,
        method,
        paid_on: finalPaidOn,
        reference: reference.trim() || null,
        notes: notes.trim() || null,
      };
      onDirtyChange?.(false);
      await onSubmit(payload, submitOptions);
    }
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-4 text-start" noValidate>
      {/* Refund Toggle */}
      <div className="p-3 bg-stone/40 rounded-lg flex items-center justify-between">
        <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-ink">
          <input
            type="checkbox"
            checked={isRefund}
            onChange={(e) => setIsRefund(e.target.checked)}
            className="w-4 h-4 text-danger rounded border-line"
          />
          <span className={isRefund ? 'text-danger font-bold' : ''}>
            {t('booking.refundToggle')}
          </span>
        </label>
        {isRefund && (
          <span className="text-xs text-danger font-bold uppercase tracking-wider">
            ⚠️ REFUND
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label={t('booking.amount')} required error={amountError || undefined}>
          <MoneyInput
            value={amount}
            error={Boolean(amountError)}
            onChange={(val) => {
              setAmount(val);
              if (amountError) setAmountError(null);
            }}
            fullAmountButton={
              defaultAmount > 0
                ? {
                    amount: defaultAmount,
                    label: t('booking.fullAmount'),
                  }
                : undefined
            }
          />
        </Field>

        <Field label={t('booking.method')} required error={methodError || undefined}>
          <Select
            value={method}
            error={Boolean(methodError)}
            onChange={(e) => handleMethodChange(e.target.value as SelectedMethodType)}
          >
            <option value="">-- {t('booking.selectPaymentMethodPlaceholder')} --</option>
            <option value="cash">{t('paymentMethod.cash')}</option>
            <option value="transfer">{t('paymentMethod.transfer')}</option>
            {(isOtaSource(bookingSourceCode) || initialPayment?.method === 'app') && (
              <option value="app">{t('paymentMethod.app')}</option>
            )}
            <option value="other">{t('paymentMethod.other')}</option>
          </Select>
        </Field>
      </div>

      {/* Overpayment / Room Upgrade Auto-Adjust Option */}
      {!isRefund && overpaymentExcess > 0 && bookingTotalAmount !== undefined && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2 text-xs text-amber-950">
          <div className="font-bold text-amber-900 flex items-center gap-1.5">
            <span>⬆️</span>
            <span>
              {t('booking.overpaymentDetectedTitle', {
                excess: formatIDRWithCommas(overpaymentExcess),
              })}
            </span>
          </div>
          <label className="flex items-start gap-2 cursor-pointer font-semibold text-ink">
            <input
              type="checkbox"
              checked={addOverpaymentToTotal}
              onChange={(e) => setAddOverpaymentToTotal(e.target.checked)}
              className="w-4 h-4 mt-0.5 text-navy rounded border-line shrink-0"
            />
            <span>
              {t('booking.overpaymentUpgradeCheckbox', {
                excess: formatIDRWithCommas(overpaymentExcess),
              })}
            </span>
          </label>
          {addOverpaymentToTotal && (
            <p className="text-[11px] text-emerald-800 font-semibold ps-6">
              ✓{' '}
              {t('booking.overpaymentNewTotalPreview', {
                oldTotal: formatIDRWithCommas(bookingTotalAmount),
                newTotal: formatIDRWithCommas(bookingTotalAmount + overpaymentExcess),
              })}
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label={t('booking.receiptDate')} required error={paidOnError || undefined}>
          <Input
            type="date"
            error={Boolean(paidOnError)}
            value={effectivePaidOn}
            disabled={isDateLocked}
            className={isDateLocked ? 'bg-stone/50 text-muted cursor-not-allowed' : undefined}
            onChange={(e) => {
              if (!isDateLocked) {
                setPaidOn(e.target.value);
                if (paidOnError) setPaidOnError(null);
              }
            }}
          />
          {isDateLocked && (
            <p className="mt-1 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md px-2 py-1 leading-snug">
              🔒 {t('booking.otaDateLockedToCheckIn')}
            </p>
          )}
          {!isDateLocked && isManualDate && !paidOnError && !effectivePaidOn && (
            <p className="mt-1 text-[11px] font-medium text-amber-800">
              📅 {t('booking.selectDateManuallyHint')}
            </p>
          )}
        </Field>

        <Field
          label={
            method === 'app'
              ? `${t('booking.reference')} (${t('booking.refAppHint')})`
              : method === 'transfer'
              ? `${t('booking.reference')} (${t('booking.refTransferHint')})`
              : method === 'cash'
              ? `${t('booking.reference')} (${t('booking.refCashHint')})`
              : t('booking.reference')
          }
        >
          <Input
            type="text"
            placeholder={
              method === 'cash'
                ? (bookingCode ? t('booking.refCashPlaceholderWithCode', { prefix: `CSH-${bookingCode}` }) : t('booking.refCashPlaceholder'))
                : method === 'app'
                ? (defaultOtaRef || t('booking.refAppPlaceholder'))
                : method === 'transfer'
                ? t('booking.refTransferPlaceholder')
                : t('booking.refDefaultPlaceholder')
            }
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
      </div>

      <Field label={t('booking.notes')}>
        <Textarea
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>

      <div className="flex items-center justify-end gap-3 pt-2">
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        )}
        <Button
          type="submit"
          variant={isRefund ? 'danger' : 'primary'}
          disabled={loading}
        >
          {loading ? t('common.loading') : isEdit ? t('common.save') : t('booking.addPayment')}
        </Button>
      </div>
    </form>
  );
};
