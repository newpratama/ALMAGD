import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useBlocker, useLocation } from 'react-router-dom';
import { useOptionalI18n } from '../../i18n/I18nProvider';
import { Button } from './Button';

// Global modal/overlay stack so Escape only closes the topmost dialog
const openOverlayStack: string[] = [];

export function pushOverlayStack(id: string): void {
  const idx = openOverlayStack.indexOf(id);
  if (idx !== -1) openOverlayStack.splice(idx, 1);
  openOverlayStack.push(id);
}

export function removeOverlayStack(id: string): void {
  const idx = openOverlayStack.indexOf(id);
  if (idx !== -1) openOverlayStack.splice(idx, 1);
}

export function isTopOverlay(id: string): boolean {
  return (
    openOverlayStack.length > 0 &&
    openOverlayStack[openOverlayStack.length - 1] === id
  );
}

export interface ConfirmIfDirtyOptions {
  message?: string;
  confirmLabel?: string;
  isDirtyOverride?: boolean;
}

export interface UnsavedChangesContextValue {
  hasUnsavedChanges: boolean;
  setDirtyEntry: (key: string, dirty: boolean, onDiscard?: () => void) => void;
  allowNextNavigation: () => void;
  confirmIfDirty: (action: () => void, options?: ConfirmIfDirtyOptions) => void;
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue | null>(null);

interface PendingConfirmState {
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
}

export const UnsavedChangesProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const i18n = useOptionalI18n();
  const location = useLocation();
  const t = i18n?.t ?? ((k: string) => k);

  const dirtyMapRef = useRef<Map<string, { onDiscard?: () => void }>>(new Map());
  const bypassRef = useRef(false);
  const bypassTimerRef = useRef<number | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmState | null>(null);
  const confirmOverlayId = useId();
  const blockerOverlayId = useId();

  const clearBypassTimer = useCallback(() => {
    if (bypassTimerRef.current !== null) {
      window.clearTimeout(bypassTimerRef.current);
      bypassTimerRef.current = null;
    }
  }, []);

  // Reset bypass after a navigation completes
  useEffect(() => {
    if (bypassRef.current) {
      bypassRef.current = false;
      clearBypassTimer();
    }
  }, [location.pathname, location.search, clearBypassTimer]);

  useEffect(() => () => clearBypassTimer(), [clearBypassTimer]);

  const setDirtyEntry = useCallback(
    (key: string, dirty: boolean, onDiscard?: () => void) => {
      const map = dirtyMapRef.current;
      if (dirty) {
        map.set(key, { onDiscard });
      } else {
        map.delete(key);
      }
      setHasUnsavedChanges(map.size > 0);
    },
    []
  );

  const allowNextNavigation = useCallback(() => {
    bypassRef.current = true;
    clearBypassTimer();
    bypassTimerRef.current = window.setTimeout(() => {
      bypassRef.current = false;
      bypassTimerRef.current = null;
    }, 400);
  }, [clearBypassTimer]);

  const runAllDiscardsAndClear = useCallback(() => {
    const entries = Array.from(dirtyMapRef.current.values());
    dirtyMapRef.current.clear();
    setHasUnsavedChanges(false);
    for (const entry of entries) {
      try {
        entry.onDiscard?.();
      } catch {
        // Ignore cleanup errors during discard
      }
    }
  }, []);

  // 1. Browser tab close / refresh guard
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (bypassRef.current || dirtyMapRef.current.size === 0) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // 2. React Router in-app navigation blocker
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (bypassRef.current) return false;
    if (dirtyMapRef.current.size === 0) return false;
    return (
      currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search
    );
  });

  // Escape key handling for provider overlays
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    pushOverlayStack(blockerOverlayId);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopOverlay(blockerOverlayId)) {
        e.stopPropagation();
        blocker.reset();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      removeOverlayStack(blockerOverlayId);
    };
  }, [blocker, blockerOverlayId]);

  useEffect(() => {
    if (!pendingConfirm) return;
    pushOverlayStack(confirmOverlayId);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopOverlay(confirmOverlayId)) {
        e.stopPropagation();
        setPendingConfirm(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      removeOverlayStack(confirmOverlayId);
    };
  }, [pendingConfirm, confirmOverlayId]);

  const confirmIfDirty = useCallback(
    (action: () => void, options?: ConfirmIfDirtyOptions) => {
      const isDirty = options?.isDirtyOverride ?? dirtyMapRef.current.size > 0;
      if (!isDirty) {
        action();
        return;
      }
      setPendingConfirm({
        message: options?.message || t('unsaved.closeModalMessage'),
        confirmLabel: options?.confirmLabel || t('unsaved.discardBtn'),
        onConfirm: action,
      });
    },
    [t]
  );

  const handleBlockerLeave = () => {
    runAllDiscardsAndClear();
    bypassRef.current = true;
    clearBypassTimer();
    bypassTimerRef.current = window.setTimeout(() => {
      bypassRef.current = false;
      bypassTimerRef.current = null;
    }, 400);
    if (blocker.state === 'blocked') {
      blocker.proceed();
    }
  };

  return (
    <UnsavedChangesContext.Provider
      value={{
        hasUnsavedChanges,
        setDirtyEntry,
        allowNextNavigation,
        confirmIfDirty,
      }}
    >
      {children}

      {/* Route Navigation Blocker Dialog */}
      {blocker.state === 'blocked' && (
        <div className="fixed inset-0 z-[80] overflow-y-auto">
          <div
            className="fixed inset-0 bg-ink/50 backdrop-blur-xs"
            onClick={() => blocker.reset()}
            aria-hidden="true"
          />
          <div className="flex min-h-full items-center justify-center p-4 text-center">
            <div
              role="alertdialog"
              aria-modal="true"
              className="relative w-full max-w-sm rounded-xl bg-white text-start shadow-2xl border border-line overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-ink flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span>{t('unsaved.title')}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => blocker.reset()}
                  className="text-muted hover:text-ink text-lg leading-none p-1 rounded-md"
                  aria-label={t('common.close')}
                >
                  ✕
                </button>
              </div>
              <div className="px-5 py-4">
                <p className="text-sm text-ink/85 leading-relaxed">
                  {t('unsaved.leavePageMessage')}
                </p>
              </div>
              <div className="px-5 py-3 bg-stone/30 border-t border-line flex justify-end gap-2">
                <Button variant="secondary" size="sm" onClick={() => blocker.reset()}>
                  {t('unsaved.stayBtn')}
                </Button>
                <Button variant="danger" size="sm" onClick={handleBlockerLeave}>
                  {t('unsaved.leaveBtn')}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Imperative confirmIfDirty Dialog */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-[80] overflow-y-auto">
          <div
            className="fixed inset-0 bg-ink/50 backdrop-blur-xs"
            onClick={() => setPendingConfirm(null)}
            aria-hidden="true"
          />
          <div className="flex min-h-full items-center justify-center p-4 text-center">
            <div
              role="alertdialog"
              aria-modal="true"
              className="relative w-full max-w-sm rounded-xl bg-white text-start shadow-2xl border border-line overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-ink flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span>{t('unsaved.title')}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setPendingConfirm(null)}
                  className="text-muted hover:text-ink text-lg leading-none p-1 rounded-md"
                  aria-label={t('common.close')}
                >
                  ✕
                </button>
              </div>
              <div className="px-5 py-4">
                <p className="text-sm text-ink/85 leading-relaxed">
                  {pendingConfirm.message}
                </p>
              </div>
              <div className="px-5 py-3 bg-stone/30 border-t border-line flex justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setPendingConfirm(null)}
                >
                  {t('unsaved.stayBtn')}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    const cb = pendingConfirm.onConfirm;
                    setPendingConfirm(null);
                    cb();
                  }}
                >
                  {pendingConfirm.confirmLabel}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </UnsavedChangesContext.Provider>
  );
};

const FALLBACK_CTX: UnsavedChangesContextValue = {
  hasUnsavedChanges: false,
  setDirtyEntry: () => {},
  allowNextNavigation: () => {},
  confirmIfDirty: (action) => action(),
};

export function useOptionalUnsavedChanges(): UnsavedChangesContextValue {
  return useContext(UnsavedChangesContext) ?? FALLBACK_CTX;
}

export function useUnsavedChanges(): UnsavedChangesContextValue {
  const ctx = useContext(UnsavedChangesContext);
  if (!ctx) {
    throw new Error('useUnsavedChanges must be used within an UnsavedChangesProvider');
  }
  return ctx;
}

export function useUnsavedChangesGuard(
  isDirty: boolean,
  options?: { onDiscard?: () => void }
): { allowNextNavigation: () => void } {
  const { setDirtyEntry, allowNextNavigation } = useOptionalUnsavedChanges();
  const entryId = useId();
  const onDiscardRef = useRef(options?.onDiscard);
  onDiscardRef.current = options?.onDiscard;

  useEffect(() => {
    setDirtyEntry(
      entryId,
      isDirty,
      onDiscardRef.current ? () => onDiscardRef.current?.() : undefined
    );
  }, [entryId, isDirty, setDirtyEntry]);

  useEffect(() => {
    return () => {
      setDirtyEntry(entryId, false);
    };
  }, [entryId, setDirtyEntry]);

  return { allowNextNavigation };
}
