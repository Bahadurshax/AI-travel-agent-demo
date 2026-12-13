// Writes bookings to a Google Sheet with a service account, using the Sheets REST API directly.
// Needs GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY and BOOKINGS_SHEET_ID. Share the sheet
// with the service account's email as an editor. The sheet needs a tab named "Bookings".
import { createSign } from 'node:crypto';
import type { Booking } from '../wanderlark/tools.ts';

const TAB = 'Bookings';

export const SHEET_HEADER = [
  'Reference', 'Status', 'Created', 'Hold expires', 'Trip code', 'Trip', 'Departure',
  'Adults', 'Children', 'Infants', 'Single rooms', 'Upgrade', 'Insurance', 'Returning credit',
  'Total USD', 'Deposit USD', 'Lead name', 'Lead email', 'Lead phone', 'Travelers',
  'Home airport', 'Notes', 'Speko session', 'Paid at', 'Stripe session',
] as const;

// Columns updated after payment: Status (B) and Paid at, Stripe session (X:Y).
const STATUS_COL = 'B';
const PAID_COLS = 'X:Y';

export function bookingRow(b: Booking): (string | number | boolean)[] {
  const i = b.input;
  return [
    b.ref, b.status, b.createdAt, b.holdExpiresAt, b.tripCode, b.tripName, b.departureDate,
    i.adults, i.children ?? 0, i.infants ?? 0, i.singleRooms ?? 0, !!i.upgrade, !!i.insurance, !!i.returningCustomer,
    b.totalUsd, b.depositUsd, b.lead.name, b.lead.email, b.lead.phone, b.travelerNames,
    b.homeAirport, b.notes, b.sessionId ?? '', b.paidAt ?? '', b.stripeSessionId ?? '',
  ];
}

function config() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  const sheetId = process.env.BOOKINGS_SHEET_ID;
  return email && key && sheetId ? { email, key, sheetId } : null;
}

export const sheetsConfigured = () => config() !== null;

let cached: { token: string; exp: number } | null = null;

async function accessToken(email: string, key: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp - 60 > now) return cached.token;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google token failed: ${json.error ?? res.status}`);
  cached = { token: json.access_token, exp: now + (json.expires_in ?? 3600) };
  return cached.token;
}

async function sheetsFetch(path: string, init: RequestInit = {}) {
  const c = config();
  if (!c) throw new Error('Sheets not configured');
  const token = await accessToken(c.email, c.key);
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${c.sheetId}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Sheets ${res.status}: ${json.error?.message ?? res.statusText}`);
  return json;
}

const range = (r: string) => encodeURIComponent(`${TAB}!${r}`);

/** Writes the header row if the tab is empty. */
async function ensureHeader() {
  const got = await sheetsFetch(`/values/${range('A1:A1')}`);
  if (got.values?.[0]?.[0]) return;
  await sheetsFetch(`/values/${range('A1')}?valueInputOption=RAW`, {
    method: 'PUT',
    body: JSON.stringify({ values: [SHEET_HEADER] }),
  });
}

export async function appendBookingRow(b: Booking) {
  await ensureHeader();
  await sheetsFetch(`/values/${range('A:A')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: 'POST',
    body: JSON.stringify({ values: [bookingRow(b)] }),
  });
}

export async function markBookingPaidRow(b: Booking) {
  const col = await sheetsFetch(`/values/${range('A:A')}`);
  const idx = (col.values as string[][] | undefined)?.findIndex((r) => r[0] === b.ref) ?? -1;
  if (idx < 0) {
    await appendBookingRow(b);
    return;
  }
  const row = idx + 1;
  const [first, last] = PAID_COLS.split(':');
  await sheetsFetch(`/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: [
        { range: `${TAB}!${STATUS_COL}${row}`, values: [[b.status]] },
        { range: `${TAB}!${first}${row}:${last}${row}`, values: [[b.paidAt ?? '', b.stripeSessionId ?? '']] },
      ],
    }),
  });
}
