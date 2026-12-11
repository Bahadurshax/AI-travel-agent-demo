import { verifyToolCall } from './speko.ts';

export type ToolCall = { tool: string; args: Record<string, unknown>; sessionId: string | null };

/** Reads and verifies a Speko webhook tool call. Returns a Response to send back if it is rejected. */
export async function readToolCall(request: Request): Promise<ToolCall | Response> {
  const raw = await request.text();
  if (!verifyToolCall(raw, request.headers)) {
    return Response.json({ error: 'Invalid signature' }, { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: 'Body must be JSON' }, { status: 400 });
  }
  const b = (body ?? {}) as Record<string, unknown>;
  const args = b.args && typeof b.args === 'object' ? (b.args as Record<string, unknown>) : {};
  return {
    tool: typeof b.tool === 'string' ? b.tool : '',
    args,
    sessionId: typeof b.session_id === 'string' ? b.session_id : null,
  };
}
