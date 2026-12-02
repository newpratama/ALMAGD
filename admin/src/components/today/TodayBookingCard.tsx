import React from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import type { BookingOverview } from '../../api/bookings';
import type { TodayPaymentItem } from '../../pages/TodayPage';
import { formatDateHuman } from '../../lib/dates';
import { formatIDR } from '../../lib/money';
import { formatLeadTime, isOtaSource } from '../../lib/bookingHelpers';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { StatusBadge } from '../booking/StatusBadge';
import { HousekeepingBadge } from '../housekeeping/HousekeepingBadge';

export type TodayCardMode = 'arrival' | 'departure' | 'occupied' | 'overdue' | 'unpaid';

export interface TodayBookingCardProps {
  booking: BookingOverview;
  mode: TodayCardMode;
  selectedDate: string;
  isUpdating?: boolean;
  onOpenBooking: (id: string) => void;
  onPayBalance?: (id: string) => void;
  onCheckIn?: (b: BookingOverview) => void;
  onCheckOut?: (b: BookingOverview) => void;
}

export const TodayBookingCard: React.FC<TodayBookingCardProps> = ({
  booking: b,
  mode,
  selectedDate,
  isUpdating = false,
  onOpenBooking,
  onPayBalance,
  onCheckIn,
  onCheckOut,
}) => {
  const { t, lang } = useI18n();
  const balance = Number(b.balance || 0);
  const totalAmount = Number(b.total_amount || 0);
  const isOta = isOtaSource(b.source_code);
  const isVilla = b.unit_kind === 'villa';
  const isChildRoom = b.unit_kind === 'room' && (b.unit_name || '').includes(' - ');
  const isOverdueCheckOut = Boolean(b.check_out && b.check_out < selectedDate);
  const leadTime = b.check_in ? formatLeadTime(b.check_in, selectedDate, lang) : null;

  const accentBorder =
    mode === 'overdue'
      ? 'border-amber-300 bg-amber-50/40'
      : mode === 'unpaid'
      ? 'border-rose-200 bg-rose-50/25'
      : mode === 'arrival'
      ? 'border-blue-200/80 bg-white'
      : mode === 'departure'
      ? 'border-gold/50 bg-white'
      : 'border-line bg-white';

  return (
    <div
      className={`rounded-2xl border p-4 shadow-2xs hover:shadow-md transition-all flex flex-col justify-between gap-3 text-start ${accentBorder}`}
    >
      {/* Top Row: Unit + Code */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-black text-sm text-navy truncate">
              {b.unit_name || '—'}
            </span>
            {mode === 'occupied' && (
              <Badge
                variant={isVilla ? 'gold' : isChildRoom ? 'info' : 'navy'}
                className="text-[10px]"
              >
                {isVilla
                  ? t('today.wholeVillaBadge')
                  : isChildRoom
                  ? t('today.roomInVillaBadge')
                  : t('today.independentRoomBadge')}
              </Badge>
            )}
            {(mode === 'arrival' || mode === 'departure') && b.unit_id && (
              <HousekeepingBadge unitId={b.unit_id} size="sm" />
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-sm text-ink truncate">
              {b.guest_name || '—'}
            </span>
            {b.guest_phone && (
              <a
                href={`tel:${b.guest_phone}`}
                onClick={(e) => e.stopPropagation()}
                className="text-[11px] font-mono text-muted hover:text-navy transition-colors"
              >
                📞 {b.guest_phone}
              </a>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => b.id && onOpenBooking(b.id)}
          className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-stone/60 hover:bg-navy hover:text-white text-navy border border-line/80 transition-colors shrink-0"
        >
          {b.code}
        </button>
      </div>

      {/* Middle Row: Stay Dates & Status */}
      <div className="flex items-center justify-between gap-2 flex-wrap text-xs bg-stone/30 rounded-xl px-3 py-2 border border-line/50">
        <div className="flex items-center gap-1.5 flex-wrap text-muted font-mono">
          <span>📅</span>
          <span>{b.check_in ? formatDateHuman(b.check_in, lang) : '—'}</span>
          <span>➔</span>
          <span className={mode === 'overdue' && isOverdueCheckOut ? 'text-danger font-bold' : ''}>
            {b.check_out ? formatDateHuman(b.check_out, lang) : '—'}
          </span>
          <span className="font-sans font-semibold text-ink">
            ({t('booking.nightsCount', { count: b.nights ?? 1 })})
          </span>
        </div>

        {mode === 'overdue' ? (
          <Badge variant="danger">
            {isOverdueCheckOut ? t('today.overdueCheckOut') : t('today.overdueCheckIn')}
          </Badge>
        ) : (
          <StatusBadge status={b.status} />
        )}
      </div>

      {leadTime && mode === 'occupied' && (
        <div className="text-[11px] text-blue-700 font-semibold -mt-1">
          ⏳ {leadTime}
        </div>
      )}

      {/* Financial Row */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-xs text-muted">
          {t('booking.totalPrice')}:{' '}
          <span className="font-mono font-bold text-navy">{formatIDR(totalAmount)}</span>
        </div>

        <div>
          {isOta && balance > 0 ? (
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 text-navy border border-blue-200"
              title={t('booking.otaPayoutNote')}
            >
              📱 {t('paymentStatus.otaPrepaid')}
            </span>
          ) : balance > 0 ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-mono font-bold bg-rose-50 text-rose-700 border border-rose-200">
              ⚠️ {formatIDR(balance)}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              ✓ {t('paymentStatus.paid')}
            </span>
          )}
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div className="flex items-center gap-2 pt-2 border-t border-line/60 flex-wrap">
        {mode === 'arrival' && b.status === 'confirmed' && onCheckIn && (
          <Button
            variant="primary"
            size="sm"
            onClick={() => onCheckIn(b)}
            disabled={isUpdating}
            className="flex-1 text-xs font-bold"
          >
            ✅ {t('today.checkInAction')}
          </Button>
        )}

        {(mode === 'departure' || mode === 'occupied') &&
          (b.status === 'checked_in' || b.status === 'confirmed') &&
          onCheckOut && (
            <Button
              variant={mode === 'departure' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() =>
                b.status === 'confirmed' && mode === 'occupied' && onCheckIn
                  ? onCheckIn(b)
                  : onCheckOut(b)
              }
              disabled={isUpdating}
              className="flex-1 text-xs font-bold"
            >
              {b.status === 'confirmed' && mode === 'occupied' && onCheckIn
                ? `✅ ${t('today.checkInAction')}`
                : `🚪 ${t('today.checkOutAction')}`}
            </Button>
          )}

        {mode === 'overdue' && (
          <Button
            variant={b.status === 'confirmed' && !isOverdueCheckOut ? 'primary' : 'secondary'}
            size="sm"
            onClick={() =>
              b.status === 'confirmed' && !isOverdueCheckOut
                ? onCheckIn?.(b)
                : onCheckOut?.(b)
            }
            disabled={isUpdating}
            className="flex-1 text-xs font-bold"
          >
            {b.status === 'confirmed' && !isOverdueCheckOut
              ? `✅ ${t('today.checkInAction')}`
              : `🚪 ${t('today.checkOutAction')}`}
          </Button>
        )}

        {balance > 0 && onPayBalance && b.id ? (
          <button
            type="button"
            onClick={() => onPayBalance(b.id!)}
            className="inline-flex items-center justify-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs transition-all flex-1"
          >
            <span>💳</span>
            <span>{t('today.payBalance')}</span>
          </button>
        ) : (
          b.id && (
            <button
              type="button"
              onClick={() => onOpenBooking(b.id!)}
              className="inline-flex items-center justify-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-stone/50 hover:bg-stone/80 text-ink font-semibold border border-line/70 transition-all"
            >
              <span>{t('common.details')}</span>
            </button>
          )
        )}
      </div>
    </div>
  );
};

export interface TodayPaymentCardProps {
  payment: TodayPaymentItem;
  onOpenBooking: (id: string) => void;
}

export const TodayPaymentCard: React.FC<TodayPaymentCardProps> = ({
  payment: p,
  onOpenBooking,
}) => {
  const { t } = useI18n();
  const numAmount = Number(p.amount || 0);
  const isRefund = numAmount < 0;
  const b = p.booking;
  const methodStyle =
    p.method === 'cash'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : p.method === 'transfer'
      ? 'bg-blue-50 text-blue-800 border-blue-200'
      : p.method === 'app'
      ? 'bg-purple-50 text-purple-800 border-purple-200'
      : 'bg-stone/50 text-ink border-line';
  const methodIcon =
    p.method === 'cash' ? '💵' : p.method === 'transfer' ? '🏦' : p.method === 'app' ? '📱' : '💳';

  return (
    <div className="rounded-2xl border border-line bg-white p-4 shadow-2xs hover:shadow-md transition-all flex flex-col justify-between gap-3 text-start">
      <div className="flex items-start justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold border ${methodStyle}`}
        >
          <span>{methodIcon}</span>
          <span>{t(`paymentMethod.${p.method}`)}</span>
        </span>

        <span
          className={`font-mono text-base font-black ${
            isRefund ? 'text-danger' : 'text-emerald-700'
          }`}
        >
          {isRefund ? `-${formatIDR(Math.abs(numAmount))}` : `+${formatIDR(numAmount)}`}
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-sm text-ink truncate">
            {b?.guest?.full_name || '—'}
          </span>
          {b?.id && (
            <button
              type="button"
              onClick={() => onOpenBooking(b.id)}
              className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-stone/60 hover:bg-navy hover:text-white text-navy border border-line/70 transition-colors shrink-0"
            >
              {b.code}
            </button>
          )}
        </div>
        <div className="text-xs text-muted flex items-center justify-between gap-2 flex-wrap">
          <span className="font-semibold text-navy">{b?.unit?.name || '—'}</span>
          {p.reference && <span className="font-mono text-[11px]">#{p.reference}</span>}
        </div>
      </div>

      {p.notes && (
        <p className="text-[11px] text-muted bg-stone/30 rounded-lg px-2.5 py-1.5 border border-line/50 line-clamp-2">
          {p.notes}
        </p>
      )}
    </div>
  );
};
