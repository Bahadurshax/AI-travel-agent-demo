'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PayButton } from './pay-button';
import type { ConversationMessage, ConversationMode, VoiceConversation } from '@spekoai/client';

type CustomerOption = { id: string; displayName: string; story: string };
type Booking = {
  ref: string;
  tripName: string;
  departureDate: string;
  lineItems: { label: string; amountUsd: number }[];
  totalUsd: number;
  depositUsd: number;
  holdExpiresAt: string;
};
type Phase = 'idle' | 'connecting' | 'live' | 'ended' | 'error';

const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function VoiceConsole({ customers }: { customers: CustomerOption[] }) {
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? 'guest');
  const [phase, setPhase] = useState<Phase>('idle');
  const [mode, setMode] = useState<ConversationMode>('listening');
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<ConversationMessage[]>([]);
  const [bookingRef, setBookingRef] = useState<string | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const conv = useRef<VoiceConversation | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // End the call if the page goes away.
  useEffect(() => () => void conv.current?.endSession(), []);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [transcript]);

  // Juno places the hold through a server tool; poll for it while the call is live and for a
  // short while after it ends either way, since the tool can finish after a drop. Stops when the
  // booking shows up, when the window passes, or when a new call starts (phase leaves these states).
  useEffect(() => {
    if (!bookingRef || booking || (phase !== 'live' && phase !== 'ended' && phase !== 'error')) return;
    let stop = false;
    const check = async () => {
      const res = await fetch(`/api/bookings/${bookingRef}`, { cache: 'no-store' }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!stop && data?.found) setBooking(data.booking);
    };
    check();
    const t = setInterval(check, 3000);
    const until = phase === 'live' ? undefined : setTimeout(() => clearInterval(t), 30_000);
    return () => { stop = true; clearInterval(t); clearTimeout(until); };
  }, [bookingRef, booking, phase]);

  const start = useCallback(async () => {
    setError(null);
    setTranscript([]);
    setBooking(null);
    setMuted(false);
    setPhase('connecting');
    try {
      const res = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not start the conversation.');
      setBookingRef(data.bookingRef);

      const { VoiceConversation, reconcileTranscript } = await import('@spekoai/client');
      conv.current = await VoiceConversation.create({
        transportToken: data.transportToken,
        transportUrl: data.transportUrl,
        onConnect: () => setPhase('live'),
        onDisconnect: (d) => {
          conv.current = null;
          setPhase(d.reason === 'error' ? 'error' : 'ended');
          if (d.reason === 'error') setError(d.message ?? 'The call dropped.');
        },
        onModeChange: setMode,
        onMessage: (m) => setTranscript((prev) => reconcileTranscript(prev, m)),
        onError: (e) => console.warn('Speko:', e.message),
      });
      setPhase('live');
    } catch (e) {
      conv.current = null;
      setPhase('error');
      const msg = e instanceof Error ? e.message : String(e);
      setError(/microphone|permission|NotAllowed/i.test(msg) ? 'Juno needs your microphone. Allow it in the browser and try again.' : msg);
    }
  }, [customerId]);

  const end = useCallback(async () => {
    await conv.current?.endSession();
    conv.current = null;
    setPhase('ended');
  }, []);

  const toggleMute = useCallback(async () => {
    if (!conv.current) return;
    await conv.current.setMicMuted(!muted);
    setMuted(!muted);
  }, [muted]);

  const live = phase === 'live';
  const busy = phase === 'connecting';
  const statusText =
    phase === 'connecting' ? 'Connecting…'
    : live ? (muted ? 'You are muted' : mode === 'speaking' ? 'Juno is speaking' : 'Listening…')
    : phase === 'ended' ? 'Call ended'
    : phase === 'error' ? 'Could not connect'
    : 'Ready when you are';

  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="flex flex-col gap-6 rounded-3xl bg-white/70 p-6 ring-1 ring-ink/10 backdrop-blur">
        <fieldset disabled={live || busy} className="flex flex-col gap-3">
          <legend className="mb-3 text-sm font-medium uppercase tracking-[0.14em] text-ink/60">Who is Juno talking to?</legend>
          {customers.map((c) => (
            <label
              key={c.id}
              className={`cursor-pointer rounded-2xl border px-4 py-3 transition has-[:checked]:border-terracotta has-[:checked]:bg-terracotta/5 has-[:disabled]:cursor-not-allowed ${
                customerId === c.id ? 'border-terracotta' : 'border-ink/10 hover:border-ink/30'
              }`}
            >
              <input type="radio" name="customer" value={c.id} checked={customerId === c.id} onChange={() => setCustomerId(c.id)} className="sr-only" />
              <span className="block font-medium text-ink">{c.displayName}</span>
              <span className="block text-sm text-ink/65">{c.story}</span>
            </label>
          ))}
        </fieldset>

        <div className="flex flex-col items-center gap-4 pt-2">
          <button
            type="button"
            onClick={live ? end : start}
            disabled={busy}
            aria-label={live ? 'End the call' : 'Talk to Juno'}
            className={`relative grid size-32 place-items-center rounded-full text-lg font-semibold text-sand shadow-lg transition focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-terracotta disabled:opacity-70 ${
              live ? 'bg-ink hover:bg-ink/90' : 'bg-terracotta hover:bg-terracotta/90'
            }`}
          >
            {live && mode === 'speaking' && <span className="absolute inset-0 motion-safe:animate-ping rounded-full bg-terracotta/30" aria-hidden />}
            <span className="relative">{live ? 'End call' : busy ? '…' : 'Talk to Juno'}</span>
          </button>
          <p className="text-sm text-ink/70" role="status" aria-live="polite">{statusText}</p>
          {live && (
            <button type="button" onClick={toggleMute} className="rounded-full border border-ink/20 px-4 py-1.5 text-sm text-ink hover:bg-ink/5">
              {muted ? 'Unmute' : 'Mute'}
            </button>
          )}
          {error && <p className="rounded-xl bg-red-50 px-4 py-2 text-sm text-red-800" role="alert">{error}</p>}
          <p className="text-center text-xs text-ink/50">Juno is an AI. Conversations are recorded for this demo.</p>
        </div>
      </div>

      <div className="flex flex-col gap-4 lg:min-h-[28rem]">
        <div ref={scroller} className="min-h-48 flex-1 overflow-y-auto rounded-3xl bg-ink p-6 text-sand" style={{ maxHeight: '32rem' }}>
          {transcript.length === 0 ? (
            <p className="text-sand/50">
              {phase === 'idle' || phase === 'error' ? 'Pick a customer and press Talk. Juno opens the conversation; the transcript appears here.' : 'Waiting for the first words…'}
            </p>
          ) : (
            <ol className="flex flex-col gap-3">
              {transcript.map((m, i) => (
                <li key={m.segmentId ?? i} className={`max-w-[85%] rounded-2xl px-4 py-2 ${m.source === 'agent' ? 'self-start bg-sand/10' : 'self-end bg-terracotta/80'} ${m.isFinal ? '' : 'opacity-70'}`}>
                  <span className="mb-0.5 block text-[0.7rem] uppercase tracking-wider text-sand/50">{m.source === 'agent' ? 'Juno' : 'You'}</span>
                  {m.text}
                </li>
              ))}
            </ol>
          )}
        </div>

        {booking && (
          <article className="rounded-3xl bg-white p-6 ring-2 ring-terracotta" aria-live="polite">
            <p className="text-sm font-medium uppercase tracking-[0.14em] text-terracotta">Booking held</p>
            <h3 className="mt-1 font-display text-2xl text-ink">{booking.tripName}</h3>
            <p className="text-ink/70">Departs {longDate(booking.departureDate)} · Reference <span className="font-mono font-semibold text-ink">{booking.ref}</span></p>
            <dl className="mt-4 divide-y divide-ink/10 text-sm">
              {booking.lineItems.map((li) => (
                <div key={li.label} className="flex justify-between py-1.5"><dt className="text-ink/70">{li.label}</dt><dd className="tabular-nums">{usd(li.amountUsd)}</dd></div>
              ))}
              <div className="flex justify-between py-2 font-semibold"><dt>Total</dt><dd className="tabular-nums">{usd(booking.totalUsd)}</dd></div>
              <div className="flex justify-between py-2"><dt>Deposit due now</dt><dd className="tabular-nums">{usd(booking.depositUsd)}</dd></div>
            </dl>
            <div className="mt-4">
              <PayButton bookingRef={booking.ref} label={`Pay ${usd(booking.depositUsd)} deposit`} />
            </div>
            <a href={`/booking/${booking.ref}`} target="_blank" rel="noopener" className="mt-2 inline-block text-sm text-terracotta hover:underline">
              Open booking page
            </a>
            <p className="mt-2 text-xs text-ink/50">Held until {new Date(booking.holdExpiresAt).toLocaleString()}.</p>
          </article>
        )}
      </div>
    </section>
  );
}
