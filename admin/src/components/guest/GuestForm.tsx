import React, { useState, useEffect, useRef } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import { findSimilarGuests } from '../../api/guests';
import type { Guest, GuestInsert, GuestListItem, GuestUpdate } from '../../api/guests';
import type { GuestMatchReason, SimilarGuestMatch } from '../../lib/guestSimilarity';
import { formatDateHuman } from '../../lib/dates';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Textarea } from '../ui/Textarea';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { NationalitySelect } from './NationalitySelect';
import { findNationalityOption } from '../../lib/nationalities';
import { focusFirstInvalidField, formatMissingFieldsMessage } from '../../lib/validation';
import { isSnapshotDirty } from '../../lib/unsavedChanges';
import { useToast } from '../ui/Toast';

export interface GuestFormProps {
  initialData?: Partial<Guest>;
  onSubmit: (data: GuestInsert | GuestUpdate) => Promise<void>;
  /** Called when the user clicks an already-saved similar guest instead of creating a duplicate. */
  onSelectExistingGuest?: (guest: Guest) => void;
  /** Label style for the existing-guest button ('select' inside booking picker, 'open' on GuestsPage). */
  existingGuestAction?: 'select' | 'open';
  loading?: boolean;
  onCancel?: () => void;
  /** Set true when rendered inside another <form> (e.g. BookingForm) to avoid nested <form> elements. */
  embedded?: boolean;
  /** Notifies parent whenever form dirty state changes. */
  onDirtyChange?: (dirty: boolean) => void;
}

export const GuestForm: React.FC<GuestFormProps> = ({
  initialData,
  onSubmit,
  onSelectExistingGuest,
  existingGuestAction = 'select',
  loading = false,
  onCancel,
  embedded = false,
  onDirtyChange,
}) => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  const [fullName, setFullName] = useState(initialData?.full_name || '');
  const [phone, setPhone] = useState(initialData?.phone || '');
  const [email, setEmail] = useState(initialData?.email || '');
  const [nationality, setNationality] = useState(() => {
    const matched = findNationalityOption(initialData?.nationality);
    return matched ? matched.value : initialData?.nationality || '';
  });
  const [idType, setIdType] = useState<string>(initialData?.id_type || 'ktp');
  const [idNumber, setIdNumber] = useState(initialData?.id_number || '');
  const [notes, setNotes] = useState(initialData?.notes || '');
  const [isVip, setIsVip] = useState(initialData?.tags?.includes('vip') || false);
  const [isBlacklist, setIsBlacklist] = useState(initialData?.tags?.includes('blacklist') || false);

  const buildSnapshot = (data?: {
    fullName: string;
    phone: string;
    email: string;
    nationality: string;
    idType: string;
    idNumber: string;
    notes: string;
    isVip: boolean;
    isBlacklist: boolean;
  }) => {
    if (data) return data;
    const matchedNat = findNationalityOption(initialData?.nationality);
    return {
      fullName: initialData?.full_name || '',
      phone: initialData?.phone || '',
      email: initialData?.email || '',
      nationality: matchedNat ? matchedNat.value : initialData?.nationality || '',
      idType: initialData?.id_type || 'ktp',
      idNumber: initialData?.id_number || '',
      notes: initialData?.notes || '',
      isVip: initialData?.tags?.includes('vip') || false,
      isBlacklist: initialData?.tags?.includes('blacklist') || false,
    };
  };

  const [baselineSnapshot, setBaselineSnapshot] = useState(() => buildSnapshot());
  const prevInitialIdRef = useRef<string | undefined>(initialData?.id);

  useEffect(() => {
    if (prevInitialIdRef.current !== initialData?.id) {
      prevInitialIdRef.current = initialData?.id;
      const next = buildSnapshot();
      setFullName(next.fullName);
      setPhone(next.phone);
      setEmail(next.email);
      setNationality(next.nationality);
      setIdType(next.idType);
      setIdNumber(next.idNumber);
      setNotes(next.notes);
      setIsVip(next.isVip);
      setIsBlacklist(next.isBlacklist);
      setBaselineSnapshot(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialData?.id]);

  const currentSnapshot = {
    fullName,
    phone,
    email,
    nationality,
    idType,
    idNumber,
    notes,
    isVip,
    isBlacklist,
  };
  const isDirty = isSnapshotDirty(baselineSnapshot, currentSnapshot);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const [nameError, setNameError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [similarMatches, setSimilarMatches] = useState<SimilarGuestMatch<GuestListItem>[]>([]);
  const [duplicateConfirmOpen, setDuplicateConfirmOpen] = useState(false);
  const [pendingDuplicateMatches, setPendingDuplicateMatches] = useState<
    SimilarGuestMatch<GuestListItem>[]
  >([]);

  const isBusy = loading || isSubmitting;

  // Live debounced search for saved guests with matching/similar name, phone, or ID
  useEffect(() => {
    const trimmedName = fullName.trim();
    const trimmedPhone = phone.trim();
    const trimmedId = idNumber.trim();
    if (trimmedName.length < 2 && trimmedPhone.length < 7 && trimmedId.length < 5) {
      setSimilarMatches([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const matches = await findSimilarGuests({
          fullName: trimmedName,
          phone: trimmedPhone,
          idNumber: trimmedId,
          excludeGuestId: initialData?.id,
        });
        if (!cancelled) {
          setSimilarMatches(matches);
        }
      } catch {
        // Non-blocking live suggestion hint
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [fullName, phone, idNumber, initialData?.id]);

  const getMatchReasonLabel = (reason: GuestMatchReason): string => {
    switch (reason) {
      case 'exact_id':
        return t('guest.matchExactId');
      case 'exact_phone':
        return t('guest.matchExactPhone');
      case 'exact_name':
        return t('guest.matchExactName');
      case 'similar_name':
        return t('guest.matchSimilarName');
    }
  };

  const buildPayload = (): GuestInsert => {
    const tags: string[] = [];
    if (isVip) tags.push('vip');
    if (isBlacklist) tags.push('blacklist');

    return {
      full_name: fullName.trim(),
      phone: phone.trim() || null,
      email: email.trim() || null,
      nationality: nationality.trim() || null,
      id_type: (idType as 'ktp' | 'passport' | 'sim' | 'other') || null,
      id_number: idNumber.trim() || null,
      tags,
      notes: notes.trim() || null,
    };
  };

  const persistGuest = async () => {
    setIsSubmitting(true);
    try {
      await onSubmit(buildPayload());
      setBaselineSnapshot({
        fullName,
        phone,
        email,
        nationality,
        idType,
        idNumber,
        notes,
        isVip,
        isBlacklist,
      });
      onDirtyChange?.(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const submitGuest = async () => {
    if (isBusy) return;
    if (!fullName.trim()) {
      setNameError(t('validation.fieldRequired', { field: t('guest.fullName') }));
      showToast('error', formatMissingFieldsMessage([t('guest.fullName')], t));
      const rootEl = embedded ? containerRef.current : formRef.current;
      requestAnimationFrame(() => focusFirstInvalidField(rootEl));
      return;
    }
    setNameError(null);

    // Pre-submit duplicate check (fresh query when creating a new guest or updating identity)
    setIsSubmitting(true);
    try {
      const freshMatches = await findSimilarGuests({
        fullName: fullName.trim(),
        phone: phone.trim(),
        idNumber: idNumber.trim(),
        excludeGuestId: initialData?.id,
      });
      setSimilarMatches(freshMatches);
      if (freshMatches.length > 0 && !initialData?.id) {
        setPendingDuplicateMatches(freshMatches);
        setDuplicateConfirmOpen(true);
        setIsSubmitting(false);
        return;
      }
    } catch {
      // Do not block saving on transient search error
    }

    await persistGuest();
  };

  const handleFormSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();
    await submitGuest();
  };

  const handleEmbeddedKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter') return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'BUTTON' ||
      target.closest('[data-nationality-dropdown="true"]')
    ) {
      return;
    }
    if (target.tagName === 'INPUT') {
      e.preventDefault();
      e.stopPropagation();
      void submitGuest();
    }
  };

  const fieldsContent = (
    <>
      {isBlacklist && (
        <div className="p-3 bg-danger/10 border border-danger/30 rounded-lg text-danger text-sm font-semibold flex items-center gap-2">
          <span>⚠️</span>
          <span>{t('guest.blacklistWarning')}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label={t('guest.fullName')} required error={nameError || undefined}>
          <Input
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              if (nameError) setNameError(null);
            }}
            placeholder={t('guest.fullName')}
            error={Boolean(nameError)}
          />
        </Field>

        <Field label={t('guest.phone')}>
          <Input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+62 812 3456 7890"
            type="tel"
          />
        </Field>

        <Field label={t('guest.email')}>
          <Input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="guest@example.com"
            type="email"
          />
        </Field>

        <Field label={t('guest.nationality')}>
          <NationalitySelect
            value={nationality}
            onChange={(val, option) => {
              setNationality(val);
              if (option && !idNumber.trim()) {
                setIdType(option.code === 'ID' ? 'ktp' : 'passport');
              }
            }}
          />
        </Field>

        <Field label={t('guest.idType')}>
          <Select value={idType} onChange={(e) => setIdType(e.target.value)}>
            <option value="ktp">{t('guest.ktp')}</option>
            <option value="passport">{t('guest.passport')}</option>
            <option value="sim">{t('guest.sim')}</option>
            <option value="other">{t('guest.otherId')}</option>
          </Select>
        </Field>

        <Field label={t('guest.idNumber')}>
          <Input
            value={idNumber}
            onChange={(e) => setIdNumber(e.target.value)}
            placeholder={t('guest.idNumberPlaceholder')}
          />
        </Field>
      </div>

      {/* Live Similar Saved Guests Suggestions (prevents duplicate customer records) */}
      {similarMatches.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5 text-start">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
            <span className="text-base shrink-0">👥</span>
            <span>{t('guest.similarGuestsTitle', { count: similarMatches.length })}</span>
          </div>
          <p className="text-[11px] text-amber-900/90 leading-relaxed">
            {t('guest.similarGuestsHint')}
          </p>
          <div className="space-y-2">
            {similarMatches.map(({ guest, reason }) => {
              const validStays = (guest.bookings || []).filter((b) => b.status !== 'cancelled');
              const lastStay =
                validStays.length > 0
                  ? [...validStays].sort((a, b) => b.check_in.localeCompare(a.check_in))[0].check_in
                  : null;
              const isExact = reason !== 'similar_name';
              return (
                <div
                  key={guest.id}
                  className="bg-white rounded-lg border border-amber-200 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-navy">{guest.full_name}</span>
                      <Badge variant={isExact ? 'danger' : 'warning'} className="text-[10px]">
                        {getMatchReasonLabel(reason)}
                      </Badge>
                      {guest.tags?.includes('vip') && (
                        <Badge variant="gold" className="text-[10px]">
                          {t('guest.vip')}
                        </Badge>
                      )}
                      {guest.tags?.includes('blacklist') && (
                        <Badge variant="danger" className="text-[10px]">
                          {t('guest.blacklist')}
                        </Badge>
                      )}
                    </div>
                    <div className="text-[11px] text-muted flex items-center gap-3 flex-wrap font-mono">
                      {guest.phone && <span>📞 {guest.phone}</span>}
                      {guest.id_number && <span>🪪 {guest.id_number}</span>}
                      {validStays.length > 0 && (
                        <span className="font-sans">
                          {t('guest.staysCount')}: <strong>{validStays.length}</strong>
                          {lastStay ? ` (${formatDateHuman(lastStay, lang)})` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                  {onSelectExistingGuest && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => onSelectExistingGuest(guest)}
                      className="text-xs font-bold shrink-0"
                    >
                      {existingGuestAction === 'open'
                        ? `👁️ ${t('guest.openExistingGuest')}`
                        : `✓ ${t('guest.useExistingGuest')}`}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tags section */}
      <div>
        <label className="block text-sm font-medium text-ink mb-2">
          {t('guest.tags')}
        </label>
        <div className="flex items-center gap-4">
          <label className="inline-flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={isVip}
              onChange={(e) => setIsVip(e.target.checked)}
              className="rounded border-line text-gold focus:ring-gold"
            />
            <span className="font-semibold text-gold-text">⭐ {t('guest.vip')}</span>
          </label>

          <label className="inline-flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={isBlacklist}
              onChange={(e) => setIsBlacklist(e.target.checked)}
              className="rounded border-line text-danger focus:ring-danger"
            />
            <span className="font-semibold text-danger">⛔ {t('guest.blacklist')}</span>
          </label>
        </div>
      </div>

      <Field label={t('guest.notes')}>
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder={t('guest.notes')}
        />
      </Field>

      <div className="flex justify-end gap-3 pt-2">
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={isBusy}>
            {t('common.cancel')}
          </Button>
        )}
        <Button
          type={embedded ? 'button' : 'submit'}
          variant="primary"
          loading={isBusy}
          onClick={embedded ? () => void submitGuest() : undefined}
        >
          {t('common.save')}
        </Button>
      </div>

      <ConfirmDialog
        isOpen={duplicateConfirmOpen}
        onClose={() => setDuplicateConfirmOpen(false)}
        onConfirm={async () => {
          setDuplicateConfirmOpen(false);
          await persistGuest();
        }}
        title={t('guest.duplicateGuestConfirmTitle')}
        message={t('guest.duplicateGuestConfirmMsg', {
          details: pendingDuplicateMatches
            .map(
              ({ guest, reason }) =>
                `• ${guest.full_name} (${getMatchReasonLabel(reason)})${
                  guest.phone ? ` | ${guest.phone}` : ''
                }${guest.id_number ? ` | ${guest.id_number}` : ''}`
            )
            .join('\n'),
        })}
        confirmLabel={t('guest.createSeparateAnyway')}
        variant="danger"
        loading={isBusy}
      />
    </>
  );

  if (embedded) {
    return (
      <div
        ref={containerRef}
        onKeyDown={handleEmbeddedKeyDown}
        className="space-y-5 text-start"
      >
        {fieldsContent}
      </div>
    );
  }

  return (
    <form ref={formRef} onSubmit={handleFormSubmit} className="space-y-5 text-start" noValidate>
      {fieldsContent}
    </form>
  );
};
