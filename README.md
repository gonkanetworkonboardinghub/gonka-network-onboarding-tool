# The Gonka Network Onboarding Tool (GNOT)

**From a GPU server to a registered Gonka node in about an hour or two.**

GNOT is a Windows and Mac app, with its website at
[gonkanetworkonboardingtool.com](https://gonkanetworkonboardingtool.com).
It checks your server against everything Gonka needs, fixes what's missing,
creates your wallet on your own computer, sets up and registers the node, and
then follows it: how it's doing, what it earns, voting, and a safe shutdown.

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

- **Gonka Host Setup** takes a GPU server to a registered Gonka node, step by
  step: connect over SSH, health check and fixes, wallet, network and SSL,
  model and GPU configuration, model weights, launch and registration,
  collateral, and verification.
- **Gonka Host Monitor/Vote** follows any node from public network data, shows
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
| ![Gonka Host Monitor/Vote: my nodes, the network, and votes](docs/images/monitor-vote.webp) | |
| **Monitor/Vote.** Your nodes, every host on the network, and what the network is voting on. | |

*Pictures from the app with a made-up example server and wallet.*

## The Gonka Host Skill, by GNOT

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
  The setup's commands appear in the Activity log; Monitor/Vote runs only the
  ones you type and the shutdown steps in `src/services/mynode.js`. The app
  never saves your server password or your passphrase on your computer, and
  your wallet's passphrase never goes to your server. Step
  by step: [docs/what-gnot-does-on-your-server.md](docs/what-gnot-does-on-your-server.md).
- **No accounts, and nothing about you is collected.** The app talks to Gonka network nodes,
  GitHub (the update manifest, releases, Gonka's official repository for
  supported configurations, and this repository's `data` branch for the
  network's figures), GitHub Container Registry (to check node images),
  two public GNK price sources for "Mine it or buy it?" (CoinGecko and
  CoinPaprika), your own server — and GNOT's
  website, at most once an hour while it is open, to
  say it was opened: a random number made for that computer, nothing else
  (`src/services/usage.js`).
  That is how the website counts the computers that use the app; the app says
  so on its first screen.
- **One public note on the chain.** The transactions your wallet signs in the
  app (the permission grant, and the registration or collateral deposit when
  the app sends them) carry the memo `Set up with GNOT v<version>`
  (`GNOT_MEMO` in `src/services/keys.js`). It says nothing about you. It exists
  so anyone can count the nodes GNOT has helped bring into the network, straight
  from the chain: `scripts/onboarded-snapshot.js` finds those transactions and
  publishes the count per epoch, with every transaction hash as proof. A vote
  cast from Monitor/Vote carries `Voted with GNOT v<version>` instead, and is
  not counted.
- **Updates and installs are verified.** The app and both install scripts
  check each download's SHA-256 against `manifest.json` before running it.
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
  is behind on patches (`scripts/check-electron.js`), or if any package the app
  ships has a known serious hole. `scripts/release.js` runs the Electron check
  too, so a release can't quietly go out on an unsupported version.

## Build and run it yourself

Requires Node.js 20 or newer.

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
src/executor/            Local and SSH command runners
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
