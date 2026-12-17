import React from 'react';
import type { BookingOverview } from '../../api/bookings';
import type { Payment } from '../../api/payments';
import type { Guest } from '../../api/guests';
import { useI18n } from '../../i18n/I18nProvider';
import { formatDateHuman, todayISO } from '../../lib/dates';
import { formatIDR } from '../../lib/money';
import { formatNationalityDisplay } from '../../lib/nationalities';
import { resolveCancelledFinancialState } from '../../lib/bookingHelpers';

export interface BookingReceiptProps {
  booking: BookingOverview;
  payments: Payment[];
  guest?: Guest | null;
  sourceLabel?: string | null;
  sourceColor?: string | null;
}

function formatLocalizedNote(note: string | null | undefined, lang: string): string {
  if (!note) return '—';
  if (lang === 'ar') {
    let res = note.replace(
      /\[?Check-out awal pada (\d{4}-\d{2}-\d{2}) setelah menginap (\d+) malam dari (\d+) malam - Total akhir: (Rp [0-9.]+)\]?/g,
      '[مغادرة مبكرة في $1 بعد قضاء $2 ليلة من أصل $3 - المبلغ النهائي: $4]'
    );
    res = res.replace(/Pengembalian dana karena check-out lebih awal/g, 'استرداد مالي بسبب المغادرة المبكرة');
    res = res.replace(/Pengembalian dana tamu \(Refund\)/g, 'استرداد مالي للنزيل');
    return res;
  }
  return note;
}

export const BookingReceipt: React.FC<BookingReceiptProps> = ({
  booking,
  payments,
  guest,
  sourceLabel,
}) => {
  const { t, lang } = useI18n();

  const totalAmount = Number(booking.total_amount || 0);
  const paidAmount = Number(booking.paid || 0);
  const balance = Number(booking.balance || 0);
  const cancelFin = resolveCancelledFinancialState(booking);
  const isNonRefundableFee = cancelFin.isCancelledOrNoShow && cancelFin.isNonRefundableSettled;
  const isPaidInFull = !cancelFin.isCancelledOrNoShow && balance <= 0 && paidAmount > 0;
  const isRefundDue = cancelFin.isCancelledOrNoShow
    ? cancelFin.refundDueAmount > 0
    : balance < 0;

  const issueDate = formatDateHuman(todayISO(), lang);

  const localizedSource =
    (booking.source_code && t(`source.${booking.source_code}`)) ||
    sourceLabel ||
    booking.source_code;

  return (
    <div className="booking-receipt-print relative w-full max-w-4xl mx-auto bg-white p-6 sm:p-8 text-ink text-start font-sans border border-line rounded-xl shadow-xs print:border-none print:shadow-none print:p-0 print:m-0 overflow-hidden print:overflow-visible">
      {/* 1. Header with Brand Identity */}
      <div className="relative border-b-2 border-navy/90 pb-4 mb-5 print-avoid-break">
        <div className="flex flex-col lg:flex-row print:flex-row lg:items-center print:items-center justify-between gap-4">
          {/* Dual Brand Logos & Address (LTR aligned for logos) */}
          <div className="flex items-center gap-3.5 flex-wrap sm:flex-nowrap print:flex-nowrap" dir="ltr">
            {/* Brand Logos */}
            <div className="flex items-center gap-3 shrink-0">
              <img
                src={`${import.meta.env.BASE_URL}logo-almagd.png`}
                alt="ALMAGD"
                className="h-11 sm:h-13 w-auto object-contain shrink-0"
              />
              <span className="h-9 w-px bg-slate-200 shrink-0" aria-hidden="true" />
              <img
                src={`${import.meta.env.BASE_URL}logo-new-pratama.png`}
                alt="New Villa Pratama"
                className="h-11 w-11 sm:h-13 sm:w-13 rounded-full bg-white object-contain p-0.5 border border-gold/40 shadow-xs shrink-0"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = `${import.meta.env.BASE_URL}a_clean_isolated_logo_graphic_on_a_transparent_bac.png`;
                }}
              />
            </div>

            {/* Hotel Name & Location Info */}
            <div className="text-left">
              <h1 className="text-base sm:text-lg font-black text-navy tracking-tight leading-tight">
                NEW VILLA <span className="text-gold font-bold">PRATAMA</span>
              </h1>
              <p className="text-[11px] text-muted font-medium mt-0.5">
                Manajemen Villa &amp; Kamar
              </p>
              <p className="text-[10px] text-slate-500">
                Cisarua, Puncak, Bogor, Jawa Barat — Indonesia
              </p>
            </div>
          </div>

          {/* Voucher Title & Number */}
          <div className="text-start lg:text-end print:text-end flex flex-col items-start lg:items-end print:items-end shrink-0 pt-2 lg:pt-0 print:pt-0 border-t lg:border-t-0 print:border-t-0 border-slate-100">
            <div className="inline-flex items-center gap-1.5 bg-navy text-white text-[10px] sm:text-[10.5px] font-bold uppercase tracking-wider px-3 py-1 rounded-md shadow-xs">
              <span>🏛️</span>
              <span>{t('booking.receiptTitle')}</span>
            </div>
            <div className="mt-1 font-mono text-xl sm:text-2xl font-black text-navy tracking-wider">
              {booking.code}
            </div>
            {booking.ota_reference && (
              <div className="mt-1 text-xs font-mono font-bold text-navy bg-gold/15 border border-gold/40 px-2.5 py-0.5 rounded-md inline-block">
                {localizedSource || t('booking.receiptAppDefaultSubtitle')}: {booking.ota_reference}
              </div>
            )}
            <div className="text-[10.5px] text-muted mt-1">
              {t('booking.receiptIssueDate')}: <span className="font-semibold text-ink">{issueDate}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Guest & Reservation Information (2-Column Grid) */}
      <div className="relative grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-4 mb-6 print-avoid-break">
        {/* Guest Details */}
        <div className="p-4 rounded-xl bg-stone/25 border border-line text-xs space-y-2.5">
          <h2 className="font-bold text-navy uppercase text-[11px] tracking-wider border-b border-line pb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <span>👤</span>
              <span>{t('booking.guest')}</span>
            </span>
            {guest?.tags?.includes('vip') && (
              <span className="bg-gold/20 text-gold-text font-bold px-2 py-0.5 rounded text-[10px]">VIP</span>
            )}
          </h2>
          <div className="grid grid-cols-3 gap-1">
            <span className="text-muted">{t('guest.fullName')}:</span>
            <span className="col-span-2 font-bold text-ink">
              {booking.guest_name || t('booking.unassignedGuest')}
            </span>
          </div>
          {(booking.guest_phone || guest?.phone) && (
            <div className="grid grid-cols-3 gap-1">
              <span className="text-muted">{t('guest.phone')}:</span>
              <span className="col-span-2 font-mono text-ink">
                {booking.guest_phone || guest?.phone}
              </span>
            </div>
          )}
          {guest?.id_number && (
            <div className="grid grid-cols-3 gap-1">
              <span className="text-muted">
                {guest?.id_type === 'passport'
                  ? t('guest.passport')
                  : guest?.id_type === 'ktp'
                  ? t('guest.ktp')
                  : guest?.id_type === 'sim'
                  ? t('guest.sim')
                  : t('guest.idNumber')}
                :
              </span>
              <span className="col-span-2 font-mono text-ink font-semibold">{guest.id_number}</span>
            </div>
          )}
          {guest?.nationality && (
            <div className="grid grid-cols-3 gap-1">
              <span className="text-muted">{t('guest.nationality')}:</span>
              <span className="col-span-2 text-ink font-medium">
                {formatNationalityDisplay(guest.nationality, lang)}
              </span>
            </div>
          )}
        </div>

        {/* Reservation Details */}
        <div className="p-4 rounded-xl bg-stone/25 border border-line text-xs space-y-2.5">
          <h2 className="font-bold text-navy uppercase text-[11px] tracking-wider border-b border-line pb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <span>🏛️</span>
              <span>{t('booking.unit')} &amp; {t('nav.calendar')}</span>
            </span>
            <span className="font-mono text-xs font-bold text-navy bg-navy/10 px-2 py-0.5 rounded">
              {booking.unit_name}
            </span>
          </h2>
          <div className="grid grid-cols-3 gap-1">
            <span className="text-muted">{t('booking.checkIn')}:</span>
            <span className="col-span-2 font-semibold text-ink">
              {booking.check_in ? formatDateHuman(booking.check_in, lang) : '—'}
              <span className="text-[10px] text-muted ms-1 font-normal">({t('booking.receiptCheckInTime')})</span>
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            <span className="text-muted">{t('booking.checkOut')}:</span>
            <span className="col-span-2 font-semibold text-ink">
              {booking.check_out ? formatDateHuman(booking.check_out, lang) : '—'}
              <span className="text-[10px] text-muted ms-1 font-normal">({t('booking.receiptCheckOutTime')})</span>
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            <span className="text-muted">{t('booking.nights')}:</span>
            <span className="col-span-2 font-bold text-navy">
              {t('booking.nightsCount', { count: booking.nights || 0 })}
              <span className="text-muted font-normal ms-2 text-[11px]">
                ({lang === 'ar'
                  ? `${booking.adults} بالغ ، ${booking.children} أطفال`
                  : `${booking.adults} ${t('booking.adults')}${booking.children ? `, ${booking.children} ${t('booking.children')}` : ''}`})
              </span>
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            <span className="text-muted">{t('booking.source')}:</span>
            <span className="col-span-2 font-semibold text-ink">
              {localizedSource}
              {booking.ota_reference && (
                <span className="font-mono text-[11px] text-muted ms-1">
                  (Ref: {booking.ota_reference})
                </span>
              )}
            </span>
          </div>
          {booking.due_date && (
            <div className="grid grid-cols-3 gap-1">
              <span className="text-muted">{t('booking.dueDate')}:</span>
              <span className="col-span-2 font-semibold text-ink">
                {formatDateHuman(booking.due_date, lang)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 3. Itemized Financial Table */}
      <div className="relative mb-6 border border-line rounded-xl overflow-hidden print:overflow-visible shadow-xs">
        <table className="w-full text-xs text-start border-collapse">
          <thead>
            <tr className="bg-navy text-white">
              <th className="py-2.5 px-3 text-start font-semibold">#</th>
              <th className="py-2.5 px-3 text-start font-semibold">{t('common.details')}</th>
              <th className="py-2.5 px-3 text-start font-semibold">{t('booking.method')}</th>
              <th className="py-2.5 px-3 text-start font-semibold">{t('booking.receiptDate')}</th>
              <th className="py-2.5 px-3 text-start font-semibold">{t('booking.reference')}</th>
              <th className="py-2.5 px-3 text-end font-semibold">{t('booking.amount')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {/* Base Booking Package */}
            <tr className="bg-white">
              <td className="py-2.5 px-3 font-mono text-muted">1</td>
              <td className="py-2.5 px-3 font-semibold text-ink">
                {booking.unit_name} — {t('booking.nightsCount', { count: booking.nights || 0 })}
              </td>
              <td className="py-2.5 px-3 text-muted">{localizedSource}</td>
              <td className="py-2.5 px-3 text-muted">{booking.check_in}</td>
              <td className="py-2.5 px-3 font-mono text-muted">{booking.code}</td>
              <td className="py-2.5 px-3 text-end font-bold text-ink font-mono">
                {formatIDR(totalAmount)}
              </td>
            </tr>

            {/* Recorded Payments */}
            {payments.map((p, idx) => {
              const numAmount = Number(p.amount);
              const isRefund = numAmount < 0;

              const displayRef =
                p.reference?.trim() ||
                (p.method === 'app'
                  ? booking.ota_reference || `APP-${booking.code}`
                  : p.method === 'transfer'
                  ? `TRF-${booking.code}`
                  : p.method === 'cash'
                  ? `CSH-${booking.code}-${String(idx + 1).padStart(2, '0')}`
                  : `REF-${booking.code}-${idx + 1}`);

              const methodSubtitle =
                p.method === 'app'
                  ? (localizedSource
                      ? t('booking.receiptAppSubtitle', { source: localizedSource })
                      : t('booking.receiptAppDefaultSubtitle'))
                  : p.method === 'transfer'
                  ? t('booking.receiptTransferSubtitle')
                  : p.method === 'cash'
                  ? t('booking.receiptCashSubtitle')
                  : '';

              return (
                <tr key={p.id} className="bg-mist/30">
                  <td className="py-2.5 px-3 font-mono text-muted">{idx + 2}</td>
                  <td className="py-2.5 px-3 text-ink font-medium">
                    {isRefund ? (
                      <span className="text-danger font-bold">⚠️ {t('booking.refundToggle')}</span>
                    ) : (
                      <span className="text-navy font-bold">✓ {t('booking.addPayment')}</span>
                    )}
                    {p.notes && (
                      <span className="text-[10.5px] text-muted ms-1 block">
                        {formatLocalizedNote(p.notes, lang)}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-medium capitalize text-ink">
                    {t(`paymentMethod.${p.method}`)}
                  </td>
                  <td className="py-2.5 px-3 text-muted font-mono">{p.paid_on}</td>
                  <td className="py-2.5 px-3 font-mono">
                    <span className="font-bold text-navy text-xs block">{displayRef}</span>
                    {methodSubtitle && (
                      <span className="text-[10px] text-muted font-sans block">{methodSubtitle}</span>
                    )}
                  </td>
                  <td className={`py-2.5 px-3 text-end font-mono font-bold ${isRefund ? 'text-danger' : 'text-emerald-700'}`}>
                    {isRefund
                      ? `- ${formatIDR(Math.abs(numAmount))} (${t('booking.refund')})`
                      : `+ ${formatIDR(numAmount)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* Financial Summary Footer */}
        <div className="bg-stone/30 border-t-2 border-line p-4 flex flex-col sm:flex-row print:flex-row items-end sm:items-center print:items-center justify-between gap-4 text-xs print-avoid-break">
          <div className="flex items-center gap-2">
            <span className="font-bold text-navy">{t('common.status')}:</span>
            {isNonRefundableFee ? (
              <span className="bg-rose-700 text-white px-3 py-1 rounded-md font-bold uppercase tracking-wider text-[11px] shadow-xs">
                🔒 {t('paymentStatus.non_refundable')}
              </span>
            ) : isPaidInFull ? (
              <span className="bg-emerald-600 text-white px-3 py-1 rounded-md font-bold uppercase tracking-wider text-[11px] shadow-xs">
                ✓ {t('booking.receiptPaidInFull')}
              </span>
            ) : balance > 0 ? (
              <span className="bg-amber-600 text-white px-3 py-1 rounded-md font-bold uppercase tracking-wider text-[11px] shadow-xs">
                ⚠️ {t('booking.receiptBalanceDue')}
              </span>
            ) : isRefundDue ? (
              <span className="bg-gold-dark text-white px-3 py-1 rounded-md font-bold uppercase tracking-wider text-[11px] shadow-xs">
                ↩ {t('booking.refundDue')}
              </span>
            ) : (
              <span className="bg-navy text-white px-3 py-1 rounded-md font-bold uppercase tracking-wider text-[11px] shadow-xs">
                {t(`status.${booking.status}`)}
              </span>
            )}
          </div>

          <div className="space-y-1.5 text-end min-w-[220px]">
            <div className="flex justify-between gap-4 text-muted">
              <span>{t('booking.totalAmount')}:</span>
              <span className="font-bold text-ink font-mono">{formatIDR(totalAmount)}</span>
            </div>
            <div className="flex justify-between gap-4 text-emerald-700 font-medium">
              <span>{t('booking.paidAmount')}:</span>
              <span className="font-bold font-mono">{formatIDR(paidAmount)}</span>
            </div>
            <div className="flex justify-between gap-4 text-sm font-black pt-1.5 border-t border-line text-navy">
              <span>{t('booking.balanceAmount')}:</span>
              <span className={`font-mono ${balance > 0 ? 'text-danger' : 'text-emerald-700'}`}>
                {formatIDR(balance)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Terms and House Rules */}
      <div className="relative p-3.5 rounded-xl border border-line bg-stone/20 text-[11px] text-muted space-y-1 mb-8 print-avoid-break">
        <h3 className="font-bold text-navy uppercase text-[10px] tracking-wider flex items-center gap-1.5">
          <span>📋</span>
          <span>{t('booking.receiptTerms')}:</span>
        </h3>
        <p>1. {t('booking.receiptTerm1')}</p>
        <p>2. {t('booking.receiptTerm2')}</p>
        <p>3. {t('booking.receiptTerm3')}</p>
      </div>

      {/* 5. Signatures & Manual Stamp Section */}
      <div className="relative grid grid-cols-2 gap-8 text-center text-xs pt-4 mb-6 print-avoid-break">
        <div>
          <p className="font-semibold text-muted mb-16">{t('booking.receiptGuestSign')}</p>
          <div className="border-t border-ink/40 w-48 mx-auto pt-1 font-bold text-ink">
            {booking.guest_name || '...........................................'}
          </div>
        </div>

        {/* Staff & Manual Hotel Stamp Space */}
        <div>
          <p className="font-semibold text-muted mb-16">{t('booking.receiptStaffSign')}</p>
          <div className="border-t border-ink/40 w-48 mx-auto pt-1 font-bold text-navy">
            New Pratama
          </div>
        </div>
      </div>

      {/* 6. Official Footer */}
      <div className="relative pt-4 border-t border-line text-center text-[10px] text-muted">
        <p className="font-semibold text-navy">{t('booking.receiptFooter')}</p>
        <p className="mt-0.5">
          {t('booking.receiptOfficialFooterLine')}
        </p>
      </div>
    </div>
  );
};
