import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n/I18nProvider';
import { BookingForm } from '../components/booking/BookingForm';
import { Button } from '../components/ui/Button';
import { useUnsavedChangesGuard } from '../components/ui/UnsavedChangesProvider';
import {
  buildNewBookingDraftScopeKey,
  clearNewBookingDraft,
} from '../lib/unsavedChanges';

export const NewBookingPage: React.FC = () => {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const unitParam = searchParams.get('unit');
  const fromParam = searchParams.get('from');
  const toParam = searchParams.get('to');
  const guestParam = searchParams.get('guest');
  const sourceParam = searchParams.get('source');
  const otaRefParam = searchParams.get('otaRef');

  const preselectedUnitId = unitParam ? parseInt(unitParam, 10) || null : null;
  const preselectedFrom = fromParam || null;
  const preselectedTo = toParam || null;
  const preselectedGuestId = guestParam || null;
  const preselectedSource = sourceParam || null;
  const preselectedOtaRef = otaRefParam || null;
  const returnToParam = searchParams.get('returnTo');

  const draftScopeKey = useMemo(
    () =>
      buildNewBookingDraftScopeKey({
        unitId: preselectedUnitId,
        from: preselectedFrom,
        to: preselectedTo,
        guestId: preselectedGuestId,
        source: preselectedSource,
        otaRef: preselectedOtaRef,
      }),
    [
      preselectedUnitId,
      preselectedFrom,
      preselectedTo,
      preselectedGuestId,
      preselectedSource,
      preselectedOtaRef,
    ]
  );

  const [isFormDirty, setIsFormDirty] = useState(false);

  useUnsavedChangesGuard(isFormDirty, {
    onDiscard: () => clearNewBookingDraft(draftScopeKey),
  });

  const handleBack = () => {
    if (returnToParam && returnToParam.startsWith('/')) {
      navigate(returnToParam);
    } else if (preselectedGuestId) {
      navigate(`/guests/${preselectedGuestId}`);
    } else {
      navigate('/bookings');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 flex-wrap">
          <Button variant="secondary" size="sm" onClick={handleBack}>
            ← {t('common.back')}
          </Button>
          <h1 className="text-2xl font-bold text-navy">{t('booking.createTitle')}</h1>
          {isFormDirty && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
              {t('unsaved.badge')}
            </span>
          )}
        </div>
      </div>

      <BookingForm
        preselectedUnitId={preselectedUnitId}
        preselectedFrom={preselectedFrom}
        preselectedTo={preselectedTo}
        preselectedGuestId={preselectedGuestId}
        preselectedSource={preselectedSource}
        preselectedOtaRef={preselectedOtaRef}
        onSuccess={(id) => navigate(`/bookings/${id}`)}
        onCancel={handleBack}
        onDirtyChange={setIsFormDirty}
        enableDraftPersistence
        draftScopeKey={draftScopeKey}
      />
    </div>
  );
};
