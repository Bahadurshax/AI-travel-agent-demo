import { findTrip } from '../wanderlark/catalog.ts';
import type { Booking } from '../wanderlark/tools.ts';
import { appendBookingRow, markBookingPaidRow, sheetsConfigured } from './sheets.ts';

// Bookings are kept in server memory for the page, and copied to the Google Sheet when
// one is configured. The sheet is the record the team works from.
const g = globalThis as unknown as { __wanderlarkBookings?: Map<string, Booking> };
const store = (g.__wanderlarkBookings ??= new Map<string, Booking>());

const seated = (b: Booking) => b.input.adults + (b.input.children ?? 0);

/** Paid bookings keep their seats; a hold keeps them until it expires. */
export function holdsSeats(b: Booking, now: number = Date.now()): boolean {
  return b.status === 'paid' || Date.parse(b.holdExpiresAt) > now;
}

/** Seats still free on a departure: the catalog count minus paid bookings and active holds. */
export function seatsAvailable(tripCode: string, date: string, now: number = Date.now()): number {
  const dep = findTrip(tripCode)?.departures.find((d) => d.date === date);
  if (!dep) return 0;
  let taken = 0;
  for (const b of store.values()) {
    if (b.tripCode === tripCode && b.departureDate === date && holdsSeats(b, now)) taken += seated(b);
  }
  return Math.max(0, dep.seatsLeft - taken);
}

async function toSheet(write: () => Promise<void>, what: string) {
  if (!sheetsConfigured()) return;
  try {
    await write();
  } catch (err) {
    // A sheet outage must not lose the hold Juno just told the customer about.
    console.error(`Bookings sheet: ${what} failed: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
}

/**
 * Stores a new hold if the seats are still free. Runs synchronously, so the check and the
 * reservation cannot interleave with another request. A repeat of the same reference returns
 * the first hold (Speko may retry a tool call).
 */
export function saveBooking(b: Booking, now: number = Date.now()):
  | { ok: true; booking: Booking; isNew: boolean }
  | { ok: false; error: string } {
  const existing = store.get(b.ref);
  if (existing) return { ok: true, booking: existing, isNew: false };
  const free = seatsAvailable(b.tripCode, b.departureDate, now);
  if (seated(b) > free) {
    return { ok: false, error: free === 0 ? `${b.departureDate} is now fully booked` : `Only ${free} seats left on ${b.departureDate}` };
  }
  store.set(b.ref, b);
  return { ok: true, booking: b, isNew: true };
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
