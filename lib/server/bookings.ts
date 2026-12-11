import type { Booking } from '../wanderlark/tools.ts';

// Demo store: lives in the server process, so bookings vanish on restart.
// The Google Sheet replaces this in the next step.
const g = globalThis as unknown as { __wanderlarkBookings?: Map<string, Booking> };
const store = (g.__wanderlarkBookings ??= new Map<string, Booking>());

export function saveBooking(b: Booking): Booking {
  const existing = store.get(b.ref);
  // Speko may retry a tool call; the same reference keeps the first hold.
  if (existing) return existing;
  store.set(b.ref, b);
  return b;
}

export function getBooking(ref: string): Booking | undefined {
  return store.get(ref);
}
