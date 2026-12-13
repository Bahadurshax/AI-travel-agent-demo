'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { CircleAlert, Loader2, RotateCcw } from 'lucide-react';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { VoiceOrb, type OrbState } from './voice-orb';
import { toolLabel, ToolIcon, type ToolView } from './tool-activity';

export type Phase = 'idle' | 'connecting' | 'live' | 'ended' | 'error';

function useElapsed(since: number | null) {
  // Read the clock only in timers, never while rendering (the page is prerendered).
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (since === null) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [since]);
  if (since === null) return null;
  const s = now === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const PHASE_BADGE: Record<Phase, { label: string; className: string }> = {
  idle: { label: 'Ready', className: '' },
  connecting: { label: 'Connecting', className: '' },
  live: { label: 'Live', className: 'border-live/30 bg-live/10 text-live' },
  ended: { label: 'Ended', className: '' },
  error: { label: 'Failed', className: 'border-destructive/30 bg-destructive/10 text-destructive' },
};

export function CallPanel({
  phase,
  orbState,
  level,
  onOrbPress,
  statusText,
  activeTool,
  liveSince,
  error,
  onRetry,
  children,
}: {
  phase: Phase;
  orbState: OrbState;
  level: () => number;
  /** Starts or ends the call. */
  onOrbPress: () => void;
  statusText: string;
  /** The tool Juno is using right now, or just used. */
  activeTool: ToolView | null;
  liveSince: number | null;
  error: string | null;
  onRetry: () => void;
  children: ReactNode;
}) {
  const live = phase === 'live';
  const elapsed = useElapsed(live ? liveSince : null);
  const badge = PHASE_BADGE[phase];
  const orbLabel = live ? 'End the call' : phase === 'connecting' ? 'Connecting' : 'Start the call';

  return (
    <Card className="h-full gap-0 py-0 [--card-spacing:--spacing(5)]">
      <CardHeader className="border-b py-4">
        <CardTitle className="flex items-center gap-2">
          Juno
          {phase !== 'idle' && (
            <Badge variant="outline" className={cn('h-5 gap-1.5 px-1.5 text-[0.7rem]', badge.className)}>
              {live && <span aria-hidden className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />}
              {badge.label}
            </Badge>
          )}
        </CardTitle>
        {elapsed && (
          <CardAction className="self-center">
            <span className="font-mono text-xs tabular-nums text-muted-foreground" aria-label={`Call time ${elapsed}`}>
              {elapsed}
            </span>
          </CardAction>
        )}
      </CardHeader>

      <CardContent className="flex min-h-0 flex-1 flex-col px-0">
        <div className="flex shrink-0 flex-col items-center gap-2 border-b px-4 pt-3 pb-4">
          <VoiceOrb state={orbState} level={level} label={orbLabel} onPress={onOrbPress} disabled={phase === 'connecting'} className="size-36 sm:size-40" />
          <p id="call-status" role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {statusText}
          </p>
          <div className="flex h-7 items-center" aria-live="polite">
            {activeTool && (
              <Badge
                variant="outline"
                className={cn(
                  'h-7 gap-1.5 rounded-full px-3 text-xs font-normal motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95',
                  activeTool.status === 'failed' ? 'border-destructive/30 text-destructive' : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
                )}
              >
                {activeTool.status === 'running' ? <Loader2 className="motion-safe:animate-spin" aria-hidden /> : <ToolIcon tool={activeTool.tool} />}
                {toolLabel(activeTool)}
              </Badge>
            )}
          </div>
        </div>
        {error && (
          <div className="border-b p-4">
            <Alert variant="destructive">
              <CircleAlert aria-hidden />
              <AlertTitle>{phase === 'live' ? 'Something went wrong' : 'The call did not go through'}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
              {phase !== 'live' && (
                <AlertAction>
                  <Button size="sm" variant="outline" onClick={onRetry}>
                    <RotateCcw aria-hidden /> Try again
                  </Button>
                </AlertAction>
              )}
            </Alert>
          </div>
        )}
        {children}
      </CardContent>
    </Card>
  );
}
