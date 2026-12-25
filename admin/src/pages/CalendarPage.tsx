import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useI18n } from '../i18n/I18nProvider';
import { supabase } from '../lib/supabase';
import { todayISO, addDaysISO } from '../lib/dates';
import { getDefaultCalendarDays } from '../lib/calendarLayout';
import { useViewportWidth } from '../lib/useViewportWidth';
import { useAvailableUnits } from '../api/units';
import { useBookingSources } from '../api/bookings';
import { CalendarToolbar, type CalendarUnitFilter } from '../components/calendar/CalendarToolbar';
import { RoomCalendar } from '../components/calendar/RoomCalendar';
import { Button } from '../components/ui/Button';
import { DateInput } from '../components/ui/DateInput';

export type CalendarKpiFilter = 'all' | 'available' | 'occupied' | 'arrivals' | 'departures' | 'unpaid';

export const CalendarPage: React.FC = () => {
  const { t, lang } = useI18n();
  const isRtl = lang === 'ar';
  const prevArrow = isRtl ? '▶' : '◀';
  const nextArrow = isRtl ? '◀' : '▶';
  const navigate = useNavigate();
  const viewportWidth = useViewportWidth();
  const { data: sources = [] } = useBookingSources();

  // Start 2 days before today by default so recent stays are visible
  const [startDate, setStartDate] = useState<string>(addDaysISO(todayISO(), -2));
  // Phones default to 7 days, tablets to 14, desktops to 30 for readable columns
  const [daysCount, setDaysCount] = useState<7 | 14 | 30>(() =>
    getDefaultCalendarDays(typeof window === 'undefined' ? 1280 : window.innerWidth)
  );
  const [unitFilter, setUnitFilter] = useState<CalendarUnitFilter>('all');
  const [unitSearch, setUnitSearch] = useState<string>('');
  const [collapsedVillas, setCollapsedVillas] = useState<boolean>(false);
  // Hide the KPI ribbon by default on phones/tablets to give the grid more room
  const [showRibbon, setShowRibbon] = useState<boolean>(
    () => (typeof window === 'undefined' ? true : window.innerWidth >= 1024)
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [kpiFilter, setKpiFilter] = useState<CalendarKpiFilter>('all');
  const [scrollTodaySignal, setScrollTodaySignal] = useState<number>(0);

  // Number of days used in the fullscreen focus view (responsive)
  const fullscreenDays = getDefaultCalendarDays(viewportWidth) === 7 ? 14 : 30;

  const today = todayISO();
  const tomorrow = addDaysISO(today, 1);

  // 1. Live Stats: Available Today via Postgres RPC available_units
  const { data: availableUnits = [] } = useAvailableUnits(today, tomorrow);
  const availableVillasCount = availableUnits.filter((u) => u.kind === 'villa').length;
  const availableRoomsCount = availableUnits.filter((u) => u.kind === 'room').length;

  // 2. Arrivals Today
  const { data: arrivalsToday = [] } = useQuery({
    queryKey: ['calendar-arrivals-today', today],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('bookings')
        .select('unit_id')
        .eq('check_in', today)
        .neq('status', 'cancelled');
      if (error) throw error;
      return (data || []) as { unit_id: number }[];
    },
  });
  const arrivalsCount = arrivalsToday.length;

  // 3. Departures Today
  const { data: departuresToday = [] } = useQuery({
    queryKey: ['calendar-departures-today', today],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('bookings')
        .select('unit_id')
        .eq('check_out', today)
        .neq('status', 'cancelled');
      if (error) throw error;
      return (data || []) as { unit_id: number }[];
    },
  });
  const departuresCount = departuresToday.length;

  // 4. In-House Bookings (Occupied Today)
  const { data: inHouseBookings = [] } = useQuery({
    queryKey: ['calendar-inhouse-today', today],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('booking_overview')
        .select('id, unit_id, unit_kind')
        .lte('check_in', today)
        .gt('check_out', today)
        .in('status', ['confirmed', 'checked_in']);
      if (error) throw error;
      return (data || []) as { id: string; unit_id: number | null; unit_kind: string }[];
    },
  });

  const occupiedVillasCount = inHouseBookings.filter((b) => b.unit_kind === 'villa').length;
  const occupiedRoomsCount = inHouseBookings.filter((b) => b.unit_kind === 'room').length;

  // 5. Unpaid / Balance Due
  const { data: unpaidBookings = [] } = useQuery({
    queryKey: ['calendar-unpaid-today'],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('booking_overview')
        .select('unit_id')
        .gt('balance', 0)
        .in('status', ['confirmed', 'checked_in']);
      if (error) throw error;
      return (data || []) as { unit_id: number | null }[];
    },
  });
  const unpaidCount = unpaidBookings.length;

  const kpiUnitIds = useMemo<Set<number> | null>(() => {
    if (kpiFilter === 'all') return null;
    if (kpiFilter === 'available') return new Set(availableUnits.map((u) => u.id));
    if (kpiFilter === 'occupied') {
      return new Set(
        inHouseBookings.map((b) => b.unit_id).filter((id): id is number => typeof id === 'number')
      );
    }
    if (kpiFilter === 'arrivals') return new Set(arrivalsToday.map((b) => b.unit_id));
    if (kpiFilter === 'departures') return new Set(departuresToday.map((b) => b.unit_id));
    if (kpiFilter === 'unpaid') {
      return new Set(
        unpaidBookings.map((b) => b.unit_id).filter((id): id is number => typeof id === 'number')
      );
    }
    return null;
  }, [kpiFilter, availableUnits, inHouseBookings, arrivalsToday, departuresToday, unpaidBookings]);

  const toggleKpiFilter = (next: CalendarKpiFilter) => {
    setKpiFilter((prev) => (prev === next ? 'all' : next));
  };

  const handlePrev = () => {
    const shift = daysCount === 7 ? -3 : daysCount === 14 ? -7 : -14;
    setStartDate((d) => addDaysISO(d, shift));
  };

  const handleNext = () => {
    const shift = daysCount === 7 ? 3 : daysCount === 14 ? 7 : 14;
    setStartDate((d) => addDaysISO(d, shift));
  };

  const handleToday = () => {
    setStartDate(addDaysISO(todayISO(), -2));
    setScrollTodaySignal((n) => n + 1);
  };

  const handleEnterFullscreen = () => {
    setIsFullscreen(true);
    setDaysCount(fullscreenDays as 7 | 14 | 30);
    setStartDate(todayISO()); // Directly starts with today so the upcoming days are in view!
    try {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } catch {}
  };

  const handleExitFullscreen = () => {
    setIsFullscreen(false);
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {}
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
        handleExitFullscreen();
      }
    };
    const onFsChange = () => {
      if (!document.fullscreenElement && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [isFullscreen]);

  // Ensure OS native fullscreen is exited when navigating away from CalendarPage
  useEffect(() => {
    return () => {
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      } catch {}
    };
  }, []);

  return (
    <div className="space-y-2.5 sm:space-y-3 w-full text-start">
      {/* Page Header with New Booking Action */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-3">
          <h1 className="text-xl sm:text-2xl font-black text-navy tracking-tight">{t('nav.calendar')}</h1>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowRibbon((v) => !v)}
            className="text-xs text-muted hover:text-navy border border-line/60 bg-white shadow-sm"
            title={showRibbon ? t('calendar.hideRibbon') : t('calendar.showRibbon')}
          >
            <span>{showRibbon ? '▲' : '▼'}</span>
            <span>{showRibbon ? t('calendar.hideRibbon') : t('calendar.showRibbon')}</span>
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleEnterFullscreen}
            className="flex-1 sm:flex-none shadow-sm font-bold flex items-center justify-center gap-1.5 border-navy/30 bg-navy/5 text-navy hover:bg-navy hover:text-white transition-all"
            title={t('calendar.fullscreenTooltip')}
          >
            <span className="text-sm">⛶</span>
            <span>{t('calendar.fullscreenPageBtn')}</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate('/bookings/new')}
            className="flex-1 sm:flex-none shadow-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <span>➕</span>
            <span>{t('calendar.newBookingBtn')}</span>
          </Button>
        </div>
      </div>

      {/* Reception Live Status Ribbon (5 clickable 1-tap KPI filters) */}
      {showRibbon && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => toggleKpiFilter('available')}
            className={`text-start p-2.5 rounded-xl border shadow-sm flex items-center justify-between transition-all cursor-pointer ${
              kpiFilter === 'available'
                ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/40'
                : 'bg-white border-line hover:border-navy/40'
            }`}
          >
            <div>
              <div className="text-[11px] text-muted font-semibold">{t('calendar.availableToday')}</div>
              <div className="text-lg font-black text-success font-mono mt-0.5">
                {availableUnits.length}
                <span className="text-[10px] text-muted font-normal ms-1">
                  ({t('calendar.villasCount', { count: availableVillasCount })} • {t('calendar.roomsCount', { count: availableRoomsCount })})
                </span>
              </div>
            </div>
            <span className="text-xl">🟢</span>
          </button>

          <button
            type="button"
            onClick={() => toggleKpiFilter('occupied')}
            className={`text-start p-2.5 rounded-xl border shadow-sm flex items-center justify-between transition-all cursor-pointer ${
              kpiFilter === 'occupied'
                ? 'bg-navy/5 border-navy ring-2 ring-navy/30'
                : 'bg-white border-line hover:border-navy/40'
            }`}
          >
            <div>
              <div className="text-[11px] text-muted font-semibold">{t('calendar.occupiedToday')}</div>
              <div className="text-lg font-black text-navy font-mono mt-0.5">
                {inHouseBookings.length}
                <span className="text-[10px] text-muted font-normal ms-1">
                  ({t('calendar.villasCount', { count: occupiedVillasCount })} • {t('calendar.roomsCount', { count: occupiedRoomsCount })})
                </span>
              </div>
            </div>
            <span className="text-xl">🏠</span>
          </button>

          <button
            type="button"
            onClick={() => toggleKpiFilter('arrivals')}
            className={`text-start p-2.5 rounded-xl border shadow-sm flex items-center justify-between transition-all cursor-pointer ${
              kpiFilter === 'arrivals'
                ? 'bg-gold/15 border-gold ring-2 ring-gold/40'
                : 'bg-white border-line hover:border-navy/40'
            }`}
          >
            <div>
              <div className="text-[11px] text-muted font-semibold">{t('calendar.arrivalsToday')}</div>
              <div className="text-lg font-black text-navy font-mono mt-0.5">
                {arrivalsCount}
              </div>
            </div>
            <span className="text-xl">🧳</span>
          </button>

          <button
            type="button"
            onClick={() => toggleKpiFilter('departures')}
            className={`text-start p-2.5 rounded-xl border shadow-sm flex items-center justify-between transition-all cursor-pointer ${
              kpiFilter === 'departures'
                ? 'bg-stone/50 border-navy/60 ring-2 ring-navy/25'
                : 'bg-white border-line hover:border-navy/40'
            }`}
          >
            <div>
              <div className="text-[11px] text-muted font-semibold">{t('calendar.departuresToday')}</div>
              <div className="text-lg font-black text-muted font-mono mt-0.5">
                {departuresCount}
              </div>
            </div>
            <span className="text-xl">🚪</span>
          </button>

          <button
            type="button"
            onClick={() => toggleKpiFilter('unpaid')}
            className={`text-start p-2.5 rounded-xl border shadow-sm flex items-center justify-between col-span-2 sm:col-span-1 transition-all cursor-pointer ${
              kpiFilter === 'unpaid'
                ? 'bg-rose-50 border-danger ring-2 ring-danger/35'
                : 'bg-white border-line hover:border-danger/50'
            }`}
          >
            <div>
              <div className="text-[11px] text-muted font-semibold">{t('calendar.balanceDueAlert')}</div>
              <div className="text-lg font-black text-danger font-mono mt-0.5">
                {unpaidCount}
              </div>
            </div>
            <span className="text-xl">⚠️</span>
          </button>
        </div>
      )}

      {/* Calendar Toolbar */}
      <CalendarToolbar
        startDate={startDate}
        daysCount={daysCount}
        onPrev={handlePrev}
        onNext={handleNext}
        onToday={handleToday}
        onDaysCountChange={setDaysCount}
        onDateChange={setStartDate}
        unitFilter={unitFilter}
        onUnitFilterChange={setUnitFilter}
        unitSearch={unitSearch}
        onUnitSearchChange={setUnitSearch}
        collapsedVillas={collapsedVillas}
        onToggleCollapseVillas={() => setCollapsedVillas((v) => !v)}
      />

      {/* Interactive drag / touch hint */}
      <div className="px-3 py-1 rounded-lg bg-navy/5 border border-navy/15 text-[11px] font-semibold text-navy flex items-center gap-2">
        <span className="shrink-0">✋</span>
        <span className="hidden lg:inline">{t('calendar.dragHintDesktop')}</span>
        <span className="lg:hidden">{t('calendar.dragHintTouch')}</span>
      </div>

      {/* Grid (unmounted while Fullscreen is open so only one grid exists in the DOM) */}
      {!isFullscreen && (
        <RoomCalendar
          startDate={startDate}
          daysCount={daysCount}
          unitFilter={unitFilter}
          unitSearch={unitSearch}
          collapsedVillas={collapsedVillas}
          kpiFilter={kpiFilter}
          kpiUnitIds={kpiUnitIds}
          onClearKpiFilter={() => setKpiFilter('all')}
          scrollTodaySignal={scrollTodaySignal}
          maxHeightClass={
            showRibbon
              ? 'max-h-[calc(100dvh-390px)] lg:max-h-[calc(100dvh-410px)] xl:max-h-[calc(100dvh-360px)]'
              : 'max-h-[calc(100dvh-290px)] lg:max-h-[calc(100dvh-310px)] xl:max-h-[calc(100dvh-275px)]'
          }
        />
      )}

      {/* Fullscreen Dedicated View (Focus Mode: Responsive on phone, tablet & desktop) */}
      {isFullscreen && (
        <div className="fixed inset-0 z-50 bg-[#F4F6F8] flex flex-col w-screen h-screen h-[100dvh] overflow-hidden text-start">
          {/* Fullscreen Header & Compact Navigation Bar */}
          <div className="bg-navy text-white px-3 sm:px-4 py-2 sm:py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2 shadow-md shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                <span className="text-lg sm:text-xl shrink-0">📅</span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-xs sm:text-base font-black text-white truncate">
                      {t('calendar.fullscreenTitle')}
                    </h2>
                    <span className="text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-gold text-navy font-mono shadow-sm shrink-0">
                      {today}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300 hidden sm:flex items-center gap-2 mt-0.5">
                    <span>{t('calendar.fsAvailableToday')} <b className="text-emerald-400 font-mono">{availableUnits.length}</b></span>
                    <span>•</span>
                    <span>{t('calendar.fsInHouse')} <b className="text-gold-light font-mono">{inHouseBookings.length}</b></span>
                    <span>•</span>
                    <span>{t('calendar.fsArrivals')} <b className="text-white font-mono">{arrivalsCount}</b></span>
                    <span>•</span>
                    <span>{t('calendar.fsDepartures')} <b className="text-slate-300 font-mono">{departuresCount}</b></span>
                  </div>
                </div>
              </div>

              {/* Mobile Exit Button right in top row */}
              <button
                type="button"
                onClick={handleExitFullscreen}
                className="md:hidden flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white text-navy hover:bg-stone transition-all shadow-sm shrink-0"
                title={t('calendar.exitFullscreenTooltip')}
              >
                <span className="text-sm">⤓</span>
                <span>{t('calendar.exitFullscreen')}</span>
              </button>
            </div>

            {/* Quick Navigation Controls in Fullscreen */}
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 md:pb-0">
              <button
                type="button"
                onClick={handlePrev}
                className="px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 shrink-0"
                aria-label={t('calendar.prev')}
              >
                {prevArrow} <span className="hidden sm:inline">{t('calendar.prev')}</span>
              </button>
              <DateInput
                value={startDate}
                onChange={(e) => e.target.value && setStartDate(e.target.value)}
                iconClassName="text-slate-300 hover:text-white"
                className="w-32 sm:w-36 text-xs py-1.5 sm:py-1 px-2 rounded-lg bg-slate-800 text-white border border-slate-700 font-mono shrink-0"
              />
              <button
                type="button"
                onClick={() => {
                  setStartDate(todayISO());
                  setScrollTodaySignal((n) => n + 1);
                }}
                className="px-2.5 py-1.5 sm:py-1 text-xs font-bold rounded-lg bg-gold text-navy hover:bg-gold-light shrink-0"
              >
                {t('calendar.todayBtn')}
              </button>
              <button
                type="button"
                onClick={handleNext}
                className="px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 shrink-0"
                aria-label={t('calendar.next')}
              >
                <span className="hidden sm:inline">{t('calendar.next')}</span> {nextArrow}
              </button>

              {/* 7 / 14 / 30 Days Switcher in Fullscreen */}
              <div className="flex items-center gap-0.5 bg-slate-800 p-0.5 rounded-lg border border-slate-700 shrink-0">
                {([7, 14, 30] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDaysCount(d)}
                    className={`px-2 py-1 text-[11px] font-bold rounded-md transition-colors ${
                      daysCount === d
                        ? 'bg-gold text-navy'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setCollapsedVillas((v) => !v)}
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 shrink-0"
              >
                <span>🏛️</span>
                <span className="hidden sm:inline">{collapsedVillas ? t('calendar.expandVillas') : t('calendar.collapseVillas')}</span>
              </button>

              <button
                type="button"
                onClick={handleExitFullscreen}
                className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-navy hover:bg-stone transition-all shadow-sm ms-1 shrink-0"
                title={t('calendar.exitFullscreenTooltip')}
              >
                <span className="text-sm">⤓</span>
                <span>{t('calendar.exitFullscreen')}</span>
              </button>
            </div>
          </div>

          {/* Fullscreen Sub-bar: Filters & Search */}
          <div className="bg-white px-3 sm:px-4 py-2 border-b border-line flex items-center justify-between gap-2 sm:gap-3 shrink-0 flex-wrap">
            <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
              <div className="flex items-center gap-1 bg-stone/40 p-0.5 rounded-lg border border-line text-xs font-semibold flex-1 sm:flex-none overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setUnitFilter('all')}
                  className={`flex-1 sm:flex-none px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${unitFilter === 'all' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-ink'}`}
                >
                  {t('calendar.filterAll')}
                </button>
                <button
                  type="button"
                  onClick={() => setUnitFilter('villas')}
                  className={`flex-1 sm:flex-none px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${unitFilter === 'villas' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-ink'}`}
                >
                  {t('calendar.filterVillas')}
                </button>
                <button
                  type="button"
                  onClick={() => setUnitFilter('independent')}
                  className={`flex-1 sm:flex-none px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${unitFilter === 'independent' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-ink'}`}
                >
                  {t('calendar.filterIndependent')}
                </button>
              </div>

              <input
                type="search"
                value={unitSearch}
                onChange={(e) => setUnitSearch(e.target.value)}
                placeholder={t('calendar.searchUnit')}
                className="h-8 text-xs px-3 rounded-lg border border-line bg-stone/20 focus:bg-white w-full sm:w-64"
              />
            </div>

            {/* Sources mini legend (dynamic from DB) */}
            <div className="hidden lg:flex items-center gap-3 text-xs text-muted flex-wrap">
              <span className="font-bold text-[11px]">{t('calendar.sourcesLabel')}</span>
              {sources.map((s) => (
                <span key={s.code} className="flex items-center gap-1">
                  <span
                    className="w-2.5 h-2.5 rounded-full inline-block"
                    style={{ backgroundColor: s.color }}
                  />
                  {s.label}
                </span>
              ))}
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded bg-muted/40" />
                {t('calendar.maintenanceLabel')}
              </span>
            </div>
          </div>

          {/* Fullscreen Calendar Grid Container */}
          <div className="flex-1 min-h-0 overflow-hidden p-1.5 sm:p-3 bg-white flex flex-col">
            <RoomCalendar
              startDate={startDate}
              daysCount={daysCount}
              unitFilter={unitFilter}
              unitSearch={unitSearch}
              collapsedVillas={collapsedVillas}
              kpiFilter={kpiFilter}
              kpiUnitIds={kpiUnitIds}
              onClearKpiFilter={() => setKpiFilter('all')}
              scrollTodaySignal={scrollTodaySignal}
              maxHeightClass="h-full max-h-full"
            />
          </div>
        </div>
      )}
    </div>
  );
};
