# The Gonka Network Onboarding Tool (GNOT)

An app for Windows and macOS ([gonkanetworkonboardingtool.com](https://gonkanetworkonboardingtool.com)) that takes a GPU server to a registered Gonka node in about an hour or two, and lets you ask Gonka's models. Setting up and following a node never asks for your money or holds any.

GNOT is an independent tool. It is not made by Gonka's developers and does not speak for them. Gonka's own code and guide are at [gonka.ai](https://gonka.ai).

- **Use Gonka** asks Gonka's models from the app: ask, write, or have something built in a folder you choose. The Gonka network answers. There is no sign-up: a code made on your own computer is the account, and the GNK for the answers is under it.
- **Gonka Host Setup** takes a GPU server from bare metal to a registered Gonka node, step by step: it checks the server, fixes what's missing, creates your wallet on your own computer, and sets up and registers the node.
- **Gonka Host Monitor/Vote/Optimize** follows any node from public network data, shows every host and what the network is voting on, and for your own node votes with it and shuts it down safely. Inside it, the **Checkup & Optimizer** shows what all hosts were paid and what they missed, and, for a node you run, what it missed, why, and what to do about it.

## Source code

The full source code of the app is public for review at [gonkanetworkonboardinghub/gonka-network-onboarding-tool](https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool), including the build and test workflow that produces these releases. Everything the app does on your server is described step by step in [What GNOT does on your server](https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/blob/main/docs/what-gnot-does-on-your-server.md).

## Checking a build came from that source

Every file in these releases is built by GitHub's own runners from that public source, and GitHub signs each one with the repository, workflow and commit it came from. You don't have to take our word for any of it: with the [GitHub CLI](https://cli.github.com) installed, run

```bash
gh attestation verify Gonka-Network-Onboarding-Tool.exe --repo gonkanetworkonboardinghub/gonka-network-onboarding-tool
```

on any file you downloaded, putting in the name of the file you have (on a Mac that's the `.zip`). It prints the commit the file was built from, and fails if the file was changed by anyone, anywhere, after the build. The same check runs before anything is published here, so an installer built on somebody's laptop cannot end up in a release.

Two other things anyone can check: [`manifest.json`](manifest.json) publishes the SHA-256 of every build, and each release's files are built and tested by [the workflow in the open](https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/actions).

## Install

**Windows:** press the Windows key, type **PowerShell**, press Enter, then paste this and press Enter:

```powershell
irm https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-host-setup/main/install.ps1 | iex
```

**Mac:** press Cmd + Space, type **Terminal**, press Enter, then paste this and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-host-setup/main/install.sh | bash
```

The app installs and opens by itself in about a minute. After that it keeps itself up to date.

### What the command does

[`install.ps1`](install.ps1) (Windows) and [`install.sh`](install.sh) (Mac) do the same four things:

1. Read [`manifest.json`](manifest.json) to find the newest version.
2. Download that build from this repository's [Releases](../../releases/latest).
3. Check the file's SHA-256 against the value published in the manifest.
4. Install it. The builds carry no paid developer certificate, so once the SHA-256 matches, the script takes the operating system's "downloaded from the internet" mark off the file it just verified. Without that, macOS would refuse to open the app.

On Windows the app installs for your user only, so no admin rights are needed. On a Mac it goes into Applications. Nothing else is downloaded, changed or collected.

Found a security problem? [SECURITY.md](https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/blob/main/SECURITY.md) in the source repository says how to report it privately.

Prefer a regular download on Windows? Grab the installer from [Releases](../../releases/latest). Windows shows a "protected your PC" notice for downloaded installers it hasn't seen many times before; click **More info → Run anyway**.

## Gonka Host Skill, by GNOT: for your own AI

This folder helps you become a host on the Gonka network. With it, your own AI helps you set up a Gonka node on GPUs you own, or on a GPU server you rent, and then look after it. It is not another way to use Gonka.

A folder you hand to your own AI: Claude Code, Codex or a similar AI that can run commands on your computer. It holds what the AI needs to know about Gonka, and a small program that keeps the folder up to date, makes the Checkup & Optimizer for a node you run, and does the private parts on your computer: your wallet's recovery words and passphrase are typed by you, and never reach the AI. You do not need the app for it. It cannot work in a website chat.

1. Download [Gonka-Host-Skill.zip](../../releases/latest/download/Gonka-Host-Skill.zip) and unzip it. It is the same for Windows, Mac and Linux, and needs Node.js 18 or newer.
2. Open the folder "Gonka Host Skill" in your AI tool, as the folder it works in.
3. Say what you want. For example: "Read AGENTS.md. I want to set up a Gonka node."

The folder's code is public in the same source repository, under [`folder`](https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/tree/main/folder), and GitHub builds and signs the zip like the app's files: `gh attestation verify Gonka-Host-Skill.zip --repo gonkanetworkonboardinghub/gonka-network-onboarding-tool`. `SAFETY.md` inside the folder says what it does and does not do, and how to check each point.

The folder can also be read file by file, or taken with git, on the branch [`skill`](https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/tree/skill) of the source repository, one commit for each release. A copy of the folder brings itself up to date from there (`node program/gnot.js update`, and its every-day run), so the zip is downloaded once. It takes a file only when its fingerprint matches the list GNOT publishes, and it keeps the files as they were.
