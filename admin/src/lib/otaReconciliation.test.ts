import { describe, expect, it } from 'vitest';
import {
  parseOtaStatementRows,
  parseStatementAmount,
  parseStatementDate,
  reconcileOtaStatement,
  repairMojibake,
  type DbBookingForReconciliation,
} from './otaReconciliation';

describe('otaReconciliation parsers', () => {
  it('parses ISO, Excel serial, Arabic, Indonesian, and English dates accurately', () => {
    expect(parseStatementDate('2026-11-28')).toBe('2026-11-28');
    expect(parseStatementDate('31 أكتوبر 2026')).toBe('2026-10-31');
    expect(parseStatementDate('1 نوفمبر 2026')).toBe('2026-11-01');
    expect(parseStatementDate('15 ديسمبر 2026')).toBe('2026-12-15');
    expect(parseStatementDate('31 Okt 2026')).toBe('2026-10-31');
    expect(parseStatementDate('02 Dec 2026')).toBe('2026-12-02');
    expect(parseStatementDate('28/11/2026')).toBe('2026-11-28');
    // Excel serial for 2026-11-28 (days since 1899-12-30 = 46354)
    expect(parseStatementDate(46354)).toBe('2026-11-28');
  });

  it('parses statement money formats cleanly', () => {
    expect(parseStatementAmount(320000)).toBe(320000);
    expect(parseStatementAmount('1,371,734')).toBe(1371734);
    expect(parseStatementAmount('Rp 1.371.734')).toBe(1371734);
    expect(parseStatementAmount('362860.00')).toBe(362860);
    expect(parseStatementAmount('-229500')).toBe(-229500);
  });

  it('auto-detects Booking.com Arabic CSV and skips payout summary rows', () => {
    const parsed = parseOtaStatementRows([
      {
        النوع: 'حجز',
        'رقم الحجز': '6051175170',
        'تسجيل الوصول': '31 أكتوبر 2026',
        Checkout: '1 نوفمبر 2026',
        'اسم الضيف': 'Iiz Isna',
        'مزوّد خدمة المدفوعات': 'B.V. Booking.com',
        المبلغ: '1669091',
        الصافي: '1371734',
        'تاريخ الدفعة': '2 نوفمبر 2026',
      },
      {
        النوع: 'دفع',
        'رقم الحجز': '',
        'تسجيل الوصول': '',
        Checkout: '',
        'اسم الضيف': '',
        'مزوّد خدمة المدفوعات': 'B.V. Booking.com',
        المبلغ: '',
        الصافي: '-1371734',
        'تاريخ الدفعة': '2 نوفمبر 2026',
      },
    ]);

    expect(parsed.channel).toBe('booking');
    expect(parsed.detectedAutomatically).toBe(true);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.skippedRows).toBe(1);
    expect(parsed.items[0]).toMatchObject({
      reference: '6051175170',
      guestName: 'Iiz Isna',
      checkIn: '2026-10-31',
      checkOut: '2026-11-01',
      netAmount: 1371734,
      grossAmount: 1669091,
      paymentDate: '2026-11-02',
    });
  });

  it('auto-detects Tiket.com Excel format including multi-room rows', () => {
    const parsed = parseOtaStatementRows([
      {
        'Itinerary ID': '80556136',
        Room: '2',
        'Room and Rate Plan': 'Superior Room Static Room Only',
        'Payment Date': '2026-11-16',
        'Check in Date': '2026-11-14',
        'Check out Date': '2026-11-15',
        'Total Price': '600400',
      },
    ]);

    expect(parsed.channel).toBe('tiket');
    expect(parsed.detectedAutomatically).toBe(true);
    expect(parsed.totalRooms).toBe(2);
    expect(parsed.totalNetAmount).toBe(600400);
  });

  it('repairs Booking.com double-encoded Arabic CSV mojibake automatically', () => {
    expect(repairMojibake('Ø§Ù\x84Ù\x86Ù\x88Ø¹')).toBe('النوع');
    expect(repairMojibake('31 Ø£Ù\x83ØªÙ\x88Ø¨Ø± 2026')).toBe('31 أكتوبر 2026');

    const parsed = parseOtaStatementRows([
      {
        'Ø§Ù\x84Ù\x86Ù\x88Ø¹': 'Ø\xadØ¬Ø²',
        'Ø±Ù\x82Ù\x85 Ø§Ù\x84Ø\xadØ¬Ø²': '6051175170',
        'ØªØ³Ø¬Ù\x8aÙ\x84 Ø§Ù\x84Ù\x88ØµÙ\x88Ù\x84': '31 Ø£Ù\x83ØªÙ\x88Ø¨Ø± 2026',
        Checkout: '1 Ù\x86Ù\x88Ù\x81Ù\x85Ø¨Ø± 2026',
        'Ø§Ø³Ù\x85 Ø§Ù\x84Ø¶Ù\x8aÙ\x81': 'Iiz Isna',
        'Ø§Ù\x84ØµØ§Ù\x81Ù\x8a': '1371734',
      },
    ]);

    expect(parsed.channel).toBe('booking');
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].checkIn).toBe('2026-10-31');
    expect(parsed.items[0].checkOut).toBe('2026-11-01');
    expect(parsed.items[0].netAmount).toBe(1371734);
  });
});

describe('reconcileOtaStatement matching engine', () => {
  it('handles multi-room matches, cash upgrades, duplicates, missing rows, price & date mismatches', () => {
    const parsed = parseOtaStatementRows([
      // 1. Multi-room exact match (2 rooms = 600,400)
      {
        'Itinerary ID': '80556136',
        Room: '2',
        'Check in Date': '2026-11-14',
        'Check out Date': '2026-11-15',
        'Total Price': '600400',
      },
      // 2. Matched with cash upgrade in DB (B00339: app 280,000 + cash 120,000 = 400,000 total)
      {
        'Itinerary ID': '81029316',
        Room: '1',
        'Check in Date': '2026-11-27',
        'Check out Date': '2026-11-28',
        'Total Price': '280000',
      },
      // 3. Exact match with duplicate in DB (B00205 + duplicate B00207)
      {
        'Itinerary ID': '80337402',
        Room: '1',
        'Check in Date': '2026-11-07',
        'Check out Date': '2026-11-08',
        'Total Price': '285000',
      },
      // 4. Price mismatch (DB has 316,000 instead of 300,200)
      {
        'Itinerary ID': '80588305',
        Room: '1',
        'Check in Date': '2026-11-14',
        'Check out Date': '2026-11-15',
        'Total Price': '300200',
      },
      // 5. Date shift (DB has 2026-11-21 instead of 2026-11-22)
      {
        'Itinerary ID': '80819803',
        Room: '1',
        'Check in Date': '2026-11-22',
        'Check out Date': '2026-11-23',
        'Total Price': '231000',
      },
      // 6. Ref typo in DB (8084082 vs 80847082) -> matches with refTypoInDb flag
      {
        'Itinerary ID': '80847082',
        Room: '1',
        'Check in Date': '2026-11-22',
        'Check out Date': '2026-11-23',
        'Total Price': '370000',
      },
      // 7. Missing from DB
      {
        'Itinerary ID': '80059555',
        Room: '1',
        'Check in Date': '2026-11-10',
        'Check out Date': '2026-11-11',
        'Total Price': '380000',
      },
    ]);

    const dbBookings: DbBookingForReconciliation[] = [
      {
        id: '1',
        code: 'B00250',
        guestName: 'sitisahla',
        unitName: 'Villa 16 - Kamar 1',
        checkIn: '2026-11-14',
        checkOut: '2026-11-15',
        sourceCode: 'tiket',
        otaReference: '80556136',
        totalAmount: 300200,
        appPaidAmount: 300200,
        allPaidAmount: 300200,
        status: 'checked_out',
      },
      {
        id: '2',
        code: 'B00251',
        guestName: 'tsya',
        unitName: 'Villa 16 - Kamar 2',
        checkIn: '2026-11-14',
        checkOut: '2026-11-15',
        sourceCode: 'tiket',
        otaReference: '80556136',
        totalAmount: 300200,
        appPaidAmount: 300200,
        allPaidAmount: 300200,
        status: 'checked_out',
      },
      {
        id: '3',
        code: 'B00339',
        guestName: 'Widya',
        unitName: 'Villa 8 - Kamar 1',
        checkIn: '2026-11-27',
        checkOut: '2026-11-28',
        sourceCode: 'tiket',
        otaReference: '81029316',
        totalAmount: 400000,
        appPaidAmount: 280000,
        allPaidAmount: 400000,
        status: 'checked_out',
      },
      {
        id: '4',
        code: 'B00205',
        guestName: 'andri prastyo',
        unitName: 'Villa 9 - Kamar 1',
        checkIn: '2026-11-07',
        checkOut: '2026-11-08',
        sourceCode: 'tiket',
        otaReference: '80337402',
        totalAmount: 285000,
        appPaidAmount: 285000,
        allPaidAmount: 285000,
        status: 'checked_out',
      },
      {
        id: '5',
        code: 'B00207',
        guestName: 'andri agusetyono',
        unitName: 'Villa 16 - Kamar 2',
        checkIn: '2026-11-07',
        checkOut: '2026-11-08',
        sourceCode: 'tiket',
        otaReference: null,
        totalAmount: 285000,
        appPaidAmount: 285000,
        allPaidAmount: 285000,
        status: 'checked_out',
      },
      {
        id: '6',
        code: 'B00263',
        guestName: 'triana dinda',
        unitName: 'Villa 10 - Kamar 2',
        checkIn: '2026-11-14',
        checkOut: '2026-11-15',
        sourceCode: 'tiket',
        otaReference: '1367546505',
        totalAmount: 316000,
        appPaidAmount: 316000,
        allPaidAmount: 316000,
        status: 'checked_out',
      },
      {
        id: '7',
        code: 'B00305',
        guestName: 'deka friska',
        unitName: 'Villa 14 - Kamar 1',
        checkIn: '2026-11-21',
        checkOut: '2026-11-22',
        sourceCode: 'tiket',
        otaReference: '80819803',
        totalAmount: 231000,
        appPaidAmount: 231000,
        allPaidAmount: 231000,
        status: 'checked_out',
      },
      {
        id: '8',
        code: 'B00308',
        guestName: 'angga priardika',
        unitName: 'Kamar Lepas 3',
        checkIn: '2026-11-22',
        checkOut: '2026-11-23',
        sourceCode: 'tiket',
        otaReference: '8084082',
        totalAmount: 370000,
        appPaidAmount: 370000,
        allPaidAmount: 370000,
        status: 'checked_out',
      },
      // Buffer booking outside window (Nov 29) -> should NOT be flagged as extra_in_db
      {
        id: '9',
        code: 'B00366',
        guestName: 'Adisty',
        unitName: 'Villa 16 - Kamar 3',
        checkIn: '2026-11-29',
        checkOut: '2026-11-30',
        sourceCode: 'tiket',
        otaReference: '81104940',
        totalAmount: 240000,
        appPaidAmount: 240000,
        allPaidAmount: 240000,
        status: 'confirmed',
      },
    ];

    const result = reconcileOtaStatement('tiket', parsed.items, dbBookings, {
      checkInWindow: { from: '2026-11-07', to: '2026-11-27' },
    });

    expect(result.matchedCount).toBe(4); // 80556136, 81029316, 80337402, 80847082
    expect(result.priceMismatchCount).toBe(1); // 80588305 (+15,800)
    expect(result.dateMismatchCount).toBe(1); // 80819803
    expect(result.missingInDbCount).toBe(1); // 80059555 (-380,000)
    expect(result.duplicateInDbCount).toBe(1); // B00207 (+285,000)
    expect(result.extraInDbCount).toBe(0); // B00366 outside window excluded

    const priceRow = result.rows.find((r) => r.reference === '80588305');
    expect(priceRow?.status).toBe('price_mismatch');
    expect(priceRow?.diff).toBe(15800);

    const typoRow = result.rows.find((r) => r.reference === '80847082');
    expect(typoRow?.status).toBe('matched');
    expect(typoRow?.refTypoInDb).toBe(true);

    const dupRow = result.rows.find((r) => r.status === 'duplicate_in_db');
    expect(dupRow?.dbBookings[0].code).toBe('B00207');
    expect(dupRow?.diff).toBe(285000);

    // Exact net difference: +285,000 (dup) + 15,800 (price) - 380,000 (missing) = -79,200
    expect(result.netDifference).toBe(-79200);
  });
});
