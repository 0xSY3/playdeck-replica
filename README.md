# Playdeck on a Sprite

A replica of its owner that works while they are away. It answers people, looks after the issues in the repositories
its owner lists, and learns from what the owner says and from every draft the owner changes. It runs on a Fly.io Sprite
and reaches outside services only through Sprites connectors, so none of its owner's app keys are on the machine.

Built for Hacksgiving 2026 (23 to 29 November). All of this code was started on 25 November 2026 for the event, and the
commits carry the times the files were written. Playdeck, the author's earlier project, is not in this repository, and
this replica runs none of its code. It wears Playdeck's look: the mark, the wordmark's face, the colours and the way the
screens are laid out were Playdeck's before the event, and the pages here were written new to match them.

## Try it

- https://playdeck-b6vx3.sprites.app/demo: the owner's pages with a made-up person, Alex, and a guided tour. The chat,
  the public page, family dinner and the drafts are answered by the replica's real model from Alex's facts alone
  (`src/demo-talk.js`); nothing of the real owner's is handed in, and nothing is posted.
- https://playdeck-b6vx3.sprites.app: the first replica's public page. It takes messages only while its owner has opened
  it.
- https://playdeck-b6vx3.sprites.app/e/noor-haddad, `/e/ines-valcourt`, `/e/aiyana-brooks`, `/e/juno-abara`,
  `/e/lena-fischer`: example replicas of five made-up people, each with its own facts and rules. Each page says it is an example, and so does the
  replica when asked.

## What it does

- Rules: for each kind of act, allow, ask first or never, with a limit per day. The check is plain code outside the
  model (`src/gate.js`, `src/policy.js`), so nothing the model reads can widen it.
- Needs you: whatever a rule holds waits for the owner, who approves it, changes it or declines it. The same choice
  three times becomes a suggested rule; it counts only once the owner accepts it.
- Memory: a graph of facts, each with its source. A fact is private until the owner opens it, and the owner can forget
  it.
- Head start: the owner can give their own GitHub, LinkedIn, X or web page. It is read once, a fact taken from running
  text must quote words that are on the page, and nothing is kept until the owner ticks it.
- Locked memory: what it knows of the owner, and every draft that answers a mail, is encrypted on disk (`src/sealed.js`)
  with a key made in the owner's browser, opened with a passkey or a recovery key. Other drafts stay readable on the disk
  until the owner decides, so they can be held while the memory is locked. Talks with the owner are not written down.
- Mail: through Composio's Gmail, only while the memory is open. A reply goes to the mail's own sender and thread, never to
  an address the model chose, and once the model has read someone's words no rule lets it act without a yes.
- Meetings: asked for a time with someone, it offers their replica a few of the owner's free times, and theirs says
  which of them suit. The earliest time both have waits for the owner's yes. All of it is arithmetic on times
  (`src/meet.js`) with no model in it, and neither side learns why a time does not suit. Another replica reaches it at
  `POST /meet`, only through an open door and a rule that allows it.
- Calendar: through Composio's Google Calendar, if connected. The times it shows as busy count when times are offered,
  and a meeting the owner approved is added with nobody invited. What the events are about is never read.
- Looking things up: asked by the owner, it searches the Notion pages they shared with the connector, and finds files in
  their Google Drive by name or by the words in them. Both only read. What they bring back was written by other people,
  so it reaches the model as text to read, and after reading it no rule lets the replica act without a yes.
- A new key: whoever may have shown their recovery key makes another on the Memory page. Everything is encrypted again
  and the old key opens nothing.
- Receipts: every decision and act is a line carrying the hash of the line before it. A receipt keeps a hash of the
  words, not the words.
- Public page: visitors talk to the replica there. They get only the facts the owner opened, and no tools but
  leaving a note. It is closed until the owner opens it.
- Asking: on the page, on Telegram (approve, decline, or answer in your own words) or on Slack.

Because it has a computer of its own:

- Machine: the owner sees its Sprite, its services, disk and memory, and a sleep diary drawn from the gaps in its own
  heartbeat (`src/machine.js`, `src/sleep.js`). No paths, commands or settings of the machine are shown.
- Save points: the whole machine is saved with a Sprites checkpoint before each act the owner approves, once a night,
  and before each deploy. Going back needs a fresh touch of the passkey, saves the present first, and is refused for a
  save point that would bring something taken away back to life: an old recovery key, an agent key or invite since taken
  back, or a GitHub secret since replaced. `scripts/deploy.sh` goes back by itself when the new code does not start.
- Wakes when GitHub calls: the Sprite may nap and cost nothing. A new issue or comment in a repository it looks after
  makes GitHub call `/hooks/github`, and the call alone wakes the machine. It checks GitHub's signature over the body
  (`src/hooks.js`), looks at once, drafts what it should, and the Machine page shows each wake and how long it slept.
- Family dinner: one question, answered by today's replica and by its past selves, each from the facts that were open in
  its save point and are still open today (`src/dinner.js`).
- Other replicas: the owner asks an example replica, or any replica by its address. Only the question is sent, and the
  answer comes from the other replica's open facts under its owner's rules.
- Your coding agents: an MCP door at `/mcp` (`src/mcp.js`). The owner connects Cursor, Codex or any MCP client on the
  Connections page and gets a key once; the machine keeps only its hash. An agent can ask about the owner, answered from
  open facts and the owner's way of writing, and propose a fact, which waits in Needs you until the owner keeps it.

## What you still trust

While the memory is unlocked its key is in this machine's RAM, so whoever runs the machine could read it then. Locked,
the disk alone gives nothing away. The model service receives what each answer needs.

## Run

    npm test           # no packages to install
    npm start          # http://localhost:8080

Connector calls answer only from inside a Sprite, so on a laptop there is no model.

## Deploy

    ./scripts/start.sh         # a replica of your own: signs in to Fly.io, makes the Sprite, opens its setup page
    ./scripts/deploy.sh        # later versions
    ./scripts/open-owner.sh    # the owner page

Setting up takes a name and a passkey; there is no account and no password. The first owner is whoever can read the setup
code on the machine. It works once, and `open-owner.sh` carries it in the part of the address a browser never sends.

Connectors are set up in the Sprites dashboard and granted to Sprites with the label `playdeck`:

- `playdeck-model`: a custom API connector to any chat-completions service. The model's name goes in the data folder's
  `config.json`, with `"listEffort": "low"` for one that thinks before it answers.
- `github`, and `slack` or `slack_bot` if wanted: the provider's own sign-in. With both Slack connectors, what the owner
  asked to be posted goes out as them and notes to the owner come from the bot.
- `notion`, if wanted: the dashboard's own Notion connector. It reaches the pages shared with it in Notion, and the
  replica looks in them only once that is switched on under Connections.
- Apify, if wanted: the dashboard's own Apify connector. Only the owner's own LinkedIn and X profiles are read with it,
  when the owner asks; GitHub and web pages are read without it.
- Composio, if wanted, for Gmail, Google Calendar and Google Drive: a project of its own with only those connected.
  Composio then holds the Google sign-in.
- `playdeck-telegram`, if wanted: a custom API connector to the Bot API with the token in the URL path.

## What is not ours

- `public/geist.woff2` is Geist, by Vercel, and `public/fraunces.woff2` a cut of Fraunces, by Undercase Type. Both are
  under the SIL Open Font License 1.1 (https://openfontlicense.org).
- The line icons in `public/icons.js` are from Lucide, under the ISC License (https://lucide.dev/license).
- The faces in `public/face.svg` and `public/people/` are in the Notionists style by Zoish, under CC0 1.0
  (https://heyzoish.gumroad.com/l/notionists), drawn with DiceBear by Florian Körner, under the MIT License.
- The logos in `public/apps` belong to the services they stand for and only mark connections to them.

## Licence

The code is under the MIT License, see `LICENSE`. The fonts, icons, faces and logos listed above keep their own licences.
