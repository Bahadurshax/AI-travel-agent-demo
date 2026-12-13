'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, CircleCheck, Clock, ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { PayButton } from '../pay-button';

export type Booking = {
  ref: string;
  tripName: string;
  departureDate: string;
  lineItems: { label: string; amountUsd: number }[];
  totalUsd: number;
  depositUsd: number;
  holdExpiresAt: string;
  status: 'held' | 'paid';
  /** Set by the page when the hold's time has passed. */
  expired?: boolean;
};

export const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function useHoldLeft(until: string) {
  // The clock is read only in timers, so nothing time-based runs while rendering.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  if (now === null) return 'Held';
  const ms = new Date(until).getTime() - now;
  if (ms <= 0) return 'Hold expired';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m left on hold` : `${m}m left on hold`;
}

/** The held booking. Appears the moment Juno's booking tool finishes. */
export function BookingCard({ booking }: { booking: Booking }) {
  const holdLeft = useHoldLeft(booking.holdExpiresAt);
  const paid = booking.status === 'paid';
  const open = !paid && !booking.expired;
  return (
    <Card aria-labelledby="booking-title" className="gap-0 py-0 [--card-spacing:--spacing(5)] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2">
      <CardHeader className="py-5">
        <CardTitle id="booking-title" className="text-lg font-semibold tracking-tight">
          {booking.tripName}
        </CardTitle>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <CalendarDays className="size-3.5" aria-hidden /> Departs {longDate(booking.departureDate)}
        </p>
        <CardAction className="flex items-center gap-1.5">
          <Badge
            variant="outline"
            className={open || paid ? 'border-live/30 bg-live/10 text-live' : 'border-destructive/30 text-destructive'}
          >
            {open || paid ? <CircleCheck aria-hidden /> : null}
            {paid ? 'Deposit paid' : open ? 'Held' : 'Hold expired'}
          </Badge>
          <Badge variant="outline" className="font-mono text-xs">
            <span className="sr-only">Reference </span>
            {booking.ref}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="pb-5">
        <dl className="grid gap-2 text-sm">
          {booking.lineItems.map((li) => (
            <div key={li.label} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{li.label}</dt>
              <dd className="font-mono tabular-nums">{usd(li.amountUsd)}</dd>
            </div>
          ))}
          <Separator className="my-1" />
          <div className="flex justify-between gap-4 font-medium">
            <dt>Total</dt>
            <dd className="font-mono tabular-nums">{usd(booking.totalUsd)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{paid ? 'Deposit paid' : 'Deposit due now'}</dt>
            <dd className="font-mono font-semibold tabular-nums">{usd(booking.depositUsd)}</dd>
          </div>
        </dl>
        {open && (
          <div className="mt-5">
            <PayButton bookingRef={booking.ref} label={`Pay ${usd(booking.depositUsd)} deposit`} />
          </div>
        )}
      </CardContent>
      <CardFooter className="justify-between gap-2 py-3 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          {open && (
            <>
              <Clock className="size-3.5" aria-hidden /> {holdLeft}
            </>
          )}
        </span>
        <Button asChild variant="link" size="sm" className="h-auto px-0">
          <a href={`/booking/${booking.ref}`} target="_blank" rel="noopener">
            Booking page <ExternalLink aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Button>
      </CardFooter>
    </Card>
  );
}
