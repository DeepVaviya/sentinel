import { formatINR, type NotificationTemplate } from '@shopsphere/shared';

type Vars = Record<string, string | number>;

const str = (v: string | number | undefined, fallback = '') => (v === undefined ? fallback : String(v));

/** Simulated email content. Nothing is sent: messages land in the in-app inbox and the logs. */
export function renderEmail(template: NotificationTemplate, vars: Vars): { subject: string; body: string } {
  const name = str(vars.customerName, 'there').split(' ')[0];
  const order = str(vars.orderNumber);
  const total = typeof vars.total === 'number' ? formatINR(vars.total) : str(vars.total);
  switch (template) {
    case 'order_confirmed':
      return {
        subject: `Order ${order} confirmed`,
        body: `Hi ${name}, thank you for shopping with ShopSphere. Your order ${order} (${str(vars.itemCount)} items, ${total}) is confirmed. Payment: ${str(vars.paymentLabel)}. We will let you know when it ships.`,
      };
    case 'payment_failed':
      return {
        subject: `Payment for order ${order} did not go through`,
        body: `Hi ${name}, the payment of ${total} for order ${order} failed: ${str(vars.reason, 'payment failed')}. Your items were released. You can retry the payment from your order page.`,
      };
    case 'order_shipped':
      return {
        subject: `Order ${order} has shipped`,
        body: `Hi ${name}, good news: order ${order} is on its way with our simulated courier.`,
      };
    case 'order_delivered':
      return {
        subject: `Order ${order} was delivered`,
        body: `Hi ${name}, order ${order} has been delivered. We hope you enjoy it.`,
      };
    case 'order_cancelled':
      return {
        subject: `Order ${order} was cancelled`,
        body: `Hi ${name}, order ${order} (${total}) was cancelled: ${str(vars.reason, 'cancelled')}. Any payment made has been refunded (simulated).`,
      };
  }
}
