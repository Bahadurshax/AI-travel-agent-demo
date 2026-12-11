import type { Booking } from '../wanderlark/tools.ts';
import { appendBookingRow, markBookingPaidRow, sheetsConfigured } from './sheets.ts';

// Bookings are kept in server memory for the page, and copied to the Google Sheet when
// one is configured. The sheet is the record the team works from.
const g = globalThis as unknown as { __wanderlarkBookings?: Map<string, Booking> };
const store = (g.__wanderlarkBookings ??= new Map<string, Booking>());

async function toSheet(write: () => Promise<void>, what: string) {
  if (!sheetsConfigured()) return;
  try {
    await write();
  } catch (err) {
    // A sheet outage must not lose the hold Juno just told the customer about.
    console.error(`Bookings sheet: ${what} failed: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
}

/** Stores a new hold. Returns the stored booking and whether it is new. */
export function saveBooking(b: Booking): { booking: Booking; isNew: boolean } {
  const existing = store.get(b.ref);
  // Speko may retry a tool call; the same reference keeps the first hold.
  if (existing) return { booking: existing, isNew: false };
  store.set(b.ref, b);
  return { booking: b, isNew: true };
}

/** Copies a new hold to the sheet. Run it after the response: tool calls must answer within 4 s. */
export async function syncNewBookingToSheet(b: Booking) {
  await toSheet(() => appendBookingRow(b), 'append');
}

export function getBooking(ref: string): Booking | undefined {
  return store.get(ref);
}

export function setStripeSession(ref: string, stripeSessionId: string) {
  const b = store.get(ref);
  if (b) b.stripeSessionId = stripeSessionId;
}

/** Marks a booking paid. Returns the booking if it changed, so the caller can sync the sheet. */
export function markPaid(ref: string, stripeSessionId: string, paidAt: Date = new Date()): Booking | 'unknown' | 'already' {
  const b = store.get(ref);
  if (!b) return 'unknown';
  if (b.status === 'paid') return 'already';
  b.status = 'paid';
  b.paidAt = paidAt.toISOString();
  b.stripeSessionId = stripeSessionId;
  return b;
}

export async function syncPaidBookingToSheet(b: Booking) {
  await toSheet(() => markBookingPaidRow(b), 'mark paid');
}
