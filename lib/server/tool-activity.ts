// What Juno's tools are doing during a call, so the page can show it live. Speko's browser
// client does not report tool calls, but every call reaches our webhook routes, which record
// it here under the call's booking reference. Kept in memory for the demo.

export type ToolName = 'get_quote' | 'create_booking';

export type ToolActivity = {
  id: number;
  tool: ToolName;
  status: 'running' | 'done' | 'failed';
  /** Short, human text for the result, for example "$6,468 total". */
  detail: string;
  startedAt: number;
  endedAt?: number;
};

type Store = { nextId: number; byRef: Map<string, { at: number; items: ToolActivity[] }> };
const g = globalThis as unknown as { __wanderlarkToolActivity?: Store };
const store: Store = (g.__wanderlarkToolActivity ??= { nextId: 1, byRef: new Map() });

const TTL_MS = 6 * 3600_000;
const MAX_PER_CALL = 50;

/** Records that a tool started for this call; returns a function that records how it ended. */
export function toolStarted(ref: string | undefined, tool: ToolName, now: number = Date.now()) {
  if (!ref) return () => {};
  for (const [r, v] of store.byRef) if (now - v.at > TTL_MS) store.byRef.delete(r);
  const entry = store.byRef.get(ref) ?? { at: now, items: [] };
  const item: ToolActivity = { id: store.nextId++, tool, status: 'running', detail: '', startedAt: now };
  entry.at = now;
  entry.items = [...entry.items, item].slice(-MAX_PER_CALL);
  store.byRef.set(ref, entry);
  return (status: 'done' | 'failed', detail: string, end: number = Date.now()) => {
    item.status = status;
    item.detail = detail.slice(0, 160);
    item.endedAt = end;
  };
}

export function toolActivity(ref: string): ToolActivity[] {
  return store.byRef.get(ref)?.items.map((i) => ({ ...i })) ?? [];
}
