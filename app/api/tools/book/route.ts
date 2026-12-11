import { readToolCall } from '@/lib/server/tool-request.ts';
import { saveBooking } from '@/lib/server/bookings.ts';
import { issuedBookingRef } from '@/lib/server/sessions.ts';
import { catalog } from '@/lib/wanderlark/catalog.ts';
import { handleBooking } from '@/lib/wanderlark/tools.ts';

// Speko webhook tool `create_booking`. Reprices from the catalog, so the stored total
// never depends on what the model said.
export async function POST(request: Request) {
  const call = await readToolCall(request);
  if (call instanceof Response) return call;

  // Use the reference this server issued for the session; the model's copy is only a fallback
  // for sessions this server did not start (for example after a restart).
  const issued = issuedBookingRef(call.sessionId);
  const args = issued ? { ...call.args, booking_ref: issued } : call.args;
  const result = handleBooking(args, call.sessionId);
  if (!result.ok) return Response.json(result);

  const saved = saveBooking(result.booking);
  if (!saved.ok) return Response.json(saved);
  const b = saved.booking;
  return Response.json({
    ok: true,
    booking_ref: b.ref,
    total_usd: b.totalUsd,
    deposit_usd: b.depositUsd,
    hold_hours: catalog.pricing.holdHours,
    payment: 'Online payment is not available yet in this demo. The team emails the deposit link within one business day.',
  });
}
