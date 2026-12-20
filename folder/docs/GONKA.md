# Gonka, and how to set a node up

This file is what GNOT knows about running a node on the Gonka network,
written for an AI that helps a person do it. `gnot update` looks for a newer
copy; run that once a day, because Gonka changes often.

In this file `gnot <command>` is short for `node program/gnot.js <command>`,
run from inside the folder (see `AGENTS.md`).

Figures that move (what a setup mines, what renting costs, what the wallet
needs, when the next Proof of Compute is, which Gonka version the network
runs) are not written here. Ask the program: `gnot facts`, `gnot status`.

---

## 1. Gonka in short

Gonka is a network of GPU servers that serves AI models. The people who run
those servers are **hosts**; a host's server on the network is its **node**.
The network mints GNK every epoch and shares it among the hosts by the work
their machines proved. Hosts also vote on what the network decides, by the
same weight.

A host can own its GPUs or rent a server.

## 2. The words

| Word | What it means |
| --- | --- |
| **Epoch** | The network's day: a little under 24 hours, so each one starts at a different time on the clock. |
| **Proof of Compute** | A few minutes at the start of each epoch in which every machine proves what its GPUs can do. A node can only join at one. |
| **Weight** | What a host's machines proved, in the network's units. A host's share of an epoch's GNK is its weight over all hosts' weight. |
| **Re-check** | A few times an epoch, at a moment nobody knows ahead, the network makes the machines prove their work again. An epoch is paid on its worst re-check. |
| **Network node** | The part of a node that follows the chain and answers the network (Gonka's chain node and API). It needs CPU, memory and disk, no GPU. |
| **ML node** | The part that runs the model on the GPUs. A big host has many. |
| **Model** | The network pays for a small set of approved AI models. A machine proves work on the model it is set up for. |
| **Wallet** | The host's account: an address that starts with `gonka1`, protected by 24 recovery words and a passphrase. It stays on the person's computer. |
| **The node's working key** | A second key that lives on the server and signs the node's everyday work. The wallet gives it permission; it cannot move the wallet's GNK. It has recovery words of its own. |
| **Collateral** | GNK a host sets aside. Without it only a fifth of the node's weight counts. Unused collateral can be taken back later. The network can take part of it for invalid work or too much downtime. How much it comes to today: `gnot facts`. |

## 3. How a host is paid, and the three ways it misses GNK

    paid = minted for the epoch
           x (the host's confirmed weight / all hosts' weight)
           x (1 - fees for models it does not run)
           + fees it receives from other hosts

Everything a host misses falls into exactly three parts:

1. **A whole epoch paid nothing.** Two lines cost a whole epoch:
   - a re-check found under about half of its weight;
   - it missed over about 10% of the requests the network sent it (it *can*
     be paid nothing; some hosts a little over the line still were paid).
2. **A failed re-check cut its pay.** An epoch is paid on its worst re-check,
   so one machine that was stopped, restarting or busy during those three
   minutes lowers the pay of the whole epoch.
3. **Fees for models it does not run.** For each approved model a host does
   not run, it gives up part of its reward: 5% if it hands its say on that
   model to a host that runs it, 10% if it refuses, 15% if it makes no choice.
   A host that runs every model gives up nothing.

A node set up here runs one model. So from its first epoch it gives up 5% of
its reward for each other model the network counts, as long as it has handed
its say on that model to a host that runs it. Which host is the person's
choice, and they sign it:

- `gnot node choices` shows every host that runs each model, with its record:
  its share of the network, how long it has run the model, how many requests
  it missed, how many hosts already lean on it. Show the person, say which you
  would take and why, and wait for their answer.
- `gnot node choices pick <model> <host | refuse>` keeps what they chose until
  they sign. Where they choose nothing, GNOT's suggestion is what they sign: a
  steady, mid-sized host that few lean on.
- **A choice only counts while that host runs the model and is in the epoch.**
  If it leaves or drops the model, the network counts no choice: 15% instead
  of 5%, in every epoch, until the choice is made again. Nothing changes it
  by itself, because changing it is signed with the wallet. `gnot watch`
  notices it and names a host to change to; the person changes it with `gnot
  node choices set`.

Both lines in part 1 can be seen coming while the epoch still runs:
`gnot watch` shows them.

A node also pays a small fee for every Proof of Compute, out of the wallet,
through an allowance the wallet gives the node's working key. A wallet with no
GNK left keeps the node registered but out of the epoch.

Mining is not paid out at once. Each epoch's reward is released in slices, one
per epoch, so it arrives over many epochs. `gnot facts` says how many slices
and about how many days that is today. Tell the person before they rent: a
node that runs for one epoch has earned that epoch's GNK, and receives it bit
by bit over that time.

## 4. What a server needs

`gnot facts` prints today's list with the setups GNOT can set up. In short:

- GPUs of a supported setup (for example 4 x H100 or 2 x H200 for one model).
  A whole 8-GPU server runs a setup several times at once. Other GPUs earn on
  the network too, but GNOT has no setup for them: do not rent them for this.
- **A dedicated server.** Never spot, interruptible or preemptible: a server
  taken back partway through an epoch is paid nothing for that epoch.
- Memory of at least 1.5 times the GPUs' memory.
- 1,000 GB of disk or more, 16 or more CPU cores.
- Linux with an NVIDIA driver for CUDA 13 (or 12.9). Pick a system image with
  CUDA 13 when the provider offers one.
- Login over SSH as root, or as a user who may use `sudo` without a password
  (some providers give the user `ubuntu`), with a key that has no passphrase
  (`gnot server key` makes one). Use the login line the provider shows. A
  provider that gives a password and no place for a key: the person runs
  `gnot server password <user>@<address>` once, in a terminal of their own.
  It logs in with the password that one time and puts the key on the server;
  after that you connect with `gnot server use` as usual.
- Ports 8000 and 5000 open to the internet. Some providers have them open
  from the start, others need them opened in the dashboard (firewall or
  security group). The last step of a setup tests both from outside.

**From a real setup, timed on Nov 29, 2026** (a rented 2x H200 server at
Spheron, MiniMax-M2.7), so you know what to expect. Other providers and other
days differ:

- The login was `ubuntu@<address>`, not root, and `sudo` needed no password.
- The server took about a minute after renting before it answered on SSH.
  `gnot server use` waits for that by itself.
- The image had Docker, the NVIDIA driver 580 and CUDA 13.0. Missing were
  `jq`, the right to use Docker for that user, the Hugging Face tool and the
  model folder: four fixes, two minutes (`gnot server fix all`).
- Ports 8000 and 5000 answered from outside with nothing to set.
- From the server's address to a node that was ready: 1 h 37 min. The chain
  node catching up with the network was the longest part, about an hour. It
  now starts before the model files download, so the two overlap.
- A new node's first day took about 0.0095 GNK out of the wallet in all:
  registering, its permissions, its choices and one Proof of Compute.

`gnot server check` reads the server and marks each point:

- **FAIL** stops the setup. With a fix beside it, the fix can make it pass.
  A FAIL with no fix (GPUs GNOT has no setup for) means this server cannot run
  a node.
- **warn** does not stop it (too little memory, disk or CPU). Say it to the
  person and let them decide: memory under 1.5 times the GPUs' usually means
  the model will not load.
- Two things it cannot test: that the ports are open to the internet (the
  provider's firewall), and that the server is dedicated. Ask the person. The
  last step tests the ports from outside.

## 5. Before renting, and renting

1. **The numbers.** `gnot facts` shows what each setup mines in a day, what it
   is worth, and what the cheapest dedicated server for it costs right now.
   Tell the person all three. Renting can cost more than the server mines.
2. **The wallet, and its GNK.** The person makes the wallet (`gnot wallet new`)
   and sends GNK to it before anything is rented. `gnot wallet show` says how
   much it needs and whether it has arrived:
   - to register: about 0.001 GNK (send 0.01 to be safe);
   - for the fee of every Proof of Compute, about once a day: a little each
     epoch. `gnot wallet show` says what hosts with one server paid last
     epoch, the usual and the highest, and how many epochs a balance lasts.
     Gonka's own guide suggests keeping about 10 GNK, a reserve that lasts a
     long time. How much to send is the person's choice: say the figures, not
     an amount they "need".
   - How the person gets GNK: from a Gonka wallet they already have (Keplr,
     Tangem), or from someone who holds GNK and sends it to the new address.
     Start with a small amount; transfers cannot be undone.
3. **The SSH key.** `gnot server key` makes one on the person's computer and
   prints its public half. The person pastes that line into the provider's
   "SSH key" box.
4. **Renting.** The person rents the server themselves. Check with them:
   dedicated, the storage set to 1,000 GB or more, a CUDA 13 image, memory at
   least 1.5 times the GPUs', ports 8000 and 5000 open.
5. Rent shortly before starting, so nobody pays for hours of waiting.

## 6. Timing

A node can only join when an epoch starts. If it is ready at that moment it is
in that epoch, and it stays in from epoch to epoch as long as it passes each
test. If it is not ready, it waits for the next one, most of a day later,
while the server keeps costing money.

**Two to three hours before the next Proof of Compute is what is
recommended**, so the downloads and the chain node's catching up finish in
time. `gnot status` gives the time, and says which of three cases it is. Go by
its countdown, not by yesterday's time.

- **Between two and three hours:** inside the recommended window. Whether to
  start now is the person's choice.
- **Under two hours:** not much time. Say so, say how long a timed setup took
  (1 h 37 min; the program prints it), and say what a miss costs: the node
  joins at the next one, most of a day later, and a rented server costs money
  while it waits. Then the person can still go ahead: the choice is theirs.
  Say it once and do as they choose.
- **More than three hours:** a server rented now costs money while it waits.

**After a Proof of Compute, the answer takes time.** The network checks every
node's proof, and makes the list of the new epoch's nodes about 25 minutes
after the Proof of Compute started (280 blocks, in November 2026). It changes
over to that list about ten minutes later. Until the list is made, nobody can
say whether a node is in the new epoch: the program says "being counted" and
the time the list is due, never "not in the epoch". From that moment on it
reads the new list and says in or out.

## 7. The setup, step by step

`gnot setup` shows this list with what is done and what is next. "AI" steps
are yours to run. "YOU" steps are the person's: they run only in a terminal
window of the person's own (see `AGENTS.md`).

| # | Who | Command | What it does |
| --- | --- | --- | --- |
| 1 | YOU | `gnot wallet new` | Makes the wallet on the person's computer and shows its 24 recovery words once. Before any server is rented; then it needs GNK (`gnot wallet show`), and `gnot setup` holds the next step until it has arrived. A wallet already on this computer: `gnot wallet use <name>`. |
| 2 | AI | `gnot server use <user>@<address>` | Opens the connection with the SSH key and remembers the server. Use the login line the provider shows. `-p <port>` and `-i <key file>` if the provider gives them. A server that was just rented and does not answer yet is waited for, up to three minutes. A different server than last time starts from nothing but the wallet. |
| 3 | AI | `gnot server check` | The health check. Reads only. `gnot server fix all` shows every fix it asked for; `--yes` runs them, once the person agrees. It also reads the server's public address and says it. |
| 4 | AI | `gnot setup pick` | Downloads Gonka's official files to the server and lists the setups that fit its GPUs, with what each mines on this server. **Which model to run is the person's choice.** Then `gnot setup pick <file>`. |
| 5 | AI | `gnot setup write` | Writes the node's two settings files, locks Gonka's internal ports to the server itself, says the node's public address, and says which host the node's say goes to for the models it does not run. **Those hosts are the person's choice too** (`gnot node choices`), before they sign. |
| 6 | AI | `gnot setup start` | Downloads Gonka's programs (several GB) and starts the chain node. From then on it catches up with the network by itself, which is the longest wait of a setup (about an hour when timed) and needs nothing from anyone. |
| 7 | AI | `gnot setup weights` | Downloads the model's files, at the exact version the network approved. Long: tens of GB. Meanwhile the person can already do step 8. |
| 8 | YOU | `gnot node sign` | Makes the node's working key on the server (its recovery words are shown once, to the person), registers the node, gives the working key its permissions for one year with an allowance to pay the node's fees from the wallet, and sends the choice for the other models, which it shows once more and asks about. Signed with the wallet. It says all of that before it asks for the passphrase. |
| 9 | AI | `gnot setup launch` | Starts everything, including the ML node on the GPUs. |
| 10 | YOU | `gnot node collateral` | Sets GNK aside as collateral. It suggests an amount (small at today's rate) and the person chooses; they can type skip to leave it for later. `gnot node collateral show` says what the network holds. |
| 11 | AI | `gnot setup verify --wait` | Looks every minute until the node is registered, answers from outside, is in step with the network, has its GPUs loaded and has GNK for the fee. Then, when a Proof of Compute is near, it stays through it and says whether the node is on the new epoch's list. |

Each step ends with a line that says which step of how many is done, and
`gnot setup` shows the list with how long each step took in the timed setup. Tell the person where they
are; nobody should have to ask whether that was all of it.

How long the whole setup takes depends on the server's connection and on how
fast the chain node catches up. That is why two to three hours before a Proof
of Compute is recommended.

**The public address.** The health check reads the address the server shows to
the internet, and steps 3 and 5 say it. It goes into the node's registration.
If the provider lists another public address, `gnot setup net http <ip>` sets
it; after step 5 that means writing and signing again, and the program says so.

**A domain of the person's own, with https.** Plain http with the server's
address is enough to run a node. For a domain, the person runs `gnot setup net
https` before step 5, in a terminal of their own: it asks for the domain (it
must already point at the server), an email address, who manages the domain's
DNS, and that provider's token, typed unseen. The certificate is then issued by
itself when the node starts. Ports 8443 and 5000 must be open instead of 8000
and 5000. The token is kept beside the wallets, not in this folder, and step 5
writes it into the node's settings on the server, where Gonka's own setup
needs it: tell the person to use a token that can only edit that domain's DNS.
Only Cloudflare is confirmed against Gonka's documents; say so if they use
another provider.

**Steps 6, 7 and 11 are long.** Run them in the background or with your tool's
longest time limit. If one is cut off, run the same command again: it carries
on. They print little: every line the server prints goes into a file in
`my-node/logs`, and you see the lines that say something. Read the file only
when a step fails.

**When step 11 says "ready",** the node joins at the next Proof of Compute. It
is not earning yet. With `--wait`, and a Proof of Compute less than four hours
away, the command stays: it says "being counted" after the Proof of Compute,
and ends with "in epoch N and earning" once the list is made, about 25 minutes
later. Without `--wait`, run `gnot setup verify` again at the time it names.
A node that was ready before the Proof of Compute and is not on the list gets
a line marked FAIL: then look, with `gnot server diagnostics`. Step 11 ends
with code 3 while the node is not ready; read every line marked FAIL or wait.

## 8. What the steps do on the server

Everything goes over the person's own SSH connection, as the user they log in
with. Nothing of GNOT's stays running on the server: what runs is Gonka's own
node, started the way Gonka's guide starts it.

- **Health check:** reads the operating system, CPU, memory, disks, Docker,
  the GPUs and driver, which ports are taken on the server, and the public
  address. It changes nothing.
- **Fixes:** install what is missing (git, curl, jq, Docker, Docker Compose,
  the NVIDIA Container Toolkit, the Hugging Face tool), make the model cache
  folder, free a port Gonka needs, or install NVIDIA driver 580 (this one
  removes the old driver and restarts the server). They need root or `sudo`
  without a password. A fix runs only for what the last check marked FIX.
- **Gonka's files:** its repository is downloaded into `~/gonka`. A node that
  is already running from it is left exactly as it is.
- **Settings:** `config.env` (the node's name and public address, the wallet's
  *public* key, a password made only for the node's working key, where the
  model files go, which public Gonka node to sync from) and
  `node-config.json` (the model and how it uses the GPUs), both in
  `~/gonka/deploy/join`.
- **Internal ports** 9100, 9200, 8080, 5050 and 26657 are bound to the server
  itself.
- **Data on the biggest disk:** if the largest disk is not `/`, the node's
  growing data folders are moved there before the chain node starts.
- **Launch:** `docker compose ... up -d` with both of Gonka's compose files.

What never goes to the server: the wallet, its recovery words, its passphrase.

## 9. When something goes wrong

Look first: `gnot server diagnostics` (containers, the chain node's last log
lines, disk, memory), and `gnot setup verify`. Show the person the line that
says what failed.

| What you see | What it means, and what to do |
| --- | --- |
| The health check says FAIL on the GPUs, with no fix | GNOT has no setup for those GPUs. The person needs a different server. Say so before more money is spent. |
| The health check says warn on memory, disk or CPU | The server is below what Gonka asks. It can go on, and it may not work: too little memory usually stops the model loading. The person decides. |
| A second server after a first one | `gnot server use` with the new address puts the first one's progress aside. Run the health check again and read the public address it says. |
| A fix says it needs a password for `sudo` | The program does not try. Give the person the command it printed to run themselves. |
| After the NVIDIA driver fix nothing answers | The server is restarting. Wait two minutes, then `gnot server check`. |
| `gnot setup pick` refuses a setup | It does not fit the GPUs, or the network does not pay for that model today. Pick one marked FITS. `--anyway` is for the person to ask for, never for you to add. |
| `gnot setup start` stalls on the first download | A public Gonka node did not answer the server. The program switches to one that does; run the step again if it stopped. |
| The wallet's passphrase is lost, and no wallet can be added | All wallets on one computer share one passphrase. `gnot wallet reset` (the person's) deletes every wallet kept on this computer so they can start again. Only with each wallet's 24 recovery words on paper: without them that wallet is gone for good. Nothing on the network changes. |
| `gnot wallet new` says a wallet with that name exists | This computer already has a GNOT wallet. The person runs `gnot wallet use <name>` to use it, or `gnot wallet new <another-name>` for a new one. |
| `gnot wallet new` asks for a passphrase the person does not know | This computer already keeps a wallet, from GNOT's app or an earlier try, and every wallet on one computer is locked with the same passphrase. If it is lost: Ctrl+C, then `gnot wallet reset` (the row above). |
| A command says the server does not identify itself as it did | The server at that address shows another key than the one this folder remembered. Nothing was sent to it. Ask the person: did they install the server again, or rent a new one that was given the same address? Yes: `gnot server use <user>@<address> --new-server`, and the setup starts on it from the health check. No: stop. Something may be answering in the server's place; the person checks the server at their provider. `--new-server` is the person's to ask for, never yours to add. |
| `gnot server use` says the server does not answer yet | A server that was just rented takes a minute or more to start. The command waits up to three minutes by itself. After that: is it shown as running at the provider, is this its address, is 22 the SSH port? |
| It says the wallet's recovery words were never confirmed | The step was left while the words were on screen. If the words are not on paper, in full, nothing can bring that wallet back: no GNK goes to it, and the person makes another with `gnot wallet new <another-name>`. |
| `gnot setup` says NEXT is sending GNK | The wallet is made and holds too little to register. No server is rented until it has arrived; `gnot wallet show` sees it. |
| `gnot setup write` or a fix says a node is already running on this server | The server already has a working node that this folder did not launch. Writing or fixing would change it. Stop and ask the person what that node is. `--again` is theirs to ask for. |
| Registration "succeeded" but `gnot node sign` says it is not on the network | A public node can answer "successful" and create nothing. Only the chain's own record counts. The person runs `gnot node sign` again in a minute. |
| The node's record points at another address | The same wallet registered an earlier server. `gnot node sign` again makes the record point at this one. |
| `gnot node sign` says the choice for the other models was not sent | The node gives up 15% for each such model until one is on the network. The person runs `gnot node sign` again later, or `gnot node choices set`. |
| Verify: the public address does not answer | Port 8000 is closed to the internet. The person opens ports 8000 and 5000 in the provider's dashboard (firewall or security group). |
| Verify: warn on port 5000 | The other nodes of the network reach the chain node there. The person opens TCP port 5000 in the provider's dashboard. |
| Verify waits on "in step with the network" | The chain node is still syncing; loading its starting point alone can take up to an hour, and the line says which piece it is on. |
| Verify: the chain node could not be read | It may have stopped. `gnot server diagnostics` shows its last lines. |
| Verify: the wallet has too little for the fee | The node would be left out of the epoch. The person sends GNK to the wallet's address. |
| The GPUs do not load the model | List the services with `gnot server run "cd ~/gonka/deploy/join && docker compose -f docker-compose.yml -f docker-compose.mlnode.yml ps"`, then read the ML node's log the same way with `logs --tail 80 <its service name>`. Usual causes: model files not fully downloaded, a GPU that does not answer the driver, too little memory. |
| "Being counted" after a Proof of Compute | Normal for about 25 minutes: the list of the new epoch's nodes is not made yet. The line says when it is due. Do not go looking for a fault before then. |
| Not on the list of an epoch, though it was ready before its Proof of Compute | `gnot setup verify` marks it FAIL. `gnot server diagnostics` shows what each part did at that time. Check the wallet's balance and what the node may still spend on fees (`gnot node status`), that both ports answered from outside, and the ML node's log during the Proof of Compute. |
| A reminder says the node's say on a model goes to a host that no longer runs it | That host left the epoch or dropped the model, so the network counts no choice: 15% instead of 5%. The reminder names a host to change to. The person runs `gnot node choices set`. |
| The server already had a node on it | The program keeps the node's working key and its password as they are. Never make a second key: the first would be orphaned. |

Do not "start clean" by deleting `~/gonka`, the node's data folders or its
keys. If a setup has to begin again, `gnot setup reset` forgets this folder's
progress, the health check and the node's public address; it touches nothing
on the server and keeps the wallet.

## 10. After the setup

- `gnot watch`: every followed node, right now. Anything that costs GNK or is
  about to, each with what happened, what it costs and what to do: a line
  that can cost the whole epoch, an address that does not answer, machines
  that stopped, a wallet or a fee allowance running low, a say handed to a
  host that left. It ends with code 2 when a node needs a look now, 1 when
  something needs doing. What it found is what `gnot status` says first in
  the next session.
- `gnot checkup`: what the node was paid, what it missed and to what, and what
  to do, biggest first. It writes a page that looks like the
  Checkup & Optimizer in the GNOT app, `my-node/reports/checkup.html`, and
  says where it is: open it for the person. It is worth reading once the node
  has a few epochs behind it.
  The Checkup & Optimizer is for whoever runs the node: a node whose wallet
  is kept on this computer, or one the person has shown to be theirs with
  `gnot node prove gonka1…`. That prints one sentence for them to sign with
  the node's key, in their own terminal, with Gonka's own program; the line
  it prints is handed back and checked on this computer. No recovery words
  are asked for, nothing is sent, and nothing changes on the network. Any
  other node has its public page, `gnot node status gonka1…`.
  `gnot node gonka1…` makes this folder follow a node every day, `gnot node
  forget` stops.
- `gnot report`: the same Checkup & Optimizer on one page, to print or save
  as a PDF and hand on: `my-node/reports/report.html`. It is for somebody who does not run
  the node (a partner, whoever pays for the machines): what the node was paid,
  what it missed and to what, how it has gone since this folder first followed
  it, what changed on it, what it can do now. `gnot report --open` opens it.
- `gnot daily` once a day brings the instructions up to date, makes that page
  again and looks at the running epoch.
- `gnot schedule`: how the person hears of trouble without asking. With their
  agreement (`gnot schedule on --yes`) this computer's own scheduler runs
  `gnot watch --notify` every 15 minutes and `gnot daily --notify` once a day:
  a notice appears on the desktop when a node needs a look. The same thing is
  not shown twice in a day. It reads public data only and cannot touch the
  wallet; `gnot schedule off` takes it out again. It only looks while the
  computer is on.
- `gnot server minute`: when a machine fails a re-check, the network's record
  says which machine and when, not why. This asks the node's server what it
  shows for those minutes: whether the server or a container had just
  restarted, a GPU error or a program stopped for lack of memory in the
  kernel's messages, and the lines of the ML node's own log that name
  trouble. With no time given it takes the newest failed re-check of the
  running epoch; `gnot server minute 2026-12-02T14:05Z node-07` looks at any
  moment. It only reads:
  nothing is changed or restarted, the settings file is never opened, and
  anything in a line that looks like a password or key is masked. A machine
  that runs on another server is said to be elsewhere. Logs do not last for
  ever: look the same day.
- `gnot phone`: the same reminders on the person's phone. Through a Telegram
  bot they make themselves (two minutes with Telegram's @BotFather) or the
  link of their own Discord or Slack channel; the messages go from this
  computer straight there, with no GNOT bot and no GNOT server in between.
  The person connects it in a terminal of their own (`gnot phone telegram` or
  `gnot phone link`), because the bot's key or the link is a secret. What is
  sent: whatever `gnot watch` marks with `!` or `!!`, at most once a day
  each, and one line when an epoch is paid (what it paid, and how much of
  what the node's weight was worth). Two of the reminders are made for it: a
  machine that is not working when the next Proof of Compute is three hours
  away or less, and a machine that fails a re-check, with the time. It only
  sends while this computer looks (`gnot schedule`).
- `gnot node collateral show`: what the network holds as collateral and what
  is on its way back. To take collateral back (a node shut down for good has
  no use for it) the person runs `gnot node collateral back`; the network
  hands it back after its waiting time, one epoch in November 2026.
- `gnot node status`: one node's own page: where it stands in this epoch, the
  last epochs' pay next to the middle host, its AI work, its machines, the
  wallet's balance and what the node may still spend on fees, collateral, and
  what is worth a look.
- `gnot network`: every host in the epoch. `gnot network checkup`: what all
  hosts were paid and missed over the last 30 epochs.
- A person with several nodes: `gnot node gonka1… <name>` for each. `gnot
  watch` and `gnot daily` then cover all of them.
- `gnot votes`: the network's proposals, what each is, how the vote stands,
  and how this folder's wallet voted. `gnot votes <number>` shows one in full.
- `gnot node choices`: who the node hands its say to for the models it does
  not run, as the network has it now, and every host that runs each of them
  with its record.

## 10b. Voting, and the choice for the models a node does not run

Hosts decide what the network does, by vote, each with the weight of its
node. A vote is signed with the wallet, so casting it is the person's:

- You read: `gnot votes` and `gnot votes <number>`. Tell the person what a
  proposal is, in plain words, from its own text: what it changes or pays, to
  whom, when the vote ends, how it stands. Do not tell them how to vote.
- They vote, in a terminal window of their own: `gnot vote <number> yes`, or
  `no`, `abstain`, `veto`. It shows the proposal again and asks before it
  sends. While a vote is open it can be changed by voting again.
- The wallet has to be the one that registered the node. A folder that only
  follows a node by its address has no wallet: the person first runs `gnot
  wallet use <name>` or `gnot wallet import`.

The choice for the models a node does not run (section 3) is the person's.
Before signing, `gnot node choices` shows the hosts and `gnot node choices
pick` keeps what the person chose; `gnot node sign` shows it once more. To
change it later the person runs `gnot node choices set`: it shows the hosts
again and asks, for each such model, to hand the node's say to a host that
runs it, or refuse. A host that does not run the model in the current epoch
cannot be chosen: the network would count that as no choice. A reminder comes
(`gnot watch`, `gnot status`) when a chosen host leaves; nothing is changed
for the person.

## 10a. Shutting a node down safely

`gnot stop` shows where the node stands on its way out and what is next. The
steps are Gonka's own (https://gonka.ai/host/quickstart/#how-to-stop-your-node):

| # | Step | Command | What it means |
| --- | --- | --- | --- |
| 1 | Stop joining new epochs | `gnot stop joining` | Each machine finishes the epoch it is in and does not take part in the next Proof of Compute. Until that Proof of Compute it can be undone: `gnot stop undo`. |
| 2 | Let it finish this epoch | (wait) | The node is paid for an epoch only if it keeps working until the epoch ends. `gnot stop` says when that is. |
| 3 | Collect its last reward | (wait), or `gnot stop claim` | The node claims its last reward by itself. Only if the chain says it was not claimed: `gnot stop claim`. |
| 4 | Switch it off | `gnot stop off` | Stops every container on the server. It shows what that costs and runs nothing until `--yes`. |

- **Switching off early.** A person may want the node off before steps 1 to 3
  are done, for example to stop paying for a rented server. `gnot stop off`
  then says what is given up (the reward of the running epoch, or a reward
  not yet claimed, and that the network can take a tenth of the collateral
  from a node that is down too much) and asks for `--now`. That flag is the
  person's to ask for.
- **A rented server.** Switching off stops the node, not the rental. The
  person ends the server at the provider afterwards. Once the server is gone,
  `gnot stop` says where things stand: what was given up, what the wallet
  holds, and how the person takes the collateral back.
- Never stop the containers by hand with your own commands: `gnot stop` reads
  the chain first and says what stopping now would cost.

## 11. Reading the Checkup & Optimizer

One word for one thing. A **re-check** is the network making the machines
prove their work again. A machine *passed* it, *fell short* ("did 62%" of its
own weight) or gave *no answer*. "May have failed" means there is no result on
record for it in a re-check that cost the node: it was stopped, restarting,
out of reach of its node, or did not switch from serving to proving. Its own
log at that time says which.

- **Paid / Missed, within its reach / Missed, network-wide / Place.** The
  network's own records for the last 30 finished epochs. The newest paid epoch
  is left out while its pay is still being settled, and so is the one running
  now; the report says which.
  - Each of the three has its GNK and its share of **what its weight was
    worth**: what those epochs would have paid with nothing missed, which is
    what it was paid plus everything it missed. The three shares add up to
    100%, so nothing can be paid more than it was worth.
  - *Missed, within its reach* is what it missed while the other hosts were
    fine: whole epochs lost, pay cut by failed re-checks, fees for models it
    does not run. It is what was missed in those epochs, from the records.
    It is not a forecast: never say it is what the node will make.
  - *Missed, network-wide* is what it missed when about half of the hosts or
    more were hit in the same epoch, and the small cut every host gets. The
    cause may not be this node, and there is nothing to do.
  - *Last 7 epochs* says which way it is going: the share of its worth that
    was paid, next to the 7 epochs before.
  - *H100 equivalents* is the node's size: its measured weight in this epoch,
    said in H100 GPUs. It is not a count of GPUs, and it does not depend on
    what the node reports about its hardware.
- **Right now.** What needs a look today: machines that are not working, an
  epoch close to being lost. Each with its steps.
- **This epoch.** The running epoch: each re-check so far, when, and the
  machines that failed it. "Paid on N% of its weight" is what this epoch will
  be paid on so far. That can be low while the whole epoch is not at risk:
  only under about half costs the whole epoch. *Kept serving* means the
  network told a machine to keep serving, which counts in full.
- **What to do.** A numbered list, the largest first. Each thing has one
  sentence, a few steps, and the epochs it happened in with the machines that
  failed. Its figure is what it cost in those epochs; the figures add up to
  "Missed, within its reach". Nothing has to be ticked off.
- **What else could add.** Estimates, kept apart from the records: machines
  that do less than the node's best ones. Each figure says "about … a day".
  Nothing here compares the node's machines with another host's: what hosts
  report about their GPUs is not checked by the network.
- **Checked, and fine.** What was looked at and needs nothing.
- **Machines.** Every machine of the node, the one with the most trouble
  first: the ones not working, then in how many epochs each failed a re-check,
  how far it fell short, the last time, and its epochs. After those, the ones
  that are fine, each named. Machines the node no longer lists stand apart, as
  earlier machines. A host that gives its machines new names every epoch can
  have the same machine listed under several names: say so, do not add them
  up.
- **Reminders.** What the folder can tell the person by itself: a machine
  that stops working close to a Proof of Compute, a machine that fails a
  re-check, something that can cost the whole epoch, and each epoch's pay.
  Two commands turn it on: `gnot schedule on` (a notice on this computer) and
  `gnot phone` (their own Telegram bot, or a Discord or Slack channel of
  theirs). Both are the person's to switch on.
- **Since you got this folder.** The first Checkup & Optimizer of a node the
  folder follows keeps how the node stood that day. From then on each finished epoch
  is set beside the same epoch as it stood that day: what it was paid, about
  what it would have been paid, and the difference. It starts by itself, the
  same way for everyone. Say what changed and what it comes to in GNK; never
  say the folder or GNOT caused it.

How to say it to the person:

- Say it short: what happened, when, on which machine, and what to do next.
  Leave out what needs nothing.
- A figure from the records is a fact. An "about … a day" figure is an
  estimate: it compares the node's own machines with each other, as the node
  itself describes them, and it assumes the other hosts stay as they are.
- A line that says "try" means exactly that: the node's best machines run
  that software and its slower ones another, which is not proof it is the
  cause. Try it on one machine first and compare after the next Proof of
  Compute.
- Sizes are said in H100 equivalents, from measured weight. Do not name a
  GPU kind or a GPU count as a fact about a node: that is only what it
  reports.
- From outside, the Checkup & Optimizer sees *that* a re-check failed, not
  *why*. Do not tell the person what they "should have done"; go and look at
  the machine.
- While an epoch runs, leave working machines alone. If a re-check comes
  while a machine is down, the whole epoch is paid lower by about that
  machine's part of the node's weight, and under about half of its weight the
  epoch pays nothing. The network does not announce a re-check, so no moment
  of an epoch is known to be safe: never tell the person that one is. A
  machine that is not back and ready when the next Proof of Compute starts
  counts for nothing in the whole next epoch: being back two to three hours
  before it is what is recommended; with under two hours left there is not
  much time, and the choice is the person's. When they need a restart anyway:
  one machine at a time, everything prepared before the machine is stopped,
  and the Checkup & Optimizer read again afterwards. Restarting is their
  decision, not yours.

## 12. Never

- Never see, ask for or store recovery words or the wallet's passphrase.
- Never use a spot or interruptible server for a node.
- Never recreate the node's working key, and never edit `KEY_NAME`,
  `KEYRING_PASSWORD` or `ACCOUNT_PUBKEY` in `config.env`.
- Never run `git clean` in `~/gonka` or delete the node's data folders.
- Never move the person's GNK or pick an amount for them.
- Never make a choice that is the person's: the model, the hosts that get the
  node's say, an amount, going ahead with little time, stopping.
- Never set up anything that signs for the wallet or decides for it by
  itself. Remind, suggest, say exactly how; the person does it.
- Never add `--yes`, `--anyway`, `--again` or `--now` before the person has
  agreed to what it does.
- Never shut a node down, or stop its containers, unless the person asked.
- Never promise earnings or predict a price.
