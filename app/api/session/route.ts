import { clientKey, sessionRateLimit } from '@/lib/server/rate-limit.ts';
import { rememberSession } from '@/lib/server/sessions.ts';
import { createBrowserSession, SpekoNotConfigured } from '@/lib/server/speko.ts';
import { findCustomer, newBookingRef, sessionVariables } from '@/lib/wanderlark/customers.ts';

/** An empty body means guest; anything else must be { customerId?: string }. */
async function readBody(request: Request): Promise<{ customerId?: string } | null> {
  const raw = await request.text();
  if (!raw.trim()) return {};
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const { customerId } = body as Record<string, unknown>;
  if (customerId !== undefined && typeof customerId !== 'string') return null;
  return { customerId };
}

// Starts a voice conversation with Juno for the chosen demo customer.
// The browser gets only the short-lived transport token, never the API key.
export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body) return Response.json({ error: 'Body must be a JSON object with an optional string customerId' }, { status: 400 });
  const customer = findCustomer(body.customerId ?? 'guest');
  if (!customer) return Response.json({ error: 'Unknown customer' }, { status: 400 });

  const wait = sessionRateLimit(clientKey(request.headers));
  if (wait !== null) {
    return Response.json(
      { error: 'Too many conversations started. Try again in a few minutes.' },
      { status: 429, headers: { 'Retry-After': String(wait) } },
    );
  }

  const bookingRef = newBookingRef();
  try {
    const session = await createBrowserSession({
      variables: sessionVariables(customer, bookingRef),
      metadata: { customerId: customer.id, bookingRef },
    });
    rememberSession(session.sessionId, bookingRef, customer.id);
    return Response.json({ ...session, bookingRef });
  } catch (err) {
    if (err instanceof SpekoNotConfigured) {
      return Response.json({ error: err.message, code: 'NOT_CONFIGURED' }, { status: 503 });
    }
    console.error(err instanceof Error ? err.message : 'Speko session failed');
    return Response.json({ error: 'Could not start the conversation. Try again in a moment.' }, { status: 502 });
  }
}
