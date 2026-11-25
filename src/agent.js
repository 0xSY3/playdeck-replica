import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { GitHub, makeAbilities } from './abilities.js';
import { Awake } from './awake.js';
import { Config } from './config.js';
import { Gate } from './gate.js';
import { callConnector, listConnectors } from './gateway.js';
import { Graph } from './graph.js';
import { HeldLog } from './heldlog.js';
import { factHas, has } from './leaveout.js';
import { Log } from './log.js';
import { Mail, MailWatch } from './mail.js';
import { Model } from './model.js';
import { Owner } from './owner.js';
import { ProfileError, Profiles } from './profiles.js';
import { Receipts } from './receipts.js';
import { Replica, STYLE } from './replica.js';
import { SealedLog } from './sealed.js';
import { Slack } from './slack.js';
import { Telegram } from './telegram.js';
import { AbilityError } from './trouble.js';
import { Watch } from './watch.js';

const CONNECTORS_MS = 60_000;
const TICK_MS = 30_000;
const CHAT_TURNS = 20;
const MAX_THREADS = 200;
const MAX_SEEN = 2000;
const HOUR_MS = 60 * 60 * 1000;
// Readers cost money for each profile.
const READS_PER_DAY = 20;
// The longest the owner may leave the memory open in one go.
export const MAX_UNLOCK_HOURS = 24 * 7;

// What a new replica may do before its owner has said anything: answer with open facts and take notes, up to a limit.
const FIRST_RULES = [{ action: 'answer', effect: 'allow', perDay: 100 }, { action: 'note.leave', effect: 'allow', perDay: 30 }];

const hash = (text) => createHash('sha256').update(text).digest('hex');

export class Agent {
  #connectors = { at: 0, list: [] };
  #chat = [];
  #timers = [];
  #polling = false;
  #reads = [];

  constructor({ dir, list = listConnectors, call = callConnector, awake = new Awake(), now = () => new Date(), fetchImpl, page }) {
    const file = (name) => join(dir, name);
    Object.assign(this, { list, awake, now });
    this.config = new Config(file('config.json'));
    this.owner = new Owner({ log: new Log(file('owner.jsonl')), codePath: file('setup-code'), now });
    this.receipts = new Receipts(new Log(file('receipts.jsonl')), { now });
    this.memory = new SealedLog(file('memory'), { now });
    this.mine = new Graph(this.memory, { now });
    this.letters = new SealedLog(file('letters'), { now });
    this.open = new Graph(new Log(file('open.jsonl')), { now });
    this.notes = new Log(file('notes.jsonl'));
    this.reminders = new Log(file('reminders.jsonl'));
    this.threads = new Log(file('threads.jsonl'));
    this.people = new Log(file('people.jsonl'));
    this.seen = new Log(file('seen.jsonl'));

    this.github = new GitHub({ connector: () => this.connector('github'), call });
    this.slack = new Slack({ connector: () => this.connector('slack'), call });
    this.mail = new Mail({ connector: () => this.connector('composio'), account: () => this.config.get().mailAccount, call });
    this.abilities = makeAbilities({ github: this.github, slack: this.slack, mail: this.mail, config: this.config, notes: this.notes, reminders: this.reminders, now });
    this.gate = new Gate({
      rulesLog: new Log(file('rules.jsonl')),
      heldLog: new HeldLog({ plain: new Log(file('held.jsonl')), sealed: this.letters, isPrivate: (r) => r.action.startsWith('mail.') }),
      receipts: this.receipts,
      graph: this.mine,
      actions: Object.fromEntries(Object.entries(this.abilities).map(([name, ability]) => [name, ability.run])),
      describe: (action, params) => this.abilities[action].what(params),
      neverAlone: (action, params) => this.abilities[action].neverAlone ?? (params && has(this.config.get().leaveOut, ...Object.values(params)) ? 'it has a name you asked it to leave out' : null),
      onHeld: (held) => this.#ask(held),
      now,
    });
    this.model = new Model({ connector: () => this.connector('custom_api', this.config.get().modelConnector), model: () => this.config.get().model, listEffort: () => this.config.get().listEffort, call });
    this.replica = new Replica({ model: this.model, gate: this.gate, abilities: this.abilities, mine: this.mine, open: this.open, owner: () => this.owner.record, config: this.config, now });
    this.profiles = new Profiles({
      reader: () => this.connector('apify'),
      github: () => this.connector('github').catch((error) => {
        console.warn(`reading GitHub without the connector: ${error.message}`);
        return null;
      }),
      model: this.model,
      name: () => this.owner.record?.name,
      call,
      fetchImpl,
      page,
    });
    this.telegram = new Telegram({
      connector: () => this.connector('custom_api', this.config.get().telegramConnector),
      config: this.config,
      onText: (text) => this.#fromTelegram(text),
      onDecision: (decision) => this.#decideFromTelegram(decision),
      call,
      now,
    });
    this.watch = new Watch({ github: this.github, replica: this.replica, config: this.config, seen: this.seen, now });
    this.mailWatch = new MailWatch({ mail: this.mail, replica: this.replica, config: this.config, seen: this.seen, sealed: this.letters, now });
    if (!this.gate.rules.length && !this.receipts.log.records.length) this.gate.setRules(FIRST_RULES);
  }

  async connectors() {
    const at = this.now().getTime();
    if (at - this.#connectors.at > CONNECTORS_MS) this.#connectors = { at, list: await this.list() };
    return this.#connectors.list;
  }

  async connector(provider, name) {
    return (await this.connectors()).find((c) => c.provider === provider && (!name || c.name === name)) ?? null;
  }

  // Starts the parts that act without being asked.
  start() {
    const every = (ms, work) => {
      const timer = setInterval(() => work().catch((error) => console.error(error.message)), ms);
      this.#timers.push(timer);
    };
    every(TICK_MS, () => this.tick());
    every(1000, () => this.#poll());
    if (this.config.get().awake) this.awake.set(true);
  }

  stop() {
    this.#timers.forEach(clearInterval);
    this.#timers = [];
  }

  async tick() {
    this.gate.dropLapsed();
    await this.#remind();
    await this.watch.tick();
    await this.mailWatch.tick();
    if (this.seen.records.length > MAX_SEEN) this.seen.rewrite([...this.seen.records.filter((r) => r.repo), ...this.seen.records.filter((r) => r.key).slice(-MAX_SEEN / 2)]);
  }

  // One long poll at a time, and none at all until a bot is connected.
  async #poll() {
    if (this.#polling) return;
    this.#polling = true;
    try {
      await this.telegram.tick();
    } finally {
      this.#polling = false;
    }
  }

  async #remind() {
    const due = this.reminders.records.filter((r) => new Date(r.at) <= this.now());
    if (!due.length) return;
    this.reminders.rewrite(this.reminders.records.filter((r) => !due.includes(r)));
    for (const { reminder } of due) {
      this.notes.append({ at: this.now().toISOString(), from: 'reminder', note: reminder });
      await this.tell(`Reminder: ${reminder}`);
    }
  }

  // Reaches the owner where they chose. The page shows everything anyway, so a channel that is down loses nothing.
  async tell(text, heldId = null) {
    const { askOn, slackChannel } = this.config.get();
    try {
      if (askOn === 'telegram') await (heldId ? this.telegram.ask(text, heldId) : this.telegram.say(text));
      if (askOn === 'slack') await this.slack.post(slackChannel, text);
    } catch (error) {
      this.receipts.add('not told', { channel: askOn, why: error.message });
    }
  }

  #ask(held) {
    const words = held.params[this.abilities[held.action].words];
    const what = this.abilities[held.action].what(held.params);
    const { askOn } = this.config.get();
    const isMail = held.action.startsWith('mail.');
    // A Slack channel has other readers, and mail is private, so those get the line and the link, not the words.
    const text = askOn === 'slack' || isMail
      ? `${held.actor} needs your yes: ${what}\n${this.owner.record?.origin ?? ''}/owner`
      : `${held.actor} needs your yes: ${what}${held.about ? `\n\n${held.about}` : ''}\n\n${words}`;
    // No approve button where the words cannot be read: what is approved is what was read.
    this.tell(text, isMail ? undefined : held.id);
  }

  async approve(id, words = null) {
    const held = this.gate.held().find((r) => r.id === id);
    const ability = held && this.abilities[held.action];
    const before = held?.params?.[ability?.words] ?? '';
    const params = held?.params && words !== null && words.trim() !== before.trim() ? ability.check({ ...held.params, [ability.words]: words }) : null;
    const done = await this.gate.approve(id, params);
    if (done.state === 'done' && held.action === 'answer') this.#say(held.params.thread, 'replica', done.result);
    const learned = params ? await this.#learnFromEdit(before, params[ability.words]) : [];
    return { state: done.state, why: done.why, result: done.result, learned };
  }

  // The message is out by now; a model that fails here costs a lesson and nothing else.
  async #learnFromEdit(before, after) {
    try {
      return await this.replica.learnFromEdit(before, after);
    } catch (error) {
      console.warn(`nothing learned from the change: ${error.message}`);
      return [];
    }
  }

  decline(id) {
    const held = this.gate.decline(id);
    if (held.action === 'answer') this.#say(held.params.thread, 'replica', 'I cannot answer that one.');
  }

  async talk(text) {
    const done = await this.replica.talk({ text, history: this.#chat });
    this.#chat = [...this.#chat, { role: 'user', content: text }, { role: 'assistant', content: done.reply }].slice(-CHAT_TURNS);
    return done;
  }

  // Choosing the account is the owner's yes to searches of it when they ask. Writing still waits for a yes each time.
  useMail(account) {
    this.config.set({ mailAccount: account, ...(account ? {} : { watchingMail: false }) });
    if (account && !this.gate.rules.some((r) => r.action === 'mail.find')) this.gate.setRules([...this.gate.rules, { action: 'mail.find', effect: 'allow', perDay: 100 }]);
  }

  async readProfile(kind, value) {
    const at = this.now().getTime();
    this.#reads = this.#reads.filter((t) => t > at - 24 * HOUR_MS);
    if (this.#reads.length >= READS_PER_DAY) throw new ProfileError('that is enough reading for one day');
    this.#reads.push(at);
    const read = await this.profiles.read(kind, value);
    const { leaveOut } = this.config.get();
    const found = { ...read, facts: read.facts.filter((f) => !factHas(leaveOut, f)), habits: read.habits.filter((habit) => !has(leaveOut, habit)) };
    found.leftOut = read.facts.length + read.habits.length - found.facts.length - found.habits.length;
    this.receipts.add('read a profile', { what: found.from, found: found.facts.length });
    return found;
  }

  // The owner's pick of what was found. Until this nothing of it is written anywhere.
  keepProfile({ from, facts, habits }) {
    const picked = [...facts, ...habits.map((object) => ({ subject: 'owner', relation: STYLE, object }))].filter((f) => !factHas(this.config.get().leaveOut, f));
    picked.forEach((fact) => this.mine.learn({ ...fact, source: 'profile', from }));
    this.receipts.add('kept from a profile', { what: from, kept: picked.length });
    return { kept: picked.length };
  }

  forgetChat() {
    this.#chat = [];
  }

  lock() {
    this.memory.lock();
    this.letters.lock();
    this.forgetChat();
  }

  // A new key for someone who may have shown the old one. Both logs are tried with the old key first, so a wrong one
  // changes neither. Every other passkey's copy of the old key goes: it opens nothing any more.
  newKey({ oldKey, newKey, passkey, wrapped, hours }) {
    if (!(hours > 0 && hours <= MAX_UNLOCK_HOURS)) throw new AbilityError(`between 1 and ${MAX_UNLOCK_HOURS} hours`);
    const logs = [this.memory, this.letters].filter((log) => log.enrolled);
    logs.forEach((log) => log.unlock(oldKey, { forMs: 60_000 }));
    logs.forEach((log) => log.changeKey(oldKey, newKey));
    this.owner.rewrap(passkey, wrapped);
    this.forgetChat();
    this.receipts.add('changed the key', {});
    this.unlock(newKey, hours);
  }

  unlock(key, hours) {
    if (!(hours > 0 && hours <= MAX_UNLOCK_HOURS)) throw new TypeError(`between 1 and ${MAX_UNLOCK_HOURS} hours`);
    this.memory.unlock(key, { forMs: hours * HOUR_MS });
    if (!this.letters.enrolled) this.letters.enroll(key);
    this.letters.unlock(key, { forMs: hours * HOUR_MS });
    this.receipts.add('unlocked', { until: this.memory.unlockedUntil });
  }

  async #fromTelegram(text) {
    const { reply, learned } = await this.talk(text);
    return learned.length ? `${reply}\n\nLearned: ${learned.map((f) => `${f.subject} ${f.relation} ${f.object}`).join('; ')}` : reply;
  }

  async #decideFromTelegram({ id, yes, words = null }) {
    try {
      if (!yes) {
        this.decline(id);
        return 'Declined.';
      }
      const { state, why, learned } = await this.approve(id, words);
      if (state !== 'done') return `It did not work: ${why}`;
      return learned.length ? `Sent. Learned: ${learned.map((f) => f.object).join('; ')}` : 'Sent.';
    } catch (error) {
      return `Not done: ${error.message}`;
    }
  }

  // Moves a fact between what only the owner hears and what anyone may hear.
  setOpen(id, isOpen) {
    const [from, to] = isOpen ? [this.mine, this.open] : [this.open, this.mine];
    const fact = from.facts.find((f) => f.id === id);
    if (!fact) throw new Error('no such fact');
    to.learn({ ...fact, source: 'owner' });
    from.forget(id);
    this.receipts.add(isOpen ? 'opened a fact' : 'closed a fact', { id });
  }

  // A person the owner knows gets a link of their own. Without one a visitor is "visitor", whatever name they type, so
  // a rule the owner made for a friend cannot be used by someone claiming to be them.
  invite(name) {
    const clean = String(name ?? '').trim().slice(0, 60);
    // Names the gate already uses for someone else.
    if (!clean || /^(owner|visitor|reminder|github:.*)$/i.test(clean) || this.people.records.some((p) => p.name === clean)) throw new Error('a new name is needed');
    const key = randomBytes(18).toString('base64url');
    this.people.append({ name: clean, key: hash(key), at: this.now().toISOString() });
    return key;
  }

  uninvite(name) {
    this.people.rewrite(this.people.records.filter((p) => p.name !== name));
  }

  async ask({ text, thread, key }) {
    const person = key ? this.people.records.find((p) => p.key === hash(key)) : null;
    const id = this.threads.records.some((t) => t.thread === thread) ? thread : randomBytes(18).toString('base64url');
    const history = this.thread(id).slice(-8).map(({ from, text: said }) => ({ role: from === 'replica' ? 'assistant' : 'user', content: said }));
    const actor = person ? person.name : 'visitor';
    const done = await this.replica.answer({ actor, name: person ? person.name : 'A visitor whose name is not checked', text, thread: id, history });
    this.#say(id, 'them', text);
    if (done.state === 'done') this.#say(id, 'replica', done.result);
    return { thread: id, state: done.state, did: done.did.map((d) => ({ what: d.what, state: d.state })), messages: this.thread(id) };
  }

  thread(id) {
    return this.threads.records.filter((t) => t.thread === id).map(({ from, text, at }) => ({ from, text, at }));
  }

  #say(thread, from, text) {
    this.threads.append({ thread, from, text, at: this.now().toISOString() });
    const ids = [...new Set(this.threads.records.map((t) => t.thread))];
    if (ids.length > MAX_THREADS) this.threads.rewrite(this.threads.records.filter((t) => ids.slice(-MAX_THREADS).includes(t.thread)));
  }
}
