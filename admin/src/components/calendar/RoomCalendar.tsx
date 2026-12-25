import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useI18n } from '../../i18n/I18nProvider';
import { useUnits, type Unit } from '../../api/units';
import { useBookingSources, useUpdateBooking } from '../../api/bookings';
import { useCalendar, type CalendarOccupancyItem, type CalendarBookingDetails } from '../../api/calendar';
import type { CalendarUnitFilter } from './CalendarToolbar';
import type { CalendarKpiFilter } from '../../pages/CalendarPage';
import {
  todayISO,
  eachNight,
  addDaysISO,
  nightsBetween,
  parseDateRange,
  formatDateHuman,
} from '../../lib/dates';
import { formatIDR } from '../../lib/money';
import { friendlyError } from '../../lib/errors';
import { broadcastDataChange } from '../../lib/broadcast';
import {
  getUnitHousekeeping,
  setUnitHousekeepingStatus,
  cycleHousekeepingStatus,
} from '../../lib/housekeeping';
import { buildBookingWhatsappMessage, buildWhatsappUrl } from '../../lib/whatsapp';
import { getCalendarLayout } from '../../lib/calendarLayout';
import { canHover, useViewportWidth } from '../../lib/useViewportWidth';
import {
  isBookingDraggable,
  isBookingResizable,
  resolveCalendarDropProposal,
  type CalendarDropConflict,
  type CalendarProposedAction,
} from '../../lib/calendarDragEngine';
import { useCalendarDrag } from './useCalendarDrag';
import { CalendarActionConfirmModal } from './CalendarActionConfirmModal';
import { Spinner } from '../ui/Spinner';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { useToast } from '../ui/Toast';

export interface RoomCalendarProps {
  startDate: string;
  daysCount: 7 | 14 | 30;
  unitFilter?: CalendarUnitFilter;
  unitSearch?: string;
  collapsedVillas?: boolean;
  maxHeightClass?: string;
  kpiFilter?: CalendarKpiFilter;
  kpiUnitIds?: Set<number> | null;
  onClearKpiFilter?: () => void;
  scrollTodaySignal?: number;
}

export const RoomCalendar: React.FC<RoomCalendarProps> = ({
  startDate,
  daysCount,
  unitFilter = 'all',
  unitSearch = '',
  collapsedVillas = false,
  maxHeightClass,
  kpiFilter = 'all',
  kpiUnitIds = null,
  onClearKpiFilter,
  scrollTodaySignal = 0,
}) => {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const endDate = addDaysISO(startDate, daysCount);
  const dates = eachNight(startDate, endDate);
  const today = todayISO();

  const viewportWidth = useViewportWidth();
  const layout = getCalendarLayout(viewportWidth, daysCount);
  const isPhone = layout.density === 'phone';
  const hoverCapable = canHover();
  const isRtl = lang === 'ar';
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Local state for toggling specific villa collapse
  const [toggledVillaIds, setToggledVillaIds] = useState<Set<number>>(new Set());

  // Quick Action Modal state
  const [selectedBooking, setSelectedBooking] = useState<CalendarBookingDetails | null>(null);
  const [selectedUnit, setSelectedUnit] = useState<Unit | null>(null);
  const [isQuickModalOpen, setIsQuickModalOpen] = useState(false);

  // Calendar Action Confirm Modal state (drag/drop, resize, or tap-to-move)
  const [proposedAction, setProposedAction] = useState<CalendarProposedAction | null>(null);
  const [isActionModalOpen, setIsActionModalOpen] = useState(false);

  // Phone/Tablet friendly Tap-to-Move target picker state
  const [pickTarget, setPickTarget] = useState<{
    booking: CalendarBookingDetails;
    sourceUnit: Unit;
  } | null>(null);

  // Empty-cell quick booking confirmation state (prevents accidental touch navigation)
  const [pendingEmptyCell, setPendingEmptyCell] = useState<{
    unit: Unit;
    day: string;
    nights: number;
  } | null>(null);

  // Maintenance / Block bar details modal state (touch-friendly)
  const [selectedBlock, setSelectedBlock] = useState<{
    reason: string;
    unitName: string;
    start: string;
    end: string;
  } | null>(null);

  // Track vertical scroll metrics for smart Quick-Jump pill visibility
  const [scrollMetrics, setScrollMetrics] = useState({
    hasOverflow: false,
    canScrollUp: false,
    canScrollDown: false,
  });

  // Trigger re-render when local housekeeping statuses change
  const [, setHkTick] = useState(0);
  useEffect(() => {
    const onHkUpdate = () => setHkTick((n) => n + 1);
    window.addEventListener('almagd-housekeeping-updated', onHkUpdate);
    return () => window.removeEventListener('almagd-housekeeping-updated', onHkUpdate);
  }, []);

  // Floating Hover Card state
  const [hoveredData, setHoveredData] = useState<{
    item: CalendarOccupancyItem;
    unitName: string;
    x: number;
    y: number;
  } | null>(null);

  const { data: units = [], isLoading: loadingUnits } = useUnits();
  const { data: occupancy = [], isLoading: loadingOccupancy } = useCalendar(startDate, endDate);
  // Dedicated occupancy slice for TODAY so unit status dots stay accurate on any navigated month
  const { data: todayOccupancy = [] } = useCalendar(today, addDaysISO(today, 1));
  const { data: sources = [] } = useBookingSources();
  const updateBookingMutation = useUpdateBooking();

  // Always map a booking back to its real owner unit (prevents child-room clicks from downgrading a whole villa)
  const resolveOwnerUnit = useCallback(
    (booking: CalendarBookingDetails, fallbackUnit: Unit): Unit => {
      return units.find((u) => u.id === booking.unit_id) || fallbackUnit;
    },
    [units]
  );

  // Precompute child room counts per villa once
  const childCountByVilla = useMemo(() => {
    const map = new Map<number, number>();
    for (const u of units) {
      if (u.kind === 'room' && u.parent_id) {
        map.set(u.parent_id, (map.get(u.parent_id) || 0) + 1);
      }
    }
    return map;
  }, [units]);

  // Cancel tap-to-move pick mode on Escape
  useEffect(() => {
    if (!pickTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickTarget]);

  const updateScrollMetrics = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const hasOverflow = el.scrollHeight > el.clientHeight + 40;
    const canScrollUp = el.scrollTop > 40;
    const canScrollDown = el.scrollTop + el.clientHeight < el.scrollHeight - 40;
    setScrollMetrics((prev) =>
      prev.hasOverflow === hasOverflow &&
      prev.canScrollUp === canScrollUp &&
      prev.canScrollDown === canScrollDown
        ? prev
        : { hasOverflow, canScrollUp, canScrollDown }
    );
  }, []);

  // Scroll horizontally to Today whenever parent triggers scrollTodaySignal
  useEffect(() => {
    if (!scrollTodaySignal) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    const todayTh = container.querySelector('th[data-is-today="true"]') as HTMLElement | null;
    if (todayTh) {
      todayTh.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    } else {
      container.scrollTo({ left: 0, behavior: 'smooth' });
    }
  }, [scrollTodaySignal]);

  const handleOpenProposal = useCallback((proposal: CalendarProposedAction) => {
    setHoveredData(null);
    setProposedAction(proposal);
    setIsActionModalOpen(true);
  }, []);

  const { dragState, startPointerGesture, shouldSuppressClick } = useCalendarDrag({
    scrollContainerRef,
    allUnits: units,
    occupancy,
    dayColWidth: layout.dayColWidth,
    isRtl,
    onDropProposal: handleOpenProposal,
    onDragStart: () => {
      setHoveredData(null);
      setPickTarget(null);
    },
  });

  const formatConflictText = (conflict: CalendarDropConflict | null): string => {
    if (!conflict) return t('calendar.dropValidBadge');
    if (conflict.reason === 'unit_inactive') return t('calendar.conflictUnitInactive');
    if (conflict.reason === 'overlap_booking') {
      return t('calendar.conflictOverlapBooking', {
        code: conflict.conflictCode || '—',
        guest: conflict.conflictGuest || t('calendar.guestFallback'),
      });
    }
    if (conflict.reason === 'overlap_block') {
      return t('calendar.conflictOverlapBlock', {
        reason: conflict.conflictReason || t('unitStatus.blocked'),
      });
    }
    return t('calendar.conflictGeneric');
  };

  const getActionBadgeLabel = (actionType: CalendarProposedAction['actionType']): string => {
    switch (actionType) {
      case 'REASSIGN_UNIT':
        return `🔄 ${t('calendar.actionReassignUnit')}`;
      case 'MOVE_STAY':
        return `🚪 ${t('calendar.actionMoveStay')}`;
      case 'MODIFY_DATES':
        return `📅 ${t('calendar.actionModifyDates')}`;
      case 'MODIFY_AND_ASSIGN':
        return `🗓️ ${t('calendar.actionModifyAndAssign')}`;
      case 'EXTEND_STAY':
        return `⏱️ ${t('calendar.actionExtendStay')}`;
      default:
        return '';
    }
  };

  const handlePickTargetCell = (targetUnit: Unit, targetDay: string) => {
    if (!pickTarget) return;
    const { booking, sourceUnit } = pickTarget;
    const deltaDays =
      booking.status === 'checked_in'
        ? 0
        : nightsBetween(booking.check_in, targetDay);
    const proposal = resolveCalendarDropProposal({
      mode: 'move',
      booking,
      sourceUnit,
      targetUnit,
      deltaDays,
      allUnits: units,
      occupancy,
    });

    if (proposal.actionType === 'NONE') {
      showToast('info', t('calendar.noChangesError'));
      return;
    }

    setPickTarget(null);
    handleOpenProposal(proposal);
  };

  const handleQuickExtendClick = () => {
    if (!selectedBooking || !selectedUnit) return;
    const proposal = resolveCalendarDropProposal({
      mode: 'resize-end',
      booking: selectedBooking,
      sourceUnit: selectedUnit,
      targetUnit: selectedUnit,
      deltaDays: 1,
      allUnits: units,
      occupancy,
    });
    setIsQuickModalOpen(false);
    handleOpenProposal(proposal);
  };

  const handleQuickMoveModeClick = () => {
    if (!selectedBooking || !selectedUnit) return;
    setIsQuickModalOpen(false);
    setPickTarget({
      booking: selectedBooking,
      sourceUnit: selectedUnit,
    });
  };

  const sourceColorMap = new Map<string, string>();
  const sourceLabelMap = new Map<string, string>();
  for (const s of sources) {
    sourceColorMap.set(s.code, s.color);
    sourceLabelMap.set(s.code, s.label);
  }

  // Map occupancy by room_id: room_id -> CalendarOccupancyItem[]
  const occupancyByRoom = new Map<number, CalendarOccupancyItem[]>();
  // Map occupancy by villa_id: villa_id -> CalendarOccupancyItem[]
  const occupancyByVilla = new Map<number, CalendarOccupancyItem[]>();

  for (const item of occupancy) {
    const list = occupancyByRoom.get(item.room_id) || [];
    list.push(item);
    occupancyByRoom.set(item.room_id, list);

    if (item.bookings && item.bookings.unit_id) {
      const villaId = item.bookings.unit_id;
      const vList = occupancyByVilla.get(villaId) || [];
      if (!vList.some((existing) => existing.booking_id === item.booking_id)) {
        vList.push(item);
        occupancyByVilla.set(villaId, vList);
      }
    } else if (item.unit_blocks && item.unit_blocks.unit_id) {
      const villaId = item.unit_blocks.unit_id;
      const vList = occupancyByVilla.get(villaId) || [];
      if (!vList.some((existing) => existing.block_id === item.block_id)) {
        vList.push(item);
        occupancyByVilla.set(villaId, vList);
      }
    }
  }

  // Map today's occupancy accurately regardless of navigated date range
  const todayOccByRoom = new Map<number, CalendarOccupancyItem[]>();
  const todayOccByVilla = new Map<number, CalendarOccupancyItem[]>();
  for (const item of todayOccupancy) {
    const rList = todayOccByRoom.get(item.room_id) || [];
    rList.push(item);
    todayOccByRoom.set(item.room_id, rList);

    if (item.bookings?.unit_id) {
      const vList = todayOccByVilla.get(item.bookings.unit_id) || [];
      if (!vList.some((e) => e.booking_id === item.booking_id)) {
        vList.push(item);
        todayOccByVilla.set(item.bookings.unit_id, vList);
      }
    } else if (item.unit_blocks?.unit_id) {
      const vList = todayOccByVilla.get(item.unit_blocks.unit_id) || [];
      if (!vList.some((e) => e.block_id === item.block_id)) {
        vList.push(item);
        todayOccByVilla.set(item.unit_blocks.unit_id, vList);
      }
    }
  }

  // Filter units
  const filteredUnits = units.filter((unit) => {
    if (unitFilter === 'villas' && unit.kind !== 'villa') return false;
    if (unitFilter === 'independent') {
      if (unit.kind !== 'room' || unit.parent_id !== null) return false;
    }

    // 1-tap KPI filter
    if (kpiFilter !== 'all' && kpiUnitIds && !kpiUnitIds.has(unit.id)) {
      return false;
    }

    // Check if parent villa is collapsed (skip collapsing when a KPI filter isolates specific child rooms)
    if (kpiFilter === 'all' && unit.kind === 'room' && unit.parent_id) {
      const isParentVillaCollapsed = collapsedVillas
        ? !toggledVillaIds.has(unit.parent_id)
        : toggledVillaIds.has(unit.parent_id);
      if (isParentVillaCollapsed) return false;
    }

    if (unitSearch && unitSearch.trim()) {
      const q = unitSearch.toLowerCase().trim();
      const matchesSelf = unit.name.toLowerCase().includes(q);
      let matchesParent = false;
      if (unit.parent_id) {
        const parent = units.find((u) => u.id === unit.parent_id);
        if (parent && parent.name.toLowerCase().includes(q)) matchesParent = true;
      }
      let matchesChild = false;
      if (unit.kind === 'villa') {
        const children = units.filter((u) => u.parent_id === unit.id);
        if (children.some((c) => c.name.toLowerCase().includes(q))) matchesChild = true;
      }

      // Also search through bookings covering this unit
      const items = unit.kind === 'villa'
        ? occupancyByVilla.get(unit.id) || []
        : occupancyByRoom.get(unit.id) || [];
      const matchesBooking = items.some((it) => {
        const b = it.bookings;
        if (!b) return false;
        return (
          b.code.toLowerCase().includes(q) ||
          (b.guests?.full_name && b.guests.full_name.toLowerCase().includes(q)) ||
          (b.notes && b.notes.toLowerCase().includes(q)) ||
          (b.ota_reference && b.ota_reference.toLowerCase().includes(q))
        );
      });

      if (!matchesSelf && !matchesParent && !matchesChild && !matchesBooking) return false;
    }
    return true;
  });

  // Keep Quick-Jump pill overflow state synced when units or container height change
  useEffect(() => {
    updateScrollMetrics();
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => updateScrollMetrics());
    ro.observe(el);
    return () => ro.disconnect();
  }, [filteredUnits.length, loadingUnits, loadingOccupancy, updateScrollMetrics]);

  const toggleVilla = (villaId: number) => {
    setToggledVillaIds((prev) => {
      const next = new Set(prev);
      if (next.has(villaId)) next.delete(villaId);
      else next.add(villaId);
      return next;
    });
  };

  const getUnitTodayStatus = (unit: Unit) => {
    const isVilla = unit.kind === 'villa';
    const items = isVilla
      ? todayOccByVilla.get(unit.id) || []
      : todayOccByRoom.get(unit.id) || [];

    // Pending/overdue departure: checked_in booking whose check_out <= today
    const overdueItem = items.find(
      (item) =>
        item.bookings &&
        item.bookings.status === 'checked_in' &&
        item.bookings.check_out <= today
    );
    if (overdueItem) {
      return {
        color: 'bg-danger animate-pulse',
        title: t('calendar.pendingCheckoutToday'),
      };
    }

    const todayItem = items.find((item) => {
      try {
        const { start, end } = parseDateRange(item.stay);
        return today >= start && today < end;
      } catch {
        return false;
      }
    });

    if (!unit.active) {
      return { color: 'bg-amber-500', title: lang === 'ar' ? 'إغلاق صيانة' : 'Tutup Pemeliharaan' };
    }
    if (!todayItem) return { color: 'bg-success', title: t('calendar.availableToday') };
    if (todayItem.block_id) return { color: 'bg-muted/60', title: t('unitStatus.blocked') };
    if (todayItem.bookings?.check_in === today) {
      return { color: 'bg-gold', title: t('calendar.arrivalsToday') };
    }
    return { color: 'bg-navy', title: t('calendar.occupiedToday') };
  };

  const handleQuickStatusChange = async (newStatus: string) => {
    if (!selectedBooking) return;
    if (newStatus === 'checked_in' && selectedBooking.check_in > today) {
      const ok = window.confirm(
        t('calendar.earlyCheckInConfirm', { date: selectedBooking.check_in })
      );
      if (!ok) return;
    }
    if (newStatus === 'checked_out' && Number(selectedBooking.balance || 0) > 0) {
      const ok = window.confirm(
        t('calendar.unpaidCheckOutConfirm', {
          amount: formatIDR(Number(selectedBooking.balance || 0)),
        })
      );
      if (!ok) return;
    }

    try {
      await updateBookingMutation.mutateAsync({
        id: selectedBooking.id,
        updates: { status: newStatus },
      });
      if (newStatus === 'checked_out' && selectedUnit) {
        setUnitHousekeepingStatus(selectedUnit.id, 'dirty');
      }
      showToast('success', t('common.success'));
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
      queryClient.invalidateQueries({ queryKey: ['units', 'available'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-arrivals-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-departures-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-inhouse-today'] });
      queryClient.invalidateQueries({ queryKey: ['calendar-unpaid-today'] });
      broadcastDataChange('bookings');
      setIsQuickModalOpen(false);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  if (loadingUnits || loadingOccupancy) {
    return (
      <div className="py-24 flex items-center justify-center bg-white rounded-xl border border-line">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl border border-line shadow-sm overflow-hidden text-start w-full relative flex flex-col">
      {/* Active KPI Filter Banner */}
      {kpiFilter !== 'all' && onClearKpiFilter && (
        <div className="bg-navy/5 border-b border-navy/15 px-3 py-1.5 flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="font-bold text-navy">
            {t('calendar.kpiFilterActive', {
              label:
                kpiFilter === 'available'
                  ? t('calendar.availableToday')
                  : kpiFilter === 'occupied'
                  ? t('calendar.occupiedToday')
                  : kpiFilter === 'arrivals'
                  ? t('calendar.arrivalsToday')
                  : kpiFilter === 'departures'
                  ? t('calendar.departuresToday')
                  : t('calendar.balanceDueAlert'),
            })}{' '}
            <span className="font-mono text-muted">({filteredUnits.length})</span>
          </span>
          <button
            type="button"
            onClick={onClearKpiFilter}
            className="px-2.5 py-1 rounded-md bg-white border border-navy/25 text-navy font-bold hover:bg-navy hover:text-white transition-colors text-[11px]"
          >
            ✕ {t('calendar.clearKpiFilter')}
          </button>
        </div>
      )}

      {/* Tap-to-Move Guided Banner (for phone/tablet/desktop) */}
      {pickTarget && (
        <div className="bg-navy text-white px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-xs z-40 shrink-0 shadow-sm">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base shrink-0">🎯</span>
            <div className="min-w-0">
              <div className="font-bold truncate">
                {t('calendar.pickTargetBanner', {
                  code: pickTarget.booking.code,
                  guest:
                    pickTarget.booking.guests?.full_name || t('calendar.guestFallback'),
                })}
              </div>
              <div className="text-[11px] text-slate-300">{t('calendar.tapPickTargetHint')}</div>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setPickTarget(null)}
            className="shrink-0 bg-white text-navy hover:bg-stone font-bold text-xs min-h-8"
          >
            ✕ {t('calendar.pickTargetCancelBtn')}
          </Button>
        </div>
      )}

      <div
        ref={scrollContainerRef}
        onScroll={() => {
          if (hoveredData) setHoveredData(null);
          updateScrollMetrics();
        }}
        className={`overflow-x-auto overflow-y-auto ${
          maxHeightClass || 'max-h-[calc(100dvh-360px)]'
        } min-h-[280px] relative overscroll-contain [-webkit-overflow-scrolling:touch] [scrollbar-width:thin]`}
      >
        <table
          className="border-collapse text-xs select-none"
          style={{
            tableLayout: 'fixed',
            width: `max(100%, ${layout.tableMinWidth}px)`,
            minWidth: `${layout.tableMinWidth}px`,
          }}
        >
          <colgroup>
            <col style={{ width: `${layout.unitColWidth}px` }} />
            {dates.map((date) => (
              <col key={date} style={{ width: `${layout.dayColWidth}px` }} />
            ))}
          </colgroup>

          {/* Header Row: Days */}
          <thead className="sticky top-0 z-30 bg-stone/95 backdrop-blur-sm shadow-sm border-b border-line">
            <tr>
              {/* Unit Column Header */}
              <th
                className="sticky start-0 z-40 bg-stone p-2 sm:p-3 text-start font-bold text-navy border-e border-line ltr:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.12)] rtl:shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.12)]"
                style={{ width: layout.unitColWidth, minWidth: layout.unitColWidth }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[11px] sm:text-xs">{t('booking.unit')}</span>
                  <span className="text-[10px] text-muted font-mono font-normal shrink-0">
                    ({filteredUnits.length})
                  </span>
                </div>
              </th>

              {/* Day Headers */}
              {dates.map((date, dateIdx) => {
                const isCurrentToday = date === today;
                const d = new Date(date + 'T00:00:00Z');
                const dayNum = d.getUTCDate();
                const dayOfWeek = d.getUTCDay();
                const isWeekend = dayOfWeek === 5 || dayOfWeek === 6 || dayOfWeek === 0; // Fri, Sat, Sun
                const dayName = d.toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'id-ID', {
                  weekday: layout.dayColWidth >= 60 ? 'short' : 'narrow',
                  timeZone: 'UTC',
                });
                const showMonth = dateIdx === 0 || dayNum === 1;
                const monthLabel = showMonth
                  ? d.toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'id-ID', {
                      month: 'short',
                      timeZone: 'UTC',
                    })
                  : '';

                const isDropHeaderHighlight = Boolean(
                  dragState &&
                    dragState.proposal.actionType !== 'NONE' &&
                    date >= dragState.proposal.newCheckIn &&
                    date < dragState.proposal.newCheckOut
                );
                const isDropHeaderConflict = Boolean(dragState?.proposal.conflict);

                return (
                  <th
                    key={date}
                    data-is-today={isCurrentToday ? 'true' : undefined}
                    className={`px-0.5 py-1.5 sm:p-2 text-center border-e border-line transition-colors overflow-hidden ${
                      isDropHeaderHighlight
                        ? isDropHeaderConflict
                          ? 'bg-danger/20 text-danger font-black ring-2 ring-inset ring-danger'
                          : 'bg-emerald-500/20 text-emerald-900 font-black ring-2 ring-inset ring-emerald-500'
                        : isCurrentToday
                        ? 'bg-gold/25 text-navy font-black ring-2 ring-gold ring-inset'
                        : isWeekend
                        ? 'bg-stone/40 text-ink'
                        : 'text-muted'
                    } ${showMonth && !isCurrentToday && !isDropHeaderHighlight ? 'border-s-2 border-s-navy/30' : ''}`}
                  >
                    <div className="h-3 text-[9px] leading-3 font-bold text-navy/70 truncate">
                      {monthLabel}
                    </div>
                    <div className="text-[10px] leading-4 uppercase font-semibold truncate">
                      {dayName}
                    </div>
                    <div className="text-xs sm:text-sm leading-4 font-black font-mono">{dayNum}</div>
                  </th>
                );
              })}
            </tr>
          </thead>

          {/* Body: Units & Calendar Rows */}
          <tbody className="divide-y divide-line">
            {filteredUnits.map((unit, unitIdx) => {
              const isVilla = unit.kind === 'villa';
              const isChildRoom = unit.kind === 'room' && unit.parent_id !== null;
              const isVillaCollapsed = isVilla
                ? collapsedVillas
                  ? !toggledVillaIds.has(unit.id)
                  : toggledVillaIds.has(unit.id)
                : false;

              const todayStatus = getUnitTodayStatus(unit);
              const hkStatus = getUnitHousekeeping(unit.id);

              // Items for this row
              const rowItems = isVilla
                ? occupancyByVilla.get(unit.id) || []
                : occupancyByRoom.get(unit.id) || [];

              const prevUnit = unitIdx > 0 ? filteredUnits[unitIdx - 1] : null;
              const isIndependentStart =
                !isVilla &&
                unit.parent_id === null &&
                prevUnit !== null &&
                (prevUnit.kind === 'villa' || prevUnit.parent_id !== null);
              const hasDivider = isVilla || isIndependentStart;

              return (
                <tr
                  key={unit.id}
                  className={`group transition-colors ${
                    hasDivider ? 'border-t-4 border-navy/30' : ''
                  } ${
                    isVilla ? 'bg-stone/30 font-semibold' : 'hover:bg-mist/40 bg-white'
                  }`}
                >
                  {/* Sticky Unit Column */}
                  <td
                    className={`sticky start-0 z-20 p-1.5 sm:p-2.5 border-e border-line ltr:shadow-[2px_0_4px_-2px_rgba(0,0,0,0.10)] rtl:shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.10)] overflow-hidden ${
                      hasDivider ? 'border-t-4 border-navy/30' : ''
                    } ${
                      isVilla
                        ? 'bg-stone text-navy font-bold'
                        : 'bg-white group-hover:bg-mist text-ink'
                    }`}
                    style={{ width: layout.unitColWidth, minWidth: layout.unitColWidth }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1 min-w-0">
                        {isVilla ? (
                          <button
                            type="button"
                            onClick={() => toggleVilla(unit.id)}
                            className="p-1 -m-0.5 rounded hover:bg-stone/60 text-navy transition text-sm leading-none shrink-0"
                            title={isVillaCollapsed ? t('calendar.expandVillas') : t('calendar.collapseVillas')}
                            aria-label={isVillaCollapsed ? t('calendar.expandVillas') : t('calendar.collapseVillas')}
                          >
                            {isVillaCollapsed ? (isRtl ? '◂' : '▸') : '▾'}
                          </button>
                        ) : isChildRoom ? (
                          <span className="text-muted/60 text-[10px] ps-1 sm:ps-4 shrink-0">
                            {isRtl ? '┘' : '└'}
                          </span>
                        ) : null}

                        <div className="min-w-0">
                          <div className="flex items-center gap-1 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${todayStatus.color}`}
                              title={todayStatus.title}
                            />
                            <span
                              title={unit.name}
                              className={`text-[11px] sm:text-xs ${
                                isPhone ? 'whitespace-normal leading-tight line-clamp-2 break-words' : 'truncate'
                              } ${isVilla ? 'font-black text-navy' : 'font-medium'}`}
                            >
                              {unit.name}
                            </span>
                            {unit.active && hkStatus !== 'clean' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cycleHousekeepingStatus(unit.id);
                                }}
                                title={
                                  hkStatus === 'dirty'
                                    ? lang === 'ar'
                                      ? 'تحتاج تنظيف (انقر للتغيير)'
                                      : 'Perlu dibersihkan (klik)'
                                    : lang === 'ar'
                                    ? 'جاري التنظيف (انقر للتغيير)'
                                    : 'Sedang dibersihkan (klik)'
                                }
                                className={`shrink-0 text-[9px] px-1 py-0.5 rounded font-bold leading-none ${
                                  hkStatus === 'dirty'
                                    ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                    : 'bg-sky-100 text-sky-800 border border-sky-300'
                                }`}
                              >
                                🧹
                              </button>
                            )}
                          </div>
                          <div className="hidden sm:block text-[10px] text-muted font-mono ps-3 truncate">
                            {unit.default_rate && Number(unit.default_rate) > 0
                              ? formatIDR(Number(unit.default_rate))
                              : isVilla
                              ? t('calendar.wholeVilla')
                              : t('unitKind.room')}
                          </div>
                        </div>
                      </div>

                      {isVilla && (
                        <span className="hidden md:inline text-[10px] bg-gold/15 text-gold-text px-1.5 py-0.5 rounded font-semibold shrink-0">
                          {unit.active ? (
                            t('calendar.roomsCount', {
                              count: childCountByVilla.get(unit.id) || 0,
                            })
                          ) : (
                            <span className="text-amber-800 font-bold">{lang === 'ar' ? 'صيانة' : 'Maintenance'}</span>
                          )}
                        </span>
                      )}
                      {!isVilla && !unit.active && (
                        <span className="text-[9px] bg-amber-50 text-amber-800 border border-amber-300 px-1 py-0.5 rounded font-semibold shrink-0">
                          {lang === 'ar' ? 'صيانة' : 'Maint.'}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Day Cells */}
                  {dates.map((day, dayIndex) => {
                    const isCurrentToday = day === today;
                    const d = new Date(day + 'T00:00:00Z');
                    const dayOfWeek = d.getUTCDay();
                    const isWeekend = dayOfWeek === 5 || dayOfWeek === 6 || dayOfWeek === 0;

                    // Check if an item covers this day
                    const matchingItem = rowItems.find((item) => {
                      try {
                        const { start, end } = parseDateRange(item.stay);
                        return day >= start && day < end;
                      } catch {
                        return false;
                      }
                    });

                    let isBarStart = false;
                    let barSpan = 1;
                    let barColor = '#163B6B';
                    let isVillaPattern = false;
                    let isVillaBlockPattern = false;

                    if (matchingItem) {
                      const { start, end } = parseDateRange(matchingItem.stay);
                      isBarStart = day === start || (dayIndex === 0 && day > start && day < end);

                      if (isBarStart) {
                        const startIndex = Math.max(0, dates.indexOf(start));
                        const endIndex = dates.indexOf(end);
                        const effectiveEnd = endIndex === -1 ? dates.length : endIndex;
                        barSpan = Math.max(1, effectiveEnd - startIndex);

                        if (matchingItem.bookings) {
                          const src = matchingItem.bookings.source_code;
                          barColor = sourceColorMap.get(src) || '#163B6B';

                          if (!isVilla && matchingItem.bookings.unit_id === unit.parent_id) {
                            isVillaPattern = true;
                          }
                        } else if (matchingItem.unit_blocks) {
                          barColor = '#718096';
                          if (!isVilla && matchingItem.unit_blocks.unit_id === unit.parent_id) {
                            isVillaBlockPattern = true;
                          }
                        }
                      }
                    }

                    const isDropPreviewCell = Boolean(
                      dragState &&
                        dragState.proposal.actionType !== 'NONE' &&
                        dragState.proposal.targetUnit.id === unit.id &&
                        day >= dragState.proposal.newCheckIn &&
                        day < dragState.proposal.newCheckOut
                    );
                    const isDropConflict = Boolean(dragState?.proposal.conflict);
                    const isBeingDragged = Boolean(
                      dragState &&
                        matchingItem?.bookings &&
                        dragState.booking.id === matchingItem.bookings.id &&
                        !isVillaPattern
                    );
                    const barDraggable = Boolean(
                      matchingItem?.bookings &&
                        isBookingDraggable(matchingItem.bookings, isVillaPattern)
                    );
                    const barResizable = Boolean(
                      matchingItem?.bookings &&
                        isBookingResizable(matchingItem.bookings, isVillaPattern, endDate)
                    );
                    const isPickCandidate = Boolean(
                      pickTarget &&
                        unit.active &&
                        (!matchingItem || matchingItem.booking_id === pickTarget.booking.id)
                    );

                    const hasPendingCheckoutToday =
                      isCurrentToday &&
                      !matchingItem &&
                      (isVilla
                        ? todayOccByVilla.get(unit.id) || []
                        : todayOccByRoom.get(unit.id) || []
                      ).some(
                        (item) =>
                          item.bookings &&
                          item.bookings.status === 'checked_in' &&
                          item.bookings.check_out <= today
                      );

                    return (
                      <td
                        key={day}
                        data-unit-id={unit.id}
                        data-day={day}
                        onClick={() => {
                          if (shouldSuppressClick()) return;
                          if (pickTarget) {
                            handlePickTargetCell(unit, day);
                            return;
                          }
                          if (matchingItem?.bookings) {
                            setSelectedBooking(matchingItem.bookings);
                            setSelectedUnit(resolveOwnerUnit(matchingItem.bookings, unit));
                            setIsQuickModalOpen(true);
                          } else if (matchingItem?.unit_blocks) {
                            const { start, end } = parseDateRange(matchingItem.stay);
                            setSelectedBlock({
                              reason: matchingItem.unit_blocks.reason || t('unitStatus.blocked'),
                              unitName: unit.name,
                              start,
                              end,
                            });
                          } else if (!unit.active) {
                            showToast('warning', t('calendar.conflictUnitInactive'));
                          } else if (!matchingItem) {
                            setPendingEmptyCell({ unit, day, nights: 1 });
                          }
                        }}
                        className={`p-0 border-e border-line relative text-center cursor-pointer transition-colors ${
                          hasDivider ? 'border-t-4 border-navy/30' : ''
                        } ${
                          isDropPreviewCell
                            ? isDropConflict
                              ? 'bg-danger/25 ring-2 ring-inset ring-danger'
                              : 'bg-emerald-500/20 ring-2 ring-inset ring-emerald-500'
                            : isPickCandidate
                            ? 'bg-sky-50/70 hover:bg-sky-100 ring-1 ring-inset ring-sky-200/70'
                            : isCurrentToday
                            ? 'bg-gold/10'
                            : isWeekend
                            ? 'bg-stone/15'
                            : ''
                        } ${dayIndex === 0 || day.endsWith('-01') ? 'border-s-2 border-s-navy/20' : ''}`}
                        style={{ height: layout.rowHeight }}
                      >
                        {/* Pending Check-out Alert inside Today's cell */}
                        {hasPendingCheckoutToday && !dragState && !pickTarget && (
                          <div
                            className="absolute inset-0 flex items-center justify-center pointer-events-none"
                            title={t('calendar.pendingCheckoutToday')}
                          >
                            <span className="text-[10px] font-black px-1 py-0.5 rounded bg-danger/15 text-danger border border-danger/40 animate-pulse">
                              🚪!
                            </span>
                          </div>
                        )}

                        {/* Empty Cell Hover Indicator (mouse devices only) */}
                        {!matchingItem && !hasPendingCheckoutToday && !dragState && !pickTarget && hoverCapable && (
                          <div className="absolute inset-0 opacity-0 hover:opacity-100 flex items-center justify-center text-[10px] text-muted font-bold transition-opacity">
                            +
                          </div>
                        )}

                        {/* Occupancy Bar */}
                        {matchingItem && isBarStart && (
                          <div
                            onContextMenu={(e) => e.preventDefault()}
                            onPointerDown={(e) => {
                              setHoveredData(null);
                              if (pickTarget) return;
                              if (barDraggable && matchingItem.bookings) {
                                startPointerGesture(e, 'move', matchingItem.bookings, unit);
                              }
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (shouldSuppressClick()) return;
                              if (pickTarget) {
                                handlePickTargetCell(unit, day);
                                return;
                              }
                              if (matchingItem.bookings) {
                                setSelectedBooking(matchingItem.bookings);
                                setSelectedUnit(resolveOwnerUnit(matchingItem.bookings, unit));
                                setIsQuickModalOpen(true);
                              } else if (matchingItem.unit_blocks) {
                                const { start, end } = parseDateRange(matchingItem.stay);
                                setSelectedBlock({
                                  reason: matchingItem.unit_blocks.reason || t('unitStatus.blocked'),
                                  unitName: unit.name,
                                  start,
                                  end,
                                });
                              }
                            }}
                            onPointerEnter={(e) => {
                              if (e.pointerType !== 'mouse' || !hoverCapable || dragState || pickTarget) return;
                              setHoveredData({
                                item: matchingItem,
                                unitName: unit.name,
                                x: e.clientX,
                                y: e.clientY,
                              });
                            }}
                            onPointerMove={(e) => {
                              if (e.pointerType !== 'mouse') return;
                              if (hoveredData && !dragState) {
                                setHoveredData((prev) =>
                                  prev ? { ...prev, x: e.clientX, y: e.clientY } : null
                                );
                              }
                            }}
                            onPointerLeave={(e) => {
                              if (e.pointerType === 'mouse') setHoveredData(null);
                            }}
                            style={{
                              backgroundColor: isVillaPattern
                                ? 'rgba(212, 160, 23, 0.15)'
                                : isVillaBlockPattern
                                ? 'rgba(113, 128, 150, 0.15)'
                                : barColor,
                              width: `calc(${barSpan * 100}% - 3px)`,
                            }}
                            className={`absolute top-1 bottom-1 start-0.5 z-10 rounded-md px-1 sm:px-2 flex items-center justify-start text-[11px] font-semibold transition-all hover:brightness-110 active:brightness-95 shadow-sm border overflow-hidden [-webkit-touch-callout:none] ${
                              matchingItem.bookings?.status === 'checked_out' ? 'opacity-60' : ''
                            } ${
                              isBeingDragged ? 'opacity-40 scale-[0.98] ring-2 ring-white' : ''
                            } ${
                              barDraggable && !pickTarget
                                ? 'cursor-grab active:cursor-grabbing'
                                : ''
                            } ${
                              isVillaPattern
                                ? 'text-gold-text border-gold/40 border-dashed bg-[repeating-linear-gradient(45deg,transparent,transparent_5px,rgba(212,160,23,0.12)_5px,rgba(212,160,23,0.12)_10px)]'
                                : isVillaBlockPattern
                                ? 'text-navy border-slate-400 border-dashed bg-[repeating-linear-gradient(45deg,transparent,transparent_5px,rgba(113,128,150,0.15)_5px,rgba(113,128,150,0.15)_10px)]'
                                : 'text-white border-white/20 border-s-4 border-s-white/40'
                            }`}
                          >
                            {/* Inner Bar Content */}
                            {isVillaPattern ? (
                              <span className="truncate text-[10px] text-gold-text font-bold">
                                🏛️ {t('calendar.childRoomOfVilla')}
                                {matchingItem.bookings?.guests?.full_name ? ` (${matchingItem.bookings.guests.full_name})` : ''}
                              </span>
                            ) : isVillaBlockPattern ? (
                              <span className="truncate text-[10px] text-navy font-bold">
                                🔒 {t('calendar.childRoomOfBlockedVilla')} ({matchingItem.unit_blocks?.reason || t('unitStatus.blocked')})
                              </span>
                            ) : matchingItem.bookings ? (
                              <div className={`flex items-center justify-between w-full min-w-0 gap-1.5 ${barResizable ? 'pe-2.5 sm:pe-2' : ''}`}>
                                <div className="flex items-center gap-1 min-w-0">
                                  <span className="shrink-0 text-[10px]">
                                    {matchingItem.bookings.status === 'checked_in'
                                      ? '🏠'
                                      : matchingItem.bookings.status === 'checked_out'
                                      ? '✓'
                                      : '📅'}
                                  </span>
                                  <span className="truncate font-black tracking-tight text-[11px]">
                                    {matchingItem.bookings.guests?.full_name ||
                                      matchingItem.bookings.notes ||
                                      matchingItem.bookings.ota_reference ||
                                      matchingItem.bookings.code}
                                  </span>
                                </div>

                                {/* Financial status pill (show compact unpaid dot even on 1-night stays!) */}
                                {matchingItem.bookings.balance !== undefined &&
                                  (barSpan >= (isPhone ? 3 : 2) ? (
                                    <span
                                      className={`shrink-0 text-[9px] font-bold px-1 py-0.5 rounded font-mono ${
                                        Number(matchingItem.bookings.balance) > 0
                                          ? 'bg-danger text-white'
                                          : 'bg-success text-white'
                                      }`}
                                    >
                                      {Number(matchingItem.bookings.balance) > 0
                                        ? `⚠️ ${formatIDR(Number(matchingItem.bookings.balance))}`
                                        : '✓'}
                                    </span>
                                  ) : Number(matchingItem.bookings.balance) > 0 ? (
                                    <span
                                      className="shrink-0 w-2 h-2 rounded-full bg-danger ring-1 ring-white"
                                      title={`${t('calendar.unpaidBadge')}: ${formatIDR(Number(matchingItem.bookings.balance))}`}
                                    />
                                  ) : null)}
                              </div>
                            ) : (
                              <span className="truncate text-[11px]">
                                🔒 {matchingItem.unit_blocks?.reason || t('unitStatus.blocked')}
                              </span>
                            )}

                            {/* Checkout-edge Resize Handle (enabled for BOTH confirmed & checked_in) */}
                            {barResizable && matchingItem.bookings && !pickTarget && (
                              <div
                                role="slider"
                                aria-label={t('calendar.extendHandleTooltip')}
                                onPointerDown={(e) => {
                                  setHoveredData(null);
                                  if (matchingItem.bookings) {
                                    startPointerGesture(e, 'resize-end', matchingItem.bookings, unit);
                                  }
                                }}
                                onClick={(e) => e.stopPropagation()}
                                className="absolute top-0 bottom-0 end-0 w-4 sm:w-5 flex items-center justify-end pe-0.5 cursor-ew-resize touch-pan-y z-20 group/handle"
                              >
                                <span className="w-1 h-4 sm:h-5 rounded-full bg-white/85 group-hover/handle:bg-white group-hover/handle:w-1.5 shadow-sm transition-all group-hover/handle:scale-y-110" />
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}

            {/* End of list buffer so the last rows (Kamar Lepas 5 & 6) are never cut off or cramped */}
            <tr>
              <td
                colSpan={dates.length + 1}
                className="py-5 pb-10 bg-stone/20 text-center text-xs text-muted font-medium border-t-2 border-line/80 select-none"
              >
                — {t('calendar.endOfUnits', { count: filteredUnits.length })} —
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Smart Quick Jump Floating Pill (docked over sticky unit column, only when scrollable) */}
      {!dragState && scrollMetrics.hasOverflow && (
        <div className="absolute bottom-2 start-2 z-30 flex items-center gap-1 bg-white/95 backdrop-blur-sm border border-line rounded-full shadow-md p-1">
          {scrollMetrics.canScrollDown && (
            <button
              type="button"
              onClick={() =>
                scrollContainerRef.current?.scrollTo({
                  top: scrollContainerRef.current.scrollHeight,
                  behavior: 'smooth',
                })
              }
              className="px-2.5 py-1 rounded-full text-[11px] font-bold text-navy hover:bg-navy hover:text-white transition-colors flex items-center gap-1"
              title={t('calendar.jumpToBottom')}
            >
              <span>↓</span>
              <span>{t('calendar.jumpToBottom')}</span>
            </button>
          )}
          {scrollMetrics.canScrollDown && scrollMetrics.canScrollUp && (
            <span className="h-3.5 w-px bg-line" aria-hidden="true" />
          )}
          {scrollMetrics.canScrollUp && (
            <button
              type="button"
              onClick={() =>
                scrollContainerRef.current?.scrollTo({
                  top: 0,
                  behavior: 'smooth',
                })
              }
              className="px-2.5 py-1 rounded-full text-[11px] font-bold text-muted hover:bg-stone/70 hover:text-navy transition-colors flex items-center gap-1"
              title={t('calendar.jumpToTop')}
            >
              <span>↑</span>
              <span>{t('calendar.jumpToTop')}</span>
            </button>
          )}
        </div>
      )}

      {/* Floating Hover Card (Tooltip) */}
      {!dragState && hoveredData && (hoveredData.item.bookings || hoveredData.item.unit_blocks) && (
        <div
          style={{
            position: 'fixed',
            top: Math.min(hoveredData.y + 12, window.innerHeight - 240),
            left:
              hoveredData.x > window.innerWidth / 2
                ? undefined
                : Math.max(16, hoveredData.x - 20),
            right:
              hoveredData.x > window.innerWidth / 2
                ? Math.max(16, window.innerWidth - hoveredData.x - 20)
                : undefined,
          }}
          className="z-50 bg-navy-dark text-white p-3.5 rounded-xl shadow-2xl border border-white/10 w-72 pointer-events-none text-xs text-start space-y-2"
        >
          {hoveredData.item.bookings ? (
            <>
              {/* Header */}
              <div className="flex items-start justify-between border-b border-white/10 pb-2">
                <div>
                  <div className="font-black text-sm text-gold-light">
                    {hoveredData.item.bookings.guests?.full_name || t('booking.unassignedGuest')}
                  </div>
                  <div className="text-[10px] text-stone font-mono">
                    {hoveredData.item.bookings.code}
                  </div>
                </div>
                <Badge variant="gold" className="text-[9px]">
                  {sourceLabelMap.get(hoveredData.item.bookings.source_code) || hoveredData.item.bookings.source_code}
                </Badge>
              </div>

              {/* Unit & Stay */}
              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('booking.unit')}:</span>
                  <span className="font-bold">{hoveredData.unitName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('booking.checkIn')}:</span>
                  <span className="font-mono">{hoveredData.item.bookings.check_in}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('booking.checkOut')}:</span>
                  <span className="font-mono">{hoveredData.item.bookings.check_out}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('booking.nights')}:</span>
                  <span className="font-bold">{hoveredData.item.bookings.nights || '—'}</span>
                </div>
              </div>

              {/* Financial summary */}
              <div className="pt-2 border-t border-white/10 text-[11px] space-y-1">
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('booking.totalAmount')}:</span>
                  <span className="font-mono font-bold">
                    {formatIDR(Number(hoveredData.item.bookings.total_amount || 0))}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('booking.paidAmount')}:</span>
                  <span className="font-mono text-success font-bold">
                    {formatIDR(Number(hoveredData.item.bookings.paid || 0))}
                  </span>
                </div>
                <div className="flex justify-between font-bold">
                  <span className="text-stone/70">{t('booking.balanceAmount')}:</span>
                  <span
                    className={
                      Number(hoveredData.item.bookings.balance || 0) > 0
                        ? 'text-danger font-mono'
                        : 'text-success font-mono'
                    }
                  >
                    {formatIDR(Number(hoveredData.item.bookings.balance || 0))}
                  </span>
                </div>
              </div>

              {/* Phone / Notes */}
              {hoveredData.item.bookings.guests?.phone && (
                <div className="text-[10px] text-stone/80 pt-1 border-t border-white/10">
                  📞 {hoveredData.item.bookings.guests.phone}
                </div>
              )}

              <div className="text-[9px] text-gold-light/90 pt-1 text-center font-semibold">
                👆 {t('calendar.quickDetails')}
              </div>
            </>
          ) : hoveredData.item.unit_blocks ? (
            <>
              {/* Block Header */}
              <div className="flex items-start justify-between border-b border-white/10 pb-2">
                <div>
                  <div className="font-black text-sm text-gold-light">
                    🔒 {hoveredData.item.unit_blocks.reason || t('unitStatus.blocked')}
                  </div>
                  <div className="text-[10px] text-stone">
                    {t('settings.tabs.blocks')}
                  </div>
                </div>
                <Badge variant="default" className="text-[9px]">
                  {t('unitStatus.blocked')}
                </Badge>
              </div>

              {/* Unit & Dates */}
              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('booking.unit')}:</span>
                  <span className="font-bold">{hoveredData.unitName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('common.from')}:</span>
                  <span className="font-mono">{parseDateRange(hoveredData.item.stay).start}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone/70">{t('common.to')}:</span>
                  <span className="font-mono">{parseDateRange(hoveredData.item.stay).end}</span>
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* Quick Action Reception Modal */}
      <Modal
        isOpen={isQuickModalOpen}
        onClose={() => setIsQuickModalOpen(false)}
        title={t('calendar.quickDetails')}
        maxWidth="lg"
      >
        {selectedBooking && (
          <div className="space-y-4 text-start text-xs">
            {/* Header info */}
            <div className="p-3 bg-stone/30 rounded-lg border border-line flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-black text-navy break-words">
                  {selectedBooking.guests?.full_name || selectedBooking.notes || t('booking.unassignedGuest')}
                </h3>
                <div className="font-mono text-xs text-muted mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span>
                    {selectedBooking.code} • {sourceLabelMap.get(selectedBooking.source_code) || selectedBooking.source_code}
                  </span>
                  {selectedUnit?.kind === 'villa' && (
                    <span className="text-[10px] font-sans font-bold px-1.5 py-0.5 rounded bg-gold/20 text-navy">
                      🏛️ {t('calendar.wholeVilla')}
                    </span>
                  )}
                </div>
                {selectedBooking.ota_reference && (
                  <div className="flex items-center gap-1.5 mt-1">
                    <span className="text-[11px] font-mono bg-white border border-line px-1.5 py-0.5 rounded text-ink">
                      #{selectedBooking.ota_reference}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(selectedBooking.ota_reference || '');
                        showToast('success', t('calendar.copiedToast'));
                      }}
                      className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-navy/10 text-navy hover:bg-navy hover:text-white transition-colors"
                    >
                      {t('calendar.copyRefBtn')}
                    </button>
                  </div>
                )}
                {selectedBooking.guests?.phone && (() => {
                  const waMessage = buildBookingWhatsappMessage({
                    lang,
                    code: selectedBooking.code,
                    guestName: selectedBooking.guests?.full_name,
                    unitName: selectedUnit?.name,
                    checkIn: selectedBooking.check_in,
                    checkOut: selectedBooking.check_out,
                    nights: selectedBooking.nights,
                    sourceCode: selectedBooking.source_code,
                    sourceLabel: sourceLabelMap.get(selectedBooking.source_code) || selectedBooking.source_code,
                    otaReference: selectedBooking.ota_reference,
                    totalAmount: Number(selectedBooking.total_amount || 0),
                    paidAmount: Number(selectedBooking.paid || 0),
                    balance: Number(selectedBooking.balance || 0),
                  });
                  const { url: waUrl } = buildWhatsappUrl(selectedBooking.guests?.phone, waMessage);
                  return (
                    <div className="flex items-center gap-2 flex-wrap mt-1.5">
                      <a
                        href={`tel:${selectedBooking.guests.phone}`}
                        dir="ltr"
                        className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-navy hover:underline"
                      >
                        📞 {selectedBooking.guests.phone}
                      </a>
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 hover:bg-emerald-200 transition-colors"
                      >
                        💬 WhatsApp
                      </a>
                    </div>
                  );
                })()}
              </div>
              <Badge variant={selectedBooking.status === 'checked_in' ? 'success' : 'navy'}>
                {t(`status.${selectedBooking.status}`)}
              </Badge>
            </div>

            {/* Grid Stay & Financial Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Stay Info */}
              <div className="p-3 bg-white rounded-lg border border-line space-y-1.5">
                <div className="font-bold text-navy text-[11px] uppercase border-b border-line pb-1">
                  🏛️ {t('booking.unit')} &amp; {t('nav.calendar')}
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{t('booking.unit')}:</span>
                  <span className="font-bold text-ink">{selectedUnit?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{t('booking.checkIn')}:</span>
                  <span className="font-semibold text-ink">
                    {formatDateHuman(selectedBooking.check_in, lang)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{t('booking.checkOut')}:</span>
                  <span className="font-semibold text-ink">
                    {formatDateHuman(selectedBooking.check_out, lang)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{t('booking.nights')}:</span>
                  <span className="font-bold text-navy">
                    {t('booking.nightsCount', { count: selectedBooking.nights || 1 })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{t('booking.adults')} / {t('booking.children')}:</span>
                  <span className="font-semibold text-ink font-mono">
                    {selectedBooking.adults || 1} / {selectedBooking.children || 0}
                  </span>
                </div>
              </div>

              {/* Financial Box */}
              <div className="p-3 bg-white rounded-lg border border-line space-y-1.5">
                <div className="font-bold text-navy text-[11px] uppercase border-b border-line pb-1 flex justify-between">
                  <span>💰 {t('booking.totalAmount')}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                      Number(selectedBooking.balance || 0) <= 0
                        ? 'bg-success text-white'
                        : 'bg-danger text-white'
                    }`}
                  >
                    {Number(selectedBooking.balance || 0) <= 0
                      ? t('calendar.paidBadge')
                      : t('calendar.unpaidBadge')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{t('booking.totalAmount')}:</span>
                  <span className="font-bold font-mono text-ink">
                    {formatIDR(Number(selectedBooking.total_amount || 0))}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{t('booking.paidAmount')}:</span>
                  <span className="font-bold font-mono text-success">
                    {formatIDR(Number(selectedBooking.paid || 0))}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-line">
                  <span className="font-bold text-navy">{t('booking.balanceAmount')}:</span>
                  <span
                    className={`font-black font-mono ${
                      Number(selectedBooking.balance || 0) > 0 ? 'text-danger' : 'text-success'
                    }`}
                  >
                    {formatIDR(Number(selectedBooking.balance || 0))}
                  </span>
                </div>
              </div>
            </div>

            {selectedBooking.notes && (
              <div className="p-2.5 bg-amber-50/60 border border-amber-200 rounded-lg text-[11px] text-ink whitespace-pre-wrap break-words max-h-24 overflow-y-auto">
                <span className="font-bold text-navy me-1">📝 {t('booking.notes')}:</span>
                {selectedBooking.notes}
              </div>
            )}

            {/* Quick Action Buttons */}
            <div className="pt-3 flex flex-col-reverse sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 border-t border-line pb-[env(safe-area-inset-bottom)]">
              <div className="flex flex-wrap items-center gap-2 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:min-h-11 lg:[&>button]:min-h-9">
                {selectedBooking.status === 'confirmed' && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleQuickStatusChange('checked_in')}
                    className="font-semibold"
                  >
                    🏠 {t('booking.checkInBtn')}
                  </Button>
                )}
                {selectedBooking.status === 'checked_in' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleQuickStatusChange('checked_out')}
                    className="font-semibold"
                  >
                    🚪 {t('booking.checkOutBtn')}
                  </Button>
                )}
                {Number(selectedBooking.balance || 0) > 0 && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setIsQuickModalOpen(false);
                      navigate(`/bookings/${selectedBooking.id}`);
                    }}
                    className="font-semibold"
                  >
                    💳 {t('calendar.collectPaymentBtn')}
                  </Button>
                )}
                {(selectedBooking.status === 'confirmed' || selectedBooking.status === 'checked_in') && (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleQuickMoveModeClick}
                      className="font-semibold border-navy/30 text-navy"
                    >
                      🔄 {t('calendar.moveQuickActionBtn')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleQuickExtendClick}
                      className="font-semibold border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100"
                    >
                      ⏱️ {t('calendar.extendQuickActionBtn')}
                    </Button>
                  </>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setIsQuickModalOpen(false);
                    navigate(`/bookings/${selectedBooking.id}`);
                  }}
                  className="font-semibold"
                >
                  🔗 {t('calendar.openFullBooking')}
                </Button>
              </div>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => setIsQuickModalOpen(false)}
                className="min-h-11 lg:min-h-9"
              >
                {t('common.close')}
              </Button>
            </div>
            {(selectedBooking.status === 'confirmed' || selectedBooking.status === 'checked_in') && (
              <div className="text-[11px] text-muted text-center pt-1">
                💡 {t('calendar.quickActionMoveHint')}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Docked Drag/Resize HUD Indicator (fixed bottom-center, never covers the dragged bar or cells) */}
      {dragState && (() => {
        const oldNights = nightsBetween(dragState.booking.check_in, dragState.booking.check_out);
        const newNights = nightsBetween(dragState.proposal.newCheckIn, dragState.proposal.newCheckOut);
        const nightDelta = newNights - oldNights;
        const deltaBadgeText =
          nightDelta > 0
            ? `+${t('calendar.nightsCountShort', { count: nightDelta })}`
            : nightDelta < 0
            ? `−${t('calendar.nightsCountShort', { count: Math.abs(nightDelta) })}`
            : t('calendar.nightsCountShort', { count: newNights });

        return (
          <div
            className={`fixed bottom-20 md:bottom-5 left-1/2 -translate-x-1/2 z-[60] pointer-events-none max-w-[calc(100vw-24px)] rounded-2xl px-3.5 py-2 shadow-2xl border-2 text-xs text-start backdrop-blur-sm ${
              dragState.proposal.conflict
                ? 'bg-danger/95 text-white border-white/60'
                : 'bg-navy/95 text-white border-emerald-400'
            }`}
          >
            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1">
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                  dragState.proposal.conflict
                    ? 'bg-white/25 text-white'
                    : 'bg-emerald-500 text-white'
                }`}
              >
                {dragState.proposal.conflict
                  ? `⚠️ ${t('calendar.dropConflictBadge')}`
                  : `✓ ${t('calendar.dropValidBadge')}`}
              </span>
              <span className="text-[11px] font-bold text-gold-light shrink-0">
                {getActionBadgeLabel(dragState.proposal.actionType) || dragState.proposal.targetUnit.name}
              </span>
              <span className="text-white/40 hidden sm:inline">•</span>
              <span className="font-black truncate max-w-[160px]">
                {dragState.booking.guests?.full_name || dragState.booking.code}
              </span>
              <span className="text-white/40">•</span>
              <span className="font-semibold opacity-95 shrink-0">
                {dragState.proposal.targetUnit.name}
              </span>
              <span className="font-mono opacity-95 shrink-0" dir="ltr">
                {dragState.proposal.newCheckIn} → {dragState.proposal.newCheckOut}
              </span>
              <span
                className={`text-[10px] font-black font-mono px-2 py-0.5 rounded-full shrink-0 ${
                  dragState.proposal.conflict
                    ? 'bg-white/20 text-white'
                    : nightDelta > 0
                    ? 'bg-emerald-500/30 text-emerald-200 ring-1 ring-emerald-400/60'
                    : nightDelta < 0
                    ? 'bg-amber-400/30 text-amber-100 ring-1 ring-amber-300/60'
                    : 'bg-white/15 text-white'
                }`}
              >
                {deltaBadgeText}
              </span>
            </div>
            {dragState.proposal.conflict && (
              <div className="text-[10px] font-semibold mt-1 text-center text-white/95">
                {formatConflictText(dragState.proposal.conflict)}
              </div>
            )}
          </div>
        );
      })()}

      {/* Empty-Cell Quick Booking Modal (prevents accidental touch navigation) */}
      <Modal
        isOpen={Boolean(pendingEmptyCell)}
        onClose={() => setPendingEmptyCell(null)}
        title={t('calendar.emptyCellConfirmTitle')}
        maxWidth="sm"
      >
        {pendingEmptyCell && (
          <div className="space-y-4 text-start text-xs">
            <div className="p-3 rounded-xl bg-stone/30 border border-line space-y-1">
              <div className="text-sm font-black text-navy">{pendingEmptyCell.unit.name}</div>
              <div className="font-mono text-muted" dir="ltr">
                {pendingEmptyCell.day} → {addDaysISO(pendingEmptyCell.day, pendingEmptyCell.nights)}
              </div>
              {pendingEmptyCell.unit.default_rate && Number(pendingEmptyCell.unit.default_rate) > 0 && (
                <div className="text-[11px] font-bold text-ink font-mono">
                  {formatIDR(Number(pendingEmptyCell.unit.default_rate) * pendingEmptyCell.nights)}
                </div>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[1, 2, 3, 7].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() =>
                    setPendingEmptyCell((prev) => (prev ? { ...prev, nights: n } : null))
                  }
                  className={`py-2 rounded-lg font-bold border transition-colors min-h-10 ${
                    pendingEmptyCell.nights === n
                      ? 'bg-navy text-white border-navy'
                      : 'bg-white text-ink border-line hover:border-navy/40'
                  }`}
                >
                  {t('calendar.nightsCountShort', { count: n })}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPendingEmptyCell(null)}
                className="min-h-10"
              >
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="min-h-10 font-bold"
                onClick={() => {
                  const target = pendingEmptyCell;
                  setPendingEmptyCell(null);
                  navigate(
                    `/bookings/new?unit=${target.unit.id}&from=${target.day}&to=${addDaysISO(
                      target.day,
                      target.nights
                    )}&returnTo=/calendar`
                  );
                }}
              >
                {t('calendar.createBookingForDatesBtn')}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Block / Maintenance Details Modal (touch-friendly) */}
      <Modal
        isOpen={Boolean(selectedBlock)}
        onClose={() => setSelectedBlock(null)}
        title={t('calendar.blockDetailsTitle')}
        maxWidth="sm"
      >
        {selectedBlock && (
          <div className="space-y-3 text-start text-xs">
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
              <div className="text-sm font-black text-navy">
                🔒 {selectedBlock.reason}
              </div>
              <div className="flex justify-between">
                <span className="text-muted">{t('booking.unit')}:</span>
                <span className="font-bold text-ink">{selectedBlock.unitName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">{t('common.from')}:</span>
                <span className="font-mono">{selectedBlock.start}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">{t('common.to')}:</span>
                <span className="font-mono">{selectedBlock.end}</span>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSelectedBlock(null)}
                className="min-h-10"
              >
                {t('common.close')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="min-h-10 font-bold"
                onClick={() => {
                  setSelectedBlock(null);
                  navigate('/settings?tab=blocks');
                }}
              >
                {t('calendar.manageBlocksBtn')}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Calendar Action Confirmation Modal (Move / Reassign / Modify Dates / Extend) */}
      <CalendarActionConfirmModal
        isOpen={isActionModalOpen}
        proposal={proposedAction}
        onClose={() => {
          setIsActionModalOpen(false);
          setProposedAction(null);
        }}
        onSuccess={() => {
          setIsActionModalOpen(false);
          setProposedAction(null);
        }}
      />
    </div>
  );
};