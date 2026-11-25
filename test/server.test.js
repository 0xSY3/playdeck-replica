import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { test } from 'node:test';
import { Jobs } from '../src/jobs.js';
import { makeServer } from '../src/server.js';
import { ORIGIN, RP_ID, device, world } from './helpers.js';

async function serve({ jobs, ...setup } = {}) {
  const made = world(setup);
  const server = makeServer(made.agent, { jobs }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const ask = (path, { body, method = body ? 'POST' : 'GET', cookie, origin = ORIGIN, type = 'application/json', raw, host = RP_ID } = {}) => new Promise((resolve, reject) => {
    const headers = { Host: host, ...(method === 'POST' && { 'Content-Type': type }), ...(method === 'POST' && origin && { Origin: origin }), ...(cookie && { Cookie: cookie }) };
    const call = request({ port: server.address().port, path, method, headers }, async (response) => {
      const parts = [];
      for await (const part of response) parts.push(part);
      const text = Buffer.concat(parts).toString();
      resolve({ status: response.statusCode, headers: response.headers, body: /json/.test(response.headers['content-type']) ? JSON.parse(text) : text });
    });
    call.on('error', reject);
    call.end(raw ?? (body ? JSON.stringify(body) : undefined));
  });
  return { ...made, ask, port: server.address().port, close: () => server.close() };
}

const cookieOf = (response) => response.headers['set-cookie'][0].split(';')[0];

async function arrive(w) {
  const passkey = device();
  const { challenge } = (await w.ask('/owner/challenge')).body;
  const done = await w.ask('/owner/enroll', { body: { code: w.code(), name: 'Alex', challenge, made: passkey.make(challenge), wrapped: 'w', key: w.key.toString('base64url') } });
  assert.equal(done.status, 200);
  return { passkey, done, cookie: cookieOf(done) };
}

test('the pages and health answer, with a policy that allows nothing from elsewhere', async () => {
  const w = await serve();
  for (const path of ['/', '/owner', '/style.css', '/owner.js', '/visitor.js', '/keys.js', '/graph.js', '/mark.svg', '/geist.woff2']) {
    const { status, headers } = await w.ask(path);
    assert.equal(status, 200, path);
    assert.match(headers['content-security-policy'], /default-src 'none'/);
  }
  assert.deepEqual((await w.ask('/health')).body, { ok: true });
  assert.equal((await w.ask('/nope')).status, 404);
  assert.equal((await w.ask('/../src/server.js')).status, 404);
  w.close();
});

test('everything the pages ask for is there, and nothing in them is refused by their own policy', async () => {
  const w = await serve();
  const folder = new URL('../public/', import.meta.url);
  const texts = readdirSync(folder).filter((name) => /\.(js|html|css)$/.test(name)).map((name) => [name, readFileSync(new URL(name, folder), 'utf8')]);
  for (const [name, text] of texts) {
    // What a page, a script or a stylesheet points to: href="/x", src="/x", url('/x'), from './x.js'.
    const wanted = [...text.matchAll(/(?:href="|src="|src: '|url\(')(\/[\w./-]+)|from '\.(\/[\w-]+\.js)'/g)].map((m) => m[1] ?? m[2]);
    for (const path of wanted) assert.equal((await w.ask(path)).status, 200, `${name} asks for ${path}`);
    // An inline style or script: style="", <style>, or a <script> that names no file.
    assert.doesNotMatch(text, /\sstyle="|<style|<script(?![^>]*src=)/, name);
  }
  for (const app of ['github', 'gmail', 'linkedin', 'telegram', 'x', 'slack']) assert.equal((await w.ask(`/apps/${app}.svg`)).status, 200, app);
  assert.equal((await w.ask('/owner.html')).status, 404);
  w.close();
});

test('work that takes long is answered with a ticket only its owner can use', async () => {
  let finish;
  const thinking = new Promise((resolve) => { finish = resolve; });
  const w = await serve({ jobs: new Jobs({ patienceMs: 20 }), model: () => thinking });
  const { cookie } = await arrive(w);
  const first = await w.ask('/owner/chat', { body: { text: 'Hello' }, cookie });
  assert.equal(first.status, 202);
  const path = `/owner/job?id=${first.body.job}`;
  assert.equal((await w.ask(path, { cookie })).status, 202);
  assert.equal((await w.ask(path)).status, 401);
  finish({ content: 'Good morning' });
  const done = await w.ask(path, { cookie });
  assert.equal(done.status, 200);
  assert.equal(done.body.reply, 'Good morning');
  assert.equal((await w.ask(path, { cookie })).status, 404);
  w.close();
});

test('a new recovery key opens everything the old one did, and the old one nothing', async () => {
  const w = await serve();
  const { passkey, cookie } = await arrive(w);
  const post = (path, body) => w.ask(path, { body, cookie });
  const old = w.key.toString('base64url');
  const fresh = Buffer.alloc(32, 9).toString('base64url');
  await post('/owner/learn', { subject: 'Emma', relation: 'works at', object: 'Northwind' });
  assert.equal((await w.ask('/owner/new-key', { body: { key: old, newKey: fresh, hours: 1 } })).status, 401);
  assert.equal((await post('/owner/new-key', { key: fresh, newKey: old, hours: 1 })).status, 403);
  assert.equal((await post('/owner/new-key', { key: old, newKey: fresh, hours: 0 })).status, 400);
  assert.equal((await post('/owner/new-key', { key: old, newKey: 'short', hours: 1 })).status, 400);
  assert.equal((await post('/owner/new-key', { key: old, newKey: fresh, id: passkey.id, wrapped: 'w2', hours: 1 })).status, 200);
  const state = (await w.ask('/owner/state', { cookie })).body;
  assert.equal(state.memory.unlocked, true);
  assert.equal(state.memory.facts.at(-1).object, 'Northwind');
  assert.deepEqual((await w.ask('/owner/challenge', { cookie })).body.passkeys, [{ id: passkey.id, wrapped: 'w2' }]);
  await post('/owner/lock', {});
  assert.equal((await post('/owner/unlock', { key: old, hours: 1 })).status, 403);
  assert.equal((await post('/owner/unlock', { key: fresh, hours: 1 })).status, 200);
  assert.equal((await w.ask('/owner/state', { cookie })).body.receipts.last.filter((r) => r.kind === 'changed the key').length, 1);
  w.close();
});

test('arriving, signing in again and signing out', async () => {
  const w = await serve();
  const { passkey, done, cookie } = await arrive(w);
  assert.match(done.headers['set-cookie'][0], /__Host-owner=.*Secure; HttpOnly; SameSite=Strict/);
  assert.equal((await w.ask('/owner/state', { cookie })).body.memory.unlocked, true);
  const { challenge, passkeys } = (await w.ask('/owner/challenge')).body;
  assert.deepEqual(passkeys, [{ id: passkey.id }]);
  const back = await w.ask('/owner/sign-in', { body: passkey.answer(challenge) });
  assert.deepEqual(back.body, { wrapped: 'w' });
  const again = cookieOf(back);
  assert.equal((await w.ask('/owner/state', { cookie: again })).status, 200);
  await w.ask('/owner/sign-out', { body: {}, cookie: again });
  assert.equal((await w.ask('/owner/state', { cookie: again })).status, 401);
  w.close();
});

test('every owner route asks for a session and for this site', async () => {
  const w = await serve();
  const { cookie } = await arrive(w);
  for (const path of ['unlock', 'lock', 'chat', 'approve', 'decline', 'rules', 'learn', 'forget', 'open', 'settings', 'pair', 'unpair', 'invite', 'uninvite', 'passkey', 'note-done', 'new-key', 'sign-out']) {
    assert.equal((await w.ask(`/owner/${path}`, { body: {} })).status, 401, path);
    assert.equal((await w.ask(`/owner/${path}`, { body: {}, cookie, origin: 'https://evil.test' })).status, 403, path);
    assert.equal((await w.ask(`/owner/${path}`, { body: {}, cookie, origin: null })).status, 403, path);
  }
  assert.equal((await w.ask('/owner/state')).status, 401);
  assert.equal((await w.ask('/owner/state', { cookie: '__Host-owner=x' })).status, 401);
  assert.equal((await w.ask('/owner/lock', { body: {}, cookie, host: 'evil.test', origin: 'https://evil.test' })).status, 400);
  w.close();
});

test('odd bodies are refused', async () => {
  const w = await serve();
  const { cookie } = await arrive(w);
  const bad = async (options) => (await w.ask('/owner/settings', { method: 'POST', cookie, ...options })).status;
  assert.equal(await bad({ raw: '{', }), 400);
  assert.equal(await bad({ raw: '[]' }), 400);
  assert.equal(await bad({ raw: 'a=1', type: 'application/x-www-form-urlencoded' }), 415);
  assert.equal(await bad({ raw: JSON.stringify({ about: 'x'.repeat(70_000) }) }), 413);
  for (const body of [{ telegramChat: { id: 1 } }, { repos: ['../x'] }, { repos: 'a/b' }, { askOn: 'fax' }, { __proto__x: 1 }]) assert.equal(await bad({ raw: JSON.stringify(body) }), 400, JSON.stringify(body));
  assert.equal((await w.ask('/owner/rules', { body: { rules: [{ action: 'Bad', effect: 'allow' }] }, cookie })).status, 400);
  assert.equal((await w.ask('/owner/unlock', { body: { key: 'short', hours: 1 }, cookie })).status, 400);
  assert.equal((await w.ask('/owner/unlock', { body: { key: 'A'.repeat(43), hours: 1 }, cookie })).status, 403);
  w.close();
});

test('locked means the facts are not sent, and changes to them are refused', async () => {
  const w = await serve();
  const { cookie } = await arrive(w);
  await w.ask('/owner/learn', { body: { subject: 'Emma', relation: 'works at', object: 'Northwind' }, cookie });
  assert.equal((await w.ask('/owner/state', { cookie })).body.memory.facts.length, 1);
  await w.ask('/owner/lock', { body: {}, cookie });
  const { memory } = (await w.ask('/owner/state', { cookie })).body;
  assert.deepEqual(memory, { unlocked: false, until: null, facts: null });
  assert.equal((await w.ask('/owner/learn', { body: { subject: 'a', relation: 'b', object: 'c' }, cookie })).status, 423);
  await w.ask('/owner/unlock', { body: { key: w.key.toString('base64url'), hours: 1 }, cookie });
  assert.equal((await w.ask('/owner/state', { cookie })).body.memory.facts.length, 1);
  w.close();
});

test('the door is closed until the owner opens it, and then limited', async () => {
  const w = await serve({ model: () => ({ content: 'Hello.' }) });
  const { cookie } = await arrive(w);
  assert.equal((await w.ask('/ask', { body: { text: 'hi' } })).status, 403);
  await w.ask('/owner/settings', { body: { door: true }, cookie });
  const { status, body } = await w.ask('/ask', { body: { text: 'hi' } });
  assert.equal(status, 200);
  assert.equal(body.messages.at(-1).text, 'Hello.');
  assert.deepEqual((await w.ask(`/thread?id=${body.thread}`)).body.messages, body.messages);
  for (let i = 0; i < 11; i += 1) await w.ask('/ask', { body: { text: 'hi' } });
  assert.equal((await w.ask('/ask', { body: { text: 'hi' } })).status, 429);
  w.close();
});

test('a fault of ours tells a stranger nothing', async () => {
  const w = await serve({ model: () => { throw new Error('conn_1 refused'); } });
  await arrive(w);
  w.agent.config.set({ door: true });
  const { status, body } = await w.ask('/ask', { body: { text: 'hi' } });
  assert.equal(status, 502);
  assert.ok(!JSON.stringify(body).includes('conn_1'));
  w.close();
});

test('a profile is read and kept by the owner only, and what is kept is checked', async () => {
  const w = await serve({ github: (path) => (path === '/users/alex' ? { name: 'Alex Morgan' } : []) });
  const { cookie } = await arrive(w);
  assert.equal((await w.ask('/owner/read-profile', { body: { kind: 'github', value: 'alex' } })).status, 401);
  const found = await w.ask('/owner/read-profile', { body: { kind: 'github', value: 'github.com/alex' }, cookie });
  assert.deepEqual(found.body, { from: 'github.com/alex', facts: [{ subject: 'owner', relation: 'is called', object: 'Alex Morgan' }], habits: [], note: null, leftOut: 0 });
  for (const body of [{ kind: 'github', value: 'https://evil.test/alex' }, { kind: 'page', value: 'https://127.0.0.1/' }, { kind: 'x', value: 'alex' }, { kind: 'toString', value: 'alex' }]) assert.equal((await w.ask('/owner/read-profile', { body, cookie })).status, 400, JSON.stringify(body));
  for (const body of [{ from: 'x', facts: 'all', habits: [] }, { from: 'x', facts: [{ subject: 'a' }], habits: [] }, { from: 'x', facts: [null], habits: [] }, { from: '', facts: [], habits: [] }, { from: 'x', facts: [], habits: [5] }]) assert.equal((await w.ask('/owner/keep-profile', { body, cookie })).status, 400, JSON.stringify(body));
  assert.deepEqual((await w.ask('/owner/keep-profile', { body: found.body, cookie })).body, { kept: 1 });
  assert.equal((await w.ask('/owner/state', { cookie })).body.memory.facts[0].from, 'github.com/alex');
  w.close();
});

test('a path that is not one is answered, and the server lives on', async () => {
  const w = await serve();
  const answer = (line) => new Promise((resolve, reject) => {
    const socket = connect(w.port, '127.0.0.1', () => socket.write(`${line}\r\nHost: ${RP_ID}\r\nConnection: close\r\n\r\n`));
    let text = '';
    socket.on('data', (part) => { text += part; });
    socket.on('end', () => resolve(text.split('\r\n')[0]));
    socket.on('error', reject);
  });
  for (const line of ['GET // HTTP/1.1', 'GET //[ HTTP/1.1', 'GET http://[ HTTP/1.1', 'OPTIONS * HTTP/1.1', 'GET /%%% HTTP/1.1']) assert.match(await answer(line), /^HTTP\/1\.1 (200|400|404) /, line);
  assert.equal((await w.ask('/health')).status, 200);
  w.close();
});
