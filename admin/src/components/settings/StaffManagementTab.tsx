import React, { useMemo, useState } from 'react';
import {
  Copy,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { useAuth } from '../../auth/AuthProvider';
import { useI18n } from '../../i18n/I18nProvider';
import {
  useCreateStaffAccount,
  useManagedStaffList,
  useResetStaffPassword,
  useToggleStaffActive,
  useUpdateStaffAccount,
  type ManagedStaffMember,
} from '../../api/staff';
import {
  canChangeStaffRoleOrActive,
  generateSecurePassword,
  normalizeUsername,
  validatePassword,
  validateUsername,
  type StaffRole,
} from '../../lib/staffAuth';
import { formatDateTimeNumeric } from '../../lib/dates';
import { friendlyError } from '../../lib/errors';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Field } from '../ui/Field';
import { Badge } from '../ui/Badge';
import { Spinner } from '../ui/Spinner';
import { Modal } from '../ui/Modal';
import { Table, Thead, Tbody, Tr, Th, Td } from '../ui/Table';
import { useToast } from '../ui/Toast';
import { useOptionalUnsavedChanges } from '../ui/UnsavedChangesProvider';

const ROLE_BADGE_VARIANT: Record<StaffRole, 'gold' | 'navy' | 'success'> = {
  manager: 'gold',
  reception: 'navy',
  accountant: 'success',
};

export const StaffManagementTab: React.FC = () => {
  const { user } = useAuth();
  const { t } = useI18n();
  const { showToast } = useToast();
  const { confirmIfDirty } = useOptionalUnsavedChanges();

  const { data: staffList = [], isLoading } = useManagedStaffList();
  const createMutation = useCreateStaffAccount();
  const updateMutation = useUpdateStaffAccount();
  const resetPwMutation = useResetStaffPassword();
  const toggleActiveMutation = useToggleStaffActive();

  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Add Staff Modal state
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [addFullName, setAddFullName] = useState('');
  const [addUsername, setAddUsername] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addShowPw, setAddShowPw] = useState(false);
  const [addRole, setAddRole] = useState<StaffRole>('reception');
  const [addEmail, setAddEmail] = useState('');
  const [addMustChange, setAddMustChange] = useState(true);
  const [addErrors, setAddErrors] = useState<Record<string, string>>({});

  // Edit Staff Modal state
  const [editingStaff, setEditingStaff] = useState<ManagedStaffMember | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editRole, setEditRole] = useState<StaffRole>('reception');
  const [editEmail, setEditEmail] = useState('');
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

  // Reset Password Modal state
  const [resetTarget, setResetTarget] = useState<ManagedStaffMember | null>(null);
  const [resetPw, setResetPw] = useState('');
  const [resetShowPw, setResetShowPw] = useState(false);
  const [resetMustChange, setResetMustChange] = useState(true);
  const [resetError, setResetError] = useState<string | null>(null);

  // One-time created / reset credentials card modal
  const [credentialsCard, setCredentialsCard] = useState<{
    fullName: string;
    username: string;
    password: string;
    mustChange: boolean;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  const activeManagerCount = useMemo(
    () => staffList.filter((s) => s.active && s.role === 'manager').length,
    [staffList]
  );

  const filteredStaff = useMemo(() => {
    if (statusFilter === 'active') return staffList.filter((s) => s.active);
    if (statusFilter === 'inactive') return staffList.filter((s) => !s.active);
    return staffList;
  }, [staffList, statusFilter]);

  const openAddModal = () => {
    setAddFullName('');
    setAddUsername('');
    setAddPassword(generateSecurePassword(12));
    setAddShowPw(true);
    setAddRole('reception');
    setAddEmail('');
    setAddMustChange(true);
    setAddErrors({});
    setIsAddOpen(true);
  };

  const openEditModal = (s: ManagedStaffMember) => {
    setEditingStaff(s);
    setEditFullName(s.full_name);
    setEditUsername(s.username || '');
    setEditRole(s.role);
    setEditEmail(s.email || '');
    setEditErrors({});
  };

  const openResetModal = (s: ManagedStaffMember) => {
    setResetTarget(s);
    setResetPw(generateSecurePassword(12));
    setResetShowPw(true);
    setResetMustChange(true);
    setResetError(null);
  };

  const addPwStrength = validatePassword(addPassword).strength;
  const resetPwStrength = validatePassword(resetPw).strength;

  const isAddDirty =
    isAddOpen &&
    (addFullName.trim() !== '' || addUsername.trim() !== '' || addEmail.trim() !== '');
  const isEditDirty =
    Boolean(editingStaff) &&
    (editFullName.trim() !== (editingStaff?.full_name || '') ||
      normalizeUsername(editUsername) !== (editingStaff?.username || '') ||
      editRole !== editingStaff?.role ||
      editEmail.trim() !== (editingStaff?.email || ''));

  const handleCopyCredentials = async () => {
    if (!credentialsCard) return;
    const text = [
      `ALMAGD Admin`,
      `${t('settings.staffName')}: ${credentialsCard.fullName}`,
      `${t('settings.staffUsername')}: ${credentialsCard.username}`,
      `${t('settings.staffPassword')}: ${credentialsCard.password}`,
      credentialsCard.mustChange ? `(${t('settings.staffMustChangePassword')})` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCreds(true);
      showToast('success', t('settings.credentialsCopied'));
      window.setTimeout(() => setCopiedCreds(false), 2000);
    } catch {
      showToast('info', text);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!addFullName.trim()) {
      errs.fullName = t('validation.fieldRequired', { field: t('settings.staffName') });
    }
    const uCheck = validateUsername(addUsername);
    if (!uCheck.valid) {
      errs.username = t(uCheck.errorKey || 'settings.staffUsernameInvalid');
    }
    const pCheck = validatePassword(addPassword);
    if (!pCheck.valid) {
      errs.password = t(pCheck.errorKey || 'errors.weakPassword');
    }
    if (Object.keys(errs).length > 0) {
      setAddErrors(errs);
      return;
    }

    try {
      const created = await createMutation.mutateAsync({
        full_name: addFullName.trim(),
        username: uCheck.normalized,
        password: addPassword,
        role: addRole,
        email: addEmail.trim() || null,
        must_change_password: addMustChange,
      });
      setIsAddOpen(false);
      setCredentialsCard({
        fullName: created.full_name,
        username: created.username || uCheck.normalized,
        password: addPassword,
        mustChange: addMustChange,
      });
      setCopiedCreds(false);
      showToast('success', t('settings.staffCreatedSuccess'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    const errs: Record<string, string> = {};
    if (!editFullName.trim()) {
      errs.fullName = t('validation.fieldRequired', { field: t('settings.staffName') });
    }
    const uCheck = validateUsername(editUsername);
    if (!uCheck.valid) {
      errs.username = t(uCheck.errorKey || 'settings.staffUsernameInvalid');
    }
    const guard = canChangeStaffRoleOrActive({
      currentUserId: user?.id || '',
      targetId: editingStaff.id,
      currentRole: editingStaff.role,
      nextRole: editRole,
      currentActive: editingStaff.active,
      nextActive: editingStaff.active,
      activeManagerCount,
    });
    if (!guard.allowed) {
      showToast('error', t(guard.reasonKey || 'errors.forbidden'));
      return;
    }
    if (Object.keys(errs).length > 0) {
      setEditErrors(errs);
      return;
    }

    try {
      await updateMutation.mutateAsync({
        id: editingStaff.id,
        full_name: editFullName.trim(),
        username: uCheck.normalized,
        role: editRole,
        email: editEmail.trim() || null,
      });
      setEditingStaff(null);
      showToast('success', t('common.success'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    const pCheck = validatePassword(resetPw);
    if (!pCheck.valid) {
      setResetError(t(pCheck.errorKey || 'errors.weakPassword'));
      return;
    }
    try {
      await resetPwMutation.mutateAsync({
        id: resetTarget.id,
        password: resetPw,
        must_change_password: resetMustChange,
      });
      const card = {
        fullName: resetTarget.full_name,
        username: resetTarget.username || resetTarget.full_name,
        password: resetPw,
        mustChange: resetMustChange,
      };
      setResetTarget(null);
      setCredentialsCard(card);
      setCopiedCreds(false);
      showToast('success', t('settings.passwordResetSuccess'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const handleToggleActive = async (target: ManagedStaffMember) => {
    const nextActive = !target.active;
    const guard = canChangeStaffRoleOrActive({
      currentUserId: user?.id || '',
      targetId: target.id,
      currentRole: target.role,
      nextRole: target.role,
      currentActive: target.active,
      nextActive,
      activeManagerCount,
    });
    if (!guard.allowed) {
      showToast('error', t(guard.reasonKey || 'errors.forbidden'));
      return;
    }
    try {
      await toggleActiveMutation.mutateAsync({ id: target.id, active: nextActive });
      showToast('success', t('common.success'));
    } catch (err) {
      showToast('error', t(friendlyError(err)));
    }
  };

  const strengthBar = (strength: 'weak' | 'medium' | 'strong') =>
    strength === 'strong'
      ? 'bg-emerald-500 w-full'
      : strength === 'medium'
      ? 'bg-amber-500 w-2/3'
      : 'bg-danger w-1/3';

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-mist/60 border border-line text-xs text-ink leading-relaxed">
        ℹ️ {t('settings.staffExplanation')}
      </div>

      <Card className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-base font-bold text-navy">
              {t('settings.tabStaff')} ({filteredStaff.length})
            </h2>
            <div className="inline-flex bg-stone/50 p-0.5 rounded-lg border border-line text-[11px] font-bold">
              {(['all', 'active', 'inactive'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStatusFilter(f)}
                  className={`px-2.5 py-1 rounded-md transition ${
                    statusFilter === f ? 'bg-navy text-white' : 'text-muted hover:text-ink'
                  }`}
                >
                  {f === 'all'
                    ? t('common.all')
                    : f === 'active'
                    ? t('settings.staffFilterActive')
                    : t('settings.staffFilterInactive')}
                </button>
              ))}
            </div>
          </div>

          <Button variant="primary" size="sm" onClick={openAddModal}>
            <UserPlus className="w-4 h-4" />
            <span>{t('settings.addStaff')}</span>
          </Button>
        </div>

        {isLoading ? (
          <div className="py-16 flex justify-center">
            <Spinner size="lg" />
          </div>
        ) : (
          <Table>
            <Thead>
              <Tr>
                <Th>{t('settings.staffName')}</Th>
                <Th>{t('settings.staffUsername')}</Th>
                <Th>{t('settings.staffRole')}</Th>
                <Th>{t('settings.active')}</Th>
                <Th>{t('settings.staffLastLogin')}</Th>
                <Th>{t('common.actions')}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {filteredStaff.map((s) => (
                <Tr key={s.id} className={!s.active ? 'opacity-65 bg-stone/20' : ''}>
                  <Td>
                    <div className="font-bold text-navy">{s.full_name}</div>
                    {s.email && (
                      <div className="text-[11px] text-muted font-mono">{s.email}</div>
                    )}
                  </Td>
                  <Td className="font-mono text-xs font-semibold text-ink">
                    {s.username ? `@${s.username}` : '—'}
                  </Td>
                  <Td>
                    <Badge variant={ROLE_BADGE_VARIANT[s.role] || 'navy'}>
                      {t(`role.${s.role}`)}
                    </Badge>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant={s.active ? 'success' : 'danger'}>
                        {s.active ? t('settings.staffFilterActive') : t('settings.staffFilterInactive')}
                      </Badge>
                      {s.must_change_password && (
                        <Badge variant="warning">
                          <ShieldAlert className="w-3 h-3 inline me-1" />
                          {t('settings.staffMustChangeBadge')}
                        </Badge>
                      )}
                    </div>
                  </Td>
                  <Td className="text-xs font-mono text-muted">
                    {s.last_login_at ? formatDateTimeNumeric(s.last_login_at) : '—'}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button variant="secondary" size="sm" onClick={() => openEditModal(s)}>
                        <Pencil className="w-3.5 h-3.5" />
                        <span>{t('common.edit')}</span>
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => openResetModal(s)}>
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>{t('settings.resetPasswordBtn')}</span>
                      </Button>
                      <Button
                        variant={s.active ? 'ghost' : 'secondary'}
                        size="sm"
                        loading={toggleActiveMutation.isPending}
                        onClick={() => void handleToggleActive(s)}
                      >
                        {s.active ? (
                          <>
                            <UserX className="w-3.5 h-3.5 text-danger" />
                            <span className="text-danger">{t('settings.deactivateBtn')}</span>
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                            <span className="text-emerald-700">{t('settings.activateBtn')}</span>
                          </>
                        )}
                      </Button>
                    </div>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
      </Card>

      {/* Add Staff Modal */}
      <Modal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        title={t('settings.addStaff')}
        hasUnsavedChanges={isAddDirty}
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4" noValidate>
          <Field label={t('settings.staffName')} required error={addErrors.fullName}>
            <Input
              value={addFullName}
              onChange={(e) => {
                setAddFullName(e.target.value);
                setAddErrors((p) => ({ ...p, fullName: '' }));
              }}
              placeholder={t('settings.staffNamePlaceholder')}
              error={Boolean(addErrors.fullName)}
            />
          </Field>

          <Field
            label={t('settings.staffUsername')}
            required
            error={addErrors.username}
            hint={t('settings.staffUsernameHint')}
          >
            <Input
              value={addUsername}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              dir="ltr"
              onChange={(e) => {
                setAddUsername(e.target.value);
                setAddErrors((p) => ({ ...p, username: '' }));
              }}
              placeholder="reception1"
              error={Boolean(addErrors.username)}
            />
          </Field>

          <Field label={t('settings.staffPassword')} required error={addErrors.password}>
            <div className="space-y-1.5">
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Input
                    type={addShowPw ? 'text' : 'password'}
                    value={addPassword}
                    dir="ltr"
                    onChange={(e) => {
                      setAddPassword(e.target.value);
                      setAddErrors((p) => ({ ...p, password: '' }));
                    }}
                    error={Boolean(addErrors.password)}
                  />
                  <button
                    type="button"
                    onClick={() => setAddShowPw((v) => !v)}
                    className="absolute inset-y-0 end-0 px-2.5 flex items-center text-muted hover:text-navy"
                    tabIndex={-1}
                  >
                    {addShowPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setAddPassword(generateSecurePassword(12));
                    setAddShowPw(true);
                    setAddErrors((p) => ({ ...p, password: '' }));
                  }}
                  title={t('settings.generatePasswordBtn')}
                >
                  <RefreshCw className="w-4 h-4" />
                </Button>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div className={`h-full transition-all ${strengthBar(addPwStrength)}`} />
              </div>
            </div>
          </Field>

          <Field label={t('settings.staffRole')} required>
            <Select value={addRole} onChange={(e) => setAddRole(e.target.value as StaffRole)}>
              <option value="reception">{t('role.reception')}</option>
              <option value="accountant">{t('role.accountant')}</option>
              <option value="manager">{t('role.manager')}</option>
            </Select>
          </Field>

          <Field label={t('settings.staffEmailOptional')}>
            <Input
              type="email"
              dir="ltr"
              value={addEmail}
              onChange={(e) => setAddEmail(e.target.value)}
              placeholder="name@example.com"
            />
          </Field>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer text-xs">
            <input
              type="checkbox"
              checked={addMustChange}
              onChange={(e) => setAddMustChange(e.target.checked)}
              className="mt-0.5 rounded border-line text-navy focus:ring-navy"
            />
            <span className="font-semibold text-amber-950">
              {t('settings.staffMustChangePassword')}
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                confirmIfDirty(() => setIsAddOpen(false), { isDirtyOverride: isAddDirty })
              }
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={createMutation.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Staff Modal */}
      <Modal
        isOpen={Boolean(editingStaff)}
        onClose={() => setEditingStaff(null)}
        title={t('settings.editStaffTitle')}
        hasUnsavedChanges={isEditDirty}
      >
        <form onSubmit={handleEditSubmit} className="space-y-4" noValidate>
          <Field label={t('settings.staffName')} required error={editErrors.fullName}>
            <Input
              value={editFullName}
              onChange={(e) => {
                setEditFullName(e.target.value);
                setEditErrors((p) => ({ ...p, fullName: '' }));
              }}
              error={Boolean(editErrors.fullName)}
            />
          </Field>

          <Field
            label={t('settings.staffUsername')}
            required
            error={editErrors.username}
            hint={t('settings.staffUsernameHint')}
          >
            <Input
              value={editUsername}
              dir="ltr"
              autoCapitalize="none"
              autoCorrect="off"
              onChange={(e) => {
                setEditUsername(e.target.value);
                setEditErrors((p) => ({ ...p, username: '' }));
              }}
              error={Boolean(editErrors.username)}
            />
          </Field>

          <Field label={t('settings.staffRole')} required>
            <Select value={editRole} onChange={(e) => setEditRole(e.target.value as StaffRole)}>
              <option value="reception">{t('role.reception')}</option>
              <option value="accountant">{t('role.accountant')}</option>
              <option value="manager">{t('role.manager')}</option>
            </Select>
          </Field>

          <Field label={t('settings.staffEmailOptional')}>
            <Input
              type="email"
              dir="ltr"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              placeholder="name@example.com"
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                confirmIfDirty(() => setEditingStaff(null), { isDirtyOverride: isEditDirty })
              }
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={updateMutation.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        isOpen={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`${t('settings.resetPasswordBtn')} — ${resetTarget?.full_name || ''}`}
      >
        <form onSubmit={handleResetSubmit} className="space-y-4" noValidate>
          <Field label={t('auth.newPassword')} required error={resetError || undefined}>
            <div className="space-y-1.5">
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Input
                    type={resetShowPw ? 'text' : 'password'}
                    value={resetPw}
                    dir="ltr"
                    onChange={(e) => {
                      setResetPw(e.target.value);
                      setResetError(null);
                    }}
                    error={Boolean(resetError)}
                  />
                  <button
                    type="button"
                    onClick={() => setResetShowPw((v) => !v)}
                    className="absolute inset-y-0 end-0 px-2.5 flex items-center text-muted hover:text-navy"
                    tabIndex={-1}
                  >
                    {resetShowPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setResetPw(generateSecurePassword(12));
                    setResetShowPw(true);
                    setResetError(null);
                  }}
                >
                  <RefreshCw className="w-4 h-4" />
                </Button>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div className={`h-full transition-all ${strengthBar(resetPwStrength)}`} />
              </div>
            </div>
          </Field>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer text-xs">
            <input
              type="checkbox"
              checked={resetMustChange}
              onChange={(e) => setResetMustChange(e.target.checked)}
              className="mt-0.5 rounded border-line text-navy focus:ring-navy"
            />
            <span className="font-semibold text-amber-950">
              {t('settings.staffMustChangePassword')}
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setResetTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={resetPwMutation.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Created / Reset Credentials Copy Modal */}
      <Modal
        isOpen={Boolean(credentialsCard)}
        onClose={() => setCredentialsCard(null)}
        title={t('settings.credentialsCardTitle')}
        maxWidth="sm"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="primary" size="sm" onClick={() => void handleCopyCredentials()}>
              {copiedCreds ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedCreds ? t('settings.copiedLabel') : t('settings.copyCredentialsBtn')}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setCredentialsCard(null)}>
              {t('common.close')}
            </Button>
          </div>
        }
      >
        {credentialsCard && (
          <div className="space-y-3 text-sm">
            <p className="text-xs text-muted">{t('settings.credentialsCardHint')}</p>
            <div className="p-3.5 rounded-xl bg-mist border border-line space-y-2 font-mono text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-muted font-sans">{t('settings.staffName')}:</span>
                <span className="font-bold text-navy font-sans">{credentialsCard.fullName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted font-sans">{t('settings.staffUsername')}:</span>
                <span className="font-bold text-ink" dir="ltr">
                  {credentialsCard.username}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted font-sans">{t('settings.staffPassword')}:</span>
                <span className="font-bold text-emerald-800" dir="ltr">
                  {credentialsCard.password}
                </span>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
