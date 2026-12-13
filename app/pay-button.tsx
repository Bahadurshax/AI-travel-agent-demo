'use client';

import { useState } from 'react';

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
      <button
        type="button"
        onClick={pay}
        disabled={busy}
        className="w-full rounded-full bg-terracotta px-5 py-3 font-semibold text-sand transition hover:bg-terracotta/90 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-terracotta disabled:opacity-60"
      >
        {busy ? 'Opening secure payment…' : label}
      </button>
      {error && <p className="text-sm text-red-800" role="alert">{error}</p>}
      <p className="text-xs text-ink/50">Stripe test mode: use card 4242 4242 4242 4242, any future date, any CVC.</p>
    </div>
  );
}
