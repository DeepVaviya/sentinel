import { useState, type FormEvent } from 'react';
import { addressSchema, INDIAN_STATES, type Address, type AddressInput } from '@shopsphere/shared';
import { Button, Checkbox, Field, Input, Select } from './ui';

type Draft = Record<keyof Omit<AddressInput, 'isDefault'>, string> & { isDefault: boolean };

const EMPTY: Draft = {
  label: 'Home',
  fullName: '',
  phone: '',
  line1: '',
  line2: '',
  city: '',
  state: '',
  pincode: '',
  isDefault: false,
};

/** Address form validated with the same schema the order service uses. */
export function AddressForm({
  initial,
  submitting,
  serverErrors,
  submitLabel = 'Save address',
  onSubmit,
  onCancel,
}: {
  initial?: Address;
  submitting?: boolean;
  serverErrors?: Record<string, string>;
  submitLabel?: string;
  onSubmit: (input: AddressInput) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial ? { ...EMPTY, ...initial } : EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof Draft) => (e: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [k]: e.target.value }));
  const err = (k: string) => errors[k] ?? serverErrors?.[k];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = addressSchema.safeParse(draft);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[issue.path.join('.')] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    onSubmit(parsed.data);
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
      <Field label="Full name" error={err('fullName')}>
        {(p) => <Input {...p} autoComplete="name" value={draft.fullName} onChange={set('fullName')} />}
      </Field>
      <Field label="Mobile number" error={err('phone')} hint="10 digits, used only for this demo">
        {(p) => (
          <Input
            {...p}
            autoComplete="tel-national"
            inputMode="numeric"
            maxLength={10}
            value={draft.phone}
            onChange={set('phone')}
          />
        )}
      </Field>
      <Field label="House, building and street" error={err('line1')} className="sm:col-span-2">
        {(p) => <Input {...p} autoComplete="address-line1" value={draft.line1} onChange={set('line1')} />}
      </Field>
      <Field label="Area or landmark (optional)" error={err('line2')} className="sm:col-span-2">
        {(p) => <Input {...p} autoComplete="address-line2" value={draft.line2} onChange={set('line2')} />}
      </Field>
      <Field label="City" error={err('city')}>
        {(p) => <Input {...p} autoComplete="address-level2" value={draft.city} onChange={set('city')} />}
      </Field>
      <Field label="PIN code" error={err('pincode')}>
        {(p) => (
          <Input
            {...p}
            autoComplete="postal-code"
            inputMode="numeric"
            maxLength={6}
            value={draft.pincode}
            onChange={set('pincode')}
          />
        )}
      </Field>
      <Field label="State" error={err('state')}>
        {(p) => (
          <Select {...p} autoComplete="address-level1" value={draft.state} onChange={set('state')}>
            <option value="">Choose a state</option>
            {INDIAN_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Label" error={err('label')}>
        {(p) => (
          <Input
            {...p}
            placeholder="Home, Work…"
            maxLength={30}
            value={draft.label}
            onChange={set('label')}
          />
        )}
      </Field>
      <div className="sm:col-span-2">
        <Checkbox
          label="Use as my default address"
          checked={draft.isDefault}
          onChange={(v) => setDraft((d) => ({ ...d, isDefault: v }))}
        />
      </div>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" loading={submitting}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

export function AddressText({
  address,
  className,
}: {
  address: Omit<Address, 'id' | 'isDefault'>;
  className?: string;
}) {
  return (
    <address className={className ?? 'text-sm leading-relaxed text-ink-2 not-italic'}>
      <span className="font-medium text-ink">{address.fullName}</span>
      <br />
      {address.line1}
      {address.line2 ? `, ${address.line2}` : ''}
      <br />
      {address.city}, {address.state} {address.pincode}
      <br />
      <span className="text-muted">+91 {address.phone}</span>
    </address>
  );
}
