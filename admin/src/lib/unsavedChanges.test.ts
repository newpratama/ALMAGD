import { describe, expect, it } from 'vitest';
import {
  NEW_BOOKING_DRAFT_STORAGE_KEY,
  NEW_BOOKING_DRAFT_TTL_MS,
  buildNewBookingDraftScopeKey,
  clearNewBookingDraft,
  isBookingFormDirty,
  isSnapshotDirty,
  loadNewBookingDraft,
  saveNewBookingDraft,
  type BookingDirtyBaseline,
  type NewBookingDraftData,
} from './unsavedChanges';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

const makeBaseline = (overrides: Partial<BookingDirtyBaseline> = {}): BookingDirtyBaseline => ({
  guestId: null,
  unitId: null,
  checkIn: '2026-12-22',
  checkOut: '2026-12-23',
  adults: 1,
  children: 0,
  sourceCode: 'walk_in',
  otaReference: '',
  dueDate: '',
  notes: '',
  totalAmount: 0,
  pricePerNight: 0,
  commissionableInput: 0,
  firstPaymentMode: 'full',
  paymentMethod: '',
  paymentPaidOn: '',
  paymentRef: '',
  ...overrides,
});

const makeDraft = (overrides: Partial<NewBookingDraftData> = {}): NewBookingDraftData => ({
  guestId: 'guest-1',
  guestName: 'Ahmad',
  checkIn: '2026-12-22',
  checkOut: '2026-12-24',
  adults: 2,
  children: 1,
  unitId: 5,
  extraUnitIds: [],
  isManualPrice: true,
  priceMode: 'total',
  pricePerNight: 500000,
  commissionableInput: 1000000,
  totalAmount: 1000000,
  sourceCode: 'walk_in',
  otaReference: '',
  dueDate: '',
  notes: 'Late check-in',
  paymentDecision: 'yes',
  firstPaymentMode: 'full',
  paymentAmount: 1000000,
  paymentMethod: 'cash',
  paymentPaidOn: '2026-12-22',
  paymentRef: 'CSH-01',
  ...overrides,
});

describe('isSnapshotDirty', () => {
  it('returns false for identical snapshots and normalizes null/undefined/whitespace', () => {
    expect(
      isSnapshotDirty(
        { name: 'Omar', phone: null, note: '', tags: ['vip'] },
        { name: '  Omar  ', phone: undefined, note: '   ', tags: ['vip'] }
      )
    ).toBe(false);
  });

  it('detects changes and returns false when reverted back', () => {
    const base = { name: 'Omar', phone: '123', tags: ['vip'] };
    expect(isSnapshotDirty(base, { name: 'Omar', phone: '456', tags: ['vip'] })).toBe(true);
    expect(isSnapshotDirty(base, { name: 'Omar', phone: '123', tags: ['vip', 'blacklist'] })).toBe(
      true
    );
    expect(isSnapshotDirty(base, { name: 'Omar', phone: '123', tags: ['vip'] })).toBe(false);
  });
});

describe('isBookingFormDirty', () => {
  it('create mode stays clean when preselected unit auto-populates default_rate', () => {
    const baseline = makeBaseline({ unitId: 10, totalAmount: 0, pricePerNight: 0 });
    expect(
      isBookingFormDirty({
        isEdit: false,
        baseline,
        current: {
          ...baseline,
          totalAmount: 1200000,
          pricePerNight: 1200000,
          commissionableInput: 1200000,
          isManualPrice: false,
          extraUnitCount: 0,
          paymentDecision: null,
          paymentAmount: 0,
          inlineGuestDirty: false,
        },
      })
    ).toBe(false);
  });

  it('create mode detects manual price, guest, payment decision, extra units, inline guest', () => {
    const baseline = makeBaseline();
    const baseCurrent = {
      ...baseline,
      isManualPrice: false,
      extraUnitCount: 0,
      paymentDecision: null as null | 'yes' | 'no',
      paymentAmount: 0,
      inlineGuestDirty: false,
    };

    expect(isBookingFormDirty({ isEdit: false, baseline, current: baseCurrent })).toBe(false);
    expect(
      isBookingFormDirty({
        isEdit: false,
        baseline,
        current: { ...baseCurrent, isManualPrice: true, totalAmount: 500000 },
      })
    ).toBe(true);
    expect(
      isBookingFormDirty({
        isEdit: false,
        baseline,
        current: { ...baseCurrent, guestId: 'g-1' },
      })
    ).toBe(true);
    expect(
      isBookingFormDirty({
        isEdit: false,
        baseline,
        current: { ...baseCurrent, paymentDecision: 'no' },
      })
    ).toBe(true);
    expect(
      isBookingFormDirty({
        isEdit: false,
        baseline,
        current: { ...baseCurrent, extraUnitCount: 1 },
      })
    ).toBe(true);
    expect(
      isBookingFormDirty({
        isEdit: false,
        baseline,
        current: { ...baseCurrent, inlineGuestDirty: true },
      })
    ).toBe(true);
  });

  it('edit mode compares core booking fields including totalAmount', () => {
    const baseline = makeBaseline({ guestId: 'g-1', unitId: 2, totalAmount: 900000 });
    expect(
      isBookingFormDirty({
        isEdit: true,
        baseline,
        current: {
          ...baseline,
          isManualPrice: true,
          extraUnitCount: 0,
          paymentDecision: null,
          paymentAmount: 0,
        },
      })
    ).toBe(false);

    expect(
      isBookingFormDirty({
        isEdit: true,
        baseline,
        current: {
          ...baseline,
          totalAmount: 950000,
          isManualPrice: true,
          extraUnitCount: 0,
          paymentDecision: null,
          paymentAmount: 0,
        },
      })
    ).toBe(true);
  });
});

describe('new booking draft persistence', () => {
  it('saves, loads matching scope, and ignores mismatched scope', () => {
    const storage = createMemoryStorage();
    const scopeA = buildNewBookingDraftScopeKey({ unitId: 5, from: '2026-12-22' });
    const scopeB = buildNewBookingDraftScopeKey({ unitId: 6, from: '2026-12-22' });
    const draft = makeDraft();

    saveNewBookingDraft(scopeA, draft, storage);
    const loadedA = loadNewBookingDraft(scopeA, storage);
    expect(loadedA?.data).toEqual(draft);
    expect(loadNewBookingDraft(scopeB, storage)).toBeNull();
  });

  it('expires drafts older than TTL and safely ignores corrupted JSON', () => {
    const storage = createMemoryStorage();
    const scope = buildNewBookingDraftScopeKey({});
    saveNewBookingDraft(scope, makeDraft(), storage);

    expect(
      loadNewBookingDraft(scope, storage, Date.now() + NEW_BOOKING_DRAFT_TTL_MS + 1000)
    ).toBeNull();
    expect(storage.getItem(NEW_BOOKING_DRAFT_STORAGE_KEY)).toBeNull();

    storage.setItem(NEW_BOOKING_DRAFT_STORAGE_KEY, '{not-json');
    expect(loadNewBookingDraft(scope, storage)).toBeNull();
  });

  it('clears draft only for matching scope when scopeKey is given', () => {
    const storage = createMemoryStorage();
    const scopeA = buildNewBookingDraftScopeKey({ guestId: 'g-1' });
    const scopeB = buildNewBookingDraftScopeKey({ guestId: 'g-2' });

    saveNewBookingDraft(scopeA, makeDraft(), storage);
    clearNewBookingDraft(scopeB, storage);
    expect(loadNewBookingDraft(scopeA, storage)).not.toBeNull();

    clearNewBookingDraft(scopeA, storage);
    expect(loadNewBookingDraft(scopeA, storage)).toBeNull();
  });
});
