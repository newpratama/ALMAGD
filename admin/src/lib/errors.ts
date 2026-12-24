export function friendlyError(e: unknown): string {
  if (!e) return 'errors.unknown';

  let code: string | undefined;
  let message = '';
  let details = '';

  if (typeof e === 'object' && e !== null) {
    if ('code' in e && typeof (e as { code?: unknown }).code === 'string') {
      code = (e as { code: string }).code;
    }
    if ('message' in e && typeof (e as { message?: unknown }).message === 'string') {
      message = (e as { message: string }).message;
    }
    if ('details' in e && typeof (e as { details?: unknown }).details === 'string') {
      details = (e as { details: string }).details;
    }
    if (e instanceof Error && !message) {
      message = e.message;
    }
  } else if (typeof e === 'string') {
    message = e;
  }

  const combined = `${message} ${details}`.toLowerCase();

  if (code === 'USERNAME_TAKEN' || combined.includes('username_taken')) {
    return 'errors.usernameTaken';
  }
  if (code === 'WEAK_PASSWORD' || combined.includes('weak_password')) {
    return 'errors.weakPassword';
  }
  if (code === 'CANNOT_DISABLE_SELF' || combined.includes('cannot_disable_self')) {
    return 'errors.cannotDisableSelf';
  }
  if (code === 'CANNOT_DEMOTE_SELF' || combined.includes('cannot_demote_self')) {
    return 'errors.cannotDemoteSelf';
  }
  if (code === 'LAST_MANAGER_REQUIRED' || combined.includes('last_manager_required')) {
    return 'errors.lastManagerRequired';
  }

  if (combined.includes('daily_close_locked')) {
    return 'errors.dailyCloseLocked';
  }

  if (code === '23P01' || combined.includes('23p01') || combined.includes('exclusion_violation')) {
    return 'errors.unitNotAvailable';
  }

  if (
    code === '42501' ||
    combined.includes('42501') ||
    combined.includes('row-level security') ||
    combined.includes('forbidden')
  ) {
    return 'errors.forbidden';
  }

  if (code === '23514' || combined.includes('23514') || combined.includes('check constraint')) {
    return 'errors.invalidData';
  }

  if (code === '23503' || combined.includes('23503') || combined.includes('foreign key')) {
    return 'errors.inUse';
  }

  if (
    combined.includes('failed to fetch') ||
    combined.includes('network') ||
    combined.includes('econnrefused')
  ) {
    return 'errors.network';
  }

  return 'errors.unknown';
}
