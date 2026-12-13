import { after } from 'next/server';
import { readToolCall, withServerCredit } from '@/lib/server/tool-request.ts';
import { saveBooking, syncNewBookingToSheet } from '@/lib/server/bookings.ts';
import { issuedBookingRef } from '@/lib/server/sessions.ts';
import { toolStarted } from '@/lib/server/tool-activity.ts';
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
  const args = { ...withServerCredit(call), ...(issued ? { booking_ref: issued } : {}) };
  const finish = toolStarted(issued, 'create_booking');
  try {
    const result = handleBooking(args, call.sessionId);
    if (!result.ok) {
      finish('failed', result.error);
      return Response.json(result);
    }

    const saved = saveBooking(result.booking);
    if (!saved.ok) {
      finish('failed', saved.error);
      return Response.json(saved);
    }
    const b = saved.booking;
    finish('done', `${b.tripName}, ${b.ref}`);
    // The sheet write runs after the response, so Juno is not kept waiting.
    if (saved.isNew) after(() => syncNewBookingToSheet(b));
    return Response.json({
      ok: true,
      booking_ref: b.ref,
      total_usd: b.totalUsd,
      deposit_usd: b.depositUsd,
      hold_hours: catalog.pricing.holdHours,
      payment: 'A secure deposit payment button is now on the customer screen.',
    });
  } catch (err) {
    // Don't leave the page showing a tool that never ends.
    finish('failed', 'Something went wrong');
    throw err;
  }
}
