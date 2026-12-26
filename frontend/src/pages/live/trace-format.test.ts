import { expect, it } from 'vitest';
import type { ObservedTrace, ObservedSpan } from '@sentinel/shared';
import { checkoutWindow, sortedFindings, validSelection } from './trace-format';

it('keeps a selected incoming or outgoing connection only while present in the sample', () => {
  const edge = { from: 'order', to: 'MongoDB', calls: 1, errors: 0, mean: 3, last: 1 };
  expect(validSelection([edge], 'MongoDB')).toBe('MongoDB');
  expect(validSelection([edge], 'order')).toBe('order');
  const stale = validSelection([{ ...edge, to: 'payment' }], 'MongoDB');
  expect(stale).toBe('');
  expect(validSelection([edge], stale)).toBe('');
  expect(validSelection([], 'order')).toBe('');
});
it('focuses the checkout request without losing its parent or changing delayed job history', () => {
  const span = (id: string, parent: string, start: number, ms: number, name: string): ObservedSpan => ({
    id,
    parent,
    start,
    ms,
    name,
    attributes: {},
    service: 'shopsphere-order-service',
    failed: false,
  });
  const spans = [
    span('a', '', 100, 500, 'POST /api/orders/*'),
    span('b', 'a', 110, 400, 'POST /orders/checkout'),
    span('c', 'b', 120, 4, 'findOne'),
    { ...span('d', 'b', 420100, 5, 'deliver'), failed: true },
  ];
  const trace: ObservedTrace = {
    id: 't',
    start: 100,
    ms: 420005,
    spans,
    errors: 1,
    name: 'order',
    service: 'gateway',
  };
  const focus = checkoutWindow(trace);
  expect(focus).toMatchObject({ start: 100, ms: 500, errors: 0, spans: spans.slice(0, 3) });
  expect(trace.spans).toHaveLength(4);
  expect(trace.errors).toBe(1);
  expect(checkoutWindow({ ...trace, spans: [spans[0]!, spans[3]!] })).toBeNull();
});
it('orders durations independently of counts and preserves input order', () => {
  const row = { service: 'z', severity: 'warning', value: '1200', baseline: '', action: '', observation: '' };
  const rows = [
    row,
    { ...row, service: 'b', severity: 'high', value: '120 ms' },
    { ...row, service: 'a', value: '500 ms' },
  ];
  expect(sortedFindings(rows, 'severity')[0]?.service).toBe('b');
  expect(sortedFindings(rows, 'duration').map((r) => r.value)).toEqual(['500 ms', '120 ms', '1200']);
  expect(sortedFindings(rows, 'service')[0]?.service).toBe('a');
  expect(rows[0]).toBe(row);
});
