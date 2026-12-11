import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quote, priceLadder } from '../lib/wanderlark/pricing.ts';

test('demo script: Maya, Amalfi Jun 5, 2 adults, upgrade, returning credit', () => {
  const q = quote({ tripCode: 'WL-AMA', departureDate: '2027-06-05', adults: 2, upgrade: true, returningCustomer: true });
  assert.ok(q.ok);
  assert.equal(q.totalUsd, 6600);
  assert.equal(q.depositUsd, 1000);
});

test('family: Kenya, 2 adults and 2 children with insurance', () => {
  const q = quote({ tripCode: 'WL-KEN', departureDate: '2027-07-10', adults: 2, children: 2, insurance: true });
  assert.ok(q.ok);
  assert.equal(q.totalUsd, 2 * 5200 + 2 * 4800 + 4 * 149);
  assert.equal(q.depositUsd, 2000);
});

test('solo traveler with a single room', () => {
  const q = quote({ tripCode: 'WL-BAL', departureDate: '2027-02-20', adults: 1, singleRooms: 1 });
  assert.ok(q.ok);
  assert.equal(q.totalUsd, 2480 + 650);
});

test('infants travel free and pay no deposit', () => {
  const q = quote({ tripCode: 'WL-LIS', departureDate: '2027-04-24', adults: 2, infants: 1 });
  assert.ok(q.ok);
  assert.equal(q.totalUsd, 3500);
  assert.equal(q.depositUsd, 1000);
  assert.equal(q.travelers, 3);
});

test('sold-out departure is refused', () => {
  assert.equal(quote({ tripCode: 'WL-AMA', departureDate: '2027-06-19', adults: 2 }).ok, false);
});

test('not enough seats is refused', () => {
  assert.equal(quote({ tripCode: 'WL-KYO', departureDate: '2027-04-03', adults: 3 }).ok, false);
});

test('group cap, infant rule, unknown trip, unknown date and no adult are refused', () => {
  assert.equal(quote({ tripCode: 'WL-BAL', departureDate: '2027-08-14', adults: 5, children: 2 }).ok, false);
  assert.equal(quote({ tripCode: 'WL-BAL', departureDate: '2027-08-14', adults: 1, infants: 2 }).ok, false);
  assert.equal(quote({ tripCode: 'WL-XXX', departureDate: '2027-08-14', adults: 1 }).ok, false);
  assert.equal(quote({ tripCode: 'WL-BAL', departureDate: '2027-08-15', adults: 1 }).ok, false);
  assert.equal(quote({ tripCode: 'WL-BAL', departureDate: '2027-08-14', adults: 0, children: 1 }).ok, false);
});

test('price ladder for 1 to 4 adults', () => {
  assert.deepEqual(priceLadder('WL-ICE'), [2150, 4300, 6450, 8600]);
});
