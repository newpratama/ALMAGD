import React, { useMemo, useState } from 'react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  Globe,
  Building2,
  CreditCard,
  Activity,
  Megaphone,
  RefreshCw,
  Download,
  Plus,
  AlertTriangle,
  CheckCircle2,
  TrendingUp,
  Users,
  Store,
  Trash2,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  CalendarClock,
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { useToast } from '../components/ui/Toast';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Textarea } from '../components/ui/Textarea';
import { Field } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';
import { MoneyInput } from '../components/ui/MoneyInput';
import { Spinner } from '../components/ui/Spinner';
import { Table, Thead, Tbody, Tr, Th, Td } from '../components/ui/Table';
import { addDaysISO, todayISO } from '../lib/dates';
import { formatIDR } from '../lib/money';
import { friendlyError } from '../lib/errors';
import { buildWhatsappUrl } from '../lib/whatsapp';
import {
  BUSINESS_TYPE_COLORS,
  DEFAULT_TENANT_MODULES,
  classifyTenantHealth,
  computePlatformAnalytics,
  daysUntilExpiry,
  exportPlatformExcelReport,
  generateNextTenantCode,
  getTenantLastActivityIso,
  slugifyCompanyName,
  type BillingCycle,
  type BusinessType,
  type PlatformTenant,
  type TenantModules,
  type TenantPaymentStatus,
  type TenantPlan,
  type TenantStatus,
} from '../lib/platformHelpers';
import {
  useCreatePlatformAnnouncement,
  useCreateTenant,
  useCreateTenantInvoice,
  useDeletePlatformAnnouncement,
  useMarkInvoicePaid,
  usePlatformAnnouncements,
  usePlatformTenants,
  useRenewTenantSubscription,
  useTenantInvoices,
  useTogglePlatformAnnouncement,
  useUpdateTenant,
  type TenantInput,
} from '../api/platform';

type PlatformTab = 'overview' | 'companies' | 'billing' | 'usage' | 'announcements';

const BUSINESS_TYPES: BusinessType[] = [
  'hotel',
  'villa_complex',
  'resort',
  'restaurant',
  'cafe',
  'apartments',
  'other',
];

const TENANT_STATUSES: TenantStatus[] = [
  'active',
  'trial',
  'suspended',
  'expired',
  'archived',
];

const TENANT_PLANS: TenantPlan[] = ['starter', 'pro', 'enterprise', 'custom'];

const MODULE_KEYS: Array<{ key: keyof TenantModules; labelKey: string }> = [
  { key: 'calendar', labelKey: 'platform.modCalendar' },
  { key: 'closing', labelKey: 'platform.modClosing' },
  { key: 'attendance', labelKey: 'platform.modAttendance' },
  { key: 'reports', labelKey: 'platform.modReports' },
  { key: 'ota_reconcile', labelKey: 'platform.modOta' },
  { key: 'whatsapp', labelKey: 'platform.modWhatsapp' },
  { key: 'accountant_role', labelKey: 'platform.modAccountant' },
];

function createEmptyForm(existingCodes: string[], today: string): TenantInput {
  const code = generateNextTenantCode(existingCodes);
  return {
    code,
    name: '',
    slug: code.toLowerCase(),
    business_type: 'restaurant',
    status: 'active',
    plan: 'pro',
    billing_cycle: 'monthly',
    monthly_price: 1000000,
    currency: 'IDR',
    country: 'Indonesia',
    city: '',
    branches_count: 1,
    units_capacity: 20,
    max_staff: 10,
    owner_name: '',
    owner_phone: '',
    owner_email: '',
    custom_domain: '',
    subscription_start: today,
    subscription_end: addDaysISO(today, 30),
    payment_status: 'paid',
    modules: { ...DEFAULT_TENANT_MODULES },
    notes: '',
  };
}

export const PlatformAdminPage: React.FC = () => {
  const { user } = useAuth();
  const { t, lang } = useI18n();
  const { showToast } = useToast();

  const today = todayISO();
  const [activeTab, setActiveTab] = useState<PlatformTab>('overview');

  // Filters
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterPlan, setFilterPlan] = useState<string>('all');

  // Add / Edit Company Modal
  const [isCompanyModalOpen, setIsCompanyModalOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<PlatformTenant | null>(null);
  const [companyForm, setCompanyForm] = useState<TenantInput>(() =>
    createEmptyForm([], today)
  );

  // Renew Modal
  const [renewTenant, setRenewTenant] = useState<PlatformTenant | null>(null);
  const [renewMonths, setRenewMonths] = useState<number>(1);
  const [renewAmount, setRenewAmount] = useState<number>(0);
  const [renewMethod, setRenewMethod] = useState<string>('transfer');
  const [renewNotes, setRenewNotes] = useState<string>('');

  // Invoice Modal
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
  const [invTenantId, setInvTenantId] = useState('');
  const [invNo, setInvNo] = useState('');
  const [invAmount, setInvAmount] = useState(0);
  const [invFrom, setInvFrom] = useState(today);
  const [invTo, setInvTo] = useState(addDaysISO(today, 30));
  const [invStatus, setInvStatus] = useState<'paid' | 'pending' | 'overdue'>('pending');
  const [invMethod, setInvMethod] = useState('transfer');
  const [invNotes, setInvNotes] = useState('');

  // Announcement Modal
  const [isAnnModalOpen, setIsAnnModalOpen] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annSeverity, setAnnSeverity] = useState<'info' | 'warning' | 'maintenance' | 'release'>('info');
  const [annTarget, setAnnTarget] = useState('all');
  const [annExpires, setAnnExpires] = useState('');

  // Data queries
  const {
    data: tenants = [],
    isLoading: loadingTenants,
    isFetching: fetchingTenants,
    refetch: refetchTenants,
  } = usePlatformTenants();
  const { data: invoices = [], isLoading: loadingInvoices, refetch: refetchInvoices } =
    useTenantInvoices();
  const { data: announcements = [], isLoading: loadingAnns } =
    usePlatformAnnouncements(false);

  // Mutations
  const createTenantMut = useCreateTenant();
  const updateTenantMut = useUpdateTenant();
  const renewMut = useRenewTenantSubscription();
  const createInvMut = useCreateTenantInvoice();
  const markPaidMut = useMarkInvoicePaid();
  const createAnnMut = useCreatePlatformAnnouncement();
  const toggleAnnMut = useTogglePlatformAnnouncement();
  const deleteAnnMut = useDeletePlatformAnnouncement();

  const analytics = useMemo(
    () => computePlatformAnalytics(tenants, invoices, today),
    [tenants, invoices, today]
  );

  const tenantNameById = useMemo(
    () => new Map(tenants.map((x) => [x.id, x.name])),
    [tenants]
  );

  const typeLabel = (type: BusinessType): string => {
    switch (type) {
      case 'hotel':
        return t('platform.typeHotel');
      case 'villa_complex':
        return t('platform.typeVillaComplex');
      case 'resort':
        return t('platform.typeResort');
      case 'restaurant':
        return t('platform.typeRestaurant');
      case 'cafe':
        return t('platform.typeCafe');
      case 'apartments':
        return t('platform.typeApartments');
      default:
        return t('platform.typeOther');
    }
  };

  const planLabel = (plan: TenantPlan): string => {
    switch (plan) {
      case 'starter':
        return t('platform.planStarter');
      case 'pro':
        return t('platform.planPro');
      case 'enterprise':
        return t('platform.planEnterprise');
      default:
        return t('platform.planCustom');
    }
  };

  const statusBadge = (status: TenantStatus) => {
    const map: Record<TenantStatus, { v: 'success' | 'gold' | 'danger' | 'warning' | 'default'; k: string }> = {
      active: { v: 'success', k: 'platform.statusActive' },
      trial: { v: 'gold', k: 'platform.statusTrial' },
      suspended: { v: 'danger', k: 'platform.statusSuspended' },
      expired: { v: 'warning', k: 'platform.statusExpired' },
      archived: { v: 'default', k: 'platform.statusArchived' },
    };
    const m = map[status];
    return <Badge variant={m.v}>{t(m.k)}</Badge>;
  };

  const healthBadge = (tenant: PlatformTenant) => {
    const h = classifyTenantHealth(tenant, today);
    const map = {
      healthy: { v: 'success' as const, k: 'platform.healthHealthy' },
      expiring_soon: { v: 'warning' as const, k: 'platform.healthExpiring' },
      at_risk: { v: 'danger' as const, k: 'platform.healthAtRisk' },
      suspended: { v: 'default' as const, k: 'platform.healthSuspended' },
      expired: { v: 'danger' as const, k: 'platform.healthExpired' },
    };
    return <Badge variant={map[h].v}>{t(map[h].k)}</Badge>;
  };

  const filteredTenants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((item) => {
      if (filterType !== 'all' && item.business_type !== filterType) return false;
      if (filterStatus !== 'all' && item.status !== filterStatus) return false;
      if (filterPlan !== 'all' && item.plan !== filterPlan) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        (item.city || '').toLowerCase().includes(q) ||
        (item.country || '').toLowerCase().includes(q) ||
        (item.owner_name || '').toLowerCase().includes(q)
      );
    });
  }, [tenants, search, filterType, filterStatus, filterPlan]);

  const topActiveTenants = useMemo(
    () =>
      [...tenants]
        .sort((a, b) => Number(b.bookings_30d || 0) - Number(a.bookings_30d || 0))
        .slice(0, 6),
    [tenants]
  );

  const openAddCompany = () => {
    setEditingTenant(null);
    setCompanyForm(createEmptyForm(tenants.map((x) => x.code), today));
    setIsCompanyModalOpen(true);
  };

  const openEditCompany = (tenant: PlatformTenant) => {
    setEditingTenant(tenant);
    setCompanyForm({
      code: tenant.code,
      name: tenant.name,
      slug: tenant.slug,
      business_type: tenant.business_type,
      status: tenant.status,
      plan: tenant.plan,
      billing_cycle: tenant.billing_cycle,
      monthly_price: tenant.monthly_price,
      currency: tenant.currency,
      country: tenant.country,
      city: tenant.city || '',
      branches_count: tenant.branches_count,
      units_capacity: tenant.units_capacity,
      max_staff: tenant.max_staff,
      owner_name: tenant.owner_name || '',
      owner_phone: tenant.owner_phone || '',
      owner_email: tenant.owner_email || '',
      custom_domain: tenant.custom_domain || '',
      subscription_start: tenant.subscription_start,
      subscription_end: tenant.subscription_end || '',
      payment_status: tenant.payment_status,
      modules: { ...DEFAULT_TENANT_MODULES, ...tenant.modules },
      notes: tenant.notes || '',
    });
    setIsCompanyModalOpen(true);
  };

  const handleSaveCompany = async () => {
    if (!companyForm.name.trim() || !companyForm.code.trim()) {
      showToast('error', t('common.required'));
      return;
    }
    const finalSlug =
      companyForm.slug.trim() || slugifyCompanyName(companyForm.name, companyForm.code);
    const payload: TenantInput = {
      ...companyForm,
      name: companyForm.name.trim(),
      code: companyForm.code.trim().toUpperCase(),
      slug: finalSlug,
      city: companyForm.city?.trim() || null,
      owner_name: companyForm.owner_name?.trim() || null,
      owner_phone: companyForm.owner_phone?.trim() || null,
      owner_email: companyForm.owner_email?.trim() || null,
      custom_domain: companyForm.custom_domain?.trim() || null,
      subscription_end: companyForm.subscription_end || null,
      notes: companyForm.notes?.trim() || null,
    };

    try {
      if (editingTenant) {
        await updateTenantMut.mutateAsync({ id: editingTenant.id, updates: payload });
      } else {
        await createTenantMut.mutateAsync(payload);
      }
      showToast('success', t('platform.savedToast'));
      setIsCompanyModalOpen(false);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleToggleSuspend = async (tenant: PlatformTenant) => {
    const nextStatus: TenantStatus =
      tenant.status === 'suspended' ? 'active' : 'suspended';
    try {
      await updateTenantMut.mutateAsync({
        id: tenant.id,
        updates: { status: nextStatus },
      });
      showToast('success', t('platform.savedToast'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const openRenewModal = (tenant: PlatformTenant) => {
    setRenewTenant(tenant);
    setRenewMonths(1);
    setRenewAmount(tenant.monthly_price);
    setRenewMethod('transfer');
    setRenewNotes('');
  };

  const handleConfirmRenew = async () => {
    if (!renewTenant) return;
    try {
      await renewMut.mutateAsync({
        tenant: renewTenant,
        months: renewMonths,
        amount: renewAmount,
        paymentMethod: renewMethod,
        notes: renewNotes.trim() || undefined,
      });
      showToast('success', t('platform.renewSuccessToast'));
      setRenewTenant(null);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const openAddInvoice = () => {
    const first = tenants[0];
    setInvTenantId(first?.id || '');
    setInvNo(`INV-${Date.now().toString().slice(-6)}`);
    setInvAmount(first?.monthly_price || 0);
    setInvFrom(today);
    setInvTo(addDaysISO(today, 30));
    setInvStatus('pending');
    setInvMethod('transfer');
    setInvNotes('');
    setIsInvoiceModalOpen(true);
  };

  const handleSaveInvoice = async () => {
    if (!invTenantId || !invNo.trim() || invAmount <= 0) {
      showToast('error', t('common.required'));
      return;
    }
    try {
      await createInvMut.mutateAsync({
        tenant_id: invTenantId,
        invoice_no: invNo.trim(),
        amount: invAmount,
        period_from: invFrom,
        period_to: invTo,
        status: invStatus,
        payment_method: invMethod || null,
        notes: invNotes.trim() || null,
      });
      showToast('success', t('platform.invoiceSavedToast'));
      setIsInvoiceModalOpen(false);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleSaveAnnouncement = async () => {
    if (!annTitle.trim() || !annMessage.trim()) {
      showToast('error', t('common.required'));
      return;
    }
    try {
      await createAnnMut.mutateAsync({
        title: annTitle.trim(),
        message: annMessage.trim(),
        severity: annSeverity,
        target_type: annTarget,
        expires_at: annExpires ? `${annExpires}T23:59:59Z` : null,
        created_by: user?.id || null,
      });
      showToast('success', t('platform.annCreatedToast'));
      setIsAnnModalOpen(false);
      setAnnTitle('');
      setAnnMessage('');
      setAnnExpires('');
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const formatDateTime = (iso: string | null | undefined) => {
    if (!iso) return t('platform.neverActive');
    try {
      return new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'id-ID', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return iso.slice(0, 10);
    }
  };

  const typeChartData = analytics.byBusinessType.map((b) => ({
    ...b,
    name: typeLabel(b.type),
    color: BUSINESS_TYPE_COLORS[b.type],
  }));

  const planChartData = analytics.byPlan.map((p) => ({
    ...p,
    name: planLabel(p.plan),
  }));

  return (
    <div className="space-y-5 w-full text-start">
      {/* Executive Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-black text-navy tracking-tight flex items-center gap-2">
              <Globe className="w-6 h-6 text-gold" />
              <span>{t('platform.title')}</span>
            </h1>
            <Badge variant="gold">{t('platform.superAdminBadge')}</Badge>
          </div>
          <p className="text-xs sm:text-sm text-muted">{t('platform.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void refetchTenants();
              void refetchInvoices();
            }}
            loading={fetchingTenants}
            className="flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('platform.refreshBtn')}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              exportPlatformExcelReport(tenants, invoices, analytics, lang)
            }
            className="flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('platform.exportExcelBtn')}</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={openAddCompany}
            className="flex items-center gap-1.5 font-bold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('platform.addCompanyBtn')}</span>
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-line pb-0.5 [scrollbar-width:none]">
        {[
          { id: 'overview' as PlatformTab, label: t('platform.tabOverview'), icon: TrendingUp },
          {
            id: 'companies' as PlatformTab,
            label: `${t('platform.tabCompanies')} (${tenants.length})`,
            icon: Building2,
          },
          { id: 'billing' as PlatformTab, label: t('platform.tabBilling'), icon: CreditCard },
          { id: 'usage' as PlatformTab, label: t('platform.tabUsage'), icon: Activity },
          {
            id: 'announcements' as PlatformTab,
            label: t('platform.tabAnnouncements'),
            icon: Megaphone,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-navy text-navy bg-white rounded-t-lg'
                  : 'border-transparent text-muted hover:text-navy'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loadingTenants ? (
        <div className="py-24 flex justify-center">
          <Spinner size="lg" />
        </div>
      ) : (
        <>
          {/* ================= TAB 1: OVERVIEW & REPORTS ================= */}
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* 6 Executive KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
                <Card className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted">
                      {t('platform.kpiTotalCompanies')}
                    </span>
                    <Building2 className="w-4 h-4 text-navy" />
                  </div>
                  <div className="text-3xl font-black text-navy font-mono">
                    {analytics.totalTenants}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                    <Badge variant="success">
                      {t('platform.kpiActive', { count: analytics.activeTenants })}
                    </Badge>
                    <Badge variant="gold">
                      {t('platform.kpiTrial', { count: analytics.trialTenants })}
                    </Badge>
                    {analytics.suspendedTenants > 0 && (
                      <Badge variant="danger">
                        {t('platform.kpiSuspended', { count: analytics.suspendedTenants })}
                      </Badge>
                    )}
                    {analytics.expiredTenants > 0 && (
                      <Badge variant="warning">
                        {t('platform.kpiExpired', { count: analytics.expiredTenants })}
                      </Badge>
                    )}
                  </div>
                </Card>

                <Card className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted">
                      {t('platform.kpiBranchesCapacity')}
                    </span>
                    <Store className="w-4 h-4 text-gold-text" />
                  </div>
                  <div className="text-3xl font-black text-ink font-mono">
                    {analytics.totalBranches}
                    <span className="text-sm font-semibold text-muted ms-1.5">
                      {t('platform.branchesShort')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono text-muted">
                    <span>
                      {t('platform.kpiCapacityLabel', {
                        count: analytics.totalUnitsCapacity,
                      })}
                    </span>
                    <span>•</span>
                    <span>
                      {t('platform.kpiUsersLabel', { count: analytics.totalStaffUsers })}
                    </span>
                  </div>
                </Card>

                <Card className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted">
                      {t('platform.kpiMrr')}
                    </span>
                    <TrendingUp className="w-4 h-4 text-success" />
                  </div>
                  <div className="text-2xl sm:text-3xl font-black text-success font-mono">
                    {formatIDR(analytics.mrr)}
                  </div>
                  <div className="text-[11px] text-muted font-mono space-y-0.5">
                    <div>{t('platform.kpiArr', { amount: formatIDR(analytics.arr) })}</div>
                    <div>{t('platform.kpiArpu', { amount: formatIDR(analytics.arpu) })}</div>
                  </div>
                </Card>

                <Card className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted">
                      {t('platform.kpiExpiringSoon')}
                    </span>
                    <CalendarClock className="w-4 h-4 text-amber-600" />
                  </div>
                  <div className="text-3xl font-black text-amber-700 font-mono">
                    {analytics.expiringSoonTenants.length}
                  </div>
                  <div className="text-[11px] font-semibold text-danger">
                    {t('platform.kpiOverdueCount', {
                      count: analytics.overdueTenants.length + analytics.overdueInvoicesCount,
                    })}
                  </div>
                </Card>

                <Card className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted">
                      {t('platform.kpiChurnRisk')}
                    </span>
                    <AlertTriangle className="w-4 h-4 text-danger" />
                  </div>
                  <div className="text-3xl font-black text-danger font-mono">
                    {analytics.churnRiskTenants.length}
                  </div>
                  <div className="text-[11px] text-muted font-mono">
                    {t('platform.kpiBookings30d', { count: analytics.totalBookings30d })}
                  </div>
                </Card>

                {/* Quick Business Type Summary Pill Card */}
                <Card className="space-y-2">
                  <div className="text-xs font-semibold text-muted">
                    {t('platform.byBusinessTypeTitle')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {analytics.byBusinessType.map((b) => (
                      <button
                        key={b.type}
                        type="button"
                        onClick={() => {
                          setFilterType(b.type);
                          setActiveTab('companies');
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-stone/35 hover:bg-navy hover:text-white border border-line text-xs font-bold transition-colors"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: BUSINESS_TYPE_COLORS[b.type] }}
                        />
                        <span>{typeLabel(b.type)}</span>
                        <span className="font-mono">{b.count}</span>
                      </button>
                    ))}
                  </div>
                </Card>
              </div>

              {/* Charts Row */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Pie: Business Type */}
                <Card>
                  <h2 className="text-sm font-bold text-navy mb-3">
                    {t('platform.byBusinessTypeTitle')}
                  </h2>
                  <div className="h-52 w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={typeChartData}
                          dataKey="count"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={45}
                          outerRadius={75}
                          paddingAngle={2}
                        >
                          {typeChartData.map((entry) => (
                            <Cell key={entry.type} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="space-y-1.5 mt-2 text-xs">
                    {typeChartData.map((b) => (
                      <div key={b.type} className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-semibold text-ink">
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: b.color }}
                          />
                          {b.name}
                        </span>
                        <span className="font-mono text-muted">
                          {b.count} • {b.branches} {t('platform.branchesShort')} ({b.sharePercent}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>

                {/* Bar: MRR by Plan */}
                <Card>
                  <h2 className="text-sm font-bold text-navy mb-3">
                    {t('platform.byPlanTitle')}
                  </h2>
                  <div className="h-64 w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={planChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                        <YAxis
                          tick={{ fontSize: 10 }}
                          tickFormatter={(v) => `${Math.round(Number(v) / 1000000)}M`}
                        />
                        <Tooltip formatter={(val: unknown) => formatIDR(Number(val || 0))} />
                        <Bar dataKey="mrr" fill="#163B6B" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* Area: Monthly Platform Growth */}
                <Card>
                  <h2 className="text-sm font-bold text-navy mb-3">
                    {t('platform.growthTitle')}
                  </h2>
                  <div className="h-64 w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={analytics.monthlyGrowth}
                        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Area
                          type="monotone"
                          dataKey="cumulativeCount"
                          name={t('platform.cumulativeSeries')}
                          stroke="#C88B2C"
                          fill="#C88B2C"
                          fillOpacity={0.2}
                          strokeWidth={2}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              </div>

              {/* Priority Owner Alerts */}
              <Card>
                <h2 className="text-base font-bold text-navy mb-3 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-gold" />
                  <span>{t('platform.ownerAlertsTitle')}</span>
                </h2>
                {analytics.expiringSoonTenants.length === 0 &&
                analytics.overdueTenants.length === 0 &&
                analytics.churnRiskTenants.length === 0 ? (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5 text-emerald-900 text-xs font-bold">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>{t('platform.ownerAlertsClear')}</span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {analytics.expiringSoonTenants.map((tenant) => {
                      const left = daysUntilExpiry(tenant.subscription_end, today) ?? 0;
                      return (
                        <div
                          key={`exp-${tenant.id}`}
                          className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-bold text-ink">
                              {tenant.name} ({typeLabel(tenant.business_type)})
                            </div>
                            <div className="text-amber-800 font-semibold mt-0.5">
                              {left >= 0
                                ? t('platform.expiresInDays', { days: left })
                                : t('platform.expiredDaysAgo', { days: Math.abs(left) })}
                            </div>
                          </div>
                          <Button size="sm" variant="primary" onClick={() => openRenewModal(tenant)}>
                            {t('platform.renewBtn')}
                          </Button>
                        </div>
                      );
                    })}
                    {analytics.churnRiskTenants.map((tenant) => (
                      <div
                        key={`risk-${tenant.id}`}
                        className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-bold text-ink">{tenant.name}</div>
                          <div className="text-rose-800">
                            {t('platform.healthAtRisk')} • {t('platform.colLastActive')}:{' '}
                            {formatDateTime(getTenantLastActivityIso(tenant))}
                          </div>
                        </div>
                        <Button size="sm" variant="secondary" onClick={() => openEditCompany(tenant)}>
                          {t('platform.editBtn')}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* ================= TAB 2: COMPANIES DIRECTORY ================= */}
          {activeTab === 'companies' && (
            <Card className="space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('platform.searchCompanies')}
                  className="text-xs lg:w-72"
                />
                <div className="flex items-center gap-2 flex-wrap">
                  <Select
                    value={filterType}
                    onChange={(e) => setFilterType(e.target.value)}
                    className="text-xs w-40"
                  >
                    <option value="all">{t('platform.filterAllTypes')}</option>
                    {BUSINESS_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {typeLabel(bt)}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={filterStatus}
                    onChange={(e) => setFilterStatus(e.target.value)}
                    className="text-xs w-36"
                  >
                    <option value="all">{t('platform.filterAllStatuses')}</option>
                    {TENANT_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {t(`platform.status${st.charAt(0).toUpperCase() + st.slice(1)}`)}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={filterPlan}
                    onChange={(e) => setFilterPlan(e.target.value)}
                    className="text-xs w-36"
                  >
                    <option value="all">{t('platform.filterAllPlans')}</option>
                    {TENANT_PLANS.map((pl) => (
                      <option key={pl} value={pl}>
                        {planLabel(pl)}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <Table>
                <Thead>
                  <Tr>
                    <Th>{t('platform.colCompany')}</Th>
                    <Th>{t('platform.colType')}</Th>
                    <Th>{t('platform.colLocation')}</Th>
                    <Th>{t('platform.colBranches')}</Th>
                    <Th>{t('platform.colPlanPrice')}</Th>
                    <Th>{t('platform.colExpiry')}</Th>
                    <Th>{t('platform.colUsage')}</Th>
                    <Th>{t('platform.colStatus')}</Th>
                    <Th>{t('platform.colActions')}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {filteredTenants.map((tenant) => {
                    const left = daysUntilExpiry(tenant.subscription_end, today);
                    const waUrl = tenant.owner_phone
                      ? buildWhatsappUrl(
                          tenant.owner_phone,
                          lang === 'ar'
                            ? `مرحباً ${tenant.owner_name || ''}، نتابع معكم حساب ${tenant.name} على منصة ALMAGD.`
                            : `Halo ${tenant.owner_name || ''}, kami menindaklanjuti akun ${tenant.name} di platform ALMAGD.`
                        ).url
                      : null;

                    return (
                      <Tr key={tenant.id}>
                        <Td>
                          <div className="font-bold text-ink text-xs">{tenant.name}</div>
                          <div className="text-[10px] font-mono text-muted">
                            {tenant.code} {tenant.owner_name ? `• ${tenant.owner_name}` : ''}
                          </div>
                        </Td>
                        <Td>
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: BUSINESS_TYPE_COLORS[tenant.business_type] }}
                            />
                            {typeLabel(tenant.business_type)}
                          </span>
                        </Td>
                        <Td className="text-xs text-muted">
                          {tenant.city ? `${tenant.city}, ` : ''}
                          {tenant.country}
                        </Td>
                        <Td className="font-mono text-xs font-bold text-navy">
                          {tenant.branches_count}
                        </Td>
                        <Td>
                          <div className="text-xs font-bold text-ink">{planLabel(tenant.plan)}</div>
                          <div className="font-mono text-[11px] text-success font-semibold">
                            {formatIDR(tenant.monthly_price)}
                          </div>
                        </Td>
                        <Td className="text-xs font-mono">
                          <div>{tenant.subscription_end || '—'}</div>
                          {left !== null && (
                            <div
                              className={`text-[10px] font-bold ${
                                left < 0
                                  ? 'text-danger'
                                  : left <= 14
                                  ? 'text-amber-700'
                                  : 'text-muted'
                              }`}
                            >
                              {left >= 0
                                ? t('platform.expiresInDays', { days: left })
                                : t('platform.expiredDaysAgo', { days: Math.abs(left) })}
                            </div>
                          )}
                        </Td>
                        <Td className="text-[11px] font-mono text-muted">
                          <div>
                            <Users className="w-3 h-3 inline me-1" />
                            {tenant.active_staff_count ?? 0}/{tenant.max_staff}
                          </div>
                          <div>
                            {tenant.units_count ?? tenant.units_capacity} u •{' '}
                            {tenant.bookings_30d ?? 0}/30d
                          </div>
                        </Td>
                        <Td>{statusBadge(tenant.status)}</Td>
                        <Td>
                          <div className="flex items-center gap-1 flex-wrap">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => openEditCompany(tenant)}
                            >
                              {t('platform.editBtn')}
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => openRenewModal(tenant)}
                            >
                              {t('platform.renewBtn')}
                            </Button>
                            <button
                              type="button"
                              onClick={() => void handleToggleSuspend(tenant)}
                              title={
                                tenant.status === 'suspended'
                                  ? t('platform.activateBtn')
                                  : t('platform.suspendBtn')
                              }
                              className="p-1.5 rounded-lg border border-line hover:bg-stone/50 text-navy"
                            >
                              {tenant.status === 'suspended' ? (
                                <PlayCircle className="w-4 h-4 text-success" />
                              ) : (
                                <PauseCircle className="w-4 h-4 text-danger" />
                              )}
                            </button>
                            {waUrl && (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={t('platform.whatsappBtn')}
                                className="p-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                              >
                                <MessageCircle className="w-4 h-4" />
                              </a>
                            )}
                          </div>
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            </Card>
          )}

          {/* ================= TAB 3: BILLING & INVOICES ================= */}
          {activeTab === 'billing' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <div className="text-xs text-muted font-semibold">{t('platform.billingPaidTotal')}</div>
                  <div className="text-2xl font-black text-success font-mono mt-1">
                    {formatIDR(analytics.paidInvoicesTotal)}
                  </div>
                </Card>
                <Card>
                  <div className="text-xs text-muted font-semibold">{t('platform.billingPendingTotal')}</div>
                  <div className="text-2xl font-black text-amber-700 font-mono mt-1">
                    {formatIDR(analytics.pendingInvoicesTotal)}
                  </div>
                </Card>
                <Card>
                  <div className="text-xs text-muted font-semibold">{t('platform.billingOverdueTotal')}</div>
                  <div className="text-2xl font-black text-danger font-mono mt-1">
                    {formatIDR(analytics.overdueInvoicesTotal)}
                  </div>
                </Card>
                <Card>
                  <div className="text-xs text-muted font-semibold">{t('platform.kpiMrr')}</div>
                  <div className="text-2xl font-black text-navy font-mono mt-1">
                    {formatIDR(analytics.mrr)}
                  </div>
                </Card>
              </div>

              <Card>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h2 className="text-base font-bold text-navy">{t('platform.tabBilling')}</h2>
                  <Button size="sm" variant="primary" onClick={openAddInvoice}>
                    {t('platform.addInvoiceBtn')}
                  </Button>
                </div>

                {loadingInvoices ? (
                  <div className="py-12 flex justify-center">
                    <Spinner />
                  </div>
                ) : invoices.length === 0 ? (
                  <p className="text-xs text-muted text-center py-10">{t('platform.noInvoices')}</p>
                ) : (
                  <Table>
                    <Thead>
                      <Tr>
                        <Th>{t('platform.invColNo')}</Th>
                        <Th>{t('platform.invColCompany')}</Th>
                        <Th>{t('platform.invColAmount')}</Th>
                        <Th>{t('platform.invColPeriod')}</Th>
                        <Th>{t('platform.invColStatus')}</Th>
                        <Th>{t('platform.invColAction')}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {invoices.map((inv) => (
                        <Tr key={inv.id}>
                          <Td className="font-mono text-xs font-bold text-navy">{inv.invoice_no}</Td>
                          <Td className="text-xs font-semibold">
                            {tenantNameById.get(inv.tenant_id) || inv.tenant_id}
                          </Td>
                          <Td className="font-mono text-xs font-bold">{formatIDR(inv.amount)}</Td>
                          <Td className="font-mono text-[11px] text-muted" dir="ltr">
                            {inv.period_from} → {inv.period_to}
                          </Td>
                          <Td>
                            <Badge
                              variant={
                                inv.status === 'paid'
                                  ? 'success'
                                  : inv.status === 'overdue'
                                  ? 'danger'
                                  : inv.status === 'pending'
                                  ? 'warning'
                                  : 'default'
                              }
                            >
                              {inv.status === 'paid'
                                ? t('platform.invStatusPaid')
                                : inv.status === 'overdue'
                                ? t('platform.invStatusOverdue')
                                : inv.status === 'pending'
                                ? t('platform.invStatusPending')
                                : t('platform.invStatusVoid')}
                            </Badge>
                          </Td>
                          <Td>
                            {inv.status !== 'paid' && inv.status !== 'void' && (
                              <Button
                                size="sm"
                                variant="primary"
                                loading={markPaidMut.isPending}
                                onClick={async () => {
                                  try {
                                    await markPaidMut.mutateAsync(inv.id);
                                    showToast('success', t('platform.invoicePaidToast'));
                                  } catch (err) {
                                    showToast('error', t(friendlyError(err)));
                                  }
                                }}
                              >
                                {t('platform.markPaidBtn')}
                              </Button>
                            )}
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                )}
              </Card>
            </div>
          )}

          {/* ================= TAB 4: USAGE & HEALTH RADAR ================= */}
          {activeTab === 'usage' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <h2 className="text-sm font-bold text-navy mb-3">{t('platform.topActiveTitle')}</h2>
                  <div className="space-y-2">
                    {topActiveTenants.map((tenant) => (
                      <div
                        key={tenant.id}
                        className="p-2.5 rounded-lg bg-stone/25 border border-line flex items-center justify-between text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-ink truncate">{tenant.name}</div>
                          <div className="text-[10px] text-muted">
                            {typeLabel(tenant.business_type)} • {tenant.code}
                          </div>
                        </div>
                        <span className="font-mono font-black text-navy shrink-0">
                          {tenant.bookings_30d ?? 0} / 30d
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card>
                  <h2 className="text-sm font-bold text-danger mb-3">{t('platform.churnRiskTitle')}</h2>
                  {analytics.churnRiskTenants.length === 0 ? (
                    <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                      {t('platform.noChurnRisk')}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {analytics.churnRiskTenants.map((tenant) => (
                        <div
                          key={tenant.id}
                          className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-between text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-ink truncate">{tenant.name}</div>
                            <div className="text-[10px] text-rose-800">
                              {formatDateTime(getTenantLastActivityIso(tenant))}
                            </div>
                          </div>
                          <Button size="sm" variant="secondary" onClick={() => openEditCompany(tenant)}>
                            {t('platform.editBtn')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              <Card>
                <Table>
                  <Thead>
                    <Tr>
                      <Th>{t('platform.colCompany')}</Th>
                      <Th>{t('platform.colHealth')}</Th>
                      <Th>{t('platform.colStaffQuota')}</Th>
                      <Th>{t('platform.colUsage')}</Th>
                      <Th>{t('platform.colArchives')}</Th>
                      <Th>{t('platform.colLastActive')}</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {tenants.map((tenant) => {
                      const activeStaff = tenant.active_staff_count ?? 0;
                      const pct = Math.min(
                        100,
                        tenant.max_staff > 0
                          ? Math.round((activeStaff / tenant.max_staff) * 100)
                          : 0
                      );
                      return (
                        <Tr key={tenant.id}>
                          <Td>
                            <div className="font-bold text-xs text-ink">{tenant.name}</div>
                            <div className="text-[10px] text-muted font-mono">
                              {typeLabel(tenant.business_type)} • {tenant.code}
                            </div>
                          </Td>
                          <Td>{healthBadge(tenant)}</Td>
                          <Td className="min-w-[130px]">
                            <div className="text-[11px] font-mono font-bold mb-1">
                              {activeStaff} / {tenant.max_staff} ({pct}%)
                            </div>
                            <div className="h-1.5 rounded-full bg-stone/60 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  pct >= 90 ? 'bg-danger' : 'bg-navy'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </Td>
                          <Td className="font-mono text-xs">
                            {tenant.bookings_30d ?? 0} / {tenant.bookings_count ?? 0}
                          </Td>
                          <Td className="font-mono text-xs font-bold text-navy">
                            {tenant.archives_count ?? 0}
                          </Td>
                          <Td className="text-xs text-muted font-mono">
                            {formatDateTime(getTenantLastActivityIso(tenant))}
                          </Td>
                        </Tr>
                      );
                    })}
                  </Tbody>
                </Table>
              </Card>
            </div>
          )}

          {/* ================= TAB 5: GLOBAL ANNOUNCEMENTS ================= */}
          {activeTab === 'announcements' && (
            <Card className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-navy">{t('platform.tabAnnouncements')}</h2>
                <Button size="sm" variant="primary" onClick={() => setIsAnnModalOpen(true)}>
                  {t('platform.newAnnouncementBtn')}
                </Button>
              </div>

              {loadingAnns ? (
                <div className="py-10 flex justify-center">
                  <Spinner />
                </div>
              ) : announcements.length === 0 ? (
                <p className="text-xs text-muted text-center py-10">{t('platform.annNoItems')}</p>
              ) : (
                <div className="space-y-2.5">
                  {announcements.map((ann) => (
                    <div
                      key={ann.id}
                      className="p-3.5 rounded-xl border border-line bg-stone/20 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-navy">{ann.title}</span>
                          <Badge
                            variant={
                              ann.severity === 'maintenance'
                                ? 'danger'
                                : ann.severity === 'warning'
                                ? 'warning'
                                : ann.severity === 'release'
                                ? 'success'
                                : 'navy'
                            }
                          >
                            {ann.severity}
                          </Badge>
                          <Badge variant={ann.active ? 'success' : 'default'}>
                            {ann.active ? t('platform.annActiveBadge') : t('platform.annHiddenBadge')}
                          </Badge>
                        </div>
                        <p className="text-xs text-ink/85">{ann.message}</p>
                        <div className="text-[10px] text-muted font-mono">
                          {ann.target_type} {ann.expires_at ? `• exp: ${ann.expires_at.slice(0, 10)}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void toggleAnnMut.mutateAsync({ id: ann.id, active: !ann.active })
                          }
                        >
                          {ann.active ? t('platform.suspendBtn') : t('platform.activateBtn')}
                        </Button>
                        <button
                          type="button"
                          onClick={() => void deleteAnnMut.mutateAsync(ann.id)}
                          className="p-2 rounded-lg border border-danger/20 text-danger hover:bg-danger/10"
                          aria-label={t('common.delete')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </>
      )}

      {/* ================= MODAL: ADD / EDIT COMPANY ================= */}
      <Modal
        isOpen={isCompanyModalOpen}
        onClose={() => setIsCompanyModalOpen(false)}
        title={editingTenant ? t('platform.modalEditTitle') : t('platform.modalAddTitle')}
        maxWidth="3xl"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="secondary" onClick={() => setIsCompanyModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={createTenantMut.isPending || updateTenantMut.isPending}
              onClick={() => void handleSaveCompany()}
            >
              {t('common.save')}
            </Button>
          </div>
        }
      >
        <div className="space-y-4 text-xs text-start">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label={t('platform.fieldName')} required className="sm:col-span-2">
              <Input
                value={companyForm.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setCompanyForm((prev) => ({
                    ...prev,
                    name,
                    slug: editingTenant ? prev.slug : slugifyCompanyName(name, prev.code),
                  }));
                }}
              />
            </Field>
            <Field label={t('platform.fieldCode')} required>
              <Input
                value={companyForm.code}
                onChange={(e) => setCompanyForm((p) => ({ ...p, code: e.target.value }))}
                className="font-mono"
              />
            </Field>
            <Field label={t('platform.fieldBusinessType')}>
              <Select
                value={companyForm.business_type}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, business_type: e.target.value as BusinessType }))
                }
              >
                {BUSINESS_TYPES.map((bt) => (
                  <option key={bt} value={bt}>
                    {typeLabel(bt)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('platform.fieldStatus')}>
              <Select
                value={companyForm.status}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, status: e.target.value as TenantStatus }))
                }
              >
                {TENANT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {t(`platform.status${st.charAt(0).toUpperCase() + st.slice(1)}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('platform.fieldSlug')}>
              <Input
                value={companyForm.slug}
                onChange={(e) => setCompanyForm((p) => ({ ...p, slug: e.target.value }))}
                className="font-mono"
              />
            </Field>
            <Field label={t('platform.fieldPlan')}>
              <Select
                value={companyForm.plan}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, plan: e.target.value as TenantPlan }))
                }
              >
                {TENANT_PLANS.map((pl) => (
                  <option key={pl} value={pl}>
                    {planLabel(pl)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('platform.fieldBillingCycle')}>
              <Select
                value={companyForm.billing_cycle}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, billing_cycle: e.target.value as BillingCycle }))
                }
              >
                <option value="monthly">{t('platform.cycleMonthly')}</option>
                <option value="quarterly">{t('platform.cycleQuarterly')}</option>
                <option value="annual">{t('platform.cycleAnnual')}</option>
              </Select>
            </Field>
            <Field label={t('platform.fieldMonthlyPrice')}>
              <MoneyInput
                value={companyForm.monthly_price}
                onChange={(val) => setCompanyForm((p) => ({ ...p, monthly_price: val }))}
              />
            </Field>
            <Field label={t('platform.fieldCountry')}>
              <Input
                value={companyForm.country}
                onChange={(e) => setCompanyForm((p) => ({ ...p, country: e.target.value }))}
              />
            </Field>
            <Field label={t('platform.fieldCity')}>
              <Input
                value={companyForm.city || ''}
                onChange={(e) => setCompanyForm((p) => ({ ...p, city: e.target.value }))}
              />
            </Field>
            <Field label={t('platform.fieldBranches')}>
              <Input
                type="number"
                min={1}
                value={companyForm.branches_count}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, branches_count: Number(e.target.value) || 1 }))
                }
              />
            </Field>
            <Field label={t('platform.fieldCapacity')}>
              <Input
                type="number"
                min={0}
                value={companyForm.units_capacity}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, units_capacity: Number(e.target.value) || 0 }))
                }
              />
            </Field>
            <Field label={t('platform.fieldMaxStaff')}>
              <Input
                type="number"
                min={1}
                value={companyForm.max_staff}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, max_staff: Number(e.target.value) || 1 }))
                }
              />
            </Field>
            <Field label={t('platform.fieldPaymentStatus')}>
              <Select
                value={companyForm.payment_status}
                onChange={(e) =>
                  setCompanyForm((p) => ({
                    ...p,
                    payment_status: e.target.value as TenantPaymentStatus,
                  }))
                }
              >
                <option value="paid">{t('platform.payPaid')}</option>
                <option value="due_soon">{t('platform.payDueSoon')}</option>
                <option value="overdue">{t('platform.payOverdue')}</option>
                <option value="trial">{t('platform.payTrial')}</option>
              </Select>
            </Field>
            <Field label={t('platform.fieldSubStart')}>
              <Input
                type="date"
                value={companyForm.subscription_start}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, subscription_start: e.target.value }))
                }
              />
            </Field>
            <Field label={t('platform.fieldSubEnd')}>
              <Input
                type="date"
                value={companyForm.subscription_end || ''}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, subscription_end: e.target.value }))
                }
              />
            </Field>
            <Field label={t('platform.fieldDomain')}>
              <Input
                value={companyForm.custom_domain || ''}
                onChange={(e) => setCompanyForm((p) => ({ ...p, custom_domain: e.target.value }))}
                placeholder="app.example.com"
                className="font-mono"
              />
            </Field>
            <Field label={t('platform.fieldOwnerName')}>
              <Input
                value={companyForm.owner_name || ''}
                onChange={(e) => setCompanyForm((p) => ({ ...p, owner_name: e.target.value }))}
              />
            </Field>
            <Field label={t('platform.fieldOwnerPhone')}>
              <Input
                value={companyForm.owner_phone || ''}
                onChange={(e) => setCompanyForm((p) => ({ ...p, owner_phone: e.target.value }))}
                dir="ltr"
              />
            </Field>
            <Field label={t('platform.fieldOwnerEmail')}>
              <Input
                type="email"
                value={companyForm.owner_email || ''}
                onChange={(e) => setCompanyForm((p) => ({ ...p, owner_email: e.target.value }))}
                dir="ltr"
              />
            </Field>
          </div>

          {/* Feature Flags */}
          <div className="p-3 rounded-xl bg-stone/25 border border-line space-y-2">
            <div className="font-bold text-navy">{t('platform.modulesTitle')}</div>
            <div className="flex flex-wrap gap-2">
              {MODULE_KEYS.map((mod) => {
                const enabled = Boolean(companyForm.modules?.[mod.key]);
                return (
                  <label
                    key={mod.key}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                      enabled
                        ? 'bg-navy text-white border-navy'
                        : 'bg-white text-muted border-line'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) =>
                        setCompanyForm((p) => ({
                          ...p,
                          modules: {
                            ...(p.modules || DEFAULT_TENANT_MODULES),
                            [mod.key]: e.target.checked,
                          },
                        }))
                      }
                      className="sr-only"
                    />
                    <span>{enabled ? '✓' : '+'}</span>
                    <span>{t(mod.labelKey)}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <Field label={t('platform.fieldNotes')}>
            <Textarea
              rows={2}
              value={companyForm.notes || ''}
              onChange={(e) => setCompanyForm((p) => ({ ...p, notes: e.target.value }))}
            />
          </Field>
        </div>
      </Modal>

      {/* ================= MODAL: RENEW SUBSCRIPTION ================= */}
      <Modal
        isOpen={Boolean(renewTenant)}
        onClose={() => setRenewTenant(null)}
        title={t('platform.renewModalTitle')}
        maxWidth="md"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="secondary" onClick={() => setRenewTenant(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={renewMut.isPending}
              onClick={() => void handleConfirmRenew()}
            >
              {t('platform.renewConfirmBtn')}
            </Button>
          </div>
        }
      >
        {renewTenant && (
          <div className="space-y-4 text-xs text-start">
            <div className="p-3 rounded-xl bg-stone/30 border border-line font-bold text-navy">
              {renewTenant.name} ({renewTenant.code})
            </div>
            <Field label={t('platform.renewMonthsLabel')}>
              <div className="grid grid-cols-4 gap-2">
                {[1, 3, 6, 12].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setRenewMonths(m);
                      setRenewAmount(renewTenant.monthly_price * m);
                    }}
                    className={`py-2 rounded-lg font-bold border ${
                      renewMonths === m
                        ? 'bg-navy text-white border-navy'
                        : 'bg-white text-ink border-line'
                    }`}
                  >
                    {t('platform.monthsCount', { count: m })}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={t('platform.renewAmountLabel')}>
              <MoneyInput value={renewAmount} onChange={setRenewAmount} />
            </Field>
            <Field label={t('platform.renewMethodLabel')}>
              <Select value={renewMethod} onChange={(e) => setRenewMethod(e.target.value)}>
                <option value="transfer">Transfer</option>
                <option value="cash">Cash</option>
                <option value="other">Other</option>
              </Select>
            </Field>
            <Field label={t('platform.fieldNotes')}>
              <Input value={renewNotes} onChange={(e) => setRenewNotes(e.target.value)} />
            </Field>
          </div>
        )}
      </Modal>

      {/* ================= MODAL: ADD INVOICE ================= */}
      <Modal
        isOpen={isInvoiceModalOpen}
        onClose={() => setIsInvoiceModalOpen(false)}
        title={t('platform.invoiceModalTitle')}
        maxWidth="md"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="secondary" onClick={() => setIsInvoiceModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={createInvMut.isPending}
              onClick={() => void handleSaveInvoice()}
            >
              {t('common.save')}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 text-xs text-start">
          <Field label={t('platform.invColCompany')} required>
            <Select
              value={invTenantId}
              onChange={(e) => {
                const id = e.target.value;
                setInvTenantId(id);
                const found = tenants.find((x) => x.id === id);
                if (found) setInvAmount(found.monthly_price);
              }}
            >
              {tenants.map((ten) => (
                <option key={ten.id} value={ten.id}>
                  {ten.name} ({ten.code})
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('platform.invColNo')} required>
              <Input value={invNo} onChange={(e) => setInvNo(e.target.value)} className="font-mono" />
            </Field>
            <Field label={t('platform.invColAmount')} required>
              <MoneyInput value={invAmount} onChange={setInvAmount} />
            </Field>
            <Field label={t('common.from')}>
              <Input type="date" value={invFrom} onChange={(e) => setInvFrom(e.target.value)} />
            </Field>
            <Field label={t('common.to')}>
              <Input type="date" value={invTo} onChange={(e) => setInvTo(e.target.value)} />
            </Field>
            <Field label={t('platform.invColStatus')}>
              <Select
                value={invStatus}
                onChange={(e) => setInvStatus(e.target.value as 'paid' | 'pending' | 'overdue')}
              >
                <option value="pending">{t('platform.invStatusPending')}</option>
                <option value="paid">{t('platform.invStatusPaid')}</option>
                <option value="overdue">{t('platform.invStatusOverdue')}</option>
              </Select>
            </Field>
            <Field label={t('platform.renewMethodLabel')}>
              <Select value={invMethod} onChange={(e) => setInvMethod(e.target.value)}>
                <option value="transfer">Transfer</option>
                <option value="cash">Cash</option>
                <option value="other">Other</option>
              </Select>
            </Field>
          </div>
          <Field label={t('platform.fieldNotes')}>
            <Input value={invNotes} onChange={(e) => setInvNotes(e.target.value)} />
          </Field>
        </div>
      </Modal>

      {/* ================= MODAL: NEW ANNOUNCEMENT ================= */}
      <Modal
        isOpen={isAnnModalOpen}
        onClose={() => setIsAnnModalOpen(false)}
        title={t('platform.annModalTitle')}
        maxWidth="md"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="secondary" onClick={() => setIsAnnModalOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={createAnnMut.isPending}
              onClick={() => void handleSaveAnnouncement()}
            >
              {t('common.save')}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 text-xs text-start">
          <Field label={t('platform.annTitleField')} required>
            <Input value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} />
          </Field>
          <Field label={t('platform.annMessageField')} required>
            <Textarea
              rows={3}
              value={annMessage}
              onChange={(e) => setAnnMessage(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('platform.annSeverityField')}>
              <Select
                value={annSeverity}
                onChange={(e) =>
                  setAnnSeverity(
                    e.target.value as 'info' | 'warning' | 'maintenance' | 'release'
                  )
                }
              >
                <option value="info">{t('platform.annSevInfo')}</option>
                <option value="warning">{t('platform.annSevWarning')}</option>
                <option value="maintenance">{t('platform.annSevMaintenance')}</option>
                <option value="release">{t('platform.annSevRelease')}</option>
              </Select>
            </Field>
            <Field label={t('platform.annTargetField')}>
              <Select value={annTarget} onChange={(e) => setAnnTarget(e.target.value)}>
                <option value="all">{t('platform.annAllTargets')}</option>
                {BUSINESS_TYPES.map((bt) => (
                  <option key={bt} value={bt}>
                    {typeLabel(bt)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={t('platform.annExpiresField')}>
            <Input type="date" value={annExpires} onChange={(e) => setAnnExpires(e.target.value)} />
          </Field>
        </div>
      </Modal>
    </div>
  );
};
