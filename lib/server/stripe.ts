import Stripe from 'stripe';
import type { Booking } from '../wanderlark/tools.ts';

export class StripeNotConfigured extends Error {}

let client: Stripe | null = null;

/** Stripe client for test mode only: this demo refuses live keys so no real money can move. */
export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new StripeNotConfigured('Set STRIPE_SECRET_KEY (a test key, sk_test_...) in .env.local, then restart the dev server.');
  if (!key.startsWith('sk_test_') && !key.startsWith('rk_test_')) {
    throw new StripeNotConfigured('This demo only runs with a Stripe test key (sk_test_...).');
  }
  return (client ??= new Stripe(key));
}

export function holdIsOpen(b: Booking, now: Date = new Date()): boolean {
  return b.status === 'held' && Date.parse(b.holdExpiresAt) > now.getTime();
}

/** Stripe Checkout sessions last at least 30 minutes; a little margin on top. */
export const MIN_CHECKOUT_SECONDS = 31 * 60;

/**
 * True if a Checkout page opened now would close before the hold ends. Checkout is only offered
 * then, so a payment can never land after the seats were released to someone else.
 */
export function holdCoversCheckout(b: Booking, now: Date = new Date()): boolean {
  return holdIsOpen(b, now) && Date.parse(b.holdExpiresAt) - now.getTime() >= MIN_CHECKOUT_SECONDS * 1000;
}

/** Creates a hosted Checkout page for the booking deposit. Check holdCoversCheckout first. */
export async function createDepositCheckout(b: Booking, origin: string, now: Date = new Date()) {
  // Stripe allows 30 minutes to 24 hours; never past the hold.
  const nowS = Math.floor(now.getTime() / 1000);
  const holdEndS = Math.floor(Date.parse(b.holdExpiresAt) / 1000);
  const expiresAt = Math.min(nowS + 23 * 3600, holdEndS);
  if (expiresAt < nowS + MIN_CHECKOUT_SECONDS) throw new Error('The hold ends too soon for a payment page.');

  return stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: Math.round(b.depositUsd * 100),
          product_data: {
            name: `Deposit: ${b.tripName}`,
            description: `Booking ${b.ref}, departing ${b.departureDate}. Balance of $${(b.totalUsd - b.depositUsd).toLocaleString('en-US')} due later.`,
          },
        },
      },
    ],
    customer_email: b.lead.email,
    client_reference_id: b.ref,
    metadata: { bookingRef: b.ref },
    expires_at: expiresAt,
    success_url: `${origin}/booking/${b.ref}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/booking/${b.ref}`,
  });
}

/**
 * Closes the booking's earlier Checkout page, if any, so only one can take the deposit.
 * Returns the old session if it turns out to have paid already, else null.
 */
export async function closeEarlierCheckout(b: Booking): Promise<Stripe.Checkout.Session | null> {
  if (!b.stripeSessionId) return null;
  const old = await stripe().checkout.sessions.retrieve(b.stripeSessionId);
  if (sessionPaysBooking(old, b)) return old;
  if (old.status === 'open') {
    try {
      await stripe().checkout.sessions.expire(old.id);
    } catch (err) {
      // It may have completed in the meantime: look again before giving up.
      const now = await stripe().checkout.sessions.retrieve(old.id);
      if (sessionPaysBooking(now, b)) return now;
      if (now.status === 'open') throw err;
    }
  }
  return null;
}

/** True if this Checkout Session paid the deposit for this booking. */
export function sessionPaysBooking(s: Stripe.Checkout.Session, b: Booking): boolean {
  return (
    s.payment_status === 'paid' &&
    s.metadata?.bookingRef === b.ref &&
    s.amount_total === Math.round(b.depositUsd * 100) &&
    s.currency === 'usd'
  );
}
