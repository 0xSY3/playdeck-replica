import { ICONS } from './icons.js';

const SVG = 'http://www.w3.org/2000/svg';
const JOB_PAUSE_MS = 700;
// A button shows that it is at work only when the work takes longer than this, so a quick press does not flicker.
const BUSY_AFTER_MS = 160;

export const $ = (id) => document.getElementById(id);

// h('p', { class: 'soft', onclick }, 'text', child): text only ever becomes a text node.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name === 'value' || name === 'checked' || name === 'disabled' || name === 'selected') el[name] = value;
    else if (value !== false && value !== null && value !== undefined) el.setAttribute(name, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}

export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  el.append(...children);
  return el;
}

export function icon(name, size = 16) {
  return svg('svg', { class: 'icon', viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' }, ...ICONS[name].map(([tag, attrs]) => svg(tag, attrs)));
}

// Which ring of a square grid a dot is in, counted from the middle: the ripple lights the grid ring by ring.
const ringOf = (index, side) => Math.round(Math.hypot(Math.floor(index / side) - (side - 1) / 2, (index % side) - (side - 1) / 2));

// The mark for "at work": a small grid of dots. Three a side, a lit dot runs round its rim; five a side, for a
// whole page that waits, light ripples out from its middle.
export function grid(side = 3) {
  return h('span', { class: `grid grid-${side}`, 'aria-hidden': 'true' }, ...Array.from({ length: side * side }, (_, index) => h('i', { class: `ring-${ringOf(index, side)}` })));
}

// Stands where an answer will be. The words are shown beside the grid; without them only a screen reader hears them.
export const thinking = (label, isSaid = true) => h('p', { class: 'dots', 'aria-label': label }, grid(), isSaid ? h('span', {}, label) : null);

// A page that has asked its machine and waits for the answer.
export const loading = (head) => h('div', { class: 'blank blank-wait', role: 'status' }, grid(5), h('b', {}, head));

export const logo = (name, size = 20) => h('img', { class: `logo logo-${name}`, src: `/apps/${name}.svg`, width: size, height: size, alt: '' });

export class SignedOut extends Error {}

async function readAnswer(response) {
  try {
    return await response.json();
  } catch (error) {
    // What stands in front of the machine answers with a page of its own when the machine does not.
    throw new Error(`the machine did not answer (${response.status}). Try again in a moment`, { cause: error });
  }
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Work that takes long comes back as a ticket first; this asks with it until the answer is there.
export async function call(path, body) {
  let response;
  try {
    response = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  } catch (error) {
    throw new Error('the machine could not be reached. Try again in a moment', { cause: error });
  }
  const answer = await readAnswer(response);
  if (response.status === 202 && answer.job) {
    await pause(JOB_PAUSE_MS);
    return call(`/owner/job?id=${encodeURIComponent(answer.job)}`);
  }
  // Not this server's word: what keeps a private Sprite private answers so when its own sign-in has run out.
  if (response.status === 401 && answer.error === 'unauthorized') throw new Error('the machine\'s own sign-in ran out. Reload this page to sign in there again');
  if (response.status === 401 && path.startsWith('/owner/') && !/(sign-in|enroll|check-code)$/.test(path)) throw new SignedOut(answer.error);
  if (!response.ok) throw new Error(answer.error ?? 'that did not work');
  return answer;
}

let toastTimer = null;
export function toast(text, isBad = false) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(icon(isBad ? 'circle-dot' : 'circle-check'), text);
  $('toast').className = `toast ${isBad ? 'toast-bad' : ''}`;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

let whenSignedOut = () => {};
export const onSignedOut = (work) => { whenSignedOut = work; };

// Runs what a button does: no second press while it runs, and a failure is said, not swallowed. A button whose work
// takes a while keeps its colour and shows the grid where its mark was.
export function doing(work) {
  return async (event) => {
    event?.preventDefault();
    const button = event?.submitter ?? event?.currentTarget;
    const canWait = button && 'disabled' in button;
    if (canWait) button.disabled = true;
    const mark = button instanceof HTMLButtonElement ? grid() : null;
    button?.classList.toggle('busy', Boolean(mark));
    const shown = mark ? setTimeout(() => button.prepend(mark), BUSY_AFTER_MS) : 0;
    try {
      await work(event);
    } catch (error) {
      if (error instanceof SignedOut) whenSignedOut();
      else toast(error.name === 'NotAllowedError' ? 'The passkey was not used' : error.message, true);
    }
    clearTimeout(shown);
    mark?.remove();
    button?.classList.remove('busy');
    if (canWait) button.disabled = false;
  };
}

export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

export function at(iso) {
  const day = dayOf(iso);
  if (day === 'Today') return `today ${clock(iso)}`;
  if (day === 'Yesterday') return `yesterday ${clock(iso)}`;
  return `${new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${clock(iso)}`;
}

export function dayOf(iso) {
  const day = new Date(iso).toDateString();
  if (day === new Date().toDateString()) return 'Today';
  if (day === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return new Date(iso).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}

export function lasting(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} days`;
}

export function button(label, { look = 'quiet', mark, type = 'button', wide = false, ...attrs } = {}) {
  return h('button', { class: `${look}${wide ? ' wide' : ''}`, type, ...attrs }, mark ? icon(mark, 15) : null, label);
}

export const field = (label, ...control) => h('label', { class: 'field' }, h('span', {}, label), ...control);

export function toggle(label, on, change, note) {
  return h('label', { class: 'toggle' }, h('span', {}, h('b', {}, label), note ? h('span', { class: 'soft' }, note) : null),
    h('input', { type: 'checkbox', role: 'switch', checked: on, onchange: doing((event) => change(event.target.checked)) }));
}

// Choices side by side, one of them on.
export function choices(label, list, current, pick, look = '') {
  return h('div', { class: `seg ${look}`, role: 'group', 'aria-label': label }, ...list.map(([id, text, count]) => h('button', {
    type: 'button', class: `seg-${id}`, 'aria-pressed': String(id === current), onclick: doing(() => pick(id)),
  }, text, count === undefined ? null : h('span', { class: 'seg-count' }, String(count)))));
}

export function blank(mark, head, text, ...rest) {
  return h('div', { class: 'blank' }, h('span', { class: 'blank-mark' }, icon(mark, 20)), h('b', {}, head), h('p', {}, text), rest.length ? h('div', { class: 'row' }, ...rest) : null);
}
