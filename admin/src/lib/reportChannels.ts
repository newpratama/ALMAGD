export type PaymentChannelCategory = 'cash' | 'transfer' | 'app' | 'other';
export type ReportPaymentFilter = 'all' | 'cash' | 'transfer' | 'app';

export interface RawPaymentForChannel {
  amount: number;
  method: string | null | undefined;
  bookingId?: string | null;
  sourceCode?: string | null;
  nights?: number;
}

export interface ChannelBreakdownBucket {
  key: string; // 'cash' | 'transfer' | 'app:tiket' | 'app:booking' | 'app:agoda' | 'app:traveloka' | 'app:trip' | 'app:other' | 'other'
  category: PaymentChannelCategory;
  appCode?: string;
  collected: number;
  bookings: number;
  nights: number;
  paymentsCount: number;
}

export interface ChannelBreakdownResult {
  bySource: Record<string, number>;
  buckets: ChannelBreakdownBucket[];
  total: number;
  totalsByCategory: {
    cash: number;
    transfer: number;
    app: number;
    other: number;
  };
}

export function resolvePaymentChannelKey(
  method: string | null | undefined,
  sourceCode: string | null | undefined
): { key: string; category: PaymentChannelCategory; appCode?: string } {
  const m = (method || '').toLowerCase();
  const src = (sourceCode || 'walk_in').toLowerCase();

  if (m === 'cash') {
    return { key: 'cash', category: 'cash' };
  }
  if (m === 'transfer') {
    return { key: 'transfer', category: 'transfer' };
  }
  if (m === 'app') {
    const appCode = src && src !== 'walk_in' && src !== 'other' ? src : 'other';
    return { key: `app:${appCode}`, category: 'app', appCode };
  }
  return { key: 'other', category: 'other' };
}

const BUCKET_ORDER: Record<string, number> = {
  cash: 1,
  transfer: 2,
  'app:booking': 10,
  'app:tiket': 11,
  'app:agoda': 12,
  'app:traveloka': 13,
  'app:trip': 14,
  'app:other': 19,
  other: 99,
};

export function buildChannelBreakdown(
  payments: RawPaymentForChannel[]
): ChannelBreakdownResult {
  const bySource: Record<string, number> = {};
  const totalsByCategory = { cash: 0, transfer: 0, app: 0, other: 0 };
  let total = 0;

  const bucketMap = new Map<
    string,
    {
      key: string;
      category: PaymentChannelCategory;
      appCode?: string;
      collected: number;
      bookingNights: Map<string, number>;
      paymentsCount: number;
    }
  >();

  for (let i = 0; i < payments.length; i++) {
    const p = payments[i];
    const amt = Number(p.amount || 0);
    const src = (p.sourceCode || 'walk_in').toLowerCase();
    bySource[src] = (bySource[src] || 0) + amt;
    total += amt;

    const { key, category, appCode } = resolvePaymentChannelKey(p.method, src);
    totalsByCategory[category] += amt;

    let bucket = bucketMap.get(key);
    if (!bucket) {
      bucket = {
        key,
        category,
        appCode,
        collected: 0,
        bookingNights: new Map<string, number>(),
        paymentsCount: 0,
      };
      bucketMap.set(key, bucket);
    }

    bucket.collected += amt;
    bucket.paymentsCount += 1;
    const bKey = p.bookingId ? String(p.bookingId) : `anon-${i}`;
    if (!bucket.bookingNights.has(bKey)) {
      bucket.bookingNights.set(bKey, Math.max(0, Number(p.nights || 0)));
    }
  }

  const buckets: ChannelBreakdownBucket[] = Array.from(bucketMap.values())
    .map((b) => {
      let nightsSum = 0;
      for (const n of b.bookingNights.values()) nightsSum += n;
      return {
        key: b.key,
        category: b.category,
        appCode: b.appCode,
        collected: b.collected,
        bookings: b.bookingNights.size,
        nights: nightsSum,
        paymentsCount: b.paymentsCount,
      };
    })
    .sort((a, b) => {
      const orderA = BUCKET_ORDER[a.key] ?? 50;
      const orderB = BUCKET_ORDER[b.key] ?? 50;
      if (orderA !== orderB) return orderA - orderB;
      return b.collected - a.collected;
    });

  return {
    bySource,
    buckets,
    total,
    totalsByCategory,
  };
}

export interface FilterablePaymentItem {
  id: string;
  amount: number;
  method: string;
  seq: number;
}

export interface FilterableOperationalRow {
  isVacant: boolean;
  sourceCode: string;
  todayCollected: number;
  payments: FilterablePaymentItem[];
}

export function filterOperationalRowsByPayment<T extends FilterableOperationalRow>(
  rows: T[],
  paymentFilter: ReportPaymentFilter,
  appFilter: string = 'all'
): T[] {
  if (paymentFilter === 'all') {
    return rows;
  }

  const result: T[] = [];
  const normalizedApp = (appFilter || 'all').toLowerCase();

  for (const row of rows) {
    if (row.isVacant) continue;

    const matchingPayments = row.payments.filter((p) => {
      const m = (p.method || '').toLowerCase();
      if (paymentFilter === 'cash') return m === 'cash';
      if (paymentFilter === 'transfer') return m === 'transfer';
      if (paymentFilter === 'app') {
        if (m !== 'app') return false;
        if (normalizedApp === 'all') return true;
        const rowSrc = (row.sourceCode || 'other').toLowerCase();
        if (normalizedApp === 'other') {
          return !rowSrc || rowSrc === 'walk_in' || rowSrc === 'other';
        }
        return rowSrc === normalizedApp;
      }
      return true;
    });

    if (matchingPayments.length === 0) continue;

    const filteredCollected = matchingPayments.reduce(
      (sum, p) => sum + Number(p.amount || 0),
      0
    );

    result.push({
      ...row,
      payments: matchingPayments,
      todayCollected: filteredCollected,
    });
  }

  return result;
}

export function formatUnitNameForLang(name: string, lang: 'ar' | 'id'): string {
  if (!name || lang !== 'ar') return name;
  return name
    .replace(/\bKamar\s+Lepas\s+(\d+)/gi, 'غرفة مستقلة $1')
    .replace(/\bVilla\s+(\d+)/gi, 'فيلا $1')
    .replace(/\bKamar\s+([A-Za-z0-9]+)/gi, 'غرفة $1')
    .replace(/\bRoom\s+([A-Za-z0-9]+)/gi, 'غرفة $1');
}
