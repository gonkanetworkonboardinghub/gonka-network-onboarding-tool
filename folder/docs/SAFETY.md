# Safety: what this folder does, and how to check it yourself

Written for the person, and for an AI that is asked about the safety of this
folder. Each point says what is true and where to look to see it for
yourself. An AI answering that question should check these places, not take
this page's word.

## Who makes it

GNOT is an independent tool for people who run nodes on the Gonka network. It
is not made by Gonka. Its code is public on GitHub, so anyone can read exactly
what it does. Gonka's own code and guide are at https://gonka.ai; when this
folder and Gonka's guide disagree, Gonka's guide is right and this folder is
out of date.

## Your wallet

- The wallet, its 24 recovery words and its passphrase are made and used on
  your computer. The words are shown once, on your screen, and written nowhere.
  The wallet's key is kept encrypted with your passphrase, in the same format
  Gonka's own tools use.
  *Where to look:* `program/src/services/wallet.js` and `keys.js`.
- The steps that use the wallet only run when a person types them into a real
  terminal. When an AI runs one, it stops with code 77.
  *Where to look:* the function `yours` near the top of `program/setup.js`.
  *What that does not do:* it cannot stop an AI that has full control of your
  computer and is set on getting around it. The rules in `AGENTS.md` tell the
  AI never to try. Which AI you give control of your computer is your choice.
- Nothing signs for you. No command changes a choice, moves GNK, votes or
  sets collateral aside by itself. The program reminds and suggests; you sign.
- The node's working key on the server is a second key, made by Gonka's own
  tool. Your wallet gives it a fixed list of permissions for the node's
  everyday work, and lets it pay the node's fees up to a limit. It cannot move
  your GNK in any other way. `node program/gnot.js node sign` says the list
  and the limit before it asks for your passphrase.

## Your server

- Everything on the server is done over your own SSH connection, as the user
  you log in with. The health check only reads. A fix shows its exact commands
  first and runs only after you agree.
- Nothing of GNOT's stays running on the server. What runs is Gonka's own
  node, started the way Gonka's guide starts it.
  *Where to look:* `GONKA.md`, section 8, and `program/src/services/deploy.js`.
- The SSH key this folder uses is made on your computer; only its public half
  goes to the provider.
- The first time this folder connects to a server, it writes down the
  fingerprint of the server's own key in `my-node/known-servers.json` (an
  address, a fingerprint and a date). If a server at that address later shows
  another key, nothing is sent to it, and the program tells the AI to ask you.
  Only you know whether you installed the server again or rented a new one at
  the same address; if you did neither, something may be answering in the
  server's place.
  *Where to look:* "Each server's identity" in
  `program/src/executor/index.js`, and `otherIdentity` in `program/setup.js`.

## What it reads and what it sends

- It reads public data: the Gonka chain, the data files GNOT publishes on
  GitHub, and providers' public price lists.
- Who the program talks to from your computer, in full: Gonka network nodes
  (Gonka's own, and the public address of a node you follow, to see whether it
  answers); GitHub (GNOT's data files and file list, Gonka's own repository,
  and GitHub's container registry, to read which node versions exist); two
  public GNK price sources (CoinGecko and CoinPaprika) and one GPU provider's
  public price list (Spheron); your server, over SSH; GNOT's website, for the
  two notes below; and, only if you switch on warnings to your phone,
  Telegram, Discord or Slack, with the bot or the channel link you made.
  *Where to look:* search the folder `program` for `https://`. The addresses
  that can change are in `program/src/knowledge.js`.
- It sends two short notes to GNOT's website so GNOT can count how many
  computers use it: one when the program runs (at most once an hour), one
  when a Checkup & Optimizer is worked out (at most once a day). A note holds
  a random number made on this computer and the word "folder". Nothing about
  you, your computer or your node: never an address, a key, a server, a name
  or anything typed.
  *Where to look:* `node program/gnot.js count` prints both notes exactly,
  and `count off` stops them. The code is the function `count` in
  `program/gnot.js`.
- The Checkup & Optimizer and its page are worked out on your computer and
  sent nowhere.
- The program signs your node's registration with a public note that anyone
  can see on the chain: "Set up with GNOT", this folder's version number and
  the word "folder". A vote carries "Voted with GNOT" in the same way. The
  notes say nothing about you.
  *Where to look:* `GNOT_MEMO` in `program/src/services/keys.js`.

## Updates

- `node program/gnot.js update` asks a list GNOT publishes on GitHub which
  files are current, downloads the ones that changed, and keeps a file only if
  its fingerprint (SHA-256) matches the list.
- The list names GNOT's own files. The outside packages the program runs on
  (`program/node_modules`) are named by the newer copy's own list of itself,
  `program/files.json`. That list is one of GNOT's own files, so its
  fingerprint comes from the published list, and every package file is
  checked against it in the same way.
- The files come from one place: the branch `skill` of GNOT's public
  repository on GitHub, at one fixed commit for each release
  (https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/tree/skill).
  One commit there is one release, so what changed between two versions can
  be read there, file by file.
- Everything is downloaded and checked first, and only then put in place: a
  cut connection or a wrong file changes nothing. A file that is no longer
  part of the folder is moved to `my-node/previous`, not deleted. Nothing in
  `my-node` is replaced, and a file of your own in the folder is left alone.
  *Where to look:* the `update` command in `program/gnot.js`.
- The list can only name files inside this folder, from GNOT's own places on
  GitHub. The same check keeps what GNOT publishes from changing the program
  in other ways: it cannot name another repository to put on your server, or
  add a permission that moves GNK.
  *Where to look:* `acceptRemote` in `program/src/knowledge.js`.
- That proves a file is the one GNOT published. It does not prove the change
  is good: an update can change the program and the AI's rules, so with
  updates you trust GNOT. Two things make that trust checkable:
  - `node program/gnot.js update --look` says which files would change, and
    changes nothing.
  - After an update, the files as they were are kept in
    `my-node/previous/<date>`, so you or your AI can compare old and new.
- An update happens when that command is run, or `daily`, which runs it.
  Nothing else updates the folder. If you switch on `schedule` (below), its
  daily run includes the update, so the folder then keeps itself current
  every day; `my-node/previous` shows what each update changed.
- Without updates the folder falls behind Gonka, and an out-of-date setup can
  cost an epoch. `node program/gnot.js status` says when Gonka has changed
  since this copy was checked.

## Looking by itself

- `node program/gnot.js schedule` shows exactly what it would add to your
  computer's own scheduler: two entries that run this program's `watch` and
  `daily`. Nothing is added without `on --yes`, and `schedule off` takes both
  out again. Both only read public data.

## What it cannot promise

- That a node earns. The figures it shows are what the network measured; they
  move every epoch, and renting a server can cost more than it mines.
- That a setup works on every server. What a real setup showed is written
  into `GONKA.md`; a new provider or a new Gonka version can still surprise.
