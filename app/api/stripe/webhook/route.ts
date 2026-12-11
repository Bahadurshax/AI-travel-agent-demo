import { after } from 'next/server';
import type Stripe from 'stripe';
import { getBooking, markPaid, syncPaidBookingToSheet } from '@/lib/server/bookings.ts';
import { sessionPaysBooking, stripe, StripeNotConfigured } from '@/lib/server/stripe.ts';

// Stripe webhook: marks a booking paid when its deposit Checkout completes.
// Locally: stripe listen --forward-to localhost:3000/api/stripe/webhook
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: 'STRIPE_WEBHOOK_SECRET is not set' }, { status: 503 });

  const raw = await request.text();
  let event: Stripe.Event;
  try {
    event = await stripe().webhooks.constructEventAsync(raw, request.headers.get('stripe-signature') ?? '', secret);
  } catch (err) {
    if (err instanceof StripeNotConfigured) return Response.json({ error: err.message }, { status: 503 });
    return Response.json({ error: 'Invalid signature' }, { status: 400 });
  }

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const s = event.data.object;
    const ref = s.metadata?.bookingRef ?? '';
    const b = getBooking(ref);
    if (b && sessionPaysBooking(s, b)) {
      const changed = markPaid(ref, s.id);
      if (typeof changed === 'object') after(() => syncPaidBookingToSheet(changed));
    }
  }
  // Acknowledge everything else so Stripe does not retry it.
  return Response.json({ received: true });
}
