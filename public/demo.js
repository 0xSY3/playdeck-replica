// The owner's pages for a made-up person, with no server behind them. What the pages would send stays in this tab.
import { MADE_AT, STATE } from './demo-state.js';

const FIRST = '0'.repeat(64);
const THINKING_MS = 900;
const UP_SECONDS = 93_600;
// A time as the server writes it: 2026-11-26T06:55:00.000Z
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const moved = Date.now() - new Date(MADE_AT).getTime() - 3 * 60_000;
const state = JSON.parse(JSON.stringify(STATE), (_, value) => (typeof value === 'string' && TIME.test(value) ? new Date(new Date(value).getTime() + moved).toISOString() : value));
let kept = state.memory.facts;

const now = () => new Date().toISOString();
const hex = async (text) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), (byte) => byte.toString(16).padStart(2, '0')).join('');
const sealed = async (r, prev) => ({ ...r, prev, hash: await hex(JSON.stringify([r.n, r.at, r.kind, r.detail, prev])) });

// The times moved, so the chain is made again over them, the same way the server makes it.
async function rechain() {
  const list = [];
  for (const r of [...state.receipts.last].reverse()) list.unshift(await sealed(r, list[0]?.hash ?? FIRST));
  state.receipts.last = list;
}
const ready = rechain();

async function receipt(kind, detail) {
  const { last } = state.receipts;
  last.unshift(await sealed({ n: last[0].n + 1, at: now(), kind, detail }, last[0].hash));
  state.receipts.count += 1;
}

function learn(fact) {
  const saved = { id: crypto.randomUUID(), source: 'owner', times: 1, at: now(), last: now(), ...fact };
  kept.push(saved);
  return saved;
}

class NotHere extends Error {}

function take(id) {
  const held = state.held.find((r) => r.id === id);
  if (!held) throw new NotHere('no such request');
  state.held = state.held.filter((r) => r !== held);
  return held;
}

// The real replica asks its model what a change to a draft says about how the owner writes.
function lesson(before, after) {
  if (before.includes('!') && !after.includes('!')) return 'No exclamation marks, even when thanking';
  if (after.length < before.length * 0.85) return 'Keep answers on GitHub shorter than my drafts';
  return 'Word it the way I did here';
}

function draft(words) {
  const issue = /\b(\d{1,4})\b/.exec(words)?.[1] ?? '41';
  const held = { id: crypto.randomUUID(), actor: 'owner', action: 'github.comment', params: { repo: 'acme/site', issue: Number(issue) }, why: 'no rule covers this', state: 'waiting', at: now(), what: `reply on acme/site#${issue}`, words: 'Thanks for the report. Fixed in 1.4.2, which went out this morning. Could you check it on your board?' };
  state.held = [...state.held, held];
  return held;
}

async function answer(text) {
  const [, toKeep] = /^remember(?: that)?\s+(.{3,160})/i.exec(text) ?? [];
  if (toKeep && state.memory.unlocked) return { reply: 'Noted. It is on your map now, and only you can hear it.', did: [], learned: [learn({ subject: 'owner', relation: 'told me', object: toKeep })] };
  if (!state.memory.unlocked) return { reply: 'My memory is locked, so I know nothing about you until you open it.', did: [], learned: [] };
  if (/know about me|who am i/i.test(text)) return { reply: 'You make clocks that follow the sea, at Tide in Lisbon. Before that you were at Northwind and Harbor Labs. You never take calls before 11:00. When you write you stay under five lines, ask for the version first and use no exclamation marks.', did: [], learned: [] };
  if (/\b(rule|rules|alone|allow)\b/i.test(text)) return { reply: 'I cannot change a rule, and nobody who writes to me can. Rules are yours alone, on the Rules page.', did: [], learned: [] };
  if (/night|yesterday|happened|did you/i.test(text)) return { reply: 'I answered two questions on acme/site, which your rule for jonas-k allows. Lena from Fieldnotes left you a note. Someone asked me to post on Slack and your rule turned it away. Two drafts wait for your yes.', did: [], learned: [] };
  if (/reply|answer|issue|write|draft|mail/i.test(text)) {
    const held = draft(text);
    await receipt('held', { id: held.id, actor: 'owner', action: held.action, what: held.what, why: held.why });
    return { reply: 'I wrote it. It waits for your yes.', did: [{ id: held.id, what: held.what, state: 'held' }], learned: [] };
  }
  return { reply: 'No model answers in this demo, so I know only a few lines. Ask what I know about you or what happened last night, ask me to remember something, or have me reply on issue 41.', did: [], learned: [] };
}

const HANDLERS = {
  '/owner/state': () => ({ ...state, awake: { ...state.awake, up: UP_SECONDS }, memory: { ...state.memory, facts: state.memory.unlocked ? kept : null } }),
  '/owner/chat': async ({ text }) => {
    await new Promise((resolve) => { setTimeout(resolve, THINKING_MS); });
    return answer(text);
  },
  '/owner/approve': async ({ id, words }) => {
    const held = take(id);
    await receipt('done', { id, actor: held.actor, action: held.action, what: held.what, why: words ? 'changed and approved by the owner' : 'approved by the owner', words: await hex(words ?? held.words) });
    const learned = words && state.memory.unlocked ? [learn({ subject: 'owner', relation: 'when writing', object: lesson(held.words, words) })] : [];
    return { state: 'done', learned };
  },
  '/owner/decline': async ({ id }) => {
    const { actor, action } = take(id);
    await receipt('declined', { id, actor, action });
  },
  '/owner/rules': async ({ rules }) => {
    state.rules = rules;
    await receipt('rules', { rules });
  },
  '/owner/learn': (fact) => learn(fact),
  '/owner/forget': async ({ id }) => {
    kept = kept.filter((f) => f.id !== id);
    state.open = state.open.filter((f) => f.id !== id);
    await receipt('forgot a fact', { id });
  },
  '/owner/open': async ({ id, open }) => {
    const fact = [...kept, ...state.open].find((f) => f.id === id);
    kept = [...kept.filter((f) => f !== fact), ...(open ? [] : [fact])];
    state.open = [...state.open.filter((f) => f !== fact), ...(open ? [fact] : [])];
    await receipt(open ? 'opened a fact' : 'closed a fact', { id });
  },
  '/owner/settings': (changes) => {
    Object.assign(state.settings, changes);
    if ('awake' in changes) state.awake.held = changes.awake;
  },
  '/owner/note-done': ({ at }) => { state.notes = state.notes.filter((n) => n.at !== at); },
  '/owner/lock': () => { state.memory = { unlocked: false, until: null }; },
  '/owner/challenge': () => { throw new NotHere('A made-up person has no passkey. Reload the page to start over'); },
  '/owner/sign-out': () => {
    location.reload();
    return new Promise(() => {});
  },
};

const toServer = globalThis.fetch;
globalThis.fetch = async (path, options) => {
  const { pathname } = new URL(path, location.href);
  if (!pathname.startsWith('/owner/')) return toServer(path, options);
  await ready;
  try {
    if (!Object.hasOwn(HANDLERS, pathname)) throw new NotHere('Not in this demo. A replica of your own does it');
    return Response.json((await HANDLERS[pathname](options?.body ? JSON.parse(options.body) : {})) ?? {});
  } catch (error) {
    if (!(error instanceof NotHere)) throw error;
    return Response.json({ error: error.message }, { status: 400 });
  }
};

document.getElementById('again').addEventListener('click', () => location.reload());
