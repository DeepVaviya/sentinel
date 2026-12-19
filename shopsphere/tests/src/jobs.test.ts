import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QUEUES } from '@shopsphere/shared';
import { enqueue } from '@shopsphere/shared/server';
import { memoryLogger, newAdmin, newShopper, seedCatalog, startStack, waitFor, type Stack, type TestProduct } from './harness.js';

let stack: Stack;
let p: TestProduct[];
const workerLogs = memoryLogger('shopsphere-workers');

beforeAll(async () => {
  stack = await startStack({
    env: { FULFILMENT_SHIP_DELAY_MS: '200', FULFILMENT_DELIVER_DELAY_MS: '200', QUEUE_DEPTH_SAMPLE_MS: '0' },
    loggers: { workers: workerLogs.logger },
  });
  p = await seedCatalog(stack, [{ name: 'Job Test Lamp', price: 1899, stock: 30 }]);
});
afterAll(async () => stack?.close());

async function placeOrder(method = 'cod', outcome = 'success') {
  const s = await newShopper(stack);
  const addressId = await s.addAddress();
  await s.post('/api/cart/items', { productId: p[0]!.id, quantity: 1 });
  const r = await s.checkout(addressId, method, outcome);
  return { s, order: r.body.order };
}

describe('background jobs', () => {
  it('confirms, ships and delivers an order, collecting COD and emailing once per step', async () => {
    const { s, order } = await placeOrder('cod');
    expect(order.status).toBe('CONFIRMED');

    // DELIVERED is saved before the same job collects COD and updates the order.
    const queue = stack.services.order.queues[QUEUES.orderStatus];
    await waitFor(async () => (await queue.getJobState(`deliver-${order.id}`)) === 'completed');
    const { body: delivered } = await s.get(`/api/orders/${order.id}`).expect(200);
    expect(delivered.status).toBe('DELIVERED');
    expect(delivered.payment.status).toBe('cod_collected');
    const payments = await s.get(`/api/payments/order/${order.id}`).expect(200);
    expect(payments.body.items).toMatchObject([{ method: 'cod', status: 'cod_collected' }]);
    expect(delivered.statusHistory.map((h: { status: string }) => h.status)).toEqual(['PENDING', 'PAYMENT_PROCESSING', 'CONFIRMED', 'SHIPPED', 'DELIVERED']);

    const inbox = await waitFor(async () => {
      const r = (await s.get('/api/notifications')).body;
      return r.items.length >= 3 ? r : null;
    });
    expect(inbox.items.map((n: { template: string }) => n.template).sort()).toEqual(['order_confirmed', 'order_delivered', 'order_shipped']);
    expect(inbox.unread).toBe(3);
    expect(inbox.items.every((n: { channel: string }) => n.channel === 'simulated-email')).toBe(true);

    const stored = await stack.services.order.models.Order.findById(order.id).lean();
    expect(stored!.followUps!.confirmationSentAt).toBeTruthy();
    expect((await s.post('/api/notifications/read-all')).body.updated).toBe(3);
  });

  it('emails a payment failure', async () => {
    const { s, order } = await placeOrder('upi', 'decline');
    expect(order.status).toBe('PAYMENT_FAILED');
    const inbox = await waitFor(async () => {
      const r = (await s.get('/api/notifications')).body;
      return r.items.length ? r : null;
    });
    expect(inbox.items[0]).toMatchObject({ template: 'payment_failed', orderId: order.id });
  });

  it('does not ship a cancelled order', async () => {
    const { s, order } = await placeOrder('upi');
    await s.post(`/api/orders/${order.id}/cancel`);
    await new Promise((r) => setTimeout(r, 800));
    expect((await s.get(`/api/orders/${order.id}`)).body.status).toBe('CANCELLED');
  });

  it('delivers each email once even if the job runs twice', async () => {
    const { s, order } = await placeOrder('upi');
    await waitFor(async () => ((await s.get('/api/notifications')).body.items.length ? true : null));
    const job = {
      dedupeKey: `order_confirmed-${order.id}-once`,
      userId: s.user!.id,
      to: s.user!.email,
      template: 'order_confirmed' as const,
      orderId: order.id,
      vars: { orderNumber: order.orderNumber },
    };
    await enqueue(stack.services.order.queues, QUEUES.notifications, 'duplicate-email-a', job);
    await enqueue(stack.services.order.queues, QUEUES.notifications, 'duplicate-email-b', job);
    await waitFor(() => Promise.resolve(workerLogs.lines.filter((l) => l.event === 'email_duplicate_suppressed').length >= 2));
    const confirmations = (await s.get('/api/notifications')).body.items.filter((n: { template: string }) => n.template === 'order_confirmed');
    expect(confirmations).toHaveLength(1);
  });

  it('retries failing jobs with backoff and tracks permanent failures', async () => {
    const q = stack.services.order.queues[QUEUES.orderStatus];
    await q.add(QUEUES.orderStatus, { orderId: 'a'.repeat(24), to: 'SHIPPED' }, { jobId: 'missing-order-job', attempts: 2, backoff: { type: 'fixed', delay: 50 } });
    const admin = await newAdmin(stack);
    const overview = await waitFor(async () => {
      const r = (await admin.get('/api/admin/queues')).body.items;
      const status = r.find((x: { queue: string }) => x.queue === QUEUES.orderStatus);
      return status.failed.some((f: { id: string }) => f.id === 'missing-order-job') ? r : null;
    });
    const failed = overview.find((x: { queue: string }) => x.queue === QUEUES.orderStatus).failed.find((f: { id: string }) => f.id === 'missing-order-job');
    expect(failed).toMatchObject({ attemptsMade: 2, maxAttempts: 2 });
    expect(failed.failedReason).toMatch(/Order not found/);
    const attemptLogs = workerLogs.lines.filter((l) => l.jobId === 'missing-order-job');
    expect(attemptLogs.map((l) => l.event)).toEqual(['job_attempt_failed', 'job_failed']);
    expect(attemptLogs[1]).toMatchObject({ errorClass: 'not_found', queue: QUEUES.orderStatus });

    const retry = await admin.post(`/api/admin/queues/${QUEUES.orderStatus}/jobs/missing-order-job/retry`);
    expect(retry.body.retried).toBe(true);
  });

  it('reports queue depth and job durations', async () => {
    const admin = await newAdmin(stack);
    const r = (await admin.get('/api/admin/queues')).body.items;
    expect(r.map((x: { queue: string }) => x.queue).sort()).toEqual(Object.values(QUEUES).sort());
    const notif = r.find((x: { queue: string }) => x.queue === QUEUES.notifications);
    expect(notif.counts.completed).toBeGreaterThan(0);

    await stack.services.workers.sampleDepth();
    const m = (await request(`http://127.0.0.1:${stack.ports.workers}`).get('/metrics')).body;
    expect(m.gauges.some((g: { name: string }) => g.name === 'queue_depth')).toBe(true);
    const durations = m.durations.filter((d: { name: string }) => d.name === 'job_duration_ms');
    expect(durations.length).toBeGreaterThan(0);
    const completed = workerLogs.lines.find((l) => l.event === 'job_completed');
    expect(completed).toMatchObject({ queue: expect.any(String), durationMs: expect.any(Number) });
    expect(typeof completed!.correlationId).toBe('string');
  });

  it('carries the checkout correlation id into the jobs it triggers', async () => {
    const s = await newShopper(stack);
    const addressId = await s.addAddress();
    await s.post('/api/cart/items', { productId: p[0]!.id, quantity: 1 });
    const { body: cart } = await s.get('/api/cart').expect(200);
    expect(cart.quote).toEqual(expect.any(String));
    const corr = 'checkout-corr-abcdef123456';
    const r = await s.agent
      .post('/api/orders/checkout')
      .set('x-csrf-token', s.csrf)
      .set('idempotency-key', 'corr-test-key-1234567890')
      .set('x-correlation-id', corr)
      .send({ quote: cart.quote, addressId, paymentMethod: 'upi', simulatedOutcome: 'success' });
    expect(r.status).toBe(201);
    await waitFor(() => Promise.resolve(workerLogs.lines.some((l) => l.event === 'job_completed' && l.correlationId === corr && l.queue === QUEUES.orderConfirmation)));
  });

  it('runs reconciliation on demand', async () => {
    const admin = await newAdmin(stack);
    const r = await admin.post('/api/admin/queues/reconcile');
    expect(r.status).toBe(202);
    await waitFor(() => Promise.resolve(workerLogs.lines.some((l) => l.event === 'reconciliation_completed')));
  });
});
