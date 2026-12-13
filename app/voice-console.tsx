'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RemoteVoiceMeter, StreamingTurn } from './showcase-turn';
import type { ConversationMessage, ConversationMode, VoiceConversation } from '@spekoai/client';
import { Headphones, Loader2, PhoneOff, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { CallPanel, type Phase } from './console/call-panel';
import type { OrbState } from './console/voice-orb';
import { CustomerPicker, type CustomerOption } from './console/customer-picker';
import { Transcript } from './console/transcript';
import { BookingCard, type Booking } from './console/booking-card';
import type { ToolActivity } from '@/lib/server/tool-activity';

/** What the customer's next reply answers: every line so far, final or not. */
const replyInput = (t: readonly ConversationMessage[]) => t.map((m) => `${m.source}:${m.isFinal ? 1 : 0}:${m.text}`).join('\n');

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
// How often the page asks which tools Juno is using, during a call.
const TOOL_POLL_MS = 700;

export function VoiceConsole({ customers }: { customers: CustomerOption[] }) {
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? 'guest');
  const [phase, setPhase] = useState<Phase>('idle');
  const [mode, setMode] = useState<ConversationMode>('listening');
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<ConversationMessage[]>([]);
  const [bookingRef, setBookingRef] = useState<string | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const conv = useRef<VoiceConversation | null>(null);
  const [liveSince, setLiveSince] = useState<number | null>(null);
  // Bumped per call, so the transcript's scroll state starts fresh.
  const [callNo, setCallNo] = useState(0);

  // Showcase mode: an AI plays the customer.
  const [aiState, setAiState] = useState<'idle' | 'thinking' | 'speaking'>('idle');
  const audioCtx = useRef<AudioContext | null>(null);
  const voiceMeter = useRef<RemoteVoiceMeter | null>(null);
  // The AI customer's voice goes through this, so the orb can follow its loudness.
  const customerBus = useRef<{ input: GainNode; analyser: AnalyserNode } | null>(null);
  // Tool calls Juno made in this call, and where in the transcript each one happened.
  const [tools, setTools] = useState<(ToolActivity & { at: number })[]>([]);
  const toolAnchors = useRef(new Map<number, number>());
  // The newest tool call, shown by the orb for a moment even if it finished instantly.
  const [flashTool, setFlashTool] = useState<number | null>(null);
  // The customer's next reply, prepared while Juno is still speaking; `key` is the transcript
  // length it answers, so a newer Juno line makes it stale.
  const nextTurn = useRef<{ key: string; turn: StreamingTurn } | null>(null);
  const aiBusy = useRef(false);
  const aiTurns = useRef(0);
  const aiDone = useRef(false);
  const transcriptRef = useRef<ConversationMessage[]>([]);
  // When each of Juno's lines first showed up, to estimate when she finishes saying it.
  const agentLineSeen = useRef(new Map<string, number>());
  // Each press of Start is one attempt; callbacks from an older attempt are ignored.
  const attempt = useRef(0);
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);
  const speakerName = customers.find((c) => c.id === customerId)?.speakerName ?? 'Customer';
  // The customer's name on the current (or last) call's lines, fixed when it starts.
  const [callSpeaker, setCallSpeaker] = useState(speakerName);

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

  // Juno's tools run on this server; poll what they are doing so the page can show it.
  useEffect(() => {
    if (!bookingRef || (phase !== 'live' && phase !== 'ended' && phase !== 'error')) return;
    let stop = false;
    // One request at a time, so an older answer never replaces a newer one.
    let inFlight = false;
    const check = async () => {
      if (inFlight) return;
      inFlight = true;
      const res = await fetch(`/api/calls/${bookingRef}/tools`, { cache: 'no-store' }).catch(() => null);
      const data = await res?.json().catch(() => null);
      inFlight = false;
      if (stop || !Array.isArray(data?.activity)) return;
      const anchors = toolAnchors.current;
      for (const a of data.activity as ToolActivity[]) {
        if (anchors.has(a.id)) continue;
        anchors.set(a.id, transcriptRef.current.length);
        setFlashTool(a.id);
      }
      const fresh = (data.activity as ToolActivity[]).map((a) => ({ ...a, at: anchors.get(a.id) ?? 0 }));
      // Merge by id: update what came back, keep older calls the server no longer lists.
      setTools((prev) => {
        const byId = new Map(prev.map((t) => [t.id, t]));
        for (const a of fresh) byId.set(a.id, a);
        const next = [...byId.values()].sort((x, y) => x.id - y.id);
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    };
    check();
    const t = setInterval(check, TOOL_POLL_MS);
    const until = phase === 'live' ? undefined : setTimeout(() => clearInterval(t), 10_000);
    return () => { stop = true; clearInterval(t); clearTimeout(until); };
  }, [bookingRef, phase]);

  const flashed = tools.find((t) => t.id === flashTool) ?? null;
  // Let a finished tool call stay on screen for a moment, so a fast one is still seen.
  useEffect(() => {
    if (!flashed || flashed.status === 'running') return;
    const t = setTimeout(() => setFlashTool((id) => (id === flashed.id ? null : id)), 2500);
    return () => clearTimeout(t);
  }, [flashed]);

  const start = useCallback(async () => {
    const id = ++attempt.current;
    const current = () => attempt.current === id;
    setCallSpeaker(speakerName);
    setError(null);
    setTranscript([]);
    setBooking(null);
    setBookingRef(null);
    setLiveSince(null);
    setTools([]);
    setFlashTool(null);
    toolAnchors.current.clear();
    setCallNo((n) => n + 1);
    setPhase('connecting');
    nextTurn.current?.turn.cancel();
    nextTurn.current = null;
    agentLineSeen.current.clear();
    aiBusy.current = false;
    aiTurns.current = 0;
    aiDone.current = false;
    setAiState('idle');
    // Created inside the click so the browser lets it play sound.
    const ctx = (audioCtx.current ??= new AudioContext());
    if (!customerBus.current) {
      const input = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      input.connect(ctx.destination);
      input.connect(analyser);
      customerBus.current = { input, analyser };
    }
    voiceMeter.current?.stop();
    const meter = (voiceMeter.current = new RemoteVoiceMeter(ctx));
    meter.start();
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
        // No microphone: the AI customer's words reach Juno as text.
        micEnabled: false,
        onConnect: () => {
          if (current()) setPhase('live');
        },
        onDisconnect: (d) => {
          if (!current()) return;
          conv.current = null;
          meter.stop();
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
        // The AI customer's lines are added by this page.
        onMessage: (m) => {
          if (!current() || m.source === 'user') return;
          if (m.source === 'agent' && m.segmentId && !agentLineSeen.current.has(m.segmentId)) {
            agentLineSeen.current.set(m.segmentId, Date.now());
          }
          setTranscript((prev) => reconcileTranscript(prev, m));
        },
        onError: (e) => console.warn('Speko:', e.message),
      });
      let c: VoiceConversation;
      try {
        c = await withTimeout(pending, 25_000, 'Could not connect the call. Try again.');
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
      setLiveSince(Date.now());
      setPhase('live');
    } catch (e) {
      if (!current()) return;
      meter.stop();
      conv.current = null;
      setPhase('error');
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [customerId, speakerName]);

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

  // Step 1: as soon as Juno's words are final (her audio is usually still
  // playing), start preparing the customer's reply. A newer Juno line replaces it.
  useEffect(() => {
    if (phase !== 'live' || aiBusy.current || aiDone.current) return;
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
    const turn = new StreamingTurn(
      audioCtx.current,
      { customerId, lines },
      (spoken) =>
        setTranscript((prev) => {
          const rest = prev.filter((m) => m.segmentId !== segmentId);
          return [...rest, { source: 'user', text: spoken, isFinal: true, segmentId }];
        }),
      customerBus.current?.input,
    );
    nextTurn.current = { key, turn };
    // aiState: re-check when the customer finishes, in case Juno's reply already arrived meanwhile.
  }, [phase, transcript, customerId, aiState]);

  // Step 2: once Juno has really stopped talking, the customer speaks. The words go to Juno
  // just before the customer finishes, so she is already thinking when they stop.
  useEffect(() => {
    if (phase !== 'live' || aiBusy.current) return;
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
  }, [phase, transcript, end, aiState]);


  const live = phase === 'live';
  const busy = phase === 'connecting';
  const last = transcript.at(-1);
  const customerJustSpoke = last?.source === 'user' && last.isFinal && mode !== 'speaking';

  // What the orb shows: a tool call wins over thinking, but not over someone speaking.
  const speaking = aiState === 'speaking' ? 'customer' : mode === 'speaking' ? 'juno' : null;
  const orbState: OrbState =
    phase === 'connecting' ? 'connecting'
    : !live ? (phase === 'ended' ? 'ended' : 'idle')
    : speaking ?? (flashed ? 'tool' : aiState === 'thinking' ? 'thinking' : 'juno');
  // Loudness for the orb, read every frame: the customer's voice or Juno's.
  const customerBuf = useRef<Float32Array<ArrayBuffer> | null>(null);
  const orbLevel = useCallback(() => {
    if (aiState === 'speaking' && customerBus.current) {
      const a = customerBus.current.analyser;
      const buf = (customerBuf.current ??= new Float32Array(a.fftSize));
      a.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      return Math.sqrt(sum / buf.length);
    }
    return voiceMeter.current?.level ?? 0;
  }, [aiState]);
  // Typing dots for whoever is preparing the next line.
  const pending: 'juno' | 'customer' | null = !live
    ? null
    : aiState === 'thinking' ? 'customer' : aiState === 'idle' && customerJustSpoke ? 'juno' : null;

  const statusText =
    phase === 'connecting' ? 'Connecting the call…'
    : live
      ? (aiState === 'speaking' ? `${speakerName} is speaking` : aiState === 'thinking' ? `${speakerName} is thinking…` : mode === 'speaking' ? 'Juno is speaking' : 'Juno is thinking…')
    : phase === 'ended' ? 'Call ended'
    : phase === 'error' ? 'Could not connect'
    : 'Press the orb or Start call';

  return (
    <section id="console" aria-label="Talk to Juno" className="grid scroll-mt-20 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-6">
      <Card className="gap-0 py-0 [--card-spacing:--spacing(5)]">
        <CardHeader className="border-b py-4">
          <CardTitle>Call setup</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5 py-5">
          <CustomerPicker customers={customers} value={customerId} onChange={setCustomerId} disabled={live || busy} />
        </CardContent>
        <CardFooter className="mt-auto flex-col items-stretch gap-2.5">
          {live ? (
            <Button size="lg" onClick={end} className="h-10 bg-destructive text-white hover:bg-destructive/90 dark:bg-destructive/80">
              <PhoneOff aria-hidden /> End call
            </Button>
          ) : (
            <Button size="lg" onClick={start} disabled={busy} aria-describedby="call-status" className="h-10">
              {busy ? <Loader2 className="motion-safe:animate-spin" aria-hidden /> : phase === 'error' ? <RotateCcw aria-hidden /> : <Headphones aria-hidden />}
              {busy ? 'Connecting…' : phase === 'error' ? 'Try again' : phase === 'ended' ? 'Call again' : 'Start call'}
            </Button>
          )}
          <p className="text-center text-xs text-muted-foreground">
            Juno and {speakerName} are both AI. Calls are recorded.
          </p>
        </CardFooter>
      </Card>

      <div className="flex min-w-0 flex-col gap-4 lg:gap-6">
        {/* Phones: a fixed-height panel. Desktop: fill whatever height the setup card sets. */}
        <div className={`h-[40rem] lg:relative lg:h-auto lg:flex-1 ${booking ? 'lg:min-h-[34rem]' : 'lg:min-h-[40rem]'}`}>
          <div className="h-full lg:absolute lg:inset-0">
            <CallPanel
              phase={phase}
              orbState={orbState}
              level={orbLevel}
              onOrbPress={live ? end : start}
              activeTool={flashed}
              statusText={statusText}
              liveSince={liveSince}
              error={error}
              onRetry={start}
            >
              <Transcript
                key={callNo}
                messages={transcript}
                phase={phase}
                customerName={callSpeaker}
                pending={pending}
                tools={tools.map((t) => ({ at: t.at, tool: t }))}
              />
            </CallPanel>
          </div>
        </div>
        {booking && <BookingCard booking={booking} />}
      </div>
    </section>
  );
}
