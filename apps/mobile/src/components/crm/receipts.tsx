/**
 * Payment method chips and the "issue a receipt?" step after a payment is recorded.
 * The receipt itself is made in /vendor/document/new (prefilled from the lead and payment).
 */
import { router, type Href } from 'expo-router';

import { PAYMENT_METHODS, type PaymentMethod } from '@soon/shared';

import { confirm } from '@/lib/confirm';

import { Chip, ChipGroup } from '../ui';

/** Most used first (Israeli small businesses). */
const ORDER: PaymentMethod[] = ['bit', 'paybox', 'cash', 'transfer', 'credit', 'check'];
const METHODS = ORDER.map((key) => PAYMENT_METHODS.find((m) => m.key === key)!).filter(Boolean);

export function paymentMethodLabel(key: string | null | undefined): string | null {
  return PAYMENT_METHODS.find((m) => m.key === key)?.label ?? null;
}

/** One-tap method choice; tapping the chosen one again clears it. */
export function PaymentMethodChips({ value, onChange }: { value: PaymentMethod | null; onChange: (m: PaymentMethod | null) => void }) {
  return (
    <ChipGroup>
      {METHODS.map((m) => (
        <Chip key={m.key} label={m.label} selected={value === m.key} onPress={() => onChange(value === m.key ? null : m.key)} />
      ))}
    </ChipGroup>
  );
}

/** The new-receipt screen, prefilled from a client and / or one of their payments. */
export function newReceiptHref(p: { leadId?: string | null; paymentId?: string | null } = {}): Href {
  const params: Record<string, string> = { kind: 'receipt' };
  if (p.leadId) params.leadId = p.leadId;
  if (p.paymentId) params.paymentId = p.paymentId;
  return { pathname: '/vendor/document/new', params } as unknown as Href;
}

/** After a payment is marked paid: offer to issue its receipt now. True when the vendor went to issue it. */
export async function offerReceipt(leadId: string, paymentId: string): Promise<boolean> {
  const ok = await confirm('להוציא קבלה על התשלום?', 'כל הפרטים של הלקוח והתשלום כבר ימולאו בשבילכם.', 'כן, להוציא קבלה', {
    cancelLabel: 'לא עכשיו',
  });
  if (ok) router.push(newReceiptHref({ leadId, paymentId }));
  return ok;
}
