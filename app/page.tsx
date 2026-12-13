import { catalog } from '@/lib/wanderlark/catalog.ts';
import { customers } from '@/lib/wanderlark/customers.ts';
import { personaFor } from '@/lib/wanderlark/showcase.ts';
import { VoiceConsole } from './voice-console';

const usd = (n: number) => `$${n.toLocaleString('en-US')}`;
const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export default function Home() {
  const options = customers.map(({ id, displayName, story }) => ({ id, displayName, story, speakerName: personaFor(id).speakerName }));

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-14 px-5 py-10 sm:px-8 sm:py-14">
      <header className="flex flex-col gap-4">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-terracotta">{catalog.agency.name} · {catalog.agency.city}</p>
        <h1 className="max-w-3xl font-display text-4xl leading-[1.05] text-ink sm:text-6xl">
          {catalog.agency.tagline} <span className="italic text-terracotta">Talk to Juno</span>, our AI trip concierge.
        </h1>
        <p className="max-w-2xl text-lg text-ink/70">
          Juno suggests a trip, quotes the exact price and holds the booking while you talk. Pick who you are, press the button, and speak.
        </p>
      </header>

      <VoiceConsole customers={options} />

      <section aria-labelledby="trips" className="flex flex-col gap-5">
        <h2 id="trips" className="font-display text-3xl text-ink">The trips Juno can book</h2>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {catalog.trips.map((t) => {
            const next = t.departures.find((d) => d.seatsLeft > 0);
            return (
              <li key={t.code} className="flex flex-col gap-2 rounded-2xl bg-white/70 p-5 ring-1 ring-ink/10">
                <p className="text-xs uppercase tracking-[0.14em] text-ink/50">{t.country} · {t.nights} nights</p>
                <h3 className="font-display text-xl leading-snug text-ink">{t.name}</h3>
                <p className="text-sm text-ink/70">{t.summary}</p>
                <p className="mt-auto pt-2 text-sm">
                  <span className="font-semibold text-ink">{usd(t.priceUsd)}</span> <span className="text-ink/60">per adult</span>
                  <br />
                  <span className="text-ink/60">{next ? `Next: ${shortDate(next.date)}, ${next.seatsLeft} seats` : 'Sold out'}</span>
                </p>
              </li>
            );
          })}
        </ul>
      </section>

      <footer className="border-t border-ink/10 pt-6 text-sm text-ink/50">
        Demo only. {catalog.agency.name}, its trips and customers are fictional, and payments run in Stripe test mode. Voice by Speko.
      </footer>
    </main>
  );
}
