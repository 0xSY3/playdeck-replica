import { profileForm } from './head-start.js';
import { fromRecovery, makePasskey, newKey, toRecovery, toUrl64, usePasskey } from './keys.js';
import { load } from './store.js';
import { $, button, call, doing, field, h, icon, toast } from './ui.js';

export const hoursToOpen = () => Number(localStorage.getItem('hours') || 24);

// The setup link carries the code after #, which browsers never send anywhere. It is taken out of the address at once.
const setupCode = /^#setup=([\w-]+)$/.exec(location.hash)?.[1] ?? null;
if (setupCode) history.replaceState(null, '', location.pathname);

const PROMISES = [
  ['message-square-reply', 'It answers while you are away', 'New issues and mail get a draft in your words.'],
  ['hand', 'It asks before it acts', 'You decide what it does alone and what waits for you.'],
  ['lock', 'Its memory opens with your passkey', 'Encrypted with a key made on this device.'],
  ['receipt-text', 'Everything leaves a receipt', 'A chain where a changed line shows.'],
];

export function brand(size = 24) {
  return [h('img', { src: '/mark.svg', width: size, height: size, alt: '' }), h('span', { class: 'word' }, 'playdeck')];
}

function gate(...children) {
  $('app').hidden = true;
  $('gate').hidden = false;
  $('gate').replaceChildren(
    h('aside', { class: 'gate-side' },
      h('p', { class: 'brand' }, brand(28)),
      h('div', {}, h('h2', {}, 'A replica of you that works by your rules'), h('ul', { class: 'promises' }, ...PROMISES.map(([mark, head, text]) => h('li', {}, h('span', { class: 'promise-mark' }, icon(mark, 17)), h('div', {}, h('b', {}, head), h('p', {}, text))))))),
    h('section', { class: 'gate-main' }, h('div', { class: 'gate-card' }, ...children)),
  );
  $('gate').querySelector('input')?.focus();
}

let enter = async () => {};
export const onEnter = (work) => { enter = work; };

export async function showGate() {
  const { enrolled } = await call('/owner/challenge');
  if (enrolled) showSignIn();
  else showSetup();
}

function showSignIn() {
  gate(
    h('h1', {}, 'Welcome back'),
    h('p', { class: 'soft' }, 'One touch signs you in and, where your device allows it, opens the memory.'),
    button('Sign in with my passkey', { look: 'main', mark: 'key-round', wide: true, onclick: doing(signIn) }),
  );
}

async function signIn() {
  const { open, answer } = await usePasskey(await call('/owner/challenge'));
  const key = await open((await call('/owner/sign-in', answer)).wrapped);
  if (key) await call('/owner/unlock', { key: toUrl64(key), hours: hoursToOpen() });
  await enter();
}

function showSetup() {
  const code = field('Setup code', h('input', { name: 'code', autocomplete: 'off', required: true, spellcheck: 'false' }));
  const name = field('Your name', h('input', { name: 'name', autocomplete: 'name', required: true, maxlength: 60 }));
  gate(
    h('h1', {}, 'Make this replica yours'),
    h('p', { class: 'soft' }, setupCode ? 'Your face, fingerprint or device PIN is all it takes. No account, no password, no wallet.' : 'If you came from the setup command, run it once more: signing in on the way drops the code it carries. Then your passkey becomes the only way in.'),
    h('form', { class: 'stack', onsubmit: doing((event) => setUp(new FormData(event.target))) }, setupCode ? null : code, name, button('Create my passkey', { look: 'main', mark: 'key-round', type: 'submit', wide: true })),
  );
}

// The key on screen, and a button that works only once the owner says it is kept.
export function keyToKeep(key, label, finish) {
  const recovery = toRecovery(key);
  const go = button(label, { look: 'main', wide: true, disabled: true, onclick: finish });
  return [
    h('p', { class: 'recovery' }, recovery),
    button('Copy', { mark: 'copy', wide: true, onclick: doing(async () => { await navigator.clipboard.writeText(recovery); toast('Copied'); }) }),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (event) => { go.disabled = !event.target.checked; } }), 'I have put it somewhere safe'),
    go,
  ];
}

async function setUp(form) {
  const code = setupCode ?? form.get('code');
  const name = form.get('name').trim();
  await call('/owner/check-code', { code });
  const { challenge } = await call('/owner/challenge');
  const key = newKey();
  const { made, wrapped } = await makePasskey({ challenge, name, key });
  gate(
    h('h1', {}, 'Write down your recovery key'),
    h('p', { class: 'soft' }, wrapped
      ? 'Your passkey opens the memory from now on. If you lose every device, this key is the only other way. Nobody can make it again, we keep no copy.'
      : 'This device signs you in but cannot hold the memory key, so you will paste this key to open the memory. Nobody can make it again, we keep no copy.'),
    ...keyToKeep(key, 'Open my replica', doing(async () => {
      await call('/owner/enroll', { code, name, challenge, made, wrapped, key: toUrl64(key) });
      await showHeadStart();
    })),
  );
}

async function showHeadStart() {
  await load();
  gate(
    h('h1', {}, 'Give it a head start'),
    h('p', { class: 'soft' }, 'Your own public pages, if you like. It reads them once, shows you what it found, and keeps only what you tick.'),
    profileForm(),
    button('Go to my replica', { wide: true, onclick: doing(() => enter()) }),
  );
  $('gate').querySelector('.gate-card').classList.add('gate-wide');
}

// Opens the memory from inside: one touch, or the recovery key pasted.
export function unlockForm(open) {
  const hours = h('select', { 'aria-label': 'For how long', onchange: (event) => localStorage.setItem('hours', event.target.value) },
    ...[[1, '1 hour'], [8, '8 hours'], [24, 'a day'], [168, 'a week']].map(([value, label]) => h('option', { value: String(value), selected: value === hoursToOpen() }, label)));
  const paste = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Recovery key', 'aria-label': 'Recovery key' });
  return h('div', { class: 'stack' },
    h('div', { class: 'row' }, button('Open for', { look: 'main', mark: 'lock-open', onclick: doing(async () => {
      const { key } = await usePasskey(await call('/owner/challenge'));
      if (!key) throw new Error('This passkey cannot open the memory. Use the recovery key.');
      await open(toUrl64(key), Number(hours.value));
    }) }), hours),
    h('details', {}, h('summary', {}, 'Use the recovery key'), h('form', { class: 'row', onsubmit: doing(async () => {
      const key = fromRecovery(paste.value);
      if (!key) throw new Error('That is not a whole recovery key');
      await open(toUrl64(key), Number(hours.value));
    }) }, paste, button('Open', { type: 'submit' }))));
}
