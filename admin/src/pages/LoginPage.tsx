import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { friendlyError } from '../lib/errors';
import { formatMissingFieldsMessage } from '../lib/validation';
import { getDefaultLandingRoute } from '../lib/staffAuth';

export const LoginPage: React.FC = () => {
  const { session, staff, role, error: authError, clearError } = useAuth();
  const { t, lang, toggleLang } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);

  // If already logged in with active staff profile, redirect to role landing page
  React.useEffect(() => {
    if (session && staff) {
      const from = (location.state as { from?: { pathname?: string } })?.from?.pathname;
      const target = from && from !== '/login' ? from : getDefaultLandingRoute(role);
      navigate(target, { replace: true });
    }
  }, [session, staff, role, navigate, location]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationMessage(null);

    const trimmed = identifier.trim();
    const missingFields: string[] = [];
    if (!trimmed) missingFields.push(t('auth.usernameOrEmail'));
    if (!password) missingFields.push(t('auth.password'));
    if (missingFields.length > 0) {
      setValidationMessage(formatMissingFieldsMessage(missingFields, t));
      return;
    }

    if (!supabase) return;

    clearError();
    setLoginError(null);
    setSubmitting(true);

    try {
      // 1. Try secure server-side staff-login Edge Function (supports username OR email)
      let fnHandled = false;
      try {
        const { data: fnData, error: fnErr } = await supabase.functions.invoke('staff-login', {
          body: { identifier: trimmed, password },
        });

        if (!fnErr && fnData?.session?.access_token && fnData?.session?.refresh_token) {
          const { error: setErr } = await supabase.auth.setSession({
            access_token: fnData.session.access_token,
            refresh_token: fnData.session.refresh_token,
          });
          if (setErr) {
            setLoginError('auth.loginFailed');
          }
          fnHandled = true;
        } else if (fnData?.error === 'INVALID_CREDENTIALS') {
          setLoginError('auth.loginFailed');
          fnHandled = true;
        } else if (fnErr) {
          const status = (fnErr as { context?: { status?: number } })?.context?.status;
          if (status === 401 || status === 403) {
            setLoginError('auth.loginFailed');
            fnHandled = true;
          }
        }
      } catch {
        // Edge Function not deployed yet or unreachable — fall back cleanly for email login
      }

      if (!fnHandled) {
        if (trimmed.includes('@')) {
          const { error } = await supabase.auth.signInWithPassword({
            email: trimmed.toLowerCase(),
            password,
          });
          if (error) {
            const mapped = friendlyError(error);
            setLoginError(mapped === 'errors.unknown' ? 'auth.loginFailed' : mapped);
          }
        } else {
          setLoginError('auth.loginEdgeUnavailable');
        }
      }
    } catch (err) {
      setLoginError(friendlyError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError =
    validationMessage || (loginError ? t(loginError) : authError ? t(authError) : null);

  return (
    <div className="min-h-screen bg-mist flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8 relative">
      {/* Language Toggle in top corner */}
      <div className="absolute top-4 end-4">
        <button
          type="button"
          onClick={toggleLang}
          className="bg-white border border-line text-navy hover:bg-stone text-xs font-semibold px-3 py-1.5 rounded-lg shadow-sm transition"
        >
          {lang === 'id' ? 'العربية' : 'Bahasa Indonesia'}
        </button>
      </div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <div className="flex items-center justify-center gap-4 mb-4">
          <img
            src={`${import.meta.env.BASE_URL}logo-almagd.png`}
            alt="ALMAGD"
            className="h-14 w-auto object-contain"
          />
          <span className="h-10 w-px bg-slate-300" aria-hidden="true" />
          <img
            src={`${import.meta.env.BASE_URL}a_clean_isolated_logo_graphic_on_a_transparent_bac.png`}
            alt="New Pratama"
            className="h-14 w-14 rounded-full bg-white object-contain ring-2 ring-gold/50 p-1 shadow-sm"
          />
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-navy">
          {t('auth.loginTitle')}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {t('auth.loginSubtitle')}
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-6 shadow-sm border border-line rounded-xl sm:px-10">
          <form className="space-y-5" onSubmit={handleSubmit} noValidate>
            {displayedError && (
              <div className="rounded-lg bg-danger/10 border border-danger/20 p-3 text-sm text-danger text-start">
                {displayedError}
              </div>
            )}

            <div>
              <label
                htmlFor="identifier"
                className="block text-sm font-medium text-ink text-start mb-1"
              >
                {t('auth.usernameOrEmail')}
              </label>
              <input
                id="identifier"
                name="identifier"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="block w-full rounded-lg border border-line px-3 py-2 text-ink shadow-sm placeholder:text-muted/60 focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy sm:text-sm text-start"
                placeholder={t('auth.usernameOrEmailPlaceholder')}
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-sm font-medium text-ink text-start mb-1"
              >
                {t('auth.password')}
              </label>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="block w-full rounded-lg border border-line px-3 py-2 pe-10 text-ink shadow-sm placeholder:text-muted/60 focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy sm:text-sm text-start"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 end-0 px-3 flex items-center text-muted hover:text-navy"
                  aria-label={t('auth.togglePasswordVisibility')}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full flex justify-center py-2.5 px-4 border border-transparent rounded-lg shadow-sm text-sm font-semibold text-white bg-navy hover:bg-navy-light focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-navy disabled:opacity-50 transition"
              >
                {submitting ? t('auth.loggingIn') : t('auth.loginButton')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
