import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Stripe from 'stripe';
import { catalog } from '../lib/wanderlark/catalog.ts';
import { handleBooking, type Booking } from '../lib/wanderlark/tools.ts';
import { bookingRow, SHEET_HEADER } from '../lib/server/sheets.ts';
import { holdIsOpen, sessionPaysBooking, stripe } from '../lib/server/stripe.ts';
import { markPaid, saveBooking } from '../lib/server/bookings.ts';

const ice = catalog.trips.find((t) => t.code === 'WL-ICE')!;
const dep = ice.departures.find((d) => d.seatsLeft >= 2)!;
const now = new Date('2026-12-11T12:00:00Z');

function booking(ref = 'WL-K7M2QX'): Booking {
  const r = handleBooking(
    { booking_ref: ref, trip_code: ice.code, departure_date: dep.date, adults: 2, insurance: true, lead_name: 'Maya Chen', lead_email: 'maya@example.com' },
    'sess_1',
    now,
  );
  assert.ok(r.ok);
  return r.booking;
}

const session = (over: Partial<Stripe.Checkout.Session>) =>
  ({ payment_status: 'paid', metadata: { bookingRef: 'WL-K7M2QX' }, amount_total: booking().depositUsd * 100, currency: 'usd', ...over }) as Stripe.Checkout.Session;

test('sheet row has one cell per header column, in order', () => {
  const b = booking();
  const row = bookingRow(b);
  assert.equal(row.length, SHEET_HEADER.length);
  const at = (h: (typeof SHEET_HEADER)[number]) => row[SHEET_HEADER.indexOf(h)];
  assert.equal(at('Reference'), 'WL-K7M2QX');
  assert.equal(at('Status'), 'held');
  assert.equal(at('Total USD'), b.totalUsd);
  assert.equal(at('Lead email'), 'maya@example.com');
  // The paid-update writes Status to column B and Paid at, Stripe session to X:Y.
  assert.equal(SHEET_HEADER.indexOf('Status'), 1);
  assert.equal(SHEET_HEADER.indexOf('Paid at'), 23);
  assert.equal(SHEET_HEADER.indexOf('Stripe session'), 24);
});

test('a Checkout Session counts only if paid, for this booking, for the exact deposit in USD', () => {
  const b = booking();
  assert.equal(sessionPaysBooking(session({}), b), true);
  assert.equal(sessionPaysBooking(session({ payment_status: 'unpaid' }), b), false);
  assert.equal(sessionPaysBooking(session({ metadata: { bookingRef: 'WL-AAAAAA' } }), b), false);
  assert.equal(sessionPaysBooking(session({ amount_total: 100 }), b), false);
  assert.equal(sessionPaysBooking(session({ currency: 'eur' }), b), false);
});

test('hold is open until it expires and closes once paid', () => {
  const b = booking();
  assert.equal(holdIsOpen(b, now), true);
  assert.equal(holdIsOpen(b, new Date(Date.parse(b.holdExpiresAt) + 1)), false);
  assert.equal(holdIsOpen({ ...b, status: 'paid' }, now), false);
});

test('markPaid is idempotent and ignores unknown references', () => {
  const b = booking('WL-PAYD22');
  const first = saveBooking(b);
  assert.ok(first.ok && first.isNew);
  const again = saveBooking(b);
  assert.ok(again.ok && !again.isNew);
  const paid = markPaid('WL-PAYD22', 'cs_test_1', now);
  assert.equal(typeof paid, 'object');
  assert.equal(markPaid('WL-PAYD22', 'cs_test_2', now), 'already');
  assert.equal(markPaid('WL-ZZZZZZ', 'cs_test_3', now), 'unknown');
});

test('Stripe refuses live keys', () => {
  const prev = process.env.STRIPE_SECRET_KEY;
  try {
    process.env.STRIPE_SECRET_KEY = 'sk_live_x';
    assert.throws(() => stripe(), /test key/);
    delete process.env.STRIPE_SECRET_KEY;
    assert.throws(() => stripe(), /STRIPE_SECRET_KEY/);
  } finally {
    if (prev === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prev;
  }
});

test('sheet sync signs a service-account JWT and appends one row', async () => {
  const { generateKeyPairSync, createVerify } = await import('node:crypto');
  const { appendBookingRow, markBookingPaidRow } = await import('../lib/server/sheets.ts');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = { GOOGLE_SERVICE_ACCOUNT_EMAIL: 'bot@demo.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n'), BOOKINGS_SHEET_ID: 'SHEET1' };
  Object.assign(process.env, env);
  const calls: { url: string; method: string; body: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', body: String(init.body ?? '') });
    if (String(url).startsWith('https://oauth2')) return Response.json({ access_token: 'tok', expires_in: 3600 });
    if (String(url).includes('/values/Bookings!A1%3AA1') || String(url).includes(encodeURIComponent('Bookings!A1:A1'))) return Response.json({ values: [['Reference']] });
    if (init.method === undefined && String(url).includes(encodeURIComponent('Bookings!A:A'))) return Response.json({ values: [['Reference'], ['WL-K7M2QX']] });
    return Response.json({});
  }) as typeof fetch;
  try {
    const b = booking();
    await appendBookingRow(b);
    const jwt = new URLSearchParams(calls[0].body).get('assertion')!;
    const [h, p, sig] = jwt.split('.');
    assert.ok(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(sig, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(p, 'base64url').toString()).iss, env.GOOGLE_SERVICE_ACCOUNT_EMAIL);
    const append = calls.find((c) => c.url.includes(':append'))!;
    assert.match(append.url, /spreadsheets\/SHEET1\/values\/Bookings!A%3AA:append\?valueInputOption=RAW/);
    assert.equal(JSON.parse(append.body).values[0][0], 'WL-K7M2QX');

    calls.length = 0;
    await markBookingPaidRow({ ...b, status: 'paid', paidAt: now.toISOString(), stripeSessionId: 'cs_test_1' });
    const upd = JSON.parse(calls.find((c) => c.url.endsWith('/values:batchUpdate'))!.body);
    assert.deepEqual(upd.data.map((d: { range: string }) => d.range), ['Bookings!B2', 'Bookings!X2:Y2']);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of Object.keys(env)) delete process.env[k];
  }
});
