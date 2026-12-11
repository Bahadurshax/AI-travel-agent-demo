// Generates the Speko agent definition from content/. Writes build/agent.json and build/system-prompt.md.
// Pushing it to Speko (POST /v1/agents) is a separate step that needs SPEKO_API_KEY.
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { buildSystemPrompt, extractionFields } from '../lib/wanderlark/prompt.ts';

const out = new URL('../build/', import.meta.url);
mkdirSync(out, { recursive: true });

const systemPrompt = buildSystemPrompt();
const agent = {
  name: 'Juno - Wanderlark Travel concierge',
  systemPrompt,
  firstMessage: '{{first_message}}',
  intent: { language: 'en' },
  extractionFields: extractionFields(),
};
const knowledgeFiles = readdirSync(new URL('../content/knowledge/', import.meta.url)).filter((f) => f.endsWith('.md'));

writeFileSync(new URL('agent.json', out), JSON.stringify({ ...agent, knowledgeFiles }, null, 2) + '\n');
writeFileSync(new URL('system-prompt.md', out), systemPrompt);
console.log(`system prompt: ${systemPrompt.length} chars (~${Math.round(systemPrompt.length / 4)} tokens)`);
console.log(`knowledge files: ${knowledgeFiles.length}`);
