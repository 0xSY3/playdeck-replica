import { titleOf } from './page-saves.js';
import { apps, store } from './store.js';
import { at, blank, button, call, h, icon, lasting, logo, plural, svg } from './ui.js';

const DAY_MS = 86_400_000;
const DAYS = 7;
// The machine is asked again only this often: each look runs a command on the Sprite.
const FRESH_MS = 30_000;

let machine = null;
let asking = false;

export function readMachine({ force = false } = {}) {
  if (asking || (!force && machine && Date.now() - machine.seen < FRESH_MS)) return;
  asking = true;
  call('/owner/machine')
    .then((answer) => { machine = { ...answer, seen: Date.now() }; })
    .catch((error) => { machine = { problem: error.message, seen: Date.now() }; })
    .finally(() => { asking = false; store.changed(); });
}

export const lastMachine = () => machine;

const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

const unsaid = (title) => h('section', { class: 'card' }, h('h2', {}, title), h('p', { class: 'soft' }, 'The machine did not say this time.'));

function ring(label, usage, tone) {
  if (!usage) return unsaid(label);
  const { used, total } = usage;
  const share = total ? Math.min(1, used / total) : 0;
  const around = 2 * Math.PI * 26;
  return h('section', { class: `card gauge gauge-${tone}` }, h('h2', {}, label),
    h('div', { class: 'gauge-ring' },
      svg('svg', { viewBox: '0 0 64 64', width: '104', height: '104', 'aria-hidden': 'true' },
        svg('circle', { cx: '32', cy: '32', r: '26', class: 'gauge-track' }),
        svg('circle', { cx: '32', cy: '32', r: '26', class: 'gauge-fill', 'stroke-dasharray': `${(share * around).toFixed(1)} ${around.toFixed(1)}` })),
      h('b', {}, `${Math.round(share * 100)}%`)),
    h('small', {}, `${size(used)} of ${size(total)}`));
}

// Where it slept, day by day, from the gaps in its own heartbeat. Time before the diary began is shown as not known.
function diary({ since, gaps = [] }) {
  const now = Date.now();
  const first = new Date();
  first.setHours(0, 0, 0, 0);
  first.setDate(first.getDate() - (DAYS - 1));
  const begun = since ? new Date(since).getTime() : now;
  const days = Array.from({ length: DAYS }, (_, i) => first.getTime() + i * DAY_MS);
  const bar = (start) => {
    const end = start + DAY_MS;
    const parts = [];
    const add = (from, to, kind) => {
      if (to <= from) return;
      const band = h('i', { class: `band band-${kind}` });
      // Set through the style object: the page's policy refuses style attributes.
      band.style.width = `${((to - from) / DAY_MS) * 100}%`;
      parts.push(band);
    };
    let cursor = start;
    add(cursor, Math.min(end, begun), 'unknown');
    cursor = Math.max(cursor, Math.min(end, begun));
    for (const gap of gaps) {
      const from = Math.max(new Date(gap.from).getTime(), cursor);
      const to = Math.min(new Date(gap.to).getTime(), end, now);
      if (to <= from) continue;
      add(cursor, from, 'awake');
      add(from, to, 'asleep');
      cursor = to;
    }
    add(cursor, Math.min(end, now), 'awake');
    return h('div', { class: 'day-bar' }, h('small', {}, new Date(start).toLocaleDateString([], { weekday: 'short' })), h('div', { class: 'bands' }, ...parts));
  };
  return h('section', { class: 'card diary' }, h('header', {}, h('h2', {}, 'Sleep diary'), h('small', {}, 'Awake and asleep over the last 7 days, from its own heartbeat')),
    h('div', { class: 'days' }, ...days.map(bar)),
    h('p', { class: 'legend' }, h('span', {}, h('i', { class: 'band-awake' }), 'Awake'), h('span', {}, h('i', { class: 'band-asleep' }), 'Asleep'), h('span', {}, h('i', { class: 'band-unknown' }), 'Before the diary began')));
}

function hero({ name, url, version, up }) {
  const { awake } = store.state;
  const facts = [
    awake.held ? ['eye', 'Kept awake, so it watches while you sleep'] : ['bed', 'Sleeps when no one writes, wakes when someone does'],
    ['hard-drive', 'Its disk stays, asleep or awake'],
    ['history', 'Saved before each thing it does for you'],
  ];
  return h('section', { class: 'card machine-hero' },
    h('span', { class: 'machine-mark' }, icon('server', 26)),
    h('div', { class: 'machine-name' }, h('b', {}, name || 'Its computer'), url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, url.replace(/^https:\/\//, '')) : null,
      h('div', { class: 'pills' },
        h('span', { class: 'chip chip-green' }, h('i', { class: 'dot' }), 'Running'),
        h('span', { class: `chip ${awake.held ? 'chip-blue' : 'chip-amber'}` }, awake.held ? 'Kept awake' : 'Sleeps when idle'),
        version ? h('span', { class: 'chip chip-violet' }, `Version ${version}`) : null,
        up === null ? null : h('span', { class: 'chip' }, up < 60 ? 'Just started' : `Up ${lasting(Math.floor(up / 60))}`))),
    h('ul', { class: 'machine-facts' }, ...facts.map(([mark, text]) => h('li', {}, icon(mark, 16), text))));
}

function services(list) {
  if (!list) return unsaid('Services');
  return h('section', { class: 'card' }, h('h2', {}, 'Services'),
    h('ul', { class: 'service-list' }, ...list.map((s) => h('li', {},
      h('span', { class: 'app-face' }, icon(s.name === 'web' ? 'globe' : 'cpu', 16)),
      h('div', {}, h('b', {}, s.name === 'web' ? 'Web' : s.name), h('small', {}, s.since ? `Since ${at(s.since)}` : 'Not started')),
      h('span', { class: `chip ${s.status === 'running' ? 'chip-green' : 'chip-amber'}` }, s.status === 'running' ? 'Running' : s.status)))),
    h('p', { class: 'soft' }, 'Fly.io starts these again after every restart.'));
}

function saves(points) {
  if (!points) return unsaid('Save points');
  const { count, last } = points;
  return h('section', { class: 'card stat-card stat-amber' }, h('span', { class: 'stat-mark' }, icon('layers', 18)), h('small', {}, 'Save points'), h('b', {}, String(count)),
    h('p', { class: 'soft' }, last ? `Last: ${titleOf(last.comment)}, ${at(last.at)}` : 'None yet'),
    button('See them', { onclick: () => store.go('saves') }));
}

function reach() {
  const on = apps().filter((a) => a.on);
  return h('section', { class: 'card' }, h('h2', {}, 'Where it may go'),
    h('ul', { class: 'reach-list' }, h('li', {}, icon('bot', 16), 'Its model'), ...on.map((a) => h('li', {}, logo(a.id, 16), a.name))),
    h('p', { class: 'soft' }, 'It reaches your apps through Fly.io connectors. Their keys never come onto this machine.'));
}

export function drawMachine() {
  readMachine();
  if (!machine) return blank('server', 'Asking the machine', 'One moment.');
  if (machine.problem) return blank('server', 'The machine did not answer', machine.problem, button('Ask again', { onclick: () => readMachine({ force: true }) }));
  if (!machine.available) return blank('server', 'Only on a Sprite', 'This copy is not running on a Fly.io Sprite, so there is no machine to show.');
  return h('div', { class: 'wide-column machine' },
    hero(machine),
    h('div', { class: 'machine-grid' }, services(machine.services), ring('Disk', machine.disk, 'green'), ring('Memory', machine.memory, 'violet')),
    h('div', { class: 'machine-grid machine-grid-low' }, diary(machine.sleep), saves(machine.saves), reach()),
    h('p', { class: 'soft machine-foot' }, `Looked ${at(new Date(machine.seen).toISOString())}. ${machine.services ? `${plural(machine.services.length, 'service')} on one computer` : 'One computer'} that is yours alone.`));
}
