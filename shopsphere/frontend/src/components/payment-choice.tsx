import { Banknote, CreditCard, FlaskConical, Smartphone, type LucideIcon } from 'lucide-react';
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  SIMULATED_OUTCOMES,
  type PaymentMethod,
  type SimulatedOutcome,
} from '@shopsphere/shared';
import { cn } from '@/lib/cn';

const METHOD_ICON: Record<PaymentMethod, LucideIcon> = { upi: Smartphone, card: CreditCard, cod: Banknote };
const METHOD_TEXT: Record<PaymentMethod, string> = {
  upi: 'Simulated UPI approval. No UPI ID or PIN is asked for.',
  card: 'Simulated card authorisation. No card number is asked for.',
  cod: 'Pay when the order is delivered (marked collected automatically).',
};
const OUTCOME_TEXT: Record<SimulatedOutcome, { label: string; text: string }> = {
  success: { label: 'Approve', text: 'The simulated gateway approves the payment.' },
  decline: { label: 'Decline', text: 'The simulated gateway declines; the order is held for a retry.' },
  timeout: { label: 'Time out', text: 'The simulated gateway does not answer in time.' },
};

export interface PaymentChoiceValue {
  paymentMethod: PaymentMethod;
  simulatedOutcome: SimulatedOutcome;
}

/**
 * Picks a payment method and the outcome the simulated gateway should return.
 * There are deliberately no card, UPI or bank fields: nothing real is ever collected.
 */
export function PaymentChoice({
  value,
  onChange,
}: {
  value: PaymentChoiceValue;
  onChange: (v: PaymentChoiceValue) => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-2xl border border-warn/20 bg-warn-soft px-4 py-3 text-[13px] text-warn">
        <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          <span className="font-semibold">Simulated payments.</span> This is a demo store: no money moves, and
          no card numbers, UPI IDs or PINs are collected. Choose the result you want the test gateway to
          return.
        </p>
      </div>

      <fieldset>
        <legend className="mb-3 text-sm font-medium text-ink">Payment method</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {PAYMENT_METHODS.map((m) => {
            const Icon = METHOD_ICON[m];
            const on = value.paymentMethod === m;
            return (
              <label
                key={m}
                className={cn(
                  'flex cursor-pointer flex-col gap-2 rounded-2xl border bg-surface p-4 transition',
                  on ? 'border-ink ring-4 ring-ink/5' : 'border-line-strong hover:border-ink/40',
                )}
              >
                <input
                  type="radio"
                  name="payment-method"
                  value={m}
                  checked={on}
                  onChange={() => onChange({ ...value, paymentMethod: m })}
                  className="sr-only"
                />
                <span className="flex items-center gap-2 text-sm font-medium text-ink">
                  <Icon className="size-4" aria-hidden /> {PAYMENT_METHOD_LABELS[m]}
                </span>
                <span className="text-xs text-muted">{METHOD_TEXT[m]}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {value.paymentMethod !== 'cod' ? (
        <fieldset>
          <legend className="mb-3 text-sm font-medium text-ink">Simulated gateway result</legend>
          <div className="inline-flex flex-wrap rounded-xl border border-line-strong bg-sand/60 p-1">
            {SIMULATED_OUTCOMES.map((o) => (
              <label
                key={o}
                className={cn(
                  'cursor-pointer rounded-lg px-4 py-1.5 text-sm transition',
                  value.simulatedOutcome === o
                    ? 'bg-surface font-medium text-ink shadow-sm'
                    : 'text-muted hover:text-ink',
                )}
              >
                <input
                  type="radio"
                  name="payment-outcome"
                  value={o}
                  checked={value.simulatedOutcome === o}
                  onChange={() => onChange({ ...value, simulatedOutcome: o })}
                  className="sr-only"
                />
                {OUTCOME_TEXT[o].label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">{OUTCOME_TEXT[value.simulatedOutcome].text}</p>
        </fieldset>
      ) : null}
    </div>
  );
}
