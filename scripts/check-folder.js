/**
 * check-folder.js — the folder's small program, checked without a server, a
 * funded wallet or the network.
 *
 *   node scripts/check-folder.js
 *
 * It makes a throwaway wallet in a temporary folder to check the key code the
 * program shares with the app; nothing touches GNOT's real data folder, and
 * the throwaway wallet's recovery words are never printed.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-folder-check-"));
process.env.GNOT_HOME = path.join(tmp, "home");
process.env.GNOT_DATA = path.join(tmp, "data");

let passed = 0, failed = 0;
const check = (name, ok, got) => { if (ok) passed++; else { failed++; console.log("FAILED: " + name + (got !== undefined ? "   got: " + JSON.stringify(got) : "")); } };
const gnot = (...a) => spawnSync(process.execPath, [path.join(root, "folder", "program", "gnot.js"), ...a], { encoding: "utf8", env: { ...process.env, GNOT_NO_COUNT: "1" }, timeout: 60000 });

(async () => {
  /* the Checkup's words are the app's own */
  const Words = require(path.join(root, "folder", "program", "words.js"));
  const W = Words.load(root);
  check("the wording loads from the app's own file", typeof W.chkTitle === "function" && typeof W.chkDo === "function" && typeof W.chkAgainLine === "function");
  check("a title reads as the app writes it", W.chkTitle({ kind: "fees", of: 3 }) === "Run all 3 models", W.chkTitle({ kind: "fees", of: 3 }));
  check("a figure is filled in", W.chkTitle({ kind: "down", n: 6 }) === "Bring back 6 machines", W.chkTitle({ kind: "down", n: 6 }));
  const said = ["gnot.js", "notices.js", "more.js", "setup.js"].map((f) => fs.readFileSync(path.join(root, "folder", "program", f), "utf8"));
  check("the Checkup in words has the card's parts, under the card's names", ["## Right now", "## This epoch", "## What to do", "## What else could add", "## Checked, and fine", "## Network-wide", "## Machines", "## Reminders"].every((x) => said[0].includes(x))
    && ["Its weight was worth", "earlier machines, no longer on the node", "missed in ${"].every((x) => said[0].includes(x)) && !/Planning a restart|Could have been paid|chkGridWords|chkRestartWords/.test(said[0]));
  check("…and one word for one thing: a re-check, in the text, the notices and the commands", !/Stop losing|Earn more|re-measure|[Mm]easured again|[Nn]o reading|[Cc]ame out low|measured lower|confirmed at/.test(said.join("\n")),
    (said.join("\n").match(/.{0,50}(Stop losing|Earn more|re-measure|[Mm]easured again|[Nn]o reading|[Cc]ame out low|measured lower|confirmed at).{0,50}/) || [])[0]);
  check("screen markup becomes plain text", Words.plain("<p>one</p><b>two</b> &amp; three") === "one\ntwo & three", Words.plain("<p>one</p><b>two</b> &amp; three"));
  check("steps come as plain lines", Array.isArray(W.chkDo({ kind: "uneven", vBest: "3.0.12", vSlow: ["3.0.12"] }, {})) && W.chkDo({ kind: "uneven", vBest: "3.0.12", vSlow: ["3.0.12"] }, {}).length === 3);
  check("no steps for advice that rested on reported GPUs", W.chkDo({ kind: "model", gpu: "H100", to: "X" }, {}).length === 0 && W.chkDo({ kind: "peer", gpu: "H100" }, {}).length === 0 && W.chkText({ kind: "peer" }) === "");

  /* the setup's own rules */
  const state = {};
  const setup = require(path.join(root, "folder", "program", "setup.js"))({
    command: () => {}, readState: () => JSON.parse(JSON.stringify(state)), keep: (fn) => { fn(state); return state; }, seeds: async () => [], standing: () => ({ tooOld: false }),
    out: () => {}, note: () => {}, flags: new Set(), K: require(path.join(root, "src", "knowledge.js")), M: require(path.join(root, "src", "services", "monitor.js")), N: {}, ROOT: root, VERSION: "0.0.0"
  });
  check("eleven steps, the person's three among them", setup.STEPS.length === 11 && setup.STEPS.filter((s) => s.who === "YOU").map((s) => s.id).join() === "wallet,signed,collateral", setup.STEPS.map((s) => s.who + ":" + s.id));
  check("the wallet comes first, before a server is rented, and signing before the launch",
    setup.STEPS[0].id === "wallet" && setup.STEPS.findIndex((s) => s.id === "signed") < setup.STEPS.findIndex((s) => s.id === "launched"));
  check("no hint tells an AI to run a fix with --yes straight away", !setup.STEPS.some((s) => /fix <id> --yes/.test(s.hint || "")), setup.STEPS.map((s) => s.hint).filter((h) => /fix/.test(h || "")));
  check("the node's public address, plain", setup.publicUrl({ net: { scheme: "http", host: "203.0.113.7" } }) === "http://203.0.113.7:8000");
  check("…and with a certificate", setup.publicUrl({ net: { scheme: "https", host: "node.example.org" } }) === "https://node.example.org:8443");
  const host = (address, weight, more) => ({ address, weight, delegatedShare: 0, listed: false, answers: true, modelEpochs: 20, missedShare: 0, gpus: 8, ...more });
  const data = { total: 1000, counted: [{ id: "A" }, { id: "B" }], byModel: {
    A: [host("gonka1big", 400), host("gonka1mid", 60), host("gonka1mid2", 50), host("gonka1tiny", 2), host("gonka1listed", 80, { listed: true }), host("gonka1self", 70)],
    B: [] } };
  const pick = setup.pickDelegate("A", data, "gonka1self");
  check("a delegate is a steady mid-sized host: not the biggest, not a tiny one, not a listed one, not itself", ["gonka1mid", "gonka1mid2"].includes(pick), pick);
  check("the same wallet always gets the same one", setup.pickDelegate("A", data, "gonka1self") === pick);
  check("no host runs it: nothing to pick", setup.pickDelegate("B", data, "gonka1self") === null);
  const ch = setup.defaultChoices(data, ["A"], "gonka1self");
  check("its own model gets a safety net, a model nobody runs is refused", ch[0].own === true && ch[0].mode === "delegate" && ch[1].mode === "refuse", ch);

  /* the key code, shared with the app, in a temporary folder */
  const keys = setup.keys();
  const made = await keys.createKey("check-key", "a passphrase for checking");
  check("a wallet is made on this computer", /^gonka1[0-9a-z]{38}$/.test(made.address), made.address);
  check("with 24 recovery words", String(made.mnemonic).trim().split(/\s+/).length === 24);
  check("kept in GNOT's data folder, not in the folder the AI works in", fs.existsSync(path.join(process.env.GNOT_DATA, "keyring")) && !fs.existsSync(path.join(process.env.GNOT_HOME, "keyring")));
  check("the kept files hold no recovery word in the clear", (() => { const w = String(made.mnemonic).trim().split(/\s+/); const all = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const a = path.join(d, e.name); if (e.isDirectory()) walk(a); else all.push(fs.readFileSync(a, "utf8")); } }; walk(process.env.GNOT_DATA); const text = all.join("\n"); return !text.includes(w.slice(0, 3).join(" ")); })());
  const shown = await keys.showKey("check-key", "a passphrase for checking");
  check("the right passphrase opens it", shown.address === made.address);
  let refused = false;
  try { await keys.showKey("check-key", "not the passphrase"); } catch (_) { refused = true; }
  check("a wrong passphrase does not", refused);
  const ssh = await keys.sshKeygen();
  check("an SSH key is made, its public half ready for a provider's form", /^ssh-ed25519 /.test(ssh.publicKey) && fs.existsSync(ssh.privatePath), ssh.publicKey && ssh.publicKey.slice(0, 20));

  /* the program itself, run the way an AI runs it: no terminal */
  const help = gnot("help");
  check("help lists the person's own steps", help.status === 0 && /THE PERSON'S OWN STEPS/.test(help.stdout) && /wallet new/.test(help.stdout));
  const w = gnot("wallet", "new");
  check("`wallet new` refuses without a person at a terminal (code 77)", w.status === 77 && /the person's, not the AI's/.test(w.stderr), [w.status, w.stderr.slice(0, 80)]);
  const imp = gnot("wallet", "import");
  check("`wallet import` refuses too", imp.status === 77, imp.status);
  const sign = gnot("node", "sign");
  check("`node sign` says what comes first when the setup is not that far", sign.status === 1 && /First: /.test(sign.stderr), [sign.status, sign.stderr.slice(0, 80)]);
  const write = gnot("setup", "write");
  check("a step out of order is refused", write.status === 1 && /First: /.test(write.stderr), write.status);
  const list = gnot("setup");
  check("`setup` shows every step, and the first thing is the person's wallet, before any server", list.status === 0 && /NEXT \(the person/.test(list.stdout) && /wallet new/.test(list.stdout.split("NEXT")[1] || "") && (list.stdout.match(/\[ \]/g) || []).length === 11, list.stdout.slice(0, 120));
  check("a command is printed in the form that runs in any shell", /node program\/gnot\.js wallet new/.test(list.stdout) && !/(^|\s)gnot wallet new/.test(list.stdout), (list.stdout.match(/.*wallet new.*/) || [""])[0]);
  check("…and a refused step names it the same way", /node program\/gnot\.js wallet new/.test(w.stderr) && /terminal window of their own/.test(w.stderr), w.stderr.slice(0, 200));
  const asData = gnot("setup", "--json");
  check("`setup --json` answers as data, wherever the flag stands", asData.status === 0 && JSON.parse(asData.stdout).steps.length === 11 && JSON.parse(gnot("--json", "setup").stdout).steps[0].id === "wallet", asData.stdout.slice(0, 60));
  const diag = gnot("server", "diagnostics");
  check("looking at a server before one is named says what comes first, and tries nothing", diag.status === 1 && /First: /.test(diag.stderr), [diag.status, diag.stderr.slice(0, 80)]);
  const fix = gnot("server", "fix", "cuda", "--yes");
  check("a fix does not run before a health check asked for it", fix.status === 1 && /First: /.test(fix.stderr), [fix.status, fix.stderr.slice(0, 80)]);
  const local = gnot("server", "use", "local");
  check("this computer is never offered as the server", local.status === 1 && /needs a GPU server/.test(local.stderr), [local.status, local.stderr.slice(0, 80)]);
  const piped = spawnSync(process.execPath, ["-e", `const { spawn } = require("child_process"); const p = spawn(process.execPath, [${JSON.stringify(path.join(root, "folder", "program", "gnot.js"))}, "help"], { env: { ...process.env, GNOT_NO_COUNT: "1" } }); let err = ""; p.stderr.on("data", (d) => (err += d)); p.stdout.once("data", () => p.stdout.destroy()); p.on("close", (c) => { process.stdout.write(JSON.stringify({ c, err })); });`], { encoding: "utf8", timeout: 30000 });
  check("output cut short by its reader is not an error", (() => { try { const r = JSON.parse(piped.stdout); return !/EPIPE|Unhandled/.test(r.err); } catch (_) { return false; } })(), piped.stdout.slice(0, 120));

  /* shutting a node down: it reads first, and says what comes first when no server is known */
  const stop = gnot("stop");
  check("`stop` before a server is known says what comes first, and tries nothing", stop.status === 1 && /First: /.test(stop.stderr), [stop.status, stop.stderr.slice(0, 80)]);
  const stopOff = gnot("stop", "off", "--now", "--yes");
  check("…and so does switching off", stopOff.status === 1 && /First: /.test(stopOff.stderr), [stopOff.status, stopOff.stderr.slice(0, 80)]);
  check("help lists the way to shut a node down", help.stdout.includes("stop [joining|undo|claim|off]"), (help.stdout.match(/.*stop.*/) || [""])[0]);

  /* voting and the choice for the other models: read by anybody, signed only by the person */
  check("help names voting and the choice for the other models among the person's own steps", /vote <number> yes\|no\|abstain\|veto/.test(help.stdout) && /node choices set/.test(help.stdout), (help.stdout.match(/.*vote.*/g) || []).slice(0, 2));
  const voteEarly = gnot("vote", "1", "yes");
  check("a vote before there is a wallet says what comes first", voteEarly.status === 1 && /First: The wallet/.test(voteEarly.stderr), [voteEarly.status, voteEarly.stderr.slice(0, 80)]);
  const voteBad = gnot("vote", "1", "maybe");
  check("…and a vote that is not yes, no, abstain or veto is not one", voteBad.status === 1, voteBad.status);

  /* asking for help never runs a step */
  for (const h of ["--help", "-h", "/?"]) {
    const r = gnot("setup", "reset", h);
    check(`\`setup reset ${h}\` shows the list and resets nothing`, r.status === 0 && /THE PERSON'S OWN STEPS/.test(r.stdout) && !/forgotten/.test(r.stdout), [r.status, r.stdout.slice(0, 60)]);
  }
  check("the refused step gives the person the folder to go to", /\n\s+cd "/.test(w.stderr), w.stderr.slice(0, 260));

  /* an address is checked against its own built-in check, not only its shape */
  const last = made.address.slice(-1), other = last === "q" ? "p" : "q";
  const typo = gnot("node", made.address.slice(0, -1) + other);
  check("an address with one wrong letter is not kept", typo.status === 1 && /typing mistake/.test(typo.stderr), [typo.status, typo.stderr.slice(0, 80)]);
  const right = gnot("node", made.address);
  check("a right one is", right.status === 0 && right.stdout.includes(made.address), [right.status, right.stderr.slice(0, 80)]);
  gnot("node", "forget");

  /* the node's public address: an address and nothing else */
  const inj = gnot("setup", "net", "http", "1.2.3.4 & reboot");
  check("text that is not an IP address is never taken as the node's address", inj.status === 1 && /not an IP address/.test(inj.stderr), [inj.status, inj.stderr.slice(0, 80)]);
  const priv = gnot("setup", "net", "http", "192.168.1.20");
  check("nor an address inside a private network", priv.status === 1 && /private network/.test(priv.stderr), [priv.status, priv.stderr.slice(0, 80)]);
  const pub = gnot("setup", "net", "http", "203.0.113.7");
  check("a public one is", pub.status === 0 && /http:\/\/203\.0\.113\.7:8000/.test(pub.stdout), [pub.status, pub.stderr.slice(0, 80)]);
  gnot("setup", "reset");

  /* nothing in what people get names the website's builder */
  const named = [];
  const builder = new RegExp(["ba", "se", "4", "4"].join(""), "i");   // spelled in parts, so this file does not carry the word itself
  const scan = (p) => { const st = fs.statSync(p); if (st.isDirectory()) { for (const n of fs.readdirSync(p)) scan(path.join(p, n)); } else if (builder.test(fs.readFileSync(p, "utf8"))) named.push(path.relative(root, p)); };
  for (const p of ["folder", "src", path.join("renderer", "checkup.js"), "LICENSE"]) scan(path.join(root, p));
  check("no file of the folder names the website's builder", named.length === 0, named);

  /* what the wallet needs: never "0.01 GNK covers the fees" */
  const needs = setup.walletNeeds(null);
  check("with the network's fees unread, the wallet wants Gonka's own suggested reserve, not the little that only registers", needs.setup === 10000000 && needs.fees === 10 * 1e9 && needs.measured === false, needs);
  const needs2 = setup.walletNeeds({ small: { high: 39275349, typical: 22163818 } });
  check("with them read: ten epochs at the most a small host paid", needs2.fees === 392753490 && needs2.measured === true && needs2.typical === 22163818, needs2);

  /* a damaged state file is said, never read as "no setup, no wallet" */
  fs.mkdirSync(process.env.GNOT_HOME, { recursive: true });
  fs.writeFileSync(path.join(process.env.GNOT_HOME, "state.json"), "{ not json");
  const broken = gnot("setup");
  check("a damaged state file is put aside and said", broken.status === 1 && /could not be read/.test(broken.stderr) && /wallet is not in that file/.test(broken.stderr) && fs.readdirSync(process.env.GNOT_HOME).some((n) => /unreadable/.test(n)), [broken.status, broken.stderr.slice(0, 120)]);
  const cnt = gnot("count");
  check("a copy run from the source code never counts", /Nothing is sent/.test(cnt.stdout), cnt.stdout.slice(0, 80));
  check("…and a note holds a random number and the word folder, no version, no system, no time",
    /"install":"<a random number made on this computer>","via":"folder"\}/.test(cnt.stdout) && !/"version"|"os"|"at"/.test(cnt.stdout), cnt.stdout);
  const srcCount = (fs.readFileSync(path.join(root, "folder", "program", "gnot.js"), "utf8").match(/const body = \{[^\n]*\};/) || [""])[0];
  check("…and the note the program really sends has the same few fields", srcCount, 'const body = { kind, install: installId(), via: "folder", ...(a && a.team ? { team: true } : {}) };');
  for (const f of ["SAFETY.md", "START-HERE.md", "AGENTS.md"]) {
    const txt = fs.readFileSync(path.join(root, "folder", "docs", f), "utf8");
    check("…and " + f + " does not name the old file or say a note holds a version or a system", !/IS-IT-SAFE|operating system|the version, the|program's\s+version/.test(txt), f);
  }
  const none = gnot("checkup");
  check("the Checkup asks for a node when none is kept", none.status === 1 && /Which node\?/.test(none.stderr), [none.status, none.stderr.slice(0, 60)]);
  const bad = gnot("node", "not-an-address");
  check("something that is not an address is not kept", bad.status === 1 && /not a Gonka address/.test(bad.stderr));
  check("nothing secret is kept in the folder's state", !/passphrase|mnemonic/i.test(fs.existsSync(path.join(process.env.GNOT_HOME, "state.json")) ? fs.readFileSync(path.join(process.env.GNOT_HOME, "state.json"), "utf8") : ""));

  /* ---- the person's own steps, driven with answers typed ahead (possible only from the source code) ---- */
  const person = (answers, ...a) => spawnSync(process.execPath, [path.join(root, "folder", "program", "gnot.js"), ...a],
    { encoding: "utf8", input: answers.join("\n") + "\n", env: { ...process.env, GNOT_NO_COUNT: "1", GNOT_CHECK_AS_PERSON: "1" }, timeout: 120000 });
  const stateFile = path.join(process.env.GNOT_HOME, "state.json");
  const readSt = () => JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const crashed = (r) => /ReferenceError|TypeError|is not defined|is not a function|Cannot read prop/.test(r.stderr + r.stdout);

  // several nodes, by address and by name
  fs.writeFileSync(stateFile, "{}");
  const HOST_A = "gonka147qfckm9hpdzd9dgfvfj2r5rsv0eeunj4gpvz8", HOST_B = "gonka1g9gs3k6e3kstnu487wsycpyrd23typnnzdl2kv";
  gnot("node", HOST_A); gnot("node", HOST_B, "second", "one");
  const listed = gnot("node");
  check("several nodes are followed, the first is the main one, a name is kept", /follows 2 nodes/.test(listed.stdout) && /"second one"/.test(listed.stdout) && readSt().address === HOST_A, listed.stdout.slice(0, 200));
  check("a node can be named by its name", gnot("node", "main", "second one").status === 0 && readSt().address === HOST_B, readSt().address);
  check("…and a name nobody was given is said", /No followed node is called/.test(gnot("node", "status", "nobody").stderr));
  const gone = gnot("node", "forget", "second one");
  check("one of them is forgotten, the other stays and becomes the main one", gone.status === 0 && readSt().nodes.length === 1 && readSt().address === HOST_A, [gone.stderr.slice(0, 80), readSt()]);
  check("forgetting needs to be told which one when there are several", (() => { gnot("node", HOST_B); const r = gnot("node", "forget"); return r.status === 1 && /Which one\?/.test(r.stderr); })());

  // whose node: a node's Checkup & Optimizer is for whoever runs it (src/services/proof.js; its own checks: check-proof.js)
  fs.writeFileSync(stateFile, "{}");
  gnot("node", HOST_A);
  const notMine = gnot("checkup", HOST_A);
  check("the Checkup & Optimizer of a node that is not the person's own is not made, and nothing is read for it",
    notMine.status === 1 && /for whoever runs that node/.test(notMine.stderr) && /node prove/.test(notMine.stderr) && !fs.existsSync(path.join(process.env.GNOT_HOME, "checkup")), [notMine.status, notMine.stderr.slice(0, 160)]);
  const notMineReport = gnot("report", HOST_A);
  check("…nor its report", notMineReport.status === 1 && /for whoever runs that node/.test(notMineReport.stderr), [notMineReport.status, notMineReport.stderr.slice(0, 120)]);
  const how = gnot("node", "prove", HOST_A), proofCode = (readSt().proofCodes || {})[HOST_A] || "";
  const signed = `GNOT: I run the Gonka node ${HOST_A}. Code ${proofCode}. This line proves that and does nothing else.`;
  check("`node prove` prints the sentence in both commands, says whose step it is, and keeps the code",
    how.status === 0 && /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(proofCode) && how.stdout.includes(`docker exec -it api inferenced signature create "${signed}" --keyring-backend file`)
      && how.stdout.includes(`inferenced signature create "${signed}" --account-address ${HOST_A} --keyring-backend file`) && /THE PERSON'S STEP/.test(how.stdout), [how.status, how.stderr.slice(0, 120), how.stdout.slice(0, 200)]);
  check("…asked again, it is the same sentence", gnot("node", "prove", HOST_A).stdout === how.stdout);
  check("…and it asks for no password and no recovery words itself", !/passphrase:|password:|recovery words:/i.test(how.stdout) && how.status !== 77);
  const noLine = gnot("node", "prove", HOST_A, "it printed nothing useful");
  check("something with no signature in it is said to hold none, before the network is asked", noLine.status === 1 && /no signature in that/.test(noLine.stderr), [noLine.status, noLine.stderr.slice(0, 120)]);
  const withWallet = gnot("node", "prove", made.address);
  check("a wallet kept on this computer makes its node the person's own, with nothing asked", withWallet.status === 0 && /its wallet is kept on this computer/.test(withWallet.stdout), [withWallet.status, withWallet.stdout.slice(0, 120), withWallet.stderr.slice(0, 120)]);
  // a line accepted earlier: the real one, made by Gonka's own program with a key made for the check and thrown away
  const P_NODE = "gonka1334t6xjhkv7w5vse9pp3e4uw7amu6gefmrmw82";
  const P_LINE = { address: P_NODE, code: "7F3K-29QD", signature: "iFgQk/+NeRA/xcn0SzKOZaeqQFALDdUGaAXSaR/DEsAvmcoWBOyxCDVhmPBfVm3Ata39LR3D3j2jT0bCnYzmqA==", by: "account", signer: P_NODE, key: "A+LVG0Mc9YOp4IfqenOKnJlMVK9Y/OtG0wNviPSWNwKQ", at: "2026-12-07T00:00:00.000Z" };
  fs.writeFileSync(stateFile, JSON.stringify({ address: P_NODE, nodes: [{ address: P_NODE, name: "" }], proofs: { [P_NODE]: P_LINE } }));
  check("a kept line that stands makes the node the person's own", /already been shown/.test(gnot("node", "prove", P_NODE).stdout));
  fs.writeFileSync(stateFile, JSON.stringify({ address: P_NODE, nodes: [{ address: P_NODE, name: "" }], proofs: { [P_NODE]: { ...P_LINE, code: "ABCD-EFGH" } } }));
  const changed = gnot("checkup", P_NODE);
  check("…and one changed by hand does not", changed.status === 1 && /for whoever runs that node/.test(changed.stderr) && /TO SHOW THAT/.test(gnot("node", "prove", P_NODE).stdout), [changed.status, changed.stderr.slice(0, 120)]);
  gnot("node", "forget", P_NODE);
  check("forgetting a node forgets its line", !(readSt().proofs || {})[P_NODE] && !(readSt().proofCodes || {})[P_NODE], readSt());

  // a domain with https: the person's step; the token never lands in the folder
  fs.writeFileSync(stateFile, "{}");
  const aiHttps = gnot("setup", "net", "https");
  check("`setup net https` is the person's: run without a person it stops with code 77", aiHttps.status === 77, [aiHttps.status, aiHttps.stderr.slice(0, 80)]);
  const TOKEN = "tok-" + "9f3a7c1e5b";
  const https = person(["mynode.example.org", "host@example.org", "1", TOKEN], "setup", "net", "https");
  check("a person sets a domain, and nothing crashes on the way", https.status === 0 && !crashed(https) && /https:\/\/mynode\.example\.org:8443/.test(https.stdout), [https.status, (https.stderr || https.stdout).slice(-200)]);
  check("the node's address is the domain, with https", (() => { const n = readSt().net || {}; return n.scheme === "https" && n.host === "mynode.example.org" && n.dnsProviderId === "cloudflare"; })(), readSt().net);
  check("the DNS provider's token is kept beside the wallets, not in the folder the AI works in",
    !fs.readFileSync(stateFile, "utf8").includes(TOKEN) && fs.readFileSync(path.join(process.env.GNOT_DATA, "dns", "mynode.example.org.json"), "utf8").includes(TOKEN));
  check("something that is not a domain is refused", /not a domain name/.test(person(["not a domain"], "setup", "net", "https").stderr));

  // logging in with a password once: nothing crashes before the connection is tried
  const pw = person(["a password for checking"], "server", "password", "root@127.0.0.1", "-p", "9");
  check("`server password` gets as far as trying the server, and says plainly when it cannot be reached", pw.status === 1 && !crashed(pw) && /adds this line/.test(pw.stdout), [pw.status, pw.stderr.slice(0, 160)]);
  check("…and is the person's", gnot("server", "password", "root@127.0.0.1").status === 77);

  // resetting the wallet store: only with both answers, and it says what it deleted
  fs.writeFileSync(stateFile, JSON.stringify({ wallet: { name: "check-key", address: made.address, pubkey: "x" }, address: made.address, setup: { wallet: true } }));
  check("`wallet reset` is the person's", gnot("wallet", "reset").status === 77);
  const half = person(["delete it"], "wallet", "reset");
  check("a reset that is not confirmed word for word deletes nothing", /Nothing was deleted/.test(half.stdout) && keys.keyringKeyNames().includes("check-key"), half.stdout.slice(-120));
  check("…and a bare yes is not enough either", /Nothing was deleted/.test(person(["yes"], "wallet", "reset").stdout) && keys.keyringKeyNames().includes("check-key"));
  check("the reset says what it means before it asks, in one question", /Nothing on the network changes/.test(half.stdout) && /24 words on paper/.test(half.stdout) && (half.stdout.match(/type exactly/g) || []).length === 1, half.stdout.slice(0, 300));
  const reset = person(["delete 1 wallet"], "wallet", "reset");
  check("confirmed, every wallet on this computer is deleted, and it says which", reset.status === 0 && !crashed(reset) && /Deleted from this computer: check-key/.test(reset.stdout) && keys.keyringKeyNames().length === 0, [reset.status, (reset.stderr || reset.stdout).slice(-200)]);
  check("…and the folder no longer counts on that wallet", !readSt().wallet && !(readSt().setup || {}).wallet, readSt());
  check("…and it says what to run next, in the same window", /NEXT, in this same window/.test(reset.stdout) && /wallet new/.test(reset.stdout), reset.stdout.slice(-200));

  /* ---- what the first real setup showed (29 Nov 2026) ---- */
  const ids = setup.STEPS.map((x) => x.id);
  check("the chain node is started before the model files come down: catching up is the longest wait", ids.indexOf("started") < ids.indexOf("weights") && ids.indexOf("weights") < ids.indexOf("launched"), ids);
  check("no step tells anyone the login must be root", !setup.STEPS.some((x) => /root@/.test(x.cmd)), setup.STEPS.map((x) => x.cmd));
  check("the steps that choose something say the choice is the person's", /person's choice/.test(setup.STEPS.find((x) => x.id === "picked").hint) && /person's choices/.test(setup.STEPS.find((x) => x.id === "written").hint));
  check("no hint tells anyone when they must start", !setup.STEPS.some((x) => /two to three hours/.test(x.hint || "")));
  // the long steps keep their thousands of progress lines out of an AI's way
  { const shown = []; const real = process.stderr.write; process.stderr.write = (t) => { shown.push(String(t)); return true; };
    const home = path.join(tmp, "quiet-home");
    const s2 = require(path.join(root, "folder", "program", "setup.js"))({ command: () => {}, readState: () => ({}), keep: () => ({}), seeds: async () => [], standing: () => ({ tooOld: false }), out: () => {}, note: () => {}, flags: new Set(), K: require(path.join(root, "src", "knowledge.js")), M: {}, N: {}, ROOT: root, VERSION: "0.0.0", HOME: home });
    const q = s2.quiet("check");
    q("Updating files:  12% (518/4323)\rUpdating files:  13% (562/4323)\r 769f71a16540 Downloading 141.6MB\nGet:8 http://security.ubuntu.com/ubuntu jammy-security/main amd64 Packages [3769 kB]\n");
    q("HARDENED\nCAPS_OK\nDRIVER=580\n Container node Started \nFetching 151 files:  96%|#########5| 145/151 [15:39<00:13,  2.19s/it]\n");
    q("E: Unable to locate package nope\nThe key is on the server\ndisk is 100% full: no space left on device\n");
    process.stderr.write = real;
    const text = shown.join("");
    check("progress lines and the program's own markers are not shown", !/Updating files|Downloading 141|Get:8|HARDENED|CAPS_OK|DRIVER=|Container node|Fetching 151/.test(text), text);
    check("a line that says something is", /The key is on the server/.test(text), text);
    check("a line that names trouble is always shown, whatever else is in it", /Unable to locate package/.test(text) && /no space left/.test(text), text);
    const logs = fs.readdirSync(path.join(home, "logs"));
    check("every line is kept in a file in my-node/logs", logs.length === 1 && /HARDENED/.test(fs.readFileSync(path.join(home, "logs", logs[0]), "utf8")) && /Updating files/.test(fs.readFileSync(path.join(home, "logs", logs[0]), "utf8")), logs);
    check("a long line is broken between words, never inside one", s2.wrapped("a wallet whose words are not on paper is lost for good with everything in it and that is all there is to say about it once and for all, is it not").split("\n").every((l) => l.length <= 110 && !/^\s/.test(l))); }
  // the person's keyboard: one reader for a whole step (Enter had to be pressed up to three times in PowerShell)
  { const G2 = { command: () => {}, readState: () => ({}), keep: () => ({}), seeds: async () => [], standing: () => ({ tooOld: false }), out: () => {}, note: () => {}, flags: new Set(), K: require(path.join(root, "src", "knowledge.js")), M: {}, N: {}, ROOT: root, VERSION: "0.0.0", HOME: path.join(tmp, "kb-home") };
    const s3 = require(path.join(root, "folder", "program", "setup.js"))(G2);
    const stdin = process.stdin, realRaw = stdin.setRawMode, realWrite = process.stdout.write;
    let modes = 0; stdin.setRawMode = () => { modes++; return stdin; };
    const shown = []; process.stdout.write = (t) => { shown.push(String(t)); return true; };
    const type = (text) => stdin.emit("data", text);
    const later = (ms) => new Promise((r) => setTimeout(r, ms));
    type("\r\r");                                             // typed before anything was asked
    const a1 = s3.ask("first: "); await later(200); type("ab"); type("\b"); type("c \r\n");
    const got1 = await a1;
    type("\r");                                               // a stray Enter between two questions
    const a2 = s3.askSecret("secret: "); await later(200); type(" p4ss word \r");
    const got2 = await a2;
    const a3 = s3.ask("third: "); type("\r"); await later(200); type("\x1b[A"); type("yes\n");
    const got3 = await a3;
    G2.late.closeKeyboard();
    stdin.setRawMode = realRaw; process.stdout.write = realWrite;
    const text = shown.join("");
    check("an answer is what was typed, with Backspace taken off and the spaces around it dropped", got1 === "ac", got1);
    check("Enter that arrives as two characters ends one question, not two", got2 === " p4ss word " && got3 === "yes", [got2, got3]);
    check("keys pressed while nothing was asked answer nothing", got1 === "ac" && got3 === "yes");
    check("a passphrase is not shown as it is typed, and is kept as typed", !/p4ss/.test(text) && got2 === " p4ss word ", text);
    check("the terminal is put into its key-by-key way of reading once, not for every question", modes === 2, modes); }

  // looking by itself: nothing is set up without the person's word
  fs.writeFileSync(stateFile, "{}");
  const sch = gnot("schedule");
  check("`schedule` alone says what it would do and sets nothing up", sch.status === 0 && /does not look by itself yet/.test(sch.stdout) && /every 15 minutes/.test(sch.stdout) && /Neither can touch the wallet/.test(sch.stdout) && !readSt().schedule, [sch.status, sch.stdout.slice(0, 160), sch.stderr.slice(0, 160)]);
  check("…and with no node to look at it says so", /follows no node yet/.test(gnot("schedule", "on", "--yes").stderr));
  gnot("node", HOST_A);
  const schNo = gnot("schedule", "on");
  check("`schedule on` without --yes sets nothing up either", schNo.status === 0 && /Nothing was set up/.test(schNo.stdout) && !readSt().schedule, [schNo.status, schNo.stdout.slice(-160)]);
  check("`server fix all` is refused before a health check asked for anything", gnot("server", "fix", "all").status === 1);
  check("taking collateral back is the person's step", (() => { fs.writeFileSync(stateFile, JSON.stringify({ wallet: { name: "w", address: HOST_A, pubkey: "x" }, address: HOST_A, setup: { wallet: true, connected: true, checked: true, picked: true, written: true, started: true, weights: true, signed: true } })); const r = gnot("node", "collateral", "back"); return r.status === 77 && /node collateral back/.test(r.stderr); })());
  fs.writeFileSync(stateFile, "{}");

  // "those minutes on the server": only with a server this folder is connected to
  fs.writeFileSync(stateFile, "{}");
  const minute = gnot("server", "minute");
  check("`server minute` asks for a connected server first", minute.status === 1 && /First:/.test(minute.stderr) && !crashed(minute), [minute.status, minute.stderr.slice(0, 160)]);

  /* ---- warnings on the phone: the person's own bot or channel, against a stand-in for Telegram on this computer ---- */
  {
    const http = require("http"), { spawn } = require("child_process");
    const KEY = "424242424:" + "K".repeat(35), sentTo = [];
    let ups = [];
    const srv = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const reply = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data || {})); };
        const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url);
        if (/^\/services\//.test(req.url)) { sentTo.push(JSON.parse(body || "{}")); return reply(200); }
        if (!m || m[1] !== KEY) return reply(401, { ok: false });
        if (m[2] === "getMe") return reply(200, { ok: true, result: { first_name: "Check", username: "check_bot" } });
        if (m[2] === "getUpdates") return reply(200, { ok: true, result: ups });
        if (m[2] === "sendMessage") { sentTo.push(JSON.parse(body || "{}")); return reply(200, { ok: true, result: {} }); }
        reply(404, { ok: false });
      });
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const here = `http://127.0.0.1:${srv.address().port}`;
    const env = { ...process.env, GNOT_NO_COUNT: "1", GNOT_PHONE_TELEGRAM: here, GNOT_PHONE_LINKS: here };
    // not spawnSync: the stand-in has to answer while the program runs
    const go = (a, answers) => new Promise((res) => {
      const p = spawn(process.execPath, [path.join(root, "folder", "program", "gnot.js"), ...a], { env: answers ? { ...env, GNOT_CHECK_AS_PERSON: "1" } : env });
      let stdout = "", stderr = "";
      p.stdout.on("data", (c) => (stdout += c)); p.stderr.on("data", (c) => (stderr += c));
      p.on("close", (status) => res({ status, stdout, stderr }));
      p.stdin.end(answers ? answers.join("\n") + "\n" : "");
    });
    const phoneFile = path.join(process.env.GNOT_DATA, "folder-phone.json");
    const inFolder = () => { const all = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else all.push(fs.readFileSync(p, "utf8")); } }; if (fs.existsSync(process.env.GNOT_HOME)) walk(process.env.GNOT_HOME); return all.join("\n"); };
    fs.writeFileSync(stateFile, "{}");
    const first = await go(["phone"]);
    check("`phone` alone says nothing is connected, what would be sent, and whose step connecting is", first.status === 0 && /No phone is connected/.test(first.stdout) && /no GNOT bot and no GNOT server/.test(first.stdout) && /in a terminal window of their own/.test(first.stdout) && /does not look by itself yet/.test(first.stdout), first.stdout.slice(0, 200));
    const ai = await go(["phone", "telegram"]);
    check("connecting a bot is the person's: without a person it stops with code 77 and says it takes a secret", ai.status === 77 && /takes a secret/.test(ai.stderr) && !/wallet/.test(ai.stderr), [ai.status, ai.stderr.slice(0, 160)]);
    check("…and so is a channel's link", (await go(["phone", "link"])).status === 77);
    ups = [{ update_id: 1, message: { chat: { id: 5, type: "private", first_name: "Sam" }, text: "/start" } }];
    const tg = await go(["phone", "telegram"], ["not a key", KEY, ""]);
    check("a person connects a bot: a wrong key is said, the right one is taken, and a first message goes out", tg.status === 0 && !crashed(tg) && /not a bot's key/.test(tg.stdout) && /Connected to @check_bot/.test(tg.stdout) && /writes to Sam/.test(tg.stdout) && sentTo.length === 1 && sentTo[0].chat_id === 5 && /DONE\. Go back to your AI/.test(tg.stdout), [tg.status, tg.stdout.slice(-300), tg.stderr.slice(0, 200)]);
    check("the key is never printed, and is kept beside the wallets, not in the folder the AI works in", !tg.stdout.includes(KEY) && !tg.stderr.includes(KEY) && fs.readFileSync(phoneFile, "utf8").includes(KEY) && !inFolder().includes(KEY));
    const where = await go(["phone"]);
    check("`phone` then says where warnings go, without the key", /@check_bot, writing to Sam/.test(where.stdout) && !where.stdout.includes(KEY), where.stdout.slice(0, 200));
    sentTo.length = 0;
    const test = await go(["phone", "test"]);
    check("a test message needs no secret typed, so the AI can send one", test.status === 0 && sentTo.length === 1 && /this is a test/.test(sentTo[0].text), [test.status, test.stderr.slice(0, 120)]);
    await go(["phone", "paid", "off"]);
    check("the line about what each epoch paid can be left out", /what each epoch paid is switched off/.test((await go(["phone"])).stdout) && JSON.parse(fs.readFileSync(phoneFile, "utf8")).paid === false);
    const off = await go(["phone", "off"]);
    check("switching it off keeps no key on this computer", off.status === 0 && !fs.existsSync(phoneFile));
    check("…and then a test says nothing is connected", /No phone is connected yet/.test((await go(["phone", "test"])).stderr));
    sentTo.length = 0;
    const SECRET = "linksecretpart";
    const ch = await go(["phone", "link"], ["https://example.org/hook", `${here}/services/T1/B1/${SECRET}`]);
    check("a person connects a channel: a link that is no channel's is said, the right one gets a first line", ch.status === 0 && !crashed(ch) && /not the link of a Discord or Slack channel/.test(ch.stdout) && /Connected/.test(ch.stdout) && sentTo.length === 1 && /connected to this channel/.test(sentTo[0].text), [ch.status, ch.stdout.slice(-300), ch.stderr.slice(0, 200)]);
    check("the link is never printed and not kept in the folder", !ch.stdout.includes(SECRET) && !inFolder().includes(SECRET) && /a Slack channel/.test((await go(["phone"])).stdout));
    await go(["phone", "off"]);
    await new Promise((r) => srv.close(r));
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`check-folder: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("check-folder stopped: " + e.stack); process.exit(1); });
