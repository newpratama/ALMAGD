import React, { useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useI18n } from '../../i18n/I18nProvider';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { MoneyInput } from '../ui/MoneyInput';
import { Spinner } from '../ui/Spinner';
import { Badge } from '../ui/Badge';
import { useToast } from '../ui/Toast';
import { useOptionalUnsavedChanges } from '../ui/UnsavedChangesProvider';
import { formatIDR } from '../../lib/money';
import { addDaysISO, formatDateHuman, nightsBetween, todayISO } from '../../lib/dates';
import { friendlyError } from '../../lib/errors';
import { broadcastDataChange } from '../../lib/broadcast';
import { setUnitHousekeepingStatus } from '../../lib/housekeeping';
import {
  resolveEnforcedBookingDueDate,
  resolveEnforcedPaymentDate,
} from '../../lib/bookingHelpers';
import {
  calculateCalendarActionPricing,
  type CalendarDragActionType,
  type CalendarPricingMode,
  type CalendarProposedAction,
} from '../../lib/calendarDragEngine';
import { fetchAvailableUnits, type Unit } from '../../api/units';
import { createBooking, updateBooking, type BookingInsert } from '../../api/bookings';
import {
  createPayment,
  deletePayment,
  fetchPayments,
  updatePayment,
} from '../../api/payments';

export interface CalendarActionConfirmModalProps {
  isOpen: boolean;
  proposal: CalendarProposedAction | null;
  onClose: () => void;
  onSuccess: () => void;
}

const ACTION_BADGE_META: Record<
  Exclude<CalendarDragActionType, 'NONE' | 'INVALID'>,
  { icon: string; variant: 'navy' | 'gold' | 'success' | 'warning'; titleKey: string }
> = {
  REASSIGN_UNIT: {
    icon: '🔄',
    variant: 'navy',
    titleKey: 'calendar.actionReassignUnit',
  },
  MOVE_STAY: {
    icon: '🚪',
    variant: 'warning',
    titleKey: 'calendar.actionMoveStay',
  },
  MODIFY_DATES: {
    icon: '📅',
    variant: 'navy',
    titleKey: 'calendar.actionModifyDates',
  },
  MODIFY_AND_ASSIGN: {
    icon: '🗓️',
    variant: 'gold',
    titleKey: 'calendar.actionModifyAndAssign',
  },
  EXTEND_STAY: {
    icon: '⏱️',
    variant: 'success',
    titleKey: 'calendar.actionExtendStay',
  },
};

export const CalendarActionConfirmModal: React.FC<CalendarActionConfirmModalProps> = ({
  isOpen,
  proposal,
  onClose,
  onSuccess,
}) => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { confirmIfDirty } = useOptionalUnsavedChanges();
  const queryClient = useQueryClient();

  const today = todayISO();

  const [effectiveCheckOut, setEffectiveCheckOut] = useState<string>('');
  const [priceMode, setPriceMode] = useState<CalendarPricingMode>('keep');
  const [customTotal, setCustomTotal] = useState<number>(0);
  const [extendRateSource, setExtendRateSource] = useState<'current' | 'unit'>('current');
  const [moveReasonPreset, setMoveReasonPreset] = useState<string>('');
  const [moveReasonCustom, setMoveReasonCustom] = useState<string>('');
  const [moveExecutionMode, setMoveExecutionMode] = useState<'split' | 'full'>('split');

  const [checkingAvailability, setCheckingAvailability] = useState<boolean>(false);
  const [isServerAvailable, setIsServerAvailable] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const isValidAction =
    proposal !== null &&
    proposal.actionType !== 'NONE' &&
    proposal.actionType !== 'INVALID';

  // For MOVE_STAY mid-stay detection
  const isMidStayMove = Boolean(
    proposal &&
      proposal.actionType === 'MOVE_STAY' &&
      today > proposal.originalCheckIn &&
      today < proposal.originalCheckOut
  );

  // Sync state whenever modal opens with a new proposal
  useEffect(() => {
    if (!isOpen || !proposal) return;
    setEffectiveCheckOut(proposal.newCheckOut);
    const pricing = calculateCalendarActionPricing(proposal);
    setPriceMode(pricing.defaultMode);
    setCustomTotal(
      pricing.defaultMode === 'recalculate' ? pricing.recalculatedTotal : pricing.currentTotal
    );
    setExtendRateSource('current');
    setMoveReasonPreset('');
    setMoveReasonCustom('');
    setMoveExecutionMode(
      proposal.actionType === 'MOVE_STAY' &&
        today > proposal.originalCheckIn &&
        today < proposal.originalCheckOut
        ? 'split'
        : 'full'
    );
  }, [isOpen, proposal, today]);

  const effectiveProposal = useMemo<CalendarProposedAction | null>(() => {
    if (!proposal) return null;
    if (proposal.actionType !== 'EXTEND_STAY') return proposal;
    const nextOut = effectiveCheckOut || proposal.newCheckOut;
    const nextNights =
      proposal.newCheckIn && nextOut && nextOut > proposal.newCheckIn
        ? nightsBetween(proposal.newCheckIn, nextOut)
        : proposal.newNights;
    return {
      ...proposal,
      newCheckOut: nextOut,
      newNights: nextNights,
    };
  }, [proposal, effectiveCheckOut]);

  const pricing = useMemo(() => {
    if (!effectiveProposal) return null;
    return calculateCalendarActionPricing(effectiveProposal);
  }, [effectiveProposal]);

  // Keep recalculated value in sync when extension nights or rate source change
  const suggestedRecalculatedTotal = useMemo(() => {
    if (!effectiveProposal || !pricing) return 0;
    if (effectiveProposal.actionType === 'EXTEND_STAY') {
      const extra =
        extendRateSource === 'unit'
          ? pricing.extraChargeAtUnitRate
          : pricing.extraChargeAtCurrentRate;
      return pricing.currentTotal + extra;
    }
    return pricing.recalculatedTotal;
  }, [effectiveProposal, pricing, extendRateSource]);

  const finalTotal = useMemo(() => {
    if (!pricing) return 0;
    if (priceMode === 'keep') return pricing.keepTotal;
    if (priceMode === 'recalculate') return suggestedRecalculatedTotal;
    return Math.max(0, Math.round(customTotal || 0));
  }, [pricing, priceMode, suggestedRecalculatedTotal, customTotal]);

  const priceDiff = pricing ? finalTotal - pricing.currentTotal : 0;
  const currentPaid = Number(proposal?.booking.paid || 0);
  const newBalance = Math.max(0, finalTotal - currentPaid);
  const checkInChanged = Boolean(
    effectiveProposal && effectiveProposal.newCheckIn !== effectiveProposal.originalCheckIn
  );

  // Authoritative server availability check via Supabase RPC
  useEffect(() => {
    if (!isOpen || !effectiveProposal || !isValidAction) return;

    const targetUnit: Unit = effectiveProposal.targetUnit;
    if (!targetUnit.active) {
      setIsServerAvailable(false);
      setCheckingAvailability(false);
      return;
    }

    let checkFrom = effectiveProposal.newCheckIn;
    let checkTo = effectiveProposal.newCheckOut;

    if (effectiveProposal.actionType === 'EXTEND_STAY') {
      checkFrom = effectiveProposal.originalCheckOut;
      checkTo = effectiveProposal.newCheckOut;
    } else if (isMidStayMove && moveExecutionMode === 'split') {
      checkFrom = today;
      checkTo = effectiveProposal.newCheckOut;
    }

    if (!checkFrom || !checkTo || checkTo <= checkFrom) {
      setIsServerAvailable(false);
      setCheckingAvailability(false);
      return;
    }

    let active = true;
    setCheckingAvailability(true);

    fetchAvailableUnits(checkFrom, checkTo, effectiveProposal.booking.id)
      .then((available) => {
        if (!active) return;
        setIsServerAvailable(available.some((u) => u.id === targetUnit.id));
      })
      .catch(() => {
        if (!active) return;
        // Fallback to local conflict state if network hiccups
        setIsServerAvailable(!effectiveProposal.conflict);
      })
      .finally(() => {
        if (active) setCheckingAvailability(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, effectiveProposal, isValidAction, isMidStayMove, moveExecutionMode, today]);

  const invalidateAll = (bookingId: string, paymentsChanged: boolean) => {
    queryClient.invalidateQueries({ queryKey: ['calendar'] });
    queryClient.invalidateQueries({ queryKey: ['calendar-arrivals-today'] });
    queryClient.invalidateQueries({ queryKey: ['calendar-departures-today'] });
    queryClient.invalidateQueries({ queryKey: ['calendar-inhouse-today'] });
    queryClient.invalidateQueries({ queryKey: ['calendar-unpaid-today'] });
    queryClient.invalidateQueries({ queryKey: ['bookings'] });
    queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
    queryClient.invalidateQueries({ queryKey: ['today'] });
    queryClient.invalidateQueries({ queryKey: ['units', 'available'] });
    queryClient.invalidateQueries({ queryKey: ['report-daily'] });
    queryClient.invalidateQueries({ queryKey: ['report-channel-collections'] });
    queryClient.invalidateQueries({ queryKey: ['report-daily-operational'] });
    queryClient.invalidateQueries({ queryKey: ['unit-revenue-performance'] });
    broadcastDataChange('bookings');
    if (paymentsChanged) {
      queryClient.invalidateQueries({ queryKey: ['payments', bookingId] });
      broadcastDataChange('payments');
    }
  };

  const handleConfirm = async () => {
    if (!effectiveProposal || !isValidAction || !pricing) return;
    if (!isServerAvailable || checkingAvailability) return;

    const { booking, sourceUnit, targetUnit, actionType } = effectiveProposal;
    const reasonParts = [moveReasonPreset, moveReasonCustom.trim()].filter(Boolean);
    const reasonSuffix = reasonParts.length > 0 ? ` — ${reasonParts.join(' / ')}` : '';
    const existingNotes = booking.notes ? `${booking.notes}\n` : '';

    setIsSubmitting(true);
    try {
      // Mid-stay Split-Stay execution for checked_in MOVE_STAY
      if (actionType === 'MOVE_STAY' && isMidStayMove && moveExecutionMode === 'split') {
        const nightsFirst = Math.max(1, nightsBetween(effectiveProposal.originalCheckIn, today));
        const rateFirst = pricing.currentTotal / Math.max(1, pricing.originalNights);
        const amountFirst = Math.min(pricing.currentTotal, Math.round(rateFirst * nightsFirst));
        const amountSecond = Math.max(0, finalTotal - amountFirst);

        const payments = await fetchPayments(booking.id);

        const newBookingPayload: BookingInsert = {
          unit_id: targetUnit.id,
          check_in: today,
          check_out: effectiveProposal.originalCheckOut,
          guest_id: booking.guest_id || null,
          source_code: booking.source_code || 'walk_in',
          ota_reference: booking.source_code !== 'walk_in' ? booking.ota_reference || null : null,
          due_date: resolveEnforcedBookingDueDate({
            sourceCode: booking.source_code || 'walk_in',
            checkIn: today,
            requestedDueDate: booking.due_date,
          }),
          status: 'checked_in',
          adults: booking.adults || 1,
          children: booking.children || 0,
          total_amount: amountSecond,
          notes: `[${t('calendar.splitContinuationNote', {
            fromUnit: sourceUnit.name,
            code: booking.code,
            date: today,
          })}${reasonSuffix}]`,
        };

        // Shorten original booking FIRST so Villa <-> Child Room upgrades/downgrades do not collide with room_occupancy (23P01)
        await updateBooking(booking.id, {
          check_out: today,
        });

        let newBooking;
        try {
          const created = await createBooking(newBookingPayload);
          newBooking = created.booking;
        } catch (createErr) {
          try {
            await updateBooking(booking.id, {
              check_out: effectiveProposal.originalCheckOut,
            });
          } catch {
            // best-effort rollback
          }
          throw createErr;
        }

        let costRemainingForFirst = amountFirst;
        for (const p of payments) {
          const pAmount = Number(p.amount || 0);
          if (pAmount <= 0) continue;

          const realPaidOn = p.paid_on || booking.check_in || today;
          const realMethod = p.method || 'cash';

          if (costRemainingForFirst >= pAmount) {
            costRemainingForFirst -= pAmount;
          } else if (costRemainingForFirst > 0) {
            const keptAmount = costRemainingForFirst;
            const transferredAmount = pAmount - keptAmount;
            costRemainingForFirst = 0;

            await updatePayment(p.id, {
              amount: keptAmount,
              notes: `${p.notes ? p.notes + ' · ' : ''}${t('calendar.splitPartialRetainedNote', {
                fromUnit: sourceUnit.name,
                amount: formatIDR(transferredAmount),
                toUnit: targetUnit.name,
              })}`,
            });

            const transferredPaidOn = resolveEnforcedPaymentDate({
              method: realMethod,
              bookingCheckIn: newBooking.check_in,
              requestedPaidOn: realPaidOn,
              fallbackDate: today,
            });
            await createPayment({
              booking_id: newBooking.id,
              paid_on: transferredPaidOn,
              amount: transferredAmount,
              method: realMethod,
              reference: booking.code,
              notes: t('calendar.splitTransferredPaymentNote', {
                fromUnit: sourceUnit.name,
                code: booking.code,
                date: transferredPaidOn,
              }),
            });
          } else {
            const transferredPaidOn = resolveEnforcedPaymentDate({
              method: realMethod,
              bookingCheckIn: newBooking.check_in,
              requestedPaidOn: realPaidOn,
              fallbackDate: today,
            });
            await createPayment({
              booking_id: newBooking.id,
              paid_on: transferredPaidOn,
              amount: pAmount,
              method: realMethod,
              reference: booking.code,
              notes: t('calendar.splitTransferredPaymentNote', {
                fromUnit: sourceUnit.name,
                code: booking.code,
                date: transferredPaidOn,
              }),
            });
            await deletePayment(p.id);
          }
        }

        const closeLog = `[${t('calendar.splitCloseNote', {
          toUnit: targetUnit.name,
          date: today,
          newCode: newBooking.code,
        })}${reasonSuffix}]`;

        await updateBooking(booking.id, {
          check_out: today,
          total_amount: amountFirst,
          status: 'checked_out',
          notes: `${existingNotes}${closeLog}`.trim(),
        });

        setUnitHousekeepingStatus(sourceUnit.id, 'dirty');
        invalidateAll(booking.id, true);
        showToast('success', t('calendar.actionSuccessToast'));
        onSuccess();
        onClose();
        return;
      }

      // Direct update path (REASSIGN_UNIT, full MOVE_STAY, MODIFY_DATES, MODIFY_AND_ASSIGN, EXTEND_STAY)
      let auditText = '';
      if (actionType === 'MOVE_STAY') {
        auditText = t('calendar.calendarActionAuditMove', {
          fromUnit: sourceUnit.name,
          toUnit: targetUnit.name,
        });
      } else if (actionType === 'REASSIGN_UNIT') {
        auditText = t('calendar.calendarActionAuditReassign', {
          fromUnit: sourceUnit.name,
          toUnit: targetUnit.name,
        });
      } else if (actionType === 'MODIFY_DATES') {
        auditText = t('calendar.calendarActionAuditDates', {
          fromDates: `${effectiveProposal.originalCheckIn} → ${effectiveProposal.originalCheckOut}`,
          toDates: `${effectiveProposal.newCheckIn} → ${effectiveProposal.newCheckOut}`,
        });
      } else if (actionType === 'MODIFY_AND_ASSIGN') {
        auditText = t('calendar.calendarActionAuditBoth', {
          fromUnit: sourceUnit.name,
          fromDates: `${effectiveProposal.originalCheckIn} → ${effectiveProposal.originalCheckOut}`,
          toUnit: targetUnit.name,
          toDates: `${effectiveProposal.newCheckIn} → ${effectiveProposal.newCheckOut}`,
        });
      } else if (actionType === 'EXTEND_STAY') {
        auditText = t('calendar.calendarActionAuditExtend', {
          newCheckOut: effectiveProposal.newCheckOut,
          nights: Math.max(1, effectiveProposal.newNights - effectiveProposal.originalNights),
        });
      }

      const finalNotes = `${existingNotes}[${auditText}${reasonSuffix}]`.trim();

      await updateBooking(booking.id, {
        unit_id: targetUnit.id,
        check_in: effectiveProposal.newCheckIn,
        check_out: effectiveProposal.newCheckOut,
        total_amount: finalTotal,
        due_date: resolveEnforcedBookingDueDate({
          sourceCode: booking.source_code,
          checkIn: effectiveProposal.newCheckIn,
          requestedDueDate: booking.due_date,
        }),
        notes: finalNotes,
      });

      if (actionType === 'MOVE_STAY') {
        setUnitHousekeepingStatus(sourceUnit.id, 'dirty');
      }

      invalidateAll(booking.id, pricing.isOta && checkInChanged);
      showToast('success', t('calendar.actionSuccessToast'));
      onSuccess();
      onClose();
    } catch (err: unknown) {
      const errObj = err as { code?: string };
      if (errObj?.code === '23P01') {
        showToast('error', t('errors.unitNotAvailable'));
        setIsServerAvailable(false);
      } else {
        showToast('error', t(friendlyError(err)));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!proposal || !effectiveProposal || !pricing) return null;

  const badgeMeta =
    proposal.actionType !== 'NONE' && proposal.actionType !== 'INVALID'
      ? ACTION_BADGE_META[proposal.actionType]
      : null;

  const extraNights = Math.max(0, effectiveProposal.newNights - effectiveProposal.originalNights);
  const hasDifferentUnitRate =
    pricing.targetUnitRate > 0 && pricing.targetUnitRate !== pricing.currentNightlyRate;

  const isCustomizedDirty = moveReasonCustom.trim().length > 0 || priceMode === 'custom';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('calendar.confirmActionTitle')}
      maxWidth="lg"
      hasUnsavedChanges={isCustomizedDirty && !isSubmitting}
      footer={
        <div className="flex items-center justify-end gap-2 w-full pb-[env(safe-area-inset-bottom)]">
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              confirmIfDirty(onClose, {
                isDirtyOverride: isCustomizedDirty && !isSubmitting,
              })
            }
            disabled={isSubmitting}
            className="min-h-10"
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleConfirm}
            loading={isSubmitting}
            disabled={!isValidAction || checkingAvailability || !isServerAvailable}
            className="min-h-10 font-bold"
          >
            {t('calendar.confirmApplyBtn')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-start text-xs">
        {/* Header Badge + Guest Summary */}
        <div className="p-3 rounded-xl bg-stone/30 border border-line flex items-start justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <div className="text-sm font-black text-navy truncate">
              {proposal.booking.guests?.full_name || t('calendar.guestFallback')}
            </div>
            <div className="text-[11px] text-muted font-mono mt-0.5">
              {proposal.booking.code} • {proposal.booking.source_code.toUpperCase()}
            </div>
          </div>
          {badgeMeta && (
            <Badge variant={badgeMeta.variant} className="text-[11px] px-2.5 py-1">
              {badgeMeta.icon} {t(badgeMeta.titleKey)}
            </Badge>
          )}
        </div>

        {/* Before -> After Diff Card */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="p-3 rounded-xl bg-stone/20 border border-line space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted">
              {t('calendar.beforeLabel')}
            </div>
            <div className="font-bold text-ink">{proposal.sourceUnit.name}</div>
            <div className="font-mono text-[11px] text-muted" dir="ltr">
              {proposal.originalCheckIn} → {proposal.originalCheckOut}
            </div>
            <div className="text-[11px] font-semibold text-muted">
              {t('booking.nightsCount', { count: proposal.originalNights })}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-navy/5 border-2 border-navy/25 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-navy">
              {t('calendar.afterLabel')}
            </div>
            <div className="font-black text-navy flex items-center gap-1.5 flex-wrap">
              <span>{effectiveProposal.targetUnit.name}</span>
              {effectiveProposal.targetUnit.id === proposal.sourceUnit.id && (
                <span className="text-[10px] font-normal text-muted">
                  ({t('calendar.sameUnitLabel')})
                </span>
              )}
            </div>
            <div className="font-mono text-[11px] font-bold text-ink" dir="ltr">
              {effectiveProposal.newCheckIn} → {effectiveProposal.newCheckOut}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-bold text-navy">
                {t('booking.nightsCount', { count: effectiveProposal.newNights })}
              </span>
              {extraNights > 0 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                  {t('calendar.nightsDeltaLabel', { count: extraNights })}
                </span>
              )}
              {effectiveProposal.newNights < proposal.originalNights && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
                  {t('calendar.nightsShortenedLabel', {
                    count: proposal.originalNights - effectiveProposal.newNights,
                  })}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Inline Extend Stay Quick Controls */}
        {effectiveProposal.actionType === 'EXTEND_STAY' && (
          <div className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-2.5">
            <div className="font-bold text-emerald-950">{t('calendar.extendDateControlsLabel')}</div>
            <div className="grid grid-cols-4 gap-1.5">
              {[1, 2, 3, 7].map((days) => {
                const candidate = addDaysISO(proposal.originalCheckOut, days);
                const isSelected = effectiveProposal.newCheckOut === candidate;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setEffectiveCheckOut(candidate)}
                    className={`py-2 px-2 rounded-lg text-xs font-bold border transition-all ${
                      isSelected
                        ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                        : 'bg-white text-ink border-line hover:border-emerald-400'
                    }`}
                  >
                    +{days} {t('calendar.nightsCountShort', { count: days }).replace(/\d+\s*/, '')}
                  </button>
                );
              })}
            </div>
            <Input
              type="date"
              min={addDaysISO(proposal.originalCheckOut, 1)}
              value={effectiveProposal.newCheckOut}
              onChange={(e) => {
                if (e.target.value) setEffectiveCheckOut(e.target.value);
              }}
            />
          </div>
        )}

        {/* Server Availability Status */}
        {checkingAvailability ? (
          <div className="p-2.5 rounded-xl bg-stone/30 border border-line flex items-center gap-2 text-muted font-medium">
            <Spinner size="sm" />
            <span>{t('calendar.serverChecking')}</span>
          </div>
        ) : isServerAvailable ? (
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold flex items-center gap-2">
            <span>✅</span>
            <span>{t('calendar.serverAvailable')}</span>
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-rose-50 border border-danger/40 text-danger font-bold flex items-center gap-2">
            <span>⚠️</span>
            <span>{t('calendar.serverConflict')}</span>
          </div>
        )}

        {/* Official Move Stay Options (for checked_in guests) */}
        {effectiveProposal.actionType === 'MOVE_STAY' && (
          <div className="space-y-3 p-3 rounded-xl bg-amber-50/50 border border-amber-200">
            <div className="space-y-2">
              <div className="font-bold text-amber-950">{t('calendar.moveReasonTitle')}</div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  t('calendar.reasonAcFault'),
                  t('calendar.reasonUpgrade'),
                  t('calendar.reasonGuestRequest'),
                ].map((label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() =>
                      setMoveReasonPreset((prev) => (prev === label ? '' : label))
                    }
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      moveReasonPreset === label
                        ? 'bg-navy text-white border-navy'
                        : 'bg-white text-ink border-line hover:border-navy/40'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Input
                type="text"
                value={moveReasonCustom}
                onChange={(e) => setMoveReasonCustom(e.target.value)}
                placeholder={t('calendar.reasonCustomPlaceholder')}
              />
            </div>

            {isMidStayMove && (
              <div className="space-y-1.5 pt-2 border-t border-amber-200/80">
                <div className="font-bold text-amber-950">{t('calendar.midStaySplitTitle')}</div>
                <label className="flex items-start gap-2 p-2.5 rounded-lg bg-white border border-line cursor-pointer">
                  <input
                    type="radio"
                    name="moveExecutionMode"
                    checked={moveExecutionMode === 'split'}
                    onChange={() => setMoveExecutionMode('split')}
                    className="mt-0.5 text-navy"
                  />
                  <span>
                    <span className="block font-bold text-navy">
                      {t('calendar.midStaySplitOption')}
                    </span>
                    <span className="block text-[11px] text-muted">
                      {t('calendar.midStaySplitDesc')}
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-lg bg-white border border-line cursor-pointer">
                  <input
                    type="radio"
                    name="moveExecutionMode"
                    checked={moveExecutionMode === 'full'}
                    onChange={() => setMoveExecutionMode('full')}
                    className="mt-0.5 text-navy"
                  />
                  <span>
                    <span className="block font-bold text-ink">
                      {t('calendar.midStayFullOption')}
                    </span>
                    <span className="block text-[11px] text-muted">
                      {t('calendar.midStayFullDesc')}
                    </span>
                  </span>
                </label>
              </div>
            )}

            <div className="text-[11px] text-amber-900 font-medium flex items-center gap-1.5">
              <span>🧹</span>
              <span>
                {t('calendar.housekeepingDirtyNotice', { unit: proposal.sourceUnit.name })}
              </span>
            </div>
          </div>
        )}

        {/* Professional Pricing Controls */}
        <div className="p-3.5 rounded-xl bg-white border border-line space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="font-bold text-navy">💰 {t('calendar.pricingSectionTitle')}</div>
            <span className="text-[11px] text-muted font-mono">
              {t('calendar.currentTotalNote', { amount: formatIDR(pricing.currentTotal) })}
            </span>
          </div>

          {pricing.isOta && (
            <div className="p-2 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-medium">
              📱 {t('calendar.otaKeepPriceHint')}
            </div>
          )}

          {pricing.isOta && checkInChanged && (
            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium">
              🗓️{' '}
              {t('calendar.otaDateSyncNotice', {
                checkIn: formatDateHuman(effectiveProposal.newCheckIn, lang),
              })}
            </div>
          )}

          {/* 3-option mode selector */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setPriceMode('keep')}
              className={`p-2.5 rounded-xl border-2 text-start transition-all ${
                priceMode === 'keep'
                  ? 'border-navy bg-navy/5 text-navy shadow-xs'
                  : 'border-line bg-white text-ink hover:border-navy/30'
              }`}
            >
              <div className="font-bold text-[11px]">{t('calendar.priceKeepCurrent')}</div>
              <div className="font-mono font-black text-xs mt-0.5">
                {formatIDR(pricing.keepTotal)}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setPriceMode('recalculate');
                setCustomTotal(suggestedRecalculatedTotal);
              }}
              className={`p-2.5 rounded-xl border-2 text-start transition-all ${
                priceMode === 'recalculate'
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-950 shadow-xs'
                  : 'border-line bg-white text-ink hover:border-emerald-300'
              }`}
            >
              <div className="font-bold text-[11px]">{t('calendar.priceAutoRecalculate')}</div>
              <div className="font-mono font-black text-xs mt-0.5 text-emerald-800">
                {formatIDR(suggestedRecalculatedTotal)}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setPriceMode('custom');
                if (!customTotal) setCustomTotal(finalTotal);
              }}
              className={`p-2.5 rounded-xl border-2 text-start transition-all ${
                priceMode === 'custom'
                  ? 'border-gold bg-gold/10 text-navy shadow-xs'
                  : 'border-line bg-white text-ink hover:border-gold/50'
              }`}
            >
              <div className="font-bold text-[11px]">{t('calendar.priceCustom')}</div>
              <div className="font-mono font-black text-xs mt-0.5">
                {priceMode === 'custom' ? formatIDR(finalTotal) : '—'}
              </div>
            </button>
          </div>

          {/* Extension rate source switcher */}
          {effectiveProposal.actionType === 'EXTEND_STAY' &&
            priceMode === 'recalculate' &&
            hasDifferentUnitRate && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setExtendRateSource('current')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                    extendRateSource === 'current'
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-stone/30 text-ink border-line hover:bg-stone/50'
                  }`}
                >
                  {t('calendar.useCurrentRateBtn', {
                    rate: formatIDR(pricing.currentNightlyRate),
                  })}
                </button>
                <button
                  type="button"
                  onClick={() => setExtendRateSource('unit')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                    extendRateSource === 'unit'
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-stone/30 text-ink border-line hover:bg-stone/50'
                  }`}
                >
                  {t('calendar.useUnitRateBtn', {
                    rate: formatIDR(pricing.targetUnitRate),
                  })}
                </button>
              </div>
            )}

          {effectiveProposal.actionType === 'EXTEND_STAY' &&
            priceMode === 'recalculate' &&
            extraNights > 0 && (
              <div className="text-[11px] text-emerald-800 font-semibold">
                {t('calendar.extraNightsChargeLabel', { nights: extraNights })}:{' '}
                <span className="font-mono font-black">
                  +{' '}
                  {formatIDR(
                    extendRateSource === 'unit'
                      ? pricing.extraChargeAtUnitRate
                      : pricing.extraChargeAtCurrentRate
                  )}
                </span>
              </div>
            )}

          {/* Custom price input */}
          {priceMode === 'custom' && (
            <MoneyInput
              value={customTotal}
              onChange={(val) => setCustomTotal(val)}
            />
          )}

          {/* Live 3-tile financial preview */}
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-line">
            <div className="p-2 rounded-lg bg-stone/25 border border-line/60">
              <div className="text-[10px] text-muted">{t('calendar.newTotalPreview')}</div>
              <div className="font-mono font-black text-navy text-xs sm:text-sm mt-0.5">
                {formatIDR(finalTotal)}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-stone/25 border border-line/60">
              <div className="text-[10px] text-muted">{t('calendar.priceDifferenceLabel')}</div>
              <div
                className={`font-mono font-black text-xs sm:text-sm mt-0.5 ${
                  priceDiff > 0
                    ? 'text-emerald-700'
                    : priceDiff < 0
                    ? 'text-amber-700'
                    : 'text-muted'
                }`}
              >
                {priceDiff > 0 ? `+ ${formatIDR(priceDiff)}` : formatIDR(priceDiff)}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-stone/25 border border-line/60">
              <div className="text-[10px] text-muted">{t('calendar.newBalancePreview')}</div>
              <div
                className={`font-mono font-black text-xs sm:text-sm mt-0.5 ${
                  newBalance > 0 ? 'text-danger' : 'text-success'
                }`}
              >
                {formatIDR(newBalance)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};
