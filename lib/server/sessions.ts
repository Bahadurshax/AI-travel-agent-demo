// Booking references issued per Speko session, so the booking tool uses the reference the
// server issued rather than whatever the model passes. Kept in memory for the demo.
const g = globalThis as unknown as { __wanderlarkSessions?: Map<string, { bookingRef: string; at: number }> };
const sessions = (g.__wanderlarkSessions ??= new Map());
const TTL_MS = 6 * 3600_000;

export function rememberSession(sessionId: string, bookingRef: string, now: number = Date.now()) {
  for (const [id, s] of sessions) if (now - s.at > TTL_MS) sessions.delete(id);
  sessions.set(sessionId, { bookingRef, at: now });
}

export function issuedBookingRef(sessionId: string | null): string | undefined {
  return sessionId ? sessions.get(sessionId)?.bookingRef : undefined;
}
