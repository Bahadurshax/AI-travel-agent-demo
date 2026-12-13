// Fixed-window rate limits kept in server memory. Enough for a single-server demo:
// each Speko session costs money, so cap both one client and everyone together.
type Window = { count: number; resetAt: number };

const g = globalThis as unknown as { __wanderlarkLimits?: Map<string, Window> };
const windows = (g.__wanderlarkLimits ??= new Map<string, Window>());

function take(key: string, limit: number, windowMs: number, now: number): number | null {
  const w = windows.get(key);
  if (!w || w.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  if (w.count >= limit) return w.resetAt - now;
  w.count++;
  return null;
}

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Client address as the proxy reports it. Without a proxy every caller shares one bucket. */
export function clientKey(headers: Headers): string {
  return headers.get('x-forwarded-for')?.split(',')[0].trim() || headers.get('x-real-ip') || 'unknown';
}

/**
 * Checks the per-client and overall limits for starting a voice session.
 * Returns the seconds to wait if either is reached, otherwise null.
 * Configure with SESSION_LIMIT_PER_CLIENT (default 5 per 10 minutes) and
 * SESSION_LIMIT_TOTAL (default 60 per hour).
 */
export function sessionRateLimit(client: string, now: number = Date.now()): number | null {
  const perClient = num(process.env.SESSION_LIMIT_PER_CLIENT, 5);
  const total = num(process.env.SESSION_LIMIT_TOTAL, 60);
  // Per-client first, so one client hitting its cap does not use up the shared total.
  const waitClient = take(`session:client:${client}`, perClient, 10 * 60_000, now);
  if (waitClient !== null) return Math.ceil(waitClient / 1000);
  const waitTotal = take('session:total', total, 60 * 60_000, now);
  if (waitTotal !== null) return Math.ceil(waitTotal / 1000);
  return null;
}

/**
 * Caps AI-customer turns in showcase mode, per client: SHOWCASE_TURN_LIMIT per 10 minutes
 * (default 150: replies are prepared while Juno talks and redone if she adds more). Returns the seconds to wait, or null.
 */
export function showcaseTurnLimit(client: string, now: number = Date.now()): number | null {
  const wait = take(`showcase:client:${client}`, num(process.env.SHOWCASE_TURN_LIMIT, 150), 10 * 60_000, now);
  return wait === null ? null : Math.ceil(wait / 1000);
}
