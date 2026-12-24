import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import {
  useGuests,
  useCreateGuest,
  fetchAllGuestsForDuplicateScan,
  useMergeDuplicateGuests,
} from '../api/guests';
import type { GuestListItem, GuestInsert, GuestUpdate } from '../api/guests';
import {
  findDuplicateGuestGroups,
  type DuplicateGuestGroup,
} from '../lib/guestSimilarity';
import { formatDateHuman } from '../lib/dates';
import { formatNationalityDisplay } from '../lib/nationalities';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Table, Thead, Tbody, Tr, Th, Td } from '../components/ui/Table';
import { Badge } from '../components/ui/Badge';
import { Spinner } from '../components/ui/Spinner';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { GuestForm } from '../components/guest/GuestForm';
import { PrintReportHeader } from '../components/report/PrintReportHeader';
import { useToast } from '../components/ui/Toast';
import { useOptionalUnsavedChanges } from '../components/ui/UnsavedChangesProvider';
import { isOperatorRole } from '../lib/staffAuth';
import { friendlyError } from '../lib/errors';

export const GuestsPage: React.FC = () => {
  const { role } = useAuth();
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { confirmIfDirty, allowNextNavigation } = useOptionalUnsavedChanges();
  const isManager = role === 'manager';
  const canOperate = isOperatorRole(role);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isCreateGuestDirty, setIsCreateGuestDirty] = useState(false);
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false);
  const [isScanningDuplicates, setIsScanningDuplicates] = useState(false);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGuestGroup<GuestListItem>[]>([]);
  const [selectedPrimaryByGroup, setSelectedPrimaryByGroup] = useState<Record<string, string>>({});
  const [viewMode, setViewMode] = useState<'auto' | 'cards' | 'table'>('auto');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const { data: guests, isLoading, error } = useGuests(debouncedSearch);
  const createGuestMutation = useCreateGuest();
  const mergeDuplicatesMutation = useMergeDuplicateGuests();

  const scanDuplicates = async () => {
    setIsScanningDuplicates(true);
    try {
      const allGuests = await fetchAllGuestsForDuplicateScan();
      const groups = findDuplicateGuestGroups(allGuests);
      setDuplicateGroups(groups);
      const defaults: Record<string, string> = {};
      for (const grp of groups) {
        defaults[grp.key] = grp.recommendedPrimaryId;
      }
      setSelectedPrimaryByGroup(defaults);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    } finally {
      setIsScanningDuplicates(false);
    }
  };

  const handleOpenMergeModal = () => {
    setIsMergeModalOpen(true);
    void scanDuplicates();
  };

  const handleMergeGroup = async (group: DuplicateGuestGroup<GuestListItem>) => {
    const primaryId = selectedPrimaryByGroup[group.key] || group.recommendedPrimaryId;
    const primaryGuest = group.guests.find((g) => g.id === primaryId) || group.guests[0];
    const duplicates = group.guests.filter((g) => g.id !== primaryGuest.id);
    try {
      const res = await mergeDuplicatesMutation.mutateAsync({ primaryGuest, duplicates });
      showToast(
        'success',
        t('guest.mergeSuccess', {
          deleted: res.deletedCount,
          moved: res.movedBookings,
        })
      );
      await scanDuplicates();
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleCreateSubmit = async (data: GuestInsert | GuestUpdate) => {
    try {
      const created = await createGuestMutation.mutateAsync({
        ...data,
        full_name: data.full_name || '',
      });
      showToast('success', t('guest.guestSaved'));
      setIsCreateGuestDirty(false);
      setIsCreateModalOpen(false);
      allowNextNavigation();
      navigate(`/guests/${created.id}`);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const getGuestStats = (guest: GuestListItem) => {
    const validBookings = guest.bookings?.filter((b) => b.status !== 'cancelled') || [];
    const count = validBookings.length;
    let lastStay: string | null = null;
    if (validBookings.length > 0) {
      const sorted = [...validBookings].sort((a, b) => b.check_in.localeCompare(a.check_in));
      lastStay = sorted[0].check_in;
    }
    return { count, lastStay };
  };

  return (
    <div className="space-y-6">
      {/* Official Print Header */}
      <PrintReportHeader
        title={t('guest.title')}
        meta={[
          {
            label: t('nav.guests'),
            value: String(guests?.length || 0),
          },
        ]}
      />

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-navy">{t('guest.title')}</h1>
          <p className="text-sm text-muted mt-1">{t('nav.guests')}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {isManager && (
            <Button variant="secondary" onClick={handleOpenMergeModal}>
              👥 {t('guest.mergeDuplicatesBtn')}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => window.print()}
            disabled={!guests || guests.length === 0}
          >
            🖨️ {t('report.printPdf')}
          </Button>
          {canOperate && (
            <Button variant="primary" onClick={() => setIsCreateModalOpen(true)}>
              {t('guest.newGuest')}
            </Button>
          )}
        </div>
      </div>

      {/* Search Bar & View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="w-full max-w-md">
          <Input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t('guest.searchPlaceholder')}
          />
        </div>
        <div className="inline-flex items-center bg-stone/50 p-1 rounded-xl border border-line text-xs font-bold">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`px-3 py-1 rounded-lg transition-all flex items-center gap-1 ${
              viewMode === 'cards'
                ? 'bg-navy text-white shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
          >
            <span>⊞</span>
            <span>{t('today.viewCards')}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`px-3 py-1 rounded-lg transition-all flex items-center gap-1 ${
              viewMode === 'table' || viewMode === 'auto'
                ? 'bg-navy text-white shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
          >
            <span>☰</span>
            <span>{t('today.viewTable')}</span>
          </button>
        </div>
      </div>

      {/* Guests Table */}
      {isLoading ? (
        <div className="py-16 flex justify-center">
          <Spinner size="lg" />
        </div>
      ) : error ? (
        <div className="p-4 rounded-xl bg-danger/10 border border-danger/20 text-danger text-sm">
          {t(friendlyError(error))}
        </div>
      ) : !guests || guests.length === 0 ? (
        <EmptyState
          title={t('common.noData')}
          description={debouncedSearch ? t('errors.notFound') : t('guest.searchPlaceholder')}
          action={
            <Button variant="primary" size="sm" onClick={() => setIsCreateModalOpen(true)}>
              {t('guest.newGuest')}
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {/* Mobile-First Cards View (default on mobile < md, optional on desktop; never printed) */}
          <div
            className={
              viewMode === 'cards'
                ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 no-print'
                : viewMode === 'table'
                ? 'hidden'
                : 'grid grid-cols-1 gap-3 md:hidden no-print'
            }
          >
            {guests.map((guest) => {
              const { count, lastStay } = getGuestStats(guest);
              const isVip = guest.tags?.includes('vip');
              const isBlacklist = guest.tags?.includes('blacklist');

              return (
                <div
                  key={`card-${guest.id}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/guests/${guest.id}`)}
                  onKeyDown={(e) => e.key === 'Enter' && navigate(`/guests/${guest.id}`)}
                  className="rounded-2xl border border-line bg-white p-4 shadow-2xs hover:shadow-md transition-all space-y-2.5 text-start cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-base text-navy truncate">
                        {guest.full_name}
                      </div>
                      <div className="text-xs text-muted mt-0.5 flex items-center gap-3 flex-wrap">
                        {guest.phone && (
                          <a
                            href={`tel:${guest.phone}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-mono hover:text-navy"
                          >
                            📞 {guest.phone}
                          </a>
                        )}
                        {guest.nationality && (
                          <span>{formatNationalityDisplay(guest.nationality, lang)}</span>
                        )}
                      </div>
                    </div>
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-stone/70 text-navy font-bold text-xs shrink-0">
                      {count} {t('guest.staysCount')}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-line/60 text-xs">
                    <span className="text-muted">
                      {t('guest.lastStay')}:{' '}
                      <strong className="text-ink">
                        {lastStay ? formatDateHuman(lastStay, lang) : '—'}
                      </strong>
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {isVip && <Badge variant="gold">{t('guest.vip')}</Badge>}
                      {isBlacklist && <Badge variant="danger">{t('guest.blacklist')}</Badge>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div
            className={
              viewMode === 'cards'
                ? 'hidden print:block'
                : viewMode === 'table'
                ? ''
                : 'hidden md:block print:block'
            }
          >
        <Table>
          <Thead>
            <Tr>
              <Th>{t('guest.fullName')}</Th>
              <Th>{t('guest.phone')}</Th>
              <Th>{t('guest.nationality')}</Th>
              <Th>{t('guest.staysCount')}</Th>
              <Th>{t('guest.lastStay')}</Th>
              <Th>{t('guest.tags')}</Th>
            </Tr>
          </Thead>
          <Tbody>
            {guests.map((guest) => {
              const { count, lastStay } = getGuestStats(guest);
              const isVip = guest.tags?.includes('vip');
              const isBlacklist = guest.tags?.includes('blacklist');

              return (
                <Tr
                  key={guest.id}
                  onClick={() => navigate(`/guests/${guest.id}`)}
                  className="cursor-pointer hover:bg-mist/80"
                >
                  <Td className="font-semibold text-navy">
                    {guest.full_name}
                  </Td>
                  <Td className="text-muted text-xs">
                    {guest.phone || '—'}
                  </Td>
                  <Td className="text-muted text-xs">
                    {formatNationalityDisplay(guest.nationality, lang)}
                  </Td>
                  <Td className="text-xs">
                    <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-stone text-ink font-medium">
                      {count}
                    </span>
                  </Td>
                  <Td className="text-muted text-xs">
                    {lastStay ? formatDateHuman(lastStay, lang) : '—'}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isVip && (
                        <Badge variant="gold">
                          {t('guest.vip')}
                        </Badge>
                      )}
                      {isBlacklist && (
                        <Badge variant="danger">
                          {t('guest.blacklist')}
                        </Badge>
                      )}
                      {!isVip && !isBlacklist && (
                        <span className="text-muted text-xs">—</span>
                      )}
                    </div>
                  </Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
          </div>
        </div>
      )}

      {/* Create Guest Modal */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => {
          setIsCreateGuestDirty(false);
          setIsCreateModalOpen(false);
        }}
        title={t('guest.newGuest')}
        hasUnsavedChanges={isCreateGuestDirty}
      >
        <GuestForm
          onSubmit={handleCreateSubmit}
          onDirtyChange={setIsCreateGuestDirty}
          onSelectExistingGuest={(existing) => {
            setIsCreateGuestDirty(false);
            setIsCreateModalOpen(false);
            allowNextNavigation();
            navigate(`/guests/${existing.id}`);
          }}
          existingGuestAction="open"
          loading={createGuestMutation.isPending}
          onCancel={() =>
            confirmIfDirty(
              () => {
                setIsCreateGuestDirty(false);
                setIsCreateModalOpen(false);
              },
              { isDirtyOverride: isCreateGuestDirty }
            )
          }
        />
      </Modal>

      {/* Merge Duplicate Guests Modal (Manager) */}
      <Modal
        isOpen={isMergeModalOpen}
        onClose={() => setIsMergeModalOpen(false)}
        title={t('guest.mergeDuplicatesTitle')}
        maxWidth="2xl"
      >
        <div className="space-y-4 text-start">
          <p className="text-xs text-muted leading-relaxed">
            {t('guest.mergeDuplicatesSubtitle')}
          </p>

          {isScanningDuplicates ? (
            <div className="py-10 flex justify-center">
              <Spinner size="md" />
            </div>
          ) : duplicateGroups.length === 0 ? (
            <div className="p-6 rounded-xl bg-emerald-50 border border-emerald-200 text-center text-sm font-semibold text-emerald-800">
              ✅ {t('guest.mergeDuplicatesNone')}
            </div>
          ) : (
            <div className="space-y-3 max-h-[60vh] overflow-y-auto pe-1">
              {duplicateGroups.map((group) => {
                const chosenPrimaryId =
                  selectedPrimaryByGroup[group.key] || group.recommendedPrimaryId;
                const reasonLabel =
                  group.reason === 'exact_id'
                    ? t('guest.matchExactId')
                    : group.reason === 'exact_phone'
                    ? t('guest.matchExactPhone')
                    : t('guest.matchExactName');
                return (
                  <div
                    key={group.key}
                    className="p-3.5 rounded-xl border border-amber-300 bg-amber-50/40 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <Badge variant="warning">{reasonLabel}</Badge>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={mergeDuplicatesMutation.isPending}
                        onClick={() => void handleMergeGroup(group)}
                      >
                        🔗 {t('guest.mergeGroupBtn')}
                      </Button>
                    </div>
                    <div className="space-y-1.5">
                      {group.guests.map((g) => {
                        const stays = (g.bookings || []).filter((b) => b.status !== 'cancelled').length;
                        const isSelected = chosenPrimaryId === g.id;
                        return (
                          <label
                            key={g.id}
                            className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                              isSelected
                                ? 'bg-emerald-50 border-emerald-400'
                                : 'bg-white border-line hover:bg-stone/30'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`primary-${group.key}`}
                              checked={isSelected}
                              onChange={() =>
                                setSelectedPrimaryByGroup((prev) => ({
                                  ...prev,
                                  [group.key]: g.id,
                                }))
                              }
                              className="mt-1 text-navy"
                            />
                            <div className="min-w-0 flex-1 text-xs space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-navy">{g.full_name}</span>
                                {isSelected && (
                                  <Badge variant="success" className="text-[10px]">
                                    {t('guest.mergeKeepPrimary')}
                                  </Badge>
                                )}
                              </div>
                              <div className="text-[11px] text-muted flex items-center gap-3 flex-wrap font-mono">
                                {g.phone && <span>📞 {g.phone}</span>}
                                {g.id_number && <span>🪪 {g.id_number}</span>}
                                <span className="font-sans">
                                  {t('guest.staysCount')}: <strong>{stays}</strong>
                                </span>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
