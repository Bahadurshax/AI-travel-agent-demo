// Showcase mode: an AI plays the demo customer and talks with Juno on its own.
// Everything here is made up for the demo; emails use example.com and phones the 555 range.
import { findCustomer } from './customers.ts';

export type ShowcaseLine = { source: 'agent' | 'customer'; text: string };

type Persona = {
  speakerName: string;
  /** A Speko TTS voice, pinned to one provider so it never changes mid-call. */
  voice: { provider: string; model: string; voice: string };
  facts: string;
  goal: string;
};

const googleVoice = (voice: string) => ({ provider: 'google-tts', model: 'gemini-3.8-flash-lite-tts', voice });

export const PERSONAS: Record<string, Persona> = {
  maya: {
    speakerName: 'Maya',
    voice: googleVoice('Kore'),
    facts:
      'You are Maya Chen, 38, from Austin. You and your husband Daniel Chen (40) went to Iceland with Wanderlark in February 2025 and loved it. Your wedding anniversary is in June. Email maya.chen@example.com, phone 512-555-0142, home airport Austin (AUS). Daniel is vegetarian.',
    goal:
      'You are warm and a little excited. You would like something romantic and warm, ideally in late spring or early summer, for the two of you, around 4,000 to 6,000 dollars in total. Ask one or two real questions (food, how active it is). If Juno suggests a fitting trip and date, say yes to the room upgrade, say yes to travel insurance, and book it. Use your returning-customer credit if offered.',
  },
  sam: {
    speakerName: 'Sam',
    voice: googleVoice('Puck'),
    facts:
      'You are Sam Rivera, 29, a software tester from Denver, traveling solo. Email sam.rivera@example.com, phone 720-555-0177, home airport Denver (DEN). No dietary needs.',
    goal:
      'You were looking at the Bali retreat. You are a bit price-conscious and ask what is included and what the single room costs. You want a room to yourself. Decline the upgrade, decline insurance at first but accept it if Juno explains it briefly. Book Bali if a date in the next few months works.',
  },
  okafor: {
    speakerName: 'Ada',
    voice: googleVoice('Aoede'),
    facts:
      'You are Ada Okafor, calling for your family from Houston: you (Ada Okafor, 41), your husband Chidi Okafor (43), and your kids Obi (10) and Nneka (7). Email ada.okafor@example.com, phone 713-555-0108, home airport Houston (IAH). Nneka has a peanut allergy.',
    goal:
      'You want a summer trip that works for two kids, with some adventure but nothing too strenuous. Ask how kid-friendly it is and what children pay. Mention the peanut allergy. Take travel insurance, skip the upgrade, and book if the price for the four of you sounds fair.',
  },
  guest: {
    speakerName: 'Alex',
    voice: googleVoice('Charon'),
    facts:
      'You are Alex Morgan, 35, from Seattle, new to Wanderlark. Email alex.morgan@example.com, phone 206-555-0163, home airport Seattle (SEA). Traveling with your partner Jamie Lee (34).',
    goal:
      'Give your name when asked. You want an adventurous trip with great landscapes for two, early next year, and are open to ideas. Ask what the trip involves day to day. Take the insurance, skip the upgrade, and book the trip Juno recommends if it fits.',
  },
};

export function personaFor(customerId: string): Persona {
  return PERSONAS[customerId] ?? PERSONAS.guest;
}

export const END_TOKEN = '<END>';

/** System prompt for the AI that plays the customer. */
export function customerSystemPrompt(customerId: string): string {
  const p = personaFor(customerId);
  const record = findCustomer(customerId);
  return `You are role-playing a customer on a live voice call with Juno, the AI trip concierge of Wanderlark Travel. Your lines are spoken aloud by a text-to-speech voice.

Who you are: ${p.facts}
${record && record.id !== 'guest' ? `What Wanderlark's records say about you: ${record.story}\n` : ''}What you want: ${p.goal}

How to talk:
- Reply with only what you say next, as plain spoken words. No stage directions, no emojis, no lists, no quotes.
- Keep each reply to one or two short sentences, like a real phone call. Answer what Juno asked.
- Give your details only when Juno asks for them. When asked for an email, say it plainly, for example "maya dot chen at example dot com".
- When Juno reads back the booking and asks to confirm, say yes clearly if it matches what you agreed.
- Never read out card numbers or bank details. If Juno mentions a payment link, just thank her.
- Stay in character. You are the customer, never the agent.
- When the conversation is over (Juno has wrapped up or said goodbye), say a short goodbye and then write ${END_TOKEN} at the very end.`;
}

/** The call so far, from the customer's point of view: Juno speaks as "user". */
export function customerMessages(customerId: string, lines: ShowcaseLine[]) {
  return [
    { role: 'system' as const, content: customerSystemPrompt(customerId) },
    ...lines.map((l) => ({ role: l.source === 'agent' ? ('user' as const) : ('assistant' as const), content: l.text })),
  ];
}

/** Splits the model's reply into the spoken text and whether the customer is done. */
export function parseCustomerReply(raw: string): { text: string; done: boolean } {
  const done = raw.includes(END_TOKEN);
  const text = raw
    .replaceAll(END_TOKEN, '')
    .replace(/^\s*(Maya|Sam|Ada|Alex|Customer)\s*:\s*/i, '')
    .replace(/[*_#`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { text, done };
}

export const MAX_SHOWCASE_LINES = 80;

/** Validates the transcript the browser sends. Returns null if it is not a list of short lines. */
export function parseShowcaseLines(v: unknown): ShowcaseLine[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_SHOWCASE_LINES) return null;
  const out: ShowcaseLine[] = [];
  for (const item of v) {
    if (typeof item !== 'object' || item === null) return null;
    const { source, text } = item as Record<string, unknown>;
    if ((source !== 'agent' && source !== 'customer') || typeof text !== 'string' || text.length > 2000) return null;
    if (text.trim()) out.push({ source, text: text.trim() });
  }
  return out.length ? out : null;
}
