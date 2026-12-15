# Gonka Host Skill

by GNOT

Your AI can run a server. What it does not have is Gonka. Left alone, it looks
everything up from nothing, from pages that are often out of date, and it makes
the mistakes that real setups already made.

This folder is its starting point: what is true about Gonka today, the
mistakes already known, live figures read from the network, and a few tools.
Hand it to an AI that can run commands on your computer (Claude Code, Codex and
the like). With it, your AI can set up a Gonka node with you, look after it,
and tell you every day how the node is doing and how to earn more with the
machines you already have.

You and your AI stay in charge. Use all of it, or only the parts you want: the
knowledge alone, the daily Checkup & Optimizer alone, or the whole setup.

It cannot work in a website chat. The AI has to be able to run commands in this
folder.

## What is in the folder

| | |
| --- | --- |
| `GONKA.md` | What the AI needs to know about Gonka and about setting a node up, including what was learned from real setups. The program warns when Gonka has changed since this copy was written, and fetches a newer one. |
| `AGENTS.md`, `CLAUDE.md` | The rules the AI follows here. Most AI tools read one of them by themselves. |
| `SAFETY.md` | What this folder does and does not do with your wallet, your server and your data, and how to check each point yourself. |
| `program/` | A small command-line program the AI runs. It reads the live network, checks a server against what Gonka needs, does the steps of a setup, and works the Checkup & Optimizer out. Its code is public on GitHub. A few of its steps are yours. |
| `my-node/` | Made on first use. What this copy keeps about your setup, and your daily Checkup & Optimizer reports. It stays on your computer. |

## Why there is a program in it, and not only instructions

1. **Your wallet stays yours.** The wallet, its 24 recovery words and its
   passphrase are made and used on your computer, typed by you into a terminal
   window of your own. The steps that touch them refuse to run when an AI runs
   them, so the AI never sees them. Without the program, the AI would have to
   handle them itself.
2. **It keeps up with Gonka.** Gonka changes often, and an instruction file
   from last month can cost you an epoch. The program checks for a newer copy
   of the instructions and of itself, and it warns when Gonka has changed
   since this copy was checked.
3. **The Checkup & Optimizer.** Every day it works out what your node was
   paid, what it missed and to what, and what to do about it, biggest first,
   as a page you open in your browser.
4. **Reminders.** An AI only speaks while its chat is open. The program can
   look at your node every 15 minutes by itself and put a notice on your
   desktop when something needs you.

## How to start

1. You need Node.js 18 or newer on this computer. `node -v` in a terminal
   shows it; the AI can help you install it.
2. Open this folder in your AI tool.
3. Say what you want. For example:
   - "Read AGENTS.md. I want to set up a Gonka node. Walk me through it."
   - "Read AGENTS.md. Run the Checkup & Optimizer on the node gonka1… and explain it."

## What it costs, before you start

Ask the AI for the facts first. It shows what each kind of server mines in a
day and what renting it costs today. Mining on a rented server can cost more
than the GNK it mines is worth; the numbers say which it is today. You decide.

## What the AI does, and what you do

The AI does the long part: it connects to your server, checks it against
everything Gonka needs, fixes what is missing (it asks you first), writes the
configuration, downloads the model, starts the node and watches it come up.
After each step of a setup it tells you which step that was, and of how many.

**The choices stay yours.** Which model the node runs, which hosts get its say
for the models it does not run, how much GNK you send and set aside, whether
to go ahead now or wait, when to stop: the AI shows you the options with their
figures, says which it would take and why, and waits for your answer. If it
ever decides one of these for you, tell it so.

You do these things, when the AI asks:

| You | When |
| --- | --- |
| Make the wallet: `node program/gnot.js wallet new` | First, before any server is rented. Its 24 recovery words are shown once, to you. Write them on paper. |
| Send GNK to the new wallet | Right after. A little to register, and a small fee at every Proof of Compute, about once a day. The AI shows you what an epoch costs and how long an amount lasts; how much to send is your choice. If you have no GNK yet, someone who holds GNK can send it to your address. |
| Rent the server | Only then. A dedicated server, never spot. Two to three hours before a Proof of Compute is what is recommended; the AI tells you how much time there is. With less than two hours there is not much time, and going ahead is still your choice. The AI gives you the SSH key line to paste into the provider's form. |
| Sign: `node program/gnot.js node sign` | When the AI asks, partway through the setup. Your node is registered and given its permissions, signed with your wallet. It says what it gives before it asks for your passphrase, and shows your choice of hosts once more. |
| Collateral: `node program/gnot.js node collateral` | After the launch. You set GNK aside; the amount is yours to choose, and you can leave it for later. To take it back one day: `node program/gnot.js node collateral back`. |

Each of your steps ends with a line that says DONE. Then go back to the AI and
tell it: done. If a step asks you something you do not understand, stop
(Ctrl+C changes nothing) and ask the AI what the question means.

Later on, two more things are yours, because they are signed with your wallet:
voting on the network's proposals (`node program/gnot.js vote <number> yes`,
or no, abstain, veto; the AI shows you the proposals and what they say), and
changing who your node hands its say to for the models it does not run
(`node program/gnot.js node choices set`).

Three rarer things are yours as well, because each takes a secret the AI must
not see: logging in to a server that only gave you a password
(`node program/gnot.js server password <user>@<address>`, once), putting the node
on your own domain with https (`node program/gnot.js setup net https`), and
wiping the wallets kept on this computer if you have lost the passphrase
(`node program/gnot.js wallet reset`: only with your recovery words on paper).

When you want to shut the node down, tell the AI. It follows Gonka's own steps
for leaving (`node program/gnot.js stop` shows them) and tells you what you
would give up by switching off early. If you rent the server, you end it at
the provider yourself afterwards.

Run your commands in a terminal window of your own (PowerShell, Command Prompt
or Terminal), opened in this folder, not inside the AI tool. They are the same
on Windows, Mac and Linux. Never type your recovery words or your passphrase
into the chat.

## Every day

**Your Checkup & Optimizer is a page.** Ask the AI to show you your
Checkup & Optimizer: it opens `my-node/reports/checkup.html` in your browser.
It looks like the one in the GNOT app: what your node was paid, what it missed
and to what, and what to do about it, biggest first. The page is made on your
computer and sent nowhere.

**One page to hand on.** When somebody else has to see how the node is doing
(a partner, whoever pays for the machines), ask the AI for the node's report.
It is the same Checkup & Optimizer on one page,
`my-node/reports/report.html`, made to be printed or saved as a PDF.

**Reminders reach you three ways.** When something needs you (a host you
handed your node's say to has left, the wallet is running low, a machine
stopped, the epoch's pay is at stake):

1. **A notice on your desktop.** Ask the AI to switch it on (`node
   program/gnot.js schedule`). Your computer then looks at the node every 15
   minutes by itself, with the chat closed. It only looks while the computer
   is on.
2. **At the top of the Checkup & Optimizer page**, made again every day.
3. **From your AI, first thing in every session.**

A reminder says what happened, what it costs and what to do. It never does
anything for you: whatever is signed with your wallet stays your own step,
and the reminder gives you the exact command.

Ask the AI for anything else you want to see: your node's page, every host on
the network, the open votes, what the wallet holds. If you run several nodes,
give it each address and a name: it follows them all.

## What the program reads and what it sends

It reads public data only: the Gonka chain, the data files GNOT publishes, and
providers' public price lists.

It sends two short notes, so GNOT can count how many computers use it: one
when it runs (at most once an hour), one when it works a Checkup & Optimizer
out (at most once a day). Each holds a random number made on this computer
and the word "folder". Nothing about you, your computer or your node: never
an address, a key, a server, a name, anything you type, or anything the
Checkup & Optimizer found. `node program/gnot.js count` shows both notes
exactly.

The program signs your node's registration with the public note the GNOT app
uses ("Set up with GNOT"), followed by this folder's version number and the
word "folder". A vote carries "Voted with GNOT" in the same way. Anyone can see
both on the chain; they say nothing about you.

## If you also use the GNOT app

You do not need the app for anything in this folder. If you have it: the app and
this folder share one wallet store on your computer, and a node set up here
shows in the app's Monitor/Vote/Optimize too. That also means `wallet reset` in this
folder deletes the wallets the app keeps on this computer. GNOT's website:
https://gonkanetworkonboardingtool.com
