// Creates (or updates) the Juno agent on Speko and registers the two webhook tools.
//
//   node --env-file=.env.local scripts/setup-speko.ts
//
// Needs SPEKO_API_KEY, SPEKO_TOOL_SECRET and PUBLIC_BASE_URL (an https URL that reaches this
// app, for example a tunnel to localhost:3000). Set SPEKO_AGENT_ID to reuse an existing agent.
// Knowledge files (content/knowledge/*.md) are uploaded in the Speko dashboard.
import { buildSystemPrompt } from '../lib/wanderlark/prompt.ts';
import { toolDefinitions } from '../lib/wanderlark/tools.ts';

const API = process.env.SPEKO_API_URL ?? 'https://api.speko.dev';
const key = process.env.SPEKO_API_KEY;
const secret = process.env.SPEKO_TOOL_SECRET;
const base = process.env.PUBLIC_BASE_URL?.replace(/\/$/, '');
if (!key || !secret || !base?.startsWith('https://')) {
  console.error('Set SPEKO_API_KEY, SPEKO_TOOL_SECRET and an https PUBLIC_BASE_URL first.');
  process.exit(1);
}

async function speko(method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.code ?? ''} ${json.error ?? ''} ${JSON.stringify(json.issues ?? '')}`);
  return json;
}

let agentId = process.env.SPEKO_AGENT_ID;
if (!agentId) {
  const agent = await speko('POST', '/v1/agents', {
    name: 'Juno - Wanderlark Travel concierge',
    systemPrompt: buildSystemPrompt(),
    firstMessage: '{{first_message}}',
    intent: { language: 'en', optimizeFor: 'latency' },
  });
  agentId = agent.id;
  console.log(`Created agent ${agentId}. Add SPEKO_AGENT_ID=${agentId} to .env.local.`);
} else {
  console.log(`Using agent ${agentId}.`);
}

for (const t of toolDefinitions) {
  await speko('POST', `/v1/agents/${agentId}/tools`, {
    name: t.name,
    description: t.description,
    parameters: t.parameters,
    source: { kind: 'webhook', url: `${base}${t.path}`, secret, timeoutMs: 4000 },
  });
  console.log(`Registered tool ${t.name} -> ${base}${t.path}`);
}
