import { clientKey, showcaseTurnLimit } from '@/lib/server/rate-limit.ts';
import { customerTurnStream } from '@/lib/server/showcase.ts';
import { SpekoNotConfigured } from '@/lib/server/speko.ts';
import { findCustomer } from '@/lib/wanderlark/customers.ts';
import { parseShowcaseLines } from '@/lib/wanderlark/showcase.ts';

// Showcase mode: the AI customer's next turn, streamed as newline-delimited JSON
// (sentence text, audio chunks, then done) so the page can start playing right away.
// 80 lines of up to 2000 characters, plus JSON overhead.
const MAX_BODY_BYTES = 256 * 1024;

/** Reads the body, stopping once it passes the cap. Null if too large. */
async function readCapped(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

export async function POST(request: Request) {
  const raw = await readCapped(request);
  if (raw === null) return Response.json({ error: 'Request body is too large.' }, { status: 413 });
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // Handled as a bad body below.
  }
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  const customer = typeof b?.customerId === 'string' ? findCustomer(b.customerId) : undefined;
  const lines = parseShowcaseLines(b?.lines);
  if (!customer || !lines) {
    return Response.json({ error: 'Body must be { customerId, lines: [{ source: "agent" | "customer", text }] }' }, { status: 400 });
  }

  const wait = showcaseTurnLimit(clientKey(request.headers));
  if (wait !== null) {
    return Response.json({ error: 'The showcase has run a lot of turns. Try again in a few minutes.' }, { status: 429, headers: { 'Retry-After': String(wait) } });
  }

  try {
    const stream = customerTurnStream(customer.id, lines, request.signal);
    return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof SpekoNotConfigured) return Response.json({ error: err.message, code: 'NOT_CONFIGURED' }, { status: 503 });
    throw err;
  }
}
