import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../auth/AuthProvider';
import { useI18n } from '../../i18n/I18nProvider';
import { completeOwnPasswordChange } from '../../api/staff';
import { validatePassword } from '../../lib/staffAuth';
import { friendlyError } from '../../lib/errors';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

export interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose?: () => void;
  mandatory?: boolean;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  isOpen,
  onClose,
  mandatory = false,
}) => {
  const { refreshStaff, signOut } = useAuth();
  const { t } = useI18n();
  const { showToast } = useToast();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const pwCheck = validatePassword(newPassword);

  const strengthColor =
    pwCheck.strength === 'strong'
      ? 'bg-emerald-500 w-full'
      : pwCheck.strength === 'medium'
      ? 'bg-amber-500 w-2/3'
      : newPassword.length > 0
      ? 'bg-danger w-1/3'
      : 'bg-slate-200 w-0';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!pwCheck.valid) {
      setErrorMsg(t(pwCheck.errorKey || 'errors.weakPassword'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg(t('auth.passwordMismatch'));
      return;
    }
    if (!supabase) return;

    setSubmitting(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setErrorMsg(t(friendlyError(error)));
        return;
      }
      if (mandatory) {
        try {
          await completeOwnPasswordChange();
        } catch {
          // If Edge Function isn't deployed yet, continue gracefully
        }
      }
      await refreshStaff();
      setNewPassword('');
      setConfirmPassword('');
      showToast('success', t('auth.passwordChangedSuccess'));
      onClose?.();
    } catch (err) {
      setErrorMsg(t(friendlyError(err)));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] overflow-y-auto">
      <div
        className="fixed inset-0 bg-ink/60 backdrop-blur-xs"
        onClick={() => {
          if (!mandatory) onClose?.();
        }}
        aria-hidden="true"
      />
      <div className="flex min-h-full items-center justify-center p-4 text-center">
        <div
          role="dialog"
          aria-modal="true"
          className="relative w-full max-w-md rounded-2xl bg-white text-start shadow-2xl border border-line overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-navy flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-gold" />
              <span>
                {mandatory ? t('auth.mustChangePasswordTitle') : t('auth.changePasswordTitle')}
              </span>
            </h3>
            {!mandatory && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="text-muted hover:text-ink text-lg leading-none p-1 rounded-md"
                aria-label={t('common.close')}
              >
                ✕
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {mandatory && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-medium leading-relaxed">
                🔒 {t('auth.mustChangePasswordDesc')}
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-lg bg-danger/10 border border-danger/20 text-danger text-xs font-medium">
                {errorMsg}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-ink">
                {t('auth.newPassword')} <span className="text-danger">*</span>
              </label>
              <div className="relative">
                <input
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="block w-full rounded-lg border border-line px-3 py-2 pe-10 text-sm text-ink focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((v) => !v)}
                  className="absolute inset-y-0 end-0 px-3 flex items-center text-muted hover:text-navy"
                  tabIndex={-1}
                >
                  {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div className={`h-full transition-all duration-200 ${strengthColor}`} />
              </div>
              <div className="text-[11px] text-muted">
                {t('auth.passwordRuleHint')}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-ink">
                {t('auth.confirmNewPassword')} <span className="text-danger">*</span>
              </label>
              <div className="relative">
                <input
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="block w-full rounded-lg border border-line px-3 py-2 pe-10 text-sm text-ink focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  className="absolute inset-y-0 end-0 px-3 flex items-center text-muted hover:text-navy"
                  tabIndex={-1}
                >
                  {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-line">
              {mandatory ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => void signOut()}>
                  <LogOut className="w-4 h-4" />
                  <span>{t('nav.logout')}</span>
                </Button>
              ) : (
                <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                  {t('common.cancel')}
                </Button>
              )}
              <Button type="submit" variant="primary" size="sm" loading={submitting}>
                {t('auth.saveNewPasswordBtn')}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
