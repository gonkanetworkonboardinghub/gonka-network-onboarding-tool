#!/usr/bin/env node
/**
 * gnot — the small program of the Gonka Host Skill, by GNOT (the folder people hand to their AI).
 *
 * It is GNOT without the windows: the same engine the app uses, started from a
 * command line, so an AI that can run commands (Claude Code, Codex and the
 * like) can set up and look after a Gonka node with it. It exists for three
 * reasons, and the folder is not complete without it:
 *
 *   1. PRIVATE THINGS STAY ON THIS COMPUTER. The wallet, its 24 recovery
 *      words and its passphrase are made and used here, typed by the person
 *      into their own terminal. The commands that touch them refuse to run
 *      when an AI is the one running them, so an AI never sees them.
 *   2. IT IS NEVER OUT OF DATE. Gonka changes often. Every day this checks
 *      what changed and brings GONKA.md, the instructions the AI reads, and
 *      itself up to date.
 *   3. THE CHECKUP. Every day it works out what the node made, what it missed
 *      and to what, and what to do about it, with the same arithmetic and the
 *      same words as the app.
 *
 * Everything it reads is public (the Gonka chain and GNOT's published data
 * files). What it sends: a note that this copy ran, at most once an hour, and
 * a note that a Checkup was worked out, at most once a day. A note holds a
 * random number made on this computer and the word "folder", and nothing
 * about the person, the computer or the node. `gnot count` shows both.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const HERE = __dirname;
const BUILT = fs.existsSync(path.join(HERE, "src", "knowledge.js"));            // the folder as people get it
const ROOT = BUILT ? HERE : path.join(HERE, "..", "..");                         // or the repository, while working on it
const FOLDER = path.join(HERE, "..");
const HOME = process.env.GNOT_HOME || path.join(FOLDER, "my-node");               // what this copy keeps: nothing leaves it

const K = require(path.join(ROOT, "src", "knowledge.js"));
const M = require(path.join(ROOT, "src", "services", "monitor.js"));
const N = require(path.join(ROOT, "src", "services", "netdata.js"));
const Checkup = require(path.join(ROOT, "src", "services", "checkup.js"));
const Proof = require(path.join(ROOT, "src", "services", "proof.js"));
const Words = require("./words");
const VERSION = require(path.join(ROOT, "package.json")).version;

/* ---- small things ------------------------------------------------------ */

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => /^--/.test(a)));
const args = argv.filter((a) => !/^--/.test(a));
const JSON_OUT = flags.has("--json");
// How this program is started, written out in full: the one form that runs the same in PowerShell, cmd, bash and zsh.
// (A .cmd launcher cannot pass quoted text safely on Windows, so there is none: see scripts/build-folder.js.)
const RUN = "node program/gnot.js";
const CMDS = "status|update|setup|facts|server|wallet|node|network|stop|votes|vote|checkup|watch|daily|schedule|count|help";
/** "gnot status" in a message becomes the line a person or an AI can paste as it is. Data (--json) is left alone. */
// The engine is the app's, and a few of its messages name things on the app's screen. Here they name the command instead.
const SCREEN_WORDS = [
  // the app's one "launch sequence" is several steps here, so the message names no step: the one that just ran
  [/(press|click)\s+\\?"Run launch sequence\\?"(?:\s+again)?/gi, (m, verb) => (/^[PC]/.test(verb) ? "Run" : "run") + " this step again"],
  [/In the command line under the activity log:/gi, "On the server (once the person agrees, `gnot server run \"<that line>\"` runs it):"],
  [/\\?"Copy the details\\?" and ask/gi, "Copy this message and ask"],
  [/Otherwise choose your key file, or paste the key itself\./gi, "Otherwise name your key file: gnot server use <user>@<address> -i <key file>"],
  [/use \\?"Reset the keyring\\?" to start fresh/gi, "`gnot wallet reset` starts fresh (the person's step)"],
  [/(?:press|click)\s+\\?"Run health check\\?"(\s+again)?/gi, "run `gnot server check`$1"],
  [/\s*[—-]\s*see the table on the Welcome page\.?/gi, ": `gnot facts` lists them."],
  [/choose\s+\\?"Create an SSH key for me\\?"/gi, "run `gnot server key`"],
  [/Enter it under Key passphrase\./gi, "A key with a passphrase cannot be used here: use the key `gnot server key` makes."],
  [/Enter a password, or an SSH key file\./gi, "Name an SSH key file with -i, or let `gnot server key` make one."],
  [/restart the wizard/gi, "start again"],
  [/\bthe wizard\b/gi, "GNOT"]
];
const runnable = (s) => {
  let x = String(s);
  if (/^\s*[{[]/.test(x)) { try { JSON.parse(x); return x; } catch (_) { /* a line that only starts like data */ } }   // data is left alone
  for (const [from, to] of SCREEN_WORDS) x = x.replace(from, to);
  return x.replace(new RegExp("(^|[\\s`\"'(:>])gnot (?=(?:" + CMDS + ")\\b)", "g"), "$1" + RUN + " ");
};
/**
 * In a person's own terminal, a long line is broken between words, never inside one. An AI's commands do not run in a
 * terminal, so an AI gets every line whole. Lines to copy (they start with three spaces) and the rows of a table
 * (they have wide gaps) are left as they are.
 */
const WIDTH = process.stdout.isTTY ? Math.max(40, Math.min((process.stdout.columns || 100) - 1, 110)) : 0;
function fit(text) {
  if (!WIDTH) return text;
  return String(text).split("\n").map((line) => {
    if (line.length <= WIDTH || /^\s{3,}/.test(line) || /\S\s{3,}\S/.test(line)) return line;
    const indent = (line.match(/^\s*/) || [""])[0], rows = [""];
    for (const w of line.trim().split(" ")) { const cur = rows[rows.length - 1]; if (cur && (indent + cur + " " + w).length > WIDTH) rows.push(w); else rows[rows.length - 1] = cur ? cur + " " + w : w; }
    return rows.map((r) => indent + r).join("\n");
  }).join("\n");
}
const out = (s = "") => process.stdout.write(fit(runnable(s)) + "\n");
const note = (s) => process.stderr.write(runnable(s) + "\n");                    // progress: never part of the answer
// a reader that stops early (`… | head`) is not an error
for (const st of [process.stdout, process.stderr]) st.on("error", (e) => { if (e && e.code === "EPIPE") process.exit(0); });
const pad2 = (n) => String(n).padStart(2, "0");
/** Today, by this computer's own clock. */
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const gnk = (n) => Words.num(Math.round(n)) + " GNK";
const pct = (x, d = 0) => (Number(x) * 100).toLocaleString("en", { maximumFractionDigits: d }) + "%";
const short = (a) => (a && a.length > 20 ? a.slice(0, 10) + "…" + a.slice(-6) : a || "");
const when = (ms) => new Date(ms).toLocaleString("en", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
function span(ms) {
  const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}
const olderThan = (a, b) => {                                                    // is version a older than b
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); }
  return false;
};

/* ---- what this copy keeps ---------------------------------------------- */

const stateFile = () => path.join(HOME, "state.json");
function readState() {
  let text;
  try { text = fs.readFileSync(stateFile(), "utf8"); } catch (_) { return {}; }                 // nothing kept yet
  try { return JSON.parse(text); } catch (_) {
    // A damaged file must not read as "no setup, no wallet": put it aside and say so.
    const aside = stateFile().replace(/\.json$/, "") + ".unreadable-" + Date.now() + ".json";
    try { fs.renameSync(stateFile(), aside); } catch (_) { /* it stays where it is */ }
    throw new Error("What this folder kept about the setup (my-node/state.json) could not be read. It was put aside as " + path.basename(aside) + ". The wallet is not in that file and is safe. Start again with `gnot setup`.");
  }
}
/** Written to a second file and moved into place, so a cut-off write never leaves half a file. */
function writeState(s) { fs.mkdirSync(HOME, { recursive: true }); const tmp = stateFile() + ".writing"; fs.writeFileSync(tmp, JSON.stringify(s, null, 2)); fs.renameSync(tmp, stateFile()); }
function keep(change) { const s = readState(); change(s); writeState(s); return s; }

/* ---- counting: the same note the app sends ----------------------------- */

/** The app's own random number, when GNOT is installed on this computer too, so one computer counts once. */
function appInstall() {
  const dirs = [process.env.APPDATA && path.join(process.env.APPDATA, "Gonka Host Setup"),
    path.join(os.homedir(), "Library", "Application Support", "Gonka Host Setup"),
    path.join(os.homedir(), ".config", "Gonka Host Setup")].filter(Boolean);
  for (const d of dirs) {
    try {
      const u = JSON.parse(fs.readFileSync(path.join(d, "use-gonka", "usage.json"), "utf8"));
      if (u && /^[0-9a-f]{16}$/.test(u.install)) return { install: u.install, team: fs.existsSync(path.join(d, "team-copy.txt")) };
    } catch (_) { /* next */ }
  }
  return null;
}
function installId() {
  const s = readState();
  if (!s.install) { const a = appInstall(); keep((x) => { x.install = a ? a.install : crypto.randomBytes(8).toString("hex"); x.installFrom = a ? "app" : "folder"; }); return readState().install; }
  return s.install;
}
/** Why nothing is sent, or "" when a note may go. A copy run from the source code, or by an automated check, never counts. */
function countOff() {
  if (!BUILT) return "this copy runs from the source code";
  if (process.env.CI || process.env.GITHUB_ACTIONS || process.env.GNOT_NO_COUNT) return "an automated run";
  if (readState().countOff) return "switched off with `gnot count off`";
  if (fs.existsSync(path.join(HOME, "team-copy.txt"))) return "a copy of GNOT's own";
  if (!(K.get().usageEndpoint || "").trim()) return "no address set";
  return "";
}
/**
 * Two notes, the same two the app sends: "open" (this program ran; at most once an hour) and "checkup" (a Checkup
 * was worked out; at most once a day). A note holds which of the two it is, this computer's random number and the
 * word "folder"; our own copies add a mark so they are never counted. No version, no operating system, no time,
 * and nothing about the node, the server or anything typed.
 */
async function count(kind = "open") {
  try {
    if (countOff()) return;
    const s = readState(), key = kind === "checkup" ? "lastCheckupNote" : "lastOpen", every = kind === "checkup" ? 24 * 60 * 60 * 1000 : 60 * 60 * 1000;
    if (Date.now() - (s[key] || 0) < every) return;
    // a website that does not take the Checkup's note yet is asked once a day, not at every Checkup
    if (kind === "checkup") keep((x) => { x[key] = Date.now(); });
    const a = appInstall();
    const body = { kind, install: installId(), via: "folder", ...(a && a.team ? { team: true } : {}) };
    const res = await fetch(K.get().usageEndpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    if (res.ok && kind === "open") keep((x) => { x.lastOpen = Date.now(); });
  } catch (_) { /* counting must never get in the way */ }
}

/* ---- the network ------------------------------------------------------- */

let seedsCache = null;
async function seeds() {
  if (!seedsCache) { const first = await N.firstReachableSeed(); seedsCache = [...new Set([first, ...K.get().seedNodes])].filter(Boolean); }
  return seedsCache;
}
/** Is this copy new enough? The same rule as the app: an old copy must not set a node up. */
function standing() {
  const app = K.get().app || {};
  return { version: VERSION, latest: app.latest || null, minSupported: app.minSupported || null,
    tooOld: !!(app.minSupported && olderThan(VERSION, app.minSupported)), behind: !!(app.latest && olderThan(VERSION, app.latest)) };
}
/** The nodes this folder follows, the main one first. (An older copy kept one address and no list.) */
function followed() {
  const s = readState();
  const list = Array.isArray(s.nodes) ? s.nodes.filter((n) => n && M.looksLikeAddress(n.address)).map((n) => ({ address: n.address, name: String(n.name || "") })) : [];
  if (s.address && !list.some((n) => n.address === s.address)) list.unshift({ address: s.address, name: "" });
  return s.address ? list.sort((x, y) => Number(y.address === s.address) - Number(x.address === s.address)) : list;
}
/**
 * Whose node (src/services/proof.js). A node's own Checkup & Optimizer is for whoever runs it: the node whose wallet
 * is kept on this computer ("wallet"), or one whose operator signed GNOT's sentence with the node's key and handed
 * the line to `gnot node prove` ("line"). "" for any other node: it gets its public page, and no Checkup.
 */
function yoursBy(address) {
  const p = (readState().proofs || {})[address];
  return Proof.yours(address, { wallets: late.walletAddresses ? late.walletAddresses() : [], nodes: p ? [{ address, proof: p }] : [] });
}
/** What is said in place of a Checkup & Optimizer that is not this person's to see. */
function notYours(address) {
  return `The Checkup & Optimizer of a node is for whoever runs that node, and ${address} has not been shown to be the person's own.\n`
    + `If it is theirs, they show it once by signing one sentence with the node's key (no recovery words, nothing sent): ${RUN} node prove ${address}\n`
    + `Any node's public page, without that: ${RUN} node status ${address}`;
}
/**
 * `gnot node prove <address>`: the sentence to sign and where to run it. `gnot node prove <address> "<what it printed>"`:
 * the line held against the keys the network has for the node. Signing is the person's step, in their own terminal,
 * with Gonka's own program; this program never sees a password and never asks for recovery words.
 */
async function nodeProve(rest) {
  const address = addressFrom(rest[0]);
  const pasted = rest.slice(1).join(" ").trim(), by = yoursBy(address);
  if (by === "wallet") return out(`${address} is the person's own node: its wallet is kept on this computer. Nothing more is needed. Its Checkup & Optimizer: ${RUN} checkup ${address}`);
  if (by === "line" && !pasted) return out(`${address} has already been shown to be the person's own node. Its Checkup & Optimizer: ${RUN} checkup ${address}`);
  const kept = (readState().proofCodes || {})[address], code = Proof.isCode(kept) ? kept : Proof.newCode();
  if (!pasted) {
    keep((x) => { x.proofCodes = x.proofCodes || {}; x.proofCodes[address] = code; });
    const c = Proof.commands(address, code);
    return out([
      `TO SHOW THAT ${address} IS THE PERSON'S OWN NODE`,
      "The Checkup & Optimizer of a node is for whoever runs it. The person signs one sentence with the node's key. The line is checked on this computer: nothing is sent, nothing changes on the network, and no recovery words are asked for.",
      "",
      "THE PERSON'S STEP, in their own terminal (not yours to run): one of these two, where the node's key is.",
      "  On the node's server:",
      "    " + c.server,
      "  Or on the computer that keeps the node's wallet:",
      "    " + c.wallet,
      "Gonka's own program asks for the keyring password there (on the server it is KEYRING_PASSWORD in the node's config.env). It prints a line that starts with \"Signature:\".",
      "",
      "THEN hand that line over:",
      `  ${RUN} node prove ${address} "Signature: …"`
    ].join("\n"));
  }
  if (!Proof.signaturesIn(pasted).length) throw new Error("There is no signature in that. Hand over the line that starts with \"Signature:\".");
  const keysNow = await Proof.keysFor(await seeds(), address);
  const r = Proof.check({ address, code, pasted, keys: keysNow });
  if (!r.ok) throw new Error(r.why === "no-keys"
    ? "The network holds no key for this node yet, so there is nothing to hold the line against. Try again once the node has taken part in an epoch."
    : `That line was not made by this node's key for this sentence. Show the command again (${RUN} node prove ${address}), have the person run it where this node's key is, and hand over what it prints.`);
  keep((x) => {
    x.proofs = x.proofs || {}; x.proofs[address] = Proof.record(address, code, r, keysNow);
    if (x.proofCodes) delete x.proofCodes[address];
    const list = followed();                                        // it is followed from now on
    if (!list.some((n) => n.address === address)) { list.push({ address, name: "" }); x.nodes = list; if (!x.address) x.address = address; }
  });
  out(`Shown: ${address} is the person's own node (the line was signed by ${r.by === "account" ? "the node's own key" : "the key its server works with"}). Its Checkup & Optimizer: ${RUN} checkup ${address}`);
}
function addressFrom(arg) {
  const typed = String(arg || "").trim();
  // a node may be named by the name the person gave it
  const named = typed && !/^gonka1/.test(typed) ? followed().find((n) => n.name && n.name.toLowerCase() === typed.toLowerCase()) : null;
  if (typed && !/^gonka1/.test(typed) && !named) throw new Error(`No followed node is called "${typed}". \`gnot node\` lists them.`);
  const a = (named ? named.address : typed || readState().address || "").trim();
  if (!a) throw new Error("Which node? Give its address once: gnot node gonka1…  (it is kept in this folder, nowhere else)");
  if (!M.looksLikeAddress(a)) throw new Error("That is not a Gonka address: " + a);
  // an address carries a check of its own: one wrong letter and it no longer adds up
  try { require(require.resolve("@scure/base", { paths: [ROOT] })).bech32.decode(a); }
  catch (_) { throw new Error("That address has a typing mistake in it (its built-in check does not add up): " + a + "\nCopy it again from where it is shown."); }
  return a;
}

/** The Gonka version the network runs, as GNOT's daily comparison with the live network read it. */
function gonkaVersion() { const k = K.get(), c = k.compat && k.compat.chain; return (typeof c === "string" ? c : c && (c.version || c.release)) || (k.checkedAgainst || {}).chain || null; }

/* ---- commands ---------------------------------------------------------- */

const COMMANDS = {};
const HELP = [];
function command(name, usage, line, run, { yours = false, hidden = false } = {}) { COMMANDS[name] = { run, yours }; if (!hidden) HELP.push([usage, line, yours]); }

command("status", "status", "Is this copy up to date, and where the network stands right now", async () => {
  const st = standing(), sd = await seeds(), poc = await N.nextPoc(sd[0]), s = readState();
  const settingUp = !(s.setup && s.setup.launched), time = timeToJoin(poc);
  const looked = await reminders().catch(() => null);
  const data = { program: st, network: { epoch: poc.epoch, phase: poc.phase, nextProofOfCompute: new Date(Date.now() + poc.etaMs).toISOString(), inMs: Math.round(poc.etaMs), gonka: gonkaVersion(),
      timeForASetup: time.verdict, theOneAfter: time.after ? new Date(time.after).toISOString() : null },
    node: s.address || null, instructions: s.instructions || null, counting: countOff() || "on",
    reminders: looked ? { lookedAt: new Date(looked.at).toISOString(), nodes: looked.nodes.map((n) => ({ address: n.address, level: n.level, notices: n.notices })) } : null };
  if (JSON_OUT) return out(JSON.stringify(data, null, 2));
  out(`Gonka Host Skill ${VERSION}, by GNOT` + (st.tooOld ? "   ** TOO OLD: run `gnot update` before anything else **" : st.behind ? `   (a newer one is out: ${st.latest}; run \`gnot update\`)` : "   up to date"));
  const ins = s.instructions;
  out(`Instructions (GONKA.md): ${!ins ? "not checked yet; run `gnot update`" : ins.from === "GNOT" ? `as of ${ins.asOf} (checked ${ins.checked || ins.asOf})` : `the copy that came with this folder (checked ${ins.checked || ins.asOf}: nothing newer is published)`}`);
  out("");
  out(`Epoch ${poc.epoch}, ${poc.phase === "Inference" ? "serving inference" : poc.phase}`);
  out(`Next Proof of Compute in ${span(poc.etaMs)}: ${when(Date.now() + poc.etaMs)}`);
  if (settingUp) { out("A node can only join at a Proof of Compute."); for (const l of time.lines) out(l); }
  out("");
  const cmp = K.get().compat || null, checked = (K.get().checkedAgainst || {}).chain;
  const ver = (x) => { const m = String(x || "").match(/(\d+)\.(\d+)\.(\d+)/); return m ? [+m[1], +m[2], +m[3]] : null; };
  const liveV = cmp && ver(typeof cmp.chain === "string" ? cmp.chain : cmp.chain && (cmp.chain.version || cmp.chain.release)), mineV = ver(checked);
  if (liveV && mineV && ((liveV[0] - mineV[0]) || (liveV[1] - mineV[1]) || (liveV[2] - mineV[2])) > 0) {
    out(`** Gonka has changed since this copy was last checked: the network runs ${gonkaVersion()}, this copy was checked against ${checked}. **`);
    out("A setup may stop halfway or leave something out, and a rented server costs money while it waits. Run `gnot update`; if nothing newer comes, tell the person before they rent.");
    out("");
  }
  if (cmp && cmp.upgrade) { out(`Gonka has scheduled an upgrade to ${cmp.upgrade}. A node set up just before an upgrade may need attention right after it.`); out(""); }
  const mine = followed();
  out(mine.length > 1 ? `This folder follows ${mine.length} nodes (\`gnot node\` lists them; the main one is ${mine[0].address}).`
    : s.address ? `The node this folder follows: ${s.address}   (gnot node status, gnot checkup, gnot watch; gnot node forget stops following it)`
    : "No node is followed yet. To look at any node once: gnot checkup gonka1…   To follow one every day: gnot node gonka1…");
  // What needs a look, said first thing in every session: an AI only speaks while its chat is open.
  if (looked) {
    const open = looked.nodes.flatMap((n) => n.notices.filter((x) => x.level >= 1).map((x) => ({ n, x })));
    out("");
    if (!open.length) out(`Nothing needs a look${mine.length > 1 ? " on any of them" : ""} (looked ${looked.fresh || Date.now() - looked.at < 90000 ? "just now" : span(Date.now() - looked.at) + " ago"}).`);
    else {
      out(`NEEDS A LOOK (looked ${looked.fresh || Date.now() - looked.at < 90000 ? "just now" : span(Date.now() - looked.at) + " ago"}). Tell the person, first thing:`);
      for (const { n, x } of open) { if (mine.length > 1) out(`  ${(mine.find((m) => m.address === n.address) || {}).name || short(n.address)}:`); for (const l of Notices.lines(x)) out(l); }
    }
  } else if (mine.length) out("\nWhat needs a look could not be read just now: gnot watch");
  if (mine.length && !(s.schedule && s.schedule.on)) out("\nReminders reach the person only while this chat is open. To have this computer look by itself every 15 minutes and show a notice on the desktop: gnot schedule");
});

/**
 * Is there time to set a node up before the next Proof of Compute? Said as a fact and as the person's choice, never as
 * a refusal: two to three hours before is what is recommended; under two hours there is not much time, and they may
 * still go ahead.
 */
function timeToJoin(poc) {
  const hours = poc.etaMs / 3600000, took = K.get().setupTook || null, lines = [];
  const after = poc.totalBlocks && poc.secPerBlock ? Date.now() + poc.etaMs + poc.totalBlocks * poc.secPerBlock * 1000 : null;
  const verdict = hours >= 3 ? "early" : hours >= 2 ? "recommended window" : "not much time";
  if (hours >= 3) lines.push("A setup is best started two to three hours before one. That is still more than three hours away: a server rented now costs money while it waits.");
  else if (hours >= 2) lines.push("A setup is best started two to three hours before one, and this one is inside that window. Whether to start now is the person's choice.");
  else lines.push("A setup is best started two to three hours before one. This one is under two hours away, so there is not much time. The person can still go ahead: the choice is theirs. Say this once, then do as they choose.");
  if (took && hours < 3) lines.push(took);
  if (after && hours < 3) lines.push(`If this one is missed, the node joins at the one after, about ${when(after)}, and a rented server costs money while it waits.`);
  return { verdict, lines, after };
}

/* ---- reminders ---------------------------------------------------------- */

const noticesFile = () => path.join(HOME, "notices.json");
function keptNotices() { try { return JSON.parse(fs.readFileSync(noticesFile(), "utf8")); } catch (_) { return null; } }
/** What every followed node needs a look at: the last look when it is under half an hour old, a new one otherwise. */
async function reminders() {
  const mine = followed();
  if (!mine.length) return null;
  const kept = keptNotices();
  const same = kept && Array.isArray(kept.nodes) && kept.nodes.length === mine.length && mine.every((m) => kept.nodes.some((n) => n.address === m.address));
  if (same && Date.now() - kept.at < 30 * 60 * 1000) return { ...kept, fresh: false };
  if (mine.length > 3) return same ? { ...kept, fresh: false } : null;             // many nodes: `gnot watch` looks at them all
  const nodes = [];
  for (const m of mine) nodes.push(await watchOne(m.address));
  return keepNotices(nodes);
}
function keepNotices(nodes) {
  const kept = keptNotices() || {}, at = Date.now();
  const data = { at, nodes: nodes.map((n) => ({ address: n.address, level: n.level, headline: n.lines[0], notices: n.notices })), shown: kept.shown || {}, phone: kept.phone || {} };
  try { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(noticesFile(), JSON.stringify(data, null, 1)); } catch (_) { /* a look that cannot be kept is still a look */ }
  return { ...data, fresh: true };
}
/** A notice on the desktop for what is new: the same thing is not shown again within a day (within an hour when the epoch's pay is at stake). */
function notifyNew(nodes) {
  const kept = keptNotices() || { shown: {} }, shown = kept.shown || {}, now = Date.now();
  const due = nodes.flatMap((n) => n.notices.filter((x) => x.level >= 1 && now - (shown[x.key] || 0) > (x.level >= 2 ? 60 : 24 * 60) * 60 * 1000).map((x) => ({ n, x })));
  if (!due.length) return 0;
  const worst = due.reduce((a, d) => Math.max(a, d.x.level), 0), first = due.sort((p, q) => q.x.level - p.x.level)[0];
  const who = (a) => (followed().find((m) => m.address === a) || {}).name || short(a);
  More.notify(worst >= 2 ? "Gonka: a node needs a look now" : "Gonka: a node needs a look",
    `${who(first.n.address)}: ${first.x.title}.${due.length > 1 ? " And " + (due.length - 1) + " more." : ""} Ask your AI, or run: ${RUN} watch`);
  for (const d of due) shown[d.x.key] = now;
  for (const k of Object.keys(shown)) if (now - shown[k] > 8 * 24 * 60 * 60 * 1000) delete shown[k];
  try { fs.writeFileSync(noticesFile(), JSON.stringify({ ...(keptNotices() || {}), shown }, null, 1)); } catch (_) { /* shown once more at worst */ }
  return due.length;
}

/**
 * The same things to the person's phone, when one is connected (`gnot phone`): what needs a look, each at most once a
 * day, and one line when an epoch is paid. Several things go in one message. What could not be sent is tried again at
 * the next look. Returns how many things were sent.
 */
async function phoneNew(nodes) {
  const box = late.phone ? late.phone() : null, st = box ? box.status() : null;
  if (!st || !st.ready) return 0;
  const kept = keptNotices() || {}, sent = kept.phone || {}, now = Date.now(), DAY = 24 * 60 * 60 * 1000;
  const who = (a) => (followed().find((m) => m.address === a) || {}).name || short(a);
  const due = [];
  for (const n of nodes) {
    for (const x of n.notices) if (x.level >= 1 && now - (sent[x.key] || 0) > DAY) due.push({ key: x.key, level: x.level, text: `${who(n.address)}: ${x.title}.${x.text ? " " + x.text : ""}${x.todo ? "\nWhat to do: " + x.todo : ""}` });
    if (n.paid && st.paid !== false && !sent[n.address + "|paid|" + n.paid.epoch]) due.push({ key: n.address + "|paid|" + n.paid.epoch, level: 0, text: `${who(n.address)}: ${paidText(n.paid)}` });
  }
  if (!due.length) return 0;
  due.sort((p, q) => q.level - p.level);
  try { await box.send(due.map((d) => d.text).join("\n\n")); } catch (e) { note("The phone could not be reached: " + e.message); return 0; }
  for (const d of due) sent[d.key] = now;
  for (const k of Object.keys(sent)) if (now - sent[k] > 40 * DAY) delete sent[k];
  try { fs.writeFileSync(noticesFile(), JSON.stringify({ ...(keptNotices() || {}), phone: sent }, null, 1)); } catch (_) { /* sent once more at worst */ }
  return due.length;
}
/** What the newest epoch paid a node, in one line (monitor.paidLine). */
function paidText(p) {
  const gnk = (n) => (n < 10 ? Words.num(n, 2) : Words.num(Math.round(n))) + " GNK";       // a small pay keeps its digits
  if (!(p.paid > 0)) return `Epoch ${p.epoch} paid it nothing. Its weight was worth about ${gnk(p.worth || p.lost)}. \`gnot checkup\` says why.`;
  if (!p.worth) return `Epoch ${p.epoch} paid it ${gnk(p.paid)}.`;
  const part = Math.min(1, p.paid / p.worth);
  return `Epoch ${p.epoch} paid it ${gnk(p.paid)}: ${pct(part, 0)} of what its weight was worth.` + (part < 0.995 ? " `gnot checkup` shows what took the rest." : "");
}

command("checkup", "checkup [address]", "The Checkup & Optimizer: what the node made, what it missed and to what, and what to do, biggest first", async () => {
  const sub = args[1];
  const address = addressFrom(sub);
  const report = await checkupReport(address);
  count("checkup");                                           // not waited for, and never which node
  if (JSON_OUT) return out(JSON.stringify(report.data, null, 2));
  out(report.text);
  if (flags.has("--save")) out("\nSaved: " + saveReport(report));
  // The same Checkup as a page that looks like the Checkup in the GNOT app: what a person looks at.
  const page = await writePage([report], followed().some((n) => n.address === address) ? "checkup" : "checkup-" + address.slice(-6)).catch((e) => { note("The page could not be made: " + e.message); return null; });
  if (page) {
    out(`\nTHE CHECKUP AS A PAGE, for the person to look at: ${page}`);
    if (flags.has("--open")) out(openFile(page) ? "It was opened in the browser." : "It could not be opened from here: tell the person where it is.");
    else out("When the person asks to see their Checkup & Optimizer, open that page for them (`gnot checkup --open` does it), or tell them where it is. The text above is for you.");
  }
});

command("report", "report [address] [--open]", "The Checkup & Optimizer on one page, to print or save as a PDF and hand on: what the node was paid, what it missed, how it has gone since, what comes next", async () => {
  const address = addressFrom(args[1]);
  const r = await checkupReport(address);
  count("checkup");                                           // a Checkup was worked out; not waited for, and never which node
  const Page = require("./page");
  const s = readState();
  const label = (followed().find((n) => n.address === address) || {}).name || "";
  const html = Page.report({ node: { address, name: label, d: r.overview, start: (s.start || {})[address] || null }, madeAt: Date.now() });
  if (!html) throw new Error("There is no Checkup & Optimizer for this node to make a report from: it is not in the running epoch. `gnot checkup` says what the records hold about it.");
  const dir = path.join(HOME, "reports");
  fs.mkdirSync(dir, { recursive: true });
  const name = followed().some((n) => n.address === address) && followed().length === 1 ? "report" : "report-" + address.slice(-6);
  const file = path.join(dir, name + ".html");
  fs.writeFileSync(file, html);
  fs.writeFileSync(path.join(dir, `${name}-${today()}.html`), html);       // one a day is kept, to look back
  out(`THE REPORT, one page for the person to print or save as a PDF and hand on: ${file}`);
  out("It holds the same figures as the Checkup & Optimizer: paid, missed and to what, how it has gone since this folder first followed the node, what changed on it, and what it can do now.");
  if (flags.has("--open")) out(openFile(file) ? "It was opened in the browser. To print it or save it as a PDF: Ctrl+P (on a Mac, Cmd+P)." : "It could not be opened from here: tell the person where it is.");
  else out("Open it for the person (`gnot report --open` does it), or tell them where it is. In the browser, Ctrl+P (on a Mac, Cmd+P) prints it or saves it as a PDF.");
});

/** Open a file with whatever this computer opens it with. Nothing is sent anywhere: it is a file on this computer. */
function openFile(file) {
  try {
    const { spawn } = require("child_process");
    const [cmd, argv] = process.platform === "win32" ? ["cmd.exe", ["/c", "start", "", file]] : process.platform === "darwin" ? ["open", [file]] : ["xdg-open", [file]];
    spawn(cmd, argv, { detached: true, stdio: "ignore", windowsHide: true }).unref();
    return true;
  } catch (_) { return false; }
}

/**
 * The Checkup of one or several nodes as one page (page.js): the app's own markup and styles, the reminders on top,
 * every host of the network at the end. Written into my-node/reports; nothing on it is sent anywhere.
 */
async function writePage(reports, name) {
  const Page = require("./page");
  const sd = await seeds(), s = readState(), nodes = [], notices = [];
  for (const r of reports) {
    const label = (followed().find((n) => n.address === r.address) || {}).name || "";
    nodes.push({ address: r.address, name: label, d: r.overview, start: (s.start || {})[r.address] || null });
    const again = ((r.overview && r.overview.attention) || []).filter((x) => x.code === "choice-lapsed" || x.code === "no-choice").map((x) => x.model);
    const suggest = again.length && late.suggest ? await late.suggest(sd, r.address, again).catch(() => ({})) : {};
    for (const n of Notices.forNode(r.overview || {}, { suggest }).filter((x) => x.level >= 1)) {
      notices.push({ level: n.level >= 2 ? "bad" : "warn", title: (reports.length > 1 ? (label || short(r.address)) + ": " : "") + n.title, text: n.text, todo: runnable(n.todo).replace(/`/g, "") });
    }
  }
  // every host without its name; only the nodes on this page (the person's own) carry theirs
  const network = await M.checkupNetwork(sd, { mine: reports.map((r) => r.address) }).catch(() => null);
  const first = reports[0].overview || {};
  const html = Page.build({ version: VERSION, madeAt: Date.now(), epoch: first.epoch ? first.epoch.list || first.epoch.index : null, notices, nodes, network });
  const dir = path.join(HOME, "reports");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name + ".html");
  fs.writeFileSync(file, html);
  fs.writeFileSync(path.join(dir, `${name}-${today()}.html`), html);      // one a day is kept, to look back
  return file;
}

command("watch", "watch [address|name] [--notify]", "Every followed node, right now: anything that costs GNK or is about to, with what to do (ends with code 2 when one needs a look now, 1 when something needs doing; --notify also shows a notice on the desktop)", async () => {
  const all = args[1] ? [addressFrom(args[1])] : followed().map((n) => n.address);
  if (!all.length) addressFrom();                                   // says how to follow one
  const each = [];
  for (const a of all) { const r = await watchOne(a); each.push(r); if (!JSON_OUT) { out(r.lines.join("\n")); if (all.length > 1) out(""); } }
  const worst = each.reduce((a, r) => Math.max(a, r.level), 0);
  if (!args[1]) keepNotices(each);                                  // what `gnot status` says first thing in the next session
  if (JSON_OUT) out(JSON.stringify(all.length > 1 ? { level: worst, nodes: each } : each[0], null, 2));
  if (flags.has("--notify")) { notifyNew(each); await phoneNew(each); }
  process.exitCode = worst >= 2 ? 2 : worst === 1 ? 1 : 0;
});

async function watchOne(address) {
  const sd = await seeds();
  const d = await M.overview(sd, address, { epochs: 7, own: !!yoursBy(address) });      // somebody else's node: the plain notices only
  const c = d.checkup || {}, live = (c.todo || []).filter((m) => /^live-/.test(m.kind)), W = words();
  const name = (followed().find((n) => n.address === address) || {}).name || "";
  const notices = [];
  // while the epoch runs: the two lines that cost the whole epoch, in the Checkup's own words
  for (const m of live) {
    const amount = Words.plain(W.chkAmount(m)), steps = (W.chkDo(m, d) || []).map((x) => Words.plain(x));
    notices.push({ level: Math.max(1, c.now ? c.now.level : 1), key: address + "|" + m.kind, code: m.kind, title: W.chkTitle(m) + (amount ? " (" + amount + ")" : ""), text: Words.plain(W.chkText(m)), todo: steps.length ? steps.join(" ") : "" });
  }
  // a choice that has to be made again comes with a host to hand it to
  const again = (d.attention || []).filter((x) => x.code === "choice-lapsed" || x.code === "no-choice").map((x) => x.model);
  const suggest = again.length && late.suggest ? await late.suggest(sd, address, again).catch(() => ({})) : {};
  for (const n of Notices.forNode(d, { suggest })) notices.push(n);
  notices.sort((p, q) => q.level - p.level);
  const level = notices.reduce((a, n) => Math.max(a, n.level), 0);
  const lines = [`Node ${name ? '"' + name + '" ' : ""}${short(address)}: ${Notices.standingLine(d)}.`];
  for (const n of notices.filter((x) => x.level >= 1)) lines.push(...Notices.lines(n, ""));
  const againLine = notices.some((x) => x.code === "remeasure-low") ? "" : W.chkAgainLine(c.remeasured || null);    // said above, with the time
  if (againLine) lines.push(againLine.replace(/ The table .*$/, ""));
  const rm = c.remeasured;
  if (rm && rm.events && rm.events.length && rm.confirmed !== null && rm.confirmed < 0.995) lines.push(`So far this epoch is paid on ${pct(Math.min(1, rm.confirmed))} of its weight. An epoch is paid on its worst re-check`
    + (c.host && c.host.fullDay ? `: about ${gnk((1 - Math.min(1, rm.confirmed)) * c.host.fullDay)} of this epoch is gone already.` : "."));
  const hw = d.hardware || {};
  if (hw.stale) lines.push("Its server does not answer; what the network lists is what each machine last reported.");
  if (level === 0) lines.push(d.standing && d.standing.inEpoch ? "Nothing is close to costing the epoch, and nothing needs doing." : "Nothing needs doing.");
  return { address, name, level, lines, notices, paid: d.paid || null };
}

command("daily", "daily [--notify]", "The every-day run: bring the instructions up to date, make today's Checkup & Optimizer page (my-node/reports/checkup.html), and look at every followed node", async () => {
  if (!process.env.GNOT_FRESH_START) await COMMANDS.update.run().catch((e) => note("update: " + e.message));
  // An update that replaced the program: the rest of today's run is the new program's to do, so it is started afresh
  // (once: the fresh start does not look for an update again).
  if (programChanged) {
    const again = require("child_process").spawnSync(process.execPath, [...process.execArgv, process.argv[1], ...argv], { stdio: "inherit", windowsHide: true, env: { ...process.env, GNOT_FRESH_START: "1" } });
    process.exitCode = typeof again.status === "number" ? again.status : 1;
    return;
  }
  const all = followed();
  if (!all.length) return out("No node kept yet, so there is no Checkup & Optimizer to write. Once you have one: gnot node gonka1…");
  // The Checkup & Optimizer is made for the person's own nodes; any other followed node is still looked at below.
  const mine = all.filter((n) => yoursBy(n.address)), others = all.filter((n) => !yoursBy(n.address));
  for (const n of others) out(`${n.name || short(n.address)} is followed, and has not been shown to be the person's own node: it is looked at below, and no Checkup & Optimizer is made for it (${RUN} node prove ${n.address}).`);
  const reports = [];
  for (const n of mine) {
    const report = await checkupReport(n.address);
    reports.push(report);
    out(`Today's Checkup${mine.length > 1 ? " of " + (n.name || short(n.address)) : ""}, as text: ` + saveReport(report, mine.length > 1 ? n.address : ""));
  }
  const page = reports.length ? await writePage(reports, "checkup").catch((e) => { note("The page could not be made: " + e.message); return null; }) : null;
  if (page) out(`Today's Checkup & Optimizer as a page, for the person to look at: ${page}`);
  if (reports.length) count("checkup");
  out("");
  args.length = 1;                                                    // every followed node
  const shownBefore = flags.has("--notify") ? Object.keys((keptNotices() || {}).shown || {}).length : 0;
  await COMMANDS.watch.run();
  // Once a day, when the Checkup has things the node can do, a notice says so (unless one about something more
  // pressing was just shown).
  if (flags.has("--notify") && page && Object.keys((keptNotices() || {}).shown || {}).length === shownBefore) {
    const W = words();
    const open = reports.flatMap((r) => W.chkFindings((r.overview && r.overview.checkup) || {}, r.overview).can.filter((x) => !x.live && x.m).map((x) => x.title));
    if (open.length) More.notify("Gonka: today's Checkup and Optimizer is ready", `${open.length === 1 ? "One thing" : open.length + " things"} your node can do, biggest first: ${open[0]}. Ask your AI to show the Checkup and Optimizer, or open my-node/reports/checkup.html`);
  }
});

/* ---- update: the folder brings its own files up to date ---------------- */

const LIST = "program/files.json";                  // the folder's own list of itself (scripts/build-folder.js)
const sha256Of = (body) => crypto.createHash("sha256").update(body).digest("hex");
const haveOf = (rel) => { try { return sha256Of(fs.readFileSync(path.join(FOLDER, rel))); } catch (_) { return ""; } };
// A file's place: inside this folder, by a plain name, never upward, and never in what the person keeps (my-node).
const placeOk = (p, names) => typeof p === "string" && names.test(p) && !p.includes("..") && !/^\//.test(p) && !/^my-node(\/|$)/i.test(p);
const OWN_PLACE = /^[\w.\-/]+$/, PACKAGE_PLACE = /^[\w.\-/@]+$/;          // an outside package's folder may start with @
// The rest of a published copy sits beside its list, at one fixed commit of one of GNOT's own repositories on GitHub.
const COPY_AT = /^https:\/\/raw\.githubusercontent\.com\/gonkanetworkonboardinghub\/[\w.-]+\/[0-9a-f]{40}\/$/;
const listOfCopy = (text) => { try { const l = JSON.parse(text); return Array.isArray(l.files) ? l.files.filter((f) => f && typeof f.path === "string") : []; } catch (_) { return []; } };
/** Which files, said shortly: the documents by name, the rest counted. */
function changedWords(paths) {
  const packs = paths.filter((p) => p.startsWith("program/node_modules/")), prog = paths.filter((p) => p.includes("/") && !p.startsWith("program/node_modules/"));
  const parts = paths.filter((p) => !p.includes("/"));
  if (prog.length) parts.push(`${prog.length} ${prog.length === 1 ? "file" : "files"} of the program`);
  if (packs.length) parts.push(`${packs.length} ${packs.length === 1 ? "file" : "files"} of the outside packages it runs on`);
  return parts.join(", ");
}
let programChanged = false;                         // an update in this run replaced the program: `daily` starts afresh

command("update", "update", "Bring GONKA.md and this program up to date (it asks GNOT what changed)", async () => {
  const st = standing(), k = K.get(), pub = k.folder || null;
  // The source GNOT is written in has no copy to bring up to date: its files are not the folder's.
  if (!BUILT) return note("update: this is GNOT's source, not the folder as people get it. Nothing to bring up to date here.");
  const tooOldWords = (why) => `This copy (${VERSION}) is older than the oldest one still supported (${st.minSupported})${why}. Get the folder again from GNOT's website: ${(K.get().docs || {}).website || ""}`;
  if (!pub || !Array.isArray(pub.files) || !pub.files.length) {
    keep((s) => { s.instructions = { asOf: null, from: "this copy", checked: today() }; s.lastUpdateCheck = Date.now(); });
    return out(st.tooOld ? tooOldWords("") : "Checked: nothing newer than this copy is published.");
  }
  const fetched = async (rel, url, want) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`${rel}: the download answered ${res.status}. Nothing was changed.`);
    const body = Buffer.from(await res.arrayBuffer());
    if (sha256Of(body) !== want) throw new Error(`${rel}: what came is not the file GNOT published. Nothing was changed.`);
    return body;
  };
  // GNOT's own files: each named in what GNOT publishes, with its fingerprint.
  const got = [];
  for (const f of pub.files) {
    // (an entry that lost its name or its address is one the Skill's own check of the list did not take: src/knowledge.js)
    if (!placeOk(f.path, OWN_PLACE) || typeof f.url !== "string" || !/^[0-9a-f]{64}$/.test(String(f.sha256))) throw new Error("the list of files names a place outside this folder, or outside GNOT's own places: " + (f.path || f.url || "(no name)") + ". Nothing was changed.");
    if (haveOf(f.path) === f.sha256) continue;
    got.push([f.path, await fetched(f.path, f.url, f.sha256)]);
  }
  // The rest of the copy (the outside packages the program runs on) is named by the newer copy's own list of itself.
  // That list is one of the files above, so its fingerprint came from GNOT, and every file it names is checked
  // against it. A file this copy's list names and the newer one's no longer does is put aside.
  const listed = pub.files.find((f) => f.path === LIST);
  let gone = [];
  if (listed && listed.url.endsWith("/" + LIST) && COPY_AT.test(listed.url.slice(0, -LIST.length))) {
    const at = listed.url.slice(0, -LIST.length), named = new Set(pub.files.map((f) => f.path));
    const mine = (() => { try { return fs.readFileSync(path.join(FOLDER, LIST), "utf8"); } catch (_) { return ""; } })();
    const fresh = got.find((g) => g[0] === LIST);
    const newer = listOfCopy(fresh ? fresh[1].toString("utf8") : mine);
    for (const f of newer) {
      if (named.has(f.path)) continue;
      if (!placeOk(f.path, PACKAGE_PLACE) || !/^[0-9a-f]{64}$/.test(String(f.sha256))) throw new Error("the newer copy's list of itself names a place outside this folder: " + f.path + ". Nothing was changed.");
      if (haveOf(f.path) === f.sha256) continue;
      got.push([f.path, await fetched(f.path, at + f.path, f.sha256)]);
    }
    if (newer.length) {
      const still = new Set([...named, ...newer.map((f) => f.path)]);
      gone = listOfCopy(mine).map((f) => f.path).filter((p) => placeOk(p, PACKAGE_PLACE) && !still.has(p) && fs.existsSync(path.join(FOLDER, p)));
    }
  }
  const names = got.map((g) => g[0]);
  // `gnot update --look` says what would change and changes nothing: for a person who wants to see first.
  if (flags.has("--look")) {
    if (!got.length && !gone.length) return out("Already up to date: nothing would change.");
    out(`A newer copy is published (as of ${pub.asOf || "?"}${pub.version && pub.version !== VERSION ? ", version " + pub.version : ""}).`);
    if (got.length) out(`These files would change: ${changedWords(names)}\n  ${names.join("\n  ")}`);
    if (gone.length) out(`These are no longer part of the Skill and would be put aside:\n  ${gone.join("\n  ")}`);
    if (pub.notes) out("What changed, in GNOT's words: " + pub.notes);
    return out("Nothing was changed. To take it: gnot update");
  }
  keep((s) => { s.instructions = { asOf: pub.asOf || today(), from: "GNOT", checked: today() }; s.lastUpdateCheck = Date.now(); });
  if (!got.length && !gone.length) return out(st.tooOld ? tooOldWords(", and the files GNOT publishes are the ones it already has") : "Already up to date.");
  // Every file has proved itself. They are written beside what this copy keeps first, and then put in place with one
  // quick move each: a cut connection or a full disk leaves the folder as it was.
  const keepDir = path.join(HOME, "previous", today()), stage = path.join(HOME, "update-incoming");
  const move = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); try { fs.renameSync(from, to); } catch (_) { fs.copyFileSync(from, to); fs.rmSync(from, { force: true }); } };
  fs.rmSync(stage, { recursive: true, force: true });
  for (const [rel, body] of got) { const p = path.join(stage, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); }
  // The file that says which version this copy is goes last: an update that was cut off still reads as the older
  // version, and the next `gnot update` finishes it.
  const last = (rel) => Number(rel === "program/package.json");
  for (const rel of [...names].sort((a, b) => last(a) - last(b))) {
    const target = path.join(FOLDER, rel), staged = path.join(stage, rel);
    let marks = rel === "gnot" ? 0o755 : null;            // the launcher must stay one that Mac and Linux will run
    // The files as they were are kept, so anyone can see exactly what an update changed.
    try { if (fs.existsSync(target)) { marks = fs.statSync(target).mode & 0o777; const old = path.join(keepDir, rel); fs.mkdirSync(path.dirname(old), { recursive: true }); if (!fs.existsSync(old)) fs.copyFileSync(target, old); } } catch (_) { /* the update still goes on */ }
    if (marks !== null) { try { fs.chmodSync(staged, marks); } catch (_) { /* a system without such marks */ } }
    move(staged, target);
  }
  for (const rel of gone) {
    try { const old = path.join(keepDir, rel); if (fs.existsSync(old)) fs.rmSync(path.join(FOLDER, rel), { force: true }); else move(path.join(FOLDER, rel), old); } catch (_) { /* it stays where it is */ }
  }
  fs.rmSync(stage, { recursive: true, force: true });
  programChanged = names.some((p) => p.startsWith("program/"));
  const nowIs = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version; } catch (_) { return VERSION; } })();
  if (got.length) out(`Brought up to date${nowIs !== VERSION ? `, from ${VERSION} to ${nowIs}` : ""}: ${changedWords(names)}`);
  if (gone.length) out(`No longer part of the Skill, and put aside: ${gone.join(", ")}`);
  if (pub.notes) out("What changed, in GNOT's words: " + pub.notes);
  out(`The files as they were are kept in my-node/previous/${today()}, to compare. Tell the person that the folder was brought up to date and what changed.`);
  if (programChanged) out("The program itself changed: every command from here on runs the new one.");
});

command("facts", "facts", "The live facts to decide on before any money is spent: what a server must have, what each setup mines and what renting it costs, what the wallet needs", async () => {
  const k = K.get(), sd = await seeds();
  const [poc, est, repo, paying, fees, coll] = await Promise.all([N.nextPoc(sd[0]), require(path.join(ROOT, "src", "services", "earnings.js")).estimate().catch(() => null),
    N.repoGpuConfigs().catch(() => []), N.payingModels(sd[0]).catch(() => []), M.typicalFees().catch(() => null), N.recommendCollateral(sd[0], null).catch(() => null)]);
  const rent = est ? await require(path.join(ROOT, "src", "services", "rentals.js")).estimate(est).catch(() => null) : null;
  // every setup Gonka has a ready-made configuration for, the ones the network pays for today first
  const notes = new Map((k.curatedConfigs || []).map((c) => [c.model + "|" + c.gpuClass + "|" + c.gpuCount, c.note || ""]));
  const variant = (file) => (/nvfp4/i.test(String(file || "")) ? "nvfp4" : "");
  const setups = (repo || []).filter((c) => c.gpuClass).map((c) => ({ model: c.model, gpu: c.gpuClass, gpus: c.gpuCount, file: c.file, variant: variant(c.file), paidNow: paying.includes(c.model), note: notes.get(c.model + "|" + c.gpuClass + "|" + c.gpuCount) || "" }))
    .sort((a, b) => Number(b.paidNow) - Number(a.paidNow) || a.model.localeCompare(b.model) || a.gpu.localeCompare(b.gpu));
  // What each setup GNOT can set up mines, as the network measured it, next to the cheapest dedicated server that has
  // everything a node needs right now (the same figures as the app's "Mine or buy"). GPUs GNOT has no setup for are left out.
  const offers = new Map();
  for (const p of (rent && rent.providers) || []) for (const row of p.rows || []) {
    const key = row.gpuClass + "|" + row.gpuCount, b = row.best;
    if (b && (!offers.has(key) || b.pricePerHour < offers.get(key).perHour)) offers.set(key, { perHour: b.pricePerHour, provider: b.provider || p.name, region: b.region || "", site: p.site || "" });
  }
  const mining = ((est && est.configs) || []).filter((c) => c.deployable !== false && c.gnkPerDay > 0).map((c) => {
    const o = offers.get(c.gpuClass + "|" + c.gpuCount) || null;
    return { setup: `${c.gpuCount}x ${c.gpuClass}`, model: String(c.model).split("/").pop(), gnkPerDay: Math.round(c.gnkPerDay), usdPerDay: c.usdPerDay != null ? Number(c.usdPerDay.toFixed(2)) : null,
      miningBeatsBuyingUnderPerHour: c.breakEvenPerHour != null ? Number(c.breakEvenPerHour.toFixed(2)) : null,
      cheapestDedicatedPerHour: o ? Number(o.perHour.toFixed(2)) : null, provider: o ? o.provider : null, region: o ? o.region : null,
      usdPerDayAfterRent: o && c.usdPerDay != null ? Number((c.usdPerDay - o.perHour * 24).toFixed(2)) : null };
  }).sort((a, b) => b.gnkPerDay - a.gnkPerDay);
  // what the wallet needs: the same arithmetic as the app's wallet step
  const need = Setup.walletNeeds(fees), feeHigh = need.high, feeTypical = need.typical, wantsNgonka = need.fees;
  const usd = (n) => "$" + Number(n).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const g3 = (ngonka) => (ngonka / 1e9).toLocaleString("en", { maximumFractionDigits: 3 });
  const data = {
    asOf: new Date().toISOString(), gonka: gonkaVersion(), chain: k.chainId,
    server: { cuda: `${k.requirements.cudaMain} (or ${k.requirements.cudaMin})`, nvidiaDriver: k.requirements.driverMain + "+", cpuCores: k.requirements.networkNode.cpuCores,
      diskGB: k.requirements.networkNode.diskGB, memory: `at least ${k.requirements.mlNodeRamToVramRatio} x the GPUs' memory`, ports: k.ports, dedicated: "never spot, interruptible or preemptible" },
    setups,
    mining: est ? { epoch: est.epoch.index, gnkPriceUsd: est.price && est.price.usd, basis: "the work machines proved this epoch, at what the last finished epochs paid", setups: mining } : null,
    wallet: { toRegisterGnk: 0.001, sendToBeSafeGnk: (Number(k.setupNgonka) || 0) / 1e9, enoughForRegisteringAndFirstFeesGnk: wantsNgonka / 1e9,
      feesPerEpochTypicalGnk: feeTypical ? feeTypical / 1e9 : null, feesPerEpochMostGnk: feeHigh ? feeHigh / 1e9 : null, guideReserveGnk: Number(k.feeStartGnk) || null, guide: (k.docs || {}).walletGuide || null,
      collateralForTheLargestNodeTodayGnk: coll && coll.depositNgonka > 0 ? coll.depositNgonka / 1e9 : null },
    rewardRelease: est && est.vesting && est.vesting.epochs > 0 ? { slices: est.vesting.epochs, days: Math.round(est.vesting.days) } : null,
    nextProofOfCompute: { at: new Date(Date.now() + poc.etaMs).toISOString(), inMs: Math.round(poc.etaMs), epoch: poc.epoch }
  };
  if (JSON_OUT) return out(JSON.stringify(data, null, 2));
  out(`Gonka ${data.gonka || "?"} on chain ${data.chain}. Next Proof of Compute in ${span(poc.etaMs)} (${when(Date.now() + poc.etaMs)}).`);
  out("\nA SERVER NEEDS");
  out(`  GPUs of a setup below · a DEDICATED server (${data.server.dedicated}) · memory ${data.server.memory}`);
  out(`  ${data.server.diskGB} GB of disk · ${data.server.cpuCores}+ CPU cores · Linux with an NVIDIA driver for CUDA ${data.server.cuda} · SSH login as root, or as a user who may use sudo without a password (some providers give the user ubuntu)`);
  out("  ports 8000 and 5000 open to the internet (8443 instead of 8000 when the node uses https)");
  out("\nSETUPS GNOT CAN SET UP (Gonka has a ready-made configuration for each)");
  for (const m of [...new Set(setups.map((x) => x.model))]) {
    const mine = setups.filter((x) => x.model === m);
    out(`  ${m.split("/").pop().padEnd(26)} ${mine.map((x) => x.gpus + "x " + x.gpu + (x.variant ? " [" + x.variant + "]" : "")).join(", ")}${mine[0].paidNow ? "" : "   (the network does not pay for this model today)"}`);
  }
  out("  A whole 8-GPU server runs a setup several times at once (8x H100 = two 4x H100 setups).");
  if (setups.some((x) => x.variant)) out("  [nvfp4] is the same model packed smaller, with a configuration of its own; `gnot setup pick` lists what fits the server.");
  if (data.mining && mining.length) {
    out(`\nWHAT EACH SETUP MINES, AND WHAT RENTING IT COSTS   (epoch ${data.mining.epoch}; GNK is $${Number(data.mining.gnkPriceUsd).toFixed(3)})`);
    out("  setup      model                      GNK a day   worth a day   cheapest dedicated server now   after the rent");
    for (const r of mining) out(`  ${r.setup.padEnd(10)} ${r.model.padEnd(24)} ${Words.num(r.gnkPerDay).padStart(11)}   ${(r.usdPerDay != null ? usd(r.usdPerDay) : "?").padStart(11)}   ${(r.cheapestDedicatedPerHour != null ? "$" + r.cheapestDedicatedPerHour.toFixed(2) + "/h" + (r.provider ? " at " + r.provider : "") : "none with everything a node needs").padEnd(31)} ${r.usdPerDayAfterRent != null ? (r.usdPerDayAfterRent >= 0 ? "+" : "−") + usd(Math.abs(r.usdPerDayAfterRent)) + " a day" : ""}`);
    out("  Mined: the work machines proved this epoch, at what the last finished epochs paid. Rent: providers' own price lists, read now.");
    out("  \"After the rent\" is what a day mines minus what a day of that server costs. Minus means renting costs more than it mines today.");
    out("  Tell the person these figures before they rent anything. They move every epoch.");
    out(est.vesting && est.vesting.epochs > 0 ? `  Mining is not paid out at once: each epoch's reward is released in ${est.vesting.epochs} slices, one per epoch, so it arrives over about ${Math.round(est.vesting.days)} days.`
      : "  Mining is not paid out at once: each epoch's reward is released in slices, one per epoch, over many epochs.");
    out("  Other GPUs earn on the network too, but GNOT has no setup for them, so they are not listed.");
  }
  out("\nWHAT THE WALLET NEEDS   (make the wallet and send the GNK BEFORE renting: a server costs money while it waits)");
  out(`  to register: about 0.001 GNK; send ${g3(Number(k.setupNgonka) || 0)} GNK to be safe`);
  out(feeTypical ? `  to take part: a fee at every Proof of Compute, paid from the wallet. Hosts with one 8-GPU server or less paid about ${g3(feeTypical)} GNK last epoch (the most: ${g3(feeHigh)}).`
    : "  to take part: a fee at every Proof of Compute, paid from the wallet: a little each epoch, more for a bigger node.");
  out(need.measured ? `  enough to register and pay the first fees: about ${g3(wantsNgonka)} GNK.` + (k.feeStartGnk ? ` Gonka's guide suggests keeping about ${k.feeStartGnk} GNK: a reserve that lasts a long time.` : "")
    : `  what hosts really paid could not be read just now: Gonka's guide suggests keeping about ${need.guide} GNK for the fees.`);
  out("  collateral: optional and separate. Without it a fifth of the node's weight counts; `gnot node collateral` suggests an amount."
    + (coll && coll.depositNgonka > 0 ? ` At today's rate it is small: about ${(coll.depositNgonka / 1e9).toLocaleString("en", { maximumFractionDigits: 4 })} GNK would cover a node as large as the network's largest.` : ""));
  out("  " + Setup.HOW_TO_GET + ((k.docs || {}).walletGuide ? " Gonka's wallet guide: " + k.docs.walletGuide : ""));
  out("\nFigures move every epoch. `gnot facts --json` gives the same as data.");
});

command("count", "count [off|on]", "What this copy tells GNOT (that it ran, and that a Checkup & Optimizer was made; nothing about you or your node), and the switch for it", async () => {
  if (args[1] === "off" || args[1] === "on") keep((s) => { s.countOff = args[1] === "off"; });
  const off = countOff();
  const sample = (kind) => JSON.stringify({ kind, install: "<a random number made on this computer>", via: "folder" });
  out(off ? `Nothing is sent: ${off}. What would go otherwise:` : "Two short notes go to GNOT's website, so it can count how many computers use this:");
  out("  when this program runs, at most once an hour:                  " + sample("open"));
  out("  when it works a Checkup & Optimizer out, at most once a day:   " + sample("checkup"));
  out("That is all of it. Nothing about you, your computer or your node: never an address, a key, a server, a name, anything typed, or anything the Checkup & Optimizer found.");
  out("`gnot count off` stops both; `gnot count on` starts them again.");
});

command("help", "help", "This list", async () => showHelp(), { hidden: true });

/* ---- the Checkup, in words --------------------------------------------- */

let wordsBox = null;
// the folder stands without the app: where the app points at its own button, the text names the folder's command
const TEXT_WORDS = {
  "Turn on reminders: GNOT warns while the epoch can still be saved.": "Turn on reminders, to hear of it while the epoch can still be saved: gnot schedule on",
};
function words() {
  if (!wordsBox) {
    wordsBox = Words.load(ROOT);
    wordsBox.t = (key, vars) => Words.fill(Object.prototype.hasOwnProperty.call(TEXT_WORDS, key) ? TEXT_WORDS[key] : key, vars);
  }
  return wordsBox;
}

async function checkupReport(address) {
  if (!yoursBy(address)) throw new Error(notYours(address));
  M.setCheckupDir(path.join(HOME, "checkup"), { hurry: true });
  // the first time takes about a minute: say what is being read
  let said = "";
  const tick = setInterval(() => { const st = M.checkupState(); if (st.working && st.note && st.note !== said) { said = st.note; note("  reading " + st.note + "…"); } }, 2000);
  try {
    const keptFile = path.join(HOME, "checkup", "checkup.json");
    let fresh = false; try { fresh = Date.now() - fs.statSync(keptFile).mtimeMs < 30 * 60 * 1000; } catch (_) { /* never worked out here */ }
    if (!fresh) note(fs.existsSync(keptFile) ? "Bringing the Checkup & Optimizer up to date with the newest epochs…" : "Working the Checkup & Optimizer out from the last 30 finished epochs and each one's machines (a few minutes the first time)…");
    await M.checkupFile({ wait: true });
    if (M.checkupState().working) await new Promise((r) => { const t = setInterval(() => { if (!M.checkupState().working) { clearInterval(t); r(); } }, 1000); });
    // A kept Checkup that was worked out during an earlier epoch is worked out again, however new it is: nothing it
    // says about "this epoch" may come from another one.
    const keptNow = await M.checkupFile({ wait: false }), running = await M.members(await seeds()).catch(() => null);
    if (keptNow && running && running.epoch && keptNow.epoch !== running.epoch) { note(`Epoch ${running.epoch} has started since the Checkup & Optimizer was worked out: bringing it up to date…`); await M.checkupRework(); }
  } finally { clearInterval(tick); }
  const st = M.checkupState();
  if (!st.ready) throw new Error("The Checkup & Optimizer could not be worked out just now" + (st.error ? ": " + st.error : "") + ". Try again in a few minutes.");
  const s = readState(), start = (s.start || {})[address] || null;
  const d = await M.overview(await seeds(), address, { epochs: 30, start, own: true });
  const c = d.checkup || {};
  // "Since you got this folder": the first Checkup of a node this folder follows keeps how it stood that day
  // (decided 2026-12-02: it starts by itself, the same way for everyone, and never from a "done" mark)
  if (!start && c.host && c.window && (s.address === address || followed().some((n) => n.address === address))) {
    const base = Checkup.baseline(c.host, c.window);
    if (base && base.keep !== null) keep((x) => { x.start = x.start || {}; if (!x.start[address]) x.start[address] = { at: new Date().toISOString(), epoch: c.epoch, base, rows: [], place: c.place ? [c.place.place, c.place.of] : null, snap: Checkup.snapshot(c.host), snapEpoch: c.epoch, log: [] }; });
  }
  if (start && c.since && Array.isArray(c.since.rows)) keep((x) => { x.start[address].rows = c.since.rows.slice(-400); });
  // what changed on the node since the last look in an earlier epoch, as the Checkup noticed it (src/services/checkup.js journal)
  if (start && c.journal && c.journal.snap) keep((x) => { Object.assign(x.start[address], { snap: c.journal.snap, snapEpoch: c.journal.snapEpoch, log: c.journal.log || [] }); });
  return { address, overview: d, data: { address, asOf: c.asOf, epoch: c.epoch, window: c.window, host: c.host || null, gone: c.gone || null, now: c.now || null, todo: c.todo || [], couldAdd: c.couldAdd || 0, since: c.since || null, remeasured: c.remeasured || null,
      detail: c.detail || null, place: c.place || null, normalNet: c.normalNet || null },
    text: checkupText(address, d) };
}

function checkupText(address, d) {
  const W = words(), c = d.checkup || {}, h = c.host, L = [];
  L.push(`# Checkup & Optimizer of ${address}`);
  if (!c.window) { L.push("", "No Checkup & Optimizer could be read for this node just now."); return L.join("\n"); }
  L.push(`Epochs ${c.window.from} to ${c.window.to} · worked out ${W.monWhenFull(c.asOf)} · read from the network's own records · times are this computer's own`, "");
  if (!h) {
    const g = c.gone;
    L.push(g ? `This node took part in ${g.epochs} of the last ${c.window.epochs} epochs and is not in the current one. It made ${gnk(g.made)}.` : "The Checkup & Optimizer covers the hosts in the current epoch. This node is not among them.");
    return L.join("\n");
  }
  L.push(`This node: ${Words.num(h.machines || 0)} machines listed now${h.h100 > 0 ? ` (${Words.num(h.h100, h.h100 < 10 ? 1 : 0)} H100 equivalents, from its measured weight)` : ""}, ${pct(h.share || 0, 1)} of the network's weight this epoch, running ${(h.models || []).join(", ") || "no model"}.`);
  L.push(`Not counted yet: ${c.window.to + 1 < c.epoch ? `epoch ${c.window.to + 1} (its pay is still being settled) and ` : ""}epoch ${c.epoch}, which is running now.`, "");
  // As on the page (renderer/checkup.js): what it was paid and what it missed, each with its share of what its
  // weight was worth; what is happening now; this epoch's re-checks; what to do (its figures add up to "Missed,
  // within its reach"); what else could add (estimates); what is fine; what was network-wide; every machine, the
  // one with the most trouble first; the reminders. Each thing stands once, in few words.
  const found = W.chkFindings(c, d), hero = W.chkHeroWords(c, found), pl = c.place || null;
  const name = (k) => (k + ":").padEnd(27);
  const wide = gnk(hero.whole > 0 ? hero.whole : h.made || 0).length, fig = (v) => gnk(v).padStart(wide);      // the figures in one column
  for (const p of hero.parts) {
    const none = p.cls !== "made" && !(p.gnk > 0.5);
    if (p.cls === "normal" && none) continue;                  // nothing was missed network-wide: no line for it
    L.push(name(p.key) + (none ? "nothing".padStart(wide) : fig(p.gnk) + (hero.whole > 0 ? `   ${String(p.share).padStart(5)} of what its weight was worth` : "")) + `   (${p.sub})`);
  }
  if (hero.whole > 0) L.push(name("Its weight was worth") + fig(hero.whole) + "   (paid, plus everything it missed)");
  if (h.h100 > 0) L.push(name("H100 equivalents") + Words.num(h.h100, h.h100 < 10 ? 1 : 0) + "   (its measured weight this epoch, said in H100 GPUs; not a count of GPUs)");
  L.push(name("Place") + (pl ? `${pl.place} of ${pl.of} hosts, the least missed first` : "it took part in too few epochs to compare"));
  if (hero.trend) L.push(name("Last 7 epochs") + `${pct(hero.trend.now, 0)} of its worth paid · the 7 before: ${pct(hero.trend.before, 0)}`);
  L.push("");
  const cell = (x) => (x && typeof x === "object" ? ([String(x.t) + (x.chip ? " [" + x.chip.text + "]" : ""), ...(x.lines || [])].join("; ").replace(/:;/g, ":") + (x.sub ? " (" + x.sub + ")" : "")).replace(/ /g, " ").replace(/‑/g, "-") : String(x));
  const table = (tb) => {
    const rows = [tb.cols.map((col) => col.t), ...tb.rows.filter(Array.isArray).map((r) => r.map(cell))];
    const width = rows[0].map((_, i) => Math.min(46, Math.max(...rows.map((r) => String(r[i] || "").length))));
    for (const r of rows) L.push("     " + r.map((x, i) => (tb.cols[i].n ? String(x).padStart(width[i]) : String(x).padEnd(width[i]))).join("   ").trimEnd());
  };
  // one thing: its name, its figure, one sentence, what to do, then its epochs or machines
  const say = (f, number) => {
    const fig = Words.plain(f.fig);
    L.push(`${number ? number + ". " : f.done ? "✓ " : f.live || f.group === "now" ? "! " : "- "}${f.title}${fig ? "   [" + fig + "]" : ""}`);
    if (f.fact) L.push("   " + Words.plain(f.fact));
    if (f.steps && f.steps.length) { L.push("   What to do:"); f.steps.forEach((s, k) => L.push(`     ${k + 1}. ${Words.plain(s)}`)); }
    if (f.table) table(f.table);
    for (const n of f.notes || []) L.push("   " + Words.plain(n));
    L.push("");
  };
  const things = (list, from) => { let n = from || 0; for (const f of list) say(f, f.live || f.done || f.group === "now" ? 0 : ++n); return n; };

  if (found.now.length) { L.push("## Right now", ""); things(found.now, 0); }

  // this epoch's re-checks, as on the page's line (renderer/checkup.js chkNowWords)
  const nw = W.chkNowWords(d);
  if (nw) {
    L.push(`## This epoch   (${nw.head})`, [nw.result.text, nw.rule].filter(Boolean).join(" "));
    for (const x of nw.rows) {
      const who = x.bad.length ? x.bad.map((b) => `${b.id} ${b.what}${b.said ? " (" + b.said + ")" : ""}`).join("; ") + (x.more ? `; and ${x.more} more` : "") : "failed: the records do not name the machines";
      L.push(`  re-check ${x.n}   ${String(x.when).padEnd(14)} ${x.fail ? who + (x.short > 0.0005 ? `   [${pct(x.short, 1)} of its weight]` : "") : "passed"}`);
    }
    if (nw.unknown) L.push("  " + nw.unknown);
    L.push("");
  }

  const open = found.reach.filter((f) => !f.done);
  L.push(`## What to do${found.reachGnk > 0.5 ? `   (${gnk(found.reachGnk)} missed in ${h.epochs === 1 ? "1 epoch" : h.epochs + " epochs"}, within its reach)` : ""}`, "");
  if (!found.reach.length) L.push("Nothing to do: nothing within its reach was missed in these epochs.", "");
  things(found.reach, 0);
  if (found.more.length) { L.push("## What else could add   (estimates)", ""); things(found.more, open.length); }
  if (found.ok.length) L.push("## Checked, and fine", ...found.ok.map((x) => "  ✓ " + x), "");
  if (found.wide) {
    L.push(`## Network-wide   (${gnk(found.wide.gnk)} · nothing to do)`, "Missed when about half of the hosts or more were hit in the same epoch, and the small cut every host gets.");
    table(found.wide.table);
    L.push("");
  }

  // its machines, every one, the one with the most trouble first; then the fine ones; then the names the node no
  // longer lists (renderer/checkup.js chkMachinesWords)
  const mw = W.chkMachinesWords(c);
  L.push(`## Machines${mw && mw.head ? "   (" + mw.head + ")" : ""}`);
  if (mw && (mw.rows.length || mw.gone.length)) {
    if (mw.renamed && mw.note) L.push(mw.note, "");
    const look = mw.rows.filter((x) => !x.fine), fine = mw.rows.filter((x) => x.fine);
    const list = (rows, max) => {
      table({ cols: [{ t: "Machine" }, { t: "What" }, { t: "Last time" }], rows: rows.slice(0, max).map((x) => [x.id + (x.eq ? " (" + x.eq + ")" : ""), x.say || "-", x.last || "-"]) });
      if (rows.length > max) L.push(`     and ${rows.length - max} more`);
    };
    if (look.length) list(look, 40);
    for (const x of look.slice(0, 12)) {
      if (!x.lines.length && !x.steps.length && !x.table) continue;
      L.push("", `   ${x.id}:`);
      for (const y of x.lines) L.push("     " + y);
      if (x.steps.length) { L.push("     What to try:"); x.steps.forEach((y, k) => L.push(`       ${k + 1}. ${y}`)); }
      if (x.table) for (const row of x.table.rows.slice(0, 12)) L.push("     " + row.map(cell).join(": "));
      if (x.table && x.table.rows.length > 12) L.push(`     and ${x.table.rows.length - 12} more epochs`);
    }
    if (look.length > 12) L.push("", `   The epochs of the other ${look.length - 12} are on the page: gnot checkup --open`);
    // the fine ones: each named, the ones that say the same on one line
    if (fine.length) {
      const same = new Map();
      for (const x of fine) same.set(x.say, (same.get(x.say) || []).concat(x.id));
      L.push("");
      for (const [what, ids] of same) L.push(`  ${what}: ${ids.join(", ")}`);
      for (const x of fine.filter((y) => y.lines.length)) { L.push("", `   ${x.id}:`); for (const y of x.lines) L.push("     " + y); }
    }
    if (mw.gone.length) {
      L.push("", mw.gone.length === 1 ? "1 earlier machine, no longer on the node:" : `${mw.gone.length} earlier machines, no longer on the node:`);
      list(mw.gone, 40);
    }
    for (const y of [mw.rest, mw.renamed ? "" : mw.note]) if (y) L.push("", y);
  } else if (mw) L.push(mw.calm);
  if (h.underReported && h.machinesDown > 0) L.push("", "What this node reports about its machines does not add up to the work it does, so a machine that is down gets no figure here.");
  L.push("");

  // the reminders: what this folder tells without being asked, and how to switch each on
  L.push("## Reminders", ...W.CHK_REMIND.map((x) => "  - " + x),
    "On this computer: gnot schedule on   (looks every 15 minutes and shows a notice on the desktop)",
    "On your phone:    gnot phone         (your own Telegram bot, or a Discord or Slack channel of yours)", "");

  const s = c.since;
  if (s && s.epochs > 0) {
    const st0 = (readState().start || {})[address];
    L.push("## Since you got this folder", `${s.epochs} finished epoch${s.epochs === 1 ? "" : "s"} (${s.from} to ${s.to}) since ${st0 ? String(st0.at).slice(0, 10) : "the day it was first followed"}, next to how the node stood that day:`);
    L.push(`  paid to it since:        ${gnk(s.made)}`, `  as it stood that day:    about ${gnk(s.without)}   (an estimate: the same epochs, with the machines and the pay rate of that day)`, `  the difference:          ${s.brought >= 0 ? "+" : "−"}${gnk(Math.abs(s.brought))}`);
    L.push(`  paid for every 100 GNK its weight was worth: ${(s.keepBefore * 100).toFixed(0)} before, ${s.keepSince === null ? "?" : (s.keepSince * 100).toFixed(0)} since`);
    L.push(`  whole epochs lost: ${s.lostBefore[0]} of ${s.lostBefore[1]} before, ${s.lostSince[0]} of ${s.lostSince[1]} since`);
    if (st0 && st0.place && c.place) L.push(`  its place among the hosts, the least missed first: ${st0.place[0]} of ${st0.place[1]} before, ${c.place.place} of ${c.place.of} now`);
    L.push("");
  } else if ((readState().start || {})[address]) L.push("## Since you got this folder", "How the node stood on the day this folder first followed it is kept. The first comparison shows a day or two after the next epoch ends.", "");
  const log = ((c.journal && c.journal.log) || ((readState().start || {})[address] || {}).log || []).slice().reverse();
  if (log.length) {
    L.push("## What changed on the node   (noticed by itself, newest first)");
    for (const x of log.slice(0, 12)) L.push(`  Epoch ${x.e}${x.at ? " (" + String(x.at).slice(0, 10) + ")" : ""}: ${x.ch.map((y) => W.chkChangeWords(y)).join("; ")}`);
    L.push("");
  }
  L.push("An estimate trusts what hosts report about their own hardware and assumes the other hosts stay as they are.");
  if (readState().address !== address) L.push(`To have how it goes from today kept, this folder has to follow the node first: gnot node ${address}`);
  return L.join("\n");
}

/** One report a day; with several nodes, each has its own file, named by the end of its address. */
function saveReport(report, address) {
  const dir = path.join(HOME, "reports"), tail = address ? "-" + address.slice(-6) : "";
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `checkup-${today()}${tail}.md`);
  fs.writeFileSync(file, report.text + "\n");
  fs.writeFileSync(path.join(dir, `latest${tail}.md`), report.text + "\n");
  return file;
}

/* ---- the setup commands (setup.js) --------------------------------------- */

const Notices = require("./notices")({ Words, pct, when, span });
const late = {};                                    // what setup.js hands back for the others to use
const More = require("./more")({ command, readState, keep, seeds, out, note, flags, args, HOME, RUN, M, N, K, Words, Notices, late, followed, addressFrom, yoursBy, gnk, pct, short, when, span });
const Setup = require("./setup")({ command, readState, keep, seeds, standing, addressFrom, followed, yoursBy, nodeProve, More, Notices, late, out, note, args, flags, HOME, ROOT, FOLDER, BUILT, VERSION, RUN, K, M, N, when, span });

/* ---- run --------------------------------------------------------------- */

function showHelp() {
  out(`Gonka Host Skill ${VERSION}, by GNOT: the small program in this folder.\n`);
  out(`  ${RUN} <command>        from inside this folder; the same in PowerShell, cmd, bash and zsh`);
  out("  (on Mac and Linux, ./gnot <command> is the same thing)\n");
  for (const [usage, line, yours] of HELP) out(`  ${usage.padEnd(22)} ${line}${yours ? "   [YOURS: run it yourself]" : ""}`);
  out("\nTHE PERSON'S OWN STEPS. They touch the wallet, so they only run when a person types them into a real terminal,");
  out("never when an AI runs them. An AI that reaches one of them asks the person to run it:");
  out("  wallet new             Make the wallet. Its 24 recovery words are shown once, to the person, and kept nowhere");
  out("  wallet import          Bring in a wallet from its recovery words (typed unseen, by the person)");
  out("  wallet use <name>      Use a wallet this computer already keeps");
  out("  wallet reset           Delete every wallet kept on this computer (only with their recovery words on paper)");
  out("  server password <user@host>   Log in once with the provider's password, to put this computer's SSH key on the server");
  out("  node sign              Register the node and give it its permissions, signed with the wallet");
  out("  node collateral        Set GNK aside as collateral");
  out("  node collateral back   Take collateral back to the wallet (it arrives after the network's waiting time)");
  out("  node choices set       Change who the node hands its say to for the models it does not run");
  out("  vote <number> yes|no|abstain|veto   Vote on a proposal");
  out("\n--help, -h or /? anywhere shows this list and runs nothing.");
  out("\nAdd --json to status, facts, checkup, watch, setup and wallet show to get the answer as data. What this copy keeps is in the folder's my-node.");
}

(async () => {
  // Asking for help never runs a step. (After `server run`, the words belong to the command for the server.)
  const forServer = args[0] === "server" && args[1] === "run";
  const helpAsked = argv.some((a, i) => /^(--help|-h|-\?|\/\?)$/.test(a) && !(forServer && i >= 2));
  const name = helpAsked ? "help" : args[0] || "help";
  const cmd = COMMANDS[name];
  if (!cmd) { showHelp(); process.exitCode = 64; return; }
  try {
    await K.loadRemoteManifest().catch(() => {});
    await K.loadCompat().catch(() => {});
    if (name !== "help" && name !== "count" && !process.env.GNOT_FRESH_START) count();          // not waited for: it must never slow an answer (a fresh start after an update is the same run)
    await cmd.run();
  } catch (e) {
    process.stderr.write("gnot: " + runnable(e && e.message ? e.message : String(e)) + "\n");
    process.exitCode = e && e.yours ? 77 : 1;          // 77: a step that is the person's
  } finally {
    if (late.closeKeyboard) late.closeKeyboard();      // the reader of the person's typing, so the program can end
  }
})();

module.exports = { command, COMMANDS, readState, keep, seeds, standing, addressFrom, out, note, args, flags, HOME, ROOT, FOLDER, BUILT, VERSION, K, M, N, words };
