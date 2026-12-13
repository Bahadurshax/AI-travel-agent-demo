import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../lib/wanderlark/catalog.ts';
import { quote } from '../lib/wanderlark/pricing.ts';
import { handleBooking, handleQuote, toolDefinitions } from '../lib/wanderlark/tools.ts';
import { BOOKING_REF_PATTERN, customers, newBookingRef, sessionVariables } from '../lib/wanderlark/customers.ts';
import { SESSION_VARIABLES } from '../lib/wanderlark/prompt.ts';

const ice = catalog.trips.find((t) => t.code === 'WL-ICE')!;
const open = ice.departures.find((d) => d.seatsLeft >= 2)!;
const base = { trip_code: ice.code, departure_date: open.date, adults: 2 };

test('get_quote maps snake_case args onto the price calculator', () => {
  const got = handleQuote({ ...base, insurance: true, returning_customer: true });
  const want = quote({ tripCode: ice.code, departureDate: open.date, adults: 2, insurance: true, returningCustomer: true });
  assert.deepEqual(got, want);
});

test('get_quote passes refusals through', () => {
  const r = handleQuote({ ...base, adults: 0 });
  assert.equal(r.ok, false);
});

test('booking refs are WL- plus 6 unambiguous characters', () => {
  for (let i = 0; i < 200; i++) assert.match(newBookingRef(), BOOKING_REF_PATTERN);
  assert.doesNotMatch('WL-ABCDE0', BOOKING_REF_PATTERN);
  assert.doesNotMatch('WL-ABCDEI', BOOKING_REF_PATTERN);
});

test('create_booking reprices from the catalog and records the hold', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const r = handleBooking({ ...base, booking_ref: 'wl-k7m2qx', lead_name: 'Maya Chen', lead_email: 'maya@example.com', total_usd: 1 }, 'sess_1', now);
  assert.ok(r.ok);
  assert.equal(r.booking.ref, 'WL-K7M2QX');
  assert.equal(r.booking.totalUsd, 2 * ice.priceUsd);
  assert.equal(r.booking.depositUsd, 2 * catalog.pricing.depositPerTravelerUsd);
  assert.equal(Date.parse(r.booking.holdExpiresAt) - now.getTime(), catalog.pricing.holdHours * 3600_000);
});

test('create_booking refuses a bad reference, missing name or bad email', () => {
  assert.equal(handleBooking({ ...base, booking_ref: 'X', lead_name: 'A', lead_email: 'a@b.co' }, null).ok, false);
  assert.equal(handleBooking({ ...base, booking_ref: 'WL-K7M2QX', lead_email: 'a@b.co' }, null).ok, false);
  assert.equal(handleBooking({ ...base, booking_ref: 'WL-K7M2QX', lead_name: 'A', lead_email: 'a at b' }, null).ok, false);
});

test('session variables fill every prompt placeholder for every customer', () => {
  for (const c of customers) {
    const vars = sessionVariables(c, 'WL-K7M2QX', new Date('2026-12-11T12:00:00Z'));
    for (const name of SESSION_VARIABLES) assert.equal(typeof vars[name], 'string', `${c.id} is missing ${name}`);
    assert.equal(vars.today, '2026-12-11');
  }
});

test('tool definitions are well formed', () => {
  for (const t of toolDefinitions) {
    assert.match(t.name, /^[a-z_]+$/);
    for (const r of t.parameters.required) assert.ok(r in t.parameters.properties, `${t.name}: ${r}`);
  }
});
