import { describe, expect, it } from 'vitest';
import { getCalendarDensity, getCalendarLayout, getDefaultCalendarDays } from './calendarLayout';

describe('calendarLayout', () => {
  it('detects phone / tablet / desktop densities', () => {
    expect(getCalendarDensity(375)).toBe('phone');
    expect(getCalendarDensity(639)).toBe('phone');
    expect(getCalendarDensity(768)).toBe('tablet');
    expect(getCalendarDensity(1023)).toBe('tablet');
    expect(getCalendarDensity(1280)).toBe('desktop');
  });

  it('picks sensible default day ranges per device', () => {
    expect(getDefaultCalendarDays(390)).toBe(7);
    expect(getDefaultCalendarDays(820)).toBe(14);
    expect(getDefaultCalendarDays(1440)).toBe(30);
  });

  it('computes explicit widths so day columns never collapse', () => {
    const phone = getCalendarLayout(390, 30);
    expect(phone.unitColWidth).toBe(118);
    expect(phone.dayColWidth).toBeGreaterThanOrEqual(40);
    expect(phone.tableMinWidth).toBe(phone.unitColWidth + phone.dayColWidth * 30);

    const tablet = getCalendarLayout(768, 14);
    expect(tablet.dayColWidth).toBeGreaterThan(getCalendarLayout(390, 14).dayColWidth);
    expect(tablet.rowHeight).toBeGreaterThanOrEqual(44);

    const desktop = getCalendarLayout(1440, 7);
    expect(desktop.unitColWidth).toBe(210);
    expect(desktop.dayColWidth).toBe(110);
  });
});
