import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { supabase } from '../lib/supabase';
import { useCloseExpiredPaidBookings } from '../api/bookings';
import type { BookingOverview } from '../api/bookings';
import { todayISO, addDaysISO, formatDateHuman } from '../lib/dates';
import { formatIDR } from '../lib/money';
import { friendlyError } from '../lib/errors';
import { isEligibleForAutoCheckout, isOtaSource, formatLeadTime } from '../lib/bookingHelpers';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { DateInput } from '../components/ui/DateInput';
import { Card } from '../components/ui/Card';
import { StatCard } from '../components/ui/StatCard';
import { Table, Thead, Tbody, Tr, Th, Td } from '../components/ui/Table';
import { Badge } from '../components/ui/Badge';
import { Spinner } from '../components/ui/Spinner';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { StatusBadge } from '../components/booking/StatusBadge';
import { PaymentStatusBadge } from '../components/booking/PaymentStatusBadge';
import { HousekeepingBadge } from '../components/housekeeping/HousekeepingBadge';
import { HousekeepingPanel } from '../components/housekeeping/HousekeepingPanel';
import { TodayBookingCard, TodayPaymentCard } from '../components/today/TodayBookingCard';
import { PrintReportHeader } from '../components/report/PrintReportHeader';
import { formatUnitNameForLang } from '../lib/reportChannels';
import { setUnitHousekeepingStatus } from '../lib/housekeeping';
import { useToast } from '../components/ui/Toast';
import { useUnits } from '../api/units';

export interface TodayPaymentItem {
  id: string;
  booking_id: string;
  amount: number;
  method: string;
  paid_on: string;
  reference: string | null;
  notes: string | null;
  created_at: string;
  booking?: {
    id: string;
    code: string;
    ota_reference: string | null;
    source_code: string;
    guest?: {
      full_name: string;
      phone: string | null;
    } | null;
    unit?: {
      name: string;
      kind: string;
    } | null;
  } | null;
}

export const TodayPage: React.FC = () => {
  const { role } = useAuth();
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const isManager = role === 'manager';
  const [selectedDate, setSelectedDate] = useState<string>(todayISO());
  const [checkoutTarget, setCheckoutTarget] = useState<BookingOverview | null>(null);
  const [confirmCloseExpiredOpen, setConfirmCloseExpiredOpen] = useState(false);
  const [occupiedFilter, setOccupiedFilter] = useState<'all' | 'villas' | 'rooms'>('all');
  const [occupiedSearch, setOccupiedSearch] = useState<string>('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<'all' | 'cash' | 'transfer' | 'app'>('all');

  type TodayTab = 'movements' | 'occupied' | 'overdue' | 'unpaid' | 'payments' | 'housekeeping' | 'all';
  const [activeTab, setActiveTab] = useState<TodayTab>('movements');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(() => {
    try {
      const saved = localStorage.getItem('almagd_today_view_mode');
      if (saved === 'table' || saved === 'cards') return saved;
    } catch {}
    return 'cards';
  });

  const handleSetViewMode = (mode: 'cards' | 'table') => {
    setViewMode(mode);
    try {
      localStorage.setItem('almagd_today_view_mode', mode);
    } catch {}
  };

  const selectTab = (tab: TodayTab) => {
    setActiveTab(tab);
    if (tab === 'movements' || tab === 'all') {
      setIsArrivalsOpen(true);
      setIsDeparturesOpen(true);
    }
    if (tab === 'occupied' || tab === 'all') setIsOccupiedOpen(true);
    if (tab === 'overdue' || tab === 'all') setIsOverdueOpen(true);
    if (tab === 'unpaid' || tab === 'all') setIsUnpaidOpen(true);
    if (tab === 'payments' || tab === 'all') setIsTodayPaymentsOpen(true);
  };

  const showSection = (tab: TodayTab) =>
    activeTab === 'all' || activeTab === tab;
  const sectionClass = (tab: TodayTab) =>
    showSection(tab) ? '' : 'hidden print:block';

  // Collapsible sections state
  const [isArrivalsOpen, setIsArrivalsOpen] = useState(true);
  const [isDeparturesOpen, setIsDeparturesOpen] = useState(true);
  const [isOccupiedOpen, setIsOccupiedOpen] = useState(true);
  const [isUnpaidOpen, setIsUnpaidOpen] = useState(true);
  const [isOverdueOpen, setIsOverdueOpen] = useState(true);
  const [isTodayPaymentsOpen, setIsTodayPaymentsOpen] = useState(true);

  const expandAll = () => {
    setIsArrivalsOpen(true);
    setIsDeparturesOpen(true);
    setIsOccupiedOpen(true);
    setIsUnpaidOpen(true);
    setIsOverdueOpen(true);
    setIsTodayPaymentsOpen(true);
  };

  const collapseAll = () => {
    setIsArrivalsOpen(false);
    setIsDeparturesOpen(false);
    setIsOccupiedOpen(false);
    setIsUnpaidOpen(false);
    setIsOverdueOpen(false);
    setIsTodayPaymentsOpen(false);
  };

  // 1. Arrivals today
  const { data: arrivals = [], isLoading: loadingArrivals } = useQuery({
    queryKey: ['today', 'arrivals', selectedDate],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('booking_overview')
        .select('*')
        .eq('check_in', selectedDate)
        .neq('status', 'cancelled')
        .order('unit_name', { ascending: true });
      if (error) throw error;
      return (data || []) as BookingOverview[];
    },
  });

  // 2. Departures today
  const { data: departures = [], isLoading: loadingDepartures } = useQuery({
    queryKey: ['today', 'departures', selectedDate],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('booking_overview')
        .select('*')
        .eq('check_out', selectedDate)
        .neq('status', 'cancelled')
        .order('unit_name', { ascending: true });
      if (error) throw error;
      return (data || []) as BookingOverview[];
    },
  });

  // 3. In-house bookings (All units occupied today)
  const { data: inHouse = [], isLoading: loadingInHouse } = useQuery({
    queryKey: ['today', 'in-house', selectedDate],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('booking_overview')
        .select('*')
        .lte('check_in', selectedDate)
        .gt('check_out', selectedDate)
        .in('status', ['confirmed', 'checked_in'])
        .order('unit_name', { ascending: true });
      if (error) throw error;
      return (data || []) as BookingOverview[];
    },
  });

  // 4. Units & Operational Rooms (Excludes units closed for maintenance)
  const { data: allUnits = [] } = useUnits();
  const totalOperationalRooms = useMemo(() => {
    const activeRooms = allUnits.filter((u) => u.kind === 'room' && u.active);
    return activeRooms.length > 0 ? activeRooms.length : 66;
  }, [allUnits]);

  const activeRoomIds = useMemo(() => {
    return new Set(allUnits.filter((u) => u.kind === 'room' && u.active).map((u) => u.id));
  }, [allUnits]);

  // Occupied rooms count from room_occupancy for active operational rooms only
  const nextDate = addDaysISO(selectedDate, 1);
  const { data: occupiedRoomsCount = 0 } = useQuery({
    queryKey: ['today', 'occupancy', selectedDate, Array.from(activeRoomIds).join(',')],
    queryFn: async () => {
      if (!supabase) return 0;
      const { data, error } = await supabase
        .from('room_occupancy')
        .select('room_id')
        .not('booking_id', 'is', null)
        .overlaps('stay', `[${selectedDate},${nextDate})`);
      if (error) throw error;
      const unique = new Set(
        (data || [])
          .map((d) => d.room_id)
          .filter((id) => (activeRoomIds.size > 0 ? activeRoomIds.has(id) : true))
      );
      return unique.size;
    },
  });

  // 5. Manager: Payments received today
  const { data: todayPayments = [] } = useQuery<TodayPaymentItem[]>({
    queryKey: ['today', 'payments', selectedDate],
    queryFn: async () => {
      if (!supabase || !isManager) return [];
      const { data, error } = await supabase
        .from('payments')
        .select(`
          *,
          booking:bookings(
            id,
            code,
            ota_reference,
            source_code,
            guest:guests(full_name, phone),
            unit:units(name, kind)
          )
        `)
        .eq('paid_on', selectedDate)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as unknown as TodayPaymentItem[];
    },
    enabled: isManager,
  });

  // 6. Outstanding balance (active bookings with balance > 0)
  const { data: unpaidBookings = [] } = useQuery({
    queryKey: ['today', 'unpaid'],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('booking_overview')
        .select('*')
        .gt('balance', 0)
        .in('status', ['confirmed', 'checked_in'])
        .order('check_in', { ascending: true })
        .limit(20);
      if (error) throw error;
      return (data || []) as BookingOverview[];
    },
  });

  // 7. Overdue bookings requiring action
  const { data: overdueBookings = [] } = useQuery({
    queryKey: ['today', 'overdue', selectedDate],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('booking_overview')
        .select('*')
        .or(`and(status.eq.checked_in,check_out.lt.${selectedDate}),and(status.eq.confirmed,check_in.lt.${selectedDate})`)
        .order('check_out', { ascending: true });
      if (error) throw error;
      return (data || []) as BookingOverview[];
    },
  });

  const closableExpiredPaid = useMemo(
    () => overdueBookings.filter((b) => isEligibleForAutoCheckout(b, selectedDate)),
    [overdueBookings, selectedDate]
  );

  const closeExpiredMutation = useCloseExpiredPaidBookings();

  const handleCloseExpiredPaidConfirm = async () => {
    const ids = closableExpiredPaid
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

  // Status mutation (Check-in / Check-out)
  const updateStatusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      if (!supabase) throw new Error('Supabase not configured');
      const { error } = await supabase
        .from('bookings')
        .update({ status })
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['today', 'arrivals'] });
      queryClient.invalidateQueries({ queryKey: ['today', 'departures'] });
      queryClient.invalidateQueries({ queryKey: ['today', 'in-house'] });
      queryClient.invalidateQueries({ queryKey: ['today', 'overdue'] });
      queryClient.invalidateQueries({ queryKey: ['today', 'occupancy'] });
      queryClient.invalidateQueries({ queryKey: ['today', 'unpaid'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      showToast('success', t('common.success'));
    },
    onError: (err) => {
      showToast('error', t(friendlyError(err)));
    },
  });

  const handleCheckIn = (b: BookingOverview) => {
    if (!b.id) return;
    updateStatusMutation.mutate({ id: b.id, status: 'checked_in' });
  };

  const handleCheckOut = (b: BookingOverview) => {
    if (!b.id) return;
    if (b.unit_id) {
      setUnitHousekeepingStatus(b.unit_id, 'dirty');
    }
    if (Number(b.balance || 0) > 0) {
      setCheckoutTarget(b);
    } else {
      updateStatusMutation.mutate({ id: b.id, status: 'checked_out' });
    }
  };

  const confirmCheckoutWithBalance = () => {
    if (!checkoutTarget || !checkoutTarget.id) return;
    if (checkoutTarget.unit_id) {
      setUnitHousekeepingStatus(checkoutTarget.unit_id, 'dirty');
    }
    updateStatusMutation.mutate({ id: checkoutTarget.id, status: 'checked_out' });
    setCheckoutTarget(null);
  };

  // Payment totals split by method
  const totalReceived = todayPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const cashPayments = useMemo(() => todayPayments.filter((p) => p.method === 'cash'), [todayPayments]);
  const transferPayments = useMemo(() => todayPayments.filter((p) => p.method === 'transfer'), [todayPayments]);
  const appPayments = useMemo(
    () => todayPayments.filter((p) => p.method === 'app' || p.method === 'other'),
    [todayPayments]
  );

  const cashTotal = useMemo(
    () => cashPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0),
    [cashPayments]
  );
  const transferTotal = useMemo(
    () => transferPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0),
    [transferPayments]
  );
  const appTotal = useMemo(
    () => appPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0),
    [appPayments]
  );

  const filteredPayments = useMemo(() => {
    if (paymentMethodFilter === 'cash') return cashPayments;
    if (paymentMethodFilter === 'transfer') return transferPayments;
    if (paymentMethodFilter === 'app') return appPayments;
    return todayPayments;
  }, [todayPayments, paymentMethodFilter, cashPayments, transferPayments, appPayments]);

  const filteredTotal = useMemo(() => {
    return filteredPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  }, [filteredPayments]);

  const totalOutstanding = unpaidBookings.reduce((sum, b) => sum + Number(b.balance || 0), 0);
  const occupancyPercent = totalOperationalRooms > 0
    ? Math.round((occupiedRoomsCount / totalOperationalRooms) * 100)
    : 0;

  // Filter occupied units
  const occupiedUnits = useMemo(() => {
    return inHouse.filter((b) => {
      if (occupiedFilter === 'villas' && b.unit_kind !== 'villa') return false;
      if (occupiedFilter === 'rooms' && b.unit_kind !== 'room') return false;
      if (occupiedSearch.trim()) {
        const q = occupiedSearch.toLowerCase().trim();
        const matchesUnit = (b.unit_name || '').toLowerCase().includes(q);
        const matchesGuest = b.guest_name ? b.guest_name.toLowerCase().includes(q) : false;
        const matchesCode = (b.code || '').toLowerCase().includes(q);
        return matchesUnit || matchesGuest || matchesCode;
      }
      return true;
    });
  }, [inHouse, occupiedFilter, occupiedSearch]);

  const occupiedVillasCount = inHouse.filter((b) => b.unit_kind === 'villa').length;
  const occupiedRoomsOnlyCount = inHouse.filter((b) => b.unit_kind === 'room').length;

  const isLoading = loadingArrivals || loadingDepartures || loadingInHouse;

  const handleExportDailyExcel = () => {
    const isAr = lang === 'ar';
    const wb = XLSX.utils.book_new();

    // Sheet 1: Daily Summary
    const summaryRows = isAr
      ? [
          { 'البند': 'التاريخ', 'القيمة': selectedDate },
          { 'البند': 'نسبة الإشغال', 'القيمة': `${occupancyPercent}% (${occupiedRoomsCount} / ${totalOperationalRooms})` },
          { 'البند': 'وصول اليوم', 'القيمة': arrivals.length },
          { 'البند': 'مغادرة اليوم', 'القيمة': departures.length },
          { 'البند': 'الوحدات المشغولة', 'القيمة': inHouse.length },
          { 'البند': 'إجمالي المقبوضات (Rp)', 'القيمة': totalReceived },
          { 'البند': 'كاش - نقدي (Rp)', 'القيمة': cashTotal },
          { 'البند': 'تحويل بنكي (Rp)', 'القيمة': transferTotal },
          { 'البند': 'التطبيقات (Rp)', 'القيمة': appTotal },
          { 'البند': 'الرصيد المتبقي (Rp)', 'القيمة': totalOutstanding },
        ]
      : [
          { 'Parameter': 'Tanggal', 'Nilai': selectedDate },
          { 'Parameter': 'Tingkat Hunian', 'Nilai': `${occupancyPercent}% (${occupiedRoomsCount} / ${totalOperationalRooms})` },
          { 'Parameter': 'Kedatangan', 'Nilai': arrivals.length },
          { 'Parameter': 'Keberangkatan', 'Nilai': departures.length },
          { 'Parameter': 'Tamu Menginap', 'Nilai': inHouse.length },
          { 'Parameter': 'Total Diterima (Rp)', 'Nilai': totalReceived },
          { 'Parameter': 'Tunai / Cash (Rp)', 'Nilai': cashTotal },
          { 'Parameter': 'Transfer Bank (Rp)', 'Nilai': transferTotal },
          { 'Parameter': 'Aplikasi OTA (Rp)', 'Nilai': appTotal },
          { 'Parameter': 'Sisa Belum Lunas (Rp)', 'Nilai': totalOutstanding },
        ];
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, isAr ? 'الملخص اليومي' : 'Ringkasan Harian');

    // Sheet 2: Arrivals
    if (arrivals.length > 0) {
      const arrRows = arrivals.map((b) =>
        isAr
          ? {
              'رمز الحجز': b.code,
              'اسم النزيل': b.guest_name || '—',
              'الوحدة': formatUnitNameForLang(b.unit_name || '', lang),
              'تاريخ الدخول': b.check_in,
              'تاريخ الخروج': b.check_out,
              'الليالي': b.nights,
              'الحالة': t(`status.${b.status}`),
              'الإجمالي (Rp)': Number(b.total_amount || 0),
              'المدفوع (Rp)': Number(b.paid || 0),
              'المتبقي (Rp)': Number(b.balance || 0),
            }
          : {
              'Kode Booking': b.code,
              'Nama Tamu': b.guest_name || '—',
              'Unit': b.unit_name,
              'Check-in': b.check_in,
              'Check-out': b.check_out,
              'Malam': b.nights,
              'Status': t(`status.${b.status}`),
              'Total (Rp)': Number(b.total_amount || 0),
              'Dibayar (Rp)': Number(b.paid || 0),
              'Sisa (Rp)': Number(b.balance || 0),
            }
      );
      const wsArr = XLSX.utils.json_to_sheet(arrRows);
      XLSX.utils.book_append_sheet(wb, wsArr, isAr ? 'وصول اليوم' : 'Kedatangan');
    }

    // Sheet 3: Departures
    if (departures.length > 0) {
      const depRows = departures.map((b) =>
        isAr
          ? {
              'رمز الحجز': b.code,
              'اسم النزيل': b.guest_name || '—',
              'الوحدة': formatUnitNameForLang(b.unit_name || '', lang),
              'تاريخ الدخول': b.check_in,
              'تاريخ الخروج': b.check_out,
              'الليالي': b.nights,
              'الحالة': t(`status.${b.status}`),
              'المتبقي (Rp)': Number(b.balance || 0),
            }
          : {
              'Kode Booking': b.code,
              'Nama Tamu': b.guest_name || '—',
              'Unit': b.unit_name,
              'Check-in': b.check_in,
              'Check-out': b.check_out,
              'Malam': b.nights,
              'Status': t(`status.${b.status}`),
              'Sisa (Rp)': Number(b.balance || 0),
            }
      );
      const wsDep = XLSX.utils.json_to_sheet(depRows);
      XLSX.utils.book_append_sheet(wb, wsDep, isAr ? 'مغادرة اليوم' : 'Keberangkatan');
    }

    // Sheet 4: Occupied Units
    if (inHouse.length > 0) {
      const occRows = inHouse.map((b) => {
        const typeLabel =
          b.unit_kind === 'villa'
            ? t('today.wholeVillaBadge')
            : (b.unit_name || '').includes(' - ')
            ? t('today.roomInVillaBadge')
            : t('today.independentRoomBadge');

        if (isAr) {
          return {
            'الوحدة': formatUnitNameForLang(b.unit_name || '—', lang),
            'التصنيف': typeLabel,
            'النزيل': b.guest_name || '—',
            'الهاتف': b.guest_phone || '—',
            'رمز الحجز': b.code,
            'المصدر': b.source_code ? t(`source.${b.source_code}`) : '—',
            'الدخول': b.check_in,
            'الخروج': b.check_out,
            'الليالي': b.nights,
            'الإجمالي (Rp)': Number(b.total_amount || 0),
            'المدفوع (Rp)': Number(b.paid || 0),
            'المتبقي (Rp)': Number(b.balance || 0),
            'الحالة': t(`status.${b.status}`),
          };
        }

        return {
          'Unit': b.unit_name || '—',
          'Jenis': typeLabel,
          'Nama Tamu': b.guest_name || '—',
          'Telepon': b.guest_phone || '—',
          'Kode Booking': b.code,
          'Sumber': b.source_code ? t(`source.${b.source_code}`) : '—',
          'Check-in': b.check_in,
          'Check-out': b.check_out,
          'Malam': b.nights,
          'Total (Rp)': Number(b.total_amount || 0),
          'Dibayar (Rp)': Number(b.paid || 0),
          'Sisa (Rp)': Number(b.balance || 0),
          'Status': t(`status.${b.status}`),
        };
      });
      const wsOcc = XLSX.utils.json_to_sheet(occRows);
      XLSX.utils.book_append_sheet(wb, wsOcc, isAr ? 'الوحدات المشغولة' : 'Unit Terisi');
    }

    // Sheet 5: Payments Received
    if (todayPayments.length > 0) {
      const payRows = todayPayments.map((p) => {
        const methodLabel =
          p.method === 'cash'
            ? t('report.channelCashLabel')
            : p.method === 'transfer'
            ? t('report.channelTransferLabel')
            : p.method === 'app'
            ? t('paymentMethod.app')
            : t('report.channelOtherLabel');

        if (isAr) {
          return {
            'رمز الحجز': p.booking?.code || '—',
            'النزيل': p.booking?.guest?.full_name || '—',
            'الوحدة': formatUnitNameForLang(p.booking?.unit?.name || '—', lang),
            'طريقة الدفع': methodLabel,
            'رقم السند': p.reference || '—',
            'تاريخ الدفع': p.paid_on,
            'المبلغ (Rp)': Number(p.amount || 0),
          };
        }

        return {
          'Kode Booking': p.booking?.code || '—',
          'Nama Tamu': p.booking?.guest?.full_name || '—',
          'Unit': p.booking?.unit?.name || '—',
          'Metode': methodLabel,
          'No Bukti': p.reference || '—',
          'Tanggal Penerimaan': p.paid_on,
          'Jumlah (Rp)': Number(p.amount || 0),
        };
      });
      const wsPay = XLSX.utils.json_to_sheet(payRows);
      XLSX.utils.book_append_sheet(wb, wsPay, isAr ? 'المقبوضات' : 'Penerimaan');
    }

    const fileName = isAr
      ? `تقرير_المجد_اليومي_${selectedDate}.xlsx`
      : `almagd-daily-report-${selectedDate}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };

  const handlePrintDaily = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      {/* Print-Only Official Report Header */}
      <PrintReportHeader
        title={t('report.villaDailyReport')}
        subtitle={formatDateHuman(selectedDate, lang)}
        meta={[
          { label: t('report.date'), value: selectedDate },
          {
            label: t('stats.occupancy'),
            value: `${occupiedRoomsCount} / ${totalOperationalRooms} (${occupancyPercent}%)`,
          },
        ]}
      />

      {/* Date Navigator Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-4 rounded-xl border border-line shadow-sm no-print">
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSelectedDate((d) => addDaysISO(d, -1))}
          >
            ◀
          </Button>
          <Input
            type="date"
            value={selectedDate}
            onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
            className="w-auto"
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSelectedDate((d) => addDaysISO(d, 1))}
          >
            ▶
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelectedDate(todayISO())}
          >
            {t('calendar.todayBtn')}
          </Button>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="text-sm font-semibold text-navy">
            {formatDateHuman(selectedDate, lang)}
          </div>
          <div className="h-4 w-px bg-line" aria-hidden="true" />
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportDailyExcel}
            className="text-xs font-semibold"
          >
            📥 {t('report.exportExcel')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handlePrintDaily}
            className="text-xs font-semibold"
          >
            🖨️ {t('report.printPdf')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate(`/closing?date=${selectedDate}`)}
            className="text-xs font-semibold"
          >
            🔒 {t('closing.openDailyCloseBtn')}
          </Button>
        </div>
      </div>

      {/* KPI Stat Cards (Clickable for instant section navigation) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 print-grid-4 print-avoid-break">
        <div
          role="button"
          tabIndex={0}
          onClick={() => selectTab('occupied')}
          onKeyDown={(e) => e.key === 'Enter' && selectTab('occupied')}
          className={`cursor-pointer rounded-xl transition-all hover:scale-[1.01] ${
            activeTab === 'occupied' ? 'ring-2 ring-gold ring-offset-2' : ''
          }`}
        >
          <StatCard
            title={t('stats.occupancy')}
            value={`${occupiedRoomsCount} / ${totalOperationalRooms}`}
            subtitle={`${occupancyPercent}%`}
            variant="gold"
          />
        </div>
        <div
          role="button"
          tabIndex={0}
          onClick={() => selectTab('movements')}
          onKeyDown={(e) => e.key === 'Enter' && selectTab('movements')}
          className={`cursor-pointer rounded-xl transition-all hover:scale-[1.01] ${
            activeTab === 'movements' ? 'ring-2 ring-navy ring-offset-2' : ''
          }`}
        >
          <StatCard
            title={t('stats.arrivalsToday')}
            value={arrivals.length}
            variant="navy"
          />
        </div>
        <div
          role="button"
          tabIndex={0}
          onClick={() => selectTab('movements')}
          onKeyDown={(e) => e.key === 'Enter' && selectTab('movements')}
          className="cursor-pointer rounded-xl transition-all hover:scale-[1.01]"
        >
          <StatCard
            title={t('stats.departuresToday')}
            value={departures.length}
            variant="default"
          />
        </div>
        <div
          role="button"
          tabIndex={0}
          onClick={() => selectTab('occupied')}
          onKeyDown={(e) => e.key === 'Enter' && selectTab('occupied')}
          className={`cursor-pointer rounded-xl transition-all hover:scale-[1.01] ${
            activeTab === 'occupied' ? 'ring-2 ring-emerald-500 ring-offset-2' : ''
          }`}
        >
          <StatCard
            title={t('today.occupiedUnitsTitle')}
            value={inHouse.length}
            subtitle={`🏛️ ${occupiedVillasCount} | 🚪 ${occupiedRoomsOnlyCount}`}
            variant="success"
          />
        </div>
      </div>

      {/* Manager Specific Cards */}
      {isManager && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 print-grid-2 print-avoid-break">
          <div
            role="button"
            tabIndex={0}
            onClick={() => selectTab('payments')}
            onKeyDown={(e) => e.key === 'Enter' && selectTab('payments')}
            className={`cursor-pointer rounded-xl transition-all hover:scale-[1.01] ${
              activeTab === 'payments' ? 'ring-2 ring-emerald-500 ring-offset-2' : ''
            }`}
          >
            <StatCard
              title={t('stats.receivedToday')}
              value={formatIDR(totalReceived)}
              subtitle={`💵 ${formatIDR(cashTotal)} | 🏦 ${formatIDR(transferTotal)} | 📱 ${formatIDR(appTotal)}`}
              variant="success"
            />
          </div>
          <div
            role="button"
            tabIndex={0}
            onClick={() => selectTab('unpaid')}
            onKeyDown={(e) => e.key === 'Enter' && selectTab('unpaid')}
            className={`cursor-pointer rounded-xl transition-all hover:scale-[1.01] ${
              activeTab === 'unpaid' ? 'ring-2 ring-danger ring-offset-2' : ''
            }`}
          >
            <StatCard
              title={t('stats.outstandingBalance')}
              value={formatIDR(totalOutstanding)}
              subtitle={`${unpaidBookings.length} ${t('nav.bookings')}`}
              variant="danger"
            />
          </div>
        </div>
      )}

      {/* Compact Section Tabs + Cards/Table View Toggle */}
      <div className="bg-white p-2.5 sm:p-3 rounded-2xl border border-line shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 no-print">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
          {(
            [
              {
                id: 'movements' as TodayTab,
                icon: '🔄',
                label: t('today.tabMovements'),
                count: arrivals.length + departures.length,
                danger: false,
              },
              {
                id: 'occupied' as TodayTab,
                icon: '🏛️',
                label: t('today.tabOccupied'),
                count: inHouse.length,
                danger: false,
              },
              {
                id: 'overdue' as TodayTab,
                icon: '⚠️',
                label: t('today.tabOverdue'),
                count: overdueBookings.length,
                danger: overdueBookings.length > 0,
              },
              {
                id: 'unpaid' as TodayTab,
                icon: '💳',
                label: t('today.tabUnpaid'),
                count: unpaidBookings.length,
                danger: unpaidBookings.length > 0,
              },
              ...(isManager
                ? [
                    {
                      id: 'payments' as TodayTab,
                      icon: '💰',
                      label: t('today.tabPayments'),
                      count: todayPayments.length,
                      danger: false,
                    },
                  ]
                : []),
              {
                id: 'housekeeping' as TodayTab,
                icon: '🧹',
                label: t('today.tabHousekeeping'),
                count: null,
                danger: false,
              },
              {
                id: 'all' as TodayTab,
                icon: '📋',
                label: t('today.tabAll'),
                count: null,
                danger: false,
              },
            ]
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => selectTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all border ${
                  isActive
                    ? 'bg-navy text-white border-navy shadow-xs'
                    : tab.danger
                    ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                    : 'bg-stone/40 text-ink border-transparent hover:bg-stone/70'
                }`}
              >
                <span>{tab.icon}</span>
                <span>{tab.label}</span>
                {tab.count !== null && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : tab.danger
                        ? 'bg-danger text-white'
                        : 'bg-white text-navy border border-line/70'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Cards / Table View Toggle */}
        <div className="flex items-center justify-between lg:justify-end gap-2 shrink-0 border-t lg:border-t-0 border-line/60 pt-2 lg:pt-0">
          {activeTab === 'all' && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={expandAll}
                className="text-[11px] text-navy hover:text-blue-700 font-semibold px-2 py-1 rounded bg-stone/40 hover:bg-stone/60 border border-line/60"
              >
                ▲ {t('common.expandAll')}
              </button>
              <button
                type="button"
                onClick={collapseAll}
                className="text-[11px] text-muted hover:text-navy font-semibold px-2 py-1 rounded bg-stone/40 hover:bg-stone/60 border border-line/60"
              >
                ▼ {t('common.collapseAll')}
              </button>
            </div>
          )}

          <div className="inline-flex items-center bg-stone/50 p-1 rounded-xl border border-line text-xs font-bold">
            <button
              type="button"
              onClick={() => handleSetViewMode('cards')}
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
              onClick={() => handleSetViewMode('table')}
              className={`px-3 py-1 rounded-lg transition-all flex items-center gap-1 ${
                viewMode === 'table'
                  ? 'bg-navy text-white shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <span>☰</span>
              <span>{t('today.viewTable')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Compact Urgent Overdue Banner when viewing other tabs */}
      {overdueBookings.length > 0 && activeTab !== 'overdue' && activeTab !== 'all' && (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2.5 no-print text-start">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-amber-950">
            <span>⚠️</span>
            <span>{t('today.overdueQuickBanner', { count: overdueBookings.length })}</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {closableExpiredPaid.length > 0 && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => setConfirmCloseExpiredOpen(true)}
                disabled={closeExpiredMutation.isPending}
              >
                ✅ {t('today.closeExpiredPaidBtn', { count: closableExpiredPaid.length })}
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => selectTab('overdue')}>
              {t('today.overdueQuickViewBtn')}
            </Button>
          </div>
        </div>
      )}

      {/* Housekeeping Real-time Status Panel (shown on Housekeeping or All tab) */}
      {(activeTab === 'housekeeping' || activeTab === 'all') && (
        <div className="no-print">
          <HousekeepingPanel />
        </div>
      )}

      {/* Main Content Sections */}
      {isLoading ? (
        <div className="py-20 flex justify-center">
          <Spinner size="lg" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Overdue Bookings Alert */}
          {overdueBookings.length > 0 && (
            <div className={sectionClass('overdue')}>
            <Card className="border-warning/60 bg-warning/5">
              <div
                className="flex flex-wrap items-center justify-between gap-3 mb-4 cursor-pointer select-none"
                onClick={() => setIsOverdueOpen(!isOverdueOpen)}
              >
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-warning-text flex items-center gap-2">
                    <span>⚠️</span>
                    <span>{t('today.overdueTitle')}</span>
                    <span className="text-xs bg-danger text-white px-2 py-0.5 rounded-full font-mono font-bold">
                      {overdueBookings.length}
                    </span>
                  </h2>
                </div>
                <div className="flex items-center gap-2 flex-wrap no-print">
                  {closableExpiredPaid.length > 0 && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmCloseExpiredOpen(true);
                      }}
                      disabled={closeExpiredMutation.isPending}
                    >
                      ✅ {t('today.closeExpiredPaidBtn', { count: closableExpiredPaid.length })}
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsOverdueOpen(!isOverdueOpen);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-warning/20 hover:bg-warning/30 text-xs font-bold text-warning-text transition-all border border-warning/40"
                  >
                    <span className="text-[11px]">{isOverdueOpen ? t('common.collapse') : t('common.expand')}</span>
                    <span className="text-xs font-bold">{isOverdueOpen ? '▲' : '▼'}</span>
                  </button>
                </div>
              </div>

              {isOverdueOpen && (
                <div className="animate-fadeIn">
                  {viewMode === 'cards' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 no-print">
                      {overdueBookings.map((b) => (
                        <TodayBookingCard
                          key={b.id}
                          booking={b}
                          mode="overdue"
                          selectedDate={selectedDate}
                          isUpdating={updateStatusMutation.isPending}
                          onOpenBooking={(id) => navigate(`/bookings/${id}`)}
                          onPayBalance={(id) => navigate(`/bookings/${id}?action=pay`)}
                          onCheckIn={handleCheckIn}
                          onCheckOut={handleCheckOut}
                        />
                      ))}
                    </div>
                  )}
                  <div className={viewMode === 'cards' ? 'hidden print:block' : ''}>
                  <Table>
                    <Thead>
                      <Tr>
                        <Th>{t('booking.code')}</Th>
                        <Th>{t('booking.guest')}</Th>
                        <Th>{t('booking.unit')}</Th>
                        <Th>{t('booking.checkIn')}</Th>
                        <Th>{t('booking.checkOut')}</Th>
                        <Th>{t('common.status')}</Th>
                        <Th className="no-print">{t('common.actions')}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {overdueBookings.map((b) => {
                        const isOverdueCheckOut =
                          Boolean(b.check_out && b.check_out < selectedDate);
                        return (
                          <Tr key={b.id} className="hover:bg-warning/10">
                            <Td
                              className="font-mono text-xs font-bold text-navy cursor-pointer"
                              onClick={() => navigate(`/bookings/${b.id}`)}
                            >
                              {b.code}
                            </Td>
                            <Td className="font-semibold text-ink">
                              {b.guest_name || '—'}
                            </Td>
                            <Td className="text-xs font-medium">{b.unit_name}</Td>
                            <Td className="text-xs text-muted">{b.check_in}</Td>
                            <Td className="text-xs text-danger font-semibold">{b.check_out}</Td>
                            <Td>
                              <Badge variant="danger">
                                {isOverdueCheckOut
                                  ? t('today.overdueCheckOut')
                                  : t('today.overdueCheckIn')}
                              </Badge>
                            </Td>
                            <Td className="no-print">
                              {b.status === 'confirmed' && !isOverdueCheckOut ? (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={() => handleCheckIn(b)}
                                  disabled={updateStatusMutation.isPending}
                                >
                                  {t('today.checkInAction')}
                                </Button>
                              ) : (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => handleCheckOut(b)}
                                  disabled={updateStatusMutation.isPending}
                                >
                                  {t('today.checkOutAction')}
                                </Button>
                              )}
                            </Td>
                          </Tr>
                        );
                      })}
                    </Tbody>
                  </Table>
                  </div>
                </div>
              )}
            </Card>
            </div>
          )}

          {/* 1. Arrivals Today (وصول اليوم) - First Operational Section */}
          <div className={sectionClass('movements')}>
          <Card>
            <div
              className="flex items-center justify-between gap-3 mb-4 cursor-pointer select-none"
              onClick={() => setIsArrivalsOpen(!isArrivalsOpen)}
            >
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-navy flex items-center gap-2">
                  <span>🛬</span>
                  <span>{t('stats.arrivalsToday')}</span>
                  <span className="text-xs bg-navy text-white px-2 py-0.5 rounded-full font-mono font-bold">
                    {arrivals.length}
                  </span>
                </h2>
                {!isArrivalsOpen && (
                  <span className="text-xs text-muted font-normal ms-2 hidden sm:inline">
                    ({arrivals.length > 0 ? `${arrivals.length} ${t('nav.bookings')}` : t('common.noData')})
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsArrivalsOpen(!isArrivalsOpen);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone/40 hover:bg-stone/60 text-xs font-bold text-navy transition-all border border-line/60"
              >
                <span className="text-[11px]">{isArrivalsOpen ? t('common.collapse') : t('common.expand')}</span>
                <span className="text-xs font-bold">{isArrivalsOpen ? '▲' : '▼'}</span>
              </button>
            </div>

            {isArrivalsOpen && (
              <div className="animate-fadeIn">
                {arrivals.length === 0 ? (
                  <EmptyState
                    title={t('today.noArrivals')}
                    className="py-8"
                  />
                ) : (
                  <>
                  {viewMode === 'cards' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 no-print">
                      {arrivals.map((b) => (
                        <TodayBookingCard
                          key={b.id}
                          booking={b}
                          mode="arrival"
                          selectedDate={selectedDate}
                          isUpdating={updateStatusMutation.isPending}
                          onOpenBooking={(id) => navigate(`/bookings/${id}`)}
                          onPayBalance={(id) => navigate(`/bookings/${id}?action=pay`)}
                          onCheckIn={handleCheckIn}
                        />
                      ))}
                    </div>
                  )}
                  <div className={viewMode === 'cards' ? 'hidden print:block' : ''}>
                  <Table>
                    <Thead>
                      <Tr>
                        <Th>{t('booking.code')}</Th>
                        <Th>{t('booking.guest')}</Th>
                        <Th>{t('booking.unit')}</Th>
                        <Th>{t('booking.nights')}</Th>
                        <Th>{t('common.status')}</Th>
                        <Th>{t('booking.balanceAmount')}</Th>
                        <Th className="no-print">{t('common.actions')}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {arrivals.map((b) => (
                        <Tr key={b.id} className="hover:bg-blue-50/30 transition-colors">
                          <Td
                            className="font-mono text-xs font-bold text-navy cursor-pointer whitespace-nowrap"
                            onClick={() => navigate(`/bookings/${b.id}`)}
                          >
                            <span className="inline-block px-2.5 py-1 rounded-md bg-stone/50 hover:bg-navy hover:text-white border border-line/70 transition-all">
                              {b.code}
                            </span>
                          </Td>
                          <Td>
                            <div className="flex flex-col">
                              <span className="font-bold text-ink text-xs">{b.guest_name || '—'}</span>
                              {b.guest_phone && (
                                <span className="text-[10px] text-muted font-mono mt-0.5">
                                  📞 {b.guest_phone}
                                </span>
                              )}
                            </div>
                          </Td>
                          <Td className="whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-navy text-xs">{b.unit_name}</span>
                              {b.unit_id && <HousekeepingBadge unitId={b.unit_id} size="sm" />}
                            </div>
                          </Td>
                          <Td className="text-xs whitespace-nowrap">
                            <span className="inline-block px-2 py-0.5 rounded bg-mist text-muted font-mono text-[11px] font-semibold">
                              {t('booking.nightsCount', { count: b.nights || 1 })}
                            </span>
                          </Td>
                          <Td className="whitespace-nowrap">
                            <StatusBadge status={b.status} />
                          </Td>
                          <Td className="text-xs whitespace-nowrap">
                            {isOtaSource(b.source_code) && Number(b.balance || 0) > 0 ? (
                              <span
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 text-navy border border-blue-200"
                                title={t('booking.otaPayoutNote')}
                              >
                                📱 {t('paymentStatus.otaPrepaid')}
                              </span>
                            ) : Number(b.balance || 0) > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-mono font-bold bg-rose-50 text-rose-700 border border-rose-200 shadow-xs">
                                ⚠️ {formatIDR(Number(b.balance))}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                ✓ {t('paymentStatus.paid')}
                              </span>
                            )}
                          </Td>
                          <Td className="whitespace-nowrap no-print">
                            <div className="flex items-center gap-2">
                              {b.status === 'confirmed' ? (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={() => handleCheckIn(b)}
                                  disabled={updateStatusMutation.isPending}
                                  className="text-xs font-bold px-3 py-1.5"
                                >
                                  {t('today.checkInAction')}
                                </Button>
                              ) : (
                                <Badge variant="navy" className="text-xs py-1 px-2.5">
                                  {t(`status.${b.status}`)}
                                </Badge>
                              )}

                              {Number(b.balance || 0) > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/bookings/${b.id}?action=pay`)}
                                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs transition-all whitespace-nowrap"
                                  title={t('today.payBalance')}
                                >
                                  <span>💳</span>
                                  <span>{t('today.payBalance')}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/bookings/${b.id}`)}
                                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-stone/40 hover:bg-stone/70 text-ink font-medium border border-line/60 transition-all whitespace-nowrap"
                                >
                                  <span>{t('common.details')}</span>
                                </button>
                              )}
                            </div>
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                  </div>
                  </>
                )}
              </div>
            )}
          </Card>
          </div>

          {/* 2. Departures Today (مغادرة اليوم) - Second Operational Section */}
          <div className={sectionClass('movements')}>
          <Card>
            <div
              className="flex items-center justify-between gap-3 mb-4 cursor-pointer select-none"
              onClick={() => setIsDeparturesOpen(!isDeparturesOpen)}
            >
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-navy flex items-center gap-2">
                  <span>🛫</span>
                  <span>{t('stats.departuresToday')}</span>
                  <span className="text-xs bg-navy text-white px-2 py-0.5 rounded-full font-mono font-bold">
                    {departures.length}
                  </span>
                </h2>
                {!isDeparturesOpen && (
                  <span className="text-xs text-muted font-normal ms-2 hidden sm:inline">
                    ({departures.length > 0 ? `${departures.length} ${t('nav.bookings')}` : t('common.noData')})
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsDeparturesOpen(!isDeparturesOpen);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone/40 hover:bg-stone/60 text-xs font-bold text-navy transition-all border border-line/60"
              >
                <span className="text-[11px]">{isDeparturesOpen ? t('common.collapse') : t('common.expand')}</span>
                <span className="text-xs font-bold">{isDeparturesOpen ? '▲' : '▼'}</span>
              </button>
            </div>

            {isDeparturesOpen && (
              <div className="animate-fadeIn">
                {departures.length === 0 ? (
                  <EmptyState
                    title={t('today.noDepartures')}
                    className="py-8"
                  />
                ) : (
                  <>
                  {viewMode === 'cards' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 no-print">
                      {departures.map((b) => (
                        <TodayBookingCard
                          key={b.id}
                          booking={b}
                          mode="departure"
                          selectedDate={selectedDate}
                          isUpdating={updateStatusMutation.isPending}
                          onOpenBooking={(id) => navigate(`/bookings/${id}`)}
                          onPayBalance={(id) => navigate(`/bookings/${id}?action=pay`)}
                          onCheckOut={handleCheckOut}
                        />
                      ))}
                    </div>
                  )}
                  <div className={viewMode === 'cards' ? 'hidden print:block' : ''}>
                  <Table>
                    <Thead>
                      <Tr>
                        <Th>{t('booking.code')}</Th>
                        <Th>{t('booking.guest')}</Th>
                        <Th>{t('booking.unit')}</Th>
                        <Th>{t('booking.nights')}</Th>
                        <Th>{t('common.status')}</Th>
                        <Th>{t('booking.balanceAmount')}</Th>
                        <Th className="no-print">{t('common.actions')}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {departures.map((b) => (
                        <Tr key={b.id} className="hover:bg-blue-50/30 transition-colors">
                          <Td
                            className="font-mono text-xs font-bold text-navy cursor-pointer whitespace-nowrap"
                            onClick={() => navigate(`/bookings/${b.id}`)}
                          >
                            <span className="inline-block px-2.5 py-1 rounded-md bg-stone/50 hover:bg-navy hover:text-white border border-line/70 transition-all">
                              {b.code}
                            </span>
                          </Td>
                          <Td>
                            <div className="flex flex-col">
                              <span className="font-bold text-ink text-xs">{b.guest_name || '—'}</span>
                              {b.guest_phone && (
                                <span className="text-[10px] text-muted font-mono mt-0.5">
                                  📞 {b.guest_phone}
                                </span>
                              )}
                            </div>
                          </Td>
                          <Td className="whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-navy text-xs">{b.unit_name}</span>
                              {b.unit_id && <HousekeepingBadge unitId={b.unit_id} size="sm" />}
                            </div>
                          </Td>
                          <Td className="text-xs whitespace-nowrap">
                            <span className="inline-block px-2 py-0.5 rounded bg-mist text-muted font-mono text-[11px] font-semibold">
                              {t('booking.nightsCount', { count: b.nights || 1 })}
                            </span>
                          </Td>
                          <Td className="whitespace-nowrap">
                            <StatusBadge status={b.status} />
                          </Td>
                          <Td className="text-xs whitespace-nowrap">
                            {isOtaSource(b.source_code) && Number(b.balance || 0) > 0 ? (
                              <span
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 text-navy border border-blue-200"
                                title={t('booking.otaPayoutNote')}
                              >
                                📱 {t('paymentStatus.otaPrepaid')}
                              </span>
                            ) : Number(b.balance || 0) > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-mono font-bold bg-rose-50 text-rose-700 border border-rose-200 shadow-xs">
                                ⚠️ {formatIDR(Number(b.balance))}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                ✓ {t('paymentStatus.paid')}
                              </span>
                            )}
                          </Td>
                          <Td className="whitespace-nowrap no-print">
                            <div className="flex items-center gap-2">
                              {b.status === 'checked_in' || b.status === 'confirmed' ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => handleCheckOut(b)}
                                  disabled={updateStatusMutation.isPending}
                                  className="text-xs font-bold px-3 py-1.5"
                                >
                                  {t('today.checkOutAction')}
                                </Button>
                              ) : (
                                <Badge variant="default" className="text-xs py-1 px-2.5">
                                  {t(`status.${b.status}`)}
                                </Badge>
                              )}

                              {Number(b.balance || 0) > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/bookings/${b.id}?action=pay`)}
                                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs transition-all whitespace-nowrap"
                                  title={t('today.payBalance')}
                                >
                                  <span>💳</span>
                                  <span>{t('today.payBalance')}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/bookings/${b.id}`)}
                                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-stone/40 hover:bg-stone/70 text-ink font-medium border border-line/60 transition-all whitespace-nowrap"
                                >
                                  <span>{t('common.details')}</span>
                                </button>
                              )}
                            </div>
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                  </div>
                  </>
                )}
              </div>
            )}
          </Card>
          </div>

          {/* 3. Occupied Units Today (الفلل والغرف الممتلئة فقط) - Third Operational Section */}
          <div className={sectionClass('occupied')}>
          <Card className="border-gold/40 shadow-sm">
            <div
              className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-4 cursor-pointer select-none"
              onClick={() => setIsOccupiedOpen(!isOccupiedOpen)}
            >
              <div>
                <h2 className="text-base font-black text-navy flex items-center gap-2">
                  <span>🏛️</span>
                  <span>{t('today.occupiedUnitsTitle')}</span>
                  <span className="text-xs bg-navy text-white px-2.5 py-0.5 rounded-full font-mono font-bold">
                    {inHouse.length}
                  </span>
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  {t('today.occupiedUnitsSubtitle')}
                </p>
              </div>

              {/* Sub-Filters, Search, and Toggle Arrow */}
              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto no-print" onClick={(e) => e.stopPropagation()}>
                {isOccupiedOpen && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="flex items-center gap-1 bg-stone/40 p-1 rounded-lg border border-line text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setOccupiedFilter('all')}
                        className={`px-2.5 py-1 rounded-md transition-all ${
                          occupiedFilter === 'all'
                            ? 'bg-navy text-white shadow-xs'
                            : 'text-muted hover:text-navy'
                        }`}
                      >
                        {t('today.filterAllOccupied', { count: inHouse.length })}
                      </button>
                      <button
                        type="button"
                        onClick={() => setOccupiedFilter('villas')}
                        className={`px-2.5 py-1 rounded-md transition-all ${
                          occupiedFilter === 'villas'
                            ? 'bg-navy text-white shadow-xs'
                            : 'text-muted hover:text-navy'
                        }`}
                      >
                        {t('today.filterVillasOnly', { count: occupiedVillasCount })}
                      </button>
                      <button
                        type="button"
                        onClick={() => setOccupiedFilter('rooms')}
                        className={`px-2.5 py-1 rounded-md transition-all ${
                          occupiedFilter === 'rooms'
                            ? 'bg-navy text-white shadow-xs'
                            : 'text-muted hover:text-navy'
                        }`}
                      >
                        {t('today.filterRoomsOnly', { count: occupiedRoomsOnlyCount })}
                      </button>
                    </div>

                    <div className="w-full sm:w-44 no-print">
                      <Input
                        type="text"
                        placeholder={t('common.search')}
                        value={occupiedSearch}
                        onChange={(e) => setOccupiedSearch(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setIsOccupiedOpen(!isOccupiedOpen)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone/40 hover:bg-stone/60 text-xs font-bold text-navy transition-all border border-line/60 ms-auto sm:ms-0"
                >
                  <span className="text-[11px]">{isOccupiedOpen ? t('common.collapse') : t('common.expand')}</span>
                  <span className="text-xs font-bold">{isOccupiedOpen ? '▲' : '▼'}</span>
                </button>
              </div>
            </div>

            {isOccupiedOpen && (
              <div className="animate-fadeIn">
                {occupiedUnits.length === 0 ? (
                  <EmptyState title={t('today.noOccupiedUnits')} className="py-8" />
                ) : (
                  <>
                  {viewMode === 'cards' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 no-print">
                      {occupiedUnits.map((b) => (
                        <TodayBookingCard
                          key={b.id}
                          booking={b}
                          mode="occupied"
                          selectedDate={selectedDate}
                          isUpdating={updateStatusMutation.isPending}
                          onOpenBooking={(id) => navigate(`/bookings/${id}`)}
                          onPayBalance={(id) => navigate(`/bookings/${id}?action=pay`)}
                          onCheckIn={handleCheckIn}
                          onCheckOut={handleCheckOut}
                        />
                      ))}
                    </div>
                  )}
                  <div className={viewMode === 'cards' ? 'hidden print:block' : ''}>
                  <Table className="print-table-dense">
                    <Thead>
                      <Tr>
                        <Th>{t('booking.unit')}</Th>
                        <Th>{t('booking.guest')}</Th>
                        <Th>{t('booking.code')}</Th>
                        <Th>{t('booking.checkIn')}</Th>
                        <Th>{t('booking.checkOut')}</Th>
                        <Th>{t('booking.totalAmount')}</Th>
                        <Th>{t('booking.balanceAmount')}</Th>
                        <Th>{t('common.status')}</Th>
                        <Th className="no-print">{t('common.actions')}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {occupiedUnits.map((b) => {
                        const isVilla = b.unit_kind === 'villa';
                        const isChildRoom = b.unit_kind === 'room' && (b.unit_name || '').includes(' - ');

                        return (
                          <Tr key={b.id} className="hover:bg-mist/80 transition-colors">
                            <Td className="whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-navy text-xs">
                                  {b.unit_name}
                                </span>
                                <Badge
                                  variant={isVilla ? 'gold' : isChildRoom ? 'info' : 'navy'}
                                  className="text-[10px]"
                                >
                                  {isVilla
                                    ? t('today.wholeVillaBadge')
                                    : isChildRoom
                                    ? t('today.roomInVillaBadge')
                                    : t('today.independentRoomBadge')}
                                </Badge>
                              </div>
                            </Td>
                            <Td>
                              <div className="font-semibold text-ink text-xs">
                                {b.guest_name || '—'}
                              </div>
                              {b.guest_phone && (
                                <div className="text-[10px] text-muted font-mono">
                                  📞 {b.guest_phone}
                                </div>
                              )}
                            </Td>
                            <Td
                              className="font-mono text-xs font-bold text-navy cursor-pointer hover:underline print-nowrap"
                              onClick={() => navigate(`/bookings/${b.id}`)}
                            >
                              {b.code}
                            </Td>
                            <Td className="text-xs text-muted font-mono whitespace-nowrap">
                              {b.check_in ? (
                                <div className="flex flex-col">
                                  <span>{formatDateHuman(b.check_in, lang)}</span>
                                  {formatLeadTime(b.check_in, selectedDate, lang) && (
                                    <span className="text-[10px] text-blue-700 font-semibold mt-0.5">
                                      ⏳ {formatLeadTime(b.check_in, selectedDate, lang)}
                                    </span>
                                  )}
                                </div>
                              ) : '—'}
                            </Td>
                            <Td className="text-xs text-muted font-mono whitespace-nowrap">
                              {b.check_out ? formatDateHuman(b.check_out, lang) : '—'}
                              <span className="ms-1 text-[10px] text-ink font-sans font-semibold">
                                ({t('booking.nightsCount', { count: b.nights ?? 1 })})
                              </span>
                            </Td>
                            <Td className="text-xs font-mono font-bold text-navy whitespace-nowrap print-nowrap">
                              {formatIDR(Number(b.total_amount || 0))}
                            </Td>
                            <Td className="whitespace-nowrap">
                              {b.status === 'cancelled' ? (
                                <span className="text-muted text-xs">—</span>
                              ) : isOtaSource(b.source_code) && Number(b.balance || 0) > 0 ? (
                                <Badge variant="navy" className="text-[10px] whitespace-nowrap font-medium" title={t('booking.otaPayoutNote')}>
                                  📱 {t('booking.otaPrepaidBadge')}
                                </Badge>
                              ) : Number(b.balance || 0) > 0 ? (
                                <Badge variant="danger" className="text-[10px] font-mono">
                                  ⚠️ {formatIDR(Number(b.balance))}
                                </Badge>
                              ) : (
                                <Badge variant="success" className="text-[10px]">
                                  ✓ {t('calendar.paidBadge')}
                                </Badge>
                              )}
                            </Td>
                            <Td>
                              <StatusBadge status={b.status} />
                            </Td>
                            <Td className="whitespace-nowrap no-print">
                              <div className="flex items-center gap-1.5">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => navigate(`/bookings/${b.id}`)}
                                  className="text-xs"
                                >
                                  {t('common.details')}
                                </Button>
                                {b.status === 'confirmed' ? (
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => handleCheckIn(b)}
                                    disabled={updateStatusMutation.isPending}
                                    className="text-xs"
                                  >
                                    {t('today.checkInAction')}
                                  </Button>
                                ) : (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => handleCheckOut(b)}
                                    disabled={updateStatusMutation.isPending}
                                    className="text-xs"
                                  >
                                    {t('today.checkOutAction')}
                                  </Button>
                                )}
                              </div>
                            </Td>
                          </Tr>
                        );
                      })}
                    </Tbody>
                  </Table>
                  </div>
                  </>
                )}
              </div>
            )}
          </Card>
          </div>

          {/* 4. Unpaid Bookings (مبالغ الحجوزات غير المسددة) - Fourth Operational Section */}
          <div className={sectionClass('unpaid')}>
          <Card>
            <div
              className="flex items-center justify-between gap-3 mb-4 cursor-pointer select-none"
              onClick={() => setIsUnpaidOpen(!isUnpaidOpen)}
            >
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-navy flex items-center gap-2">
                  <span>⚠️</span>
                  <span>{t('today.unpaidList')}</span>
                  <span className="text-xs bg-warning text-warning-text px-2 py-0.5 rounded-full font-mono font-bold">
                    {unpaidBookings.length}
                  </span>
                </h2>
                <span className="text-xs font-mono font-bold text-danger ms-2">
                  ({formatIDR(totalOutstanding)})
                </span>
                {!isUnpaidOpen && (
                  <span className="text-xs text-muted font-normal ms-2 hidden sm:inline">
                    ({unpaidBookings.length > 0 ? `${unpaidBookings.length} ${t('nav.bookings')}` : t('common.noData')})
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsUnpaidOpen(!isUnpaidOpen);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone/40 hover:bg-stone/60 text-xs font-bold text-navy transition-all border border-line/60"
              >
                <span className="text-[11px]">{isUnpaidOpen ? t('common.collapse') : t('common.expand')}</span>
                <span className="text-xs font-bold">{isUnpaidOpen ? '▲' : '▼'}</span>
              </button>
            </div>

            {isUnpaidOpen && (
              <div className="animate-fadeIn">
                {unpaidBookings.length === 0 ? (
                  <EmptyState
                    title={t('today.noUnpaid')}
                    className="py-8"
                  />
                ) : (
                  <>
                  {viewMode === 'cards' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 no-print">
                      {unpaidBookings.map((b) => (
                        <TodayBookingCard
                          key={b.id}
                          booking={b}
                          mode="unpaid"
                          selectedDate={selectedDate}
                          isUpdating={updateStatusMutation.isPending}
                          onOpenBooking={(id) => navigate(`/bookings/${id}`)}
                          onPayBalance={(id) => navigate(`/bookings/${id}?action=pay`)}
                        />
                      ))}
                    </div>
                  )}
                  <div className={viewMode === 'cards' ? 'hidden print:block' : ''}>
                  <Table>
                    <Thead>
                      <Tr>
                        <Th>{t('booking.code')}</Th>
                        <Th>{t('booking.guest')}</Th>
                        <Th>{t('booking.unit')}</Th>
                        <Th>{t('booking.checkIn')}</Th>
                        <Th>{t('booking.totalAmount')}</Th>
                        <Th>{t('booking.balanceAmount')}</Th>
                        <Th>{t('common.status')}</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {unpaidBookings.map((b) => (
                        <Tr key={b.id} className="hover:bg-mist/80">
                          <Td
                            className="font-mono text-xs font-bold text-navy cursor-pointer"
                            onClick={() => navigate(`/bookings/${b.id}`)}
                          >
                            {b.code}
                          </Td>
                          <Td className="font-semibold text-ink">
                            {b.guest_name || '—'}
                          </Td>
                          <Td className="text-xs font-medium">{b.unit_name}</Td>
                          <Td className="text-xs text-muted whitespace-nowrap">
                            {b.check_in ? (
                              <div className="flex flex-col">
                                <span>{formatDateHuman(b.check_in, lang)}</span>
                                {formatLeadTime(b.check_in, selectedDate, lang) && (
                                  <span className="text-[10px] text-blue-700 font-semibold mt-0.5">
                                    ⏳ {formatLeadTime(b.check_in, selectedDate, lang)}
                                  </span>
                                )}
                              </div>
                            ) : '—'}
                          </Td>
                          <Td className="text-xs font-mono font-bold text-navy">
                            {formatIDR(Number(b.total_amount || 0))}
                          </Td>
                          <Td className="text-xs font-mono font-bold whitespace-nowrap">
                            {isOtaSource(b.source_code) ? (
                              <span className="text-navy" title={t('booking.otaPayoutNote')}>
                                📱 {formatIDR(Number(b.balance || 0))}
                                <span className="block text-[10px] text-muted font-sans font-normal">
                                  {t('booking.otaPayoutExpected')}
                                </span>
                              </span>
                            ) : (
                              <span className="text-danger">{formatIDR(Number(b.balance || 0))}</span>
                            )}
                          </Td>
                          <Td>
                            <PaymentStatusBadge status={b.payment_status || 'unpaid'} sourceCode={b.source_code} />
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                  </div>
                  </>
                )}
              </div>
            )}
          </Card>
          </div>

          {/* 5. Manager Section: Payments Received Today */}
          {isManager && (
            <div className={sectionClass('payments')}>
            <Card className="border-emerald-200/60 shadow-sm">
              <div
                className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4 select-none"
              >
                <div
                  className="flex items-center gap-2 flex-wrap cursor-pointer"
                  onClick={() => setIsTodayPaymentsOpen(!isTodayPaymentsOpen)}
                >
                  <h2 className="text-base font-bold text-navy flex items-center gap-2">
                    <span>💰</span>
                    <span>{t('stats.receivedToday')}</span>
                    <span className="text-xs bg-success text-white px-2.5 py-0.5 rounded-full font-mono font-bold">
                      {paymentMethodFilter === 'all'
                        ? todayPayments.length
                        : `${filteredPayments.length} / ${todayPayments.length}`}
                    </span>
                  </h2>
                  <span className="text-sm font-mono font-black text-success ms-2">
                    ({formatIDR(filteredTotal)})
                  </span>
                  <span className="text-[11px] text-muted font-normal ms-2 hidden lg:inline">
                    • {t('payment.collectionOnCheckInNote')}
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap no-print">
                  {/* Quick Day Selector for collections date */}
                  <div className="flex items-center gap-1 bg-stone/40 border border-line/60 rounded-lg p-1">
                    <button
                      type="button"
                      title={t('payment.selectDay')}
                      onClick={() => setSelectedDate((d) => addDaysISO(d, -1))}
                      className="px-2 py-1 rounded text-xs font-bold text-navy hover:bg-stone/80 transition-colors"
                    >
                      ◀
                    </button>
                    <DateInput
                      unstyled
                      value={selectedDate}
                      onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                      className="w-[7.75rem] text-xs font-mono font-semibold text-navy p-0.5"
                      title={t('payment.selectDay')}
                    />
                    <button
                      type="button"
                      title={t('payment.selectDay')}
                      onClick={() => setSelectedDate((d) => addDaysISO(d, 1))}
                      className="px-2 py-1 rounded text-xs font-bold text-navy hover:bg-stone/80 transition-colors"
                    >
                      ▶
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsTodayPaymentsOpen(!isTodayPaymentsOpen)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone/40 hover:bg-stone/60 text-xs font-bold text-navy transition-all border border-line/60"
                  >
                    <span className="text-[11px]">{isTodayPaymentsOpen ? t('common.collapse') : t('common.expand')}</span>
                    <span className="text-xs font-bold">{isTodayPaymentsOpen ? '▲' : '▼'}</span>
                  </button>
                </div>
              </div>

              {isTodayPaymentsOpen && (
                <div className="animate-fadeIn space-y-4">
                  {/* Payment Method Filter Pills */}
                  <div className="flex items-center gap-2 flex-wrap pb-2 border-b border-line/50 no-print">
                    <button
                      type="button"
                      onClick={() => setPaymentMethodFilter('all')}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        paymentMethodFilter === 'all'
                          ? 'bg-navy text-white shadow-sm'
                          : 'bg-stone/40 hover:bg-stone/60 text-muted hover:text-ink'
                      }`}
                    >
                      <span>{t('payment.filterAll')}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
                          paymentMethodFilter === 'all' ? 'bg-white/20 text-white' : 'bg-stone text-muted'
                        }`}
                      >
                        {todayPayments.length}
                      </span>
                      <span className="text-[11px] font-mono font-semibold ms-1">
                        ({formatIDR(totalReceived)})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPaymentMethodFilter('cash')}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        paymentMethodFilter === 'cash'
                          ? 'bg-success text-white shadow-sm'
                          : 'bg-stone/40 hover:bg-stone/60 text-muted hover:text-ink'
                      }`}
                    >
                      <span>💵 {t('payment.filterCash')}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
                          paymentMethodFilter === 'cash' ? 'bg-white/20 text-white' : 'bg-stone text-muted'
                        }`}
                      >
                        {cashPayments.length}
                      </span>
                      <span className="text-[11px] font-mono font-semibold ms-1">
                        ({formatIDR(cashTotal)})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPaymentMethodFilter('transfer')}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        paymentMethodFilter === 'transfer'
                          ? 'bg-info text-white shadow-sm'
                          : 'bg-stone/40 hover:bg-stone/60 text-muted hover:text-ink'
                      }`}
                    >
                      <span>🏦 {t('payment.filterTransfer')}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
                          paymentMethodFilter === 'transfer' ? 'bg-white/20 text-white' : 'bg-stone text-muted'
                        }`}
                      >
                        {transferPayments.length}
                      </span>
                      <span className="text-[11px] font-mono font-semibold ms-1">
                        ({formatIDR(transferTotal)})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPaymentMethodFilter('app')}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        paymentMethodFilter === 'app'
                          ? 'bg-navy text-white shadow-sm'
                          : 'bg-stone/40 hover:bg-stone/60 text-muted hover:text-ink'
                      }`}
                    >
                      <span>📱 {t('payment.filterApp')}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
                          paymentMethodFilter === 'app' ? 'bg-white/20 text-white' : 'bg-stone text-muted'
                        }`}
                      >
                        {appPayments.length}
                      </span>
                      <span className="text-[11px] font-mono font-semibold ms-1">
                        ({formatIDR(appTotal)})
                      </span>
                    </button>
                  </div>

                  {todayPayments.length === 0 ? (
                    <EmptyState
                      title={t('common.noData')}
                      description={t('payment.noPaymentsForFilter')}
                      className="py-8"
                    />
                  ) : filteredPayments.length === 0 ? (
                    <EmptyState
                      title={t('payment.noPaymentsForFilter')}
                      className="py-8"
                    />
                  ) : (
                    <>
                    {viewMode === 'cards' && (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 no-print">
                        {filteredPayments.map((p) => (
                          <TodayPaymentCard
                            key={p.id}
                            payment={p}
                            onOpenBooking={(id) => navigate(`/bookings/${id}`)}
                          />
                        ))}
                      </div>
                    )}
                    <div className={viewMode === 'cards' ? 'hidden print:block' : ''}>
                    <Table className="print-table-dense">
                      <Thead>
                        <Tr>
                          <Th>{t('booking.code')}</Th>
                          <Th>{t('booking.guest')}</Th>
                          <Th>{t('booking.unit')}</Th>
                          <Th>{t('booking.method')}</Th>
                          <Th>{t('booking.reference')}</Th>
                          <Th>{t('payment.paidOn')}</Th>
                          <Th>{t('payment.amount')}</Th>
                          <Th className="no-print">{t('common.actions')}</Th>
                        </Tr>
                      </Thead>
                      <Tbody>
                        {filteredPayments.map((p) => {
                          const numAmount = Number(p.amount);
                          const isRefund = numAmount < 0;
                          const b = p.booking;
                          const guestName = b?.guest?.full_name || '—';
                          const unitName = b?.unit?.name || '—';
                          const isVilla = b?.unit?.kind === 'villa';

                          const displayRef =
                            p.reference?.trim() ||
                            (p.method === 'app'
                              ? b?.ota_reference || (b?.code ? `APP-${b.code}` : '—')
                              : p.method === 'transfer'
                              ? '—'
                              : p.method === 'cash'
                              ? (b?.code ? `CSH-${b.code}` : '—')
                              : b?.ota_reference || (b?.code ? `REF-${b.code}` : '—'));

                          return (
                            <Tr key={p.id} className="hover:bg-mist/80 transition-colors">
                              <Td
                                className="font-mono text-xs font-bold text-navy cursor-pointer hover:underline whitespace-nowrap"
                                onClick={() => b?.id && navigate(`/bookings/${b.id}`)}
                              >
                                {b?.code || '—'}
                              </Td>
                              <Td>
                                <div className="font-semibold text-ink text-xs">
                                  {guestName}
                                </div>
                                {b?.guest?.phone && (
                                  <div className="text-[10px] text-muted font-mono">
                                    📞 {b.guest.phone}
                                  </div>
                                )}
                              </Td>
                              <Td className="whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-navy text-xs">
                                    {unitName}
                                  </span>
                                  {b?.unit?.kind && (
                                    <Badge
                                      variant={isVilla ? 'gold' : 'navy'}
                                      className="text-[10px]"
                                    >
                                      {isVilla
                                        ? t('today.wholeVillaBadge')
                                        : t('today.independentRoomBadge')}
                                    </Badge>
                                  )}
                                </div>
                              </Td>
                              <Td>
                                <Badge
                                  variant={
                                    p.method === 'cash'
                                      ? 'success'
                                      : p.method === 'transfer'
                                      ? 'info'
                                      : p.method === 'app'
                                      ? 'navy'
                                      : 'default'
                                  }
                                  className="text-[10px] font-semibold"
                                >
                                  {p.method === 'cash'
                                    ? '💵 ' + t('paymentMethod.cash')
                                    : p.method === 'transfer'
                                    ? '🏦 ' + t('paymentMethod.transfer')
                                    : p.method === 'app'
                                    ? '📱 ' + t('paymentMethod.app')
                                    : t('paymentMethod.other')}
                                </Badge>
                              </Td>
                              <Td className="font-mono text-xs">
                                <span className="font-bold text-ink block">{displayRef}</span>
                                {p.notes && (
                                  <span className="text-[10px] text-muted font-sans block truncate max-w-[140px]" title={p.notes}>
                                    {p.notes}
                                  </span>
                                )}
                              </Td>
                              <Td className="text-xs text-muted font-mono whitespace-nowrap">
                                {formatDateHuman(p.paid_on, lang)}
                              </Td>
                              <Td className="font-mono text-xs font-bold whitespace-nowrap">
                                {isRefund ? (
                                  <span className="text-danger">
                                    - {formatIDR(Math.abs(numAmount))}
                                  </span>
                                ) : (
                                  <span className="text-success">
                                    + {formatIDR(numAmount)}
                                  </span>
                                )}
                              </Td>
                              <Td className="whitespace-nowrap no-print">
                                {b?.id ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => navigate(`/bookings/${b.id}`)}
                                    className="text-xs"
                                  >
                                    {t('common.details')}
                                  </Button>
                                ) : (
                                  <span className="text-muted text-xs">—</span>
                                )}
                              </Td>
                            </Tr>
                          );
                        })}
                      </Tbody>
                    </Table>
                    </div>
                    </>
                  )}
                </div>
              )}
            </Card>
            </div>
          )}
        </div>
      )}

      {/* Confirmation Dialog for Check-out with Balance */}
      <ConfirmDialog
        isOpen={Boolean(checkoutTarget)}
        title={t('today.checkoutConfirmTitle')}
        message={t('today.balanceWarning', {
          balance: checkoutTarget ? formatIDR(Number(checkoutTarget.balance || 0)) : '0',
        })}
        confirmLabel={t('today.checkOutAction')}
        variant="danger"
        onConfirm={confirmCheckoutWithBalance}
        onClose={() => setCheckoutTarget(null)}
      />

      {/* Confirmation Dialog for Bulk Close Expired Fully-Paid Bookings */}
      <ConfirmDialog
        isOpen={confirmCloseExpiredOpen}
        title={t('today.closeExpiredPaidConfirmTitle')}
        message={t('today.closeExpiredPaidConfirmMsg', { count: closableExpiredPaid.length })}
        confirmLabel={t('today.closeExpiredPaidBtn', { count: closableExpiredPaid.length })}
        variant="primary"
        loading={closeExpiredMutation.isPending}
        onConfirm={handleCloseExpiredPaidConfirm}
        onClose={() => setConfirmCloseExpiredOpen(false)}
      />
    </div>
  );
};
