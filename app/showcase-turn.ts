// Browser side of one AI-customer turn in showcase mode: fetches the streamed turn
// (sentence text + audio chunks), buffers it, and plays it gap-free on demand.

type TurnEvent =
  | { t: 'text'; i: number; text: string }
  | { t: 'audio'; i: number; format: string; b64: string }
  | { t: 'audioEnd'; i: number }
  | { t: 'done'; text: string; done: boolean; speaker: string }
  | { t: 'error'; error: string };

type Sentence = { text: string; chunks: AudioBuffer[]; ended: boolean; decoding: boolean; encoded: Uint8Array[]; format: string; shown: boolean };

/** Audio to have queued before starting, so streaming speech never runs dry. */
const LEAD_SECONDS = 0.5;

function decodePcm(ctx: AudioContext, bytes: Uint8Array, format: string): AudioBuffer {
  const rate = Number(/rate=(\d+)/.exec(format)?.[1] ?? 24000);
  const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const buf = ctx.createBuffer(1, Math.max(1, samples.length), rate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < samples.length; i++) ch[i] = samples[i] / 32768;
  return buf;
}

export class StreamingTurn {
  private readonly abort = new AbortController();
  private readonly sentences: Sentence[] = [];
  private sources: AudioBufferSourceNode[] = [];
  private playing = false;
  private cur = 0;
  private playhead = 0;
  private finished = false;
  private onProgress: (() => void) | null = null;
  private wake: (() => void) | null = null;
  private sawDone = false;
  private cancelled = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private settle: ((played: boolean) => void) | null = null;

  /** The whole reply once it is known. */
  text = '';
  /** True if the customer said goodbye. */
  done = false;
  error: string | null = null;

  constructor(
    private readonly ctx: AudioContext,
    body: unknown,
    /** Called with the text spoken so far, each time a new sentence starts playing. */
    private readonly onSpoken: (text: string) => void,
    /** Where the customer's voice goes; the speakers unless something wants to measure it. */
    private readonly output: AudioNode = ctx.destination,
  ) {
    void this.load(body);
  }

  private notify() {
    this.wake?.();
    this.onProgress?.();
  }

  private async load(body: unknown) {
    try {
      const res = await fetch('/api/showcase/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: this.abort.signal,
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? 'The AI customer could not answer.');
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line.trim()) this.handle(JSON.parse(line) as TurnEvent);
        }
      }
      // A stream that stops before its done event was cut off: don't hand off half a reply.
      if (!this.sawDone && !this.error) this.error = 'The AI customer’s reply was cut off.';
    } catch (e) {
      if (!this.abort.signal.aborted) this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.finished = true;
      // Sentences still decoding finish (and wake playback) when their decode settles.
      for (const s of this.sentences) if (!s.decoding) s.ended = true;
      this.notify();
    }
  }

  private sentence(i: number): Sentence {
    return (this.sentences[i] ??= { text: '', chunks: [], ended: false, decoding: false, encoded: [], format: '', shown: false });
  }

  private handle(e: TurnEvent) {
    if (e.t === 'text') this.sentence(e.i).text = e.text;
    else if (e.t === 'audio') {
      const s = this.sentence(e.i);
      const bytes = Uint8Array.from(atob(e.b64), (c) => c.charCodeAt(0));
      s.format = e.format;
      if (/audio\/pcm/i.test(e.format)) s.chunks.push(decodePcm(this.ctx, bytes, e.format));
      else s.encoded.push(bytes); // Compressed audio is decoded whole at the sentence end.
    } else if (e.t === 'audioEnd') {
      const s = this.sentence(e.i);
      if (s.encoded.length) {
        const all = new Uint8Array(s.encoded.reduce((n, b) => n + b.length, 0));
        let o = 0;
        for (const b of s.encoded) { all.set(b, o); o += b.length; }
        s.encoded = [];
        s.decoding = true;
        // If decoding fails the sentence ends without audio and its text is still shown.
        void this.ctx.decodeAudioData(all.buffer).then(
          (buf) => { s.chunks.push(buf); },
          () => {},
        ).finally(() => { s.decoding = false; s.ended = true; this.notify(); });
        return;
      }
      s.ended = true;
    } else if (e.t === 'done') {
      this.sawDone = true;
      this.text = e.text;
      this.done = e.done;
    } else if (e.t === 'error') this.error = e.error;
    this.notify();
  }

  private buffered(): number {
    let secs = 0;
    for (const s of this.sentences) for (const c of s.chunks) secs += c.duration;
    return secs;
  }

  /** Waits until the reply has started arriving (or failed). True if there is something to say. */
  async ready(): Promise<boolean> {
    while (!this.finished && !this.error && !(this.sentences[0]?.ended || this.buffered() >= LEAD_SECONDS)) {
      await new Promise<void>((r) => (this.wake = r));
    }
    return !this.error && this.sentences.some((s) => s.text);
  }

  /**
   * Plays the reply. Calls `handOff` with the full text about `handOffEarly` seconds before the
   * audio ends, so Juno can start thinking while the customer finishes. Resolves true at the end,
   * or false if the turn was cancelled.
   */
  async play(handOff: (text: string) => void, handOffEarly = 0.8): Promise<boolean> {
    if (this.cancelled) return false;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.cancelled) return false;
    this.playing = true;
    this.playhead = this.ctx.currentTime + 0.05;
    let handed = false;
    let spokenText = '';

    return new Promise<boolean>((resolve) => {
      this.settle = resolve;
      const pump = () => {
        for (;;) {
          const s = this.sentences[this.cur];
          if (!s) break;
          const show = () => {
            if (s.shown || !s.text) return;
            s.shown = true;
            spokenText = spokenText ? `${spokenText} ${s.text}` : s.text;
            this.onSpoken(spokenText);
          };
          if (s.chunks.length) show();
          while (s.chunks.length) {
            const buf = s.chunks.shift()!;
            const src = this.ctx.createBufferSource();
            src.buffer = buf;
            src.connect(this.output);
            // A late chunk starts right away instead of in the past.
            this.playhead = Math.max(this.playhead, this.ctx.currentTime + 0.02);
            src.start(this.playhead);
            this.playhead += buf.duration;
            this.sources.push(src);
          }
          if (!s.ended) break;
          show(); // A sentence without audio (speech failed) is still shown.
          this.cur++;
        }
        const allIn = this.finished && this.cur >= this.sentences.length;
        if (!allIn) return;
        this.onProgress = null;
        const left = Math.max(0, this.playhead - this.ctx.currentTime);
        const text = this.text || spokenText;
        this.timers.push(
          setTimeout(() => {
            if (this.cancelled || this.error || handed || !text) return;
            handed = true;
            handOff(text);
          }, Math.max(0, left - handOffEarly) * 1000),
          setTimeout(() => {
            this.settle = null;
            resolve(!this.cancelled);
          }, left * 1000),
        );
      };
      this.onProgress = pump;
      pump();
    });
  }

  get isPlaying() {
    return this.playing;
  }

  /** Stops fetching and any sound. A `play()` in progress resolves false. */
  cancel() {
    this.cancelled = true;
    this.abort.abort();
    this.onProgress = null;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.settle?.(false);
    this.settle = null;
    for (const s of this.sources) {
      try { s.stop(); } catch { /* already stopped */ }
    }
    this.sources = [];
    this.wake?.();
  }
}

/**
 * Measures how loud Juno's voice is right now. The Speko client plays her audio through hidden
 * <audio> elements on the page; this taps their streams (without playing them a second time)
 * so turn-taking can follow what is actually audible, not the speaking signal, which can flip
 * to "listening" between her sentences.
 */
export class RemoteVoiceMeter {
  private readonly tapped = new WeakSet<MediaStream>();
  private readonly analysers: AnalyserNode[] = [];
  private readonly buf = new Float32Array(1024);
  private timer: ReturnType<typeof setInterval> | undefined;
  /** When Juno's audio was last above the silence threshold (ms since epoch), or 0. */
  lastLoudAt = 0;
  /** When her latest stretch of sound started, after at least 300 ms of quiet (ms since epoch), or 0. */
  lastOnsetAt = 0;
  /** Juno's loudness at the last sample, roughly 0 to 0.3 (RMS). */
  level = 0;

  constructor(private readonly ctx: AudioContext, private readonly threshold = 0.01) {}

  start() {
    this.stop();
    this.timer = setInterval(() => this.sample(), 50);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** True once at least one of Juno's audio streams is being measured. */
  get hasSource() {
    return this.analysers.length > 0;
  }

  private sample() {
    for (const el of document.querySelectorAll('audio')) {
      const stream = el.srcObject;
      if (!(stream instanceof MediaStream) || this.tapped.has(stream) || !stream.getAudioTracks().length) continue;
      this.tapped.add(stream);
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = this.buf.length;
      this.ctx.createMediaStreamSource(stream).connect(analyser);
      this.analysers.push(analyser);
    }
    let loudest = 0;
    for (const a of this.analysers) {
      a.getFloatTimeDomainData(this.buf);
      let sum = 0;
      for (const v of this.buf) sum += v * v;
      loudest = Math.max(loudest, Math.sqrt(sum / this.buf.length));
    }
    this.level = loudest;
    if (loudest > this.threshold) {
      const now = Date.now();
      if (now - this.lastLoudAt > 300) this.lastOnsetAt = now;
      this.lastLoudAt = now;
    }
  }
}
