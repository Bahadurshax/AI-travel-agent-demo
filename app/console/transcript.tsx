'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Headphones, Loader2 } from 'lucide-react';
import type { ConversationMessage } from '@spekoai/client';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { Phase } from './call-panel';
import { initials } from './customer-picker';
import { toolLabel, ToolIcon, type ToolView } from './tool-activity';

export function TypingDots({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1" role="img" aria-label={label}>
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 rounded-full bg-current motion-safe:animate-dot" style={{ animationDelay: `${i * 0.15}s` }} />
      ))}
    </span>
  );
}

function Empty() {
  return (
    <div className="mx-auto flex h-full max-w-sm flex-col items-center justify-center gap-4 px-4 py-10 text-center">
      <span className="grid size-10 place-items-center rounded-lg border bg-muted/50 text-muted-foreground">
        <Headphones className="size-5" aria-hidden />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium">No transcript yet</p>
        <p className="text-sm text-muted-foreground">
          Juno and the AI customer talk on their own once the call starts.
        </p>
      </div>
    </div>
  );
}

/** A line in the transcript that says Juno used a tool, and what came back. */
function ToolRow({ tool }: { tool: ToolView }) {
  const failed = tool.status === 'failed';
  return (
    <li className="flex justify-center motion-safe:animate-in motion-safe:fade-in-0">
      <span
        className={cn(
          'inline-flex max-w-[90%] items-center gap-1.5 rounded-full border px-3 py-1 text-xs',
          failed ? 'border-destructive/30 text-destructive' : 'border-indigo-500/25 bg-indigo-500/5 text-indigo-700 dark:text-indigo-300',
        )}
      >
        {tool.status === 'running' ? <Loader2 className="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden /> : <ToolIcon tool={tool.tool} className="size-3.5 shrink-0" />}
        <span className="truncate">
          <span className="sr-only">Juno used a tool: </span>
          {toolLabel(tool, true)}
        </span>
      </span>
    </li>
  );
}

export function Transcript({
  messages,
  phase,
  customerName,
  pending,
  tools = [],
}: {
  messages: ConversationMessage[];
  phase: Phase;
  /** Name shown on the customer's lines. */
  customerName: string;
  /** Who is preparing the next line, to show typing dots. */
  pending: 'juno' | 'customer' | null;
  /** Juno's tool calls, each placed after the first `at` transcript lines. */
  tools?: { at: number; tool: ToolView }[];
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // Whether the reader is at the bottom, and how many lines they had when they scrolled away.
  const [pinned, setPinned] = useState(true);
  const [seenCount, setSeenCount] = useState(0);
  const unseen = !pinned && messages.length > seenCount;

  // True while the page itself is scrolling to the bottom, so those scroll events don't
  // count as the reader leaving it.
  const autoScrolling = useRef(false);

  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    // Already there: no scroll event will follow, so don't wait for one.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 1) return;
    autoScrolling.current = true;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? 'auto' : 'smooth' });
  }, []);

  // Follow new lines only while the reader is at the bottom; otherwise offer a jump button.
  useLayoutEffect(() => {
    if (pinned) toBottom();
  }, [messages, pending, tools, pinned, toBottom]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (autoScrolling.current) {
      if (atBottom) autoScrolling.current = false;
      return;
    }
    if (atBottom !== pinned) {
      setPinned(atBottom);
      setSeenCount(messages.length);
    }
  };

  const live = phase === 'live';

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        onScroll={onScroll}
        // Any reader input takes over from the page's own scrolling.
        onWheel={() => (autoScrolling.current = false)}
        onTouchStart={() => (autoScrolling.current = false)}
        onKeyDown={() => (autoScrolling.current = false)}
        onPointerDown={() => (autoScrolling.current = false)}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-width:thin] sm:px-6"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Conversation transcript"
        tabIndex={0}
      >
        {messages.length === 0 && tools.length === 0 ? (
          phase === 'connecting' ? (
            <div className="flex flex-col gap-4 py-2" aria-busy="true" aria-label="Connecting the call">
              {[
                ['w-3/5', false],
                ['w-2/5', true],
                ['w-1/2', false],
              ].map(([w, right]) => (
                <div key={String(w)} className={cn('flex items-end gap-2.5', right && 'flex-row-reverse')}>
                  <Skeleton className="size-7 rounded-full" />
                  <Skeleton className={cn('h-10 rounded-xl', String(w))} />
                </div>
              ))}
            </div>
          ) : live ? (
            <div className="grid h-full place-items-center text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <TypingDots label="Juno is about to speak" />
              </span>
            </div>
          ) : (
            <Empty />
          )
        ) : (
          <ol className="flex flex-col gap-3">
            {tools.filter((t) => t.at <= 0).map((t) => <ToolRow key={`tool-${t.tool.id}`} tool={t.tool} />)}
            {messages.map((m, i) => {
              const juno = m.source === 'agent';
              const grouped = messages[i - 1]?.source === m.source;
              const name = juno ? 'Juno' : customerName;
              const after = tools.filter((t) => t.at === i + 1 || (i === messages.length - 1 && t.at > messages.length));
              return [
                <li
                  key={m.segmentId ?? i}
                  className={cn(
                    'flex items-end gap-2.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1',
                    !juno && 'flex-row-reverse',
                    grouped && '-mt-1.5',
                  )}
                >
                  <Avatar size="sm" className={cn('mb-0.5', grouped && 'invisible')} aria-hidden>
                    <AvatarFallback className={cn('text-[0.6rem] font-semibold', juno && 'bg-brand text-brand-foreground')}>
                      {juno ? 'J' : initials(customerName)}
                    </AvatarFallback>
                  </Avatar>
                  <div className={cn('flex max-w-[80%] flex-col gap-1', !juno && 'items-end')}>
                    {!grouped && <span className="px-1 text-xs text-muted-foreground">{name}</span>}
                    <p
                      className={cn(
                        'rounded-2xl px-3.5 py-2 text-sm leading-relaxed',
                        juno ? 'rounded-bl-md bg-muted' : 'rounded-br-md bg-primary text-primary-foreground',
                        !m.isFinal && 'opacity-70',
                      )}
                    >
                      <span className="sr-only">{name}: </span>
                      {m.text}
                      {!m.isFinal && <span className="sr-only"> (still speaking)</span>}
                    </p>
                  </div>
                </li>,
                ...after.map((t) => <ToolRow key={`tool-${t.tool.id}`} tool={t.tool} />),
              ];
            })}
            {live && pending && (
              <li className={cn('flex items-end gap-2.5', pending === 'customer' && 'flex-row-reverse')}>
                <span className="size-6 shrink-0" />
                <span
                  className={cn(
                    'rounded-2xl px-3.5 py-3 text-muted-foreground',
                    pending === 'juno' ? 'rounded-bl-md bg-muted' : 'rounded-br-md bg-primary/80 text-primary-foreground',
                  )}
                >
                  <TypingDots label={`${pending === 'juno' ? 'Juno' : customerName} is thinking`} />
                </span>
              </li>
            )}
          </ol>
        )}
      </div>

      {unseen && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            setPinned(true);
            toBottom();
          }}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md"
        >
          <ArrowDown aria-hidden /> New messages
        </Button>
      )}
    </div>
  );
}
