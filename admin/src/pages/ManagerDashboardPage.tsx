import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  ShieldCheck,
  RefreshCw,
  Users,
  Archive,
  BarChart3,
  Building2,
  Wrench,
  AlertTriangle,
  CheckCircle2,
  Info,
  TrendingUp,
  TrendingDown,
  Wallet,
  BedDouble,
  Clock,
  Activity,
  ChevronDown,
  ChevronUp,
  Database,
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { useToast } from '../components/ui/Toast';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Spinner } from '../components/ui/Spinner';
import { Table, Thead, Tbody, Tr, Th, Td } from '../components/ui/Table';
import { addDaysISO, formatDateHuman, todayISO } from '../lib/dates';
import { formatIDR } from '../lib/money';
import { friendlyError } from '../lib/errors';
import {
  buildCloseComplianceStrip,
  buildGovernanceAlerts,
  computePercentDelta,
  extractAuditDiff,
  resolveManagerPeriodRange,
  summarizeDailyReportMetrics,
  type ManagerPeriodPreset,
} from '../lib/managerDashboardHelpers';
import { useReportBySource, useReportDaily } from '../api/reports';
import { useUnits } from '../api/units';
import { useBookingSources } from '../api/bookings';
import { useUnitBlocks } from '../api/blocks';
import { useManagedStaffList } from '../api/staff';
import {
  fetchDailyCloseByDate,
  useApproveDailyClose,
} from '../api/dailyClose';
import {
  useAuditLogFeed,
  useManagerGovernanceData,
  type ManagerCloseSummaryRow,
} from '../api/managerDashboard';

const AUDIT_TABLES = [
  'all',
  'bookings',
  'payments',
  'daily_closes',
  'staff',
  'units',
  'guests',
  'unit_blocks',
];

const AUDIT_ACTIONS = ['all', 'INSERT', 'UPDATE', 'DELETE'];

export const ManagerDashboardPage: React.FC = () => {
  const { user, staff: currentStaff } = useAuth();
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const today = todayISO();
  const [period, setPeriod] = useState<ManagerPeriodPreset>('7d');
  const [auditTable, setAuditTable] = useState<string>('all');
  const [auditAction, setAuditAction] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState<string>('');
  const [expandedAuditId, setExpandedAuditId] = useState<number | null>(null);
  const [approvingDate, setApprovingDate] = useState<string | null>(null);

  const range = useMemo(
    () => resolveManagerPeriodRange(period, today),
    [period, today]
  );

  // When 'today' is selected, show last 7 days on the trend chart for clarity
  const trendFrom = period === 'today' ? addDaysISO(today, -6) : range.from;

  const {
    data: currentDailyRows = [],
    isLoading: loadingDaily,
    isFetching: fetchingDaily,
  } = useReportDaily(range.from, range.to);
  const { data: prevDailyRows = [] } = useReportDaily(range.prevFrom, range.prevTo);
  const { data: trendDailyRows = [] } = useReportDaily(trendFrom, range.to, {
    enabled: period === 'today',
  });
  const { data: sourceRows = [], isLoading: loadingSourcesReport } = useReportBySource(
    range.from,
    range.to
  );

  const { data: units = [] } = useUnits();
  const { data: bookingSources = [] } = useBookingSources();
  const { data: blocks = [] } = useUnitBlocks();
  const { data: managedStaff = [], isLoading: loadingStaff } = useManagedStaffList();
  const { data: governance, isLoading: loadingGovernance } =
    useManagerGovernanceData(today);
  const { data: auditRows = [], isLoading: loadingAudit } = useAuditLogFeed({
    tableName: auditTable,
    action: auditAction,
    limit: 40,
  });

  const approveCloseMutation = useApproveDailyClose();

  const currentMetrics = useMemo(
    () => summarizeDailyReportMetrics(currentDailyRows),
    [currentDailyRows]
  );
  const prevMetrics = useMemo(
    () => summarizeDailyReportMetrics(prevDailyRows),
    [prevDailyRows]
  );

  const revenueDelta = computePercentDelta(
    currentMetrics.accruedRevenue,
    prevMetrics.accruedRevenue
  );
  const collectedDelta = computePercentDelta(
    currentMetrics.totalCollected,
    prevMetrics.totalCollected
  );
  const occupancyDelta = computePercentDelta(
    currentMetrics.avgOccupancyRate,
    prevMetrics.avgOccupancyRate
  );

  const chartData = useMemo(() => {
    const src = period === 'today' ? trendDailyRows : currentDailyRows;
    return src.map((row) => ({
      day: row.day.slice(5),
      fullDay: row.day,
      revenue: Number(row.revenue || 0),
      collected:
        Number(row.paid_cash || 0) +
        Number(row.paid_transfer || 0) +
        Number(row.paid_app || 0) +
        Number(row.paid_other || 0),
    }));
  }, [period, trendDailyRows, currentDailyRows]);

  const activeBlocksToday = useMemo(
    () => blocks.filter((b) => b.start_date <= today && b.end_date > today),
    [blocks, today]
  );
  const inactiveUnitsCount = useMemo(
    () => units.filter((u) => !u.active).length,
    [units]
  );
  const activeUnitsCount = units.length - inactiveUnitsCount;
  const activeSourcesCount = useMemo(
    () => bookingSources.filter((s) => s.active).length,
    [bookingSources]
  );

  const staffById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of managedStaff) {
      map.set(s.id, s.full_name || s.username || s.id.slice(0, 8));
    }
    return map;
  }, [managedStaff]);

  const staffStats = useMemo(() => {
    const active = managedStaff.filter((s) => s.active);
    const inactive = managedStaff.length - active.length;
    return {
      total: managedStaff.length,
      active: active.length,
      inactive,
      managers: active.filter((s) => s.role === 'manager').length,
      reception: active.filter((s) => s.role === 'reception').length,
      accountants: active.filter((s) => s.role === 'accountant').length,
      tempPasswords: active.filter((s) => s.must_change_password).length,
    };
  }, [managedStaff]);

  const recentCloses = governance?.recentCloses || [];
  const complianceStrip = useMemo(
    () => buildCloseComplianceStrip(today, recentCloses, 7),
    [today, recentCloses]
  );

  const pendingApprovals = useMemo(
    () => recentCloses.filter((c) => c.status === 'closed' && !c.approved_at),
    [recentCloses]
  );
  const needsRearchiveCloses = useMemo(
    () => recentCloses.filter((c) => c.needs_rearchive),
    [recentCloses]
  );
  const varianceCloses = useMemo(
    () => recentCloses.filter((c) => Number(c.cash_variance || 0) !== 0),
    [recentCloses]
  );
  const totalAbsVariance = useMemo(
    () =>
      varianceCloses.reduce(
        (acc, c) => acc + Math.abs(Number(c.cash_variance || 0)),
        0
      ),
    [varianceCloses]
  );

  const alerts = useMemo(
    () =>
      buildGovernanceAlerts({
        unapprovedClosesCount: pendingApprovals.length,
        needsRearchiveCount: needsRearchiveCloses.length,
        cashVarianceClosesCount: varianceCloses.length,
        totalAbsCashVariance: totalAbsVariance,
        needsReviewCount: governance?.needsReviewBookings.length || 0,
        overdueCheckoutsCount: governance?.overdueBookings.length || 0,
        activeBlocksCount: activeBlocksToday.length,
        inactiveUnitsCount,
        tempPasswordsCount: staffStats.tempPasswords,
      }),
    [
      pendingApprovals.length,
      needsRearchiveCloses.length,
      varianceCloses.length,
      totalAbsVariance,
      governance,
      activeBlocksToday.length,
      inactiveUnitsCount,
      staffStats.tempPasswords,
    ]
  );

  const filteredAuditRows = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditRows;
    return auditRows.filter((row) => {
      const actorName = (row.actor ? staffById.get(row.actor) : '') || '';
      return (
        actorName.toLowerCase().includes(q) ||
        row.table_name.toLowerCase().includes(q) ||
        row.row_id.toLowerCase().includes(q) ||
        row.action.toLowerCase().includes(q)
      );
    });
  }, [auditRows, auditSearch, staffById]);

  const totalSourceRevenue = useMemo(
    () => sourceRows.reduce((sum, r) => sum + Number(r.revenue || 0), 0),
    [sourceRows]
  );

  const receivablesTotal =
    (governance?.openReceivables.directTotal || 0) +
    (governance?.openReceivables.otaTotal || 0);

  const handleRefreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['manager-dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['report-daily'] });
    void queryClient.invalidateQueries({ queryKey: ['report-source'] });
    void queryClient.invalidateQueries({ queryKey: ['units'] });
    void queryClient.invalidateQueries({ queryKey: ['booking-sources'] });
    void queryClient.invalidateQueries({ queryKey: ['staff'] });
    void queryClient.invalidateQueries({ queryKey: ['blocks'] });
    showToast('success', t('managerDashboard.cacheRefreshedToast'));
  };

  const handleRefreshFullCache = () => {
    void queryClient.invalidateQueries();
    showToast('success', t('managerDashboard.cacheRefreshedToast'));
  };

  const handleApproveClose = async (row: ManagerCloseSummaryRow) => {
    setApprovingDate(row.business_date);
    try {
      const fullRecord = await fetchDailyCloseByDate(row.business_date);
      if (!fullRecord) return;
      await approveCloseMutation.mutateAsync({
        record: fullRecord,
        approverId: user?.id || null,
        approverName: currentStaff?.full_name || currentStaff?.username || 'Manager',
      });
      void queryClient.invalidateQueries({ queryKey: ['manager-dashboard'] });
      showToast('success', t('managerDashboard.approvedSuccessToast'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    } finally {
      setApprovingDate(null);
    }
  };

  const renderDeltaBadge = (delta: number | null) => {
    if (delta === null) return null;
    const positive = delta >= 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 text-[11px] font-bold px-1.5 py-0.5 rounded-full font-mono ${
          positive
            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            : 'bg-rose-50 text-rose-700 border border-rose-200'
        }`}
        dir="ltr"
      >
        {positive ? (
          <TrendingUp className="w-3 h-3" />
        ) : (
          <TrendingDown className="w-3 h-3" />
        )}
        {positive ? '+' : ''}
        {delta}%
      </span>
    );
  };

  const formatDateTimeShort = (iso: string | null) => {
    if (!iso) return t('managerDashboard.neverLoggedIn');
    try {
      return new Date(iso).toLocaleString(lang === 'ar' ? 'ar-SA' : 'id-ID', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso.slice(0, 16);
    }
  };

  const alertMessage = (alert: (typeof alerts)[number]): string => {
    switch (alert.code) {
      case 'needs_rearchive':
        return t('managerDashboard.alertNeedsRearchive', { count: alert.count });
      case 'cash_variance':
        return t('managerDashboard.alertCashVariance', {
          count: alert.count,
          amount: formatIDR(alert.detailValue || 0),
        });
      case 'unapproved_closes':
        return t('managerDashboard.alertUnapprovedCloses', { count: alert.count });
      case 'overdue_checkouts':
        return t('managerDashboard.alertOverdueCheckouts', { count: alert.count });
      case 'needs_review':
        return t('managerDashboard.alertNeedsReview', { count: alert.count });
      case 'maintenance_blocks':
        return t('managerDashboard.alertMaintenance', { count: alert.count });
      case 'temp_passwords':
        return t('managerDashboard.alertTempPasswords', { count: alert.count });
      default:
        return '';
    }
  };

  const latestClosedDate = recentCloses[0]?.business_date || null;

  return (
    <div className="space-y-5 w-full text-start">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-black text-navy tracking-tight flex items-center gap-2">
              <ShieldCheck className="w-6 h-6 text-gold" />
              <span>{t('managerDashboard.title')}</span>
            </h1>
            <Badge variant="gold" className="text-[11px]">
              {t('managerDashboard.managerOnlyBadge')}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-muted">
            {t('managerDashboard.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Period Switcher */}
          <div className="flex items-center gap-1 bg-white border border-line rounded-lg p-1 shadow-sm">
            {(['today', '7d', 'month'] as ManagerPeriodPreset[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                  period === p
                    ? 'bg-navy text-white shadow-sm'
                    : 'text-muted hover:text-navy'
                }`}
              >
                {p === 'today'
                  ? t('managerDashboard.periodToday')
                  : p === '7d'
                  ? t('managerDashboard.period7d')
                  : t('managerDashboard.periodMonth')}
              </button>
            ))}
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefreshAll}
            loading={fetchingDaily}
            className="flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('managerDashboard.refreshAll')}</span>
          </Button>
        </div>
      </div>

      {/* Quick Manager Shortcuts */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
        {[
          { to: '/settings?tab=staff', label: t('managerDashboard.shortcutStaff'), icon: Users },
          { to: '/closing', label: t('managerDashboard.shortcutClosing'), icon: Archive },
          { to: '/reports', label: t('managerDashboard.shortcutReports'), icon: BarChart3 },
          { to: '/reports/units', label: t('managerDashboard.shortcutUnitRevenue'), icon: Building2 },
          { to: '/settings?tab=blocks', label: t('managerDashboard.shortcutBlocks'), icon: Wrench },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-line hover:border-gold hover:bg-gold/5 text-xs font-semibold text-navy shadow-sm transition-colors"
            >
              <Icon className="w-3.5 h-3.5 text-gold-text" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>

      {/* Executive KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        {/* Accrued Revenue */}
        <div className="bg-white rounded-xl border border-line shadow-sm p-4 sm:p-5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              {t('managerDashboard.kpiAccruedRevenue')}
            </span>
            <span className="p-2 rounded-lg bg-navy/10 text-navy">
              <TrendingUp className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-navy font-mono">
            {loadingDaily ? '…' : formatIDR(currentMetrics.accruedRevenue)}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {renderDeltaBadge(revenueDelta)}
            <span className="text-[11px] text-muted">
              {t('managerDashboard.vsPrevPeriod')}
            </span>
          </div>
        </div>

        {/* Total Collected */}
        <div className="bg-white rounded-xl border border-line shadow-sm p-4 sm:p-5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              {t('managerDashboard.kpiCollected')}
            </span>
            <span className="p-2 rounded-lg bg-success/15 text-success">
              <Wallet className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-success font-mono">
            {loadingDaily ? '…' : formatIDR(currentMetrics.totalCollected)}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-mono">
            {renderDeltaBadge(collectedDelta)}
            <span className="px-1.5 py-0.5 rounded bg-stone/50 text-ink">
              {t('managerDashboard.cashLabel')}: {formatIDR(currentMetrics.paidCash)}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-stone/50 text-ink">
              {t('managerDashboard.transferLabel')}: {formatIDR(currentMetrics.paidTransfer)}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800">
              {t('managerDashboard.appLabel')}: {formatIDR(currentMetrics.paidApp)}
            </span>
          </div>
        </div>

        {/* Occupancy / ADR / RevPAR */}
        <div className="bg-white rounded-xl border border-line shadow-sm p-4 sm:p-5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              {t('managerDashboard.kpiOccupancy')}
            </span>
            <span className="p-2 rounded-lg bg-gold/15 text-gold-text">
              <BedDouble className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-ink font-mono">
            {loadingDaily ? '…' : `${currentMetrics.avgOccupancyRate}%`}
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted font-mono">
            {renderDeltaBadge(occupancyDelta)}
            <span>ADR: {formatIDR(currentMetrics.adr)}</span>
            <span>• RevPAR: {formatIDR(currentMetrics.revpar)}</span>
          </div>
        </div>

        {/* Open Receivables */}
        <Link
          to="/bookings"
          className="bg-white rounded-xl border border-line hover:border-danger/40 shadow-sm p-4 sm:p-5 space-y-2 transition-colors block"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">
              {t('managerDashboard.kpiReceivables')}
            </span>
            <span className="p-2 rounded-lg bg-danger/15 text-danger">
              <Clock className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-danger font-mono">
            {loadingGovernance ? '…' : formatIDR(receivablesTotal)}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-semibold">
            <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-800 font-mono">
              {t('managerDashboard.directDebtsLabel', {
                count: governance?.openReceivables.directCount || 0,
              })}
              : {formatIDR(governance?.openReceivables.directTotal || 0)}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-mono">
              {t('managerDashboard.otaReceivablesLabel', {
                count: governance?.openReceivables.otaCount || 0,
              })}
              : {formatIDR(governance?.openReceivables.otaTotal || 0)}
            </span>
          </div>
        </Link>
      </div>

      {/* Governance Alerts & Daily Close Compliance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Actionable Alerts */}
        <Card>
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold text-navy flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-gold" />
              <span>{t('managerDashboard.alertsTitle')}</span>
            </h2>
            {alerts.length > 0 && (
              <Badge variant="danger">{alerts.length}</Badge>
            )}
          </div>

          {loadingGovernance ? (
            <div className="py-10 flex justify-center">
              <Spinner />
            </div>
          ) : alerts.length === 0 ? (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-emerald-900 text-sm">
                  {t('managerDashboard.alertsClearTitle')}
                </div>
                <p className="text-xs text-emerald-800 mt-0.5">
                  {t('managerDashboard.alertsClearDesc')}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {alerts.map((alert) => {
                const style =
                  alert.severity === 'critical'
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : alert.severity === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-sky-50 border-sky-200 text-sky-900';
                const badgeVariant =
                  alert.severity === 'critical'
                    ? 'danger'
                    : alert.severity === 'warning'
                    ? 'warning'
                    : 'navy';
                const sevLabel =
                  alert.severity === 'critical'
                    ? t('managerDashboard.severityCritical')
                    : alert.severity === 'warning'
                    ? t('managerDashboard.severityWarning')
                    : t('managerDashboard.severityInfo');
                return (
                  <div
                    key={alert.id}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${style}`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {alert.severity === 'info' ? (
                        <Info className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <Badge variant={badgeVariant} className="text-[10px]">
                          {sevLabel}
                        </Badge>
                        <p className="text-xs font-semibold">{alertMessage(alert)}</p>
                      </div>
                    </div>
                    <Link
                      to={alert.to}
                      className="shrink-0 px-2.5 py-1.5 rounded-lg bg-white border border-line text-navy hover:bg-navy hover:text-white text-xs font-bold transition-colors"
                    >
                      {t('managerDashboard.viewAction')}
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Daily Close Compliance + Pending Approvals + Needs Review */}
        <Card className="space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-base font-bold text-navy flex items-center gap-2">
                <Archive className="w-4 h-4 text-gold" />
                <span>{t('managerDashboard.complianceTitle')}</span>
              </h2>
              <Link
                to="/closing"
                className="text-xs font-bold text-navy hover:text-gold-text underline"
              >
                {t('nav.closing')}
              </Link>
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {complianceStrip.map((day) => {
                const pillClass =
                  day.status === 'approved'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : day.status === 'needs_rearchive'
                    ? 'bg-rose-50 border-rose-300 text-rose-800'
                    : day.status === 'pending_approval'
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-stone/30 border-line text-muted';
                const statusLabel =
                  day.status === 'approved'
                    ? t('managerDashboard.statusApproved')
                    : day.status === 'needs_rearchive'
                    ? t('managerDashboard.statusRearchive')
                    : day.status === 'pending_approval'
                    ? t('managerDashboard.statusPending')
                    : t('managerDashboard.statusOpen');
                return (
                  <Link
                    key={day.date}
                    to="/closing"
                    title={`${day.date} — ${statusLabel}`}
                    className={`rounded-lg border p-1.5 text-center transition hover:brightness-95 ${pillClass}`}
                  >
                    <div className="text-[10px] font-mono font-bold">
                      {day.date.slice(8)}
                    </div>
                    <div className="text-[9px] font-semibold truncate mt-0.5">
                      {day.status === 'approved'
                        ? '✓'
                        : day.status === 'needs_rearchive'
                        ? '!'
                        : day.status === 'pending_approval'
                        ? '⏳'
                        : '○'}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Pending Approvals */}
          <div className="border-t border-line pt-3">
            <h3 className="text-xs font-bold text-navy mb-2">
              {t('managerDashboard.pendingApprovalsTitle')} ({pendingApprovals.length})
            </h3>
            {pendingApprovals.length === 0 ? (
              <p className="text-xs text-muted">{t('managerDashboard.noPendingApprovals')}</p>
            ) : (
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {pendingApprovals.map((c) => (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-lg bg-amber-50/60 border border-amber-200 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-ink font-mono">
                        {formatDateHuman(c.business_date, lang)} • v{c.version}
                      </div>
                      <div className="text-[11px] text-muted truncate">
                        {c.closed_by_name || '—'}
                        {Number(c.cash_variance) !== 0 && (
                          <span className="ms-2 text-danger font-bold font-mono">
                            {t('managerDashboard.varianceShort', {
                              amount: formatIDR(Number(c.cash_variance)),
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={approvingDate === c.business_date}
                      onClick={() => void handleApproveClose(c)}
                    >
                      {t('managerDashboard.approveNowBtn')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Needs Review Bookings */}
          <div className="border-t border-line pt-3">
            <h3 className="text-xs font-bold text-navy mb-2">
              {t('managerDashboard.needsReviewTitle')} ({governance?.needsReviewBookings.length || 0})
            </h3>
            {!governance?.needsReviewBookings.length ? (
              <p className="text-xs text-muted">{t('managerDashboard.noNeedsReview')}</p>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {governance.needsReviewBookings.slice(0, 6).map((b) => (
                  <Link
                    key={b.id}
                    to={`/bookings/${b.id}`}
                    className="p-2 rounded-lg bg-stone/25 hover:bg-stone/50 border border-line flex items-center justify-between gap-2 text-xs transition-colors"
                  >
                    <span className="truncate font-semibold text-ink">
                      <span className="font-mono text-navy me-1.5">{b.code}</span>
                      {b.guest_name || '—'}
                    </span>
                    <span className="text-[11px] text-muted font-mono shrink-0">
                      {b.unit_name}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Performance Visuals */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Revenue & Collected Trend */}
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <h2 className="text-base font-bold text-navy flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-gold" />
              <span>{t('managerDashboard.trendChartTitle')}</span>
            </h2>
            {period === 'today' && (
              <span className="text-[11px] text-muted">
                {t('managerDashboard.trendChartNote7d')}
              </span>
            )}
          </div>
          <div className="h-64 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="mgrRevGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#163B6B" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#163B6B" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="mgrColGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2E7D4F" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#2E7D4F" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickFormatter={(v) => `${Math.round(Number(v) / 1000000)}M`}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatIDR(Number(value || 0)),
                    name === 'revenue'
                      ? t('managerDashboard.kpiAccruedRevenue')
                      : t('managerDashboard.kpiCollected'),
                  ]}
                  labelFormatter={(label, payload) =>
                    payload?.[0]?.payload?.fullDay || String(label)
                  }
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#163B6B"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#mgrRevGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="collected"
                  stroke="#2E7D4F"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#mgrColGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Channel Distribution */}
        <Card>
          <h2 className="text-base font-bold text-navy mb-3">
            {t('managerDashboard.channelMixTitle')}
          </h2>
          {loadingSourcesReport ? (
            <div className="py-12 flex justify-center">
              <Spinner />
            </div>
          ) : sourceRows.length === 0 ? (
            <p className="text-xs text-muted py-8 text-center">
              {t('managerDashboard.noChannelData')}
            </p>
          ) : (
            <div className="space-y-3">
              {sourceRows.map((row) => {
                const share =
                  totalSourceRevenue > 0
                    ? Math.round((Number(row.revenue || 0) / totalSourceRevenue) * 1000) / 10
                    : 0;
                return (
                  <div key={row.source_code} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-1.5 font-semibold text-ink truncate">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: row.color || '#163B6B' }}
                        />
                        <span className="truncate">{row.label}</span>
                      </span>
                      <span className="font-mono font-bold text-navy shrink-0">
                        {share}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-stone/50 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, share)}%`,
                          backgroundColor: row.color || '#163B6B',
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-muted font-mono">
                      <span>{formatIDR(Number(row.revenue || 0))}</span>
                      <span>
                        {t('managerDashboard.channelBookingsCount', {
                          count: row.bookings || 0,
                        })}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Team Access Summary & System Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Staff Summary */}
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <h2 className="text-base font-bold text-navy flex items-center gap-2">
              <Users className="w-4 h-4 text-gold" />
              <span>{t('managerDashboard.staffSummaryTitle')}</span>
            </h2>
            <Link
              to="/settings?tab=staff"
              className="px-2.5 py-1 rounded-lg bg-navy/10 text-navy hover:bg-navy hover:text-white text-xs font-bold transition-colors"
            >
              {t('managerDashboard.manageStaffBtn')}
            </Link>
          </div>

          <div className="flex items-center gap-2 flex-wrap mb-3 text-xs">
            <Badge variant="success">
              {t('managerDashboard.activeStaffLabel')}: {staffStats.active}
            </Badge>
            <Badge variant="default">
              {t('managerDashboard.inactiveStaffLabel')}: {staffStats.inactive}
            </Badge>
            <Badge variant="gold">
              {t('role.manager')}: {staffStats.managers}
            </Badge>
            <Badge variant="navy">
              {t('role.reception')}: {staffStats.reception}
            </Badge>
            <Badge variant="default">
              {t('role.accountant')}: {staffStats.accountants}
            </Badge>
          </div>

          {loadingStaff ? (
            <div className="py-8 flex justify-center">
              <Spinner />
            </div>
          ) : (
            <Table>
              <Thead>
                <Tr>
                  <Th>{t('managerDashboard.colStaffName')}</Th>
                  <Th>{t('managerDashboard.colUsername')}</Th>
                  <Th>{t('managerDashboard.colRole')}</Th>
                  <Th>{t('managerDashboard.colLastLogin')}</Th>
                  <Th>{t('managerDashboard.colPwStatus')}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {managedStaff.map((member) => (
                  <Tr key={member.id}>
                    <Td className="font-semibold text-ink">{member.full_name}</Td>
                    <Td className="font-mono text-xs text-muted">
                      {member.username || '—'}
                    </Td>
                    <Td>
                      <Badge
                        variant={
                          member.role === 'manager'
                            ? 'gold'
                            : member.role === 'accountant'
                            ? 'success'
                            : 'navy'
                        }
                      >
                        {t(`role.${member.role}`)}
                      </Badge>
                    </Td>
                    <Td className="text-xs text-muted font-mono">
                      {formatDateTimeShort(member.last_login_at)}
                    </Td>
                    <Td>
                      {!member.active ? (
                        <Badge variant="danger">
                          {t('managerDashboard.inactiveStaffLabel')}
                        </Badge>
                      ) : member.must_change_password ? (
                        <Badge variant="warning">
                          {t('managerDashboard.pwTempBadge')}
                        </Badge>
                      ) : (
                        <Badge variant="success">
                          {t('managerDashboard.pwOkBadge')}
                        </Badge>
                      )}
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          )}
        </Card>

        {/* System Health & Diagnostics */}
        <Card className="space-y-3">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Database className="w-4 h-4 text-gold" />
            <span>{t('managerDashboard.systemHealthTitle')}</span>
          </h2>

          <div className="space-y-2 text-xs">
            <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
              <span className="font-semibold text-emerald-950">
                {t('managerDashboard.healthDatabase')}
              </span>
              <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                {t('managerDashboard.healthOnline')}
              </span>
            </div>

            <div className="p-2.5 rounded-lg bg-stone/25 border border-line flex items-center justify-between">
              <span className="text-muted font-medium">
                {t('managerDashboard.healthUnits')}
              </span>
              <span className="font-mono font-bold text-navy">
                {activeUnitsCount} / {units.length}
              </span>
            </div>

            <div className="p-2.5 rounded-lg bg-stone/25 border border-line flex items-center justify-between">
              <span className="text-muted font-medium">
                {t('managerDashboard.healthSources')}
              </span>
              <span className="font-mono font-bold text-navy">
                {activeSourcesCount} / {bookingSources.length}
              </span>
            </div>

            <div className="p-2.5 rounded-lg bg-stone/25 border border-line flex items-center justify-between">
              <span className="text-muted font-medium">
                {t('managerDashboard.healthBlocks')}
              </span>
              <span className="font-mono font-bold text-ink">
                {activeBlocksToday.length}
              </span>
            </div>

            <div className="p-2.5 rounded-lg bg-stone/25 border border-line flex items-center justify-between">
              <span className="text-muted font-medium">
                {t('managerDashboard.healthArchives')}
              </span>
              <span className="font-mono font-bold text-navy">
                {governance?.archivesCount || 0}
              </span>
            </div>

            <div className="text-[11px] text-muted pt-1">
              {latestClosedDate
                ? t('managerDashboard.latestCloseLabel', { date: latestClosedDate })
                : t('managerDashboard.noCloseYet')}
            </div>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefreshFullCache}
            className="w-full flex items-center justify-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('managerDashboard.refreshCacheBtn')}</span>
          </Button>
        </Card>
      </div>

      {/* Live Audit Trail */}
      <Card>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Activity className="w-4 h-4 text-gold" />
            <span>{t('managerDashboard.auditTitle')}</span>
          </h2>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <Select
              value={auditTable}
              onChange={(e) => setAuditTable(e.target.value)}
              className="text-xs sm:w-40"
              aria-label={t('managerDashboard.auditTableFilter')}
            >
              {AUDIT_TABLES.map((tbl) => (
                <option key={tbl} value={tbl}>
                  {tbl === 'all' ? t('managerDashboard.auditAllTables') : tbl}
                </option>
              ))}
            </Select>

            <Select
              value={auditAction}
              onChange={(e) => setAuditAction(e.target.value)}
              className="text-xs sm:w-36"
              aria-label={t('managerDashboard.auditActionFilter')}
            >
              {AUDIT_ACTIONS.map((act) => (
                <option key={act} value={act}>
                  {act === 'all' ? t('managerDashboard.auditAllActions') : act}
                </option>
              ))}
            </Select>

            <Input
              type="search"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder={t('managerDashboard.auditSearchPlaceholder')}
              className="text-xs sm:w-56"
            />
          </div>
        </div>

        {loadingAudit ? (
          <div className="py-12 flex justify-center">
            <Spinner />
          </div>
        ) : filteredAuditRows.length === 0 ? (
          <p className="text-xs text-muted py-10 text-center">
            {t('managerDashboard.auditEmpty')}
          </p>
        ) : (
          <Table>
            <Thead>
              <Tr>
                <Th>{t('managerDashboard.auditColTime')}</Th>
                <Th>{t('managerDashboard.auditColActor')}</Th>
                <Th>{t('managerDashboard.auditColAction')}</Th>
                <Th>{t('managerDashboard.auditColTable')}</Th>
                <Th>{t('managerDashboard.auditColRow')}</Th>
                <Th>{t('managerDashboard.auditColChanges')}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {filteredAuditRows.map((row) => {
                const diffs = extractAuditDiff(row.old_data, row.new_data);
                const isExpanded = expandedAuditId === row.id;
                const actorName = row.actor
                  ? staffById.get(row.actor) || row.actor.slice(0, 8)
                  : t('managerDashboard.auditSystemActor');
                const actionVariant =
                  row.action === 'INSERT'
                    ? 'success'
                    : row.action === 'DELETE'
                    ? 'danger'
                    : 'navy';

                return (
                  <React.Fragment key={row.id}>
                    <Tr>
                      <Td className="font-mono text-[11px] text-muted whitespace-nowrap">
                        {formatDateTimeShort(row.at)}
                      </Td>
                      <Td className="font-semibold text-xs text-ink whitespace-nowrap">
                        {actorName}
                      </Td>
                      <Td>
                        <Badge variant={actionVariant} className="text-[10px]">
                          {row.action}
                        </Badge>
                      </Td>
                      <Td className="font-mono text-xs text-navy">{row.table_name}</Td>
                      <Td className="font-mono text-[11px] text-muted max-w-[140px] truncate">
                        {row.row_id}
                      </Td>
                      <Td>
                        {diffs.length === 0 ? (
                          <span className="text-[11px] text-muted">
                            {t('managerDashboard.auditNoChanges')}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAuditId((prev) =>
                                prev === row.id ? null : row.id
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-stone/40 hover:bg-stone text-navy text-[11px] font-bold transition-colors"
                          >
                            {isExpanded ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" />
                                {t('managerDashboard.auditHideDiff')}
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-3.5 h-3.5" />
                                {t('managerDashboard.auditViewDiff', {
                                  count: diffs.length,
                                })}
                              </>
                            )}
                          </button>
                        )}
                      </Td>
                    </Tr>
                    {isExpanded && (
                      <Tr className="bg-stone/20">
                        <Td colSpan={6} className="p-3">
                          <div className="grid grid-cols-1 gap-1.5 text-[11px] font-mono max-h-64 overflow-y-auto">
                            <div className="grid grid-cols-3 gap-2 font-sans font-bold text-muted px-2 pb-1 border-b border-line">
                              <span>{t('managerDashboard.auditFieldLabel')}</span>
                              <span>{t('managerDashboard.auditBeforeLabel')}</span>
                              <span>{t('managerDashboard.auditAfterLabel')}</span>
                            </div>
                            {diffs.map((d) => (
                              <div
                                key={d.field}
                                className="grid grid-cols-3 gap-2 px-2 py-1 rounded bg-white border border-line/60"
                              >
                                <span className="font-bold text-navy truncate">
                                  {d.field}
                                </span>
                                <span className="text-rose-700 break-all">
                                  {d.before}
                                </span>
                                <span className="text-emerald-700 break-all">
                                  {d.after}
                                </span>
                              </div>
                            ))}
                          </div>
                        </Td>
                      </Tr>
                    )}
                  </React.Fragment>
                );
              })}
            </Tbody>
          </Table>
        )}
      </Card>
    </div>
  );
};
