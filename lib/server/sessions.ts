// Booking references and customers per Speko session, so the tools use what the server
// issued rather than whatever the model passes. Kept in memory for the demo.
const g = globalThis as unknown as { __wanderlarkSessions?: Map<string, { bookingRef: string; customerId: string; at: number }> };
const sessions = (g.__wanderlarkSessions ??= new Map());
const TTL_MS = 6 * 3600_000;

export function rememberSession(sessionId: string, bookingRef: string, customerId: string, now: number = Date.now()) {
  for (const [id, s] of sessions) if (now - s.at > TTL_MS) sessions.delete(id);
  sessions.set(sessionId, { bookingRef, customerId, at: now });
}

/** The demo customer this server started the session for, if it knows the session. */
export function sessionCustomerId(sessionId: string | null): string | undefined {
  return sessionId ? sessions.get(sessionId)?.customerId : undefined;
}

export function issuedBookingRef(sessionId: string | null): string | undefined {
  return sessionId ? sessions.get(sessionId)?.bookingRef : undefined;
}
