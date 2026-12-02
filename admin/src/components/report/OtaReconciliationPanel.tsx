import React, { useState, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { Upload, FileSpreadsheet, RotateCcw, Download, Printer } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider';
import { supabase } from '../../lib/supabase';
import { addDaysISO } from '../../lib/dates';
import { formatIDR, formatIDRWithCommas } from '../../lib/money';
import { chunkIds } from '../../lib/operationalReport';
import {
  parseOtaStatementArrayBuffer,
  reconcileOtaStatement,
  type DbBookingForReconciliation,
  type OtaChannelCode,
  type ParsedStatementResult,
  type ReconciliationRow,
  type ReconciliationRowStatus,
  type ReconciliationSummary,
} from '../../lib/otaReconciliation';
import { Card } from '../ui/Card';
import { StatCard } from '../ui/StatCard';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import { Badge } from '../ui/Badge';
import { Spinner } from '../ui/Spinner';
import { Table, Thead, Tbody, Tr, Th, Td } from '../ui/Table';
import { useToast } from '../ui/Toast';

type FilterMode = 'all' | 'matched' | 'mismatch' | 'missing_in_db' | 'duplicate_in_db' | 'extra_in_db';

const CHANNEL_LABELS: Record<OtaChannelCode, string> = {
  tiket: 'Tiket.com',
  booking: 'Booking.com',
  agoda: 'Agoda',
};

async function fetchDbBookingsForReconciliation(
  channel: OtaChannelCode,
  minCheckIn: string,
  maxCheckIn: string
): Promise<DbBookingForReconciliation[]> {
  if (!supabase) throw new Error('Supabase not configured');

  // Include ±2 day buffer so date-shifted bookings near boundaries still match
  const queryFrom = addDaysISO(minCheckIn, -2);
  const queryTo = addDaysISO(maxCheckIn, 2);

  const { data: bookingRows, error: bErr } = await supabase
    .from('booking_overview')
    .select(
      'id, code, guest_name, unit_name, check_in, check_out, source_code, ota_reference, total_amount, paid, status'
    )
    .eq('source_code', channel)
    .neq('status', 'cancelled')
    .gte('check_in', queryFrom)
    .lte('check_in', queryTo)
    .order('check_in', { ascending: true })
    .limit(1000);

  if (bErr) throw bErr;
  const rows = bookingRows || [];
  if (rows.length === 0) return [];

  const bookingIds = rows.map((r) => r.id).filter((id): id is string => Boolean(id));
  const batches = chunkIds(bookingIds, 100);
  const paymentBatchResults = await Promise.all(
    batches.map((batch) =>
      supabase!
        .from('payments')
        .select('booking_id, amount, method')
        .in('booking_id', batch)
    )
  );

  const appPaidMap = new Map<string, number>();
  const allPaidMap = new Map<string, number>();
  for (const res of paymentBatchResults) {
    if (res.error) throw res.error;
    for (const p of res.data || []) {
      const amt = Number(p.amount || 0);
      allPaidMap.set(p.booking_id, (allPaidMap.get(p.booking_id) || 0) + amt);
      if (p.method === 'app') {
        appPaidMap.set(p.booking_id, (appPaidMap.get(p.booking_id) || 0) + amt);
      }
    }
  }

  return rows
    .filter((r): r is typeof r & { id: string } => Boolean(r.id))
    .map((r) => ({
      id: r.id,
      code: r.code || '—',
      guestName: r.guest_name,
      unitName: r.unit_name,
      checkIn: r.check_in || '',
      checkOut: r.check_out || '',
      sourceCode: r.source_code || channel,
      otaReference: r.ota_reference,
      totalAmount: Number(r.total_amount || 0),
      appPaidAmount: Math.round(appPaidMap.get(r.id) || 0),
      allPaidAmount: Math.round(allPaidMap.get(r.id) || Number(r.paid || 0)),
      status: r.status || 'confirmed',
    }));
}

export const OtaReconciliationPanel: React.FC = () => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [channelSelection, setChannelSelection] = useState<'auto' | OtaChannelCode>('auto');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [parsed, setParsed] = useState<ParsedStatementResult | null>(null);
  const [summary, setSummary] = useState<ReconciliationSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<FilterMode>('all');

  const runReconciliation = async (
    buffer: ArrayBuffer,
    name: string,
    override: 'auto' | OtaChannelCode
  ) => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const parsedResult = parseOtaStatementArrayBuffer(
        buffer,
        name,
        override === 'auto' ? undefined : override
      );
      setParsed(parsedResult);

      if (parsedResult.items.length === 0 || !parsedResult.minCheckIn || !parsedResult.maxCheckIn) {
        setSummary(null);
        setErrorMsg(t('report.reconcileEmptyFileError'));
        return;
      }

      const dbBookings = await fetchDbBookingsForReconciliation(
        parsedResult.channel,
        parsedResult.minCheckIn,
        parsedResult.maxCheckIn
      );

      const rec = reconcileOtaStatement(parsedResult.channel, parsedResult.items, dbBookings, {
        checkInWindow: {
          from: parsedResult.minCheckIn,
          to: parsedResult.maxCheckIn,
        },
      });
      setSummary(rec);
      setStatusFilter('all');
    } catch (err) {
      console.error('OTA reconciliation failed:', err);
      setErrorMsg(err instanceof Error ? err.message : t('common.error'));
      showToast('error', t('common.error'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleFile = async (file: File) => {
    const buffer = await file.arrayBuffer();
    setFileName(file.name);
    setFileBuffer(buffer);
    await runReconciliation(buffer, file.name, channelSelection);
  };

  const handleChannelChange = async (next: 'auto' | OtaChannelCode) => {
    setChannelSelection(next);
    if (fileBuffer && fileName) {
      await runReconciliation(fileBuffer, fileName, next);
    }
  };

  const handleClear = () => {
    setFileName(null);
    setFileBuffer(null);
    setParsed(null);
    setSummary(null);
    setErrorMsg(null);
    setStatusFilter('all');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const mismatchTotalCount = useMemo(() => {
    if (!summary) return 0;
    return summary.rows.filter(
      (r) =>
        r.status === 'price_mismatch' ||
        r.status === 'date_mismatch' ||
        r.status === 'price_and_date_mismatch'
    ).length;
  }, [summary]);

  const filteredRows = useMemo(() => {
    if (!summary) return [];
    if (statusFilter === 'all') return summary.rows;
    if (statusFilter === 'mismatch') {
      return summary.rows.filter(
        (r) =>
          r.status === 'price_mismatch' ||
          r.status === 'date_mismatch' ||
          r.status === 'price_and_date_mismatch'
      );
    }
    return summary.rows.filter((r) => r.status === statusFilter);
  }, [summary, statusFilter]);

  const matchRatePercent = useMemo(() => {
    if (!summary || summary.statementCount === 0) return 0;
    return Math.round((summary.matchedCount / summary.statementCount) * 100);
  }, [summary]);

  const getStatusLabel = (status: ReconciliationRowStatus): string => {
    switch (status) {
      case 'matched':
        return t('report.reconcileStatusMatched');
      case 'price_mismatch':
        return t('report.reconcileStatusPriceMismatch');
      case 'date_mismatch':
        return t('report.reconcileStatusDateMismatch');
      case 'price_and_date_mismatch':
        return t('report.reconcileStatusPriceDateMismatch');
      case 'missing_in_db':
        return t('report.reconcileStatusMissing');
      case 'duplicate_in_db':
        return t('report.reconcileStatusDuplicate');
      case 'extra_in_db':
        return t('report.reconcileStatusExtra');
    }
  };

  const getStatusBadgeVariant = (
    status: ReconciliationRowStatus
  ): 'success' | 'warning' | 'danger' | 'info' | 'default' => {
    switch (status) {
      case 'matched':
        return 'success';
      case 'price_mismatch':
      case 'date_mismatch':
      case 'price_and_date_mismatch':
        return 'warning';
      case 'missing_in_db':
      case 'duplicate_in_db':
        return 'danger';
      case 'extra_in_db':
        return 'info';
    }
  };

  const handleExportExcel = () => {
    if (!summary || !parsed) return;
    const isAr = lang === 'ar';
    const exportRows = summary.rows.map((r: ReconciliationRow) => ({
      [t('report.reconcileColStatus')]: getStatusLabel(r.status),
      [t('report.reconcileColRef')]: r.reference,
      [t('report.reconcileColBooking')]:
        r.dbBookings.length > 0 ? r.dbBookings.map((b) => b.code).join(', ') : '—',
      [t('report.reconcileColGuestUnit')]:
        r.dbBookings.length > 0
          ? r.dbBookings
              .map((b) => `${b.guestName || '—'} (${b.unitName || '—'})`)
              .join(' / ')
          : r.statementItem?.guestName || r.statementItem?.roomPlan || '—',
      [t('report.reconcileStatementDateLabel')]: r.statementCheckIn || '—',
      [t('report.reconcileDbDateLabel')]: r.dbCheckIn || '—',
      [t('report.reconcileColStatementAmt')]: r.statementAmount,
      [t('report.reconcileColDbAmt')]: r.dbAmount,
      [t('report.reconcileColDiff')]: r.diff,
    }));

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, isAr ? 'تقرير المطابقة' : 'Rekonsiliasi OTA');
    const outName = isAr
      ? `مطابقة_${CHANNEL_LABELS[summary.channel]}_${parsed.minCheckIn || ''}.xlsx`
      : `reconcile-${summary.channel}-${parsed.minCheckIn || 'report'}.xlsx`;
    XLSX.writeFile(wb, outName);
  };

  return (
    <div className="space-y-5 text-start">
      {/* Upload & Controls Card */}
      <Card className="no-print">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-bold text-navy flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-gold shrink-0" />
              <span>{t('report.reconcileTitle')}</span>
            </h2>
            <p className="text-xs text-muted mt-1 leading-relaxed max-w-2xl">
              {t('report.reconcileSubtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <div className="w-48">
              <Select
                value={channelSelection}
                onChange={(e) =>
                  handleChannelChange(e.target.value as 'auto' | OtaChannelCode)
                }
                aria-label={t('report.reconcileChannelLabel')}
              >
                <option value="auto">{t('report.reconcileChannelAuto')}</option>
                <option value="tiket">Tiket.com</option>
                <option value="booking">Booking.com</option>
                <option value="agoda">Agoda</option>
              </Select>
            </div>
            {fileName && (
              <Button variant="secondary" size="sm" onClick={handleClear}>
                <RotateCcw className="w-3.5 h-3.5 me-1.5" />
                {t('report.reconcileClearFile')}
              </Button>
            )}
          </div>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) {
              void handleFile(dropped);
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${
            isDragging
              ? 'border-navy bg-navy/5'
              : fileName
              ? 'border-emerald-300 bg-emerald-50/40 hover:bg-emerald-50/70'
              : 'border-line bg-stone/20 hover:border-navy/50 hover:bg-stone/40'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              if (selected) {
                void handleFile(selected);
              }
            }}
          />
          <div className="flex flex-col items-center gap-2">
            <Upload className="w-7 h-7 text-navy/70" />
            <p className="text-sm font-bold text-navy">
              {fileName ? `📄 ${fileName}` : t('report.reconcileDropPrompt')}
            </p>
            <p className="text-xs text-muted">{t('report.reconcileDropFormats')}</p>
            {!fileName && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="mt-1"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
              >
                {t('report.reconcileChooseFile')}
              </Button>
            )}
          </div>
        </div>

        {parsed && parsed.items.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-full bg-navy/10 text-navy font-bold">
              {t('report.reconcileDetectedBadge', {
                channel: CHANNEL_LABELS[parsed.channel],
              })}
            </span>
            {parsed.minCheckIn && parsed.maxCheckIn && (
              <span className="px-2.5 py-1 rounded-full bg-stone/60 text-ink font-mono font-semibold">
                {t('report.reconcileWindowBadge', {
                  from: parsed.minCheckIn,
                  to: parsed.maxCheckIn,
                })}
              </span>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 p-3 rounded-lg bg-danger/10 border border-danger/30 text-xs font-semibold text-danger">
            ⚠️ {errorMsg}
          </div>
        )}
      </Card>

      {/* Loading */}
      {isLoading && (
        <div className="flex justify-center py-12">
          <Spinner size="lg" />
        </div>
      )}

      {/* Results */}
      {!isLoading && summary && (
        <div className="space-y-5">
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              title={t('report.reconcileStatementTotal')}
              value={formatIDR(summary.statementTotal)}
              subtitle={t('report.reconcileRoomsInfo', {
                rows: summary.statementCount,
                rooms: summary.statementRooms,
              })}
              variant="default"
            />
            <StatCard
              title={t('report.reconcileDbTotal')}
              value={formatIDR(summary.dbTotal)}
              subtitle={t('report.reconcileBookingsInfo', {
                count: summary.dbCount,
              })}
              variant="default"
            />
            <StatCard
              title={t('report.reconcileNetDiff')}
              value={
                summary.netDifference === 0
                  ? 'Rp 0'
                  : `${summary.netDifference > 0 ? '+' : ''}${formatIDR(summary.netDifference)}`
              }
              subtitle={
                summary.netDifference === 0
                  ? t('report.reconcileExactZero')
                  : CHANNEL_LABELS[summary.channel]
              }
              variant={summary.netDifference === 0 ? 'success' : 'danger'}
            />
            <StatCard
              title={t('report.reconcileMatchRate')}
              value={`${matchRatePercent}%`}
              subtitle={`${summary.matchedCount} / ${summary.statementCount}`}
              variant={matchRatePercent === 100 && summary.netDifference === 0 ? 'success' : 'gold'}
            />
          </div>

          {/* Filter Bar + Actions */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 no-print">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: t('report.reconcileFilterAll', { count: summary.rows.length }) },
                    { id: 'matched', label: t('report.reconcileFilterMatched', { count: summary.matchedCount }) },
                    { id: 'mismatch', label: t('report.reconcileFilterMismatch', { count: mismatchTotalCount }) },
                    { id: 'missing_in_db', label: t('report.reconcileFilterMissing', { count: summary.missingInDbCount }) },
                    { id: 'duplicate_in_db', label: t('report.reconcileFilterDuplicate', { count: summary.duplicateInDbCount }) },
                    { id: 'extra_in_db', label: t('report.reconcileFilterExtra', { count: summary.extraInDbCount }) },
                  ] as Array<{ id: FilterMode; label: string }>
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setStatusFilter(pill.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors border ${
                      statusFilter === pill.id
                        ? 'bg-navy text-white border-navy shadow-xs'
                        : 'bg-stone/40 text-ink border-line hover:bg-stone/70'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={handleExportExcel}>
                  <Download className="w-3.5 h-3.5 me-1.5" />
                  {t('report.reconcileExportExcel')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5 me-1.5" />
                  {t('report.printPdf')}
                </Button>
              </div>
            </div>

            {filteredRows.length === 0 ? (
              <p className="text-center text-sm text-muted py-8">
                {t('report.reconcileNoRowsInFilter')}
              </p>
            ) : (
              <Table>
                <Thead>
                  <Tr>
                    <Th>{t('report.reconcileColStatus')}</Th>
                    <Th>{t('report.reconcileColRef')}</Th>
                    <Th>{t('report.reconcileColBooking')}</Th>
                    <Th>{t('report.reconcileColGuestUnit')}</Th>
                    <Th>{t('report.reconcileColCheckIn')}</Th>
                    <Th className="text-end">{t('report.reconcileColStatementAmt')}</Th>
                    <Th className="text-end">{t('report.reconcileColDbAmt')}</Th>
                    <Th className="text-end">{t('report.reconcileColDiff')}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {filteredRows.map((row) => (
                    <Tr
                      key={row.key}
                      className={
                        row.status === 'missing_in_db' || row.status === 'duplicate_in_db'
                          ? 'bg-danger/5'
                          : row.status === 'price_mismatch' ||
                            row.status === 'date_mismatch' ||
                            row.status === 'price_and_date_mismatch'
                          ? 'bg-warning/10'
                          : ''
                      }
                    >
                      <Td>
                        <div className="flex flex-col items-start gap-1">
                          <Badge variant={getStatusBadgeVariant(row.status)}>
                            {getStatusLabel(row.status)}
                          </Badge>
                          {row.missingOtaRefInDb && row.status === 'matched' && (
                            <span className="text-[10px] text-amber-800 font-semibold">
                              ⚠️ {t('report.reconcileMissingRefTag')}
                            </span>
                          )}
                          {row.refTypoInDb && (
                            <span className="text-[10px] text-amber-800 font-semibold">
                              ⚠️ {t('report.reconcileRefTypoTag')}
                            </span>
                          )}
                        </div>
                      </Td>
                      <Td className="font-mono text-xs font-bold text-navy">
                        <div>{row.reference}</div>
                        {row.statementItem && row.statementItem.rooms > 1 && (
                          <div className="text-[10px] text-muted font-normal">
                            ×{row.statementItem.rooms}
                          </div>
                        )}
                      </Td>
                      <Td className="font-mono text-xs">
                        {row.dbBookings.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {row.dbBookings.map((b) => (
                              <Link
                                key={b.id}
                                to={`/bookings/${b.id}`}
                                className="font-bold text-navy underline decoration-gold/70 hover:text-gold"
                              >
                                {b.code}
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </Td>
                      <Td className="text-xs">
                        {row.dbBookings.length > 0 ? (
                          <div className="space-y-0.5">
                            {row.dbBookings.map((b) => (
                              <div key={b.id}>
                                <span className="font-semibold text-ink">
                                  {b.guestName || '—'}
                                </span>{' '}
                                <span className="text-muted">({b.unitName || '—'})</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div>
                            <span className="font-semibold text-ink">
                              {row.statementItem?.guestName || '—'}
                            </span>
                            {row.statementItem?.roomPlan && (
                              <div className="text-[11px] text-muted truncate max-w-[220px]">
                                {row.statementItem.roomPlan}
                              </div>
                            )}
                          </div>
                        )}
                      </Td>
                      <Td className="font-mono text-xs whitespace-nowrap">
                        {row.statementCheckIn && row.dbCheckIn && row.statementCheckIn !== row.dbCheckIn ? (
                          <div className="space-y-0.5">
                            <div className="text-emerald-800 font-bold">
                              {t('report.reconcileStatementDateLabel')}: {row.statementCheckIn}
                            </div>
                            <div className="text-danger font-bold">
                              {t('report.reconcileDbDateLabel')}: {row.dbCheckIn}
                            </div>
                          </div>
                        ) : (
                          <span>{row.statementCheckIn || row.dbCheckIn || '—'}</span>
                        )}
                      </Td>
                      <Td className="font-mono text-xs text-end font-semibold">
                        {row.statementAmount > 0 ? formatIDRWithCommas(row.statementAmount) : '—'}
                      </Td>
                      <Td className="font-mono text-xs text-end font-semibold">
                        {row.dbAmount > 0 ? formatIDRWithCommas(row.dbAmount) : '—'}
                      </Td>
                      <Td
                        className={`font-mono text-xs text-end font-black whitespace-nowrap ${
                          row.diff === 0
                            ? 'text-success'
                            : row.diff > 0
                            ? 'text-danger'
                            : 'text-amber-700'
                        }`}
                      >
                        {row.diff === 0
                          ? '0'
                          : `${row.diff > 0 ? '+' : ''}${formatIDRWithCommas(row.diff)}`}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};
