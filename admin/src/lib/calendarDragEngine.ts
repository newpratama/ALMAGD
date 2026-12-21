import { addDaysISO, nightsBetween, parseDateRange } from './dates';
import { hasUnitHierarchyConflict, isOtaSource } from './bookingHelpers';
import type { Unit } from '../api/units';
import type { CalendarBookingDetails, CalendarOccupancyItem } from '../api/calendar';

export type CalendarDragActionType =
  | 'REASSIGN_UNIT'
  | 'MOVE_STAY'
  | 'MODIFY_DATES'
  | 'MODIFY_AND_ASSIGN'
  | 'EXTEND_STAY'
  | 'NONE'
  | 'INVALID';

export type CalendarDragMode = 'move' | 'resize-end';

export interface CalendarDropConflict {
  reason:
    | 'unit_inactive'
    | 'overlap_booking'
    | 'overlap_block'
    | 'invalid_status'
    | 'invalid_dates'
    | 'checkin_locked';
  conflictCode?: string;
  conflictGuest?: string;
  conflictReason?: string;
}

export interface CalendarProposedAction {
  actionType: CalendarDragActionType;
  booking: CalendarBookingDetails;
  sourceUnit: Unit;
  targetUnit: Unit;
  originalCheckIn: string;
  originalCheckOut: string;
  newCheckIn: string;
  newCheckOut: string;
  originalNights: number;
  newNights: number;
  deltaDays: number;
  conflict: CalendarDropConflict | null;
}

export type CalendarPricingMode = 'keep' | 'recalculate' | 'custom';

export interface CalendarPricingPreview {
  currentTotal: number;
  originalNights: number;
  newNights: number;
  extraNights: number;
  currentNightlyRate: number;
  targetUnitRate: number;
  keepTotal: number;
  recalculatedTotal: number;
  extraChargeAtCurrentRate: number;
  extraChargeAtUnitRate: number;
  defaultMode: CalendarPricingMode;
  isOta: boolean;
}

/**
 * Only non-pattern bars for `confirmed` or `checked_in` bookings can be dragged.
 * Whole-villa bookings must be dragged from their parent villa row.
 */
export function isBookingDraggable(
  booking: CalendarBookingDetails | null | undefined,
  isVillaPattern: boolean
): boolean {
  if (!booking || isVillaPattern) return false;
  return booking.status === 'confirmed' || booking.status === 'checked_in';
}

/**
 * Checkout-edge resize handle (`EXTEND_STAY` / shorten confirmed) is enabled for both
 * `confirmed` and `checked_in` bookings whenever the real check-out edge is visible in range.
 */
export function isBookingResizable(
  booking: CalendarBookingDetails | null | undefined,
  isVillaPattern: boolean,
  visibleEndDate: string
): boolean {
  if (!isBookingDraggable(booking, isVillaPattern) || !booking) return false;
  if (!booking.check_out || !visibleEndDate) return false;
  return booking.check_out <= visibleEndDate;
}

/**
 * Converts horizontal pointer offset (px) to calendar day shift while respecting RTL/LTR.
 * In RTL (Arabic), dragging left moves forward in time (+days); in LTR (Indonesian), dragging right does.
 */
export function computeDeltaDaysFromOffset(
  deltaX: number,
  dayColWidth: number,
  isRtl: boolean
): number {
  const dirSign = isRtl ? -1 : 1;
  const raw = (deltaX * dirSign) / Math.max(1, dayColWidth);
  const rounded = Math.round(raw);
  return rounded === 0 ? 0 : rounded;
}

/**
 * Client-side conflict detector mirroring Postgres `room_occupancy` exclusion constraint
 * and Villa <-> Room hierarchy rules.
 */
export function checkCalendarDropConflict(params: {
  bookingId: string;
  targetUnit: Unit;
  newCheckIn: string;
  newCheckOut: string;
  allUnits: Unit[];
  occupancy: CalendarOccupancyItem[];
}): CalendarDropConflict | null {
  const { bookingId, targetUnit, newCheckIn, newCheckOut, allUnits, occupancy } = params;

  if (!targetUnit.active) {
    return { reason: 'unit_inactive' };
  }

  if (!newCheckIn || !newCheckOut || newCheckOut <= newCheckIn) {
    return { reason: 'invalid_dates' };
  }

  const unitsById = new Map<number, Unit>();
  for (const u of allUnits) {
    unitsById.set(u.id, u);
  }

  for (const item of occupancy) {
    if (item.booking_id && item.booking_id === bookingId) continue;

    let itemStart: string;
    let itemEnd: string;
    try {
      const range = parseDateRange(item.stay);
      itemStart = range.start;
      itemEnd = range.end;
    } catch {
      continue;
    }

    // Half-open [start, end) overlap check
    const overlaps = itemStart < newCheckOut && itemEnd > newCheckIn;
    if (!overlaps) continue;

    const occRoom = unitsById.get(item.room_id) || {
      id: item.room_id,
      parent_id: null,
    };
    const bookingOwnerUnit =
      item.bookings?.unit_id !== undefined ? unitsById.get(item.bookings.unit_id) : undefined;
    const blockOwnerUnit =
      item.unit_blocks?.unit_id !== undefined ? unitsById.get(item.unit_blocks.unit_id) : undefined;

    const conflicts =
      hasUnitHierarchyConflict(targetUnit, occRoom) ||
      (bookingOwnerUnit ? hasUnitHierarchyConflict(targetUnit, bookingOwnerUnit) : false) ||
      (blockOwnerUnit ? hasUnitHierarchyConflict(targetUnit, blockOwnerUnit) : false);

    if (!conflicts) continue;

    if (item.block_id || item.unit_blocks) {
      return {
        reason: 'overlap_block',
        conflictReason: item.unit_blocks?.reason || undefined,
      };
    }

    if (item.bookings) {
      return {
        reason: 'overlap_booking',
        conflictCode: item.bookings.code,
        conflictGuest: item.bookings.guests?.full_name || undefined,
      };
    }

    return { reason: 'overlap_booking' };
  }

  return null;
}

/**
 * Classifies a calendar drag or resize gesture into an explicit hotel operation
 * and computes live conflict information.
 */
export function resolveCalendarDropProposal(params: {
  mode: CalendarDragMode;
  booking: CalendarBookingDetails;
  sourceUnit: Unit;
  targetUnit: Unit;
  deltaDays: number;
  allUnits: Unit[];
  occupancy: CalendarOccupancyItem[];
}): CalendarProposedAction {
  const { mode, booking, sourceUnit, targetUnit, deltaDays, allUnits, occupancy } = params;

  const originalCheckIn = booking.check_in;
  const originalCheckOut = booking.check_out;
  const originalNights = Math.max(1, nightsBetween(originalCheckIn, originalCheckOut));

  const buildBase = (
    overrides: Partial<CalendarProposedAction> & {
      actionType: CalendarDragActionType;
      effectiveTarget?: Unit;
      newCheckIn?: string;
      newCheckOut?: string;
      conflict?: CalendarDropConflict | null;
    }
  ): CalendarProposedAction => {
    const effUnit = overrides.effectiveTarget || targetUnit;
    const nIn = overrides.newCheckIn || originalCheckIn;
    const nOut = overrides.newCheckOut || originalCheckOut;
    const nNights = nIn && nOut && nOut > nIn ? nightsBetween(nIn, nOut) : 0;
    return {
      actionType: overrides.actionType,
      booking,
      sourceUnit,
      targetUnit: effUnit,
      originalCheckIn,
      originalCheckOut,
      newCheckIn: nIn,
      newCheckOut: nOut,
      originalNights,
      newNights: nNights,
      deltaDays,
      conflict: overrides.conflict ?? null,
    };
  };

  if (booking.status !== 'confirmed' && booking.status !== 'checked_in') {
    return buildBase({
      actionType: 'INVALID',
      conflict: { reason: 'invalid_status' },
    });
  }

  if (mode === 'resize-end') {
    if (deltaDays === 0) {
      return buildBase({
        actionType: 'NONE',
        effectiveTarget: sourceUnit,
      });
    }

    const rawNewCheckOut = addDaysISO(originalCheckOut, deltaDays);

    if (booking.status === 'checked_in') {
      // In-house guests can only extend forward via calendar resize handle.
      if (deltaDays < 0) {
        return buildBase({
          actionType: 'NONE',
          effectiveTarget: sourceUnit,
        });
      }
      const conflict = checkCalendarDropConflict({
        bookingId: booking.id,
        targetUnit: sourceUnit,
        newCheckIn: originalCheckIn,
        newCheckOut: rawNewCheckOut,
        allUnits,
        occupancy,
      });
      return buildBase({
        actionType: 'EXTEND_STAY',
        effectiveTarget: sourceUnit,
        newCheckIn: originalCheckIn,
        newCheckOut: rawNewCheckOut,
        conflict,
      });
    }

    // Confirmed booking resize: extend forward or shorten (stay >= 1 night).
    if (rawNewCheckOut <= originalCheckIn) {
      return buildBase({
        actionType: 'INVALID',
        effectiveTarget: sourceUnit,
        newCheckIn: originalCheckIn,
        newCheckOut: rawNewCheckOut,
        conflict: { reason: 'invalid_dates' },
      });
    }

    const actionType: CalendarDragActionType =
      deltaDays > 0 ? 'EXTEND_STAY' : 'MODIFY_DATES';
    const conflict = checkCalendarDropConflict({
      bookingId: booking.id,
      targetUnit: sourceUnit,
      newCheckIn: originalCheckIn,
      newCheckOut: rawNewCheckOut,
      allUnits,
      occupancy,
    });

    return buildBase({
      actionType,
      effectiveTarget: sourceUnit,
      newCheckIn: originalCheckIn,
      newCheckOut: rawNewCheckOut,
      conflict,
    });
  }

  // mode === 'move'
  if (booking.status === 'checked_in') {
    // In-house guests are locked to their stay dates during vertical drag -> clean MOVE_STAY.
    if (targetUnit.id === sourceUnit.id) {
      return buildBase({
        actionType: 'NONE',
        effectiveTarget: sourceUnit,
      });
    }

    const conflict = checkCalendarDropConflict({
      bookingId: booking.id,
      targetUnit,
      newCheckIn: originalCheckIn,
      newCheckOut: originalCheckOut,
      allUnits,
      occupancy,
    });

    return buildBase({
      actionType: 'MOVE_STAY',
      effectiveTarget: targetUnit,
      newCheckIn: originalCheckIn,
      newCheckOut: originalCheckOut,
      conflict,
    });
  }

  // confirmed booking move
  const newCheckIn = addDaysISO(originalCheckIn, deltaDays);
  const newCheckOut = addDaysISO(originalCheckOut, deltaDays);
  const unitChanged = targetUnit.id !== sourceUnit.id;
  const datesChanged = deltaDays !== 0;

  if (!unitChanged && !datesChanged) {
    return buildBase({
      actionType: 'NONE',
      effectiveTarget: sourceUnit,
    });
  }

  const actionType: CalendarDragActionType =
    unitChanged && !datesChanged
      ? 'REASSIGN_UNIT'
      : !unitChanged && datesChanged
      ? 'MODIFY_DATES'
      : 'MODIFY_AND_ASSIGN';

  const conflict = checkCalendarDropConflict({
    bookingId: booking.id,
    targetUnit,
    newCheckIn,
    newCheckOut,
    allUnits,
    occupancy,
  });

  return buildBase({
    actionType,
    effectiveTarget: targetUnit,
    newCheckIn,
    newCheckOut,
    conflict,
  });
}

/**
 * Computes professional pricing suggestions for the proposed calendar operation.
 * Protects OTA net payouts by defaulting to keeping current price on unit/date shifts
 * while clearly calculating extra charges for extensions.
 */
export function calculateCalendarActionPricing(
  proposal: CalendarProposedAction
): CalendarPricingPreview {
  const isOta = isOtaSource(proposal.booking.source_code);
  const currentTotal = Math.max(0, Math.round(Number(proposal.booking.total_amount || 0)));
  const originalNights = Math.max(1, proposal.originalNights);
  const newNights = Math.max(1, proposal.newNights || originalNights);
  const currentNightlyRate = Math.round(currentTotal / originalNights);
  const targetUnitRate = Math.max(0, Math.round(Number(proposal.targetUnit.default_rate || 0)));
  const extraNights = newNights - originalNights;

  let recalculatedTotal = currentTotal;
  let extraChargeAtCurrentRate = 0;
  let extraChargeAtUnitRate = 0;
  let defaultMode: CalendarPricingMode = 'keep';

  if (proposal.actionType === 'EXTEND_STAY') {
    const addedNights = Math.max(0, extraNights);
    extraChargeAtCurrentRate = addedNights * currentNightlyRate;
    extraChargeAtUnitRate =
      addedNights * (targetUnitRate > 0 ? targetUnitRate : currentNightlyRate);
    recalculatedTotal = currentTotal + extraChargeAtCurrentRate;
    defaultMode = 'recalculate';
  } else if (proposal.actionType === 'MODIFY_DATES' && newNights !== originalNights) {
    recalculatedTotal = Math.max(0, newNights * currentNightlyRate);
    defaultMode = isOta ? 'keep' : 'recalculate';
  } else if (
    proposal.actionType === 'REASSIGN_UNIT' ||
    proposal.actionType === 'MOVE_STAY' ||
    proposal.actionType === 'MODIFY_AND_ASSIGN'
  ) {
    recalculatedTotal = targetUnitRate > 0 ? targetUnitRate * newNights : currentTotal;
    defaultMode =
      !isOta && targetUnitRate > 0 && targetUnitRate !== currentNightlyRate
        ? 'recalculate'
        : 'keep';
  } else {
    recalculatedTotal = currentTotal;
    defaultMode = 'keep';
  }

  return {
    currentTotal,
    originalNights,
    newNights,
    extraNights,
    currentNightlyRate,
    targetUnitRate,
    keepTotal: currentTotal,
    recalculatedTotal,
    extraChargeAtCurrentRate,
    extraChargeAtUnitRate,
    defaultMode,
    isOta,
  };
}
