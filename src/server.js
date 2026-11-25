import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Agent } from './agent.js';
import { GatewayError } from './gateway.js';
import { Jobs } from './jobs.js';
import { ModelError } from './model.js';
import { SignInError } from './owner.js';
import { PasskeyError } from './passkey.js';
import { ProfileError } from './profiles.js';
import { LockedError, WrongKeyError } from './sealed.js';
import { AbilityError } from './trouble.js';

const DEFAULT_PORT = 8080;
const MAX_BODY = 64 * 1024;
const MAX_WORDS = 2000;
// Strangers cost model calls. Per address in ten minutes, and for everyone together in an hour.
const ASKS_PER_ADDRESS = 12;
const ASKS_ALL = 120;
const TEN_MINUTES = 10 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
// Only what is in the folder when it starts, so a path from outside is looked up and never built.
const FILES = Object.fromEntries([
  ['/', 'index.html'],
  ['/owner', 'owner.html'],
  ['/demo', 'demo.html'],
  ...['', 'apps/'].flatMap((folder) => readdirSync(join(PUBLIC, folder)).filter((name) => extname(name) in TYPES && extname(name) !== '.html').map((name) => [`/${folder}${name}`, `${folder}${name}`])),
]);
// The proxy in front keeps its connections for a while. One we close first can lose the request it is just sending.
const KEEP_ALIVE_MS = 75_000;
// Receipts a page gets at once.
const LAST_RECEIPTS = 200;

const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// The first that fits; anything else is our own fault and says nothing about itself.
const STATUSES = [[SignInError, 401], [PasskeyError, 401], [WrongKeyError, 403], [LockedError, 423], [AbilityError, 400], [ProfileError, 400], [ModelError, 502], [GatewayError, 502]];

function statusOf(error) {
  return error.status ?? STATUSES.find(([kind]) => error instanceof kind)?.[1] ?? 500;
}

async function readJson(request) {
  if (!/^application\/json\b/.test(request.headers['content-type'] ?? '')) throw new Refused(415, 'send JSON');
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > MAX_BODY) throw new Refused(413, 'too much');
    parts.push(part);
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (error) {
    throw new Refused(400, `not JSON: ${error.message}`);
  }
  throw new Refused(400, 'send an object');
}

// The name is pinned to this host by its prefix, and Strict keeps it off requests other sites start.
const COOKIE = '__Host-owner';
const cookie = (token, seconds) => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
const tokenOf = (request) => (request.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

const said = (value, label = 'the text', max = MAX_WORDS) => {
  if (typeof value !== 'string' || !value.trim()) throw new Refused(400, `${label} is empty`);
  if (value.length > max) throw new Refused(400, `${label} is longer than ${max} characters`);
  return value.trim();
};

function key(value) {
  const bytes = Buffer.from(String(value ?? ''), 'base64url');
  if (bytes.length !== 32) throw new Refused(400, 'the memory key is 32 bytes');
  return bytes;
}

function siteOf(request) {
  const host = request.headers.host ?? '';
  // A Sprite's own address, or this laptop while developing.
  if (/^[a-z0-9-]+\.sprites\.app$/.test(host)) return { origin: `https://${host}`, rpId: host };
  if (/^localhost:\d+$/.test(host)) return { origin: `http://${host}`, rpId: 'localhost' };
  throw new Refused(400, 'open this page at its own address');
}

class Limits {
  #byAddress = new Map();
  #all = [];

  check(address, now) {
    const fresh = (times, span) => times.filter((at) => at > now - span);
    this.#all = fresh(this.#all, HOUR);
    const own = fresh(this.#byAddress.get(address) ?? [], TEN_MINUTES);
    if (own.length >= ASKS_PER_ADDRESS || this.#all.length >= ASKS_ALL) throw new Refused(429, 'that is a lot of messages, try again later');
    own.push(now);
    this.#all.push(now);
    this.#byAddress.set(address, own);
    if (this.#byAddress.size > 5000) this.#byAddress.clear();
  }
}

function ownerState(agent) {
  const { memory, mine, open } = agent;
  return {
    owner: { name: agent.owner.record.name, passkeys: agent.owner.passkeys.length },
    memory: { unlocked: memory.unlocked, until: memory.unlockedUntil, facts: memory.unlocked ? mine.facts : null },
    open: open.facts,
    held: agent.gate.held().filter((r) => r.state === 'waiting').map((r) => ({ ...r, what: agent.abilities[r.action]?.what(r.params) ?? r.action, words: r.params[agent.abilities[r.action]?.words] ?? '' })),
    rules: agent.gate.rules,
    suggestions: agent.gate.suggestions(),
    receipts: { last: agent.receipts.log.records.slice(-LAST_RECEIPTS).reverse(), count: agent.receipts.log.records.length, broken: agent.receipts.firstBroken() },
    abilities: Object.entries(agent.abilities).map(([name, { title, neverAlone }]) => ({ name, title, always: neverAlone ?? null })),
    notes: agent.notes.records.slice(-40).reverse(),
    reminders: agent.reminders.records,
    people: agent.people.records.map(({ name, at }) => ({ name, at })),
    settings: { ...agent.config.get(), telegramChat: undefined, telegramPaired: agent.telegram.paired },
    awake: { held: agent.awake.held, problem: agent.awake.problem, up: Math.round(process.uptime()) },
    watch: { last: agent.watch.last, problem: agent.watch.problem },
    mail: { last: agent.mailWatch.last, problem: agent.mailWatch.problem },
    telegram: { problem: agent.telegram.problem },
  };
}

// What the owner may set from the page, and how each is checked.
const SETTINGS = {
  about: (v) => (v === '' ? '' : said(v, 'about you', 600)),
  signature: (v) => (v === '' ? '' : said(v, 'the signature', 200)),
  model: (v) => said(v, 'the model', 120),
  modelConnector: (v) => said(v, 'the connector', 80),
  telegramConnector: (v) => said(v, 'the connector', 80),
  slackChannel: (v) => (v === '' ? '' : said(v, 'the channel', 80)),
  askOn: (v) => { if (!['web', 'telegram', 'slack'].includes(v)) throw new Refused(400, 'ask on web, telegram or slack'); return v; },
  repos: (v) => {
    // owner/name, as GitHub allows them
    if (!Array.isArray(v) || v.length > 20 || !v.every((r) => /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(r))) throw new Refused(400, 'repositories are written owner/name');
    return [...new Set(v)];
  },
  leaveOut: (v) => {
    // Two letters would be found in half of all words.
    if (!Array.isArray(v) || v.length > 20 || !v.every((n) => typeof n === 'string' && n.trim().length > 2 && n.length <= 40)) throw new Refused(400, 'up to twenty names of three letters or more');
    return [...new Set(v.map((n) => n.trim()))];
  },
  // Composio's id of a connected account
  mailAccount: (v) => { if (v !== '' && !/^ca_[A-Za-z0-9_-]{6,40}$/.test(v)) throw new Refused(400, 'an account id starts with ca_'); return v; },
  watchingMail: Boolean,
  watching: Boolean,
  includeOwn: Boolean,
  awake: Boolean,
  door: Boolean,
};

const OWNER_ROUTES = {
  'GET /owner/state': async ({ agent }) => ({ ...ownerState(agent), connectors: await agent.connectors().then((list) => list.map(({ provider, name }) => ({ provider, name })), (error) => { console.error(error.message); return null; }) }),
  'POST /owner/unlock': ({ agent, body }) => agent.unlock(key(body.key), Number(body.hours)),
  'POST /owner/lock': ({ agent }) => agent.lock(),
  'POST /owner/new-key': ({ agent, body }) => agent.newKey({ oldKey: key(body.key), newKey: key(body.newKey), passkey: typeof body.id === 'string' ? body.id : null, wrapped: typeof body.wrapped === 'string' ? body.wrapped : null, hours: Number(body.hours) }),
  'POST /owner/chat': ({ agent, body }) => agent.talk(said(body.text)),
  'POST /owner/approve': ({ agent, body }) => agent.approve(said(body.id), body.words === undefined ? null : said(body.words, 'the words', 4000)),
  'POST /owner/decline': ({ agent, body }) => agent.decline(said(body.id)),
  'POST /owner/rules': ({ agent, body }) => {
    if (!Array.isArray(body.rules) || body.rules.length > 200) throw new Refused(400, 'send the list of rules');
    try {
      agent.gate.setRules(body.rules.map(({ action, actor, effect, perDay }) => ({ action, effect, ...(actor && { actor }), ...(perDay && { perDay }) })));
    } catch (error) {
      throw new Refused(400, error.message);
    }
  },
  'POST /owner/learn': ({ agent, body }) => agent.mine.learn({ subject: said(body.subject, 'who', 160), relation: said(body.relation, 'what', 160), object: said(body.object, 'the rest', 160), source: 'owner' }),
  'POST /owner/read-profile': ({ agent, body }) => agent.readProfile(said(body.kind, 'the kind', 20), said(body.value, 'the link', 300)),
  'POST /owner/keep-profile': ({ agent, body }) => {
    const lists = [body.facts, body.habits];
    if (!lists.every((list) => Array.isArray(list) && list.length <= 100)) throw new Refused(400, 'send the facts to keep');
    return agent.keepProfile({
      from: said(body.from, 'where it is from', 300),
      facts: body.facts.map((f) => ({ subject: said(f?.subject, 'who', 160), relation: said(f?.relation, 'what', 160), object: said(f?.object, 'the rest', 160) })),
      habits: body.habits.map((habit) => said(habit, 'the habit', 160)),
    });
  },
  'POST /owner/forget': ({ agent, body }) => {
    const id = said(body.id);
    if (!agent.open.forget(id) && !agent.mine.forget(id)) throw new Refused(404, 'no such fact');
    agent.receipts.add('forgot a fact', { id });
  },
  'POST /owner/open': ({ agent, body }) => agent.setOpen(said(body.id), body.open === true),
  'POST /owner/settings': async ({ agent, body }) => {
    const changes = Object.fromEntries(Object.entries(body).map(([name, value]) => {
      if (!Object.hasOwn(SETTINGS, name)) throw new Refused(400, `no such setting: ${name}`);
      return [name, SETTINGS[name](value)];
    }));
    if (changes.watching && !agent.config.get().watching) changes.watchingSince = agent.now().toISOString();
    if (changes.watchingMail && !agent.config.get().watchingMail) changes.watchingMailSince = agent.now().toISOString();
    agent.config.set(changes);
    if ('mailAccount' in changes) agent.useMail(changes.mailAccount);
    if ('awake' in changes) await agent.awake.set(changes.awake);
  },
  'POST /owner/pair': ({ agent }) => ({ code: agent.telegram.pairCode() }),
  'POST /owner/unpair': ({ agent }) => agent.config.set({ telegramChat: null, askOn: 'web' }),
  'POST /owner/invite': ({ agent, body }) => ({ key: agent.invite(said(body.name, 'the name', 60)) }),
  'POST /owner/uninvite': ({ agent, body }) => agent.uninvite(said(body.name, 'the name', 60)),
  'POST /owner/passkey': ({ agent, body }) => agent.owner.addPasskey({ made: body.made ?? {}, challenge: body.challenge, wrapped: body.wrapped ?? null }),
  'POST /owner/note-done': ({ agent, body }) => agent.notes.rewrite(agent.notes.records.filter((n) => n.at !== body.at)),
};

// These wait on the model or on a reader.
const SLOW = new Set(['POST /owner/chat', 'POST /owner/read-profile', 'POST /owner/approve']);

const OPEN_ROUTES = {
  'GET /health': () => ({ ok: true }),
  'GET /me': ({ agent }) => ({ enrolled: agent.owner.enrolled, name: agent.owner.record?.name ?? null, about: agent.config.get().about, door: agent.config.get().door, knows: agent.open.facts.length, awake: agent.awake.held }),
  'GET /thread': ({ agent, url }) => ({ messages: agent.thread(url.searchParams.get('id') ?? '') }),
  'POST /ask': ({ agent, body, request, limits }) => {
    if (!agent.config.get().door) throw new Refused(403, 'this replica does not take messages at the moment');
    limits.check(request.headers['fly-client-ip'] ?? request.headers['x-forwarded-for']?.split(',')[0] ?? request.socket.remoteAddress, agent.now().getTime());
    return agent.ask({ text: said(body.text), thread: body.thread, key: typeof body.key === 'string' ? body.key : null });
  },
  // The wrapped memory key is for someone signed in. A stranger has no use for it, so a stranger is not sent it.
  'GET /owner/challenge': ({ agent, request }) => {
    const isOwner = agent.owner.isSignedIn(tokenOf(request));
    return { challenge: agent.owner.challenge(), enrolled: agent.owner.enrolled, rpId: agent.owner.record?.rpId ?? null, passkeys: agent.owner.passkeys.map(({ id, wrapped }) => (isOwner ? { id, wrapped } : { id })) };
  },
  'POST /owner/check-code': ({ agent, body }) => agent.owner.checkCode(body.code),
  'POST /owner/enroll': ({ agent, body, request }) => {
    const memoryKey = key(body.key);
    const token = agent.owner.enroll({ code: body.code, name: said(body.name, 'your name', 60), made: body.made ?? {}, challenge: body.challenge, wrapped: typeof body.wrapped === 'string' ? body.wrapped : null, ...siteOf(request) });
    if (!agent.memory.enrolled) agent.memory.enroll(memoryKey);
    agent.unlock(memoryKey, 24);
    agent.receipts.add('owner enrolled', { name: agent.owner.record.name });
    return { token };
  },
  'POST /owner/sign-in': ({ agent, body }) => {
    const token = agent.owner.signIn(body);
    agent.receipts.add('owner signed in', {});
    return { token, wrapped: agent.owner.passkeys.find((p) => p.id === body.id).wrapped };
  },
};

function serveFile(response, name) {
  const body = readFileSync(join(PUBLIC, name));
  response.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(name)], 'Cache-Control': 'no-cache' });
  response.end(body);
}

function send(response, status, value, headers = {}) {
  response.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  response.end(JSON.stringify(value));
}

function sendJob(response, job) {
  if (!job) throw new Refused(404, 'that answer is no longer here, try again');
  return job.job ? send(response, 202, job) : send(response, 200, job.value ?? {});
}

// Read as one whole address. Given apart from its host, a path such as // is taken for a host, and one the parser
// refuses would throw here while an error is being answered, which ends the process.
const urlOf = (request) => new URL(`http://sprite${request.url.startsWith('/') ? request.url : '/'}`);

async function route(request, response, { agent, limits, jobs }) {
  const url = urlOf(request);
  const name = `${request.method} ${url.pathname}`;
  if (request.method === 'GET' && Object.hasOwn(FILES, url.pathname)) return serveFile(response, FILES[url.pathname]);
  const isOwners = Object.hasOwn(OWNER_ROUTES, name) || name === 'POST /owner/sign-out' || name === 'GET /owner/job';
  if (!isOwners && !Object.hasOwn(OPEN_ROUTES, name)) throw new Refused(404, 'not found');

  // A browser always names the page a POST comes from. Anything that changes something must come from this site.
  if (request.method === 'POST' && (request.headers.origin ?? '') !== siteOf(request).origin) throw new Refused(403, 'sent from another site');
  const token = tokenOf(request);
  if (isOwners && !agent.owner.isSignedIn(token)) throw new Refused(401, 'sign in first');
  if (name === 'POST /owner/sign-out') {
    agent.owner.signOut(token);
    return send(response, 200, {}, { 'Set-Cookie': cookie('', 0) });
  }
  if (name === 'GET /owner/job') return sendJob(response, await jobs.wait(url.searchParams.get('id')));
  const body = request.method === 'POST' ? await readJson(request) : {};
  const work = () => (OWNER_ROUTES[name] ?? OPEN_ROUTES[name])({ agent, body, request, url, limits });
  if (SLOW.has(name)) return sendJob(response, await jobs.begin(work));
  const result = await work();
  if (result?.token) {
    const { token: made, ...rest } = result;
    return send(response, 200, rest, { 'Set-Cookie': cookie(made, 12 * 60 * 60) });
  }
  return send(response, 200, result ?? {});
}

export function makeServer(agent, { jobs = new Jobs() } = {}) {
  const limits = new Limits();
  const server = createServer((request, response) => {
    route(request, response, { agent, limits, jobs }).catch((error) => {
      const { pathname } = urlOf(request);
      const status = statusOf(error);
      if (status >= 500) console.error(`${request.method} ${pathname}: ${error.message}`);
      // Behind the sign-in the owner may read the reason; to anyone else a fault of ours says nothing about itself.
      const told = status !== 500 || (Object.hasOwn(OWNER_ROUTES, `${request.method} ${pathname}`) && agent.owner.isSignedIn(tokenOf(request)));
      send(response, status, { error: told ? error.message : 'something went wrong here' });
    });
  });
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.env.DATA_DIR ?? '/home/sprite/data';
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const agent = new Agent({ dir });
  agent.start();
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  makeServer(agent).listen(port, () => console.log(`listening on ${port}`));
}
