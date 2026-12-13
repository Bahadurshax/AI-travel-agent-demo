import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../lib/wanderlark/catalog.ts';
import { handleBooking, type Booking } from '../lib/wanderlark/tools.ts';
import { calendarDate } from '../lib/wanderlark/customers.ts';
import { saveBooking, seatsAvailable } from '../lib/server/bookings.ts';
import { sessionRateLimit } from '../lib/server/rate-limit.ts';
import { issuedBookingRef, rememberSession } from '../lib/server/sessions.ts';
import { withServerCredit } from '../lib/server/tool-request.ts';

// A departure with few seats, so holds run out quickly.
const trip = catalog.trips.find((t) => t.departures.some((d) => d.seatsLeft >= 2 && d.seatsLeft <= 6))!;
const dep = trip.departures.find((d) => d.seatsLeft >= 2 && d.seatsLeft <= 6)!;

function hold(ref: string, adults: number, at: Date): Booking {
  const r = handleBooking({ booking_ref: ref, trip_code: trip.code, departure_date: dep.date, adults, lead_name: 'A B', lead_email: 'a@b.co' }, null, at);
  assert.ok(r.ok, !r.ok ? r.error : '');
  return r.booking;
}

test('holds reserve seats, duplicates are idempotent, and expired holds release them', () => {
  const at = new Date('2026-12-11T12:00:00Z');
  const now = at.getTime();
  const start = seatsAvailable(trip.code, dep.date, now);
  assert.equal(start, dep.seatsLeft);

  const first = hold('WL-SEAT22', start - 1, at);
  assert.equal(saveBooking(first, now).ok, true);
  assert.equal(saveBooking(first, now).ok, true, 'a retry of the same reference is fine');
  assert.equal(seatsAvailable(trip.code, dep.date, now), 1);

  const second = saveBooking(hold('WL-SEAT33', 2, at), now);
  assert.equal(second.ok, false);
  assert.match(!second.ok ? second.error : '', /Only 1 seats left/);

  const later = Date.parse(first.holdExpiresAt) + 1;
  assert.equal(seatsAvailable(trip.code, dep.date, later), dep.seatsLeft);
  assert.equal(saveBooking(hold('WL-SEAT44', 2, new Date(later)), later).ok, true);
});

test('session rate limits: per client, then overall, both configurable', () => {
  process.env.SESSION_LIMIT_PER_CLIENT = '2';
  process.env.SESSION_LIMIT_TOTAL = '3';
  try {
    const t = Date.parse('2026-12-11T12:00:00Z');
    assert.equal(sessionRateLimit('rl-a', t), null);
    assert.equal(sessionRateLimit('rl-a', t), null);
    assert.ok((sessionRateLimit('rl-a', t) ?? 0) > 0, 'third call from one client is limited');
    assert.equal(sessionRateLimit('rl-b', t), null);
    assert.ok((sessionRateLimit('rl-c', t) ?? 0) > 0, 'fourth call overall is limited');
    assert.ok((sessionRateLimit('rl-d', t + 10 * 60_000 + 1) ?? 0) > 0, 'overall cap still holds after 10 minutes');
    assert.equal(sessionRateLimit('rl-a', t + 60 * 60_000 + 1), null, 'both windows reset after an hour');
  } finally {
    delete process.env.SESSION_LIMIT_PER_CLIENT;
    delete process.env.SESSION_LIMIT_TOTAL;
  }
});

test('the booking tool can look up the reference issued for a session', () => {
  rememberSession('sess_abc', 'WL-K7M2QX', 'maya');
  assert.equal(issuedBookingRef('sess_abc'), 'WL-K7M2QX');
  assert.equal(issuedBookingRef('sess_other'), undefined);
  assert.equal(issuedBookingRef(null), undefined);
});

test('the returning-customer credit comes from the session, not the model', () => {
  rememberSession('sess_maya', 'WL-K7M2QA', 'maya');
  rememberSession('sess_sam', 'WL-K7M2QB', 'sam');
  const call = (sessionId: string | null, flag: unknown) => ({ tool: 'get_quote', args: { returning_customer: flag }, sessionId });
  assert.equal(withServerCredit(call('sess_maya', false)).returning_customer, true);
  assert.equal(withServerCredit(call('sess_sam', true)).returning_customer, false);
  assert.equal(withServerCredit(call(null, true)).returning_customer, false);
});

test("today is the agency's calendar day in Austin, not UTC", () => {
  // 03:00 UTC on Dec 12 is still Dec 11 in Austin.
  assert.equal(calendarDate(new Date('2026-12-12T03:00:00Z'), 'America/Chicago'), '2026-12-11');
  assert.equal(calendarDate(new Date('2026-12-12T18:00:00Z'), 'America/Chicago'), '2026-12-12');
});

test('tool activity is recorded per call and only for issued references', async () => {
  const { toolStarted, toolActivity } = await import('../lib/server/tool-activity.ts');
  const finish = toolStarted('WL-TOOL22', 'get_quote', 1000);
  assert.deepEqual(toolActivity('WL-TOOL22').map((a) => a.status), ['running']);
  finish('done', 'Iceland: $4,300 total', 1500);
  const [a] = toolActivity('WL-TOOL22');
  assert.equal(a.status, 'done');
  assert.equal(a.detail, 'Iceland: $4,300 total');
  assert.equal(a.endedAt, 1500);
  toolStarted(undefined, 'create_booking')('done', 'x');
  assert.deepEqual(toolActivity('WL-NONE22'), []);
});
