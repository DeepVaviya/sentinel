import { expect, it } from 'vitest';
import { CheckCircle2, Clock, XCircle, AlertTriangle, RotateCcw } from 'lucide-react';
import { historyIcon, PAYMENT_STATUS_STYLE } from './status';
it('checks off prior steps and preserves pending, failed, cancelled and refunded statuses', () => {
  expect(historyIcon('PENDING', false)).toBe(CheckCircle2);
  expect(historyIcon('PAYMENT_PROCESSING', false)).toBe(CheckCircle2);
  expect(historyIcon('PAYMENT_PROCESSING', true)).toBe(Clock);
  expect(historyIcon('PAYMENT_FAILED', false)).toBe(AlertTriangle);
  expect(historyIcon('CANCELLED', true)).toBe(XCircle);
  expect(PAYMENT_STATUS_STYLE.refunded.icon).toBe(RotateCcw);
});
