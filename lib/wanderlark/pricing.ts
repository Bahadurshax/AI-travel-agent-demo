import { catalog, findTrip, type Catalog } from './catalog.ts';

export type QuoteInput = {
  tripCode: string;
  departureDate: string;
  adults: number;
  children?: number;
  infants?: number;
  singleRooms?: number;
  upgrade?: boolean;
  insurance?: boolean;
  returningCustomer?: boolean;
};

export type LineItem = { label: string; amountUsd: number };

export type Quote =
  | { ok: true; lineItems: LineItem[]; totalUsd: number; depositUsd: number; travelers: number }
  | { ok: false; error: string };

/** Recompute a booking price from the catalog. This is the source of truth for every charge. */
export function quote(input: QuoteInput, cat: Catalog = catalog): Quote {
  const p = cat.pricing;
  const trip = findTrip(input.tripCode, cat);
  if (!trip) return { ok: false, error: `Unknown trip ${input.tripCode}` };
  const dep = trip.departures.find((d) => d.date === input.departureDate);
  if (!dep) return { ok: false, error: `No ${trip.code} departure on ${input.departureDate}` };

  const adults = input.adults;
  const children = input.children ?? 0;
  const infants = input.infants ?? 0;
  const singleRooms = input.singleRooms ?? 0;
  for (const [k, v] of Object.entries({ adults, children, infants, singleRooms })) {
    if (!Number.isInteger(v) || v < 0) return { ok: false, error: `${k} must be a whole number of 0 or more` };
  }
  if (adults < 1) return { ok: false, error: 'At least 1 adult is required' };
  if (infants > adults) return { ok: false, error: 'At most 1 infant per adult' };
  const seated = adults + children;
  if (seated + infants > p.maxTravelers) return { ok: false, error: `At most ${p.maxTravelers} travelers per booking` };
  if (seated > dep.seatsLeft) return { ok: false, error: `Only ${dep.seatsLeft} seats left on ${dep.date}` };
  if (singleRooms > seated) return { ok: false, error: 'More single rooms than travelers' };

  const items: LineItem[] = [];
  const add = (label: string, amountUsd: number) => { if (amountUsd !== 0) items.push({ label, amountUsd }); };
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  add(`${plural(adults, 'adult', 'adults')} x $${trip.priceUsd}`, adults * trip.priceUsd);
  add(`${plural(children, 'child', 'children')} x $${trip.priceUsd - p.childDiscountUsd}`, children * (trip.priceUsd - p.childDiscountUsd));
  if (infants) items.push({ label: `${plural(infants, 'infant', 'infants')}, free`, amountUsd: 0 });
  add(`${plural(singleRooms, 'single room', 'single rooms')} x $${p.singleRoomUsd}`, singleRooms * p.singleRoomUsd);
  if (input.upgrade) add(`Upgrade (${trip.upgrade}) x ${seated}`, seated * p.upgradeUsd);
  if (input.insurance) add(`Travel insurance x ${seated}`, seated * p.insuranceUsd);
  if (input.returningCustomer) add('Returning-customer credit', -p.returningCustomerCreditUsd);

  const totalUsd = items.reduce((s, i) => s + i.amountUsd, 0);
  return { ok: true, lineItems: items, totalUsd, depositUsd: seated * p.depositPerTravelerUsd, travelers: seated + infants };
}

/** Trip price for 1 to 4 adults with no add-ons. Goes into the prompt so common quotes need no arithmetic. */
export function priceLadder(tripCode: string, cat: Catalog = catalog): number[] {
  const trip = findTrip(tripCode, cat);
  if (!trip) throw new Error(`Unknown trip ${tripCode}`);
  return [1, 2, 3, 4].map((n) => n * trip.priceUsd);
}
