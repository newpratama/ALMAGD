import { describe, expect, it } from 'vitest';
import {
  canChangeStaffRoleOrActive,
  canViewReportsRole,
  generateSecurePassword,
  getDefaultLandingRoute,
  isInternalStaffEmail,
  isOperatorRole,
  normalizeUsername,
  validatePassword,
  validateUsername,
} from './staffAuth';

describe('staffAuth helpers', () => {
  it('normalizes and validates usernames properly', () => {
    expect(normalizeUsername('  @Omar_Admin  ')).toBe('omar_admin');
    expect(validateUsername('omar').valid).toBe(true);
    expect(validateUsername('reception.1').valid).toBe(true);
    expect(validateUsername('ab').valid).toBe(false);
    expect(validateUsername('bad name!').valid).toBe(false);
    expect(validateUsername('').valid).toBe(false);
  });

  it('validates passwords and evaluates strength', () => {
    expect(validatePassword('short').valid).toBe(false);
    expect(validatePassword('abcdefgh').valid).toBe(true);
    expect(validatePassword('Abcdef12!@').strength).toBe('strong');
  });

  it('generates strong unambiguous passwords', () => {
    const pw = generateSecurePassword(12);
    expect(pw.length).toBe(12);
    expect(validatePassword(pw).valid).toBe(true);
    expect(validatePassword(pw).strength).toBe('strong');
  });

  it('detects internal staff emails', () => {
    expect(isInternalStaffEmail('ahmad@staff.almagd.local')).toBe(true);
    expect(isInternalStaffEmail('omar@gmail.com')).toBe(false);
    expect(isInternalStaffEmail(null)).toBe(false);
  });

  it('guards against self-lockout and removing last active manager', () => {
    expect(
      canChangeStaffRoleOrActive({
        currentUserId: 'm1',
        targetId: 'm1',
        currentRole: 'manager',
        nextRole: 'manager',
        currentActive: true,
        nextActive: false,
        activeManagerCount: 2,
      })
    ).toEqual({ allowed: false, reasonKey: 'errors.cannotDisableSelf' });

    expect(
      canChangeStaffRoleOrActive({
        currentUserId: 'm1',
        targetId: 'm1',
        currentRole: 'manager',
        nextRole: 'reception',
        currentActive: true,
        nextActive: true,
        activeManagerCount: 2,
      })
    ).toEqual({ allowed: false, reasonKey: 'errors.cannotDemoteSelf' });

    expect(
      canChangeStaffRoleOrActive({
        currentUserId: 'm1',
        targetId: 'm2',
        currentRole: 'manager',
        nextRole: 'accountant',
        currentActive: true,
        nextActive: true,
        activeManagerCount: 1,
      })
    ).toEqual({ allowed: false, reasonKey: 'errors.lastManagerRequired' });

    expect(
      canChangeStaffRoleOrActive({
        currentUserId: 'm1',
        targetId: 'r1',
        currentRole: 'reception',
        nextRole: 'accountant',
        currentActive: true,
        nextActive: true,
        activeManagerCount: 1,
      })
    ).toEqual({ allowed: true });
  });

  it('maps role landing routes and RBAC predicates accurately', () => {
    expect(getDefaultLandingRoute('accountant')).toBe('/reports');
    expect(getDefaultLandingRoute('manager')).toBe('/');
    expect(getDefaultLandingRoute('reception')).toBe('/');

    expect(isOperatorRole('manager')).toBe(true);
    expect(isOperatorRole('reception')).toBe(true);
    expect(isOperatorRole('accountant')).toBe(false);

    expect(canViewReportsRole('manager')).toBe(true);
    expect(canViewReportsRole('accountant')).toBe(true);
    expect(canViewReportsRole('reception')).toBe(false);
  });
});
