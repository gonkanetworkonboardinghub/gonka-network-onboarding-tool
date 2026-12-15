# Gonka Host Skill, by GNOT

This branch holds the Gonka Host Skill exactly as it is zipped for each release
of GNOT: a folder you hand to your own AI (Claude Code, Codex, or any assistant
that can run commands) to set up and look after a node on the Gonka network.

- Start with `START-HERE.md`.
- `SAFETY.md` says what the folder does and does not do with your wallet, your
  server and your data, and where to look in the code for each point.
- One commit here is one release, so two versions can be compared file by file.
- A copy of the folder brings itself up to date from here
  (`node program/gnot.js update`). It takes a file only when its fingerprint
  matches the list GNOT publishes, and it keeps the files as they were in
  `my-node/previous`.

To get the folder with git instead of the zip:

    git clone --branch skill --single-branch https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool "Gonka Host Skill"

The folder is put together by GNOT's build from the code on the `main` branch
of this repository (`folder/`, `src/` and `scripts/build-folder.js`). This file
and `.gitattributes` are the only two files here that are not in the zip.

GNOT's website: https://gonkanetworkonboardingtool.com
