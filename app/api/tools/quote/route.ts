import { readToolCall, withServerCredit } from '@/lib/server/tool-request.ts';
import { handleQuote } from '@/lib/wanderlark/tools.ts';

// Speko webhook tool `get_quote`. A refused quote is a normal answer (200 with ok: false),
// so the model reads the reason to the customer instead of seeing an error.
export async function POST(request: Request) {
  const call = await readToolCall(request);
  if (call instanceof Response) return call;
  return Response.json(handleQuote(withServerCredit(call)));
}
