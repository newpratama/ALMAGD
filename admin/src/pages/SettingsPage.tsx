import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n/I18nProvider';
import { useUnits, useUpdateUnit } from '../api/units';
import type { Unit } from '../api/units';
import { useBookingSources, useUpdateBookingSource } from '../api/bookings';
import type { BookingSource } from '../api/bookings';
import {
  useUnitBlocks,
  useCreateUnitBlock,
  useDeleteUnitBlock,
} from '../api/blocks';
import type { UnitBlock, UnitBlockInsert } from '../api/blocks';
import { todayISO, addDaysISO, formatDateHuman } from '../lib/dates';
import { formatIDR } from '../lib/money';
import { friendlyError } from '../lib/errors';
import {
  formatMissingFieldsMessage,
  isValidHexColor,
} from '../lib/validation';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { MoneyInput } from '../components/ui/MoneyInput';
import { Select } from '../components/ui/Select';
import { Field } from '../components/ui/Field';
import { Table, Thead, Tbody, Tr, Th, Td } from '../components/ui/Table';
import { Spinner } from '../components/ui/Spinner';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { StaffManagementTab } from '../components/settings/StaffManagementTab';
import { useToast } from '../components/ui/Toast';
import { useOptionalUnsavedChanges } from '../components/ui/UnsavedChangesProvider';

type TabType = 'units' | 'sources' | 'blocks' | 'staff';

const VALID_TABS: TabType[] = ['units', 'sources', 'blocks', 'staff'];

export const SettingsPage: React.FC = () => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { confirmIfDirty } = useOptionalUnsavedChanges();
  const [searchParams, setSearchParams] = useSearchParams();

  const tabParam = searchParams.get('tab') as TabType | null;
  const [activeTab, setActiveTabState] = useState<TabType>(() =>
    tabParam && VALID_TABS.includes(tabParam) ? tabParam : 'units'
  );

  const setActiveTab = (tab: TabType) => {
    setActiveTabState(tab);
    setSearchParams({ tab }, { replace: true });
  };

  useEffect(() => {
    if (tabParam && VALID_TABS.includes(tabParam) && tabParam !== activeTab) {
      setActiveTabState(tabParam);
    }
  }, [tabParam, activeTab]);

  // Units
  const { data: units = [], isLoading: loadingUnits } = useUnits();
  const updateUnitMutation = useUpdateUnit();
  const [editingUnit, setEditingUnit] = useState<Unit | null>(null);
  const [unitRateInput, setUnitRateInput] = useState<number>(0);
  const [unitRateError, setUnitRateError] = useState<string | null>(null);

  // Sources
  const {
    data: sources = [],
    isLoading: loadingSources,
    isFetching: fetchingSources,
    refetch: refetchSources,
  } = useBookingSources();
  const updateSourceMutation = useUpdateBookingSource();
  const [editingSource, setEditingSource] = useState<BookingSource | null>(null);
  const [sourceLabelInput, setSourceLabelInput] = useState<string>('');
  const [sourceColorInput, setSourceColorInput] = useState<string>('#536275');
  const [sourceErrors, setSourceErrors] = useState<{ label?: string; color?: string }>({});

  // Blocks
  const { data: blocks = [], isLoading: loadingBlocks } = useUnitBlocks();
  const createBlockMutation = useCreateUnitBlock();
  const deleteBlockMutation = useDeleteUnitBlock();
  const [isAddBlockOpen, setIsAddBlockOpen] = useState(false);
  const [blockUnitId, setBlockUnitId] = useState<number>(0);
  const [blockStart, setBlockStart] = useState<string>(todayISO());
  const [blockEnd, setBlockEnd] = useState<string>(addDaysISO(todayISO(), 2));
  const [blockReason, setBlockReason] = useState<string>('');
  const [initialBlockDefaults, setInitialBlockDefaults] = useState({
    unitId: 0,
    start: todayISO(),
    end: addDaysISO(todayISO(), 2),
  });
  const [blockErrors, setBlockErrors] = useState<{
    unit?: string;
    start?: string;
    end?: string;
    reason?: string;
  }>({});
  const [deletingBlock, setDeletingBlock] = useState<UnitBlock | null>(null);

  useEffect(() => {
    setUnitRateError(null);
  }, [editingUnit]);

  useEffect(() => {
    setSourceErrors({});
  }, [editingSource]);

  // ----------------------------------------------------
  // Handlers
  // ----------------------------------------------------
  const handleSaveUnitRate = async () => {
    if (!editingUnit) return;
    setUnitRateError(null);

    if (Number.isNaN(unitRateInput) || unitRateInput <= 0) {
      const msg = formatMissingFieldsMessage([t('settings.defaultRate')], t);
      setUnitRateError(t('validation.invalidValue', { field: t('settings.defaultRate') }));
      showToast('error', msg);
      return;
    }

    try {
      await updateUnitMutation.mutateAsync({
        id: editingUnit.id,
        updates: { default_rate: unitRateInput },
      });
      showToast('success', t('common.success'));
      setEditingUnit(null);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleToggleUnitActive = async (unit: Unit) => {
    try {
      await updateUnitMutation.mutateAsync({
        id: unit.id,
        updates: { active: !unit.active },
      });
      showToast('success', t('common.success'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleSaveSource = async () => {
    if (!editingSource) return;
    setSourceErrors({});

    const nextErrors: { label?: string; color?: string } = {};
    const missingFields: string[] = [];
    const extraDetails: string[] = [];

    if (!sourceLabelInput.trim()) {
      const labelField = t('settings.sourceLabelField');
      missingFields.push(labelField);
      nextErrors.label = t('validation.fieldRequired', { field: labelField });
    }
    if (!sourceColorInput.trim()) {
      const colorField = t('settings.sourceColorField');
      missingFields.push(colorField);
      nextErrors.color = t('validation.fieldRequired', { field: colorField });
    } else if (!isValidHexColor(sourceColorInput)) {
      extraDetails.push(t('validation.invalidColorHex'));
      nextErrors.color = t('validation.invalidColorHex');
    }

    if (missingFields.length > 0 || extraDetails.length > 0) {
      setSourceErrors(nextErrors);
      showToast('error', formatMissingFieldsMessage(missingFields, t, extraDetails));
      return;
    }

    try {
      await updateSourceMutation.mutateAsync({
        code: editingSource.code,
        updates: { label: sourceLabelInput.trim(), color: sourceColorInput.trim() },
      });
      showToast('success', t('common.success'));
      setEditingSource(null);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleToggleSourceActive = async (s: BookingSource) => {
    try {
      await updateSourceMutation.mutateAsync({
        code: s.code,
        updates: { active: !s.active },
      });
      showToast('success', t('common.success'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleCreateBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBlockErrors({});

    const nextErrors: Record<string, string> = {};
    const missingFields: string[] = [];
    const extraDetails: string[] = [];

    if (!blockUnitId) {
      missingFields.push(t('settings.blockUnit'));
      nextErrors.unit = t('validation.fieldRequired', { field: t('settings.blockUnit') });
    }
    if (!blockStart) {
      missingFields.push(t('settings.blockStart'));
      nextErrors.start = t('validation.fieldRequired', { field: t('settings.blockStart') });
    }
    if (!blockEnd) {
      missingFields.push(t('settings.blockEnd'));
      nextErrors.end = t('validation.fieldRequired', { field: t('settings.blockEnd') });
    } else if (blockStart && blockEnd <= blockStart) {
      extraDetails.push(t('validation.endAfterStart'));
      nextErrors.end = t('validation.endAfterStart');
    }
    if (!blockReason.trim()) {
      missingFields.push(t('settings.blockReason'));
      nextErrors.reason = t('validation.fieldRequired', { field: t('settings.blockReason') });
    }

    if (missingFields.length > 0 || extraDetails.length > 0) {
      setBlockErrors(nextErrors);
      showToast('error', formatMissingFieldsMessage(missingFields, t, extraDetails));
      return;
    }

    try {
      const payload: UnitBlockInsert = {
        unit_id: blockUnitId,
        start_date: blockStart,
        end_date: blockEnd,
        reason: blockReason.trim(),
      };
      await createBlockMutation.mutateAsync(payload);
      showToast('success', t('common.success'));
      setIsAddBlockOpen(false);
      setBlockStart(todayISO());
      setBlockEnd(addDaysISO(todayISO(), 2));
      setBlockReason('');
      setBlockErrors({});
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleDeleteBlock = async () => {
    if (!deletingBlock) return;
    try {
      await deleteBlockMutation.mutateAsync(deletingBlock.id);
      showToast('success', t('common.success'));
      setDeletingBlock(null);
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  return (
    <div className="space-y-6 text-start">
      {/* Page Title */}
      <div>
        <h1 className="text-2xl font-bold text-navy">{t('nav.settings')}</h1>
      </div>

      {/* Tabs Bar */}
      <div className="flex items-center gap-2 border-b border-line pb-1 overflow-x-auto">
        {(['units', 'sources', 'blocks', 'staff'] as TabType[]).map((tab) => {
          const tabLabel = {
            units: t('settings.tabUnits'),
            sources: t('settings.tabSources'),
            blocks: t('settings.tabBlocks'),
            staff: t('settings.tabStaff'),
          }[tab];

          const isActive = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-t-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                isActive
                  ? 'border-b-2 border-navy text-navy bg-white shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {tabLabel}
            </button>
          );
        })}
      </div>

      {/* -------------------------------------------------- */}
      {/* Tab 1: Units & Rates */}
      {/* -------------------------------------------------- */}
      {activeTab === 'units' && (
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-navy">
              {t('settings.tabUnits')} ({units.length})
            </h2>
          </div>

          {loadingUnits ? (
            <div className="py-20 flex justify-center">
              <Spinner size="lg" />
            </div>
          ) : (
            <Table>
              <Thead>
                <Tr>
                  <Th>No</Th>
                  <Th>{t('booking.unit')}</Th>
                  <Th>{t('settings.unitKindCol')}</Th>
                  <Th>{t('settings.defaultRate')}</Th>
                  <Th>{t('settings.active')}</Th>
                  <Th>{t('common.actions')}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {units.map((unit) => (
                  <Tr key={unit.id} className={unit.kind === 'villa' ? 'bg-mist/30 font-bold' : ''}>
                    <Td className="text-xs text-muted">{unit.sort_order}</Td>
                    <Td className="font-semibold text-ink">
                      {unit.kind === 'villa' ? `★ ${unit.name}` : unit.name}
                    </Td>
                    <Td className="text-xs text-muted uppercase">
                      {unit.kind}
                    </Td>
                    <Td className="font-bold text-navy text-xs">
                      {unit.default_rate ? formatIDR(Number(unit.default_rate)) : '—'}
                    </Td>
                    <Td>
                      <button
                        type="button"
                        onClick={() => handleToggleUnitActive(unit)}
                        className={`px-2 py-0.5 rounded text-xs font-semibold ${
                          unit.active
                            ? 'bg-success/15 text-success'
                            : 'bg-danger/15 text-danger'
                        }`}
                      >
                        {unit.active ? t('common.yes') : t('common.no')}
                      </button>
                    </Td>
                    <Td>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setEditingUnit(unit);
                          setUnitRateInput(Number(unit.default_rate || 0));
                        }}
                      >
                        {t('common.edit')}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          )}
        </Card>
      )}

      {/* -------------------------------------------------- */}
      {/* Tab 2: Booking Sources */}
      {/* -------------------------------------------------- */}
      {activeTab === 'sources' && (
        <Card>
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-base font-bold text-navy">
              {t('settings.tabSources')} ({sources.length})
            </h2>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void refetchSources()}
              loading={fetchingSources}
            >
              ↻ {t('common.refresh')}
            </Button>
          </div>

          {loadingSources ? (
            <div className="py-20 flex justify-center">
              <Spinner size="lg" />
            </div>
          ) : sources.length === 0 ? (
            <EmptyState
              title={t('common.noData')}
              action={
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void refetchSources()}
                  loading={fetchingSources}
                >
                  ↻ {t('common.refresh')}
                </Button>
              }
            />
          ) : (
            <Table>
              <Thead>
                <Tr>
                  <Th>{t('settings.sourceCodeCol')}</Th>
                  <Th>{t('settings.sourceNameCol')}</Th>
                  <Th>{t('settings.sourceColorCol')}</Th>
                  <Th>{t('settings.active')}</Th>
                  <Th>{t('common.actions')}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {sources.map((src) => (
                  <Tr key={src.code}>
                    <Td className="font-mono text-xs font-bold text-navy">{src.code}</Td>
                    <Td className="font-semibold text-ink">{src.label}</Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        <span
                          className="w-4 h-4 rounded-full border border-line"
                          style={{ backgroundColor: src.color }}
                        />
                        <span className="font-mono text-xs text-muted">{src.color}</span>
                      </div>
                    </Td>
                    <Td>
                      <button
                        type="button"
                        onClick={() => handleToggleSourceActive(src)}
                        className={`px-2 py-0.5 rounded text-xs font-semibold ${
                          src.active
                            ? 'bg-success/15 text-success'
                            : 'bg-danger/15 text-danger'
                        }`}
                      >
                        {src.active ? t('common.yes') : t('common.no')}
                      </button>
                    </Td>
                    <Td>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setEditingSource(src);
                          setSourceLabelInput(src.label);
                          setSourceColorInput(src.color);
                        }}
                      >
                        {t('common.edit')}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          )}
        </Card>
      )}

      {/* -------------------------------------------------- */}
      {/* Tab 3: Maintenance Blocks */}
      {/* -------------------------------------------------- */}
      {activeTab === 'blocks' && (
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-navy">
              {t('settings.tabBlocks')} ({blocks.length})
            </h2>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                const defaultUnitId = units.length > 0 ? units[0].id : 0;
                const defaultStart = todayISO();
                const defaultEnd = addDaysISO(todayISO(), 2);
                setBlockUnitId(defaultUnitId);
                setBlockStart(defaultStart);
                setBlockEnd(defaultEnd);
                setInitialBlockDefaults({
                  unitId: defaultUnitId,
                  start: defaultStart,
                  end: defaultEnd,
                });
                setBlockReason('');
                setBlockErrors({});
                setIsAddBlockOpen(true);
              }}
            >
              + {t('settings.addBlock')}
            </Button>
          </div>

          {loadingBlocks ? (
            <div className="py-20 flex justify-center">
              <Spinner size="lg" />
            </div>
          ) : blocks.length === 0 ? (
            <EmptyState
              title={t('common.noData')}
              description={t('settings.tabBlocks')}
            />
          ) : (
            <Table>
              <Thead>
                <Tr>
                  <Th>{t('booking.unit')}</Th>
                  <Th>{t('settings.blockStart')}</Th>
                  <Th>{t('settings.blockEnd')}</Th>
                  <Th>{t('settings.blockReason')}</Th>
                  <Th>{t('common.actions')}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {blocks.map((b) => (
                  <Tr key={b.id}>
                    <Td className="font-bold text-navy">{b.units?.name || b.unit_id}</Td>
                    <Td className="text-xs text-muted">{formatDateHuman(b.start_date, lang)}</Td>
                    <Td className="text-xs text-muted">{formatDateHuman(b.end_date, lang)}</Td>
                    <Td className="text-xs font-medium text-ink">{b.reason}</Td>
                    <Td>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setDeletingBlock(b)}
                      >
                        {t('common.delete')}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          )}
        </Card>
      )}

      {/* -------------------------------------------------- */}
      {/* Tab 4: Staff Management */}
      {/* -------------------------------------------------- */}
      {activeTab === 'staff' && <StaffManagementTab />}

      {/* -------------------------------------------------- */}
      {/* Modals */}
      {/* -------------------------------------------------- */}
      {/* Edit Unit Rate Modal */}
      <Modal
        isOpen={Boolean(editingUnit)}
        onClose={() => setEditingUnit(null)}
        title={`${t('common.edit')} ${editingUnit?.name || ''}`}
        hasUnsavedChanges={
          Boolean(editingUnit) && unitRateInput !== Number(editingUnit?.default_rate || 0)
        }
      >
        <div className="space-y-4">
          <Field label={t('settings.defaultRate')} required error={unitRateError || undefined}>
            <MoneyInput
              value={unitRateInput}
              error={Boolean(unitRateError)}
              onChange={(val) => {
                setUnitRateInput(val);
                setUnitRateError(null);
              }}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() =>
                confirmIfDirty(() => setEditingUnit(null), {
                  isDirtyOverride:
                    Boolean(editingUnit) &&
                    unitRateInput !== Number(editingUnit?.default_rate || 0),
                })
              }
            >
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={handleSaveUnitRate}>
              {t('common.save')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit Source Modal */}
      <Modal
        isOpen={Boolean(editingSource)}
        onClose={() => setEditingSource(null)}
        title={`${t('common.edit')} ${editingSource?.code || ''}`}
        hasUnsavedChanges={
          Boolean(editingSource) &&
          (sourceLabelInput !== editingSource?.label ||
            sourceColorInput !== editingSource?.color)
        }
      >
        <div className="space-y-4">
          <Field label={t('settings.sourceLabelField')} required error={sourceErrors.label}>
            <Input
              type="text"
              error={Boolean(sourceErrors.label)}
              value={sourceLabelInput}
              onChange={(e) => {
                setSourceLabelInput(e.target.value);
                setSourceErrors((prev) => ({ ...prev, label: undefined }));
              }}
            />
          </Field>
          <Field label={t('settings.sourceColorField')} required error={sourceErrors.color}>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={isValidHexColor(sourceColorInput) ? sourceColorInput : '#536275'}
                onChange={(e) => {
                  setSourceColorInput(e.target.value);
                  setSourceErrors((prev) => ({ ...prev, color: undefined }));
                }}
                className="w-10 h-10 rounded border border-line cursor-pointer"
              />
              <Input
                type="text"
                error={Boolean(sourceErrors.color)}
                value={sourceColorInput}
                onChange={(e) => {
                  setSourceColorInput(e.target.value);
                  setSourceErrors((prev) => ({ ...prev, color: undefined }));
                }}
                className="w-32 font-mono"
              />
            </div>
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() =>
                confirmIfDirty(() => setEditingSource(null), {
                  isDirtyOverride:
                    Boolean(editingSource) &&
                    (sourceLabelInput !== editingSource?.label ||
                      sourceColorInput !== editingSource?.color),
                })
              }
            >
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={handleSaveSource}>
              {t('common.save')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Add Maintenance Block Modal */}
      <Modal
        isOpen={isAddBlockOpen}
        onClose={() => setIsAddBlockOpen(false)}
        title={t('settings.addBlock')}
        hasUnsavedChanges={
          isAddBlockOpen &&
          (blockReason.trim() !== '' ||
            blockStart !== initialBlockDefaults.start ||
            blockEnd !== initialBlockDefaults.end ||
            blockUnitId !== initialBlockDefaults.unitId)
        }
      >
        <form onSubmit={handleCreateBlock} className="space-y-4" noValidate>
          <Field label={t('settings.blockUnit')} required error={blockErrors.unit}>
            <Select
              error={Boolean(blockErrors.unit)}
              value={blockUnitId ? String(blockUnitId) : ''}
              onChange={(e) => {
                setBlockUnitId(parseInt(e.target.value, 10) || 0);
                setBlockErrors((prev) => ({ ...prev, unit: undefined }));
              }}
            >
              {units.length === 0 && <option value="">-- {t('booking.unitRequired')} --</option>}
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('settings.blockStart')} required error={blockErrors.start}>
              <Input
                type="date"
                error={Boolean(blockErrors.start)}
                value={blockStart}
                onChange={(e) => {
                  setBlockStart(e.target.value);
                  setBlockErrors((prev) => ({ ...prev, start: undefined, end: undefined }));
                }}
              />
            </Field>
            <Field label={t('settings.blockEnd')} required error={blockErrors.end}>
              <Input
                type="date"
                error={Boolean(blockErrors.end)}
                value={blockEnd}
                onChange={(e) => {
                  setBlockEnd(e.target.value);
                  setBlockErrors((prev) => ({ ...prev, end: undefined }));
                }}
              />
            </Field>
          </div>

          <Field label={t('settings.blockReason')} required error={blockErrors.reason}>
            <Input
              type="text"
              error={Boolean(blockErrors.reason)}
              placeholder={t('settings.blockReasonPlaceholder')}
              value={blockReason}
              onChange={(e) => {
                setBlockReason(e.target.value);
                setBlockErrors((prev) => ({ ...prev, reason: undefined }));
              }}
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              type="button"
              onClick={() =>
                confirmIfDirty(() => setIsAddBlockOpen(false), {
                  isDirtyOverride:
                    blockReason.trim() !== '' ||
                    blockStart !== initialBlockDefaults.start ||
                    blockEnd !== initialBlockDefaults.end ||
                    blockUnitId !== initialBlockDefaults.unitId,
                })
              }
            >
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit">
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Block Confirm */}
      <ConfirmDialog
        isOpen={Boolean(deletingBlock)}
        onClose={() => setDeletingBlock(null)}
        onConfirm={handleDeleteBlock}
        title={t('common.delete')}
        message={t('settings.deleteBlockConfirm')}
      />
    </div>
  );
};
