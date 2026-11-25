import { act, load, set, store } from './store.js';
import { at, button, call, doing, field, h, icon, toast, toggle } from './ui.js';

let invited = null;

// What a visitor sees, with the owner's own words in it.
function preview(about) {
  const { owner, settings, awake, open } = store.state;
  const words = h('p', { class: 'pre-about' }, about);
  words.hidden = !about;
  return { words, el: h('aside', { class: 'pre', 'aria-label': 'What a visitor sees' },
    h('div', { class: 'pre-bar' }, h('i', {}), h('i', {}), h('i', {}), h('span', {}, location.host)),
    h('div', { class: 'pre-in' },
      h('header', {}, h('img', { src: '/mark.svg', width: 44, height: 44, alt: '' }), h('div', {}, h('b', {}, `${owner.name}'s replica`), h('small', { class: settings.door ? 'pre-on' : '' }, settings.door ? (awake.held ? 'Awake and answering' : 'Answers when you write') : 'Not taking messages'))),
      words,
      h('p', { class: 'bubble' }, `What does ${owner.name} work on?`),
      h('p', { class: 'pre-answer' }, open.length ? `It answers from the ${open.length === 1 ? 'one fact' : `${open.length} facts`} you opened.` : 'You have opened no facts, so it says it does not know and offers to take a note.')))};
}

export function drawPublic() {
  const { settings, people, open } = store.state;
  const about = h('textarea', { rows: 4, maxlength: 600, placeholder: 'I build tools for people who work alone. Ask me about them.', 'aria-label': 'About you' });
  about.value = settings.about;
  const shown = preview(settings.about);
  about.addEventListener('input', () => {
    shown.words.textContent = about.value;
    shown.words.hidden = !about.value;
  });
  const name = h('input', { required: true, maxlength: 60, placeholder: 'Emma', 'aria-label': 'Name' });
  return h('div', { class: 'two two-even' },
    h('div', { class: 'stack' },
      h('section', { class: 'card' }, toggle('Take messages', settings.door, (door) => set({ door }, door ? 'Your public page is open' : 'Your public page is closed'), 'It answers with facts you opened and nothing else. The address stays private until you make it public in Sprites.')),
      h('form', { class: 'card stack', onsubmit: doing(() => set({ about: about.value.trim() })) }, field('What it may say about you', about), button('Save', { type: 'submit' })),
      h('section', { class: 'card stack' }, h('b', {}, 'Facts anyone may hear'), h('p', { class: 'soft' }, open.length ? `${open.length} open now. Open or close each one in Memory.` : 'None yet. Open the ones you like in Memory.'), button('Choose facts', { mark: 'waypoints', onclick: () => store.go('memory') })),
      h('section', { class: 'card stack' }, h('b', {}, 'People you know'), h('p', { class: 'soft' }, 'A link of their own tells your replica who is writing, so a rule for them works. Anyone else is just "a visitor", whatever name they type.'),
        invited ? h('p', { class: 'recovery' }, invited) : null,
        people.length ? h('ul', { class: 'list list-in' }, ...people.map((p) => h('li', {}, h('span', { class: 'face face-small' }, p.name.charAt(0).toUpperCase()), h('div', {}, h('b', {}, p.name), h('small', {}, `since ${at(p.at)}`)), button('Remove', { look: 'plain', onclick: doing(() => act('/owner/uninvite', { name: p.name }, 'Their link stopped working')) })))) : null,
        h('form', { class: 'row', onsubmit: doing(async () => {
          const { key } = await call('/owner/invite', { name: name.value });
          invited = `${location.origin}/#k=${key}`;
          await load();
          store.changed();
          toast('Send them this link. It is shown once.');
        }) }, name, button('Make their link', { look: 'main', mark: 'link', type: 'submit' })))),
    h('div', { class: 'pre-side' }, shown.el, h('a', { class: 'quiet', href: '/', target: '_blank', rel: 'noopener' }, icon('external-link', 15), 'See it as a visitor')));
}
