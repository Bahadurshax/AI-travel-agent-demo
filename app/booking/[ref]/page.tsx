import Link from 'next/link';
import { Suspense } from 'react';
import { io } from 'next/cache';
import { after } from 'next/server';
import { getBooking, markPaid, syncPaidBookingToSheet } from '@/lib/server/bookings.ts';
import { holdIsOpen, sessionPaysBooking, stripe } from '@/lib/server/stripe.ts';
import { BOOKING_REF_PATTERN } from '@/lib/wanderlark/customers.ts';
import { PayButton } from '../../pay-button';

const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** Confirms payment on return from Checkout, so the page is right even before the webhook lands. */
async function confirmReturn(ref: string, sessionId: string) {
  const b = getBooking(ref);
  if (!b || b.status === 'paid') return;
  try {
    const s = await stripe().checkout.sessions.retrieve(sessionId);
    if (!sessionPaysBooking(s, b)) return;
    const changed = markPaid(ref, s.id);
    if (typeof changed === 'object') after(() => syncPaidBookingToSheet(changed));
  } catch {
    // The webhook will still mark it paid.
  }
}

async function BookingDetails({ params, searchParams }: Props) {
  const { ref } = await params;
  const { session_id } = await searchParams;
  // Bookings live in server memory and the hold depends on the current time: read them per request.
  await io();
  const valid = BOOKING_REF_PATTERN.test(ref);
  if (valid && typeof session_id === 'string' && session_id.startsWith('cs_')) await confirmReturn(ref, session_id);
  const b = valid ? getBooking(ref) : undefined;

  return !b ? (
    <section className="rounded-3xl bg-white p-8 ring-1 ring-ink/10">
      <h1 className="font-display text-3xl text-ink">We could not find that booking</h1>
      <p className="mt-2 text-ink/70">Check the reference. This demo keeps bookings in memory, so they are gone after a server restart.</p>
    </section>
  ) : (
    <section className="rounded-3xl bg-white p-8 ring-1 ring-ink/10">
      <p className={`text-sm font-medium uppercase tracking-[0.14em] ${b.status === 'paid' ? 'text-emerald-700' : 'text-terracotta'}`}>
        {b.status === 'paid' ? 'Deposit paid · booking confirmed' : holdIsOpen(b) ? 'Held for you' : 'Hold expired'}
      </p>
      <h1 className="mt-1 font-display text-3xl text-ink sm:text-4xl">{b.tripName}</h1>
      <p className="mt-1 text-ink/70">
        Departs {longDate(b.departureDate)} · Reference <span className="font-mono font-semibold text-ink">{b.ref}</span>
      </p>

      <dl className="mt-6 divide-y divide-ink/10 text-sm">
        {b.lineItems.map((li) => (
          <div key={li.label} className="flex justify-between py-2">
            <dt className="text-ink/70">{li.label}</dt>
            <dd className="tabular-nums">{usd(li.amountUsd)}</dd>
          </div>
        ))}
        <div className="flex justify-between py-2 font-semibold">
          <dt>Total</dt>
          <dd className="tabular-nums">{usd(b.totalUsd)}</dd>
        </div>
        <div className="flex justify-between py-2">
          <dt>Deposit</dt>
          <dd className="tabular-nums">{usd(b.depositUsd)}</dd>
        </div>
        <div className="flex justify-between py-2">
          <dt>Balance</dt>
          <dd className="tabular-nums">{usd(b.totalUsd - b.depositUsd)}</dd>
        </div>
      </dl>

      <div className="mt-6">
        {b.status === 'paid' ? (
          <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-emerald-900">
            Thank you, {b.lead.name.split(' ')[0]}. We received your {usd(b.depositUsd)} deposit. The team will email flight options and
            your travel documents.
          </p>
        ) : holdIsOpen(b) ? (
          <>
            <PayButton bookingRef={b.ref} label={`Pay ${usd(b.depositUsd)} deposit`} newTab={false} />
            <p className="mt-3 text-sm text-ink/60">Held until {new Date(b.holdExpiresAt).toUTCString()}.</p>
          </>
        ) : (
          <p className="text-ink/70">This hold has expired. Talk to Juno to book again.</p>
        )}
      </div>
    </section>
  );
}

type Props = {
  params: Promise<{ ref: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default function BookingPage(props: Props) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-10 sm:py-14">
      <Link href="/" className="text-sm text-terracotta hover:underline">
        ← Back to Juno
      </Link>
      <Suspense
        fallback={<section className="h-80 animate-pulse rounded-3xl bg-white/60 ring-1 ring-ink/10" aria-label="Loading booking" />}
      >
        <BookingDetails {...props} />
      </Suspense>
    </main>
  );
}
