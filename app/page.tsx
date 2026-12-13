import { Plane } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { catalog } from '@/lib/wanderlark/catalog.ts';
import { customers } from '@/lib/wanderlark/customers.ts';
import { personaFor } from '@/lib/wanderlark/showcase.ts';
import { VoiceConsole } from './voice-console';

export default function Home() {
  const options = customers.map(({ id, displayName, story, returningCustomer }) => ({
    id,
    displayName,
    // An AI plays every caller, so the guest file's "be yourself" note does not fit here.
    story: id === 'guest' ? 'A new caller with no record.' : story,
    returning: returningCustomer,
    speakerName: personaFor(id).speakerName,
  }));

  return (
    <>
      <a
        href="#console"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:text-primary-foreground"
      >
        Skip to the call
      </a>

      <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <a href="#top" className="flex items-center gap-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <span aria-hidden className="grid size-7 place-items-center rounded-md bg-primary text-primary-foreground">
              <Plane className="size-4" />
            </span>
            <span className="font-semibold tracking-tight">{catalog.agency.name}</span>
          </a>
          <nav aria-label="Page" className="flex items-center gap-1">
            <Button asChild size="sm">
              <a href="#console">Talk to Juno</a>
            </Button>
          </nav>
        </div>
      </header>

      <main id="top" className="flex-1">
        <section aria-labelledby="hero" className="mx-auto w-full max-w-6xl px-4 pt-12 sm:px-6 sm:pt-16">
          <h1 id="hero" className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Talk to Juno
          </h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Juno is {catalog.agency.name}&rsquo;s AI travel agent. Pick a caller and listen while an AI customer talks with her: she suggests a trip, quotes the price and holds the booking.
          </p>
        </section>

        <div className="mx-auto flex w-full max-w-6xl flex-col gap-16 px-4 pt-8 pb-14 sm:px-6">
          <VoiceConsole customers={options} />

        </div>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:justify-between sm:px-6">
          <p>{catalog.agency.name} and its trips and customers are fictional. Payments use Stripe test mode.</p>
          <p>Voice by Speko</p>
        </div>
      </footer>
    </>
  );
}
