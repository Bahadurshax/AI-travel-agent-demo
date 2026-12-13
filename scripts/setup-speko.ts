// Creates (or updates) the Juno agent on Speko and registers the two webhook tools.
//
//   node --env-file=.env.local scripts/setup-speko.ts
//
// Needs SPEKO_API_KEY, SPEKO_TOOL_SECRET and PUBLIC_BASE_URL (an https URL that reaches this
// app, for example a tunnel to localhost:3000). Set SPEKO_AGENT_ID to reuse an existing agent.
// Knowledge files (content/knowledge/*.md) are uploaded in the Speko dashboard.
import { buildSystemPrompt, extractionFields } from '../lib/wanderlark/prompt.ts';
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

const agentConfig = {
  systemPrompt: buildSystemPrompt(),
  firstMessage: '{{first_message}}',
  // Speko documents name, type, description and options for each field.
  extractionFields: extractionFields().map(({ name, type, description, options }) => ({ name, type, description, ...(options ? { options } : {}) })),
};

let agentId = process.env.SPEKO_AGENT_ID;
if (!agentId) {
  const agent = await speko('POST', '/v1/agents', {
    name: 'Juno - Wanderlark Travel concierge',
    intent: { language: 'en', optimizeFor: 'latency' },
    ...agentConfig,
  });
  agentId = agent.id;
  console.log(`Created agent ${agentId}. Add SPEKO_AGENT_ID=${agentId} to .env.local.`);
} else {
  // Reused agent: bring its prompt, first message and extraction fields up to date.
  await speko('PATCH', `/v1/agents/${agentId}`, agentConfig);
  console.log(`Updated agent ${agentId}.`);
}

// Update tools that already exist (by name) and create only the missing ones, so reruns
// pick up a new tunnel URL or secret. The list endpoint is not in Speko's public docs yet;
// if it fails, every tool is created.
type ExistingTool = { id: string; name: string };
async function existingTools(): Promise<ExistingTool[]> {
  try {
    const res = await speko('GET', `/v1/agents/${agentId}/tools`);
    const list: unknown[] = Array.isArray(res) ? res : (res.tools ?? res.data ?? []);
    return list.filter((t): t is ExistingTool => typeof (t as ExistingTool)?.id === 'string' && typeof (t as ExistingTool)?.name === 'string');
  } catch (err) {
    console.warn(`Could not list existing tools (${err instanceof Error ? err.message : err}); creating them.`);
    return [];
  }
}

const existing = await existingTools();
for (const t of toolDefinitions) {
  const body = {
    description: t.description,
    parameters: t.parameters,
    source: { kind: 'webhook', url: `${base}${t.path}`, secret, timeoutMs: 4000 },
  };
  const found = existing.find((e) => e.name === t.name);
  if (found) {
    await speko('PATCH', `/v1/agents/${agentId}/tools/${found.id}`, body);
    console.log(`Updated tool ${t.name} -> ${base}${t.path}`);
  } else {
    await speko('POST', `/v1/agents/${agentId}/tools`, { name: t.name, ...body });
    console.log(`Registered tool ${t.name} -> ${base}${t.path}`);
  }
}
