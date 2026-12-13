'use client';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

export type CustomerOption = { id: string; displayName: string; story: string; speakerName: string; returning?: boolean };

export const initials = (name: string) =>
  name
    .replace(/^The\s+/i, '')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** Shared look for a selectable card that wraps a radio (the shadcn "choice card" pattern). */
const choice =
  'flex cursor-pointer items-start gap-3 rounded-lg border bg-card p-3 transition-colors hover:bg-accent/60 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent/60 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50';

export function CustomerPicker({
  customers,
  value,
  onChange,
  disabled,
}: {
  customers: CustomerOption[];
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <p id="customer-label" className="text-sm font-medium">
        Caller
      </p>
      <RadioGroup aria-labelledby="customer-label" value={value} onValueChange={onChange} disabled={disabled} className="gap-2">
        {customers.map((c) => (
          <label key={c.id} className={choice}>
            <Avatar className="mt-0.5">
              <AvatarFallback className="text-xs font-medium">{initials(c.displayName)}</AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{c.displayName}</span>
                {c.returning && (
                  <Badge variant="secondary" className="h-5 px-1.5 text-[0.7rem]">
                    Returning
                  </Badge>
                )}
              </span>
              <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">{c.story}</span>
            </span>
            <RadioGroupItem value={c.id} aria-label={c.displayName} className="mt-1" />
          </label>
        ))}
      </RadioGroup>
    </div>
  );
}
