import React, { useCallback, useEffect, useId, useState } from 'react';
import { useOptionalI18n } from '../../i18n/I18nProvider';
import { Button } from './Button';
import {
  isTopOverlay,
  pushOverlayStack,
  removeOverlayStack,
  useUnsavedChangesGuard,
} from './UnsavedChangesProvider';

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: 'md' | 'lg' | 'xl';
  hasUnsavedChanges?: boolean;
  unsavedConfirmMessage?: string;
}

export const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  width = 'md',
  hasUnsavedChanges = false,
  unsavedConfirmMessage,
}) => {
  const i18n = useOptionalI18n();
  const t = i18n?.t ?? ((k: string) => k);
  const drawerId = useId();
  const discardId = useId();
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  useUnsavedChangesGuard(isOpen && Boolean(hasUnsavedChanges));

  useEffect(() => {
    if (!isOpen) setConfirmDiscardOpen(false);
  }, [isOpen]);

  const handleRequestClose = useCallback(() => {
    if (hasUnsavedChanges) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  }, [hasUnsavedChanges, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    pushOverlayStack(drawerId);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopOverlay(drawerId)) {
        e.stopPropagation();
        handleRequestClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      removeOverlayStack(drawerId);
    };
  }, [isOpen, drawerId, handleRequestClose]);

  useEffect(() => {
    if (!confirmDiscardOpen) return;
    pushOverlayStack(discardId);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopOverlay(discardId)) {
        e.stopPropagation();
        setConfirmDiscardOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      removeOverlayStack(discardId);
    };
  }, [confirmDiscardOpen, discardId]);

  if (!isOpen) return null;

  const widthStyles = {
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
  }[width];

  return (
    <>
      <div className="fixed inset-0 z-50 overflow-hidden">
        <div
          className="fixed inset-0 bg-ink/40 backdrop-blur-xs transition-opacity"
          onClick={handleRequestClose}
          aria-hidden="true"
        />

        <div className="fixed inset-y-0 end-0 flex max-w-full">
          <div
            role="dialog"
            aria-modal="true"
            className={`relative w-screen ${widthStyles} bg-white shadow-xl flex flex-col border-s border-line text-start`}
          >
            {title && (
              <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <h3 className="text-base font-semibold text-ink">{title}</h3>
                  {hasUnsavedChanges && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      {t('unsaved.badge')}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleRequestClose}
                  className="text-muted hover:text-ink text-lg leading-none p-1 rounded-md shrink-0"
                  aria-label={t('common.close') || 'Close'}
                >
                  ✕
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

            {footer && (
              <div className="px-5 py-3 bg-stone/30 border-t border-line flex justify-end gap-2">
                {footer}
              </div>
            )}
          </div>
        </div>
      </div>

      {confirmDiscardOpen && (
        <div className="fixed inset-0 z-[70] overflow-y-auto">
          <div
            className="fixed inset-0 bg-ink/50 backdrop-blur-xs"
            onClick={() => setConfirmDiscardOpen(false)}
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
                  onClick={() => setConfirmDiscardOpen(false)}
                  className="text-muted hover:text-ink text-lg leading-none p-1 rounded-md"
                  aria-label={t('common.close')}
                >
                  ✕
                </button>
              </div>
              <div className="px-5 py-4">
                <p className="text-sm text-ink/85 leading-relaxed">
                  {unsavedConfirmMessage || t('unsaved.closeModalMessage')}
                </p>
              </div>
              <div className="px-5 py-3 bg-stone/30 border-t border-line flex justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setConfirmDiscardOpen(false)}
                >
                  {t('unsaved.stayBtn')}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setConfirmDiscardOpen(false);
                    onClose();
                  }}
                >
                  {t('unsaved.discardBtn')}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
