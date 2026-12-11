import { after } from 'next/server';
import { readToolCall } from '@/lib/server/tool-request.ts';
import { saveBooking, syncNewBookingToSheet } from '@/lib/server/bookings.ts';
import { catalog } from '@/lib/wanderlark/catalog.ts';
import { handleBooking } from '@/lib/wanderlark/tools.ts';

// Speko webhook tool `create_booking`. Reprices from the catalog, so the stored total
// never depends on what the model said.
export async function POST(request: Request) {
  const call = await readToolCall(request);
  if (call instanceof Response) return call;

  const result = handleBooking(call.args, call.sessionId);
  if (!result.ok) return Response.json(result);

  const { booking: b, isNew } = saveBooking(result.booking);
  // The sheet write runs after the response, so Juno is not kept waiting.
  if (isNew) after(() => syncNewBookingToSheet(b));
  return Response.json({
    ok: true,
    booking_ref: b.ref,
    total_usd: b.totalUsd,
    deposit_usd: b.depositUsd,
    hold_hours: catalog.pricing.holdHours,
    payment_link: 'shown on the customer screen',
  });
}
