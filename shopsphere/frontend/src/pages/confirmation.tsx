import { useParams } from 'react-router';
import { motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Mail } from 'lucide-react';
import { PAYMENT_METHOD_LABELS } from '@shopsphere/shared';
import { formatINR } from '@/lib/format';
import { useOrder } from '@/hooks/orders';
import { AddressText } from '@/components/address-form';
import { OrderItems, RetryPayment } from '@/components/order-parts';
import { ButtonLink, Card, ErrorState, Skeleton } from '@/components/ui';

export default function ConfirmationPage() {
  const { id = '' } = useParams();
  const order = useOrder(id);

  if (order.isError) return <ErrorState error={order.error} onRetry={() => void order.refetch()} />;
  if (!order.data) return <Skeleton className="mx-auto h-96 max-w-2xl" />;
  const o = order.data;
  const failed = o.status === 'PAYMENT_FAILED';

  return (
    <div className="mx-auto max-w-2xl">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
        className="text-center"
      >
        <div
          className={`mx-auto mb-5 grid size-16 place-items-center rounded-full ${failed ? 'bg-bad-soft text-bad' : 'bg-good-soft text-good'}`}
        >
          {failed ? <AlertTriangle className="size-8" /> : <CheckCircle2 className="size-8" />}
        </div>
        <h1 className="font-display text-4xl text-ink sm:text-5xl">
          {failed ? 'Payment didn’t go through' : 'Thank you, order placed'}
        </h1>
        <p className="mt-3 text-muted">
          Order <span className="font-mono text-ink">{o.orderNumber}</span> ·{' '}
          {failed
            ? 'Your items are held for a short while. Retry below or cancel the order.'
            : `${PAYMENT_METHOD_LABELS[o.payment.method]} · ${formatINR(o.totals.total)}`}
        </p>
        {!failed ? (
          <p className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-subtle">
            <Mail className="size-4" /> A confirmation appears in your account inbox (simulated email).
          </p>
        ) : null}
      </motion.div>

      {failed ? (
        <Card className="mt-10 p-6">
          <h2 className="mb-1 font-semibold text-ink">Retry payment</h2>
          {o.payment.lastFailureReason ? (
            <p className="mb-5 text-sm text-bad">{o.payment.lastFailureReason}</p>
          ) : null}
          <RetryPayment order={o} />
        </Card>
      ) : null}

      <Card className="mt-8 p-6">
        <OrderItems order={o} />
        <div className="mt-4 grid gap-6 border-t border-line pt-5 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium tracking-wide text-subtle uppercase">Delivering to</p>
            <AddressText address={o.shippingAddress} />
          </div>
          <div className="tabular space-y-1.5 text-sm sm:text-right">
            <p className="text-muted">Subtotal {formatINR(o.totals.subtotal)}</p>
            <p className="text-muted">Shipping {o.totals.shipping ? formatINR(o.totals.shipping) : 'Free'}</p>
            <p className="text-base font-semibold text-ink">Total {formatINR(o.totals.total)}</p>
          </div>
        </div>
      </Card>

      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <ButtonLink to={`/orders/${o.id}`}>Track this order</ButtonLink>
        <ButtonLink to="/products" variant="secondary">
          Continue shopping
        </ButtonLink>
      </div>
    </div>
  );
}
