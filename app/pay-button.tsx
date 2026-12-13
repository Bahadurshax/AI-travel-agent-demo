'use client';

import { useState } from 'react';
import { CreditCard, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Opens Stripe Checkout (test mode) for a held booking's deposit. */
export function PayButton({ bookingRef, label, newTab = true }: { bookingRef: string; label: string; newTab?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    setBusy(true);
    setError(null);
    // Open the tab now, while the click still counts, so popup blockers allow it.
    // A new tab keeps a live call with Juno going.
    const tab = newTab ? window.open('', '_blank') : null;
    if (newTab && !tab) {
      // Leaving this page would end the call, so don't fall back to the same tab.
      setError('The browser blocked the payment tab. Allow pop-ups for this site, then press Pay again.');
      setBusy(false);
      return;
    }
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: bookingRef }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error ?? 'Could not open the payment page.');
      if (tab) {
        tab.opener = null;
        tab.location.href = data.url;
      } else if (!newTab) {
        window.location.assign(data.url);
      }
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button type="button" size="lg" onClick={pay} disabled={busy} className="h-10 w-full">
        {busy ? <Loader2 className="motion-safe:animate-spin" aria-hidden /> : <CreditCard aria-hidden />}
        {busy ? 'Opening secure payment…' : label}
      </Button>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Stripe test mode: no real payment is taken. Use test card <span className="font-mono">4242 4242 4242 4242</span>, any future
        date and CVC.
      </p>
    </div>
  );
}
