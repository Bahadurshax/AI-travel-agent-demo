import customersJson from '../../content/customers.json' with { type: 'json' };
import { catalog } from './catalog.ts';

export type Customer = {
  id: string;
  displayName: string;
  story: string;
  phoneE164: string | null;
  returningCustomer: boolean;
  variables: {
    customer_name: string;
    customer_context: string;
    opener_reason: string;
    first_message: string;
  };
};

export const customers = (customersJson as { customers: Customer[] }).customers;

export function findCustomer(id: string): Customer | undefined {
  return customers.find((c) => c.id === id);
}

// No 0/O or 1/I/L, so a reference spelled out loud cannot be misheard.
const REF_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const BOOKING_REF_PATTERN = /^WL-[A-HJ-KMNP-Z2-9]{6}$/;

export function newBookingRef(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const bytes = random(6);
  let ref = '';
  for (const b of bytes) ref += REF_ALPHABET[b % REF_ALPHABET.length];
  return `${catalog.agency.referencePrefix}${ref}`;
}

/** Values for the {{placeholders}} in the system prompt, for one conversation. */
export function sessionVariables(customer: Customer, bookingRef: string, today: Date = new Date()) {
  return {
    ...customer.variables,
    today: today.toISOString().slice(0, 10),
    booking_ref: bookingRef,
  };
}
