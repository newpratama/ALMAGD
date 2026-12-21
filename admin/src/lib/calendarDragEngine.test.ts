import { describe, expect, it } from 'vitest';
import {
  calculateCalendarActionPricing,
  checkCalendarDropConflict,
  computeDeltaDaysFromOffset,
  isBookingDraggable,
  isBookingResizable,
  resolveCalendarDropProposal,
} from './calendarDragEngine';
import type { Unit } from '../api/units';
import type { CalendarBookingDetails, CalendarOccupancyItem } from '../api/calendar';

const villa1: Unit = {
  id: 1,
  name: 'Villa 1',
  kind: 'villa',
  parent_id: null,
  group_label: 'Villa 1',
  sort_order: 10,
  default_rate: 1500000,
  active: true,
};

const v1Room1: Unit = {
  id: 2,
  name: 'Villa 1 - Kamar 1',
  kind: 'room',
  parent_id: 1,
  group_label: 'Villa 1',
  sort_order: 11,
  default_rate: 400000,
  active: true,
};

const v1Room2: Unit = {
  id: 3,
  name: 'Villa 1 - Kamar 2',
  kind: 'room',
  parent_id: 1,
  group_label: 'Villa 1',
  sort_order: 12,
  default_rate: 500000,
  active: true,
};

const kamarLepas1: Unit = {
  id: 101,
  name: 'Kamar Lepas 1',
  kind: 'room',
  parent_id: null,
  group_label: 'Kamar Lepas',
  sort_order: 1001,
  default_rate: 350000,
  active: true,
};

const inactiveRoom: Unit = {
  id: 102,
  name: 'Kamar Lepas 2',
  kind: 'room',
  parent_id: null,
  group_label: 'Kamar Lepas',
  sort_order: 1002,
  default_rate: 350000,
  active: false,
};

const allUnits: Unit[] = [villa1, v1Room1, v1Room2, kamarLepas1, inactiveRoom];

function makeBooking(overrides: Partial<CalendarBookingDetails> = {}): CalendarBookingDetails {
  return {
    id: 'b-1',
    code: 'B00001',
    status: 'confirmed',
    source_code: 'walk_in',
    unit_id: v1Room1.id,
    check_in: '2026-12-10',
    check_out: '2026-12-12',
    nights: 2,
    adults: 2,
    children: 0,
    total_amount: 800000,
    paid: 400000,
    balance: 400000,
    notes: null,
    ota_reference: null,
    due_date: null,
    guests: { full_name: 'Ahmad', phone: null, tags: [] },
    ...overrides,
  };
}

describe('calendarDragEngine', () => {
  it('checks draggable and resizable states accurately', () => {
    const confirmed = makeBooking({ status: 'confirmed', check_out: '2026-12-12' });
    const checkedIn = makeBooking({ status: 'checked_in', check_out: '2026-12-12' });
    const checkedOut = makeBooking({ status: 'checked_out', check_out: '2026-12-12' });
    const cancelled = makeBooking({ status: 'cancelled', check_out: '2026-12-12' });

    expect(isBookingDraggable(confirmed, false)).toBe(true);
    expect(isBookingDraggable(checkedIn, false)).toBe(true);
    expect(isBookingDraggable(confirmed, true)).toBe(false); // villa child pattern
    expect(isBookingDraggable(checkedOut, false)).toBe(false);
    expect(isBookingDraggable(cancelled, false)).toBe(false);

    expect(isBookingResizable(confirmed, false, '2026-12-15')).toBe(true);
    expect(isBookingResizable(checkedIn, false, '2026-12-12')).toBe(true);
    expect(isBookingResizable(checkedIn, false, '2026-12-11')).toBe(false); // checkout edge clipped
    expect(isBookingResizable(checkedIn, true, '2026-12-15')).toBe(false);
    expect(isBookingResizable(checkedOut, false, '2026-12-15')).toBe(false);
  });

  it('computes RTL and LTR day offsets correctly', () => {
    // LTR (Indonesian): dragging right (+120px) with 60px columns -> +2 days
    expect(computeDeltaDaysFromOffset(120, 60, false)).toBe(2);
    expect(computeDeltaDaysFromOffset(-120, 60, false)).toBe(-2);

    // RTL (Arabic): dragging left (-120px) with 60px columns -> +2 days (forward in time)
    expect(computeDeltaDaysFromOffset(-120, 60, true)).toBe(2);
    expect(computeDeltaDaysFromOffset(120, 60, true)).toBe(-2);
    expect(computeDeltaDaysFromOffset(10, 60, true)).toBe(0);
  });

  it('detects villa/room hierarchy overlaps, blocks, and inactive units', () => {
    const occupancy: CalendarOccupancyItem[] = [
      {
        id: 1,
        room_id: v1Room1.id,
        stay: '[2026-12-10,2026-12-12)',
        booking_id: 'b-other',
        block_id: null,
        bookings: makeBooking({ id: 'b-other', code: 'B00099', unit_id: v1Room1.id }),
        unit_blocks: null,
      },
      {
        id: 2,
        room_id: kamarLepas1.id,
        stay: '[2026-12-14,2026-12-16)',
        booking_id: null,
        block_id: 'blk-1',
        bookings: null,
        unit_blocks: { id: 'blk-1', unit_id: kamarLepas1.id, reason: 'AC repair' },
      },
    ];

    // Inactive unit
    expect(
      checkCalendarDropConflict({
        bookingId: 'b-self',
        targetUnit: inactiveRoom,
        newCheckIn: '2026-12-10',
        newCheckOut: '2026-12-12',
        allUnits,
        occupancy,
      })
    ).toEqual({ reason: 'unit_inactive' });

    // Whole villa conflicts with occupied child room
    expect(
      checkCalendarDropConflict({
        bookingId: 'b-self',
        targetUnit: villa1,
        newCheckIn: '2026-12-11',
        newCheckOut: '2026-12-13',
        allUnits,
        occupancy,
      })
    ).toMatchObject({ reason: 'overlap_booking', conflictCode: 'B00099' });

    // Same checkout/checkin boundary (back-to-back) does NOT conflict
    expect(
      checkCalendarDropConflict({
        bookingId: 'b-self',
        targetUnit: villa1,
        newCheckIn: '2026-12-12',
        newCheckOut: '2026-12-14',
        allUnits,
        occupancy,
      })
    ).toBeNull();

    // Maintenance block overlap
    expect(
      checkCalendarDropConflict({
        bookingId: 'b-self',
        targetUnit: kamarLepas1,
        newCheckIn: '2026-12-15',
        newCheckOut: '2026-12-17',
        allUnits,
        occupancy,
      })
    ).toMatchObject({ reason: 'overlap_block', conflictReason: 'AC repair' });

    // Self booking ignored
    expect(
      checkCalendarDropConflict({
        bookingId: 'b-other',
        targetUnit: v1Room1,
        newCheckIn: '2026-12-11',
        newCheckOut: '2026-12-13',
        allUnits,
        occupancy,
      })
    ).toBeNull();
  });

  it('classifies all confirmed and checked_in operations accurately', () => {
    const confirmed = makeBooking({ status: 'confirmed' });
    const checkedIn = makeBooking({ status: 'checked_in' });

    // REASSIGN_UNIT
    expect(
      resolveCalendarDropProposal({
        mode: 'move',
        booking: confirmed,
        sourceUnit: v1Room1,
        targetUnit: v1Room2,
        deltaDays: 0,
        allUnits,
        occupancy: [],
      })
    ).toMatchObject({
      actionType: 'REASSIGN_UNIT',
      newCheckIn: '2026-12-10',
      newCheckOut: '2026-12-12',
      conflict: null,
    });

    // MODIFY_DATES (preserving nights)
    expect(
      resolveCalendarDropProposal({
        mode: 'move',
        booking: confirmed,
        sourceUnit: v1Room1,
        targetUnit: v1Room1,
        deltaDays: 3,
        allUnits,
        occupancy: [],
      })
    ).toMatchObject({
      actionType: 'MODIFY_DATES',
      newCheckIn: '2026-12-13',
      newCheckOut: '2026-12-15',
      newNights: 2,
    });

    // MODIFY_AND_ASSIGN
    expect(
      resolveCalendarDropProposal({
        mode: 'move',
        booking: confirmed,
        sourceUnit: v1Room1,
        targetUnit: v1Room2,
        deltaDays: -2,
        allUnits,
        occupancy: [],
      })
    ).toMatchObject({
      actionType: 'MODIFY_AND_ASSIGN',
      newCheckIn: '2026-12-08',
      newCheckOut: '2026-12-10',
      newNights: 2,
    });

    // MOVE_STAY (checked_in ignores horizontal drift)
    expect(
      resolveCalendarDropProposal({
        mode: 'move',
        booking: checkedIn,
        sourceUnit: v1Room1,
        targetUnit: v1Room2,
        deltaDays: 5,
        allUnits,
        occupancy: [],
      })
    ).toMatchObject({
      actionType: 'MOVE_STAY',
      newCheckIn: '2026-12-10',
      newCheckOut: '2026-12-12',
      newNights: 2,
    });

    // EXTEND_STAY via resize-end for BOTH checked_in and confirmed
    expect(
      resolveCalendarDropProposal({
        mode: 'resize-end',
        booking: checkedIn,
        sourceUnit: v1Room1,
        targetUnit: v1Room2,
        deltaDays: 2,
        allUnits,
        occupancy: [],
      })
    ).toMatchObject({
      actionType: 'EXTEND_STAY',
      targetUnit: v1Room1, // locked to sourceUnit
      newCheckIn: '2026-12-10',
      newCheckOut: '2026-12-14',
      newNights: 4,
    });

    expect(
      resolveCalendarDropProposal({
        mode: 'resize-end',
        booking: confirmed,
        sourceUnit: v1Room1,
        targetUnit: v1Room1,
        deltaDays: 1,
        allUnits,
        occupancy: [],
      })
    ).toMatchObject({
      actionType: 'EXTEND_STAY',
      newCheckOut: '2026-12-13',
      newNights: 3,
    });

    // Checked-in cannot shorten via resize-end
    expect(
      resolveCalendarDropProposal({
        mode: 'resize-end',
        booking: checkedIn,
        sourceUnit: v1Room1,
        targetUnit: v1Room1,
        deltaDays: -1,
        allUnits,
        occupancy: [],
      }).actionType
    ).toBe('NONE');

    // Confirmed can shorten while >= 1 night
    expect(
      resolveCalendarDropProposal({
        mode: 'resize-end',
        booking: confirmed,
        sourceUnit: v1Room1,
        targetUnit: v1Room1,
        deltaDays: -1,
        allUnits,
        occupancy: [],
      })
    ).toMatchObject({
      actionType: 'MODIFY_DATES',
      newCheckOut: '2026-12-11',
      newNights: 1,
    });
  });

  it('calculates pricing suggestions properly for walk-in vs OTA bookings', () => {
    // Walk-in reassigned from 400k room (800k total) to 500k room -> suggests 1,000,000
    const walkInReassign = resolveCalendarDropProposal({
      mode: 'move',
      booking: makeBooking({ source_code: 'walk_in', total_amount: 800000 }),
      sourceUnit: v1Room1,
      targetUnit: v1Room2,
      deltaDays: 0,
      allUnits,
      occupancy: [],
    });
    expect(calculateCalendarActionPricing(walkInReassign)).toMatchObject({
      currentTotal: 800000,
      currentNightlyRate: 400000,
      targetUnitRate: 500000,
      recalculatedTotal: 1000000,
      defaultMode: 'recalculate',
      isOta: false,
    });

    // OTA reassigned to 500k room -> defaults to keeping net bank payout
    const otaReassign = resolveCalendarDropProposal({
      mode: 'move',
      booking: makeBooking({ source_code: 'booking', total_amount: 800000 }),
      sourceUnit: v1Room1,
      targetUnit: v1Room2,
      deltaDays: 0,
      allUnits,
      occupancy: [],
    });
    expect(calculateCalendarActionPricing(otaReassign)).toMatchObject({
      recalculatedTotal: 1000000,
      defaultMode: 'keep',
      isOta: true,
    });

    // Extend stay by +2 nights -> calculates both current-rate and unit-rate extra charge
    const extendProposal = resolveCalendarDropProposal({
      mode: 'resize-end',
      booking: makeBooking({ source_code: 'walk_in', total_amount: 800000 }),
      sourceUnit: v1Room2, // default_rate 500k
      targetUnit: v1Room2,
      deltaDays: 2,
      allUnits,
      occupancy: [],
    });
    expect(calculateCalendarActionPricing(extendProposal)).toMatchObject({
      extraNights: 2,
      currentNightlyRate: 400000,
      targetUnitRate: 500000,
      extraChargeAtCurrentRate: 800000,
      extraChargeAtUnitRate: 1000000,
      recalculatedTotal: 1600000,
      defaultMode: 'recalculate',
    });
  });
});
