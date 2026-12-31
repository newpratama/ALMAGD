import * as XLSX from 'xlsx';
import { nightsBetween } from './dates';

export type BusinessType =
  | 'hotel'
  | 'villa_complex'
  | 'resort'
  | 'restaurant'
  | 'cafe'
  | 'apartments'
  | 'other';

export type TenantStatus = 'active' | 'trial' | 'suspended' | 'expired' | 'archived';
export type TenantPlan = 'starter' | 'pro' | 'enterprise' | 'custom';
export type BillingCycle = 'monthly' | 'quarterly' | 'annual';
export type TenantPaymentStatus = 'paid' | 'due_soon' | 'overdue' | 'trial';
export type TenantHealthLevel =
  | 'healthy'
  | 'expiring_soon'
  | 'at_risk'
  | 'suspended'
  | 'expired';

export interface TenantModules {
  calendar: boolean;
  closing: boolean;
  attendance: boolean;
  reports: boolean;
  ota_reconcile: boolean;
  whatsapp: boolean;
  accountant_role: boolean;
}

export const DEFAULT_TENANT_MODULES: TenantModules = {
  calendar: true,
  closing: true,
  attendance: true,
  reports: true,
  ota_reconcile: true,
  whatsapp: true,
  accountant_role: true,
};

export interface PlatformTenant {
  id: string;
  code: string;
  name: string;
  slug: string;
  business_type: BusinessType;
  status: TenantStatus;
  plan: TenantPlan;
  billing_cycle: BillingCycle;
  monthly_price: number;
  currency: string;
  country: string;
  city: string | null;
  branches_count: number;
  units_capacity: number;
  max_staff: number;
  owner_name: string | null;
  owner_phone: string | null;
  owner_email: string | null;
  custom_domain: string | null;
  subscription_start: string;
  subscription_end: string | null;
  payment_status: TenantPaymentStatus;
  modules: TenantModules;
  last_active_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  // Live usage fields from RPC
  staff_count?: number;
  active_staff_count?: number;
  units_count?: number;
  bookings_count?: number;
  bookings_30d?: number;
  archives_count?: number;
  last_login_at?: string | null;
  last_booking_at?: string | null;
}

export interface TenantInvoice {
  id: string;
  tenant_id: string;
  invoice_no: string;
  amount: number;
  currency: string;
  period_from: string;
  period_to: string;
  status: 'paid' | 'pending' | 'overdue' | 'void';
  paid_at: string | null;
  payment_method: string | null;
  notes: string | null;
  created_at: string;
}

export interface PlatformAnnouncement {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'maintenance' | 'release';
  target_type: string;
  active: boolean;
  expires_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface BusinessTypeBreakdown {
  type: BusinessType;
  count: number;
  branches: number;
  mrr: number;
  sharePercent: number;
}

export interface PlanBreakdown {
  plan: TenantPlan;
  count: number;
  mrr: number;
  sharePercent: number;
}

export interface MonthlyGrowthPoint {
  month: string;
  newCount: number;
  cumulativeCount: number;
}

export interface PlatformAnalyticsSummary {
  totalTenants: number;
  activeTenants: number;
  trialTenants: number;
  suspendedTenants: number;
  expiredTenants: number;
  totalBranches: number;
  totalUnitsCapacity: number;
  totalStaffUsers: number;
  totalBookings30d: number;
  mrr: number;
  arr: number;
  arpu: number;
  expiringSoonTenants: PlatformTenant[];
  churnRiskTenants: PlatformTenant[];
  overdueTenants: PlatformTenant[];
  byBusinessType: BusinessTypeBreakdown[];
  byPlan: PlanBreakdown[];
  monthlyGrowth: MonthlyGrowthPoint[];
  paidInvoicesTotal: number;
  pendingInvoicesTotal: number;
  overdueInvoicesTotal: number;
  overdueInvoicesCount: number;
}

export const BUSINESS_TYPE_COLORS: Record<BusinessType, string> = {
  hotel: '#163B6B',
  villa_complex: '#C88B2C',
  resort: '#0D9488',
  restaurant: '#DC2626',
  cafe: '#9333EA',
  apartments: '#2563EB',
  other: '#64748B',
};

export function daysUntilExpiry(
  subscriptionEnd: string | null | undefined,
  today: string
): number | null {
  if (!subscriptionEnd) return null;
  const endDate = subscriptionEnd.slice(0, 10);
  if (endDate.length < 10) return null;
  return nightsBetween(today, endDate);
}

export function getTenantLastActivityIso(tenant: PlatformTenant): string | null {
  const candidates = [
    tenant.last_active_at,
    tenant.last_login_at,
    tenant.last_booking_at,
  ].filter((v): v is string => Boolean(v));
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => (a > b ? -1 : 1))[0];
}

export function classifyTenantHealth(
  tenant: PlatformTenant,
  today: string
): TenantHealthLevel {
  if (tenant.status === 'suspended' || tenant.status === 'archived') {
    return 'suspended';
  }
  const left = daysUntilExpiry(tenant.subscription_end, today);
  if (tenant.status === 'expired' || (left !== null && left < 0)) {
    return 'expired';
  }
  if (left !== null && left <= 14) {
    return 'expiring_soon';
  }

  const lastAct = getTenantLastActivityIso(tenant);
  if (!lastAct) {
    return 'at_risk';
  }
  const daysInactive = nightsBetween(lastAct.slice(0, 10), today);
  if (daysInactive >= 7) {
    return 'at_risk';
  }
  return 'healthy';
}

export function generateNextTenantCode(existingCodes: string[]): string {
  let maxNum = 0;
  for (const code of existingCodes) {
    const match = /(\d+)$/.exec(code || '');
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `CMP-${String(maxNum + 1).padStart(3, '0')}`;
}

export function slugifyCompanyName(name: string, fallbackCode: string): string {
  const cleaned = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (cleaned.length >= 3) return cleaned;
  return fallbackCode.toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

function buildLast6Months(today: string): string[] {
  const [yStr, mStr] = today.split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1-12
  const result: string[] = [];
  for (let i = 5; i >= 0; i -= 1) {
    const idx = (year * 12 + (month - 1)) - i;
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    result.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return result;
}

export function computePlatformAnalytics(
  tenants: PlatformTenant[],
  invoices: TenantInvoice[],
  today: string
): PlatformAnalyticsSummary {
  let activeTenants = 0;
  let trialTenants = 0;
  let suspendedTenants = 0;
  let expiredTenants = 0;
  let totalBranches = 0;
  let totalUnitsCapacity = 0;
  let totalStaffUsers = 0;
  let totalBookings30d = 0;
  let mrr = 0;

  const expiringSoonTenants: PlatformTenant[] = [];
  const churnRiskTenants: PlatformTenant[] = [];
  const overdueTenants: PlatformTenant[] = [];

  const typeMap = new Map<BusinessType, { count: number; branches: number; mrr: number }>();
  const planMap = new Map<TenantPlan, { count: number; mrr: number }>();

  for (const t of tenants) {
    const price = Math.max(0, Number(t.monthly_price || 0));
    if (t.status === 'active') {
      activeTenants += 1;
      mrr += price;
    } else if (t.status === 'trial') {
      trialTenants += 1;
    } else if (t.status === 'suspended' || t.status === 'archived') {
      suspendedTenants += 1;
    } else if (t.status === 'expired') {
      expiredTenants += 1;
    }

    totalBranches += Math.max(0, Number(t.branches_count || 0));
    totalUnitsCapacity += Math.max(
      0,
      Number(t.units_capacity || 0) || Number(t.units_count || 0)
    );
    totalStaffUsers += Math.max(0, Number(t.active_staff_count ?? t.staff_count ?? 0));
    totalBookings30d += Math.max(0, Number(t.bookings_30d || 0));

    const left = daysUntilExpiry(t.subscription_end, today);
    if ((t.status === 'active' || t.status === 'trial') && left !== null && left <= 14) {
      expiringSoonTenants.push(t);
    }

    if (t.payment_status === 'overdue') {
      overdueTenants.push(t);
    }

    if (
      (t.status === 'active' || t.status === 'trial') &&
      classifyTenantHealth(t, today) === 'at_risk'
    ) {
      churnRiskTenants.push(t);
    }

    const prevType = typeMap.get(t.business_type) || { count: 0, branches: 0, mrr: 0 };
    typeMap.set(t.business_type, {
      count: prevType.count + 1,
      branches: prevType.branches + Math.max(0, Number(t.branches_count || 0)),
      mrr: prevType.mrr + (t.status === 'active' ? price : 0),
    });

    const prevPlan = planMap.get(t.plan) || { count: 0, mrr: 0 };
    planMap.set(t.plan, {
      count: prevPlan.count + 1,
      mrr: prevPlan.mrr + (t.status === 'active' ? price : 0),
    });
  }

  const totalTenants = tenants.length;
  const arr = mrr * 12;
  const arpu = activeTenants > 0 ? Math.round(mrr / activeTenants) : 0;

  const byBusinessType: BusinessTypeBreakdown[] = Array.from(typeMap.entries())
    .map(([type, data]) => ({
      type,
      count: data.count,
      branches: data.branches,
      mrr: data.mrr,
      sharePercent:
        totalTenants > 0 ? Math.round((data.count / totalTenants) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.count - a.count || b.mrr - a.mrr);

  const byPlan: PlanBreakdown[] = Array.from(planMap.entries())
    .map(([plan, data]) => ({
      plan,
      count: data.count,
      mrr: data.mrr,
      sharePercent:
        totalTenants > 0 ? Math.round((data.count / totalTenants) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.mrr - a.mrr || b.count - a.count);

  const months = buildLast6Months(today);
  const firstMonth = months[0];
  let cumulative = tenants.filter(
    (t) => t.created_at && t.created_at.slice(0, 7) < firstMonth
  ).length;
  const monthlyGrowth: MonthlyGrowthPoint[] = months.map((month) => {
    const newCount = tenants.filter(
      (t) => t.created_at && t.created_at.slice(0, 7) === month
    ).length;
    cumulative += newCount;
    return { month, newCount, cumulativeCount: cumulative };
  });

  let paidInvoicesTotal = 0;
  let pendingInvoicesTotal = 0;
  let overdueInvoicesTotal = 0;
  let overdueInvoicesCount = 0;

  for (const inv of invoices) {
    const amt = Math.max(0, Number(inv.amount || 0));
    if (inv.status === 'paid') {
      paidInvoicesTotal += amt;
    } else if (inv.status === 'pending') {
      pendingInvoicesTotal += amt;
    } else if (inv.status === 'overdue') {
      overdueInvoicesTotal += amt;
      overdueInvoicesCount += 1;
    }
  }

  return {
    totalTenants,
    activeTenants,
    trialTenants,
    suspendedTenants,
    expiredTenants,
    totalBranches,
    totalUnitsCapacity,
    totalStaffUsers,
    totalBookings30d,
    mrr,
    arr,
    arpu,
    expiringSoonTenants,
    churnRiskTenants,
    overdueTenants,
    byBusinessType,
    byPlan,
    monthlyGrowth,
    paidInvoicesTotal,
    pendingInvoicesTotal,
    overdueInvoicesTotal,
    overdueInvoicesCount,
  };
}

export function exportPlatformExcelReport(
  tenants: PlatformTenant[],
  invoices: TenantInvoice[],
  analytics: PlatformAnalyticsSummary,
  lang: 'ar' | 'id'
): void {
  const wb = XLSX.utils.book_new();
  const tenantNameById = new Map(tenants.map((t) => [t.id, t.name]));

  const companiesSheetData = tenants.map((t) => ({
    [lang === 'ar' ? 'الكود' : 'Kode']: t.code,
    [lang === 'ar' ? 'اسم الشركة / المنشأة' : 'Nama Perusahaan']: t.name,
    [lang === 'ar' ? 'النوع' : 'Jenis']: t.business_type,
    [lang === 'ar' ? 'الحالة' : 'Status']: t.status,
    [lang === 'ar' ? 'الباقة' : 'Paket']: t.plan,
    [lang === 'ar' ? 'الفروع' : 'Cabang']: t.branches_count,
    [lang === 'ar' ? 'السعة' : 'Kapasitas']: t.units_capacity,
    [lang === 'ar' ? 'الموظفون' : 'Staf']: t.active_staff_count ?? t.staff_count ?? 0,
    [lang === 'ar' ? 'الاشتراك الشهري' : 'Harga Bulanan']: t.monthly_price,
    [lang === 'ar' ? 'انتهاء الاشتراك' : 'Berakhir']: t.subscription_end || '',
    [lang === 'ar' ? 'حالة السداد' : 'Pembayaran']: t.payment_status,
    [lang === 'ar' ? 'الدولة' : 'Negara']: t.country,
    [lang === 'ar' ? 'المدينة' : 'Kota']: t.city || '',
    [lang === 'ar' ? 'المالك' : 'Pemilik']: t.owner_name || '',
    [lang === 'ar' ? 'الهاتف' : 'Telepon']: t.owner_phone || '',
  }));

  const typeSheetData = analytics.byBusinessType.map((b) => ({
    [lang === 'ar' ? 'نوع النشاط' : 'Jenis Bisnis']: b.type,
    [lang === 'ar' ? 'عدد الشركات' : 'Jumlah']: b.count,
    [lang === 'ar' ? 'إجمالي الفروع' : 'Total Cabang']: b.branches,
    [lang === 'ar' ? 'MRR' : 'MRR']: b.mrr,
    [lang === 'ar' ? 'النسبة %' : 'Porsi %']: b.sharePercent,
  }));

  const invoiceSheetData = invoices.map((inv) => ({
    [lang === 'ar' ? 'رقم الفاتورة' : 'No Invoice']: inv.invoice_no,
    [lang === 'ar' ? 'الشركة' : 'Perusahaan']: tenantNameById.get(inv.tenant_id) || inv.tenant_id,
    [lang === 'ar' ? 'المبلغ' : 'Nominal']: inv.amount,
    [lang === 'ar' ? 'من' : 'Dari']: inv.period_from,
    [lang === 'ar' ? 'إلى' : 'Sampai']: inv.period_to,
    [lang === 'ar' ? 'الحالة' : 'Status']: inv.status,
    [lang === 'ar' ? 'طريقة الدفع' : 'Metode']: inv.payment_method || '',
  }));

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(companiesSheetData),
    'Companies'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(typeSheetData),
    'By Business Type'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(invoiceSheetData),
    'Invoices'
  );

  const fileDate = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `ALMAGD-Platform-Report-${fileDate}.xlsx`);
}
