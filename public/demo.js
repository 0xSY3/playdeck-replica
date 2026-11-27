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
const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
// What the pages added since the demo state was made.
state.helpers ??= [{ id: 'demo-cursor', name: 'Cursor', at: ago(30) }];
state.week ??= { answered: 23 };
state.sleep ??= { awakeSince: ago(9.5) };
const points = [
  { id: 'v7', at: ago(2), comment: 'Before: comment on acme/site#38', auto: false },
  { id: 'v6', at: ago(9), comment: 'Nightly', auto: false },
  { id: 'v5', at: ago(20), comment: 'Before: deploy', auto: false },
  { id: 'v4', at: ago(27), comment: 'Saved by you', auto: false },
  { id: 'v3', at: ago(33), comment: 'Nightly', auto: false },
  { id: 'v2', at: ago(40), comment: 'Before: comment on acme/site#12', auto: false },
  { id: 'v1', at: ago(52), comment: 'initial checkpoint', auto: false },
];
// The examples' own replicas answer from their facts on a real Sprite; here each has one answer.
const OTHERS = {
  'noor-haddad': 'Noor designs interfaces and writes the front-end for them. Right now that is Burdock, a set of accessible form components.',
  'ines-valcourt': 'Ines maintains wrenwire, a small HTTP client for JavaScript. The next release drops the last dependency.',
  'aiyana-brooks': 'Aiyana is making Gullpoint Light, a puzzle game about keeping a lighthouse lit through a storm, in Godot.',
  'juno-abara': 'Juno audits web applications and smart contracts at Lowmoor Security, and says what to fix first.',
};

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
  '/owner/machine': () => ({
    available: true, name: 'alex', url: 'https://alex.sprites.example', version: '0.0.5', up: 9.5 * 3600,
    disk: { total: 105_542_934_528, used: 1_284_505_600 }, memory: { total: 16_772_874_240, used: 2_919_235_584 },
    services: [{ name: 'web', status: 'running', since: ago(26), restarts: 0 }],
    sleep: { since: ago(52), gaps: [{ from: ago(47), to: ago(41) }, { from: ago(30), to: ago(28) }, { from: ago(16), to: ago(9.5) }], awakeSince: state.sleep.awakeSince },
    saves: { count: points.length, last: points[0] },
  }),
  '/owner/saves': () => ({ available: true, points }),
  '/owner/save': async ({ comment }) => {
    const point = { id: `v${points.length + 1}`, at: now(), comment, auto: false };
    points.unshift(point);
    await receipt('saved', { id: point.id, comment });
    return point;
  },
  '/owner/dinner': async ({ question }) => {
    await new Promise((resolve) => { setTimeout(resolve, THINKING_MS); });
    const said = /work|do|build|make/i.test(question)
      ? ['Clocks that follow the sea, at Tide, and kite, wind maps for a phone. I am going to Local-First Conf in Berlin.', 'Tide clocks, and kite had just gone up on GitHub.', 'Tide clocks. That was all I knew then.', 'I did not know yet. Nobody had told me.']
      : ['No model answers in this demo; on a replica of your own each of them answers from its own day.', 'I did not know yet.', 'I did not know yet.', 'I did not know yet.'];
    return { selves: [{ id: 'today', at: now() }, ...points.filter((p) => p.comment !== 'Before: deploy').slice(1, 4)].map((self, i) => ({ id: self.id, at: self.at, answer: said[i] })) };
  },
  '/owner/ask-replica': async ({ to }) => {
    await new Promise((resolve) => { setTimeout(resolve, THINKING_MS); });
    if (!OTHERS[to]) throw new NotHere('In this demo only the four examples answer');
    await receipt('done', { actor: 'owner', action: 'replica.ask', what: `ask the example replica ${to}`, why: 'asked by the owner on their page' });
    return { reply: OTHERS[to] };
  },
  '/owner/connect-agent': ({ name }) => {
    const helper = { id: crypto.randomUUID().slice(0, 12), name, at: now() };
    state.helpers = [...state.helpers, helper];
    return { ...helper, key: 'pdr_this-is-a-demo-key-it-opens-nothing' };
  },
  '/owner/disconnect-agent': ({ id }) => { state.helpers = state.helpers.filter((h) => h.id !== id); },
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
