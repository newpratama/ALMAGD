import React, { useState, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { useQuery } from '@tanstack/react-query';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { BarChart3, Building2, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { supabase } from '../lib/supabase';
import { useBookingSources, type BookingOverview } from '../api/bookings';
import { useReportDaily, useReportChannelCollections } from '../api/reports';
import { todayISO, addDaysISO, formatDateHuman, formatShortDateNumeric, nightsBetween } from '../lib/dates';
import { formatIDR, formatIDRWithCommas } from '../lib/money';
import {
  chunkIds,
  buildPaymentSequenceAndTotals,
  resolveOutsideBookingBalance,
  parseTransferNote,
  shouldIncludeOutsideBookingRow,
  type OperationalPaymentRecord,
} from '../lib/operationalReport';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { StatCard } from '../components/ui/StatCard';
import { Input } from '../components/ui/Input';
import { Table, Thead, Tbody, Tr, Th, Td } from '../components/ui/Table';
import { Badge } from '../components/ui/Badge';
import { StatusBadge } from '../components/booking/StatusBadge';
import { Spinner } from '../components/ui/Spinner';
import { EmptyState } from '../components/ui/EmptyState';
import { AppChannelsRevenueReport, type AppChannelItem } from '../components/report/AppChannelsRevenueReport';
import { OtaReconciliationPanel } from '../components/report/OtaReconciliationPanel';
import { PrintReportHeader } from '../components/report/PrintReportHeader';
import {
  filterOperationalRowsByPayment,
  formatUnitNameForLang,
  type ReportPaymentFilter,
} from '../lib/reportChannels';

type PeriodMode = 'today' | 'yesterday' | 'singleDay' | 'thisMonth' | 'lastMonth' | 'thisQuarter' | 'thisYear' | 'custom';

function getPeriodDates(mode: PeriodMode, singleDate?: string): { from: string; to: string } {
  const today = todayISO();

  if (mode === 'today') {
    return { from: today, to: today };
  }

  if (mode === 'yesterday') {
    const yesterday = addDaysISO(today, -1);
    return { from: yesterday, to: yesterday };
  }

  if (mode === 'singleDay') {
    const d = singleDate || today;
    return { from: d, to: d };
  }

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-based

  if (mode === 'thisMonth') {
    const from = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(year, month + 1, 0).getDate();
    const to = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return { from, to };
  }

  if (mode === 'lastMonth') {
    const prevMonthDate = new Date(year, month - 1, 1);
    const pYear = prevMonthDate.getFullYear();
    const pMonth = prevMonthDate.getMonth();
    const from = `${pYear}-${String(pMonth + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(pYear, pMonth + 1, 0).getDate();
    const to = `${pYear}-${String(pMonth + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return { from, to };
  }

  if (mode === 'thisQuarter') {
    const qMonth = Math.floor(month / 3) * 3;
    const from = `${year}-${String(qMonth + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(year, qMonth + 3, 0).getDate();
    const to = `${year}-${String(qMonth + 3).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return { from, to };
  }

  if (mode === 'thisYear') {
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }

  // default custom
  return { from: addDaysISO(todayISO(), -30), to: todayISO() };
}

export interface DailyReportRow {
  id: string;
  unitId?: number | null;
  unitName: string;
  unitKind: string;
  sortOrder: number;
  guestName: string;
  guestPhone: string | null;
  bookingCode: string;
  bookingId?: string | null;
  stayType: 'checkInToday' | 'stayover' | 'outsideTodayStay' | 'cancelledFee' | 'vacant';
  isOutsideStay: boolean;
  isVacant: boolean;
  checkIn: string;
  checkOut: string;
  nights: number;
  sourceCode: string;
  transferFromUnit?: string | null;
  transferBookingCode?: string | null;
  todayCollected: number;
  payments: Array<{
    id: string;
    amount: number;
    method: string;
    seq: number;
    reference?: string | null;
  }>;
  totalAmount: number;
  balance: number;
  status: string;
}

export const ReportsPage: React.FC = () => {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState<'general' | 'reconcile'>('general');

  const [periodMode, setPeriodMode] = useState<PeriodMode>(() => {
    try {
      const saved = localStorage.getItem('almagd_reports_period_mode');
      if (
        saved &&
        ['today', 'yesterday', 'singleDay', 'thisMonth', 'lastMonth', 'thisQuarter', 'thisYear', 'custom'].includes(saved)
      ) {
        return saved as PeriodMode;
      }
    } catch {}
    return 'today';
  });
  const [singleDayDate, setSingleDayDate] = useState<string>(todayISO());
  const [customFrom, setCustomFrom] = useState(addDaysISO(todayISO(), -30));
  const [customTo, setCustomTo] = useState(todayISO());

  const handleSetPeriodMode = (mode: PeriodMode) => {
    setPeriodMode(mode);
    try {
      localStorage.setItem('almagd_reports_period_mode', mode);
    } catch {}
    if (mode === 'singleDay' && !singleDayDate) {
      setSingleDayDate(todayISO());
    }
  };

  // Density & View filters for operational report
  const [isDense, setIsDense] = useState<boolean>(true);
  const [unitViewFilter, setUnitViewFilter] = useState<'occupied' | 'occupied_villas' | 'occupied_rooms'>('occupied');
  const [unitSearch, setUnitSearch] = useState<string>('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<ReportPaymentFilter>('all');
  const [selectedAppFilter, setSelectedAppFilter] = useState<string>('all');

  const { from, to } = useMemo(() => {
    if (periodMode === 'singleDay') {
      return { from: singleDayDate, to: singleDayDate };
    }
    if (periodMode === 'custom') {
      return { from: customFrom, to: customTo };
    }
    return getPeriodDates(periodMode, singleDayDate);
  }, [periodMode, singleDayDate, customFrom, customTo]);

  const {
    data: daily = [],
    isLoading: loadingDaily,
    isFetching: fetchingDaily,
    refetch: refetchDaily,
  } = useReportDaily(from, to);

  const {
    data: channelCollectionsData,
    isLoading: loadingChannelCollections,
    isFetching: fetchingChannelCollections,
    refetch: refetchChannelCollections,
  } = useReportChannelCollections(from, to);

  const { data: sources = [] } = useBookingSources();

  const sourceColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sources) map.set(s.code, s.color);
    return map;
  }, [sources]);

  const sourceLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sources) {
      const i18nKey = `source.${s.code}`;
      const translated = t(i18nKey);
      map.set(s.code, translated !== i18nKey ? translated : s.label);
    }
    return map;
  }, [sources, t]);

  const isSingleDay = from === to;
  const {
    data: operationalReport,
    isLoading: loadingOperational,
    isFetching: fetchingOperational,
    refetch: refetchOperational,
  } = useQuery({
    queryKey: ['report-daily-operational', from, to],
    queryFn: async () => {
      if (!supabase || !from || !to) return null;
      const client = supabase;

      // Fetch units, in-house stays, and payments concurrently for maximum speed
      const [unitsRes, inHouseRes, paymentsRes] = await Promise.all([
        client
          .from('units')
          .select('id, name, kind, sort_order, active, parent_id')
          .order('sort_order', { ascending: true }),
        client
          .from('booking_overview')
          .select('*')
          .lte('check_in', to)
          .gt('check_out', from)
          .neq('status', 'cancelled')
          .order('check_in', { ascending: true }),
        client
          .from('payments')
          .select('*, bookings(id, code, unit_id, check_in, check_out, total_amount, source_code, status, guests(full_name, phone), units(id, name, kind, sort_order))')
          .gte('paid_on', from)
          .lte('paid_on', to)
          .order('paid_on', { ascending: true })
          .order('created_at', { ascending: true }),
      ]);

      if (unitsRes.error) throw unitsRes.error;
      if (inHouseRes.error) throw inHouseRes.error;
      if (paymentsRes.error) throw paymentsRes.error;

      const allUnits = unitsRes.data || [];
      const inHouse = (inHouseRes.data || []) as BookingOverview[];
      const paymentsToday = paymentsRes.data || [];

      // Collect all booking IDs to compute payment sequences, and identify outside-stay
      // bookings so we can fetch their authoritative total balance from booking_overview.
      const inHouseIdSet = new Set<string>();
      const allBookingIds = new Set<string>();
      inHouse.forEach((b) => {
        if (b.id) {
          inHouseIdSet.add(b.id);
          allBookingIds.add(b.id);
        }
      });
      const outsideBookingIdSet = new Set<string>();
      paymentsToday.forEach((p) => {
        if (p.booking_id) {
          allBookingIds.add(p.booking_id);
          if (!inHouseIdSet.has(p.booking_id)) {
            outsideBookingIdSet.add(p.booking_id);
          }
        }
      });

      const paymentBatches = chunkIds(Array.from(allBookingIds), 50);
      const outsideOverviewBatches = chunkIds(Array.from(outsideBookingIdSet), 50);

      const [paymentBatchResults, outsideOverviewResults] = await Promise.all([
        Promise.all(
          paymentBatches.map((batch) =>
            client
              .from('payments')
              .select('id, booking_id, created_at, paid_on, amount')
              .in('booking_id', batch)
              .order('paid_on', { ascending: true })
              .order('created_at', { ascending: true })
          )
        ),
        Promise.all(
          outsideOverviewBatches.map((batch) =>
            client
              .from('booking_overview')
              .select('id, balance, paid, total_amount')
              .in('id', batch)
          )
        ),
      ]);

      const allPaymentsData: OperationalPaymentRecord[] = [];
      for (const res of paymentBatchResults) {
        if (res.error) throw res.error;
        if (res.data) {
          allPaymentsData.push(
            ...res.data.map((p) => ({
              id: p.id,
              booking_id: p.booking_id,
              created_at: p.created_at,
              paid_on: p.paid_on,
              amount: Number(p.amount || 0),
            }))
          );
        }
      }

      const outsideOverviewMap = new Map<string, { balance: number | null; paid: number | null; total_amount: number | null }>();
      for (const res of outsideOverviewResults) {
        if (res.error) throw res.error;
        for (const row of res.data || []) {
          if (row.id) {
            outsideOverviewMap.set(row.id, {
              balance: row.balance,
              paid: row.paid,
              total_amount: row.total_amount,
            });
          }
        }
      }

      const { seqMap, totalPaidByBooking } = buildPaymentSequenceAndTotals(allPaymentsData);

      // Group payments by booking
      const paymentsByBooking = new Map<string, any[]>();
      for (const p of paymentsToday) {
        const arr = paymentsByBooking.get(p.booking_id) || [];
        arr.push({
          ...p,
          seq: seqMap.get(p.id) || 1,
        });
        paymentsByBooking.set(p.booking_id, arr);
      }

      const inHouseByUnitId = new Map<number, BookingOverview[]>();
      const inHouseByUnitName = new Map<string, BookingOverview[]>();
      const processedInHouseIds = new Set<string>();

      for (const b of inHouse) {
        if (!b.id) continue;
        if (b.unit_id) {
          const arr = inHouseByUnitId.get(b.unit_id) || [];
          arr.push(b);
          inHouseByUnitId.set(b.unit_id, arr);
        }
        if (b.unit_name) {
          const arr = inHouseByUnitName.get(b.unit_name) || [];
          arr.push(b);
          inHouseByUnitName.set(b.unit_name, arr);
        }
      }

      const rows: DailyReportRow[] = [];

      // A. Populate from allUnits to guarantee complete property display
      for (const u of allUnits) {
        const unitBookings = inHouseByUnitId.get(u.id) || inHouseByUnitName.get(u.name) || [];

        if (unitBookings.length > 0) {
          for (const b of unitBookings) {
            if (!b.id) continue;
            processedInHouseIds.add(b.id);
            const isCheckInInPeriod = Boolean(b.check_in && b.check_in >= from && b.check_in <= to);
            const stayType: 'checkInToday' | 'stayover' = isCheckInInPeriod ? 'checkInToday' : 'stayover';
            const payments = paymentsByBooking.get(b.id) || [];
            const todayCollected = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

            const { transferFromUnit, transferBookingCode } = parseTransferNote(b.notes);

            rows.push({
              id: b.id,
              unitId: u.id,
              unitName: u.name,
              unitKind: u.kind,
              sortOrder: u.sort_order,
              guestName: b.guest_name || '—',
              guestPhone: b.guest_phone || null,
              bookingCode: b.code || '—',
              bookingId: b.id,
              stayType,
              isOutsideStay: false,
              isVacant: false,
              checkIn: b.check_in || '—',
              checkOut: b.check_out || '—',
              nights: b.nights ?? 1,
              sourceCode: b.source_code || 'walk_in',
              transferFromUnit,
              transferBookingCode,
              todayCollected,
              payments,
              totalAmount: Number(b.total_amount || 0),
              balance: Math.max(0, Number(b.balance || 0)),
              status: b.status || 'confirmed',
            });
          }
        } else {
          // Vacant unit
          rows.push({
            id: `vacant-${u.id}`,
            unitId: u.id,
            unitName: u.name,
            unitKind: u.kind,
            sortOrder: u.sort_order,
            guestName: '—',
            guestPhone: null,
            bookingCode: '—',
            bookingId: null,
            stayType: 'vacant',
            isOutsideStay: false,
            isVacant: true,
            checkIn: '',
            checkOut: '',
            nights: 0,
            sourceCode: '—',
            todayCollected: 0,
            payments: [],
            totalAmount: 0,
            balance: 0,
            status: 'available',
          });
        }
      }

      // Any in-house bookings not matched to allUnits
      for (const b of inHouse) {
        if (b.id && !processedInHouseIds.has(b.id)) {
          const isCheckInInPeriod = Boolean(b.check_in && b.check_in >= from && b.check_in <= to);
          const stayType: 'checkInToday' | 'stayover' = isCheckInInPeriod ? 'checkInToday' : 'stayover';
          const payments = paymentsByBooking.get(b.id) || [];
          const todayCollected = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

          const { transferFromUnit, transferBookingCode } = parseTransferNote(b.notes);

          rows.push({
            id: b.id,
            unitId: b.unit_id || null,
            unitName: b.unit_name || '—',
            unitKind: b.unit_kind || 'room',
            sortOrder: 9999,
            guestName: b.guest_name || '—',
            guestPhone: b.guest_phone || null,
            bookingCode: b.code || '—',
            bookingId: b.id,
            stayType,
            isOutsideStay: false,
            isVacant: false,
            checkIn: b.check_in || '—',
            checkOut: b.check_out || '—',
            nights: b.nights ?? 1,
            sourceCode: b.source_code || 'walk_in',
            transferFromUnit,
            transferBookingCode,
            todayCollected,
            payments,
            totalAmount: Number(b.total_amount || 0),
            balance: Math.max(0, Number(b.balance || 0)),
            status: b.status || 'confirmed',
          });
        }
      }

      // Any outside payments collected on this date/period for other bookings
      // (including non-refundable cancellation fees & refund transactions on cancelled/no-show bookings)
      for (const p of paymentsToday) {
        const b = (p as any).bookings;
        if (!b || !b.id || processedInHouseIds.has(b.id)) continue;
        processedInHouseIds.add(b.id);
        const payments = paymentsByBooking.get(b.id) || [];
        const todayCollected = payments.reduce((sum, pay) => sum + Number(pay.amount || 0), 0);

        // Skip only if there is zero net payment activity across all methods in this period
        if (!shouldIncludeOutsideBookingRow(payments)) continue;

        const isCancelledOrNoShow = b.status === 'cancelled' || b.status === 'no_show';
        const overview = outsideOverviewMap.get(b.id);
        const totalAmount = Number(overview?.total_amount ?? b.total_amount ?? 0);
        const balance = resolveOutsideBookingBalance({
          totalAmount,
          overviewBalance: overview?.balance,
          totalPaid: totalPaidByBooking.get(b.id),
          fallbackCollectedInPeriod: todayCollected,
        });

        rows.push({
          id: `outside-pay-${b.id}`,
          unitId: b.unit_id || null,
          unitName: b.units?.name || '—',
          unitKind: b.units?.kind || 'room',
          sortOrder: b.units?.sort_order ?? 9999,
          guestName: b.guests?.full_name || '—',
          guestPhone: b.guests?.phone || null,
          bookingCode: b.code || '—',
          bookingId: b.id,
          stayType: isCancelledOrNoShow ? 'cancelledFee' : 'outsideTodayStay',
          isOutsideStay: true,
          isVacant: false,
          checkIn: b.check_in || '—',
          checkOut: b.check_out || '—',
          nights: isCancelledOrNoShow ? 0 : Math.max(1, nightsBetween(b.check_in, b.check_out)),
          sourceCode: b.source_code || 'walk_in',
          todayCollected,
          payments,
          totalAmount,
          balance,
          status: b.status || 'confirmed',
        });
      }

      // Sort rows by sortOrder, then unitName, then checkIn
      rows.sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        const uCmp = (a.unitName || '').localeCompare(b.unitName || '', undefined, { numeric: true });
        if (uCmp !== 0) return uCmp;
        return (a.checkIn || '').localeCompare(b.checkIn || '');
      });

      // Financial summary
      let totalCash = 0;
      let totalTransfer = 0;
      let totalApp = 0;
      let totalOther = 0;
      let grandTotal = 0;

      for (const r of rows) {
        for (const p of r.payments) {
          const amt = Number(p.amount || 0);
          grandTotal += amt;
          if (p.method === 'cash') totalCash += amt;
          else if (p.method === 'transfer') totalTransfer += amt;
          else if (p.method === 'app') totalApp += amt;
          else totalOther += amt;
        }
      }

      const isActiveOccupancyRow = (r: DailyReportRow) =>
        !r.isVacant && r.status !== 'cancelled' && r.status !== 'no_show';
      const occupiedUnitIds = new Set(
        rows.filter((r) => isActiveOccupancyRow(r) && r.unitId).map((r) => r.unitId)
      );

      const occupiedVillaCount = rows.filter((r) => isActiveOccupancyRow(r) && r.unitKind === 'villa').length;
      const occupiedRoomCount = rows.filter((r) => isActiveOccupancyRow(r) && r.unitKind === 'room').length;

      // --- Compute Unit Performance (Villas & Independent Rooms) ---
      const parentUnitMap = new Map<number, any>();
      allUnits.forEach((u) => {
        if (!u.parent_id) parentUnitMap.set(u.id, u);
      });

      const subToParent = new Map<number, number>();
      allUnits.forEach((u) => {
        if (u.parent_id) subToParent.set(u.id, u.parent_id);
        else subToParent.set(u.id, u.id);
      });

      function getArabicUnitName(name: string): string {
        const v = name.match(/Villa\s+(\d+)/i);
        if (v) return `فيلا ${v[1]}`;
        const k = name.match(/Kamar\s+Lepas\s+(\d+)/i);
        if (k) return `غرفة مستقلة ${k[1]}`;
        return name;
      }

      const unitMetrics = new Map<number, {
        id: number;
        name: string;
        arabicName: string;
        kind: 'villa' | 'room';
        sortOrder: number;
        bookingsCount: Set<string>;
        nightsOccupied: number;
        revenue: number;
        paid: number;
      }>();

      for (const [id, u] of parentUnitMap.entries()) {
        unitMetrics.set(id, {
          id,
          name: u.name,
          arabicName: getArabicUnitName(u.name),
          kind: u.kind === 'villa' ? 'villa' : 'room',
          sortOrder: u.sort_order ?? 9999,
          bookingsCount: new Set(),
          nightsOccupied: 0,
          revenue: 0,
          paid: 0,
        });
      }

      // Aggregate payments
      for (const p of paymentsToday) {
        const b = p.bookings;
        if (!b?.unit_id) continue;
        const parentId = subToParent.get(b.unit_id);
        if (parentId && unitMetrics.has(parentId)) {
          unitMetrics.get(parentId)!.paid += Number(p.amount || 0);
        }
      }

      // Aggregate distributed revenue and occupied nights for stays overlapping [from, to]
      for (const b of inHouse) {
        if (!b.unit_id || b.status === 'cancelled' || !b.check_in || !b.check_out) continue;
        const parentId = subToParent.get(b.unit_id);
        if (!parentId || !unitMetrics.has(parentId)) continue;
        const m = unitMetrics.get(parentId)!;

        // Calculate overlap nights
        const bCheckIn = b.check_in;
        const bCheckOut = b.check_out;
        const cIn = bCheckIn < from ? from : bCheckIn;
        const toPlusOne = new Date(new Date(to).getTime() + 86400000).toISOString().slice(0, 10);
        const cOut = bCheckOut > toPlusOne ? toPlusOne : bCheckOut;

        const totalNights = Math.max(1, (new Date(bCheckOut).getTime() - new Date(bCheckIn).getTime()) / 86400000);
        const overlapNights = Math.max(0, (new Date(cOut).getTime() - new Date(cIn).getTime()) / 86400000);
        const nightRate = Number(b.total_amount || 0) / totalNights;
        const rev = nightRate * overlapNights;

        m.revenue += rev;
        m.nightsOccupied += overlapNights;
        if (b.id) m.bookingsCount.add(b.id);
      }

      // Convert to items list and compute totals
      let totalVillasPaid = 0, totalVillasRev = 0, totalVillasNights = 0, totalVillasBookings = 0;
      let totalRoomsPaid = 0, totalRoomsRev = 0, totalRoomsNights = 0, totalRoomsBookings = 0;
      let grandTotalUnitPaid = 0, grandTotalUnitRev = 0, grandTotalUnitNights = 0, grandTotalUnitBookings = 0;

      for (const m of unitMetrics.values()) {
        const bCount = m.bookingsCount.size;
        grandTotalUnitPaid += m.paid;
        grandTotalUnitRev += m.revenue;
        grandTotalUnitNights += m.nightsOccupied;
        grandTotalUnitBookings += bCount;

        if (m.kind === 'villa') {
          totalVillasPaid += m.paid;
          totalVillasRev += m.revenue;
          totalVillasNights += m.nightsOccupied;
          totalVillasBookings += bCount;
        } else {
          totalRoomsPaid += m.paid;
          totalRoomsRev += m.revenue;
          totalRoomsNights += m.nightsOccupied;
          totalRoomsBookings += bCount;
        }
      }

      const performanceItems = Array.from(unitMetrics.values())
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((m) => {
          const bCount = m.bookingsCount.size;
          return {
            id: m.id,
            name: m.name,
            arabicName: m.arabicName,
            kind: m.kind,
            sortOrder: m.sortOrder,
            bookingsCount: bCount,
            nightsOccupied: m.nightsOccupied,
            revenue: Math.round(m.revenue),
            paid: m.paid,
            adr: m.nightsOccupied > 0 ? Math.round(m.revenue / m.nightsOccupied) : 0,
            sharePercent: grandTotalUnitPaid > 0 ? (m.paid / grandTotalUnitPaid) * 100 : 0,
          };
        });

      const totalVillas = {
        bookingsCount: totalVillasBookings,
        nightsOccupied: totalVillasNights,
        revenue: Math.round(totalVillasRev),
        paid: totalVillasPaid,
        adr: totalVillasNights > 0 ? Math.round(totalVillasRev / totalVillasNights) : 0,
        sharePercent: grandTotalUnitPaid > 0 ? (totalVillasPaid / grandTotalUnitPaid) * 100 : 0,
      };

      const totalRooms = {
        bookingsCount: totalRoomsBookings,
        nightsOccupied: totalRoomsNights,
        revenue: Math.round(totalRoomsRev),
        paid: totalRoomsPaid,
        adr: totalRoomsNights > 0 ? Math.round(totalRoomsRev / totalRoomsNights) : 0,
        sharePercent: grandTotalUnitPaid > 0 ? (totalRoomsPaid / grandTotalUnitPaid) * 100 : 0,
      };

      const grandTotalUnitPerf = {
        bookingsCount: grandTotalUnitBookings,
        nightsOccupied: grandTotalUnitNights,
        revenue: Math.round(grandTotalUnitRev),
        paid: grandTotalUnitPaid,
        adr: grandTotalUnitNights > 0 ? Math.round(grandTotalUnitRev / grandTotalUnitNights) : 0,
        sharePercent: 100,
      };

      return {
        rows,
        totalCount: allUnits.length,
        inHouseCount: inHouse.length,
        vacantCount: Math.max(0, allUnits.length - occupiedUnitIds.size),
        outsideCount: rows.filter((r) => r.isOutsideStay).length,
        occupiedVillaCount,
        occupiedRoomCount,
        villaCount: isSingleDay ? allUnits.filter((u) => u.kind === 'villa').length : occupiedVillaCount,
        roomCount: isSingleDay ? allUnits.filter((u) => u.kind === 'room').length : occupiedRoomCount,
        unitPerformance: {
          items: performanceItems,
          totalVillas,
          totalRooms,
          grandTotal: grandTotalUnitPerf,
        },
        summary: {
          totalCash,
          totalTransfer,
          totalApp,
          totalOther,
          grandTotal,
        },
      };
    },
    enabled: Boolean(from && to && to >= from),
  });

  const baseFilteredRows = useMemo(() => {
    if (!operationalReport) return [];
    let list = operationalReport.rows;

    const includeNonVacantRow = (r: DailyReportRow) =>
      !r.isVacant && (r.status !== 'cancelled' || r.payments.length > 0);

    if (unitViewFilter === 'occupied') {
      list = list.filter((r) => includeNonVacantRow(r));
    } else if (unitViewFilter === 'occupied_villas') {
      list = list.filter((r) => includeNonVacantRow(r) && r.unitKind === 'villa');
    } else if (unitViewFilter === 'occupied_rooms') {
      list = list.filter((r) => includeNonVacantRow(r) && r.unitKind === 'room');
    }

    if (unitSearch.trim()) {
      const q = unitSearch.toLowerCase().trim();
      list = list.filter((r) => {
        const localizedUnit = formatUnitNameForLang(r.unitName, lang).toLowerCase();
        return (
          r.unitName.toLowerCase().includes(q) ||
          localizedUnit.includes(q) ||
          r.guestName.toLowerCase().includes(q) ||
          r.bookingCode.toLowerCase().includes(q) ||
          (r.guestPhone && r.guestPhone.includes(q))
        );
      });
    }

    return list;
  }, [operationalReport, unitViewFilter, unitSearch, lang]);

  // Live payment-method & specific-app counts and totals derived from baseFilteredRows
  const paymentFilterStats = useMemo(() => {
    let allTotal = 0;
    let cashCount = 0;
    let cashTotal = 0;
    let transferCount = 0;
    let transferTotal = 0;
    let appCount = 0;
    let appTotal = 0;

    const appMap = new Map<
      string,
      { code: string; label: string; color: string; count: number; total: number }
    >();

    // Seed known OTA app sources from booking_sources so users can always see/filter them
    for (const s of sources) {
      const code = s.code.toLowerCase();
      if (code === 'walk_in' || code === 'other') continue;
      appMap.set(code, {
        code,
        label: sourceLabelMap.get(s.code) || s.label,
        color: s.color || '#6B46C1',
        count: 0,
        total: 0,
      });
    }

    for (const r of baseFilteredRows) {
      if (r.isVacant) continue;
      allTotal += r.todayCollected;

      let hasCash = false;
      let hasTransfer = false;
      let hasApp = false;
      const appsSeenOnRow = new Set<string>();

      for (const p of r.payments) {
        const amt = Number(p.amount || 0);
        const m = (p.method || '').toLowerCase();
        if (m === 'cash') {
          hasCash = true;
          cashTotal += amt;
        } else if (m === 'transfer') {
          hasTransfer = true;
          transferTotal += amt;
        } else if (m === 'app') {
          hasApp = true;
          appTotal += amt;
          const rawSrc = (r.sourceCode || 'other').toLowerCase();
          const appCode = rawSrc && rawSrc !== 'walk_in' ? rawSrc : 'other';
          let entry = appMap.get(appCode);
          if (!entry) {
            entry = {
              code: appCode,
              label:
                appCode === 'other'
                  ? t('report.otherApp')
                  : sourceLabelMap.get(appCode) || appCode,
              color: sourceColorMap.get(appCode) || '#6B46C1',
              count: 0,
              total: 0,
            };
            appMap.set(appCode, entry);
          }
          entry.total += amt;
          if (!appsSeenOnRow.has(appCode)) {
            entry.count += 1;
            appsSeenOnRow.add(appCode);
          }
        }
      }

      if (hasCash) cashCount += 1;
      if (hasTransfer) transferCount += 1;
      if (hasApp) appCount += 1;
    }

    const appOptions = Array.from(appMap.values()).sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      return a.label.localeCompare(b.label);
    });

    return {
      allCount: baseFilteredRows.length,
      allTotal,
      cashCount,
      cashTotal,
      transferCount,
      transferTotal,
      appCount,
      appTotal,
      appOptions,
    };
  }, [baseFilteredRows, sources, sourceLabelMap, sourceColorMap, t]);

  const filteredRows = useMemo(() => {
    return filterOperationalRowsByPayment(
      baseFilteredRows,
      paymentMethodFilter,
      selectedAppFilter
    );
  }, [baseFilteredRows, paymentMethodFilter, selectedAppFilter]);

  const filteredSummary = useMemo(() => {
    let totalCash = 0;
    let totalTransfer = 0;
    let totalApp = 0;
    let totalOther = 0;
    for (const r of filteredRows) {
      if (r.isVacant) continue;
      for (const p of r.payments) {
        const amt = Number(p.amount || 0);
        if (p.method === 'cash') totalCash += amt;
        else if (p.method === 'transfer') totalTransfer += amt;
        else if (p.method === 'app') totalApp += amt;
        else totalOther += amt;
      }
    }
    return {
      totalCash,
      totalTransfer,
      totalApp,
      totalOther,
      grandTotal: totalCash + totalTransfer + totalApp + totalOther,
    };
  }, [filteredRows]);

  const activePaymentFilterLabel = useMemo(() => {
    if (paymentMethodFilter === 'all') return null;
    if (paymentMethodFilter === 'cash') return `💵 ${t('report.filterPaymentCash')}`;
    if (paymentMethodFilter === 'transfer') return `🏦 ${t('report.filterPaymentTransfer')}`;
    if (selectedAppFilter !== 'all') {
      const appName =
        selectedAppFilter === 'other'
          ? t('report.otherApp')
          : sourceLabelMap.get(selectedAppFilter) || selectedAppFilter;
      return `📱 ${t('report.filterPaymentApp')} — ${appName}`;
    }
    return `📱 ${t('report.filterPaymentApp')} (${t('report.allApps')})`;
  }, [paymentMethodFilter, selectedAppFilter, sourceLabelMap, t]);

  const activeChannelCode = useMemo(() => {
    if (paymentMethodFilter === 'cash') return 'cash';
    if (paymentMethodFilter === 'transfer') return 'transfer';
    if (paymentMethodFilter === 'app' && selectedAppFilter !== 'all') {
      return `app:${selectedAppFilter}`;
    }
    return null;
  }, [paymentMethodFilter, selectedAppFilter]);

  const handleSelectChannelFromSummary = (item: AppChannelItem | null) => {
    if (!item) {
      setPaymentMethodFilter('all');
      setSelectedAppFilter('all');
      return;
    }
    if (item.category === 'cash') {
      setPaymentMethodFilter('cash');
      setSelectedAppFilter('all');
    } else if (item.category === 'transfer') {
      setPaymentMethodFilter('transfer');
      setSelectedAppFilter('all');
    } else if (item.category === 'app') {
      setPaymentMethodFilter('app');
      setSelectedAppFilter(item.appCode || 'all');
    } else {
      setPaymentMethodFilter('all');
      setSelectedAppFilter('all');
    }
  };

  // Compute KPIs
  const kpis = useMemo(() => {
    let totalRevenue = 0;
    let totalOccupied = 0;
    let totalCapacity = 0;
    let totalRooms = 0;
    let cash = 0;
    let transfer = 0;
    let app = 0;
    let other = 0;

    for (const d of daily) {
      totalRevenue += Number(d.revenue || 0);
      totalOccupied += d.rooms_occupied;
      totalCapacity += Math.max(0, d.rooms_total - d.rooms_blocked);
      totalRooms += d.rooms_total;
      cash += Number(d.paid_cash || 0);
      transfer += Number(d.paid_transfer || 0);
      app += Number(d.paid_app || 0);
      other += Number(d.paid_other || 0);
    }

    const totalReceived = cash + transfer + app + other;
    const occupancyPercent = totalCapacity > 0 ? Math.round((totalOccupied / totalCapacity) * 100) : 0;
    const adr = totalOccupied > 0 ? Math.round(totalRevenue / totalOccupied) : 0;
    const revpar = totalRooms > 0 ? Math.round(totalRevenue / totalRooms) : 0;

    return {
      totalRevenue,
      occupancyPercent,
      adr,
      revpar,
      totalReceived,
      cash,
      transfer,
      app,
      other,
      totalOccupied,
    };
  }, [daily]);

  // Aggregate monthly rows
  const monthlyData = useMemo(() => {
    const map = new Map<
      string,
      {
        month: string;
        revenue: number;
        cash: number;
        transfer: number;
        app: number;
        roomNights: number;
        capacity: number;
      }
    >();

    for (const d of daily) {
      const m = d.day.slice(0, 7);
      const curr = map.get(m) || {
        month: m,
        revenue: 0,
        cash: 0,
        transfer: 0,
        app: 0,
        roomNights: 0,
        capacity: 0,
      };
      curr.revenue += Number(d.revenue || 0);
      curr.cash += Number(d.paid_cash || 0);
      curr.transfer += Number(d.paid_transfer || 0);
      curr.app += Number(d.paid_app || 0) + Number(d.paid_other || 0);
      curr.roomNights += d.rooms_occupied;
      curr.capacity += Math.max(0, d.rooms_total - d.rooms_blocked);
      map.set(m, curr);
    }

    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
  }, [daily]);

  // Chart data
  const occupancyChartData = useMemo(() => {
    return daily.map((d) => {
      const cap = Math.max(0, d.rooms_total - d.rooms_blocked);
      const pct = cap > 0 ? Math.round((d.rooms_occupied / cap) * 100) : 0;
      return {
        date: formatShortDateNumeric(d.day),
        occupancy: pct,
        occupied: d.rooms_occupied,
      };
    });
  }, [daily]);

  const revenueChartData = useMemo(() => {
    if (daily.length > 62) {
      return monthlyData.map((m) => ({
        label: m.month,
        revenue: m.revenue,
      }));
    }
    return daily.map((d) => ({
      label: formatShortDateNumeric(d.day),
      revenue: Number(d.revenue || 0),
    }));
  }, [daily, monthlyData]);

  // Channel collections breakdown: Cash (كاش), Transfer (تحويل), and each App individually
  const channelReportItems = useMemo<AppChannelItem[]>(() => {
    const buckets = channelCollectionsData?.buckets || [];
    const sumCollected = channelCollectionsData?.total ?? 0;

    return buckets.map((b) => {
      const share = sumCollected > 0 ? (b.collected / sumCollected) * 100 : 0;

      if (b.category === 'cash') {
        return {
          code: 'cash',
          category: 'cash',
          label: t('report.channelCashLabel'),
          color: '#2E7D4F',
          bookings: b.bookings,
          nights: b.nights,
          collected: b.collected,
          sharePercent: share,
        };
      }

      if (b.category === 'transfer') {
        return {
          code: 'transfer',
          category: 'transfer',
          label: t('report.channelTransferLabel'),
          color: '#2563EB',
          bookings: b.bookings,
          nights: b.nights,
          collected: b.collected,
          sharePercent: share,
        };
      }

      if (b.category === 'app') {
        const appCode = b.appCode || 'other';
        const appLabel =
          appCode === 'other'
            ? t('report.otherApp')
            : sourceLabelMap.get(appCode) || appCode;
        return {
          code: b.key,
          category: 'app',
          appCode,
          label: appLabel,
          subtitle: lang === 'ar' ? 'عبر التطبيق' : 'Melalui Aplikasi',
          color: sourceColorMap.get(appCode) || '#7C3AED',
          bookings: b.bookings,
          nights: b.nights,
          collected: b.collected,
          sharePercent: share,
        };
      }

      return {
        code: b.key,
        category: 'other',
        label: t('report.channelOtherLabel'),
        color: '#536275',
        bookings: b.bookings,
        nights: b.nights,
        collected: b.collected,
        sharePercent: share,
      };
    });
  }, [channelCollectionsData, sourceLabelMap, sourceColorMap, t, lang]);

  const channelTotalCollected = useMemo(() => {
    if (channelCollectionsData && typeof channelCollectionsData.total === 'number') {
      return channelCollectionsData.total;
    }
    return channelReportItems.reduce((acc, c) => acc + c.collected, 0);
  }, [channelCollectionsData, channelReportItems]);

  const channelTotalBookings = useMemo(
    () => channelReportItems.reduce((acc, c) => acc + c.bookings, 0),
    [channelReportItems]
  );
  const channelTotalNights = useMemo(
    () => channelReportItems.reduce((acc, c) => acc + c.nights, 0),
    [channelReportItems]
  );

  // Helper to resolve clean single-language source / payment method text for a row
  const getRowPaymentChannelText = (r: {
    sourceCode: string;
    payments: Array<{ method: string }>;
  }) => {
    const isDirect = !r.sourceCode || r.sourceCode === 'walk_in';
    if (isDirect) {
      const methods = Array.from(new Set(r.payments.map((p) => (p.method || '').toLowerCase())));
      if (methods.length > 0) {
        return methods
          .map((m) =>
            m === 'cash'
              ? t('report.channelCashLabel')
              : m === 'transfer'
              ? t('report.channelTransferLabel')
              : m === 'app'
              ? t('paymentMethod.app')
              : t('report.channelOtherLabel')
          )
          .join(' + ');
      }
      return lang === 'ar' ? 'كاش / تحويل' : 'Tunai / Transfer';
    }
    return sourceLabelMap.get(r.sourceCode) || r.sourceCode;
  };

  // Export Excel cleanly in the active language only (no mixed languages)
  const handleExportExcel = () => {
    const isAr = lang === 'ar';
    const wb = XLSX.utils.book_new();

    // Sheet 1: Daily
    const dailyRows = daily.map((d) => {
      const cap = Math.max(0, d.rooms_total - d.rooms_blocked);
      const occPct = cap > 0 ? Math.round((d.rooms_occupied / cap) * 100) : 0;
      const totalRec =
        Number(d.paid_cash || 0) +
        Number(d.paid_transfer || 0) +
        Number(d.paid_app || 0) +
        Number(d.paid_other || 0);
      const adr = d.rooms_occupied > 0 ? Math.round(Number(d.revenue || 0) / d.rooms_occupied) : 0;

      if (isAr) {
        return {
          'التاريخ': d.day,
          'إجمالي الغرف': d.rooms_total,
          'الغرف المشغولة': d.rooms_occupied,
          'نسبة الإشغال (%)': `${occPct}%`,
          'الإيرادات (Rp)': Math.round(Number(d.revenue || 0)),
          'كاش - نقدي (Rp)': Number(d.paid_cash || 0),
          'تحويل بنكي (Rp)': Number(d.paid_transfer || 0),
          'التطبيقات وأخرى (Rp)': Number(d.paid_app || 0) + Number(d.paid_other || 0),
          'إجمالي المقبوضات (Rp)': totalRec,
          'متوسط السعر ADR (Rp)': adr,
        };
      }

      return {
        'Tanggal': d.day,
        'Total Kamar': d.rooms_total,
        'Kamar Terisi': d.rooms_occupied,
        'Tingkat Hunian (%)': `${occPct}%`,
        'Pendapatan (Rp)': Math.round(Number(d.revenue || 0)),
        'Tunai / Cash (Rp)': Number(d.paid_cash || 0),
        'Transfer Bank (Rp)': Number(d.paid_transfer || 0),
        'Aplikasi OTA (Rp)': Number(d.paid_app || 0) + Number(d.paid_other || 0),
        'Total Diterima (Rp)': totalRec,
        'ADR (Rp)': adr,
      };
    });
    const wsDaily = XLSX.utils.json_to_sheet(dailyRows);
    XLSX.utils.book_append_sheet(wb, wsDaily, isAr ? 'التفصيل اليومي' : 'Harian');

    // Sheet 2: Collections by Payment Method & Apps (Cash, Transfer, per App)
    const channelRows = channelReportItems.map((c) =>
      isAr
        ? {
            'طريقة الدفع / التطبيق': c.label,
            'عدد الحجوزات': c.bookings,
            'ليالي الغرف': c.nights,
            'المقبوضات الفعلية (Rp)': Math.round(c.collected),
            'النسبة (%)': `${c.sharePercent.toFixed(1)}%`,
          }
        : {
            'Metode / Aplikasi': c.label,
            'Jumlah Booking': c.bookings,
            'Malam Kamar': c.nights,
            'Penerimaan Aktual (Rp)': Math.round(c.collected),
            'Kontribusi (%)': `${c.sharePercent.toFixed(1)}%`,
          }
    );
    const wsChannels = XLSX.utils.json_to_sheet(channelRows);
    XLSX.utils.book_append_sheet(
      wb,
      wsChannels,
      isAr ? 'طرق الدفع والتطبيقات' : 'Metode & Aplikasi'
    );

    // Sheet 3: Monthly
    const monthlyRows = monthlyData.map((m) =>
      isAr
        ? {
            'الشهر': m.month,
            'الإيرادات (Rp)': m.revenue,
            'كاش - نقدي (Rp)': m.cash,
            'تحويل بنكي (Rp)': m.transfer,
            'التطبيقات (Rp)': m.app,
            'ليالي الغرف': m.roomNights,
            'نسبة الإشغال (%)': m.capacity > 0 ? Math.round((m.roomNights / m.capacity) * 100) : 0,
          }
        : {
            'Bulan': m.month,
            'Pendapatan (Rp)': m.revenue,
            'Tunai / Cash (Rp)': m.cash,
            'Transfer Bank (Rp)': m.transfer,
            'Aplikasi (Rp)': m.app,
            'Malam Kamar': m.roomNights,
            'Tingkat Hunian (%)': m.capacity > 0 ? Math.round((m.roomNights / m.capacity) * 100) : 0,
          }
    );
    const wsMonthly = XLSX.utils.json_to_sheet(monthlyRows);
    XLSX.utils.book_append_sheet(wb, wsMonthly, isAr ? 'الملخص الشهري' : 'Bulanan');

    // Sheet 4: Operational Report (respects active payment/app filter)
    if (operationalReport && filteredRows.length > 0) {
      const occRows = filteredRows.map((r) => {
        const payDetails =
          r.payments
            .map(
              (p) =>
                `${t('report.paymentNumberLabel', { num: p.seq })} (${
                  t(`paymentMethod.${p.method}`) || p.method
                }: ${Number(p.amount).toLocaleString()})`
            )
            .join(' + ') || '—';

        const unitDisplay = formatUnitNameForLang(r.unitName, lang);
        const unitTypeLabel =
          r.unitKind === 'villa'
            ? t('today.wholeVillaBadge')
            : r.unitName.includes(' - ')
            ? t('today.roomInVillaBadge')
            : t('today.independentRoomBadge');

        const stayTypeLabel = r.isVacant
          ? t('report.unitVacant')
          : r.stayType === 'checkInToday'
          ? isSingleDay
            ? t('report.stayTypeCheckInToday')
            : t('report.stayTypeCheckInPeriod')
          : r.stayType === 'stayover'
          ? t('report.stayTypeStayover')
          : r.stayType === 'cancelledFee'
          ? r.todayCollected < 0
            ? t('report.stayTypeCancelledRefund')
            : t('report.stayTypeCancelledFee')
          : t('report.stayTypeOutsideStay');

        const channelLabel = getRowPaymentChannelText(r);
        const statusLabel = r.isVacant
          ? t('report.unitVacantBadge')
          : t(`status.${r.status}`);

        const guestSuffix =
          r.stayType === 'cancelledFee'
            ? ` (${t('report.cancelledFeeLabel')})`
            : r.isOutsideStay
            ? ` (${t('report.outsideStayLabel')})`
            : '';

        if (isAr) {
          return {
            'الوحدة': unitDisplay,
            'نوع الوحدة': unitTypeLabel,
            'نوع الإقامة': stayTypeLabel,
            'اسم النزيل': r.isVacant ? '—' : r.guestName + guestSuffix,
            'الهاتف': r.guestPhone || '—',
            'رمز الحجز': r.bookingCode || '—',
            'المصدر / طريقة الدفع': channelLabel,
            'تاريخ الدخول': r.checkIn || '—',
            'تاريخ الخروج': r.checkOut || '—',
            'الليالي': r.nights || 0,
            'المقبوض (Rp)': r.todayCollected,
            'تفاصيل الدفعات': payDetails,
            'إجمالي الحجز (Rp)': r.totalAmount,
            'المتبقي (Rp)': r.balance,
            'الحالة': statusLabel,
          };
        }

        return {
          'Unit': unitDisplay,
          'Jenis Unit': unitTypeLabel,
          'Tipe Tamu': stayTypeLabel,
          'Nama Tamu': r.isVacant ? '—' : r.guestName + guestSuffix,
          'Telepon': r.guestPhone || '—',
          'Kode Booking': r.bookingCode || '—',
          'Sumber / Metode': channelLabel,
          'Check-in': r.checkIn || '—',
          'Check-out': r.checkOut || '—',
          'Malam': r.nights || 0,
          'Diterima (Rp)': r.todayCollected,
          'Rincian Pembayaran': payDetails,
          'Total Booking (Rp)': r.totalAmount,
          'Sisa (Rp)': r.balance,
          'Status': statusLabel,
        };
      });
      const wsOcc = XLSX.utils.json_to_sheet(occRows);
      XLSX.utils.book_append_sheet(
        wb,
        wsOcc,
        isAr
          ? isSingleDay
            ? 'التقرير اليومي'
            : 'التقرير التشغيلي'
          : isSingleDay
          ? 'Laporan Harian'
          : 'Laporan Operasional'
      );
    }

    // Sheet 5: Unit Performance (pure single language)
    if (operationalReport?.unitPerformance) {
      const perf = operationalReport.unitPerformance;
      const unitPerfRows = perf.items.map((u, i) =>
        isAr
          ? {
              '#': String(i + 1),
              'الوحدة': u.arabicName,
              'النوع': u.kind === 'villa' ? 'فيلا كاملة' : 'غرفة مستقلة',
              'الحجوزات': u.bookingsCount,
              'الليالي': u.nightsOccupied,
              'الإيرادات الموزعة (Rp)': u.revenue,
              'المقبوضات الفعلية (Rp)': u.paid,
              'متوسط السعر ADR (Rp)': u.adr,
              'النسبة (%)': `${u.sharePercent.toFixed(1)}%`,
            }
          : {
              '#': String(i + 1),
              'Unit': u.name,
              'Tipe': u.kind === 'villa' ? 'Villa' : 'Kamar',
              'Booking': u.bookingsCount,
              'Malam': u.nightsOccupied,
              'Pendapatan Bersih (Rp)': u.revenue,
              'Penerimaan Aktual (Rp)': u.paid,
              'ADR (Rp)': u.adr,
              'Kontribusi (%)': `${u.sharePercent.toFixed(1)}%`,
            }
      );

      if (isAr) {
        unitPerfRows.push(
          {
            '#': '—',
            'الوحدة': 'إجمالي الفلل الكاملة (1 - 24)',
            'النوع': 'فيلا',
            'الحجوزات': perf.totalVillas.bookingsCount,
            'الليالي': perf.totalVillas.nightsOccupied,
            'الإيرادات الموزعة (Rp)': perf.totalVillas.revenue,
            'المقبوضات الفعلية (Rp)': perf.totalVillas.paid,
            'متوسط السعر ADR (Rp)': perf.totalVillas.adr,
            'النسبة (%)': `${perf.totalVillas.sharePercent.toFixed(1)}%`,
          },
          {
            '#': '—',
            'الوحدة': 'إجمالي الغرف المستقلة (1 - 6)',
            'النوع': 'غرفة',
            'الحجوزات': perf.totalRooms.bookingsCount,
            'الليالي': perf.totalRooms.nightsOccupied,
            'الإيرادات الموزعة (Rp)': perf.totalRooms.revenue,
            'المقبوضات الفعلية (Rp)': perf.totalRooms.paid,
            'متوسط السعر ADR (Rp)': perf.totalRooms.adr,
            'النسبة (%)': `${perf.totalRooms.sharePercent.toFixed(1)}%`,
          },
          {
            '#': '★',
            'الوحدة': 'الإجمالي العام',
            'النوع': 'الكل',
            'الحجوزات': perf.grandTotal.bookingsCount,
            'الليالي': perf.grandTotal.nightsOccupied,
            'الإيرادات الموزعة (Rp)': perf.grandTotal.revenue,
            'المقبوضات الفعلية (Rp)': perf.grandTotal.paid,
            'متوسط السعر ADR (Rp)': perf.grandTotal.adr,
            'النسبة (%)': '100.0%',
          }
        );
      } else {
        unitPerfRows.push(
          {
            '#': '—',
            'Unit': 'Total Villa (1 - 24)',
            'Tipe': 'Villa',
            'Booking': perf.totalVillas.bookingsCount,
            'Malam': perf.totalVillas.nightsOccupied,
            'Pendapatan Bersih (Rp)': perf.totalVillas.revenue,
            'Penerimaan Aktual (Rp)': perf.totalVillas.paid,
            'ADR (Rp)': perf.totalVillas.adr,
            'Kontribusi (%)': `${perf.totalVillas.sharePercent.toFixed(1)}%`,
          },
          {
            '#': '—',
            'Unit': 'Total Kamar Lepas (1 - 6)',
            'Tipe': 'Kamar',
            'Booking': perf.totalRooms.bookingsCount,
            'Malam': perf.totalRooms.nightsOccupied,
            'Pendapatan Bersih (Rp)': perf.totalRooms.revenue,
            'Penerimaan Aktual (Rp)': perf.totalRooms.paid,
            'ADR (Rp)': perf.totalRooms.adr,
            'Kontribusi (%)': `${perf.totalRooms.sharePercent.toFixed(1)}%`,
          },
          {
            '#': '★',
            'Unit': 'Grand Total',
            'Tipe': 'Semua',
            'Booking': perf.grandTotal.bookingsCount,
            'Malam': perf.grandTotal.nightsOccupied,
            'Pendapatan Bersih (Rp)': perf.grandTotal.revenue,
            'Penerimaan Aktual (Rp)': perf.grandTotal.paid,
            'ADR (Rp)': perf.grandTotal.adr,
            'Kontribusi (%)': '100.0%',
          }
        );
      }

      const wsPerf = XLSX.utils.json_to_sheet(unitPerfRows);
      XLSX.utils.book_append_sheet(
        wb,
        wsPerf,
        isAr ? 'دخل الوحدات' : 'Kinerja Unit'
      );
    }

    const fileName = isAr
      ? `تقرير_المجد_${from}_إلى_${to}.xlsx`
      : `almagd-report-${from}-to-${to}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };

  const handlePrint = () => {
    window.print();
  };

  const isRefreshing =
    fetchingDaily || fetchingChannelCollections || fetchingOperational;

  const handleRefresh = async () => {
    await Promise.all([
      refetchDaily(),
      refetchChannelCollections(),
      refetchOperational(),
    ]);
  };

  const isLoading = loadingDaily || loadingChannelCollections;

  return (
    <div className="space-y-6 text-start">
      {/* Official Print Header */}
      <PrintReportHeader
        title={activeSection === 'reconcile' ? t('report.reconcileTitle') : t('nav.reports')}
        subtitle={
          activeSection === 'reconcile'
            ? undefined
            : isSingleDay
            ? formatDateHuman(from, lang)
            : `${formatDateHuman(from, lang)} ➔ ${formatDateHuman(to, lang)}`
        }
        meta={
          activeSection === 'reconcile'
            ? []
            : [
                {
                  label: lang === 'ar' ? 'الفترة' : 'Periode',
                  value: isSingleDay ? from : `${from} ➔ ${to}`,
                },
                {
                  label: t('report.kpiOccupancy'),
                  value: `${kpis.occupancyPercent}% (${kpis.totalOccupied} ${t('report.roomNights')})`,
                },
                ...(activePaymentFilterLabel
                  ? [
                      {
                        label: t('common.filter'),
                        value: activePaymentFilterLabel,
                      },
                    ]
                  : []),
              ]
        }
      />

      {/* Header & Print/Export Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-navy">{t('nav.reports')}</h1>
          <p className="text-xs text-muted mt-1 font-mono">
            {from} ➔ {to}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] text-muted hidden sm:flex items-center gap-1.5 bg-stone/40 px-2.5 py-1.5 rounded-xl border border-line">
            <span>💾</span>
            <span>{lang === 'ar' ? 'محفوظ ومحدث في المتصفح' : 'Tersimpan di Browser'}</span>
          </span>

          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="flex items-center gap-1.5"
            title={lang === 'ar' ? 'تحديث فوري للبيانات من السيرفر' : 'Segarkan data dari server'}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-gold' : ''}`} />
            <span>
              {isRefreshing
                ? lang === 'ar'
                  ? 'جاري التحديث...'
                  : 'Menyegarkan...'
                : lang === 'ar'
                ? 'تحديث البيانات'
                : 'Segarkan Data'}
            </span>
          </Button>

          <Button variant="secondary" size="sm" onClick={handleExportExcel}>
            📥 {t('report.exportExcel')}
          </Button>
          <Button variant="secondary" size="sm" onClick={handlePrint}>
            🖨️ {t('report.printPdf')}
          </Button>
        </div>
      </div>

      {/* Navigation Tabs between General Reports, Unit Revenue & OTA Reconciliation */}
      <div className="flex items-center gap-2 flex-wrap border-b border-line pb-3 no-print">
        <button
          type="button"
          onClick={() => setActiveSection('general')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
            activeSection === 'general'
              ? 'bg-navy text-white shadow-xs'
              : 'bg-white text-muted hover:text-ink hover:bg-stone/40 border border-line'
          }`}
        >
          <BarChart3 className="w-4 h-4 text-gold" />
          <span>{lang === 'ar' ? 'التقارير المالية والتشغيلية' : 'Laporan Operasional & Keuangan'}</span>
        </button>
        <Link
          to="/reports/units"
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-white text-muted hover:text-ink hover:bg-stone/40 border border-line transition-colors"
        >
          <Building2 className="w-4 h-4 text-gold" />
          <span>{lang === 'ar' ? 'دخل وأداء الوحدات (الفلل والغرف)' : 'Kinerja Unit (Villa & Kamar)'}</span>
        </Link>
        <button
          type="button"
          onClick={() => setActiveSection('reconcile')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
            activeSection === 'reconcile'
              ? 'bg-navy text-white shadow-xs'
              : 'bg-white text-muted hover:text-ink hover:bg-stone/40 border border-line'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4 text-gold" />
          <span>{t('report.reconcileTab')}</span>
        </button>
      </div>

      {activeSection === 'reconcile' ? (
        <OtaReconciliationPanel />
      ) : (
        <>
          {/* Period Picker */}
      <div className="bg-white p-4 rounded-xl border border-line shadow-sm space-y-3 no-print">
        <div className="flex items-center gap-2 flex-wrap">
          {(['today', 'yesterday', 'singleDay', 'thisMonth', 'lastMonth', 'thisQuarter', 'thisYear', 'custom'] as PeriodMode[]).map(
            (mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => handleSetPeriodMode(mode)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  periodMode === mode
                    ? 'bg-navy text-white shadow-sm'
                    : 'bg-stone/50 text-muted hover:text-ink'
                }`}
              >
                {t(`report.${mode}`)}
              </button>
            )
          )}
        </div>

        {/* Dedicated Single Day Selector */}
        {periodMode === 'singleDay' && (
          <div className="flex flex-wrap items-center gap-3 p-3 bg-gold/10 border border-gold/30 rounded-xl">
            <div className="flex items-center gap-2">
              <span className="text-base">📅</span>
              <label className="text-xs font-bold text-navy whitespace-nowrap">
                {t('report.singleDayPickerLabel')}:
              </label>
              <Input
                type="date"
                value={singleDayDate}
                onChange={(e) => {
                  if (e.target.value) setSingleDayDate(e.target.value);
                }}
                className="font-mono text-xs w-44 bg-white border-gold/60 focus:border-navy"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSingleDayDate(addDaysISO(singleDayDate, -1))}
                className="text-xs font-mono"
                title={t('report.prevDay')}
              >
                ◀ {t('report.prevDay')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSingleDayDate(todayISO())}
                className="text-xs font-semibold"
              >
                {t('report.today')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSingleDayDate(addDaysISO(singleDayDate, 1))}
                className="text-xs font-mono"
                title={t('report.nextDay')}
              >
                {t('report.nextDay')} ▶
              </Button>
            </div>

            <div className="ms-auto flex items-center gap-2">
              <span className="text-xs font-bold text-navy bg-white px-3 py-1.5 rounded-lg border border-line shadow-2xs font-mono">
                {formatDateHuman(singleDayDate, lang)}
              </span>
            </div>
          </div>
        )}

        {periodMode === 'custom' && (
          <div className="flex items-center gap-3 pt-2">
            <div>
              <label className="block text-[11px] text-muted mb-1">{t('booking.checkIn')}</label>
              <Input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[11px] text-muted mb-1">{t('booking.checkOut')}</label>
              <Input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
              />
            </div>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="py-24 flex justify-center">
          <Spinner size="lg" />
        </div>
      ) : daily.length === 0 ? (
        <EmptyState title={t('common.noData')} description={t('nav.reports')} />
      ) : (
        <div className="space-y-6">
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 print-grid-5 print-avoid-break">
            <StatCard
              title={t('report.kpiRevenue')}
              value={formatIDR(kpis.totalRevenue)}
              subtitle={t('report.revenueNote')}
              variant="gold"
            />
            <StatCard
              title={t('report.kpiOccupancy')}
              value={`${kpis.occupancyPercent}%`}
              subtitle={`${kpis.totalOccupied} ${t('report.roomNights')}`}
              variant="navy"
            />
            <StatCard
              title={t('report.kpiAdr')}
              value={formatIDR(kpis.adr)}
              variant="default"
            />
            <StatCard
              title={t('report.kpiRevpar')}
              value={formatIDR(kpis.revpar)}
              variant="default"
            />
            <StatCard
              title={t('report.kpiReceived')}
              value={formatIDR(kpis.totalReceived)}
              subtitle={t('report.cashNote')}
              variant="success"
            />
          </div>

          {/* Executive Section: Unified Statement of Collections by Payment Method & App */}
          <AppChannelsRevenueReport
            items={channelReportItems}
            totalCollected={channelTotalCollected > 0 ? channelTotalCollected : kpis.totalReceived}
            totalBookings={channelTotalBookings}
            totalNights={channelTotalNights}
            periodLabel={
              isSingleDay
                ? formatDateHuman(from, lang)
                : `${formatDateHuman(from, lang)} ➔ ${formatDateHuman(to, lang)}`
            }
            periodMode={periodMode}
            isLoading={loadingDaily || loadingChannelCollections}
            activeChannelCode={activeChannelCode}
            onSelectChannel={handleSelectChannelFromSummary}
          />

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 print-grid-2 print-avoid-break">
            {/* Occupancy Line Chart */}
            <Card className="print-avoid-break">
              <h3 className="text-sm font-bold text-navy mb-4">
                📈 {t('report.dailyOccupancyChart')}
              </h3>
              <div className="h-64 w-full print-chart-box">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={occupancyChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="date" stroke="#718096" fontSize={11} />
                    <YAxis domain={[0, 100]} stroke="#718096" fontSize={11} unit="%" />
                    <Tooltip
                      formatter={(val: number) => [`${val}%`, t('report.kpiOccupancy')]}
                      contentStyle={{ backgroundColor: '#fff', borderRadius: '8px' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="occupancy"
                      stroke="#0F2942"
                      strokeWidth={2.5}
                      dot={{ r: 2 }}
                      activeDot={{ r: 5 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* Revenue Bar Chart */}
            <Card className="print-avoid-break">
              <h3 className="text-sm font-bold text-navy mb-4">
                📊 {t('report.dailyRevenueChart')}
              </h3>
              <div className="h-64 w-full print-chart-box">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={revenueChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" stroke="#718096" fontSize={11} />
                    <YAxis stroke="#718096" fontSize={11} />
                    <Tooltip
                      formatter={(val: number) => [formatIDR(val), t('report.kpiRevenue')]}
                      contentStyle={{ backgroundColor: '#fff', borderRadius: '8px' }}
                    />
                    <Bar dataKey="revenue" fill="#D4A017" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* Operational & Collection Report (تقرير إشغال وتحصيل الوحدات اليومي / للفترة) */}
          <Card className="border-gold/40 shadow-xs">
            {/* Header with Title, Counts, and Quick Day / Period Navigation */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4 border-b border-line pb-3">
              <div>
                <h3 className="text-base font-bold text-navy flex items-center gap-2 flex-wrap">
                  <span>🏛️</span>
                  <span>
                    {isSingleDay
                      ? t('report.dailyOperationalReportTitle')
                      : t('report.periodOperationalReportTitle')}
                  </span>
                  {operationalReport && (
                    <>
                      <span className="text-xs bg-navy text-white px-2.5 py-0.5 rounded-full font-mono font-bold" title={t('report.filterAllUnits')}>
                        {operationalReport.totalCount} {t('today.wholeVillaBadge')} / {t('unitKind.room')}
                      </span>
                      <span className="text-[11px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full font-bold">
                        {operationalReport.inHouseCount} {t('report.filterOccupiedOnly')}
                      </span>
                      <span className="text-[11px] bg-slate-100 text-slate-700 border border-slate-300 px-2 py-0.5 rounded-full font-bold">
                        {operationalReport.vacantCount} {t('report.availableCountLabel')}
                      </span>
                    </>
                  )}
                </h3>
                <p className="text-xs text-muted mt-0.5">
                  {isSingleDay
                    ? `${t('report.dailyOperationalReportSubtitle')} (${formatDateHuman(from, lang)})`
                    : `${t('report.periodOperationalReportSubtitle')} (${formatDateHuman(from, lang)} ➔ ${formatDateHuman(to, lang)})`}
                </p>
              </div>

              {/* Navigation buttons in header */}
              <div className="flex items-center gap-1.5 self-start md:self-auto flex-wrap">
                {isSingleDay ? (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const prevD = addDaysISO(from, -1);
                        setSingleDayDate(prevD);
                        setPeriodMode('singleDay');
                      }}
                      className="text-xs font-mono"
                      title={t('report.prevDay')}
                    >
                      ◀ {t('report.prevDay')}
                    </Button>
                    <span className="text-xs font-bold text-navy bg-stone/40 px-2.5 py-1.5 rounded-lg border border-line font-mono">
                      {from}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const nextD = addDaysISO(from, 1);
                        setSingleDayDate(nextD);
                        setPeriodMode('singleDay');
                      }}
                      className="text-xs font-mono"
                      title={t('report.nextDay')}
                    >
                      {t('report.nextDay')} ▶
                    </Button>
                  </>
                ) : (
                  <span className="text-xs font-bold text-navy bg-stone/40 px-2.5 py-1.5 rounded-lg border border-line font-mono">
                    {from} ➔ {to}
                  </span>
                )}
              </div>
            </div>

            {/* View Filters Bar: Units, Search, Density, and Payment Method / Specific App Filter */}
            {operationalReport && (
              <div className="space-y-2.5 mb-3">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 p-2 bg-stone/30 rounded-xl border border-line no-print">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setUnitViewFilter('occupied')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                        unitViewFilter === 'occupied'
                          ? 'bg-navy text-white shadow-xs'
                          : 'bg-white text-muted hover:text-ink border border-line'
                      }`}
                    >
                      {t('report.filterOccupiedOnly')} ({operationalReport.inHouseCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnitViewFilter('occupied_villas')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                        unitViewFilter === 'occupied_villas'
                          ? 'bg-navy text-white shadow-xs'
                          : 'bg-white text-muted hover:text-ink border border-line'
                      }`}
                    >
                      {t('report.filterOccupiedVillasOnly')} ({operationalReport.occupiedVillaCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnitViewFilter('occupied_rooms')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                        unitViewFilter === 'occupied_rooms'
                          ? 'bg-navy text-white shadow-xs'
                          : 'bg-white text-muted hover:text-ink border border-line'
                      }`}
                    >
                      {t('report.filterOccupiedRoomsOnly')} ({operationalReport.occupiedRoomCount})
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Search box */}
                    <div className="relative flex-1 sm:w-56">
                      <Input
                        type="text"
                        placeholder={t('report.searchUnitOrGuest')}
                        value={unitSearch}
                        onChange={(e) => setUnitSearch(e.target.value)}
                        className="h-8 text-xs ps-8 bg-white"
                      />
                      <span className="absolute start-2.5 top-2 text-muted text-xs pointer-events-none">
                        🔍
                      </span>
                    </div>

                    {/* Density Toggle */}
                    <button
                      type="button"
                      onClick={() => setIsDense(!isDense)}
                      className={`px-2.5 py-1 h-8 rounded-lg text-xs font-bold border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                        isDense
                          ? 'bg-navy text-white border-navy shadow-xs'
                          : 'bg-white text-navy border-line hover:bg-mist'
                      }`}
                      title={isDense ? t('report.denseView') : t('report.comfortableView')}
                    >
                      <span>{isDense ? '📏' : '📐'}</span>
                      <span>{isDense ? t('report.denseView') : t('report.comfortableView')}</span>
                    </button>
                  </div>
                </div>

                {/* Payment Method & Specific App Filter Bar */}
                <div className="p-2.5 bg-mist/60 rounded-xl border border-line space-y-2 no-print">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-navy me-1">
                      💳 {t('report.paymentFilterLabel')}
                    </span>

                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethodFilter('all');
                        setSelectedAppFilter('all');
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                        paymentMethodFilter === 'all'
                          ? 'bg-navy text-white border-navy shadow-xs'
                          : 'bg-white text-muted hover:text-ink border-line'
                      }`}
                    >
                      <span>{t('report.filterPaymentAll')}</span>
                      <span className="font-mono text-[10px] opacity-80">
                        ({paymentFilterStats.allCount})
                      </span>
                      <span className="font-mono text-[11px]">
                        {formatIDR(paymentFilterStats.allTotal)}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethodFilter('cash');
                        setSelectedAppFilter('all');
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                        paymentMethodFilter === 'cash'
                          ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                          : 'bg-white text-emerald-800 hover:bg-emerald-50 border-emerald-200'
                      }`}
                    >
                      <span>💵 {t('report.filterPaymentCash')}</span>
                      <span className="font-mono text-[10px] opacity-80">
                        ({paymentFilterStats.cashCount})
                      </span>
                      <span className="font-mono text-[11px]">
                        {formatIDR(paymentFilterStats.cashTotal)}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethodFilter('transfer');
                        setSelectedAppFilter('all');
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                        paymentMethodFilter === 'transfer'
                          ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                          : 'bg-white text-blue-800 hover:bg-blue-50 border-blue-200'
                      }`}
                    >
                      <span>🏦 {t('report.filterPaymentTransfer')}</span>
                      <span className="font-mono text-[10px] opacity-80">
                        ({paymentFilterStats.transferCount})
                      </span>
                      <span className="font-mono text-[11px]">
                        {formatIDR(paymentFilterStats.transferTotal)}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethodFilter('app');
                        setSelectedAppFilter('all');
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                        paymentMethodFilter === 'app'
                          ? 'bg-purple-700 text-white border-purple-700 shadow-xs'
                          : 'bg-white text-purple-800 hover:bg-purple-50 border-purple-200'
                      }`}
                    >
                      <span>📱 {t('report.filterPaymentApp')}</span>
                      <span className="font-mono text-[10px] opacity-80">
                        ({paymentFilterStats.appCount})
                      </span>
                      <span className="font-mono text-[11px]">
                        {formatIDR(paymentFilterStats.appTotal)}
                      </span>
                    </button>
                  </div>

                  {/* Specific Application Sub-Filter Chips */}
                  {(paymentMethodFilter === 'app' || paymentFilterStats.appOptions.some((a) => a.count > 0)) && (
                    <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-line/60">
                      <span className="text-[11px] font-bold text-muted me-1">
                        📱 {t('report.appSubFilterLabel')}
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethodFilter('app');
                          setSelectedAppFilter('all');
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all border ${
                          paymentMethodFilter === 'app' && selectedAppFilter === 'all'
                            ? 'bg-purple-700 text-white border-purple-700 shadow-xs'
                            : 'bg-white text-muted hover:text-ink border-line'
                        }`}
                      >
                        {t('report.allApps')} ({paymentFilterStats.appCount})
                      </button>

                      {paymentFilterStats.appOptions.map((appOpt) => {
                        const isAppActive =
                          paymentMethodFilter === 'app' && selectedAppFilter === appOpt.code;
                        return (
                          <button
                            key={appOpt.code}
                            type="button"
                            onClick={() => {
                              setPaymentMethodFilter('app');
                              setSelectedAppFilter(appOpt.code);
                            }}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all border ${
                              isAppActive
                                ? 'text-white shadow-xs'
                                : 'bg-white text-ink hover:bg-stone/40 border-line'
                            }`}
                            style={
                              isAppActive
                                ? { backgroundColor: appOpt.color, borderColor: appOpt.color }
                                : undefined
                            }
                          >
                            <span
                              className="w-2 h-2 rounded-full inline-block shrink-0"
                              style={{ backgroundColor: isAppActive ? '#ffffff' : appOpt.color }}
                            />
                            <span>{appOpt.label}</span>
                            <span className="font-mono text-[10px] opacity-80">
                              ({appOpt.count})
                            </span>
                            {appOpt.total > 0 && (
                              <span className="font-mono text-[10px]">
                                • {formatIDR(appOpt.total)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Active Payment Filter Banner (visible on BOTH screen & print) */}
                {activePaymentFilterLabel && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-navy/5 border border-navy/20 text-xs print-row">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-navy">{t('common.filter')}:</span>
                      <span className="px-2 py-0.5 rounded-md bg-navy text-white font-bold">
                        {activePaymentFilterLabel}
                      </span>
                      <span className="text-muted">
                        ({filteredRows.length} {t('nav.bookings')})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-emerald-800 font-mono">
                        {t('report.filteredTotalLabel')}: {formatIDR(filteredSummary.grandTotal)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethodFilter('all');
                          setSelectedAppFilter('all');
                        }}
                        className="no-print text-[11px] font-bold text-danger hover:underline"
                      >
                        ✕ {t('common.reset')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {loadingOperational ? (
              <div className="py-12 flex justify-center">
                <Spinner size="md" />
              </div>
            ) : !operationalReport || operationalReport.rows.length === 0 ? (
              <EmptyState title={t('today.noOccupiedUnits')} className="py-6" />
            ) : (
              <div className="space-y-4">
                <div className="overflow-x-auto border border-line rounded-xl print-table-wrap">
                  <table className="w-full text-start text-sm print-table-dense">
                    <thead className="bg-stone/60 text-muted uppercase font-bold border-b border-line sticky top-0 backdrop-blur z-10">
                      <tr>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold' : 'px-4 py-3 text-start text-xs font-semibold'}>{t('booking.unit')}</th>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold' : 'px-4 py-3 text-start text-xs font-semibold'}>{t('report.stayTypeHeader')}</th>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold' : 'px-4 py-3 text-start text-xs font-semibold'}>{t('booking.guest')}</th>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold' : 'px-4 py-3 text-start text-xs font-semibold'}>{t('booking.code')}</th>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold' : 'px-4 py-3 text-start text-xs font-semibold'}>{t('booking.checkIn')} / {t('booking.checkOut')}</th>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold' : 'px-4 py-3 text-start text-xs font-semibold'}>{t('report.sourceOrMethodHeader')}</th>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold bg-gold/15 text-navy' : 'px-4 py-3 text-start text-xs font-semibold bg-gold/10 text-navy'}>
                          {isSingleDay ? t('report.collectedToday') : t('report.collectedInPeriod')}
                        </th>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold' : 'px-4 py-3 text-start text-xs font-semibold'}>{t('report.totalBookingAmount')}</th>
                        <th className={isDense ? 'px-2.5 py-1.5 text-[10px] text-start font-bold' : 'px-4 py-3 text-start text-xs font-semibold'}>{t('common.status')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line bg-white">
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-12 text-center text-xs text-muted font-medium bg-mist/20">
                            {paymentMethodFilter !== 'all'
                              ? t('report.noMatchingPayments')
                              : t('today.noOccupiedUnits')}
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((r) => {
                        const isVilla = r.unitKind === 'villa';
                        const isChildRoom = r.unitKind === 'room' && (r.unitName || '').includes(' - ');
                        const tdClass = isDense
                          ? 'px-2.5 py-1 text-xs text-ink align-middle whitespace-nowrap'
                          : 'px-4 py-3 text-xs text-ink align-middle whitespace-nowrap';

                        if (r.isVacant) {
                          return (
                            <tr
                              key={r.id}
                              className="bg-slate-50/30 hover:bg-slate-100/50 transition-colors text-slate-500"
                            >
                              {/* 1. Unit */}
                              <td className={tdClass}>
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-navy text-xs">
                                    {formatUnitNameForLang(r.unitName, lang)}
                                  </span>
                                  <Badge
                                    variant={isVilla ? 'gold' : isChildRoom ? 'info' : 'navy'}
                                    className="text-[9px] py-0 px-1"
                                  >
                                    {isVilla
                                      ? t('today.wholeVillaBadge')
                                      : isChildRoom
                                      ? t('today.roomInVillaBadge')
                                      : t('today.independentRoomBadge')}
                                  </Badge>
                                </div>
                              </td>

                              {/* 2. Stay Type */}
                              <td className={tdClass}>
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                                  🟢 {t('report.unitVacant')}
                                </span>
                              </td>

                              {/* 3. Guest */}
                              <td className={tdClass}>
                                <span className="text-slate-400 font-mono">—</span>
                              </td>

                              {/* 4. Booking Code */}
                              <td className={tdClass}>
                                <span className="text-slate-400 font-mono">—</span>
                              </td>

                              {/* 5. Stay Dates */}
                              <td className={tdClass}>
                                <span className="text-slate-400 font-mono">—</span>
                              </td>

                              {/* 6. Source */}
                              <td className={tdClass}>
                                <span className="text-slate-400 font-mono">—</span>
                              </td>

                              {/* 7. Collected Today */}
                              <td className={`${tdClass} bg-gold/5`}>
                                <span className="text-slate-400 font-mono">—</span>
                              </td>

                              {/* 8. Total Amount */}
                              <td className={tdClass}>
                                <span className="text-slate-400 font-mono">—</span>
                              </td>

                              {/* 9. Status */}
                              <td className={tdClass}>
                                <span className="text-[10px] text-slate-400 font-medium">
                                  {t('report.unitVacantBadge')}
                                </span>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr
                            key={r.id}
                            className={`hover:bg-mist/80 transition-colors ${
                              r.stayType === 'cancelledFee'
                                ? 'bg-rose-50/50'
                                : r.isOutsideStay
                                ? 'bg-amber-50/60'
                                : ''
                            }`}
                          >
                            {/* 1. Unit */}
                            <td className={tdClass}>
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-navy text-xs">
                                  {formatUnitNameForLang(r.unitName, lang)}
                                </span>
                                <Badge
                                  variant={isVilla ? 'gold' : isChildRoom ? 'info' : 'navy'}
                                  className="text-[9px] py-0 px-1"
                                >
                                  {isVilla
                                    ? t('today.wholeVillaBadge')
                                    : isChildRoom
                                    ? t('today.roomInVillaBadge')
                                    : t('today.independentRoomBadge')}
                                </Badge>
                              </div>
                            </td>

                            {/* 2. Stay Type */}
                            <td className={tdClass}>
                              {r.transferFromUnit ? (
                                <div className="flex flex-col gap-0.5">
                                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-300 inline-flex items-center gap-1 shadow-2xs">
                                    <span>🔄</span>
                                    <span>
                                      {lang === 'ar'
                                        ? `انتقال من ${formatUnitNameForLang(r.transferFromUnit, lang)}`
                                        : `Pindah dari ${r.transferFromUnit}`}
                                    </span>
                                  </span>
                                  {r.transferBookingCode && (
                                    <span className="text-[9px] text-muted font-mono ps-1">
                                      ({r.transferBookingCode})
                                    </span>
                                  )}
                                </div>
                              ) : r.stayType === 'checkInToday' ? (
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-success/15 text-success border border-success/30">
                                  ✨ {isSingleDay ? t('report.stayTypeCheckInToday') : t('report.stayTypeCheckInPeriod')}
                                </span>
                              ) : r.stayType === 'stayover' ? (
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-navy/10 text-navy border border-navy/20">
                                  🏠 {t('report.stayTypeStayover')}
                                </span>
                              ) : r.stayType === 'cancelledFee' ? (
                                r.todayCollected < 0 ? (
                                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                    ↩️ {t('report.stayTypeCancelledRefund')}
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-300">
                                    🔒 {t('report.stayTypeCancelledFee')}
                                  </span>
                                )
                              ) : (
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                  📌 {t('report.stayTypeOutsideStay')}
                                </span>
                              )}
                            </td>

                            {/* 3. Guest */}
                            <td className={tdClass}>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-ink text-xs">
                                  {r.guestName}
                                </span>
                                {r.stayType === 'cancelledFee' ? (
                                  <span className="text-[10px] text-rose-800 font-bold bg-rose-100/80 px-1 py-0.2 rounded border border-rose-200">
                                    ({t('report.cancelledFeeLabel')})
                                  </span>
                                ) : r.isOutsideStay && (
                                  <span className="text-[10px] text-amber-800 font-bold bg-amber-100/80 px-1 py-0.2 rounded border border-amber-200">
                                    ({t('report.outsideStayLabel')})
                                  </span>
                                )}
                                {r.guestPhone && !isDense && (
                                  <span className="text-[10px] text-muted font-mono">
                                    📞 {r.guestPhone}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* 4. Booking Code */}
                            <td className={`${tdClass} font-mono font-bold text-navy print-nowrap`}>
                              {r.bookingId ? (
                                <span
                                  onClick={() => navigate(`/bookings/${r.bookingId}`)}
                                  className="cursor-pointer hover:underline"
                                  title={r.guestPhone ? `📞 ${r.guestPhone}` : undefined}
                                >
                                  {r.bookingCode}
                                </span>
                              ) : (
                                <span className="text-muted font-normal font-sans">—</span>
                              )}
                            </td>

                            {/* 5. Stay Dates & Nights */}
                            <td className={`${tdClass} text-muted font-mono`}>
                              {r.checkIn ? (
                                <span>
                                  <span dir="ltr" className="inline-block whitespace-nowrap">
                                    {formatShortDateNumeric(r.checkIn)} ➔ {formatShortDateNumeric(r.checkOut)}
                                  </span>
                                  {r.nights > 0 && (
                                    <span className="ms-1 text-navy font-sans font-bold text-[11px]">
                                      ({t('booking.nightsCount', { count: r.nights })})
                                    </span>
                                  )}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>

                            {/* 6. Source / Payment Method (shows Cash/Transfer instead of Walk-in) */}
                            <td className={tdClass}>
                              {!r.sourceCode || r.sourceCode === 'walk_in' ? (
                                (() => {
                                  const methods = Array.from(
                                    new Set(r.payments.map((p) => (p.method || '').toLowerCase()))
                                  );
                                  if (methods.length === 0) {
                                    return (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-stone/60 text-muted border border-line">
                                        {lang === 'ar' ? 'كاش / تحويل' : 'Tunai / Transfer'}
                                      </span>
                                    );
                                  }
                                  return (
                                    <div className="flex items-center gap-1 flex-wrap">
                                      {methods.map((m) => (
                                        <span
                                          key={m}
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold shadow-2xs ${
                                            m === 'cash'
                                              ? 'bg-emerald-600 text-white'
                                              : m === 'transfer'
                                              ? 'bg-blue-600 text-white'
                                              : m === 'app'
                                              ? 'bg-purple-600 text-white'
                                              : 'bg-slate-600 text-white'
                                          }`}
                                        >
                                          {m === 'cash'
                                            ? `💵 ${t('report.channelCashLabel')}`
                                            : m === 'transfer'
                                            ? `🏦 ${t('report.channelTransferLabel')}`
                                            : m === 'app'
                                            ? `📱 ${t('paymentMethod.app')}`
                                            : t('report.channelOtherLabel')}
                                        </span>
                                      ))}
                                    </div>
                                  );
                                })()
                              ) : (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[10px] font-bold text-white shadow-2xs"
                                  style={{ backgroundColor: sourceColorMap.get(r.sourceCode) || '#536275' }}
                                >
                                  📱 {sourceLabelMap.get(r.sourceCode) || r.sourceCode}
                                </span>
                              )}
                            </td>

                            {/* 7. Collected Today / In Period */}
                            <td className={`${tdClass} bg-gold/5`}>
                              {r.todayCollected !== 0 || r.payments.length > 0 ? (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`font-mono text-xs font-black ${
                                      r.todayCollected < 0 ? 'text-danger' : 'text-emerald-800'
                                    }`}
                                  >
                                    {formatIDR(r.todayCollected)}
                                  </span>
                                  {r.payments.map((p) => (
                                    <span
                                      key={p.id}
                                      className={`text-[9px] font-bold px-1 py-0.2 rounded border ${
                                        Number(p.amount) < 0
                                          ? 'bg-rose-50 text-rose-700 border-rose-300'
                                          : p.method === 'cash'
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                          : p.method === 'transfer'
                                          ? 'bg-blue-50 text-blue-700 border-blue-300'
                                          : 'bg-purple-50 text-purple-700 border-purple-300'
                                      }`}
                                    >
                                      {t('report.paymentNumberLabel', { num: p.seq })} ({t(`paymentMethod.${p.method}`) || p.method})
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-muted font-mono text-xs">
                                  —
                                </span>
                              )}
                            </td>

                            {/* 8. Total Booking & Balance */}
                            <td className={tdClass}>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[11px] font-mono text-muted">
                                  {formatIDR(r.totalAmount)}
                                </span>
                                {r.stayType === 'cancelledFee' && r.balance === 0 && r.todayCollected > 0 ? (
                                  <Badge variant="gold" className="text-[9px] py-0 px-1">
                                    🔒 {t('paymentStatus.non_refundable')}
                                  </Badge>
                                ) : r.balance > 0 ? (
                                  <Badge variant="danger" className="text-[9px] py-0 px-1 font-mono">
                                    ⚠️ {formatIDR(r.balance)}
                                  </Badge>
                                ) : (
                                  <Badge variant="success" className="text-[9px] py-0 px-1">
                                    ✓ {t('calendar.paidBadge')}
                                  </Badge>
                                )}
                                {r.transferFromUnit && (
                                  <span className="text-[9px] text-purple-700 bg-purple-50 border border-purple-200 px-1 py-0.2 rounded font-sans">
                                    {lang === 'ar'
                                      ? `(مسدد في ${formatUnitNameForLang(r.transferFromUnit, lang)})`
                                      : `(Lunas di ${r.transferFromUnit})`}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* 9. Status */}
                            <td className={tdClass}>
                              <StatusBadge status={r.status as any} />
                            </td>
                          </tr>
                        );
                      }))}
                    </tbody>
                  </table>
                </div>

                {/* Summary Bar - Matching Excel Image 2 */}
                <div className="p-4 rounded-xl bg-slate-900 text-white shadow-sm border border-slate-800 space-y-3 print-avoid-break">
                  <div className="flex items-center justify-between border-b border-slate-700/60 pb-2 flex-wrap gap-2 print-row">
                    <span className="font-bold text-xs uppercase tracking-wider text-gold-light flex items-center gap-2">
                      <span>📊</span>
                      <span>
                        {isSingleDay
                          ? `${t('report.collectionSummaryTitle')} (${formatDateHuman(from, lang)})`
                          : `${t('report.periodCollectionSummaryTitle')} (${formatDateHuman(from, lang)} ➔ ${formatDateHuman(to, lang)})`}
                      </span>
                    </span>
                    <span className="text-xs text-slate-400 font-mono">
                      {operationalReport.inHouseCount} {t('report.filterOccupiedOnly')} / {operationalReport.totalCount} {t('report.filterAllUnits')}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-start print-grid-4">
                    <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700">
                      <span className="text-[11px] text-slate-400 block mb-0.5">💵 {t('report.channelCashLabel')}</span>
                      <span className="font-mono text-sm font-bold text-emerald-400">
                        {formatIDR(filteredSummary.totalCash)}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700">
                      <span className="text-[11px] text-slate-400 block mb-0.5">🏦 {t('report.channelTransferLabel')}</span>
                      <span className="font-mono text-sm font-bold text-blue-400">
                        {formatIDR(filteredSummary.totalTransfer)}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700">
                      <span className="text-[11px] text-slate-400 block mb-0.5">📱 {t('report.filterPaymentApp')}</span>
                      <span className="font-mono text-sm font-bold text-purple-400">
                        {formatIDR(filteredSummary.totalApp)}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-gold/15 border border-gold/40">
                      <span className="text-[11px] text-gold-light block mb-0.5">
                        💰 {activePaymentFilterLabel
                          ? t('report.filteredTotalLabel')
                          : isSingleDay
                          ? t('report.collectedToday')
                          : t('report.collectedInPeriod')}
                      </span>
                      <span className="font-mono text-sm font-black text-gold">
                        {formatIDR(filteredSummary.grandTotal)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </Card>

          {/* Daily Breakdown Table */}
          <Card>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-navy flex items-center gap-2">
                <span>📆</span>
                <span>{t('report.dailyTable')}</span>
                <span className="text-xs font-normal text-muted font-mono">
                  ({daily.length} {daily.length === 1 ? t('booking.nightsCount', { count: 1 }) : `${daily.length}`})
                </span>
              </h3>
            </div>
            <Table className="print-table-dense">
              <Thead>
                <Tr>
                  <Th>{t('report.date')}</Th>
                  <Th>{t('report.occupiedRooms')}</Th>
                  <Th>{t('report.kpiOccupancy')}</Th>
                  <Th>{t('report.kpiRevenue')}</Th>
                  <Th>{t('paymentMethod.cash')}</Th>
                  <Th>{t('paymentMethod.transfer')}</Th>
                  <Th>{t('report.appAndOther')}</Th>
                  <Th>{t('report.totalReceived')}</Th>
                  <Th>{t('report.adr')}</Th>
                </Tr>
              </Thead>
                <Tbody>
                  {[...daily].reverse().map((d) => {
                    const cap = Math.max(0, d.rooms_total - d.rooms_blocked);
                    const occPct = cap > 0 ? Math.round((d.rooms_occupied / cap) * 100) : 0;
                    const dayTotalReceived =
                      Number(d.paid_cash || 0) +
                      Number(d.paid_transfer || 0) +
                      Number(d.paid_app || 0) +
                      Number(d.paid_other || 0);
                    const adr =
                      d.rooms_occupied > 0
                        ? Math.round(Number(d.revenue || 0) / d.rooms_occupied)
                        : 0;

                    return (
                      <Tr key={d.day}>
                        <Td className="font-semibold text-navy whitespace-nowrap text-xs">
                          {formatDateHuman(d.day, lang)}
                        </Td>
                        <Td className="font-mono text-xs">
                          {d.rooms_occupied} <span className="text-muted/70">/ {cap}</span>
                        </Td>
                        <Td>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full font-bold text-xs ${
                              occPct >= 70
                                ? 'bg-success/15 text-success'
                                : occPct >= 30
                                ? 'bg-gold/15 text-gold-text'
                                : 'bg-stone/50 text-muted'
                            }`}
                          >
                            {occPct}%
                          </span>
                        </Td>
                        <Td className="font-bold text-ink whitespace-nowrap font-mono text-xs print-nowrap">
                          {formatIDRWithCommas(Math.round(Number(d.revenue || 0)))}
                        </Td>
                        <Td className="text-xs text-muted whitespace-nowrap font-mono print-nowrap">
                          {Number(d.paid_cash) > 0 ? formatIDRWithCommas(Number(d.paid_cash)) : '—'}
                        </Td>
                        <Td className="text-xs text-muted whitespace-nowrap font-mono print-nowrap">
                          {Number(d.paid_transfer) > 0 ? formatIDRWithCommas(Number(d.paid_transfer)) : '—'}
                        </Td>
                        <Td className="text-xs text-muted whitespace-nowrap font-mono print-nowrap">
                          {Number(d.paid_app) + Number(d.paid_other) > 0
                            ? formatIDRWithCommas(Number(d.paid_app) + Number(d.paid_other))
                            : '—'}
                        </Td>
                        <Td className="font-bold text-navy whitespace-nowrap font-mono text-xs print-nowrap">
                          {dayTotalReceived > 0 ? formatIDRWithCommas(dayTotalReceived) : '—'}
                        </Td>
                        <Td className="text-xs text-muted whitespace-nowrap font-mono print-nowrap">
                          {adr > 0 ? formatIDRWithCommas(adr) : '—'}
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
            </Table>
          </Card>

          {/* Monthly Summary Table */}
          <Card>
            <h3 className="text-sm font-bold text-navy mb-4">
              📅 {t('report.monthlyTable')}
            </h3>
            <Table>
              <Thead>
                <Tr>
                  <Th>{t('report.month')}</Th>
                  <Th>{t('report.kpiRevenue')}</Th>
                  <Th>{t('paymentMethod.cash')}</Th>
                  <Th>{t('paymentMethod.transfer')}</Th>
                  <Th>{t('report.appAndOther')}</Th>
                  <Th>{t('report.roomNights')}</Th>
                  <Th>{t('report.kpiOccupancy')}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {monthlyData.map((m) => {
                  const occPct =
                    m.capacity > 0 ? Math.round((m.roomNights / m.capacity) * 100) : 0;

                  return (
                    <Tr key={m.month}>
                      <Td className="font-bold text-navy">{m.month}</Td>
                      <Td className="font-bold text-ink">{formatIDR(m.revenue)}</Td>
                      <Td className="text-xs text-muted">{formatIDR(m.cash)}</Td>
                      <Td className="text-xs text-muted">{formatIDR(m.transfer)}</Td>
                      <Td className="text-xs text-muted">{formatIDR(m.app)}</Td>
                      <Td className="text-xs font-medium">{m.roomNights}</Td>
                      <Td className="text-xs">
                        <span className="inline-flex px-2 py-0.5 rounded-full bg-gold/15 text-gold-text font-semibold">
                          {occPct}%
                        </span>
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          </Card>
        </div>
      )}
        </>
      )}
    </div>
  );
};
