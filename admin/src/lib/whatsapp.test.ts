import { describe, expect, it } from 'vitest';
import {
  buildBookingWhatsappMessage,
  buildWhatsappUrl,
  normalizeWhatsappPhone,
} from './whatsapp';

describe('whatsapp booking confirmation helpers', () => {
  it('normalizes Indonesian and international phone numbers to wa.me format', () => {
    expect(normalizeWhatsappPhone('0812-3456-7890')).toBe('6281234567890');
    expect(normalizeWhatsappPhone('+62 813 9999 8888')).toBe('6281399998888');
    expect(normalizeWhatsappPhone('+966 55 123 4567')).toBe('966551234567');
    expect(normalizeWhatsappPhone('00966551234567')).toBe('966551234567');
    expect(normalizeWhatsappPhone('')).toBe('');
    expect(normalizeWhatsappPhone(null)).toBe('');
  });

  it('formats Arabic and Indonesian confirmation messages cleanly', () => {
    const arMsg = buildBookingWhatsappMessage({
      lang: 'ar',
      code: 'B00380',
      guestName: 'أحمد علي',
      unitName: 'Villa 8 - Kamar 2',
      checkIn: '2026-12-05',
      checkOut: '2026-12-07',
      nights: 2,
      sourceCode: 'walk_in',
      sourceLabel: 'مباشر',
      totalAmount: 1000000,
      paidAmount: 500000,
      balance: 500000,
    });

    expect(arMsg).toContain('B00380');
    expect(arMsg).toContain('أحمد علي');
    expect(arMsg).toContain('Villa 8 - Kamar 2');
    expect(arMsg).toContain('Rp 1,000,000');
    expect(arMsg).toContain('Rp 500,000');

    const idMsg = buildBookingWhatsappMessage({
      lang: 'id',
      code: 'B00380',
      guestName: 'Budi Santoso',
      unitName: 'Villa 8 - Kamar 2',
      checkIn: '2026-12-05',
      checkOut: '2026-12-06',
      nights: 1,
      sourceCode: 'tiket',
      sourceLabel: 'Tiket.com',
      otaReference: '80059555',
      totalAmount: 380000,
      paidAmount: 380000,
      balance: 0,
    });

    expect(idMsg).toContain('Konfirmasi Booking');
    expect(idMsg).toContain('80059555');
    expect(idMsg).toContain('Lunas Penuh');
  });

  it('builds wa.me URL with phone when available or share URL when missing', () => {
    const withPhone = buildWhatsappUrl('081234567890', 'Hello');
    expect(withPhone.hasPhone).toBe(true);
    expect(withPhone.url).toBe('https://wa.me/6281234567890?text=Hello');

    const withoutPhone = buildWhatsappUrl(null, 'Hello');
    expect(withoutPhone.hasPhone).toBe(false);
    expect(withoutPhone.url).toBe('https://wa.me/?text=Hello');
  });
});
