// Server side of showcase mode: writes the AI customer's next line with Speko's text endpoint
// and speaks it with Speko text-to-speech in the persona's own voice.
//
// Everything streams so the customer starts talking about as soon as a human would: text
// arrives word by word, each finished sentence goes straight to speech (sentences in parallel),
// and audio is forwarded to the browser as it is generated.
import { customerMessages, parseCustomerReply, personaFor, type ShowcaseLine } from '../wanderlark/showcase.ts';
import { SpekoNotConfigured } from './speko.ts';

const API = process.env.SPEKO_API_URL ?? 'https://api.speko.dev';
const MAX_SENTENCES = 5;
/** Longest unfinished server-sent event kept while waiting for its end. */
const MAX_SSE_PENDING = 64 * 1024;

function key(): string {
  const k = process.env.SPEKO_API_KEY;
  if (!k) throw new SpekoNotConfigured('Set SPEKO_API_KEY in .env.local, then restart the dev server.');
  return k;
}

/** Reads the final text from a whole /v1/complete answer (server-sent events or plain JSON). */
export function completionText(body: string): string {
  body = body.replace(/\r\n?/g, '\n');
  if (!body.trimStart().startsWith('event:') && !body.trimStart().startsWith('data:')) {
    const j = JSON.parse(body);
    return typeof j.text === 'string' ? j.text : '';
  }
  let done = '';
  let deltas = '';
  for (const ev of parseSse(body)) {
    if (ev.event === 'done' && typeof ev.data.text === 'string') done = ev.data.text;
    else if (ev.event === 'delta' && typeof ev.data.text === 'string') deltas += ev.data.text;
  }
  return done || deltas;
}

type SseEvent = { event: string; data: Record<string, unknown> };

/** Parses complete server-sent events from a block of text with LF line ends. */
function parseSse(block: string): SseEvent[] {
  const out: SseEvent[] = [];
  for (const raw of block.split(/\n\n+/)) {
    let event = 'message';
    let data = '';
    for (const line of raw.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data || data === '[DONE]') continue;
    try {
      out.push({ event, data: JSON.parse(data) });
    } catch {
      // Skip a malformed event; the done event carries the full text.
    }
  }
  return out;
}

/** Streams the customer's reply as text deltas. */
async function* replyDeltas(customerId: string, lines: ShowcaseLine[], signal: AbortSignal): AsyncGenerator<string> {
  const res = await fetch(`${API}/v1/complete`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: customerMessages(customerId, lines), intent: { language: 'en', optimizeFor: 'latency' } }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`Speko complete failed (HTTP ${res.status})`);
  if (!(res.headers.get('content-type') ?? '').includes('event-stream')) {
    yield completionText(await res.text());
    return;
  }
  const reader = res.body.getReader();
  const framer = new SseFramer();
  let sawDelta = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      for (const ev of done ? framer.flush() : framer.push(value)) {
        if (ev.event === 'delta' && typeof ev.data.text === 'string') {
          sawDelta = true;
          yield ev.data.text;
        } else if (ev.event === 'done' && !sawDelta && typeof ev.data.text === 'string') {
          yield ev.data.text;
        }
      }
      if (done) break;
    }
  } finally {
    // Stops the upstream request if the turn ended early (an error or the browser left).
    reader.cancel().catch(() => {});
  }
}

/**
 * Splits a server-sent event stream into whole events as bytes arrive. Accepts LF and CRLF line
 * ends, including a CR and LF that arrive in separate reads.
 */
export class SseFramer {
  private readonly decoder = new TextDecoder();
  private buf = '';
  private pendingCr = false;

  push(bytes: Uint8Array): SseEvent[] {
    let text = this.decoder.decode(bytes, { stream: true });
    if (this.pendingCr) text = '\r' + text;
    this.pendingCr = text.endsWith('\r');
    if (this.pendingCr) text = text.slice(0, -1);
    this.buf += text.replace(/\r\n?/g, '\n');
    const cut = this.buf.lastIndexOf('\n\n');
    const events = cut < 0 ? [] : parseSse(this.buf.slice(0, cut));
    if (cut >= 0) this.buf = this.buf.slice(cut + 2);
    if (this.buf.length > MAX_SSE_PENDING) throw new Error('Speko complete sent an event that was too long');
    return events;
  }

  /** Any last event that was not followed by a blank line. */
  flush(): SseEvent[] {
    const rest = this.buf + this.decoder.decode();
    this.buf = '';
    this.pendingCr = false;
    return parseSse(rest.replace(/\r\n?/g, '\n'));
  }
}

/**
 * Splits streamed text into speakable sentences. A sentence counts as finished once its
 * end mark is followed by more text, so "Mr. Chen" style breaks are rare in short replies.
 */
export class SentenceSplitter {
  private buf = '';
  push(delta: string): string[] {
    this.buf += delta;
    const out: string[] = [];
    // An end mark only counts when whitespace follows, so "$5,000.50" stays whole.
    const re = /[.!?]["')\]]*\s+/g;
    let used = 0;
    while (re.exec(this.buf)) {
      out.push(this.buf.slice(used, re.lastIndex));
      used = re.lastIndex;
    }
    this.buf = this.buf.slice(used);
    return out;
  }
  flush(): string {
    const rest = this.buf;
    this.buf = '';
    return rest;
  }
}

/** Streams speech for one sentence. Yields raw audio chunks; the first value is the format. */
async function speakStream(customerId: string, text: string, signal: AbortSignal) {
  const v = personaFor(customerId).voice;
  const res = await fetch(`${API}/v1/synthesize`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      intent: { language: 'en', optimizeFor: 'latency' },
      voice: v.voice,
      model: v.model,
      constraints: { allowedProviders: { tts: [v.provider] } },
    }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`Speko synthesize failed (HTTP ${res.status})`);
  const format = res.headers.get('x-speko-audio-format') ?? res.headers.get('content-type') ?? 'audio/pcm;rate=24000';
  return { format, reader: res.body.getReader() };
}

export type TurnEvent =
  | { t: 'text'; i: number; text: string }
  | { t: 'audio'; i: number; format: string; b64: string }
  | { t: 'audioEnd'; i: number }
  | { t: 'done'; text: string; done: boolean; speaker: string }
  | { t: 'error'; error: string };

/**
 * The customer's next turn as a stream of newline-delimited JSON events: each sentence's text,
 * its audio in chunks (sentences may interleave; play them in order of i), then 'done'.
 */
export function customerTurnStream(customerId: string, lines: ShowcaseLine[], signal: AbortSignal): ReadableStream<Uint8Array> {
  key(); // Fail before streaming if Speko is not configured.
  const enc = new TextEncoder();
  const speaker = personaFor(customerId).speakerName;
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: TurnEvent) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + '\n'));
        } catch {
          // The browser went away; nothing to send to.
        }
      };
      const speaking: Promise<void>[] = [];
      let spoken = '';
      let ended = false;
      let lastKept = false;
      let i = 0;

      const say = (raw: string) => {
        const { text, done } = parseCustomerReply(raw);
        if (!text) {
          // A lone end marker counts only if the goodbye before it was said.
          if (done && lastKept) ended = true;
          return;
        }
        lastKept = i < MAX_SENTENCES;
        if (!lastKept) return;
        if (done) ended = true;
        const n = i++;
        spoken += (spoken ? ' ' : '') + text;
        send({ t: 'text', i: n, text });
        speaking.push(
          (async () => {
            try {
              const { format, reader } = await speakStream(customerId, text, timeout);
              const pcm = /audio\/pcm/i.test(format);
              let carry: Uint8Array | null = null;
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                let chunk = value;
                if (pcm) {
                  // Keep 16-bit samples whole across chunks.
                  if (carry) {
                    const joined = new Uint8Array(carry.length + chunk.length);
                    joined.set(carry);
                    joined.set(chunk, carry.length);
                    chunk = joined;
                    carry = null;
                  }
                  if (chunk.length % 2) {
                    carry = chunk.slice(-1);
                    chunk = chunk.slice(0, -1);
                  }
                }
                if (chunk.length) send({ t: 'audio', i: n, format, b64: Buffer.from(chunk).toString('base64') });
              }
            } catch (err) {
              // Text without audio still reaches Juno; the page shows it.
              if (!signal.aborted) console.error(`Showcase speech failed: ${err instanceof Error ? err.message : 'unknown error'}`);
            }
            send({ t: 'audioEnd', i: n });
          })(),
        );
      };

      try {
        const splitter = new SentenceSplitter();
        for await (const delta of replyDeltas(customerId, lines, timeout)) {
          for (const s of splitter.push(delta)) say(s);
        }
        say(splitter.flush());
        await Promise.all(speaking);
        send({ t: 'done', text: spoken, done: ended || !spoken, speaker });
      } catch (err) {
        if (!signal.aborted) {
          console.error(`Showcase turn failed: ${err instanceof Error ? err.message : 'unknown error'}`);
          send({ t: 'error', error: 'The AI customer could not answer.' });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by the browser.
        }
      }
    },
  });
}
