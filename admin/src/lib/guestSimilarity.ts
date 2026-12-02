export type GuestMatchReason = 'exact_id' | 'exact_phone' | 'exact_name' | 'similar_name';

export interface GuestSimilarityCandidate {
  id: string;
  full_name: string;
  phone: string | null;
  id_number: string | null;
  nationality?: string | null;
  tags?: string[] | null;
  bookings?: { id: string; check_in: string; status: string }[];
}

export interface SimilarGuestMatch<T extends GuestSimilarityCandidate = GuestSimilarityCandidate> {
  guest: T;
  reason: GuestMatchReason;
  score: number;
}

const TITLE_WORDS = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'ibu',
  'pak',
  'bpk',
  'bapak',
  'tn',
  'ny',
  'sdr',
  'sdri',
  'ust',
  'h',
  'hj',
]);

/**
 * Normalizes Arabic & Latin guest names for tolerant duplicate matching:
 * - Unifies Arabic Alef (أ/إ/آ -> ا), Ta Marbuta (ة -> ه), Alef Maksura (ى -> ي), removes tashkeel
 * - Lowercases Latin text, strips punctuation and honorific titles
 */
export function normalizeGuestName(name: string | null | undefined): string {
  if (!name) return '';
  const unified = name
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670]/g, '') // Arabic diacritics
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^a-z0-9\u0600-\u06ff\s]/gi, ' ')
    .trim();

  const tokens = unified
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !TITLE_WORDS.has(tok));

  return tokens.join(' ');
}

/**
 * Normalizes phone numbers to comparable digits (maps +62/62/0 Indonesian prefixes to local 8xx...).
 */
export function normalizeGuestPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  let digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('62') && digits.length >= 10) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length >= 9) {
    digits = digits.slice(1);
  }
  return digits;
}

/**
 * Extracts search tokens for querying Supabase `guests` flexibly (handles multi-word names & Arabic prefixes).
 */
export function extractGuestSearchTokens(rawName: string): string[] {
  const cleaned = rawName.replace(/[%(),]/g, ' ').trim();
  if (cleaned.length < 2) return [];

  const tokens = new Set<string>();
  tokens.add(cleaned);

  const words = cleaned
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !TITLE_WORDS.has(w.toLowerCase()));

  for (const w of words.slice(0, 3)) {
    tokens.add(w);
    // For Arabic words starting with Alef/Hamza, also query the suffix without first char so أ/إ/ا all match
    if (/^[أإآا]/.test(w) && w.length >= 4) {
      tokens.add(w.slice(1));
    }
    // For longer words (5+ chars), also add 4-char prefix to catch typos like mohammad/muhammad or andri/andre
    if (w.length >= 5) {
      tokens.add(w.slice(0, 4));
    }
  }

  return Array.from(tokens).slice(0, 6);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  if (Math.abs(a.length - b.length) > 2) return 99;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function scoreNameSimilarity(queryNorm: string, candidateNorm: string): number {
  if (!queryNorm || !candidateNorm) return 0;
  if (queryNorm === candidateNorm) return 100;

  // One contains the other (e.g. "yulianto" vs "yulianto yulianto" or "budi" vs "budi santoso")
  if (
    (queryNorm.length >= 3 && candidateNorm.includes(queryNorm)) ||
    (candidateNorm.length >= 3 && queryNorm.includes(candidateNorm))
  ) {
    return 85;
  }

  const qTokens = queryNorm.split(' ');
  const cTokens = candidateNorm.split(' ');

  let matchedTokens = 0;
  let strongPrefixOrFuzzy = false;

  for (const qt of qTokens) {
    if (qt.length < 3) continue;
    const hit = cTokens.some((ct) => {
      if (ct === qt) return true;
      if (qt.length >= 4 && ct.startsWith(qt)) return true;
      if (ct.length >= 4 && qt.startsWith(ct)) return true;
      if (qt.length >= 4 && ct.length >= 4 && levenshtein(qt, ct) <= 1) return true;
      if (qt.length >= 6 && ct.length >= 6 && levenshtein(qt, ct) <= 2) return true;
      return false;
    });
    if (hit) {
      matchedTokens++;
      if (qt.length >= 4) strongPrefixOrFuzzy = true;
    }
  }

  if (matchedTokens === 0) {
    // Whole-string fuzzy check for single-word typos (e.g. "muhamad" vs "mohammad")
    if (queryNorm.length >= 5 && candidateNorm.length >= 5 && levenshtein(queryNorm, candidateNorm) <= 2) {
      return 70;
    }
    return 0;
  }

  const ratio = matchedTokens / Math.max(qTokens.length, cTokens.length);
  if (ratio >= 0.8) return 80;
  if (matchedTokens >= 2) return 75;
  if (strongPrefixOrFuzzy) return 65;
  return 0;
}

/**
 * Ranks saved guest candidates against user-entered name, phone, and ID number.
 */
export function rankSimilarGuests<T extends GuestSimilarityCandidate>(
  input: {
    fullName?: string | null;
    phone?: string | null;
    idNumber?: string | null;
    excludeGuestId?: string;
  },
  candidates: T[],
  limit = 6
): SimilarGuestMatch<T>[] {
  const normName = normalizeGuestName(input.fullName);
  const normPhone = normalizeGuestPhone(input.phone);
  const normId = (input.idNumber || '').replace(/\s+/g, '').toLowerCase();

  if (!normName && normPhone.length < 7 && normId.length < 5) {
    return [];
  }

  const results: SimilarGuestMatch<T>[] = [];

  for (const guest of candidates) {
    if (input.excludeGuestId && guest.id === input.excludeGuestId) continue;

    const candId = (guest.id_number || '').replace(/\s+/g, '').toLowerCase();
    const candPhone = normalizeGuestPhone(guest.phone);
    const candName = normalizeGuestName(guest.full_name);

    if (normId.length >= 5 && candId && candId === normId) {
      results.push({ guest, reason: 'exact_id', score: 120 });
      continue;
    }

    if (normPhone.length >= 7 && candPhone && (candPhone === normPhone || candPhone.endsWith(normPhone) || normPhone.endsWith(candPhone))) {
      results.push({ guest, reason: 'exact_phone', score: 110 });
      continue;
    }

    const nameScore = scoreNameSimilarity(normName, candName);
    if (nameScore === 100) {
      results.push({ guest, reason: 'exact_name', score: 100 });
    } else if (nameScore >= 65) {
      results.push({ guest, reason: 'similar_name', score: nameScore });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}

export interface DuplicateGuestGroup<T extends GuestSimilarityCandidate = GuestSimilarityCandidate> {
  key: string;
  reason: 'exact_name' | 'exact_phone' | 'exact_id';
  recommendedPrimaryId: string;
  guests: T[];
}

function guestRichnessScore(g: GuestSimilarityCandidate): number {
  const validStays = (g.bookings || []).filter((b) => b.status !== 'cancelled').length;
  let score = validStays * 100;
  if (g.phone) score += 20;
  if (g.id_number) score += 20;
  if (g.nationality) score += 5;
  if (g.tags && g.tags.length > 0) score += 10;
  return score;
}

/**
 * Scans a guest list and groups exact duplicates (same normalized name, phone, or ID).
 * Recommends keeping the richest guest record (most bookings + contact/ID info).
 */
export function findDuplicateGuestGroups<T extends GuestSimilarityCandidate>(
  guests: T[]
): DuplicateGuestGroup<T>[] {
  const byName = new Map<string, T[]>();
  const byPhone = new Map<string, T[]>();
  const byId = new Map<string, T[]>();

  for (const g of guests) {
    const nn = normalizeGuestName(g.full_name);
    if (nn) {
      const list = byName.get(nn) || [];
      list.push(g);
      byName.set(nn, list);
    }
    const np = normalizeGuestPhone(g.phone);
    if (np.length >= 7) {
      const list = byPhone.get(np) || [];
      list.push(g);
      byPhone.set(np, list);
    }
    const nid = (g.id_number || '').replace(/\s+/g, '').toLowerCase();
    if (nid.length >= 5) {
      const list = byId.get(nid) || [];
      list.push(g);
      byId.set(nid, list);
    }
  }

  const seenMemberSets = new Set<string>();
  const groups: DuplicateGuestGroup<T>[] = [];

  const addGroups = (map: Map<string, T[]>, reason: 'exact_name' | 'exact_phone' | 'exact_id') => {
    for (const [k, members] of map.entries()) {
      if (members.length < 2) continue;
      const sig = members
        .map((m) => m.id)
        .sort()
        .join('|');
      if (seenMemberSets.has(sig)) continue;
      seenMemberSets.add(sig);

      const sorted = [...members].sort((a, b) => guestRichnessScore(b) - guestRichnessScore(a));
      groups.push({
        key: `${reason}:${k}`,
        reason,
        recommendedPrimaryId: sorted[0].id,
        guests: sorted,
      });
    }
  };

  addGroups(byId, 'exact_id');
  addGroups(byName, 'exact_name');
  addGroups(byPhone, 'exact_phone');

  return groups;
}
