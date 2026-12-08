import React from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import { Badge } from '../ui/Badge';
import { isOtaSource, resolveCancelledFinancialState } from '../../lib/bookingHelpers';

export interface PaymentStatusBadgeProps {
  status: string | null | undefined;
  sourceCode?: string | null | undefined;
  bookingStatus?: string | null | undefined;
  totalAmount?: number | null | undefined;
  paidAmount?: number | null | undefined;
}

export const PaymentStatusBadge: React.FC<PaymentStatusBadgeProps> = ({
  status,
  sourceCode,
  bookingStatus,
  totalAmount,
  paidAmount,
}) => {
  const { t } = useI18n();

  const effectiveStatus =
    bookingStatus === 'cancelled' || bookingStatus === 'no_show'
      ? resolveCancelledFinancialState({
          status: bookingStatus,
          total_amount: totalAmount,
          paid: paidAmount,
          payment_status: status,
        }).effectivePaymentStatus
      : status;

  const isOta = isOtaSource(sourceCode);

  // If from OTA and status is unpaid (for active bookings), the guest prepaid via app
  if (
    isOta &&
    bookingStatus !== 'cancelled' &&
    bookingStatus !== 'no_show' &&
    (effectiveStatus === 'unpaid' || !effectiveStatus)
  ) {
    return (
      <Badge variant="navy" className="text-[10px] whitespace-nowrap">
        📱 {t('paymentStatus.otaPrepaid')}
      </Badge>
    );
  }

  const variant = (() => {
    switch (effectiveStatus) {
      case 'paid':
        return 'success';
      case 'partial':
        return 'warning';
      case 'unpaid':
        return 'danger';
      case 'refund_due':
        return 'gold';
      case 'non_refundable':
        return 'gold';
      default:
        return 'default';
    }
  })();

  const labelKey = effectiveStatus ? `paymentStatus.${effectiveStatus}` : 'paymentStatus.unpaid';
  return (
    <Badge variant={variant}>
      {effectiveStatus === 'non_refundable' ? `🔒 ${t(labelKey)}` : t(labelKey)}
    </Badge>
  );
};
