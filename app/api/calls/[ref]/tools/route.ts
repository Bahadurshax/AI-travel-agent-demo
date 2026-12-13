import { toolActivity } from '@/lib/server/tool-activity.ts';
import { BOOKING_REF_PATTERN } from '@/lib/wanderlark/customers.ts';

// The voice page polls this during a call to show when Juno is using a tool.
export async function GET(_req: Request, ctx: { params: Promise<{ ref: string }> }) {
  const { ref } = await ctx.params;
  if (!BOOKING_REF_PATTERN.test(ref)) return Response.json({ error: 'Bad reference' }, { status: 400 });
  return Response.json({ activity: toolActivity(ref) }, { headers: { 'Cache-Control': 'no-store' } });
}
