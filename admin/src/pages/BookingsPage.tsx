import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { isOperatorRole } from '../lib/staffAuth';
import {
  useBookings,
  useBookingSources,
  useExpiredPaidBookings,
  useCloseExpiredPaidBookings,
  fetchAllBookingsForExport,
} from '../api/bookings';
import type { BookingFilters } from '../api/bookings';
import { formatIDR } from '../lib/money';
import { formatDateHuman, todayISO } from '../lib/dates';
import { isOtaSource, formatLeadTime, resolveCancelledFinancialState } from '../lib/bookingHelpers';
import { friendlyError } from '../lib/errors';
import { exportBookingsToXlsx } from '../lib/exportXlsx';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Table, Thead, Tbody, Tr, Th, Td } from '../components/ui/Table';
import { Spinner } from '../components/ui/Spinner';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { StatusBadge } from '../components/booking/StatusBadge';
import { PaymentStatusBadge } from '../components/booking/PaymentStatusBadge';
import { SourceBadge } from '../components/booking/SourceBadge';
import { PrintReportHeader } from '../components/report/PrintReportHeader';
import { useToast } from '../components/ui/Toast';

export const BookingsPage: React.FC = () => {
  const { role } = useAuth();
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const canOperate = isOperatorRole(role);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [status, setStatus] = useState('all');
  const [source, setSource] = useState('all');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [isExporting, setIsExporting] = useState(false);
  const [confirmCloseExpiredOpen, setConfirmCloseExpiredOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'auto' | 'cards' | 'table'>('auto');

  const todayDate = todayISO();
  const { data: expiredPaidBookings = [] } = useExpiredPaidBookings(todayDate);
  const closeExpiredMutation = useCloseExpiredPaidBookings();

  const handleCloseExpiredConfirm = async () => {
    const ids = expiredPaidBookings
      .map((b) => b.id)
      .filter((id): id is string => Boolean(id));
    if (ids.length === 0) {
      setConfirmCloseExpiredOpen(false);
      return;
    }
    try {
      const closedCount = await closeExpiredMutation.mutateAsync(ids);
      setConfirmCloseExpiredOpen(false);
      showToast('success', t('today.closeExpiredPaidSuccess', { count: closedCount }));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const filters: BookingFilters = {
    from: fromDate || undefined,
    to: toDate || undefined,
    status: status !== 'all' ? status : undefined,
    source: source !== 'all' ? source : undefined,
    payment_status: paymentStatus !== 'all' ? paymentStatus : undefined,
    search: debouncedSearch || undefined,
    page,
    pageSize: 50,
  };

  const { data, isLoading, error } = useBookings(filters);
  const { data: sources = [] } = useBookingSources();

  const bookings = data?.bookings || [];
  const totalCount = data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / 50));

  const sourceMap = new Map<string, { label: string; color: string }>();
  for (const s of sources) {
    sourceMap.set(s.code, { label: s.label, color: s.color });
  }

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const allBookings = await fetchAllBookingsForExport(filters);
      exportBookingsToXlsx(allBookings, `almagd-bookings-${new Date().toISOString().slice(0, 10)}.xlsx`);
      showToast('success', t('common.success'));
    } catch (err) {
      console.error('Export failed:', err);
      showToast('error', t('common.error'));
    } finally {
      setIsExporting(false);
    }
  };

  const handleResetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setFromDate('');
    setToDate('');
    setStatus('all');
    setSource('all');
    setPaymentStatus('all');
    setPage(1);
  };

  return (
    <div className="space-y-6">
      {/* Official Print Header */}
      <PrintReportHeader
        title={t('nav.bookings')}
        subtitle={
          fromDate || toDate
            ? `${fromDate || '—'} ➔ ${toDate || '—'}`
            : undefined
        }
        meta={[
          {
            label: t('nav.bookings'),
            value: t('common.totalRecords', { count: totalCount }),
          },
        ]}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-navy">{t('nav.bookings')}</h1>
          <p className="text-sm text-muted mt-1">
            {t('common.totalRecords', { count: totalCount })}
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Button
            variant="secondary"
            onClick={handleExport}
            disabled={isExporting || totalCount === 0}
          >
            {isExporting ? t('common.loading') : `📥 ${t('report.exportExcel')}`}
          </Button>
          <Button
            variant="secondary"
            onClick={() => window.print()}
            disabled={totalCount === 0}
          >
            🖨️ {t('report.printPdf')}
          </Button>
          {canOperate && (
            <Button variant="primary" onClick={() => navigate('/bookings/new')}>
              + {t('booking.createTitle')}
            </Button>
          )}
        </div>
      </div>

      {/* Expired Fully-Paid Bookings Quick-Close Banner */}
      {canOperate && expiredPaidBookings.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 no-print text-start">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-amber-950">
            <span className="text-base shrink-0">⚠️</span>
            <span>
              {t('today.closeExpiredPaidBanner', { count: expiredPaidBookings.length })}
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setConfirmCloseExpiredOpen(true)}
            disabled={closeExpiredMutation.isPending}
          >
            ✅ {t('today.closeExpiredPaidBtn', { count: expiredPaidBookings.length })}
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white p-4 rounded-xl border border-line shadow-sm space-y-3 no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Search */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">
              {t('common.search')}
            </label>
            <Input
              type="search"
              placeholder={t('guest.searchPlaceholder')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          {/* Status */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">
              {t('common.status')}
            </label>
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">{t('common.all')}</option>
              <option value="confirmed">{t('status.confirmed')}</option>
              <option value="checked_in">{t('status.checked_in')}</option>
              <option value="checked_out">{t('status.checked_out')}</option>
              <option value="cancelled">{t('status.cancelled')}</option>
              <option value="no_show">{t('status.no_show')}</option>
            </Select>
          </div>

          {/* Source */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">
              {t('booking.source')}
            </label>
            <Select
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">{t('common.all')}</option>
              {sources.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.label}
                </option>
              ))}
            </Select>
          </div>

          {/* Payment Status */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">
              {t('booking.paymentsTitle')}
            </label>
            <Select
              value={paymentStatus}
              onChange={(e) => {
                setPaymentStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">{t('common.all')}</option>
              <option value="paid">{t('paymentStatus.paid')}</option>
              <option value="partial">{t('paymentStatus.partial')}</option>
              <option value="unpaid">{t('paymentStatus.unpaid')}</option>
              <option value="refund_due">{t('paymentStatus.refund_due')}</option>
            </Select>
          </div>

          {/* Check-in From */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">
              {t('booking.checkIn')}
            </label>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          {/* Check-out To */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">
              {t('booking.checkOut')}
            </label>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="inline-flex items-center bg-stone/50 p-1 rounded-xl border border-line text-xs font-bold">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`px-3 py-1 rounded-lg transition-all flex items-center gap-1 ${
                viewMode === 'cards'
                  ? 'bg-navy text-white shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <span>⊞</span>
              <span>{t('today.viewCards')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-3 py-1 rounded-lg transition-all flex items-center gap-1 ${
                viewMode === 'table' || viewMode === 'auto'
                  ? 'bg-navy text-white shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <span>☰</span>
              <span>{t('today.viewTable')}</span>
            </button>
          </div>
          <Button variant="ghost" size="sm" onClick={handleResetFilters}>
            {t('common.reset')}
          </Button>
        </div>
      </div>

      {/* Bookings Table */}
      {isLoading ? (
        <div className="py-20 flex justify-center">
          <Spinner size="lg" />
        </div>
      ) : error ? (
        <div className="p-4 rounded-xl bg-danger/10 border border-danger/20 text-danger text-sm">
          {t('common.error')}
        </div>
      ) : bookings.length === 0 ? (
        <EmptyState
          title={t('common.noData')}
          description={t('booking.unitRequired')}
          action={
            <Button variant="primary" size="sm" onClick={() => navigate('/bookings/new')}>
              + {t('booking.createTitle')}
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {/* Mobile-First Cards View (default on mobile < md, optional on desktop; never printed) */}
          <div
            className={
              viewMode === 'cards'
                ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 no-print'
                : viewMode === 'table'
                ? 'hidden'
                : 'grid grid-cols-1 gap-3 md:hidden no-print'
            }
          >
            {bookings.map((booking) => {
              const srcCode = booking.source_code || '';
              const localizedLabel =
                (srcCode && t(`source.${srcCode}`)) || sourceMap.get(srcCode)?.label || srcCode;
              const srcColor = sourceMap.get(srcCode)?.color || '#536275';
              const balance = Number(booking.balance || 0);
              const leadTime = booking.check_in
                ? formatLeadTime(booking.check_in, todayDate, lang)
                : null;

              return (
                <div
                  key={`card-${booking.id}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/bookings/${booking.id}`)}
                  onKeyDown={(e) => e.key === 'Enter' && navigate(`/bookings/${booking.id}`)}
                  className="rounded-2xl border border-line bg-white p-4 shadow-2xs hover:shadow-md transition-all space-y-3 text-start cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-black text-sm text-navy truncate">
                        {booking.unit_name || '—'}
                      </div>
                      <div className="font-bold text-sm text-ink truncate">
                        {booking.guest_name || (
                          <span className="text-danger italic text-xs">
                            {t('booking.guestRequired')}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-stone/60 text-navy border border-line/70 shrink-0">
                      {booking.code}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap text-xs bg-stone/30 rounded-xl px-3 py-2 border border-line/50">
                    <div className="font-mono text-muted flex items-center gap-1.5 flex-wrap">
                      <span>📅</span>
                      <span>{booking.check_in ? formatDateHuman(booking.check_in, lang) : '—'}</span>
                      <span>➔</span>
                      <span>{booking.check_out ? formatDateHuman(booking.check_out, lang) : '—'}</span>
                      <span className="font-sans font-semibold text-ink">
                        ({t('booking.nightsCount', { count: booking.nights ?? 1 })})
                      </span>
                    </div>
                    {leadTime && (
                      <span className="text-[11px] font-semibold text-blue-700">
                        ⏳ {leadTime}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs text-muted">
                      {t('booking.totalAmount')}:{' '}
                      <span className="font-mono font-bold text-navy">
                        {formatIDR(Number(booking.total_amount || 0))}
                      </span>
                    </div>
                    <div className="text-xs font-mono font-bold">
                      {(() => {
                        const cancelFin = resolveCancelledFinancialState(booking);
                        if (cancelFin.isCancelledOrNoShow) {
                          if (cancelFin.refundDueAmount > 0) {
                            return (
                              <span className="text-amber-600">
                                ↩ {formatIDR(cancelFin.refundDueAmount)}
                              </span>
                            );
                          }
                          if (cancelFin.isNonRefundableSettled) {
                            return (
                              <span className="text-rose-700">
                                🔒 {formatIDR(cancelFin.retainedFee)}
                              </span>
                            );
                          }
                          return <span className="text-muted">—</span>;
                        }
                        if (isOtaSource(booking.source_code) && balance > 0) {
                          return (
                            <span className="text-navy font-sans text-[11px] font-semibold">
                              📱 {t('booking.otaPrepaidBadge')}
                            </span>
                          );
                        }
                        if (balance > 0) {
                          return <span className="text-danger">⚠️ {formatIDR(balance)}</span>;
                        }
                        return <span className="text-success">✓ 0</span>;
                      })()}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-line/60">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <StatusBadge status={booking.status} />
                      <PaymentStatusBadge
                        status={booking.payment_status}
                        sourceCode={booking.source_code}
                        bookingStatus={booking.status}
                        totalAmount={booking.total_amount}
                        paidAmount={booking.paid}
                      />
                    </div>
                    <SourceBadge label={localizedLabel} color={srcColor} />
                  </div>
                </div>
              );
            })}
          </div>

          <div
            className={
              viewMode === 'cards'
                ? 'hidden print:block'
                : viewMode === 'table'
                ? ''
                : 'hidden md:block print:block'
            }
          >
          <Table className="print-table-dense">
            <Thead>
              <Tr>
                <Th>{t('booking.code')}</Th>
                <Th>{t('booking.guest')}</Th>
                <Th>{t('booking.unit')}</Th>
                <Th>{t('booking.checkIn')}</Th>
                <Th>{t('booking.checkOut')}</Th>
                <Th>{t('booking.nights')}</Th>
                <Th>{t('booking.source')}</Th>
                <Th>{t('booking.totalAmount')}</Th>
                <Th>{t('booking.balanceAmount')}</Th>
                <Th>{t('common.status')}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {bookings.map((booking) => {
                const srcCode = booking.source_code || '';
                const localizedLabel = (srcCode && t(`source.${srcCode}`)) || sourceMap.get(srcCode)?.label || srcCode;
                const srcInfo = {
                  label: localizedLabel,
                  color: sourceMap.get(srcCode)?.color || '#536275',
                };

                return (
                  <Tr
                    key={booking.id}
                    onClick={() => navigate(`/bookings/${booking.id}`)}
                    className="cursor-pointer hover:bg-mist/80"
                  >
                    <Td className="font-mono text-xs font-bold text-navy print-nowrap">
                      {booking.code}
                    </Td>
                    <Td className="font-semibold text-ink">
                      {booking.guest_name || (
                        <span className="text-danger italic text-xs">
                          {t('booking.guestRequired')}
                        </span>
                      )}
                    </Td>
                    <Td className="text-xs font-medium">
                      {booking.unit_name}
                    </Td>
                    <Td className="text-xs text-muted whitespace-nowrap font-mono">
                      {booking.check_in ? (
                        <div className="flex flex-col">
                          <span>{formatDateHuman(booking.check_in, lang)}</span>
                          {formatLeadTime(booking.check_in, todayISO(), lang) && (
                            <span className="text-[10px] text-blue-700 font-semibold font-sans mt-0.5">
                              ⏳ {formatLeadTime(booking.check_in, todayISO(), lang)}
                            </span>
                          )}
                        </div>
                      ) : '—'}
                    </Td>
                    <Td className="text-xs text-muted whitespace-nowrap font-mono">
                      {booking.check_out ? formatDateHuman(booking.check_out, lang) : '—'}
                    </Td>
                    <Td className="text-xs">
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-stone text-ink font-semibold">
                        {booking.nights}
                      </span>
                    </Td>
                    <Td>
                      <SourceBadge label={srcInfo.label} color={srcInfo.color} />
                    </Td>
                    <Td className="text-xs font-bold text-ink print-nowrap">
                      {formatIDR(Number(booking.total_amount || 0))}
                    </Td>
                    <Td className="text-xs font-semibold whitespace-nowrap">
                      {(() => {
                        const cancelFin = resolveCancelledFinancialState(booking);
                        if (cancelFin.isCancelledOrNoShow) {
                          if (cancelFin.refundDueAmount > 0) {
                            return (
                              <span className="text-amber-600 font-medium" title={t('booking.refundDue')}>
                                ↩ {formatIDR(cancelFin.refundDueAmount)}
                              </span>
                            );
                          }
                          if (cancelFin.isNonRefundableSettled) {
                            return (
                              <span className="text-rose-700 font-medium" title={t('paymentStatus.non_refundable')}>
                                🔒 {formatIDR(cancelFin.retainedFee)}
                              </span>
                            );
                          }
                          if (cancelFin.feeBalanceDue > 0) {
                            return (
                              <span className="text-danger">
                                {formatIDR(cancelFin.feeBalanceDue)}
                              </span>
                            );
                          }
                          return <span className="text-muted font-normal">—</span>;
                        }
                        if (isOtaSource(booking.source_code) && Number(booking.balance || 0) > 0) {
                          return (
                            <span className="text-navy font-semibold text-[11px]" title={t('booking.otaPayoutNote')}>
                              📱 {t('booking.otaPrepaidBadge')}
                            </span>
                          );
                        }
                        if (Number(booking.balance || 0) > 0) {
                          return (
                            <span className="text-danger">
                              {formatIDR(Number(booking.balance || 0))}
                            </span>
                          );
                        }
                        return <span className="text-success">0</span>;
                      })()}
                    </Td>
                    <Td>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <StatusBadge status={booking.status} />
                        <PaymentStatusBadge
                          status={booking.payment_status}
                          sourceCode={booking.source_code}
                          bookingStatus={booking.status}
                          totalAmount={booking.total_amount}
                          paidAmount={booking.paid}
                        />
                      </div>
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between p-4 bg-white rounded-xl border border-line no-print">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
              >
                ◀ {t('common.prev')}
              </Button>
              <span className="text-xs text-muted font-medium">
                {page} / {totalPages}
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
              >
                {t('common.next')} ▶
              </Button>
            </div>
          )}
        </div>
      )}
      {/* Confirm Close Expired Paid Bookings */}
      <ConfirmDialog
        isOpen={confirmCloseExpiredOpen}
        title={t('today.closeExpiredPaidConfirmTitle')}
        message={t('today.closeExpiredPaidConfirmMsg', { count: expiredPaidBookings.length })}
        confirmLabel={t('today.closeExpiredPaidBtn', { count: expiredPaidBookings.length })}
        variant="primary"
        loading={closeExpiredMutation.isPending}
        onConfirm={handleCloseExpiredConfirm}
        onClose={() => setConfirmCloseExpiredOpen(false)}
      />
    </div>
  );
};
