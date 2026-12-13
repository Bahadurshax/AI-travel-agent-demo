import Link from 'next/link';
import { Suspense } from 'react';
import { io } from 'next/cache';
import { after } from 'next/server';
import { getBooking, markPaid, syncPaidBookingToSheet } from '@/lib/server/bookings.ts';
import { holdIsOpen, sessionPaysBooking, stripe } from '@/lib/server/stripe.ts';
import { BOOKING_REF_PATTERN } from '@/lib/wanderlark/customers.ts';
import { ArrowLeft, CircleCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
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
    <Card className="[--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="text-xl font-semibold tracking-tight">
          <h1>We could not find that booking</h1>
        </CardTitle>
        <CardDescription>Check the reference. This demo keeps bookings in memory, so they are gone after a server restart.</CardDescription>
      </CardHeader>
    </Card>
  ) : (
    <Card className="gap-0 [--card-spacing:--spacing(6)]">
      <CardHeader className="border-b pb-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className={b.status === 'paid' ? 'border-live/30 bg-live/10 text-live' : holdIsOpen(b) ? '' : 'border-destructive/30 text-destructive'}
          >
            {b.status === 'paid' ? 'Deposit paid · confirmed' : holdIsOpen(b) ? 'Held for you' : 'Hold expired'}
          </Badge>
          <Badge variant="secondary" className="font-mono">
            {b.ref}
          </Badge>
        </div>
        <CardTitle className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
          <h1>{b.tripName}</h1>
        </CardTitle>
        <CardDescription>Departs {longDate(b.departureDate)}</CardDescription>
      </CardHeader>
      <CardContent className="pt-6">
      <dl className="grid gap-2 text-sm">
        {b.lineItems.map((li) => (
          <div key={li.label} className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{li.label}</dt>
            <dd className="font-mono tabular-nums">{usd(li.amountUsd)}</dd>
          </div>
        ))}
        <Separator className="my-1" />
        <div className="flex justify-between gap-4 font-medium">
          <dt>Total</dt>
          <dd className="font-mono tabular-nums">{usd(b.totalUsd)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Deposit</dt>
          <dd className="font-mono tabular-nums">{usd(b.depositUsd)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Balance</dt>
          <dd className="font-mono tabular-nums">{usd(b.totalUsd - b.depositUsd)}</dd>
        </div>
      </dl>

      <div className="mt-6">
        {b.status === 'paid' ? (
          <p className="flex gap-2.5 rounded-lg border border-live/30 bg-live/10 p-4 text-sm">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-live" aria-hidden />
            Thank you, {b.lead.name.split(' ')[0]}. We received your {usd(b.depositUsd)} deposit. The team will email flight options and
            your travel documents.
          </p>
        ) : holdIsOpen(b) ? (
          <>
            <PayButton bookingRef={b.ref} label={`Pay ${usd(b.depositUsd)} deposit`} newTab={false} />
            <p className="mt-3 text-sm text-muted-foreground">Held until {new Date(b.holdExpiresAt).toUTCString()}.</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">This hold has expired. Talk to Juno to book again.</p>
        )}
      </div>
      </CardContent>
    </Card>
  );
}

type Props = {
  params: Promise<{ ref: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default function BookingPage(props: Props) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-10 sm:py-14">
      <Button asChild variant="ghost" size="sm" className="self-start">
        <Link href="/">
          <ArrowLeft aria-hidden /> Back to Juno
        </Link>
      </Button>
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" aria-label="Loading booking" />}>
        <BookingDetails {...props} />
      </Suspense>
    </main>
  );
}
