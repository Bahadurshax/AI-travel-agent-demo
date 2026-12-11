import { readFileSync } from 'node:fs';

export type Departure = { date: string; seatsLeft: number };
export type Trip = {
  code: string; name: string; country: string; nights: number; priceUsd: number;
  upgrade: string; tags: string[]; summary: string; departures: Departure[];
};
export type Pricing = {
  childAgeMin: number; childAgeMax: number; childDiscountUsd: number; singleRoomUsd: number;
  upgradeUsd: number; insuranceUsd: number; returningCustomerCreditUsd: number;
  depositPerTravelerUsd: number; maxTravelers: number; holdHours: number; balanceDueDaysBefore: number;
};
export type Catalog = {
  agency: Record<string, string>;
  pricing: Pricing;
  policies: {
    cancellation: { daysBeforeMin: number; refund: string }[];
    dateChange: string; documents: string; payment: string; accessibility: string;
  };
  trips: Trip[];
};

const url = new URL('../content/catalog.json', import.meta.url);
export const catalog: Catalog = JSON.parse(readFileSync(url, 'utf8'));

export function findTrip(code: string, cat: Catalog = catalog): Trip | undefined {
  return cat.trips.find((t) => t.code === code);
}

export function endDate(startIso: string, nights: number): string {
  const d = new Date(`${startIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + nights);
  return d.toISOString().slice(0, 10);
}
