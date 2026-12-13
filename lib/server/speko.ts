import { Webhook } from 'standardwebhooks';
import { AGENCY_TIME_ZONE } from '../wanderlark/customers.ts';

const API = process.env.SPEKO_API_URL ?? 'https://api.speko.dev';

export class SpekoNotConfigured extends Error {}

export function spekoConfig() {
  const apiKey = process.env.SPEKO_API_KEY;
  const agentId = process.env.SPEKO_AGENT_ID;
  if (!apiKey || !agentId) {
    throw new SpekoNotConfigured('Set SPEKO_API_KEY and SPEKO_AGENT_ID in .env.local, then restart the dev server.');
  }
  return { apiKey, agentId };
}

export type BrowserSession = { sessionId: string; transportToken: string; transportUrl: string; expiresAt?: string };

/** Starts a browser voice session for the Juno agent. Never call from the browser: it uses the API key. */
export async function createBrowserSession(opts: {
  variables: Record<string, string>;
  metadata: Record<string, string>;
}): Promise<BrowserSession> {
  const { apiKey, agentId } = spekoConfig();
  const res = await fetch(`${API}/v1/sessions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'cascade',
      agentId,
      intent: { language: 'en' },
      variables: opts.variables,
      metadata: opts.metadata,
      timezone: AGENCY_TIME_ZONE,
      maxDurationSeconds: 900,
    }),
    cache: 'no-store',
    // Covers reading the body too; a timeout rejects into the caller's error handling.
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Speko errors carry { error, code, issues? }; pass those on, never the request.
    const code = typeof body.code === 'string' ? body.code : `HTTP_${res.status}`;
    throw new Error(`Speko session failed (${code}): ${body.error ?? res.statusText}`);
  }
  return {
    sessionId: body.sessionId,
    transportToken: body.transportToken ?? body.conversationToken,
    transportUrl: body.transportUrl ?? body.livekitUrl,
    expiresAt: body.expiresAt,
  };
}

/**
 * Verifies a Standard Webhooks signature on a tool call. With no SPEKO_TOOL_SECRET set,
 * unsigned calls are allowed only outside production, so the routes can be tried with curl.
 */
export function verifyToolCall(rawBody: string, headers: Headers): boolean {
  const secret = process.env.SPEKO_TOOL_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  try {
    const wh = secret.startsWith('whsec_') ? new Webhook(secret) : new Webhook(secret, { format: 'raw' });
    wh.verify(rawBody, {
      'webhook-id': headers.get('webhook-id') ?? '',
      'webhook-timestamp': headers.get('webhook-timestamp') ?? '',
      'webhook-signature': headers.get('webhook-signature') ?? '',
    });
    return true;
  } catch {
    return false;
  }
}
