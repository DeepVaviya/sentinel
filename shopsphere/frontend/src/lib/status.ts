import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock,
  PackageCheck,
  RotateCcw,
  Truck,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { OrderStatus, PaymentStatus } from '@shopsphere/shared';

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'accent';

/** Status colours always come with an icon and a text label, never colour alone. */
export const ORDER_STATUS_STYLE: Record<OrderStatus, { tone: Tone; icon: LucideIcon }> = {
  PENDING: { tone: 'neutral', icon: CircleDashed },
  PAYMENT_PROCESSING: { tone: 'info', icon: Clock },
  CONFIRMED: { tone: 'accent', icon: CheckCircle2 },
  SHIPPED: { tone: 'info', icon: Truck },
  DELIVERED: { tone: 'good', icon: PackageCheck },
  CANCELLED: { tone: 'neutral', icon: XCircle },
  PAYMENT_FAILED: { tone: 'bad', icon: AlertTriangle },
};

export const PAYMENT_STATUS_STYLE: Record<PaymentStatus, { tone: Tone; icon: LucideIcon }> = {
  processing: { tone: 'info', icon: Clock },
  captured: { tone: 'good', icon: CheckCircle2 },
  failed: { tone: 'bad', icon: XCircle },
  timeout: { tone: 'warn', icon: AlertTriangle },
  cod_pending: { tone: 'neutral', icon: Clock },
  cod_collected: { tone: 'good', icon: CheckCircle2 },
  refunded: { tone: 'info', icon: RotateCcw },
  voided: { tone: 'neutral', icon: XCircle },
};

export function historyIcon(status: OrderStatus, current: boolean) {
  if (status === 'CANCELLED' || status === 'PAYMENT_FAILED') return ORDER_STATUS_STYLE[status].icon;
  return !current || status === 'CONFIRMED' || status === 'DELIVERED'
    ? CheckCircle2
    : ORDER_STATUS_STYLE[status].icon;
}
