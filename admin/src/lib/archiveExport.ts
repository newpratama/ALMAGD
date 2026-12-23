import * as XLSX from 'xlsx';
import {
  buildArchiveFileName,
  computeSha256Hex,
  type ArchiveKind,
  type DailyCloseSnapshot,
} from './dailyCloseHelpers';
import type { DailyCloseRecord } from '../api/dailyClose';

export function bytesToBlob(bytes: Uint8Array, type: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type });
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function workbookToUint8Array(wb: XLSX.WorkBook): Uint8Array {
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

function setAutoColWidths(ws: XLSX.WorkSheet, rows: Array<Record<string, unknown>>): void {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  ws['!cols'] = keys.map((key) => {
    let maxLen = key.length;
    for (const r of rows.slice(0, 100)) {
      const val = r[key];
      const len = val === null || val === undefined ? 0 : String(val).length;
      if (len > maxLen) maxLen = len;
    }
    return { wch: Math.min(48, Math.max(12, maxLen + 3)) };
  });
}

function appendJsonSheet(
  wb: XLSX.WorkBook,
  sheetName: string,
  rows: Array<Record<string, unknown>>
): void {
  const safeName = sheetName.slice(0, 31);
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '—': '—' }]);
  setAutoColWidths(ws, rows);
  XLSX.utils.book_append_sheet(wb, ws, safeName);
}

export function buildDailyCloseWorkbook(
  snapshot: DailyCloseSnapshot,
  lang: 'ar' | 'id'
): XLSX.WorkBook {
  const isAr = lang === 'ar';
  const wb = XLSX.utils.book_new();

  // Sheet 1: Executive Summary & Cashier Reconciliation
  const summaryRows: Array<Record<string, unknown>> = [
    { [isAr ? 'البند' : 'Item']: isAr ? 'رقم الإغلاق' : 'Kode Tutup', [isAr ? 'القيمة' : 'Nilai']: `${snapshot.closeCode}-v${snapshot.version}` },
    { [isAr ? 'البند' : 'Item']: isAr ? 'تاريخ العمل' : 'Tanggal Operasional', [isAr ? 'القيمة' : 'Nilai']: snapshot.businessDate },
    { [isAr ? 'البند' : 'Item']: isAr ? 'الحالة' : 'Status', [isAr ? 'القيمة' : 'Nilai']: snapshot.status },
    { [isAr ? 'البند' : 'Item']: isAr ? 'تاريخ التوليد' : 'Waktu Dibuat', [isAr ? 'القيمة' : 'Nilai']: snapshot.generatedAt },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي الغرف التشغيلية' : 'Total Kamar Aktif', [isAr ? 'القيمة' : 'Nilai']: snapshot.kpis.roomsTotal },
    { [isAr ? 'البند' : 'Item']: isAr ? 'الغرف المشغولة' : 'Kamar Terisi', [isAr ? 'القيمة' : 'Nilai']: snapshot.kpis.roomsOccupied },
    { [isAr ? 'البند' : 'Item']: isAr ? 'الغرف المغلقة للصيانة' : 'Kamar Diblokir', [isAr ? 'القيمة' : 'Nilai']: snapshot.kpis.roomsBlocked },
    { [isAr ? 'البند' : 'Item']: isAr ? 'نسبة الإشغال (%)' : 'Okupansi (%)', [isAr ? 'القيمة' : 'Nilai']: snapshot.kpis.occupancyRate },
    { [isAr ? 'البند' : 'Item']: isAr ? 'متوسط سعر الليلة (ADR)' : 'ADR (IDR)', [isAr ? 'القيمة' : 'Nilai']: Math.round(snapshot.kpis.adr) },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إيراد الغرفة المتاحة (RevPAR)' : 'RevPAR (IDR)', [isAr ? 'القيمة' : 'Nilai']: Math.round(snapshot.kpis.revpar) },
    { [isAr ? 'البند' : 'Item']: isAr ? 'الإيراد المستحق لليوم (IDR)' : 'Pendapatan Diakui (IDR)', [isAr ? 'القيمة' : 'Nilai']: Math.round(snapshot.kpis.accruedRevenue) },
    { [isAr ? 'البند' : 'Item']: isAr ? 'النقد المتوقع في الصندوق (IDR)' : 'Kas Diharapkan (IDR)', [isAr ? 'القيمة' : 'Nilai']: snapshot.cashier.expectedCash },
    { [isAr ? 'البند' : 'Item']: isAr ? 'النقد الفعلي المعدود (IDR)' : 'Kas Dihitung Fisik (IDR)', [isAr ? 'القيمة' : 'Nilai']: snapshot.cashier.countedCash },
    { [isAr ? 'البند' : 'Item']: isAr ? 'فارق الصندوق (IDR)' : 'Selisih Kas (IDR)', [isAr ? 'القيمة' : 'Nilai']: snapshot.cashier.cashVariance },
    { [isAr ? 'البند' : 'Item']: isAr ? 'توضيح الفارق' : 'Catatan Selisih', [isAr ? 'القيمة' : 'Nilai']: snapshot.cashier.varianceNote || '—' },
    { [isAr ? 'البند' : 'Item']: isAr ? 'التحويلات البنكية (IDR)' : 'Transfer Bank (IDR)', [isAr ? 'القيمة' : 'Nilai']: snapshot.channels.transfer },
    { [isAr ? 'البند' : 'Item']: isAr ? 'التطبيقات / OTA (IDR)' : 'Aplikasi / OTA (IDR)', [isAr ? 'القيمة' : 'Nilai']: snapshot.channels.app },
    { [isAr ? 'البند' : 'Item']: isAr ? 'طرق أخرى (IDR)' : 'Lainnya (IDR)', [isAr ? 'القيمة' : 'Nilai']: snapshot.channels.other },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي الاستردادات (IDR)' : 'Total Refund (IDR)', [isAr ? 'القيمة' : 'Nilai']: snapshot.channels.refunds },
    { [isAr ? 'البند' : 'Item']: isAr ? 'صافي إجمالي المقبوضات (IDR)' : 'Total Penerimaan Bersih (IDR)', [isAr ? 'القيمة' : 'Nilai']: snapshot.kpis.totalCollected },
    { [isAr ? 'البند' : 'Item']: isAr ? 'أغلق بواسطة' : 'Ditutup Oleh', [isAr ? 'القيمة' : 'Nilai']: snapshot.signoff.closedByName || '—' },
    { [isAr ? 'البند' : 'Item']: isAr ? 'اعتمد بواسطة' : 'Disetujui Oleh', [isAr ? 'القيمة' : 'Nilai']: snapshot.signoff.approvedByName || '—' },
    { [isAr ? 'البند' : 'Item']: isAr ? 'ملاحظات تسليم الوردية' : 'Catatan Serah Terima', [isAr ? 'القيمة' : 'Nilai']: snapshot.cashier.handoverNotes || '—' },
  ];
  appendJsonSheet(wb, isAr ? '1_الملخص_والصندوق' : '1_Ringkasan_Kas', summaryRows);

  // Sheet 2: Payments & Refunds Ledger
  const paymentRows = snapshot.payments.map((p) => ({
    [isAr ? 'تاريخ الدفع' : 'Tanggal']: p.paidOn,
    [isAr ? 'رمز الحجز' : 'Kode Booking']: p.bookingCode,
    [isAr ? 'النزيل' : 'Tamu']: p.guestName,
    [isAr ? 'الوحدة' : 'Unit']: p.unitName,
    [isAr ? 'المصدر' : 'Sumber']: p.sourceCode,
    [isAr ? 'الطريقة' : 'Metode']: p.method,
    [isAr ? 'المبلغ (IDR)' : 'Jumlah (IDR)']: p.amount,
    [isAr ? 'المرجع / الإيصال' : 'Referensi']: p.reference || '—',
    [isAr ? 'ملاحظات' : 'Catatan']: p.notes || '—',
  }));
  appendJsonSheet(wb, isAr ? '2_المقبوضات' : '2_Pembayaran', paymentRows);

  // Sheet 3: In-House & Occupied Units
  const mapBookingRow = (b: DailyCloseSnapshot['inHouse'][number], typeLabel?: string) => ({
    ...(typeLabel ? { [isAr ? 'النوع' : 'Jenis']: typeLabel } : {}),
    [isAr ? 'رمز الحجز' : 'Kode']: b.code,
    [isAr ? 'الوحدة' : 'Unit']: b.unitName,
    [isAr ? 'النزيل' : 'Tamu']: b.guestName,
    [isAr ? 'الهاتف' : 'Telepon']: b.guestPhone || '—',
    [isAr ? 'الوصول' : 'Check-in']: b.checkIn,
    [isAr ? 'المغادرة' : 'Check-out']: b.checkOut,
    [isAr ? 'الليالي' : 'Malam']: b.nights,
    [isAr ? 'المصدر' : 'Sumber']: b.sourceCode,
    [isAr ? 'الحالة' : 'Status']: b.status,
    [isAr ? 'الإجمالي (IDR)' : 'Total (IDR)']: b.totalAmount,
    [isAr ? 'المدفوع (IDR)' : 'Dibayar (IDR)']: b.paid,
    [isAr ? 'المتبقي (IDR)' : 'Sisa (IDR)']: b.balance,
  });

  appendJsonSheet(
    wb,
    isAr ? '3_المقيمون' : '3_Menginap',
    snapshot.inHouse.map((b) => mapBookingRow(b))
  );

  // Sheet 4: Movements (Arrivals / Departures / Cancellations)
  const movementRows = [
    ...snapshot.arrivals.map((b) => mapBookingRow(b, isAr ? 'وصول' : 'Kedatangan')),
    ...snapshot.departures.map((b) => mapBookingRow(b, isAr ? 'مغادرة' : 'Keberangkatan')),
    ...snapshot.cancellations.map((b) => mapBookingRow(b, isAr ? 'إلغاء / لم يحضر' : 'Batal / No-show')),
  ];
  appendJsonSheet(wb, isAr ? '4_الحركة_اليومية' : '4_Pergerakan', movementRows);

  // Sheet 5: Unpaid Balances
  appendJsonSheet(
    wb,
    isAr ? '5_الأرصدة_المتبقية' : '5_Piutang',
    snapshot.unpaidBookings.map((b) => mapBookingRow(b))
  );

  // Sheet 6: Attendance Summary
  const attendanceRows = snapshot.attendance.map((a) => ({
    [isAr ? 'الموظف' : 'Karyawan']: a.staffName,
    [isAr ? 'الدور' : 'Jabatan']: a.role,
    [isAr ? 'PIN' : 'PIN']: a.pin,
    [isAr ? 'دخول' : 'Masuk']: a.firstIn || '—',
    [isAr ? 'خروج' : 'Pulang']: a.lastOut || '—',
    [isAr ? 'الساعات' : 'Jam']: a.totalHours,
    [isAr ? 'تأخير (د)' : 'Telat (mnt)']: a.lateMinutes,
    [isAr ? 'الحالة' : 'Status']: a.status,
  }));
  appendJsonSheet(wb, isAr ? '6_الحضور' : '6_Presensi', attendanceRows);

  // Sheet 7: Audit Log Summary
  const auditRows = snapshot.auditSummary.map((a) => ({
    [isAr ? 'الوقت' : 'Waktu']: a.at,
    [isAr ? 'الجدول' : 'Tabel']: a.tableName,
    [isAr ? 'العملية' : 'Aksi']: a.action,
    [isAr ? 'المعرف' : 'ID Baris']: a.rowId,
    [isAr ? 'المستخدم' : 'Aktor']: a.actor || '—',
  }));
  appendJsonSheet(wb, isAr ? '7_سجل_التدقيق' : '7_Audit_Log', auditRows);

  return wb;
}

export function buildPeriodArchiveWorkbook(params: {
  periodLabel: string;
  dailyCloses: DailyCloseRecord[];
  lang: 'ar' | 'id';
}): XLSX.WorkBook {
  const { dailyCloses, lang } = params;
  const isAr = lang === 'ar';
  const wb = XLSX.utils.book_new();

  const totals = dailyCloses.reduce(
    (acc, dc) => {
      acc.accrued += Number(dc.accrued_revenue || 0);
      acc.collected += Number(dc.total_collected || 0);
      acc.cash += Number(dc.expected_cash || 0);
      acc.counted += Number(dc.counted_cash || 0);
      acc.variance += Number(dc.cash_variance || 0);
      acc.transfer += Number(dc.expected_transfer || 0);
      acc.app += Number(dc.expected_app || 0);
      acc.other += Number(dc.expected_other || 0);
      acc.refunds += Number(dc.refunds_total || 0);
      acc.occSum += Number(dc.occupancy_rate || 0);
      return acc;
    },
    {
      accrued: 0,
      collected: 0,
      cash: 0,
      counted: 0,
      variance: 0,
      transfer: 0,
      app: 0,
      other: 0,
      refunds: 0,
      occSum: 0,
    }
  );
  const avgOcc = dailyCloses.length ? Math.round((totals.occSum / dailyCloses.length) * 100) / 100 : 0;

  appendJsonSheet(wb, isAr ? '1_ملخص_الفترة' : '1_Ringkasan', [
    { [isAr ? 'البند' : 'Item']: isAr ? 'الفترة' : 'Periode', [isAr ? 'القيمة' : 'Nilai']: params.periodLabel },
    { [isAr ? 'البند' : 'Item']: isAr ? 'الأيام المغلقة' : 'Hari Ditutup', [isAr ? 'القيمة' : 'Nilai']: dailyCloses.length },
    { [isAr ? 'البند' : 'Item']: isAr ? 'متوسط الإشغال (%)' : 'Rata-rata Okupansi (%)', [isAr ? 'القيمة' : 'Nilai']: avgOcc },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي الإيراد المستحق' : 'Total Pendapatan', [isAr ? 'القيمة' : 'Nilai']: Math.round(totals.accrued) },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي المقبوضات' : 'Total Penerimaan', [isAr ? 'القيمة' : 'Nilai']: totals.collected },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي النقد المتوقع' : 'Total Kas Sistem', [isAr ? 'القيمة' : 'Nilai']: totals.cash },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي النقد المعدود' : 'Total Kas Fisik', [isAr ? 'القيمة' : 'Nilai']: totals.counted },
    { [isAr ? 'البند' : 'Item']: isAr ? 'صافي فارق الصندوق' : 'Total Selisih Kas', [isAr ? 'القيمة' : 'Nilai']: totals.variance },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي التحويلات' : 'Total Transfer', [isAr ? 'القيمة' : 'Nilai']: totals.transfer },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي التطبيقات' : 'Total Aplikasi', [isAr ? 'القيمة' : 'Nilai']: totals.app },
    { [isAr ? 'البند' : 'Item']: isAr ? 'إجمالي الاستردادات' : 'Total Refund', [isAr ? 'القيمة' : 'Nilai']: totals.refunds },
  ]);

  appendJsonSheet(
    wb,
    isAr ? '2_الأيام_المغلقة' : '2_Tutup_Harian',
    dailyCloses.map((dc) => ({
      [isAr ? 'التاريخ' : 'Tanggal']: dc.business_date,
      [isAr ? 'الرمز' : 'Kode']: `${dc.close_code}-v${dc.version}`,
      [isAr ? 'الحالة' : 'Status']: dc.status,
      [isAr ? 'الإشغال (%)' : 'Okupansi (%)']: Number(dc.occupancy_rate || 0),
      [isAr ? 'الإيراد' : 'Pendapatan']: Math.round(Number(dc.accrued_revenue || 0)),
      [isAr ? 'النقد المتوقع' : 'Kas Sistem']: Number(dc.expected_cash || 0),
      [isAr ? 'النقد المعدود' : 'Kas Fisik']: Number(dc.counted_cash || 0),
      [isAr ? 'الفارق' : 'Selisih']: Number(dc.cash_variance || 0),
      [isAr ? 'التحويلات' : 'Transfer']: Number(dc.expected_transfer || 0),
      [isAr ? 'التطبيقات' : 'Aplikasi']: Number(dc.expected_app || 0),
      [isAr ? 'المقبوضات' : 'Total']: Number(dc.total_collected || 0),
      [isAr ? 'أغلق بواسطة' : 'Ditutup']: dc.closed_by_name || '—',
      [isAr ? 'اعتمد بواسطة' : 'Disetujui']: dc.approved_by_name || '—',
      [isAr ? 'بصمة SHA-256' : 'SHA-256']: dc.checksum_sha256 ? dc.checksum_sha256.slice(0, 16) : '—',
    }))
  );

  return wb;
}

export async function buildDailyCloseJsonBytes(
  snapshot: DailyCloseSnapshot
): Promise<{ bytes: Uint8Array; text: string; fileName: string; sha256: string }> {
  const text = JSON.stringify(snapshot, null, 2);
  const bytes = new TextEncoder().encode(text);
  const sha256 = await computeSha256Hex(bytes);
  const fileName = buildArchiveFileName({
    kind: 'daily',
    periodFrom: snapshot.businessDate,
    periodTo: snapshot.businessDate,
    closeCode: snapshot.closeCode,
    version: snapshot.version,
    ext: 'json',
  });
  return { bytes, text, fileName, sha256 };
}

export async function downloadDailyCloseExcel(
  snapshot: DailyCloseSnapshot,
  lang: 'ar' | 'id'
): Promise<{ bytes: Uint8Array; fileName: string; sha256: string }> {
  const wb = buildDailyCloseWorkbook(snapshot, lang);
  const bytes = workbookToUint8Array(wb);
  const sha256 = await computeSha256Hex(bytes);
  const fileName = buildArchiveFileName({
    kind: 'daily',
    periodFrom: snapshot.businessDate,
    periodTo: snapshot.businessDate,
    closeCode: snapshot.closeCode,
    version: snapshot.version,
    ext: 'xlsx',
  });
  downloadBlob(
    bytesToBlob(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    fileName
  );
  return { bytes, fileName, sha256 };
}

export async function downloadDailyArchiveZip(params: {
  snapshot: DailyCloseSnapshot;
  pdfBytes?: Uint8Array | null;
  lang: 'ar' | 'id';
}): Promise<{ fileName: string; sha256: string; sizeBytes: number }> {
  const { snapshot, pdfBytes, lang } = params;
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();

  const folderName = `ALMAGD_Archive_${snapshot.businessDate}_${snapshot.closeCode}-v${snapshot.version}`;
  const folder = zip.folder(folderName) ?? zip;

  const wb = buildDailyCloseWorkbook(snapshot, lang);
  const xlsxBytes = workbookToUint8Array(wb);
  const xlsxName = buildArchiveFileName({
    kind: 'daily',
    periodFrom: snapshot.businessDate,
    periodTo: snapshot.businessDate,
    closeCode: snapshot.closeCode,
    version: snapshot.version,
    ext: 'xlsx',
  });
  const xlsxHash = await computeSha256Hex(xlsxBytes);
  folder.file(xlsxName, xlsxBytes);

  const jsonInfo = await buildDailyCloseJsonBytes(snapshot);
  folder.file(jsonInfo.fileName, jsonInfo.bytes);

  const checksumLines: string[] = [
    `ALMAGD Enterprise Archive Manifest`,
    `Code: ${snapshot.closeCode}-v${snapshot.version}`,
    `Business Date: ${snapshot.businessDate}`,
    `Generated At: ${new Date().toISOString()}`,
    ``,
    `SHA-256  ${xlsxHash}  ${xlsxName}`,
    `SHA-256  ${jsonInfo.sha256}  ${jsonInfo.fileName}`,
  ];

  if (pdfBytes && pdfBytes.byteLength > 0) {
    const pdfName = buildArchiveFileName({
      kind: 'daily',
      periodFrom: snapshot.businessDate,
      periodTo: snapshot.businessDate,
      closeCode: snapshot.closeCode,
      version: snapshot.version,
      ext: 'pdf',
    });
    const pdfHash = await computeSha256Hex(pdfBytes);
    folder.file(pdfName, pdfBytes);
    checksumLines.push(`SHA-256  ${pdfHash}  ${pdfName}`);
  }

  folder.file('CHECKSUMS_SHA256.txt', checksumLines.join('\n') + '\n');

  const zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const zipHash = await computeSha256Hex(zipBytes);
  const fileName = buildArchiveFileName({
    kind: 'daily',
    periodFrom: snapshot.businessDate,
    periodTo: snapshot.businessDate,
    closeCode: snapshot.closeCode,
    version: snapshot.version,
    ext: 'zip',
  });
  downloadBlob(bytesToBlob(zipBytes, 'application/zip'), fileName);

  return { fileName, sha256: zipHash, sizeBytes: zipBytes.byteLength };
}

export async function downloadPeriodArchiveZip(params: {
  kind: Extract<ArchiveKind, 'monthly' | 'annual'>;
  periodFrom: string;
  periodTo: string;
  periodLabel: string;
  dailyCloses: DailyCloseRecord[];
  summaryPdfBytes?: Uint8Array | null;
  lang: 'ar' | 'id';
}): Promise<{ fileName: string; sha256: string; sizeBytes: number }> {
  const { kind, periodFrom, periodTo, periodLabel, dailyCloses, summaryPdfBytes, lang } = params;
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();

  const rootName =
    kind === 'monthly'
      ? `ALMAGD_MonthlyArchive_${periodFrom.slice(0, 7)}`
      : `ALMAGD_AnnualArchive_${periodFrom.slice(0, 4)}`;
  const root = zip.folder(rootName) ?? zip;
  const summaryFolder = root.folder('00_Summary') ?? root;
  const dailyFolder = root.folder('01_Daily_Closes') ?? root;

  const summaryWb = buildPeriodArchiveWorkbook({ periodLabel, dailyCloses, lang });
  const summaryXlsxBytes = workbookToUint8Array(summaryWb);
  const summaryXlsxName = buildArchiveFileName({ kind, periodFrom, periodTo, ext: 'xlsx' });
  const summaryXlsxHash = await computeSha256Hex(summaryXlsxBytes);
  summaryFolder.file(summaryXlsxName, summaryXlsxBytes);

  const checksumLines: string[] = [
    `ALMAGD ${kind.toUpperCase()} Archive Manifest`,
    `Period: ${periodFrom} -> ${periodTo}`,
    `Closed Days Included: ${dailyCloses.length}`,
    `Generated At: ${new Date().toISOString()}`,
    ``,
    `SHA-256  ${summaryXlsxHash}  00_Summary/${summaryXlsxName}`,
  ];

  if (summaryPdfBytes && summaryPdfBytes.byteLength > 0) {
    const pdfName = buildArchiveFileName({ kind, periodFrom, periodTo, ext: 'pdf' });
    const pdfHash = await computeSha256Hex(summaryPdfBytes);
    summaryFolder.file(pdfName, summaryPdfBytes);
    checksumLines.push(`SHA-256  ${pdfHash}  00_Summary/${pdfName}`);
  }

  for (const dc of dailyCloses) {
    if (!dc.snapshot_json) continue;
    const subFolder = dailyFolder.folder(`${dc.business_date}_${dc.close_code}-v${dc.version}`) ?? dailyFolder;
    const jsonBytes = new TextEncoder().encode(JSON.stringify(dc.snapshot_json, null, 2));
    const jsonName = buildArchiveFileName({
      kind: 'daily',
      periodFrom: dc.business_date,
      periodTo: dc.business_date,
      closeCode: dc.close_code,
      version: dc.version,
      ext: 'json',
    });
    const jsonHash = await computeSha256Hex(jsonBytes);
    subFolder.file(jsonName, jsonBytes);

    const dayWb = buildDailyCloseWorkbook(dc.snapshot_json, lang);
    const dayXlsxBytes = workbookToUint8Array(dayWb);
    const dayXlsxName = buildArchiveFileName({
      kind: 'daily',
      periodFrom: dc.business_date,
      periodTo: dc.business_date,
      closeCode: dc.close_code,
      version: dc.version,
      ext: 'xlsx',
    });
    const dayXlsxHash = await computeSha256Hex(dayXlsxBytes);
    subFolder.file(dayXlsxName, dayXlsxBytes);

    checksumLines.push(
      `SHA-256  ${jsonHash}  01_Daily_Closes/${dc.business_date}_${dc.close_code}-v${dc.version}/${jsonName}`
    );
    checksumLines.push(
      `SHA-256  ${dayXlsxHash}  01_Daily_Closes/${dc.business_date}_${dc.close_code}-v${dc.version}/${dayXlsxName}`
    );
  }

  root.file('CHECKSUMS_SHA256.txt', checksumLines.join('\n') + '\n');

  const zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const zipHash = await computeSha256Hex(zipBytes);
  const fileName = buildArchiveFileName({ kind, periodFrom, periodTo, ext: 'zip' });
  downloadBlob(bytesToBlob(zipBytes, 'application/zip'), fileName);

  return { fileName, sha256: zipHash, sizeBytes: zipBytes.byteLength };
}
