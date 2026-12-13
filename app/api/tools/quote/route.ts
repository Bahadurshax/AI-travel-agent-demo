import { readToolCall, withServerCredit } from '@/lib/server/tool-request.ts';
import { issuedBookingRef } from '@/lib/server/sessions.ts';
import { toolStarted } from '@/lib/server/tool-activity.ts';
import { findTrip } from '@/lib/wanderlark/catalog.ts';
import { handleQuote } from '@/lib/wanderlark/tools.ts';

const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

// Speko webhook tool `get_quote`. A refused quote is a normal answer (200 with ok: false),
// so the model reads the reason to the customer instead of seeing an error.
export async function POST(request: Request) {
  const call = await readToolCall(request);
  if (call instanceof Response) return call;
  const finish = toolStarted(issuedBookingRef(call.sessionId), 'get_quote');
  try {
    const result = handleQuote(withServerCredit(call));
    const trip = findTrip(String(call.args.trip_code ?? ''));
    finish(result.ok ? 'done' : 'failed', result.ok ? `${trip?.name ?? 'Trip'}: ${usd(result.totalUsd)} total` : result.error);
    return Response.json(result);
  } catch (err) {
    // Don't leave the page showing a tool that never ends.
    finish('failed', 'Something went wrong');
    throw err;
  }
}
