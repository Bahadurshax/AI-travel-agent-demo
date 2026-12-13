import { Calculator, CalendarCheck } from 'lucide-react';
import type { ToolActivity } from '@/lib/server/tool-activity';

export type ToolView = Pick<ToolActivity, 'id' | 'tool' | 'status' | 'detail'>;

const WORDS = {
  get_quote: { running: 'Checking the price…', done: 'Checked the price', failed: 'Price check refused' },
  create_booking: { running: 'Placing the hold…', done: 'Placed the hold', failed: 'Hold not placed' },
} as const;

/** "Checking the price…", or "Checked the price · Amalfi: $6,468 total" once it is done. */
export function toolLabel(t: ToolView, withDetail = false) {
  const words = WORDS[t.tool]?.[t.status] ?? t.tool;
  return withDetail && t.detail && t.status !== 'running' ? `${words} · ${t.detail}` : words;
}

export function ToolIcon({ tool, className = 'size-3.5' }: { tool: ToolView['tool']; className?: string }) {
  const Icon = tool === 'create_booking' ? CalendarCheck : Calculator;
  return <Icon className={className} aria-hidden />;
}
