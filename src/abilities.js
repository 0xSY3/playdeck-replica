import { callConnector } from './gateway.js';
import { ADDRESS, listed as mailListed } from './mail.js';
import { AbilityError } from './trouble.js';

const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/; // owner/name, as GitHub allows them

function words(value, label, max = 4000) {
  if (typeof value !== 'string' || !value.trim()) throw new AbilityError(`${label} is empty`);
  if (value.length > max) throw new AbilityError(`${label} is longer than ${max} characters`);
  return value.trim();
}

function whole(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new AbilityError(`${label} must be a whole number above 0`);
  return number;
}

function address(value) {
  const clean = String(value ?? '').trim();
  if (!ADDRESS.test(clean)) throw new AbilityError('that is not one plain mail address');
  return clean;
}

function threadId(value) {
  if (!/^[0-9a-f]{8,32}$/.test(value ?? '')) throw new AbilityError('that is not a mail thread'); // Gmail's thread ids are hexadecimal
  return value;
}

// Repositories are the owner's list, so neither the model nor an issue's author can point the account elsewhere.
function listed(repo, repos) {
  if (!REPO.test(repo ?? '') || !repos.includes(repo)) throw new AbilityError(`${repo} is not on the owner's list`);
  return repo;
}

export class GitHub {
  constructor({ connector, call = callConnector }) {
    Object.assign(this, { connector, call });
  }

  async #json(path, options) {
    const connector = await this.connector();
    if (!connector) throw new AbilityError('GitHub is not connected');
    const response = await this.call(connector, path, options);
    return response.json();
  }

  me() {
    return this.#json('/user');
  }

  issues(repo, since) {
    return this.#json(`/repos/${repo}/issues?state=open&sort=updated&direction=desc&per_page=20&since=${encodeURIComponent(since)}`);
  }

  comments(repo, issue) {
    return this.#json(`/repos/${repo}/issues/${issue}/comments?per_page=100`);
  }

  comment(repo, issue, body) {
    return this.#json(`/repos/${repo}/issues/${issue}/comments`, { method: 'POST', body: { body } });
  }

  open(repo, title, body) {
    return this.#json(`/repos/${repo}/issues`, { method: 'POST', body: { title, body } });
  }
}

const text = { type: 'string' };

// Everything the replica can do. `check` cleans what the model asked for before the gate sees it, `what` is the line
// the owner and the receipts read, and `words` names the part the owner may rewrite before saying yes.
export function makeAbilities({ github, config, notes, reminders, slack, mail, now = () => new Date() }) {
  const signed = (body, auto) => (auto && config.get().signature ? `${body}\n\n${config.get().signature}` : body);
  return {
    'github.comment': {
      title: 'Reply on GitHub',
      about: 'Reply on an issue or pull request in one of the owner\'s repositories.',
      words: 'body',
      params: { type: 'object', properties: { repo: text, issue: { type: 'integer' }, body: text }, required: ['repo', 'issue', 'body'] },
      check: ({ repo, issue, body }) => ({ repo: listed(repo, config.get().repos), issue: whole(issue, 'issue'), body: words(body, 'the reply') }),
      what: ({ repo, issue }) => `reply on ${repo}#${issue}`,
      run: async ({ repo, issue, body }, { auto }) => (await github.comment(repo, issue, signed(body, auto))).html_url,
    },
    'github.open_issue': {
      title: 'Open a GitHub issue',
      about: 'Open an issue in one of the owner\'s repositories.',
      words: 'body',
      params: { type: 'object', properties: { repo: text, title: text, body: text }, required: ['repo', 'title', 'body'] },
      check: ({ repo, title, body }) => ({ repo: listed(repo, config.get().repos), title: words(title, 'the title', 200), body: words(body, 'the issue') }),
      what: ({ repo, title }) => `open "${title}" in ${repo}`,
      run: async ({ repo, title, body }, { auto }) => (await github.open(repo, title, signed(body, auto))).html_url,
    },
    'slack.post': {
      title: 'Post on Slack',
      about: 'Post a message to a Slack channel as the owner.',
      words: 'message',
      params: { type: 'object', properties: { channel: text, message: text }, required: ['channel', 'message'] },
      check: ({ channel, message }) => ({ channel: words(channel, 'the channel', 80), message: words(message, 'the message', 3000) }),
      what: ({ channel }) => `post to ${channel} on Slack`,
      run: ({ channel, message }) => slack.post(channel, message),
    },
    // For mail that came in. The address and the thread are the mail's own, never the model's, so this is not on its list.
    // Anyone can write a mail to steer it, so no rule lets a reply go out unread.
    'mail.reply': {
      title: 'Reply to a mail',
      about: 'Reply to a mail the owner got.',
      words: 'body',
      params: null,
      check: ({ thread, to, subject, body }) => ({ thread: threadId(thread), to: address(to), subject: typeof subject === 'string' ? subject : '', body: words(body, 'the reply') }),
      what: () => 'reply to a mail',
      neverAlone: 'a reply to a mail always needs your yes',
      run: ({ thread, to, body }, { auto }) => mail.reply({ thread, to, body: signed(body, auto) }),
    },
    'mail.write': {
      title: 'Write a mail',
      about: 'Send a new mail from the owner\'s Gmail to an address they named.',
      words: 'body',
      params: { type: 'object', properties: { to: text, subject: text, body: text }, required: ['to', 'subject', 'body'] },
      check: ({ to, subject, body }) => ({ to: address(to), subject: words(subject, 'the subject', 200), body: words(body, 'the mail') }),
      what: () => 'send a mail',
      run: ({ to, subject, body }, { auto }) => mail.send({ to, subject, body: signed(body, auto) }),
    },
    'mail.find': {
      title: 'Look in your mail',
      about: 'Search the owner\'s Gmail, with Gmail\'s own search words (from:, subject:, newer_than:2d).',
      words: 'query',
      params: { type: 'object', properties: { query: text }, required: ['query'] },
      check: ({ query }) => ({ query: words(query, 'the search', 200) }),
      what: () => 'look in the mail',
      run: async ({ query }) => mailListed(await mail.find(query)),
      // What it brings back was written by others.
      reads: true,
    },
    'note.leave': {
      title: 'Take a note for you',
      about: 'Leave a note for the owner to read later.',
      words: 'note',
      params: { type: 'object', properties: { note: text }, required: ['note'] },
      check: ({ note }) => ({ note: words(note, 'the note', 1000) }),
      what: () => 'leave a note for the owner',
      run: async ({ note }, { actor }) => {
        notes.append({ at: now().toISOString(), from: actor, note });
        return 'left for the owner';
      },
    },
    'reminder.set': {
      title: 'Set a reminder',
      about: 'Remind the owner of something at a time. `at` is an ISO 8601 time with its offset.',
      words: 'reminder',
      params: { type: 'object', properties: { at: text, reminder: text }, required: ['at', 'reminder'] },
      check: ({ at, reminder }) => {
        const when = new Date(at);
        if (Number.isNaN(when.getTime()) || when <= now()) throw new AbilityError('the time must be in the future');
        return { at: when.toISOString(), reminder: words(reminder, 'the reminder', 500) };
      },
      what: ({ at }) => `remind the owner at ${at}`,
      run: async ({ at, reminder }) => {
        reminders.append({ at, reminder });
        return `set for ${at}`;
      },
    },
    answer: {
      title: 'Answer people who write',
      about: 'Answer someone who wrote to the replica.',
      words: 'reply',
      params: null, // the replica asks for this itself; it is not on the model's list
      check: ({ thread, reply }) => ({ thread: words(thread, 'the thread', 80), reply: words(reply, 'the reply') }),
      what: () => 'answer a message',
      run: async ({ reply }) => reply,
    },
  };
}

// The list a model is shown, as functions. Dots are not allowed in their names.
export function toolsFor(abilities, names) {
  return names.filter((name) => abilities[name].params).map((name) => ({
    type: 'function',
    function: { name: name.replace('.', '_'), description: abilities[name].about, parameters: abilities[name].params },
  }));
}

export function abilityNamed(abilities, toolName) {
  return Object.keys(abilities).find((name) => name.replace('.', '_') === toolName && abilities[name].params) ?? null;
}
