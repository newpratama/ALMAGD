import { describe, expect, it } from 'vitest';
import {
  extractGuestSearchTokens,
  findDuplicateGuestGroups,
  normalizeGuestName,
  normalizeGuestPhone,
  rankSimilarGuests,
  type GuestSimilarityCandidate,
} from './guestSimilarity';

describe('guestSimilarity engine', () => {
  it('normalizes Arabic letter variants and strips titles', () => {
    expect(normalizeGuestName('أحمد إبراهيم')).toBe(normalizeGuestName('احمد ابراهيم'));
    expect(normalizeGuestName('فاطمة مصطفى')).toBe(normalizeGuestName('فاطمه مصطفي'));
    expect(normalizeGuestName('Mr. Budi Santoso')).toBe('budi santoso');
    expect(normalizeGuestName('Ibu Siti Aminah')).toBe('siti aminah');
  });

  it('normalizes Indonesian and international phone numbers consistently', () => {
    expect(normalizeGuestPhone('+62 812-3456-7890')).toBe('81234567890');
    expect(normalizeGuestPhone('0812 3456 7890')).toBe('81234567890');
    expect(normalizeGuestPhone('6281234567890')).toBe('81234567890');
  });

  it('extracts flexible search tokens for multi-word and Arabic names', () => {
    const tokensAr = extractGuestSearchTokens('أحمد علي');
    expect(tokensAr).toContain('أحمد علي');
    expect(tokensAr).toContain('حمد'); // matches both أحمد and احمد

    const tokensEn = extractGuestSearchTokens('yulianto yulianto');
    expect(tokensEn).toContain('yulianto');
    expect(tokensEn).toContain('yuli');
  });

  it('ranks exact ID, exact phone, exact normalized name, and similar names accurately', () => {
    const savedGuests: GuestSimilarityCandidate[] = [
      { id: '1', full_name: 'أحمد محمد', phone: '+62 812 1111 2222', id_number: '3201010101010001' },
      { id: '2', full_name: 'yulianto', phone: '081399998888', id_number: null },
      { id: '3', full_name: 'andri prastyo', phone: null, id_number: null },
      { id: '4', full_name: 'Mohammad Ali', phone: null, id_number: null },
      { id: '5', full_name: 'Wildan Rizky', phone: '085612345678', id_number: null },
    ];

    // Arabic exact match without hamza
    const arMatches = rankSimilarGuests({ fullName: 'احمد محمد' }, savedGuests);
    expect(arMatches[0]).toMatchObject({ guest: { id: '1' }, reason: 'exact_name' });

    // Double name containment ("yulianto yulianto" -> "yulianto")
    const dupMatches = rankSimilarGuests({ fullName: 'yulianto yulianto' }, savedGuests);
    expect(dupMatches[0]).toMatchObject({ guest: { id: '2' }, reason: 'similar_name' });

    // Shared first token ("andri agusetyono" -> "andri prastyo")
    const andriMatches = rankSimilarGuests({ fullName: 'andri agusetyono' }, savedGuests);
    expect(andriMatches[0]).toMatchObject({ guest: { id: '3' }, reason: 'similar_name' });

    // Typo tolerance ("Muhammad Ali" -> "Mohammad Ali")
    const typoMatches = rankSimilarGuests({ fullName: 'Muhammad Ali' }, savedGuests);
    expect(typoMatches[0]).toMatchObject({ guest: { id: '4' }, reason: 'similar_name' });

    // Phone format match ("0812-1111-2222" -> "+62 812 1111 2222")
    const phoneMatches = rankSimilarGuests({ fullName: 'Someone Else', phone: '0812-1111-2222' }, savedGuests);
    expect(phoneMatches[0]).toMatchObject({ guest: { id: '1' }, reason: 'exact_phone' });

    // Exact ID match ranks highest
    const idMatches = rankSimilarGuests({ fullName: 'Other Name', idNumber: '3201010101010001' }, savedGuests);
    expect(idMatches[0]).toMatchObject({ guest: { id: '1' }, reason: 'exact_id' });

    // Self exclusion on edit
    const selfExcluded = rankSimilarGuests(
      { fullName: 'yulianto', excludeGuestId: '2' },
      savedGuests
    );
    expect(selfExcluded).toHaveLength(0);
  });

  it('groups exact duplicate guests and recommends keeping the richest record', () => {
    const groups = findDuplicateGuestGroups([
      { id: 'empty-1', full_name: 'saepudin sae', phone: null, id_number: null, bookings: [] },
      {
        id: 'rich-1',
        full_name: 'Saepudin Sae',
        phone: '081317945464',
        id_number: '36031127117871',
        bookings: [{ id: 'b1', check_in: '2026-11-07', status: 'checked_out' }],
      },
      { id: 'unique-1', full_name: 'Wildan Rizky', phone: '085612345678', id_number: null, bookings: [] },
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].recommendedPrimaryId).toBe('rich-1');
    expect(groups[0].guests.map((g) => g.id)).toEqual(['rich-1', 'empty-1']);
  });
});
