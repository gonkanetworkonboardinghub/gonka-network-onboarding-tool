# The Gonka Network Onboarding Tool (GNOT)

**From a GPU server to a registered Gonka node in about an hour or two.**

GNOT is a Windows and Mac app, with its website at
[gonkanetworkonboardingtool.com](https://gonkanetworkonboardingtool.com).
It checks your server against everything Gonka needs, fixes what's missing,
creates your wallet on your own computer, sets up and registers the node, and
then follows it: how it's doing, what it earns, voting, and a safe shutdown.

GNOT is an independent tool. It is not made by Gonka's developers and does not
speak for them. Gonka's own code and guide are at [gonka.ai](https://gonka.ai).

![Gonka Host Setup: choose a model and the GPUs your server has](docs/images/host-setup.webp)

> **Source available for review.** This code is public so anyone can read it
> and verify what the app does. It is not open source: all rights are
> reserved. See [LICENSE](LICENSE).

## Get the app

Install it from the [Download page](https://gonkanetworkonboardingtool.com/download).
Official builds, their checksums and the install scripts live in
[gonkanetworkonboardinghub/gonka-host-setup](https://github.com/gonkanetworkonboardinghub/gonka-host-setup).

## What's inside

GNOT opens on a home screen of tools:

- **Use Gonka** asks Gonka's models from the app: ask, write, or have
  something built in a folder you choose. The Gonka network answers. There is
  no sign-up: a code made on your own computer is the account, and the GNK for
  the answers is under it. The same code brings the same balance and chats on
  GNOT's website. Add a file to a question with the plus button or by
  dropping it in: text, PDF, Word, Excel and PowerPoint files are read on your
  computer and their text goes with the question (pictures cannot be read
  yet). When an answer needs something current it can search the internet and
  read a page by its address; a line under the answer's name, "From the
  internet", shows what was searched and which pages were read. A page or game it built can be tried right beside the chat: it runs in
  a closed box, cut off from the app and your files. The only places it can
  reach on the internet are three public code-library hosts, to load a
  well-known library such as the one a 3D game is built on
  (`src/services/builtpage.js`).
- **Gonka Host Setup** takes a GPU server to a registered Gonka node, step by
  step: connect over SSH, health check and fixes, wallet, network and SSL,
  model and GPU configuration, model weights, launch and registration,
  collateral, and verification.
- **Gonka Host Monitor/Vote/Optimize** follows any node from public network data, shows
  what the network is voting on and where its shared money went, and for your
  own node (one whose wallet is on this computer) votes with it, opens a
  command line on its server, and shuts it down the way Gonka's guide says to.
  Inside it, the **Checkup & Optimizer** shows what all hosts were paid and
  what they missed, and, for a node you run, what it missed, why, and what to
  do about it, with warnings before a Proof of Compute.

| | |
| --- | --- |
| ![The health check: what passed and what to fix, each with a Fix button](docs/images/health-check.webp) | ![Setup is done: the node is registered and the app watches it until it is ready](docs/images/setup-done.webp) |
| **Health check.** Every requirement checked; anything missing gets a Fix button that shows its exact commands first. | **Setup is done.** The node is registered, and the app follows it until it is fully ready. |
| ![Gonka Host Monitor/Vote/Optimize: my nodes, the network, and votes](docs/images/monitor-vote.webp) | |
| **Monitor/Vote/Optimize.** Your nodes, every host on the network, and what the network is voting on. | |

*Pictures from the app with a made-up example server and wallet.*

## The Gonka Host Skill, by GNOT

This folder helps you become a host on the Gonka network: with it, your own AI
helps you set up a Gonka node on GPUs you own, or on a GPU server you rent, and
then look after it. It is not another way to use Gonka (that is Use Gonka,
above).

The same engine, for a person's own AI: a folder to hand to Claude Code, Codex
or a similar AI that can run commands on your computer. It holds what the AI
needs to know about Gonka (`folder/docs`) and a small command-line program
(`folder/program`) that reads the live network, does the steps of a setup,
makes the Checkup & Optimizer for a node you run, and keeps the private parts
on the person's computer: the steps that touch the wallet refuse to run when an
AI runs them. It does not need the app.

Get it as
[Gonka-Host-Skill.zip](https://github.com/gonkanetworkonboardinghub/gonka-host-setup/releases/latest/download/Gonka-Host-Skill.zip)
(Windows, Mac and Linux; it needs Node.js 18 or newer). `scripts/build-folder.js`
puts the folder together, and the `skill` job of the build workflow builds,
checks and signs the zip, like the app's own files. `SAFETY.md` in the folder
says what it does and does not do, and where to check each point.

The same build puts the folder, file by file, on the branch
[`skill`](https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/tree/skill)
of this repository, one commit for each release. It can be read and compared
there, or taken with git:
`git clone --branch skill --single-branch https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool "Gonka Host Skill"`.
A copy of the folder brings itself up to date from that branch
(`node program/gnot.js update`, and its every-day run): it takes a file only
when its fingerprint matches the list in `manifest.json`, and it keeps the
files as they were.

## Verifying what the app does

Good places to start reading:

| What | Where |
| --- | --- |
| Everything it does on your server, in plain words | [docs/what-gnot-does-on-your-server.md](docs/what-gnot-does-on-your-server.md) |
| Your wallet | `src/services/wallet.js`, `src/services/keys.js` |
| Commands run on your server | `src/services/scan.js`, `src/services/fixes.js`, `src/services/deploy.js`, `src/services/mynode.js` |
| Network facts and endpoints | `src/knowledge.js`, `src/services/netdata.js` |
| Updates | `src/update.js`, `src/updater.js` |
| Install commands | `scripts/install.ps1`, `scripts/install.sh` |

The short version:

- **The wallet is created and used only on your own computer**, never on your
  server. Keys are kept in the same encrypted file-keyring format as Gonka's
  official `inferenced` tool, protected by your passphrase. The 24-word
  recovery phrase is shown once and never written to disk. Transactions are
  signed locally and sent to Gonka network nodes.
- **Everything the app runs on your server** goes over your SSH connection.
  The setup's commands appear in the Activity log; Monitor/Vote/Optimize runs only the
  ones you type and the shutdown steps in `src/services/mynode.js`. The app
  never saves your server password or your passphrase on your computer, and
  your wallet's passphrase never goes to your server. Step
  by step: [docs/what-gnot-does-on-your-server.md](docs/what-gnot-does-on-your-server.md).
- **No sign-up, no name, no email, and nothing about you is collected.** From your computer the
  app talks to:
  - Gonka network nodes: Gonka's own public nodes, for the chain's data and to
    send what you sign, and the public address of a node you follow, to see
    whether it answers;
  - GitHub: the update manifest and the releases, Gonka's official repository
    (supported configurations), this project's `data` branch (the network's
    figures), and GitHub Container Registry (which node images exist);
  - two public GNK price sources for "Mine it or buy it?" (SafeTrade and
    CoinGecko), and one GPU provider's public price list for the rental
    estimate (Spheron);
  - your own server, over SSH;
  - only if you switch on warnings to your phone: Telegram, Discord or Slack,
    with the bot or the channel link you made yourself
    (`src/services/phone.js`);
  - GNOT's website, to be counted: at most once an hour while the app is open,
    and at most once a day when you open the Checkup & Optimizer. Each note is
    a random number made for that computer and which of the two it is, nothing
    else (`src/services/usage.js`). That is how the website counts the
    computers that use the app; the app says so on its first screen.
  - GNOT's website again, only when you use Use Gonka: what you ask, and what
    is needed to answer it, goes to GNOT's Use Gonka service, which passes it
    to the Gonka network and brings the answer back. The service and the Gonka
    hosts that work on an answer can read the question and the answer, so keep
    passwords, keys and other secrets out of your questions. Your code never
    leaves your computer: the service gets a login key made from it, a one-way
    fingerprint. Chats saved "with my code" are locked on your computer with a
    second key made from the code before they are sent, so the service keeps
    pieces it cannot open; chats saved "on this device" are not sent
    (`src/services/use.js`). A file you add to a question is opened and read
    on your computer (`renderer/filetext.js`); the text found in it goes with
    the question, the same way and to the same places, so the same care
    applies. The file itself is not sent. When an answer uses the internet,
    the words to search for, or the address of the page to read, go to the
    same service. The service passes the search words to a search service and
    fetches the page itself; the app on your computer does not open the page,
    so the search service and the page's site see GNOT's service and not you.
    A page is read only by an address that stands in the chat: one you wrote,
    one a search found, or a link on a page that was read there. An address a
    model put together by itself is not opened. Of all this the service keeps
    only how many searches and pages a code used in a day, not what was
    searched or read.
  - three public code-library hosts (cdnjs.cloudflare.com, cdn.jsdelivr.net
    and unpkg.com), only while you look at a page Gonka built for you in the
    app, and only if that page is built on a library from there, as a 3D
    game is. It is the request your browser makes when you open the same
    page in it. The page can load scripts, styles and typefaces from those
    three, and it can reach nothing else (`src/services/builtpage.js`).

  That is the whole list. To see it for yourself, search `main.js` and `src`
  for `https://`.
- **One public note on the chain.** The transactions your wallet signs in the
  app (the permission grant, and the registration or collateral deposit when
  the app sends them) carry the memo `Set up with GNOT v<version>`
  (`GNOT_MEMO` in `src/services/keys.js`; from the Gonka Host Skill the
  version is followed by the word `folder`). It says nothing about you, and
  the app says so on its first screen. It exists
  so anyone can count the nodes GNOT has helped bring into the network, straight
  from the chain: `scripts/onboarded-snapshot.js` finds those transactions and
  publishes the count per epoch, with every transaction hash as proof. A vote
  cast from Monitor/Vote/Optimize carries `Voted with GNOT v<version>` instead, and is
  not counted; the app says so before the vote is sent.
- **Updates and installs are verified.** The app and both install scripts
  check each download's SHA-256 against `manifest.json` before running it, and
  the app downloads an update only over HTTPS, from this project's own releases.
- **Every update is required.** When a new version is out, the app stops until
  it is installed: Gonka changes often, and an out-of-date setup can cost a
  host an epoch. It also means that with each update you trust this project
  again. What makes that trust checkable: each version is a tag in this
  repository, its build log is public, the file's SHA-256 is in
  `manifest.json`, and GitHub's signed record (below) ties the file to the
  commit it was built from.
- **The builds carry no paid developer certificate.** Windows and macOS know a
  publisher by a certificate bought under a legal name, and this project has
  none. So Windows may show its "protected your PC" notice for the installer,
  and macOS would refuse to open the app. The install commands deal with that
  in the open: only after the SHA-256 matches, `install.ps1` takes the
  "downloaded from the internet" mark off the installer, and `install.sh`
  takes macOS's quarantine mark off the copied app. What stands in for the
  certificate is the SHA-256 in `manifest.json` and GitHub's signed build
  record, which anyone can check.
- **The published settings cannot change what the app does.** `manifest.json`
  lets a Gonka fact that changed (an address, a fee, which version is current)
  reach every copy the same hour. Every value in it is checked before it is
  used (`acceptRemote` in `src/knowledge.js`), and what is not on that list
  cannot be set at all. It cannot name another repository to put on a server,
  add a permission that moves coins, raise the fee allowance above 100 GNK, or
  point a download, a link or the counting note anywhere but Gonka's and this
  project's own addresses.
- **Each server is remembered.** The first time the app connects to a server,
  it writes down the fingerprint of the server's own key (`known-servers.json`
  in the app's data folder; an address, a fingerprint and a date). If a server
  at that address later shows another key, the app sends it nothing, not even
  the password, and asks you first: that is expected after you installed the
  server again, and a warning sign otherwise (`src/executor/index.js`).
- **The app's window shows only the app.** The page runs sandboxed, loads
  nothing from the internet and cannot be taken to another page. A link opens
  in your own browser, and only when it is a web or mail address
  (`main.js`, `src/outside.js`, `renderer/index.html`).
- **These guards are tested.** `node scripts/check-safety.js` tries each of
  them: a hostile manifest, a server that changes identity, links that are not
  web addresses, a download over an unencrypted address.
- **Every published build is signed by GitHub as coming from this source.**
  The builds are made by this repository's own workflow
  (`.github/workflows/build.yml`), and GitHub attaches a signed record of the
  repository, workflow and commit each file came from. Anyone can check a file
  they downloaded, without trusting us:

  ```bash
  gh attestation verify Gonka-Network-Onboarding-Tool.exe --repo gonkanetworkonboardinghub/gonka-network-onboarding-tool
  ```

  `scripts/publish.js` runs the same check before it publishes anything, so a
  build made on somebody's laptop cannot reach a release.
- **Known holes are checked every week.** `.github/workflows/security.yml`
  fails if the Electron version the app ships stopped getting security fixes or
  is behind on patches (`scripts/check-electron.js`), if any package the app
  ships has a known hole of any size, or if any tool it is built with has a
  known serious one (`npm audit`). `package.json` keeps the build tool's own
  packages on their current versions (`overrides`). `scripts/release.js` runs
  the Electron check too, so a release can't quietly go out on an unsupported
  version.
- **Found a hole?** [SECURITY.md](SECURITY.md) says how to report it privately.

## Build and run it yourself

Requires Node.js 22.12 or newer. The builds on GitHub use Node.js 24.

```bash
npm ci
npm start                   # run the app from source
npx electron-builder --win  # Windows installer into dist/ (use --mac on a Mac)
```

Builds you make yourself won't be byte-identical to the official ones
(installers contain timestamps), but running from source lets you see exactly
what the code does.

## How releases are made

- `scripts/release.js` sets the version and pushes a version tag. The tag
  triggers `.github/workflows/build.yml` in this repository, which builds both
  platforms on GitHub's machines and tests them: the wallet against the
  official tool, the install scripts, the in-app updater, and updating from an
  older version. Its logs are public in the Actions tab. GitHub signs each
  file it built, and release.js downloads those exact files — so what people
  install is what the public workflow made, not a copy from a laptop. The same
  run builds the Gonka Host Skill's zip, and it ships with every release.
- `scripts/publish.js` checks every build's GitHub signature and SHA-256,
  uploads them to the releases repository, and updates `manifest.json` last, so
  a release only goes live once every file is in place and verified.

## Project layout

```
main.js, preload.js      Electron main process and the bridge to the UI
renderer/                The interface (home screen, Gonka Host Setup, 11 languages)
src/knowledge.js         Gonka network facts, overridable from manifest.json
src/executor/            Local and SSH command runners, and each server's remembered identity
src/outside.js           Which links may leave the app
src/services/            Health check, fixes, deployment, wallet, network data
src/update.js            Is this copy up to date?
src/updater.js           Download, verify and install an update
folder/                  The Gonka Host Skill: its documents and its small program
scripts/                 Release, publish and install scripts
.github/workflows/       Build and test (build.yml), app screenshots
website/README.md        README of the public releases repository
```

## License

Copyright (c) 2026 The Gonka Network Onboarding Tool (GNOT). All rights reserved.
See [LICENSE](LICENSE).

One part is not GNOT's own: the PDF reader in `renderer/vendor/pdfjs` is Mozilla's
PDF.js, unchanged, under the Apache-2.0 licence kept in that folder
([renderer/vendor/pdfjs/ABOUT.md](renderer/vendor/pdfjs/ABOUT.md)).
