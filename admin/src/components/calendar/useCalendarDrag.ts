import React, { useRef, useState, useEffect, useCallback } from 'react';
import type { Unit } from '../../api/units';
import type { CalendarBookingDetails, CalendarOccupancyItem } from '../../api/calendar';
import {
  computeDeltaDaysFromOffset,
  resolveCalendarDropProposal,
  type CalendarDragMode,
  type CalendarProposedAction,
} from '../../lib/calendarDragEngine';

export interface ActiveDragState {
  mode: CalendarDragMode;
  booking: CalendarBookingDetails;
  sourceUnit: Unit;
  clientX: number;
  clientY: number;
  proposal: CalendarProposedAction;
}

interface PendingDragSession {
  pointerId: number;
  pointerType: string;
  mode: CalendarDragMode;
  booking: CalendarBookingDetails;
  sourceUnit: Unit;
  startX: number;
  startY: number;
  startScrollLeft: number;
  startScrollTop: number;
  lastClientX: number;
  lastClientY: number;
  activated: boolean;
  timerId: number | null;
}

export interface UseCalendarDragOptions {
  scrollContainerRef: React.RefObject<HTMLDivElement>;
  allUnits: Unit[];
  occupancy: CalendarOccupancyItem[];
  dayColWidth: number;
  isRtl: boolean;
  onDropProposal: (proposal: CalendarProposedAction) => void;
  onDragStart?: () => void;
}

const MOUSE_MOVE_THRESHOLD_PX = 6;
const MOUSE_RESIZE_THRESHOLD_PX = 3;
const TOUCH_LONG_PRESS_MS = 350;
const TOUCH_RESIZE_MS = 120;
const TOUCH_CANCEL_DRIFT_PX = 8;
const EDGE_SCROLL_MARGIN_PX = 48;
const EDGE_SCROLL_MAX_SPEED = 14;

export function useCalendarDrag({
  scrollContainerRef,
  allUnits,
  occupancy,
  dayColWidth,
  isRtl,
  onDropProposal,
  onDragStart,
}: UseCalendarDragOptions) {
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const sessionRef = useRef<PendingDragSession | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const autoScrollRafRef = useRef<number | null>(null);

  // Latest values in refs so window listeners never read stale closures
  const latestRef = useRef({
    allUnits,
    occupancy,
    dayColWidth,
    isRtl,
    onDropProposal,
    onDragStart,
  });
  latestRef.current = {
    allUnits,
    occupancy,
    dayColWidth,
    isRtl,
    onDropProposal,
    onDragStart,
  };

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const clearPendingTimer = useCallback(() => {
    const session = sessionRef.current;
    if (session && session.timerId !== null) {
      window.clearTimeout(session.timerId);
      session.timerId = null;
    }
  }, []);

  const evaluateProposal = useCallback(
    (session: PendingDragSession, clientX: number, clientY: number): CalendarProposedAction => {
      const container = scrollContainerRef.current;
      const { allUnits: unitsList, occupancy: occList, dayColWidth: colW, isRtl: rtl } =
        latestRef.current;

      // Include container scroll delta so edge auto-scrolling shifts deltaDays accurately
      const scrollDeltaX = container ? container.scrollLeft - session.startScrollLeft : 0;
      const effectiveDeltaX = clientX - session.startX + scrollDeltaX;
      const deltaDays = computeDeltaDaysFromOffset(effectiveDeltaX, colW, rtl);

      let targetUnit: Unit = session.sourceUnit;
      if (session.mode === 'move' && typeof document.elementsFromPoint === 'function') {
        const elems = document.elementsFromPoint(clientX, clientY);
        for (const el of elems) {
          const td = el.closest?.('td[data-unit-id]') as HTMLElement | null;
          if (td) {
            const rawId = Number(td.getAttribute('data-unit-id'));
            const matched = unitsList.find((u) => u.id === rawId);
            if (matched) {
              targetUnit = matched;
              break;
            }
          }
        }
      }

      return resolveCalendarDropProposal({
        mode: session.mode,
        booking: session.booking,
        sourceUnit: session.sourceUnit,
        targetUnit,
        deltaDays,
        allUnits: unitsList,
        occupancy: occList,
      });
    },
    [scrollContainerRef]
  );

  const updateDragVisuals = useCallback(
    (session: PendingDragSession, clientX: number, clientY: number) => {
      const proposal = evaluateProposal(session, clientX, clientY);
      setDragState({
        mode: session.mode,
        booking: session.booking,
        sourceUnit: session.sourceUnit,
        clientX,
        clientY,
        proposal,
      });
    },
    [evaluateProposal]
  );

  const stepAutoScroll = useCallback(() => {
    const session = sessionRef.current;
    const container = scrollContainerRef.current;
    if (!session || !session.activated || !container) {
      autoScrollRafRef.current = null;
      return;
    }

    const rect = container.getBoundingClientRect();
    let dx = 0;
    let dy = 0;

    if (session.lastClientX < rect.left + EDGE_SCROLL_MARGIN_PX) {
      const ratio = 1 - Math.max(0, session.lastClientX - rect.left) / EDGE_SCROLL_MARGIN_PX;
      dx = -Math.ceil(ratio * EDGE_SCROLL_MAX_SPEED);
    } else if (session.lastClientX > rect.right - EDGE_SCROLL_MARGIN_PX) {
      const ratio = 1 - Math.max(0, rect.right - session.lastClientX) / EDGE_SCROLL_MARGIN_PX;
      dx = Math.ceil(ratio * EDGE_SCROLL_MAX_SPEED);
    }

    if (session.mode === 'move') {
      if (session.lastClientY < rect.top + EDGE_SCROLL_MARGIN_PX + 28) {
        const ratio =
          1 - Math.max(0, session.lastClientY - (rect.top + 28)) / EDGE_SCROLL_MARGIN_PX;
        dy = -Math.ceil(ratio * EDGE_SCROLL_MAX_SPEED);
      } else if (session.lastClientY > rect.bottom - EDGE_SCROLL_MARGIN_PX) {
        const ratio =
          1 - Math.max(0, rect.bottom - session.lastClientY) / EDGE_SCROLL_MARGIN_PX;
        dy = Math.ceil(ratio * EDGE_SCROLL_MAX_SPEED);
      }
    }

    if (dx !== 0 || dy !== 0) {
      container.scrollLeft += dx;
      container.scrollTop += dy;
      updateDragVisuals(session, session.lastClientX, session.lastClientY);
    }

    autoScrollRafRef.current = requestAnimationFrame(stepAutoScroll);
  }, [scrollContainerRef, updateDragVisuals]);

  const activateSession = useCallback(
    (session: PendingDragSession) => {
      if (session.activated) return;
      session.activated = true;
      clearPendingTimer();
      latestRef.current.onDragStart?.();
      if (session.pointerType === 'touch' && typeof navigator !== 'undefined' && navigator.vibrate) {
        try {
          navigator.vibrate(25);
        } catch {
          // ignore unsupported vibrate errors
        }
      }
      updateDragVisuals(session, session.lastClientX, session.lastClientY);
      if (autoScrollRafRef.current === null) {
        autoScrollRafRef.current = requestAnimationFrame(stepAutoScroll);
      }
    },
    [clearPendingTimer, stepAutoScroll, updateDragVisuals]
  );

  const cleanupSession = useCallback(() => {
    clearPendingTimer();
    stopAutoScroll();
    sessionRef.current = null;
    setDragState(null);
  }, [clearPendingTimer, stopAutoScroll]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;

      session.lastClientX = e.clientX;
      session.lastClientY = e.clientY;

      const dist = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);

      if (!session.activated) {
        if (session.pointerType === 'mouse') {
          const threshold =
            session.mode === 'resize-end' ? MOUSE_RESIZE_THRESHOLD_PX : MOUSE_MOVE_THRESHOLD_PX;
          if (dist >= threshold) {
            activateSession(session);
          }
        } else {
          // Touch / Pen: moving finger during long-press cancels drag so scrolling works smoothly
          if (session.mode === 'resize-end' && Math.abs(e.clientX - session.startX) >= 4) {
            activateSession(session);
          } else if (dist > TOUCH_CANCEL_DRIFT_PX) {
            cleanupSession();
          }
        }
        return;
      }

      if (e.cancelable) {
        e.preventDefault();
      }
      updateDragVisuals(session, e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;

      const wasActivated = session.activated;
      const finalProposal = wasActivated ? evaluateProposal(session, e.clientX, e.clientY) : null;

      cleanupSession();

      if (wasActivated) {
        // Suppress synthetic click firing right after pointerup
        suppressClickUntilRef.current = Date.now() + 280;
        if (
          finalProposal &&
          finalProposal.actionType !== 'NONE' &&
          finalProposal.actionType !== 'INVALID'
        ) {
          latestRef.current.onDropProposal(finalProposal);
        }
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      cleanupSession();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (sessionRef.current?.activated && e.cancelable) {
        e.preventDefault();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sessionRef.current) {
        cleanupSession();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKeyDown);
      clearPendingTimer();
      stopAutoScroll();
    };
  }, [activateSession, cleanupSession, clearPendingTimer, evaluateProposal, stopAutoScroll, updateDragVisuals]);

  const startPointerGesture = useCallback(
    (
      e: React.PointerEvent,
      mode: CalendarDragMode,
      booking: CalendarBookingDetails,
      sourceUnit: Unit
    ) => {
      // Primary button only for mouse
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      e.stopPropagation();
      cleanupSession();

      const container = scrollContainerRef.current;
      const session: PendingDragSession = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        mode,
        booking,
        sourceUnit,
        startX: e.clientX,
        startY: e.clientY,
        startScrollLeft: container ? container.scrollLeft : 0,
        startScrollTop: container ? container.scrollTop : 0,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        activated: false,
        timerId: null,
      };

      sessionRef.current = session;

      if (mode === 'resize-end' && e.pointerType === 'mouse') {
        e.preventDefault();
      }

      if (e.pointerType !== 'mouse') {
        const delay = mode === 'resize-end' ? TOUCH_RESIZE_MS : TOUCH_LONG_PRESS_MS;
        session.timerId = window.setTimeout(() => {
          if (sessionRef.current === session && !session.activated) {
            activateSession(session);
          }
        }, delay);
      }
    },
    [activateSession, cleanupSession, scrollContainerRef]
  );

  const shouldSuppressClick = useCallback(() => {
    return Date.now() < suppressClickUntilRef.current;
  }, []);

  return {
    dragState,
    startPointerGesture,
    shouldSuppressClick,
    cancelDrag: cleanupSession,
  };
}
