import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customers } from '../lib/wanderlark/customers.ts';
import { customerMessages, END_TOKEN, parseCustomerReply, parseShowcaseLines, personaFor, PERSONAS } from '../lib/wanderlark/showcase.ts';
import { completionText, customerTurnStream, SentenceSplitter } from '../lib/server/showcase.ts';

test('every demo customer has a persona with a voice and demo-only contact details', () => {
  for (const c of customers) {
    const p = PERSONAS[c.id];
    assert.ok(p, `${c.id} has no persona`);
    assert.ok(p.voice.voice && p.voice.provider);
    assert.match(p.facts, /@example\.com/);
    assert.match(p.facts, /555-01\d\d/);
  }
  assert.equal(personaFor('nobody'), PERSONAS.guest);
});

test("Juno's lines are the user's side of the customer's conversation", () => {
  const m = customerMessages('maya', [
    { source: 'agent', text: 'Hi Maya' },
    { source: 'customer', text: 'Hi Juno' },
  ]);
  assert.equal(m[0].role, 'system');
  assert.match(m[0].content, /Maya Chen/);
  assert.deepEqual(m.slice(1).map((x) => x.role), ['user', 'assistant']);
});

test('customer replies are cleaned for speech and the end marker is detected', () => {
  assert.deepEqual(parseCustomerReply('Maya: *Sounds* lovely!'), { text: 'Sounds lovely!', done: false });
  assert.deepEqual(parseCustomerReply(`Thanks Juno, bye! ${END_TOKEN}`), { text: 'Thanks Juno, bye!', done: true });
});

test('showcase transcripts from the browser are validated', () => {
  assert.equal(parseShowcaseLines(null), null);
  assert.equal(parseShowcaseLines([]), null);
  assert.equal(parseShowcaseLines([{ source: 'system', text: 'x' }]), null);
  assert.equal(parseShowcaseLines([{ source: 'agent', text: 5 }]), null);
  assert.equal(parseShowcaseLines(Array.from({ length: 81 }, () => ({ source: 'agent', text: 'x' }))), null);
  assert.deepEqual(parseShowcaseLines([{ source: 'agent', text: ' Hi ' }, { source: 'customer', text: '' }]), [{ source: 'agent', text: 'Hi' }]);
});

test("Speko's streamed completion is read from the done event, or from the deltas", () => {
  const sse = 'event: meta\ndata: {"provider":"x"}\n\nevent: delta\ndata: {"text":"Hel"}\n\nevent: delta\ndata: {"text":"lo"}\n\nevent: done\ndata: {"text":"Hello there"}\n\n';
  assert.equal(completionText(sse), 'Hello there');
  assert.equal(completionText(sse.replace(/event: done[\s\S]*$/, '')), 'Hello');
  assert.equal(completionText(sse.replaceAll('\n', '\r\n')), 'Hello there');
  assert.equal(completionText('{"text":"Plain"}'), 'Plain');
});

test('sentences split on end marks followed by a space, keeping prices whole', () => {
  const s = new SentenceSplitter();
  assert.deepEqual(s.push('That comes to $5,000.50 per adult. Does'), ['That comes to $5,000.50 per adult. ']);
  assert.deepEqual(s.push(' it?! Wait... ok'), ['Does it?! ', 'Wait... ']);
  assert.deepEqual(s.push(' then?'), []);
  assert.equal(s.flush(), 'ok then?');
});

/** A response body that hands out the given pieces one read at a time. */
function chunked(pieces: (string | Uint8Array)[]) {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of pieces) c.enqueue(typeof p === 'string' ? enc.encode(p) : p);
      c.close();
    },
  });
}

test('a customer turn streams as NDJSON, with SSE events split across reads', async () => {
  const realFetch = globalThis.fetch;
  const realKey = process.env.SPEKO_API_KEY;
  process.env.SPEKO_API_KEY = 'test-key';
  globalThis.fetch = (async (url: string | URL) => {
    if (String(url).endsWith('/v1/complete')) {
      // CRLF line ends, with a CR and its LF in separate reads, and no blank line at the very end.
      return new Response(
        chunked([
          'event: delta\r\ndata: {"text":"Sounds lov',
          'ely! I paid $5,000.50 last time.',
          ' Bye!"}\r',
          '\n\r\nevent: delta\r\ndata: {"text":" <END>"}\r\n\r\nevent: done\r\ndata: {"text":"x"}',
        ]),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    return new Response(chunked([new Uint8Array([1, 2, 3]), new Uint8Array([4])]), { headers: { 'x-speko-audio-format': 'audio/pcm;rate=24000' } });
  }) as typeof fetch;
  try {
    const stream = customerTurnStream('maya', [{ source: 'agent', text: 'Hi Maya' }], new AbortController().signal);
    const lines = (await new Response(stream).text()).trim().split('\n').map((l) => JSON.parse(l));
    const texts = lines.filter((e) => e.t === 'text').map((e) => e.text);
    assert.deepEqual(texts, ['Sounds lovely! ', 'I paid $5,000.50 last time. ', 'Bye!'].map((t) => t.trim()));
    // PCM is forwarded in whole 16-bit samples, and each sentence's audio arrives intact.
    const audio = lines.filter((x) => x.t === 'audio');
    for (const e of audio) assert.equal(Buffer.from(e.b64, 'base64').length % 2, 0);
    for (const i of [0, 1, 2]) {
      const bytes = Buffer.concat(audio.filter((e) => e.i === i).map((e) => Buffer.from(e.b64, 'base64')));
      assert.deepEqual([...bytes], [1, 2, 3, 4]);
    }
    assert.equal(lines.filter((e) => e.t === 'audioEnd').length, 3);
    const done = lines.at(-1);
    assert.equal(done.t, 'done');
    assert.equal(done.text, 'Sounds lovely! I paid $5,000.50 last time. Bye!');
    assert.equal(done.done, true);
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.SPEKO_API_KEY;
    else process.env.SPEKO_API_KEY = realKey;
  }
});
