import { act, apps, hasApp, set, store } from './store.js';
import { at, button, call, choices, doing, field, h, icon, logo, toggle } from './ui.js';

let pairCode = null;

const line = (text) => h('p', { class: 'soft' }, text);

function appCard(id, on, state, ...inside) {
  const app = apps().find((a) => a.id === id);
  return h('section', { class: 'card app-card' }, h('header', {}, h('span', { class: 'tile' }, logo(id, 22)), h('div', {}, h('b', {}, app.name), h('small', {}, app.does)), h('span', { class: `chip ${on ? 'chip-green' : ''}` }, state)), ...inside);
}

function github() {
  const { settings, connectors, watch } = store.state;
  const on = hasApp('github');
  const login = connectors?.find((c) => c.provider === 'github')?.name;
  const repos = h('textarea', { rows: 2, placeholder: 'owner/repository, one on each line', 'aria-label': 'Repositories it looks after', spellcheck: 'false' });
  repos.value = settings.repos.join('\n');
  const signature = h('input', { maxlength: 200, 'aria-label': 'Line under what it sends alone' });
  signature.value = settings.signature;
  return appCard('github', on, on ? (login && login !== 'GitHub' ? login : 'Connected') : 'Not connected',
    on ? null : line('Connect GitHub in the Sprites dashboard, with access for the label of this Sprite.'),
    h('form', { class: 'stack', onsubmit: doing(() => set({ repos: repos.value.split(/\s+/).filter(Boolean), signature: signature.value.trim() })) },
      field('Repositories it looks after', repos), field('Line under what it sends alone', signature), button('Save', { type: 'submit' })),
    toggle('Watch them', settings.watching, (watching) => set({ watching }, watching ? 'Watching' : 'Stopped'), 'A draft for each new issue and comment by someone else, from the moment you turn this on.'),
    toggle('Also issues I open myself', settings.includeOwn, (includeOwn) => set({ includeOwn }), 'Useful for a first try.'),
    settings.watching ? h('p', { class: `status ${watch.problem ? 'status-bad' : ''}` }, icon(watch.problem ? 'circle-dot' : 'eye', 14), watch.problem ? `Stopped: ${watch.problem}` : `Last look ${watch.last ? at(watch.last) : 'soon'}`) : null);
}

function telegram() {
  const { settings } = store.state;
  const bot = hasApp('custom_api', settings.telegramConnector);
  return appCard('telegram', settings.telegramPaired, settings.telegramPaired ? 'Paired' : bot ? 'Not paired yet' : 'Not connected',
    bot ? null : line(`Add your bot as a Custom API connector named ${settings.telegramConnector} in the Sprites dashboard.`),
    bot && !settings.telegramPaired ? h('div', { class: 'row' }, button('Pair my chat', { mark: 'link', onclick: doing(async () => { pairCode = (await call('/owner/pair', {})).code; store.changed(); }) }), pairCode ? h('code', {}, `/start ${pairCode}`) : null, pairCode ? line('Send this to your bot within ten minutes.') : null) : null,
    settings.telegramPaired ? button('Unpair', { look: 'plain', onclick: doing(() => act('/owner/unpair', {}, 'Unpaired')) }) : null);
}

function slack() {
  const { settings } = store.state;
  const on = hasApp('slack');
  const channel = h('input', { placeholder: '#replica', maxlength: 80, 'aria-label': 'Slack channel' });
  channel.value = settings.slackChannel;
  return appCard('slack', on, on ? 'Connected' : 'Not connected',
    on ? h('form', { class: 'row', onsubmit: doing(() => set({ slackChannel: channel.value.trim() })) }, channel, button('Save channel', { type: 'submit' })) : line('Connect Slack in the Sprites dashboard. It gets a line and a link, the words stay here.'));
}

function gmail() {
  const { settings, mail } = store.state;
  const on = hasApp('composio');
  const account = h('input', { placeholder: 'ca_…', maxlength: 43, 'aria-label': 'Connected account', spellcheck: 'false' });
  account.value = settings.mailAccount;
  return appCard('gmail', on && Boolean(settings.mailAccount), on ? (settings.mailAccount ? 'Connected' : 'Choose an account') : 'Not connected',
    on ? h('form', { class: 'row', onsubmit: doing(() => set({ mailAccount: account.value.trim() })) }, account, button('Save account', { type: 'submit' })) : line('Connect Composio in the Sprites dashboard. It holds your Google sign-in; this machine never does.'),
    settings.mailAccount ? toggle('Draft replies to people', settings.watchingMail, (watchingMail) => set({ watchingMail }, watchingMail ? 'Watching' : 'Stopped'), 'Only while your memory is open. Nothing is sent without your yes.') : null,
    settings.watchingMail ? h('p', { class: `status ${mail.problem ? 'status-bad' : ''}` }, icon(mail.problem ? 'circle-dot' : 'eye', 14), mail.problem ? `Not now: ${mail.problem}` : `Last look ${mail.last ? at(mail.last) : 'soon'}`) : null);
}

function asking() {
  const { settings } = store.state;
  const canTell = [['web', 'This page', true], ['telegram', 'Telegram', settings.telegramPaired], ['slack', 'Slack', hasApp('slack') && Boolean(settings.slackChannel)]].filter(([, , ready]) => ready);
  return h('section', { class: 'lead' }, h('span', { class: 'lead-mark' }, icon('bell', 22)),
    h('div', {}, h('b', {}, 'Where it asks for your yes'), h('p', {}, canTell.length > 1 ? 'This page always works too. On Telegram you can also answer with your own words.' : 'On this page. Pair Telegram or connect Slack below to be asked there as well.')),
    canTell.length > 1 ? choices('Where it asks', canTell.map(([id, label]) => [id, label]), settings.askOn, (askOn) => set({ askOn }, 'It asks you there now'), 'seg-plain') : null);
}

export function drawApps() {
  const { connectors, settings } = store.state;
  const parts = [
    ['Thinks with', 'brain', hasApp('custom_api', settings.modelConnector), 'A model behind a connector'],
    ['Reads profiles with', 'scan-search', hasApp('apify'), 'Apify, for your own LinkedIn and X'],
  ];
  return h('div', { class: 'wide-column' },
    asking(),
    connectors === null ? h('p', { class: 'chip chip-red' }, 'The gateway did not answer. Trying again.') : null,
    h('div', { class: 'app-grid' }, h('div', { class: 'stack' }, github()), h('div', { class: 'stack' }, telegram(), gmail(), slack())),
    h('section', { class: 'card parts' }, ...parts.map(([label, mark, on, text]) => h('div', {}, h('span', { class: 'app-face' }, icon(mark, 17)), h('div', {}, h('b', {}, label), h('small', {}, text)), h('span', { class: `chip ${on ? 'chip-green' : ''}` }, on ? 'Connected' : 'Not connected'))),
      h('p', { class: 'status' }, icon('key-round', 14), 'The keys to all of these stay at the gateway. This machine never holds one.')));
}
