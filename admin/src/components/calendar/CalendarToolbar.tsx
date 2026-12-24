import React, { useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import { useBookingSources } from '../../api/bookings';
import { Input } from '../ui/Input';

export type CalendarUnitFilter = 'all' | 'villas' | 'independent';

export interface CalendarToolbarProps {
  startDate: string;
  daysCount: 7 | 14 | 30;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onDaysCountChange: (days: 7 | 14 | 30) => void;
  onDateChange: (date: string) => void;
  unitFilter: CalendarUnitFilter;
  onUnitFilterChange: (filter: CalendarUnitFilter) => void;
  unitSearch: string;
  onUnitSearchChange: (search: string) => void;
  collapsedVillas: boolean;
  onToggleCollapseVillas: () => void;
  onFullscreen?: () => void;
}

const segmentClass = (active: boolean) =>
  `flex-1 sm:flex-none px-3 py-2 sm:py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
    active ? 'bg-navy text-white shadow-xs' : 'text-muted hover:text-ink'
  }`;

export const CalendarToolbar: React.FC<CalendarToolbarProps> = ({
  startDate,
  daysCount,
  onPrev,
  onNext,
  onToday,
  onDaysCountChange,
  onDateChange,
  unitFilter,
  onUnitFilterChange,
  unitSearch,
  onUnitSearchChange,
  collapsedVillas,
  onToggleCollapseVillas,
  onFullscreen,
}) => {
  const { t } = useI18n();
  const { data: sources = [] } = useBookingSources();
  const [isLegendOpen, setIsLegendOpen] = useState(false);

  const navBtn =
    'min-h-10 sm:min-h-0 px-3 sm:px-2.5 py-2 sm:py-1 text-xs font-semibold rounded-lg border border-line bg-white hover:bg-stone/50 text-navy transition shadow-xs active:scale-[0.98]';

  return (
    <div className="bg-white p-2.5 sm:p-3 rounded-xl border border-line shadow-xs space-y-2 text-start">
      {/* Top Row: Date Navigation & Day Count Range & Collapse Button */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 min-w-0">
          {/* Navigation Group */}
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={onPrev} className={`${navBtn} shrink-0`}>
              ◀ <span className="hidden sm:inline">{t('calendar.prev')}</span>
            </button>
            <Input
              type="date"
              value={startDate}
              onChange={(e) => e.target.value && onDateChange(e.target.value)}
              className="flex-1 min-w-0 sm:w-36 sm:flex-none text-xs py-2 sm:py-1 px-2.5 font-mono"
              title={t('calendar.jumpToDate')}
            />
            <button
              type="button"
              onClick={onToday}
              className="min-h-10 sm:min-h-0 px-3 sm:px-2.5 py-2 sm:py-1 text-xs font-bold rounded-lg bg-gold/20 text-navy hover:bg-gold/40 border border-gold/40 transition shrink-0"
            >
              {t('calendar.todayBtn')}
            </button>
            <button type="button" onClick={onNext} className={`${navBtn} shrink-0`}>
              <span className="hidden sm:inline">{t('calendar.next')}</span> ▶
            </button>
          </div>

          {/* 7 / 14 / 30 Days Selector */}
          <div className="flex items-center gap-1 bg-stone/40 p-1 rounded-lg border border-line">
            <button type="button" onClick={() => onDaysCountChange(7)} className={segmentClass(daysCount === 7)}>
              {t('calendar.days7')}
            </button>
            <button type="button" onClick={() => onDaysCountChange(14)} className={segmentClass(daysCount === 14)}>
              {t('calendar.days14')}
            </button>
            <button type="button" onClick={() => onDaysCountChange(30)} className={segmentClass(daysCount === 30)}>
              {t('calendar.days30')}
            </button>
          </div>
        </div>

        {/* Villa Collapse/Expand Toggle & Fullscreen Button */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleCollapseVillas}
            className="flex-1 sm:flex-none min-h-10 sm:min-h-0 px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-lg border border-line bg-stone/30 hover:bg-stone/60 text-navy transition flex items-center justify-center gap-1.5 shadow-xs"
          >
            <span>🏛️</span>
            <span>{collapsedVillas ? t('calendar.expandVillas') : t('calendar.collapseVillas')}</span>
          </button>

          {onFullscreen && (
            <button
              type="button"
              onClick={onFullscreen}
              className="flex-1 sm:flex-none min-h-10 sm:min-h-0 px-3.5 py-2 sm:py-1.5 text-xs font-bold rounded-lg bg-navy text-white hover:bg-navy-light transition flex items-center justify-center gap-1.5 shadow-xs"
              title={t('calendar.fullscreenTooltip')}
            >
              <span className="text-sm">⛶</span>
              <span>{t('calendar.fullscreenBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Second Row: Filters, Search, and Source Legend */}
      <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3 pt-2 border-t border-line/60">
        {/* Left: Unit Filter Tabs & Search */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
          <div className="flex items-center gap-1 bg-stone/30 p-1 rounded-lg border border-line overflow-x-auto">
            <button type="button" onClick={() => onUnitFilterChange('all')} className={segmentClass(unitFilter === 'all')}>
              {t('calendar.filterAll')}
            </button>
            <button type="button" onClick={() => onUnitFilterChange('villas')} className={segmentClass(unitFilter === 'villas')}>
              {t('calendar.filterVillas')}
            </button>
            <button
              type="button"
              onClick={() => onUnitFilterChange('independent')}
              className={segmentClass(unitFilter === 'independent')}
            >
              {t('calendar.filterIndependent')}
            </button>
          </div>

          <div className="w-full sm:w-64">
            <Input
              type="search"
              value={unitSearch}
              onChange={(e) => onUnitSearchChange(e.target.value)}
              placeholder={t('calendar.searchUnit')}
              className="text-xs py-2 sm:py-1"
            />
          </div>
        </div>

        {/* Right: Sources Legend (collapsible on phones & tablets) */}
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => setIsLegendOpen((v) => !v)}
            className="xl:hidden w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-stone/20 border border-line/60 text-xs font-bold text-muted"
            aria-expanded={isLegendOpen}
          >
            <span className="flex items-center gap-2">
              <span className="flex items-center -space-x-1 rtl:space-x-reverse">
                {sources.slice(0, 5).map((s) => (
                  <span
                    key={s.code}
                    className="w-3 h-3 rounded-full ring-2 ring-white inline-block"
                    style={{ backgroundColor: s.color }}
                  />
                ))}
              </span>
              <span>{t('calendar.sourceLegend')}</span>
            </span>
            <span>{isLegendOpen ? '▲' : '▼'}</span>
          </button>

          <div
            className={`${
              isLegendOpen ? 'flex' : 'hidden'
            } xl:flex items-center gap-x-3 gap-y-1.5 flex-wrap text-xs bg-stone/20 p-2 rounded-lg border border-line/50 mt-2 xl:mt-0`}
          >
            <span className="hidden xl:inline text-muted font-bold text-[11px]">{t('calendar.sourceLegend')}:</span>
            {sources.map((s) => (
              <div key={s.code} className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block shadow-xs"
                  style={{ backgroundColor: s.color }}
                />
                <span className="text-ink font-medium text-[11px]">{s.label}</span>
              </div>
            ))}
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded bg-muted/40 border border-muted/60 inline-block" />
              <span className="text-muted text-[11px]">{t('unitStatus.blocked')}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
