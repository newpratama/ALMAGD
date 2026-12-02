import { formatDateHuman } from './dates';
import { formatIDRWithCommas } from './money';
import { isOtaSource } from './bookingHelpers';

/**
 * Normalizes a phone number into digits-only E.164 format suitable for `https://wa.me/<digits>`.
 * Handles Indonesian local numbers (`08...` -> `628...`), `+62...`, and international numbers (`+966...`, `00966...`).
 */
export function normalizeWhatsappPhone(rawPhone: string | null | undefined): string {
  if (!rawPhone) return '';
  let digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '';

  // Strip international dialing prefix "00" (e.g. 009665... -> 9665...)
  if (digits.startsWith('00') && digits.length >= 10) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 14) {
    // Indonesian local mobile number (e.g. 0812... -> 62812...)
    digits = `62${digits.slice(1)}`;
  }

  return digits.length >= 8 ? digits : '';
}

export interface BookingWhatsappMessageParams {
  lang: 'ar' | 'id';
  code: string;
  guestName?: string | null;
  unitName?: string | null;
  checkIn?: string | null;
  checkOut?: string | null;
  nights?: number | null;
  sourceCode?: string | null;
  sourceLabel?: string | null;
  otaReference?: string | null;
  totalAmount: number;
  paidAmount: number;
  balance: number;
}

/**
 * Generates a clean, formatted WhatsApp booking confirmation message in Arabic or Indonesian.
 */
export function buildBookingWhatsappMessage(params: BookingWhatsappMessageParams): string {
  const {
    lang,
    code,
    guestName,
    unitName,
    checkIn,
    checkOut,
    nights,
    sourceCode,
    sourceLabel,
    otaReference,
    totalAmount,
    paidAmount,
    balance,
  } = params;

  const isOta = isOtaSource(sourceCode);
  const safeCheckIn = checkIn ? formatDateHuman(checkIn, lang) : '—';
  const safeCheckOut = checkOut ? formatDateHuman(checkOut, lang) : '—';
  const safeNights = Math.max(1, Number(nights || 1));
  const safeBalance = Math.max(0, Math.round(balance));

  if (lang === 'ar') {
    const lines: string[] = [
      '🌿 *منتجع وفلل المجد — تأكيد الحجز*',
      '',
      `مرحباً *${guestName || 'ضيفنا الكريم'}*،`,
      'يسعدنا تأكيد حجزكم لدينا بالتفاصيل التالية:',
      '',
      `• *رقم الحجز:* ${code}`,
      `• *الوحدة:* ${unitName || '—'}`,
      `• *تاريخ الدخول:* ${safeCheckIn}`,
      `• *تاريخ المغادرة:* ${safeCheckOut} (${safeNights} ${safeNights === 1 ? 'ليلة' : 'ليالٍ'})`,
    ];

    if (sourceLabel) {
      lines.push(
        `• *القناة:* ${sourceLabel}${otaReference ? ` (#${otaReference})` : ''}`
      );
    }

    lines.push(
      '',
      `• *الإجمالي:* ${formatIDRWithCommas(totalAmount)}`,
      `• *المدفوع:* ${formatIDRWithCommas(paidAmount)}`,
      safeBalance === 0
        ? '• *الحالة المالية:* مسدد بالكامل ✅'
        : isOta
        ? `• *الحالة المالية:* مدفوع عبر التطبيق (${sourceLabel || 'OTA'}) 📱`
        : `• *المتبقي:* ${formatIDRWithCommas(safeBalance)}`,
      '',
      '⏰ موعد الدخول: 14:00 | موعد المغادرة: 12:00',
      'نتمنى لكم إقامة سعيدة ومريحة معنا! 🌟'
    );

    return lines.join('\n');
  }

  const lines: string[] = [
    '🌿 *Al-Magd Resort & Villas — Konfirmasi Booking*',
    '',
    `Halo *${guestName || 'Tamu Terhormat'}*,`,
    'Terima kasih, berikut detail konfirmasi reservasi Anda:',
    '',
    `• *Kode Booking:* ${code}`,
    `• *Unit:* ${unitName || '—'}`,
    `• *Check-in:* ${safeCheckIn}`,
    `• *Check-out:* ${safeCheckOut} (${safeNights} malam)`,
  ];

  if (sourceLabel) {
    lines.push(
      `• *Sumber:* ${sourceLabel}${otaReference ? ` (#${otaReference})` : ''}`
    );
  }

  lines.push(
    '',
    `• *Total:* ${formatIDRWithCommas(totalAmount)}`,
    `• *Sudah Dibayar:* ${formatIDRWithCommas(paidAmount)}`,
    safeBalance === 0
      ? '• *Status Pembayaran:* Lunas Penuh ✅'
      : isOta
      ? `• *Status Pembayaran:* Dibayar melalui Aplikasi (${sourceLabel || 'OTA'}) 📱`
      : `• *Sisa Tagihan:* ${formatIDRWithCommas(safeBalance)}`,
    '',
    '⏰ Waktu Check-in: 14:00 | Check-out: 12:00',
    'Kami menantikan kedatangan Anda. Selamat menikmati liburan! 🌟'
  );

  return lines.join('\n');
}

export function buildWhatsappUrl(
  rawPhone: string | null | undefined,
  message: string
): { url: string; hasPhone: boolean } {
  const digits = normalizeWhatsappPhone(rawPhone);
  const encoded = encodeURIComponent(message);
  if (digits) {
    return {
      url: `https://wa.me/${digits}?text=${encoded}`,
      hasPhone: true,
    };
  }
  return {
    url: `https://wa.me/?text=${encoded}`,
    hasPhone: false,
  };
}
