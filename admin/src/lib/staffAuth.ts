export type StaffRole = 'manager' | 'reception' | 'accountant';

export const INTERNAL_STAFF_EMAIL_DOMAIN = 'staff.almagd.local';
export const USERNAME_REGEX = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export function isInternalStaffEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase().endsWith(`@${INTERNAL_STAFF_EMAIL_DOMAIN}`);
}

export function normalizeUsername(raw: string): string {
  return (raw || '').trim().toLowerCase().replace(/^@+/, '');
}

export function validateUsername(raw: string): {
  valid: boolean;
  normalized: string;
  errorKey?: string;
} {
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return { valid: false, normalized, errorKey: 'settings.staffUsernameRequired' };
  }
  if (!USERNAME_REGEX.test(normalized)) {
    return { valid: false, normalized, errorKey: 'settings.staffUsernameInvalid' };
  }
  return { valid: true, normalized };
}

export function validatePassword(password: string): {
  valid: boolean;
  strength: 'weak' | 'medium' | 'strong';
  errorKey?: string;
} {
  const pw = password || '';
  if (pw.length < 8) {
    return { valid: false, strength: 'weak', errorKey: 'errors.weakPassword' };
  }
  let score = 0;
  if (pw.length >= 10) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^a-zA-Z0-9]/.test(pw)) score += 1;

  const strength: 'weak' | 'medium' | 'strong' =
    score >= 3 ? 'strong' : score >= 2 ? 'medium' : 'weak';
  return { valid: true, strength };
}

export function generateSecurePassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;

  const randomIndex = (max: number): number => {
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      const arr = new Uint32Array(1);
      globalThis.crypto.getRandomValues(arr);
      return arr[0] % max;
    }
    return Math.floor(Math.random() * max);
  };

  const targetLen = Math.max(8, length);
  const chars = [
    upper[randomIndex(upper.length)],
    lower[randomIndex(lower.length)],
    digits[randomIndex(digits.length)],
    symbols[randomIndex(symbols.length)],
  ];
  while (chars.length < targetLen) {
    chars.push(all[randomIndex(all.length)]);
  }
  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export function canChangeStaffRoleOrActive(params: {
  currentUserId: string;
  targetId: string;
  currentRole: StaffRole;
  nextRole: StaffRole;
  currentActive: boolean;
  nextActive: boolean;
  activeManagerCount: number;
}): { allowed: boolean; reasonKey?: string } {
  const {
    currentUserId,
    targetId,
    currentRole,
    nextRole,
    currentActive,
    nextActive,
    activeManagerCount,
  } = params;

  if (!nextActive && targetId === currentUserId) {
    return { allowed: false, reasonKey: 'errors.cannotDisableSelf' };
  }
  if (currentRole === 'manager' && nextRole !== 'manager' && targetId === currentUserId) {
    return { allowed: false, reasonKey: 'errors.cannotDemoteSelf' };
  }
  if (
    currentRole === 'manager' &&
    currentActive &&
    (!nextActive || nextRole !== 'manager') &&
    activeManagerCount <= 1
  ) {
    return { allowed: false, reasonKey: 'errors.lastManagerRequired' };
  }
  return { allowed: true };
}

export function getDefaultLandingRoute(role: StaffRole | null): string {
  if (role === 'accountant') return '/reports';
  return '/';
}

export function isOperatorRole(role: StaffRole | null): boolean {
  return role === 'manager' || role === 'reception';
}

export function canViewReportsRole(role: StaffRole | null): boolean {
  return role === 'manager' || role === 'accountant';
}
