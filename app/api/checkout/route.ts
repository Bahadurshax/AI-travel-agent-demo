import { after } from 'next/server';
import { getBooking, markPaid, setStripeSession, syncPaidBookingToSheet } from '@/lib/server/bookings.ts';
import { closeEarlierCheckout, createDepositCheckout, holdCoversCheckout, holdIsOpen, StripeNotConfigured } from '@/lib/server/stripe.ts';
import { BOOKING_REF_PATTERN } from '@/lib/wanderlark/customers.ts';

// Starts Stripe Checkout (test mode) for a held booking's deposit. The amount comes
// from the stored booking, never from the browser.
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const ref = body && typeof body === 'object' && 'ref' in body && typeof body.ref === 'string' ? body.ref : '';
  if (!BOOKING_REF_PATTERN.test(ref)) return Response.json({ error: 'Bad reference' }, { status: 400 });

  const b = getBooking(ref);
  if (!b) return Response.json({ error: 'We could not find that booking.' }, { status: 404 });
  if (b.status === 'paid') return Response.json({ error: 'This deposit is already paid.' }, { status: 409 });
  if (!holdIsOpen(b)) return Response.json({ error: 'This hold has expired. Talk to Juno to book again.' }, { status: 410 });
  if (!holdCoversCheckout(b)) {
    return Response.json({ error: 'This hold ends in under 30 minutes, too soon to pay online. Talk to Juno to book again.' }, { status: 410 });
  }

  const origin = process.env.PUBLIC_BASE_URL?.replace(/\/$/, '') || new URL(request.url).origin;
  try {
    // One open payment page per booking: close the earlier one first. If it already paid
    // (its webhook may not have arrived yet), record that instead of charging twice.
    const paid = await closeEarlierCheckout(b);
    if (paid) {
      const changed = markPaid(b.ref, paid.id);
      if (typeof changed === 'object') after(() => syncPaidBookingToSheet(changed));
      return Response.json({ error: 'This deposit is already paid.' }, { status: 409 });
    }
    const session = await createDepositCheckout(b, origin);
    setStripeSession(b.ref, session.id);
    return Response.json({ url: session.url });
  } catch (err) {
    if (err instanceof StripeNotConfigured) return Response.json({ error: err.message, code: 'NOT_CONFIGURED' }, { status: 503 });
    console.error(`Stripe checkout failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    return Response.json({ error: 'Could not open the payment page. Try again in a moment.' }, { status: 502 });
  }
}
