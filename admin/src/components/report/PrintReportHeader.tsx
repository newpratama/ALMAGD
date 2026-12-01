import React from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import { formatDateHuman, todayISO } from '../../lib/dates';

export interface PrintReportMetaItem {
  label: string;
  value: React.ReactNode;
}

export interface PrintReportHeaderProps {
  title: string;
  subtitle?: string;
  meta?: PrintReportMetaItem[];
}

export const PrintReportHeader: React.FC<PrintReportHeaderProps> = ({
  title,
  subtitle,
  meta = [],
}) => {
  const { lang } = useI18n();
  const isAr = lang === 'ar';
  const printedDate = formatDateHuman(todayISO(), lang);

  return (
    <div className="print-only mb-4 border-b-2 border-navy pb-3 text-start print-avoid-break">
      <div className="print-row">
        <div className="flex items-center gap-2.5">
          <img
            src={`${import.meta.env.BASE_URL}logo-almagd.png`}
            alt="ALMAGD"
            className="h-8 w-auto object-contain shrink-0"
          />
          <span className="h-7 w-px bg-slate-300 shrink-0" aria-hidden="true" />
          <div>
            <div className="text-[11px] font-black text-navy tracking-wide leading-tight">
              {isAr ? (
                <>
                  المجد — نيو فيلا <span className="text-gold">براتاما</span>
                </>
              ) : (
                <>
                  ALMAGD — NEW VILLA <span className="text-gold">PRATAMA</span>
                </>
              )}
            </div>
            <h1 className="text-sm font-black text-ink leading-tight mt-0.5">{title}</h1>
            {subtitle && (
              <p className="text-[10px] text-muted mt-0.5 leading-tight">{subtitle}</p>
            )}
          </div>
        </div>

        <div className="text-end text-[10px] text-muted space-y-0.5 shrink-0">
          {meta.map((item, idx) => (
            <div key={idx}>
              <span>{item.label}: </span>
              <span className="font-bold text-navy font-mono">{item.value}</span>
            </div>
          ))}
          <div>
            <span>{isAr ? 'تاريخ الطباعة' : 'Tanggal Cetak'}: </span>
            <span className="font-semibold text-ink">{printedDate}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
