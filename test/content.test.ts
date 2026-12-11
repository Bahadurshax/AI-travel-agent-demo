import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { catalog } from '../lib/wanderlark/catalog.ts';
import { buildSystemPrompt, extractionFields, SESSION_VARIABLES } from '../lib/wanderlark/prompt.ts';

const kbDir = new URL('../content/knowledge/', import.meta.url);
const kbFiles = readdirSync(kbDir).filter((f) => f.endsWith('.md'));
const customers = JSON.parse(readFileSync(new URL('../content/customers.json', import.meta.url), 'utf8')).customers;

test('there are 10 knowledge files and one per trip', () => {
  assert.equal(kbFiles.length, 10);
  for (const t of catalog.trips) assert.ok(kbFiles.some((f) => f.includes(t.code)), `missing knowledge file for ${t.code}`);
});

test('knowledge files hold no prices, so the prompt is the only source of a price', () => {
  for (const f of kbFiles) {
    const text = readFileSync(new URL(f, kbDir), 'utf8');
    assert.doesNotMatch(text, /\$\s?\d|\bUSD\b|\bdollars?\b/i, `${f} mentions a price`);
  }
});

test('the prompt lists every trip, every departure and every session variable', () => {
  const prompt = buildSystemPrompt();
  for (const t of catalog.trips) {
    assert.ok(prompt.includes(t.code));
    assert.equal(t.departures.length, (prompt.split(`### ${t.name}`)[1].split('###')[0].match(/^  - /gm) || []).length);
  }
  for (const v of SESSION_VARIABLES) assert.ok(prompt.includes(`{{${v}}}`) || v === 'first_message' && prompt.includes('{{first_message}}'), v);
  assert.match(prompt, /SOLD OUT/);
});

test('every demo customer sets every session variable the app does not set itself', () => {
  for (const c of customers) {
    for (const v of ['customer_name', 'customer_context', 'opener_reason', 'first_message']) {
      assert.ok(v in c.variables, `${c.id} lacks ${v}`);
    }
  }
});

test('extraction fields use only the documented Speko types', () => {
  for (const f of extractionFields()) assert.ok(['string', 'number', 'boolean', 'enum'].includes(f.type), f.name);
});
