import { findTrip } from '../wanderlark/catalog.ts';
import type { Booking } from '../wanderlark/tools.ts';

// Demo store: lives in the server process, so bookings vanish on restart.
const g = globalThis as unknown as { __wanderlarkBookings?: Map<string, Booking> };
const store = (g.__wanderlarkBookings ??= new Map<string, Booking>());

const seated = (b: Booking) => b.input.adults + (b.input.children ?? 0);

/** A hold that still blocks seats: not yet expired. Expired holds release their seats. */
export function holdsSeats(b: Booking, now: number = Date.now()): boolean {
  return Date.parse(b.holdExpiresAt) > now;
}

/** Seats still free on a departure: the catalog count minus active holds. */
export function seatsAvailable(tripCode: string, date: string, now: number = Date.now()): number {
  const dep = findTrip(tripCode)?.departures.find((d) => d.date === date);
  if (!dep) return 0;
  let taken = 0;
  for (const b of store.values()) {
    if (b.tripCode === tripCode && b.departureDate === date && holdsSeats(b, now)) taken += seated(b);
  }
  return Math.max(0, dep.seatsLeft - taken);
}

/**
 * Stores a new hold if the seats are still free. Runs synchronously, so the check and the
 * reservation cannot interleave with another request. A repeat of the same reference returns
 * the first hold (Speko may retry a tool call).
 */
export function saveBooking(b: Booking, now: number = Date.now()):
  | { ok: true; booking: Booking }
  | { ok: false; error: string } {
  const existing = store.get(b.ref);
  if (existing) return { ok: true, booking: existing };
  const free = seatsAvailable(b.tripCode, b.departureDate, now);
  if (seated(b) > free) {
    return { ok: false, error: free === 0 ? `${b.departureDate} is now fully booked` : `Only ${free} seats left on ${b.departureDate}` };
  }
  store.set(b.ref, b);
  return { ok: true, booking: b };
}

export function getBooking(ref: string): Booking | undefined {
  return store.get(ref);
}
