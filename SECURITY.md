# Reporting a security problem

If you found a way GNOT could harm the people who use it (their wallet, their
server, their computer, or what is known about them), please tell us privately
first, so it can be fixed before it is public.

## How to report

On this repository, open **Security**, then **Report a vulnerability**. That
form goes only to the maintainers; nothing in it is public.

What helps most:

- which part it is about (the app, the Gonka Host Skill, an install script, a
  release file, the website) and which version
- what you did, what happened, and what should have happened
- if you can, the smallest set of steps that shows it

Please do not try it on other people's nodes, wallets or servers, and do not
put the details in a public issue, a chat or a post until a fix is out.

We read every report and answer as soon as we can. There is no paid reward
programme.

## What counts

- anything that could expose or misuse a wallet key, recovery words or a
  passphrase
- anything that could make the app or the folder run a command, install a
  file or contact an address that its public code does not show
- anything that could let somebody else stand in for a person's server, for
  GNOT's releases or for GNOT's published settings
- anything the app, the folder or the website sends or records that the
  README, `SAFETY.md` or the website does not say

Gonka itself (the chain and the node software) is not GNOT's. A problem there
goes to Gonka: see [gonka.ai](https://gonka.ai).

## How a fix reaches people

Every update of the app is required, so a fix reaches each copy the next time
it is opened. The folder gets it with `node program/gnot.js update`. A setting
that has to change the same day (an address, a fee) goes out through
`manifest.json`, within the limits described in the README.

## What is already checked, and where

The README's section "Verifying what the app does" lists the guards and the
files they are in. `node scripts/check-safety.js` tries them. The workflow
`.github/workflows/security.yml` checks every week that nothing the app ships
has a known serious hole.
