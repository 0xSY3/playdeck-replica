// A walk through the demo's pages, one thing at a time. Only for the made-up person at /demo, never for an owner.
import { store } from './store.js';
import { $, h, icon } from './ui.js';

const SEEN = 'demo-tour-seen';
// Long enough for the first page to be seen before the tour dims it.
const FIRST_WAIT_MS = 600;
const PAD = 6;
const GAP = 14;
const EDGE = 12;
const DOCKED = matchMedia('(max-width: 640px)');
const CALM = matchMedia('(prefers-reduced-motion: reduce)');
// /demo, with or without a closing slash.
const IS_DEMO = /^\/demo\/?$/.test(location.pathname);

const one = (selector) => document.querySelector(selector);
const isShown = (el) => Boolean(el?.isConnected && el.getClientRects().length);

const STEPS = [
  { page: 'today', at: () => [one('.talk-in > .stats'), one('.talk-in > .turn .said')], title: 'What it did while you slept', text: 'Each morning it sums up the night from its receipts: what it answered alone, what it turned away and what waits for you.' },
  // Once it has answered, the question and the answer are lit up with the box, so the card does not sit over them.
  { page: 'today', at: ({ isAnswered }) => [one('.composer'), ...(isAnswered ? [[...document.querySelectorAll('.talk .bubble')].at(-1), [...document.querySelectorAll('.talk-in > .turn')].at(-1)] : [])], title: 'Ask it anything', text: 'Type a question and press Enter, or try this one.', ask: 'What do you know about me?', answered: 'It answered from what you let it keep. Ask it to reply to an issue and the draft waits for your yes.' },
  { page: 'needs', at: () => one('.held'), title: 'A draft waits for you', text: 'No rule covers this reply, so it wrote one and stopped. Change the words or approve it, and it saves its whole computer before it sends.' },
  { page: 'memory', at: () => one('.map-card'), title: 'Memory, sealed', text: 'What it knows is encrypted on its disk and opens only with your passkey. Every fact says where it came from.' },
  { page: 'public', at: () => one('.pre'), title: 'What strangers can hear', text: 'Anyone with the link can ask your replica. It answers only from the facts you opened and takes a note for the rest.' },
  { page: 'replicas', at: () => one('.ask-box'), title: 'Ask someone else\'s replica', text: 'Pick a person and ask. Their replica answers from what they made public, by its owner\'s rules.' },
  { page: 'machine', at: () => one('.machine-hero'), title: 'Its own computer', text: 'Your replica runs on a Fly.io Sprite that is yours alone. Keep it awake, or let it nap and wake when someone writes.' },
  // Side by side, the newest save point and the dinner table; on a phone the table is far below, so only the save point.
  { page: 'saves', at: () => [one('.saves > header'), one('.saves .save'), DOCKED.matches ? null : one('.dinner')], title: 'Go back in time', text: 'The whole computer is saved before each act and once a night. Go back with your passkey, or ask its past selves at family dinner.' },
  { page: 'rules', at: () => one('.rules-top') ?? one('.page-rules .lead'), title: 'You set the rules', text: 'Choose what it may do alone, what it asks you first and what it never does. The model cannot change a rule.' },
  { page: 'apps', at: () => one('.agents-card'), title: 'Agents and apps', text: 'Your coding agents ask it about you over MCP. Apps come in through connectors, so no key ever sits on its machine.' },
  { page: 'receipts', at: () => [one('.receipt-side'), one('.ledger-top .chip')].find(isShown), title: 'A receipt for every act', text: 'Everything it did or refused is written down, and each receipt holds the hash of the one before. Change one and the chain breaks.' },
];

let tour = null;

/* ---------- where things are ---------- */

// What of an element is really on screen: every box it scrolls or hides inside cuts it.
function visibleRect(el) {
  let { left, top, right, bottom } = el.getBoundingClientRect();
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(up);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const box = up.getBoundingClientRect();
    [left, top, right, bottom] = [Math.max(left, box.left), Math.max(top, box.top), Math.min(right, box.right), Math.min(bottom, box.bottom)];
  }
  [left, top, right, bottom] = [Math.max(left, 0), Math.max(top, 0), Math.min(right, innerWidth), Math.min(bottom, innerHeight)];
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

const targetsOf = (step) => [step.at(tour)].flat().filter(isShown);

function areaOf(targets) {
  const rects = targets.map(visibleRect).filter(Boolean);
  if (!rects.length) return null;
  const pick = (side, most) => most(...rects.map((r) => r[side]));
  return { left: pick('left', Math.min) - PAD, top: pick('top', Math.min) - PAD, right: pick('right', Math.max) + PAD, bottom: pick('bottom', Math.max) + PAD };
}

function scrollerOf(el) {
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(up).overflowY) && up.scrollHeight > up.clientHeight + 1) return up;
  }
  return null;
}

// Brings a target into view once per step. On a phone the card covers the bottom, so the target goes above it; a
// target that cannot move, like the box you type in, keeps its place and the card goes to the top instead.
// True when the card has to go to the top.
function reveal(el) {
  const box = scrollerOf(el);
  if (!box) return DOCKED.matches && el.getBoundingClientRect().bottom > innerHeight - tour.card.offsetHeight - EDGE * 2;
  const edge = box.getBoundingClientRect();
  const room = { top: edge.top + EDGE, bottom: Math.min(edge.bottom, DOCKED.matches ? innerHeight - tour.card.offsetHeight - EDGE * 2 : innerHeight) - EDGE };
  const { top, bottom } = el.getBoundingClientRect();
  let by = bottom > room.bottom ? bottom - room.bottom : 0;
  // Taller than the room: its top shows.
  if (top - by < room.top) by = top - room.top;
  if (Math.abs(by) > 1) box.scrollBy({ top: by, behavior: CALM.matches ? 'auto' : 'smooth' });
  return false;
}

/* ---------- drawing ---------- */

const holePath = ({ left: x, top: y, right, bottom }, r) => {
  const [w, hgt] = [right - x, bottom - y];
  const round = Math.min(r, w / 2, hgt / 2);
  return `M${x + round} ${y}h${w - 2 * round}a${round} ${round} 0 0 1 ${round} ${round}v${hgt - 2 * round}a${round} ${round} 0 0 1 ${-round} ${round}h${2 * round - w}a${round} ${round} 0 0 1 ${-round} ${-round}v${2 * round - hgt}a${round} ${round} 0 0 1 ${round} ${-round}z`;
};

// The dim is a shadow round the hole, which can glide from step to step; clicks are stopped by a path with the same hole.
function drawHole(area) {
  const { hole, block } = tour;
  const all = `M0 0H${innerWidth}V${innerHeight}H0Z`;
  block.firstChild.setAttribute('d', area ? `${all}${holePath(area, 14)}` : all);
  hole.classList.toggle('tour-hole-none', !area);
  const shown = area ?? { left: innerWidth / 2, top: innerHeight / 2, right: innerWidth / 2, bottom: innerHeight / 2 };
  hole.style.transform = `translate(${shown.left}px, ${shown.top}px)`;
  hole.style.width = `${shown.right - shown.left}px`;
  hole.style.height = `${shown.bottom - shown.top}px`;
}

// Beside the target where it fits whole: below, above, right, left. Otherwise over the target's lower corner.
function drawCard(area) {
  const { card } = tour;
  card.classList.toggle('tour-card-high', DOCKED.matches && tour.isHigh);
  if (DOCKED.matches) {
    card.style.transform = '';
    return;
  }
  const [w, hgt] = [card.offsetWidth, card.offsetHeight];
  const x = (left) => Math.min(Math.max(left, EDGE), innerWidth - w - EDGE);
  const y = (top) => Math.min(Math.max(top, EDGE), innerHeight - hgt - EDGE);
  const fits = ([left, top]) => left >= EDGE && top >= EDGE && left + w <= innerWidth - EDGE && top + hgt <= innerHeight - EDGE;
  const spots = area ? [[x(area.left), area.bottom + GAP], [x(area.left), area.top - GAP - hgt], [area.right + GAP, y(area.top)], [area.left - GAP - w, y(area.top)]] : [];
  const fallback = area ? [x(area.right - w - GAP), y(area.bottom - hgt - GAP)] : [(innerWidth - w) / 2, (innerHeight - hgt) / 2];
  const [left, top] = spots.find(fits) ?? fallback;
  card.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

const asked = () => document.querySelectorAll('.talk .bubble').length;
const hasAnswer = () => asked() > tour.asked && !one('.talk .dots');

function place() {
  tour.soon = 0;
  const step = STEPS[tour.at];
  const targets = targetsOf(step);
  if (targets.length && tour.revealed !== tour.at) {
    tour.revealed = tour.at;
    tour.isHigh = reveal(targets[0]);
  }
  if (step.ask && !tour.isAnswered && hasAnswer()) {
    tour.isAnswered = true;
    fill();
  }
  const area = areaOf(targets);
  drawHole(area);
  drawCard(area);
}

const soon = () => {
  if (tour && !tour.soon) tour.soon = requestAnimationFrame(place);
};

// From a wide window to a phone or back, where the card sits changes, so the target is brought into view again.
const redock = () => {
  tour.revealed = -1;
  soon();
};

/* ---------- the card ---------- */

// The page's own name and mark, as its header shows them, so the card never says something the page does not.
function where() {
  const mark = $('top').querySelector('.top-mark .icon');
  return [mark ? mark.cloneNode(true) : icon('sparkles', 16), $('top').querySelector('h1')?.textContent ?? ''];
}

function fill() {
  const { at, card, isAnswered } = tour;
  const step = STEPS[at];
  const isLast = at === STEPS.length - 1;
  const isWaiting = Boolean(step.ask) && !isAnswered;
  const [mark, name] = where();
  tour.root.dataset.page = step.page;
  card.querySelector('.tour-mark').replaceChildren(mark);
  card.querySelector('.tour-where').textContent = name;
  card.querySelector('.tour-count').textContent = `${at + 1} of ${STEPS.length}`;
  card.querySelectorAll('.tour-bar i').forEach((bit, i) => { bit.className = i < at ? 'past' : i === at ? 'now' : ''; });
  card.querySelector('#tour-title').textContent = step.title;
  card.querySelector('#tour-text').textContent = step.ask && isAnswered ? step.answered : step.text;
  const ask = card.querySelector('.tour-ask');
  ask.hidden = !isWaiting;
  ask.lastChild.textContent = step.ask ?? '';
  card.querySelector('.tour-back').hidden = at === 0;
  const next = card.querySelector('.tour-next');
  next.className = `${isWaiting ? 'quiet' : 'main go'} tour-next`;
  next.textContent = isLast ? 'Done' : isWaiting ? 'Skip' : 'Next';
}

function askForMe() {
  const box = one('.composer textarea');
  if (!box) return;
  box.value = STEPS[tour.at].ask;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  box.form.requestSubmit();
}

function build() {
  const bar = h('div', { class: 'tour-bar', 'aria-hidden': 'true' }, ...STEPS.map((step) => h('i', { 'data-page': step.page })));
  const card = h('section', { class: 'tour-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text', tabindex: '-1' },
    h('header', { class: 'tour-head' }, h('span', { class: 'tour-mark' }), h('span', { class: 'tour-where' }), h('span', { class: 'tour-count' }),
      h('button', { type: 'button', class: 'bare tour-close', 'aria-label': 'Close the tour', onclick: close }, icon('x', 16))),
    bar,
    h('h2', { id: 'tour-title' }),
    h('p', { id: 'tour-text' }),
    h('button', { type: 'button', class: 'tour-ask', onclick: askForMe }, icon('message-circle', 15), h('span', {})),
    h('footer', { class: 'tour-foot' },
      h('button', { type: 'button', class: 'plain tour-back', onclick: () => go(tour.at - 1) }, 'Back'),
      h('button', { type: 'button', class: 'main go tour-next', onclick: () => (tour.at === STEPS.length - 1 ? close() : go(tour.at + 1)) }, 'Next')),
    h('p', { class: 'unseen', 'aria-live': 'polite' }));
  const block = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  block.setAttribute('class', 'tour-block');
  block.setAttribute('aria-hidden', 'true');
  block.append(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
  const hole = h('div', { class: 'tour-hole' });
  return { root: h('div', { class: 'tour' }, block, hole, card), card, block, hole };
}

/* ---------- moving ---------- */

function go(at) {
  if (at < 0 || at >= STEPS.length) return;
  const step = STEPS[at];
  const had = tour.card.contains(document.activeElement) ? document.activeElement : null;
  // Going to a page draws it afresh and takes the focus to it, so only when it is another page.
  if ($('app').dataset.page !== step.page || $('app').classList.contains('rail-open')) store.go(step.page);
  Object.assign(tour, { at, revealed: -1, isHigh: false, isAnswered: false, asked: asked() });
  fill();
  (had && isShown(had) ? had : tour.card.querySelector('.tour-next')).focus({ preventScroll: true });
  // On opening, the dialog's own name and words are read out; after that, each new step is.
  if (had) tour.card.querySelector('[aria-live]').textContent = `${at + 1} of ${STEPS.length}. ${step.title}.`;
  place();
}

// Focus stays in the card, and on a step that asks for something, in what it asks for too.
function keepFocus(event) {
  const step = STEPS[tour.at];
  const inside = [...(step.ask ? targetsOf(step) : []), tour.card].flatMap((el) => [...el.querySelectorAll('button, textarea, input, select, a[href]')]).filter((el) => !el.disabled && isShown(el));
  if (!inside.length) return;
  const now = inside.indexOf(document.activeElement);
  const next = event.shiftKey ? (now <= 0 ? inside.length - 1 : now - 1) : (now === -1 || now === inside.length - 1 ? 0 : now + 1);
  event.preventDefault();
  inside[next].focus();
}

function onKey(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
  } else if (event.key === 'Tab') {
    keepFocus(event);
  } else if (tour.card.contains(event.target) && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
    go(tour.at + (event.key === 'ArrowRight' ? 1 : -1));
  }
}

function close() {
  if (!tour) return;
  const { root, watch, back, soon: frame } = tour;
  cancelAnimationFrame(frame);
  watch.disconnect();
  removeEventListener('resize', soon);
  removeEventListener('scroll', soon, { capture: true });
  DOCKED.removeEventListener('change', redock);
  document.removeEventListener('keydown', onKey, { capture: true });
  root.remove();
  tour = null;
  (back?.isConnected && back !== document.body ? back : $('page')).focus({ preventScroll: true });
}

function start() {
  if (tour) return go(0);
  tour = { ...build(), at: 0, back: document.activeElement, soon: 0, watch: new MutationObserver(soon) };
  document.body.append(tour.root);
  // Pages redraw themselves, and some fill in only once their machine answers: the spotlight follows them.
  tour.watch.observe($('app'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-page', 'hidden'] });
  addEventListener('resize', soon);
  addEventListener('scroll', soon, { capture: true, passive: true });
  DOCKED.addEventListener('change', redock);
  document.addEventListener('keydown', onKey, { capture: true });
  return go(0);
}

/* ---------- when it starts ---------- */

function isFirstVisit() {
  try {
    if (localStorage.getItem(SEEN)) return false;
    localStorage.setItem(SEEN, new Date().toISOString());
  } catch (error) {
    console.warn(`The tour cannot remember it was seen, so it starts on every visit: ${error.message}`);
  }
  return true;
}

// The pages are drawn once the made-up state is in; until then there is nothing to show.
function whenReady(work) {
  if (!$('app').hidden) return work();
  const watch = new MutationObserver(() => {
    if ($('app').hidden) return;
    watch.disconnect();
    work();
  });
  return watch.observe($('app'), { attributes: true, attributeFilter: ['hidden'] });
}

if (IS_DEMO) {
  $('tour-start')?.addEventListener('click', () => whenReady(start));
  if (isFirstVisit()) whenReady(() => setTimeout(() => { if (!tour) start(); }, FIRST_WAIT_MS));
}
