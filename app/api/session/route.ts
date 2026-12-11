import { createBrowserSession, SpekoNotConfigured } from '@/lib/server/speko.ts';
import { findCustomer, newBookingRef, sessionVariables } from '@/lib/wanderlark/customers.ts';

// Starts a voice conversation with Juno for the chosen demo customer.
// The browser gets only the short-lived transport token, never the API key.
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const customer = findCustomer(typeof body.customerId === 'string' ? body.customerId : 'guest');
  if (!customer) return Response.json({ error: 'Unknown customer' }, { status: 400 });

  const bookingRef = newBookingRef();
  try {
    const session = await createBrowserSession({
      variables: sessionVariables(customer, bookingRef),
      metadata: { customerId: customer.id, bookingRef },
    });
    return Response.json({ ...session, bookingRef });
  } catch (err) {
    if (err instanceof SpekoNotConfigured) {
      return Response.json({ error: err.message, code: 'NOT_CONFIGURED' }, { status: 503 });
    }
    console.error(err instanceof Error ? err.message : 'Speko session failed');
    return Response.json({ error: 'Could not start the conversation. Try again in a moment.' }, { status: 502 });
  }
}
