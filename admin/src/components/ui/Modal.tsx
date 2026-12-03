import React, { useEffect } from 'react';
import { useOptionalI18n } from '../../i18n/I18nProvider';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl';
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  maxWidth = 'md',
}) => {
  const i18n = useOptionalI18n();
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const maxWidthStyles = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
    '2xl': 'max-w-2xl',
    '3xl': 'max-w-3xl',
    '4xl': 'max-w-4xl',
  }[maxWidth];

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-ink/40 backdrop-blur-xs transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="flex min-h-full items-end sm:items-center justify-center p-0 text-center sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          className={`relative transform overflow-y-auto overflow-x-hidden rounded-t-2xl sm:rounded-xl bg-white text-start shadow-xl transition-all w-full my-0 sm:my-8 max-h-[92vh] max-h-[92dvh] border border-line ${maxWidthStyles}`}
        >
          {title && (
            <div className="px-5 py-4 border-b border-line flex items-center justify-between">
              <h3 className="text-base font-semibold text-ink">{title}</h3>
              <button
                type="button"
                onClick={onClose}
                className="text-muted hover:text-ink text-lg leading-none p-1 rounded-md"
                aria-label={i18n?.t('common.close') || 'Close'}
              >
                ✕
              </button>
            </div>
          )}

          <div className="px-5 py-4">{children}</div>

          {footer && (
            <div className="px-5 py-3 bg-stone/30 border-t border-line flex justify-end gap-2">
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
