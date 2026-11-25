// Writes public/demo-state.js: what the owner page gets for a made-up person, made by the real code, so the demo cannot
// show a state the replica could not be in. Run again whenever the state the server sends changes shape.
import { writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { makeServer } from '../src/server.js';
import { ORIGIN, world } from '../test/helpers.js';

const LINKEDIN = 'linkedin.com/in/alex-m';
const GITHUB = 'github.com/alex';
const X = 'x.com/alex';
const FACTS = [
  ['owner', 'lives in', 'Lisbon, Portugal', LINKEDIN], ['owner', 'is', 'founder of Tide', LINKEDIN], ['owner', 'works at', 'Tide', LINKEDIN],
  ['owner', 'previously worked at', 'Northwind', LINKEDIN], ['owner', 'previously worked at', 'Harbor Labs', LINKEDIN],
  ['owner', 'knows', 'Rust', LINKEDIN], ['owner', 'knows', 'Firmware', LINKEDIN], ['owner', 'knows', 'Interface design', LINKEDIN], ['owner', 'knows', 'Technical writing', LINKEDIN],
  ['owner', 'built', 'tide, a clock that follows the sea', GITHUB], ['owner', 'built', 'kite, wind maps for a phone', GITHUB], ['owner', 'built', 'harbor-cli, deploys for small fleets', GITHUB],
  ['owner', 'works with', 'Rust', GITHUB], ['owner', 'works with', 'TypeScript', GITHUB],
  ['Tide', 'makes', 'clocks that follow the sea', 'alexmorgan.dev'], ['Tide', 'started in', '2024', 'alexmorgan.dev'],
  ['Emma', 'works at', 'Northwind'], ['Emma', 'prefers', 'email'], ['owner', 'never takes calls before', '11:00'],
  ['owner', 'when writing', 'Keep it under five lines', X], ['owner', 'when writing', 'Ask for the version first', X], ['owner', 'when writing', 'No exclamation marks', X],
  ['owner', 'likes', 'open water swimming', X], ['owner', 'is going to', 'Local-First Conf in Berlin', X],
];
const RULES = [
  { action: 'answer', effect: 'allow', perDay: 40 }, { action: 'note.leave', effect: 'allow' }, { action: 'reminder.set', effect: 'allow' }, { action: 'mail.find', effect: 'allow' },
  { action: 'github.comment', actor: 'github:jonas-k', effect: 'allow', perDay: 5 }, { action: 'slack.post', effect: 'deny' },
];

const connectors = [['custom_api', 'playdeck-model', 'model'], ['github', 'GitHub', 'github'], ['apify', 'Apify', 'reader'], ['composio', 'Composio', 'composio'], ['slack', 'Slack', 'slack']].map(([provider, name, baseUrl]) => ({ provider, name, baseUrl }));
const github = (path, { method }) => (method === 'POST' ? { html_url: 'https://github.com/acme/site/issues/1' } : path === '/user' ? { login: 'alex' } : []);
const { agent, clock, enroll, key } = world({ connectors, github });

const at = (time) => { clock.at = new Date(time); };
const comment = (actor, issue, body, about) => agent.gate.request({ actor, action: 'github.comment', params: { repo: 'acme/site', issue, body }, about });

at('2026-11-25T10:05:00Z');
const { passkey } = enroll();
agent.receipts.add('owner enrolled', { name: 'Alex' });
agent.config.set({ about: 'I build clocks that follow the sea. Ask me about Tide, or leave a note.', watching: true, awake: true, door: true, repos: ['acme/site', 'acme/tide'], mailAccount: 'ca_made_up_person', watchingMail: true, signature: 'Alex' });
await agent.awake.set(true);
at('2026-11-25T10:11:00Z');
agent.receipts.add('read a profile', { what: LINKEDIN, found: 9 });
FACTS.forEach(([subject, relation, object, from]) => agent.mine.learn({ subject, relation, object, ...(from ? { source: 'profile', from } : { source: 'owner' }) }));
agent.receipts.add('kept from a profile', { what: LINKEDIN, kept: 9 });
at('2026-11-25T10:17:00Z');
agent.gate.setRules(RULES);
['tide, a clock that follows the sea', 'founder of Tide', 'clocks that follow the sea'].forEach((object) => agent.setOpen(agent.mine.facts.find((f) => f.object === object).id, true));
at('2026-11-25T22:14:00Z');
await comment('github:jonas-k', 36, 'It reads the nearest station by default. Set station in the config to pin one.');
at('2026-11-25T23:40:00Z');
await agent.gate.request({ actor: 'visitor', action: 'note.leave', params: { note: 'Lena from Fieldnotes would like ten minutes about the clock for their December issue.' } });
at('2026-11-26T01:05:00Z');
await agent.gate.request({ actor: 'visitor', action: 'slack.post', params: { channel: '#all', message: 'hello' } });
at('2026-11-26T02:31:00Z');
await comment('github:jonas-k', 38, 'Fixed in 1.4.2, which went out this morning.');
at('2026-11-26T04:20:00Z');
await comment('github:mira-lund', 41, 'Which version are you on, and does it happen with the tide tables switched off? If you can, paste the lines around the first error.', 'Clock drifts after a restart: The second hand starts about four seconds late each time I restart the board.');
at('2026-11-26T06:48:00Z');
await comment('github:oliver-hale', 43, 'Thank you so much for the kind words! Yes, the kit ships to Norway and it takes about nine days.', 'Shipping: Do you ship the kit to Norway?');

at('2026-11-26T06:55:00Z');
const token = agent.owner.signIn(passkey.answer(agent.owner.challenge()));
agent.receipts.add('owner signed in', {});
agent.unlock(key, 24);
// Only now: with nobody behind the chat, an earlier draft would have left a receipt that it could not be told.
agent.config.set({ telegramChat: 1, askOn: 'telegram' });

const server = makeServer(agent).listen(0, async () => {
  const state = await new Promise((resolve, reject) => {
    request({ port: server.address().port, path: '/owner/state', headers: { host: new URL(ORIGIN).host, cookie: `__Host-owner=${token}` } }, (response) => {
      let text = '';
      response.on('data', (part) => { text += part; });
      response.on('end', () => (response.statusCode === 200 ? resolve(JSON.parse(text)) : reject(new Error(text))));
    }).on('error', reject).end();
  });
  writeFileSync(new URL('../public/demo-state.js', import.meta.url), `// Made by scripts/make-demo.mjs. A made-up person.\nexport const MADE_AT = ${JSON.stringify(clock.at.toISOString())};\nexport const STATE = ${JSON.stringify(state)};\n`);
  server.close();
});
