import React, { useState, useEffect } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { formatIDR } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import { updateBooking, type BookingOverview } from '../../api/bookings';
import { createPayment, deleteBookingPayments } from '../../api/payments';
import { broadcastDataChange } from '../../lib/broadcast';
import { friendlyError } from '../../lib/errors';
import { useToast } from '../ui/Toast';
import { useOptionalUnsavedChanges } from '../ui/UnsavedChangesProvider';
import {
  isAppPaymentDateLocked,
  isOtaSource,
  resolveEnforcedPaymentDate,
} from '../../lib/bookingHelpers';

export interface CancelBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  booking: BookingOverview;
  isNoShow?: boolean;
  onSuccess: () => void;
}

export const CancelBookingModal: React.FC<CancelBookingModalProps> = ({
  isOpen,
  onClose,
  booking,
  isNoShow = false,
  onSuccess,
}) => {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { confirmIfDirty } = useOptionalUnsavedChanges();

  const isOta = isOtaSource(booking.source_code);
  const sourceName =
    (booking.source_code && t(`source.${booking.source_code}`)) ||
    booking.source_code ||
    'OTA';

  const paidAmount = Number(booking.paid || 0);
  const totalAmount = Number(booking.total_amount || 0);

  // When paidAmount > 0: 'full_refund' | 'full_penalty' | 'partial_penalty'
  const [policy, setPolicy] = useState<'full_refund' | 'partial_penalty' | 'full_penalty'>(
    isNoShow ? 'full_penalty' : 'full_refund'
  );
  const [customPenalty, setCustomPenalty] = useState<number>(0);
  // How full refund is handled: 'void' (delete payments) vs 'refund_tx' (negative refund entry)
  const [refundMode, setRefundMode] = useState<'void' | 'refund_tx'>('void');
  const [refundMethod, setRefundMethod] = useState<'' | 'cash' | 'transfer' | 'app'>('');
  const [refundDate, setRefundDate] = useState<string>(
    isOta && booking.check_in ? booking.check_in : todayISO()
  );

  // When paidAmount === 0: 'unpaid_free' (refundable/free) vs 'unpaid_fee' (non-refundable fee / OTA compensation)
  const [unpaidPolicy, setUnpaidPolicy] = useState<'unpaid_free' | 'unpaid_fee'>(
    isNoShow ? 'unpaid_fee' : 'unpaid_free'
  );
  const [unpaidFeeAmount, setUnpaidFeeAmount] = useState<number>(totalAmount);
  const [recordFeePaymentNow, setRecordFeePaymentNow] = useState<boolean>(true);
  const [feeMethod, setFeeMethod] = useState<'' | 'cash' | 'transfer' | 'app'>('');
  const [feePaidOn, setFeePaidOn] = useState<string>(booking.check_in || todayISO());
  const [feeReference, setFeeReference] = useState<string>(booking.ota_reference || '');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [penaltyError, setPenaltyError] = useState<string | null>(null);
  const [methodError, setMethodError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPolicy(isNoShow ? 'full_penalty' : 'full_refund');
    setCustomPenalty(0);
    setRefundMode('void');
    setRefundMethod('');
    setRefundDate(isOta && booking.check_in ? booking.check_in : todayISO());
    setUnpaidPolicy(isNoShow ? 'unpaid_fee' : 'unpaid_free');
    setUnpaidFeeAmount(totalAmount);
    setRecordFeePaymentNow(true);
    setFeeMethod('');
    setFeePaidOn(booking.check_in || todayISO());
    setFeeReference(booking.ota_reference || '');
    setPenaltyError(null);
    setMethodError(null);
  }, [isOpen, isNoShow, isOta, totalAmount, booking.check_in, booking.ota_reference]);

  const penaltyAmount =
    paidAmount === 0
      ? unpaidPolicy === 'unpaid_fee'
        ? Math.max(0, Math.round(Number(unpaidFeeAmount || 0)))
        : 0
      : policy === 'full_refund'
      ? 0
      : policy === 'full_penalty'
      ? paidAmount
      : Math.min(paidAmount, Math.max(0, Math.round(Number(customPenalty || 0))));

  const refundDue = paidAmount > 0 ? Math.max(0, paidAmount - penaltyAmount) : 0;

  const isFeeDateLocked = isAppPaymentDateLocked(feeMethod, booking.check_in);
  const isRefundDateLocked = isAppPaymentDateLocked(refundMethod, booking.check_in);
  const effectiveFeePaidOn = resolveEnforcedPaymentDate({
    method: feeMethod,
    bookingCheckIn: booking.check_in,
    requestedPaidOn: feePaidOn,
    fallbackDate: todayISO(),
  });
  const effectiveRefundDate = resolveEnforcedPaymentDate({
    method: refundMethod,
    bookingCheckIn: booking.check_in,
    requestedPaidOn: refundDate,
    fallbackDate: todayISO(),
  });

  const handleConfirm = async () => {
    if (!booking.id) return;
    setPenaltyError(null);
    setMethodError(null);

    if (paidAmount === 0 && unpaidPolicy === 'unpaid_fee') {
      if (!unpaidFeeAmount || Number.isNaN(unpaidFeeAmount) || unpaidFeeAmount <= 0) {
        const msg = t('validation.invalidValue', { field: t('scenarios.unpaidFeeAmountLabel') });
        setPenaltyError(msg);
        showToast('error', msg);
        return;
      }
      if (recordFeePaymentNow && !feeMethod) {
        const msg = t('booking.paymentMethodRequired');
        setMethodError(msg);
        showToast('error', msg);
        return;
      }
    }

    if (
      paidAmount > 0 &&
      policy === 'partial_penalty' &&
      (!customPenalty || Number.isNaN(customPenalty) || customPenalty <= 0 || customPenalty > paidAmount)
    ) {
      const msg = t('validation.penaltyAmountRequired', { max: formatIDR(paidAmount) });
      setPenaltyError(msg);
      showToast('error', msg);
      return;
    }

    if (
      paidAmount > 0 &&
      ((policy === 'full_refund' && refundMode === 'refund_tx') ||
        (policy === 'partial_penalty' && refundDue > 0)) &&
      !refundMethod
    ) {
      const msg = t('booking.paymentMethodRequired');
      setMethodError(msg);
      showToast('error', msg);
      return;
    }

    setIsSubmitting(true);
    try {
      const newStatus = isNoShow ? 'no_show' : 'cancelled';
      const today = todayISO();
      const actionLabel = isNoShow ? t('scenarios.noShowAction') : t('scenarios.cancelAction');

      if (paidAmount === 0) {
        if (unpaidPolicy === 'unpaid_free') {
          const cancelLog = `[${actionLabel} ${today} | ${t('scenarios.unpaidCancelFreeTitle')}]`;
          const existingNotes = booking.notes ? `${booking.notes}\n` : '';
          await updateBooking(booking.id, {
            status: newStatus,
            total_amount: 0,
            notes: `${existingNotes}${cancelLog}`.trim(),
          });
        } else {
          const fee = Math.round(Number(unpaidFeeAmount));
          const effectiveDate = resolveEnforcedPaymentDate({
            method: feeMethod,
            bookingCheckIn: booking.check_in,
            requestedPaidOn: feePaidOn,
            fallbackDate: today,
          });
          const refTrimmed = feeReference.trim() || null;

          if (recordFeePaymentNow && feeMethod) {
            await createPayment({
              booking_id: booking.id,
              amount: fee,
              method: feeMethod,
              paid_on: effectiveDate,
              reference: refTrimmed,
              notes: `${t('scenarios.feePaymentNotePrefix')} (${actionLabel}${isOta ? ` - ${sourceName}` : ''})`,
            });
          }

          const penaltyLog = `[${actionLabel} ${today} | ${t('scenarios.unpaidCancelFeeTitle')} | ${t('scenarios.hotelPenalty')}: ${formatIDR(fee)}${refTrimmed ? ` | Ref: ${refTrimmed}` : ''}]`;
          const existingNotes = booking.notes ? `${booking.notes}\n` : '';
          await updateBooking(booking.id, {
            status: newStatus,
            total_amount: fee,
            notes: `${existingNotes}${penaltyLog}`.trim(),
          });
        }
      } else if (policy === 'full_refund') {
        // CASE 1: Refundable (full refund / void payments)
        if (paidAmount > 0) {
          if (refundMode === 'void') {
            await deleteBookingPayments(booking.id);
          } else if (refundMethod) {
            await createPayment({
              booking_id: booking.id,
              amount: -paidAmount,
              method: refundMethod,
              paid_on: resolveEnforcedPaymentDate({
                method: refundMethod,
                bookingCheckIn: booking.check_in,
                requestedPaidOn: refundDate,
                fallbackDate: today,
              }),
              notes:
                refundMethod === 'app'
                  ? `${t('scenarios.otaRefundNote', { source: sourceName })} (${actionLabel})`
                  : `${t('scenarios.refundNotePrefix')} (${actionLabel})`,
            });
          }
        }

        const penaltyLog = `[${actionLabel} ${today} | ${t('scenarios.policyFullRefundCardTitle')} | ${t('scenarios.guestRefund')}: ${formatIDR(paidAmount)}]`;
        const existingNotes = booking.notes ? `${booking.notes}\n` : '';
        const newNotes = `${existingNotes}${penaltyLog}`.trim();

        await updateBooking(booking.id, {
          status: newStatus,
          total_amount: 0,
          notes: newNotes,
        });
      } else if (policy === 'full_penalty') {
        // CASE 2: Non-refundable (hotel retains full paid amount as cancellation fee)
        const penaltyLog = `[${actionLabel} ${today} | ${t('scenarios.policyFullPenaltyCardTitle')} | ${t('scenarios.hotelPenalty')}: ${formatIDR(paidAmount)} (غير مسترد)]`;
        const existingNotes = booking.notes ? `${booking.notes}\n` : '';
        const newNotes = `${existingNotes}${penaltyLog}`.trim();

        await updateBooking(booking.id, {
          status: newStatus,
          total_amount: paidAmount,
          notes: newNotes,
        });
      } else {
        // CASE 3: Partial refund (retain non-refundable fee + refund remainder)
        if (refundDue > 0 && refundMethod) {
          await createPayment({
            booking_id: booking.id,
            amount: -refundDue,
            method: refundMethod,
            paid_on: resolveEnforcedPaymentDate({
              method: refundMethod,
              bookingCheckIn: booking.check_in,
              requestedPaidOn: refundDate,
              fallbackDate: today,
            }),
            notes:
              refundMethod === 'app'
                ? `${t('scenarios.otaRefundNote', { source: sourceName })} (${actionLabel})`
                : `${t('scenarios.refundNotePrefix')} (${actionLabel})`,
          });
        }

        const penaltyLog = `[${actionLabel} ${today} | ${t('scenarios.hotelPenalty')}: ${formatIDR(
          penaltyAmount
        )} | ${t('scenarios.guestRefund')}: ${formatIDR(refundDue)}]`;
        const existingNotes = booking.notes ? `${booking.notes}\n` : '';
        const newNotes = `${existingNotes}${penaltyLog}`.trim();

        await updateBooking(booking.id, {
          status: newStatus,
          total_amount: penaltyAmount,
          notes: newNotes,
        });
      }

      broadcastDataChange('bookings');
      broadcastDataChange('payments');
      showToast('success', t('common.success'));
      onSuccess();
      onClose();
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  const defaultPolicy = isNoShow ? 'full_penalty' : 'full_refund';
  const defaultUnpaidPolicy = isNoShow ? 'unpaid_fee' : 'unpaid_free';
  const defaultDate = isOta && booking.check_in ? booking.check_in : todayISO();
  const isDirty =
    policy !== defaultPolicy ||
    customPenalty !== 0 ||
    refundMode !== 'void' ||
    refundMethod !== '' ||
    refundDate !== defaultDate ||
    unpaidPolicy !== defaultUnpaidPolicy ||
    unpaidFeeAmount !== totalAmount ||
    recordFeePaymentNow !== true ||
    feeMethod !== '' ||
    feePaidOn !== (booking.check_in || todayISO()) ||
    feeReference !== (booking.ota_reference || '');

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isNoShow ? t('scenarios.noShowModalTitle') : t('scenarios.cancelModalTitle')}
      maxWidth="lg"
      hasUnsavedChanges={isDirty && !isSubmitting}
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button
            variant="secondary"
            onClick={() =>
              confirmIfDirty(onClose, { isDirtyOverride: isDirty && !isSubmitting })
            }
            disabled={isSubmitting}
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant={isNoShow ? 'warning' : 'danger'}
            onClick={handleConfirm}
            loading={isSubmitting}
          >
            {isNoShow ? t('scenarios.confirmNoShowBtn') : t('scenarios.confirmCancelBtn')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm text-ink">
        {/* Booking summary bar */}
        <div className="p-3.5 bg-surface-alt rounded-2xl border border-divider flex items-center justify-between">
          <div>
            <div className="font-bold text-ink text-base">{booking.guest_name || t('common.guest')}</div>
            <div className="text-xs text-text-muted mt-0.5">
              <span className="font-mono font-semibold">{booking.code}</span> · {booking.unit_name} · {booking.nights} {t('booking.nightsCount', { count: booking.nights ?? 1 })}
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs text-text-muted">{t('booking.totalPrice')}</div>
            <div className="font-bold text-navy text-base">{formatIDR(totalAmount)}</div>
          </div>
        </div>

        {paidAmount === 0 ? (
          <div className="space-y-3">
            <div className="text-xs font-bold text-slate-700">
              {t('scenarios.cancellationPolicyTitle')}:
            </div>

            {/* UNPAID CARD 1: Free / Refundable cancellation (Rp 0) */}
            <div
              onClick={() => {
                setUnpaidPolicy('unpaid_free');
                setPenaltyError(null);
              }}
              className={`p-4 rounded-2xl border-2 cursor-pointer transition-all ${
                unpaidPolicy === 'unpaid_free'
                  ? 'border-emerald-500 bg-emerald-50/60 shadow-sm ring-2 ring-emerald-500/20'
                  : 'border-divider hover:border-emerald-300 hover:bg-surface-alt'
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="radio"
                  name="unpaidPolicy"
                  className="mt-1 w-4 h-4 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  checked={unpaidPolicy === 'unpaid_free'}
                  onChange={() => {
                    setUnpaidPolicy('unpaid_free');
                    setPenaltyError(null);
                  }}
                />
                <div className="flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="font-black text-sm text-emerald-950 flex items-center gap-1.5">
                      <span>↩️</span>
                      <span>{t('scenarios.unpaidCancelFreeTitle')}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                      {t('scenarios.unpaidCancelFreeBadge')}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-900 leading-relaxed">
                    {t('scenarios.unpaidCancelFreeDesc')}
                  </p>
                </div>
              </div>
            </div>

            {/* UNPAID CARD 2: Non-refundable cancellation with compensation / penalty fee */}
            <div
              onClick={() => setUnpaidPolicy('unpaid_fee')}
              className={`p-4 rounded-2xl border-2 cursor-pointer transition-all ${
                unpaidPolicy === 'unpaid_fee'
                  ? 'border-rose-500 bg-rose-50/60 shadow-sm ring-2 ring-rose-500/20'
                  : 'border-divider hover:border-rose-300 hover:bg-surface-alt'
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="radio"
                  name="unpaidPolicy"
                  className="mt-1 w-4 h-4 text-rose-600 focus:ring-rose-500 cursor-pointer"
                  checked={unpaidPolicy === 'unpaid_fee'}
                  onChange={() => setUnpaidPolicy('unpaid_fee')}
                />
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="font-black text-sm text-rose-950 flex items-center gap-1.5">
                      <span>🔒</span>
                      <span>{t('scenarios.unpaidCancelFeeTitle')}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                      {t('scenarios.unpaidCancelFeeBadge')}
                    </span>
                  </div>
                  <p className="text-xs text-rose-900 leading-relaxed">
                    {t('scenarios.unpaidCancelFeeDesc')}
                  </p>

                  {unpaidPolicy === 'unpaid_fee' && (
                    <div
                      className="mt-3 pt-3 border-t border-rose-200/80 space-y-3"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div>
                        <label className="block text-xs font-bold text-ink mb-1">
                          {t('scenarios.unpaidFeeAmountLabel')}:
                        </label>
                        <Input
                          type="number"
                          min={0}
                          error={Boolean(penaltyError)}
                          value={unpaidFeeAmount || ''}
                          onChange={(e) => {
                            setUnpaidFeeAmount(Number(e.target.value));
                            setPenaltyError(null);
                          }}
                          placeholder={t('scenarios.amountExamplePlaceholder')}
                        />
                        {penaltyError && (
                          <p className="text-xs text-danger font-medium mt-1">{penaltyError}</p>
                        )}
                      </div>

                      <label className="flex items-center gap-2 text-xs font-semibold text-rose-950 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={recordFeePaymentNow}
                          onChange={(e) => setRecordFeePaymentNow(e.target.checked)}
                          className="rounded text-rose-600 focus:ring-rose-500"
                        />
                        <span>{t('scenarios.recordFeePaymentNowCheckbox')}</span>
                      </label>

                      {recordFeePaymentNow && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              {t('booking.method')}
                            </label>
                            <Select
                              value={feeMethod}
                              error={Boolean(methodError)}
                              onChange={(e) => {
                                setFeeMethod(e.target.value as '' | 'cash' | 'transfer' | 'app');
                                setMethodError(null);
                              }}
                              className="text-xs py-1.5"
                            >
                              <option value="">-- {t('booking.selectPaymentMethodPlaceholder')} --</option>
                              {isOta && (
                                <option value="app">📱 {t('paymentMethod.app')} ({sourceName})</option>
                              )}
                              <option value="cash">💵 {t('paymentMethod.cash')}</option>
                              <option value="transfer">🏦 {t('paymentMethod.transfer')}</option>
                            </Select>
                            {methodError && (
                              <p className="text-[11px] text-danger font-medium mt-1">{methodError}</p>
                            )}
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              {t('scenarios.feePaymentDateLabel')}
                            </label>
                            <Input
                              type="date"
                              value={effectiveFeePaidOn}
                              disabled={isFeeDateLocked}
                              onChange={(e) => {
                                if (!isFeeDateLocked) setFeePaidOn(e.target.value);
                              }}
                              className={`text-xs font-mono ${isFeeDateLocked ? 'bg-stone/50 text-muted cursor-not-allowed' : ''}`}
                            />
                            {isFeeDateLocked && (
                              <p className="mt-1 text-[10px] font-medium text-blue-800">
                                🔒 {t('booking.otaDateLockedToCheckIn')}
                              </p>
                            )}
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              {t('scenarios.feePaymentRefLabel')}
                            </label>
                            <Input
                              type="text"
                              value={feeReference}
                              onChange={(e) => setFeeReference(e.target.value)}
                              placeholder={booking.ota_reference || booking.code || ''}
                              className="text-xs font-mono"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Financial summary for unpaid booking */}
            <div className="grid grid-cols-2 gap-3 p-3.5 bg-surface-alt rounded-2xl border border-divider">
              <div className="p-3 rounded-xl bg-surface border border-divider">
                <div className="text-[11px] text-text-muted">{t('scenarios.hotelRetainedPenalty')}</div>
                <div className="text-base font-black text-rose-700">{formatIDR(penaltyAmount)}</div>
              </div>
              <div className="p-3 rounded-xl bg-surface border border-divider">
                <div className="text-[11px] text-text-muted">{t('scenarios.guestRefundDue')}</div>
                <div className="text-base font-black text-emerald-700">{formatIDR(0)}</div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Paid badge */}
            <div className="flex items-center justify-between p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
              <span className="text-xs font-semibold text-emerald-900">
                💰 {t('scenarios.currentPaidAmount')}:
              </span>
              <span className="text-lg font-black text-emerald-800">
                {formatIDR(paidAmount)}
              </span>
            </div>

            {/* Policy Selection Cards */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-700">
                {t('scenarios.cancellationPolicyTitle')}:
              </div>

              {/* CARD 1: Refundable (full refund / void payments) */}
              <div
                onClick={() => setPolicy('full_refund')}
                className={`p-4 rounded-2xl border-2 cursor-pointer transition-all ${
                  policy === 'full_refund'
                    ? 'border-emerald-500 bg-emerald-50/60 shadow-sm ring-2 ring-emerald-500/20'
                    : 'border-divider hover:border-emerald-300 hover:bg-surface-alt'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="policy"
                    className="mt-1 w-4 h-4 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                    checked={policy === 'full_refund'}
                    onChange={() => setPolicy('full_refund')}
                  />
                  <div className="flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="font-black text-sm text-emerald-950 flex items-center gap-1.5">
                        <span>↩️</span>
                        <span>{t('scenarios.policyFullRefundCardTitle')}</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                        {t('scenarios.policyFullRefundCardBadge')}
                      </span>
                    </div>
                    <p className="text-xs text-emerald-900 leading-relaxed">
                      {t('scenarios.policyFullRefundCardDesc')}
                    </p>

                    {/* Options inside Card 1 */}
                    {policy === 'full_refund' && (
                      <div
                        className="mt-3 pt-3 border-t border-emerald-200/80 space-y-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="text-xs font-bold text-emerald-950">
                          {t('scenarios.refundSettlementMethodTitle')}
                        </div>

                        <label className="flex items-center gap-2 text-xs font-medium text-emerald-900 cursor-pointer">
                          <input
                            type="radio"
                            name="refundMode"
                            checked={refundMode === 'void'}
                            onChange={() => setRefundMode('void')}
                            className="text-emerald-600"
                          />
                          <span>
                            🗑️ <strong>{t('scenarios.voidPaymentsModeLabel')}</strong>
                          </span>
                        </label>

                        <label className="flex items-center gap-2 text-xs font-medium text-emerald-900 cursor-pointer">
                          <input
                            type="radio"
                            name="refundMode"
                            checked={refundMode === 'refund_tx'}
                            onChange={() => setRefundMode('refund_tx')}
                            className="text-emerald-600"
                          />
                          <span>
                            🧾 <strong>{t('scenarios.recordRefundModeLabel')}</strong>
                          </span>
                        </label>

                        {refundMode === 'refund_tx' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1.5 ps-6">
                            <div>
                              <label className="block text-[11px] text-slate-600 mb-1">
                                {t('booking.method')}:
                              </label>
                              <Select
                                value={refundMethod}
                                error={Boolean(methodError)}
                                onChange={(e) => {
                                  setRefundMethod(e.target.value as '' | 'cash' | 'transfer' | 'app');
                                  setMethodError(null);
                                }}
                                className="text-xs py-1"
                              >
                                <option value="">-- {t('booking.selectPaymentMethodPlaceholder')} --</option>
                                {isOta && (
                                  <option value="app">
                                    📱 {t('scenarios.otaRefundMethodLabel', { source: sourceName })}
                                  </option>
                                )}
                                <option value="cash">💵 {t('paymentMethod.cash')}</option>
                                <option value="transfer">🏦 {t('paymentMethod.transfer')}</option>
                              </Select>
                              {methodError && (
                                <p className="text-[11px] text-danger font-medium mt-1">{methodError}</p>
                              )}
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-600 mb-1">
                                {t('scenarios.refundDateLabel')}:
                              </label>
                              <Input
                                type="date"
                                value={effectiveRefundDate}
                                disabled={isRefundDateLocked}
                                onChange={(e) => {
                                  if (!isRefundDateLocked) setRefundDate(e.target.value);
                                }}
                                className={`text-xs font-mono ${isRefundDateLocked ? 'bg-stone/50 text-muted cursor-not-allowed' : ''}`}
                              />
                              {isRefundDateLocked && (
                                <p className="mt-1 text-[10px] font-medium text-blue-800">
                                  🔒 {t('booking.otaDateLockedToCheckIn')}
                                </p>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* CARD 2: Non-refundable (hotel retains full amount as cancellation fee) */}
              <div
                onClick={() => setPolicy('full_penalty')}
                className={`p-4 rounded-2xl border-2 cursor-pointer transition-all ${
                  policy === 'full_penalty'
                    ? 'border-rose-500 bg-rose-50/60 shadow-sm ring-2 ring-rose-500/20'
                    : 'border-divider hover:border-rose-300 hover:bg-surface-alt'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="policy"
                    className="mt-1 w-4 h-4 text-rose-600 focus:ring-rose-500 cursor-pointer"
                    checked={policy === 'full_penalty'}
                    onChange={() => setPolicy('full_penalty')}
                  />
                  <div className="flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="font-black text-sm text-rose-950 flex items-center gap-1.5">
                        <span>🔒</span>
                        <span>{t('scenarios.policyFullPenaltyCardTitle')}</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                        {t('scenarios.policyFullPenaltyCardBadge')}
                      </span>
                    </div>
                    <p className="text-xs text-rose-900 leading-relaxed">
                      {t('scenarios.policyFullPenaltyCardDesc')}
                    </p>
                    {policy === 'full_penalty' && (
                      <p className="text-[11px] font-semibold text-rose-800 bg-rose-100/70 border border-rose-200 rounded-lg px-2.5 py-1.5 mt-2">
                        ✓ {t('scenarios.nonRefundableReportHint')}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* CARD 3: Partial refund (non-refundable penalty + refund remainder) */}
              <div
                onClick={() => setPolicy('partial_penalty')}
                className={`p-4 rounded-2xl border-2 cursor-pointer transition-all ${
                  policy === 'partial_penalty'
                    ? 'border-amber-500 bg-amber-50/60 shadow-sm ring-2 ring-amber-500/20'
                    : 'border-divider hover:border-amber-300 hover:bg-surface-alt'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="radio"
                    name="policy"
                    className="mt-1 w-4 h-4 text-amber-600 focus:ring-amber-500 cursor-pointer"
                    checked={policy === 'partial_penalty'}
                    onChange={() => setPolicy('partial_penalty')}
                  />
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="font-black text-sm text-amber-950 flex items-center gap-1.5">
                        <span>⚖️</span>
                        <span>{t('scenarios.policyPartialPenaltyCardTitle')}</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        {t('scenarios.policyPartialPenaltyCardBadge')}
                      </span>
                    </div>
                    <p className="text-xs text-amber-900 leading-relaxed">
                      {t('scenarios.policyPartialPenaltyCardDesc')}
                    </p>

                    {policy === 'partial_penalty' && (
                      <div
                        className="pt-2 space-y-2.5 border-t border-amber-200/80"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div>
                          <label className="block text-xs font-bold text-ink mb-1">
                            {t('scenarios.penaltyAmountLabel')} (IDR):
                          </label>
                          <Input
                            type="number"
                            min={0}
                            max={paidAmount}
                            error={Boolean(penaltyError)}
                            value={customPenalty || ''}
                            onChange={(e) => {
                              setCustomPenalty(Number(e.target.value));
                              setPenaltyError(null);
                            }}
                            placeholder={t('scenarios.amountExamplePlaceholder')}
                          />
                          {penaltyError && (
                            <p className="text-xs text-danger font-medium mt-1">{penaltyError}</p>
                          )}
                        </div>

                        {refundDue > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] text-slate-600 mb-1">
                                {t('booking.method')} ({t('scenarios.guestRefund')}):
                              </label>
                              <Select
                                value={refundMethod}
                                error={Boolean(methodError)}
                                onChange={(e) => {
                                  setRefundMethod(e.target.value as '' | 'cash' | 'transfer' | 'app');
                                  setMethodError(null);
                                }}
                                className="text-xs py-1"
                              >
                                <option value="">-- {t('booking.selectPaymentMethodPlaceholder')} --</option>
                                {isOta && (
                                  <option value="app">
                                    📱 {t('scenarios.otaRefundMethodLabel', { source: sourceName })}
                                  </option>
                                )}
                                <option value="cash">💵 {t('paymentMethod.cash')}</option>
                                <option value="transfer">🏦 {t('paymentMethod.transfer')}</option>
                              </Select>
                              {methodError && (
                                <p className="text-[11px] text-danger font-medium mt-1">{methodError}</p>
                              )}
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-600 mb-1">
                                {t('scenarios.refundDateLabel')}:
                              </label>
                              <Input
                                type="date"
                                value={effectiveRefundDate}
                                disabled={isRefundDateLocked}
                                onChange={(e) => {
                                  if (!isRefundDateLocked) setRefundDate(e.target.value);
                                }}
                                className={`text-xs font-mono ${isRefundDateLocked ? 'bg-stone/50 text-muted cursor-not-allowed' : ''}`}
                              />
                              {isRefundDateLocked && (
                                <p className="mt-1 text-[10px] font-medium text-blue-800">
                                  🔒 {t('booking.otaDateLockedToCheckIn')}
                                </p>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Financial Summary */}
            <div className="grid grid-cols-2 gap-3 p-3.5 bg-surface-alt rounded-2xl border border-divider">
              <div className="p-3 rounded-xl bg-surface border border-divider">
                <div className="text-[11px] text-text-muted">{t('scenarios.hotelRetainedPenalty')}</div>
                <div className="text-base font-black text-amber-700">{formatIDR(penaltyAmount)}</div>
              </div>
              <div className="p-3 rounded-xl bg-surface border border-divider">
                <div className="text-[11px] text-text-muted">{t('scenarios.guestRefundDue')}</div>
                <div className="text-base font-black text-emerald-700">{formatIDR(refundDue)}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
