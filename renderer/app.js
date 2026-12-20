/* Gonka Host Setup — wizard renderer.
   Vanilla JS on purpose: no build step, easy to audit, easy to edit. */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const t = (k, vars) => window.I18N.t(k, vars);

/* Theme — "grey" (default), "blue" (the original navy/amber), "light".
   Set as data-theme on <html>, which selects one of the variable blocks in
   styles.css. Applied immediately at load, before first paint, so the window
   never flashes the wrong palette. */
const THEME = {
  KEY: "gonka-theme",
  valid: ["grey", "blue", "light"],
  get() {
    try {
      const v = localStorage.getItem(THEME.KEY);
      return THEME.valid.includes(v) ? v : "grey";
    } catch (_) { return "grey"; }
  },
  set(v) {
    if (!THEME.valid.includes(v)) v = "grey";
    document.documentElement.setAttribute("data-theme", v);
    try { localStorage.setItem(THEME.KEY, v); } catch (_) {}
  }
};
THEME.set(THEME.get());

// Chain amounts come as ngonka (1 GNK = 1,000,000,000 ngonka). People think in
// GNK, so show that — enough decimals to keep small gas amounts readable.
const NGONKA_PER_GNK = 1e9;
function gnk(ngonkaAmount) {
  const n = Number(ngonkaAmount);
  if (!isFinite(n)) return "—";
  const g = n / NGONKA_PER_GNK;
  const digits = g === 0 ? 0 : g < 0.001 ? 6 : g < 1 ? 4 : 2;
  return g.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: digits }) + " GNK";
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */
const S = {
  step: 0,
  K: null,                      // knowledge from main
  platform: null,
  mode: null,                   // "local" | "ssh"
  // Most people have no SSH key yet, so creating one is where the choice starts.
  ssh: { host: "", port: 22, username: "root", auth: "create", privateKeyPath: "", password: "", passphrase: "" },
  connected: false,
  scan: null,                   // { items, facts, ok }
  seed: null,                   // reachable seed node base URL

  // wallet (cold key, LOCAL machine only)
  wallet: { name: "gonka-account-key", passphrase: "", address: "", pubkey: "", isNew: false, confirmed: false },

  // network questionnaire
  net: { scheme: "http", host: "", domain: "", email: "", dnsProviderId: "cloudflare", dnsEnv: {}, jwtSecret: "" },

  // model / node config
  repoReady: false,
  nodeConfigFiles: [],
  chosenConfigFile: null,
  chosenSetupKey: null,         // the box picked on the model step (a whole server is the same file)
  chosenWhole: null,            // { count, per } when that box is a whole server
  nodeConfigText: "",
  models: [],                   // model ids in chosen config
  governance: [],               // live governance model list

  configEnvText: "",
  serverKeyringPassword: "",    // random, for the server's key only; kept in memory, never saved here
  warm: { address: "", existed: false },
  registered: false,
  granted: false,
  launched: false,
  weightsDone: false,
  consoleBusy: false
};

const STEPS = [
  { id: "welcome",   label: "Welcome" },
  { id: "mode",      label: "Your server" },
  { id: "connect",   label: "Connect" },
  { id: "scan",      label: "Health check" },
  { id: "wallet",    label: "Wallet" },
  { id: "network",   label: "Network & SSL" },
  { id: "model",     label: "Model & GPUs" },
  { id: "choices",   label: "Other models" },
  { id: "review",    label: "Review config" },
  { id: "weights",   label: "Model weights" },
  { id: "deploy",    label: "Launch & register" },
  // Collateral BEFORE Verify: it must be on-chain before the epoch group
  // forms (right after PoC), and Verify is where people sit and wait for that
  // round. With the old order they waited past the one step that 5×s weight.
  { id: "collateral",label: "Collateral" },
  { id: "verify",    label: "Verify" },
  { id: "done",      label: "Finished" }
];
const doneSteps = new Set();
const errorSteps = new Set();
/** Each step's place in the list, by its id. A step marks itself done or failed by
 *  name, never "the page showing now": someone looking back at an earlier page
 *  while a later step runs must not get that page marked instead. */
const STEP = Object.fromEntries(STEPS.map((s, i) => [s.id, i]));
/** Is this step's page the one on screen? What runs for minutes asks before it touches the page. */
const onStep = (id) => S.step === STEP[id];

/* ------------------------------------------------------------------ */
/* Console                                                             */
/* ------------------------------------------------------------------ */
function logLine(line, stream) {
  const step = /^▶ Chain node: (.+)$/m.exec(line);
  if (step && S.coreProgress) S.coreProgress(step[1]);
  const out = $("#console-out");
  const span = document.createElement("span");
  if (stream === "stderr") span.className = "err";
  span.textContent = line;
  out.appendChild(span);
  if (out.childNodes.length > 4000) out.removeChild(out.firstChild);
  out.scrollTop = out.scrollHeight;
}
let busyTimer = null, busyStart = 0, busyLabel = "";
/** Tell the window what is running, so closing it then asks to wait (main.js). */
function reportRunning() {
  let term = false;
  try { term = TERM.busy; } catch (_) { /* the terminal is set up further down */ }
  const label = S.consoleBusy ? (busyLabel || "a setup step") : term ? "a command on your server" : "";
  if (window.gonka && window.gonka.setRunning) window.gonka.setRunning(label);
}
function setBusy(b, title) {
  // The step whose button started this: its page shows it as running when opened again.
  if (b && !S.consoleBusy) S.busyStep = S.step;
  if (!b) S.busyStep = null;
  S.consoleBusy = b;
  $("#console-dot").className = "dot" + (b ? " busy" : "");
  if (title) busyLabel = title;
  reportRunning();
  const titleEl = $("#console-title");
  if (b) {
    if (!busyTimer) {
      busyStart = Date.now();
      // Live "still working" indicator with elapsed time — so long steps
      // (image pulls, model weights) visibly show the app is active, not hung.
      busyTimer = setInterval(() => {
        const s = Math.floor((Date.now() - busyStart) / 1000);
        const mm = Math.floor(s / 60), ss = s % 60;
        const clock = mm ? `${mm}m ${String(ss).padStart(2, "0")}s` : `${ss}s`;
        titleEl.innerHTML = `${CHAIN_MINI} ${esc(busyLabel)} · ${clock} · ${t("working — watch the log below for details")}`;
      }, 1000);
    } else if (title) {
      busyStart = Date.now();  // new sub-step: reset the timer + label
    }
    if (!$("#console").classList.contains("open")) toggleConsole(true);
  } else {
    if (busyTimer) { clearInterval(busyTimer); busyTimer = null; }
    titleEl.textContent = t("Activity log");
  }
}
function toggleConsole(open) {
  const c = $("#console");
  const willOpen = open !== undefined ? open : !c.classList.contains("open");
  c.classList.toggle("open", willOpen);
  $("#console-toggle").textContent = willOpen ? "hide ▼" : "show ▲";
}

/* ------------------------------------------------------------------ */
/* Rail + navigation                                                   */
/* ------------------------------------------------------------------ */
function renderRail() {
  const el = $("#rail-steps");
  el.innerHTML = STEPS.map((st, i) => {
    const cls = ["rack-unit"];
    if (i === S.step) cls.push("active");
    if (doneSteps.has(i)) cls.push("done");
    if (errorSteps.has(i)) cls.push("error");
    return `<div class="${cls.join(" ")}"><span class="screws"></span><span class="led"></span><span>${esc(t(st.label))}</span></div>`;
  }).join("");
  // How far along: the steps done, of all of them.
  const fill = $("#rail-progress-fill"), n = $("#rail-progress-n");
  if (fill) fill.style.width = (doneSteps.size / STEPS.length * 100).toFixed(1) + "%";
  if (n) n.textContent = `${doneSteps.size} / ${STEPS.length}`;
  // "Start over" is there on every step once a setup is under way: nothing to stop on an untouched first page.
  const restart = $("#rail-restart");
  if (restart) { restart.hidden = !(S.step > 0 || doneSteps.size > 0); restart.textContent = t("Start over"); }
  // The step being done stays in sight in a short window.
  const now = el.querySelector(".rack-unit.active");
  if (now && now.scrollIntoView) now.scrollIntoView({ block: "nearest" });
}

/**
 * A page that has just been opened comes up piece by piece (polish.css, .enter).
 * Set for the move itself and taken off again, so a page that only redraws its
 * figures does not jump.
 */
function enterPage(el) {
  if (!el) return;
  el.classList.remove("enter");
  void el.offsetWidth;                       // start the animation again from the top
  el.classList.add("enter");
  clearTimeout(el._enterTimer);
  el._enterTimer = setTimeout(() => el.classList.remove("enter"), 1700);
}
function go(i) {
  S.step = Math.max(0, Math.min(STEPS.length - 1, i));
  // Furthest step ever reached — never decreases. Resume returns HERE, not to
  // wherever navigation happened to land last: without this, the resume flow's
  // own walk-back to Connect overwrote the saved position and made the wizard
  // re-run every step it had already completed.
  S.furthest = Math.max(S.furthest || 0, S.step);
  renderRail();
  // Looking back at a step that is done: it shows what was done, and nothing
  // on the server runs again unless asked for (revisitGuard).
  // Connect and the wallet on the way back to where a setup was are not looking back.
  const resuming = S.resumeTo && ["connect", "wallet"].includes(STEPS[S.step].id);
  S.revisitOf = doneSteps.has(S.step) && S.furthest > S.step && !resuming ? S.step : null;
  RENDER[STEPS[S.step].id]();
  if (S.revisitOf === S.step) revisitGuard(S.step);
  stillRunning();
  // What went wrong here while another page was showing is said here, now.
  const problem = S.problems && S.problems[S.step];
  if (problem) { delete S.problems[S.step]; showProblem(STEPS[S.step].id === "deploy" ? $("#deploy-extra") : null, problem); }
  $("#stage").scrollTop = 0;
  enterPage($("#stage"));
  saveSession();
}

/* The button that starts each step's long work. */
const RUNS = { connect: "#b-conn", scan: "#b-scan", review: "#b-write", weights: "#b-dl", deploy: "#b-run", collateral: "#b-dep" };
/**
 * A page opened again while its own work is still running (someone looked
 * back at an earlier page meanwhile): it says so, and its button cannot start
 * the same work a second time on top of the first.
 */
function stillRunning() {
  if (!S.consoleBusy || S.busyStep !== S.step) return;
  const sel = RUNS[STEPS[S.step].id];
  const b = sel && $(sel);
  if (b) b.disabled = true;
  const note = document.createElement("div");
  note.className = "info-banner running-note";
  note.textContent = t("This step is still running. The activity log below shows what it is doing, and this page updates when it finishes.");
  const lede = $("#stage .lede");
  if (lede) lede.after(note); else $("#stage").prepend(note);
}
/**
 * A step's failure belongs to that step. Its page showing: said there, now.
 * Another page showing: kept for when its page is opened again (go), and
 * written to the activity log meanwhile, so it is never said on the wrong page.
 */
function stepProblem(id, box, info) {
  if (onStep(id)) return showProblem(box, info);
  S.problems = S.problems || {};
  S.problems[STEP[id]] = info;
  logLine("\n" + t("Stopped at: {step}", { step: t(STEPS[STEP[id]].label) }) + ". " + String(info.message || "").split("\n")[0] + "\n", "stderr");
}

/* The buttons that change the server, by step. Pressed while looking back at
   a finished step, they ask first; Continue moves on without doing them. */
const REDO = { review: "#b-write", weights: "#b-dl", deploy: "#b-run", collateral: "#b-dep" };
function revisitGuard(i) {
  const id = STEPS[i].id;
  const note = document.createElement("div");
  note.className = "info-banner revisit-note";
  note.innerHTML = `<b>${esc(t("This step is done."))}</b> ${esc(t("You are looking back at it. Nothing here runs on your server again unless you press a button that does it, and GNOT asks you first."))}`;
  const lede = $("#stage .lede");
  if (lede) lede.after(note); else $("#stage").prepend(note);
  const redo = REDO[id] && $(REDO[id]);
  if (redo) redo.classList.remove("primary");
  // A way on that does nothing: the step's own Continue, or one made for it.
  let next = $("#b-next") || (id === "weights" ? $("#b-skip") : null);
  if (!next && redo) {
    next = document.createElement("button");
    next.id = "b-next";
    redo.after(next);
  }
  if (next) {
    next.textContent = t("Continue");
    next.disabled = false; next.hidden = false; next.style.display = "";
    next.classList.add("primary");
    if (!next.onclick) next.onclick = () => go(i + 1);
  }
}
// Capture: runs before the button's own handler, and can stop it.
document.addEventListener("click", (e) => {
  if (S.revisitOf == null || S.revisitOf !== S.step) return;
  const sel = REDO[STEPS[S.step].id];
  const b = sel && e.target && e.target.closest ? e.target.closest(sel) : null;
  if (!b) return;
  if (!confirm(t("This step is already done, and your node may already be running. Doing it again changes things on your server. Do it again?"))) {
    e.preventDefault(); e.stopImmediatePropagation();
  }
}, true);
function markDone(i = S.step) { doneSteps.add(i); errorSteps.delete(i); renderRail(); }
/** Verify's Continue: open once the node is ready (or this was already passed). */
function verifyOpen() {
  const v = STEPS.findIndex((s) => s.id === "verify");
  return !!S.verifyReady || doneSteps.has(v);
}

/**
 * Jump to a resumed step, making sure the server facts exist first.
 * Hardware details (GPUs, disk layout, the model-cache path) come from the
 * health check and live in the main process too — skipping straight past it
 * left later steps believing the machine had no GPUs at all.
 */
async function goResumed(target) {
  if (target > 3 && S.connected && !S.scan) {
    setBusy(true, "Re-checking your server…");
    try {
      S.scan = await api("scan");
      if (S.scan.facts.publicIp && !S.net.host) S.net.host = S.scan.facts.publicIp;
      if (S.scan.ok) markDone(3);
    } catch (e) {
      logLine("\nCouldn't re-check the server: " + e.message + "\n", "stderr");
      setBusy(false);
      return go(3);   // send them to the health check rather than guess
    }
    setBusy(false);
  }
  go(target);
}
function markError(i = S.step) { errorSteps.add(i); renderRail(); }

/**
 * While a saved setup is being picked up: the two things GNOT asks for again
 * (it never saves either), which one is now, and the step it then goes back to.
 * `active` is 1 on Connect and 2 on the wallet.
 */
function resumeGuide(active) {
  if (!S.resumeTo) return "";
  const label = (STEPS[S.resumeTo] && t(STEPS[S.resumeTo].label)) || "";
  const item = (n, text) => `<li class="${n < active ? "done" : n === active ? "now" : ""}">${esc(text)}</li>`;
  return `<div class="card resume-guide">
      <b>${esc(t("Picking up where you left off"))}</b>
      <ol>${item(1, t("Connect to your server again"))}${item(2, t("Unlock your wallet with its passphrase"))}${item(3, t("Back to \"{step}\"", { step: label }))}</ol>
      <p class="small">${esc(t("GNOT never saves your server's password or your wallet's passphrase, so these two are asked for again. Everything else is filled in."))}</p>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Session memory — survive closing the app mid-setup.                 */
/* Passphrases, SSH passwords and mnemonics are NEVER written to disk;  */
/* they're re-entered on resume. Everything else is just convenience.   */
/* ------------------------------------------------------------------ */
const SESSION_KEY = "gonka-session";
function saveSession() {
  // While an earlier setup is on offer and nothing is chosen yet, what is on
  // screen is a blank start: saving it would wipe out the setup on offer
  // (an update's restart on 31 October 2026 did exactly that).
  if (S.sessionOffered) return;
  // Being let go (startOver): a step still finishing must not write it back.
  if (S.leaving) return;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      v: 2, at: Date.now(), step: S.step,
      furthest: Math.max(S.furthest || 0, S.step),
      mode: S.mode,
      ssh: { host: S.ssh.host, port: S.ssh.port, username: S.ssh.username,
             auth: S.ssh.auth, privateKeyPath: S.ssh.privateKeyPath },
      wallet: { name: S.wallet.name, address: S.wallet.address, pubkey: S.wallet.pubkey },
      net: S.net,
      chosenConfigFile: S.chosenConfigFile, chosenSetupKey: S.chosenSetupKey, chosenWhole: S.chosenWhole, nodeConfigText: S.nodeConfigText, models: S.models,
      serverKeyName: S.serverKeyName,
      choices: S.choices || [], choicesSent: !!S.choicesSent,
      done: [...doneSteps]
    }));
  } catch (_) {}
}
function loadSession() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (_) { return null; }
  // Saved before "Other models" was step 8 (GNOT 1.8.24): every step from
  // Review on was one lower. Move them up, so a setup picked up after the
  // update lands where it was.
  if (s && (s.v || 1) < 2) {
    const MODEL = 6;
    const up = (i) => (typeof i === "number" && i > MODEL ? i + 1 : i);
    s.step = up(s.step); s.furthest = up(s.furthest);
    s.done = (s.done || []).map(up);
    s.v = 2;
  }
  return s;
}
function clearSession() { try { localStorage.removeItem(SESSION_KEY); } catch (_) {} }

/**
 * Stop this setup, at whatever step it is, and begin again from the first
 * page. It asks first, and says what it does and does not do: GNOT lets go of
 * this setup's answers and of its connection to the server; nothing on the
 * server is removed, stopped or undone, and the wallet stays on this computer.
 * A step that is running, and a node that is already up, are each named,
 * because those are the two cases where "start over" could be misread.
 */
async function startOver() {
  const say = [t("Stop this setup and start over?"), "",
    t("GNOT forgets this setup's answers and goes back to the first step. Nothing on your server is removed or stopped by this: what is installed or running there stays as it is, and your wallet stays on this computer.")];
  if (S.consoleBusy) say.push("", t("A step is still running. Starting over ends GNOT's connection to your server; a download or command already under way there may carry on or stop partway."));
  if (S.launched || doneSteps.has(STEP.deploy)) say.push("", t("Your node is already registered and running on your server, and starting over does not shut it down. To stop it for good, use \"Shut down safely\" on its page in Monitor/Vote/Optimize."));
  if (!confirm(say.join("\n"))) return;
  S.leaving = true;
  if (S.syncPoll) { clearInterval(S.syncPoll); S.syncPoll = null; }
  try { await api("disconnect"); } catch (_) { /* no connection to end */ }
  clearSession();
  try { sessionStorage.setItem(FRESH_SETUP_KEY, "1"); } catch (_) {}      // open on Host Setup's first step, not on the home screen
  if (window.gonka.setRunning) window.gonka.setRunning("");
  if (window.gonka.allowClose) window.gonka.allowClose();
  location.reload();
}

/** A password for the server's own key: 48 random hex characters, safe as-is in config.env and in the shell. */
function newServerPassword() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
// Set by "Set up another node" just before the app reloads: open on Host Setup.
const FRESH_SETUP_KEY = "gonka-fresh-setup";
/** Take up the setup on offer: its answers, its finished steps. keepSsh keeps
 *  the login that just worked instead of the saved one. */
function restoreOffered(keepSsh) {
  const prev = S.sessionOffered;
  if (!prev) return;
  S.sessionOffered = null;
  S.mode = prev.mode || S.mode;
  if (!keepSsh) Object.assign(S.ssh, prev.ssh || {});
  Object.assign(S.wallet, prev.wallet || {});
  if (prev.net) S.net = prev.net;
  S.chosenConfigFile = prev.chosenConfigFile || null;
  S.chosenSetupKey = prev.chosenSetupKey || null;
  S.chosenWhole = prev.chosenWhole || null;
  S.nodeConfigText = prev.nodeConfigText || "";
  S.models = prev.models || [];
  S.choices = prev.choices || [];
  S.choicesSent = !!prev.choicesSent;
  S.serverKeyName = prev.serverKeyName || null;
  (prev.done || []).forEach((i) => doneSteps.add(i));
  renderRail();
}
/**
 * A setup that got to the end but was saved without its wallet: a restart
 * before 1.8.8 could wipe it (see saveSession). When this computer holds one
 * wallet and the network knows it as a host, that is the setup's wallet and
 * the setup is finished: both are put back, so it opens finished again.
 */
async function repairSession() {
  const prev = loadSession();
  if (!prev || resumePoint(prev) !== STEPS.length - 1 || (prev.wallet && prev.wallet.address)) return;
  try {
    const [names, addresses] = await Promise.all([api("keyNames"), api("keyAddresses")]);
    if (names.length !== 1 || addresses.length !== 1) return;
    // Never hold up the app's start for long: no answer in 8 seconds, no repair.
    const v = await Promise.race([api("monitorOverview", { address: addresses[0], epochs: 7 }), new Promise((r) => setTimeout(() => r(null), 8000))]);
    if (!v || !v.standing || !v.standing.known) return;
    prev.wallet = { ...(prev.wallet || {}), name: names[0], address: addresses[0] };
    prev.mode = prev.mode || "ssh";
    prev.step = STEPS.length - 1;
    prev.done = [...Array(STEPS.length - 1).keys()];
    localStorage.setItem(SESSION_KEY, JSON.stringify(prev));
  } catch (_) { /* left as it was */ }
}
/** Let the setup on offer go: a new one starts. */
function forgetOffered() {
  S.sessionOffered = null;
  clearSession();
  S.furthest = 0; S.resumeTo = null;
  doneSteps.clear(); errorSteps.clear();
  renderRail();
}
/**
 * Connected without choosing, while an earlier setup is on offer: the same
 * server means that setup, continued (back to where it was once the wallet
 * is unlocked); another server means a new one.
 */
function adoptOffered(mode, host) {
  const prev = S.sessionOffered;
  if (!prev) return;
  const same = (prev.mode || "ssh") === mode && (mode === "local" || (prev.ssh && prev.ssh.host === host));
  if (!same) { forgetOffered(); return; }
  const target = resumePoint(prev);
  restoreOffered(true);
  S.resumeTo = target;
}
/**
 * The step a saved session resumes at: the furthest point ever reached. Older
 * sessions saved only the last-rendered step (which the resume walk-back
 * itself demoted), so also reconstruct from the completed-steps list:
 * everything marked done means the user got at least one step past the
 * highest of them.
 */
function resumePoint(prev) {
  if (!prev) return 0;
  const doneMax = (prev.done || []).length ? Math.max(...prev.done) + 1 : 0;
  return Math.min(STEPS.length - 1, Math.max(prev.step || 0, prev.furthest || 0, doneMax));
}

function stage(html) { $("#stage").innerHTML = html; }

/* ------------------------------------------------------------------ */
/* Epoch bar — always-visible countdown to the next Proof of Compute,  */
/* with a fill showing how much of the current epoch has passed.       */
/* ------------------------------------------------------------------ */
let pocState = null;   // the countdown as shown: every reader takes etaMs - (now - at)
let pocTrue = null;    // the latest reading from the chain: where the shown one is steered to
let pocFullAt = 0;     // when the chain was last read in full

/**
 * Read the chain for the countdown. In full: the epoch, the next Proof of
 * Compute's block and the pace of the blocks (several questions). Between two
 * full readings, a quick look at the newest block is enough to know how many
 * blocks are left; near the Proof of Compute that happens every ten seconds.
 */
async function syncEpochBar() {
  try {
    if (!S.seed) S.seed = await api("seed");
    const left = pocTrue ? pocTrue.etaMs - (Date.now() - pocTrue.at) : null;
    const quick = pocTrue && pocTrue.nextStart && left > 0 && left < 30 * 60000 && Date.now() - pocFullAt < 120000;
    let p;
    if (quick) {
      const tip = await api("chainHeight", { seed: S.seed });
      const now = Date.now(), per = pocTrue.secPerBlockNow || pocTrue.secPerBlock;
      const blocksLeft = pocTrue.nextStart - tip.height;
      // As netdata.pocEta: the part of a block already gone since the newest one is taken off.
      const sinceTip = tip.time ? Math.min(per * 1000, Math.max(0, now - tip.time)) : 0;
      p = { ...pocTrue, blocksLeft, height: tip.height, etaMs: blocksLeft > 0 ? Math.max(0, blocksLeft * per * 1000 - sinceTip) : 0 };
    } else {
      p = await api("nextPoc", { seed: S.seed });
      pocFullAt = Date.now();
    }
    pocTrue = { ...p, at: Date.now() };
    // The first reading is shown as it is; later ones steer the shown clock (renderEpochBar).
    if (!pocState) pocState = { ...pocTrue };
    else pocState = { ...pocTrue, etaMs: pocState.etaMs, at: pocState.at };
    if (!$("#epochbar")) return;
    $("#epochbar").style.display = "flex";
    renderEpochBar(true);
  } catch (_) { /* offline — keep whatever we had; bar stays hidden if never synced */ }
}
/** How soon to read the chain again: every 2 minutes, every 30 s in the last half hour, every 10 s in the last 5 minutes and until the new epoch shows. */
function epochSyncWait() {
  if (!pocTrue) return 15000;
  const left = pocTrue.etaMs - (Date.now() - pocTrue.at);
  return left > 30 * 60000 ? 120000 : left > 5 * 60000 ? 30000 : 10000;
}
function startEpochBar() {
  const again = async () => { await syncEpochBar(); setTimeout(again, epochSyncWait()); };
  again();
  // Four looks a second, so each second changes on time; the page is only
  // written to when the second shown changes.
  setInterval(renderEpochBar, 250);
}

let pocShownKey = "", pocTickAt = 0;
function renderEpochBar(force) {
  // Not there behind the update screen, which replaces the whole window.
  if (!pocState || !$("#epoch-fill")) return;
  // Steer the shown clock to the chain's, a little at a time: a new reading
  // that differs by some seconds makes the seconds run slightly faster or
  // slower for a while. It never stands still and never jumps back. Only a
  // big difference (another epoch, a long sleep) is taken at once.
  const now = Date.now();
  if (pocTrue) {
    const shown = pocState.etaMs - (now - pocState.at);
    const real = pocTrue.etaMs - (now - pocTrue.at);
    const err = real - shown;
    const dt = pocTickAt ? Math.min(2000, Math.max(0, now - pocTickAt)) : 0;
    if (Math.abs(err) > 20000) { pocState.etaMs = pocTrue.etaMs; pocState.at = pocTrue.at; }
    else pocState.etaMs += Math.max(-0.25 * dt, Math.min(0.25 * dt, err));
  }
  pocTickAt = now;
  const remain = Math.max(0, pocState.etaMs - (now - pocState.at));
  const key = Math.floor(remain / 1000) + "|" + (pocState.epoch || "") + "|" + (pocState.phase || "");
  if (!force && key === pocShownKey) return;
  pocShownKey = key;
  const totalMs = pocState.totalBlocks * pocState.secPerBlock * 1000;
  const frac = totalMs > 0 ? Math.min(1, Math.max(0, 1 - remain / totalMs)) : 0;
  $("#epoch-fill").style.width = (frac * 100).toFixed(2) + "%";
  const hh = Math.floor(remain / 3600000);
  const mm = Math.floor((remain % 3600000) / 60000);
  const ss = Math.floor((remain % 60000) / 1000);
  // timeZoneName makes the displayed zone explicit — it's always the viewer's
  // own OS clock/timezone (never detected from the network, VPN-immune).
  const at = new Date(now + remain).toLocaleString(undefined,
    { weekday: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  // At zero the round is starting: say so, instead of a clock standing at 0.
  $("#epoch-text").textContent = remain > 0
    ? `⏱ ${t("Next Proof of Compute")}: ${hh}h ${String(mm).padStart(2, "0")}m ${String(ss).padStart(2, "0")}s · ${at} · ${(frac * 100).toFixed(1)}%`
    : `⏱ ${t("Proof of Compute is starting")} · ${(frac * 100).toFixed(1)}%`;
  $("#epochbar").title = t("A new node can only join when this countdown reaches zero.");
  renderPocAdvice();   // the first step's "best time to start" (only there when it is shown)
  if (typeof monRenderEpoch === "function") monRenderEpoch();   // and the same clock along the top of Monitor/Vote/Optimize
}
function header(eyebrow, title, lede) {
  // "Step N" eyebrows get the word translated; everything else goes through
  // the dictionary directly (unknown strings fall back to English).
  const m = /^Step (\d+)$/.exec(eyebrow);
  const eb = m ? `${t("Step")} ${m[1]}` : t(eyebrow);
  return `<div class="step-eyebrow">${esc(eb)}</div><h1>${esc(t(title))}</h1><p class="lede">${t(lede)}</p>`;
}
/* The look every step shares: one short line on screen, the rest folded away
   under a plain question; figures as tiles, one each. */
/** A plain question that folds its explanation away. `summary` is English, translated here. */
function more(summary, body, { open = false, id = "" } = {}) {
  return `<details class="more"${open ? " open" : ""}${id ? ` id="${id}"` : ""}><summary>${esc(t(summary))}</summary><div class="more-body">${body}</div></details>`;
}
/**
 * A small "i" beside a label or a figure that says what it is: shown while the
 * pointer is over it or it has the keyboard's focus, and kept open by a click
 * or a tap, since phones have no hover. `text` is English, translated here.
 * A span, not a button, so it can sit inside a tile that is itself a button.
 */
function tip(text, vars) {
  return `<span class="tip" role="button" tabindex="0" data-tip="${esc(t(text, vars))}" aria-label="${esc(t("What is this?"))}">i</span>`;
}
/** What the "i"s say, in English; one place, so a figure is explained the same way wherever it shows. */
const TIPS = {
  rig: "The GPUs in one server, and how many copies of the model it runs at once. GNOT can set up every rig shown here, except those marked †.",
  model: "The AI model the server runs for the Gonka network. The network pays hosts for serving the models it needs.",
  gnkDay: "What a typical server like this was paid per day in the last finished epoch, measured from the chain: its share of that epoch's reward, by the work it proved.",
  worth: "That GNK a day at today's GNK price.",
  rentBelow: "The most this server can cost per hour and still pay for itself, at today's GNK price.",
  cheapest: "The lowest price {provider} lists right now for a dedicated server with everything a node needs: enough memory and disk, and a system image with the right CUDA.",
  eachDay: "What is left each day: what the server earns, minus what the provider charges for it.",
  hosts: "Hosts run the network's nodes and are paid for the work they prove. One host can run many machines.",
  networkWeight: "What the network's machines proved they can compute in this epoch's Proof of Compute, added up. Rewards are shared out by it.",
  weight: "What this node proved it can compute in this epoch's Proof of Compute. Each epoch's reward is shared out by weight.",
  lastReward: "What the network paid this node for the last finished epoch. It is released a slice at a time over the next 180 epochs.",
  estimate: "The network's own estimate of what this node earns in the current epoch, if it keeps working as it has.",
  nodeGpus: "The GPUs this node reports, and how many of its machines are working now.",
  onItsWay: "Rewards this node has already earned that are not released yet. Each epoch's reward is paid out in 180 slices, one per epoch.",
  requests: "The AI requests users sent to this node in that epoch that it answered.",
  missed: "Requests this node did not answer in time. A host that misses too many is paid less, or nothing, for the epoch.",
  invalid: "Answers other hosts checked and found wrong. Wrong answers cost a host its reward and can cost part of its collateral.",
  share: "This host's weight as a part of all the weight in the epoch: the share of the epoch's reward it is paid.",
  lastEpochPaid: "What the host was paid for the last finished epoch.",
  requestsMissed: "The share of its requests this host did not answer in the last finished epoch. Over about 10%, an epoch can pay a host nothing.",
  missedShare: "Answers the host missed in the last finished epoch, per AI session it served, as the chain recorded them when its sessions closed. Hosts that miss many more than others are paid less.",
  sessions: "The AI sessions this node served in that epoch. Users' AI requests reach hosts through these sessions, each shared by a few hosts.",
  dsMissed: "Answers this node did not give in time, per session it served, as the chain recorded them when its sessions closed. A host that misses many more than others is paid less, or nothing, for the epoch.",
  dsWrong: "Answers other hosts checked and found wrong, per session. Wrong answers cost a host its reward and can cost part of its collateral.",
  dsPaid: "What users were charged for this node's AI answers in that epoch, as the chain recorded it.",
  voteWeight: "A vote counts by weight: each host votes with the weight it proved in Proof of Compute.",
  voteShare: "This choice's part of all the weight that voted.",
  machineWeight: "What this machine proved in Proof of Compute, before its model's rate.",
  machineCounts: "What this machine counts for in the epoch: what it proved times its model's rate. Each model has its own rate, which the network adjusts every epoch so each model gets its share of the weight. These add up to the node's weight.",
  hostH100: "This host's weight, said in H100 GPUs: {n} weight counts as one H100. It is not a count of its GPUs.",
  h100Equivalent: "The network's total weight, said in H100 GPUs: {n} weight counts as one H100. The network measures weight itself in each epoch's Proof of Compute, so this does not depend on what hosts report. It is not a count of GPUs.",
  hostWeight: "What the host's machines proved this epoch, each times its model's rate. The epoch's reward is shared out by it.",
  epochNeed: "The most the node reckons one epoch's fees could come to. It is sized as if the node did as much work as the biggest host on the network, with half again on top and every possible check counted. It is a ceiling, not a bill: a node with one server pays far less.",
  canSpend: "What the node can spend on fees: your wallet's balance, capped by what is left of the fee allowance you gave it.",
  toSetUp: "The network fees for setting up: the node's permissions, and its registration if the network does not do it."
};
(function wireTips() {
  let pop = null, owner = null, pinned = false;
  const hide = () => { if (pop) pop.remove(); pop = null; owner = null; pinned = false; };
  const show = (b) => {
    if (owner === b) return;
    hide();
    owner = b;
    pop = document.createElement("div");
    pop.className = "tip-pop";
    pop.setAttribute("role", "tooltip");
    pop.textContent = b.dataset.tip;
    document.body.appendChild(pop);
    // Under the "i" when there is room, above it when there is not, and never off the window.
    const r = b.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    const y = r.bottom + 8 + h > window.innerHeight - 8 ? r.top - h - 8 : r.bottom + 8;
    pop.style.left = `${x}px`;
    pop.style.top = `${Math.max(8, y)}px`;
  };
  const tipOf = (e) => (e.target && e.target.closest ? e.target.closest(".tip") : null);
  document.addEventListener("mouseover", (e) => { const b = tipOf(e); if (b && !pinned) show(b); });
  document.addEventListener("mouseout", (e) => { const b = tipOf(e); if (b && b === owner && !pinned) hide(); });
  // Capture, so a tip inside a clickable row or tile explains and does not also open it.
  document.addEventListener("click", (e) => {
    const b = tipOf(e);
    if (!b) { if (pinned) hide(); return; }
    e.preventDefault(); e.stopPropagation();
    if (owner === b && pinned) { hide(); return; }
    show(b); pinned = true;
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { hide(); return; }
    const b = tipOf(e);
    if (b && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); if (owner === b && pinned) hide(); else { show(b); pinned = true; } }
  }, true);
  document.addEventListener("focusin", (e) => { const b = tipOf(e); if (b && !pinned) show(b); });
  document.addEventListener("focusout", (e) => { if (e.target === owner && !pinned) hide(); });
  document.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
})();
/** Figures as tiles: [{ label (English), value (HTML), sub (text), tip (English), on }]. */
function tiles(list) {
  // A long value (an address, a file name) is set smaller, so it fits the tile.
  const long = (v) => String(v).replace(/<[^>]*>/g, "").replace(/&[a-z#0-9]+;/gi, "x").length > 16;
  return `<div class="need-grid">${list.filter(Boolean).map((x) => `
    <div class="need${x.on ? " picked" : ""}">
      <div class="need-label">${esc(t(x.label))}${x.tip ? tip(x.tip) : ""}</div>
      <div class="need-value${long(x.value) ? " long" : ""}"><span dir="ltr">${x.value}</span></div>
      ${x.sub ? `<div class="need-sub">${esc(x.sub)}</div>` : ""}
    </div>`).join("")}</div>`;
}
/** A copyable value on its own line, big enough to read: an address, a key. */
function copyLine(value, id) {
  return `<div class="copy-line"><code id="${id}">${esc(value)}</code><button type="button" data-copy="${id}">${esc(t("Copy"))}</button></div>`;
}
/** Wire every copyLine on the page. */
function wireCopy() {
  document.querySelectorAll("#stage [data-copy]").forEach((b) => {
    b.onclick = async () => {
      const text = ($("#" + b.dataset.copy) || {}).textContent || "";
      try { await navigator.clipboard.writeText(text); } catch (_) {
        const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta);
        ta.select(); document.execCommand("copy"); ta.remove();
      }
      b.textContent = "✓";
      setTimeout(() => { b.textContent = t("Copy"); }, 1500);
    };
  });
}
async function api(fn, args) {
  const res = await window.gonka[fn](args);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
function toast(msg) { logLine("\n" + msg + "\n"); }

/* ------------------------------------------------------------------ */
/* Step renderers                                                      */
/* ------------------------------------------------------------------ */
const RENDER = {};

/* --- 0 Welcome ------------------------------------------------------ */
/* Gonka changes, and a setup tool that has fallen behind wastes the money a
   rented server costs. The app is compared with the live network every day
   (scripts/check-chain.js, read at start as S.K.compat); when the network runs
   a newer version than this copy was checked against, say so before anyone
   rents anything. The notice clears by itself: either an update arrives, or
   "we looked, it still fits" is published and checkedAgainst moves on. */
function chainNotice() {
  const c = S.K.compat, checked = (S.K.checkedAgainst || {}).chain;
  if (!c) return "";
  const v = (s) => { const m = String(s || "").match(/(\d+)\.(\d+)\.(\d+)/); return m ? [+m[1], +m[2], +m[3]] : null; };
  const live = v(c.chain), mine = v(checked);
  const newer = live && mine && ((live[0] - mine[0]) || (live[1] - mine[1]) || (live[2] - mine[2])) > 0;
  let html = "";
  if (newer) {
    html += `<div class="warn-banner">${t("<b>Gonka has changed since this app was last checked.</b> The network now runs {live}; this app was checked against {checked}. A setup may stop halfway or leave something out, and a rented server costs money while it waits. It is safer to hold off until this notice is gone. It clears by itself once the new version has been checked.", { live: `<b>${esc(c.chain)}</b>`, checked: esc(checked) })}</div>`;
  }
  if (c.upgrade) {
    html += `<div class="info-banner">${t("Gonka has scheduled an upgrade to {name}. A node set up just before an upgrade may need attention right after it.", { name: `<b>${esc(c.upgrade)}</b>` })}</div>`;
  }
  return html;
}

/* What a GPU setup needs. Clicking a setup on the first step ("2 × B200") turns
   the general list of needs into that setup's own: its GPUs, the memory those
   GPUs call for, and how many machines on the network run the model on that
   GPU now. How much memory each kind of GPU has comes from the network's own
   machines (network.json, monitor.hardwareSetups); these sizes are only for
   when that file cannot be read. */
const VRAM_FALLBACK = { A100: 80, H100: 80, H200: 141, B200: 180, B300: 268 };
const WELCOME = { hw: null, pick: null, example: "…" };
const classIds = () => (S.K.gpuClasses || []).map((c) => c.id).filter(Boolean);
const classRe = (id) => new RegExp(`\\b${String(id).replace(/[^A-Za-z0-9]/g, "")}\\b`, "i");
/** GB on one GPU of a kind ("NVIDIA H200 NVL") or a class ("H200"). */
function vramOf(kindOrClass) {
  const v = (WELCOME.hw && WELCOME.hw.vram) || {};
  if (v[kindOrClass]) return v[kindOrClass];
  const re = classRe(kindOrClass);
  const found = Object.entries(v).filter(([k]) => re.test(k)).map(([, gb]) => gb);
  return found.length ? Math.max(...found) : VRAM_FALLBACK[kindOrClass] || null;
}
/** A GPU kind as machines report it, in the short form the configs use. */
function gpuShort(kind) {
  return classIds().find((c) => classRe(c).test(kind)) || String(kind).replace(/^NVIDIA\s+/i, "");
}
/** Working machines on the network serving a model on GPUs of one class. */
function machinesOn(model, gpu) {
  const re = classRe(gpu);
  return ((WELCOME.hw && WELCOME.hw.models[model]) || [])
    .filter((s) => s.gpus.length && s.gpus.every((g) => re.test(g.kind)))
    .reduce((a, s) => a + s.machines, 0);
}
/** ...of them, the machines with exactly n GPUs of that class. */
function machinesOnSize(model, gpu, n) {
  const re = classRe(gpu);
  return ((WELCOME.hw && WELCOME.hw.models[model]) || [])
    .filter((s) => s.gpus.length === 1 && re.test(s.gpus[0].kind) && Number(s.gpus[0].count) === n)
    .reduce((a, s) => a + s.machines, 0);
}
/** A whole server, as most are rented: Gonka's ML node runs one copy of a setup per set of GPUs. */
const WHOLE_SERVER = 8;
/** The tiles under "What your server needs": the general list, or the picked setup's. */
function needsTiles() {
  const req = S.K.requirements, nn = req.networkNode, p = WELCOME.pick;
  const tile = (label, value, sub, picked) => `
    <div class="need${picked ? " picked" : ""}">
      <div class="need-label">${esc(t(label))}</div>
      <div class="need-value"><span dir="ltr">${value}</span></div>
      <div class="need-sub">${esc(sub)}</div>
    </div>`;
  let gpuVal = esc(WELCOME.example), gpuSub = t("depending on the setup you pick above");
  let ramVal = `${nn.ramGB} GB+`, ramSub = t("and at least 1.5 × your GPUs' memory");
  if (p) {
    gpuVal = esc(`${p.count} × ${p.gpu}`) + (p.variant ? `<span class="var">${esc(p.variant)}</span>` : "");
    gpuSub = p.custom ? t("No ready-made configuration: you would write your own node-config.json.")
      : p.per ? (p.machines ? t("Machines like this running it now: {n}", { n: p.machines }) : t("A ready-made configuration from Gonka"))
      : p.machines ? t("Machines running it on {gpu} now: {n}", { gpu: p.gpu, n: p.machines })
      : t("A ready-made configuration from Gonka");
    const per = vramOf(p.kind || p.gpu);
    if (per) {
      const total = Math.round(per * p.count);
      const ram = Math.max(nn.ramGB, Math.ceil(total * req.mlNodeRamToVramRatio / 10) * 10);
      ramVal = `${ram.toLocaleString()} GB+`;
      ramSub = t("1.5 × the {gb} GB of memory on the GPUs", { gb: total.toLocaleString() });
    }
  }
  return tile("GPUs", gpuVal, gpuSub, !!p)
    // A spot server can be taken back mid-epoch, and then the epoch pays nothing.
    + tile("Rental", esc(t("Dedicated")), t("Never spot or interruptible: it can be taken back mid-epoch, and that epoch pays nothing."))
    + tile("Disk", `${Number(nn.diskGB).toLocaleString()} GB+`, t("Rentals often start at 500 GB"))
    + tile("Memory", ramVal, ramSub)
    + tile("CPU", `${nn.cpuCores}+`, t("CPU cores"))
    + tile("System", "Linux", t("with an NVIDIA driver for CUDA {main} ({driver} or newer), or CUDA {min}", { main: req.cudaMain.replace(/\.0$/, ""), driver: req.driverMain, min: req.cudaMin }))
    + tile("Access", "root", t("the SSH login your provider gives you"))
    + tile("Open ports", "8000 · 5000", t("8443 instead of 8000 for HTTPS"));
}
function renderNeeds() {
  const grid = $("#need-grid"), line = $("#need-for");
  if (!grid) return;
  grid.innerHTML = needsTiles();
  const p = WELCOME.pick;
  // Always says which list this is: the general one, or the picked setup's.
  line.classList.toggle("general", !p);
  // A whole 8-GPU server runs one copy of the setup per set of GPUs.
  const whole = !p || p.custom ? ""
    : p.per ? " " + esc(p.per === 1
      ? t("It runs Gonka's {setup} setup on each GPU: {copies} copies at once, earning {copies} times as much.", { setup: `1 × ${p.gpu}`, copies: p.count })
      : t("It runs Gonka's {setup} setup once for every {n} GPUs: {copies} copies at once, earning {copies} times as much.", { setup: `${p.per} × ${p.gpu}`, n: p.per, copies: p.count / p.per }))
    : p.count > 0 && p.count < WHOLE_SERVER && WHOLE_SERVER % p.count === 0
      ? " " + esc(t("A server with {n}× {gpu} runs {copies} copies at once and earns {copies} times as much.", { n: WHOLE_SERVER, gpu: p.gpu, copies: WHOLE_SERVER / p.count })) : "";
  line.innerHTML = p ? `<span>${t("For {setup} running {model}.", {
      setup: `<b dir="ltr">${esc(`${p.count} × ${p.gpu}`)}${p.variant ? " " + esc(p.variant) : ""}</b>`,
      model: `<b>${esc(p.model.split("/").pop())}</b>` })}${whole}</span>
    ${p.custom ? "" : `<button type="button" id="need-earn">${esc(t("What it earns →"))}</button>`}
    <button type="button" id="need-clear">${esc(t("Show the general list"))}</button>`
    : `<span>${esc(t("General needs. Pick a setup above to see the exact ones."))}</span>`;
  if (p) $("#need-clear").onclick = () => pickSetup(null);
  // Straight to the calculator, opened on this setup.
  if (p && $("#need-earn")) $("#need-earn").onclick = () => { EARN_TO_CALC = true; openEarnings(); };
}
/** Pick a setup (or null for the general list); picking the same one again clears it. */
function pickSetup(chip) {
  const d = chip ? chip.dataset : null;
  const same = d && WELCOME.pick && WELCOME.pick.key === d.key;
  WELCOME.pick = !d || same ? null : {
    key: d.key, model: d.model, gpu: d.gpu, kind: d.kind || null, count: Number(d.count),
    variant: d.variant || "", custom: d.custom === "1", machines: Number(d.machines) || 0,
    // A whole server: the GPU count of the Gonka setup it runs copies of.
    per: Number(d.per) || 0
  };
  document.querySelectorAll("#stage .gpu-chip").forEach((c) => {
    const on = !!WELCOME.pick && c.dataset.key === WELCOME.pick.key;
    c.classList.toggle("sel", on);
    c.setAttribute("aria-pressed", on ? "true" : "false");
  });
  renderNeeds();
  if (WELCOME.pick) {
    const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("#needs-card").scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "nearest" });
  }
}
/** A clickable GPU setup. */
function chipHtml({ model, gpu, kind = "", count, variant = "", custom = false, machines = 0, per = 0 }) {
  const key = [model, count, gpu, variant, custom ? "own" : "", per ? "whole" : ""].join("|");
  const sel = WELCOME.pick && WELCOME.pick.key === key;
  return `<button type="button" class="gpu-chip${sel ? " sel" : ""}" dir="ltr" aria-pressed="${sel ? "true" : "false"}"
    data-key="${esc(key)}" data-model="${esc(model)}" data-gpu="${esc(gpu)}" data-kind="${esc(kind)}" data-count="${count}"
    data-variant="${esc(variant)}" data-custom="${custom ? "1" : ""}" data-machines="${machines}" data-per="${per}"><span class="tick" aria-hidden="true">✓</span>${count ? `${count} × ` : ""}${esc(gpu)}${variant ? `<span class="var">${esc(variant)}</span>` : ""}</button>`;
}
/** Start 2–3 hours before the next Proof of Compute: when that is, in words. */
function pocAdviceText() {
  if (!pocState) return "";
  const H = 3600000, remain = Math.max(0, pocState.etaMs - (Date.now() - pocState.at));
  const day = (ms) => new Date(Date.now() + ms).toDateString();
  // This computer's own clock and time zone, like the countdown bar; the zone
  // is named ("EDT", "GMT+3") so nobody wonders whose time it is. The day is
  // named only when it differs from the Proof of Compute's own.
  const at = (ms, zone) => new Date(Date.now() + ms).toLocaleString(undefined, {
    ...(ms === remain || day(ms) !== day(remain) ? { weekday: "short" } : {}),
    hour: "2-digit", minute: "2-digit", ...(zone ? { timeZoneName: "short" } : {}) });
  const when = at(remain, true);
  if (remain > 3 * H) return t("Next one: {when}. Best time to start: {from} – {to}.", { when, from: at(remain - 3 * H), to: at(remain - 2 * H, true) });
  if (remain >= 2 * H) return t("Next one: {when}. Now is a good time to start.", { when });
  return t("Next one: {when}, less than 2 hours away. Starting now, your node will most likely join the one after it, about a day later.", { when });
}
/**
 * "Fetched 05:24 PM · 3 min ago": when what is on screen was read from the
 * network. One wording everywhere, by this computer's clock; it keeps counting
 * while the page stays open (renderFetched).
 */
function fetchedText(at) {
  if (!at) return "";
  const then = new Date(at), ms = Date.now() - at;
  const when = then.toLocaleString(undefined, { ...(then.toDateString() === new Date().toDateString() ? {} : { weekday: "short" }), hour: "2-digit", minute: "2-digit" });
  return ms < 60000 ? t("Fetched {when} · just now", { when }) : t("Fetched {when} · {ago} ago", { when, ago: monSpan(ms / 1000) });
}
function fetchedHtml(at) { return `<span class="fetched" data-at="${Number(at) || 0}">${esc(fetchedText(at))}</span>`; }
function renderFetched() {
  document.querySelectorAll(".fetched").forEach((el) => {
    const text = fetchedText(Number(el.dataset.at));
    if (el.textContent !== text) el.textContent = text;
  });
}

/** How long an epoch lasts, in whole hours, read from the chain (15,391 blocks in November 2026). */
function epochHours() {
  const h = pocState ? pocState.totalBlocks * pocState.secPerBlock / 3600 : 0;
  return h > 0 ? Math.round(h) : 23;
}
/** The Proof of Compute after the next one: epochs are not 24 hours, so its time on the clock differs. */
function pocAfterNextText() {
  if (!pocState || !pocState.totalBlocks) return "";
  const remain = Math.max(0, pocState.etaMs - (Date.now() - pocState.at));
  const when = new Date(Date.now() + remain + pocState.totalBlocks * pocState.secPerBlock * 1000).toLocaleString(undefined,
    { weekday: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  return t("The one after: {when}.", { when });
}
/**
 * On the steps where time can run out: what the node has to be ready for. A
 * node ready at the Proof of Compute is in that epoch; one that is not waits
 * for the next. Nothing to say once it is in the epoch.
 */
function pocNoteText() {
  if (!pocState || S.verifyEarning) return "";
  const remain = pocState.etaMs - (Date.now() - pocState.at);
  if (remain <= 0) return "";
  const when = new Date(Date.now() + remain).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  return t("Next Proof of Compute: {when}, in {span}. Your node must be ready by then to join that epoch. If it isn't, it joins the next one, about {hours} hours later.", { when, span: monSpan(remain / 1000), hours: epochHours() });
}
function pocNoteHtml() {
  const text = pocNoteText();
  return `<div class="info-banner poc-note" id="poc-note" ${text ? "" : "hidden"}>${esc(text)}</div>`;
}
function renderPocAdvice() {
  const el = $("#poc-when");
  if (el) {
    const text = `${pocAdviceText()} ${pocAfterNextText()}`.trim();
    if (el.textContent !== text) el.textContent = text;
  }
  const note = $("#poc-note");
  if (note) {
    const text = pocNoteText();
    if (note.textContent !== text) note.textContent = text;
    note.hidden = !text;
  }
}

/* Most providers ask for an SSH key while the server is being rented, which is
   before the Connect step that can make one. So the first step offers it too:
   the key made here is the one Connect then uses ("create one for me"). */
function sshEarlyHtml() {
  const g = S.ssh.generated;
  return `<div class="ssh-early">
    <div><b>${esc(t("No SSH key yet?"))}</b> ${esc(t("Most providers ask for one when you rent the server. GNOT can make it for you right now."))}</div>
    ${g ? `
      <p class="small" style="margin-top:10px">${esc(t("Your public SSH key — safe to share:"))}</p>
      <pre class="preview mono" style="user-select:text; white-space:pre-wrap; word-break:break-all">${esc(g.publicKey)}</pre>
      <div class="btn-row" style="margin-top:8px"><button id="b-early-copy">${esc(t("Copy public key"))}</button></div>
      <p class="small">${esc(t("Paste it into your provider's SSH key box when you rent. The private half stays on this computer, and GNOT uses it by itself when you connect."))}</p>`
    : `<div class="btn-row" style="margin-top:8px"><button id="b-early-key">${esc(t("Create an SSH key"))}</button></div>`}
  </div>`;
}
function wireSshEarly() {
  const box = $("#ssh-early");
  if (!box) return;
  // Made here, or found and nobody chose a key file of their own: Connect will use it.
  const use = (key, found) => {
    S.ssh.generated = key;
    if (!found || !S.ssh.privateKeyPath || S.ssh.privateKeyPath === key.privatePath) {
      S.ssh.privateKeyPath = key.privatePath;
      S.ssh.passphrase = "";
      S.ssh.auth = "create";
    }
    box.innerHTML = sshEarlyHtml();
    wireSshEarly();
  };
  // A key GNOT made before on this computer is shown straight away: it is
  // probably the one already pasted at the provider.
  if (!S.ssh.generated && !S.ssh.earlyPeeked) {
    S.ssh.earlyPeeked = true;
    api("sshKeyInfo").then((info) => { if (info && info.publicKey && !S.ssh.generated && $("#ssh-early")) use(info, true); }).catch(() => {});
  }
  const make = $("#b-early-key");
  if (make) make.onclick = async () => {
    try { setBusy(true, "Creating SSH key…"); use(await api("sshKeygen")); }
    catch (e) { alert(e.message); }
    finally { setBusy(false); }
  };
  const copy = $("#b-early-copy");
  if (copy) copy.onclick = async () => {
    const pub = S.ssh.generated.publicKey;
    try { await navigator.clipboard.writeText(pub); }
    catch (_) {
      const ta = document.createElement("textarea");
      ta.value = pub; document.body.appendChild(ta);
      ta.select(); document.execCommand("copy"); ta.remove();
    }
    copy.textContent = "✓";
    setTimeout(() => { copy.textContent = t("Copy public key"); }, 2000);
  };
}

RENDER.welcome = () => {
  const req = S.K.requirements;
  const nn = req.networkNode;
  const link = (url, label) => `<a href="#" data-url="${esc(url)}">${esc(label)}</a>`;
  stage(`
    ${header("Step 1", "Become a Gonka host",
      "Step by step from a rented GPU server to an earning node. The wizard checks the server, fixes what's missing and starts everything for you.")}
    ${chainNotice()}
    <div class="card" id="right-now-card">
      <h3>${esc(t("Choose a model and hardware"))}</h3>
      ${loadingHtml(t("Checking the live network and repository…"))}
    </div>
    <div class="card" id="needs-card">
      <h3>${esc(t("What your server needs"))}</h3>
      <p class="need-for general" id="need-for"></p>
      <div class="need-grid" id="need-grid">${needsTiles()}</div>
      <p class="need-note">${esc(t("Check this list before paying for anything — once you connect, the health check verifies every item automatically."))}</p>
      <details class="more"><summary>${esc(t("More about these"))}</summary><div class="more-body">
        <p>${esc(t("Providers sell the same GPUs as spot, interruptible or preemptible servers for less, but they can take such a server back at any moment. A node that stops partway through an epoch is paid nothing for that epoch, so the hours already paid for are lost. Rent a dedicated server (also called on-demand)."))}</p>
        <p>${esc(t("Ubuntu is the most common choice; Debian, Rocky and AlmaLinux work too. Windows and macOS cannot run a node. The wizard installs any missing software."))}</p>
        <p>${esc(t("Ports are opened in your rental provider's dashboard (look for firewall, security group or port mapping), not on the server. Many providers leave them open already, and the Verify step at the end tests them from outside."))}</p>
      </div></details>
      <div id="ssh-early">${sshEarlyHtml()}</div>
    </div>
    <div class="card" id="poc-card">
      <h3>${esc(t("When a node can join"))}</h3>
      <ul class="plain">
        <li>${esc(t("A node can only join when a new epoch starts. Each epoch opens with a Proof of Compute, a test of a few minutes that proves what its GPUs can do."))}</li>
        <li>${esc(t("If it is ready at that moment, it is in that epoch, and it stays in from epoch to epoch as long as it passes each test. If it is not ready, it waits for the next one, about {hours} hours later, while the server keeps costing money.", { hours: epochHours() }))}</li>
        <li>${esc(t("The time moves: epochs last about {hours} hours, so each one starts at a different time on the clock. Go by the countdown at the top of the window, not by yesterday's time.", { hours: epochHours() }))}</li>
        <li>${esc(t("Start 2–3 hours before the next Proof of Compute, so the model download and the setup finish in time."))}
          ${esc(t("Rent your server shortly before you start, so you don't pay for hours of waiting."))}
          <span class="poc-when" id="poc-when">${esc(`${pocAdviceText()} ${pocAfterNextText()}`.trim())}</span></li>
      </ul>
    </div>
    <div class="two-col">
      <div class="card">
        <h3>${esc(t("What you'll need"))}</h3>
        <ul class="plain">
          <li>${t("A pen and paper for your wallet recovery phrase. Seriously — paper.")}</li>
        </ul>
      </div>
      <div class="card">
        <h3>${esc(t("What this app never does"))}</h3>
        <ul class="plain">
          <li>${t("Your wallet's master key is created on <b>this computer</b> and never leaves it — not even to your own server.")}</li>
          <li>${t("Your recovery phrase is shown once and never saved by this app.")}</li>
          <li>${t("Nothing gets installed on your server without showing you the exact commands first.")}</li>
        </ul>
        <details class="more"><summary>${esc(t("What it does share"))}</summary><div class="more-body">
          <p>${t("One thing it does add: the transactions your wallet signs here carry a public note, <b>Set up with GNOT</b>, so anyone can count the nodes this app has helped bring into the network. The note says nothing about you.")} ${t("The note ends with the app's version number.")}</p>
          <p>${esc(t("And when the app opens, it tells our website so — a random number for this computer, nothing else — so we can count exactly how many computers use it, instead of guessing from downloads."))}</p>
          <p>${esc(t("The same short note goes, at most once a day, when you open the Checkup & Optimizer. It never says which node you looked at or what the Checkup & Optimizer showed."))}</p>
        </div></details>
        <div class="check-links">${esc(t("Check it yourself:"))}
          ${link(S.K.docs.sourceCode, t("Source code"))} ·
          ${link(`${S.K.docs.sourceCode}#verifying-what-the-app-does`, t("How each download is verified"))} ·
          ${link(`${S.K.docs.website}/nodes-added`, t("Every node set up with GNOT"))}</div>
      </div>
    </div>
    <div class="btn-row">
      <button class="primary" id="b-start">Start setup</button>
    </div>`);
  // Starting while an earlier setup is on offer is a new one: the offer goes.
  $("#b-start").onclick = () => { if (S.sessionOffered) forgetOffered(); markDone(STEP.welcome); go(1); };
  wireSshEarly();
  $("#stage").querySelectorAll(".check-links a").forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); api("openExternal", { url: a.dataset.url }); };
  });
  renderNeeds();

  // Offer to pick up an interrupted setup. The SSH session and any passphrase
  // can't be restored, so this restores the answers and sends them to Connect.
  const prev = loadSession();
  const resumeTarget = resumePoint(prev);
  if (prev && resumeTarget > 1 && !S.connected) {
    // Nothing is saved until they choose, so the setup on offer stays as it was.
    S.sessionOffered = prev;
    S.furthest = Math.max(S.furthest || 0, resumeTarget);
    const when = new Date(prev.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    const label = (STEPS[resumeTarget] && t(STEPS[resumeTarget].label)) || "";
    // A finished setup has nothing left to do: it opens on its last page,
    // with no connecting and no passphrase.
    const finished = resumeTarget === STEPS.length - 1;
    // The question comes first and on its own: the rest of this first page
    // stays out of sight until it is answered, so "continue where you left
    // off?" is not a card to be found above a page that starts a new setup.
    const bar = document.createElement("div");
    bar.className = "card resume-bar resume-first";
    bar.innerHTML = finished ? `
      <h3>${esc(t("Your last setup is finished"))}</h3>
      <p class="small">${esc(t("You finished it on {when}. The node runs on its own on your server, so nothing here needs doing again.", { when }))}</p>
      <div class="btn-row">
        <button class="primary" id="b-resume">${esc(t("Continue where I left off"))}</button>
        <button id="b-fresh">${esc(t("Set up another node"))}</button>
      </div>` : `
      <h3>${esc(t("Continue your previous setup?"))}</h3>
      <p class="small">${esc(t("You were on \"{step}\" ({when}). Your server keeps running on its own.", { step: label, when }))}</p>
      <p class="small">${esc(t("To pick up there, GNOT asks for two things again, because it never saves them: you connect to your server again, and you unlock your wallet with its passphrase. Everything else is filled in."))}</p>
      <div class="btn-row">
        <button class="primary" id="b-resume">${esc(t("Continue where I left off"))}</button>
        <button id="b-fresh">${esc(t("Start over"))}</button>
      </div>`;
    const rest = [...$("#stage").children];
    rest.forEach((el) => { el.hidden = true; });
    $("#stage").insertBefore(bar, $("#stage").firstChild);
    $("#b-resume").onclick = () => {
      restoreOffered();
      if (finished) { go(STEPS.length - 1); return; }
      // Remember where they actually were; the wizard walks itself back there
      // once the two things that can't be restored — the SSH session and the
      // wallet passphrase — have been re-supplied.
      S.resumeTo = resumeTarget;
      go(2);   // Connect first: everything downstream needs a live session
    };
    $("#b-fresh").onclick = () => { forgetOffered(); bar.remove(); rest.forEach((el) => { el.hidden = false; }); $("#stage").scrollTop = 0; };
  }

  (async () => {
    const card = $("#right-now-card");
    try {
      const [seed, rows, hw] = await Promise.all([
        S.seed ? Promise.resolve(S.seed) : api("seed"),
        api("repoGpuConfigs"),
        // What the network's machines run each model on (network.json); the
        // page works without it, with less to say.
        api("monitorHardwareSetups").catch(() => null)
      ]);
      S.seed = seed;
      WELCOME.hw = hw;
      let models = [];
      try { models = await api("models", { seed }); } catch (_) {}
      // Who is actually earning on each model THIS epoch — the live
      // availability signal (approval alone doesn't mean a model is active).
      let act = {};
      try { act = await api("modelActivity", { seed }); } catch (_) {}
      const hostsOf = (id) => (act[id] ? act[id].hosts : null);
      // The model's part of the network's work, as the network measured it at its
      // Proof of Compute (not what hosts report about themselves).
      const shareOf = (id) => (act[id] && act[id].share != null ? act[id].share : null);
      const shareText = (s) => (s === null ? "—" : s > 0 && s < 0.005 ? "<1%" : `${Math.round(s * 100)}%`);
      const hostsLine = (id) => { const n = hostsOf(id); return n === null ? "" : n === 1 ? t("1 host runs it in this epoch") : t("{n} hosts run it in this epoch", { n }); };
      // Governance approval is not payment. A model can sit approved for weeks
      // while the network pays nobody to serve it (Kimi-K2.6 did), and renting
      // hardware for one of those earns nothing. The epoch's own model list is
      // the truth, so any such model drops out here by itself — no app update,
      // and it comes back the moment the network pays for it again.
      let paying = null;
      try { paying = await api("payingModels", { seed }); } catch (_) {}
      const paysFor = (id) => !paying || paying.includes(id);
      const approvedIds = new Set(models.map((m) => m.id));

      // Merge two sources of ready-made configs: files that exist in the
      // repo (auto-fetched), and reference configs published only in the
      // official docs (bundled in knowledge.js, remote-manifest updatable).
      // A repo file for the same model+GPU class wins over a docs entry.
      const repoKeys = new Set(rows.map((r) => r.model + "|" + r.gpuClass));
      const curated = (S.K.curatedConfigs || [])
        .filter((c) => approvedIds.has(c.model) && !repoKeys.has(c.model + "|" + c.gpuClass))
        .map((c) => ({ model: c.model, gpuClass: c.gpuClass, gpuCount: c.gpuCount, src: "official docs" }));
      // Gonka ships several configs per model+GPU class that differ only by a
      // filename suffix (e.g. "-nvfp4", a 4-bit quantised build). Without
      // showing that suffix the table looks like it has duplicate rows.
      const variantOf = (r) => {
        if (!r.file || !r.gpuClass) return "";
        const m = new RegExp(`${r.gpuClass}-(.+)\\.json$`, "i").exec(r.file);
        return m ? m[1] : "";
      };
      const readyAll = [
        ...rows.filter((r) => approvedIds.has(r.model)).map((r) => ({ ...r, src: "repository" })),
        ...curated
      // Null-safe: a config file whose GPU class the app doesn't recognise yet
      // (Gonka added B300 with the DeepSeek V4 configs) has gpuClass === null.
      // Sorting on it directly threw and took out the whole Welcome page with a
      // misleading "couldn't reach the network" message.
      ].sort((a, b) => String(a.model || "").localeCompare(String(b.model || ""))
                    || String(a.gpuClass || "").localeCompare(String(b.gpuClass || ""))
                    || String(variantOf(a)).localeCompare(String(variantOf(b))));
      // Everything below only ever shows models the network pays for; the rest
      // are named once, at the bottom, so nobody rents hardware for them.
      const unpaid = models.filter((m) => !paysFor(m.id)).map((m) => m.id);
      const ready = readyAll.filter((r) => paysFor(r.model));
      S.readyRows = ready;   // reused by the renting checklist on the server step

      const classes = [...new Set(ready.map((r) => r.gpuClass).filter(Boolean))];
      const readyIds = new Set(ready.map((r) => r.model));
      const notReady = models.filter((m) => !readyIds.has(m.id) && paysFor(m.id));

      // One row per model, its GPU setups as small boxes: what to rent, at a glance.
      // Each box can be clicked to see exactly what that setup needs.
      const byModel = new Map();
      for (const r of ready) { if (!byModel.has(r.model)) byModel.set(r.model, []); byModel.get(r.model).push(r); }
      const chip = (r) => chipHtml({ model: r.model, gpu: r.gpuClass || "—", count: r.gpuCount || 0,
        variant: variantOf(r), machines: r.gpuClass ? machinesOn(r.model, r.gpuClass) : 0 });
      // The same setups on a whole 8-GPU server, one box per GPU kind: it runs
      // the plain setup (a variant only when there is no plain one) with the
      // fewest GPUs that divides the server evenly.
      const wholes = (rs) => {
        const best = new Map();
        for (const r of rs) {
          const n = r.gpuCount || 0;
          if (!r.gpuClass || !n || n >= WHOLE_SERVER || WHOLE_SERVER % n) continue;
          if (rs.some((x) => x.gpuClass === r.gpuClass && x.gpuCount === WHOLE_SERVER)) continue;
          const was = best.get(r.gpuClass);
          const better = !was || (variantOf(was) && !variantOf(r)) || (!variantOf(was) === !variantOf(r) && n < was.gpuCount);
          if (better) best.set(r.gpuClass, r);
        }
        return [...best.values()];
      };
      const wholeChip = (r) => chipHtml({ model: r.model, gpu: r.gpuClass, count: WHOLE_SERVER, variant: variantOf(r),
        machines: machinesOnSize(r.model, r.gpuClass, WHOLE_SERVER), per: r.gpuCount });
      const wholeRow = (rs) => {
        const w = wholes(rs);
        return w.length ? `<div class="chips-label">${esc(t("Whole 8-GPU servers:"))}</div>
          <div class="gpu-chips">${w.map(wholeChip).join("")}</div>` : "";
      };
      // A model with no ready-made setup: what the network's machines run it on
      // (only setups with memory enough for the model — a few machine records
      // list fewer GPUs than they have), or else what it fits on by memory alone.
      const setupsFor = (m) => {
        const need = Number(m.v_ram) || 0;
        const seen = new Map();
        for (const s of (hw && hw.models && hw.models[m.id]) || []) {
          if (s.gpus.length !== 1) continue;
          const g = s.gpus[0], gb = vramOf(g.kind) || 0;
          if (need && g.count * gb < need * 0.9) continue;
          const gpu = gpuShort(g.kind), key = `${g.count}|${gpu}`;
          const was = seen.get(key);
          seen.set(key, { count: g.count, gpu, kind: g.kind, machines: (was ? was.machines : 0) + s.machines });
        }
        if (seen.size) return { real: true, list: [...seen.values()].sort((a, b) => b.machines - a.machines).slice(0, 8) };
        if (!need) return null;
        const est = classIds().map((c) => {
          const per = vramOf(c);
          const n = per ? [1, 2, 4, 8].find((k) => k * per >= need) : null;
          return n ? { count: n, gpu: c, kind: "", machines: 0 } : null;
        }).filter(Boolean);
        return est.length ? { real: false, list: est } : null;
      };
      const split = (id) => { const i = String(id).indexOf("/"); return i > 0 ? [id.slice(i + 1), id.slice(0, i)] : [id, ""]; };
      // The share, big; under it, small, how many hosts do that work this epoch.
      const hostsBox = (id) => {
        const n = hostsOf(id), s = shareOf(id);
        return `<div class="model-hosts${n === 0 ? " none" : ""}" title="${esc(hostsLine(id))}"><b>${esc(n === 0 ? "0%" : shareText(s))}</b><span>${esc(t("of the network"))}</span>${n !== null ? `<small>${esc(n === 1 ? t("1 host") : t("{n} hosts", { n }))}</small>` : ""}</div>`;
      };
      // A model the network pays for and hosts run, with no ready-made setup in
      // the files GNOT installs from (2026-11: GLM-5.3-Flash, whose setup Gonka
      // publishes on a branch of its own). Shown in the list like the others:
      // its share and hosts, and the GPUs hosts run it on.
      const otherRow = (m) => {
        const [name, org] = split(m.id);
        const su = setupsFor(m);
        return `
          <div class="model-row other">
            <div class="model-id">
              <div class="model-name">${esc(name)}</div>
              ${org ? `<div class="model-org">${esc(org)}</div>` : ""}
              ${su ? `<div class="chips-label">${esc(t(su.real ? "Hosts run it on now:" : "Fits, by memory alone:"))}</div>
                <div class="gpu-chips">${su.list.map((x) => chipHtml({ model: m.id, gpu: x.gpu, kind: x.kind, count: x.count, custom: true, machines: x.machines })).join("")}</div>` : ""}
              <div class="small model-note">${esc(t("No ready-made setup for it in GNOT yet. If you know vLLM, you can paste your own configuration at the Model & GPUs step."))}</div>
            </div>
            ${hostsBox(m.id)}
          </div>`;
      };
      const ids = (list) => list.map((id) => `<code>${esc(id)}</code>`).join(", ");
      const inactive = Object.keys(act).length ? models.filter((m) => paysFor(m.id) && !hostsOf(m.id)) : [];
      card.innerHTML = `
        <div class="fetched-head"><h3>${esc(t(ready.length ? "Choose a model and hardware" : "What's supported right now"))}</h3>${fetchedHtml(Date.now())}</div>
        ${ready.length ? `<p class="pick-lead">${esc(t("Pick one of the setups available now to see exactly what your server needs for it."))}</p>` : ""}
        <div id="arch-warn"></div>
        ${ready.length ? `<div class="model-list">${[...byModel].map(([id, rs]) => {
          const [name, org] = split(id);
          return `
          <div class="model-row">
            <div class="model-id">
              <div class="model-name">${esc(name)}</div>
              ${org ? `<div class="model-org">${esc(org)}</div>` : ""}
              <div class="gpu-chips">${rs.map(chip).join("")}</div>
              ${wholeRow(rs)}
            </div>
            ${hostsBox(id)}
          </div>`;
        }).join("")}${notReady.map(otherRow).join("")}</div>` :
          `<p class="small">Nothing is ready to deploy automatically right now — check back before renting.</p>
           ${notReady.length ? `<div class="model-list">${notReady.map(otherRow).join("")}</div>` : ""}`}
        ${inactive.length ? `<div class="warn-banner">⚠ ${ids(inactive.map((m) => m.id))} — ${t("no hosts are earning on this model this epoch — ask in the community before renting hardware for it")}</div>` : ""}
        <details class="more"><summary>${esc(t("What does this mean?"))}</summary><div class="more-body">
          <p>${esc(t("Each line is a model the network pays hosts to run. The boxes are the GPU setups Gonka has a ready-made configuration for, for example 2 × H200. A server with more of the same GPU runs the setup once for every set, which is why whole 8-GPU servers are listed too."))}</p>
          <p>${esc(t("A word after the GPU, such as nvfp4, marks a variant of the same setup. nvfp4, for example, is a 4-bit build."))}</p>
          <p>${esc(t("Of the network: how much of the network's work runs on that model, and under it, how many hosts do that work in this epoch. The network measures both itself at every Proof of Compute, so they are not what hosts say about themselves."))}</p>
          <p>${esc(t("The list comes live from the network and Gonka's repository, so it changes by itself when Gonka adds a model or a GPU."))}</p>
        </div></details>
        ${unpaid.length ? `
        <details class="more"><summary>${esc(t("Why aren't other models here?"))}</summary><div class="more-body">
          ${unpaid.length ? `<p>${ids(unpaid)}</p>
            <p>${esc(t("Approved, but the network pays nobody to run them this epoch, so a server rented for them would earn nothing. They come back by themselves when the network pays for them again."))}</p>` : ""}
        </div></details>` : ""}`;
      // Before a pick, how many GPUs the setups on offer take, smallest to largest.
      const counts = ready.map((r) => r.gpuCount).filter((n) => n > 0);
      const lo = counts.length ? Math.min(...counts) : 0, hi = counts.length ? Math.max(...counts) : 0;
      WELCOME.example = !lo ? "—" : lo === hi ? String(lo) : `${lo}–${hi}`;
      card.onclick = (e) => { const c = e.target.closest(".gpu-chip"); if (c) pickSetup(c); };
      renderNeeds();

      // Can a normal (x86/amd64) server even run the current release? Gonka has
      // shipped releases built only for arm64, which makes joining impossible
      // on ordinary rented hardware. Say so HERE — before anyone pays.
      (async () => {
        try {
          const st = await api("releaseArch", { arch: "amd64" });
          const slot = $("#arch-warn");
          if (!slot || !st || !st.bad || !st.bad.length) return;
          slot.innerHTML = `<div class="warn-banner">⚠ ${t("<b>Don't rent hardware yet.</b> Gonka's current release doesn't include builds for normal x86/amd64 servers ({list}), so a node can't run on one right now. This is an upstream packaging issue on Gonka's side — not something this wizard can work around. Ask in the Gonka Discord when amd64 builds will be published, and check back here: this warning disappears on its own once they are.",
            { list: st.bad.map((b) => `<code>${esc(b.image.split("/").pop())}</code>`).join(", ") })}</div>`;
        } catch (_) { /* offline — no warning rather than a false alarm */ }
      })();
    } catch (e) {
      card.innerHTML = `
        <h3>What's supported right now</h3>
        <p class="small">Couldn't reach the network or GitHub from here (${esc(e.message)}). You'll see this again once
          you're connected — for now, the baseline is ${req.networkNode.cpuCores}+ CPU cores, ${req.networkNode.ramGB}+ GB RAM,
          ${req.networkNode.diskGB}+ GB disk, CUDA ${req.cudaMain.replace(/\.0$/, "")} (or ${req.cudaMin}), on a supported NVIDIA GPU (A100/H100/H200/B200).</p>`;
      WELCOME.example = "A100 · H100 · H200 · B200";
      renderNeeds();
    }
  })();
};

/* --- 1 Mode --------------------------------------------------------- */
RENDER.mode = () => {
  stage(`
    ${header("Step 2", "Where is your server?", `
      The node runs on a Linux machine with a GPU. Tell the wizard where that machine is.`)}
    <div class="choice-grid">
      <div class="choice ${S.mode === "ssh" ? "selected" : ""}" id="c-ssh">
        <div class="c-title">A rented / remote server</div>
        <div class="c-desc">You rented a GPU machine (Spheron, a datacenter, a cloud VM…). The wizard connects to it over SSH and does everything for you.</div>
      </div>
      <div class="choice ${S.mode === "local" ? "selected" : ""}" id="c-local">
        <div class="c-title">This computer</div>
        <div class="c-desc">The GPU machine is the computer you're using right now (Linux, or Windows with WSL2).</div>
      </div>
    </div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button class="primary" id="b-next" ${S.mode ? "" : "disabled"}>Continue</button>
    </div>`);
  const sel = (m) => { S.mode = m; RENDER.mode(); };
  $("#c-ssh").onclick = () => sel("ssh");
  $("#c-local").onclick = () => sel("local");
  $("#b-back").onclick = () => go(0);
  $("#b-next").onclick = () => { markDone(STEP.mode); go(2); };
};

/* --- 2 Connect ------------------------------------------------------ */
RENDER.connect = () => {
  if (S.mode === "local") {
    stage(`
      ${header("Step 3", "Use this computer as the server", `
        The wizard will run its checks and commands directly on this machine.
        ${S.platform === "win32" ? "You're on Windows, so everything runs inside WSL2 (Ubuntu)." : ""}`)}
      ${resumeGuide(1)}
      <div class="btn-row">
        <button id="b-back">Back</button>
        <button class="primary" id="b-conn">Check this machine</button>
      </div>`);
    $("#b-back").onclick = () => go(1);
    $("#b-conn").onclick = async () => {
      try {
        setBusy(true, "Checking local machine…");
        const r = await api("connect", { mode: "local" });
        adoptOffered("local");
        S.connected = true;
        S.serverSeeds = null;   // a new server: ask it again which public nodes answer it
        toast("Connected: " + r.info);
        refreshTermPrompt();   // the command line can work from here on
        markDone(STEP.connect);
        if (!onStep("connect")) return;   // another page is showing by now: it stays
        // Same resume shortcut as the SSH path: skip ahead via the wallet stop.
        if (S.resumeTo && S.resumeTo > 3) { go(4); return; }
        go(3);
      } catch (e) { markError(STEP.connect); alert(e.message); }
      finally { setBusy(false); }
    };
    return;
  }

  const s = S.ssh;
  stage(`
    ${header("Step 3", "Connect to your server", `
      Enter the SSH details your provider gave you when the server started. The connection stays inside this app.`)}
    ${resumeGuide(1)}
    <div class="card">
      <label class="field" style="max-width:640px"><span class="lbl">${esc(t("Or paste the SSH command your provider shows — the fields below fill in automatically"))}</span>
        <input type="text" id="f-sshcmd" class="mono" placeholder="ssh -i key root@203.0.113.10"></label>
      <hr class="sep">
      <div class="field-row">
        <label class="field"><span class="lbl">Server address (IP or hostname)</span>
          <input type="text" id="f-host" class="mono" value="${esc(s.host)}" placeholder="e.g. 203.0.113.42"></label>
        <label class="field"><span class="lbl">SSH port</span>
          <input type="number" id="f-port" class="mono" value="${esc(s.port)}"></label>
        <label class="field"><span class="lbl">Username</span>
          <input type="text" id="f-user" class="mono" value="${esc(s.username)}"></label>
      </div>
      <div class="field"><span class="lbl">How do you log in?</span>
        <div class="seg" role="radiogroup">
          ${[["create", "Create an SSH key for me"], ["key", "SSH key file"], ["password", "Password"]].map(([v, l]) =>
            `<button type="button" role="radio" aria-checked="${s.auth === v}" class="${s.auth === v ? "on" : ""}" data-auth="${v}">${esc(t(l))}</button>`).join("")}
        </div></div>
      <div id="auth-key" style="display:${s.auth === "key" ? "block" : "none"}">
        <label class="field"><span class="lbl">${esc(t("Private key file, or paste the key itself"))}</span>
          <input type="text" id="f-keypath" class="mono" value="${esc(s.privateKeyPath)}" placeholder="e.g. ~/.ssh/id_ed25519">
        </label>
        <button id="b-pick">Choose file…</button>
        <label class="field" style="margin-top:12px"><span class="lbl">Key passphrase (leave empty if none)</span>
          <input type="password" id="f-keypass" value="${esc(s.passphrase)}"></label>
      </div>
      <div id="auth-pass" style="display:${s.auth === "password" ? "block" : "none"}">
        <label class="field"><span class="lbl">Password</span>
          <input type="password" id="f-pass" value="${esc(s.password)}"></label>
      </div>
      <div id="auth-create" style="display:${s.auth === "create" ? "block" : "none"}">
        ${s.generated ? `
          <p class="small">${esc(t("Using the SSH key already created on this computer."))}</p>` : ""}
        ${s.generated ? `
          <p class="small">${esc(t("Your public SSH key — safe to share:"))}</p>
          <pre class="preview mono" style="user-select:text; white-space:pre-wrap; word-break:break-all">${esc(s.generated.publicKey)}</pre>
          <div class="btn-row" style="margin-top:8px"><button id="b-copypub">${esc(t("Copy public key"))}</button></div>
          <p class="small">${t('Paste this into your provider\'s "SSH Public Key" box when ordering the server. The private half stays on this computer, and the wizard uses it automatically when you connect.')}</p>
        ` : `
          <button id="b-genkey" class="primary">${esc(t("Create SSH key"))}</button>
        `}
      </div>
    </div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button class="primary" id="b-conn">Connect</button>
    </div>`);
  $("#b-back").onclick = () => go(1);

  // If a key was already generated on this computer, show it straight away —
  // making someone press "Create SSH key" again to reveal a key they already
  // have (and already pasted at their provider) is pointless friction.
  if (s.auth === "create" && !s.generated && !s.sshPeeked) {
    s.sshPeeked = true;
    (async () => {
      try {
        const info = await api("sshKeyInfo");
        if (info && info.publicKey) {
          s.generated = info;
          s.privateKeyPath = info.privatePath;
          if (S.step === 2) RENDER.connect();
        }
      } catch (_) {}
    })();
  }

  // Providers hand out a full "ssh user@host" command — parse it so nobody
  // has to know that the word before @ is the username.
  $("#f-sshcmd").oninput = (e) => {
    const v = e.target.value;
    const uh = v.match(/([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+)/);
    const pp = v.match(/-p\s*(\d+)/);
    if (uh) {
      s.username = uh[1]; s.host = uh[2];
      $("#f-user").value = s.username;
      $("#f-host").value = s.host;
    }
    if (pp) { s.port = parseInt(pp[1], 10); $("#f-port").value = s.port; }
    // "ssh -i ~/.ssh/key root@…": the key file it names is the way in, but
    // only when it is a real file on this computer. Providers print a
    // placeholder there for a key they never saw (Spheron: "ssh -i
    // <private-key-path> ubuntu@…"), and taking that switched the login to a
    // key file that does not exist. It never replaces the key made in GNOT
    // either: that is the one that was pasted at the provider.
    const ki = v.match(/(?:^|\s)-i\s*("[^"]+"|'[^']+'|\S+)/);
    const named = ki ? ki[1].replace(/^["']|["']$/g, "") : "";
    const keepMade = s.auth === "create" && !!s.generated;
    if (named && !keepMade && !/[<>{}\[\]$*|]/.test(named)) {
      api("fileExists", { path: named }).then((real) => {
        const box = $("#f-sshcmd");
        if (!real || !box || box.value !== v || !$("#f-keypath")) return;   // not a file, or the page moved on
        s.privateKeyPath = named;
        $("#f-keypath").value = named;
        if (s.auth !== "key") {
          s.auth = "key";
          document.querySelectorAll("[data-auth]").forEach((b) => { const on = b.dataset.auth === "key"; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
          ["key", "pass", "create"].forEach((k) => { $("#auth-" + k).style.display = k === "key" ? "block" : "none"; });
        }
      }).catch(() => { /* the way of logging in stays as chosen */ });
    }
  };
  // Switching how to log in redraws the form; keep what was already typed.
  document.querySelectorAll("[data-auth]").forEach((b) => {
    b.onclick = () => {
      s.host = $("#f-host").value.trim(); s.username = $("#f-user").value.trim();
      s.port = parseInt($("#f-port").value, 10) || s.port;
      if ($("#f-keypath")) s.privateKeyPath = $("#f-keypath").value.trim();
      s.auth = b.dataset.auth; RENDER.connect();
    };
  });
  $("#b-pick") && ($("#b-pick").onclick = async () => {
    const p = await api("pickFile");
    if (p) { s.privateKeyPath = p; $("#f-keypath").value = p; }
  });
  $("#b-genkey") && ($("#b-genkey").onclick = async () => {
    try {
      setBusy(true, "Creating SSH key…");
      const r = await api("sshKeygen");
      s.generated = r;
      s.privateKeyPath = r.privatePath;
      s.passphrase = "";
      RENDER.connect();
    } catch (e) { alert(e.message); }
    finally { setBusy(false); }
  });
  $("#b-copypub") && ($("#b-copypub").onclick = async () => {
    const b = $("#b-copypub");
    try { await navigator.clipboard.writeText(s.generated.publicKey); }
    catch (_) {
      const ta = document.createElement("textarea");
      ta.value = s.generated.publicKey; document.body.appendChild(ta);
      ta.select(); document.execCommand("copy"); ta.remove();
    }
    b.textContent = "✓";
    setTimeout(() => { b.textContent = t("Copy public key"); }, 2000);
  });
  $("#b-conn").onclick = async () => {
    s.host = $("#f-host").value.trim();
    s.port = parseInt($("#f-port").value, 10) || 22;
    s.username = $("#f-user").value.trim();
    if (!s.host || !s.username) return alert("Address and username are required.");
    // Whatever was given is used, whichever choice is showing: the key created
    // on this computer, a key file (or the key itself, pasted), a password, or
    // several, tried in turn. Someone with a key file who sits on "Password" still gets in.
    let keyPath = $("#f-keypath").value.trim();
    if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(keyPath)) {
      // The key itself, pasted: kept as a file on this computer only, like a created one.
      try { keyPath = (await api("sshKeySave", { text: keyPath })).privatePath; $("#f-keypath").value = keyPath; }
      catch (e) { return alert(e.message); }
    }
    // A placeholder left in the box ("<private-key-path>") is not a key file.
    if (/[<>]/.test(keyPath)) { keyPath = ""; $("#f-keypath").value = ""; }
    const made = s.generated ? s.generated.privatePath : "";
    const key = (s.auth === "create" ? made : keyPath) || keyPath || made;
    s.privateKeyPath = key;
    s.passphrase = key && key === keyPath ? $("#f-keypass").value : "";
    s.password = $("#f-pass").value;
    if (!s.privateKeyPath && !s.password) return alert(s.auth === "create" ? t("Create the SSH key first.") : t("Enter a password, or an SSH key file."));
    try {
      setBusy(true, "Connecting over SSH…");
      const r = await api("connect", { mode: "ssh", ssh: {
        host: s.host, port: s.port, username: s.username,
        password: s.password || undefined,
        privateKeyPath: s.privateKeyPath || undefined,
        passphrase: s.passphrase || undefined
      }});
      adoptOffered("ssh", s.host);
      S.connected = true;
      S.serverSeeds = null;   // a new server: ask it again which public nodes answer it
      toast("Connected: " + r.info);
      refreshTermPrompt();   // the command line can work from here on
      markDone(STEP.connect);
      if (!onStep("connect")) return;   // another page is showing by now: it stays
      // Resuming: the wallet passphrase is never saved, so if the saved step is
      // past the wallet, stop there first — otherwise the config would be
      // written with an empty keyring password.
      if (S.resumeTo && S.resumeTo > 3) { go(4); return; }
      go(3);
    } catch (e) { markError(STEP.connect); stepProblem("connect", null, { at: t("Connect"), message: t("Connection failed:") + " " + e.message, retry: () => $("#b-conn") && $("#b-conn").click() }); }
    finally { setBusy(false); }
  };
};

/* --- 3 Scan --------------------------------------------------------- */
RENDER.scan = () => {
  stage(`
    ${header("Step 4", "Server health check", `
      The wizard inspects your server against Gonka's requirements. Anything with a
      <b>Fix</b> button can be repaired with one click — you'll see the exact commands first.`)}
    <div class="card" id="scan-card"><span class="small">Press "Run health check" to begin.</span></div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button id="b-scan" class="primary">Run health check</button>
      <span class="spacer"></span>
      <button id="b-next" ${S.scan && S.scan.ok ? "" : "disabled"}>Continue</button>
    </div>`);
  $("#b-back").onclick = () => go(2);
  $("#b-next").onclick = () => { markDone(STEP.scan); go(4); };
  $("#b-scan").onclick = runScan;
  if (S.scan) paintScan();

  async function runScan() {
    // A scan started here can finish after the user has already moved on
    // (e.g. the re-scan that follows a Fix). Every DOM write below is guarded
    // so late results never throw into a dead screen.
    try {
      setBusy(true, "Scanning server…");
      const card0 = $("#scan-card");
      if (card0) card0.innerHTML = loadingHtml(t("Scanning the server…"), t("This takes about 20 seconds."));
      S.scan = await api("scan");
      if (S.scan.facts.publicIp && !S.net.host) S.net.host = S.scan.facts.publicIp;
      if (!$("#scan-card")) return;          // user navigated away — result is stored in S.scan
      paintScan();
      const nextBtn = $("#b-next");
      if (nextBtn) nextBtn.disabled = !S.scan.ok;
      if (S.scan.ok) markDone(STEP.scan);
    } catch (e) {
      markError(STEP.scan);
      const card = $("#scan-card");
      if (card) card.innerHTML = `<span class="pill err">Scan failed</span> ${esc(e.message)}`;
    }
    finally { setBusy(false); }
  }

  function paintScan() {
    const icons = { pass: "●", warn: "▲", fail: "✕" };
    if (!$("#scan-card")) return;   // screen changed under us — nothing to paint
    const count = (st) => S.scan.items.filter((it) => it.status === st).length;
    // The answer first, in three figures; the list underneath says which is which.
    $("#scan-card").innerHTML = `<div class="scan-sum">${tiles([
        { label: "Passed", value: `<span class="ok-num">${count("pass")}</span>` },
        { label: "Worth a look", value: `<span class="${count("warn") ? "warn-num" : ""}">${count("warn")}</span>` },
        { label: "To fix", value: `<span class="${count("fail") ? "bad-num" : ""}">${count("fail")}</span>` }
      ])}</div>` + S.scan.items.map((it, idx) => `
      <div class="check-item">
        <span class="check-icon ${it.status}">${icons[it.status]}</span>
        <div class="check-body">
          <div class="c-label">${esc(it.label)}</div>
          ${it.detail ? `<div class="c-detail">${esc(it.detail)}</div>` : ""}
        </div>
        ${it.fixable ? `<button data-fix="${esc(it.id)}">Fix</button>` : ""}
      </div>`).join("") +
      (S.scan.ok
        ? `<div class="info-banner">Everything required is in place. Warnings (▲) are worth reading but won't block setup.</div>`
        : `<div class="warn-banner">Fix the red items to continue. After fixing, run the health check again.</div>`);
    document.querySelectorAll("[data-fix]").forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.fix;
        try {
          const plan = await api("fixPlan", { id });
          if (!plan || !plan.cmd) return alert(plan ? plan.description : "No automated fix available.");
          const yes = confirm(`${plan.description}\n\nThe wizard will run this on your server:\n\n${plan.cmd}\n\nProceed?`);
          if (!yes) return;
          setBusy(true, "Fixing: " + id);
          b.disabled = true; b.textContent = "Fixing…";
          await api("fixRun", { id });
          if (id === "cuda") {
            // The driver upgrade reboots the server — the SSH session is gone.
            alert("Driver installed — the server is now rebooting.\n\nWait about 2 minutes, then press Connect again; the wizard will return you to the connect screen. After reconnecting, run the health check once more.");
            S.connected = false;
            S.scan = null;
            go(2);
            return;
          }
          // Group membership (docker) only applies to a NEW login session, so
          // re-scanning over the existing SSH connection would fail forever.
          // Reconnect first — same credentials, fresh session, new groups.
          if (id === "docker-perm" && S.mode === "ssh") {
            setBusy(true, "Reconnecting so the new permission takes effect…");
            try {
              await api("connect", { mode: "ssh", ssh: {
                host: S.ssh.host, port: S.ssh.port, username: S.ssh.username,
                password: S.ssh.password || undefined,
                privateKeyPath: S.ssh.privateKeyPath || undefined,
                passphrase: S.ssh.passphrase || undefined
              }});
              toast("Reconnected with the new docker permission.");
            } catch (e) {
              throw new Error("Added you to the docker group, but reconnecting failed: " + e.message +
                "\n\nGo back to Connect and reconnect manually, then run the health check again.");
            }
          }
          toast("Fixed: " + id + " — re-scanning…");
          await runScan();
        } catch (e) { showFixError(e.message); b.disabled = false; b.textContent = "Fix"; }
        finally { setBusy(false); }
      };
    });
  }

  // A fix failure shown in a native alert can't be copied — render it in the
  // page instead, with the runnable command in its own block and a Copy button.
  function showFixError(msg) {
    const card = $("#scan-card");
    if (!card) { logLine("\n" + msg + "\n", "stderr"); return; }  // navigated away — log it instead
    card.querySelectorAll(".fix-error").forEach((x) => x.remove());
    const m = msg.match(/:\n\n([\s\S]+?)\n\nThen come back/);
    const cmd = m ? m[1].trim() : null;
    const intro = msg.split("\n\n")[0];
    // Non-technical local users may not know how to open a terminal — give a
    // platform-specific hint. In SSH mode "a terminal" means their server shell.
    let termHint = "";
    if (S.mode === "local") {
      termHint = S.platform === "win32"
        ? t("To open one: press Start, type <b>wsl</b>, and hit Enter.")
        : t("To open one: look for <b>Terminal</b> in your applications (on Ubuntu, press Ctrl+Alt+T).");
    } else {
      termHint = t("Run it in the SSH session to your server (the same login your provider gave you).");
    }
    const div = document.createElement("div");
    div.className = "warn-banner fix-error";
    div.innerHTML = cmd ? `
      <div>${esc(intro)}</div>
      <pre class="preview mono" style="margin:10px 0 0">${esc(cmd)}</pre>
      <div class="btn-row" style="margin-top:10px">
        <button class="b-copy-fix">Copy command</button>
        <button class="b-dismiss-fix">Dismiss</button>
      </div>
      <p class="small" style="margin:8px 0 0">${termHint} ${t('Paste the command, run it, then press "Run health check" again.')}</p>` : `
      <div>Fix failed:</div>
      <pre class="preview mono" style="margin:10px 0 0">${esc(msg)}</pre>
      <div class="btn-row" style="margin-top:10px"><button class="b-dismiss-fix">Dismiss</button></div>`;
    card.insertBefore(div, card.firstChild);
    div.scrollIntoView({ block: "nearest" });
    const cb = div.querySelector(".b-copy-fix");
    if (cb) cb.onclick = async () => {
      try { await navigator.clipboard.writeText(cmd); }
      catch (_) {
        const ta = document.createElement("textarea");
        ta.value = cmd; document.body.appendChild(ta);
        ta.select(); document.execCommand("copy"); ta.remove();
      }
      cb.textContent = "Copied ✓";
      setTimeout(() => { cb.textContent = "Copy command"; }, 2500);
    };
    div.querySelector(".b-dismiss-fix").onclick = () => div.remove();
  }
};

/* --- 4 Wallet ------------------------------------------------------- */
RENDER.wallet = () => {
  const w = S.wallet;
  if (w.address && w.confirmed) return walletDone();
  // Picking up a saved setup: the wallet is known, only its passphrase is
  // missing, so ask for exactly that instead of "create or restore".
  if (S.resumeTo && w.address && w.name && !S.walletPickOther) return walletUnlock();

  stage(`
    ${header("Step 5", "Your Gonka wallet (Account Key)", `
      This is the master key of your whole operation. It is created <b>on this computer</b> — never
      on the server — and it's the only thing that can grant permissions, register your node, and
      move your rewards.`)}
    <div class="choice-grid">
      <div class="choice" id="c-new">
        <div class="c-title">Create a new wallet</div>
        <div class="c-desc">Recommended if this is your first Gonka node. You'll get a 24-word recovery phrase to write down.</div>
      </div>
      <div class="choice" id="c-import">
        <div class="c-title">I already have a wallet</div>
        <div class="c-desc">Restore it here from your 24-word recovery phrase, or unlock a key already on this computer.</div>
      </div>
    </div>
    <div id="wallet-form"></div>
    <div class="btn-row"><button id="b-back">Back</button></div>`);
  $("#b-back").onclick = () => go(3);
  $("#c-new").onclick = () => form("new");
  $("#c-import").onclick = () => form("import");

  function form(kind) {
    $("#wallet-form").innerHTML = `
      <div class="card" style="margin-top:16px">
        ${kind === "import" ? `
          <label class="field"><span class="lbl">What do you want to do?</span>
            <select id="f-imode">
              <option value="mnemonic">Restore from my 24-word recovery phrase</option>
              <option value="existing">Unlock a key already saved on this computer</option>
            </select></label>
          <div id="f-mn-wrap">
            <label class="field" style="max-width:640px"><span class="lbl">Recovery phrase (24 words, separated by spaces)</span>
              <textarea id="f-mn" class="mono" rows="3" spellcheck="false"></textarea></label>
          </div>` : ""}
        <label class="field"><span class="lbl">Key name</span>
          <input type="text" id="f-name" class="mono" value="${esc(w.name)}"></label>
        <label class="field"><span class="lbl" id="lbl-pass1"></span>
          <input type="password" id="f-pass1"></label>
        <label class="field" id="row-pass2"><span class="lbl">Repeat passphrase</span>
          <input type="password" id="f-pass2"></label>
        <div class="btn-row" style="margin-top:8px">
          <button class="primary" id="b-go">${kind === "new" ? "Create wallet" : "Continue"}</button>
        </div>
        <div id="keyring-note"></div>
      </div>`;

    // If keys already live here, say so up front — all wallets on one computer
    // share a single keyring passphrase, which is the #1 source of confusion.
    (async () => {
      let names = [];
      try { names = await api("keyNames"); } catch (_) {}
      const note = $("#keyring-note");
      if (!note || !names.length) return;
      note.innerHTML = `
        <hr class="sep">
        <p class="small">${t("This computer already holds {n}: {list}. All wallets here share one keyring passphrase, so use that same passphrase — or reset the keyring to start fresh.",
          { n: names.length === 1 ? t("1 wallet") : t("{c} wallets", { c: names.length }), list: names.map((x) => `<code>${esc(x)}</code>`).join(", ") })}</p>
        <div class="btn-row"><button class="danger" id="b-reset-kr">${esc(t("Reset the keyring"))}</button></div>`;
      $("#b-reset-kr").onclick = async () => {
        if (!confirm(t("Delete every wallet saved on this computer?\n\nThis permanently removes: {list}\n\nYou can only get them back with their 24-word recovery phrases. Your funds stay safe on the blockchain — this only deletes the local copies.", { list: names.join(", ") }))) return;
        try {
          await api("resetKeyring");
          alert(t("Keyring cleared. You can now create a new wallet with a fresh passphrase."));
          RENDER.wallet();
        } catch (e) { alert(e.message); }
      };
    })();

    const imode = $("#f-imode");
    // Unlocking an existing key means TYPING the passphrase you already set —
    // not choosing a new one, and no need to repeat it.
    const unlockMode = () => kind === "import" && imode && imode.value === "existing";
    const syncLabels = () => {
      if (imode) $("#f-mn-wrap").style.display = imode.value === "mnemonic" ? "block" : "none";
      $("#lbl-pass1").textContent = unlockMode()
        ? t("Enter your passphrase (the one you set when this key was created)")
        : t("Choose a passphrase (protects the key on this computer — min 8 characters)");
      $("#row-pass2").style.display = unlockMode() ? "none" : "block";
    };
    if (imode) imode.onchange = syncLabels;
    syncLabels();
    $("#b-go").onclick = async () => {
      const name = $("#f-name").value.trim();
      const p1 = $("#f-pass1").value, p2 = $("#f-pass2").value;
      if (!name) return alert("Give the key a name.");
      if (unlockMode()) {
        if (!p1) return alert("Enter your passphrase.");
      } else {
        if (p1.length < 8) return alert("The passphrase must be at least 8 characters.");
        if (p1 !== p2) return alert("The passphrases don't match.");
      }
      w.name = name; w.passphrase = p1;
      try {
        setBusy(true, "Preparing the Gonka CLI…");
        await api("ensureCli");
        if (kind === "new") {
          const r = await api("keyCreate", { name, passphrase: p1 });
          w.address = r.address; w.pubkey = extractPubkey(r.pubkey); w.isNew = true;
          mnemonicCeremony(r.mnemonic);
        } else if (imode && imode.value === "mnemonic") {
          // Recovery words are pure lowercase letters — strip numbering
          // ("1buyer2volcano…"), commas, and stray punctuation people add.
          const mn = $("#f-mn").value.toLowerCase().replace(/[^a-z]+/g, " ").trim();
          if (mn.split(" ").length < 12) return alert("That doesn't look like a full recovery phrase.");
          const r = await api("keyImport", { name, passphrase: p1, mnemonic: mn });
          w.address = r.address; w.pubkey = extractPubkey(r.pubkey); w.confirmed = true;
          markDone(STEP.wallet); walletDone();
        } else {
          const r = await api("keyShow", { name, passphrase: p1 });
          w.address = r.address; w.pubkey = extractPubkey(r.pubkey); w.confirmed = true;
          markDone(STEP.wallet); walletDone();
        }
      } catch (e) { alert(e.message); }
      finally { setBusy(false); }
    };
  }

  function walletUnlock() {
    stage(`
      ${header("Step 5", "Unlock your wallet", "Your wallet is on this computer, locked with the passphrase you chose for it. Type it to carry on.")}
      ${resumeGuide(2)}
      <div class="card">
        <h3>${esc(t("Your wallet address"))}</h3>
        ${copyLine(w.address, "w-addr")}
        <label class="field" style="margin-top:14px"><span class="lbl">${esc(t("Enter your passphrase (the one you set when this key was created)"))}</span>
          <input type="password" id="f-unlock" autocomplete="current-password"></label>
        <div class="btn-row"><button class="primary" id="b-unlock">${esc(t("Unlock and continue"))}</button></div>
        <p class="small"><a href="#" id="b-other-wallet">${esc(t("Use a different wallet"))}</a></p>
      </div>
      <div class="btn-row"><button id="b-back">Back</button></div>`);
    wireCopy();
    $("#b-back").onclick = () => go(3);
    $("#b-other-wallet").onclick = (e) => { e.preventDefault(); S.walletPickOther = true; RENDER.wallet(); };
    const unlock = async () => {
      const p = $("#f-unlock").value;
      if (!p) return alert(t("Enter your passphrase."));
      try {
        setBusy(true, t("Unlocking your wallet…"));
        await api("ensureCli");
        const r = await api("keyShow", { name: w.name, passphrase: p });
        if (r.address !== w.address) return alert(t("That opens a different wallet ({addr}). Check the passphrase, or use a different wallet.", { addr: r.address }));
        w.passphrase = p; w.pubkey = extractPubkey(r.pubkey); w.confirmed = true;
        markDone(STEP.wallet);
        toast(t("Wallet unlocked"));
        // Both things are back: go straight to where the setup was left.
        const target = S.resumeTo && S.resumeTo > 5 ? S.resumeTo : 5;
        S.resumeTo = null; S.walletPickOther = false;
        goResumed(target);
      } catch (e) { alert(e.message); }
      finally { setBusy(false); }
    };
    $("#b-unlock").onclick = unlock;
    $("#f-unlock").onkeydown = (e) => { if (e.key === "Enter") unlock(); };
    $("#f-unlock").focus();
  }

  function extractPubkey(pk) {
    // CLI returns a JSON string like {"@type":"...","key":"Au+a..."} — Gonka wants the key value.
    try { const j = typeof pk === "string" ? JSON.parse(pk) : pk; return j.key || pk; } catch (_) { return pk; }
  }

  function mnemonicCeremony(mnemonic) {
    const words = mnemonic.trim().split(/\s+/);
    const idxA = Math.floor(Math.random() * words.length);
    let idxB = Math.floor(Math.random() * words.length);
    if (idxB === idxA) idxB = (idxB + 7) % words.length;
    stage(`
      ${header("Step 5", "Write down your recovery phrase", `
        These ${words.length} words are the <b>only</b> way to recover your wallet — and your rewards —
        if this computer dies or you forget the passphrase. This app does not save them anywhere.`)}
      <div class="mnemonic-box">${words.map((w2, i) =>
        `<span class="word"><span class="idx">${i + 1}</span>${esc(w2)}</span>`).join("")}</div>
      <div class="warn-banner">
        Write them on paper, in order. Don't screenshot, don't email them to yourself, don't put them
        in a notes app. Anyone with these words controls your money.
      </div>
      <div class="card">
        <h3>Prove you wrote them down</h3>
        <label class="field"><span class="lbl">Word #${idxA + 1}</span><input type="text" id="q-a" class="mono" autocomplete="off"></label>
        <label class="field"><span class="lbl">Word #${idxB + 1}</span><input type="text" id="q-b" class="mono" autocomplete="off"></label>
        <div class="btn-row"><button class="primary" id="b-verify">I wrote them down — verify</button></div>
      </div>`);
    $("#b-verify").onclick = () => {
      const a = $("#q-a").value.trim().toLowerCase();
      const b = $("#q-b").value.trim().toLowerCase();
      if (a !== words[idxA] || b !== words[idxB]) return alert("One of the words doesn't match. Check your paper copy and try again.");
      S.wallet.confirmed = true;
      markDone(STEP.wallet); walletDone();
    };
  }

  /* One wallet is one node: the network keeps one address per wallet. A wallet
     that already runs a node on another server would move that node here, and
     the old server would drop out. Said here, before anything is changed, with
     the way to a second node: a new wallet. A server known by name instead of
     its number can look different, so the words leave room for that. */
  async function otherNodeWarning(stopWatching) {
    let rec = null;
    try { const p = await api("participant", { seed: S.seed || S.K.seedNodes[0], address: w.address }); rec = p && (p.participant || p); } catch (_) { return; }
    const url = rec && (rec.inferenceUrl || rec.inference_url || "");
    let host = "";
    try { host = new URL(url).hostname; } catch (_) { return; }
    const here = [S.ssh && S.ssh.host, S.scan && S.scan.facts && S.scan.facts.publicIp, S.net && S.net.host].filter(Boolean);
    const slot = $("#wallet-node-warn");
    if (!host || here.includes(host) || !slot || !onStep("wallet")) return;
    slot.innerHTML = `
      <div class="warn-banner">
        <b>${esc(t("This wallet already has a node"))}</b>
        <p>${esc(t("The network has it at {url}. If that is another server: one wallet is one node, so going on here moves that node to this server, and the other server stops taking part. For a second node, use a new wallet.", { url }))}</p>
        <button id="b-new-wallet">${esc(t("Use a new wallet"))}</button>
      </div>`;
    $("#b-new-wallet").onclick = () => {
      stopWatching();
      Object.assign(S.wallet, { name: null, address: null, pubkey: null, confirmed: false, passphrase: undefined });
      S.walletPickOther = true;
      saveSession();
      RENDER.wallet();
    };
  }

  function walletDone() {
    stage(`
      ${header("Step 5", "Wallet ready", "Your Account Key is set up on this computer.")}
      <div class="card">
        <h3>${esc(t("Your wallet address"))}</h3>
        ${copyLine(w.address, "w-addr")}
        ${more("Public key", `<p>${esc(t("The pubkey goes into your server's configuration automatically. The key itself stays here."))}</p>${copyLine(w.pubkey, "w-pub")}`)}
      </div>
      <div id="wallet-node-warn"></div>
      <div id="bal-area"><div class="info-banner">${loadingInline(t("Checking your GNK balance…"))}</div></div>
      <div class="btn-row">
        <button id="b-back">Back</button>
        <button class="primary" id="b-next">Continue</button>
      </div>`);
    $("#b-back").onclick = () => { stopWatching(); RENDER.wallet(); };
    wireCopy();
    otherNodeWarning(stopWatching);
    $("#b-next").onclick = () => {
      stopWatching();
      // Wallet is unlocked, so a resumed session can now jump the rest of the
      // way back to where the user actually left off.
      const target = S.resumeTo && S.resumeTo > 5 ? S.resumeTo : 5;
      S.resumeTo = null;
      goResumed(target);
    };

    // Live funding helper: what this wallet needs, how to get GNK, and a live
    // watch on the address that says what it is doing and when it last looked,
    // so nobody wonders whether it is stuck. GNK that arrives shows up by itself.
    const feeStart = (Number(S.K.feeStartGnk) || 10) * NGONKA_PER_GNK;   // what Gonka's guide suggests keeping for fees
    const setupNeed = Number(S.K.setupNgonka) || 10000000;                // what setting up asks for, with room to spare
    const docs = S.K.docs || {};
    const POLL_MS = 8000;
    let lastCheck = 0, lastBal = null, lastFailed = false, shown = "";
    // What hosts with one 8-GPU server or less really paid in fees over the
    // last epoch, measured from the chain (fees.json). The guide's 10 GNK is
    // a reserve for a long time and reads as the price of entry; this says
    // what a node like this one spends, and how long 1 GNK lasts at that rate.
    let usual = null;
    const perEpoch = () => (usual ? usual.small.typical : 0);
    const epochsFor = (ngonka) => (perEpoch() > 0 ? Math.floor(ngonka / perEpoch()).toLocaleString(window.I18N.lang()) : null);
    // Enough for fees: ten epochs at the most any host of that size paid, when
    // that is known (GNOT sets up one server); else the guide's figure.
    const feeEnough = () => (usual && usual.small.high > 0 ? Math.max(setupNeed, 10 * usual.small.high) : feeStart);
    const stateOf = () => (lastBal === null ? "empty" : lastBal >= feeEnough() ? "funded" : lastBal >= setupNeed ? "setup" : "empty");
    const guideLine = () => `<p class="small">${esc(t("Gonka's guide suggests keeping about {start} in the wallet: a reserve that lasts a long time, not what one epoch costs.", { start: gnk(feeStart) }))}</p>`;
    api("typicalFees").then((u) => {
      if (!u || !u.small || !(u.small.typical > 0) || !$("#bal-area")) return;
      usual = u;
      shown = stateOf(); draw(shown);
      if (shown === "funded") stopWatching();
    }).catch(() => { /* the guide's figure stays */ });
    function stopWatching() {
      S.balPoll && clearInterval(S.balPoll); S.balPoll = null;
      S.balTick && clearInterval(S.balTick); S.balTick = null;
    }
    const feesButton = () => (docs.fees ? `<button id="b-fees-guide">${esc(t("What Gonka's guide says about fees"))}</button>` : "");
    const wireFeesButton = () => { if ($("#b-fees-guide")) $("#b-fees-guide").onclick = () => api("openExternal", { url: docs.fees }); };
    // When the next Proof of Compute is, on this computer's clock: fees must be here by then.
    const pocWhen = () => {
      if (!pocState) return "";
      const remain = Math.max(0, pocState.etaMs - (Date.now() - pocState.at));
      return new Date(Date.now() + remain).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
    };

    // The live line: the balance so far, when it last looked and when it looks again.
    function watchHtml() {
      const ago = lastCheck ? Math.round((Date.now() - lastCheck) / 1000) : null;
      const next = lastCheck ? Math.max(0, Math.ceil((lastCheck + POLL_MS - Date.now()) / 1000)) : null;
      const said = !lastCheck ? t("Checking…")
        : lastFailed ? t("couldn't read it just now, trying again in {n} s", { n: next })
        : t("checked {s} s ago, again in {n} s", { s: ago, n: next });
      return `<span class="watch-dot" aria-hidden="true"></span>
        <span class="watch-text">${t("Watching this wallet on the Gonka network. Balance: {n}", { n: `<b>${lastBal == null ? "…" : gnk(lastBal)}</b>` })}</span>
        <span class="watch-when">${esc(said)}</span>`;
    }
    function tickWatch() { const el = $("#fund-watch"); if (el) el.innerHTML = watchHtml(); }

    const howToGet = () => more("How do I get GNK?", `
      <ul>
        <li>${t("<b>From a Gonka wallet you already have</b>, such as Keplr or Tangem: send GNK to the address above.")}</li>
        <li>${t("<b>No GNK yet?</b> Someone who already holds GNK can send it to the address above.")}</li>
      </ul>
      <p class="small">${esc(t("Start with a small amount: transfers cannot be undone."))}</p>
      <div class="btn-row">
        ${docs.walletGuide ? `<button data-open="${esc(docs.walletGuide)}">${esc(t("Gonka's wallet guide"))}</button>` : ""}
      </div>`);
    const whyMore = () => more("Why does this wallet need GNK?", `
      <p>${esc(t("Setting up signs one or two small transactions (the node's permissions, and its registration if the network does not do it), about 0.001 GNK in all. Taking part costs more: since Gonka v0.2.16 a node pays a network fee for every Proof of Compute, out of this wallet. Without it the node stays registered but is left out of the epoch and earns nothing. Collateral is optional and separate."))}</p>`);

    // Nothing usable yet: what to send, where, and what happens next.
    const emptyHtml = () => `
      <div class="card">
        <h3>${esc(t("Fund this wallet"))}</h3>
        ${tiles([
          { label: "To set up", value: "≈ 0.001 GNK", sub: t("send {n} to be safe", { n: gnk(setupNeed) }), tip: TIPS.toSetUp },
          usual
            ? { label: "To take part", value: `≈ ${gnk(perEpoch())}`, sub: t("an epoch in fees: what hosts with one 8-GPU server or less typically paid last epoch. {one} lasts about {n} epochs.", { one: gnk(NGONKA_PER_GNK), n: epochsFor(NGONKA_PER_GNK) }) }
            : { label: "To take part", value: `≈ ${gnk(feeStart)}`, sub: t("Gonka's suggested start for the fees of each Proof of Compute; it lasts a long time") }
        ])}
        ${usual ? guideLine() : ""}
        <p class="lead-line" style="margin-top:14px">${esc(t("Send GNK to"))}</p>
        ${copyLine(w.address, "fund-addr")}
        <div class="fund-watch" id="fund-watch" role="status"></div>
        <ol class="fund-steps">
          <li>${esc(t("Send at least {n} to the address above, from any Gonka wallet.", { n: gnk(setupNeed) }))}</li>
          <li>${esc(t("GNOT sees it arrive by itself, usually within a minute of sending. There is nothing to press."))}</li>
          <li>${esc(t("Then Continue. The GNK for fees can come now or later: the Verify step reads from your server what your node will need."))}</li>
        </ol>
        ${howToGet()}
        ${whyMore()}
        <div class="btn-row" style="margin-top:6px">${feesButton()}</div>
      </div>`;

    // Enough to set up, not yet for fees: say so, and what else is needed, and keep watching.
    const setupHtml = () => {
      const when = pocWhen();
      return `
      <div class="card">
        <h3><span class="pill warn">${esc(t("ENOUGH TO SET UP"))}</span></h3>
        <p>${t("This wallet has {n}: enough to set up, so you can Continue now.", { n: `<b>${gnk(lastBal)}</b>` })}</p>
        <p class="lead-line">${esc(t("What else it needs"))}</p>
        <ul class="fund-steps">
          <li>${usual
            ? esc(t("Fees for every Proof of Compute, paid from this wallet: a little each epoch, more for a bigger node. Last epoch, hosts with one 8-GPU server or less typically paid {typical}, so {one} lasts about {n} epochs.", { typical: gnk(perEpoch()), one: gnk(NGONKA_PER_GNK), n: epochsFor(NGONKA_PER_GNK) }))
              + " " + esc(t("Gonka's guide suggests keeping about {start} in the wallet: a reserve that lasts a long time, not what one epoch costs.", { start: gnk(feeStart) }))
            : esc(t("Fees for every Proof of Compute, paid from this wallet: a little each epoch, more for a bigger node. Gonka's guide suggests about {start} to start with, which lasts a long time.", { start: gnk(feeStart) }))}</li>
          <li>${esc(t("They must be here before the next Proof of Compute, or the node stays registered but sits that epoch out."))}${when ? " " + esc(t("The next one: {when}.", { when })) : ""}</li>
          <li>${esc(t("The Verify step reads from your server exactly what your node will need."))}</li>
        </ul>
        <p class="lead-line" style="margin-top:14px">${esc(t("Send GNK to"))}</p>
        ${copyLine(w.address, "more-addr")}
        <div class="fund-watch" id="fund-watch" role="status"></div>
        ${howToGet()}
        <div class="btn-row" style="margin-top:6px">${feesButton()}</div>
      </div>`;
    };

    const fundedHtml = () => `<div class="info-banner"><span class="pill ok">FUNDED</span> ${usual && lastBal < feeStart
      ? t("Balance: {n}. Enough to set up, and for about {epochs} epochs of fees at what hosts with one 8-GPU server or less typically paid last epoch.", { n: `<b>${gnk(lastBal)}</b>`, epochs: epochsFor(lastBal) })
      : t("Balance: {n}. Enough to set up, and by Gonka's guide enough for the node's fees in its first epochs.", { n: `<b>${gnk(lastBal)}</b>` })}</div>`;

    function draw(state) {
      const area = $("#bal-area");
      if (!area) return;
      area.innerHTML = state === "funded" ? fundedHtml() : state === "setup" ? setupHtml() : emptyHtml();
      wireCopy(); wireFeesButton();
      area.querySelectorAll("[data-open]").forEach((b) => { b.onclick = () => api("openExternal", { url: b.dataset.open }); });
      tickWatch();
    }

    async function check() {
      let bal = null;
      try {
        if (!S.seed) S.seed = await api("seed");
        bal = await api("balance", { seed: S.seed, address: w.address });
      } catch (_) { /* said on the live line; asked again in a moment */ }
      if (!$("#bal-area")) { stopWatching(); return; }
      lastCheck = Date.now();
      lastFailed = bal === null;
      if (bal !== null) lastBal = bal;
      const state = stateOf();
      if (state !== shown) { shown = state; draw(state); } else tickWatch();
      if (state === "funded") stopWatching();
    }
    stopWatching();
    check();
    S.balPoll = setInterval(check, POLL_MS);   // GNK that arrives shows up by itself
    S.balTick = setInterval(tickWatch, 1000);  // and the live line counts the seconds
  }
};

/* --- 5 Network & SSL ------------------------------------------------ */
RENDER.network = () => {
  const n = S.net;
  const K = S.K;
  stage(`
    ${header("Step 6", "How will the network reach your node?", `
      Other participants send you inference work over the internet. Choose how they connect.`)}
    <div class="choice-grid">
      <div class="choice ${n.scheme === "http" ? "selected" : ""}" id="c-http">
        <div class="c-title">Simple — HTTP with my server's IP</div>
        <div class="c-desc">No domain name needed. Fine to get started; traffic isn't encrypted.</div>
      </div>
      <div class="choice ${n.scheme === "https" ? "selected" : ""}" id="c-https">
        <div class="c-title">Secure — HTTPS with my own domain</div>
        <div class="c-desc">Requires a domain name pointing at the server. Certificates are issued automatically. Recommended for production.</div>
      </div>
    </div>
    <div id="net-form" style="margin-top:16px"></div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button class="primary" id="b-next">Continue</button>
    </div>`);
  $("#c-http").onclick = () => { n.scheme = "http"; RENDER.network(); };
  $("#c-https").onclick = () => { n.scheme = "https"; RENDER.network(); };
  $("#b-back").onclick = () => go(4);

  const portsHelp = () => more("How do I open the ports?", `
    <p>${esc(t("Ports are opened in your rental provider's dashboard (look for firewall, security group or port mapping), not on the server. Many providers leave them open already, and the Verify step at the end tests them from outside."))}</p>
    <p>${esc(t("On your own machine at home, it means forwarding these ports on your router to this computer."))}</p>`);

  const form = $("#net-form");
  if (n.scheme === "http") {
    form.innerHTML = `
      <div class="card">
        <label class="field"><span class="lbl">Your server's public IP address</span>
          <input type="text" id="f-host" class="mono" value="${esc(n.host)}" placeholder="e.g. 203.0.113.42"></label>
        <p class="small">${t("Filled in from the health check when it can be. Ports {ports} must be open to the internet; everything else stays private.", { ports: "<b>8000</b> · <b>5000</b>" })}</p>
        ${portsHelp()}
      </div>`;
  } else {
    const prov = K.dnsProviders.find((p) => p.id === n.dnsProviderId) || K.dnsProviders[0];
    form.innerHTML = `
      <div class="card">
        <label class="field"><span class="lbl">Your domain name (must already point to the server's IP)</span>
          <input type="text" id="f-domain" class="mono" value="${esc(n.domain)}" placeholder="e.g. mynode.example.com"></label>
        <label class="field"><span class="lbl">Email for the certificate authority</span>
          <input type="text" id="f-email" class="mono" value="${esc(n.email)}"></label>
        <label class="field"><span class="lbl">Who manages your domain's DNS?</span>
          <select id="f-dns">${K.dnsProviders.map((p) =>
            `<option value="${p.id}" ${p.id === n.dnsProviderId ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></label>
        <div id="dns-fields">${prov.env.map((v) => `
          <label class="field"><span class="lbl">${esc(v.label)}</span>
            <input type="${v.secret ? "password" : "text"}" class="mono" data-env="${esc(v.key)}"
                   value="${esc(n.dnsEnv[v.key] || "")}" ${v.hint ? `placeholder="${esc(v.hint)}"` : ""}></label>`).join("")}
        </div>
        <p class="small">${t("The wizard uses these to prove the domain is yours and get certificates automatically. Ports {ports} must be open to the internet.", { ports: "<b>8443</b> · <b>5000</b>" })}</p>
        ${portsHelp()}
      </div>`;
    $("#f-dns").onchange = (e) => { n.dnsProviderId = e.target.value; RENDER.network(); };
  }

  $("#b-next").onclick = () => {
    if (n.scheme === "http") {
      n.host = $("#f-host").value.trim();
      if (!n.host) return alert("Enter your server's public IP.");
    } else {
      n.domain = $("#f-domain").value.trim();
      n.email = $("#f-email").value.trim();
      if (!n.domain || !/\./.test(n.domain)) return alert("Enter a valid domain name.");
      if (!n.email || !/@/.test(n.email)) return alert("Enter a valid email address.");
      n.host = n.domain;
      document.querySelectorAll("[data-env]").forEach((i) => { n.dnsEnv[i.dataset.env] = i.value.trim(); });
      const prov = K.dnsProviders.find((p) => p.id === n.dnsProviderId);
      for (const v of prov.env) if (!n.dnsEnv[v.key]) return alert(`"${v.label}" is required for ${prov.label}.`);
    }
    markDone(STEP.network); go(6);
  };
};

/* --- 6 Model & GPUs -------------------------------------------------- */
RENDER.model = () => {
  stage(`
    ${header("Step 7", "Pick your model configuration",
      "Gonka's ready-made configurations, from its official repository. Pick the one for your server's GPUs.")}
    <div class="card" id="model-card">${loadingHtml(t("Fetching the Gonka repository and the live model list…"))}</div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button class="primary" id="b-next" ${S.chosenConfigFile ? "" : "disabled"}>Continue</button>
    </div>`);
  $("#b-back").onclick = () => go(5);
  $("#b-next").onclick = () => { markDone(STEP.model); go(STEP.choices); };

  async function load() {
    try {
      setBusy(true, "Preparing repository…");
      $("#model-card").innerHTML = loadingHtml(t("Fetching the Gonka repository and the live model list…"));
      // Fetch Gonka's repository only on the way through. Looking back at
      // this step after it is done must not touch the server: updating the
      // repository resets the files GNOT wrote and edited there.
      const pastIt = [...doneSteps].some((d) => d >= STEPS.findIndex((st) => st.id === "model"));
      if (!S.repoReady && !pastIt) { await api("clone"); }
      S.repoReady = true;
      const files = await api("listNodeConfigs");
      S.nodeConfigFiles = files;
      if (!S.seed) S.seed = await api("seed");
      try { S.governance = await api("models", { seed: S.seed }); } catch (_) { S.governance = []; }
      // Which models the network pays for this epoch, as on the first step.
      try { S.paying = await api("payingModels", { seed: S.seed }); } catch (_) { S.paying = null; }
      let repoRows = [];
      try { repoRows = await api("repoGpuConfigs"); } catch (_) {}
      const ranked = await api("rankConfigs", { files });
      paint(ranked, repoRows);
    } catch (e) {
      markError(STEP.model);
      $("#model-card").innerHTML = `
        <span class="pill err">Failed</span> ${esc(e.message)}
        <div class="btn-row" style="margin-top:12px"><button id="b-retry-model" class="primary">Try again</button></div>
        <p class="small" style="margin-top:8px">This step downloads from the internet — if your connection blipped, trying again usually works.</p>`;
      $("#b-retry-model").onclick = load;
    } finally { setBusy(false); }
  }
  load();

  function paint(ranked, repoRows) {
    const gpus = (S.scan && S.scan.facts.gpus) || [];
    const gpuLine = gpus.length
      ? `<div class="info-banner">${t("Your server: {gpus}. Setups marked ● fit it.", { gpus: `<b dir="ltr">${gpus.length} × ${esc(gpus[0].name)}</b>` })}</div>`
      : `<div class="warn-banner">${esc(t("No GPU found on this server. You can still prepare a configuration, but the node cannot run without one."))}</div>`;

    // Cross-check each file against the live approved-models list so a stale
    // config for a model the network no longer scores for PoC can't be picked
    // by accident — the repo doesn't clean these up automatically.
    const approvedIds = new Set(S.governance.map((m) => m.id));
    const fileModel = new Map(repoRows.map((r) => [r.file, r.model]));
    const knownApproved = (file) => {
      const m = fileModel.get(file);
      return m === undefined ? null : approvedIds.has(m); // null = couldn't cross-check
    };
    // Approved but paid for by nobody this epoch (Kimi-K2.6 sat like that for
    // weeks): a node set up for one earns nothing, so it is not offered either.
    const unpaid = (file) => { const m = fileModel.get(file); return !!(m && S.paying && !S.paying.includes(m)); };
    const shown = (S.governance.length ? ranked.filter((r) => knownApproved(r.file) !== false) : ranked).filter((r) => !unpaid(r.file));
    const stale = S.governance.length ? ranked.filter((r) => knownApproved(r.file) === false) : [];
    const notPaid = ranked.filter((r) => knownApproved(r.file) !== false && unpaid(r.file));

    // Reference configs published only in the official docs (bundled in
    // knowledge.js) — offered alongside repo files, same approval filter,
    // repo file wins for the same model + GPU class.
    const gpuName = gpus.length ? gpus[0].name.toUpperCase() : "";
    const myCount = gpus.length;
    const repoKeys = new Set(repoRows.map((r) => r.model + "|" + r.gpuClass));
    const curated = (S.K.curatedConfigs || [])
      .filter((c) => approvedIds.has(c.model) && !repoKeys.has(c.model + "|" + c.gpuClass))
      .filter((c) => !S.paying || S.paying.includes(c.model))
      .map((c, i) => ({
        ...c, idx: i,
        classOk: !!gpuName && gpuName.includes(c.gpuClass),
        matchesGpu: !!gpuName && gpuName.includes(c.gpuClass) && myCount >= c.gpuCount
      }));

    // A config only fits if the GPU class AND the GPU count match. Matching on
    // class alone was misleading: e.g. the Kimi H200 config needs 8 GPUs, so
    // it "matched" a 2× H200 box it cannot actually run.
    const fileCount = new Map(repoRows.map((r) => [r.file, r.gpuCount]));
    // Authoritative class for each repo config, read from the file itself.
    const fileClass = new Map(repoRows.map((r) => [r.file, r.gpuClass]));
    const fitDetail = (cls, need) => {
      const classOk = !!gpuName && !!cls && gpuName.includes(cls);
      if (!classOk) return { ok: false, text: t("Different GPU class — pick only if you know why") };
      if (!need || !myCount) return { ok: true, text: t("Matches your GPU class") };
      if (need === myCount) return { ok: true, text: t("Fits your machine — {n}× {cls}", { n: need, cls }) };
      // Gonka's ML node runs as many copies as the GPUs allow (GPUs ÷ GPUs per copy).
      const copies = Math.floor(myCount / need), idle = myCount - copies * need;
      if (copies > 1 && !idle) return { ok: true, text: t("Fits your machine — {copies} copies at once, each on {n}× {cls}", { copies, n: need, cls }) };
      if (copies >= 1) return { ok: true, text: copies === 1
        ? t("Fits — 1 copy on {used} of your {have} GPUs; {idle} would sit idle", { used: need, have: myCount, idle })
        : t("Fits — {copies} copies on {used} of your {have} GPUs; {idle} would sit idle", { copies, used: copies * need, have: myCount, idle }) };
      return { ok: false, text: t("Needs {need}× {cls}, but this machine has {have} — won't run here", { need, cls, have: myCount }) };
    };

    // Every setup on offer, the way the first step shows them: one row per
    // model, its GPU setups as boxes. A box is marked when it fits this server.
    const variantOfFile = (file, cls) => {
      const m = cls && new RegExp(`${cls}-(.+)\\.json$`, "i").exec(file || "");
      return m ? m[1] : "";
    };
    const entries = [
      ...shown.map((r) => {
        const gpu = fileClass.get(r.file) || r.gpuClass || "", count = fileCount.get(r.file) || 0;
        return { key: r.file, kind: "file", file: r.file, model: fileModel.get(r.file) || "", gpu, count,
          variant: variantOfFile(r.file, gpu), fit: fitDetail(gpu, count) };
      }),
      ...curated.map((c) => ({ key: c.label, kind: "curated", idx: c.idx, model: c.model, gpu: c.gpuClass, count: c.gpuCount,
        variant: "", docs: true, fit: fitDetail(c.gpuClass, c.gpuCount), note: c.note }))
    ];
    // In the first step's order: by model, then GPU kind, then variant.
    entries.sort((a, b) => String(a.model || "").localeCompare(String(b.model || ""))
      || String(a.gpu || "").localeCompare(String(b.gpu || "")) || String(a.variant || "").localeCompare(String(b.variant || "")));
    const byModel = new Map();
    for (const e of entries) { const m = e.model || t("Other"); if (!byModel.has(m)) byModel.set(m, []); byModel.get(m).push(e); }
    // The same setups on a whole 8-GPU server, exactly as the first step lists
    // them: per GPU kind, the plain setup (a variant only when there is no
    // plain one) with the fewest GPUs that divides the server evenly. It is the
    // same configuration file; Gonka's ML node runs it once for every set of GPUs.
    const wholesOf = (list) => {
      const best = new Map();
      for (const e of list) {
        const n = e.count || 0;
        if (!e.gpu || !n || n >= WHOLE_SERVER || WHOLE_SERVER % n) continue;
        if (list.some((x) => x.gpu === e.gpu && x.count === WHOLE_SERVER)) continue;
        const was = best.get(e.gpu);
        if (!was || (was.variant && !e.variant) || (!was.variant === !e.variant && n < was.count)) best.set(e.gpu, e);
      }
      return [...best.values()].map((e) => ({ ...e, key: e.key + "|whole", whole: true, per: e.count, count: WHOLE_SERVER,
        fit: myCount >= WHOLE_SERVER ? fitDetail(e.gpu, e.count) : fitDetail(e.gpu, WHOLE_SERVER) }));
    };
    const wholes = new Map([...byModel].map(([m, list]) => [m, wholesOf(list)]));
    const every = [...entries, ...[...wholes.values()].flat()];
    const picked = S.chosenSetupKey || S.chosenConfigFile;
    const box = (e) => {
      const sel = picked === e.key;
      return `<button type="button" class="gpu-chip${sel ? " sel" : ""}${e.fit.ok ? " fits" : " nofit"}" dir="ltr" aria-pressed="${sel}"
        data-entry="${esc(e.key)}" title="${esc(e.fit.text + (e.docs ? " · " + t("from the official Gonka docs") : ""))}"><span class="tick" aria-hidden="true">✓</span>${e.fit.ok && !sel ? `<span class="fit-dot" aria-hidden="true">●</span>` : ""}${e.count ? `${e.count} × ` : ""}${esc(e.gpu || "—")}${e.variant ? `<span class="var">${esc(e.variant)}</span>` : ""}</button>`;
    };
    const chosen = every.find((e) => e.key === picked);

    // The setup picked on the first step: chosen here for you when it fits this
    // server, and if it does not, said plainly.
    let fromWelcome = "";
    const wp = WELCOME.pick && !WELCOME.pick.custom ? WELCOME.pick : null;
    if (wp && !S.chosenConfigFile && !S.welcomePickTried) {
      S.welcomePickTried = true;
      // A whole server picked there runs copies of the setup with wp.per GPUs.
      const match = every.find((e) => e.model === wp.model && e.gpu === wp.gpu && e.count === wp.count && !!e.whole === !!wp.per
        && (!wp.per || e.per === wp.per) && (e.variant || "") === (wp.variant || ""));
      if (match && match.fit.ok) { setTimeout(() => choose(match), 0); }
      else if (match) {
        fromWelcome = `<div class="warn-banner">${t("On the first step you picked {setup}. {fit}", {
          setup: `<b dir="ltr">${esc(`${wp.count} × ${wp.gpu}${wp.variant ? " " + wp.variant : ""}`)}</b>`, fit: esc(match.fit.text) })}</div>`;
      }
    }

    $("#model-card").innerHTML = `
      ${gpuLine}
      ${fromWelcome}
      ${entries.length === 0 ? `<div class="warn-banner">${esc(t("No ready-made configuration was found for a model the network uses now. You can paste a node-config.json under \"Edit the configuration\" below."))}</div>` : ""}
      <div class="model-list">${[...byModel].map(([id, list]) => {
        const i = id.indexOf("/");
        return `<div class="model-row"><div class="model-id">
          <div class="model-name">${esc(i > 0 ? id.slice(i + 1) : id)}</div>
          ${i > 0 ? `<div class="model-org">${esc(id.slice(0, i))}</div>` : ""}
          <div class="gpu-chips">${list.map(box).join("")}</div>
          ${(wholes.get(id) || []).length ? `<div class="chips-label">${esc(t("Whole 8-GPU servers:"))}</div>
          <div class="gpu-chips">${wholes.get(id).map(box).join("")}</div>` : ""}
        </div></div>`;
      }).join("")}</div>
      ${chosen
        ? `<div class="info-banner" style="margin-top:12px">${t("Selected: {setup} for {model}. {fit}", {
            setup: `<b dir="ltr">${esc(`${chosen.count} × ${chosen.gpu}${chosen.variant ? " " + chosen.variant : ""}`)}</b>`,
            model: `<b>${esc((chosen.model || "").split("/").pop())}</b>`, fit: esc(chosen.fit.text) })}</div>
           ${chosen.whole ? `<p class="small">${esc(t("A whole {n}-GPU server runs the {per}-GPU setup {copies} times at once, from the same configuration file.", { n: chosen.count, per: chosen.per, copies: chosen.count / chosen.per }))}</p>` : ""}
           ${chosen.note ? `<p class="small">${esc(chosen.note)}</p>` : ""}`
        : S.chosenConfigFile
          ? `<div class="info-banner" style="margin-top:12px">${t("Selected: {setup}", { setup: `<b>${esc(S.chosenConfigFile)}</b>` })}</div>`
          : `<p class="small" style="margin-top:12px">${esc(t("Pick the setup your server has."))}</p>`}
      ${stale.length || notPaid.length ? more("Why are some configurations not shown?", `
        ${notPaid.length ? `<p><b>${[...new Set(notPaid.map((r) => fileModel.get(r.file)))].map((m) => esc(m.split("/").pop())).join(", ")}</b></p>
          <p>${esc(t("Approved, but the network pays nobody to run them this epoch, so a server rented for them would earn nothing. They come back by themselves when the network pays for them again."))}</p>` : ""}
        ${stale.length ? `<p>${esc(t("These are for a model the network no longer uses, so a node running one would not be scored:"))}</p>
          <p>${stale.map((r) => `<code>${esc(r.file)}</code>`).join("<br>")}</p>` : ""}`) : ""}
      ${more("Edit the configuration (advanced)", `
        <p>${esc(t("Advanced users can change the vLLM arguments here. Most people should leave it as it is."))}</p>
        <textarea id="f-nodecfg" class="mono" rows="14" spellcheck="false">${esc(S.nodeConfigText)}</textarea>`,
        { open: S.chosenConfigFile === "(custom)" || !!S.openModelEditor, id: "edit-config" })}`;

    async function choose(e) {
      try {
        if (e.kind === "file") {
          setBusy(true, "Loading config…");
          const text = await api("readRepoFile", { rel: e.file });
          S.nodeConfigText = text;
          S.models = await api("modelsIn", { jsonText: text });
        } else {
          const c = curated.find((x) => x.idx === e.idx);
          if (!c) return;
          S.nodeConfigText = JSON.stringify(c.nodeConfig, null, 4);
          try { S.models = await api("modelsIn", { jsonText: S.nodeConfigText }); } catch (_) { S.models = [c.model]; }
        }
        // The configuration file (or the docs' setup) behind the box, and the box itself:
        // a whole server is the same file, run once for every set of GPUs.
        S.chosenConfigFile = e.whole ? e.key.replace(/\|whole$/, "") : e.key;
        S.chosenSetupKey = e.key;
        S.chosenWhole = e.whole ? { count: e.count, per: e.per } : null;
        if ($("#model-card")) paint(ranked, repoRows);
        if ($("#b-next")) $("#b-next").disabled = false;
      } catch (err) { alert(err.message); }
      finally { setBusy(false); }
    }
    document.querySelectorAll("#model-card [data-entry]").forEach((el) => {
      el.onclick = () => { const e = every.find((x) => x.key === el.dataset.entry); if (e) choose(e); };
    });
    const ta = $("#f-nodecfg");
    ta.onchange = async () => {
      S.nodeConfigText = ta.value;
      try { S.models = await api("modelsIn", { jsonText: ta.value }); } catch (_) {}
      $("#b-next").disabled = !S.nodeConfigText.trim();
      if (S.nodeConfigText.trim() && !S.chosenConfigFile) { S.chosenConfigFile = "(custom)"; S.chosenSetupKey = null; S.chosenWhole = null; }
    };
    // Sent here from the review step to change it: open, in view, ready to type.
    if (S.openModelEditor) {
      S.openModelEditor = false;
      const box = $("#edit-config");
      if (box) { box.open = true; box.scrollIntoView({ block: "center" }); ta.focus(); }
    }
  }
};

/* --- 8 Other models -------------------------------------------------- */
/*
 * Gonka asks every host, for each model it does not run, to DELEGATE it (a
 * host that runs that model checks the work for this one, for a share of its
 * reward) or to REFUSE it. A model left without a choice costs the most. The
 * rates are the chain's (params.delegation_params; in November 2026: 5%, 10%
 * and 15% of the epoch's reward per model, added up), and a delegation only
 * counts while the chosen host runs that model and is in the epoch; otherwise
 * the chain treats it as no choice. Until 1.8.24 GNOT never asked, so its
 * nodes paid the most: a node running one model kept about 70%.
 *
 * The choice is made here, early, and sent in the launch sequence right after
 * registering (Gonka takes it only from a registered host, signed by its own
 * wallet). Verify checks it is on the chain; Monitor/Vote/Optimize keeps watching it.
 */
const CHOICE_RATES = { delegate: 0.05, refuse: 0.10, none: 0.15 };
const niceModel = (m) => String(m || "").split("/").pop().replace(/-0731$/, "");
const shortAddr = (a) => (a && a.length > 20 ? `${a.slice(0, 12)}…${a.slice(-6)}` : a || "");
const pct = (x) => `${Math.round(x * 100)}%`;
/**
 * A host's record, as the delegation list shows it (monitor.hostRecord, all as
 * the network recorded it): epochs on the network and with the model ("180+"
 * when it was there in the first epoch GNOT's file holds), requests missed in
 * the last 10 epochs, GPUs it reports on the model. "" when nothing is known.
 */
function hostRecordLine(h) {
  const n = (k, plus) => `${Number(k).toLocaleString(window.I18N.lang())}${plus ? "+" : ""}`;
  const bits = [];
  if (h.epochs) bits.push(t("on the network for {n} epochs", { n: n(h.epochs, h.epochsPlus) }));
  if (h.modelEpochs) bits.push(t("has run it for {n} epochs", { n: n(h.modelEpochs, h.modelPlus) }));
  if (h.missedShare != null) bits.push(t("missed {p} of its requests in the last 10 epochs", { p: h.missedShare > 0 && h.missedShare < 0.1 ? `${(h.missedShare * 100).toFixed(1)}%` : pct(h.missedShare) }));
  if (h.gpus) bits.push(h.gpus === 1 ? t("1 GPU on it, as it reports") : t("{n} GPUs on it, as it reports", { n: n(h.gpus) }));
  return bits.join(" · ");
}
/**
 * GNOT's first choice among the hosts it may suggest: one that has run the model
 * for 10 epochs or more, missed no more than 2% of its requests lately, runs it
 * on more than one GPU, and whose address answered at the last check. What is
 * not known yet does not count against a host.
 */
const provenHost = (h) => (h.modelEpochs == null || h.modelEpochs >= 10 || h.modelPlus)
  && (h.missedShare == null || h.missedShare <= 0.02) && (h.gpus == null || h.gpus > 1) && h.answers !== false;
function choiceRates(data) {
  const r = (data && data.rates) || {};
  return { delegate: r.delegate != null ? r.delegate : CHOICE_RATES.delegate, refuse: r.refuse != null ? r.refuse : CHOICE_RATES.refuse, none: r.none != null ? r.none : CHOICE_RATES.none };
}
/** What one model costs this node per epoch: 0 if it runs it; otherwise by its choice, read against the hosts in the epoch. */
function choiceCost(model, runs, choice, data) {
  const rates = choiceRates(data);
  if (runs.includes(model)) return 0;
  if (choice && choice.mode === "refuse") return rates.refuse;
  if (choice && choice.mode === "delegate") {
    const ok = ((data && data.byModel && data.byModel[model]) || []).some((h) => h.address === choice.to);
    return ok ? rates.delegate : rates.none;   // a host that does not run it, or left: counts as no choice
  }
  return rates.none;
}
/** The share of its reward a node keeps, with these choices and with none at all. */
function choiceKeeps(runs, choices, data) {
  const models = ((data && data.counted) || []).map((c) => c.id);
  const lost = (pick) => Math.min(1, models.reduce((a, m) => a + choiceCost(m, runs, pick(m), data), 0));
  return { keeps: 1 - lost((m) => (choices || []).find((c) => c.model === m)), without: 1 - lost(() => null) };
}
/**
 * GNOT's suggestion: a host that runs the model and is in this epoch, not on
 * Gonka's own lists, not already carrying a tenth of the network in
 * delegations, big enough to stay (1% or more) and not one of the very
 * biggest (15% or more), since a delegation hands over a say; and of those,
 * the proven ones first (provenHost: 10+ epochs on the model, few missed
 * requests, more than one GPU on it). Among those, each wallet gets its own
 * (by its address), so GNOT's nodes spread out instead of all landing on the
 * same host.
 */
function pickDelegate(model, data, self) {
  const list = ((data && data.byModel && data.byModel[model]) || []).filter((h) => h.address !== self);
  const share = (h) => (data && data.total ? h.weight / data.total : 0);
  const first = list.filter((h) => !h.listed && h.delegatedShare < 0.10 && share(h) >= 0.01 && share(h) < 0.15);
  // Within every tier, a host whose address answered at the last check comes first.
  const tiers = [
    first.filter(provenHost),
    first,
    list.filter((h) => !h.listed && h.delegatedShare < 0.10 && share(h) >= 0.01),
    list.filter((h) => !h.listed),
    list
  ].flatMap((x) => [x.filter((h) => h.answers !== false), x]);
  const pool = (tiers.find((x) => x.length) || []).slice().sort((a, b) => a.address.localeCompare(b.address));
  if (!pool.length) return null;
  let hsh = 0;
  for (const ch of String(self || "") + "|" + model) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  return pool[hsh % pool.length].address;
}

RENDER.choices = () => {
  stage(`
    ${header("Step 8", "Your choice for the other models",
      "Gonka runs several AI models. Your node runs one, and Gonka asks every host to choose what happens with the others. The choice changes how much of the reward your node keeps.")}
    <div class="card" id="choices-card">${loadingHtml(t("Reading the models and the hosts from the network…"))}</div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button class="primary" id="b-next" disabled>Continue</button>
    </div>`);
  $("#b-back").onclick = () => go(STEP.model);
  let data = null;
  const runs = () => S.models || [];
  const self = S.wallet && S.wallet.address;

  async function load() {
    try {
      data = await api("modelChoices");
      if (!onStep("choices")) return;
      // Keep what was chosen before when it still makes sense; otherwise start from GNOT's suggestion.
      const before = S.choices || [];
      S.choices = data.counted.map((c) => {
        const was = before.find((x) => x.model === c.id);
        if (runs().includes(c.id)) {
          // The model it runs: a host for it too, as a safety net (many hosts do this).
          const to = was && was.mode === "delegate" && data.byModel[c.id].some((h) => h.address === was.to) ? was.to : pickDelegate(c.id, data, self);
          return { model: c.id, mode: was && was.mode === "off" ? "off" : (to ? "delegate" : "off"), to, own: true };
        }
        if (was && was.mode === "refuse") return { model: c.id, mode: "refuse" };
        const keep = was && was.mode === "delegate" && data.byModel[c.id].some((h) => h.address === was.to) ? was.to : null;
        const to = keep || pickDelegate(c.id, data, self);
        return to ? { model: c.id, mode: "delegate", to } : { model: c.id, mode: "refuse" };
      });
      paint();
    } catch (e) {
      if (!onStep("choices")) return;
      $("#choices-card").innerHTML = `
        <span class="pill err">${esc(t("Couldn't read the network"))}</span> <span class="small">${esc(e.message)}</span>
        <div class="btn-row" style="margin-top:12px"><button class="primary" id="b-choices-retry">${esc(t("Try again"))}</button></div>
        <p class="small" style="margin-top:8px">${esc(t("You can also go on without choosing now: once your node is registered, Verify and Monitor/Vote/Optimize let you choose, and change it, at any time."))}</p>`;
      $("#b-choices-retry").onclick = () => { $("#choices-card").innerHTML = loadingHtml(t("Reading the models and the hosts from the network…")); load(); };
      // A network that does not answer must never hold the setup up.
      $("#b-next").disabled = false;
    }
  }

  function hostOption(model, h, picked) {
    const own = data.total ? h.weight / data.total : 0;
    const by = h.delegatedBy === 1
      ? t("chosen by 1 host ({share} of the network)", { share: pct(h.delegatedShare) })
      : h.delegatedBy
        ? t("chosen by {n} hosts ({share} of the network)", { n: h.delegatedBy, share: pct(h.delegatedShare) })
        : t("chosen by no other host yet");
    return `<label class="choice-host${picked ? " picked" : ""}">
        <input type="radio" name="to-${esc(model)}" value="${esc(h.address)}" ${picked ? "checked" : ""}>
        <span><code title="${esc(h.address)}">${esc(shortAddr(h.address))}</code>
        <span class="small">${esc(t("runs it, in this epoch · its own weight {own} of the network · {by}", { own: pct(own), by }))}${h.listed ? " · " + esc(t("on Gonka's own lists")) : ""}</span>
        ${hostRecordLine(h) ? `<span class="small choice-record">${esc(hostRecordLine(h))}</span>` : ""}</span>
      </label>`;
  }

  function paint() {
    const rates = choiceRates(data);
    const k = choiceKeeps(runs(), S.choices, data);
    const rows = data.counted.map((c) => {
      const ch = S.choices.find((x) => x.model === c.id) || {};
      const hosts = (data.byModel[c.id] || []).filter((h) => h.address !== self);
      // The host chosen, in plain sight; every other host that runs the model folded under one line.
      const list = (picked) => {
        const p = hosts.find((h) => h.address === picked);
        const others = hosts.filter((h) => h.address !== picked);
        return (p ? hostOption(c.id, p, true) : "") + (others.length
          ? `<details class="more choice-more"><summary>${esc(t("Pick another host ({n} more run {m})", { n: others.length, m: niceModel(c.id) }))}</summary><div class="choice-hosts">${others.map((h) => hostOption(c.id, h, false)).join("")}</div></details>`
          : "");
      };
      if (runs().includes(c.id)) {
        return `<div class="choice-model" data-model="${esc(c.id)}">
          <h3>${esc(niceModel(c.id))} <span class="pill ok">${esc(t("YOUR NODE RUNS IT"))}</span></h3>
          <p class="small">${esc(t("Nothing is taken for the model your node runs."))}</p>
          <label class="choice-opt"><input type="checkbox" data-own="${esc(c.id)}" ${ch.mode === "delegate" ? "checked" : ""}>
            <span>${esc(t("Also choose a host for it, as a safety net (recommended): if your node ever misses a Proof of Compute, it pays {d} instead of {n}. Many hosts do this.", { d: pct(rates.delegate), n: pct(rates.none) }))}</span></label>
          ${ch.mode === "delegate" ? `<div class="choice-hosts">${list(ch.to)}</div>` : ""}
        </div>`;
      }
      return `<div class="choice-model" data-model="${esc(c.id)}">
        <h3>${esc(niceModel(c.id))}</h3>
        <label class="choice-opt"><input type="radio" name="mode-${esc(c.id)}" value="delegate" ${ch.mode === "delegate" ? "checked" : ""} ${hosts.length ? "" : "disabled"}>
          <span><b>${esc(t("Delegate (recommended)"))}</b>: ${esc(t("a host that runs {m} checks its work for your node. It receives {d} of your reward. You keep {k}.", { m: niceModel(c.id), d: pct(rates.delegate), k: pct(1 - rates.delegate) }))}</span></label>
        ${ch.mode === "delegate" ? `<div class="choice-hosts">${list(ch.to)}</div>` : ""}
        <label class="choice-opt"><input type="radio" name="mode-${esc(c.id)}" value="refuse" ${ch.mode === "refuse" ? "checked" : ""}>
          <span><b>${esc(t("Refuse"))}</b>: ${esc(t("your node takes no part in {m}. {r} of your reward goes to Gonka's community pool. You keep {k}.", { m: niceModel(c.id), r: pct(rates.refuse), k: pct(1 - rates.refuse) }))}</span></label>
        <p class="small">${esc(t("Without a choice: {n} of your reward goes to Gonka's community pool, every epoch.", { n: pct(rates.none) }))}</p>
      </div>`;
    }).join("");
    $("#choices-card").innerHTML = `
      <div class="choices-total">
        <div class="big-figure">${esc(pct(k.keeps))}</div>
        <div><b>${esc(t("of its reward your node keeps with these choices"))}</b>
        <div class="small">${esc(t("Without any choice it would keep {w}. Every other host's choices are on the network too: almost all of them choose.", { w: pct(k.without) }))}</div></div>
      </div>
      ${rows}
      ${more("What does this mean?", `<p>${t("Gonka runs several AI models, and every host helps check the work done on all of them. A node runs only one, so for each of the others it either lets a host that runs it do the checking (delegate), or says it takes no part (refuse). A host you delegate to receives {d} of your reward for doing that job, and your node's say in checking that model goes to it, so don't all pick the same few hosts. What is taken when you refuse, or don't choose, is not shared with other hosts: it goes to Gonka's community pool. Your choices are public on the network, like every host's.", { d: pct(rates.delegate) })}</p>
        <p>${esc(t("GNOT sends your choices right after your node is registered, in the launch step, signed with your wallet on this computer. It costs about 0.0001 GNK. You can change them later in Monitor/Vote/Optimize."))}</p>`)}`;
    // Wire: delegate/refuse per model, the host picked, the safety net on the model it runs.
    document.querySelectorAll("#choices-card input[name^='mode-']").forEach((el) => el.onchange = () => {
      const model = el.name.slice(5), ch = S.choices.find((x) => x.model === model);
      ch.mode = el.value;
      if (ch.mode === "delegate" && !ch.to) ch.to = pickDelegate(model, data, self);
      paint(); saveSession();
    });
    document.querySelectorAll("#choices-card input[name^='to-']").forEach((el) => el.onchange = () => {
      const ch = S.choices.find((x) => x.model === el.name.slice(3));
      ch.to = el.value; paint(); saveSession();
    });
    document.querySelectorAll("#choices-card input[data-own]").forEach((el) => el.onchange = () => {
      const ch = S.choices.find((x) => x.model === el.dataset.own);
      ch.mode = el.checked ? "delegate" : "off";
      if (el.checked && !ch.to) ch.to = pickDelegate(ch.model, data, self);
      paint(); saveSession();
    });
    $("#b-next").disabled = false;
  }

  $("#b-next").onclick = () => {
    markDone(STEP.choices); saveSession(); go(STEP.review);
  };
  load();
};

/**
 * Send the choices made on "Other models", signed with the wallet. Only what
 * the chain does not hold yet is sent (keys.setModelChoices). A delegate that
 * no longer runs the model, or left the epoch, is swapped for GNOT's next
 * suggestion first, since the chain would count it as no choice.
 * Returns a short note for the launch line.
 */
async function sendModelChoices() {
  const wanted = (S.choices || []).filter((c) => c.mode === "delegate" || c.mode === "refuse");
  if (!wanted.length) return { note: t("nothing chosen") };
  let data = null;
  try { data = await api("modelChoices"); } catch (_) { /* send as chosen */ }
  let swapped = 0;
  if (data) for (const c of wanted) {
    if (c.mode !== "delegate") continue;
    const still = (data.byModel[c.model] || []).some((h) => h.address === c.to);
    if (!still) { const next = pickDelegate(c.model, data, S.wallet.address); if (next) { c.to = next; swapped++; } }
  }
  const r = await api("setModelChoices", {
    keyName: S.wallet.name, passphrase: S.wallet.passphrase, address: S.wallet.address,
    choices: wanted, seedApiUrl: S.seed || S.K.seedNodes[0]
  });
  S.choicesSent = true; saveSession();
  return { note: r.skipped ? t("already on the network") : swapped ? t("sent; {n} host(s) swapped for one still running the model", { n: swapped }) : t("sent, on the network"), data };
}

/* --- 9 Review ------------------------------------------------------- */
RENDER.review = () => {
  stage(`
    ${header("Step 9", "Review and write the configuration", `
      This is exactly what the wizard will place on your server. The security hardening
      (locking internal ports to localhost) is applied automatically.`)}
    <div class="card">
      ${tiles([
        { label: "Model", value: esc(S.models.map((m) => m.split("/").pop()).join(", ") || "—") },
        { label: "Your node's address", value: esc(S.net.host ? `${S.net.scheme === "https" ? "https" : "http"}://${S.net.host}:${S.net.scheme === "https" ? 8443 : 8000}` : "—") },
        { label: "Setup", value: esc((() => {
          // "2 × B200 nvfp4" rather than the file's name, when the first step knows the file.
          const f = S.chosenConfigFile || "";
          const r = (S.readyRows || []).find((x) => x.file === f);
          if (r && r.gpuCount) {
            const v = new RegExp(`${r.gpuClass}-(.+)\\.json$`, "i").exec(f);
            // A whole server picked on the model step: the same file, run once for every set of GPUs.
            const w = S.chosenWhole;
            return w ? `${w.count} × ${r.gpuClass}${v ? " " + v[1] : ""} · ${t("{n} copies at once", { n: w.count / w.per })}`
              : `${r.gpuCount} × ${r.gpuClass}${v ? " " + v[1] : ""}`;
          }
          return f.replace(/^node-config-|\.json$/g, "") || "—";
        })()) }
      ])}
      ${more("The settings file (config.env)", `
        <p class="small">${esc(t("Made from your answers in the earlier steps. To change it, change those steps, or edit it here by hand."))}</p>
        <div id="env-box"><pre class="preview mono" id="pv-env">generating…</pre></div>
        <div class="btn-row" style="margin-top:8px"><button id="b-edit-env">${esc(t("Edit it by hand (advanced)"))}</button></div>`)}
      ${more("The model settings (node-config.json)", `
        <pre class="preview mono" id="pv-node">${esc(S.nodeConfigText)}</pre>
        <div class="btn-row" style="margin-top:8px"><button id="b-edit-node">${esc(t("Change it"))}</button></div>
        <p class="small">${esc(t("It is changed on the Model step, under \"Edit the configuration\". This takes you there."))}</p>`)}
    </div>
    <div id="seed-warn"></div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button class="primary" id="b-write">Write to server & continue</button>
    </div>`);
  $("#b-back").onclick = () => go(STEP.choices);

  let envText = "";
  (async () => {
    // Never invent a new KEY_NAME if the server already has one: a different
    // name means a SECOND operational key gets created and the first is
    // orphaned. Prefer, in order: what's on the server → this session → new.
    if (!S.serverKeyName) {
      try {
        const existing = await api("serverKeyName");
        if (existing) {
          S.serverKeyName = existing;
          logLine(`\nReusing the server's existing operational key name: ${existing}\n`);
        }
      } catch (_) {}
    }
    // Which of Gonka's public nodes answer this SERVER, fastest first: the chain
    // node downloads its first file from one, and a node that answers this
    // computer may not answer the server (deploy.reachableSeeds).
    if (!S.serverSeeds) {
      try {
        S.serverSeeds = await api("reachableSeeds");
        if (S.serverSeeds.length) logLine(`\nPublic Gonka nodes that answer your server, fastest first: ${S.serverSeeds.join(", ")}\n`);
      } catch (_) { S.serverSeeds = null; }
    }
    if (S.serverSeeds && !S.serverSeeds.length && $("#seed-warn")) {
      $("#seed-warn").innerHTML = `<div class="warn-banner">${esc(t("None of Gonka's public nodes answered your server just now, and the chain node needs one to start. Check that the server can reach the internet, then come back to this step."))}</div>`;
    }
    const answers = {
      seeds: S.serverSeeds && S.serverSeeds.length ? S.serverSeeds : undefined,
      keyName: S.serverKeyName || ("node-" + Math.floor(100000 + Math.random() * 900000)),
      // The server's own key gets a password of its own, made here at random:
      // the node reads it from config.env by itself, nobody ever types it, and
      // the wallet's passphrase never goes to the server. A server whose
      // config.env already holds one keeps it (deploy.writeConfigs).
      keyringPassword: S.serverKeyringPassword || (S.serverKeyringPassword = newServerPassword()),
      mode: S.net.scheme,
      host: S.net.host,
      accountPubkey: S.wallet.pubkey,
      ssl: S.net.scheme === "https" ? {
        method: "auto", domain: S.net.domain, email: S.net.email,
        dnsProviderId: S.net.dnsProviderId, dnsEnv: S.net.dnsEnv, jwtSecret: S.net.jwtSecret
      } : undefined
    };
    if (!S.serverKeyName) S.serverKeyName = answers.keyName; else answers.keyName = S.serverKeyName;
    let template = "";
    try { template = await api("readRepoFile", { rel: "config.env.template" }); } catch (_) {}
    envText = await api("genEnv", { answers, templateText: template });
    S.configEnvText = envText;
    // Hide the passphrase in the preview only.
    if ($("#pv-env")) $("#pv-env").textContent = maskEnv(envText);
  })();

  // The keyring password never shows; these three lines must match the wallet,
  // the key on the server and that password, or the node will not start.
  const KEEP_LINES = ["KEY_NAME", "KEYRING_PASSWORD", "ACCOUNT_PUBKEY"];
  const lineOf = (text, key) => String(text).split(/\r?\n/).find((l) => new RegExp(`^\\s*(export\\s+)?${key}=`).test(l)) || "";
  function maskEnv(text) { return String(text).replace(/(KEYRING_PASSWORD=)[^\s#]+/, "$1••••••••"); }
  $("#b-edit-node").onclick = () => { S.openModelEditor = true; go(STEP.model); };
  $("#b-edit-env").onclick = () => {
    if (!S.configEnvText) return;
    $("#env-box").innerHTML = `
      <div class="warn-banner">${esc(t("Only change what you understand. Leave the KEY_NAME, KEYRING_PASSWORD and ACCOUNT_PUBKEY lines as they are: they must match your wallet and the key on your server, or the node will not start."))}</div>
      <textarea id="f-env" class="mono" rows="16" spellcheck="false"></textarea>`;
    $("#f-env").value = maskEnv(S.configEnvText);
    $("#b-edit-env").remove();
  };
  // What will be written: the generated file, or the one edited by hand with its password put back.
  function envToWrite() {
    const box = $("#f-env");
    if (!box) return S.configEnvText;
    const masked = maskEnv(S.configEnvText);
    for (const key of KEEP_LINES) {
      if (lineOf(box.value, key) !== lineOf(masked, key)) {
        alert(t("Leave the {key} line as it is: it must match your wallet and the key on your server.", { key }));
        return null;
      }
    }
    const real = lineOf(S.configEnvText, "KEYRING_PASSWORD"), shown = lineOf(masked, "KEYRING_PASSWORD");
    return box.value.split(/\r?\n/).map((l) => (l === shown ? real : l)).join("\n");
  }

  $("#b-write").onclick = async () => {
    if (!S.configEnvText) return;
    if ($("#problem-box")) $("#problem-box").innerHTML = "";
    const configEnv = envToWrite();
    if (configEnv === null) return;
    S.configEnvText = configEnv;
    try {
      setBusy(true, "Hardening ports & writing configuration…");
      await api("hardenPorts");
      await api("writeConfigs", { configEnv, nodeConfigJson: S.nodeConfigText });
      toast("Configuration written to the server.");
      markDone(STEP.review);
      if (onStep("review")) go(STEP.weights);
    } catch (e) { markError(STEP.review); stepProblem("review", null, { at: t("Review config"), message: e.message, retry: () => $("#b-write") && $("#b-write").click() }); }
    finally { setBusy(false); }
  };
};

/* --- 8 Weights ------------------------------------------------------- */
RENDER.weights = () => {
  // The model has to be on the server before the node is launched: no skipping
  // ahead. A setup picked up again has it already (the step is marked done).
  const have = S.weightsDone || doneSteps.has(STEP.weights);
  stage(`
    ${header("Step 10", "Download model weights", `
      Your node needs the model files (hundreds of GB) before it can serve inference.
      This can take a while, depending on your server's connection — you can leave it running.`)}
    ${pocNoteHtml()}
    <div class="card">
      <p>Models to download: ${S.models.map((m) => `<code>${esc(m)}</code>`).join(", ") || "<i>none detected</i>"}</p>
      <p class="hint">Downloads go to the server's shared cache and resume automatically if interrupted.</p>
    </div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button class="primary" id="b-dl" ${S.models.length ? "" : "disabled"}>${S.weightsDone ? "Download again" : "Start download"}</button>
      <span class="spacer"></span>
      <span class="small" id="weights-gate"${have ? " hidden" : ""}>${esc(t("Continue opens once the model is on your server."))}</span>
      <button id="b-skip"${have ? "" : " disabled"}>Continue</button>
    </div>`);
  $("#b-back").onclick = () => go(STEP.review);
  $("#b-skip").onclick = () => { if (!(S.weightsDone || doneSteps.has(STEP.weights))) return; markDone(STEP.weights); go(STEP.deploy); };
  $("#b-dl").onclick = async () => {
    if ($("#problem-box")) $("#problem-box").innerHTML = "";
    try {
      setBusy(true, "Downloading model weights…");
      $("#b-dl").disabled = true;
      await api("downloadWeights", { models: S.models });
      S.weightsDone = true;
      toast("All model weights downloaded.");
      markDone(STEP.weights);
      if (onStep("weights")) RENDER.weights();
    } catch (e) {
      markError(STEP.weights);
      stepProblem("weights", null, { at: t("Model weights"), message: e.message, retry: () => $("#b-dl") && $("#b-dl").click() });
      if (onStep("weights") && $("#b-dl")) $("#b-dl").disabled = false;
    }
    finally { setBusy(false); }
  };
};

/* --- 9 Deploy -------------------------------------------------------- */
/* Something on the server failed: say where, in plain words, with the details
   folded away; "Try again" runs the step again (it skips what is done), and
   "Copy the details" copies the error with the server's state (containers,
   the chain node's log, disk, which public nodes answer it), ready to paste
   into the Gonka Discord or one's own AI. No secret is ever in it. */
function showProblem(box, { at, message, retry }) {
  if (!box) box = $("#problem-box");
  if (!box && $("#stage")) {
    box = document.createElement("div");
    box.id = "problem-box";
    const rows = $("#stage").querySelectorAll(".btn-row");
    const last = rows[rows.length - 1];
    if (last) last.parentNode.insertBefore(box, last); else $("#stage").appendChild(box);
  }
  if (!box) return alert(message);
  const text = String(message || "");
  const cut = text.indexOf("\n\n");
  const head = cut > 0 ? text.slice(0, cut) : text.split("\n")[0];
  const rest = cut > 0 ? text.slice(cut + 2) : text.split("\n").slice(1).join("\n");
  // A few lines that say what to do (a command to run) are shown as they are;
  // only a long log is folded away under "Details".
  const brief = rest.length <= 600 && rest.split("\n").length <= 8;
  box.innerHTML = `
    <div class="card problem-card">
      <h3>${esc(at ? t("Stopped at: {step}", { step: at }) : t("Something went wrong"))}</h3>
      <p>${esc(head)}</p>
      ${!rest.trim() ? "" : brief
        ? `<pre class="preview mono" style="white-space:pre-wrap">${esc(rest.trim())}</pre>`
        : more("Details", `<pre class="preview mono" style="white-space:pre-wrap">${esc(rest)}</pre>`)}
      <div class="btn-row" style="margin-top:10px">
        ${retry ? `<button class="primary" id="b-problem-retry">${esc(t("Try again"))}</button>` : ""}
        <button id="b-problem-copy">${esc(t("Copy the details"))}</button>
      </div>
      <p class="small">${esc(t("\"Copy the details\" copies what went wrong with your server's state, ready to paste into the Gonka Discord or your own AI. You can also look yourself: the command line under the activity log runs commands on your server, for example: docker compose ps"))}</p>
    </div>`;
  if (retry) $("#b-problem-retry").onclick = retry;
  $("#b-problem-copy").onclick = async () => {
    const b = $("#b-problem-copy");
    b.disabled = true; b.textContent = t("Reading your server…");
    let server = "";
    try { server = await api("diagnostics"); } catch (err) { server = "(couldn't read the server: " + err.message + ")"; }
    // Nothing secret leaves: the wallet passphrase never appears, even by accident.
    const hide = (x) => [S.wallet && S.wallet.passphrase, S.ssh && S.ssh.password, S.ssh && S.ssh.passphrase]
      .filter((p) => p && p.length >= 4).reduce((acc, p) => acc.split(p).join("[hidden]"), String(x));
    const report = hide([
      `GNOT ${(S.update && S.update.current) || ""}, Gonka Host Setup, step: ${at || "?"}`,
      "", "## What GNOT said", text, "", server
    ].join("\n"));
    try { await navigator.clipboard.writeText(report); }
    catch (_) { const ta = document.createElement("textarea"); ta.value = report; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
    b.disabled = false; b.textContent = t("Copied ✓");
    setTimeout(() => { if (document.contains(b)) b.textContent = t("Copy the details"); }, 2500);
  };
  box.scrollIntoView({ block: "nearest" });
}

RENDER.deploy = () => {
  const tasks = [
    { id: "pull",    label: "Download Gonka software (Docker images)" },
    { id: "core",    label: "Start the blockchain core (tmkms + chain node)" },
    { id: "warm",    label: "Create the server's operational key" },
    { id: "register",label: "Register your host on the network" },
    { id: "grant",   label: "Grant permissions (signed on this computer)" },
    { id: "choices", label: "Send your choice for the other models (signed on this computer)" },
    { id: "launch",  label: "Launch the full node (API + ML node)" }
  ];
  stage(`
    ${header("Step 11", "Launch and register", `
      The wizard now runs the official launch sequence, in the exact order Gonka requires.
      Watch the activity log below for details.`)}
    <div class="info-banner">${t("<b>This step takes a while: it can take about an hour.</b> Most of it is downloading Gonka's software, several GB, and starting the chain node. You can leave it running: each line below turns green as it finishes, and the clock in the activity log shows it is still working.")}</div>
    ${pocNoteHtml()}
    <div class="card">${tasks.map((tk) => `
      <div class="task" id="task-${tk.id}">
        <span class="t-led"></span><span class="t-label">${esc(t(tk.label))}</span><span class="t-note"></span>
      </div>`).join("")}</div>
    <div id="deploy-extra"></div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button class="primary" id="b-run">Run launch sequence</button>
      <span class="spacer"></span>
      <button id="b-next" ${S.launched ? "" : "disabled"}>Continue</button>
    </div>`);
  $("#b-back").onclick = () => go(STEP.weights);
  $("#b-next").onclick = () => { if (!S.launched) return; markDone(STEP.deploy); go(STEP.collateral); };   // -> Collateral
  if (S.launched) tasks.forEach((tk) => set(tk.id, "done"));
  else tasks.forEach((tk) => paint(tk.id));       // a sequence still running, or stopped: as far as it got
  if (S.warmPending) S.warmPending();              // the server key's phrase, still waiting to be written down

  // Each line's state is kept in S.tasks, not only on the page. Someone can
  // look back at an earlier page while the sequence runs: it used to stop
  // right there (the line it wanted to tick was gone, which threw), and the
  // page then showing was marked red. Now it carries on, and this page shows
  // where it is when it is opened again.
  function paint(id) {
    const st = S.tasks && S.tasks[id];
    const el = st && onStep("deploy") && $("#task-" + id);
    if (!el) return;
    el.className = "task " + st.cls;
    if (st.note !== undefined) el.querySelector(".t-note").textContent = st.note;
  }
  function set(id, cls, note) {
    S.tasks = S.tasks || {};
    S.tasks[id] = { cls, note: note !== undefined ? note : (S.tasks[id] || {}).note };
    paint(id);
  }

  $("#b-run").onclick = async () => {
    $("#b-run").disabled = true;
    $("#deploy-extra").innerHTML = "";
    S.tasks = {};
    tasks.forEach((tk) => { const el = $("#task-" + tk.id); if (el) { el.className = "task"; el.querySelector(".t-note").textContent = ""; } });
    try {
      setBusy(true, "Checking image compatibility…");
      set("pull", "running");
      // Fail fast on an architecture mismatch instead of pulling gigabytes and
      // then dying — or worse, starting a chain node that immediately exits.
      try {
        const pre = await api("archPreflight");
        if (pre && pre.bad && pre.bad.length) {
          const list = pre.bad.map((b) => `• ${b.image} — published for: ${b.archs.join(", ")}`).join("\n");
          throw new Error(
            `This server is ${pre.arch}, but Gonka hasn't published ${pre.arch} builds of the images this ` +
            `release needs:\n\n${list}\n\n` +
            `That's an upstream packaging problem, not something this wizard can work around — the node ` +
            `cannot run here until those images are published for ${pre.arch}. Ask in the Gonka Discord ` +
            `whether an ${pre.arch} build is available or coming.`);
        }
      } catch (e) {
        if (/hasn't published/.test(e.message)) throw e;   // real mismatch
        // otherwise the check itself failed (offline etc.) — carry on
      }
      setBusy(true, "Pulling Docker images…");
      await api("pull");
      set("pull", "done");

      setBusy(true, "Starting core services…");
      set("core", "running");
      S.coreProgress = (what) => set("core", "running", what);
      try { await api("startCore"); } finally { S.coreProgress = null; }
      set("core", "done");

      setBusy(true, "Creating operational key…");
      set("warm", "running");
      const warm = await api("createWarmKey");
      S.warm = warm;
      set("warm", "done", warm.existed ? "already existed — kept" : "created");
      if (!warm.existed && warm.mnemonic) {
        await warmMnemonicNotice(warm);
      }

      setBusy(true, "Registering your host…");
      set("register", "running");
      // Sign the registration with the user's own wallet. Fully automatic —
      // no button, no question.
      const walletRegister = async () => {
        set("register", "running", "signing with your wallet");
        const consensusKey = await api("getConsensusKey");
        const publicUrl = (S.net.scheme === "https" ? "https://" : "http://") + S.net.host + ":" + (S.net.scheme === "https" ? 8443 : 8000);
        await api("manualRegister", {
          keyName: S.wallet.name, passphrase: S.wallet.passphrase,
          publicUrl, consensusKey, seedApiUrl: S.seed || S.K.seedNodes[0], chainId: S.K.chainId
        });
      };
      // Is the record REALLY on the chain? The seed answers 200 "successful"
      // even when it creates nothing, so only the chain itself counts.
      const wantUrl = (S.net.scheme === "https" ? "https://" : "http://") + S.net.host +
        ":" + (S.net.scheme === "https" ? 8443 : 8000);
      const onChain = async (tries, delayMs) => {
        for (let i = 0; i < tries; i++) {
          try {
            const p = await api("participant", { seed: S.seed || S.K.seedNodes[0], address: S.wallet.address });
            const pd = p && (p.participant || p);
            // Must point at THIS server: on a re-run from a new machine an old
            // record still exists, and accepting it would leave the network
            // sending work to the previous address.
            const url = pd && (pd.inferenceUrl || pd.inference_url);
            if (pd && (pd.address || pd.status) && (!url || url === wantUrl)) return true;
          } catch (_) {}
          await new Promise((r) => setTimeout(r, delayMs));
        }
        return false;
      };
      const reg = await api("registerHost");
      if (!reg.ok && !reg.needsManualFallback) {
        throw new Error("Registration failed. Log tail:\n" + reg.output.slice(-500));
      }
      if (reg.needsManualFallback) {
        toast(reg.deprecated
          ? "The network no longer registers hosts for them — signing the registration with your wallet instead (automatic)."
          : "Standard registration hit a known edge case — signing with your wallet instead (automatic).");
        await walletRegister();
      }
      if (await onChain(5, 5000)) {
        set("register", "done", reg.alreadyRegistered ? "was already registered" : "confirmed on-chain");
        S.registered = true;
      } else if (!reg.needsManualFallback) {
        // Seed said yes, chain says no — do it ourselves, then re-verify.
        toast("The network reported success but no record appeared — registering with your wallet instead (automatic)…");
        await walletRegister();
        if (await onChain(6, 5000)) {
          set("register", "done", "confirmed on-chain (signed with your wallet)");
          S.registered = true;
        } else {
          throw new Error("Registration was submitted twice (seed + your wallet) but the chain still doesn't show your participant record. Check the activity log for the transaction output.");
        }
      } else {
        throw new Error("Registration was signed and sent, but the chain doesn't show your participant record yet. Press \"Run launch sequence\" again in a minute — it skips everything already done.");
      }

      setBusy(true, "Granting permissions with your wallet…");
      set("grant", "running");
      await api("grant", {
        keyName: S.wallet.name, passphrase: S.wallet.passphrase,
        warmAddress: S.warm.address, seedApiUrl: S.seed || S.K.seedNodes[0],
        granterAddress: S.wallet.address
      });
      set("grant", "done");
      S.granted = true;

      // The choice for the other models: Gonka takes it only now, from a
      // registered host. A failure here must not stop the node: Verify shows
      // it and sends it again.
      setBusy(true, "Sending your choice for the other models…");
      set("choices", "running");
      try {
        const r = await sendModelChoices();
        set("choices", "done", r.note);
      } catch (e) {
        S.choicesSent = false;
        set("choices", "err", t("not sent yet: Verify sends it again"));
        logLine("\n" + t("Couldn't send your choice for the other models") + ": " + e.message + "\n", "stderr");
      }

      setBusy(true, "Launching the full node…");
      set("launch", "running");
      await api("launchAll");
      set("launch", "done");
      S.launched = true;
      if (onStep("deploy") && $("#b-next")) $("#b-next").disabled = false;
      markDone(STEP.deploy);
      toast("Node launched. Continue to verification.");
    } catch (e) {
      markError(STEP.deploy);
      const failed = Object.keys(S.tasks || {}).find((k) => S.tasks[k].cls === "running");
      if (failed) set(failed, "err");
      const at = failed ? t((tasks.find((x) => x.id === failed) || {}).label || "") : "";
      stepProblem("deploy", $("#deploy-extra"), { at, message: e.message, retry: () => $("#b-run") && $("#b-run").click() });
      if (onStep("deploy") && $("#b-run")) $("#b-run").disabled = false;
    } finally { setBusy(false); }
  };

  function warmMnemonicNotice(warm) {
    return new Promise((resolve) => {
      // Shown on this step's page only. If another page is showing, it waits
      // until this one is opened again (RENDER.deploy calls S.warmPending).
      const show = () => {
        const box = onStep("deploy") && $("#deploy-extra");
        if (!box) return false;
        box.innerHTML = `
        <div class="card">
          <h3>Server key backup phrase</h3>
          <p class="hint">The server got its own small operational key (address <code>${esc(warm.address)}</code>).
          Its recovery phrase is below — write it down too, then continue. It will not be shown again.</p>
          <div class="mnemonic-box">${warm.mnemonic.split(/\s+/).map((w, i) =>
            `<span class="word"><span class="idx">${i + 1}</span>${esc(w)}</span>`).join("")}</div>
          <div class="btn-row"><button class="primary" id="b-warm-ok">I wrote it down — continue</button></div>
        </div>`;
        $("#b-warm-ok").onclick = () => { S.warmPending = null; if ($("#deploy-extra")) $("#deploy-extra").innerHTML = ""; resolve(); };
        return true;
      };
      S.warmPending = show;
      if (!show()) toast(t("The launch is waiting for you on the Launch & register page: the server key's backup phrase is shown there, to write down."));
    });
  }
};

/* A participant's status in words: the chain's own record says "ACTIVE", and
   Gonka's /v2/participants answers the same as a number (participant.proto's
   ParticipantStatus), which showed as a bare "1". */
function participantStatus(v) {
  const names = { 0: "Unspecified", 1: "Active", 2: "Inactive", 3: "Invalid", 4: "Ramping", 5: "Unconfirmed" };
  const n = typeof v === "number" || /^\d+$/.test(String(v)) ? names[Number(v)] : null;
  const word = n || (v ? String(v).replace(/^PARTICIPANT_STATUS_/, "").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : "—");
  return word === "—" ? word : t(word);
}

/* --- 10 Verify ------------------------------------------------------- */
RENDER.verify = () => {
  if (S.syncPoll) { clearInterval(S.syncPoll); S.syncPoll = null; }
  stage(`
    ${header("Step 13", "Setup is done — now it just runs", `
      Everything is installed, configured and registered. Nothing below needs
      you to do anything: this page watches your node until it is fully ready
      and tells you exactly what it is doing.`)}
    <div class="info-banner">
      ${t("<b>You can leave this running and walk away.</b> The steps below finish on their own — the slow one is the network snapshot, which can take up to an hour. Your node only needs to stay switched on.")}
    </div>
    ${pocNoteHtml()}
    <div class="card">
      <h3>${t("This is you on the network")}</h3>
      <p class="small">${t("Your wallet address is your identity everywhere on Gonka. On every dashboard and list, this is the name to look for:")}</p>
      ${copyLine(S.wallet.address || "—", "v-addr")}
      <div class="btn-row" style="margin-top:6px">
        <button id="b-dash-own">${t("Your node in Monitor/Vote/Optimize")}</button>
      </div>
      ${more("Where can I follow it?", `<p>${t("Monitor/Vote/Optimize, in this app, follows your node from here on: its weight, rewards, how well it worked each epoch and its GNK.")}</p>`)}
    </div>
    <div class="card" id="v-card">${loadingHtml(t("Checking…"))}</div>
    <div class="card" id="fee-card">${loadingHtml(t("Checking…"))}</div>
    <div class="card" id="choices-v">${loadingHtml(t("Checking…"))}</div>
    <div class="card">
      <p class="need-note" style="margin-top:0">${t("Keep the server switched on. If you stop it, your node drops out and has to catch up again — and it earns nothing while it is off.")}</p>
      ${more("What each line means", `<ul>
        <li><b>${t("Network snapshot")}</b> — ${t("your node copies a recent picture of the blockchain instead of replaying years of history. The slowest part, and it pauses near the end while it saves everything to disk. That pause is normal.")}</li>
        <li><b>${t("Catching up")}</b> — ${t("replaying the last few thousand blocks to reach the network's current position. Usually a minute or two.")}</li>
        <li><b>${t("Registered")}</b> — ${t("your wallet address is recorded on the chain as this server. Already done.")}</li>
        <li><b>${t("Proof of Compute")}</b> — ${t("about every 23 hours the network asks every node to prove its GPUs work. This is what earns your weight. The countdown at the top of the window shows when the next one starts.")}</li>
        <li><b>${t("Earning")}</b> — ${t("once a round is passed your node joins the active list and is paid for the work it does. Rewards are settled at the end of each roughly 23-hour epoch.")}</li>
      </ul>`)}
    </div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <button id="b-re">Check again</button>
      <span class="spacer"></span>
      <span class="small" id="verify-gate"${verifyOpen() ? " hidden" : ""}>${esc(t("Continue opens once your node is ready: caught up, registered, and its GPUs and model ready."))}</span>
      <button class="primary" id="b-next"${verifyOpen() ? "" : " disabled"}>Continue</button>
    </div>`);
  $("#b-back").onclick = () => { if (S.syncPoll) { clearInterval(S.syncPoll); S.syncPoll = null; } go(STEP.collateral); };
  // No way on to "Finished" while this page is still watching the node get ready.
  $("#b-next").onclick = () => { if (!verifyOpen()) return; if (S.syncPoll) { clearInterval(S.syncPoll); S.syncPoll = null; } markDone(STEP.verify); go(STEP.done); };
  $("#b-re").onclick = check;
  wireCopy();
  $("#b-dash-own").onclick = () => showMonitor(S.wallet.address);
  check();

  // Live sync meter: a fresh node must catch up with the chain before its API
  // can start — and registration only lands once the API is up. Showing the
  // node crawling toward the network tip (with an ETA) turns a silent
  // 30-60 minute wait into something a person can actually watch.
  let lastSample = null;

  /**
   * Register by signing the transaction with the cold wallet on this computer,
   * instead of asking the seed node to do it. The seed's /v1/participants
   * returns 200 "registration successful" even in cases where no participant
   * record is ever created, so this is the reliable path when the record
   * doesn't show up on-chain.
   */
  async function selfRegister() {
    if (S.selfRegTried || !S.connected) return;
    if (!S.wallet.passphrase || !S.wallet.name) {
      logLine("\n" + t("Can't self-register: the wallet is locked. Go back to the Wallet step and re-enter your passphrase.") + "\n", "stderr");
      return;
    }
    S.selfRegTried = true;
    try {
      setBusy(true, "Registering with your own wallet…");
      toast(t("The seed node reported success but no record appeared — signing the registration with your wallet instead…"));
      const consensusKey = await api("getConsensusKey");
      const publicUrl = (S.net.scheme === "https" ? "https://" : "http://") + S.net.host +
        ":" + (S.net.scheme === "https" ? 8443 : 8000);
      await api("manualRegister", {
        keyName: S.wallet.name, passphrase: S.wallet.passphrase,
        publicUrl, consensusKey, seedApiUrl: S.seed || S.K.seedNodes[0], chainId: S.K.chainId
      });
      toast(t("Registration transaction sent from your wallet."));
      setTimeout(check, 6000);
    } catch (e) {
      logLine("\n" + t("Self-registration failed") + ": " + e.message + "\n", "stderr");
    } finally { setBusy(false); }
  }

  function startSyncMeter() {
    if (S.syncPoll) return;
    // One read at a time (a busy server can take longer than the ten seconds
    // between reads), and one that fails does not wipe what the last one showed.
    let lastGood = null, reading = false;
    const tick = async () => {
      const el = $("#sync-meter");
      if (!el) { clearInterval(S.syncPoll); S.syncPoll = null; return; }
      if (reading) return;
      reading = true;
      try {
        const [local, net] = await Promise.all([
          api("nodeSync"),
          api("chainHeight", { seed: S.seed || S.K.seedNodes[0] })
        ]);
        const now = Date.now();
        const sn = local.snapshot;
        // Remember the snapshot facts — once block sync starts the log line is
        // gone, but the finished step should still show what it accomplished.
        if (sn && sn.total) S.snapDone = { total: sn.total, atHeight: sn.atHeight };

        // Palette comes from the stylesheet so the meter can never drift from
        // the rest of the UI (greyscale for progress, colour only for status).
        const bar = (pct, colour = "var(--accent)") => `
          <div style="background:var(--wash-strong); border-radius:6px; height:12px; overflow:hidden; margin:6px 0">
            <div style="background:${colour}; height:100%; width:${pct}%"></div>
          </div>`;
        const eta = (remaining, perSec) => {
          if (!(perSec > 0)) return "";
          const secs = remaining / perSec;
          const h = Math.floor(secs / 3600), m2 = Math.round((secs % 3600) / 60);
          return ` · ${t("about {eta} left", { eta: h ? `${h}h ${m2}m` : `${m2}m` })}`;
        };
        // One row per stage: done / active / waiting — so it's always obvious
        // what finished and what is happening now.
        const row = (state, title, detail) => {
          const icon = state === "done" ? "✓" : state === "active" ? "●" : "○";
          const colour = state === "done" ? "var(--green)" : state === "active" ? "var(--accent)" : "var(--muted)";
          return `
            <div style="display:flex; gap:10px; padding:8px 0; border-bottom:1px solid var(--line)">
              <span style="color:${colour}; font-weight:700; line-height:1.4">${icon}</span>
              <div style="flex:1; min-width:0">
                <div style="${state === "waiting" ? "opacity:.55" : ""}">${title}</div>
                ${detail ? `<div class="small">${detail}</div>` : ""}
              </div>
            </div>`;
        };

        const inSnapshot = local.height === 0;
        const behind = inSnapshot ? null : Math.max(0, net.height - local.height);
        const synced = !inSnapshot && (!local.catchingUp || behind < 20);

        /* --- stage 1: snapshot --- */
        let s1;
        if (inSnapshot && sn && sn.total) {
          const pct = Math.min(99.9, (sn.chunk / sn.total) * 100);
          let e = "";
          if (lastSample && lastSample.chunk != null && sn.chunk > lastSample.chunk) {
            e = eta(sn.total - sn.chunk, (sn.chunk - lastSample.chunk) / ((now - lastSample.t) / 1000));
          }
          lastSample = { chunk: sn.chunk, t: now };
          // The final pieces write the whole restored state to disk: no
          // percentage moves for many minutes, which reads as a freeze. So it
          // becomes its own stage, with a bar that keeps moving, how long it
          // has been at it, and how much it has written so far, growing.
          const finishing = sn.chunk >= sn.total - 2;
          if (!finishing) {
            S.snapWrite = null;
            s1 = row("active", t("Downloading the network snapshot"),
              bar(pct) + `<span class="mono">${pct.toFixed(1)}% · ${t("piece")} ${sn.chunk.toLocaleString()} / ${sn.total.toLocaleString()}${e}</span>`);
          } else {
            const w = S.snapWrite || (S.snapWrite = { since: now, bytes: null, t: null, rate: null });
            if (sn.writtenBytes) {
              if (w.bytes != null && sn.writtenBytes > w.bytes && now > w.t) w.rate = (sn.writtenBytes - w.bytes) / ((now - w.t) / 1000);
              w.bytes = sn.writtenBytes; w.t = now;
            }
            const gb = (b) => (b / 1e9).toLocaleString(window.I18N.lang(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
            const mins = Math.max(1, Math.round((now - w.since) / 60000));
            const facts = [
              w.bytes ? t("{gb} GB written so far", { gb: gb(w.bytes) }) : null,
              w.rate ? t("about {mb} MB a second", { mb: Math.round(w.rate / 1e6).toLocaleString(window.I18N.lang()) }) : null,
              t(mins === 1 ? "working on it for 1 minute" : "working on it for {n} minutes", { n: mins })
            ].filter(Boolean).join(" · ");
            s1 = row("active", t("Writing the network's state to disk"),
              `<div class="bar-busy" aria-hidden="true"><i></i></div>` +
              `<span class="mono">${esc(facts)}</span>` +
              `<div class="snap-steps">
                <span class="done">✓ ${esc(t("All {n} pieces downloaded", { n: sn.total.toLocaleString() }))}</span>
                <span class="now">● ${esc(t("Writing them into the node's database"))}</span>
                <span>○ ${esc(t("Then it starts following new blocks"))}</span>
              </div>` +
              `<div>${esc(t("This last part shows no percentage and usually takes 10 to 30 minutes. It moves on by itself; there is nothing to do."))}</div>`);
          }
        } else if (inSnapshot) {
          s1 = row("active", t("Looking for a network snapshot"), t("Your node is starting up and finding peers."));
        } else {
          s1 = row("done", t("Network snapshot downloaded"),
            S.snapDone
              ? t("{n} pieces · snapshot of block {h}", { n: S.snapDone.total.toLocaleString(), h: S.snapDone.atHeight.toLocaleString() })
              : t("Complete"));
        }

        /* --- stage 2: catching up --- */
        let s2;
        if (inSnapshot) {
          s2 = row("waiting", t("Catching up with the network"), "");
        } else if (synced) {
          s2 = row("done", t("Caught up with the network"),
            t("Block {h} — level with the network", { h: local.height.toLocaleString() }));
        } else {
          let e = "";
          if (lastSample && lastSample.h != null && local.height > lastSample.h) {
            const rate = (local.height - lastSample.h) / ((now - lastSample.t) / 1000);
            e = eta(behind, rate - 1 / 5.3);   // the network keeps moving too
          }
          lastSample = { h: local.height, t: now };
          const pct = Math.min(99.9, (local.height / net.height) * 100);
          s2 = row("active", t("Catching up with the network"),
            bar(pct) + `<span class="mono">${t("your node")}: ${local.height.toLocaleString()} / ${t("network")}: ${net.height.toLocaleString()} · ${behind.toLocaleString()} ${t("blocks behind")}${e}</span>`);
        }

        /* --- stage 3: registration --- */
        const s3 = S.registeredVisible
          ? row("done", t("Registered on the chain"), t("Your address is on the network."))
          : row(synced ? "active" : "waiting", t("Registering your node on the chain"),
              synced ? t("Submitting automatically — no action needed.") : "");

        /* --- stages 4 & 5: doing the work, and being paid for it ---
           Two different things, so two lines. The chain can say "registered
           and synced" while the ML side can't actually serve Proof of Compute
           (that gap cost two windows); and the GPUs can be working hard while
           the node still has no weight and earns nothing. */
        let s4 = row("waiting", t("Proof of Compute"), "");
        let s5 = row("waiting", t("Earning"), "");
        try {
          const [ml, epochList] = await Promise.all([
            api("mlnode"),
            api("epochParticipants", { seed: S.seed || S.K.seedNodes[0] }).catch(() => null)
          ]);
          // Membership in the CURRENT EPOCH's active set is what "earning"
          // means. The participant record's `weight` field stays -1 forever —
          // it is not the epoch weight, and reading it reports a node that
          // passed Proof of Compute as though it had earned nothing.
          // Also note the set is only finalised after the PoC *validation*
          // phase (~21 min after the compute window), so a node can look
          // absent for a while and still be admitted.
          const listStr = epochList ? JSON.stringify(epochList) : "";
          const earning = !!(S.wallet.address && listStr.includes(S.wallet.address));

          if (ml && !ml.noContainer && !ml.unknown) {
            const gpuOk = ml.gpuTotal > 0 && ml.gpuReady === ml.gpuTotal;
            const bits = [];
            if (ml.gpuTotal) bits.push(t("{ready} of {total} GPUs available", { ready: ml.gpuReady, total: ml.gpuTotal }));
            bits.push(ml.weightsReady ? t("model weights ready") : t("model weights still downloading"));

            if (ml.state === "POW") {
              s4 = row("active", t("Proof of Compute is running RIGHT NOW"),
                t("Your GPUs are computing proofs — this is the work that earns your weight. Leave the server running; this line turns green when the round finishes.")
                + `<br><span class="mono">${bits.join(" · ")}</span>`);
            } else if (earning) {
              s4 = row("done", t("Proof of Compute completed"),
                t("Your node passed and was given weight for this epoch.") + `<br><span class="mono">${bits.join(" · ")}</span>`);
            } else if (gpuOk && ml.weightsReady) {
              s4 = row(synced ? "done" : "waiting", t("Ready for Proof of Compute"),
                bits.join(" · ") + " · " + t("waiting for the next round — see the countdown at the top"));
            } else {
              s4 = row("active", t("Preparing to serve Proof of Compute"), bits.join(" · "));
            }
          }

          if (earning) {
            s5 = row("done", t("Earning"),
              t("Your node is in this epoch's active set — it passed Proof of Compute and is being paid for the work it does. Rewards settle at the end of the epoch, so keep the server running until then."));
          } else if (S.registeredVisible) {
            s5 = row("waiting", t("Earning"),
              t("Not yet. Your node joins the active set after a completed Proof of Compute round — that list is finalised about 30 minutes after the round ends, so this can take a while to turn green."));
          }
          // Finished ("your node is live") only opens once it truly is ready, or already earning.
          S.verifyReady = earning || !!(synced && S.registeredVisible && ml && ml.gpuTotal > 0 && ml.gpuReady === ml.gpuTotal && ml.weightsReady);
          S.verifyEarning = earning;
          // Ticked once the node is ready, not before: this is what opens Continue.
          if (S.verifyReady && !doneSteps.has(STEP.verify)) markDone(STEP.verify);
          // Only this page's own buttons: another page may be showing by now.
          if (onStep("verify")) {
            if ($("#b-next")) $("#b-next").disabled = !verifyOpen();
            if ($("#verify-gate")) $("#verify-gate").hidden = verifyOpen();
          }
        } catch (_) { /* never block the meter on these probes */ }

        lastGood = { html: s1 + s2 + s3 + s4 + s5, at: Date.now() };
        el.innerHTML = lastGood.html;

        if (synced) {
          // Keep polling once synced — stage 4 is the interesting one from here
          // (it shows the ML node picking up Proof of Compute work). The tick
          // stops itself when the user navigates away.
          // Synced but still invisible → the earlier registration attempt ran
          // while the API couldn't start. Submit it again, once, automatically.
          if (!S.registeredVisible && !S.autoRegTried && S.connected) {
            S.autoRegTried = true;
            toast(t("Node is synced — submitting your registration again automatically…"));
            try { await api("registerHost"); } catch (e2) { logLine("\n" + e2.message + "\n", "stderr"); }
            setTimeout(check, 4000);
            // The seed answers 200 even when no participant is created, so a
            // successful HTTP call proves nothing. If the record still isn't
            // on-chain shortly after, sign the registration ourselves.
            setTimeout(() => { if (!S.registeredVisible) selfRegister(); }, 25000);
          }
        }
      } catch (e) {
        // A read that fails is usually a busy server or a connection that blinked.
        // What was read in the last few minutes stays up, with a line saying so;
        // the next read, ten seconds on, puts it right.
        const note = `<p class="small" id="sync-miss">${esc(t("GNOT could not read your node just now ({why}). It tries again every 10 seconds.", { why: e.message }))}</p>`;
        if ($("#sync-meter")) $("#sync-meter").innerHTML = lastGood && Date.now() - lastGood.at < 5 * 60 * 1000 ? lastGood.html + note : note;
      } finally { reading = false; }
    };
    tick();
    S.syncPoll = setInterval(tick, 10000);
  }

  async function check() {
    const card = $("#v-card");
    card.innerHTML = loadingHtml(t("Checking…"));
    try {
      if (!S.seed) S.seed = await api("seed");
      const p = await api("participant", { seed: S.seed, address: S.wallet.address });
      const containers = await api("containers").catch(() => "");

      // Outside-in port test: this app runs on the user's computer, which is
      // outside the server's network — so an HTTP response from the public
      // URL genuinely proves the provider firewall / port mapping is open.
      let reachHtml = "";
      if (S.net.host) {
        const publicUrl = (S.net.scheme === "https" ? "https://" : "http://") + S.net.host +
          ":" + (S.net.scheme === "https" ? 8443 : 8000);
        const probe = await api("probe", { url: publicUrl }).catch(() => null);
        reachHtml = probe && probe.reachable
          ? `<p><span class="pill ok">PORT OPEN</span> <span class="small">Your node answers from the internet at <code>${esc(publicUrl)}</code>.</span></p>`
          : `<p><span class="pill warn">NOT REACHABLE</span> <span class="small">Nothing answered at <code>${esc(publicUrl)}</code> from the outside.
              If the containers below are running, the port is being blocked — open TCP ${S.net.scheme === "https" ? 8443 : 8000} and 5000
              in your provider's dashboard (port mappings / firewall / security group), then press "Check again".</span></p>`;
      }

      const pd = p && (p.participant || p);
      // A record can exist yet point at a PREVIOUS server. Re-registering the
      // same wallet updates the URL in place (chain-side SubmitNewParticipant
      // overwrites Url/ValidatorKey for an existing participant), so the test
      // that matters is "does the chain point at THIS machine", not "does a
      // record exist". Without this, moving to a new box shows REGISTERED
      // while the network still sends work to the old, dead address.
      const wantUrl = S.net.host
        ? (S.net.scheme === "https" ? "https://" : "http://") + S.net.host +
          ":" + (S.net.scheme === "https" ? 8443 : 8000)
        : null;
      const chainUrl = pd && (pd.inferenceUrl || pd.inference_url);
      const urlStale = !!(wantUrl && chainUrl && chainUrl !== wantUrl);
      if (pd && (pd.address || pd.status) && !urlStale) {
        S.registeredVisible = true;
        card.innerHTML = `
          <p><span class="pill ok">REGISTERED</span> <span class="small">${t("Your address is on the chain. Monitor/Vote/Optimize, above, shows it.")}</span></p>
          ${reachHtml}
          ${tiles([
            { label: "Address on the network", value: esc(pd.inferenceUrl || pd.inference_url || "—") },
            { label: "Status", value: esc(participantStatus(pd.status)) }
          ])}
          <hr class="sep">
          <p class="small">${t("Registering no longer waits for the node to finish syncing, so keep watching this until every line is ticked — your node can only take part in Proof of Compute once it's caught up.")}</p>
          <div id="sync-meter"><span class="small">${loadingInline(t("Reading your node's sync state…"))}</span></div>
          ${more("Containers on the server", `<pre class="preview mono" style="max-height:180px">${esc(containers || "(couldn't read)")}</pre>`)}`;
        // Registered is not ready: the step is ticked, and Continue opens, only
        // once the node has caught up and its GPUs and model are ready (the meter below).
        // The node goes into My nodes now, though: someone who closes the app
        // here, while it is still catching up, finds it in Monitor/Vote/Optimize all the same.
        if (!S.addedToMine) { S.addedToMine = true; addToMyNodes(); }
        // Registration can now land BEFORE the node is synced (the wizard signs
        // it with the cold wallet, which needs no local node). So the progress
        // meter has to keep running after REGISTERED — otherwise the page looks
        // finished while the node is still restoring a snapshot.
        startSyncMeter();
      } else {
        card.innerHTML = `
          <p><span class="pill warn">${urlStale ? t("POINTING AT YOUR OLD SERVER") : t("NOT VISIBLE YET")}</span></p>
          ${reachHtml}
          <p class="small">${urlStale
            ? t("Your wallet is already registered, but the network still has the address of a previous server ({old}). It needs to be updated to this one ({new}) — the wizard does that automatically; no new wallet is needed and you keep your existing record.",
                { old: `<code>${esc(chainUrl)}</code>`, new: `<code>${esc(wantUrl)}</code>` })
            : t("Your participant record isn't on the chain yet. The usual reason: a brand-new node first has to catch up with the network before it can register — watch it happen below.")}</p>
          <div id="sync-meter"><span class="small">${loadingInline(t("Reading your node's sync state…"))}</span></div>`;
        startSyncMeter();
      }
    } catch (e) {
      card.innerHTML = `<span class="pill err">CHECK FAILED</span> <span class="small">${esc(e.message)}</span>`;
    }
    fees();
    choicesCheck();
  }

  /**
   * Can the node pay its way? From Gonka v0.2.16 it pays a fee for every Proof
   * of Compute out of the wallet, and a node that cannot is left out of the
   * epoch while every other line on this page still looks healthy.
   *
   * What it can spend is read from the chain itself: the wallet's balance,
   * capped by what is left of the allowance its own key was given. The node
   * gives that figure too, but from its own copy of the chain, which is behind
   * while it catches up: a new node said "0" for a wallet that held 1 GNK and
   * an untouched allowance. Whether that is enough is judged by what hosts of
   * this size really paid in the last epoch, with the wallet step's bar. The
   * node's own "budget" is only shown: it is a ceiling sized on the biggest
   * host's work (deploy.feeBudget), a hundred times what one server pays, and
   * the node never waits for it. Read again every minute, so it cannot go stale.
   */
  /**
   * The node's choice for the models it does not run, as the chain holds it
   * (read from all the epoch's hosts, monitor.modelChoices), what it keeps
   * with it, and a button that sends what was chosen on "Other models" when
   * the chain does not have it yet (the launch could not, or it was skipped).
   */
  async function choicesCheck() {
    const el = $("#choices-v");
    if (!el) return;
    let data = null;
    try { data = await api("modelChoices"); } catch (e) {
      el.innerHTML = `<h3>${esc(t("Your choice for the other models"))}</h3><p class="small">${esc(t("GNOT could not read your node just now ({why}). It tries again every 10 seconds.", { why: e.message }))}</p>`;
      clearTimeout(S.choicesPoll); S.choicesPoll = setTimeout(() => { if ($("#choices-v")) choicesCheck(); }, 10000);
      return;
    }
    if (!$("#choices-v")) return;
    const me = data.hosts.find((h) => h.address === S.wallet.address);
    const runs = me ? me.models : (S.models || []);
    const held = (me && me.choices) || null;
    let mine = held ? Object.entries(held).map(([model, c]) => ({ model, ...c })) : null;
    if (!mine) {
      // Not in the epoch yet: the epoch's list does not have it, so ask about this node alone.
      try { mine = await api("choicesOf", { address: S.wallet.address }); } catch (_) { mine = []; }
    }
    const k = choiceKeeps(runs, mine, data);
    const rows = data.counted.map((c) => {
      const ch = mine.find((x) => x.model === c.id);
      const cost = choiceCost(c.id, runs, ch, data);
      const what = runs.includes(c.id) ? t("your node runs it")
        : !ch ? t("no choice yet")
        : ch.mode === "refuse" ? t("refused")
        : cost === choiceRates(data).delegate ? t("delegated to {h}", { h: shortAddr(ch.to) })
        : t("delegated to {h}, which no longer runs it in this epoch: counts as no choice", { h: shortAddr(ch.to) });
      return `<div class="mon-kv">${esc(niceModel(c.id))}: <b>${esc(what)}</b>${cost ? ` · ${esc(t("{p} of the reward", { p: pct(cost) }))}` : ""}</div>`;
    }).join("");
    const missing = data.counted.some((c) => !runs.includes(c.id) && choiceCost(c.id, runs, mine.find((x) => x.model === c.id), data) >= choiceRates(data).none);
    const canSend = missing && (S.choices || []).some((c) => c.mode === "delegate" || c.mode === "refuse") && S.wallet.passphrase;
    el.innerHTML = `
      <h3>${esc(t("Your choice for the other models"))}</h3>
      <p>${missing ? `<span class="pill warn">${esc(t("NOT ON THE NETWORK YET"))}</span>` : `<span class="pill ok">${esc(t("ON THE NETWORK"))}</span>`}
        <span class="small">${esc(t("With what the network holds now, your node keeps {k} of its reward (with no choice at all: {w}).", { k: pct(k.keeps), w: pct(k.without) }))}</span></p>
      ${rows}
      ${canSend ? `<div class="btn-row" style="margin-top:10px"><button class="primary" id="b-send-choices">${esc(t("Send my choices now"))}</button><button id="b-edit-choices">${esc(t("Change them"))}</button></div>` : missing ? `<div class="btn-row" style="margin-top:10px"><button class="primary" id="b-edit-choices">${esc(t("Choose now"))}</button></div>` : ""}`;
    if ($("#b-send-choices")) $("#b-send-choices").onclick = async () => {
      $("#b-send-choices").disabled = true;
      try { const r = await sendModelChoices(); toast(t("Your choice for the other models") + ": " + r.note); }
      catch (e) { toast(t("Couldn't send your choice for the other models") + ": " + e.message); }
      setTimeout(() => { if ($("#choices-v")) choicesCheck(); }, 8000);
    };
    if ($("#b-edit-choices")) $("#b-edit-choices").onclick = () => go(STEP.choices);
    // Watched while the page is open: a delegate that stops running the model counts as no choice.
    clearTimeout(S.choicesPoll); S.choicesPoll = setTimeout(() => { if ($("#choices-v")) choicesCheck(); }, 120000);
  }

  async function fees() {
    const el = $("#fee-card");
    if (!el) return;
    const seed = S.seed || S.K.seedNodes[0];
    let bal = null, grant = null, fb = null, usual = null;
    try { bal = await api("balance", { seed, address: S.wallet.address }); } catch (_) {}
    try { grant = await api("allowanceLeft", { seed, address: S.wallet.address }); } catch (_) {}
    if (S.connected) { try { fb = await api("feeBudget"); } catch (_) {} }
    try { usual = await api("typicalFees"); } catch (_) {}
    if (!$("#fee-card")) return;
    clearTimeout(S.feePoll);
    S.feePoll = setTimeout(() => { if ($("#fee-card")) fees(); }, 60000);

    // What the node can spend, as the chain has it now; the node's own figure
    // only when the chain could not be read.
    const allowed = grant ? (grant.found && !grant.over ? (grant.left === null ? Infinity : grant.left) : 0) : null;
    const can = bal !== null && allowed !== null ? Math.min(bal, allowed) : fb ? fb.spendable : null;

    // What hosts paid last epoch, measured from the chain (scripts/fees-snapshot.js):
    // the guide's 10 GNK is a lasting reserve, not one epoch's cost.
    const s = usual && usual.small;
    const high = s && s.high > 0 ? s.high : null;                                        // the most a host of this size paid
    const enough = high ? Math.max(Number(S.K.setupNgonka) || 10000000, 10 * high) : null; // the wallet step's bar: ten epochs of that
    const lasts = (per) => (bal && per > 0 ? Math.floor(bal / per) : null);
    const usualLine = s ? `<p class="small">${t("In the last epoch, hosts with under 1% of the network — one 8-GPU server or less — paid between {low} and {high} in fees, typically {typical}. The biggest host paid {most}.", {
        low: `<b>${gnk(s.low)}</b>`, high: `<b>${gnk(s.high)}</b>`, typical: `<b>${gnk(s.typical)}</b>`, most: gnk(usual.most) })}${lasts(s.typical) ? " " + esc(t("At the typical rate, your wallet lasts about {n} epochs.", { n: lasts(s.typical).toLocaleString(window.I18N.lang()) })) : ""}</p>` : "";

    // The wallet holds it, yet the node may not spend it: the allowance.
    const walletHasIt = bal !== null && bal > 0 && (!high || bal >= high);
    const state = can === null ? "wait"
      : can <= 0 || (high && can < high) ? (walletHasIt ? "allowance" : "short")
      // What hosts really paid is the measure whenever it is known: a wallet above
      // the node's ceiling would otherwise read "lasts at least 2 epochs" beside
      // "about 400 epochs". The ceiling only speaks when nothing was measured.
      : high ? (can >= enough ? "ok" : "soon")
      : fb && fb.known && can >= fb.budget ? "ceiling"
      : "unknown";
    const have = `<b>${gnk(can)}</b>`;
    const pill = (kind, label) => `<span class="pill ${kind}">${esc(t(label))}</span>`;
    let verdict;
    if (state === "wait") {
      verdict = `<p class="small">${loadingInline(t("Reading your wallet and the node's fee allowance from the network…"))}</p>`;
    } else if (state === "ceiling") {
      verdict = `<p>${pill("ok", "FEES COVERED")} <span class="small">${t("Your node estimates this epoch needs up to {need}, and it can spend {have}.", { need: `<b>${gnk(fb.budget)}</b>`, have })}${lasts(fb.budget) ? " " + esc(t("At that rate your wallet lasts at least {n} epochs.", { n: lasts(fb.budget).toLocaleString(window.I18N.lang()) })) : ""}</span></p>`;
    } else if (state === "ok") {
      verdict = `<p>${pill("ok", "FEES COVERED")} <span class="small">${t("Your node can spend {have}: enough for at least {n} epochs, even at the most a host of this size paid in the last epoch.", { have, n: Math.floor(can / high).toLocaleString(window.I18N.lang()) })}</span></p>`;
    } else if (state === "soon") {
      verdict = `<p>${pill("warn", "ENOUGH FOR NOW")} <span class="small">${t("Your node can spend {have}: enough for this epoch, but not for many more. Send more GNK to the address above soon.", { have })}</span></p>`;
    } else if (state === "unknown") {
      verdict = `<p class="small">${t("Your node can spend {have}. GNOT could not read what hosts paid in the last epoch, so it cannot say how long that lasts.", { have })}</p>`;
    } else if (state === "allowance") {
      // Sending GNK does not help here; running the launch again renews it (keys.grantMlOps).
      verdict = `<p>${pill("err", "ALLOWANCE USED UP")} <span class="small">${t("Your wallet has enough, but the allowance your node may spend from it has run out or is missing: the node can spend {have}. Sending more GNK does not help. Go back to \"Launch & register\" and run the launch again: GNOT renews the allowance there.", { have })}</span></p>`;
    } else {
      verdict = `<p>${pill("err", "NOT ENOUGH FOR FEES")} <span class="small">${high
        ? t("Your node can spend {have}, less than hosts of this size paid in the last epoch. Send at least {more} to the address above, or it will be left out of the epoch.", { have, more: `<b>${gnk(Math.max(0, enough - can))}</b>` })
        : esc(t("Your node has nothing to pay its fees with. Send GNK to the address above, or it will be left out of the epoch."))}</span></p>`;
    }
    // The node's ceiling reads like a bill, and is far above one: say what it is.
    const ceilingNote = fb && fb.biggest && state !== "wait" && state !== "ceiling"
      ? `<p class="small">${t("Your node's own ceiling for one epoch is {ceiling}. The node sizes it as if it did as much work as the biggest host on the network, and adds half again, so a node with one server stays far below it. It pays each fee as it comes and does not wait for the ceiling.", { ceiling: `<b>${gnk(fb.budget)}</b>` })}</p>` : "";
    el.dataset.state = state;
    el.innerHTML = `
      <h3>${esc(t("Fees your node pays"))}</h3>
      ${tiles([
        { label: "In your wallet now", value: bal === null ? "—" : esc(gnk(bal)) },
        can !== null ? { label: "Your node can spend", value: esc(gnk(can)), tip: TIPS.canSpend } : null,
        fb ? { label: "Your node's ceiling", value: esc(gnk(fb.budget)), sub: !fb.known ? t("a first guess") : fb.biggest ? t("sized for the biggest host") : "", tip: TIPS.epochNeed } : null
      ])}
      <div style="margin-top:12px">${verdict}</div>
      ${fb && !fb.known ? `<p class="small">${t("The node's figure is a first guess until it has taken part in a Proof of Compute.")}</p>` : ""}
      ${usualLine}
      ${ceilingNote}
      <p class="small">${esc(t("Gonka's guide suggests keeping about {start} in the wallet: a reserve that lasts a long time, not what one epoch costs.", { start: gnk((Number(S.K.feeStartGnk) || 10) * NGONKA_PER_GNK) }))}</p>
      ${S.K.docs.fees ? `<div class="btn-row" style="margin-top:8px"><button id="b-fees-guide">${esc(t("What Gonka's guide says about fees"))}</button></div>` : ""}
      ${more("Why does my node pay fees?", `<p>${t("Since Gonka v0.2.16 a node pays a network fee for every Proof of Compute, out of the wallet above. A node that cannot pay stays registered but is left out of the epoch and earns nothing.")}</p>`)}`;
    if ($("#b-fees-guide")) $("#b-fees-guide").onclick = () => api("openExternal", { url: S.K.docs.fees });
  }
};

/* --- 11 Collateral ---------------------------------------------------- */
RENDER.collateral = () => {
  stage(`
    ${header("Step 12", "Collateral — unlock full rewards",
      "GNK you lock up to unlock your node's full earning power. It stays yours. Check the figures below before deciding.")}
    <div class="card">
      ${tiles([
        { label: "Without collateral", value: "20%", sub: t("of the weight your GPUs earn") },
        { label: "With full collateral", value: "100%", sub: t("up to 5× the rewards, same GPUs") },
        { label: "Your deposit", value: esc(t("Locked")), sub: t("not spent, and you can withdraw it later") },
        { label: "Can be slashed", value: "10–20%", sub: t("for downtime or for invalid work") }
      ])}
      ${more("How collateral works", `
      <ul>
        <li>${t("Your Proof of Compute earns your node a <b>weight</b> (based on your GPUs' work). Without collateral, the network only counts <b>20%</b> of that weight — so you collect about a fifth of what your hardware actually earned.")}</li>
        <li>${t("Depositing collateral unlocks the other <b>80%</b>, scaling you up toward the full 100%. Same GPUs, up to 5× the rewards.")}</li>
        <li>${t("The rate is <b>4.2 ngonka per unit of weight</b> — and a ngonka is a billionth of a GNK, so the amounts involved are tiny. A node earning several hundred weight needs a few thousand ngonka, i.e. small fractions of one GNK. The exact figure is calculated for you below.")}</li>
        <li>${t("Your collateral is <b>not spent</b> — it's locked in your name and you can withdraw it later (after a short unbonding wait).")}</li>
        <li>${t("<b>Partial deposits work.</b> You don't have to unlock everything at once — the network scales your weight in proportion to what you stake. Deposit half of the full amount and you land around 60% of your potential; deposit a third and you're near 47%. You can add more later at any time. (Staking beyond the full-unlock amount does nothing extra for weight.)")}</li>
        <li>${t("<b>But it can be slashed:</b> the network takes <b>20%</b> of your collateral if your node submits invalid inference work, and <b>10%</b> for excessive downtime. A healthy, honest, reliably-online node keeps it all; a flaky or cheating one loses a chunk. So only stake what you're comfortable backing your node's good behavior with.")}</li>
      </ul>
      <p>${t("<b>Simple example:</b> say your node would earn 100 GNK/day at full weight. With no collateral you'd get ~20 GNK/day. Stake enough collateral to unlock 100%, and you'd get ~100 GNK/day — 5× more — while your stake sits locked and refundable. Run it reliably and honestly, and you never lose the stake; the extra ~80 GNK/day is pure upside.")}</p>`)}
    </div>
    <div id="col-body" style="margin-top:16px"></div>
    <p class="small" style="margin-top:14px">${t("Would rather wait and stake the exact amount for your real weight? {link} — you'd spend your first epoch at 20% and can come back tomorrow.",
      { link: `<a href="#" id="c-later">${t("See how")}</a>` })}</p>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <span class="spacer"></span>
      <button id="b-skip">Skip — I'll do this later</button>
      <button class="primary" id="b-next" style="display:none" id2="b-next">Continue</button>
    </div>`);
  $("#b-back").onclick = () => go(STEP.deploy);
  $("#b-skip").onclick = () => { markDone(STEP.collateral); go(STEP.verify); };
  const laterLink = $("#c-later");
  if (laterLink) laterLink.onclick = (e) => {
    e.preventDefault();
    alert(t("Skip the deposit for now and finish setup. After your first Proof of Compute (about 23 hours), reopen this app and come back to this step — it will then size the deposit from YOUR measured weight instead of the network maximum. You earn at 20% until you do."));
  };
  // No choice card: the deposit is the point of this step, so compute and show
  // it straight away. Waiting is a link, not an equal option.
  (async () => {
    const body = $("#col-body");
    body.innerHTML = `<div class="card">${loadingHtml(t("Reading live network parameters…"))}</div>`;
    try {
      if (!S.seed) S.seed = await api("seed");
      // If our own weight is already visible, prefer it (precise Option B).
      let myWeight = null;
      try {
        const ep = await api("epochParticipants", { seed: S.seed });
        const mine = (ep?.active_participants?.participants || []).find((p) => p.index === S.wallet.address || p.address === S.wallet.address);
        if (mine && Number(mine.weight) > 0) myWeight = Number(mine.weight);
      } catch (_) {}
      // Authoritative source: the epoch group's validation_weights. Collateral
      // must cover confirmation_weight (what PoC earned), not the post-ratio
      // weight — and not the network maximum, which is what this fell back to.
      try {
        const w = await api("myEpochWeight", { seed: S.seed, address: S.wallet.address });
        if (w && w.confirmationWeight > 0) myWeight = w.confirmationWeight;
      } catch (_) {}
      const rec = await api("recommendCollateral", { seed: S.seed, myWeight });
      const bal = await api("balance", { seed: S.seed, address: S.wallet.address });
      const enough = bal !== null && bal >= rec.depositNgonka;
      body.innerHTML = `
        <div class="card">
          <h3>${t("Unlock your full rewards")}</h3>
          <div class="info-banner">${t("This deposit is <b>{amt}</b> and it multiplies what your node earns by up to <b>5×</b>. It stays yours — locked, not spent — and you can withdraw it later. There is no sensible reason to skip it.",
            { amt: gnk(rec.depositNgonka) })}</div>
          ${tiles([
            { label: "Deposit", value: esc(gnk(rec.depositNgonka)), sub: `${rec.depositNgonka.toLocaleString()} ngonka` },
            { label: "Your balance", value: bal === null ? "—" : esc(gnk(bal)),
              sub: bal !== null && bal > rec.depositNgonka ? t("— {x}× more than you need", { x: Math.floor(bal / Math.max(1, rec.depositNgonka)).toLocaleString() }).replace(/^—\s*/, "") : "" }
          ])}
          <p class="small">${t("Sized from {basis} ({w}) at the chain's live collateral rate, with a {b}× safety buffer.",
            { basis: myWeight ? t("your own measured weight") : t("the network's current maximum weight"),
              w: rec.weightUsed.toLocaleString(), b: rec.buffer })}</p>
          ${enough ? "" : `<div class="warn-banner">Your wallet balance looks lower than the recommended deposit.
            You can deposit a smaller amount now and top up later — deposits are cumulative.</div>`}
          <label class="field" style="margin-top:10px"><span class="lbl">Amount to deposit (in ngonka — 1 GNK = 1,000,000,000 ngonka)</span>
            <input type="text" id="f-amt" class="mono" value="${rec.depositNgonka}"></label>
          <p class="small" id="amt-gnk">= ${gnk(rec.depositNgonka)}</p>
          <div class="btn-row"><button class="primary" id="b-dep">${t("Deposit {amt} and unlock full rewards", { amt: gnk(rec.depositNgonka) })}</button></div>
        </div>`;
      // Live GNK echo, so nobody mis-reads how many zeros they just typed.
      $("#f-amt").oninput = () => {
        const raw = String($("#f-amt").value).replace(/[^\d]/g, "");
        const el = $("#amt-gnk");
        if (el) el.textContent = raw ? "= " + gnk(raw) : "";
      };
      $("#b-dep").onclick = async () => {
        const amt = String($("#f-amt").value).replace(/[^\d]/g, "");
        if (!amt || amt === "0") return alert("Enter an amount.");
        const yes = confirm(t("Deposit {n} as collateral?\n\nThis signs a transaction with your Account Key on this computer. You can withdraw unused collateral later (after an unbonding wait). Remember it can be slashed — 20% for invalid work, 10% for downtime — so keep your node reliable and honest.", { n: gnk(amt) }));
        if (!yes) return;
        try {
          setBusy(true, "Depositing collateral…");
          await api("deposit", {
            keyName: S.wallet.name, passphrase: S.wallet.passphrase,
            amountNgonka: amt, seedApiUrl: S.seed, chainId: S.K.chainId
          });
          // Only the chain counts. Poll until the collateral record exists —
          // a broadcast transaction still takes a block or two to land, and
          // claiming success without checking is how the last one slipped
          // through as "deposited" when nothing had happened.
          let onChain = null;
          for (let i = 0; i < 8 && !onChain; i++) {
            await new Promise((r) => setTimeout(r, 3000));
            const c = await api("collateralOf", { seed: S.seed, address: S.wallet.address }).catch(() => null);
            const amt = c && c.amount && Number(c.amount.amount);
            if (amt > 0) onChain = c;
          }
          if (!onChain) {
            body.innerHTML = `<div class="warn-banner">${t("The transaction was sent, but the chain still doesn't show any collateral for your wallet. Give it a minute and press Continue → Back to re-check, or try again. Nothing was lost — an unlanded deposit costs only the gas.")}</div>`;
            return;
          }
          body.innerHTML = `<div class="info-banner">${t("<b>Collateral confirmed on-chain: {amt}.</b> From the next Proof of Compute round your node earns at full weight instead of 20%.",
            { amt: gnk(onChain.amount.amount) })}</div>`;
          markDone(STEP.collateral);
          setTimeout(() => { if (onStep("collateral")) go(STEP.verify); }, 1200);   // -> Verify, where the waiting happens
        } catch (e) { stepProblem("collateral", null, { at: t("Collateral"), message: e.message, retry: () => $("#b-dep") && $("#b-dep").click() }); }
        finally { setBusy(false); }
      };
    } catch (e) {
      body.innerHTML = `<div class="warn-banner">Couldn't compute a recommendation: ${esc(e.message)}. You can skip and deposit later.</div>`;
    }
  })();
};

/* --- 12 Done ---------------------------------------------------------- */
RENDER.done = () => {
  window.gonka.allowClose && window.gonka.allowClose();  // setup finished — no close-confirm needed
  S.setupFinished = true;
  // "Live" only once the node is in the epoch; until then it is ready and waiting for its round.
  stage(`
    <div class="done-mark" aria-hidden="true"><svg viewBox="0 0 64 64"><circle class="ring" cx="32" cy="32" r="29" pathLength="1"/><path class="tick" d="M19 33.5l9 9 17-19" pathLength="1"/></svg></div>
    ${S.verifyEarning
      ? header("Complete", "Your node is live", "Registration is done, permissions are granted, and your services are running.")
      : header("Complete", "Your node is ready", "Registration is done, permissions are granted, and your services are running. It joins the network at the next Proof of Compute — the countdown at the top — and is live once it has passed it.")}
    <div class="card after-setup">
      <h3>${esc(t("Your node is in My nodes"))}</h3>
      <p class="small">${esc(t("It is in Gonka Host Monitor/Vote/Optimize, linked to your wallet. Open it any time from the home screen to see how it is doing, vote with it, use a command line on its server, or shut it down safely."))}</p>
      <button class="primary" id="b-watch">${esc(t("Open your node"))}</button>
    </div>
    <div class="card">
      <h3>${t("The only three things that matter from here")}</h3>
      <ul class="plain">
        <li><b>${t("Leave the server on.")}</b> ${t("Proof of Compute runs about every 23 hours and it is the only way to earn. A node that is switched off earns nothing and loses its place.")}</li>
        <li><b>${t("Keep your paper backup safe.")}</b> ${t("Those 24 words ARE your wallet and your earnings. This app never stored them, and nobody can recover them for you.")}</li>
        <li><b>${t("Never delete the {tmkms} folder on the server, and never re-create the operational key.", { tmkms: "<code>.tmkms</code>" })}</b> ${t("Both are unrecoverable and would cost you the node's identity.")}</li>
      </ul>
      <p class="small">${t("Check on it any time:")} <a href="#" id="d-part">${t("your participant page")}</a>.</p>
    </div>
    <div class="card">
      ${more("Useful commands on the server", `
      <p>${t("Run them in the {dir} folder on your server.", { dir: "<code>gonka/deploy/join</code>" })}</p>
      <pre class="preview mono"># watch logs
source config.env && docker compose -f docker-compose.yml -f docker-compose.mlnode.yml logs -f

# stop everything (read the "stopping your node" guide first!)
docker compose -f docker-compose.yml -f docker-compose.mlnode.yml down</pre>
      <p>${t("Before stopping for good, follow the graceful shutdown guide so you don't lose rewards or reputation — see the {link}.", { link: `<a href="#" id="d-doc">${esc(t("official docs"))}</a>` })}</p>
      <p>${esc(t("Or use Shut down safely on your node's page in Monitor/Vote/Optimize, which takes those steps with you."))}</p>`)}
    </div>
    <div class="btn-row">
      <button id="b-back">Back</button>
      <span class="spacer"></span>
      <button id="b-again">Set up another node</button>
      <button class="primary" id="b-finish">${esc(t("Finish"))}</button>
    </div>`);
  $("#b-back").onclick = () => go(STEP.verify);
  // The last step is done by being reached: 13 of 13.
  if (!doneSteps.has(STEP.done)) { markDone(STEP.done); saveSession(); }
  // Opened again later: is it in the epoch by now? Then it says so.
  if (!S.verifyEarning && S.wallet.address) {
    api("epochParticipants", { seed: S.seed || S.K.seedNodes[0] }).then((list) => {
      if (STEPS[S.step].id === "done" && JSON.stringify(list || "").includes(S.wallet.address)) { S.verifyEarning = true; RENDER.done(); }
    }).catch(() => {});
  }
  // The node goes into My nodes by itself, as yours: its wallet's name and
  // how to reach its server. Never a password or a passphrase.
  const added = addToMyNodes();
  $("#b-watch").onclick = async () => { await added; showMonitor(S.wallet.address); };
  const seed = S.seed || S.K.seedNodes[0];
  $("#d-part").onclick = (e) => { e.preventDefault(); api("openExternal", { url: seed + S.K.api.participants + S.wallet.address }); };
  $("#d-doc").onclick = (e) => { e.preventDefault(); api("openExternal", { url: S.K.docs.quickstart }); };
  // A clean start for the next node: the finished one stays in My nodes, so
  // its saved setup is let go (else Host Setup would only reopen it), and the
  // app opens straight on Host Setup's first step, not on the home screen.
  $("#b-again").onclick = () => {
    clearSession();
    try { sessionStorage.setItem(FRESH_SETUP_KEY, "1"); } catch (_) {}
    location.reload();
  };
  // Finish closes this setup: the node stays in My nodes, its saved setup is
  // let go, and the app goes back to its home screen. Host Setup then opens
  // empty, ready for another node, instead of asking about this one again.
  $("#b-finish").onclick = async () => {
    $("#b-finish").disabled = true;
    await added;
    clearSession();
    location.reload();
  };
};

/** Put the node just set up into Monitor/Vote/Optimize's My nodes, linked to its wallet. */
async function addToMyNodes() {
  if (!S.wallet.address) return;
  const server = S.mode === "local" ? { mode: "local" } : {
    mode: "ssh", host: S.ssh.host, port: S.ssh.port, username: S.ssh.username,
    auth: S.ssh.auth === "password" ? "password" : "key", privateKeyPath: S.ssh.privateKeyPath
  };
  const mine = { address: S.wallet.address, wallet: S.wallet.name, server };
  try {
    const nodes = await api("monitorNodes");
    const i = nodes.findIndex((n) => n.address === mine.address);
    // A name of its own: "My node", or "My node 2" when another node kept
    // here already has that name (two called the same cannot be told apart
    // on the Votes page). A name the user gave it is never changed.
    const taken = new Set(nodes.filter((n) => n.address !== mine.address).map((n) => n.name));
    let name = t("My node");
    for (let k = 2; taken.has(name) && k < 100; k++) name = `${t("My node")} ${k}`;
    if (i >= 0) nodes[i] = { ...nodes[i], ...mine, name: nodes[i].name || name }; else nodes.unshift({ ...mine, name });
    await api("monitorSaveNodes", { nodes });
    if (typeof watchSoon === "function") watchSoon();
  } catch (e) { logLine("\nCouldn't add the node to Monitor/Vote/Optimize: " + e.message + "\n", "stderr"); }
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
function applyChrome() {
  document.documentElement.dir = window.I18N.lang() === "ar" ? "rtl" : "ltr";
  $("#t-sub").textContent = t("from zero to earning node");
  $("#t-needhelp").textContent = t("Need help?");
  $("#link-hub").textContent = t("GNOT website");
  $("#link-home").innerHTML = `<span aria-hidden="true">←</span> ${esc(t("All tools"))}`;
  if (!S.consoleBusy) $("#console-title").textContent = t("Activity log");
  renderVersionLine();
}

// Every static string in the stage is auto-translated by exact match on its
// text node, so templates don't need individual t() wrapping. Strings with
// embedded HTML (<b>, <code>) are wrapped with t() at the template instead.
// Code, logs, and editable content are never touched.
function translateShortStrings() {
  const walker = document.createTreeWalker($("#stage"), NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const p = n.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      const tag = p.tagName;
      if (tag === "PRE" || tag === "CODE" || tag === "TEXTAREA" || tag === "SCRIPT" || tag === "STYLE")
        return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const raw = n.nodeValue;
    const core = raw.replace(/\s+/g, " ").trim();
    if (!core) continue;
    const tr = window.I18N.maybe(core);
    if (tr && tr !== core) {
      n.nodeValue = (/^\s/.test(raw) ? " " : "") + tr + (/\s$/.test(raw) ? " " : "");
    }
  }
}

/* ------------------------------------------------------------------ */
/* Home — The Gonka Network Onboarding Tool's tool picker. Gonka Host  */
/* Setup is the wizard above, unchanged; the other tools come later.   */
/* ------------------------------------------------------------------ */
const APP_NAME = "The Gonka Network Onboarding Tool";

const languageOptions = () => window.I18N.langs.map((l) =>
  `<option value="${l.id}" ${l.id === window.I18N.lang() ? "selected" : ""}>${l.label}</option>`).join("");

function setLanguage(id) {
  window.I18N.set(id);
  $("#lang-pick").value = id;
  applyChrome();
  renderRail();
  RENDER[STEPS[S.step].id]();   // re-render the current step in the new language, state intact
  if (document.body.classList.contains("on-home")) renderHome();
  // Monitor/Vote/Optimize, the bell and an open "Mine it or buy it?" are redrawn in the new language too.
  if (document.body.classList.contains("on-monitor") && typeof monRenderTop === "function") { monRenderTop(); monRenderMain(); monRenderEpoch(); }
  if (typeof paintBell === "function") paintBell();
  if (typeof ugRedraw === "function") ugRedraw();
  if ($("#sheet") && $("#earn-body") && $("#sheet-x")) { $("#sheet-x").click(); openEarnings(); }
  paintLook();
}

function setTheme(value) {
  THEME.set(value);
  $("#theme-pick").value = value;
  const h = $("#home-theme");
  if (h) h.value = value;
  const l = $("#look-theme");
  if (l) l.value = value;
}

/* ---- Language and colors, on every screen -------------------------------
   One small button at the top right of every screen (beside the bell, when
   there is one): the same two choices the home screen and Host Setup's
   sidebar offer, so nobody has to go back to find them. */
const LOOK = { open: false };
const LOOK_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.6 2.5 3.9 5.5 3.9 9s-1.300 6.500-3.900 9c-2.600-2.500-3.900-5.500-3.900-9s1.300-6.500 3.900-9z"/></svg>`;
function paintLook() {
  let el = document.getElementById("gnot-look");
  if (!el) { el = document.createElement("div"); el.id = "gnot-look"; document.body.appendChild(el); el.onclick = (e) => e.stopPropagation(); }
  const label = t("Language and colors");
  el.innerHTML = `
    <button type="button" class="look-btn" id="look-btn" aria-expanded="${LOOK.open}" aria-label="${esc(label)}" title="${esc(label)}">${LOOK_ICON}<span>${esc(String(window.I18N.lang() || "en").toUpperCase())}</span></button>
    ${LOOK.open ? `
    <div class="look-panel" role="dialog" aria-label="${esc(label)}">
      <label><span>${esc(t("Language"))}</span><select id="look-lang">${languageOptions()}</select></label>
      <label><span>${esc(t("Colors"))}</span><select id="look-theme">${$("#theme-pick").innerHTML}</select></label>
    </div>` : ""}`;
  $("#look-btn").onclick = () => { LOOK.open = !LOOK.open; paintLook(); };
  if (LOOK.open) {
    $("#look-lang").onchange = (e) => setLanguage(e.target.value);
    const lt = $("#look-theme");
    lt.value = THEME.get();
    lt.onchange = () => setTheme(lt.value);
  }
}
document.addEventListener("click", () => { if (LOOK.open) { LOOK.open = false; paintLook(); } });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && LOOK.open) { LOOK.open = false; paintLook(); } });

/* ---- What a rig mines --------------------------------------------------
   A strip on the home screen, and a panel with every deployable rig, what it
   earned over the last epoch and what it can cost to rent before it stops
   paying for itself. All of it measured from the chain (src/services/
   earnings.js); the numbers change on their own as the network does. */
let EARN = null, EARN_AT = 0;
/** What renting each rig costs right now (src/services/rentals.js), read after the earnings. */
let RENT = null, RENT_AT = 0, RENT_ERROR = null;
/** "Compare with providers": "list", or the id of the provider being shown. */
let RENT_VIEW = "list";
async function loadRentals(force) {
  if (RENT && !force && Date.now() - RENT_AT < 10 * 60 * 1000) return RENT;
  if (!S.seed) S.seed = await api("seed");
  RENT = await api("rentals", { seed: S.seed, force: !!force });
  RENT_AT = Date.now();
  return RENT;
}
/** Open Mine it or buy it at its calculator (from Host Setup's "What it earns"). */
let EARN_TO_CALC = false;

const shortModel = (m) => String(m).split("/").pop();
const fmtGnk = (n) => Math.round(n).toLocaleString(window.I18N.lang());
const fmtUsd = (n, dp = 2) =>
  "$" + Number(n).toLocaleString(window.I18N.lang(), { minimumFractionDigits: dp, maximumFractionDigits: dp });
const fmtPrice = (n) => (Number(n) >= 0.01 ? fmtUsd(n, 2) : fmtUsd(n, 4));

async function loadEarnings(force) {
  // The main process caches for ten minutes; the renderer used to keep the
  // first answer for the whole session, so a window left open went stale.
  if (EARN && !force && Date.now() - EARN_AT < 10 * 60 * 1000) return EARN;
  if (!S.seed) S.seed = await api("seed");
  EARN = await api("earnings", { seed: S.seed, force: !!force });
  EARN_AT = Date.now();
  return EARN;
}

/**
 * For a kind of GPU no host runs right now: the nearest kinds below and above
 * it that hosts do run, as measured today. Real figures to judge by, never a
 * figure made up for the kind itself. Its own last readings came from 5 to 14
 * GPUs and swung more than threefold (October 2026), so they are not used.
 */
const GPU_LADDER = ["A100", "H100", "H200", "B200", "B300"];
function closestMeasured(gpuClass, classes) {
  const at = GPU_LADDER.indexOf(gpuClass);
  if (at < 0) return [];
  const measured = (id) => (classes || []).find((k) => k.id === id && k.gnkPerGpuPerDay > 0);
  const below = GPU_LADDER.slice(0, at).reverse().map(measured).find(Boolean);
  const above = GPU_LADDER.slice(at + 1).map(measured).find(Boolean);
  return [below, above].filter(Boolean);
}

/** Headline rig for the strip: the most common class on the network today. */
function headlineConfig(d) {
  const common = (d.classes || []).slice().sort((a, b) => b.gpus - a.gpus)[0];
  return (common && d.configs.find((c) => c.gpuClass === common.id)) || d.configs[0] || null;
}

/**
 * While Mine it or buy it reads the chain: a short chain of blocks lit one
 * after another, the step being done under it (the real steps, in turn), and
 * the shape of the table to come. Still for anyone who asked for less motion.
 */
const CHAIN_STEPS = ["Finding this epoch's hosts", "Matching each GPU to the work it proved",
  "Checking what hosts were paid last epoch", "Asking for the GNK price", "Working out each rig"];
function chainLoaderHtml() {
  const row = `<div>${"<span></span>".repeat(6)}</div>`;   // the table has six columns
  return `<div class="chain-load" role="status" aria-live="polite">
      <div class="chain-blocks" aria-hidden="true">${"<i></i>".repeat(5)}</div>
      <div class="chain-load-text">${esc(t("Reading the chain…"))}</div>
      <div class="chain-load-step">${esc(t(CHAIN_STEPS[0]))}</div>
    </div>
    <div class="chain-skeleton" aria-hidden="true">${row.repeat(6)}</div>`;
}
/** A card or page still waiting for its data: the chain of blocks, what is being read, and a line under it. */
function loadingHtml(text, sub = "", { page = false } = {}) {
  // A whole page waiting gets the full-size chain; a card the compact one.
  return `<div class="chain-load ${page ? "page" : "compact"}" role="status" aria-live="polite">
      <div class="chain-blocks" aria-hidden="true">${"<i></i>".repeat(5)}</div>
      <div class="chain-load-text">${esc(text)}</div>
      ${sub ? `<div class="chain-load-step">${esc(sub)}</div>` : ""}
    </div>`;
}
/** The small chain on its own: for a figure still on its way. */
const CHAIN_MINI = '<span class="chain-mini" aria-hidden="true"><i></i><i></i><i></i></span>';
/** A line, a status or a button that is working: the small chain and its words. */
function loadingInline(text) {
  return `<span class="chain-inline" role="status">${CHAIN_MINI}${esc(text)}</span>`;
}
/** Turn the step line over every so often until the loader is replaced. */
function startChainSteps(root) {
  let i = 0;
  const timer = setInterval(() => {
    const step = root && root.querySelector(".chain-load-step");
    if (!step || !document.contains(step)) { clearInterval(timer); return; }
    if (i >= CHAIN_STEPS.length - 1) { clearInterval(timer); return; }   // the last step stays until the figures come
    step.classList.add("fade");
    setTimeout(() => { i++; step.textContent = t(CHAIN_STEPS[i]); step.classList.remove("fade"); }, 250);
  }, 1500);
}

function renderEarnStrip() {
  const el = $("#earn-strip");
  if (!el) return;
  // Say what it is while the chain is being read, instead of sitting there as
  // an empty grey bar for a second or two.
  el.innerHTML = `<span class="chain-mini" aria-hidden="true"><i></i><i></i><i></i></span><span class="earn-text">${esc(t("Reading the chain…"))}</span>` +
    `<span class="earn-go">${esc(t("Mine it or buy it? →"))}</span>`;
  el.hidden = false;
  el.onclick = () => openEarnings();
  loadEarnings().then((d) => {
    const strip = $("#earn-strip");
    if (!strip) return;
    strip.innerHTML =
      `<span class="led on"></span><span class="earn-text">${esc(
        d.price.usd ? t("GNK is {price} right now", { price: fmtPrice(d.price.usd) }) : t("What the network pays for a day of mining")
      )}</span><span class="earn-go">${esc(t("Mine it or buy it? →"))}</span>`;
    strip.hidden = false;
    strip.onclick = () => openEarnings();
  }).catch(() => {
    const strip = $("#earn-strip");
    if (strip) strip.hidden = true;   // offline or the chain is unreachable: no strip, no noise
  });
}

function openEarnings() {
  if ($("#sheet")) return;
  const el = document.createElement("div");
  el.id = "sheet";
  el.innerHTML = `<div class="sheet-box wide" role="dialog" aria-modal="true" aria-label="${esc(t("Mine it or buy it?"))}">
      <div class="sheet-top"><span class="tool-name">${esc(t("Mine it or buy it?"))}</span><button class="sheet-x" id="sheet-x" aria-label="${esc(t("Close"))}">×</button></div>
      <div class="earn-now" id="earn-now"></div>
      <p class="sheet-lead">${esc(t("What each rig mined over the last epoch, measured from the chain, against what that much GNK costs to buy."))}</p>
      <div class="fetched-line" id="earn-fetched"></div>
      <div id="earn-body" class="earn-body">${chainLoaderHtml()}</div>
      <div class="btn-row"><button class="primary" id="sheet-close">${esc(t("Close"))}</button></div>
    </div>`;
  const onKey = (e) => { if (e.key === "Escape") close(); };
  // The price ticks on its own while the panel is open, so what you read is current.
  const ticker = setInterval(() => refreshPrice(), 60000);
  function close() { clearInterval(ticker); el.remove(); document.removeEventListener("keydown", onKey); }
  el.onclick = (e) => { if (e.target === el) close(); };
  document.body.appendChild(el);
  $("#sheet-close").onclick = close;
  $("#sheet-x").onclick = close;
  document.addEventListener("keydown", onKey);
  $("#sheet-close").focus();
  startChainSteps($("#earn-body"));

  loadEarnings()
    .then((d) => {
      renderEarnBody(d); refreshPrice(d.price);
      if ($("#earn-fetched")) $("#earn-fetched").innerHTML = fetchedHtml(Date.parse(d.asOf) || EARN_AT);
      return loadRentals().then(renderRent).catch((e) => { RENT_ERROR = e.message || ""; renderRent(); });
    })
    .catch((e) => { const b = $("#earn-body"); if (b) b.textContent = t("Could not read the network right now.") + " " + (e.message || ""); });
}

/**
 * "Compare with providers": the list of providers, and each provider opens its
 * own list of what renting each rig costs there now, cheapest first.
 * RENT_VIEW is "list" or the id of the provider being shown.
 */
function renderRent() {
  const box = $("#earn-rent-body");
  if (!box) return;
  renderRentHint();
  if (!RENT) {
    box.innerHTML = RENT_ERROR != null
      ? `<div class="earn-scope">${esc(t("Could not read the providers' prices right now.") + " " + RENT_ERROR)}</div>`
      : `<div class="earn-scope rent-loading"><span class="chain-mini" aria-hidden="true"><i></i><i></i><i></i></span>${esc(t("Reading the providers' prices…"))}</div>`;
    return;
  }
  // This computer's clock, with its time zone named, so nobody wonders whose time it is.
  const time = (iso) => new Date(iso).toLocaleTimeString(window.I18N.lang(), { hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  const p = RENT.providers.find((x) => x.id === RENT_VIEW);
  if (!p) {
    box.innerHTML = `<div class="rent-providers">${RENT.providers.map((x) => {
      // How many of the configurations GNOT can set up are on offer there with all a node needs.
      const ok = x.rows.filter((r) => r.best).length;
      return `<button type="button" class="rent-provider" data-id="${esc(x.id)}">
        <span><b>${esc(x.name)}</b><span class="rent-provider-sub">${esc(x.error
          ? t("Could not read their prices right now.")
          : ok
            ? t("{n} of the {m} configurations GNOT can set up for you are available at {provider}, with everything a node needs.", { n: ok, m: x.rows.length, provider: x.name })
            : t("None of the {m} configurations GNOT can set up for you is available at {provider} right now with everything a node needs.", { m: x.rows.length, provider: x.name }))}</span>
        ${x.error ? "" : `<span class="rent-provider-sub">${fetchedHtml(Date.parse(x.at))}</span>`}</span>
        <span class="rent-chev" aria-hidden="true">›</span></button>`;
    }).join("")}</div>
    <div class="earn-scope">${esc(t("Read from each provider's public price list. Before you rent, check on the provider's own site."))}</div>`;
    box.querySelectorAll(".rent-provider").forEach((b) => { b.onclick = () => { RENT_VIEW = b.dataset.id; renderRent(); }; });
    return;
  }
  const lacks = (s) => s.map((x) => ({ memory: t("too little memory"), disk: t("too little disk"), driver: t("no image with CUDA {min} or newer", { min: (S.K && S.K.requirements.cudaMin) || "12.9" }) })[x] || x).join(", ");
  const small = (s) => `<span class="per-gpu">${esc(s)}</span>`;
  // One row per server size: the model it earns most with, what that mines a
  // day and is worth, the most it may cost, what the provider asks now, and
  // what is left each day — so a "short by" or "ahead by" can be read through.
  const dim = (s) => `<span class="dim">${esc(s)}</span>`;
  const ownRows = p.ownRows || [];
  const rows = [...p.rows, ...ownRows].map((row) => {
    const top = row.runs[0];
    const o = row.best;
    const rig = `${row.gpuCount}× ${esc(row.gpuClass)}${row.own ? " †" : ""}` + (top.copies > 1 ? small(t("{n} copies at once", { n: top.copies })) : "");
    // The model it earns most with; a server that can run others says how many.
    const model = `<span class="nowrap">${esc(shortModel(top.model))}</span>` + (row.runs.length > 1 ? small(t("best of {n} models", { n: row.runs.length })) : "");
    const offer = o ? esc(fmtUsd(o.pricePerHour)) + "/h" + small(o.region) + (o.cuda ? small(`CUDA ${o.cuda}`) : "")
      : row.cheapest ? dim(t("None with what a node needs"))
          + small(t("cheapest: {price}, {lacks}", { price: fmtUsd(row.cheapest.pricePerHour) + "/h", lacks: lacks(row.cheapest.short) }))
      : dim(t("No dedicated offer now"));
    // What it mines a day, and under it what that is worth.
    // Where the middle half of hosts running it is measured, every money figure is that range.
    const r = top.range, price = top.gnkPerDay ? top.usdPerDay / top.gnkPerDay : null;
    const both = (a, b, f) => `${f(a)} – ${f(b)}`;
    const gnk = top.gnkPerDay == null ? dim(t("not measured"))
      : r && price ? stacked(fmtGnk(r.low), fmtGnk(r.high)) + small("≈ " + both(r.low * price, r.high * price, fmtUsd)) + small(t("the middle half of hosts"))
      : esc(fmtGnk(top.gnkPerDay)) + (top.usdPerDay == null ? "" : small("≈ " + fmtUsd(top.usdPerDay)));
    const under = top.breakEvenPerHour == null ? "—"
      : r && price ? stacked(fmtUsd(r.low * price / 24), fmtUsd(r.high * price / 24) + "/h") : esc(fmtUsd(top.breakEvenPerHour)) + "/h";
    const g = row.gapRange;
    const day = g
      // Short at both ends, ahead at both ends, or short for some and ahead for others.
      ? g.high < 0 ? `<b class="behind">${stacked(fmtUsd(-g.high), fmtUsd(-g.low))}</b>` + small(t("short each day"))
        : g.low >= 0 ? `<b class="ahead">${stacked(fmtUsd(g.low), fmtUsd(g.high))}</b>` + small(t("left each day"))
        : `<b>${stacked("−" + fmtUsd(-g.low), "+" + fmtUsd(g.high))}</b>` + small(t("short for some, left for others, each day"))
      : row.gapPerDay == null ? "—"
      : `<b class="${row.gapPerDay >= 0 ? "ahead" : "behind"}">${esc((row.gapPerDay >= 0 ? "+" : "−") + fmtUsd(Math.abs(row.gapPerDay)))}</b>`
        + small(row.gapPerDay >= 0 ? t("left each day") : t("short each day"));
    return `<tr><td class="mono">${rig}</td><td>${model}</td><td class="num">${gnk}</td><td class="num">${under}</td><td class="num">${offer}</td><td class="num">${day}</td></tr>`;
  }).join("");
  box.innerHTML = `
    <div class="rent-head">
      <a href="#" id="rent-back">${esc(t("← All providers"))}</a>
      <b>${esc(p.name)}</b>
      <a href="#" id="rent-site">${esc(t("Open their site ↗"))}</a>
    </div>
    ${p.error ? `<div class="earn-scope">${esc(t("Could not read the providers' prices right now.") + " " + p.error)}</div>` : `
    <div class="rent-check">${esc(t("Before you rent, check the price and the server's details on {provider}'s own site: prices and what is on offer change by the minute.", { provider: p.name }))}</div>
    <table class="earn-table earn-rent-table">
      <thead><tr>
        <th>${esc(t("Rig"))}${tip(TIPS.rig)}</th><th>${esc(t("Model"))}${tip(TIPS.model)}</th>
        <th class="num">${esc(t("GNK a day"))}${tip(TIPS.gnkDay)}</th>
        <th class="num">${esc(t("Rent below"))}${tip(TIPS.rentBelow)}</th>
        <th class="num">${esc(t("Cheapest dedicated"))}${tip(TIPS.cheapest, { provider: p.name })}</th>
        <th class="num">${esc(t("Each day"))}${tip(TIPS.eachDay)}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${ownRows.length ? `<div class="earn-scope">${esc(t("† The network runs this and pays for it, but no ready-made configuration has been published, so this app cannot set it up for you — you would have to write your own node-config."))}</div>` : ""}
    <div class="earn-scope">${esc(t("From {providers}'s public price list, read at {time}. Only dedicated servers, and only those with what a node needs: memory of 1.5 × the GPUs', 1,000 GB of disk and a system image with CUDA {min} or newer.", { providers: p.name, time: time(p.at), min: (S.K && S.K.requirements.cudaMin) || "12.9" }))}</div>`}`;
  $("#rent-back").onclick = (e) => { e.preventDefault(); RENT_VIEW = "list"; renderRent(); };
  $("#rent-site").onclick = (e) => { e.preventDefault(); api("openExternal", { url: p.site }); };
}

/** Under the calculator: the cheapest dedicated server for the picked rig, with a way to use its price. */
function renderRentHint() {
  const el = $("#earn-rent-hint"), pick = $("#earn-pick");
  if (!el || !pick || !RENT) return;
  const opt = pick.options[pick.selectedIndex];
  // The cheapest offer for this server size across every provider.
  const same = opt ? RENT.providers.flatMap((p) => [...p.rows, ...(p.ownRows || [])]).filter((r) => r.gpuClass === opt.dataset.gpu && r.gpuCount === Number(opt.dataset.count)) : [];
  if (!same.length) { el.innerHTML = ""; return; }
  const row = same.filter((r) => r.best).sort((a, b) => a.best.pricePerHour - b.best.pricePerHour)[0];
  if (!row) { el.textContent = t("No dedicated server with what a node needs is on offer for this right now."); return; }
  el.innerHTML = esc(t("Cheapest dedicated server for this right now: {price} at {provider} ({region}).", {
    price: fmtUsd(row.best.pricePerHour) + "/h", provider: row.best.provider, region: row.best.region
  })) + ` <a href="#" id="earn-use-rent">${esc(t("Use this price"))}</a>`;
  $("#earn-use-rent").onclick = (e) => {
    e.preventDefault();
    $("#earn-cost").value = row.best.pricePerHour.toFixed(2);
    $("#earn-unit").value = "24";
    $("#earn-cost").dispatchEvent(new Event("input"));
  };
}

/** The live price line at the top of the panel. Re-reads the sources on a timer. */
async function refreshPrice(known) {
  const row = $("#earn-now");
  if (!row) return;
  let price = known;
  if (!price) {
    try { price = await api("gnkPrice"); } catch (_) { return; }
  }
  if (!$("#earn-now") || !price || !price.usd) return;
  const time = new Date().toLocaleTimeString(window.I18N.lang(), { hour: "2-digit", minute: "2-digit" });
  $("#earn-now").innerHTML =
    `<span class="earn-now-price">${esc(fmtPrice(price.usd))}</span>` +
    `<span class="earn-now-label">${esc(t("GNK right now, the middle of {n} markets · {time}", { n: price.sources.length, time }))}</span>` +
    // Each market and what it says, so the price can be checked.
    `<span class="earn-now-sources">${price.sources.map((x) => `${esc(x.name)} <b>${esc("$" + Number(x.usd).toLocaleString(window.I18N.lang(), { minimumFractionDigits: 3, maximumFractionDigits: 3 }))}</b>`).join(" · ")}</span>`;
}

/**
 * GNK a day, Worth and Rent below for one rig. Where the network measures that exact
 * setup on enough hosts, each is a range: where half the hosts running it fall
 * (src/services/earnings.js, range). Otherwise the middle machine, as before.
 */
/** A range on one line, "3,057 – 3,862", kept whole; the words that explain it go on the small lines under it. */
const stacked = (low, high) => `<span class="range-line">${esc(low)} – ${esc(high)}</span>`;

/** Under a single figure, why it is not a range: "only 2 hosts run it", or measured on other models. */
function whyOne(c) {
  if (c.range) return "";
  if (c.basis === "class") return t("measured on {gpu} running other models", { gpu: c.gpuClass });
  if (c.measuredHosts == null) return "";
  if (c.measuredHosts < 4) return c.measuredHosts === 1 ? t("measured on 1 host") : t("measured on {n} hosts", { n: c.measuredHosts });
  return t("too few hosts for a range");
}

function earnCells(c, price) {
  const r = c.range;
  const span = (a, b, f) => `${esc(f(a))} – ${esc(f(b))}`;
  if (r && price) {
    const half = `<span class="per-gpu">${esc(t("the middle half of hosts"))}</span>`;
    return `<td class="num">${stacked(fmtGnk(r.low), fmtGnk(r.high))}${half}</td>
      <td class="num">${stacked(fmtUsd(r.low * price), fmtUsd(r.high * price))}${half}</td>
      <td class="num">${stacked(fmtUsd(r.low * price / 24), fmtUsd(r.high * price / 24) + "/h")}<span class="per-gpu">${span(r.low * price / 24 / c.gpuCount, r.high * price / 24 / c.gpuCount, fmtUsd)}${esc(t("/h per GPU"))}</span></td>`;
  }
  const why = whyOne(c);
  return `<td class="num">${esc(fmtGnk(c.gnkPerDay))}${why ? `<span class="per-gpu">${esc(why)}</span>` : ""}</td>
      <td class="num">${c.usdPerDay == null ? "—" : esc(fmtUsd(c.usdPerDay))}</td>
      <td class="num">${c.breakEvenPerHour == null ? "—" : esc(fmtUsd(c.breakEvenPerHour)) + "/h"
        // Rigs differ in size, so the per-GPU rate is what makes rows comparable.
        + `<span class="per-gpu">${esc(fmtUsd(c.breakEvenPerHour / c.gpuCount))}${esc(t("/h per GPU"))}</span>`}</td>`;
}

function renderEarnBody(d) {
  const body = $("#earn-body");
  if (!body) return;
  const rigCell = (c) => `<td class="mono">${c.gpuCount}× ${esc(c.gpuClass)}${c.deployable === false ? " †" : ""}${c.copies > 1
    ? `<span class="per-gpu">${esc(t("{n} copies at once", { n: c.copies }))}</span>` : ""}</td>`;
  // Machines running exactly this rig now, read from what each host publishes.
  // No machine of exactly this size, yet a figure: it is measured per GPU, on
  // the other machines with this kind of GPU.
  const nowCell = (c) => `<td class="num now">${c.machines == null ? "—" : esc(String(c.machines))}${c.hosts
    ? `<span class="per-gpu">${esc(t("hosts: {n}", { n: c.hosts }))}</span>`
    : c.machines === 0 && c.gnkPerDay ? `<span class="per-gpu">${esc(t("measured on other {gpu} machines", { gpu: c.gpuClass }))}</span>` : ""}</td>`;
  const rows = d.configs.map((c) => `
    <tr${c.deployable === false ? ' class="own-config"' : ""} title="${esc(t("Measured on {n} GPUs", { n: c.sampleGpus }))}">
      ${rigCell(c)}
      <td>${esc(shortModel(c.model))}</td>
      ${nowCell(c)}
      ${earnCells(c, d.price && d.price.usd)}
    </tr>`).join("")
    // Setups Gonka publishes that no host runs now: there to pick, with nothing measured.
    + (d.noHosts || []).map((c) => `
    <tr class="own-config none-yet">
      ${rigCell(c)}
      <td>${esc(shortModel(c.model))}</td>
      ${nowCell(c)}
      <td class="dim" colspan="3">${esc(t("No host runs this right now, so there is no figure for it today."))}</td>
    </tr>`).join("");
  // Every rig in the calculator, the unmeasured ones last: "c3" or "n1".
  const calcRigs = [...d.configs.map((c, i) => ({ c, v: "c" + i })), ...(d.noHosts || []).map((c, i) => ({ c, v: "n" + i, none: true }))];
  // Open on the setup picked on Host Setup's first step, when there is one.
  const wp = WELCOME.pick;
  const start = wp && calcRigs.find(({ c }) => c.model === wp.model && c.gpuClass === wp.gpu && c.gpuCount === wp.count);

  // Machines left out because their weight cannot come from the GPUs their host reports.
  const leftOut = (d.leftOut || []).map((x) => t("{gpu} — machines: {n}, hosts: {h}", { gpu: x.gpuClass, n: x.machines, h: x.hosts })).join("; ");

  body.innerHTML = `
    <a href="#" class="earn-jump" id="earn-jump">${esc(t("Skip to the calculator ↓"))}</a>
    <div class="rent-check">
      ${more("How to read these figures", `
        <p>${esc(t("Measured on the machines running each setup now. A range is what the middle half of the hosts running that setup earn: the lowest quarter and the highest quarter are left aside, and so are hosts that report far fewer GPUs than their weight takes. A single figure is the middle machine, where fewer than four hosts run that setup or where it is measured on the same GPUs running other models; the small line under it says which. Hosts report their own hardware and the network does not check it, and setups, tuning and time on the network differ, so what your rig earns can differ. Before you rent, look at the hosts that run it."))}</p>
        <p>${esc(d.withoutData.length
          ? t("Only rigs this app can set up, for models the network is paying for today. Left out: {list}.",
              { list: d.withoutData.map(shortModel).join(", ") })
          : t("Only rigs this app can set up, for models the network is paying for today."))}</p>
        <p>${esc(t("Machines now: the machines on the network running exactly that rig and model right now, as their hosts report them, and how many hosts they belong to."))}</p>
        ${leftOut ? `<p>${esc(t("Left out of these figures: {list}. Their weight per GPU is more than {x} times that of a typical machine with the same GPUs, so they cannot be the hardware their hosts report.", { list: leftOut, x: d.leftOutAbove || 3 }))}</p>` : ""}`)}
      <a href="#" id="earn-hosts">${esc(t("See every host →"))}</a></div>
    <table class="earn-table">
      <thead><tr>
        <th>${esc(t("Rig"))}${tip(TIPS.rig)}</th><th>${esc(t("Model"))}${tip(TIPS.model)}</th>
        <th class="num">${esc(t("Machines now"))}${tip("Machines on the network running exactly this rig and model right now, as their hosts report them.")}</th>
        <th class="num">${esc(t("GNK a day"))}${tip(TIPS.gnkDay)}</th><th class="num">${esc(t("Worth"))}${tip(TIPS.worth)}</th>
        <th class="num">${esc(t("Rent below"))}${tip(TIPS.rentBelow)}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${d.configs.some((c) => c.deployable === false) ? `<div class="earn-scope">${esc(
      t("† The network runs this and pays for it, but no ready-made configuration has been published, so this app cannot set it up for you — you would have to write your own node-config."))}</div>` : ""}

    <div class="earn-calc">
      <div class="earn-calc-title">${esc(t("Will it pay for itself?"))}</div>
      <div class="earn-calc-lead">${esc(t("Pick a rig, type what you pay for it, and see whether what it mines covers the cost."))}</div>
      <div class="earn-calc-row">
        <select id="earn-pick">${calcRigs.map(({ c, v, none }) =>
          `<option value="${v}" data-gpu="${esc(c.gpuClass)}" data-count="${c.gpuCount}"${start && start.v === v ? " selected" : ""}>${c.gpuCount}× ${esc(c.gpuClass)} — ${esc(shortModel(c.model))}${c.copies > 1 ? ` (${esc(t("{n} copies", { n: c.copies }))})` : ""}${none
            ? ` (${esc(t("no host runs it right now"))})` : ""}</option>`).join("")}</select>
        <input id="earn-cost" type="number" min="0" step="0.01" placeholder="${esc(t("what you pay"))}" />
        <select id="earn-unit">
          <option value="24">${esc(t("per hour"))}</option>
          <option value="1">${esc(t("per day"))}</option>
          <option value="0.0333333">${esc(t("per month"))}</option>
        </select>
      </div>
      <div id="earn-rent-hint" class="earn-scope"></div>
      <div id="earn-out" class="earn-out"></div>
    </div>

    <div class="earn-calc earn-rent">
      <div class="earn-calc-title">${esc(t("Compare with providers"))}</div>
      <div class="earn-calc-lead">${esc(t("What renting each rig costs at a provider right now, against what it earns. Dedicated servers only."))}</div>
      <div id="earn-rent-body"></div>
    </div>

    <ul class="earn-notes">
      <li>${esc(t("A rough estimate, not a promise: what hosts that did their work were paid in the last epochs, for GPUs like these. Hosts that missed too much were paid nothing; that is not counted against these figures."))}</li>
      <li>${esc(t("Each number is the typical node of that kind this epoch, not the best or the worst."))}</li>
      <li>${esc(t("Compare with the price of a dedicated server. Spot, interruptible or preemptible servers look cheaper, but the provider can take them back at any moment, and a node stopped partway through an epoch is paid nothing for it."))}</li>
      <li>${esc(t("Mining is not paid out at once: each epoch's reward is released in {epochs} slices, one per epoch, so it arrives over about {days} days.", { epochs: d.vesting.epochs, days: Math.round(d.vesting.days) }))}</li>
      <li>${esc(t("A new node earns less at first, while it proves itself to the network."))}</li>
      <li>${esc(t("Every GPU that joins lowers what each one earns, because the amount minted per epoch does not grow with them."))}</li>
      <li>${esc(t("Mined GNK is only money once sold, and the price moves."))}</li>
      <li>${esc(t("Anything calling itself GNK on Solana is fake."))}</li>
    </ul>
    <div class="earn-src">
      ${esc(t("Epoch {epoch}: {gnk} GNK shared between {hosts} hosts over {hours} hours.", {
        // What the hosts were paid, not what was minted (a part never reaches them).
        epoch: d.epoch.paidEpoch || d.epoch.index, gnk: fmtGnk(d.epoch.paidGnk || d.epoch.mintedGnk),
        hosts: d.epoch.paidHosts || d.epoch.participants, hours: d.epoch.hours.toFixed(1)
      }))}
      ${d.price.usd ? esc(t("GNK price {price}, the middle of {n} sources: {list}.", {
        price: fmtPrice(d.price.usd), n: d.price.sources.length, list: d.price.sources.map((s) => s.name).join(", ")
      })) : ""}
    </div>`;

  $("#earn-jump").onclick = (e) => {
    e.preventDefault();
    $(".earn-calc").scrollIntoView({ behavior: "smooth", block: "start" });
    $("#earn-cost").focus({ preventScroll: true });
  };
  // Every host on the network, in Gonka Host Monitor/Vote/Optimize: close this panel and open its host list.
  $("#earn-hosts").onclick = async (e) => {
    e.preventDefault();
    if ($("#sheet-close")) $("#sheet-close").click();
    await showMonitor();
    monGo("network");
    setTimeout(() => { const h = $("#mon-hosts"); if (h) h.scrollIntoView({ block: "start" }); }, 50);
  };

  const pick = $("#earn-pick"), cost = $("#earn-cost"), unit = $("#earn-unit"), out = $("#earn-out");
  const recalc = () => {
    const chosen = calcRigs.find((r) => r.v === pick.value);
    const c = chosen && chosen.c;
    // Nothing measured to compare a price with: say so, whatever was typed.
    if (chosen && chosen.none) {
      const notes = [t("No host runs {rig} for {model} right now, so there is no measured figure to compare your price with. It appears here by itself once hosts run it.",
        { rig: `${c.gpuCount}× ${c.gpuClass}`, model: shortModel(c.model) })];
      const near = closestMeasured(c.gpuClass, d.classes);
      if (near.length) notes.push(t("Closest GPUs measured today: {list}.", {
        list: near.map((k) => t("{gpu}, about {gnk} GNK per GPU a day", { gpu: k.id, gnk: fmtGnk(k.gnkPerGpuPerDay) })).join(" · ")
      }));
      const typed = Number(cost.value);
      if (isFinite(typed) && typed > 0) {
        const perDay = typed * Number(unit.value);
        notes.push(t("You pay {usd} a day.", { usd: fmtUsd(perDay) }));
        if (d.price.usd) notes.push(t("To pay for itself at that price, it would have to mine {gnk} GNK a day.", { gnk: fmtGnk(perDay / d.price.usd) }));
      }
      out.innerHTML = notes.map((l) => `<div>${esc(l)}</div>`).join("");
      return;
    }
    const paid = Number(cost.value);
    if (!c || !isFinite(paid) || paid <= 0) { out.innerHTML = ""; return; }
    const perDayCost = paid * Number(unit.value);
    const earnUsd = c.usdPerDay;
    const r = c.range && d.price.usd ? { low: c.range.low, high: c.range.high, lowUsd: c.range.low * d.price.usd, highUsd: c.range.high * d.price.usd } : null;
    const two = (a, b, f) => `${f(a)} – ${f(b)}`;
    const lines = [r
      ? t("It mines {gnk} GNK a day{usd}.", { gnk: two(r.low, r.high, fmtGnk), usd: ", " + t("worth {usd}", { usd: two(r.lowUsd, r.highUsd, fmtUsd) }) })
      : t("It mines {gnk} GNK a day{usd}.", { gnk: fmtGnk(c.gnkPerDay), usd: earnUsd == null ? "" : ", " + t("worth {usd}", { usd: fmtUsd(earnUsd) }) })];
    if (r) lines.push(t("That range is what the middle half of the hosts running it earn."));
    else if (c.basis === "class") lines.push(t("One figure, not a range: no host runs this model on {gpu}, so it is measured on {gpu} running other models.", { gpu: c.gpuClass }));
    else if (c.measuredHosts != null) lines.push(c.measuredHosts === 1 ? t("One figure, not a range: it is measured on only 1 host.")
      : c.measuredHosts < 4 ? t("One figure, not a range: it is measured on only {n} hosts.", { n: c.measuredHosts })
      : t("One figure, not a range: too few hosts for one, once hosts that report far fewer GPUs than their weight takes are left out."));
    if (c.machines != null) lines.push(t("Machines running this now: {m} · hosts: {h}", { m: c.machines, h: c.hosts }));
    lines.push(t("You pay {usd} a day.", { usd: fmtUsd(perDayCost) }));
    if (earnUsd != null && r) {
      // The same answer for the middle half of hosts: behind at both ends, ahead at both, or either.
      const lo = r.lowUsd - perDayCost, hi = r.highUsd - perDayCost;
      lines.push(`<b>${esc(hi < 0
        ? t("Behind by {usd} a day, {month} over 30 days.", { usd: two(-hi, -lo, fmtUsd), month: two(-hi * 30, -lo * 30, fmtUsd) })
        : lo >= 0
          ? t("Ahead by {usd} a day, {month} over 30 days.", { usd: two(lo, hi, fmtUsd), month: two(lo * 30, hi * 30, fmtUsd) })
          : t("From behind by {short} to ahead by {left} a day, depending on the host.", { short: fmtUsd(-lo), left: fmtUsd(hi) }))}</b>`);
      lines.push(t("That is {price} per GNK, against {market} to buy it right now.", {
        price: two(perDayCost / r.high, perDayCost / r.low, fmtPrice), market: fmtPrice(d.price.usd)
      }));
    } else if (earnUsd != null) {
      const diff = earnUsd - perDayCost;
      lines.push(`<b>${esc(diff >= 0
        ? t("Ahead by {usd} a day, {month} over 30 days.", { usd: fmtUsd(diff), month: fmtUsd(diff * 30) })
        : t("Behind by {usd} a day, {month} over 30 days.", { usd: fmtUsd(-diff), month: fmtUsd(-diff * 30) }))}</b>`);
      // The whole question in one number: what mining a coin costs you, next
      // to what a coin costs on the market.
      lines.push(t("That is {price} per GNK, against {market} to buy it right now.", {
        price: fmtPrice(perDayCost / c.gnkPerDay), market: fmtPrice(d.price.usd)
      }));
    }
    if (earnUsd != null) {
      // Rent is due now; the coins trickle out over the vesting period, so the
      // first month pays a fraction of what it earns.
      if (d.vesting.epochs > 0) {
        const epochsIn30 = 30 * 24 / d.epoch.hours;
        const share = Math.min(1, (epochsIn30 + 1) / (2 * d.vesting.epochs));
        lines.push(t("In the first 30 days you would actually receive about {pct}% of that, because of the slow release; the rest keeps arriving after you stop.",
          { pct: (share * 100).toFixed(0) }));
      }
    }
    out.innerHTML = lines.map((l) => `<div>${l.startsWith("<b>") ? l : esc(l)}</div>`).join("");
  };
  pick.onchange = () => { recalc(); renderRentHint(); };
  unit.onchange = recalc;
  cost.oninput = recalc;
  if (start) recalc();
  // Rental prices arrive after this; when they are already here, show them at once.
  RENT_VIEW = "list";
  renderRent();
  if (EARN_TO_CALC) {
    EARN_TO_CALC = false;
    $(".earn-calc").scrollIntoView({ block: "start" });
    cost.focus({ preventScroll: true });
  }
}

/* The two tools' pictures on the home screen: a server being set up, and a network being watched. */
const HOME_ICONS = {
  host: `<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="6.5" rx="2"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="2"/><circle cx="7.5" cy="7.25" r="1"/><circle cx="7.5" cy="16.75" r="1"/><path d="M12 7.25h5M12 16.75h5"/></svg>`,
  monitor: `<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="17.5" r="2.2"/><circle cx="19" cy="17.5" r="2.2"/><circle cx="12" cy="12.5" r="1.6"/><path d="M12 7.2v3.7M10.7 13.5 6.8 16.2M13.3 13.5l3.9 2.7M7.2 17.5h9.6"/></svg>`
};
/** "Start →" with its arrow as a piece of its own, so the arrow can move when the card is pointed at. */
function goLabel(text) {
  const m = /^(.*?)\s*([→←])$/.exec(text);
  return m ? `${esc(m[1])} <i aria-hidden="true">${m[2]}</i>` : esc(text);
}

/*
 * The home screen's backdrop: a slow constellation, machines joined into a
 * network, with a spark of work crossing it now and then. Drawn on one canvas
 * behind the page, only while the home screen is showing; still, when the
 * computer asks for less motion.
 */
const HOME_NET = { raf: 0, nodes: [], sparks: [], w: 0, h: 0, last: 0, nextSpark: 0 };
function homeNetStart() {
  const cv = $("#home-net");
  if (!cv || !cv.getContext) return;
  const ctx = cv.getContext("2d");
  const still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const size = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    HOME_NET.w = window.innerWidth; HOME_NET.h = window.innerHeight;
    cv.width = Math.round(HOME_NET.w * dpr); cv.height = Math.round(HOME_NET.h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const want = Math.max(24, Math.min(80, Math.round(HOME_NET.w * HOME_NET.h / 21000)));
    while (HOME_NET.nodes.length < want) HOME_NET.nodes.push({ x: Math.random() * HOME_NET.w, y: Math.random() * HOME_NET.h, vx: (Math.random() - 0.5) * 9, vy: (Math.random() - 0.5) * 9, r: 1 + Math.random() * 1.6 });
    HOME_NET.nodes.length = want;
  };
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const draw = (now) => {
    HOME_NET.raf = 0;
    if (!document.body.classList.contains("on-home")) return;      // stopped until the home screen is back
    const dt = Math.min(0.05, (now - (HOME_NET.last || now)) / 1000); HOME_NET.last = now;
    const { w, h, nodes, sparks } = HOME_NET;
    const ink = css("--text") || "#eaeae8", glow = css("--glow") || "127, 176, 148";
    ctx.clearRect(0, 0, w, h);
    for (const n of nodes) {
      n.x += n.vx * dt; n.y += n.vy * dt;
      if (n.x < -20) n.x = w + 20; else if (n.x > w + 20) n.x = -20;
      if (n.y < -20) n.y = h + 20; else if (n.y > h + 20) n.y = -20;
    }
    const REACH = 150, links = [];
    ctx.lineWidth = 1; ctx.strokeStyle = ink;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > REACH) continue;
      links.push([a, b]);
      ctx.globalAlpha = (1 - d / REACH) * 0.24;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.fillStyle = ink;
    for (const n of nodes) { ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, 6.2832); ctx.fill(); }
    // a spark of work crossing one link
    if (!still && now > HOME_NET.nextSpark && links.length) {
      const [a, b] = links[Math.floor(Math.random() * links.length)];
      sparks.push({ a, b, t: 0 }); HOME_NET.nextSpark = now + 500 + Math.random() * 900;
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]; s.t += dt / 0.9;
      if (s.t >= 1) { sparks.splice(i, 1); continue; }
      const x = s.a.x + (s.b.x - s.a.x) * s.t, y = s.a.y + (s.b.y - s.a.y) * s.t, fade = Math.sin(s.t * Math.PI);
      const g = ctx.createRadialGradient(x, y, 0, x, y, 9);
      g.addColorStop(0, `rgba(${glow}, ${0.9 * fade})`); g.addColorStop(1, `rgba(${glow}, 0)`);
      ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 9, 0, 6.2832); ctx.fill(); ctx.fillStyle = ink;
    }
    ctx.globalAlpha = 1;
    if (!still) HOME_NET.raf = requestAnimationFrame(draw);
  };
  if (!HOME_NET.sized) { HOME_NET.sized = true; window.addEventListener("resize", () => { size(); if (!HOME_NET.raf) HOME_NET.raf = requestAnimationFrame(draw); }); }
  size();
  HOME_NET.last = 0;
  if (!HOME_NET.raf) HOME_NET.raf = requestAnimationFrame(draw);
}

/* The light that follows the pointer across a card you can press: polish.css reads --mx and --my. */
document.addEventListener("pointermove", (e) => {
  const card = e.target.closest && e.target.closest(".tool-card, .mon-door, .mon-node-card, .mon-action, .choice, .rent-provider");
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty("--mx", (e.clientX - r.left) + "px");
  card.style.setProperty("--my", (e.clientY - r.top) + "px");
}, { passive: true });

function renderHome() {
  const el = $("#home");
  if (!el) return;
  // A setup underway in this session, or one saved by an earlier run (the
  // same "worth resuming" threshold the Welcome step uses).
  const saved = resumePoint(loadSession());
  const stepIdx = S.step > 0 ? S.step : (saved > 1 ? saved : 0);
  const finished = stepIdx === STEPS.length - 1;
  const progress = stepIdx && !finished ? t(STEPS[stepIdx].label) : "";
  el.innerHTML = `
    <div class="home-wrap">
      <div class="home-top">
        <header class="home-brand">
          <div class="gnot-mark home"><b>GNOT</b><span>The Gonka Network Onboarding Tool</span></div>
        </header>
        <button class="earn-strip" id="earn-strip" hidden></button>
      </div>
      <div class="home-epoch" id="home-epoch" hidden></div>
      <!-- Use Gonka, when it is switched on: an ask box, ready to type into (renderer/use.js). The two tools for
           hosts stand under it. -->${typeof ugHomePanel === "function" ? ugHomePanel() : ""}
      <!-- Each card leads with the tool's name; what it does stands under it. Its icon stands a second time, large
           and faint, in the card's upper corner (.tool-art). -->
      <div class="tool-grid home-choices">
        <button class="tool-card big" id="tool-host">
          <span class="tool-art" aria-hidden="true">${HOME_ICONS.host}</span>
          <span class="tool-icon" aria-hidden="true">${HOME_ICONS.host}</span>
          <span class="tool-name"><span>Gonka Host Setup</span></span>
          <span class="tool-tag">${esc(t("Set up a node"))}</span>
          ${progress ? `<span class="tool-badge live">${esc(t("In progress: {step}", { step: progress }))}</span>` : finished ? `<span class="tool-badge live">${esc(t("Your node is set up"))}</span>` : ""}
          <span class="tool-desc">${esc(t("From a rented GPU server to a registered, earning node. Step by step, no command line."))}</span>
          <span class="tool-go">${goLabel(progress || finished ? t("Continue →") : t("Start →"))}</span>
        </button>
        <button class="tool-card big" id="tool-monitor">
          <span class="tool-art" aria-hidden="true">${HOME_ICONS.monitor}</span>
          <span class="tool-icon" aria-hidden="true">${HOME_ICONS.monitor}</span>
          <span class="tool-name"><span>Gonka Host Monitor/<wbr>Vote/<wbr>Optimize</span></span>
          <span class="tool-tag">${esc(t("Watch nodes, vote, optimize"))}</span>
          <span class="tool-desc">${esc(t("Your node, every host, the whole network and what it is voting on, at a glance."))} ${esc(t("With the Checkup & Optimizer for your own node."))}</span>
          <span class="tool-go">${goLabel(t("Open →"))}</span>
        </button>
      </div>
      <footer class="home-foot">
        <div>
          <div class="pickers">
            <select id="home-lang">${languageOptions()}</select>
            <select id="home-theme">${$("#theme-pick").innerHTML}</select>
          </div>
          <div style="margin-top:10px">${esc(t("Need help?"))} <a href="#" data-doc="discord">Gonka Discord</a> ·
            <a href="#" data-doc="faq">FAQ</a> · <a href="#" data-doc="website">${esc(t("GNOT website"))}</a> ·
            <a href="#" data-doc="sourceCode">${esc(t("Source code"))}</a></div>
        </div>
        <div class="version-line" id="home-version"></div>
      </footer>
    </div>`;
  // "Continue" continues: with an earlier setup on offer, it is taken up
  // straight away instead of leaving the choice on the Welcome page.
  $("#tool-host").onclick = () => {
    showHostSetup();
    if (S.step === 0 && S.sessionOffered && $("#b-resume")) $("#b-resume").click();
  };
  $("#tool-monitor").onclick = () => showMonitor();
  if (typeof ugWireHome === "function") ugWireHome();   // Use Gonka, when it is switched on (renderer/use.js)
  renderEarnStrip();
  if (typeof monRenderEpoch === "function") monRenderEpoch();   // the epoch's clock, here too
  homeNetStart();
  $("#home-lang").onchange = (e) => setLanguage(e.target.value);
  const ht = $("#home-theme");
  ht.value = THEME.get();
  ht.onchange = () => setTheme(ht.value);
  el.querySelectorAll("a[data-doc]").forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); api("openExternal", { url: S.K.docs[a.dataset.doc] }); };
  });
  renderVersionLine();
}

function showHome() {
  document.body.classList.remove("on-use");
  document.body.classList.add("on-home");
  document.title = "GNOT — The Gonka Network Onboarding Tool";
  renderHome();
  // Nothing to lose by closing from here, unless a server is still connected.
  window.gonka.setCloseGuard(!!S.connected && !S.setupFinished);
}

function showHostSetup() {
  document.body.classList.remove("on-home", "on-use");
  document.title = "Gonka Host Setup — GNOT";
  window.gonka.setCloseGuard(!S.setupFinished);
}

(async function boot() {
  window.gonka.onLog(({ line, stream }) => logLine(line, stream));
  $("#console-bar").onclick = () => toggleConsole();
  initTerminal();
  // Gate before anything else renders: a blocked version must not be able
  // to start a setup it can only get wrong.
  if (await checkForUpdate()) return;
  S.K = await api("knowledge");
  S.platform = (await api("platform")).platform;
  $("#link-discord").onclick = (e) => { e.preventDefault(); api("openExternal", { url: S.K.docs.discord }); };
  $("#link-faq").onclick = (e) => { e.preventDefault(); api("openExternal", { url: S.K.docs.faq }); };
  $("#link-hub").onclick = (e) => { e.preventDefault(); api("openExternal", { url: S.K.docs.website }); };
  $("#link-source").onclick = (e) => { e.preventDefault(); api("openExternal", { url: S.K.docs.sourceCode }); };
  $("#link-home").onclick = (e) => { e.preventDefault(); showHome(); };
  $("#rail-restart").onclick = () => startOver();

  // Theme: applied to <html> so the CSS variable blocks switch wholesale.
  // Chosen once, remembered forever — the setup can span days across restarts.
  const tp = $("#theme-pick");
  tp.value = THEME.get();
  tp.onchange = () => setTheme(tp.value);

  const lp = $("#lang-pick");
  lp.innerHTML = languageOptions();
  lp.onchange = () => setLanguage(lp.value);
  new MutationObserver(() => translateShortStrings()).observe($("#stage"), { childList: true, subtree: true });

  applyChrome();
  renderRail();
  paintLook();
  await repairSession();
  let fresh = false;
  try { fresh = sessionStorage.getItem(FRESH_SETUP_KEY) === "1"; sessionStorage.removeItem(FRESH_SETUP_KEY); } catch (_) {}
  go(0);
  if (fresh) showHostSetup(); else showHome();

  // Epoch countdown bar: its own clock, steered by the chain; read more often
  // as the Proof of Compute comes near (also catches the new epoch).
  startEpochBar();
  setInterval(renderFetched, 15000);
  // A release that comes out while the app is open (watchForUpdates).
  setInterval(watchForUpdates, 60 * 60 * 1000);
})();

/* ------------------------------------------------------------------ */
/* Command line in the activity log                                    */
/* Lets someone poke at their own server without leaving the wizard —  */
/* check containers, tail a log, look at disk — at any step.           */
/* ------------------------------------------------------------------ */
const TERM = { history: [], idx: -1, busy: false };

async function refreshTermPrompt() {
  const promptEl = $("#console-prompt");
  const input = $("#console-input");
  if (!promptEl || !input) return;
  try {
    const r = await api("termCwd");
    if (r && r.connected) {
      TERM.cwd = r.cwd;
      promptEl.textContent = (r.cwd || "~") + " $";
      input.disabled = false;
      input.placeholder = t("run a command on your server — try: docker compose ps");
      return;
    }
  } catch (_) {}
  promptEl.textContent = t("not connected");
  input.disabled = true;
  input.placeholder = t("connect to a server first");
}

function initTerminal() {
  const form = $("#console-cmd");
  const input = $("#console-input");
  if (!form || !input) return;

  form.onsubmit = async (e) => {
    e.preventDefault();
    const cmd = input.value.trim();
    if (!cmd || TERM.busy) return;
    TERM.history.push(cmd);
    TERM.idx = TERM.history.length;
    input.value = "";
    // Echo it so the log reads like a transcript rather than loose output.
    logLine(`\n${TERM.cwd || "~"} $ ${cmd}\n`);
    TERM.busy = true;
    reportRunning();
    input.disabled = true;
    try {
      const r = await api("termRun", { command: cmd });
      if (r && r.output) logLine(r.output.endsWith("\n") ? r.output : r.output + "\n");
      if (r && r.cwd) TERM.cwd = r.cwd;
      if (r && r.code) logLine(`(exit code ${r.code})\n`, "stderr");
    } catch (err) {
      logLine(err.message + "\n", "stderr");
    } finally {
      TERM.busy = false;
      reportRunning();
      input.disabled = false;
      await refreshTermPrompt();
      input.focus();
    }
  };

  // Up/down through previous commands, like a real shell.
  input.onkeydown = (e) => {
    if (e.key === "ArrowUp") {
      if (!TERM.history.length) return;
      e.preventDefault();
      TERM.idx = Math.max(0, TERM.idx - 1);
      input.value = TERM.history[TERM.idx] || "";
    } else if (e.key === "ArrowDown") {
      if (!TERM.history.length) return;
      e.preventDefault();
      TERM.idx = Math.min(TERM.history.length, TERM.idx + 1);
      input.value = TERM.history[TERM.idx] || "";
    }
  };
  refreshTermPrompt();
}

/* ------------------------------------------------------------------ */
/* Update gate                                                         */
/* Every update is required: an outdated copy can't be used until it   */
/* updates. Gonka changes often, and a stale setup tool fails in ways  */
/* that cost people rented GPU time.                                   */
/* ------------------------------------------------------------------ */
// Installed copies on Windows and macOS download, verify and install updates
// themselves (updater.js): no browser, so no SmartScreen/Gatekeeper prompt
// and no hunting for the file. Anything else, or a failed attempt, gets the link.
async function checkForUpdate() {
  let u = null;
  try { u = await api("updateState"); } catch (_) { return false; }
  S.update = u;                                  // for the version line in the rail
  if (!u || !u.checked) return false;            // offline / no manifest: carry on
  const auto = !!u.autoUpdate;

  if (u.state === "required") { updateGate(u); return true; }   // stop the wizard from booting
  return false;
}

/** The update screen: a version that is out of date goes no further. */
function updateGate(u) {
  const auto = !!u.autoUpdate;
  {
    document.body.innerHTML = `
      <div style="height:100vh; display:flex; align-items:center; justify-content:center; padding:40px">
        <div style="max-width:560px">
          <div class="step-eyebrow">${t("Update required")}</div>
          <h1 style="font-size:26px; margin:0 0 10px">${t("A new version is ready")}</h1>
          <p class="lede">${t("You have version {have}, and version {need} is out. Every update is required, so everyone runs the version that works with the Gonka network today.",
            { have: esc(u.current), need: esc(u.latest) })}</p>
          ${u.notes ? `<div class="card"><h4>${t("What changed")}</h4><p class="small">${esc(u.notes)}</p></div>` : ""}
          <div class="btn-row">
            ${auto ? `<button class="primary" id="u-auto">${t("Update now")}</button>`
              : u.url ? `<button class="primary" id="u-get">${t("Download version {v}", { v: esc(u.latest) })}</button>` : ""}
            <button id="u-quit">${t("Quit")}</button>
          </div>
          <p class="small" id="u-status" style="margin-top:14px">${auto
            ? t("Takes about a minute: the app closes, installs version {v} and reopens by itself. Your progress, wallet and settings are kept.", { v: esc(u.latest) })
            : t("Install it over the top of this one — your progress, wallet and settings are kept.")}</p>
          ${u.sha256 ? `<p class="small mono" style="margin-top:10px; word-break:break-all">SHA-256: ${esc(u.sha256)}</p>` : ""}
        </div>
      </div>`;
    const get = $("#u-get");
    if (get) get.onclick = () => api("openExternal", { url: u.url });
    const upd = $("#u-auto");
    if (upd) upd.onclick = () => runUpdate(u, upd, $("#u-status"));
    $("#u-quit").onclick = () => { window.gonka.allowClose && window.gonka.allowClose(); window.close(); };
  }
}

/* ---- A release that came out while the app is open --------------------
   Looked for every hour. Normally a calm note: carry on until nothing is
   running, close GNOT, and it updates at the next opening, where Host Setup
   picks up the saved progress; or "Update now" while nothing runs. A release
   marked urgent brings up the update screen as soon as nothing is running.
   Nobody is cut off in the middle of anything, and an old version cannot be
   opened again. */
function appBusy() {
  if (S.consoleBusy || TERM.busy) return true;
  if (typeof MON === "undefined" || !MON) return false;
  return !!((MON.srv && MON.srv.busy) || (MON.down && MON.down.busy) || (MON.link && MON.link.busy)
    || (MON.ballot && (MON.ballot.stage === "checking" || MON.ballot.stage === "sending")));
}
async function watchForUpdates() {
  let u;
  try { u = await api("updateCheck"); } catch (_) { return; }
  if (!u || !u.checked || u.state !== "required") return;
  S.update = { ...(S.update || {}), ...u };
  showUpdateNote(u);
}
function showUpdateNote(u) {
  clearInterval(showUpdateNote.timer);
  let el = $("#update-note");
  if (!el) {
    el = document.createElement("div");
    el.id = "update-note";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  const paint = () => {
    const busy = appBusy();
    // Urgent: the update screen, the moment nothing is running.
    if (u.urgent && !busy) { clearInterval(showUpdateNote.timer); saveSession(); updateGate(u); return; }
    if (el.dataset.updating) return;
    el.innerHTML = `
      <b>${esc(t("Version {v} of GNOT is out", { v: u.latest }))}</b>
      <p>${esc(u.urgent
        ? t("This update is needed now. It starts as soon as nothing is running.")
        : t("Carry on until nothing is running — finish the step you are in — then close GNOT. It updates when you open it again, and Host Setup brings you back to where you were."))}</p>
      ${busy ? `<p class="small">${loadingInline(t("Something is running now. Let it finish first."))}</p>`
        : u.autoUpdate && !u.urgent ? `<div class="btn-row"><button class="primary" id="update-now">${esc(t("Update now"))}</button></div><p class="small" id="update-status"></p>` : ""}`;
    const b = $("#update-now");
    if (b) b.onclick = () => { el.dataset.updating = "1"; saveSession(); runUpdate(u, b, $("#update-status")); };
  };
  paint();
  showUpdateNote.timer = setInterval(paint, 3000);
}

async function runUpdate(u, trigger, status) {
  if (trigger.dataset.busy) return;
  trigger.dataset.busy = "1";
  trigger.disabled = true;
  trigger.style.pointerEvents = "none";
  runUpdate.status = status;
  if (!runUpdate.listening) {
    runUpdate.listening = true;
    window.gonka.onUpdateProgress(({ got, total }) => {
      if (!runUpdate.status || runUpdate.done) return;
      const mb = (n) => Math.round(n / 1e6);
      runUpdate.status.innerHTML = loadingInline(total
        ? t("Downloading update… {pct}% ({got} of {total} MB)", { pct: Math.floor((got * 100) / total), got: mb(got), total: mb(total) })
        : t("Downloading update… {got} MB", { got: mb(got) }));
    });
  }
  status.innerHTML = loadingInline(t("Downloading update…"));
  try {
    await api("installUpdate");
    runUpdate.done = true;
    status.textContent = t("Installing version {v} — the app will close and reopen by itself in a few seconds.", { v: u.latest });
  } catch (err) {
    delete trigger.dataset.busy;
    trigger.disabled = false;
    trigger.style.pointerEvents = "";
    status.innerHTML = esc(t("The automatic update didn't work: {err}", { err: err.message })) +
      (u.url ? ` <a href="#" class="u-fallback">${t("Download it from the website instead")}</a>` : "");
    const f = status.querySelector(".u-fallback");
    if (f) f.onclick = (ev) => { ev.preventDefault(); api("openExternal", { url: u.url }); };
  }
}

/* Version line at the foot of the rail: which build this is, whether it's
   the newest, and when it was released — the first thing anyone helping
   with a problem will ask. */
function fmtReleaseDate(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y || !m || !d) return String(iso);
  try {
    return new Date(y, m - 1, d).toLocaleDateString(window.I18N.lang(), { year: "numeric", month: "short", day: "numeric" });
  } catch (_) { return String(iso); }
}

function renderVersionLine() {
  const u = S.update;
  if (!u || !u.current) return;
  // No "update available" state: an outdated copy never gets past the update gate.
  let led = "", status, tip;
  if (u.checked) {
    led = "ok";
    status = esc(t("Up to date"));
    tip = t("This is the newest version of The Gonka Network Onboarding Tool.");
  } else {
    status = esc(t("Couldn't check for updates"));
    tip = t("The update check needs an internet connection. It runs again next time the app opens.");
  }
  const html = `
    <div class="v-row"><span class="led ${led}"></span><span><span class="v-ver">v${esc(u.current)}</span> · <span class="v-status">${status}</span></span></div>
    ${u.released ? `<div class="v-date">${esc(t("Updated {date}", { date: fmtReleaseDate(u.released) }))}</div>` : ""}`;
  // The rail footer (inside Gonka Host Setup) and the home screen.
  for (const el of document.querySelectorAll("#app-version, #home-version")) {
    el.title = tip;
    el.innerHTML = html;
  }
}
