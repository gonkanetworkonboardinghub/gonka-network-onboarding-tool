/**
 * setup.js — setting a node up from the command line.
 *
 * The same steps, in the same order, with the same engine as the app's "Gonka
 * Host Setup" (src/services): this file only says who does which step.
 *
 *   THE AI's steps touch the server and nothing secret: connect, health check,
 *   fixes, Gonka's files, the configuration, the model files, starting the
 *   node, launching, verifying.
 *
 *   THE PERSON's steps touch the wallet: making it (the 24 recovery words are
 *   shown once, to them), signing the registration and the permissions, and
 *   the collateral. They refuse to run unless a person is at a real terminal,
 *   so an AI that runs commands cannot see the words or the passphrase.
 *
 * What is kept between commands sits in the folder's my-node/state.json: the
 * server's address, what the health check found, which setup was picked, how
 * far the setup is. Never a passphrase, never recovery words, never the
 * server's keyring password. The wallet itself lives outside the folder, in
 * GNOT's own data folder on this computer, the one the GNOT app uses, so the
 * app can follow, vote with and shut down the same node later.
 *
 * WHAT A FIRST REAL TRY TAUGHT (a fresh AI given the folder, and a line-by-line
 * comparison with the app, 2026-11-27):
 *   - The wallet comes first. It needs GNK before the node can register, and a
 *     rented server costs money while a person looks for GNK.
 *   - The node's public address is read at every health check and shown before
 *     it is written; a different server starts from nothing but the wallet.
 *   - A fix runs only for what the last check asked for, and never because a
 *     hint printed "--yes".
 *   - "Ready" needs the public address to answer from outside: a closed port
 *     is the commonest reason a registered node earns nothing.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const readline = require("readline");

module.exports = function register(G) {
  const { command, readState, keep, out, note, flags, K, M, N, ROOT, FOLDER, VERSION, seeds, standing } = G;
  G.late = G.late || {};                                 // what this part hands back to the others (gnot.js)
  const allArgs = process.argv.slice(2);
  const rawArgs = allArgs.filter((a) => !/^--/.test(a));          // "--yes" and the like may stand anywhere
  const svc = (name) => require(path.join(ROOT, "src", "services", name + ".js"));
  const shortModel = (m) => String(m || "").split("/").pop();
  const NL = "\n";
  const gnkOf = (ngonka, max = 9) => (Number(ngonka) / 1e9).toLocaleString("en", { maximumFractionDigits: max }) + " GNK";

  /* ---- GNOT's own data folder, and the app's key code without the app ---- */

  function dataDir() {
    if (process.env.GNOT_DATA) return process.env.GNOT_DATA;
    if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Gonka Host Setup");
    if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Gonka Host Setup");
    return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "Gonka Host Setup");
  }
  /** The addresses of the wallets kept on this computer, read from their files' names: no passphrase, and nothing is made. */
  G.late.walletAddresses = () => {
    try {
      const { bech32 } = require(require.resolve("@scure/base", { paths: [ROOT] }));
      return fs.readdirSync(path.join(dataDir(), "keyring", "keyring-file")).filter((f) => /^[0-9a-f]{40}\.address$/.test(f))
        .map((f) => bech32.encode("gonka", bech32.toWords(Buffer.from(f.slice(0, 40), "hex"))));
    } catch (_) { return []; }
  };
  let keysModule = null;
  /** src/services/keys.js asks Electron for two things: where the data folder is, and the version for the public note. */
  function keys() {
    if (keysModule) return keysModule;
    const Module = require("module");
    const real = Module._load;
    const stand = { app: { getPath: () => dataDir(), getVersion: () => VERSION + " folder", isPackaged: true } };
    Module._load = function (request, ...rest) { return request === "electron" ? stand : real.call(this, request, ...rest); };
    try { fs.mkdirSync(dataDir(), { recursive: true }); keysModule = svc("keys"); } finally { Module._load = real; }
    return keysModule;
  }

  /* ---- the person's own terminal ----------------------------------------- */

  /** Stop unless a person is at a real terminal. An AI's commands run without one. */
  // GNOT's own checks drive the person's steps with answers typed in ahead. That exists only in the source code: when
  // the folder people get is put together, these lines are taken out (scripts/build-folder.js), so there nothing can
  // stand in for a person at a terminal.
  // check-only:start
  const AS_PERSON = !G.BUILT && !!process.env.GNOT_CHECK_AS_PERSON;
  const typedAhead = AS_PERSON ? fs.readFileSync(0, "utf8").split(/\r?\n/) : null;
  // check-only:end
  function yours(cmd, after, why = "it touches the wallet") {
    if (AS_PERSON || (process.stdin.isTTY && process.stdout.isTTY)) return;
    const e = new Error(`This step is the person's, not the AI's: ${why}.\nAsk them to open a terminal window of their own (PowerShell, Command Prompt or Terminal; not a terminal inside the AI tool) and run these two lines:\n   cd "${FOLDER || process.cwd()}"\n   ${cmd}\n${after || "Then carry on with:   gnot setup"}`);
    e.yours = true;
    throw e;
  }
  const clearScreen = () => process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
  /**
   * The person's keyboard, read one key at a time for the whole step. Questions that show what is typed and questions
   * that do not are answered through this one reader, and the terminal stays in the same way of reading from the first
   * question to the last. (Before, every question opened and closed a reader of its own, and the ones for a passphrase
   * switched the terminal's way of reading back and forth: in Windows PowerShell each closed reader left a read behind
   * that swallowed the next Enter, so Enter had to be pressed up to three times. Seen in a real setup, 29 Nov 2026.)
   * Ctrl+C wipes the screen before it stops: recovery words may be on it.
   */
  let keyboard = null;
  function openKeyboard() {
    if (keyboard) return keyboard;
    const stdin = process.stdin;
    const kb = { want: null, lastWasCR: false, shownAt: 0 };
    stdin.setRawMode(true); stdin.setEncoding("utf8"); stdin.resume();
    kb.close = () => { try { stdin.setRawMode(false); } catch (_) { /* not a terminal any more */ } stdin.pause(); stdin.removeListener("data", kb.on); keyboard = null; };
    kb.on = (chunk) => {
      const text = String(chunk);
      if (text === "\u0003") { clearScreen(); process.stdout.write("Stopped. Nothing more was done.\n"); kb.close(); process.exit(130); }
      if (text.charCodeAt(0) === 27) return;                         // arrows and the like: not part of an answer
      for (const ch of text) {
        if (ch === "\u0003") { clearScreen(); process.stdout.write("Stopped. Nothing more was done.\n"); kb.close(); process.exit(130); }
        const w = kb.want;
        if (!w) { kb.lastWasCR = ch === "\r"; continue; }           // typed while nothing was asked: it answers nothing
        if (ch === "\n" && kb.lastWasCR) { kb.lastWasCR = false; continue; }   // Enter can arrive as two characters
        kb.lastWasCR = ch === "\r";
        if (ch === "\r" || ch === "\n") {
          if (Date.now() - kb.shownAt < 120 && !w.buf) continue;     // a key still held down from the question before
          kb.want = null; process.stdout.write("\n"); w.res(w.secret ? w.buf : w.buf.trim());
        } else if (ch === "\u007f" || ch === "\b") { if (w.buf) { w.buf = w.buf.slice(0, -1); if (!w.secret) process.stdout.write("\b \b"); } }
        else if (ch >= " ") { w.buf += ch; if (!w.secret) process.stdout.write(ch); }
      }
    };
    stdin.on("data", kb.on);
    G.late.closeKeyboard = () => { if (keyboard) keyboard.close(); };   // so the program can end once the step is over
    return (keyboard = kb);
  }
  const question = (q, secret) => new Promise((res) => {
    if (typedAhead) { process.stdout.write(q + "\n"); const a = String(typedAhead.shift() || ""); return res(secret ? a : a.trim()); }
    const kb = openKeyboard();
    process.stdout.write(wrapped(q));
    kb.shownAt = Date.now();
    kb.want = { buf: "", secret, res };
  });
  /** A question in the person's terminal. */
  const ask = (q) => question(q, false);
  /** A line typed without showing on screen. */
  const askSecret = (q) => question(q, true);
  /** Long lines broken between words, never inside one, in a window narrower than the line. */
  function wrapped(text) {
    const width = Math.max(40, Math.min((process.stdout.columns || 100) - 1, 110));
    return String(text).split("\n").map((line) => {
      if (line.length <= width) return line;
      const words = line.split(" "), rows = [""];
      for (const w of words) { if (rows[rows.length - 1] && (rows[rows.length - 1] + " " + w).length > width) rows.push(w); else rows[rows.length - 1] += (rows[rows.length - 1] ? " " : "") + w; }
      return rows.join("\n");
    }).join("\n");
  }
  /** The last line of every step that is the person's: nobody should have to guess whether it is over. */
  function backToAI(next) {
    out("");
    out("==========================================================");
    out("  DONE. Go back to your AI and tell it:  done");
    out("==========================================================");
    if (next) out(next);
  }
  /** Show recovery words once, make sure they were written down, then wipe them off the screen. */
  async function showWords(words, whose) {
    const w = String(words).trim().split(/\s+/);
    const show = async () => {
      out("");
      out(`THE ${w.length} RECOVERY WORDS OF ${whose}`);
      out("Write them down on paper, in order. They are kept nowhere on this computer.");
      out("Anyone who has them has the wallet. Never type them into a chat, an AI, a website or a file.\n");
      for (let i = 0; i < w.length; i += 4) out("   " + w.slice(i, i + 4).map((x, k) => `${String(i + k + 1).padStart(2)}. ${x.padEnd(10)}`).join("  "));
      out("");
      await ask("Press Enter when they are written down. ");
      clearScreen();
    };
    await show();
    for (let tries = 0; ; tries++) {
      const a = Math.floor(Math.random() * w.length), b = (a + 1 + Math.floor(Math.random() * (w.length - 1))) % w.length;
      const [x, y] = [a, b].sort((p, q) => p - q);
      const typed = (await ask(`From your paper: word ${x + 1} and word ${y + 1}, with a space between${tries >= 1 ? " (or type show to see the words once more)" : ""}: `)).toLowerCase();
      if (typed === "show") { await show(); continue; }
      const got = typed.split(/\s+/);
      if (got[0] === w[x] && got[1] === w[y]) break;
      out("Those are not the two words. Look at the paper again.");
    }
    clearScreen();
  }
  async function passphraseOf(wallet) {
    const pass = await askSecret(`Passphrase of the wallet "${wallet.name}": `);
    const k = await keys().showKey(wallet.name, pass);
    if (k.address !== wallet.address) throw new Error("That passphrase opens a different wallet than the one this setup uses.");
    return pass;
  }

  /* ---- what is kept, and the order of things ----------------------------- */

  const S = () => { const s = readState(); s.setup = s.setup || {}; return s; };
  const done = (id, more) => keep((s) => { s.setup = s.setup || {}; s.setup[id] = true; if (more) more(s); });
  const dnsFile = (domain) => path.join(dataDir(), "dns", String(domain).replace(/[^A-Za-z0-9.-]/g, "_") + ".json");
  const publicUrl = (s) => { const n = s.net || {}; const https = n.scheme === "https"; return (https ? "https://" : "http://") + n.host + ":" + (https ? 8443 : 8000); };
  const pubkeyOf = (json) => { try { return JSON.parse(json).key; } catch (_) { return String(json); } };
  function current() {                                   // an old copy must not set a node up
    const st = standing();
    if (st.tooOld) throw new Error(`This copy (${st.version}) is older than the oldest one still supported (${st.minSupported}). Run: gnot update`);
  }
  // The wallet stands first: it needs GNK before the node can register, and a rented server costs money while a person looks for GNK.
  const STEPS = [
    { id: "wallet", who: "YOU", title: "The wallet", cmd: "gnot wallet new", hint: "Before any server is rented. It then needs GNK: `gnot wallet show` says how much and whether it has arrived. (A wallet already on this computer: `gnot wallet use <name>`.)" },
    { id: "connected", who: "AI", title: "Connect to the server", took: "1 min", cmd: "gnot server use <user>@<the server's address>", hint: "The person rents the server now, with the SSH key `gnot server key` prints pasted into the provider's form. Use the login line the provider shows (for example root@203.0.113.7 or ubuntu@203.0.113.7). `gnot status` says how much time there is before the next Proof of Compute, and that going ahead is the person's choice." },
    { id: "checked", who: "AI", title: "Health check", took: "3 min with its fixes", cmd: "gnot server check", hint: "For anything marked FIX, `gnot server fix all` shows what every fix would do. Run it with --yes only once the person agrees." },
    { id: "picked", who: "AI", title: "Model and GPUs", took: "1 min", cmd: "gnot setup pick", hint: "It lists the setups that fit this server. Which model to run is the person's choice: show them the list with what each mines (`gnot facts`), say which you would take and why, and wait for their answer. Then `gnot setup pick <file>`." },
    { id: "written", who: "AI", title: "Write the configuration", took: "1 min", cmd: "gnot setup write", hint: "It also suggests a host for each model the node does not run. Those are the person's choices too: `gnot node choices` shows every host with its record." },
    // The chain node is started before the model files come down: catching up with the network is the longest wait of
    // a setup (about an hour when timed), and it can run while everything else is done.
    { id: "started", who: "AI", title: "Start the chain node", took: "12 min, then it catches up by itself (about an hour)", cmd: "gnot setup start", hint: "It downloads Gonka's programs and starts the chain node, which then catches up with the network by itself while the next steps are done. Run it again if it is cut off." },
    { id: "weights", who: "AI", title: "Download the model files", took: "16 min", cmd: "gnot setup weights", hint: "Long: tens of GB. If your tool cuts a command off, run it again: it carries on. While it runs, the person can already do their signing step (`gnot node sign`)." },
    { id: "signed", who: "YOU", title: "Register and give the node its permissions", took: "5 min", cmd: "gnot node sign" },
    { id: "launched", who: "AI", title: "Launch the node", took: "1 min", cmd: "gnot setup launch" },
    { id: "collateral", who: "YOU", title: "Collateral", took: "3 min", cmd: "gnot node collateral", hint: "Without it only a fifth of the node's weight counts. The amount is small and the person chooses it; they can also type skip, to leave it for later." },
    { id: "verified", who: "AI", title: "Verify", took: "until the chain node has caught up", cmd: "gnot setup verify --wait", hint: "It looks every minute until the node is ready, then stays through the Proof of Compute and says whether the node is on the epoch's list." }
  ];
  /** "Step 6 of 11 is done." after each step, so the person always knows how far along the setup is. */
  const stepDone = (id) => { const i = STEPS.findIndex((x) => x.id === id); return i < 0 ? "" : `Step ${i + 1} of ${STEPS.length} is done.`; };
  function need(...ids) {
    const s = S();
    const miss = STEPS.find((x) => ids.includes(x.id) && !s.setup[x.id]);
    if (miss) throw new Error(`First: ${miss.title}  (${miss.who === "YOU" ? "the person runs" : "run"} \`${miss.cmd}\`). \`gnot setup\` shows where things stand.`);
    return s;
  }
  /**
   * What the wallet needs, worked out as the app's wallet step does: a little to register; and for the fee of every
   * Proof of Compute, ten epochs at the most a host with one server paid last epoch. When that cannot be read, Gonka's
   * own suggested reserve stands in, never the small amount that only registers.
   */
  function walletNeeds(fees) {
    const k = K.get(), setup = Number(k.setupNgonka) || 10000000;
    const high = fees && fees.small ? Number(fees.small.high) || 0 : 0, typical = fees && fees.small ? Number(fees.small.typical) || 0 : 0;
    return { setup, fees: high > 0 ? Math.max(setup, 10 * high) : Math.round((Number(k.feeStartGnk) || 10) * 1e9), measured: high > 0, typical, high, guide: Number(k.feeStartGnk) || 10 };
  }
  const HOW_TO_GET = "How to get GNK: from a Gonka wallet the person already has (Keplr, Tangem), send it to that address. No GNK yet: someone who holds GNK can send it. Start with a small amount: transfers cannot be undone.";

  /* ---- the server --------------------------------------------------------- */

  /**
   * Every server's identity is remembered in my-node/known-servers.json the first time this folder connects to it
   * (an address, a fingerprint, a date: nothing secret). A server that shows another identity later is not talked to:
   * nothing is sent, and the message below says what to ask the person. Only the person knows whether they installed
   * the server again or rented a new one at the same address, so only `gnot server use ... --new-server` replaces it.
   */
  function executor() {
    const X = require(path.join(ROOT, "src", "executor"));
    X.setKnownServersFile(path.join(G.HOME, "known-servers.json"));
    return X;
  }
  function otherIdentity(e, sv) {
    if (!e || e.code !== "SERVER_IDENTITY_CHANGED") return e;
    const id = e.identity || {}, login = `${sv.username || "root"}@${sv.host}${(sv.port || 22) !== 22 ? " -p " + sv.port : ""}`;
    const err = new Error(
      `The server at ${sv.host} does not identify itself as it did when this folder first connected to it${id.since ? " (" + id.since + ")" : ""}. Nothing was sent to it.` + NL +
      `   then: ${id.before || "(not kept)"}` + NL + `   now:  ${id.now}` + NL +
      "Ask the person, do not decide this yourself: did they install the server again, or rent a new server that was given the same address?" + NL +
      `   Yes: gnot server use ${login} --new-server   (the new identity is remembered, and the setup starts on it)` + NL +
      "   No: stop here. Something between this computer and the server may be answering in its place. The person checks the server at their provider first.");
    err.code = e.code;
    return err;
  }
  async function withServer(fn, server, opts = {}) {
    const s = S(), sv = server || s.server;
    if (!sv || (sv.mode !== "local" && !sv.host)) throw new Error("No server yet. Run: gnot server use <user>@<the server's address>   (the login line the provider shows, for example root@203.0.113.7 or ubuntu@203.0.113.7)");
    const { SshDriver, LocalDriver } = executor();
    let d;
    if (sv.mode === "local") {
      // this computer as "the server": for GNOT's own tests only, never offered to a person
      if (!process.env.GNOT_ALLOW_LOCAL) throw new Error("A node needs a GPU server reached over SSH. Run: gnot server use <user>@<the server's address>");
      d = new LocalDriver();
      if (process.platform === "win32" && !(await d.exec("echo WSL_OK")).stdout.includes("WSL_OK")) throw new Error("This computer has no Linux to test with.");
    } else {
      d = new SshDriver();
      try { await d.connect({ host: sv.host, port: sv.port || 22, username: sv.username || "root", privateKeyPath: sv.privateKeyPath || undefined, trustNewIdentity: !!opts.newServer }); }
      catch (e) { throw otherIdentity(e, sv); }
      if (d.identity && d.identity.state === "first") note(`First connection to ${sv.host} from this folder. Its identity (${d.identity.fingerprint}) is remembered in my-node/known-servers.json; a server at this address that shows another one later is not talked to.`);
      if (d.identity && d.identity.state === "replaced") note(`The new identity of ${sv.host} (${d.identity.fingerprint}) is remembered from now on.`);
    }
    try { return await fn(d, s); } finally { try { d.dispose(); } catch (_) { /* closed */ } }
  }
  const stream = (text) => process.stderr.write(String(text));   // what the server prints: progress, never part of an answer
  /**
   * The same, for the long steps: a download prints thousands of progress lines, and an AI pays for every one it
   * reads (a real setup ran its AI out of room that way, 29 Nov 2026). So every line goes into a file in
   * my-node/logs, and the screen gets the lines that say something, plus one line every half minute while only
   * progress comes. Markers the steps print for the program's own use are never shown.
   */
  const PROGRESS = /\d+(\.\d+)?\s*%|\b(Downloading|Extracting|Waiting|Verifying Checksum|Pulling fs layer|Download complete|Pull complete|Already exists|Updating files|Receiving objects|Resolving deltas|Counting objects|Compressing objects|Fetching \d+ files|Unpacking|Setting up|Selecting previously|Preparing to unpack|Reading package lists|Reading database|Building dependency tree|Reading state information|Processing triggers|Creating|Created|Starting|Started|Running|Pulling|Pulled)\b|^(Get|Hit|Ign):\d+|\bit\/s\]|\bs\/it\]|^\s*[0-9a-f]{12}\s/;
  const MARKER = /^(HARDENED|CAPS_OK|IDS_OK|CDI_FIXED|KEY_IS_THERE|OK|DRIVER=\d+)\s*$/;
  let logFile = null;
  const lastLog = () => logFile || path.join(G.HOME, "logs");
  function quiet(name) {
    const dir = path.join(G.HOME, "logs");
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* then nothing is kept, and the step still runs */ }
    logFile = path.join(dir, `${name}-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`);
    const file = logFile;
    let rest = "", lastShown = Date.now(), lastProgress = "", hidden = 0;
    return (text) => {
      const s = String(text);
      try { fs.appendFileSync(file, s); } catch (_) { /* not kept */ }
      const lines = (rest + s).split(/\r\n|\r|\n/);
      rest = lines.pop();
      for (const raw of lines) {
        const line = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trimEnd();
        if (!line.trim() || MARKER.test(line.trim())) continue;
        // a line that names trouble is always shown, whatever else is in it
        if (PROGRESS.test(line) && !/error|fail|denied|cannot|can't|unable|no space|not found|refused|unauthorized|timed? ?out/i.test(line)) {
          lastProgress = line.trim(); hidden++;
          if (Date.now() - lastShown > 30000) { process.stderr.write(`  … still working: ${lastProgress.slice(0, 110)}\n`); lastShown = Date.now(); }
          continue;
        }
        process.stderr.write(line + "\n"); lastShown = Date.now();
      }
    };
  }
  /**
   * Is a node already working on this server? What this folder remembers says so only for a node it launched itself:
   * after `setup reset`, or in a second copy of the folder, the server has to be asked. (The ML node's container runs
   * from the launch on, not before.)
   */
  async function runningNode(d) {
    try { return /\S/.test((await d.exec("docker ps -q --filter name=mlnode 2>/dev/null | head -1", { timeoutMs: 20000 })).stdout || ""); } catch (_) { return false; }
  }
  const RUNNING = "A node is already running on this server (its ML node is up), though this folder has no record of launching it.";
  const facts = (s) => (s.scan && s.scan.facts) || {};
  /** Gonka's programs must have a build for this server's processor: found before anything long is downloaded. */
  async function archCheck(d) {
    const deploy = svc("deploy");
    try {
      const [images, arch] = await Promise.all([deploy.listComposeImages(d), deploy.serverArch(d)]);
      const bad = (await N.checkImageArchs(images, arch)).filter((r) => !r.ok);
      if (bad.length) throw Object.assign(new Error(`Gonka's programs have no build for this server's processor (${arch}): ${bad.map((b) => b.image).join(", ")}. Nothing was started. This server cannot run a node.`), { stop: true });
    } catch (e) { if (e.stop) throw e; /* could not be read: the start step asks again */ }
  }

  command("server", "server key|password|use|check|fix|diagnostics|minute|run", "The server: its SSH key, the connection, the health check and its fixes", async () => {
    const sub = rawArgs[1];
    if (sub === "key") {
      const k = await keys().sshKeygen();
      keep((s) => { s.keyPath = k.privatePath; });
      out(k.existed ? "This computer already has the SSH key GNOT made. Its public half:" : "Made an SSH key on this computer. Its public half:");
      out("\n" + k.publicKey.trim() + "\n");
      return out(`Paste that line into the provider's "SSH key" box when renting the server. The private half stays on this computer (${k.privatePath}); \`gnot server use\` finds it by itself.`);
    }
    if (sub === "use") {
      current();
      const rest = rawArgs.slice(2);
      let sv;
      if (rest[0] === "local") sv = { mode: "local" };
      else {
        const at = rest.find((x) => /@/.test(x)) || "";
        const [username, host] = at.split("@");
        if (!username || !host) throw new Error("Give it as the provider shows it, user and address: gnot server use root@203.0.113.7   (or ubuntu@203.0.113.7)   [-p 22] [-i path/to/private-key]   [--new-server, only when the person says the server at this address is a new or reinstalled one]");
        const p = rest.indexOf("-p"), i = rest.indexOf("-i");
        const made = keys().sshKeyInfo(), st = S();
        const key = i >= 0 ? rest[i + 1] : st.keyPath || (st.server && st.server.privateKeyPath) || (made && made.privatePath) || "";
        if (!key) throw new Error("No SSH key to connect with. `gnot server key` makes one; or name yours with -i.");
        sv = { mode: "ssh", host, port: p >= 0 ? Number(rest[p + 1]) || 22 : 22, username, privateKeyPath: key };
      }
      // only a server that answers is kept: a wrong address or key never sticks.
      // A server that was rented a minute ago is often still starting: its address answers and its SSH port does not
      // yet. That is waited out here (up to three minutes), instead of failing with a timeout nobody can read.
      let info = null, replaced = false;
      for (let tries = 0; ; tries++) {
        try {
          info = await withServer(async (d) => { replaced = !!(d.identity && d.identity.state === "replaced"); return (await d.exec("uname -a && whoami")).stdout.trim(); }, sv, { newServer: flags.has("--new-server") });
          break;
        }
        catch (e) {
          if (e && e.code === "SERVER_IDENTITY_CHANGED") throw e;
          const starting = sv.mode === "ssh" && /timed out|handshake|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ETIMEDOUT|connect/i.test(String(e && e.message)) && !/authentication|auth methods|permission denied|key/i.test(String(e && e.message));
          if (!starting || tries >= 8) throw starting ? new Error(`${sv.host} did not let this computer in after three minutes (${e.message}). Check with the person: is the server shown as running at the provider, is this its address, and is port 22 the SSH port the provider names? Then run the same command again.`) : e;
          note(tries === 0 ? "The server does not answer yet. A server that was just rented can take a few minutes to start: trying again every 20 seconds…" : "  not yet…");
          await new Promise((r) => setTimeout(r, 20000));
        }
      }
      const before = S().server || null;
      // a server that shows a new identity, which the person confirmed, is another server, even at the address of the one before
      const other = !before || before.mode !== sv.mode || before.host !== sv.host || replaced;
      let putAside = false;
      keep((s) => {
        s.setup = s.setup || {};
        if (other) {
          // a different server starts from nothing but the wallet: no address, no progress, no picked setup of the other one
          putAside = Object.keys(s.setup).some((id) => id !== "wallet" && id !== "connected");
          s.setup = s.wallet ? { wallet: true } : {};
          delete s.net;
        } else delete s.setup.checked;
        delete s.scan;
        s.server = sv;
        s.setup.connected = true;
      });
      out("Connected.\n" + info);
      if (sv.mode === "ssh" && !/\broot\s*$/.test(info)) out(`(Logged in as ${sv.username}, not root. That is fine as long as this user may use sudo without a password; the health check finds out.)`);
      if (putAside) out("\nThis is a different server than the one this folder worked on before. That progress was put aside; the wallet stays.");
      return out(`\n${stepDone("connected")} Next: gnot server check`);
    }
    if (sub === "check") {
      current(); need("connected");
      note("Checking the server against everything Gonka needs…");
      await N.repoGpuConfigs().catch(() => []);      // GPU kinds Gonka added since this copy was made: the check has to know them, as the app does before its own
      const res = await withServer((d) => svc("scan").runScan(d));
      let moved = false;
      keep((s) => {
        s.scan = { at: new Date().toISOString(), ok: res.ok, facts: res.facts, items: res.items.map((i) => ({ id: i.id, status: i.status, fixable: !!i.fixable })) };
        s.setup = s.setup || {}; s.setup.checked = !!res.ok; s.net = s.net || {};
        // the address the server shows to the internet, read afresh every time, unless the person set one
        if (!s.net.byPerson && res.facts.publicIp && s.net.host !== res.facts.publicIp) {
          if (s.net.host && s.setup.written) { delete s.setup.written; delete s.setup.signed; moved = true; }
          s.net.host = res.facts.publicIp; s.net.scheme = "http";
        }
      });
      if (flags.has("--json")) { if (!res.ok) process.exitCode = 2; return out(JSON.stringify({ ...res, publicAddress: S().net && S().net.host ? publicUrl(S()) : null }, null, 2)); }
      for (const i of res.items) out(`${i.status === "pass" ? "  ok  " : i.status === "warn" ? " warn " : " FAIL "} ${i.label}${i.detail ? ": " + i.detail : ""}${i.status !== "pass" && i.fixable ? `   [FIX: gnot server fix ${i.id}]` : ""}`);
      out("");
      const st = S();
      if (st.net && st.net.host) out(`The node's public address will be ${publicUrl(st)} (${st.net.byPerson ? "as it was set by hand" : "the address this server shows to the internet"}). If the provider lists another public address for it: gnot setup net http <ip>`);
      if (moved) out("That address changed since the configuration was written: `gnot setup write` has to run again, and the person signs again.");
      out("Not tested here: that ports 8000 and 5000 are open to the internet (the provider's firewall), and that the server is a dedicated one, not spot. Ask the person; the last step tests the ports from outside.");
      if (res.items.some((i) => i.status === "warn")) out("A line marked warn does not stop the setup. Say it to the person and let them decide.");
      if (!res.ok) process.exitCode = 2;
      const fixable = res.items.filter((i) => i.status !== "pass" && i.fixable).map((i) => i.id);
      return out(res.ok ? `The server passes. ${stepDone("checked")} Next: gnot setup pick   (it lists the setups that fit; which model to run is the person's choice)`
        : "Not ready yet: everything marked FAIL has to pass. A FAIL with no fix means this server cannot run a node."
          + (fixable.length ? ` All ${fixable.length === 1 ? "of it" : fixable.length + " fixes"} at once: \`gnot server fix all\` shows what each would do and runs nothing; tell the person, and add --yes once they agree. Then \`gnot server check\` again.` : " After a fix, run `gnot server check` again."));
    }
    if (sub === "fix") {
      current(); need("connected");
      const id = rawArgs[2], s = S();
      if (!id) throw new Error("Which one? gnot server fix <id>, or gnot server fix all   (the ids are in `gnot server check`)");
      if (!s.scan) throw new Error("Run `gnot server check` first: a fix is for something the check found.");
      if (id === "all") {
        // every fix the last check asked for, shown first and run only on the person's word: one question instead of four
        const ids = (s.scan.items || []).filter((x) => x.status !== "pass" && x.fixable).map((x) => x.id);
        if (!ids.length) return out("The last health check asked for no fix.");
        if (s.setup.launched && !flags.has("--again")) throw new Error("This node is already launched. A fix can restart the server and cost the epoch. Only if the person asks for it: add --again.");
        const plans = ids.map((x) => ({ id: x, plan: svc("fixes").planFix(x, facts(s)) })).filter((x) => x.plan);
        out(`The last health check asked for ${plans.length} fix${plans.length === 1 ? "" : "es"}:`);
        for (const p of plans) out(`  ${p.id.padEnd(14)} ${p.plan.description}`);
        if (!flags.has("--yes")) return out("\nNothing was run. Tell the person what each does (`gnot server fix <id>` shows the exact commands of one). Once they agree: gnot server fix all --yes");
        for (const p of plans) {
          note(`\n${p.id}: ${p.plan.description}…`);
          const r = await withServer(async (d) => {
            if (!flags.has("--again") && await runningNode(d)) throw new Error(RUNNING + " A fix can restart the server and cost the epoch. Nothing was run. Only if the person asks for it: add --again.");
            return svc("fixes").runFix(d, p.id, facts(s), quiet(p.id));
          });
          if (r.code !== 0) throw new Error(`The fix "${p.id}" failed: ${String(r.stderr || "").trim().split("\n").slice(-6).join("\n") || "see " + lastLog()}`);
          out(`  done  ${p.id}`);
          if (p.id === "cuda") return out("\nThe server restarts for the new driver: wait two minutes, then `gnot server check`. The other fixes are asked for again by that check if they are still needed.");
        }
        return out("\nAll done. Now: gnot server check");
      }
      const item = (s.scan.items || []).find((x) => x.id === id);
      if (!item || item.status === "pass" || !item.fixable) throw new Error(`The last health check did not ask for "${id}"${item && item.status === "pass" ? " (it passed)" : ""}. A fix runs only for what the check marks FIX.`);
      if (s.setup.launched && !flags.has("--again")) throw new Error("This node is already launched. A fix can restart the server and cost the epoch. Only if the person asks for it: add --again.");
      const plan = svc("fixes").planFix(id, facts(s));
      if (!plan) throw new Error(`GNOT has no fix for "${id}".`);
      out(plan.description);
      if (plan.cmd) out("\nIt runs, on the server:\n  " + plan.cmd.split("\n").join("\n  "));
      if (!flags.has("--yes")) return out("\nNothing was run. Tell the person what it does. Once they agree: gnot server fix " + id + " --yes");
      const r = await withServer(async (d) => {
        if (!flags.has("--again") && await runningNode(d)) throw new Error(RUNNING + " A fix can restart the server and cost the epoch. Nothing was run. Only if the person asks for it: add --again.");
        return svc("fixes").runFix(d, id, facts(s), quiet(id));
      });
      if (r.code !== 0) throw new Error(String(r.stderr || "").trim().split("\n").slice(-8).join("\n") || "The fix failed: every line the server printed is in " + lastLog());
      out(id === "cuda" ? "\nDone. The server restarts for the new driver: wait two minutes, then `gnot server check`." : "\nDone. Now: gnot server check");
      return;
    }
    if (sub === "password") {
      // Some providers give a password and no place to paste an SSH key. The AI's steps run without a person, so they
      // cannot type a password, and a password is never kept. So the person logs in with it once, here, and this puts
      // the public half of GNOT's own SSH key on the server. From then on `gnot server use` connects with the key.
      current();
      const at = (rawArgs.slice(2).find((x) => /@/.test(x)) || ""), [username, host] = at.split("@");
      if (!username || !host) throw new Error("gnot server password root@<the server's address> [-p <port>]");
      const p = rawArgs.indexOf("-p"), port = p >= 0 ? Number(rawArgs[p + 1]) || 22 : 22;
      yours(`gnot server password ${at}${port !== 22 ? " -p " + port : ""}`, "When they have done it:   gnot server use " + at);
      const k = await keys().sshKeygen();
      out(`This logs in to ${at} with the password once and adds this line to the server's list of keys that may log in:` + NL);
      out("   " + k.publicKey.trim() + NL);
      out("The password is used for this one login and kept nowhere.");
      const password = await askSecret(`Password of ${at} (it does not show as you type): `);
      const { SshDriver } = executor();
      const d = new SshDriver();
      // The password goes only to a server that shows the identity remembered for this address (or to one never seen before).
      try { await d.connect({ host, port, username, password }); }
      catch (e) { throw otherIdentity(e, { host, port, username }); }
      try {
        const line = k.publicKey.trim().replace(/'/g, "");
        const r = await d.exec(`mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && (grep -qxF '${line}' ~/.ssh/authorized_keys || echo '${line}' >> ~/.ssh/authorized_keys) && echo KEY_IS_THERE`, { timeoutMs: 30000 });
        if (!/KEY_IS_THERE/.test(r.stdout || "")) throw new Error("The key could not be added: " + String(r.stderr || r.stdout || "no answer").trim().slice(0, 300));
      } finally { try { d.dispose(); } catch (_) { /* closed */ } }
      keep((x) => { x.keyPath = k.privatePath; });
      out(NL + "The key is on the server.");
      return backToAI("It connects with:   gnot server use " + at + (port !== 22 ? " -p " + port : ""));
    }
    if (sub === "diagnostics") { need("connected"); return out(await withServer((d) => svc("deploy").diagnostics(d))); }
    if (sub === "minute") {
      // What the server shows for the minutes around a re-check (src/services/machinelog.js). It only reads.
      need("connected");
      const L = svc("machinelog");
      let at = null, machines = [], why = "";
      const given = rawArgs.slice(2);
      const asTime = (x) => { const t = /^\d{9,11}$/.test(x) ? Number(x) * 1000 : Date.parse(x); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
      if (given.length && asTime(given[0])) { at = asTime(given[0]); machines = given.slice(1); }
      else {
        // no time given: the newest re-check of this epoch that machines of the node failed
        machines = given;
        const address = G.addressFrom();
        const d = await M.overview(await seeds(), address, { epochs: 7, own: !!G.yoursBy(address) });
        const r = d.checkup && d.checkup.remeasured;
        const low = M._internal.lowAgain(r);
        if (!low) {
          const k = r && r.events ? r.events.length : 0;
          return out(k ? `Epoch ${r.epoch} has had ${k} re-check${k === 1 ? "" : "s"} so far, and every machine passed the newest one. There are no minutes to look at.\nTo look at another moment: gnot server minute <time, like 2026-12-02T14:05Z> [machine …]`
            : "This epoch has had no re-check yet, so there are no minutes to look at.\nTo look at another moment: gnot server minute <time, like 2026-12-02T14:05Z> [machine …]");
        }
        at = low.at;
        if (!machines.length) machines = low.none.concat(low.low);
        why = `The newest re-check of epoch ${low.epoch}, ${low.atEst ? "about " : ""}${G.when(new Date(at).getTime())}: ${[low.none.length ? low.none.join(", ") + " gave no answer" : "", low.low.length ? low.low.join(", ") + " fell short" : ""].filter(Boolean).join("; ")}.`;
      }
      const r = await withServer((d) => L.look(d, { at, machines }));
      if (flags.has("--json")) return out(JSON.stringify(r, null, 2));
      const fmt = { when: (sec) => G.when(sec * 1000), span: (sec) => G.span(sec * 1000) };
      const fill = (x) => (x ? x[0].replace(/\{(\w+)\}/g, (_, k) => (x[1][k] === undefined ? "" : String(x[1][k]))) : "");
      const said = L.describe(r, fmt), LN = [];
      LN.push("THOSE MINUTES ON THE SERVER", why || `${G.when(new Date(at).getTime())}${machines.length ? ": " + machines.join(", ") : ""}`, `Looked at: ${fmt.when(r.from)} to ${fmt.when(r.to)}. Nothing on the server was changed.`, "");
      if (!r.reached) { LN.push("The server answered, but not with what was asked for. Is Docker installed on it, and is this the server the node runs on? `gnot server diagnostics` shows what runs there."); return out(LN.join(NL)); }
      if (said.quiet) LN.push(fill(said.quiet), "Then the cause is not one this server writes down. Try: watch the machine's GPU while a measurement runs (nvidia-smi), and see whether another program uses it. If the machine runs on another server, look there.", "");
      for (const x of said.rows) {
        LN.push(`${x.level >= 2 ? "!!" : x.level === 1 ? "! " : "· "} ${fill(x.what)}`);
        for (const l of x.lines) LN.push("      | " + l);
        if (x.todo) LN.push("   What to try: " + fill(x.todo));
      }
      const listed = r.machines.filter((m) => m.here !== null);
      if (listed.length) LN.push("", "As the node lists them now: " + listed.map((m) => `${m.id} ${String(m.status || "?").toLowerCase()}${m.here === false ? " (on " + m.host + ")" : ""}`).join(" · "));
      for (const n of said.notes) LN.push(fill(n));
      LN.push("", "Lines are cut short, and anything in them that looks like a password or a key is masked. Say what was found in plain words, and which step is the person's.");
      return out(LN.join(NL));
    }
    if (sub === "run") {
      need("connected");
      const cmd = allArgs.slice(allArgs.indexOf("run") + 1).join(" ");       // as typed, also what starts with --
      if (!cmd) throw new Error("gnot server run \"<a command to run on the server>\"");
      const r = await withServer((d) => d.exec(cmd, { timeoutMs: 10 * 60 * 1000 }));
      if (r.stdout) out(r.stdout.trimEnd());
      if (r.stderr) note(r.stderr.trimEnd());
      process.exitCode = r.code;
      return;
    }
    throw new Error("gnot server key | password <user@host> | use <user@host> | check | fix <id> [--yes] | diagnostics | minute [time] [machine …] | run \"<command>\"");
  });

  /* ---- the wallet (the person's) ------------------------------------------ */

  async function newPassphrase() {
    const names = keys().keyringKeyNames();
    if (names.length) {
      out(`This computer already keeps ${names.length === 1 ? "a wallet" : names.length + " wallets"}: ${names.join(", ")}.`);
      out("Every wallet on one computer is locked with the same passphrase, so the new wallet takes that one too.");
      out("You do not know it? Press Ctrl+C to stop; nothing is changed. Then `gnot wallet reset` deletes the wallets kept here, so you can start again with a passphrase of your own (it says first what that means)." + NL);
      for (let tries = 0; ; tries++) {
        const pass = await askSecret("That passphrase (it does not show as you type): ");
        try { await keys().showKey(names[0], pass); return pass; }
        catch (_) {
          if (tries >= 2) throw new Error("That is not the passphrase of the wallets kept on this computer. Nothing was changed.\nIf it is lost:   gnot wallet reset   (it deletes the wallets kept here; it says first what that means)");
          out("That is not the passphrase of the wallets kept here. Once more, or Ctrl+C to stop.");
        }
      }
    }
    for (;;) {
      const a = await askSecret("Choose a passphrase for the wallet (8 characters or more): ");
      if (a.length < 8) { out("Too short."); continue; }
      if (a === await askSecret("The same passphrase again: ")) return a;
      out("They differ. Once more.");
    }
  }
  function keepWallet(name, k) {
    const pub = pubkeyOf(k.pubkey);
    let redo = false;
    keep((s) => {
      s.setup = s.setup || {};
      // a configuration already on the server names the wallet it was written for
      redo = !!(s.setup.written && s.wallet && s.wallet.pubkey !== pub);
      if (redo) { delete s.setup.written; delete s.setup.signed; }
      s.wallet = { name, address: k.address, pubkey: pub }; s.address = k.address; s.setup.wallet = true;
      s.nodes = (Array.isArray(s.nodes) ? s.nodes : []).filter((n) => n && n.address !== k.address); s.nodes.unshift({ address: k.address, name: "" });
    });
    if (redo) out("The configuration on the server names the earlier wallet: `gnot setup write` has to run again.");
  }

  command("wallet", "wallet new|import|use|show|reset", "The wallet: make it (the 24 words are shown once, to you), or show its address and whether it has GNK", async () => {
    const sub = rawArgs[1], name = rawArgs[2] || "gonka-account-key";
    if (sub === "show" || !sub) {
      const s = S(), sd = await seeds();
      const [bal, fees] = await Promise.all([s.wallet ? N.balanceOf(sd[0], s.wallet.address).catch(() => null) : null, M.typicalFees().catch(() => null)]);
      const w = walletNeeds(fees);
      const state = !s.wallet || bal === null ? "unknown" : bal >= w.fees ? "funded" : bal >= w.setup ? "registers" : "empty";
      if (flags.has("--json")) return out(JSON.stringify({ name: s.wallet ? s.wallet.name : null, address: s.wallet ? s.wallet.address : null, balanceNgonka: bal, toRegisterNgonka: w.setup, wantsNgonka: w.fees, feesMeasured: w.measured, funded: state === "funded", canRegister: state === "funded" || state === "registers" }, null, 2));
      // What a node costs to run, said per epoch, and how long a balance lasts: never one lump "it wants this much".
      const first = Number(K.get().firstDayCostGnk) || 0;
      const feeLine = w.measured ? `Then a fee at every Proof of Compute, about once a day: hosts with one server paid about ${gnkOf(w.typical, 3)} last epoch, the most ${gnkOf(w.high, 3)}.`
        : `Then a fee at every Proof of Compute, about once a day (what hosts paid last epoch could not be read just now; Gonka's guide suggests keeping about ${w.guide} GNK as a reserve that lasts a long time).`;
      const lasts = (ngonka) => (w.measured && w.typical > 0 ? ` ${gnkOf(ngonka, 3)} lasts a one-server node about ${Math.floor(Math.max(0, ngonka - w.setup) / w.typical)} epochs at the usual fee, ${Math.floor(Math.max(0, ngonka - w.setup) / w.high)} at the highest.` : "");
      const firstLine = first ? ` A timed setup spent about ${first} GNK in its first day in all: registering, its permissions, its choices and one Proof of Compute.` : "";
      if (!s.wallet) {
        out("No wallet yet. The person runs: gnot wallet new   (before any server is rented)");
        out(`It then needs GNK. To register: about 0.001 GNK; send ${gnkOf(w.setup, 3)} to be safe. ${feeLine}${lasts(1e9)}${firstLine}`);
        out("How much to send is the person's choice.");
        return out(HOW_TO_GET);
      }
      out(`Wallet "${s.wallet.name}": ${s.wallet.address}`);
      out(bal === null ? "Its balance could not be read just now." : `Balance: ${gnkOf(bal, 4)}`);
      if (state === "funded" || state === "registers") {
        const epochs = w.measured && w.typical > 0 ? Math.floor(Math.max(0, bal - w.setup) / w.typical) : null, atHigh = w.measured && w.high > 0 ? Math.floor(Math.max(0, bal - w.setup) / w.high) : null;
        out("Enough to register." + (epochs !== null ? ` After that it covers about ${epochs} Proofs of Compute at the usual fee (${gnkOf(w.typical, 3)}), ${atHigh} at the highest any one-server host paid last epoch (${gnkOf(w.high, 3)}).` : " " + feeLine));
        if (atHigh !== null && atHigh < 2) out("That is under two epochs at the highest fee. Without GNK for the fee, a node stays registered but is left out of the epoch and earns nothing: the person sends more before long. " + HOW_TO_GET);
        return;
      }
      out(`To register it wants at least ${gnkOf(w.setup, 3)}: an account the network has never seen cannot sign anything. ${feeLine}${lasts(1e9)}${firstLine}`);
      out("How much to send is the person's choice.");
      return out("Send GNK to the address above. " + HOW_TO_GET);
    }
    current();
    const unsure = (n) => (S().unconfirmed || []).includes(n);       // made here, and its words were never confirmed as written down
    const UNSURE = "Its recovery words were shown here once, and the step was left before they were confirmed as written down. If they are not on paper, in full and in order, nothing can bring this wallet back should this computer be lost: send it no GNK, and make another one.";
    if (sub === "new" && keys().keyringKeyNames().includes(name)) {
      throw new Error(`This computer already keeps a wallet named "${name}".` + (unsure(name) ? " " + UNSURE + `\nTo make another:   gnot wallet new <another-name>\nOnly if the words are on paper, the person runs:   gnot wallet use ${name}`
        : ` To use it for this node, the person runs:   gnot wallet use ${name}\nTo make a new one beside it:   gnot wallet new <another-name>`));
    }
    yours(`gnot wallet ${[sub, rawArgs[2]].filter(Boolean).join(" ")}`);
    if (sub === "new") {
      const pass = await newPassphrase();
      const k = await keys().createKey(name, pass);
      // noted before the words show, and taken back once two of them were typed from paper: a step left in between is remembered
      keep((s) => { s.unconfirmed = [...new Set([...(s.unconfirmed || []), name])]; });
      await showWords(k.mnemonic, "YOUR WALLET");
      keep((s) => { s.unconfirmed = (s.unconfirmed || []).filter((n) => n !== name); if (!s.unconfirmed.length) delete s.unconfirmed; });
      keepWallet(name, k);
      out(`The wallet "${name}" is made, on this computer only.\nIts address: ${k.address}`);
      return backToAI("It will show you the wallet's address and what to send to it: the wallet needs a little GNK before the node can register.");
    }
    if (sub === "import") {
      const pass = await newPassphrase();
      const words = (await askSecret("The recovery words, with spaces between (they do not show as you type): ")).toLowerCase().replace(/[^a-z]+/g, " ").trim();
      if (words.split(" ").length < 12) throw new Error("That is not a recovery phrase: it has fewer than 12 words.");
      const k = await keys().importKey(name, pass, words);
      keepWallet(name, k);
      out(`The wallet "${name}" is on this computer now.\nIts address: ${k.address}`);
      return backToAI();
    }
    if (sub === "use") {
      if (unsure(name)) {
        out(UNSURE);
        if ((await ask("Are all its recovery words on paper, in order? Type yes: ")).toLowerCase() !== "yes") return out("Nothing was changed. To make another wallet:   gnot wallet new <another-name>");
        keep((s) => { s.unconfirmed = (s.unconfirmed || []).filter((n) => n !== name); if (!s.unconfirmed.length) delete s.unconfirmed; });
      }
      const pass = await askSecret(`Passphrase of the wallet "${name}": `);
      const k = await keys().showKey(name, pass);
      // a wallet that already has a node: signing a setup here moves that node to the new server
      const p = await N.participant((await seeds())[0], k.address).catch(() => null), pd = p && (p.participant || p), url = pd && (pd.inferenceUrl || pd.inference_url);
      if (url) {
        out(`This wallet already has a node on the network, at ${url}. Signing a setup with it moves that node to the new server.`);
        if ((await ask("Use this wallet anyway? Type yes: ")).toLowerCase() !== "yes") return out("Nothing was changed.");
      }
      keepWallet(name, k);
      out(`This setup uses the wallet "${name}": ${k.address}`);
      return backToAI();
    }
    if (sub === "reset") {
      // The app's "Reset the keyring": every wallet kept on this computer is deleted. Only the 24 recovery words of each
      // can bring one back. Nothing on the network changes: the wallets, their GNK and their nodes are still there.
      const names = keys().keyringKeyNames();
      if (!names.length) return out("This computer keeps no wallet. There is nothing to reset.");
      const phrase = `delete ${names.length} wallet${names.length === 1 ? "" : "s"}`;
      out(wrapped(`This computer keeps ${names.length === 1 ? "one wallet" : names.length + " wallets"}: ${names.join(", ")}.`));
      out(wrapped(`This step deletes ${names.length === 1 ? "it" : "all of them"} from this computer. It is for one case: the passphrase is lost, so no wallet can be added or used. It cannot be undone.`));
      out("");
      out(wrapped("What it means:"));
      out(wrapped("- Nothing on the network changes. Each wallet, its GNK and its node stay where they are."));
      out(wrapped("- From then on a wallet can only be reached again with its 24 recovery words (`gnot wallet import`)."));
      out(wrapped("- So a wallet you still need must have its 24 words on paper. A wallet that holds nothing you need can simply go."));
      out("");
      if ((await ask(`To delete, type exactly:  ${phrase}     (anything else and nothing is deleted)` + NL + "> ")).toLowerCase() !== phrase) return out("Nothing was deleted.");
      const r = keys().resetKeyring();
      keep((x) => { if (x.wallet && r.removed.includes(x.wallet.name)) { delete x.wallet; if (x.setup) { delete x.setup.wallet; delete x.setup.signed; } } delete x.unconfirmed; });
      out(`Deleted from this computer: ${r.removed.join(", ")}.`);
      out("");
      return out("NEXT, in this same window. To make a new wallet:   gnot wallet new      To bring one back from its 24 words:   gnot wallet import");
    }
    throw new Error("gnot wallet new [name] | import [name] | use <name> | show | reset");
  }, { yours: false });

  /* ---- the other models: who the node hands its vote on them to ----------- */

  const proven = (h) => (h.modelEpochs == null || h.modelEpochs >= 10 || h.modelPlus) && (h.missedShare == null || h.missedShare <= 0.02) && (h.gpus == null || h.gpus > 1) && h.answers !== false;
  /** The app's own suggestion (renderer/app.js pickDelegate): a steady, mid-sized host that runs the model, a different one for each wallet. */
  function pickDelegate(model, data, self) {
    const list = ((data && data.byModel && data.byModel[model]) || []).filter((h) => h.address !== self);
    const share = (h) => (data && data.total ? h.weight / data.total : 0);
    const first = list.filter((h) => !h.listed && h.delegatedShare < 0.10 && share(h) >= 0.01 && share(h) < 0.15);
    const tiers = [first.filter(proven), first, list.filter((h) => !h.listed && h.delegatedShare < 0.10 && share(h) >= 0.01), list.filter((h) => !h.listed), list]
      .flatMap((x) => [x.filter((h) => h.answers !== false), x]);
    const pool = (tiers.find((x) => x.length) || []).slice().sort((a, b) => a.address.localeCompare(b.address));
    if (!pool.length) return null;
    let hsh = 0;
    for (const ch of String(self || "") + "|" + model) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
    return pool[hsh % pool.length].address;
  }
  function defaultChoices(data, runs, self) {
    return data.counted.map((c) => {
      const to = pickDelegate(c.id, data, self);
      if (runs.includes(c.id)) return { model: c.id, mode: to ? "delegate" : "off", to, own: true };
      return to ? { model: c.id, mode: "delegate", to } : { model: c.id, mode: "refuse" };
    });
  }
  /** The choice for the models this node does not run, said in words: the person signs it, so the person hears it first. */
  function sayChoices(choices, problem) {
    const others = (choices || []).filter((c) => !c.own);
    if (!choices) {
      out(`The choice for the models this node does not run could not be worked out just now${problem ? " (" + problem + ")" : ""}. It is tried again when the person signs.`);
      return out("With no choice on the network, a node gives up 15% of its reward for each model it does not run.");
    }
    if (!others.length) return out("This node runs every model the network counts, so it gives up nothing for the others.");
    out("For each model a node does not run, the network takes part of its reward: 5% when it hands its say on that model to a host that runs it, 10% when it refuses, 15% when it makes no choice.");
    for (const c of others) out(c.mode === "delegate" ? `  ${shortModel(c.model)}: its say goes to ${c.to}   (5%)${c.byPerson ? "   the person's choice" : "   GNOT's suggestion"}` : `  ${shortModel(c.model)}: ${c.byPerson ? "refused, the person's choice" : "no host to hand it to was found, so it is refused"}   (10%)`);
    for (const c of (choices || []).filter((x) => x.own && x.mode === "delegate")) out(`  ${shortModel(c.model)}, which this node runs itself: a stand-in, should it ever stop running it. Its say would then go to ${c.to}. It costs nothing while the node runs the model.`);
    if (others.some((c) => !c.byPerson)) {
      out("WHO GETS THE NODE'S SAY IS THE PERSON'S CHOICE, and they sign it. Before they sign: `gnot node choices` shows every host that runs each model with its record. Show them, say which you would take and why, and wait for their answer.");
      out("Keep what they choose with `gnot node choices pick <model> <host's address | refuse>`. Where they choose nothing, GNOT's suggestion above is what they sign.");
    } else out("These are the person's own choices. They sign them at `gnot node sign`, and can change them later with `gnot node choices set`.");
  }

  /** The same choice as the person sees it at the moment of signing: no instructions for an AI in it. */
  function sayChoicesSigned(choices) {
    for (const c of (choices || []).filter((x) => !x.own)) out(c.mode === "delegate" ? `  ${shortModel(c.model)}: the node's say goes to ${c.to}   (5% of the reward)${c.byPerson ? "   your choice" : "   GNOT's suggestion"}` : `  ${shortModel(c.model)}: refused   (10% of the reward)`);
    for (const c of (choices || []).filter((x) => x.own && x.mode === "delegate")) out(`  ${shortModel(c.model)}, which this node runs itself: should it ever stop running it, its say would go to ${c.to}. That costs nothing while it runs the model.`);
    out("  Every host that runs each model, with its record: your AI can show it (`gnot node choices`). This can be changed any time with `gnot node choices set`.");
  }

  /* ---- the setup, step by step -------------------------------------------- */

  command("setup", "setup [pick|net|write|weights|start|launch|verify|reset]", "Set a node up: `gnot setup` alone shows every step, who does it, and what comes next", async () => {
    const sub = rawArgs[1];
    if (!sub) return await showSetup();
    if (sub === "reset") {
      keep((s) => { s.setup = s.wallet ? { wallet: true } : {}; delete s.scan; delete s.net; });
      return out("This setup's progress is forgotten, with the health check and the node's public address. Nothing on the server was touched, and the wallet stays. Start again with `gnot server use`.");
    }
    current();

    if (sub === "pick") {
      const s = need("connected", "checked");
      const want = rawArgs[2];
      await withServer(async (d) => {
        const deploy = svc("deploy"), cfg = svc("configgen");
        if (!s.setup.cloned && !s.setup.written) { note("Getting Gonka's files onto the server…"); await deploy.cloneRepo(d, quiet("pick")); done("cloned"); }
        await archCheck(d);
        const sd = await seeds();
        const [files, gov, paying, repo] = await Promise.all([deploy.listNodeConfigs(d), N.governanceModels(sd[0]).catch(() => []), N.payingModels(sd[0]).catch(() => null), N.repoGpuConfigs().catch(() => [])]);
        const ranked = cfg.rankNodeConfigs(files, facts(s).gpus || []);
        const known = repo.length > 0;             // Gonka's list could be read, so each file can be set against the network
        const rows = ranked.map((r) => { const meta = repo.find((x) => x.file === r.file) || {};
          const approved = !known || !gov.length || gov.some((g) => g.id === meta.model);
          return { file: r.file, model: meta.model || "", gpu: meta.gpuClass || r.gpuClass || "", gpus: meta.gpuCount || 0, fits: !!r.matchesGpu && (!meta.gpuCount || (facts(s).gpus || []).length >= meta.gpuCount), approved, paid: !known || !paying || paying.includes(meta.model) }; });
        if (!want) {
          const mine = (facts(s).gpus || []);
          out(`This server: ${mine.length} GPU${mine.length === 1 ? "" : "s"}${mine[0] ? " (" + mine[0].name + ")" : ""}.\n`);
          // what each would mine on this very server, as the network measured that kind of setup this epoch
          const est = await svc("earnings").estimate().catch(() => null);
          const mines = (r) => { const c = est && (est.configs || []).find((x) => x.model === r.model && x.gpuClass === r.gpu && x.gpuCount === mine.length && x.gnkPerDay > 0); return c ? Math.round(c.gnkPerDay) : null; };
          out("Setups Gonka has a ready-made configuration for:");
          for (const r of rows) { const g = r.fits && r.approved && r.paid ? mines(r) : null;
            out(`  ${r.fits && r.approved && r.paid ? "FITS " : "     "} ${r.file.padEnd(52)} ${(shortModel(r.model) || "?") + " on " + (r.gpus || "?") + "x " + (r.gpu || "?")}${!r.approved ? "   (not approved by the network)" : !r.paid ? "   (not paid this epoch)" : g !== null ? `   mines about ${g.toLocaleString("en")} GNK a day on this server` : ""}`); }
          if (est && rows.some((r) => r.fits && mines(r) !== null)) out(`  (GNK a day: the work such machines proved in epoch ${est.epoch.index}, at what the last finished epochs paid. It moves every epoch.)`);
          if (!known) out("\nGonka's own list could not be read just now, so these could not be set against what the network approves and pays for. `gnot facts` shows that.");
          out("\nWHICH MODEL TO RUN IS THE PERSON'S CHOICE. Show them the ones marked FITS with what each mines, say which you would take and why, and wait for their answer.");
          out("Then:  gnot setup pick <file>");
          return out("A whole 8-GPU server uses the same file as half of it: the node runs it once per set of GPUs. What renting costs next to it: gnot facts");
        }
        const row = rows.find((r) => r.file === want);
        if (!row) throw new Error("No such file among Gonka's configurations: " + want);
        if ((!row.approved || !row.paid) && !flags.has("--anyway")) throw new Error(`${want} is for a model the network ${!row.approved ? "has not approved" : "does not pay for this epoch"}: a node on it earns nothing today. Pick another. (Only if the person insists on this one: add --anyway.)`);
        if (!row.fits && !flags.has("--anyway")) throw new Error(`${want} needs ${row.gpus}x ${row.gpu}, which this server does not have. Pick one marked FITS. (Only if the person insists on this one: add --anyway.)`);
        const text = await deploy.readRepoFile(d, want);
        const models = cfg.modelsInConfig(text);
        if (!models.length) throw new Error(`${want} names no model. Pick another.`);
        // another setup: its configuration and its model files are not on the server yet
        done("picked", (x) => { x.setup.config = { file: want, text, models }; delete x.setup.written; delete x.setup.weights; });
        out(`Picked ${want}: ${models.map(shortModel).join(", ")}. ${stepDone("picked")}\nNext: gnot setup write`);
      });
      return;
    }

    if (sub === "net") {
      const scheme = rawArgs[2];
      if (scheme === "http") {
        const host = rawArgs[3];
        if (!host) throw new Error("gnot setup net http <the server's public IP address>");
        // it is written into the node's settings on the server and into its registration: an address and nothing else
        const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
        if (!ip || ip.slice(1).some((x) => Number(x) > 255)) throw new Error(`"${host}" is not an IP address like 203.0.113.7. (For a domain with https the person runs: gnot setup net https)`);
        const [a, b] = [Number(ip[1]), Number(ip[2])];
        if (a === 10 || a === 127 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)) throw new Error(`${host} is an address inside a private network: the network could not reach the node there. Give the public address the provider lists.`);
        let redo = false;
        keep((s) => { s.setup = s.setup || {}; const changed = !s.net || s.net.host !== host; s.net = { scheme: "http", host, byPerson: true }; if (changed && s.setup.written) { delete s.setup.written; delete s.setup.signed; redo = true; } });
        out(`The node will answer at http://${host}:8000`);
        if (redo) out("The configuration on the server has the earlier address: `gnot setup write` has to run again, and the person signs again.");
        return;
      }
      if (scheme === "https") {
        // The app's "Secure: HTTPS with my own domain". The certificate is issued by proving the domain is the
        // person's through their DNS provider, and that takes a token of theirs: so this step is the person's, the
        // token is typed unseen, and it is kept beside the wallets (not in this folder) until `setup write` puts it
        // into the node's settings on the server, where Gonka's own setup needs it.
        yours("gnot setup net https", "When they have done it:   gnot setup write");
        const providers = K.get().dnsProviders || [];
        out("A node on your own domain, with https. Before this: the domain must already point at the server's IP address,");
        out("and ports 8443 and 5000 must be open to the internet at the provider." + NL);
        const domain = (await ask("Your domain name (for example mynode.example.com): ")).toLowerCase();
        if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) throw new Error("That is not a domain name. Nothing was changed.");
        const email = await ask("An email address for the certificate issuer (it writes there if a certificate is about to run out): ");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That is not an email address. Nothing was changed.");
        out(NL + "Who manages the domain's DNS?");
        providers.forEach((p, i) => out(`  ${i + 1}. ${p.label}`));
        const pick = providers[Number(await ask("Its number: ")) - 1];
        if (!pick) throw new Error("That is not one of them. Nothing was changed.");
        if (pick.id !== "cloudflare") out("Only Cloudflare is confirmed against Gonka's own documents. For the others the names of these settings follow the certificate tool's usual ones.");
        out("What you type next goes into the node's settings on the server, as Gonka's setup needs. Use a token that can only edit this domain's DNS." + NL);
        const dnsEnv = {};
        for (const e of pick.env || []) {
          if (e.hint) out("  (" + e.hint + ")");
          const v = e.secret ? await askSecret(`${e.label} (it does not show as you type): `) : await ask(`${e.label}: `);
          if (!v) throw new Error("Nothing was typed. Nothing was changed.");
          dnsEnv[e.key] = v;
        }
        const file = dnsFile(domain);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ dnsEnv, jwtSecret: crypto.randomBytes(24).toString("hex") }), { mode: 0o600 });
        let redo = false;
        keep((x) => { x.setup = x.setup || {}; if (x.setup.written) { delete x.setup.written; delete x.setup.signed; redo = true; } x.net = { scheme: "https", host: domain, domain, email, dnsProviderId: pick.id, byPerson: true }; });
        out(`${NL}The node will answer at https://${domain}:8443`);
        if (redo) out("The configuration on the server has the earlier address: `gnot setup write` has to run again, and you sign again.");
        backToAI();
        return;
      }
      throw new Error("gnot setup net http <ip>   |   gnot setup net https   (a domain of the person's own; that one is the person's step)");
    }

    if (sub === "write") {
      const s = need("connected", "checked", "wallet", "picked");
      if (!s.net || !s.net.host) throw new Error("The server's public address is not known. Run: gnot setup net http <the server's public IP address>");
      if (s.setup.launched && !flags.has("--again")) throw new Error("This node is already launched. Writing its configuration again changes a running node. Only if the person asks for it: add --again.");
      await withServer(async (d) => {
        const deploy = svc("deploy");
        if (!flags.has("--again") && await runningNode(d)) throw new Error(RUNNING + " Writing its configuration changes a running node. Nothing was written. Only if the person asks for it: add --again.");
        // never a second key on a server that has one; and only what answers the SERVER counts as a seed
        const keyName = s.setup.serverKeyName || (await deploy.readServerKeyName(d)) || "node-" + String(crypto.randomInt(100000, 1000000));
        const serverSeeds = await deploy.reachableSeeds(d).catch(() => []);
        if (!serverSeeds.length) note("None of Gonka's public nodes answered the server just now; the built-in ones are written.");
        const template = await deploy.readRepoFile(d, "config.env.template").catch(() => "");
        const answers = { seeds: serverSeeds.length ? serverSeeds : undefined, keyName, keyringPassword: crypto.randomBytes(24).toString("hex"), mode: s.net.scheme || "http", host: s.net.host, accountPubkey: s.wallet.pubkey };
        if (s.net.scheme === "https") {
          let kept = null;
          try { kept = JSON.parse(fs.readFileSync(dnsFile(s.net.domain || s.net.host), "utf8")); } catch (_) { /* said below */ }
          if (!kept || !kept.dnsEnv) throw new Error("The DNS provider's token for " + (s.net.domain || s.net.host) + " is not on this computer. The person runs `gnot setup net https` again.");
          answers.ssl = { method: "auto", domain: s.net.domain || s.net.host, email: s.net.email, dnsProviderId: s.net.dnsProviderId, dnsEnv: kept.dnsEnv, jwtSecret: kept.jwtSecret };
        }
        const configEnv = svc("configgen").generateConfigEnv({ hfHome: facts(s).hfHomePath, ...answers }, template);
        await deploy.hardenPorts(d, quiet("write"));
        const w = await deploy.writeConfigs(d, { gpuCount: (facts(s).gpus || []).length, configEnv, nodeConfigJson: s.setup.config.text });
        // the choice for the other models, made now, said now, and sent when the person signs
        let choices = null, problem = "";
        // What the person already chose (`gnot node choices pick`) stays; the rest is GNOT's suggestion until they choose.
        try {
          const data = await M.modelChoices(await seeds());
          const picked = (s.setup.choices || []).filter((c) => c.byPerson && !c.own && (c.mode === "refuse" || (data.byModel[c.model] || []).some((h) => h.address === c.to)));
          choices = defaultChoices(data, s.setup.config.models, s.wallet.address).map((c) => (c.own ? c : picked.find((p) => p.model === c.model) || c));
        } catch (e) { choices = s.setup.choices || null; problem = e.message; }
        done("written", (x) => { x.setup.serverKeyName = keyName; x.setup.choices = choices; delete x.setup.signed; });
        out(`The configuration is on the server (${w.dir}).` + (w.keptKeyringPassword ? " The server's own key password was kept." : ""));
        out(`The node will answer at ${publicUrl(s)}, and that address goes into its registration. If it is not this server's public address, stop here and run \`gnot setup net http <ip>\`.`);
        out("");
        sayChoices(choices, problem);
        out(`\n${stepDone("written")} Next: gnot setup start`);
      });
      return;
    }

    if (sub === "weights") {
      const s = need("connected", "checked", "picked", "written");
      if (!(s.setup.config.models || []).length) throw new Error("The picked configuration names no model. Run `gnot setup pick` again.");
      note("Downloading the model files: tens of GB (16 minutes when timed on a fast line). If this command is cut off, run it again: it carries on…");
      await withServer((d) => svc("deploy").downloadWeights(d, s.setup.config.models, quiet("weights"), facts(s).hfHomePath));
      done("weights");
      out(`\nThe model files are on the server. ${stepDone("weights")}`);
      const st = S();
      return out(!st.setup.started ? "Next: gnot setup start" : st.setup.signed ? "Next: gnot setup launch"
        : "Next is the person's step, in a terminal window of their own:   gnot node sign   (after it: gnot setup launch)");
    }

    if (sub === "start") {
      const s = need("connected", "checked", "written");
      await withServer(async (d) => {
        const deploy = svc("deploy");
        await archCheck(d);
        note("Downloading Gonka's programs (12 minutes when timed)…");
        await deploy.pullImages(d, quiet("start"));
        const big = facts(s).weightsMount;
        if (big && big !== "/") { const res = await deploy.prepareDataDirs(d, big, quiet("start")); if (res.moved && res.moved.length) note(`Chain data will live on ${big} (the largest disk): ${res.moved.join(", ")}`); }
        note("Starting the chain node…");
        await deploy.startCore(d, quiet("start"));
      });
      done("started");
      out(`\nThe chain node is running. From now on it catches up with the network by itself: about an hour when timed, and the longest wait of a setup. Nothing has to wait for it. ${stepDone("started")}`);
      const st = S();
      return out(!st.setup.weights ? "Next: gnot setup weights   (while it downloads, the person can already do their signing step, in a terminal window of their own: gnot node sign)"
        : "Next is the person's step, in a terminal window of their own:   gnot node sign");
    }

    if (sub === "launch") {
      const s = need("connected", "checked", "written", "weights", "started", "signed");
      if (s.setup.launched && !flags.has("--again")) throw new Error("This node is already launched. Launching again restarts a running node. Only if the person asks for it: add --again.");
      note("Launching the node…");
      await withServer((d) => svc("deploy").launchAll(d, quiet("launch"), (facts(s).gpus || []).length));
      done("launched", (x) => { delete x.setup.switchedOff; delete x.setup.readyAt; });
      addToMyNodes(S());
      out(`\nThe node is launched: every part of it is started, and the model is loading onto the GPUs. ${stepDone("launched")}`);
      out("Next, both at once:");
      out("  the AI:      gnot setup verify --wait   (run it in the background: it watches the node come up, stays through the Proof of Compute and says whether the node is on the epoch's list)");
      return out("  the person:  gnot node collateral       (in a terminal window of their own; the amount is small and theirs to choose)");
    }

    if (sub === "verify") {
      const s = need("connected", "launched");
      const wait = flags.has("--wait");
      let until = Date.now() + 3 * 60 * 60 * 1000, saidReady = false;
      const FROM_HERE = "From here: `gnot watch` looks at the running epoch, `gnot checkup` shows what it made and missed once it has finished epochs, `gnot schedule` makes this computer look by itself. To shut it down safely: `gnot stop`.";
      const clock = () => new Date().toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });
      for (;;) {
        const v = await verifyOnce(S());
        if (flags.has("--json")) { process.exitCode = v.ready ? 0 : 3; return out(JSON.stringify(v, null, 2)); }
        if (v.earning) {
          out(v.lines.join("\n"));
          done("verified", (x) => { x.setup.readyAt = x.setup.readyAt || new Date().toISOString(); });
          out(`\nThe node is in epoch ${v.epoch} and earning.`);
          return out(FROM_HERE);
        }
        if (v.ready) {
          if (!S().setup.readyAt) done("verified", (x) => { x.setup.readyAt = new Date().toISOString(); });
          const inMs = v.nextProofOfComputeInMs;
          // With --wait it stays through a Proof of Compute that is near, until the epoch's list says whether the node is on it.
          const stay = wait && !v.missedTheEpoch && (!!v.counting || (inMs !== null && inMs < 4 * 60 * 60 * 1000));
          if (!saidReady || !stay) out(v.lines.join("\n"));
          if (!stay) {
            if (v.missedTheEpoch) { process.exitCode = 3; out(`\nThe node is running and did not get onto the list of epoch ${v.epoch}. Read the line marked FAIL above before the next Proof of Compute` + (inMs !== null ? `, in ${G.span(inMs)}.` : ".")); return out(FROM_HERE); }
            out("\nThe node is ready." + (v.counting ? "" : ` It joins at the next Proof of Compute${inMs !== null ? ", in " + G.span(inMs) + " (" + G.when(Date.now() + inMs) + ")" : ""}. It is not earning yet.`));
            out("The list of an epoch's nodes is made about 25 minutes after its Proof of Compute. Then `gnot setup verify` says whether this node is on it; `gnot setup verify --wait` stays and says it by itself.");
            return out(FROM_HERE);
          }
          if (!saidReady) {
            saidReady = true;
            out("\nThe node is ready. It is not earning yet: a node joins at a Proof of Compute" + (inMs !== null && !v.counting ? `, and the next one is in ${G.span(inMs)} (${G.when(Date.now() + inMs)})` : "") + ".");
            out("This command stays until the list of that epoch's nodes is made, about 25 minutes after the Proof of Compute, and then says whether this node is on it. Nothing needs doing until then.\n");
          } else out(`${clock()}: ` + (v.counting ? `the Proof of Compute of epoch ${v.counting.epoch} is being counted` + (v.counting.listInSeconds ? `; its list is due in ${G.span(v.counting.listInSeconds * 1000)}` : "") : `ready; Proof of Compute in ${inMs !== null ? G.span(inMs) : "?"}`));
          until = Math.max(until, Date.now() + (inMs || 0) + 60 * 60 * 1000);
          await new Promise((r) => setTimeout(r, v.counting || (inMs !== null && inMs < 10 * 60 * 1000) ? 60000 : 5 * 60000));
          continue;
        }
        out(v.lines.join("\n"));
        if (!wait || Date.now() > until) { process.exitCode = 3; return out("\nNot ready yet. Read every line marked FAIL or wait above. `gnot setup verify --wait` keeps looking for up to three hours."); }
        out("\n… looking again in a minute …\n");
        await new Promise((r) => setTimeout(r, 60000));
      }
    }
    throw new Error("gnot setup [pick [file] | net http <ip> | write | weights | start | launch | verify [--wait] | reset]");
  });

  async function showSetup() {
    const s = S();
    // A wallet that exists but has no GNK yet: that comes before any server is rented.
    let needsGnk = null;
    if (s.wallet && !s.setup.connected) {
      try {
        const sd = await seeds();
        const [bal, fees] = await Promise.all([N.balanceOf(sd[0], s.wallet.address).catch(() => null), M.typicalFees().catch(() => null)]);
        const w = walletNeeds(fees);
        if (bal !== null && bal < w.setup) needsGnk = { bal, w };
      } catch (_) { /* the list still shows */ }
    }
    if (flags.has("--json")) return out(JSON.stringify({ steps: STEPS.map((x) => ({ id: x.id, who: x.who, title: x.title, command: x.cmd, done: !!s.setup[x.id] })), server: s.server || null, wallet: s.wallet ? { name: s.wallet.name, address: s.wallet.address } : null, net: s.net || null, publicAddress: s.net && s.net.host ? publicUrl(s) : null, picked: s.setup.config ? s.setup.config.file : null, choices: s.setup.choices || null,
      walletNeedsGnkFirst: needsGnk ? { holdsNgonka: needsGnk.bal, toRegisterNgonka: needsGnk.w.setup } : null }, null, 2));
    // A long step that is running right now, in another window or in the background: what it printed last.
    try {
      const dir = path.join(G.HOME, "logs"), newest = fs.readdirSync(dir).map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs })).sort((x, y) => y.t - x.t)[0];
      if (newest && Date.now() - newest.t < 3 * 60 * 1000 && !flags.has("--json")) {
        const size = fs.statSync(path.join(dir, newest.n)).size, fd = fs.openSync(path.join(dir, newest.n), "r"), buf = Buffer.alloc(Math.min(size, 2000));
        fs.readSync(fd, buf, 0, buf.length, size - buf.length); fs.closeSync(fd);
        const last = buf.toString("utf8").split(/\r\n|\r|\n/).map((l) => l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim()).filter(Boolean).pop() || "";
        out(`RUNNING NOW: the step "${newest.n.replace(/-\d{4}-.*$/, "")}" printed this ${Math.max(1, Math.round((Date.now() - newest.t) / 1000))} seconds ago:   ${last.slice(0, 160)}\n`);
      }
    } catch (_) { /* no long step has run here yet */ }
    out("SETTING A NODE UP: every step, in order.  [x] done   AI = the AI runs it   YOU = the person runs it in a terminal window of their own\n");
    const next = STEPS.find((x) => !s.setup[x.id]);
    STEPS.forEach((x, i) => out(`  [${s.setup[x.id] ? "x" : " "}] ${String(i + 1).padStart(2)}. ${x.who.padEnd(3)} ${x.title.padEnd(44)} ${x.cmd.padEnd(48)} ${x.took ? "~ " + x.took : ""}`));
    const doneCount = STEPS.filter((x) => s.setup[x.id]).length;
    out(`\n${doneCount} of ${STEPS.length} steps are done. The times on the right are from one timed setup (Nov 29, 2026: a rented 2x H200 server, 1 h 37 min in all); yours can differ.`);
    out("");
    if (s.net && s.net.host) out(`The node's public address: ${publicUrl(s)}`);
    if (!next) return out("Every step is done. `gnot setup verify` says whether the node is in the current epoch; `gnot watch`, `gnot checkup` and `gnot daily` look after it from here. To shut it down safely one day: `gnot stop`.");
    if (needsGnk) {
      out(`NEXT (the person):   send GNK to the wallet, ${s.wallet.address}`);
      out(`  It holds ${gnkOf(needsGnk.bal, 4)}. To register it wants at least ${gnkOf(needsGnk.w.setup, 3)}; \`gnot wallet show\` says the rest and sees it arrive.`);
      out("  Do not rent a server yet: without GNK in the wallet the node cannot register, and the server costs money while it waits.");
    } else {
      if (next.who === "YOU") out(`NEXT (the person, in a terminal window of their own, not inside the AI tool), these two lines:\n   cd "${FOLDER || process.cwd()}"\n   ${next.cmd}`);
      else out(`NEXT (the AI):   ${next.cmd}`);
      if (next.hint) out("  " + next.hint);
    }
    out("\nBefore any money is spent: `gnot facts` shows what each setup mines, what renting it costs, and what the wallet needs.");
    out("A node can only join at a Proof of Compute: `gnot status` says when the next one is and how much time that leaves. Two to three hours before it is what is recommended; with less, going ahead is still the person's choice.");
  }

  /* ---- registering, permissions, collateral (the person's) ---------------- */

  command("node", "node [address [name]|status|main|forget|prove] | sign | collateral | choices", "The nodes this folder follows and one node's own page; showing that a node is the person's own; the person's signing steps of a setup; the choice for the models it does not run", async () => {
    const sub = rawArgs[1];
    if (sub === "sign") return nodeSign();
    if (sub === "prove") return G.nodeProve(rawArgs.slice(2));       // show that a node is the person's own (gnot.js)
    if (sub === "collateral") return nodeCollateral();
    if (sub === "choices") return nodeChoices();
    const list = () => G.followed();
    const save = (nodes, main) => keep((s) => { s.nodes = nodes; if (nodes.length) s.address = main && nodes.some((n) => n.address === main) ? main : nodes[0].address; else delete s.address; });
    if (sub === "status") return G.More.nodeStatus(G.addressFrom(rawArgs[2]));
    if (sub === "forget") {
      const mine = list();
      if (!mine.length) return out("This folder follows no node.");
      if (!rawArgs[2] && mine.length > 1) throw new Error("Which one? gnot node forget <address or name>   (`gnot node` lists them)");
      const a = rawArgs[2] ? G.addressFrom(rawArgs[2]) : mine[0].address, rest = mine.filter((n) => n.address !== a);
      if (rest.length === mine.length) throw new Error("This folder does not follow " + a + ".");
      save(rest, readState().address === a ? null : readState().address);
      keep((s) => { if (s.proofs) delete s.proofs[a]; if (s.proofCodes) delete s.proofCodes[a]; });      // and the line that showed it to be the person's own
      return out(`No longer followed: ${a}.` + (rest.length ? ` Still followed: ${rest.length}.` : " This folder follows no node now.") + " (A wallet made here stays.)");
    }
    if (sub === "main") {
      const a = G.addressFrom(rawArgs[2]);
      if (!list().some((n) => n.address === a)) throw new Error("This folder does not follow " + a + ". Follow it first: gnot node " + a);
      save(list(), a);
      return out("The main node is now " + a + ": `gnot checkup` and `gnot node status` mean this one when no node is named.");
    }
    if (sub) {
      if (!/^gonka1/.test(sub)) throw new Error(`That is not a Gonka address: ${sub}. To follow a node: gnot node gonka1… [a name for it]`);
      const a = G.addressFrom(sub), name = rawArgs.slice(2).join(" ").replace(/[\x00-\x1f"]/g, "").trim().slice(0, 40);
      if (name && /^gonka1/.test(name)) throw new Error("A name cannot look like an address.");
      const mine = list(), at = mine.find((n) => n.address === a);
      if (name && mine.some((n) => n.address !== a && n.name && n.name.toLowerCase() === name.toLowerCase())) throw new Error(`Another followed node is already called "${name}".`);
      if (at) { if (name) at.name = name; } else mine.push({ address: a, name });
      save(mine, readState().address || a);
      return out(`This folder ${at ? "already follows" : "now follows"} ${a}${name ? ` as "${name}"` : ""}. It follows ${mine.length} node${mine.length === 1 ? "" : "s"}.   (\`gnot node status\`, \`gnot checkup\`, \`gnot watch\`, \`gnot daily\`; \`gnot node forget\` stops it)`);
    }
    const mine = list();
    if (flags.has("--json")) return out(JSON.stringify({ main: readState().address || null, nodes: mine }, null, 2));
    if (!mine.length) return out("No node is followed yet. To follow one: gnot node gonka1… [a name for it]");
    out(`This folder follows ${mine.length} node${mine.length === 1 ? "" : "s"}:`);
    mine.forEach((n, i) => out(`  ${n.address}${n.name ? `   "${n.name}"` : ""}${i === 0 && mine.length > 1 ? "   (the main one)" : ""}`));
    out("One node's page: gnot node status [address or name]. Follow another: gnot node gonka1… [name]. Stop following: gnot node forget <address or name>.");
  });

  async function onChain(s, tries, delayMs) {
    const sd = await seeds(), want = publicUrl(s);
    for (let i = 0; i < tries; i++) {
      try {
        const p = await N.participant(sd[0], s.wallet.address), pd = p && (p.participant || p);
        const url = pd && (pd.inferenceUrl || pd.inference_url);
        if (pd && (pd.address || pd.status) && (!url || url === want)) return true;   // it must point at THIS server
      } catch (_) { /* again */ }
      await new Promise((r) => setTimeout(r, delayMs));
    }
    return false;
  }

  async function nodeSign() {
    current();
    const s = need("wallet", "connected", "written", "started");
    yours("gnot node sign");
    const sd = await seeds(), k = K.get(), deploy = svc("deploy");
    // an account the network has never seen cannot sign: found out now, before anything is made on the server
    const balNow = await N.balanceOf(sd[0], s.wallet.address).catch(() => null);
    if (balNow !== null && balNow < walletNeeds(null).setup) throw new Error(`The wallet holds ${gnkOf(balNow, 4)}. It needs at least ${gnkOf(walletNeeds(null).setup, 3)} before it can sign anything. Send GNK to ${s.wallet.address}, then run this again. Nothing was done.`);
    out("This registers the node with the network and gives it its permissions, signed with your wallet on this computer.");
    out(`The node's public address, as it will be registered: ${publicUrl(s)}`);
    out(`It gives the node's working key on the server ${(k.mlOpsPermissions || []).length} permissions for the node's everyday work, for one year, and lets it pay the node's fees from this wallet` + (k.mlOpsFeeAllowanceNgonka ? `, up to ${gnkOf(k.mlOpsFeeAllowanceNgonka, 3)} in that time` : "") + ". It cannot move your GNK in any other way.\n");
    const pass = await passphraseOf(s.wallet);
    await withServer(async (d) => {
      // 1. the node's own working key, on the server: made once, never made again
      note("The node's working key on the server…");
      const warm = await deploy.createWarmKey(d, () => {});
      if (!warm.existed && warm.mnemonic) await showWords(warm.mnemonic, "THE NODE'S WORKING KEY (on the server)");
      keep((x) => { x.setup.warm = { address: warm.address }; });
      // 2. register: through the node first, with the wallet when the network asks for that. What the node prints on
      //    the way is kept back: when it asks for the wallet instead, that is not an error for the person to read.
      note("Registering the node…");
      const said = [];
      const reg = await deploy.registerHost(d, (t) => said.push(String(t)));
      const manual = async () => { const consensusKey = await deploy.getConsensusKey(d);
        await keys().manualRegister({ keyName: s.wallet.name, passphrase: pass, publicUrl: publicUrl(s), consensusKey, seedApiUrl: sd[0], chainId: k.chainId }, stream); };
      if (!reg.ok && !reg.needsManualFallback) throw new Error("Registration failed:\n" + String(reg.output || said.join("")).split("\n").slice(-12).join("\n"));
      let viaWallet = false;
      if (reg.needsManualFallback) { await manual(); viaWallet = true; }
      // the seed can say "successful" and create nothing: only the chain's own record counts
      if (!(await onChain(s, 5, 5000))) {
        if (viaWallet) throw new Error("The registration was sent and is not on the network yet. Run `gnot node sign` again in a minute.");
        await manual();
        if (!(await onChain(s, 6, 5000))) throw new Error("The registration is not showing on the network. Run `gnot node sign` again in a minute.");
      }
      keep((x) => { x.setup.registered = true; });
      out("Registered: the network has the node's record, pointing at this server.");
      // 3. the permissions the node's working key needs (skipped when the network already has them)
      note("Giving the node its permissions…");
      await keys().grantMlOps({ keyName: s.wallet.name, passphrase: pass, warmAddress: warm.address, seedApiUrl: sd[0], granterAddress: s.wallet.address }, stream);
      out("Permissions given.");
      // 4. the choice for the other models. A failure here never stops a setup, but it is said plainly: no choice costs 15% a model.
      try {
        const data = await M.modelChoices(sd).catch(() => null);
        let choices = S().setup.choices || null;
        if (!choices && data) { choices = defaultChoices(data, s.setup.config.models, s.wallet.address); keep((x) => { x.setup.choices = choices; }); }
        const wanted = (choices || []).filter((c) => c.mode === "delegate" || c.mode === "refuse");
        if (!choices) throw new Error("the hosts' own choices could not be read just now");
        if (wanted.length) {
          if (data) for (const c of wanted) if (c.mode === "delegate" && !(data.byModel[c.model] || []).some((h) => h.address === c.to)) {
            const nx = pickDelegate(c.model, data, s.wallet.address);
            if (nx) { out(`\nThe host chosen for ${shortModel(c.model)}, ${c.to}, does not run it in this epoch any more. GNOT's suggestion takes its place: ${nx}. It can be changed any time with \`gnot node choices set\`.`); c.to = nx; delete c.byPerson; }
          }
          out("");
          out("THE CHOICE FOR THE MODELS THIS NODE DOES NOT RUN, as it is signed now:");
          sayChoicesSigned(choices);
          if ((await ask("Sign this choice? Enter = yes, or type no to leave it for later: ")).toLowerCase().startsWith("n")) throw new Error("left for later at the person's word");
          await keys().setModelChoices({ keyName: s.wallet.name, passphrase: pass, address: s.wallet.address, choices: wanted, seedApiUrl: sd[0] }, stream);
          keep((x) => { x.setup.choices = choices; x.setup.choicesSent = true; });
          out("That choice is on the network.");
        }
      } catch (e) {
        out("\nThe choice for the models this node does not run was NOT sent (" + e.message + ").");
        out("Until one is on the network the node gives up 15% of its reward for each such model. Run `gnot node sign` again later, or `gnot node choices set`.");
      }
    });
    done("signed");
    out(`\nThe node is registered and has its permissions. ${stepDone("signed")}`);
    backToAI();
  }

  /* ---- the choice for the models a node does not run ------------------------ */

  const rateOf = (x) => (x === null || x === undefined ? "?" : (x * 100).toLocaleString("en", { maximumFractionDigits: 1 }) + "%");
  const shareOf = (h, data) => (data && data.total ? h.weight / data.total : 0);
  /** One host's record on one model, in a few words: what a person weighs before handing their say to it. */
  function hostRecord(h, data) {
    const bits = [`${rateOf(shareOf(h, data))} of the network's weight`];
    if (h.modelEpochs != null) bits.push(`${h.modelEpochs}${h.modelPlus ? "+" : ""} epochs on this model`);
    if (h.missedShare != null) bits.push(`missed ${rateOf(h.missedShare)} of its requests`);
    bits.push(h.delegatedBy ? `${h.delegatedBy} host${h.delegatedBy === 1 ? "" : "s"} already hand${h.delegatedBy === 1 ? "s" : ""} theirs to it` : "nobody hands theirs to it yet");
    return bits.join(", ");
  }
  /** Which counted model a person means by "deepseek" or "GLM". */
  function modelNamed(data, typed) {
    const t = String(typed || "").toLowerCase();
    const hit = data.counted.filter((c) => c.id.toLowerCase() === t || shortModel(c.id).toLowerCase() === t);
    const near = hit.length ? hit : data.counted.filter((c) => c.id.toLowerCase().includes(t));
    if (near.length !== 1) throw new Error(`Which model? ${near.length ? "That fits several" : `"${typed}" is none of them`}: ${data.counted.map((c) => shortModel(c.id)).join(", ")}`);
    return near[0].id;
  }
  /** Every host that runs a model this epoch, with what a person needs to choose among them. */
  function hostsTable(model, data, { self, suggest, kept, onNet }) {
    const hosts = (data.byModel[model] || []).filter((h) => h.address !== self), L = [];
    L.push(`${shortModel(model)}: ${hosts.length} host${hosts.length === 1 ? "" : "s"} run it in epoch ${data.epoch}`);
    if (!hosts.length) { L.push("  No host runs it this epoch, so there is nobody to hand it to: refusing costs " + rateOf(data.rates.refuse) + ", no choice " + rateOf(data.rates.none) + "."); return L; }
    L.push("  host                                           share   epochs on it   missed   its GPUs   hand theirs to it     notes");
    for (const h of hosts) {
      const notes = [];
      if (h.address === suggest) notes.push("SUGGESTED");
      if (h.address === kept) notes.push("CHOSEN HERE, not signed yet");
      if (h.address === onNet) notes.push("ON THE NETWORK NOW");
      if (h.listed) notes.push("on Gonka's own list");
      if (h.answers === false) notes.push("its address does not answer");
      if (h.modelEpochs != null && h.modelEpochs < 10 && !h.modelPlus) notes.push("new on this model");
      if (h.missedShare != null && h.missedShare > 0.05) notes.push("misses a lot");
      if (h.delegatedShare >= 0.10) notes.push("many lean on it already");
      L.push(`  ${h.address.padEnd(46)} ${rateOf(shareOf(h, data)).padStart(5)}   ${(h.modelEpochs == null ? "?" : h.modelEpochs + (h.modelPlus ? "+" : "")).padStart(12)}   ${(h.missedShare == null ? "?" : rateOf(h.missedShare)).padStart(6)}   ${String(h.gpus == null ? "?" : h.gpus).padStart(8)}   ${(h.delegatedBy ? h.delegatedBy + " host" + (h.delegatedBy === 1 ? "" : "s") + " (" + rateOf(h.delegatedShare) + ")" : "nobody").padEnd(19)}   ${notes.join("; ")}`);
    }
    return L;
  }
  const TABLE_WORDS = [
    "share: the host's part of the network's weight this epoch · epochs on it: how long it has run this model (+: since before GNOT's records begin) · missed: requests it did not answer, over the last 10 epochs · its GPUs: what it reports on working machines that serve this model",
    "hand theirs to it: how many hosts already hand their say on this model to it, and what part of the network's weight they are.",
    "What to weigh: a choice only counts while that host runs the model and is in the epoch. If it leaves, the network counts no choice, at the highest rate, until the choice is made again; `gnot watch` notices that and names a host to change to.",
    "Gonka asks hosts not to all lean on the same few, and not on the hosts on its own lists. GNOT's suggestion is a steady, mid-sized host that few lean on, a different one for different wallets. The choice is the person's."
  ];

  /**
   * `gnot node choices`             every model the node does not run, every host that runs it, and what is chosen
   * `gnot node choices <model>`     one model's hosts
   * `gnot node choices pick <model> <host|refuse>`   before signing: keep the person's choice in this folder (nothing is signed)
   * `gnot node choices set`         the person's: sign a choice and send it (also the way to change it later)
   */
  async function nodeChoices() {
    current();
    const s = S(), sub = rawArgs[2];
    if (!s.wallet && !s.address) throw new Error("This folder has no wallet and follows no node yet. To see the hosts for a node: gnot node gonka1…, then gnot node choices");
    const sd = await seeds(), a = s.wallet ? s.wallet.address : s.address;
    const [data, onNet] = await Promise.all([M.modelChoices(sd), M.choicesOf(sd, a).catch(() => null)]);
    const runs = data.counted.filter((c) => (data.byModel[c.id] || []).some((h) => h.address === a)).map((c) => c.id);
    const mine = runs.length ? runs : (s.setup.config && s.setup.config.models) || [];
    const others = data.counted.filter((c) => !mine.includes(c.id));
    const now = (id) => (onNet || []).find((x) => x.model === id) || null;
    const keptOf = (id) => ((s.setup.choices || []).find((c) => c.model === id && !c.own)) || null;
    const signed = !!s.setup.choicesSent || (onNet || []).length > 0;

    if (sub === "pick") {
      if (!s.wallet) throw new Error("Choices are kept for the wallet that signs them. First: the person runs `gnot wallet new`.");
      if (signed) throw new Error("This node's choice is on the network already. To change it, the person runs in a terminal window of their own:   gnot node choices set");
      const model = modelNamed(data, rawArgs[3]), to = rawArgs[4];
      if (mine.includes(model)) throw new Error(`This node runs ${shortModel(model)} itself, so there is nothing to choose for it.`);
      if (!to) throw new Error("gnot node choices pick <model> <a host's address | refuse>");
      let pick;
      if (/^refuse$/i.test(to)) pick = { model, mode: "refuse", byPerson: true };
      else {
        if (!M.looksLikeAddress(to)) throw new Error("That is not a Gonka address: " + to);
        if (G.addressFrom) G.addressFrom(to);                        // one wrong letter in an address is said as that
        if (to === a) throw new Error("A node cannot hand its say to itself.");
        const h = (data.byModel[model] || []).find((x) => x.address === to);
        if (!h) throw new Error(`${to} does not run ${shortModel(model)} in epoch ${data.epoch}: the network would count that as no choice. \`gnot node choices ${shortModel(model)}\` lists the hosts that do.`);
        pick = { model, mode: "delegate", to, byPerson: true };
      }
      keep((x) => { x.setup = x.setup || {}; x.setup.choices = (x.setup.choices || defaultChoices(data, mine, a)).filter((c) => c.model !== model || c.own).concat([pick]); });
      out(pick.mode === "refuse" ? `Kept: ${shortModel(model)} is refused (${rateOf(data.rates.refuse)}).` : `Kept: its say on ${shortModel(model)} goes to ${pick.to} (${rateOf(data.rates.delegate)}).`);
      return out("Nothing is signed yet: the person signs it at `gnot node sign`, where it is shown again. Run this only for what the person themselves chose.");
    }

    if (sub !== "set") {
      if (flags.has("--json")) return out(JSON.stringify({ epoch: data.epoch, rates: data.rates, runs: mine, onNetwork: onNet, keptHere: (s.setup.choices || []).filter((c) => !c.own), signed,
        models: others.map((c) => ({ model: c.id, suggested: pickDelegate(c.id, data, a), hosts: (data.byModel[c.id] || []).filter((h) => h.address !== a).map((h) => ({ ...h, share: shareOf(h, data) })) })) }, null, 2));
      out(`The network counts ${data.counted.length} models. This node runs ${mine.length ? mine.map(shortModel).join(", ") : "none of them yet, as far as the network shows"}.`);
      out(`For each model a node does not run, the network takes part of its reward: ${rateOf(data.rates.delegate)} when it hands its say on that model to a host that runs it, ${rateOf(data.rates.refuse)} when it refuses, ${rateOf(data.rates.none)} when it makes no choice.`);
      if (!others.length) return out("It runs every model the network counts, so there is nothing to choose.");
      if (onNet === null) out("What this wallet has chosen could not be read from the network just now.");
      out("");
      const only = sub ? modelNamed(data, sub) : null;
      for (const c of others.filter((x) => !only || x.id === only)) {
        const n = now(c.id), k = keptOf(c.id);
        out(n ? (n.mode === "delegate" ? `ON THE NETWORK NOW   ${shortModel(c.id)}: its say goes to ${n.to}   (${rateOf(data.rates.delegate)})` + ((data.byModel[c.id] || []).some((h) => h.address === n.to) ? "" : `   ** that host does not run it this epoch: it counts as no choice (${rateOf(data.rates.none)}) **`) : `ON THE NETWORK NOW   ${shortModel(c.id)}: refused   (${rateOf(data.rates.refuse)})`)
          : k ? (k.mode === "delegate" ? `CHOSEN HERE, NOT SIGNED YET   ${shortModel(c.id)}: its say goes to ${k.to}${k.byPerson ? "   (the person's choice)" : "   (GNOT's suggestion: the person has not chosen yet)"}` : `CHOSEN HERE, NOT SIGNED YET   ${shortModel(c.id)}: refused${k.byPerson ? "   (the person's choice)" : ""}`)
          : `NO CHOICE YET   ${shortModel(c.id)}` + (onNet ? `   (${rateOf(data.rates.none)} until one is made)` : ""));
        for (const l of hostsTable(c.id, data, { self: a, suggest: pickDelegate(c.id, data, a), kept: !n && k && k.mode === "delegate" ? k.to : null, onNet: n && n.mode === "delegate" ? n.to : null })) out(l);
        out("");
      }
      for (const l of TABLE_WORDS) out(l);
      out("");
      return out(signed ? "To change a choice, the person runs in a terminal window of their own:   gnot node choices set"
        : "WHO GETS THE NODE'S SAY IS THE PERSON'S CHOICE. Show them these hosts, say which you would take and why, and wait for their answer. Then keep it:   gnot node choices pick <model> <host's address | refuse>\nIt is signed when the person runs `gnot node sign`, which shows it again. With no pick, the SUGGESTED host is used.");
    }

    if (!s.wallet) throw new Error("Changing a choice is signed with the wallet that registered the node. First the person runs `gnot wallet use <name>` or `gnot wallet import`.");
    if (!others.length) return out("It runs every model the network counts, so there is nothing to choose.");
    yours("gnot node choices set", "When they have done it, `gnot node choices` shows what the network has.");
    out(`For each model this node does not run: hand its say to a host that runs it (${rateOf(data.rates.delegate)} of the reward), refuse (${rateOf(data.rates.refuse)}), or make no choice (${rateOf(data.rates.none)}).`);
    const wanted = [];
    for (const c of others) {
      const hosts = data.byModel[c.id] || [], suggest = pickDelegate(c.id, data, a), n = now(c.id), k = keptOf(c.id);
      out("");
      for (const l of hostsTable(c.id, data, { self: a, suggest, kept: null, onNet: n && n.mode === "delegate" ? n.to : null })) out(l);
      for (;;) {
        const typed = await ask(`${shortModel(c.id)}: ${suggest ? "Enter = the SUGGESTED host, or " : ""}paste a host's address, or type refuse${n ? ", or keep (as it is now)" : ""}: `);
        if (/^keep$/i.test(typed) && n) { wanted.push(n.mode === "delegate" ? { model: c.id, mode: "delegate", to: n.to } : { model: c.id, mode: "refuse" }); break; }
        if (/^refuse$/i.test(typed)) { wanted.push({ model: c.id, mode: "refuse" }); break; }
        const to = typed || suggest;
        if (!to) { out("No host that runs it was found to suggest. Paste a host's address, or type refuse."); continue; }
        if (!M.looksLikeAddress(to)) { out("That is not a Gonka address."); continue; }
        if (to === a) { out("A node cannot hand its say to itself."); continue; }
        if (!hosts.some((h) => h.address === to)) { out("That host does not run this model in the current epoch. The network would count it as no choice. Pick another."); continue; }
        wanted.push({ model: c.id, mode: "delegate", to }); break;
      }
      void k;
    }
    out("\nYou chose:");
    for (const c of wanted) out(c.mode === "delegate" ? `  ${shortModel(c.model)}: its say goes to ${c.to}   (${rateOf(data.rates.delegate)})` : `  ${shortModel(c.model)}: refused   (${rateOf(data.rates.refuse)})`);
    if ((await ask("Send this choice, signed with the wallet? Type yes: ")).toLowerCase() !== "yes") return out("Nothing was sent.");
    const pass = await passphraseOf(s.wallet);
    await keys().setModelChoices({ keyName: s.wallet.name, passphrase: pass, address: a, choices: wanted, seedApiUrl: sd[0] }, stream);
    keep((x) => { x.setup = x.setup || {}; x.setup.choices = wanted.map((c) => ({ ...c, byPerson: true })).concat(((x.setup.choices || []).filter((c) => c.own))); x.setup.choicesSent = true; });
    out("\nSent. It counts from the next Proof of Compute.");
    backToAI();
  }

  async function nodeCollateral() {
    current();
    const s = need("wallet", "signed");
    const sd = await seeds(), a = s.wallet.address;
    const held = async () => { const c = await N.collateralOf(sd[0], a).catch(() => null); return c && c.amount ? Number(c.amount.amount) || 0 : c === null ? null : 0; };
    const waiting = async () => { const u = await M.host(sd, a).then((h) => ((h.unbonding || {}).unbondings || []).map((x) => ({ amount: Number((x.amount || {}).amount) || 0, epoch: Number(x.completion_epoch) || 0 }))).catch(() => []); return u; };
    if (rawArgs[2] === "show") {
      const [h, u] = await Promise.all([held(), waiting()]);
      out(h === null ? "The network could not be asked just now." : h > 0 ? `The network holds ${gnkOf(h)} as this node's collateral.` : "The network holds no collateral for this node.");
      for (const x of u) out(`On its way back to the wallet: ${gnkOf(x.amount)}, handed back when epoch ${x.epoch} ends.`);
      if (h > 0) out("To take it back (a node that is shut down for good has no use for it), the person runs in a terminal window of their own:   gnot node collateral back");
      return;
    }
    if (rawArgs[2] === "back") {
      // Gonka's own way of taking collateral back: asked for by the wallet, handed back after the network's waiting time.
      yours("gnot node collateral back");
      const [h, u, st] = await Promise.all([held(), waiting(), G.More.standingOf ? G.More.standingOf(a).catch(() => null) : null]);
      if (h === null) throw new Error("The network could not be asked just now. Nothing was sent.");
      if (!(h > 0)) return out("The network holds no collateral for this node." + (u.length ? ` ${gnkOf(u.reduce((t, x) => t + x.amount, 0))} is already on its way back.` : ""));
      out(wrapped(`The network holds ${gnkOf(h)} as this node's collateral.`));
      out(wrapped("Taking it back: the network hands it back to the wallet after its waiting time (one epoch in November 2026). It cannot be stopped once asked for."));
      if (st && st.inEpoch) out(wrapped(`This node is in epoch ${st.epoch} now. Without collateral only a fifth of its weight counts from the next epoch on, so it earns much less. Take it back only when the node is shut down for good, or leave part of it.`));
      const typed = await ask(`${NL}How much to take back, in GNK with a point for decimals (Enter for all of it), or stop: `);
      if (/^stop$/i.test(typed)) return out("Nothing was sent.");
      if (/,/.test(typed)) throw new Error("Write the amount with a point and no commas, like 0.5. Nothing was sent.");
      const ngonka = typed ? Math.round(Number(typed) * 1e9) : h;
      if (!ngonka || !(ngonka > 0)) throw new Error("That is not an amount. Nothing was sent.");
      if (ngonka > h) throw new Error(`The network holds ${gnkOf(h)}, less than that. Nothing was sent.`);
      if ((await ask(`Take ${gnkOf(ngonka)} of collateral back to the wallet? Type yes: `)).toLowerCase() !== "yes") return out("Nothing was sent.");
      const pass = await passphraseOf(s.wallet);
      await keys().withdrawCollateral({ keyName: s.wallet.name, passphrase: pass, amountNgonka: String(ngonka), seedApiUrl: sd[0], chainId: K.get().chainId }, stream);
      let left = null;
      for (let i = 0; i < 10; i++) { left = await held(); if (left !== null && left < h) break; await new Promise((r) => setTimeout(r, 3000)); }
      out(left !== null && left < h ? `${NL}Asked for. The network now holds ${gnkOf(left)} as collateral; the rest is on its way back and arrives in the wallet after the waiting time. \`gnot node collateral show\` says when.`
        : `${NL}The transaction was sent, and the network does not show the change yet. Do NOT send it again. In a minute, \`gnot node collateral show\` says what the network holds.`);
      return backToAI();
    }
    yours("gnot node collateral");
    const already = await held();
    if (already > 0) { done("collateral"); out(`The network already holds ${gnkOf(already)} as this node's collateral. Anything set aside now is added to it.\n`); }
    const mine = await N.myEpochWeight(sd[0], a).catch(() => null);
    const weight = mine ? mine.confirmationWeight || mine.weight || 0 : 0;
    // with no weight of its own yet, sized from the network's largest node, as the app does: so the first epoch is not paid on a fifth
    const rec = await N.recommendCollateral(sd[0], weight > 0 ? weight : null).catch(() => null);
    const bal = await N.balanceOf(sd[0], a).catch(() => null);
    out("Collateral is GNK the node sets aside. Without it only a fifth of its weight counts. Unused collateral can be taken back later, after a waiting time.");
    out("It can be slashed: the network takes 20% of it for invalid work and 10% for too much downtime.\n");
    if (rec && rec.depositNgonka > 0) out(`GNOT suggests ${gnkOf(rec.depositNgonka)} (${Number(rec.depositNgonka).toLocaleString("en")} ngonka): sized from ${weight > 0 ? "this node's own measured weight" : "the weight of the network's largest node today, because this node has none yet"}, at the network's live rate, with a ${rec.buffer}x margin.`);
    else out("No amount could be worked out just now. Set one yourself, or type skip and come back later.");
    if (bal !== null) out(`The wallet holds ${gnkOf(bal)}. Keep enough in it for the fee of every Proof of Compute.`);
    const typed = await ask(`\nHow much to set aside, in GNK with a point for decimals${rec && rec.depositNgonka > 0 ? " (Enter for the suggestion)" : ""}, or skip: `);
    if (/^skip$/i.test(typed)) { done("collateral"); out("Left for later. Without collateral only a fifth of the node's weight counts; `gnot node collateral` adds it any time."); return backToAI(); }
    if (/,/.test(typed)) throw new Error("Write the amount with a point and no commas, like 0.5. Nothing was sent.");
    const ngonka = typed ? Math.round(Number(typed) * 1e9) : rec && rec.depositNgonka;
    if (!ngonka || !(ngonka > 0)) throw new Error("That is not an amount. Nothing was sent.");
    if (bal !== null && ngonka > bal) throw new Error(`The wallet holds ${gnkOf(bal)}, less than that. Nothing was sent.`);
    if ((await ask(`Set aside ${gnkOf(ngonka)} (${Number(ngonka).toLocaleString("en")} ngonka) as collateral? Type yes: `)).toLowerCase() !== "yes") return out("Nothing was sent.");
    const pass = await passphraseOf(s.wallet);
    await keys().depositCollateral({ keyName: s.wallet.name, passphrase: pass, amountNgonka: String(ngonka), seedApiUrl: sd[0], chainId: K.get().chainId }, stream);
    let seen = null;
    for (let i = 0; i < 10; i++) { seen = await held(); if (seen !== null && seen > (already || 0)) break; await new Promise((r) => setTimeout(r, 3000)); }
    if (seen !== null && seen > (already || 0)) { done("collateral"); out(`\nThe network now holds ${gnkOf(seen)} as this node's collateral. ${stepDone("collateral")}`); return backToAI(); }
    out("\nThe transaction was sent, and the network does not show the collateral yet. Do NOT send it again. In a minute, `gnot node collateral show` says what the network holds.");
  }

  /* ---- votes ----------------------------------------------------------------
     Reading the proposals is anybody's: the AI runs `gnot votes`. Casting a vote is signed with the wallet, so it is
     the person's, in a terminal of their own, like every other signature (the app's own vote code, keys.vote). */

  const DOES = { upgrade: "a software upgrade", settings: "a change of the network's settings", spend: "spending from the community pool", contract: "a contract call", payout: "a payout", "model-add": "adding a model", "model-remove": "removing a model", other: "something else" };
  const OPTION = { yes: "YES", no: "NO", abstain: "ABSTAIN", veto: "NO_WITH_VETO", "no-with-veto": "NO_WITH_VETO", no_with_veto: "NO_WITH_VETO" };
  const OPTION_WORDS = { YES: "Yes", NO: "No", ABSTAIN: "Abstain", NO_WITH_VETO: "No with veto" };
  const pctOf = (x, d = 1) => (x === null || x === undefined ? "?" : (Number(x) * 100).toLocaleString("en", { maximumFractionDigits: d }) + "%");
  const whenOf = (iso) => (iso ? new Date(iso).toLocaleString("en", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "?");
  const isOpen = (p) => p.status === "VOTING_PERIOD";

  /** mine: how this folder's wallet voted (a word), null when it has not, undefined when there is no wallet here. */
  function sayProposal(p, mine, full) {
    out(`#${p.id}  ${p.title || "(no title)"}`);
    out(`   ${isOpen(p) ? "OPEN until " + whenOf(p.ends) : p.status.replace(/_/g, " ").toLowerCase() + (p.ends ? ", closed " + whenOf(p.ends) : "")} · ${p.does.length ? "it is " + p.does.map((d) => DOES[d] || d).join(" and ") : "a text only: it carries nothing out by itself"}`
      + (p.asked > 0 ? ` · the amounts in it add up to ${gnkOf(p.asked, 0)}` : "") + (p.upgradeTo ? ` · to ${p.upgradeTo.name} at block ${p.upgradeTo.height}` : ""));
    out(`   ${isOpen(p) ? "so far" : "it ended at"}: yes ${pctOf(p.yesShare)} of the weight that said yes or no (it passes above ${pctOf(p.threshold, 0)}) · turnout ${pctOf(p.turnout)} (it needs ${pctOf(p.quorum, 0)})`
      + (p.voters !== null ? ` · ${p.voters} wallets have voted` : ""));
    if (mine !== undefined && isOpen(p)) out(`   the wallet of this folder: ${mine ? "voted " + OPTION_WORDS[mine] : "has not voted"}`);
    if (full && p.summary) out("\n" + p.summary.trim().split("\n").map((l) => "   " + l).join("\n"));
  }
  const mineOn = async (sd, s, p) => (!s.wallet ? undefined : isOpen(p) ? await M.voteOf(sd, p.id, s.wallet.address).catch(() => null) : null);

  /* ---- warnings on the phone ------------------------------------------------ */

  /**
   * The person's own Telegram bot, or the link of their own Discord or Slack channel (src/services/phone.js). The
   * key or the link is a secret, so typing it in is the person's step, in a terminal of their own, where it does not
   * show. It is kept in GNOT's data folder, not in the folder the AI works in, in a file only its owner can read.
   */
  const phoneBox = () => svc("phone").make(path.join(dataDir(), "folder-phone.json"), null);
  G.late.phone = phoneBox;
  const phoneWhere = (st) => (st.kind === "telegram" ? `the Telegram bot @${st.bot}${st.chat ? ", writing to " + st.chat : ""}` : st.kind === "discord" ? "a Discord channel" : "a Slack channel");
  command("phone", "phone [telegram|link|test|paid on|paid off|off]", "Warnings on the person's phone too, through a Telegram bot or a Discord/Slack channel of their own", async () => {
    const sub = rawArgs[1], box = phoneBox(), st = box.status();
    const what = () => {
      out("What is sent, and only while this computer looks (`gnot schedule`, or a `gnot watch --notify` of your own):");
      out("  - whatever `gnot watch` marks with ! or !!: a machine not working when the next Proof of Compute is three hours away or less, a machine that fails a re-check, anything that can cost the whole epoch, a choice that lapsed. The same thing at most once a day.");
      out("  - one line when an epoch is paid: what it paid, and how much of what the node's weight was worth (`gnot phone paid off` leaves that line out).");
      out("How: the messages go from this computer straight to Telegram, Discord or Slack. There is no GNOT bot and no GNOT server in between: the bot or the channel is the person's own.");
      out("The bot's key, or the channel's link, is a secret of a small kind: with it somebody could write as that bot or into that channel, and nothing more. It opens no wallet and no node. It is kept outside this folder, in a file only its owner can read, and the AI never sees it.");
    };
    if (!sub) {
      out(st.ready ? `Warnings also go to the person's phone: ${phoneWhere(st)}.${st.paid === false ? " The line about what each epoch paid is switched off." : ""}`
        : st.kind === "telegram" ? `A Telegram bot is connected (@${st.bot}), and it does not know who to write to yet. The person opens it in Telegram, presses Start, and runs \`gnot phone telegram\` again.`
        : "No phone is connected: reminders reach the person on this computer only.");
      what();
      if (!readState().schedule || !readState().schedule.on) out("This computer does not look by itself yet, so nothing would be sent: see `gnot schedule`.");
      return out(st.ready ? "\nA test message: gnot phone test      To stop: gnot phone off"
        : "\nTo connect one, the person runs one of these in a terminal window of their own (the key or link is typed there, unseen):\n   gnot phone telegram     a Telegram bot of their own (two minutes with @BotFather)\n   gnot phone link         the link of a Discord or Slack channel of their own");
    }
    if (sub === "off") { box.off(); return out("Disconnected: nothing more is sent to the phone, and the key or link is no longer kept on this computer."); }
    if (sub === "test") { await box.send("Gonka Host Skill: this is a test. Warnings about your nodes will arrive here."); return out("Sent. Ask the person whether it arrived."); }
    if (sub === "paid") {
      const on = rawArgs[2] !== "off";
      box.setPaid(on);
      return out(on ? "The line about what each epoch paid is sent again." : "The line about what each epoch paid is no longer sent. Warnings still are.");
    }
    if (sub === "telegram") {
      yours("gnot phone telegram", "When they have done it:   gnot phone", "it takes a secret, the key of the person's own Telegram bot");
      let now = box.status();
      if (now.kind !== "telegram" || now.broken) {
        out("A Telegram bot of your own, in three steps.");
        out("");
        out("1. In Telegram, open @BotFather (https://t.me/BotFather) and send it:   /newbot");
        out("   Give the bot any name you like. BotFather answers with the bot's key: one line of digits, a colon, then letters and digits.");
        out("");
        for (;;) {
          const key = await askSecret("2. Paste that key here (it does not show) and press Enter. Enter alone stops: ");
          if (!key.trim()) { G.late.closeKeyboard && G.late.closeKeyboard(); return out("Stopped. Nothing was kept."); }
          try { now = await box.useTelegram(key); break; } catch (e) { out("   " + e.message); }
        }
        out(`   Connected to @${now.bot}.`);
        out("");
      } else out(`The bot @${now.bot} is connected already. (Another bot: \`gnot phone off\`, then this command again.)`);
      for (;;) {
        const a = await ask(`3. Open your bot in Telegram (https://t.me/${now.bot}) and press Start. For a group: add the bot to it and send /start there. Then press Enter here (or type stop): `);
        if (/^stop$/i.test(a)) { G.late.closeKeyboard && G.late.closeKeyboard(); return out("Stopped. The bot is kept; run this command again once you have pressed Start."); }
        const found = await box.findChat();
        if (found.found) { now = found; break; }
        out("   Nobody has written to the bot yet.");
      }
      await box.send("Gonka Host Skill is connected. Warnings about your nodes will arrive here.");
      out(`   It writes to ${now.chat}${now.group ? " (a group)" : ""}. A first message was just sent: look at your phone.`);
      return backToAI();
    }
    if (sub === "link") {
      yours("gnot phone link", "When they have done it:   gnot phone", "it takes a secret, the link of the person's own channel");
      out("A Discord or Slack channel of your own.");
      out("");
      out("1. Discord: in the channel's settings, Integrations, Webhooks, New Webhook, then Copy Webhook URL.");
      out("   Slack: add \"Incoming Webhooks\" to the channel and copy the link it gives.");
      out("");
      for (;;) {
        const link = await askSecret("2. Paste that link here (it does not show) and press Enter. Enter alone stops: ");
        if (!link.trim()) { G.late.closeKeyboard && G.late.closeKeyboard(); return out("Stopped. Nothing was kept."); }
        try { await box.useLink(link, "Gonka Host Skill is connected to this channel. Warnings about your nodes will arrive here."); break; } catch (e) { out("   " + e.message); }
      }
      out("   Connected. A first line was just written to the channel.");
      return backToAI();
    }
    throw new Error("gnot phone, then nothing (how it stands), or: telegram, link, test, paid on, paid off, off");
  });

  command("votes", "votes [number] [--all]", "The network's proposals: what each is, how the vote stands, and how this folder's wallet voted", async () => {
    const sd = await seeds(), s = S(), want = String(rawArgs[1] || "").replace(/^#/, "");
    note("Reading the proposals…");
    const data = await M.proposals(sd);
    if (want) {
      const p = data.proposals.find((x) => String(x.id) === want);
      if (!p) throw new Error(`There is no proposal ${want}. \`gnot votes\` lists them.`);
      const mine = await mineOn(sd, s, p);
      if (flags.has("--json")) return out(JSON.stringify({ ...p, wallet: s.wallet ? s.wallet.address : null, voted: mine || null }, null, 2));
      sayProposal(p, mine, true);
      if (isOpen(p)) out(`\nVoting is the person's, signed with the wallet in a terminal window of their own:   gnot vote ${p.id} yes   (or no, abstain, veto)`);
      return;
    }
    const open = data.proposals.filter(isOpen), closed = data.proposals.filter((p) => !isOpen(p)).slice(0, flags.has("--all") ? 40 : 5);
    const mine = new Map(); for (const p of open) mine.set(p.id, await mineOn(sd, s, p));
    if (flags.has("--json")) return out(JSON.stringify({ rules: data.rules, wallet: s.wallet ? s.wallet.address : null, open: open.map((p) => ({ ...p, voted: mine.get(p.id) || null })), closed }, null, 2));
    out(open.length ? `OPEN VOTES: ${open.length}\n` : "No vote is open right now.\n");
    for (const p of open) { sayProposal(p, mine.get(p.id), false); out(""); }
    if (closed.length) { out(`THE LAST ${closed.length} THAT CLOSED`); for (const p of closed) out(`  #${String(p.id).padEnd(4)} ${p.status.replace(/_/g, " ").toLowerCase().padEnd(9)} ${p.title || "(no title)"}`); out(""); }
    out("`gnot votes <number>` shows one in full, with its own text. A wallet votes with the weight of the node it registered.");
    out(s.wallet ? "Voting is the person's, signed with the wallet in a terminal window of their own:   gnot vote <number> yes|no|abstain|veto"
      : "To vote from this folder it needs the node's wallet: the person runs `gnot wallet use <name>` (a wallet this computer keeps) or `gnot wallet import`.");
  });

  command("vote", "vote <number> yes|no|abstain|veto", "Vote on a proposal, signed with the wallet on this computer", async () => {
    current();
    const s = need("wallet");
    const id = Number(String(rawArgs[1] || "").replace(/^#/, "")), word = String(rawArgs[2] || "").toLowerCase(), option = OPTION[word];
    if (!(id > 0) || !option) throw new Error("gnot vote <the proposal's number> yes|no|abstain|veto   (`gnot votes` lists the open ones)");
    yours(`gnot vote ${id} ${word}`, "When they have done it, `gnot votes` shows the vote.");
    const sd = await seeds();
    const data = await M.proposals(sd), p = data.proposals.find((x) => x.id === id);
    if (!p) throw new Error(`There is no proposal ${id}.`);
    if (!isOpen(p)) throw new Error(`Proposal ${id} is not open for voting: it is ${p.status.replace(/_/g, " ").toLowerCase()}.`);
    sayProposal(p, await mineOn(sd, s, p), false);
    out("");
    if ((await ask(`Vote ${OPTION_WORDS[option]} on #${id} with the wallet "${s.wallet.name}"? Type yes: `)).toLowerCase() !== "yes") return out("Nothing was sent.");
    const pass = await passphraseOf(s.wallet);
    const r = await keys().vote({ keyName: s.wallet.name, passphrase: pass, address: s.wallet.address, proposalId: id, option, seedApiUrl: sd[0] }, stream);
    try { M.rememberVote(path.join(dataDir(), "monitor"), { id, address: s.wallet.address, option, txhash: r.txhash }); } catch (_) { /* the chain has it */ }
    out(`\nVoted ${OPTION_WORDS[option]} on #${id}. Transaction: ${r.txhash}`);
    out("While the vote is open it can be changed: vote again. `gnot votes` shows how it stands.");
    backToAI();
  }, { yours: true });

  /* ---- shutting the node down safely ---------------------------------------
     Gonka's own steps for leaving, the ones the GNOT app runs under "Shut down safely" (src/services/mynode.js):
     stop joining new epochs, let this epoch finish, see the last reward claimed, switch off. Where the node stands is
     read fresh from the chain and the server every time, so days may pass between one step and the next. */

  const GUIDE_STOP = "https://gonka.ai/host/quickstart/#how-to-stop-your-node";
  const spanOf = (sec) => { const m = Math.max(0, Math.round(sec / 60)), h = Math.floor(m / 60); return h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`; };
  const atOf = (sec) => new Date(Date.now() + sec * 1000).toLocaleString("en", { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

  function sayStop(st, address, off) {
    const box = { done: "[x]", now: "[>]", wait: "[~]", later: "[ ]" };
    let next = null;
    let one;
    if (off) one = ["done", "Its machines are off."];
    else if (!st.machines) { one = ["now", "The node's admin API on the server did not answer. Is the node running? `gnot server diagnostics` shows its containers."]; next = "gnot server diagnostics   (to see why the node does not answer)"; }
    else if (st.stopped) one = ["done", "Its GPUs will not take part in the next Proof of Compute." + (st.inEpoch ? " (Changed your mind before then? gnot stop undo)" : "")];
    else { one = ["now", `The node keeps working until this epoch ends, then stays out of the next one. Until the next Proof of Compute this can be undone. ${st.machines.length === 1 ? "1 machine" : st.machines.length + " machines"}: ${st.machines.map((m) => m.id + (m.enabled ? "" : " (off)")).join(", ")}`]; next = "gnot stop joining"; }
    const two = st.inEpoch
      ? [st.stopped ? "wait" : "later", `It is still working in epoch ${st.finish.epoch}. Leave it running: it is paid for this epoch at about ${atOf(st.finish.seconds)}, ${spanOf(st.finish.seconds)} from now.`]
      : ["done", "The network no longer counts it in the current epoch."];
    const r = st.reward;
    let three;
    if (!r) three = ["later", "After this epoch, the node claims its reward by itself. Keep it running until then."];
    else if (r.state === "none") three = ["done", "Nothing is left to collect."];
    else if (r.state === "claimed") three = ["done", `Epoch ${r.epoch}'s reward, ${gnkOf(r.amount, 3)}, was claimed.`];
    else if (r.state === "waiting") three = ["wait", `Epoch ${r.epoch}'s reward, ${gnkOf(r.amount, 3)}, is claimed at about ${atOf(r.seconds)}, ${spanOf(r.seconds)} from now. Keep the node running until then.`];
    else { three = ["now", `Epoch ${r.epoch}'s reward, ${gnkOf(r.amount, 3)}, has not been claimed. It can be claimed by hand, the way Gonka's guide does.`]; next = next || "gnot stop claim"; }
    let four;
    if (off) four = ["done", "Every container on the server is stopped. The node is off."];
    else if (st.ready) { four = ["now", "Stops every container on the server."]; next = next || "gnot stop off"; }
    else four = ["later", "Once the steps above are done. (Switching off sooner gives up the reward still to come: `gnot stop off` says exactly what, and runs nothing.)"];
    out(`SHUTTING DOWN SAFELY: ${address}`);
    out(`Four steps, as in Gonka's guide (${GUIDE_STOP}). Leaving early can lose the last epoch's reward.`);
    out("[x] done   [>] to do now   [~] waiting   [ ] later\n");
    const rows = [["Stop joining new epochs", one], ["Let it finish this epoch", two], ["Collect its last reward", three], ["Switch it off", four]];
    rows.forEach(([title, [state, text]], i) => { out(`  ${box[state]} ${i + 1}. ${title}`); out(`        ${text}`); });
    out("");
    out(off ? "Nothing more to do here. If the server is rented, end it at the provider: switching off stops the node, not the rental."
      : next ? `NEXT: ${next}` : "NEXT: nothing to do yet. Wait, and look again with `gnot stop`.");
    if (!off) {
      out("\nRenting the server? Do steps 1 to 3, then end the server at the provider: that switches the node off and stops the payments. Ending it sooner stops the payments sooner, and gives up the reward still to come.");
      out("Your own machine? Step 4 stops Gonka on it and leaves the machine itself on.");
    }
  }

  command("stop", "stop [joining|undo|claim|off]", "Shut the node down safely, by Gonka's own four steps. `gnot stop` alone shows where it stands and what is next", async () => {
    const sub = rawArgs[1];
    const s = need("connected");
    const address = s.wallet ? s.wallet.address : s.address;
    if (!address) throw new Error("Which node? This folder has no wallet and follows no node. Give its address once: gnot node gonka1…");
    const mynode = svc("mynode"), sd = await seeds();
    if (!sub) {
      // A rented server that was ended no longer answers. That is not an error to puzzle over: say where things stand.
      let st, gone = null;
      try { st = await withServer((d) => mynode.shutdownStatus(sd, d, address)); }
      catch (e) { gone = e; st = await mynode.shutdownStatus(sd, null, address); }
      if (flags.has("--json")) return out(JSON.stringify({ ...st, serverAnswers: !gone }, null, 2));
      if (!gone) return sayStop(st, address, !!s.setup.switchedOff && !st.machines);
      const [bal, coll] = await Promise.all([N.balanceOf(sd[0], address).catch(() => null), N.collateralOf(sd[0], address).catch(() => null)]);
      const held = coll && coll.amount ? Number(coll.amount.amount) || 0 : 0;
      out(`THE SERVER DOES NOT ANSWER: ${s.server && s.server.host ? s.server.host : "the server"} (${String(gone.message).split("\n")[0]})`);
      out("If the rental was ended at the provider, the node is off and the payments have stopped. Where things stand:");
      out(st.inEpoch ? `  - It is on the list of epoch ${st.finish ? st.finish.epoch : st.epoch.index}. A node is paid for an epoch only if it keeps working until the epoch ends, so that epoch's reward is given up.` + (held > 0 ? " The network can also take a tenth of the collateral from a node that is down too much." : "")
        : "  - The network does not count it in the current epoch.");
      if (st.reward && st.reward.state === "unclaimed") out(`  - Epoch ${st.reward.epoch}'s reward, ${gnkOf(st.reward.amount, 3)}, was not claimed, and claiming needs the node running.`);
      out("  - The node stays registered under the wallet's address. It earns nothing while it is off, and the same wallet can set it up again on another server.");
      if (bal !== null) out(`  - The wallet holds ${gnkOf(bal, 4)}.` + (held > 0 ? ` The network holds ${gnkOf(held)} as collateral: to take it back, the person runs in a terminal window of their own:   gnot node collateral back` : ""));
      out("  - `gnot node forget` stops the reminders about this node. `gnot setup reset` clears this folder's record of the setup, for a new one.");
      return out("If the server was NOT ended on purpose: look at the provider's dashboard first, then `gnot server use` with its address again.");
    }
    if (sub === "joining" || sub === "undo") {
      const on = sub === "undo";
      const r = await withServer((d) => mynode.setMachines(d, on));
      for (const x of r.results) out(`  ${x.ok ? " ok " : "FAIL"} ${x.id}${x.ok ? "" : ": " + (x.said || "no answer")}`);
      if (r.results.some((x) => !x.ok)) process.exitCode = 1;
      out(on ? "Its machines are switched back on: they take part in the next Proof of Compute again."
        : "Its machines will not take part in the next Proof of Compute. The node keeps working until this epoch ends. Until the next Proof of Compute this can be undone: gnot stop undo");
      return out("Where it stands now: gnot stop");
    }
    if (sub === "claim") {
      const r = await withServer((d) => mynode.claimReward(d));
      return out(r.executed ? `Epoch ${r.epoch}'s reward was claimed.` : `The node answered: ${r.message || "nothing to claim"}`);
    }
    if (sub === "off") {
      const st = await withServer((d) => mynode.shutdownStatus(sd, d, address));
      const early = !st.ready;
      const c = await N.collateralOf(sd[0], address).catch(() => null), held = c && c.amount ? Number(c.amount.amount) || 0 : 0;
      out("Switching off stops every container on the server. The node earns nothing more until it is started and registered for an epoch again. The wallet, its GNK and the server's files stay as they are.");
      if (early) out(st.inEpoch
        ? `It is still working in epoch ${st.finish.epoch}. Switching off now gives up that epoch's reward: the node is paid for it only if it keeps working until the epoch ends. Rewards already claimed stay in the wallet.`
        : "Its last reward is still to be claimed. Switching off now gives that up. Rewards already claimed stay in the wallet.");
      if (early && held > 0) out(`The network holds ${gnkOf(held)} as this node's collateral, and can take a tenth of it from a node that is down too much.`);
      if (early && !flags.has("--now")) {
        out("\nNothing was run. The safe way: `gnot stop joining`, then let the epoch end (`gnot stop` says when). Only if the person wants it off now and accepts what is said above: gnot stop off --now");
        process.exitCode = 3;
        return;
      }
      if (!flags.has("--yes")) return out("\nNothing was run. Tell the person what it does. Once they agree: gnot stop off" + (early ? " --now" : "") + " --yes");
      note("Stopping every container…");
      await withServer((d) => mynode.switchOff(d, quiet("stop")));
      keep((x) => { x.setup = x.setup || {}; delete x.setup.launched; delete x.setup.verified; x.setup.switchedOff = new Date().toISOString(); });
      out("\nEvery container on the server is stopped. The node is off.");
      return out("If this server is rented, end it at the provider too: switching off stops the node, not the rental.");
    }
    throw new Error("gnot stop [joining | undo | claim | off]");
  });

  /* ---- verifying ---------------------------------------------------------- */

  async function verifyOnce(s) {
    const sd = await seeds(), a = s.wallet ? s.wallet.address : s.address, want = s.net && s.net.host ? publicUrl(s) : null, L = [];
    const [p, probe, net, bal, fees, chosen] = await Promise.all([N.participant(sd[0], a).catch(() => null), want ? N.probeUrl(want).catch(() => null) : null, N.chainHeight(sd[0]).catch(() => null),
      a ? N.balanceOf(sd[0], a).catch(() => null) : null, M.typicalFees().catch(() => null), a ? M.choicesOf(sd, a).catch(() => null) : null]);
    const pd = p && (p.participant || p), url = pd && (pd.inferenceUrl || pd.inference_url);
    const registered = !!(pd && (pd.address || pd.status) && (!want || !url || url === want));
    L.push(`${registered ? "  ok  " : " wait "} Registered with the network${pd && url && want && url !== want ? ": its record points at another address (" + url + "). The person runs `gnot node sign` again" : ""}`);
    // from outside: a closed port is the commonest reason a registered node earns nothing
    const reach = !want || !probe ? null : !!probe.reachable;
    if (want) L.push(reach === true ? `  ok   Its public address answers from this computer (${want})`
      : reach === false ? ` FAIL  Its public address does not answer from this computer (${want}). Open TCP ports 8000 and 5000 to the internet in the provider's dashboard (firewall or security group), then verify again. If the node only just started, give it a few minutes`
      : ` wait  Its public address could not be tried from this computer just now (${want})`);
    // the chain node's own port: the other nodes of the network reach it there
    const peers = !(s.net && s.net.host) ? null : await new Promise((res) => {
      const sock = require("net").connect({ host: s.net.host, port: 5000, timeout: 6000 });
      const end = (v) => { try { sock.destroy(); } catch (_) { /* closed */ } res(v); };
      sock.once("connect", () => end(true)); sock.once("timeout", () => end(false)); sock.once("error", () => end(false));
    });
    if (peers !== null) L.push(peers ? "  ok   Port 5000 answers from this computer (the chain node's port for the other nodes)"
      : " warn  Port 5000 does not answer from this computer. The other nodes of the network reach the chain node there: open TCP port 5000 to the internet in the provider's dashboard. If the node only just started, give it a few minutes");
    let ml = null, local, reached = true;
    await withServer(async (d) => { const deploy = svc("deploy"); [local, ml] = await Promise.all([deploy.nodeSyncStatus(d).catch(() => null), deploy.mlnodeStatus(d).catch(() => null)]); }).catch((e) => { reached = false; L.push(" FAIL  The server could not be reached: " + e.message); });
    const inSnapshot = !!local && local.height === 0, behind = !local || inSnapshot || !net ? null : Math.max(0, net.height - local.height);
    const synced = !!local && !inSnapshot && (!local.catchingUp || (behind !== null && behind < 20));
    if (reached) L.push(!local ? " FAIL  The chain node on the server could not be read: it may have stopped. `gnot server diagnostics` shows its last lines"
      : `${synced ? "  ok  " : " wait "} The chain node is in step with the network${inSnapshot ? ": still loading its starting point" + (local.snapshot ? ` (piece ${local.snapshot.chunk} of ${local.snapshot.total})` : "") + "; after the last piece it catches up on the newest blocks. When timed, all of it took about an hour from the start of the chain node" : behind ? `: ${Words(behind)} blocks behind` : ""}`);
    const gpusOk = !!(ml && ml.gpuTotal > 0 && ml.gpuReady === ml.gpuTotal && ml.weightsReady);
    if (reached) L.push(`${gpusOk ? "  ok  " : " wait "} The GPUs have the model loaded${ml && ml.gpuTotal ? `: ${ml.gpuReady} of ${ml.gpuTotal} ready` : ml && ml.noContainer ? ": the ML node is not running yet" : ""}`);
    // the fee of every Proof of Compute comes out of the wallet: without it the node sits the epoch out
    const w = walletNeeds(fees), feeFloor = w.measured ? w.high : w.setup;
    const paysFee = bal === null ? null : bal >= feeFloor;
    L.push(paysFee === null ? " wait  The wallet's balance could not be read just now"
      : paysFee ? `  ok   The wallet has GNK for the fee of the Proof of Compute (${gnkOf(bal, 4)}${w.measured ? "; hosts with one server paid up to " + gnkOf(w.high, 3) + " last epoch" : ""})`
      : ` FAIL  The wallet has ${gnkOf(bal, 4)}: not enough for the fee of the Proof of Compute${w.measured ? " (hosts with one server paid up to " + gnkOf(w.high, 3) + " last epoch)" : ""}. Without it the node is left out of the epoch. The person sends GNK to ${a}`);
    // the choice for the models it does not run
    const others = ((s.setup && s.setup.choices) || []).filter((c) => !c.own);
    if (others.length || (s.setup && s.setup.choices === null)) {
      const onNet = chosen === null ? null : others.every((c) => chosen.some((x) => x.model === c.model));
      L.push(onNet === null ? " wait  The choice for the models it does not run could not be read just now"
        : onNet && others.length ? "  ok   The choice for the models it does not run is on the network"
        : " warn  No choice for the models it does not run is on the network: the node gives up 15% of its reward for each. The person runs `gnot node sign` again, or `gnot node choices set`");
    }
    // Is it on the list of the newest epoch? Asked by the epoch's own number (monitor.js members): for about 35 minutes
    // after a Proof of Compute the network's "current" list is still the last epoch's, and a node that has just joined
    // is not on that one.
    let mem = null, nowE = null;
    try { [mem, nowE] = await Promise.all([M.members(sd), M.epochNow(sd)]); } catch (_) { /* not now */ }
    const me = mem && a ? mem.hosts.find((h) => h.address === a) || null : null, earning = !!me;
    const clock = (ms) => new Date(ms).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    let counting = null, missed = false, nextPocInMs = nowE ? Math.max(0, nowE.nextPocStart - nowE.height) * nowE.secPerBlock * 1000 : null;
    if (!mem) L.push(" wait  The epoch's list of nodes could not be read just now");
    else if (earning) L.push(`  ok   In epoch ${mem.epoch}: weight ${Words(me.weight)}, place ${mem.hosts.filter((h) => h.weight > me.weight).length + 1} of ${mem.hosts.length} hosts by weight`);
    else if (mem.counting) {
      const secs = mem.counting.listMadeAt && nowE ? Math.max(0, (mem.counting.listMadeAt + 2 - nowE.height) * nowE.secPerBlock) : null;
      counting = { epoch: mem.counting.epoch, listInSeconds: secs };
      L.push(` wait  Epoch ${mem.counting.epoch} has had its Proof of Compute and its list of nodes is not made yet: `
        + (secs === null ? "about 25 minutes after the Proof of Compute" : secs <= 0 ? "it is due any minute" : `at about ${clock(Date.now() + secs * 1000)} (in ${G.span(secs * 1000)})`) + ". Until then nobody can say whether a node is in it");
    } else {
      // Was it ready before this epoch's Proof of Compute? Then it should be on the list, and is not.
      const pocAt = nowE ? Date.now() - Math.max(0, nowE.height - nowE.pocStart) * nowE.secPerBlock * 1000 : null;
      const readyAt = s.setup && s.setup.readyAt ? Date.parse(s.setup.readyAt) : null;
      missed = !!(pocAt && readyAt && readyAt < pocAt - 5 * 60 * 1000);
      L.push(missed ? ` FAIL  Not on the list of epoch ${mem.epoch}, though this node was ready before that epoch's Proof of Compute (${G.when(pocAt)}). \`gnot server diagnostics\` shows what each part did at that time; GONKA.md, section 8, lists what to check`
        : ` wait  Not in epoch ${mem.epoch}: a node joins at a Proof of Compute` + (nextPocInMs !== null ? `, and the next one is ${G.when(Date.now() + nextPocInMs)} (in ${G.span(nextPocInMs)})` : ""));
    }
    const ready = earning || (synced && registered && gpusOk && reach !== false && paysFee !== false);
    return { lines: L, ready, earning, epoch: mem ? mem.epoch : null, weight: me ? me.weight : null, counting, missedTheEpoch: missed, nextProofOfComputeInMs: nextPocInMs,
      registered, reachable: reach, port5000: peers, synced, gpusReady: gpusOk, paysFee, publicAddress: want };
  }
  const Words = (n) => Number(n).toLocaleString("en");

  /** So the GNOT app's "My nodes" follows it too (the app and this program share one data folder). */
  function addToMyNodes(s) {
    try {
      if (!s.wallet) return;
      const dir = path.join(dataDir(), "monitor");
      const nodes = M.loadNodes(dir) || [];
      const server = s.server && s.server.mode === "ssh" ? { mode: "ssh", host: s.server.host, port: s.server.port, username: s.server.username, auth: "key", privateKeyPath: s.server.privateKeyPath } : { mode: "local" };
      const at = nodes.find((n) => n.address === s.wallet.address);
      if (at) { at.wallet = s.wallet.name; at.server = server; }               // the same node on a new server
      else nodes.push({ address: s.wallet.address, wallet: s.wallet.name, server });
      M.saveNodes(dir, nodes);
    } catch (_) { /* the app can add it by its address */ }
  }

  /** For a reminder that a choice has to be made again: a host to hand each of those models to, and why that one. */
  G.late.suggest = async (sd, address, models) => {
    const data = await M.modelChoices(sd), found = {};
    for (const m of models) { const to = pickDelegate(m, data, address), h = to ? (data.byModel[m] || []).find((x) => x.address === to) : null; if (h) found[m] = { to, why: hostRecord(h, data) }; }
    return found;
  };
  return { STEPS, pickDelegate, defaultChoices, publicUrl, dataDir, keys, verifyOnce, walletNeeds, HOW_TO_GET, quiet, wrapped, hostRecord, hostsTable, ask, askSecret };
};
