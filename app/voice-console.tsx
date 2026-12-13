'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PayButton } from './pay-button';
import { RemoteVoiceMeter, StreamingTurn } from './showcase-turn';
import type { ConversationMessage, ConversationMode, VoiceConversation } from '@spekoai/client';

type CustomerOption = { id: string; displayName: string; story: string; speakerName: string };
type TalkMode = 'mic' | 'ai';
type Booking = {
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
type Phase = 'idle' | 'connecting' | 'live' | 'ended' | 'error';

/** What the customer's next reply answers: every line so far, final or not. */
const replyInput = (t: readonly ConversationMessage[]) => t.map((m) => `${m.source}:${m.isFinal ? 1 : 0}:${m.text}`).join('\n');

const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

const MAX_AI_TURNS = 40;
// The customer answers only after Juno's audio has been silent this long. Speko's speaking
// signal is not used for this: it can flip to "listening" between her sentences.
const JUNO_QUIET_MS = 800;
// If her audio cannot be measured, estimate when her line ends from its length instead.
const JUNO_WORDS_PER_SECOND = 2.2;
// A line whose audio was never heard is released this long after its estimated end.
const JUNO_UNHEARD_GRACE_MS = 4000;
// The showcase endpoint accepts at most 80 lines; older lines are left out of the request
// (the page still shows them all).
const SHOWCASE_HISTORY_LINES = 80;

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

  // Showcase mode: an AI plays the customer.
  const [talkMode, setTalkMode] = useState<TalkMode>('mic');
  const [aiState, setAiState] = useState<'idle' | 'thinking' | 'speaking'>('idle');
  const audioCtx = useRef<AudioContext | null>(null);
  // The customer's next reply, prepared while Juno is still speaking; `key` is the transcript
  // length it answers, so a newer Juno line makes it stale.
  const nextTurn = useRef<{ key: string; turn: StreamingTurn } | null>(null);
  const aiBusy = useRef(false);
  const aiTurns = useRef(0);
  const aiDone = useRef(false);
  const transcriptRef = useRef<ConversationMessage[]>([]);
  // When each of Juno's lines first showed up, to estimate when she finishes saying it.
  const agentLineSeen = useRef(new Map<string, number>());
  const voiceMeter = useRef<RemoteVoiceMeter | null>(null);
  // Each press of Start is one attempt; callbacks from an older attempt are ignored.
  const attempt = useRef(0);
  // How the current (or last) call's lines are labeled, fixed when it starts.
  const [callLabels, setCallLabels] = useState<{ ai: boolean; speaker: string }>({ ai: false, speaker: 'Customer' });
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);
  const speakerName = customers.find((c) => c.id === customerId)?.speakerName ?? 'Customer';

  // End the call if the page goes away.
  useEffect(
    () => () => {
      attempt.current++;
      nextTurn.current?.turn.cancel();
      voiceMeter.current?.stop();
      void conv.current?.endSession();
    },
    [],
  );

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [transcript]);

  // Juno places the hold through a server tool; poll for it while the call is live and for a
  // short while after it ends either way, since the tool can finish after a drop. Once the hold
  // shows up, keep refreshing it until it is paid or expires, so the card shows its real state.
  const bookingFound = booking !== null;
  const bookingSettled = booking !== null && (booking.status === 'paid' || booking.expired === true);
  useEffect(() => {
    if (!bookingRef || bookingSettled) return;
    if (!bookingFound && phase !== 'live' && phase !== 'ended' && phase !== 'error') return;
    let stop = false;
    const check = async () => {
      const res = await fetch(`/api/bookings/${bookingRef}`, { cache: 'no-store' }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (stop || !data?.found) return;
      const b = data.booking as Booking;
      setBooking({ ...b, expired: b.status !== 'paid' && Date.parse(b.holdExpiresAt) <= Date.now() });
    };
    check();
    const t = setInterval(check, 3000);
    const until = bookingFound || phase === 'live' ? undefined : setTimeout(() => clearInterval(t), 30_000);
    return () => { stop = true; clearInterval(t); clearTimeout(until); };
  }, [bookingRef, bookingFound, bookingSettled, phase]);

  const start = useCallback(async () => {
    const id = ++attempt.current;
    const current = () => attempt.current === id;
    setCallLabels({ ai: talkMode === 'ai', speaker: speakerName });
    setError(null);
    setTranscript([]);
    setBooking(null);
    setBookingRef(null);
    setMuted(false);
    setPhase('connecting');
    nextTurn.current?.turn.cancel();
    nextTurn.current = null;
    agentLineSeen.current.clear();
    aiBusy.current = false;
    aiTurns.current = 0;
    aiDone.current = false;
    setAiState('idle');
    // Created inside the click so the browser lets it play sound.
    if (talkMode === 'ai') audioCtx.current ??= new AudioContext();
    voiceMeter.current?.stop();
    voiceMeter.current = talkMode === 'ai' && audioCtx.current ? new RemoteVoiceMeter(audioCtx.current) : null;
    const meter = voiceMeter.current;
    meter?.start();
    try {
      const res = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not start the conversation.');
      if (!current()) return;
      setBookingRef(data.bookingRef);

      const { VoiceConversation, reconcileTranscript } = await import('@spekoai/client');
      const pending = VoiceConversation.create({
        transportToken: data.transportToken,
        transportUrl: data.transportUrl,
        // Showcase mode needs no microphone: the AI customer's words reach Juno as text.
        micEnabled: talkMode !== 'ai',
        onConnect: () => {
          if (current()) setPhase('live');
        },
        onDisconnect: (d) => {
          if (!current()) return;
          conv.current = null;
          meter?.stop();
          // Like end(): no more customer audio once the call is gone.
          aiDone.current = true;
          nextTurn.current?.turn.cancel();
          nextTurn.current = null;
          setPhase(d.reason === 'error' ? 'error' : 'ended');
          if (d.reason === 'error') setError(d.message ?? 'The call dropped.');
        },
        onModeChange: (m) => {
          if (current()) setMode(m);
        },
        // In showcase mode the AI customer's lines are added by this page.
        onMessage: (m) => {
          if (!current() || (talkMode === 'ai' && m.source === 'user')) return;
          if (m.source === 'agent' && m.segmentId && !agentLineSeen.current.has(m.segmentId)) {
            agentLineSeen.current.set(m.segmentId, Date.now());
          }
          setTranscript((prev) => reconcileTranscript(prev, m));
        },
        onError: (e) => console.warn('Speko:', e.message),
      });
      // Microphone mode waits as long as the browser's permission prompt takes. Showcase mode
      // asks for nothing, so a call that has not connected in 25 seconds is given up.
      let c: VoiceConversation;
      try {
        c = talkMode === 'ai' ? await withTimeout(pending, 25_000, 'Could not connect the call. Try again.') : await pending;
      } catch (e) {
        // If it connects after we gave up, hang up so no call is left running.
        pending.then((late) => late.endSession()).catch(() => {});
        throw e;
      }
      if (!current()) {
        // A newer attempt (or leaving the page) replaced this one.
        void c.endSession();
        return;
      }
      conv.current = c;
      setPhase('live');
    } catch (e) {
      if (!current()) return;
      meter?.stop();
      conv.current = null;
      setPhase('error');
      const msg = e instanceof Error ? e.message : String(e);
      setError(/microphone|permission|NotAllowed/i.test(msg) ? 'Juno needs your microphone. Allow it in the browser and try again.' : msg);
    }
  }, [customerId, talkMode, speakerName]);

  const end = useCallback(async () => {
    attempt.current++;
    aiDone.current = true;
    nextTurn.current?.turn.cancel();
    nextTurn.current = null;
    voiceMeter.current?.stop();
    await conv.current?.endSession();
    conv.current = null;
    setPhase('ended');
  }, []);

  const toggleMute = useCallback(async () => {
    if (!conv.current) return;
    await conv.current.setMicMuted(!muted);
    setMuted(!muted);
  }, [muted]);

  // Showcase mode, step 1: as soon as Juno's words are final (her audio is usually still
  // playing), start preparing the customer's reply. A newer Juno line replaces it.
  useEffect(() => {
    if (talkMode !== 'ai' || phase !== 'live' || aiBusy.current || aiDone.current) return;
    const last = transcript.at(-1);
    const pending = nextTurn.current;
    if (!last || last.source !== 'agent' || !last.isFinal) {
      // Juno is still mid-sentence: anything prepared is for an older line.
      if (pending && !pending.turn.isPlaying && last?.source === 'agent') {
        pending.turn.cancel();
        nextTurn.current = null;
      }
      return;
    }
    const key = replyInput(transcript);
    if (pending?.key === key || !audioCtx.current) return;
    pending?.turn.cancel();
    if (aiTurns.current >= MAX_AI_TURNS) return;
    const lines = transcript
      .filter((m) => m.isFinal && m.text.trim())
      .map((m) => ({ source: m.source === 'agent' ? 'agent' : 'customer', text: m.text }))
      .slice(-SHOWCASE_HISTORY_LINES);
    const segmentId = `ai-${aiTurns.current + 1}`;
    const turn = new StreamingTurn(audioCtx.current, { customerId, lines }, (spoken) =>
      setTranscript((prev) => {
        const rest = prev.filter((m) => m.segmentId !== segmentId);
        return [...rest, { source: 'user', text: spoken, isFinal: true, segmentId }];
      }),
    );
    nextTurn.current = { key, turn };
    // aiState: re-check when the customer finishes, in case Juno's reply already arrived meanwhile.
  }, [talkMode, phase, transcript, customerId, aiState]);

  // Step 2: once Juno has really stopped talking, the customer speaks. The words go to Juno
  // just before the customer finishes, so she is already thinking when they stop.
  useEffect(() => {
    if (talkMode !== 'ai' || phase !== 'live' || aiBusy.current) return;
    const last = transcript.at(-1);
    if (!last || last.source !== 'agent' || !last.isFinal) return;
    const seen = (last.segmentId && agentLineSeen.current.get(last.segmentId)) || Date.now();
    const words = last.text.trim().split(/\s+/).length;
    const estimatedEnd = seen + (words / JUNO_WORDS_PER_SECOND) * 1000;
    // Juno is done when her audio has been quiet for a moment, and that quiet comes after this
    // line started (her text can arrive before her voice does). Without a measurable stream,
    // fall back to the length estimate.
    const junoDone = () => {
      const now = Date.now();
      const meter = voiceMeter.current;
      if (!meter?.hasSource) return now >= estimatedEnd + JUNO_QUIET_MS;
      if (now - meter.lastLoudAt < JUNO_QUIET_MS) return false;
      // Her voice started up around when this line appeared, then stopped: she is done.
      if (meter.lastOnsetAt >= seen - 1000) return true;
      // Audio heard after the line appeared, but its start was earlier (maybe the end of her
      // previous line): only trust it once this line has had time to be said.
      if (meter.lastLoudAt >= seen) return now >= estimatedEnd + JUNO_QUIET_MS;
      // This line was never heard (for example her speech failed): wait well past its estimate.
      return now >= estimatedEnd + JUNO_UNHEARD_GRACE_MS;
    };
    const junoTalking = () => {
      const meter = voiceMeter.current;
      return !!meter?.hasSource && Date.now() - meter.lastLoudAt < JUNO_QUIET_MS;
    };

    let stopped = false;
    const timer = setInterval(async () => {
      const c = conv.current;
      if (stopped || !c || aiBusy.current || !junoDone()) return;
      const call = attempt.current;
      const sameCall = () => attempt.current === call && conv.current === c;
      clearInterval(timer);
      if (aiDone.current || aiTurns.current >= MAX_AI_TURNS) {
        // The customer said goodbye (or the call ran long) and Juno has answered: hang up.
        void end();
        return;
      }
      const pending = nextTurn.current;
      if (!pending || pending.key !== replyInput(transcriptRef.current)) return;
      aiBusy.current = true;
      setAiState('thinking');
      try {
        const ok = await pending.turn.ready();
        if (!sameCall() || nextTurn.current !== pending) return;
        if (pending.turn.error) throw new Error(pending.turn.error);
        if (!ok) {
          aiDone.current = true;
          void end();
          return;
        }
        // If Juno started talking again while the reply was getting ready, let her finish.
        while (junoTalking()) {
          await new Promise((r) => setTimeout(r, 100));
          if (!sameCall() || nextTurn.current !== pending) return;
        }
        // The transcript changed while the reply was prepared: it answers an older state. Drop
        // it; a fresh one is prepared once this turn is released.
        if (pending.key !== replyInput(transcriptRef.current)) {
          pending.turn.cancel();
          return;
        }
        aiTurns.current += 1;
        setAiState('speaking');
        let sent: Promise<void> | undefined;
        const played = await pending.turn.play((text) => {
          if (sameCall()) sent = c.sendChatMessage(text);
        });
        if (!played || !sameCall()) return;
        if (pending.turn.error) throw new Error(pending.turn.error);
        if (sent) await sent;
        aiDone.current = pending.turn.done;
      } catch (e) {
        if (!sameCall()) return;
        setError(`${e instanceof Error ? e.message : String(e)} The showcase stopped; end the call or start again.`);
        aiDone.current = true;
      } finally {
        if (nextTurn.current === pending) nextTurn.current = null;
        if (attempt.current === call) {
          aiBusy.current = false;
          setAiState('idle');
        }
      }
    }, 100);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [talkMode, phase, transcript, end, aiState]);

  const live = phase === 'live';
  const busy = phase === 'connecting';
  const statusText =
    phase === 'connecting' ? 'Connecting…'
    : live && talkMode === 'ai'
      ? (aiState === 'speaking' ? `${speakerName} is speaking` : aiState === 'thinking' ? `${speakerName} is thinking…` : mode === 'speaking' ? 'Juno is speaking' : 'Juno is thinking…')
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

        <fieldset disabled={live || busy} className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium uppercase tracking-[0.14em] text-ink/60">Who speaks for the customer?</legend>
          <div className="grid grid-cols-2 gap-2">
            {([
              ['mic', 'You', 'Talk to Juno with your microphone.'],
              ['ai', 'AI customer', `${speakerName} talks with Juno on their own. Just listen.`],
            ] as const).map(([value, title, hint]) => (
              <label
                key={value}
                className={`cursor-pointer rounded-2xl border px-3 py-2 text-sm transition has-[:disabled]:cursor-not-allowed ${
                  talkMode === value ? 'border-terracotta bg-terracotta/5' : 'border-ink/10 hover:border-ink/30'
                }`}
              >
                <input type="radio" name="talk-mode" value={value} checked={talkMode === value} onChange={() => setTalkMode(value)} className="sr-only" />
                <span className="block font-medium text-ink">{title}</span>
                <span className="block text-ink/65">{hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col items-center gap-4 pt-2">
          <button
            type="button"
            onClick={live ? end : start}
            disabled={busy}
            aria-label={live ? 'End the call' : talkMode === 'ai' ? 'Start the showcase call' : 'Talk to Juno'}
            className={`relative grid size-32 place-items-center rounded-full text-lg font-semibold text-sand shadow-lg transition focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-terracotta disabled:opacity-70 ${
              live ? 'bg-ink hover:bg-ink/90' : 'bg-terracotta hover:bg-terracotta/90'
            }`}
          >
            {live && (mode === 'speaking' || aiState === 'speaking') && <span className="absolute inset-0 motion-safe:animate-ping rounded-full bg-terracotta/30" aria-hidden />}
            <span className="relative">{live ? 'End call' : busy ? '…' : talkMode === 'ai' ? 'Start showcase' : 'Talk to Juno'}</span>
          </button>
          <p className="text-sm text-ink/70" role="status" aria-live="polite">{statusText}</p>
          {live && talkMode === 'mic' && (
            <button type="button" onClick={toggleMute} className="rounded-full border border-ink/20 px-4 py-1.5 text-sm text-ink hover:bg-ink/5">
              {muted ? 'Unmute' : 'Mute'}
            </button>
          )}
          {error && <p className="rounded-xl bg-red-50 px-4 py-2 text-sm text-red-800" role="alert">{error}</p>}
          <p className="text-center text-xs text-ink/50">
            Juno is an AI. Conversations are recorded for this demo.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-4 lg:min-h-[28rem]">
        <div ref={scroller} className="min-h-48 flex-1 overflow-y-auto rounded-3xl bg-ink p-6 text-sand" style={{ maxHeight: '32rem' }}>
          {transcript.length === 0 ? (
            <p className="text-sand/50">
              {phase === 'idle' || phase === 'error'
                ? talkMode === 'ai'
                  ? 'Pick a customer and press Start showcase. Juno and the AI customer talk on their own; the transcript appears here.'
                  : 'Pick a customer and press Talk. Juno opens the conversation; the transcript appears here.'
                : 'Waiting for the first words…'}
            </p>
          ) : (
            <ol className="flex flex-col gap-3">
              {transcript.map((m, i) => (
                <li key={m.segmentId ?? i} className={`max-w-[85%] rounded-2xl px-4 py-2 ${m.source === 'agent' ? 'self-start bg-sand/10' : 'self-end bg-terracotta/80'} ${m.isFinal ? '' : 'opacity-70'}`}>
                  <span className="mb-0.5 block text-[0.7rem] uppercase tracking-wider text-sand/50">{m.source === 'agent' ? 'Juno' : callLabels.ai ? callLabels.speaker : 'You'}</span>
                  {m.text}
                </li>
              ))}
            </ol>
          )}
        </div>

        {booking && (
          <article className="rounded-3xl bg-white p-6 ring-2 ring-terracotta" aria-live="polite">
            <p className="text-sm font-medium uppercase tracking-[0.14em] text-terracotta">
              {booking.status === 'paid' ? 'Deposit paid' : booking.expired ? 'Hold expired' : 'Booking held'}
            </p>
            <h3 className="mt-1 font-display text-2xl text-ink">{booking.tripName}</h3>
            <p className="text-ink/70">Departs {longDate(booking.departureDate)} · Reference <span className="font-mono font-semibold text-ink">{booking.ref}</span></p>
            <dl className="mt-4 divide-y divide-ink/10 text-sm">
              {booking.lineItems.map((li) => (
                <div key={li.label} className="flex justify-between py-1.5"><dt className="text-ink/70">{li.label}</dt><dd className="tabular-nums">{usd(li.amountUsd)}</dd></div>
              ))}
              <div className="flex justify-between py-2 font-semibold"><dt>Total</dt><dd className="tabular-nums">{usd(booking.totalUsd)}</dd></div>
              <div className="flex justify-between py-2"><dt>Deposit due now</dt><dd className="tabular-nums">{usd(booking.depositUsd)}</dd></div>
            </dl>
            {booking.status === 'held' && !booking.expired && (
              <div className="mt-4">
                <PayButton bookingRef={booking.ref} label={`Pay ${usd(booking.depositUsd)} deposit`} />
              </div>
            )}
            <a href={`/booking/${booking.ref}`} target="_blank" rel="noopener" className="mt-2 inline-block text-sm text-terracotta hover:underline">
              Open booking page
            </a>
            {booking.status === 'held' && !booking.expired && (
              <p className="mt-2 text-xs text-ink/50">Held until {new Date(booking.holdExpiresAt).toLocaleString()}.</p>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
