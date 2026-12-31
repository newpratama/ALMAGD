import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TENANT_MODULES,
  classifyTenantHealth,
  computePlatformAnalytics,
  daysUntilExpiry,
  generateNextTenantCode,
  slugifyCompanyName,
  type PlatformTenant,
  type TenantInvoice,
} from './platformHelpers';

function makeTenant(overrides: Partial<PlatformTenant>): PlatformTenant {
  return {
    id: 't-1',
    code: 'CMP-001',
    name: 'Test Hotel',
    slug: 'test-hotel',
    business_type: 'hotel',
    status: 'active',
    plan: 'pro',
    billing_cycle: 'monthly',
    monthly_price: 1000000,
    currency: 'IDR',
    country: 'Indonesia',
    city: 'Jakarta',
    branches_count: 1,
    units_capacity: 20,
    max_staff: 10,
    owner_name: 'Owner',
    owner_phone: null,
    owner_email: null,
    custom_domain: null,
    subscription_start: '2026-01-01',
    subscription_end: '2027-06-01',
    payment_status: 'paid',
    modules: { ...DEFAULT_TENANT_MODULES },
    last_active_at: '2026-12-30T10:00:00Z',
    notes: null,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-12-30T10:00:00Z',
    active_staff_count: 4,
    bookings_30d: 35,
    ...overrides,
  };
}

describe('platformHelpers', () => {
  it('computes days until subscription expiry accurately', () => {
    expect(daysUntilExpiry('2027-01-10', '2026-12-31')).toBe(10);
    expect(daysUntilExpiry('2026-12-25', '2026-12-31')).toBe(-6);
    expect(daysUntilExpiry(null, '2026-12-31')).toBeNull();
  });

  it('classifies tenant health correctly', () => {
    expect(classifyTenantHealth(makeTenant({}), '2026-12-31')).toBe('healthy');
    expect(
      classifyTenantHealth(makeTenant({ status: 'suspended' }), '2026-12-31')
    ).toBe('suspended');
    expect(
      classifyTenantHealth(
        makeTenant({ subscription_end: '2026-12-20' }),
        '2026-12-31'
      )
    ).toBe('expired');
    expect(
      classifyTenantHealth(
        makeTenant({ subscription_end: '2027-01-07' }),
        '2026-12-31'
      )
    ).toBe('expiring_soon');
    expect(
      classifyTenantHealth(
        makeTenant({ last_active_at: '2026-12-10T00:00:00Z' }),
        '2026-12-31'
      )
    ).toBe('at_risk');
  });

  it('generates sequential tenant codes and slugs cleanly', () => {
    expect(generateNextTenantCode([])).toBe('CMP-001');
    expect(generateNextTenantCode(['CMP-001', 'CMP-009', 'CMP-004'])).toBe('CMP-010');
    expect(slugifyCompanyName('Golden Spoon Restaurant', 'CMP-002')).toBe(
      'golden-spoon-restaurant'
    );
    expect(slugifyCompanyName('مطعم المجد', 'CMP-003')).toBe('cmp-003');
  });

  it('computes platform analytics across restaurants, hotels, villas, MRR/ARR, and invoices', () => {
    const tenants: PlatformTenant[] = [
      makeTenant({
        id: 't1',
        code: 'CMP-001',
        business_type: 'villa_complex',
        status: 'active',
        plan: 'enterprise',
        monthly_price: 2500000,
        branches_count: 1,
        units_capacity: 96,
        active_staff_count: 5,
        bookings_30d: 80,
      }),
      makeTenant({
        id: 't2',
        code: 'CMP-002',
        business_type: 'restaurant',
        status: 'active',
        plan: 'pro',
        monthly_price: 1000000,
        branches_count: 3,
        units_capacity: 40,
        active_staff_count: 12,
        bookings_30d: 200,
        subscription_end: '2027-01-05', // expiring soon
        payment_status: 'overdue',
      }),
      makeTenant({
        id: 't3',
        code: 'CMP-003',
        business_type: 'restaurant',
        status: 'trial',
        plan: 'starter',
        monthly_price: 500000,
        branches_count: 1,
        units_capacity: 15,
        active_staff_count: 2,
        bookings_30d: 0,
        last_active_at: null, // churn risk
      }),
      makeTenant({
        id: 't4',
        code: 'CMP-004',
        business_type: 'hotel',
        status: 'suspended',
        plan: 'pro',
        monthly_price: 1500000,
        branches_count: 2,
        units_capacity: 50,
        active_staff_count: 6,
      }),
    ];

    const invoices: TenantInvoice[] = [
      {
        id: 'i1',
        tenant_id: 't1',
        invoice_no: 'INV-001',
        amount: 2500000,
        currency: 'IDR',
        period_from: '2026-12-01',
        period_to: '2026-12-31',
        status: 'paid',
        paid_at: '2026-12-01T10:00:00Z',
        payment_method: 'transfer',
        notes: null,
        created_at: '2026-12-01T10:00:00Z',
      },
      {
        id: 'i2',
        tenant_id: 't2',
        invoice_no: 'INV-002',
        amount: 1000000,
        currency: 'IDR',
        period_from: '2026-12-01',
        period_to: '2026-12-31',
        status: 'overdue',
        paid_at: null,
        payment_method: null,
        notes: null,
        created_at: '2026-12-01T10:00:00Z',
      },
    ];

    const summary = computePlatformAnalytics(tenants, invoices, '2026-12-31');

    expect(summary.totalTenants).toBe(4);
    expect(summary.activeTenants).toBe(2);
    expect(summary.trialTenants).toBe(1);
    expect(summary.suspendedTenants).toBe(1);
    expect(summary.totalBranches).toBe(7);
    expect(summary.totalUnitsCapacity).toBe(201);
    expect(summary.totalStaffUsers).toBe(25);
    expect(summary.mrr).toBe(3500000);
    expect(summary.arr).toBe(42000000);
    expect(summary.arpu).toBe(1750000);
    expect(summary.expiringSoonTenants.map((t) => t.id)).toEqual(['t2']);
    expect(summary.churnRiskTenants.map((t) => t.id)).toEqual(['t3']);
    expect(summary.overdueTenants.map((t) => t.id)).toEqual(['t2']);
    expect(summary.byBusinessType[0]).toMatchObject({
      type: 'restaurant',
      count: 2,
      branches: 4,
      sharePercent: 50,
    });
    expect(summary.paidInvoicesTotal).toBe(2500000);
    expect(summary.overdueInvoicesTotal).toBe(1000000);
    expect(summary.overdueInvoicesCount).toBe(1);
    expect(summary.monthlyGrowth).toHaveLength(6);
  });
});
