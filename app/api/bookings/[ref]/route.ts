import { getBooking } from '@/lib/server/bookings.ts';
import { BOOKING_REF_PATTERN } from '@/lib/wanderlark/customers.ts';

// The voice page polls this during a call to show the booking once Juno places the hold.
export async function GET(_req: Request, ctx: { params: Promise<{ ref: string }> }) {
  const { ref } = await ctx.params;
  if (!BOOKING_REF_PATTERN.test(ref)) return Response.json({ error: 'Bad reference' }, { status: 400 });
  const b = getBooking(ref);
  if (!b) return Response.json({ found: false });
  return Response.json({
    found: true,
    booking: {
      ref: b.ref,
      status: b.status,
      tripName: b.tripName,
      departureDate: b.departureDate,
      lineItems: b.lineItems,
      totalUsd: b.totalUsd,
      depositUsd: b.depositUsd,
      holdExpiresAt: b.holdExpiresAt,
    },
  });
}
