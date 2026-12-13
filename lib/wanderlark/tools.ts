// The two webhook tools Juno calls mid-conversation. Speko sends { tool, args, session_id, ... };
// whatever these handlers return is read back to the model, so keep results small.
import { catalog, findTrip } from './catalog.ts';
import { quote, type QuoteInput } from './pricing.ts';
import { BOOKING_REF_PATTERN } from './customers.ts';

const quoteParams = {
  trip_code: { type: 'string', enum: catalog.trips.map((t) => t.code), description: 'Trip code, for example WL-ICE.' },
  departure_date: { type: 'string', description: 'Departure date as YYYY-MM-DD, exactly as listed in the catalog.' },
  adults: { type: 'integer', minimum: 1, description: 'Adults (12 and over).' },
  children: { type: 'integer', minimum: 0, description: 'Children aged 2 to 11.' },
  infants: { type: 'integer', minimum: 0, description: 'Infants under 2.' },
  single_rooms: { type: 'integer', minimum: 0, description: 'Travelers who want a room alone.' },
  upgrade: { type: 'boolean', description: 'True if they chose the room upgrade.' },
  insurance: { type: 'boolean', description: 'True if they chose travel insurance.' },
  returning_customer: { type: 'boolean', description: 'True only if their context says they get the returning-customer credit.' },
} as const;

/** Tool definitions for POST /v1/agents/{agentId}/tools (source is added at registration). */
export const toolDefinitions = [
  {
    name: 'get_quote',
    path: '/api/tools/quote',
    description: 'Get the exact price and deposit for a trip, departure, party and add-ons. Always call this before saying a total. If it returns ok: false, tell the customer why and offer another option.',
    parameters: { type: 'object', required: ['trip_code', 'departure_date', 'adults'], properties: quoteParams },
  },
  {
    name: 'create_booking',
    path: '/api/tools/book',
    description: 'Place a 48-hour hold on a booking after the customer clearly said yes to the read-back. Shows the booking and the deposit payment button on their screen.',
    parameters: {
      type: 'object',
      required: ['booking_ref', 'trip_code', 'departure_date', 'adults', 'lead_name', 'lead_email'],
      properties: {
        booking_ref: { type: 'string', description: 'The booking reference from your instructions, for example WL-K7M2QX.' },
        ...quoteParams,
        lead_name: { type: 'string', description: 'Full name of the lead traveler as on their passport.' },
        lead_email: { type: 'string', description: 'Email of the lead traveler, as read back and confirmed.' },
        lead_phone: { type: 'string', description: 'Phone number of the lead traveler.' },
        traveler_names: { type: 'string', description: 'Full names of all travelers, comma separated, with ages for children.' },
        home_airport: { type: 'string', description: 'Airport or city they fly from.' },
        notes: { type: 'string', description: 'Dietary, medical or accessibility needs and special occasions.' },
      },
    },
  },
] as const;

type Args = Record<string, unknown>;

function toQuoteInput(a: Args): QuoteInput {
  return {
    tripCode: String(a.trip_code ?? ''),
    departureDate: String(a.departure_date ?? ''),
    adults: Number(a.adults ?? 0),
    children: a.children == null ? 0 : Number(a.children),
    infants: a.infants == null ? 0 : Number(a.infants),
    singleRooms: a.single_rooms == null ? 0 : Number(a.single_rooms),
    upgrade: a.upgrade === true,
    insurance: a.insurance === true,
    returningCustomer: a.returning_customer === true,
  };
}

export function handleQuote(args: Args) {
  return quote(toQuoteInput(args));
}

export type Booking = {
  ref: string;
  status: 'held' | 'paid';
  createdAt: string;
  holdExpiresAt: string;
  sessionId: string | null;
  tripCode: string;
  tripName: string;
  departureDate: string;
  input: QuoteInput;
  lineItems: { label: string; amountUsd: number }[];
  totalUsd: number;
  depositUsd: number;
  lead: { name: string; email: string; phone: string };
  travelerNames: string;
  homeAirport: string;
  notes: string;
  paidAt?: string;
  stripeSessionId?: string;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function handleBooking(args: Args, sessionId: string | null, now: Date = new Date()):
  | { ok: true; booking: Booking }
  | { ok: false; error: string } {
  const ref = str(args.booking_ref, 20).toUpperCase();
  if (!BOOKING_REF_PATTERN.test(ref)) return { ok: false, error: 'booking_ref must be the reference from your instructions' };
  const leadName = str(args.lead_name, 120);
  const leadEmail = str(args.lead_email, 200);
  if (!leadName) return { ok: false, error: 'lead_name is required' };
  if (!EMAIL.test(leadEmail)) return { ok: false, error: 'lead_email is not a valid email address; read it back and ask again' };

  const input = toQuoteInput(args);
  const q = quote(input);
  if (!q.ok) return q;
  const trip = findTrip(input.tripCode)!;
  const holdMs = catalog.pricing.holdHours * 3600 * 1000;
  return {
    ok: true,
    booking: {
      ref,
      status: 'held',
      createdAt: now.toISOString(),
      holdExpiresAt: new Date(now.getTime() + holdMs).toISOString(),
      sessionId,
      tripCode: trip.code,
      tripName: trip.name,
      departureDate: input.departureDate,
      input,
      lineItems: q.lineItems,
      totalUsd: q.totalUsd,
      depositUsd: q.depositUsd,
      lead: { name: leadName, email: leadEmail, phone: str(args.lead_phone, 40) },
      travelerNames: str(args.traveler_names, 500),
      homeAirport: str(args.home_airport, 80),
      notes: str(args.notes, 500),
    },
  };
}
