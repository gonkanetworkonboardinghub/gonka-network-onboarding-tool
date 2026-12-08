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

## What it reads and what it sends

- It reads public data: the Gonka chain, the data files GNOT publishes on
  GitHub, and providers' public price lists.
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
- Every address the program talks to is in `program/src/knowledge.js`.

## Updates

- `node program/gnot.js update` asks a list GNOT publishes on GitHub which
  files are current, downloads the ones that changed, and keeps a file only if
  its fingerprint (SHA-256) matches the list.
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
