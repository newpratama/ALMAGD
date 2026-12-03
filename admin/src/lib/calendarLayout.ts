export type CalendarDensity = 'phone' | 'tablet' | 'desktop';
export type CalendarDays = 7 | 14 | 30;

export interface CalendarLayout {
  density: CalendarDensity;
  /** Width in px of the sticky unit-name column. */
  unitColWidth: number;
  /** Width in px of each day column. */
  dayColWidth: number;
  /** Row height in px (touch-friendly on phones & tablets). */
  rowHeight: number;
  /** Total min table width in px (unit column + all day columns). */
  tableMinWidth: number;
}

export function getCalendarDensity(viewportWidth: number): CalendarDensity {
  if (viewportWidth < 640) return 'phone';
  if (viewportWidth < 1024) return 'tablet';
  return 'desktop';
}

/** Sensible default number of visible days for the current screen size. */
export function getDefaultCalendarDays(viewportWidth: number): CalendarDays {
  const density = getCalendarDensity(viewportWidth);
  if (density === 'phone') return 7;
  if (density === 'tablet') return 14;
  return 30;
}

const DAY_COL_WIDTHS: Record<CalendarDensity, Record<CalendarDays, number>> = {
  phone: { 7: 60, 14: 50, 30: 42 },
  tablet: { 7: 96, 14: 64, 30: 48 },
  desktop: { 7: 110, 14: 68, 30: 44 },
};

const UNIT_COL_WIDTHS: Record<CalendarDensity, number> = {
  phone: 118,
  tablet: 158,
  desktop: 210,
};

const ROW_HEIGHTS: Record<CalendarDensity, number> = {
  phone: 48,
  tablet: 46,
  desktop: 44,
};

/**
 * Computes explicit pixel widths so the grid never collapses/overlaps on narrow screens
 * (the container scrolls horizontally instead, with a sticky unit column).
 */
export function getCalendarLayout(viewportWidth: number, daysCount: CalendarDays): CalendarLayout {
  const density = getCalendarDensity(viewportWidth);
  const unitColWidth = UNIT_COL_WIDTHS[density];
  const dayColWidth = DAY_COL_WIDTHS[density][daysCount];
  return {
    density,
    unitColWidth,
    dayColWidth,
    rowHeight: ROW_HEIGHTS[density],
    tableMinWidth: unitColWidth + dayColWidth * daysCount,
  };
}
