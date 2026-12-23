import React from 'react';
import type { DailyCloseSnapshot } from '../../lib/dailyCloseHelpers';
import type { DailyCloseRecord } from '../../api/dailyClose';
import { formatIDR } from '../../lib/money';
import { formatDateHuman, formatDateTimeNumeric } from '../../lib/dates';

export interface ArchivePdfDocumentProps {
  lang: 'ar' | 'id';
  snapshot: DailyCloseSnapshot;
  checksumSha256?: string | null;
  sourceLabels?: Map<string, string>;
}

const METHOD_AR: Record<string, string> = {
  cash: 'نقداً',
  transfer: 'تحويل بنكي',
  app: 'عبر التطبيق',
  other: 'أخرى',
};
const METHOD_ID: Record<string, string> = {
  cash: 'Tunai',
  transfer: 'Transfer Bank',
  app: 'Aplikasi / OTA',
  other: 'Lainnya',
};

const STATUS_AR: Record<string, string> = {
  open: 'مفتوح',
  closed: 'مغلق (بانتظار الاعتماد)',
  approved: 'معتمد نهائياً',
  confirmed: 'مؤكد',
  checked_in: 'مقيم',
  checked_out: 'غادر',
  cancelled: 'ملغى',
  no_show: 'لم يحضر',
};
const STATUS_ID: Record<string, string> = {
  open: 'Terbuka',
  closed: 'Ditutup (Menunggu Persetujuan)',
  approved: 'Disetujui Final',
  confirmed: 'Terkonfirmasi',
  checked_in: 'Menginap',
  checked_out: 'Check-out',
  cancelled: 'Batal',
  no_show: 'No-show',
};

export const ArchivePdfDocument = React.forwardRef<HTMLDivElement, ArchivePdfDocumentProps>(
  ({ lang, snapshot, checksumSha256, sourceLabels }, ref) => {
    const isAr = lang === 'ar';
    const methodLabel = (m: string) => (isAr ? METHOD_AR[m] || m : METHOD_ID[m] || m);
    const statusLabel = (s: string) => (isAr ? STATUS_AR[s] || s : STATUS_ID[s] || s);
    const sourceLabel = (s: string) => sourceLabels?.get(s) || s;

    const statusBadgeClass =
      snapshot.status === 'approved'
        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
        : snapshot.status === 'closed'
        ? 'bg-amber-100 text-amber-800 border-amber-300'
        : 'bg-slate-100 text-slate-700 border-slate-300';

    const varianceClass =
      snapshot.cashier.cashVariance === 0
        ? 'text-emerald-700'
        : snapshot.cashier.cashVariance < 0
        ? 'text-rose-700'
        : 'text-amber-700';

    return (
      <div
        ref={ref}
        dir={isAr ? 'rtl' : 'ltr'}
        className="bg-white text-slate-900 p-6 w-[794px] max-w-full mx-auto text-[11px] leading-snug space-y-4 font-sans"
        style={{ boxSizing: 'border-box' }}
      >
        {/* 1. Institutional Header */}
        <div
          data-pdf-block="true"
          className="border-b-2 border-[#0f294a] pb-3 flex items-start justify-between gap-4"
        >
          <div className="flex items-center gap-3">
            <img
              src={`${import.meta.env.BASE_URL}logo-almagd.png`}
              alt="ALMAGD"
              className="h-10 w-auto object-contain"
              crossOrigin="anonymous"
            />
            <span className="h-9 w-px bg-slate-300" />
            <div>
              <div className="text-[13px] font-black text-[#0f294a]">
                {isAr ? 'المجد — مجمع نيو براتاما الفندقي' : 'ALMAGD — NEW VILLA PRATAMA'}
              </div>
              <div className="text-[12px] font-bold text-[#9a6b1f]">
                {isAr
                  ? 'تقرير الإغلاق اليومي والأرشفة المؤسسية الشامل'
                  : 'Laporan Tutup Buku Harian & Arsip Resmi'}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {isAr ? 'تاريخ العمل:' : 'Tanggal Operasional:'}{' '}
                <strong className="text-slate-800">{formatDateHuman(snapshot.businessDate, lang)}</strong>{' '}
                <span className="font-mono">({snapshot.businessDate})</span>
              </div>
            </div>
          </div>

          <div className="text-end space-y-1 shrink-0">
            <div className="font-mono text-[12px] font-black text-[#0f294a]">
              {snapshot.closeCode}-v{snapshot.version}
            </div>
            <div className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${statusBadgeClass}`}>
              {statusLabel(snapshot.status)}
            </div>
            <div className="text-[9px] text-slate-500 font-mono">
              {formatDateTimeNumeric(snapshot.generatedAt)}
            </div>
          </div>
        </div>

        {snapshot.version > 1 && snapshot.versionReason && (
          <div className="p-2 rounded bg-amber-50 border border-amber-300 text-amber-900 text-[10px]">
            <strong>{isAr ? `إصدار محدّث v${snapshot.version}:` : `Versi Revisi v${snapshot.version}:`}</strong>{' '}
            {snapshot.versionReason}
          </div>
        )}

        {/* 2. Executive KPIs */}
        <div data-pdf-block="true" className="grid grid-cols-4 gap-2">
          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[9.5px] text-slate-500">{isAr ? 'نسبة الإشغال' : 'Okupansi'}</div>
            <div className="text-[15px] font-black text-[#0f294a] font-mono">
              {snapshot.kpis.occupancyRate.toFixed(1)}%
            </div>
            <div className="text-[9px] text-slate-500">
              {snapshot.kpis.roomsOccupied} / {snapshot.kpis.roomsTotal}{' '}
              {isAr ? 'غرفة' : 'kamar'}
              {snapshot.kpis.roomsBlocked > 0
                ? ` (${snapshot.kpis.roomsBlocked} ${isAr ? 'صيانة' : 'blokir'})`
                : ''}
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[9.5px] text-slate-500">{isAr ? 'الإيراد المستحق لليوم' : 'Pendapatan Diakui'}</div>
            <div className="text-[14px] font-black text-[#0f294a] font-mono">
              {formatIDR(snapshot.kpis.accruedRevenue)}
            </div>
            <div className="text-[9px] text-slate-500 font-mono">
              ADR: {formatIDR(snapshot.kpis.adr)}
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[9.5px] text-slate-500">{isAr ? 'إجمالي المقبوضات' : 'Total Penerimaan'}</div>
            <div className="text-[14px] font-black text-emerald-700 font-mono">
              {formatIDR(snapshot.kpis.totalCollected)}
            </div>
            <div className="text-[9px] text-slate-500 font-mono">
              RevPAR: {formatIDR(snapshot.kpis.revpar)}
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[9.5px] text-slate-500">{isAr ? 'الحركة اليومية' : 'Pergerakan'}</div>
            <div className="text-[12px] font-black text-[#0f294a] mt-0.5">
              {isAr
                ? `دخول ${snapshot.kpis.arrivalsCount} · خروج ${snapshot.kpis.departuresCount}`
                : `In ${snapshot.kpis.arrivalsCount} · Out ${snapshot.kpis.departuresCount}`}
            </div>
            <div className="text-[9px] text-slate-500">
              {isAr
                ? `مقيم: ${snapshot.kpis.inHouseCount} · إلغاء: ${snapshot.kpis.cancellationsCount + snapshot.kpis.noShowCount}`
                : `Menginap: ${snapshot.kpis.inHouseCount} · Batal: ${snapshot.kpis.cancellationsCount + snapshot.kpis.noShowCount}`}
            </div>
          </div>
        </div>

        {/* 3. Cashier Count & Channel Reconciliation */}
        <div data-pdf-block="true" className="space-y-1.5">
          <h3 className="text-[11px] font-black text-[#0f294a] border-b border-slate-300 pb-1">
            {isAr ? '1. تسوية الصندوق ومطابقة القنوات المالية' : '1. Rekonsiliasi Kas & Saluran Pembayaran'}
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <table className="w-full border-collapse border border-slate-300 text-[10px]">
              <thead>
                <tr className="bg-[#0f294a] text-white">
                  <th className="p-1.5 text-start border border-slate-300">{isAr ? 'جرد الصندوق النقدي' : 'Perhitungan Kas Tunai'}</th>
                  <th className="p-1.5 text-end border border-slate-300">{isAr ? 'المبلغ' : 'Jumlah'}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="p-1.5 border border-slate-200">{isAr ? 'النقد المتوقع بالنظام' : 'Kas Sistem (Diharapkan)'}</td>
                  <td className="p-1.5 text-end font-mono font-bold border border-slate-200">{formatIDR(snapshot.cashier.expectedCash)}</td>
                </tr>
                <tr>
                  <td className="p-1.5 border border-slate-200">{isAr ? 'النقد الفعلي المعدود' : 'Kas Fisik (Dihitung)'}</td>
                  <td className="p-1.5 text-end font-mono font-bold border border-slate-200">{formatIDR(snapshot.cashier.countedCash)}</td>
                </tr>
                <tr className="bg-slate-50">
                  <td className="p-1.5 font-bold border border-slate-200">{isAr ? 'الفارق (عجز / زيادة)' : 'Selisih Kas'}</td>
                  <td className={`p-1.5 text-end font-mono font-black border border-slate-200 ${varianceClass}`}>
                    {snapshot.cashier.cashVariance === 0
                      ? isAr ? 'مطابق (Rp 0)' : 'Sesuai (Rp 0)'
                      : `${snapshot.cashier.cashVariance > 0 ? '+' : ''}${formatIDR(snapshot.cashier.cashVariance)}`}
                  </td>
                </tr>
                {snapshot.cashier.varianceNote && (
                  <tr>
                    <td colSpan={2} className="p-1.5 text-[9.5px] bg-amber-50 border border-slate-200">
                      <strong>{isAr ? 'سبب الفارق:' : 'Alasan Selisih:'}</strong> {snapshot.cashier.varianceNote}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            <table className="w-full border-collapse border border-slate-300 text-[10px]">
              <thead>
                <tr className="bg-[#0f294a] text-white">
                  <th className="p-1.5 text-start border border-slate-300">{isAr ? 'المقبوضات حسب الطريقة' : 'Penerimaan per Metode'}</th>
                  <th className="p-1.5 text-end border border-slate-300">{isAr ? 'المبلغ' : 'Jumlah'}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="p-1.5 border border-slate-200">{isAr ? 'نقداً (Cash)' : 'Tunai (Cash)'}</td>
                  <td className="p-1.5 text-end font-mono border border-slate-200">{formatIDR(snapshot.channels.cash)}</td>
                </tr>
                <tr>
                  <td className="p-1.5 border border-slate-200">{isAr ? 'تحويل بنكي (Transfer)' : 'Transfer Bank'}</td>
                  <td className="p-1.5 text-end font-mono border border-slate-200">{formatIDR(snapshot.channels.transfer)}</td>
                </tr>
                <tr>
                  <td className="p-1.5 border border-slate-200">{isAr ? 'تطبيقات / OTA' : 'Aplikasi / OTA'}</td>
                  <td className="p-1.5 text-end font-mono border border-slate-200">{formatIDR(snapshot.channels.app)}</td>
                </tr>
                <tr>
                  <td className="p-1.5 border border-slate-200">{isAr ? 'أخرى' : 'Lainnya'}</td>
                  <td className="p-1.5 text-end font-mono border border-slate-200">{formatIDR(snapshot.channels.other)}</td>
                </tr>
                {snapshot.channels.refunds > 0 && (
                  <tr className="text-rose-700">
                    <td className="p-1.5 border border-slate-200">{isAr ? 'إجمالي الاستردادات' : 'Total Refund'}</td>
                    <td className="p-1.5 text-end font-mono border border-slate-200">-{formatIDR(snapshot.channels.refunds)}</td>
                  </tr>
                )}
                <tr className="bg-slate-100 font-black">
                  <td className="p-1.5 border border-slate-300">{isAr ? 'صافي الإجمالي' : 'Total Bersih'}</td>
                  <td className="p-1.5 text-end font-mono border border-slate-300">{formatIDR(snapshot.kpis.totalCollected)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {snapshot.cashier.handoverNotes && (
            <div className="p-2 rounded bg-slate-50 border border-slate-200 text-[10px]">
              <strong>{isAr ? 'ملاحظات تسليم الوردية:' : 'Catatan Serah Terima:'}</strong>{' '}
              {snapshot.cashier.handoverNotes}
            </div>
          )}
        </div>

        {/* 4. Payments & Refunds Ledger */}
        <div data-pdf-block="true" className="space-y-1.5">
          <h3 className="text-[11px] font-black text-[#0f294a] border-b border-slate-300 pb-1">
            {isAr
              ? `2. كشف المقبوضات والسندات (${snapshot.payments.length})`
              : `2. Rincian Pembayaran & Kuitansi (${snapshot.payments.length})`}
          </h3>
          {snapshot.payments.length === 0 ? (
            <div className="p-2 border border-slate-200 rounded text-slate-500 text-center text-[10px]">
              {isAr ? 'لا توجد مقبوضات مسجلة في هذا اليوم.' : 'Tidak ada pembayaran tercatat hari ini.'}
            </div>
          ) : (
            <table className="w-full border-collapse border border-slate-300 text-[9.5px]">
              <thead>
                <tr className="bg-slate-100">
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الحجز' : 'Kode'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'النزيل' : 'Tamu'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الوحدة' : 'Unit'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الطريقة' : 'Metode'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'المرجع / الإيصال' : 'Referensi'}</th>
                  <th className="p-1 border border-slate-300 text-end">{isAr ? 'المبلغ' : 'Jumlah'}</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="p-1 border border-slate-200 font-mono font-bold">{p.bookingCode}</td>
                    <td className="p-1 border border-slate-200">{p.guestName}</td>
                    <td className="p-1 border border-slate-200">{p.unitName}</td>
                    <td className="p-1 border border-slate-200">{methodLabel(p.method)}</td>
                    <td className="p-1 border border-slate-200 font-mono">{p.reference || '—'}</td>
                    <td
                      className={`p-1 border border-slate-200 text-end font-mono font-bold ${
                        p.amount < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {formatIDR(p.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* 5. In-House & Occupied Units */}
        <div data-pdf-block="true" className="space-y-1.5">
          <h3 className="text-[11px] font-black text-[#0f294a] border-b border-slate-300 pb-1">
            {isAr
              ? `3. كشف الوحدات المشغولة والنزلاء المقيمين (${snapshot.inHouse.length})`
              : `3. Daftar Unit Terisi & Tamu Menginap (${snapshot.inHouse.length})`}
          </h3>
          {snapshot.inHouse.length === 0 ? (
            <div className="p-2 border border-slate-200 rounded text-slate-500 text-center text-[10px]">
              {isAr ? 'لا توجد وحدات مشغولة.' : 'Tidak ada unit terisi.'}
            </div>
          ) : (
            <table className="w-full border-collapse border border-slate-300 text-[9.5px]">
              <thead>
                <tr className="bg-slate-100">
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الوحدة' : 'Unit'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الحجز' : 'Kode'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'النزيل' : 'Tamu'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'المصدر' : 'Sumber'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الإقامة' : 'Menginap'}</th>
                  <th className="p-1 border border-slate-300 text-end">{isAr ? 'الإجمالي' : 'Total'}</th>
                  <th className="p-1 border border-slate-300 text-end">{isAr ? 'المتبقي' : 'Sisa'}</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.inHouse.map((b) => (
                  <tr key={b.id}>
                    <td className="p-1 border border-slate-200 font-bold">{b.unitName}</td>
                    <td className="p-1 border border-slate-200 font-mono">{b.code}</td>
                    <td className="p-1 border border-slate-200">{b.guestName}</td>
                    <td className="p-1 border border-slate-200">{sourceLabel(b.sourceCode)}</td>
                    <td className="p-1 border border-slate-200 font-mono">
                      {b.checkIn.slice(5)} → {b.checkOut.slice(5)} ({b.nights})
                    </td>
                    <td className="p-1 border border-slate-200 text-end font-mono">{formatIDR(b.totalAmount)}</td>
                    <td
                      className={`p-1 border border-slate-200 text-end font-mono font-bold ${
                        b.balance > 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatIDR(b.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* 6. Exceptions & Cancellations */}
        {(snapshot.exceptions.pendingArrivals.length > 0 ||
          snapshot.exceptions.unclosedDepartures.length > 0 ||
          snapshot.exceptions.overdueStays.length > 0 ||
          snapshot.cancellations.length > 0) && (
          <div data-pdf-block="true" className="space-y-1.5">
            <h3 className="text-[11px] font-black text-[#0f294a] border-b border-slate-300 pb-1">
              {isAr ? '4. الاستثناءات والإلغاءات والحالات المعلقة' : '4. Pengecualian, Pembatalan & Tertunda'}
            </h3>
            <div className="grid grid-cols-2 gap-2 text-[9.5px]">
              <div className="p-2 rounded border border-slate-200 bg-slate-50">
                <strong>{isAr ? 'وصول لم يُسجّل دخوله:' : 'Kedatangan belum check-in:'}</strong>{' '}
                {snapshot.exceptions.pendingArrivals.length}
                {snapshot.exceptions.pendingArrivals.length > 0 && (
                  <div className="text-slate-600 mt-0.5">
                    {snapshot.exceptions.pendingArrivals.map((b) => b.code).join(', ')}
                  </div>
                )}
              </div>
              <div className="p-2 rounded border border-slate-200 bg-slate-50">
                <strong>{isAr ? 'مغادرات اليوم لم تُغلق:' : 'Keberangkatan belum check-out:'}</strong>{' '}
                {snapshot.exceptions.unclosedDepartures.length}
                {snapshot.exceptions.unclosedDepartures.length > 0 && (
                  <div className="text-slate-600 mt-0.5">
                    {snapshot.exceptions.unclosedDepartures.map((b) => b.code).join(', ')}
                  </div>
                )}
              </div>
              <div className="p-2 rounded border border-slate-200 bg-slate-50">
                <strong>{isAr ? 'حجوزات متأخرة:' : 'Booking terlambat:'}</strong>{' '}
                {snapshot.exceptions.overdueStays.length}
              </div>
              <div className="p-2 rounded border border-slate-200 bg-slate-50">
                <strong>{isAr ? 'إلغاءات / لم يحضر:' : 'Batal / No-show:'}</strong>{' '}
                {snapshot.cancellations.length}
              </div>
            </div>
          </div>
        )}

        {/* 7. Attendance Summary */}
        {snapshot.attendance.length > 0 && (
          <div data-pdf-block="true" className="space-y-1.5">
            <h3 className="text-[11px] font-black text-[#0f294a] border-b border-slate-300 pb-1">
              {isAr ? '5. ملخص حضور الموظفين' : '5. Ringkasan Presensi Karyawan'}
            </h3>
            <table className="w-full border-collapse border border-slate-300 text-[9.5px]">
              <thead>
                <tr className="bg-slate-100">
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الموظف' : 'Karyawan'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الدخول' : 'Masuk'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الخروج' : 'Pulang'}</th>
                  <th className="p-1 border border-slate-300 text-end">{isAr ? 'الساعات' : 'Jam'}</th>
                  <th className="p-1 border border-slate-300 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.attendance.map((a) => (
                  <tr key={`${a.staffId}-${a.pin}`}>
                    <td className="p-1 border border-slate-200 font-semibold">{a.staffName}</td>
                    <td className="p-1 border border-slate-200 font-mono">{a.firstIn || '—'}</td>
                    <td className="p-1 border border-slate-200 font-mono">{a.lastOut || '—'}</td>
                    <td className="p-1 border border-slate-200 text-end font-mono">{a.totalHours}h</td>
                    <td className="p-1 border border-slate-200">{a.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 8. Dual Institutional Sign-off + SHA-256 Integrity Footer */}
        <div data-pdf-block="true" className="pt-3 border-t-2 border-[#0f294a] space-y-3">
          <div className="grid grid-cols-2 gap-6 text-[10px]">
            <div className="p-3 rounded border border-slate-300 space-y-2">
              <div className="font-bold text-[#0f294a]">
                {isAr ? 'إعداد وإغلاق الوردية (موظف الاستقبال / Maker)' : 'Disiapkan & Ditutup (Resepsionis / Maker)'}
              </div>
              <div className="text-slate-700 font-semibold">
                {snapshot.signoff.closedByName || '—'}
              </div>
              <div className="text-[9px] text-slate-500 font-mono">
                {snapshot.signoff.closedAt ? formatDateTimeNumeric(snapshot.signoff.closedAt) : '—'}
              </div>
              <div className="h-6 border-b border-dashed border-slate-400" />
            </div>

            <div className="p-3 rounded border border-slate-300 space-y-2">
              <div className="font-bold text-[#0f294a]">
                {isAr ? 'المراجعة والاعتماد النهائي (المدير / Checker)' : 'Diperiksa & Disetujui (Manager / Checker)'}
              </div>
              <div className="text-slate-700 font-semibold">
                {snapshot.signoff.approvedByName || (isAr ? 'بانتظار الاعتماد' : 'Menunggu persetujuan')}
              </div>
              <div className="text-[9px] text-slate-500 font-mono">
                {snapshot.signoff.approvedAt ? formatDateTimeNumeric(snapshot.signoff.approvedAt) : '—'}
              </div>
              <div className="h-6 border-b border-dashed border-slate-400" />
            </div>
          </div>

          {checksumSha256 && (
            <div className="p-2 rounded bg-slate-100 border border-slate-200 text-[8.5px] font-mono text-slate-600 break-all">
              SHA-256: {checksumSha256}
            </div>
          )}
        </div>
      </div>
    );
  }
);
ArchivePdfDocument.displayName = 'ArchivePdfDocument';

export interface PeriodSummaryPdfProps {
  lang: 'ar' | 'id';
  title: string;
  periodLabel: string;
  dailyCloses: DailyCloseRecord[];
}

export const PeriodSummaryPdfDocument = React.forwardRef<HTMLDivElement, PeriodSummaryPdfProps>(
  ({ lang, title, periodLabel, dailyCloses }, ref) => {
    const isAr = lang === 'ar';
    const totals = dailyCloses.reduce(
      (acc, dc) => {
        acc.accrued += Number(dc.accrued_revenue || 0);
        acc.collected += Number(dc.total_collected || 0);
        acc.cash += Number(dc.expected_cash || 0);
        acc.counted += Number(dc.counted_cash || 0);
        acc.variance += Number(dc.cash_variance || 0);
        acc.transfer += Number(dc.expected_transfer || 0);
        acc.app += Number(dc.expected_app || 0);
        acc.occ += Number(dc.occupancy_rate || 0);
        return acc;
      },
      { accrued: 0, collected: 0, cash: 0, counted: 0, variance: 0, transfer: 0, app: 0, occ: 0 }
    );
    const avgOcc = dailyCloses.length ? totals.occ / dailyCloses.length : 0;

    return (
      <div
        ref={ref}
        dir={isAr ? 'rtl' : 'ltr'}
        className="bg-white text-slate-900 p-6 w-[794px] max-w-full mx-auto text-[11px] leading-snug space-y-4 font-sans"
      >
        <div className="border-b-2 border-[#0f294a] pb-3 flex items-start justify-between">
          <div>
            <div className="text-[13px] font-black text-[#0f294a]">
              {isAr ? 'المجد — مجمع نيو براتاما الفندقي' : 'ALMAGD — NEW VILLA PRATAMA'}
            </div>
            <div className="text-[13px] font-bold text-[#9a6b1f]">{title}</div>
            <div className="text-[10px] text-slate-500">{periodLabel}</div>
          </div>
          <div className="text-end text-[10px] text-slate-500">
            <div>
              {isAr ? 'عدد الأيام المغلقة:' : 'Hari ditutup:'}{' '}
              <strong className="text-[#0f294a] font-mono">{dailyCloses.length}</strong>
            </div>
            <div className="font-mono">{formatDateTimeNumeric(new Date().toISOString())}</div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2">
          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[9.5px] text-slate-500">{isAr ? 'متوسط الإشغال' : 'Rata-rata Okupansi'}</div>
            <div className="text-[15px] font-black text-[#0f294a] font-mono">{avgOcc.toFixed(1)}%</div>
          </div>
          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[9.5px] text-slate-500">{isAr ? 'إجمالي الإيراد المستحق' : 'Total Pendapatan'}</div>
            <div className="text-[13px] font-black text-[#0f294a] font-mono">{formatIDR(totals.accrued)}</div>
          </div>
          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[9.5px] text-slate-500">{isAr ? 'إجمالي المقبوضات' : 'Total Penerimaan'}</div>
            <div className="text-[13px] font-black text-emerald-700 font-mono">{formatIDR(totals.collected)}</div>
          </div>
          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[9.5px] text-slate-500">{isAr ? 'صافي فارق الصندوق' : 'Selisih Kas'}</div>
            <div className="text-[13px] font-black font-mono text-slate-900">{formatIDR(totals.variance)}</div>
          </div>
        </div>

        <table className="w-full border-collapse border border-slate-300 text-[9.5px]">
          <thead>
            <tr className="bg-[#0f294a] text-white">
              <th className="p-1.5 border border-slate-300 text-start">{isAr ? 'التاريخ' : 'Tanggal'}</th>
              <th className="p-1.5 border border-slate-300 text-start">{isAr ? 'الرمز' : 'Kode'}</th>
              <th className="p-1.5 border border-slate-300 text-end">{isAr ? 'الإشغال' : 'Okupansi'}</th>
              <th className="p-1.5 border border-slate-300 text-end">{isAr ? 'النقد المتوقع' : 'Kas Sistem'}</th>
              <th className="p-1.5 border border-slate-300 text-end">{isAr ? 'النقد المعدود' : 'Kas Fisik'}</th>
              <th className="p-1.5 border border-slate-300 text-end">{isAr ? 'الفارق' : 'Selisih'}</th>
              <th className="p-1.5 border border-slate-300 text-end">{isAr ? 'التحويل + التطبيقات' : 'Transfer + OTA'}</th>
              <th className="p-1.5 border border-slate-300 text-end">{isAr ? 'الإجمالي' : 'Total'}</th>
            </tr>
          </thead>
          <tbody>
            {dailyCloses.map((dc) => (
              <tr key={dc.id}>
                <td className="p-1 border border-slate-200 font-mono">{dc.business_date}</td>
                <td className="p-1 border border-slate-200 font-mono">
                  {dc.close_code}-v{dc.version}
                </td>
                <td className="p-1 border border-slate-200 text-end font-mono">
                  {Number(dc.occupancy_rate || 0).toFixed(1)}%
                </td>
                <td className="p-1 border border-slate-200 text-end font-mono">
                  {formatIDR(Number(dc.expected_cash || 0))}
                </td>
                <td className="p-1 border border-slate-200 text-end font-mono">
                  {formatIDR(Number(dc.counted_cash || 0))}
                </td>
                <td className="p-1 border border-slate-200 text-end font-mono">
                  {formatIDR(Number(dc.cash_variance || 0))}
                </td>
                <td className="p-1 border border-slate-200 text-end font-mono">
                  {formatIDR(Number(dc.expected_transfer || 0) + Number(dc.expected_app || 0))}
                </td>
                <td className="p-1 border border-slate-200 text-end font-mono font-bold">
                  {formatIDR(Number(dc.total_collected || 0))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
);
PeriodSummaryPdfDocument.displayName = 'PeriodSummaryPdfDocument';
