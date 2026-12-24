import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  Lock,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { useBookingSources } from '../api/bookings';
import {
  buildSnapshotFromPreview,
  DAILY_CLOSE_MIGRATION_FILE,
  fetchDailyClosesRange,
  recordArchiveDownloadLog,
  useApproveDailyClose,
  useDailyCloseByDate,
  useDailyClosePreview,
  useDailyClosesRange,
  useDailyCloseVersions,
  useExecuteDailyClose,
  type DailyCloseRecord,
} from '../api/dailyClose';
import {
  buildArchiveFileName,
  calculateCashReconciliation,
  computeVersionDiffSummary,
  type DailyCloseSnapshot,
} from '../lib/dailyCloseHelpers';
import {
  buildPeriodArchiveWorkbook,
  bytesToBlob,
  downloadBlob,
  downloadDailyArchiveZip,
  downloadDailyCloseExcel,
  downloadPeriodArchiveZip,
  workbookToUint8Array,
} from '../lib/archiveExport';
import { generatePdfFromElement } from '../lib/archivePdf';
import { addDaysISO, formatDateHuman, formatDateTimeNumeric, todayISO } from '../lib/dates';
import { formatIDR } from '../lib/money';
import { friendlyError } from '../lib/errors';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { DateInput } from '../components/ui/DateInput';
import { MoneyInput } from '../components/ui/MoneyInput';
import { Textarea } from '../components/ui/Textarea';
import { Spinner } from '../components/ui/Spinner';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { useUnsavedChangesGuard } from '../components/ui/UnsavedChangesProvider';
import {
  ArchivePdfDocument,
  PeriodSummaryPdfDocument,
} from '../components/closing/ArchivePdfDocument';

export const DailyClosePage: React.FC = () => {
  const { staff, role } = useAuth();
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isManager = role === 'manager';
  const isAccountant = role === 'accountant';
  const canExportPeriod = isManager || isAccountant;
  const isAr = lang === 'ar';

  const initialDate = searchParams.get('date') || todayISO();
  const [businessDate, setBusinessDate] = useState<string>(initialDate);
  const [activeTab, setActiveTab] = useState<'wizard' | 'vault'>(
    role === 'accountant' ? 'vault' : 'wizard'
  );
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // Cashier & notes state
  const [countedCash, setCountedCash] = useState<number>(0);
  const [cashTouched, setCashTouched] = useState<boolean>(false);
  const [varianceNote, setVarianceNote] = useState<string>('');
  const [handoverNotes, setHandoverNotes] = useState<string>('');
  const [versionReason, setVersionReason] = useState<string>('');
  const [varianceError, setVarianceError] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState<boolean>(false);
  const [closeSuccessInfo, setCloseSuccessInfo] = useState<{
    snapshot: DailyCloseSnapshot;
    checksum: string | null;
    storageUploaded: boolean;
  } | null>(null);

  // Vault state
  const nowDate = new Date();
  const [vaultYear, setVaultYear] = useState<number>(nowDate.getFullYear());
  const [vaultMonth, setVaultMonth] = useState<number>(nowDate.getMonth() + 1); // 1-12
  const [viewingRecord, setViewingRecord] = useState<DailyCloseRecord | null>(null);

  // Busy flags for PDF / ZIP export
  const [busyPdf, setBusyPdf] = useState<boolean>(false);
  const [busyZip, setBusyZip] = useState<boolean>(false);
  const [busyPeriod, setBusyPeriod] = useState<boolean>(false);

  // Refs for DOM-to-PDF rendering
  const livePdfRef = useRef<HTMLDivElement | null>(null);
  const vaultPdfRef = useRef<HTMLDivElement | null>(null);
  const periodPdfRef = useRef<HTMLDivElement | null>(null);

  // Queries
  const {
    data: preview,
    isLoading: loadingPreview,
    refetch: refetchPreview,
  } = useDailyClosePreview(businessDate, isManager);
  const { data: existingRecord, refetch: refetchRecord } = useDailyCloseByDate(businessDate);
  const { data: versions = [] } = useDailyCloseVersions(businessDate);
  const { data: sources = [] } = useBookingSources();

  const monthFrom = `${vaultYear}-${String(vaultMonth).padStart(2, '0')}-01`;
  const monthDaysCount = new Date(vaultYear, vaultMonth, 0).getDate();
  const monthTo = `${vaultYear}-${String(vaultMonth).padStart(2, '0')}-${String(monthDaysCount).padStart(2, '0')}`;
  const { data: monthCloses = [], isLoading: loadingMonthCloses } = useDailyClosesRange(
    monthFrom,
    monthTo
  );

  const executeMutation = useExecuteDailyClose();
  const approveMutation = useApproveDailyClose();

  const sourceLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sources) {
      const k = `source.${s.code}`;
      const tr = t(k);
      map.set(s.code, tr !== k ? tr : s.label);
    }
    return map;
  }, [sources, t]);

  // Reset form when businessDate changes
  useEffect(() => {
    setCashTouched(false);
    setVarianceNote('');
    setHandoverNotes('');
    setVersionReason('');
    setVarianceError(null);
    setCloseSuccessInfo(null);
    setStep(1);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('date', businessDate);
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessDate]);

  // Pre-fill expected cash until user edits countedCash manually
  useEffect(() => {
    if (!preview || cashTouched) return;
    setCountedCash(existingRecord ? Number(existingRecord.counted_cash || 0) : preview.metrics.expectedCash);
    if (existingRecord) {
      setVarianceNote(existingRecord.variance_note || '');
      setHandoverNotes(existingRecord.handover_notes || '');
    }
  }, [preview, existingRecord, cashTouched]);

  const isDirty = Boolean(
    cashTouched ||
      varianceNote.trim().length > 0 ||
      handoverNotes.trim().length > 0 ||
      versionReason.trim().length > 0
  );
  useUnsavedChangesGuard(isDirty && !closeSuccessInfo);

  const nextVersion = existingRecord ? existingRecord.version + 1 : 1;

  const reconciliation = useMemo(() => {
    if (!preview) {
      return {
        cashVariance: 0,
        varianceStatus: 'exact' as const,
        totalCollected: 0,
        requiresVarianceNote: false,
      };
    }
    return calculateCashReconciliation({
      expectedCash: preview.metrics.expectedCash,
      countedCash,
      expectedTransfer: preview.metrics.expectedTransfer,
      expectedApp: preview.metrics.expectedApp,
      expectedOther: preview.metrics.expectedOther,
      refundsTotal: preview.metrics.refundsTotal,
    });
  }, [preview, countedCash]);

  const liveSnapshot = useMemo<DailyCloseSnapshot | null>(() => {
    if (!preview) return null;
    return buildSnapshotFromPreview({
      preview,
      version: existingRecord && !existingRecord.needs_rearchive ? existingRecord.version : nextVersion,
      status: existingRecord ? existingRecord.status : 'open',
      countedCash,
      varianceNote,
      handoverNotes,
      versionReason: existingRecord ? versionReason : null,
      closedByName: existingRecord?.closed_by_name || staff?.full_name || '—',
      closedAt: existingRecord?.closed_at || undefined,
      approvedByName: existingRecord?.approved_by_name || null,
      approvedAt: existingRecord?.approved_at || null,
    });
  }, [preview, existingRecord, nextVersion, countedCash, varianceNote, handoverNotes, versionReason, staff?.full_name]);

  // Helper: Download PDF from a rendered ref
  const handleDownloadPdf = async (
    targetRef: React.RefObject<HTMLDivElement>,
    snapshot: DailyCloseSnapshot,
    dailyCloseId?: string | null
  ) => {
    if (!targetRef.current) return;
    setBusyPdf(true);
    try {
      const fileName = buildArchiveFileName({
        kind: 'daily',
        periodFrom: snapshot.businessDate,
        periodTo: snapshot.businessDate,
        closeCode: snapshot.closeCode,
        version: snapshot.version,
        ext: 'pdf',
      });
      const res = await generatePdfFromElement(targetRef.current, fileName, { download: true });
      await recordArchiveDownloadLog({
        archiveType: 'daily_close',
        periodFrom: snapshot.businessDate,
        periodTo: snapshot.businessDate,
        version: snapshot.version,
        archiveCode: `${snapshot.closeCode}-v${snapshot.version}`,
        title: `Daily Close PDF ${snapshot.businessDate} (v${snapshot.version})`,
        fileName: res.fileName,
        fileFormat: 'pdf',
        fileSizeBytes: res.bytes.byteLength,
        checksumSha256: res.sha256,
        dailyCloseId,
        createdBy: staff?.id || null,
        createdByName: staff?.full_name || null,
      });
      showToast('success', t('closing.downloadedPdfToast'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    } finally {
      setBusyPdf(false);
    }
  };

  const handleDownloadExcel = async (snapshot: DailyCloseSnapshot) => {
    try {
      await downloadDailyCloseExcel(snapshot, lang);
      showToast('success', t('closing.downloadedExcelToast'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleDownloadZip = async (
    targetRef: React.RefObject<HTMLDivElement>,
    snapshot: DailyCloseSnapshot,
    dailyCloseId?: string | null
  ) => {
    setBusyZip(true);
    try {
      let pdfBytes: Uint8Array | null = null;
      if (targetRef.current) {
        const pdfFileName = buildArchiveFileName({
          kind: 'daily',
          periodFrom: snapshot.businessDate,
          periodTo: snapshot.businessDate,
          closeCode: snapshot.closeCode,
          version: snapshot.version,
          ext: 'pdf',
        });
        const pdfRes = await generatePdfFromElement(targetRef.current, pdfFileName, {
          download: false,
        });
        pdfBytes = pdfRes.bytes;
      }
      const zipRes = await downloadDailyArchiveZip({ snapshot, pdfBytes, lang });
      await recordArchiveDownloadLog({
        archiveType: 'daily_close',
        periodFrom: snapshot.businessDate,
        periodTo: snapshot.businessDate,
        version: snapshot.version,
        archiveCode: `${snapshot.closeCode}-v${snapshot.version}`,
        title: `Daily Archive Bundle ${snapshot.businessDate} (v${snapshot.version})`,
        fileName: zipRes.fileName,
        fileFormat: 'zip',
        fileSizeBytes: zipRes.sizeBytes,
        checksumSha256: zipRes.sha256,
        dailyCloseId,
        createdBy: staff?.id || null,
        createdByName: staff?.full_name || null,
      });
      showToast('success', t('closing.downloadedZipToast'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    } finally {
      setBusyZip(false);
    }
  };

  const handleRequestCloseDay = () => {
    setVarianceError(null);
    if (reconciliation.requiresVarianceNote && !varianceNote.trim()) {
      setVarianceError(t('closing.varianceNoteRequired'));
      showToast('error', t('closing.varianceNoteRequired'));
      setStep(2);
      return;
    }
    setConfirmCloseOpen(true);
  };

  const handleExecuteClose = async () => {
    if (!preview || !liveSnapshot) return;
    const isReissue = Boolean(existingRecord);
    const snapToSave = buildSnapshotFromPreview({
      preview,
      version: isReissue ? existingRecord!.version + 1 : 1,
      status: isManager && isReissue ? existingRecord!.status : 'closed',
      countedCash,
      varianceNote,
      handoverNotes,
      versionReason: isReissue ? versionReason || 'post_close_rearchive' : 'initial_close',
      closedByName: existingRecord?.closed_by_name || staff?.full_name || '—',
      closedAt: existingRecord?.closed_at || undefined,
      approvedByName:
        isManager && isReissue && existingRecord?.status === 'approved'
          ? staff?.full_name || existingRecord.approved_by_name
          : null,
      approvedAt:
        isManager && isReissue && existingRecord?.status === 'approved'
          ? new Date().toISOString()
          : null,
    });

    try {
      const res = await executeMutation.mutateAsync({
        snapshot: snapToSave,
        existingRecord: existingRecord || null,
        staffId: staff?.id || null,
        staffName: staff?.full_name || 'Staff',
        isManager,
        versionReason: isReissue ? versionReason || 'post_close_rearchive' : 'initial_close',
        lang,
      });
      setConfirmCloseOpen(false);
      setCashTouched(false);
      setVersionReason('');
      setCloseSuccessInfo({
        snapshot: res.record.snapshot_json,
        checksum: res.record.checksum_sha256,
        storageUploaded: res.storageUploaded,
      });
      showToast('success', t('closing.closeSuccessTitle'));
      void refetchRecord();
      void refetchPreview();
    } catch (err) {
      setConfirmCloseOpen(false);
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleApprove = async (record: DailyCloseRecord) => {
    try {
      await approveMutation.mutateAsync({
        record,
        approverId: staff?.id || null,
        approverName: staff?.full_name || 'Manager',
      });
      showToast('success', t('closing.approvedToast'));
      void refetchRecord();
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  // Period archive exports (Monthly / Annual)
  const handleMonthlyPdf = async () => {
    if (!periodPdfRef.current) return;
    setBusyPeriod(true);
    try {
      const fileName = buildArchiveFileName({
        kind: 'monthly',
        periodFrom: monthFrom,
        periodTo: monthTo,
        ext: 'pdf',
      });
      const res = await generatePdfFromElement(periodPdfRef.current, fileName, { download: true });
      await recordArchiveDownloadLog({
        archiveType: 'monthly',
        periodFrom: monthFrom,
        periodTo: monthTo,
        version: 1,
        archiveCode: `MA-${vaultYear}${String(vaultMonth).padStart(2, '0')}`,
        title: `Monthly Archive PDF ${vaultYear}-${String(vaultMonth).padStart(2, '0')}`,
        fileName: res.fileName,
        fileFormat: 'pdf',
        fileSizeBytes: res.bytes.byteLength,
        checksumSha256: res.sha256,
        createdBy: staff?.id || null,
        createdByName: staff?.full_name || null,
      });
      showToast('success', t('closing.downloadedPdfToast'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    } finally {
      setBusyPeriod(false);
    }
  };

  const handleMonthlyExcel = () => {
    const label = `${vaultYear}-${String(vaultMonth).padStart(2, '0')}`;
    const wb = buildPeriodArchiveWorkbook({
      periodLabel: label,
      dailyCloses: monthCloses,
      lang,
    });
    const bytes = workbookToUint8Array(wb);
    const fileName = buildArchiveFileName({
      kind: 'monthly',
      periodFrom: monthFrom,
      periodTo: monthTo,
      ext: 'xlsx',
    });
    downloadBlob(
      bytesToBlob(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      fileName
    );
    showToast('success', t('closing.downloadedExcelToast'));
  };

  const handleMonthlyZip = async () => {
    setBusyPeriod(true);
    try {
      let pdfBytes: Uint8Array | null = null;
      if (periodPdfRef.current) {
        const pdfRes = await generatePdfFromElement(
          periodPdfRef.current,
          buildArchiveFileName({
            kind: 'monthly',
            periodFrom: monthFrom,
            periodTo: monthTo,
            ext: 'pdf',
          }),
          { download: false }
        );
        pdfBytes = pdfRes.bytes;
      }
      const res = await downloadPeriodArchiveZip({
        kind: 'monthly',
        periodFrom: monthFrom,
        periodTo: monthTo,
        periodLabel: `${vaultYear}-${String(vaultMonth).padStart(2, '0')}`,
        dailyCloses: monthCloses,
        summaryPdfBytes: pdfBytes,
        lang,
      });
      await recordArchiveDownloadLog({
        archiveType: 'monthly',
        periodFrom: monthFrom,
        periodTo: monthTo,
        version: 1,
        archiveCode: `MA-${vaultYear}${String(vaultMonth).padStart(2, '0')}`,
        title: `Monthly Archive ZIP ${vaultYear}-${String(vaultMonth).padStart(2, '0')}`,
        fileName: res.fileName,
        fileFormat: 'zip',
        fileSizeBytes: res.sizeBytes,
        checksumSha256: res.sha256,
        createdBy: staff?.id || null,
        createdByName: staff?.full_name || null,
      });
      showToast('success', t('closing.downloadedZipToast'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    } finally {
      setBusyPeriod(false);
    }
  };

  const handleAnnualZip = async () => {
    setBusyPeriod(true);
    try {
      const yFrom = `${vaultYear}-01-01`;
      const yTo = `${vaultYear}-12-31`;
      const yearCloses = await fetchDailyClosesRange(yFrom, yTo);
      const res = await downloadPeriodArchiveZip({
        kind: 'annual',
        periodFrom: yFrom,
        periodTo: yTo,
        periodLabel: String(vaultYear),
        dailyCloses: yearCloses,
        lang,
      });
      await recordArchiveDownloadLog({
        archiveType: 'annual',
        periodFrom: yFrom,
        periodTo: yTo,
        version: 1,
        archiveCode: `AA-${vaultYear}`,
        title: `Annual Archive ZIP ${vaultYear}`,
        fileName: res.fileName,
        fileFormat: 'zip',
        fileSizeBytes: res.sizeBytes,
        checksumSha256: res.sha256,
        createdBy: staff?.id || null,
        createdByName: staff?.full_name || null,
      });
      showToast('success', t('closing.downloadedZipToast'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    } finally {
      setBusyPeriod(false);
    }
  };

  const monthCloseMap = useMemo(() => {
    const map = new Map<string, DailyCloseRecord>();
    for (const r of monthCloses) map.set(r.business_date, r);
    return map;
  }, [monthCloses]);

  const diffFieldLabel = (field: string): string => {
    switch (field) {
      case 'totalCollected':
        return t('closing.diffTotalCollected');
      case 'expectedCash':
        return t('closing.diffExpectedCash');
      case 'countedCash':
        return t('closing.diffCountedCash');
      case 'accruedRevenue':
        return t('closing.diffAccruedRevenue');
      case 'roomsOccupied':
        return t('closing.diffRoomsOccupied');
      case 'paymentsCount':
        return t('closing.diffPaymentsCount');
      default:
        return field;
    }
  };

  const checklistLabel = (key: string): string => {
    switch (key) {
      case 'pendingArrivals':
        return t('closing.checkPendingArrivals');
      case 'unclosedDepartures':
        return t('closing.checkUnclosedDepartures');
      case 'overdueStays':
        return t('closing.checkOverdueStays');
      case 'unpaidDepartures':
        return t('closing.checkUnpaidDepartures');
      case 'needsReview':
        return t('closing.checkNeedsReview');
      default:
        return key;
    }
  };

  const monthDays = Array.from({ length: monthDaysCount }, (_, idx) => {
    const d = String(idx + 1).padStart(2, '0');
    return `${vaultYear}-${String(vaultMonth).padStart(2, '0')}-${d}`;
  });

  const canCloseOrReissue =
    !isAccountant && (!existingRecord || (isManager && (existingRecord.needs_rearchive || step === 4)));

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-black text-navy flex items-center gap-2">
            <Archive className="w-6 h-6 text-gold" />
            <span>{t('closing.pageTitle')}</span>
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">{t('closing.pageSubtitle')}</p>
        </div>

        <div className="inline-flex bg-stone/60 p-1 rounded-xl border border-line text-xs font-bold self-start">
          {!isAccountant && (
            <button
              type="button"
              onClick={() => setActiveTab('wizard')}
              className={`px-3.5 py-2 rounded-lg transition flex items-center gap-1.5 ${
                activeTab === 'wizard' ? 'bg-navy text-white shadow-xs' : 'text-muted hover:text-ink'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{t('closing.tabWizard')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('vault')}
            className={`px-3.5 py-2 rounded-lg transition flex items-center gap-1.5 ${
              activeTab === 'vault' ? 'bg-navy text-white shadow-xs' : 'text-muted hover:text-ink'
            }`}
          >
            <FolderArchive className="w-3.5 h-3.5" />
            <span>{t('closing.tabVault')}</span>
          </button>
        </div>
      </div>

      {/* Missing SQL migration setup banner (graceful degradation) */}
      {preview && !preview.schemaReady && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-1.5 no-print">
          <div className="font-bold flex items-center gap-2 text-sm">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{t('closing.schemaMissingTitle')}</span>
          </div>
          <p className="leading-relaxed">{t('closing.schemaMissingDesc')}</p>
          <code className="block bg-white/80 border border-amber-200 rounded px-2.5 py-1 font-mono text-[11px] break-all">
            {DAILY_CLOSE_MIGRATION_FILE}
          </code>
        </div>
      )}

      {/* ==================== TAB 1: DAILY CLOSE WIZARD ==================== */}
      {activeTab === 'wizard' && (
        <div className="space-y-4">
          {/* Date & Status Strip */}
          <Card className="no-print">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-navy">{t('closing.businessDateLabel')}:</span>
                <div className="w-44">
                  <DateInput value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setBusinessDate(addDaysISO(todayISO(), -1))}
                >
                  {t('closing.yesterdayBtn')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setBusinessDate(todayISO())}
                >
                  {t('closing.todayBtn')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void refetchPreview();
                    void refetchRecord();
                  }}
                  title={t('common.refresh')}
                >
                  <RefreshCw className="w-4 h-4" />
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {existingRecord ? (
                  <>
                    <Badge variant={existingRecord.status === 'approved' ? 'success' : 'warning'}>
                      {existingRecord.close_code}-v{existingRecord.version} ·{' '}
                      {existingRecord.status === 'approved'
                        ? t('closing.statusApproved')
                        : t('closing.statusClosed')}
                    </Badge>
                    {existingRecord.needs_rearchive && (
                      <Badge variant="danger">
                        ⚠️ {t('closing.needsRearchiveBadge', { count: existingRecord.post_close_edit_count })}
                      </Badge>
                    )}
                    {isManager && existingRecord.status === 'closed' && !existingRecord.needs_rearchive && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={approveMutation.isPending}
                        onClick={() => void handleApprove(existingRecord)}
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>{t('closing.approveCloseBtn')}</span>
                      </Button>
                    )}
                  </>
                ) : (
                  <Badge variant="default">{t('closing.statusOpen')}</Badge>
                )}
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-line flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
              <span>
                🔒 {isManager ? t('closing.softLockNoticeManager') : t('closing.softLockNoticeReception')}
              </span>
              <span>💾 {t('closing.pdfNoteCompanyDevice')}</span>
            </div>
          </Card>

          {/* Post-close edit alert */}
          {existingRecord?.needs_rearchive && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-300 text-rose-950 text-xs flex items-start gap-2.5 no-print">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-sm">
                  {t('closing.needsRearchiveBadge', { count: existingRecord.post_close_edit_count })}
                </div>
                <p>
                  {t('closing.needsRearchiveDesc', { version: existingRecord.version + 1 })}
                </p>
              </div>
            </div>
          )}

          {/* Close Success Banner */}
          {closeSuccessInfo && (
            <Card className="border-emerald-300 bg-emerald-50/70 no-print">
              <div className="flex flex-col gap-3">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="font-black text-emerald-950 text-base">
                      {t('closing.closeSuccessTitle')} ({closeSuccessInfo.snapshot.closeCode}-v
                      {closeSuccessInfo.snapshot.version})
                    </h3>
                    <p className="text-xs text-emerald-900 mt-0.5">
                      {t('closing.closeSuccessDesc')}{' '}
                      {closeSuccessInfo.storageUploaded
                        ? t('closing.storageUploadedNote')
                        : t('closing.storageLocalOnlyNote')}
                    </p>
                    {closeSuccessInfo.checksum && (
                      <div className="text-[10px] font-mono text-emerald-800 mt-1 break-all">
                        {t('closing.checksumLabel')}: {closeSuccessInfo.checksum}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={busyPdf}
                    onClick={() => void handleDownloadPdf(livePdfRef, closeSuccessInfo.snapshot, existingRecord?.id)}
                  >
                    <FileText className="w-4 h-4" />
                    <span>{t('closing.downloadPdfBtn')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleDownloadExcel(closeSuccessInfo.snapshot)}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>{t('closing.downloadExcelBtn')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={busyZip}
                    onClick={() => void handleDownloadZip(livePdfRef, closeSuccessInfo.snapshot, existingRecord?.id)}
                  >
                    <FolderArchive className="w-4 h-4" />
                    <span>{t('closing.downloadZipBtn')}</span>
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => window.print()}>
                    <Printer className="w-4 h-4" />
                    <span>{t('closing.printOfficialBtn')}</span>
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {/* Stepper */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 no-print">
            {(
              [
                [1, t('closing.step1Title')],
                [2, t('closing.step2Title')],
                [3, t('closing.step3Title')],
                [4, t('closing.step4Title')],
              ] as const
            ).map(([idx, label]) => (
              <button
                key={idx}
                type="button"
                onClick={() => setStep(idx)}
                className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition text-start ${
                  step === idx
                    ? 'bg-navy text-white border-navy shadow-sm'
                    : step > idx
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                    : 'bg-white text-muted border-line hover:bg-stone/40'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {loadingPreview || !preview || !liveSnapshot ? (
            <div className="py-20 flex justify-center">
              <Spinner size="lg" />
            </div>
          ) : (
            <>
              {/* STEP 1: Pre-Close Readiness */}
              {step === 1 && (
                <Card className="space-y-4">
                  <div
                    className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2.5 ${
                      preview.readiness.isAllClear
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-amber-50 border-amber-300 text-amber-950'
                    }`}
                  >
                    {preview.readiness.isAllClear ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                    )}
                    <span>
                      {preview.readiness.isAllClear
                        ? t('closing.allClearBanner')
                        : t('closing.warningsBanner', { count: preview.readiness.warningsCount })}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {preview.readiness.items.map((item) => (
                      <div
                        key={item.key}
                        className={`p-3.5 rounded-xl border space-y-2 ${
                          item.severity === 'ok'
                            ? 'bg-white border-emerald-200'
                            : 'bg-amber-50/50 border-amber-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-navy">{checklistLabel(item.key)}</span>
                          <Badge variant={item.severity === 'ok' ? 'success' : 'warning'}>
                            {item.count}
                          </Badge>
                        </div>
                        {item.items.length > 0 && (
                          <div className="text-[11px] text-muted space-y-0.5 max-h-24 overflow-y-auto">
                            {item.items.slice(0, 6).map((b) => (
                              <div key={b.id} className="truncate font-mono">
                                • {b.code} — {b.unit_name} ({b.guest_name || '—'})
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line">
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" onClick={() => navigate('/')}>
                        {t('closing.openTodayBtn')}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => navigate('/bookings')}>
                        {t('closing.openBookingsBtn')}
                      </Button>
                    </div>
                    <Button variant="primary" size="sm" onClick={() => setStep(2)}>
                      {t('closing.nextStepBtn')} →
                    </Button>
                  </div>
                </Card>
              )}

              {/* STEP 2: Cashier Count & Reconciliation */}
              {step === 2 && (
                <Card className="space-y-5">
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                    <div className="p-3 rounded-xl bg-stone/30 border border-line">
                      <div className="text-[11px] text-muted">{t('closing.expectedCashLabel')}</div>
                      <div className="text-base font-black text-navy font-mono mt-1">
                        {formatIDR(preview.metrics.expectedCash)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-stone/30 border border-line">
                      <div className="text-[11px] text-muted">{t('closing.transferLabel')}</div>
                      <div className="text-base font-black text-navy font-mono mt-1">
                        {formatIDR(preview.metrics.expectedTransfer)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-stone/30 border border-line">
                      <div className="text-[11px] text-muted">{t('closing.appLabel')}</div>
                      <div className="text-base font-black text-navy font-mono mt-1">
                        {formatIDR(preview.metrics.expectedApp)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-stone/30 border border-line">
                      <div className="text-[11px] text-muted">{t('closing.refundsLabel')}</div>
                      <div className="text-base font-black text-rose-700 font-mono mt-1">
                        {formatIDR(preview.metrics.refundsTotal)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                      <div className="text-[11px] text-emerald-800">{t('closing.totalCollectedLabel')}</div>
                      <div className="text-base font-black text-emerald-800 font-mono mt-1">
                        {formatIDR(reconciliation.totalCollected)}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-sm font-bold text-ink">
                          {t('closing.countedCashLabel')} <span className="text-danger">*</span>
                        </label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setCountedCash(preview.metrics.expectedCash);
                            setCashTouched(true);
                            setVarianceError(null);
                          }}
                        >
                          {t('closing.useExpectedCashBtn')}
                        </Button>
                      </div>
                      <MoneyInput
                        value={countedCash}
                        onChange={(val) => {
                          setCountedCash(val);
                          setCashTouched(true);
                          setVarianceError(null);
                        }}
                      />
                    </div>

                    <div
                      className={`p-4 rounded-xl border ${
                        reconciliation.varianceStatus === 'exact'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          : reconciliation.varianceStatus === 'shortage'
                          ? 'bg-rose-50 border-rose-300 text-rose-900'
                          : 'bg-amber-50 border-amber-300 text-amber-900'
                      }`}
                    >
                      <div className="text-xs font-semibold">{t('closing.varianceLabel')}</div>
                      <div className="text-xl font-black font-mono mt-1">
                        {reconciliation.cashVariance === 0
                          ? t('closing.varianceExact')
                          : `${reconciliation.cashVariance > 0 ? '+' : ''}${formatIDR(reconciliation.cashVariance)}`}
                      </div>
                      <div className="text-[11px] font-bold mt-0.5">
                        {reconciliation.varianceStatus === 'exact'
                          ? '✓'
                          : reconciliation.varianceStatus === 'shortage'
                          ? `⚠️ ${t('closing.varianceShortage')}`
                          : `⚠️ ${t('closing.varianceOverage')}`}
                      </div>
                    </div>
                  </div>

                  {reconciliation.requiresVarianceNote && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-ink">
                        {t('closing.varianceNoteLabel')} <span className="text-danger">*</span>
                      </label>
                      <Textarea
                        rows={2}
                        value={varianceNote}
                        onChange={(e) => {
                          setVarianceNote(e.target.value);
                          setVarianceError(null);
                        }}
                        placeholder={t('closing.varianceNotePlaceholder')}
                      />
                      {varianceError && <p className="text-xs text-danger font-medium">{varianceError}</p>}
                    </div>
                  )}

                  {existingRecord && isManager && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-ink">
                        {t('closing.versionReasonLabel')}
                      </label>
                      <Textarea
                        rows={2}
                        value={versionReason}
                        onChange={(e) => setVersionReason(e.target.value)}
                        placeholder={t('closing.versionReasonPlaceholder')}
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-ink">
                      {t('closing.handoverNotesLabel')}
                    </label>
                    <Textarea
                      rows={2}
                      value={handoverNotes}
                      onChange={(e) => setHandoverNotes(e.target.value)}
                      placeholder={t('closing.handoverNotesPlaceholder')}
                    />
                  </div>

                  <div className="flex justify-between gap-2 pt-2 border-t border-line">
                    <Button variant="secondary" size="sm" onClick={() => setStep(1)}>
                      ← {t('closing.prevStepBtn')}
                    </Button>
                    <Button variant="primary" size="sm" onClick={() => setStep(3)}>
                      {t('closing.nextStepBtn')} →
                    </Button>
                  </div>
                </Card>
              )}

              {/* STEP 3: Full Report Preview & Immediate Downloads */}
              {step === 3 && (
                <div className="space-y-3">
                  <Card className="no-print flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busyPdf}
                        onClick={() => void handleDownloadPdf(livePdfRef, liveSnapshot, existingRecord?.id)}
                      >
                        <FileText className="w-4 h-4" />
                        <span>{busyPdf ? t('closing.pdfGenerating') : t('closing.downloadPdfBtn')}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleDownloadExcel(liveSnapshot)}
                      >
                        <FileSpreadsheet className="w-4 h-4" />
                        <span>{t('closing.downloadExcelBtn')}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busyZip}
                        onClick={() => void handleDownloadZip(livePdfRef, liveSnapshot, existingRecord?.id)}
                      >
                        <FolderArchive className="w-4 h-4" />
                        <span>{busyZip ? t('closing.zipGenerating') : t('closing.downloadZipBtn')}</span>
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => window.print()}>
                        <Printer className="w-4 h-4" />
                        <span>{t('closing.printOfficialBtn')}</span>
                      </Button>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setStep(2)}>
                        ← {t('closing.prevStepBtn')}
                      </Button>
                      <Button variant="primary" size="sm" onClick={() => setStep(4)}>
                        {t('closing.nextStepBtn')} →
                      </Button>
                    </div>
                  </Card>

                  <div className="overflow-x-auto bg-slate-100 p-3 rounded-xl border border-line">
                    <ArchivePdfDocument
                      ref={livePdfRef}
                      lang={lang}
                      snapshot={liveSnapshot}
                      checksumSha256={existingRecord?.checksum_sha256}
                      sourceLabels={sourceLabels}
                    />
                  </div>
                </div>
              )}

              {/* STEP 4: Execute Close & Archive */}
              {step === 4 && (
                <Card className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-stone/30 border border-line">
                      <div className="text-muted">{t('closing.businessDateLabel')}</div>
                      <div className="font-mono font-black text-navy mt-1">{businessDate}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-stone/30 border border-line">
                      <div className="text-muted">{t('closing.totalCollectedLabel')}</div>
                      <div className="font-mono font-black text-emerald-700 mt-1">
                        {formatIDR(reconciliation.totalCollected)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-stone/30 border border-line">
                      <div className="text-muted">{t('closing.countedCashLabel')}</div>
                      <div className="font-mono font-black text-navy mt-1">{formatIDR(countedCash)}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-stone/30 border border-line">
                      <div className="text-muted">{t('closing.varianceLabel')}</div>
                      <div
                        className={`font-mono font-black mt-1 ${
                          reconciliation.cashVariance === 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatIDR(reconciliation.cashVariance)}
                      </div>
                    </div>
                  </div>

                  {/* Version History & Diff if prior versions exist */}
                  {versions.length > 0 && (
                    <div className="p-3.5 rounded-xl border border-line bg-mist/40 space-y-2 text-xs">
                      <div className="font-bold text-navy">{t('closing.versionHistoryTitle')}</div>
                      <div className="space-y-1.5">
                        {versions.map((v, idx) => {
                          const prev = versions[idx + 1];
                          const diffs = prev
                            ? computeVersionDiffSummary(prev.snapshot_json, v.snapshot_json)
                            : [];
                          return (
                            <div
                              key={v.id}
                              className="p-2.5 bg-white rounded-lg border border-line flex flex-col gap-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono font-bold text-navy">
                                  {v.close_code}-v{v.version}
                                </span>
                                <span className="text-muted">
                                  {v.issued_by_name || '—'} · {formatDateTimeNumeric(v.issued_at)}
                                </span>
                              </div>
                              {diffs.length > 0 && (
                                <div className="text-[11px] text-amber-800 flex flex-wrap gap-2">
                                  <strong>{t('closing.versionDiffTitle')}:</strong>
                                  {diffs.map((d) => (
                                    <span key={d.field} className="font-mono">
                                      {diffFieldLabel(d.field)} ({d.delta > 0 ? '+' : ''}
                                      {d.field === 'roomsOccupied' || d.field === 'paymentsCount'
                                        ? d.delta
                                        : formatIDR(d.delta)}
                                      )
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line">
                    <Button variant="secondary" size="sm" onClick={() => setStep(3)}>
                      ← {t('closing.prevStepBtn')}
                    </Button>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busyPdf}
                        onClick={() => void handleDownloadPdf(livePdfRef, liveSnapshot, existingRecord?.id)}
                      >
                        <Download className="w-4 h-4" />
                        <span>{t('closing.downloadPdfBtn')}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busyZip}
                        onClick={() => void handleDownloadZip(livePdfRef, liveSnapshot, existingRecord?.id)}
                      >
                        <FolderArchive className="w-4 h-4" />
                        <span>{t('closing.downloadZipBtn')}</span>
                      </Button>
                      {canCloseOrReissue && (
                        <Button
                          variant="primary"
                          size="sm"
                          loading={executeMutation.isPending}
                          disabled={!preview.schemaReady}
                          onClick={handleRequestCloseDay}
                        >
                          <Lock className="w-4 h-4" />
                          <span>
                            {existingRecord
                              ? t('closing.reissueVersionBtn', { version: existingRecord.version + 1 })
                              : t('closing.closeDayBtn')}
                          </span>
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              )}

              {/* Keep PDF ref mounted offscreen when not on step 3 so downloads always work */}
              {step !== 3 && (
                <div className="fixed -left-[9999px] top-0 pointer-events-none" aria-hidden="true">
                  <ArchivePdfDocument
                    ref={livePdfRef}
                    lang={lang}
                    snapshot={liveSnapshot}
                    checksumSha256={existingRecord?.checksum_sha256}
                    sourceLabels={sourceLabels}
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== TAB 2: ENTERPRISE ARCHIVE VAULT ==================== */}
      {activeTab === 'vault' && (
        <div className="space-y-4">
          <Card className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-base font-bold text-navy">{t('closing.vaultCalendarTitle')}</h2>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="text-muted">{t('closing.yearLabel')}:</label>
                <select
                  value={vaultYear}
                  onChange={(e) => setVaultYear(Number(e.target.value))}
                  className="px-2.5 py-1.5 rounded-lg border border-line bg-white font-mono"
                >
                  {[2024, 2025, 2026, 2027, 2028].map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <label className="text-muted">{t('closing.monthLabel')}:</label>
                <select
                  value={vaultMonth}
                  onChange={(e) => setVaultMonth(Number(e.target.value))}
                  className="px-2.5 py-1.5 rounded-lg border border-line bg-white font-mono"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>
                      {String(m).padStart(2, '0')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Calendar Grid */}
            <div className="grid grid-cols-7 sm:grid-cols-10 gap-1.5">
              {monthDays.map((day) => {
                const rec = monthCloseMap.get(day);
                const dayNum = day.slice(8);
                const cls = !rec
                  ? 'bg-slate-50 border-slate-200 text-slate-600'
                  : rec.needs_rearchive
                  ? 'bg-rose-50 border-rose-400 text-rose-900 ring-1 ring-rose-400'
                  : rec.status === 'approved'
                  ? 'bg-emerald-100 border-emerald-400 text-emerald-950'
                  : 'bg-amber-100 border-amber-400 text-amber-950';
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => {
                      if (rec) {
                        setViewingRecord(rec);
                      } else {
                        setBusinessDate(day);
                        setActiveTab('wizard');
                      }
                    }}
                    className={`p-2 rounded-lg border text-center transition hover:brightness-95 ${cls}`}
                    title={rec ? `${rec.close_code}-v${rec.version}` : t('closing.legendOpen')}
                  >
                    <div className="font-mono font-black text-xs">{dayNum}</div>
                    <div className="text-[9px] truncate">
                      {rec ? `v${rec.version}` : '—'}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-3 text-[11px] text-muted pt-2 border-t border-line">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded bg-emerald-400 inline-block" />
                {t('closing.legendApproved')}
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded bg-amber-400 inline-block" />
                {t('closing.legendClosed')}
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded bg-rose-400 inline-block" />
                {t('closing.legendRearchive')}
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded bg-slate-200 inline-block" />
                {t('closing.legendOpen')}
              </span>
            </div>
          </Card>

          {/* Manager & Accountant Period Exports */}
          {canExportPeriod && (
            <Card className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-navy">{t('closing.periodExportsTitle')}</h3>
                <p className="text-[11px] text-muted">
                  {vaultYear}-{String(vaultMonth).padStart(2, '0')} · {monthCloses.length}{' '}
                  {isAr ? 'يوم مغلق' : 'hari ditutup'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  loading={busyPeriod}
                  disabled={monthCloses.length === 0}
                  onClick={() => void handleMonthlyPdf()}
                >
                  <FileText className="w-4 h-4" />
                  <span>{t('closing.monthlyPdfBtn')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={monthCloses.length === 0}
                  onClick={handleMonthlyExcel}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>{t('closing.monthlyExcelBtn')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyPeriod}
                  disabled={monthCloses.length === 0}
                  onClick={() => void handleMonthlyZip()}
                >
                  <FolderArchive className="w-4 h-4" />
                  <span>{t('closing.monthlyZipBtn')}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={busyPeriod}
                  onClick={() => void handleAnnualZip()}
                >
                  <Download className="w-4 h-4" />
                  <span>{t('closing.annualZipBtn')}</span>
                </Button>
              </div>
            </Card>
          )}

          {/* Closed Days Table */}
          <Card className="space-y-3">
            <h3 className="text-sm font-bold text-navy">{t('closing.closedDaysTableTitle')}</h3>
            {loadingMonthCloses ? (
              <div className="py-12 flex justify-center">
                <Spinner size="md" />
              </div>
            ) : monthCloses.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted">{t('closing.noClosedDaysYet')}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start border-collapse">
                  <thead>
                    <tr className="bg-stone/50 border-b border-line text-navy">
                      <th className="p-2.5 text-start">{t('closing.businessDateLabel')}</th>
                      <th className="p-2.5 text-start">Code</th>
                      <th className="p-2.5 text-start">{t('common.status')}</th>
                      <th className="p-2.5 text-end">{t('closing.totalCollectedLabel')}</th>
                      <th className="p-2.5 text-end">{t('closing.varianceLabel')}</th>
                      <th className="p-2.5 text-start">{t('closing.closedByLabel')}</th>
                      <th className="p-2.5 text-end">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {monthCloses.map((rec) => (
                      <tr key={rec.id} className="hover:bg-mist/40">
                        <td className="p-2.5 font-mono font-bold">{formatDateHuman(rec.business_date, lang)}</td>
                        <td className="p-2.5 font-mono">
                          {rec.close_code}-v{rec.version}
                        </td>
                        <td className="p-2.5">
                          <div className="flex flex-wrap gap-1">
                            <Badge variant={rec.status === 'approved' ? 'success' : 'warning'}>
                              {rec.status === 'approved'
                                ? t('closing.statusApproved')
                                : t('closing.statusClosed')}
                            </Badge>
                            {rec.needs_rearchive && (
                              <Badge variant="danger">
                                ⚠️ {rec.post_close_edit_count}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="p-2.5 text-end font-mono font-bold">
                          {formatIDR(Number(rec.total_collected || 0))}
                        </td>
                        <td
                          className={`p-2.5 text-end font-mono font-bold ${
                            Number(rec.cash_variance || 0) === 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatIDR(Number(rec.cash_variance || 0))}
                        </td>
                        <td className="p-2.5 text-muted">{rec.closed_by_name || '—'}</td>
                        <td className="p-2.5 text-end">
                          <div className="inline-flex gap-1.5">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => setViewingRecord(rec)}
                            >
                              {t('closing.viewSnapshotBtn')}
                            </Button>
                            {isManager && rec.status === 'closed' && !rec.needs_rearchive && (
                              <Button
                                variant="primary"
                                size="sm"
                                loading={approveMutation.isPending}
                                onClick={() => void handleApprove(rec)}
                              >
                                {t('closing.approveCloseBtn')}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Offscreen period summary PDF source */}
          <div className="fixed -left-[9999px] top-0 pointer-events-none" aria-hidden="true">
            <PeriodSummaryPdfDocument
              ref={periodPdfRef}
              lang={lang}
              title={isAr ? 'تقرير الأرشيف الشهري المجمّع' : 'Laporan Arsip Bulanan'}
              periodLabel={`${vaultYear}-${String(vaultMonth).padStart(2, '0')}`}
              dailyCloses={monthCloses}
            />
          </div>
        </div>
      )}

      {/* Frozen Snapshot Viewer Modal */}
      <Modal
        isOpen={Boolean(viewingRecord)}
        onClose={() => setViewingRecord(null)}
        title={
          viewingRecord
            ? `${viewingRecord.close_code}-v${viewingRecord.version} · ${viewingRecord.business_date}`
            : ''
        }
        maxWidth="4xl"
        footer={
          viewingRecord && (
            <div className="flex flex-wrap items-center justify-end gap-2 w-full">
              <Button
                variant="primary"
                size="sm"
                loading={busyPdf}
                onClick={() =>
                  void handleDownloadPdf(vaultPdfRef, viewingRecord.snapshot_json, viewingRecord.id)
                }
              >
                <FileText className="w-4 h-4" />
                <span>{t('closing.downloadPdfBtn')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleDownloadExcel(viewingRecord.snapshot_json)}
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>{t('closing.downloadExcelBtn')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={busyZip}
                onClick={() =>
                  void handleDownloadZip(vaultPdfRef, viewingRecord.snapshot_json, viewingRecord.id)
                }
              >
                <FolderArchive className="w-4 h-4" />
                <span>{t('closing.downloadZipBtn')}</span>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setViewingRecord(null)}>
                {t('common.close')}
              </Button>
            </div>
          )
        }
      >
        {viewingRecord && (
          <div className="overflow-x-auto bg-slate-100 p-2 rounded-lg">
            <ArchivePdfDocument
              ref={vaultPdfRef}
              lang={lang}
              snapshot={viewingRecord.snapshot_json}
              checksumSha256={viewingRecord.checksum_sha256}
              sourceLabels={sourceLabels}
            />
          </div>
        )}
      </Modal>

      {/* Confirm Daily Close Dialog */}
      <ConfirmDialog
        isOpen={confirmCloseOpen}
        onClose={() => setConfirmCloseOpen(false)}
        onConfirm={() => void handleExecuteClose()}
        title={t('closing.confirmCloseTitle')}
        message={t('closing.confirmCloseMsg', {
          date: businessDate,
          version: existingRecord ? existingRecord.version + 1 : 1,
        })}
        variant="primary"
        loading={executeMutation.isPending}
      />
    </div>
  );
};
