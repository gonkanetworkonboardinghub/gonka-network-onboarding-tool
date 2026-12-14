/* monitor.js — GNOT's "Gonka Host Monitor/Vote/Optimize".

   Three places, one menu: My nodes (the nodes this person follows, locked
   until there is one), The network (everyone on it, with every host listed
   underneath), and Votes (what the network is deciding, and where its shared
   money is and went). Point
   it at any node and it shows what the network itself says about it: whether
   it is in the epoch, what it earned, how well it worked next to the other
   hosts, what its wallet holds for fees, its hardware. Everything here is
   public information (src/services/monitor.js does the reading, the data job
   prepares what the chain will not hand over cheaply), so it asks for
   nothing: no key, no password, no access to a server.

   A node whose wallet is on this computer is "yours", and its page can also
   act: vote with it, open a command line on its server, and shut it down the
   way Gonka's guide says to (src/services/mynode.js). Those ask for the
   wallet passphrase or the server password each time; neither is kept.

   Shares $, esc, t, api and APP_NAME with app.js. Every name here starts with
   "mon" or "MON": the renderer scripts share one global scope. */

const MON = {
  view: "hub",        // "hub" | "mine" | "network" | "votes" | "node" | "add"
  from: null,         // the section a node's page was opened from: "mine" | "network"
  opened: false,      // the first visit lands on the first node kept, if any
  open: new Set(),    // proposals unfolded on the Votes page
  nodes: [],          // [{ address, name, wallet?, server? }] — the nodes this person keeps an eye on
  keyNames: [],       // the wallets in this computer's keyring, by name
  keyAddresses: [],   // …and their addresses, known without a passphrase
  panel: null,        // on your own node's page: "server" | "shutdown"
  srv: { address: null, busy: false, error: null, lines: [], cwd: "", history: [], idx: 0 },
  down: null,         // { address, data, busy, error, confirm } — the way out, for the node on screen
  link: null,         // { address, open, busy, error } — linking a node to its wallet here
  ballot: null,       // { id, address, option, stage, pass, fee, error, txhash } — a vote being cast
  plots: {},          // the charts on the page now, by id (monPlot)
  propFilter: "",     // the words looked for among the proposals
  propKind: "all",    // which proposals: "all" | "passed" | "rejected"
  address: null,      // the node on screen
  data: null,         // what the network says about it
  at: 0,              // when `data` was read
  error: null,
  busy: false,
  overview: null,     // the network as a whole (network and hosts pages)
  overviewAt: 0,
  overviewBusy: false,
  answers: {},        // address -> whether its public address answered when last asked (monitor.answers)
  hostFilter: "",
  gov: null,          // proposals
  govAt: 0,
  votes: {},          // proposal id -> [{ name, vote }] for the nodes kept here
  price: null,        // USD per GNK, when it can be had
  timer: null
};
const MON_REFRESH_MS = 2 * 60 * 1000;
const MON_NGONKA = 1e9;

/* ---- words and numbers ------------------------------------------------ */

const monLang = () => window.I18N.lang();
const monNum = (n, max = 0) => Number(n).toLocaleString(monLang(), { maximumFractionDigits: max });
/** ngonka as GNK: 4,141.76 GNK. Small amounts keep the digits that matter. */
function monGnk(ngonka) {
  const g = Number(ngonka) / MON_NGONKA;
  if (!isFinite(g)) return "—";
  const max = g === 0 ? 0 : Math.abs(g) < 0.01 ? 6 : Math.abs(g) < 10 ? 3 : Math.abs(g) < 1000 ? 2 : 0;
  return g.toLocaleString(monLang(), { maximumFractionDigits: max }) + " GNK";
}
/** Big amounts made short: 451.7M, 102.7M, 195.6k. */
function monShortNum(n) {
  const a = Math.abs(n);
  if (a >= 1e9) return monNum(n / 1e9, 2) + "B";
  if (a >= 1e6) return monNum(n / 1e6, 1) + "M";
  if (a >= 1e4) return monNum(n / 1e3, 1) + "k";
  return monNum(n, a < 10 ? 2 : 0);
}
const monGnkShort = (ngonka) => monShortNum(Number(ngonka) / MON_NGONKA) + " GNK";
const monUsd = (ngonka) => (MON.price ? "≈ $" + monShortNum(Number(ngonka) / MON_NGONKA * MON.price) : "");
const monPct = (share, max = 1) => (Number(share) * 100).toLocaleString(monLang(), { maximumFractionDigits: max }) + "%";
/** A turnout: whole percents, but a small one keeps a decimal, so a vote that has begun never reads "0%". */
const monTurnout = (share) => share > 0 && share < 0.001 ? t("under 0.1%") : monPct(share, share > 0 && share < 0.1 ? 1 : 0);
const monShort = (a) => (a && a.length > 20 ? a.slice(0, 10) + "…" + a.slice(-6) : a || "");
const monModel = (m) => String(m).split("/").pop();
const monDate = (iso) => { try { return new Date(iso).toLocaleDateString(monLang(), { year: "numeric", month: "short", day: "numeric" }); } catch (_) { return ""; } };
function monSpan(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (h >= 48) return t("{d} days", { d: Math.round(h / 24) });
  if (h >= 1) return t("{h} h {m} min", { h, m });
  return t("{m} min", { m: Math.max(1, m) });
}
/** "12 of 29" — written as figures so it reads the same in every language. */
const monPlace = (p) => (p ? t("{rank} of {of}", { rank: p.rank, of: p.of }) : "—");
const monName = (n) => (n.name ? n.name : monShort(n.address));
const monKept = (address) => MON.nodes.some((n) => n.address === address);
/** Yours: its wallet is in this computer's keyring, so it can sign for the node. */
const monOwn = (n) => !!(n && n.wallet && MON.keyNames.includes(n.wallet));
/** Yours, said on its page and in the list: its wallet is here, or its operator signed for it (renderer/checkup.js chkYoursHtml). */
const monMine = (n) => monOwn(n) || !!(n && n.proof);
/** Watched by the bell: a node of your own, or a followed one with "Alert me" switched on. */
const monWatched = (n) => monOwn(n) || !!(n && n.alert === true);
const MON_BELL = `<svg class="mon-bell" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>`;
/** A clock time some seconds from now, with the time zone named. */
const monAt = (seconds) => new Date(Date.now() + seconds * 1000).toLocaleString(monLang(), { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
/** Where the GNK price comes from: each market and what it says, small, under the price. */
const monPriceSources = () => (MON.priceSources && MON.priceSources.length
  ? `<div class="mon-tile-kinds">${MON.priceSources.map((s) => `<span>${esc(s.name)} <b>$${esc(Number(s.usd).toLocaleString(monLang(), { minimumFractionDigits: 3, maximumFractionDigits: 3 }))}</b></span>`).join("")}</div>`
  : "");
const monTile = (label, num, sub, help) => `
  <div class="mon-tile"><div class="mon-tile-label">${esc(label)}${help ? tip(help) : ""}</div>
    <div class="mon-tile-num">${esc(num)}</div>
    <div class="mon-tile-sub">${sub ? esc(sub) : "&nbsp;"}</div></div>`;

/* ---- coming and going -------------------------------------------------- */

/* The tool opens on its start page: three doors (My nodes, The network,
   Votes). Every other page has the same bar along the top: a back button
   that always says where it goes, the three sections as tabs, and Refresh. */

/** Open the tool on its start page; with an address, straight on that node's page. */
async function showMonitor(address) {
  document.body.classList.remove("on-home");
  document.body.classList.add("on-monitor");
  document.title = "Gonka Host Monitor/Vote/Optimize — GNOT";
  window.gonka.setCloseGuard(!!S.connected && !S.setupFinished);
  $("#monitor").innerHTML = `
    <div class="mon-shell">
      <header class="mon-top" id="mon-top"></header>
      <div class="mon-epoch" id="mon-epoch" hidden></div>
      <main class="mon-main" id="mon-main"></main>
    </div>`;
  try { MON.nodes = await api("monitorNodes"); } catch (_) { MON.nodes = []; }
  try { MON.keyNames = await api("keyNames"); } catch (_) { MON.keyNames = []; }
  try { MON.keyAddresses = await api("keyAddresses"); } catch (_) { MON.keyAddresses = []; }
  // The SSH key GNOT created on this computer, to offer when a server's key is not known.
  try { const k = await api("sshKeyInfo"); MON.sshKeyPath = (k && k.privatePath) || ""; } catch (_) { MON.sshKeyPath = ""; }
  await monAutoLink();
  api("gnkPrice").then((p) => { MON.price = p && p.usd ? p.usd : null; MON.priceSources = (p && p.sources) || []; monRenderMain(); }).catch(() => {});
  monRenderEpoch();
  if (address) monGo("node", address, "mine");
  else monGo("hub");
  if (!MON.timer) MON.timer = setInterval(monRefresh, MON_REFRESH_MS);
  monWatchDelegates();
}

function leaveMonitor() {
  if (MON.timer) { clearInterval(MON.timer); MON.timer = null; }
  document.body.classList.remove("on-monitor");
  showHome();
}

/**
 * Every move inside the tool goes through here. `from` says which section a
 * node's page was opened from ("mine" or "network"), so Back returns there.
 */
function monGo(view, address, from) {
  MON.view = view;
  if (view === "node") {
    if (address !== MON.address) { MON.data = null; MON.error = null; MON.panel = null; MON.down = null; MON.link = null; }
    MON.address = address;
    MON.from = from || (monKept(address) ? "mine" : "network");
  }
  monRenderTop();
  monRenderMain();
  const main = $("#mon-main");
  if (main) main.scrollTop = 0;
  enterPage(main);
  // The start page and My nodes show figures from the network page's reading too.
  if ((view === "hub" || view === "mine" || view === "network" || view === "votes") && (!MON.overview || Date.now() - MON.overviewAt > MON_REFRESH_MS)) monLoadOverview();
  // Open votes are counted on the start page, the network page and your own node's Vote button.
  if ((view === "hub" || view === "votes" || view === "network" || (view === "node" && monOwn(MON.nodes.find((n) => n.address === address)))) && !MON.gov) monLoadProposals();
  if (view === "node" && !MON.data) monLoad();
}

function monRefresh() {
  if (!document.body.classList.contains("on-monitor")) return;
  monWatchDelegates();
  if (MON.view === "network" || MON.view === "mine" || MON.view === "hub") monLoadOverview(true);
  // Never redraw under someone typing a passphrase.
  else if (MON.view === "votes") { if (!MON.ballot) monLoadProposals(); }
  else if (MON.view === "node") { if (!MON.choicesEdit || MON.choicesEdit.stage === "done") monLoad(true); }
}
/** The Refresh button: read the page's figures again now. */
function monRefreshNow() {
  if (MON.view === "node") monLoad();
  else if (MON.view === "votes") { MON.gov = null; monRenderMain(); monLoadProposals(); }
  else { monLoadOverview(); if (MON.view === "hub") monLoadProposals(); }
}

/* ---- the bar along the top --------------------------------------------- */

function monRenderTop() {
  const top = $("#mon-top");
  if (!top) return;
  const v = MON.view;
  const section = v === "node" ? MON.from : v === "add" ? "mine" : v;
  const back = v === "hub" ? { label: t("All tools"), go: null }
    : v === "node" ? { label: MON.from === "network" ? t("The network") : t("My nodes"), go: MON.from === "network" ? "network" : "mine" }
    : v === "add" ? { label: t("My nodes"), go: "mine" }
    : { label: "Monitor/Vote/Optimize", go: "hub" };
  const tab = (id, label) => `<button class="mon-tab2${section === id ? " on" : ""}" data-tab="${id}"${section === id ? ' aria-current="page"' : ""}>${esc(label)}</button>`;
  top.innerHTML = `
    <button class="mon-back" id="mon-back"><span aria-hidden="true">←</span> ${esc(back.label)}</button>
    ${v === "hub" ? `<span class="mon-top-title">Gonka Host Monitor/Vote/Optimize</span>`
      : `<nav class="mon-tabs2" aria-label="Gonka Host Monitor/Vote/Optimize">${tab("mine", t("My nodes"))}${tab("network", t("The network"))}${tab("votes", t("Votes"))}</nav>`}
    <div class="mon-top-tools"><span class="fetched" id="mon-fetched" data-at="0"></span><button class="mon-quiet mon-top-refresh" id="mon-refresh">${esc(t("Refresh"))}</button></div>`;
  monShowFetched();
  $("#mon-back").onclick = () => (back.go ? monGo(back.go) : leaveMonitor());
  top.querySelectorAll("[data-tab]").forEach((b) => { b.onclick = () => monGo(b.dataset.tab); });
  $("#mon-refresh").onclick = monRefreshNow;
}

/** When what this page shows was read: the node's own page, the proposals, or the network page's reading. */
function monShowFetched() {
  const el = $("#mon-fetched");
  if (!el) return;
  const v = MON.view;
  el.dataset.at = (v === "node" ? (MON.data ? MON.at : 0) : v === "votes" ? MON.govAt : v === "add" ? 0 : MON.overviewAt) || 0;
  renderFetched();
}

/* ---- where the epoch is ------------------------------------------------ */

/*
 * The strip under the top bar, on every page: which epoch, what the network
 * is doing, how far through the epoch it is, and the time to the next Proof
 * of Compute, ticking each second. It reads the same clock as Host Setup's
 * bar (pocState in app.js, re-read from the chain every two minutes), and
 * app.js calls this each second along with its own.
 */
function monRenderEpoch() {
  if (typeof pocState === "undefined" || !pocState) return;
  for (const id of ["mon-epoch", "home-epoch"]) monRenderEpochIn(document.getElementById(id));
}
function monRenderEpochIn(el) {
  if (!el) return;
  if (!el.firstChild) {
    el.innerHTML = `
      <span class="mon-ep-n"></span>
      <span class="mon-ep-phase"></span>
      <span class="mon-ep-track" aria-hidden="true"><i></i></span>
      <span class="mon-ep-pct"></span>
      <span class="mon-ep-next"></span>`;
    el.hidden = false;
  }
  const part = (cls) => el.querySelector(cls);
  const remain = Math.max(0, pocState.etaMs - (Date.now() - pocState.at));
  const totalMs = pocState.totalBlocks * pocState.secPerBlock * 1000;
  const frac = totalMs > 0 ? Math.min(1, Math.max(0, 1 - remain / totalMs)) : 0;
  const poc = /poc/i.test(pocState.phase || "");
  const hh = Math.floor(remain / 3600000), mm = Math.floor((remain % 3600000) / 60000), ss = Math.floor((remain % 60000) / 1000);
  const at = new Date(Date.now() + remain).toLocaleString(monLang(), { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  part(".mon-ep-n").textContent = pocState.epoch ? t("Epoch {n}", { n: pocState.epoch }) : "";
  const phase = part(".mon-ep-phase");
  phase.textContent = poc ? t("Proof of Compute now") : t("Serving inference");
  phase.classList.toggle("poc", poc);
  part(".mon-ep-track i").style.width = (frac * 100).toFixed(2) + "%";
  part(".mon-ep-pct").textContent = (frac * 100).toLocaleString(monLang(), { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + "%";
  part(".mon-ep-next").innerHTML = remain > 0
    ? `${esc(t("Next Proof of Compute"))} <b>${hh}h ${String(mm).padStart(2, "0")}m ${String(ss).padStart(2, "0")}s</b> · ${esc(at)}`
    : esc(t("Proof of Compute is starting"));
}

/* ---- the start page ----------------------------------------------------- */

const MON_ICONS = {
  mine: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4" width="17" height="6.5" rx="2"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="2"/><circle cx="7.5" cy="7.25" r="1"/><circle cx="7.5" cy="16.75" r="1"/><path d="M12 7.25h5M12 16.75h5"/></svg>`,
  network: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="17.5" r="2.2"/><circle cx="19" cy="17.5" r="2.2"/><circle cx="12" cy="12.5" r="1.6"/><path d="M12 7.2v3.7M10.7 13.5 6.8 16.2M13.3 13.5l3.9 2.7M7.2 17.5h9.6"/></svg>`,
  votes: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5h16v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5z"/><path d="M8 12.5V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5v8"/><path d="m10 8 1.6 1.6L14.5 6.5"/><path d="M8.5 16.5h7"/></svg>`
};

function monHubHtml() {
  const o = MON.overview, g = MON.gov;
  const open = g && g.proposals ? g.proposals.filter((p) => p.status === "VOTING_PERIOD").length : null;
  const inEpoch = o ? MON.nodes.filter((n) => o.hosts.some((h) => h.address === n.address)).length : null;
  const own = MON.nodes.filter(monOwn).length;
  const door = (go, title, text, figure, sub) => `
    <button class="mon-door" data-go="${go}">
      <span class="mon-door-icon">${MON_ICONS[go]}</span>
      <span class="mon-door-title">${esc(title)}</span>
      <span class="mon-door-text">${esc(text)}</span>
      <span class="mon-door-foot"><span class="mon-door-figure">${figure === null ? CHAIN_MINI : esc(figure)}</span><span class="mon-door-sub">${esc(sub || "")}</span></span>
      <span class="mon-door-go" aria-hidden="true">→</span>
    </button>`;
  const mineFigure = MON.nodes.length ? t(MON.nodes.length === 1 ? "1 node" : "{n} nodes", { n: monNum(MON.nodes.length) }) : t("Follow a node");
  const mineSub = !MON.nodes.length ? t("Yours or any other host's, by its address")
    : [inEpoch !== null ? t("{n} in this epoch", { n: monNum(inEpoch) }) : "", own ? t("{n} yours", { n: monNum(own) }) : ""].filter(Boolean).join(" · ");
  return `
    <div class="mon-hero">
      <div class="mon-eyebrow">GNOT</div>
      <h1>Gonka Host Monitor/Vote/Optimize</h1>
      <p>${esc(t("Follow your nodes, see the whole network, and vote on what it decides."))}</p>
    </div>
    <div class="mon-doors">
      ${door("mine", t("My nodes"), t("The nodes you follow, yours and anyone else's: how they are doing and what they earn."), mineFigure, mineSub)}
      ${door("network", t("The network"), t("Every host, its GPUs and what it is paid, epoch by epoch."),
        o ? t("{n} hosts", { n: monNum(o.hosts.length) }) : null,
        o ? [o.gpus && o.gpus.epoch === o.epoch.index ? t("{n} GPUs reported", { n: monNum(o.gpus.total) }) : "", t("epoch {n}", { n: o.epoch.index })].filter(Boolean).join(" · ") : "")}
      ${door("votes", t("Votes"), t("What the network is deciding, what each proposal asks for, and your vote."),
        open === null ? null : open === 0 ? t("No open votes") : open === 1 ? t("1 open vote") : t("{n} open votes", { n: open }),
        g && g.proposals ? t("{n} proposals so far", { n: monNum(g.proposals.length) }) : "")}
    </div>
    <p class="small mon-hub-foot">${esc(MON.nodes.some(monOwn)
      ? t("Public information from the Gonka network. Passwords and passphrases are asked for each time and never kept.")
      : t("Public information from the Gonka network. No key, no password."))}</p>`;
}

async function monSave() {
  try { MON.nodes = await api("monitorSaveNodes", { nodes: MON.nodes }); } catch (_) { /* kept for this session at least */ }
  // A node newly watched (yours, or alerts switched on) or no longer: the bell looks now.
  if (typeof watchSoon === "function" && MON.nodes.filter(monWatched).length !== WATCH.own) watchSoon();
}
async function monKeep(address, name) {
  if (!monKept(address)) { MON.nodes.push({ address, name: String(name || "").trim() }); await monSave(); await monAutoLink(); }
}
/**
 * A node whose wallet is the one wallet on this computer is yours: it is
 * linked to it straight away, with no passphrase (the wallet's address is in
 * its file's name). With several wallets here, which name is which can only
 * be read by unlocking one, so the link form stays for that.
 */
async function monAutoLink() {
  if (MON.keyNames.length !== 1 || MON.keyAddresses.length !== 1) return;
  const [name] = MON.keyNames, [address] = MON.keyAddresses;
  const node = MON.nodes.find((n) => n.address === address && !monOwn(n));
  if (!node) return;
  node.wallet = name;
  // The setup on this computer may still know how to reach its server.
  const s = typeof loadSession === "function" ? loadSession() : null;
  if (!node.server && s && s.wallet && s.wallet.address === node.address) {
    node.server = s.mode === "local" ? { mode: "local" } : { mode: "ssh", ...s.ssh, auth: s.ssh && s.ssh.auth === "password" ? "password" : "key" };
  }
  await monSave();
}
/** Take a node off the list, with a few seconds to change one's mind. */
async function monForget(address) {
  const index = MON.nodes.findIndex((n) => n.address === address);
  if (index < 0) return;
  MON.undo = { node: MON.nodes[index], index };
  MON.nodes.splice(index, 1);
  await monSave();
  clearTimeout(MON.undoTimer);
  MON.undoTimer = setTimeout(() => { MON.undo = null; if (MON.view === "mine") monRenderMain(); }, 10000);
  // Back to the list, where "Undo" is offered for a few seconds.
  monGo("mine");
}
async function monUndoForget() {
  const u = MON.undo;
  if (!u) return;
  clearTimeout(MON.undoTimer); MON.undo = null;
  if (!monKept(u.node.address)) MON.nodes.splice(Math.min(u.index, MON.nodes.length), 0, u.node);
  await monSave();
  monRenderMain();
}

/* ---- reading ----------------------------------------------------------- */

async function monLoad(quiet) {
  if (!MON.address || MON.busy) return;
  MON.busy = true;
  const asked = MON.address;
  if (!quiet) monRenderMain();
  try {
    // "before and after": the day this node started changing things, kept on this computer (renderer/checkup.js)
    const data = await api("monitorOverview", { address: asked, epochs: 30, start: typeof chkStart === "function" ? chkStart(asked) : null });
    if (MON.address !== asked) return;                    // they moved on while it was loading
    MON.data = data; MON.at = Date.now(); MON.error = null;
    // a signed line that no longer stands (the node took its permissions from that key): the main process dropped it
    if (data.yours === "") { const k = MON.nodes.find((n) => n.address === asked); if (k && k.proof) delete k.proof; }
    if (typeof chkKeepRows === "function") chkKeepRows(asked, data.checkup);
    // "Since you got GNOT": a node this person keeps, seen with a Checkup for the first time (renderer/checkup.js)
    if (typeof chkEnsureStart === "function") chkEnsureStart(asked, data.checkup);
    if (typeof data.standing.answers === "boolean") MON.answers[asked] = data.standing.answers;
  } catch (e) {
    if (MON.address === asked) MON.error = e.message;
  } finally {
    MON.busy = false;
  }
  if (MON.view === "node" && MON.address === asked) monRenderMain();
}

async function monLoadOverview(quiet) {
  if (MON.overviewBusy) return;
  MON.overviewBusy = true;
  if (!quiet) monRenderMain();
  // the whole network's Checkup, for the network page (renderer/checkup.js); none until its file is published
  try { MON.checkupNet = await api("monitorCheckupNetwork"); } catch (_) { /* keep the last one */ }
  try { MON.overview = await api("monitorNetworkOverview"); MON.overviewAt = Date.now(); MON.overviewError = null; }
  catch (e) { MON.overviewError = e.message; }
  finally { MON.overviewBusy = false; }
  if (MON.view === "network" || MON.view === "mine" || MON.view === "hub" || MON.view === "votes") monRenderMain();
  monAskAnswers();
}

/**
 * Whether each host in the epoch still answers at its public address. The
 * network counts a node in the epoch until it misses enough work, which for a
 * small node can take hours after it went off; this shows it at once. Asked
 * after the page is up, so a host that does not answer never slows it down.
 */
async function monAskAnswers() {
  const hosts = ((MON.overview && MON.overview.hosts) || []).filter((h) => h.url);
  if (!hosts.length) return;
  let got;
  try { got = await api("monitorAnswers", { urls: hosts.map((h) => h.url) }); } catch (_) { return; }
  hosts.forEach((h, i) => { if (got[i] === true || got[i] === false) MON.answers[h.address] = got[i]; });
  if (MON.view === "network" || MON.view === "mine" || MON.view === "votes") monRenderMain();
}

async function monLoadProposals() {
  try {
    MON.gov = await api("monitorProposals");
    MON.govAt = Date.now();
    // The votes cast from this computer: the chain forgets a vote once voting ends.
    try { MON.myVotes = await api("monitorMyVotes"); } catch (_) { MON.myVotes = MON.myVotes || []; }
    MON.votes = {};
    for (const p of MON.gov.proposals.filter((x) => x.status === "VOTING_PERIOD")) {
      MON.votes[p.id] = [];
      for (const n of MON.nodes) {
        try { MON.votes[p.id].push({ address: n.address, name: monName(n), vote: await api("monitorVoteOf", { id: p.id, address: n.address }) }); } catch (_) { /* unknown */ }
      }
    }
  } catch (e) { MON.gov = { error: e.message, proposals: [] }; }
  // The network page and your node's Vote button count the open votes; the Votes page is all of it.
  if (MON.view === "votes" || MON.view === "network" || MON.view === "node" || MON.view === "hub") monRenderMain();
}

/* ---- pages ------------------------------------------------------------- */

function monRenderMain() {
  const main = $("#mon-main");
  if (!main || !document.body.classList.contains("on-monitor")) return;
  MON.plots = {};
  monShowFetched();
  const tip = document.getElementById("mon-tip");
  if (tip) tip.style.display = "none";
  let html;
  if (MON.view === "hub") html = monHubHtml();
  else if (MON.view === "network") html = monNetworkHtml();
  else if (MON.view === "votes") html = monVotesHtml();
  else if (MON.view === "mine") html = monMineHtml();
  else if (MON.view === "add") html = monAddHtml();
  else html = monNodePageHtml();
  // Keep the place on the page when it redraws itself (a refresh, a filter),
  // and whatever was half typed into it: a refresh comes every two minutes.
  const keep = main.scrollTop;
  const page = MON.view + ":" + (MON.address || "");
  const typed = {};
  if (MON.rendered === page) main.querySelectorAll("input[id], select[id], textarea[id]").forEach((el) => { typed[el.id] = el.value; });
  const focused = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : "";
  main.innerHTML = `<div class="mon-page mon-page-${MON.view}">${html}</div>`;
  MON.rendered = page;
  for (const [id, v] of Object.entries(typed)) { const el = document.getElementById(id); if (el) el.value = v; }
  if (focused && document.getElementById(focused)) document.getElementById(focused).focus();
  monDrawPlots(main);
  main.scrollTop = keep;
  monWire(main);
}

/** The buttons and links a page carries; wired after every render. */
function monWire(main) {
  main.querySelectorAll("[data-go-node]").forEach((b) => { b.onclick = () => monGo("node", b.dataset.goNode, MON.view === "network" ? "network" : "mine"); });
  main.querySelectorAll("[data-go]").forEach((b) => { b.onclick = (e) => { e.preventDefault(); monGo(b.dataset.go); }; });
  // "Every host" is the lower half of the network page.
  main.querySelectorAll("[data-go-hosts]").forEach((b) => {
    b.onclick = (e) => { e.preventDefault(); monGo("network"); setTimeout(() => { const h = $("#mon-hosts"); if (h) h.scrollIntoView({ block: "start" }); }, 50); };
  });
  main.querySelectorAll("[data-open]").forEach((a) => { a.onclick = (e) => { e.preventDefault(); api("openExternal", { url: a.dataset.open }); }; });
  const f = $("#mon-filter");
  if (f) {
    f.oninput = () => { MON.hostFilter = f.value; const pos = f.selectionStart; monRenderMain(); const g = $("#mon-filter"); if (g) { g.focus(); g.setSelectionRange(pos, pos); } };
  }
  if (MON.view === "add") monWireAdd();
  if (MON.view === "node") { monWireNode(); monWireChoices(main); }
  if (MON.view === "votes") { monWireVotes(main); monWireBallots(main); }
  if ($("#mon-undo")) $("#mon-undo").onclick = monUndoForget;
  chkWire(main);       // the Checkup's own buttons and readouts (renderer/checkup.js)
}

/* ---- the network ------------------------------------------------------- */

/* ---- charts ----------------------------------------------------------------
   A page only leaves a placeholder (monPlot); monDrawPlots draws it once the
   page is in place, at the size it really has, so the scale on the left and
   the dates underneath stay sharp at any width. Long histories are a line,
   short ones columns. Wherever the pointer is, or with the arrow keys once
   the chart has focus, it tells the exact figure and when. */

/**
 * A chart's place on the page. spec: { label, kind: "line" | "bars", unit, fmt(v),
 * points: [{ y, gap, x, tip: [value…, when] }] }. With `series: [{ label }]` it
 * is several lines on one scale (same unit only), each point carrying `ys`,
 * and a legend above it; the second line is dashed, so color is never alone.
 */
function monPlot(id, spec) {
  MON.plots[id] = spec;
  const legend = spec.series ? `<div class="mon-legend">${spec.series.map((s, i) => `<span><i class="mon-key s${i}"></i>${esc(s.label)}</span>`).join("")}</div>` : "";
  return `${legend}<div class="mon-plot" data-plot="${id}" tabindex="0" role="img" aria-label="${esc(spec.label)}" style="height:${spec.height || 190}px"></div>`;
}
/** Round steps for the scale: 0, 50, 100, 150… with the top at or above the largest value. */
function monTicks(max) {
  if (!(max > 0)) return [0, 1];
  const raw = max / 4, pow = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / pow;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
  const out = [];
  for (let v = 0; v <= Math.ceil(max / step) * step + step / 2; v += step) out.push(v);
  return out;
}
/** "Oct 3" under the chart; the full date and time, with its zone, in the readout. */
const monDay = (iso) => (iso ? new Date(iso).toLocaleDateString(monLang(), { month: "short", day: "numeric" }) : "");
/** A figure per session: one decimal under ten, whole above. */
const monPer = (x) => Number(x).toLocaleString(monLang(), { maximumFractionDigits: x < 10 ? 1 : 0 });
const monRate = (r) => "×" + Number(r).toLocaleString(monLang(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monWhenFull = (iso) => (iso ? new Date(iso).toLocaleString(monLang(), { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "");
/** "Epoch 435 · began Oct 23, 2026, 3:12 PM EDT"; "about" when it is worked out rather than recorded. */
const monEpochWhen = (p) => (p.at
  ? t(p.est ? "Epoch {n} · began about {when}" : "Epoch {n} · began {when}", { n: p.epoch, when: monWhenFull(p.at) })
  : t("Epoch {n}", { n: p.epoch }));
/** Under a network chart's title: the chart's newest figure and the epoch it
    belongs to. It says "now" only when that is the epoch the network is in, so
    a figure from an earlier epoch is never shown as the present one. */
const monNowLine = (figure, epoch, current) =>
  `<div class="mon-now"><b>${esc(figure)}</b><span>${esc(t(epoch === current ? "Epoch {n} · now" : "Epoch {n}", { n: epoch }))}</span></div>`;

function monDrawPlots(root) {
  if (!root) return;
  const NS = "http://www.w3.org/2000/svg";
  root.querySelectorAll("[data-plot]").forEach((el) => {
    const spec = MON.plots[el.dataset.plot];
    const W = el.clientWidth, H = el.clientHeight;
    if (!spec || !spec.points.length || !W || !H) return;
    const pts = spec.points, n = pts.length;
    const lanes = spec.series ? spec.series.length : 1;
    const valOf = (p, s) => (spec.series ? (p.ys || [])[s] : p.y);
    const ticks = monTicks(Math.max(0, ...pts.flatMap((p) => Array.from({ length: lanes }, (_, s) => valOf(p, s) || 0))));
    const top = ticks[ticks.length - 1] || 1;
    const labels = ticks.map(spec.fmt);
    // Several lines are labelled at their right-hand end, so they need room there.
    const ends = spec.series ? Array.from({ length: lanes }, (_, s) => { for (let i = n - 1; i >= 0; i--) if (valOf(pts[i], s) != null) return { i, v: valOf(pts[i], s) }; return null; }) : [];
    const endW = ends.length ? Math.ceil(Math.max(...ends.map((x) => (x ? spec.fmt(x.v).length : 0))) * 7.2) + 12 : 0;
    const pad = { l: Math.ceil(Math.max(...labels.map((s) => s.length), (spec.unit || "").length) * 7.2) + 14, r: 12 + endW, t: spec.unit ? 24 : 10, b: 26 };
    const pw = Math.max(10, W - pad.l - pad.r), ph = Math.max(10, H - pad.t - pad.b);
    const bars = spec.kind === "bars";
    const slot = bars ? pw / n : (n > 1 ? pw / (n - 1) : pw);
    const xOf = (i) => pad.l + (bars ? slot * (i + 0.5) : (n > 1 ? i * slot : pw / 2));
    const yOf = (v) => pad.t + ph - (v / top) * ph;
    const base = pad.t + ph;
    let s = "";
    // The scale: hairlines with round figures at the left.
    ticks.forEach((v, i) => {
      const y = yOf(v).toFixed(1);
      s += `<line class="mon-plot-grid${i === 0 ? " base" : ""}" x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/>`;
      s += `<text class="mon-plot-tick" x="${pad.l - 8}" y="${(+y + 4).toFixed(1)}" text-anchor="end">${esc(labels[i])}</text>`;
    });
    if (spec.unit) s += `<text class="mon-plot-tick mon-plot-unit" x="${pad.l - 8}" y="12" text-anchor="end">${esc(spec.unit)}</text>`;
    // Dates underneath: the first, the last and a few between, never crowded.
    const count = Math.max(2, Math.min(n, Math.floor(pw / 96)));
    const marks = [...new Set(Array.from({ length: count }, (_, k) => Math.round(k * (n - 1) / Math.max(1, count - 1))))];
    marks.forEach((i, k) => {
      const anchor = bars ? "middle" : k === 0 ? "start" : k === marks.length - 1 ? "end" : "middle";
      s += `<text class="mon-plot-tick" x="${xOf(i).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}">${esc(pts[i].x || "")}</text>`;
    });
    // The data.
    if (bars) {
      const bw = Math.max(1, Math.min(24, slot - 2));
      pts.forEach((p, i) => {
        const x = xOf(i) - bw / 2;
        if (p.gap === "unknown") s += `<rect class="mon-plot-unknown" data-i="${i}" x="${x.toFixed(1)}" y="${(base - 8).toFixed(1)}" width="${bw.toFixed(1)}" height="8"/>`;
        else if (p.gap || !(p.y > 0)) s += `<rect class="mon-plot-none" data-i="${i}" x="${x.toFixed(1)}" y="${(base - 2).toFixed(1)}" width="${bw.toFixed(1)}" height="2"/>`;
        else {
          const y = yOf(p.y), r = Math.min(4, bw / 2, base - y);
          s += `<path class="mon-plot-bar" data-i="${i}" d="M${x.toFixed(1)},${base}V${(y + r).toFixed(1)}Q${x.toFixed(1)},${y.toFixed(1)} ${(x + r).toFixed(1)},${y.toFixed(1)}H${(x + bw - r).toFixed(1)}Q${(x + bw).toFixed(1)},${y.toFixed(1)} ${(x + bw).toFixed(1)},${(y + r).toFixed(1)}V${base}Z"/>`;
        }
      });
    } else {
      // A gap in the record breaks the line rather than being drawn as zero.
      // The first series gets a faint wash under it; the others are lines only.
      for (let lane = lanes - 1; lane >= 0; lane--) {
        let line = "", area = "", run = [];
        const flush = () => {
          if (!run.length) return;
          line += run.map(([x, y], k) => `${k ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
          area += `M${run[0][0].toFixed(1)},${base}` + run.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join("") + `L${run[run.length - 1][0].toFixed(1)},${base}Z`;
          run = [];
        };
        pts.forEach((p, i) => { const v = valOf(p, lane); if (p.gap || v == null) flush(); else run.push([xOf(i), yOf(v)]); });
        flush();
        s += `${lane === 0 ? `<path class="mon-plot-area" d="${area}"/>` : ""}<path class="mon-plot-line s${lane}"${lane === 0 ? ' pathLength="1"' : ""} d="${line}"/>`;
        // With only a few points, each one is marked, so a short line still reads as measurements.
        if (n <= 30) pts.forEach((p, i) => { const v = valOf(p, lane); if (!p.gap && v != null) s += `<circle class="mon-plot-mark s${lane}" r="3" cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}"/>`; });
      }
      // Each line's latest figure at its end, unless two would sit on top of each other.
      const ys = ends.map((x) => (x ? yOf(x.v) : null));
      const apart = ys.every((y, a) => ys.every((z, b) => a === b || y === null || z === null || Math.abs(y - z) >= 15));
      if (ends.length && apart) ends.forEach((x, lane) => { if (x) s += `<text class="mon-plot-end" x="${(xOf(x.i) + 6).toFixed(1)}" y="${(yOf(x.v) + 4).toFixed(1)}">${esc(spec.fmt(x.v))}</text>`; });
    }
    s += `<line class="mon-plot-cross" x1="0" x2="0" y1="${pad.t}" y2="${base}" visibility="hidden"/>`;
    if (!bars) for (let lane = 0; lane < lanes; lane++) s += `<circle class="mon-plot-dot s${lane}" r="4" cx="0" cy="0" visibility="hidden"/>`;
    el.innerHTML = `<svg xmlns="${NS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${s}</svg>`;
    el._plot = { spec, pad, pw, slot, bars, n, xOf, yOf, valOf, i: null };
    monWirePlot(el);
  });
}

// Charts are drawn to the size they have, so a resized or zoomed window redraws them.
let monResized = null;
window.addEventListener("resize", () => {
  clearTimeout(monResized);
  monResized = setTimeout(() => { if (document.body.classList.contains("on-monitor")) monDrawPlots($("#mon-main")); }, 120);
});

/** The readout: one for the whole page, placed beside the pointer. */
function monTip() {
  let tip = document.getElementById("mon-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "mon-tip";
    tip.className = "mon-tip";
    document.body.appendChild(tip);
  }
  return tip;
}
/**
 * Fill the readout: the figure first, then the details and when. With several
 * lines, one figure each, keyed to its line, then when.
 */
function monTipFill(tip, rows, keyed) {
  tip.textContent = "";
  rows.filter((r) => r).forEach((text, i, all) => {
    const strong = keyed ? i < all.length - 1 || all.length === 1 : i === 0;
    const row = document.createElement(strong ? "b" : "span");
    const last = !strong;
    if (keyed && !last) { const k = document.createElement("i"); k.className = "mon-key s" + i; row.appendChild(k); }
    row.appendChild(document.createTextNode(text || ""));
    tip.appendChild(row);
  });
}
function monPlotShow(el, i, clientX, clientY) {
  const P = el._plot;
  if (!P) return;
  i = Math.max(0, Math.min(P.n - 1, i));
  P.i = i;
  const p = P.spec.points[i];
  const svg = el.querySelector("svg");
  const x = P.xOf(i);
  const cross = svg.querySelector(".mon-plot-cross");
  cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.setAttribute("visibility", "visible");
  svg.querySelectorAll(".mon-plot-dot").forEach((dot, lane) => {
    const v = P.valOf(p, lane);
    if (v != null && !p.gap) { dot.setAttribute("cx", x); dot.setAttribute("cy", P.yOf(v)); dot.setAttribute("visibility", "visible"); }
    else dot.setAttribute("visibility", "hidden");
  });
  svg.querySelectorAll("[data-i]").forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === i));
  const tip = monTip();
  monTipFill(tip, p.tip, !!P.spec.series);
  tip.style.display = "block";
  const box = el.getBoundingClientRect();
  const px = clientX != null ? clientX : box.left + x;
  const py = clientY != null ? clientY : box.top + P.pad.t;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = px + 16;
  if (left + w > window.innerWidth - 8) left = px - w - 16;
  tip.style.left = Math.max(8, left) + "px";
  tip.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, py - h / 2)) + "px";
}
function monPlotHide(el) {
  const tip = document.getElementById("mon-tip");
  if (tip) tip.style.display = "none";
  const svg = el.querySelector("svg");
  if (!svg) return;
  svg.querySelectorAll(".mon-plot-cross, .mon-plot-dot").forEach((m) => m.setAttribute("visibility", "hidden"));
  svg.querySelectorAll("[data-i].on").forEach((b) => b.classList.remove("on"));
}
function monWirePlot(el) {
  const at = (e) => {
    const P = el._plot, x = e.clientX - el.getBoundingClientRect().left - P.pad.l;
    return P.bars ? Math.floor(x / P.slot) : Math.round(x / P.slot);
  };
  el.onpointermove = (e) => monPlotShow(el, at(e), e.clientX, e.clientY);
  el.onpointerleave = () => { if (document.activeElement !== el) monPlotHide(el); };
  el.onfocus = () => monPlotShow(el, el._plot.i == null ? el._plot.n - 1 : el._plot.i);
  el.onblur = () => monPlotHide(el);
  el.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    monPlotShow(el, (el._plot.i == null ? el._plot.n - 1 : el._plot.i) + step);
  };
}

function monNetworkHtml() {
  const o = MON.overview;
  const head = `<div class="mon-title-row"><h1>${esc(t("The Gonka network"))}</h1>
  </div>`;
  if (!o) return head + (MON.overviewError ? `<div class="warn-banner">${esc(t("Couldn't read the network: {why}", { why: MON.overviewError }))}</div>` : loadingHtml(t("Reading the network…"), "", { page: true }));
  const { tiles, paid, supply } = monNetworkTop(o);
  const g = o.gpus;
  const past = o.past;
  // Cards stand in pairs of a like size, so a row has one height: the two plain
  // charts together, the GPU chart beside the GPU kinds, the few models across.
  // The line ends at the epoch the network is in, as the GPU and weight charts
  // do: the finished epochs, then the hosts in this one (the Hosts tile's number).
  const cur = o.epoch.index;
  const began = [...(o.usage || []), ...(o.capacity || [])].find((x) => x.epoch === cur) || {};
  const hostsLine = past.length && past[past.length - 1].epoch < cur
    ? [...past, { epoch: cur, at: began.at || null, est: !!began.est, hosts: o.hosts.length }] : past;
  const hostsCard = past.length ? `
      <div class="card"><h3>${esc(t("Hosts, epoch by epoch"))}</h3>
        ${monNowLine(t("{n} hosts", { n: monNum(o.hosts.length) }), cur, cur)}
        ${monPlot("hosts", { label: t("Hosts, epoch by epoch"), kind: "line", fmt: (v) => monNum(v),
          points: hostsLine.map((p) => ({ y: p.hosts, x: monDay(p.at) || String(p.epoch), tip: [t("{n} hosts", { n: monNum(p.hosts) }), monEpochWhen(p)] })) })}
        <p class="small">${esc(t("{a} hosts then, {b} now.", { a: past[0].hosts, b: o.hosts.length }))}</p></div>` : "";
  const weightCard = monUsageCards(o);
  const charts = hostsCard ? `<div class="mon-two">${hostsCard}${weightCard}</div>` : weightCard;
  const bars = (rows, across) => {
    const top = Math.max(1, ...rows.map((r) => r.n));
    return `<div class="mon-hbars${across ? " across" : ""}">${rows.map((r) => `
      <div class="mon-hbar"><span class="mon-hbar-label">${esc(r.label)}</span>
        <span class="mon-hbar-track"><i style="width:${Math.max(2, Math.round(r.n / top * 100))}%"></i></span>
        <span class="mon-hbar-n">${esc(r.text)}</span></div>`).join("")}</div>`;
  };
  // The same GPUs as the tile and the chart's last point, by kind: it adds up to that count.
  const kinds = g ? monKindsGrouped(g.kinds).slice(0, 8).map(([k, n]) => ({ label: k, n, text: monNum(n) })) : [];
  const kindsCard = `
      <div class="card"><h3>${esc(t("What the hosts run"))}</h3>${kinds.length ? bars(kinds) : `<p class="small">—</p>`}
        ${g ? `<p class="small">${esc(t("The GPUs on the machines that worked in epoch {n}, by kind.", { n: g.epoch }))}</p>` : ""}</div>`;
  const modelRows = o.models.map((m) => ({ label: monModel(m.model), n: m.hosts, text: t("{n} hosts", { n: m.hosts }) }));
  const runs = past.length
    ? `<div class="mon-two">${monGpusCard(o)}${kindsCard}</div>
    <div class="card"><h3>${esc(t("Models served"))}</h3>${bars(modelRows, true)}</div>`
    : `<div class="mon-two">${kindsCard}
      <div class="card"><h3>${esc(t("Models served"))}</h3>${bars(modelRows)}</div></div>`;
  // Every host, underneath the figures: one page for the whole network.
  const q = MON.hostFilter.trim().toLowerCase();
  const rows = q ? o.hosts.filter((h) => h.address.toLowerCase().includes(q) || h.models.join(" ").toLowerCase().includes(q) || (MON.nodes.find((n) => n.address === h.address && n.name.toLowerCase().includes(q)))) : o.hosts;
  const hosts = `
    <div class="card" id="mon-hosts">
      <div class="mon-card-head"><h3>${esc(t("Every host"))}</h3><span class="small">${esc(t("{n} hosts in epoch {e}. Click one to see everything about it.", { n: o.hosts.length, e: o.epoch.index }))}</span></div>
      <input type="text" id="mon-filter" class="mon-search" placeholder="${esc(t("Find a host by address, name or model"))}" value="${esc(MON.hostFilter)}" spellcheck="false">
      ${rows.length ? monHostRows(rows) : `<p class="small">${esc(t("No host matches."))}</p>`}
    </div>`;
  // The Checkup sits under the figures, closed until it is asked for: one bar, easy to find, that does not bury the page.
  return head + tiles + monUnderReported(o) + chkNetworkHtml(MON.checkupNet) + `<div class="mon-two mon-two-top">${paid}${supply}</div>` + charts + runs + hosts;
}

/**
 * Hosts report their own hardware and the network does not check it, so the
 * GPU count is approximate; weight is what the network measures itself. The
 * network page says so right under the figures. When some hosts report far
 * fewer GPUs than their weight takes (scripts/network-snapshot.js), it says
 * that too, with how much of the weight they hold, so nobody takes the GPUs
 * reported for the network's real size.
 */
function monUnderReported(o) {
  if (!o.gpus) return "";
  const u = o.gpus.underReported;
  const said = `<p>${esc(t("Hosts report their own GPUs and the network does not check them, so the GPU count is approximate. Weight is accurate: the network measures it itself in each epoch's Proof of Compute."))}</p>`;
  if (!u || !u.hosts) return `<div class="info-banner mon-under">${said}</div>`;
  return `<div class="warn-banner mon-under">${said}<p>${esc(t("Hosts that report far fewer GPUs than their weight takes: {n}, with {share} of the network's weight. So the network has many more GPUs than are reported.", { n: u.hosts, share: monPct(u.weightShare, 0) }))}</p></div>`;
}

/** The network page's figures: tiles, what hosts were paid, and GNK supply. */
function monNetworkTop(o) {
  const g = o.gpus, l = o.last;
  const open = MON.gov && MON.gov.proposals ? MON.gov.proposals.filter((p) => p.status === "VOTING_PERIOD").length : null;
  const tiles = `
    <div class="mon-tiles mon-tiles-net">
      <div class="mon-tile"><div class="mon-tile-label">${esc(t("GNK price"))}</div>
        <div class="mon-tile-num">${MON.price ? esc("$" + MON.price.toLocaleString(monLang(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })) : "—"}</div>
        <div class="mon-tile-rest"><div class="mon-tile-sub">${MON.priceSources && MON.priceSources.length ? esc(t("the middle of {n} markets", { n: MON.priceSources.length })) : "&nbsp;"}</div>
        ${monPriceSources()}</div></div>
      ${monTile(t("Hosts"), monNum(o.hosts.length), t("in epoch {n}", { n: o.epoch.index }), TIPS.hosts)}
      <div class="mon-tile mon-tile-wide"><div class="mon-tile-label">${esc(t("GPUs hosts report, epoch {n}", { n: g ? g.epoch : o.epoch.index }))}${tip(TIPS.gpusReported)}</div>
        <div class="mon-tile-num">${g ? esc(monNum(g.total)) : "—"}</div>
        <div class="mon-tile-rest"><div class="mon-tile-sub">${g ? esc(t("on the machines that worked in that epoch")) : "&nbsp;"}</div>
        ${g ? `<div class="mon-tile-unit">${esc(t("A count of GPUs, not H100 equivalents"))}</div>` : ""}</div>
        ${g && g.h100 ? `<div class="mon-tile-side">
          <div class="mon-tile-h100">${esc(t("In H100 equivalents: about {n}", { n: monNum(g.h100.equivalent) }))}${tip(TIPS.h100Equivalent)}</div>
        </div>` : ""}</div>
      <button class="mon-tile mon-tile-link" data-go="votes"><div class="mon-tile-label">${esc(t("Open votes"))}</div>
        <div class="mon-tile-num">${open === null ? "—" : esc(monNum(open))}</div>
        <div class="mon-tile-sub">${esc(t("See them under Votes →"))}</div></button>
    </div>`;

  // What hosts were paid, and in plain words why not all that was minted.
  let paid = "";
  if (l) {
    const p = l.payout;
    const why = p ? `
        <div class="mon-paid-of">${esc(t("{pct} of the {minted} the network minted for that epoch", { pct: monPct(p.paid / p.minted, 0), minted: monGnkShort(p.minted) }))}</div>
        <div class="mon-paid-bar" role="img" aria-label="${esc(t("{pct} of the {minted} the network minted for that epoch", { pct: monPct(p.paid / p.minted, 0), minted: monGnkShort(p.minted) }))}"><i style="width:${(p.paid / p.minted * 100).toFixed(1)}%"></i></div>
        ${p.notPaid > 0 ? `
        <div class="mon-paid-why">
          <b>${esc(t("Why not all of it"))}</b>
          ${p.nothing > 0 ? `<div class="mon-paid-row"><b>${esc(monGnkShort(p.nothing))}</b><span>${esc(t(p.nothingHosts === 1
            ? "1 host was paid nothing: it missed too many of its requests, or was left out of the epoch."
            : "{n} hosts were paid nothing: they missed too many of their requests, or were left out of the epoch.", { n: p.nothingHosts }))}</span></div>` : ""}
          ${p.rest > 0 ? `<div class="mon-paid-row"><b>${esc(monGnkShort(p.rest))}</b><span>${esc(t("{n} hosts were paid part of their share: some of their weight did not pass the network's checks during the epoch, or one host was over the limit of 30% of all the weight.", { n: p.partHosts }))}</span></div>` : ""}
          <p class="small">${esc(t("What is not paid is not shared out among the other hosts. It goes to the network's governance account, which the hosts decide on by vote."))}</p>
        </div>` : ""}` : "";
    paid = `
      <div class="card mon-paid">
        <h3>${esc(t("What hosts were paid in epoch {n}", { n: l.epoch }))}</h3>
        <div class="mon-paid-main"><b>${esc(monGnkShort(l.rewards))}</b><span>${esc([monUsd(l.rewards), t("to the {n} hosts that took part", { n: l.hosts })].filter(Boolean).join(" · "))}</span></div>
        ${why}
        ${more("How are hosts paid?", `<p>${esc(t("Each epoch the network mints new GNK and shares it among the hosts by the weight their GPUs proved. A host receives it a slice at a time over the following 180 epochs, about six months."))}</p>`)}
      </div>`;
  }
  return { tiles, paid, supply: monSupplyCard(o) };
}

/* The kinds of GPU, grouped the way people talk about them. */
const MON_KINDS = [[/B300/i, "B300"], [/B200/i, "B200"], [/H200/i, "H200"], [/H100/i, "H100"], [/H20\b/i, "H20"], [/A100/i, "A100"],
  [/RTX|GeForce/i, "RTX"], [/AMD|Instinct|MI\d{3}/i, "AMD"], [/Tenstorrent|Wormhole/i, "Tenstorrent"]];
function monKindsGrouped(kinds) {
  const out = {};
  for (const [type, n] of Object.entries(kinds || {})) { const k = (MON_KINDS.find(([re]) => re.test(type)) || [, t("Other")])[1]; out[k] = (out[k] || 0) + n; }
  return Object.entries(out).sort((a, b) => b[1] - a[1]);
}

/* How much GNK exists, out of the 1 billion there will ever be, and where it
   is. The split of the total is Gonka's own (gonka.ai tokenomics paper): 200
   million to the founders and 120 million to the Community Pool from the
   start, 680 million mined for the hosts over time, halving about every four
   years. Where it is now comes from governance.json. */
const MON_TOTAL_GNK = 1e9;
function monSupplyCard(o) {
  if (!o.supply) return "";
  const have = o.supply / MON_NGONKA;
  const m = MON.gov && MON.gov.money;
  const parts = m ? [
    { k: "pool", label: t("Community pool"), gnk: m.pool.ngonka / MON_NGONKA, text: t("spent only when the hosts vote for it") },
    { k: "sale", label: t("Community sale"), gnk: ((m.sale || [])[0] || { ngonka: 0 }).ngonka / MON_NGONKA, text: t("sold for USDT to pay grants and bounties") },
    { k: "gov", label: t("Governance account"), gnk: m.govAccount.ngonka / MON_NGONKA, text: t("pays compensation, when the hosts vote for it") }
  ].filter((p) => p.gnk > 0) : [];
  const rest = have - parts.reduce((a, p) => a + p.gnk, 0);
  if (parts.length) parts.push({ k: "rest", label: t("Everyone else"), gnk: rest, text: t("hosts' rewards, the founders' share and every other wallet") });
  const pct = (x) => (x / MON_TOTAL_GNK * 100).toFixed(3) + "%";
  const short = (g) => monShortNum(g) + " GNK";
  return `
    <div class="card mon-supply">
      <h3>${esc(t("GNK: how much there is, and where"))}</h3>
      <div class="mon-supply-big"><b>${esc(short(have))}</b>
        <span>${esc(t("exist now, of the 1 billion there will ever be ({pct})", { pct: monPct(have / MON_TOTAL_GNK, 0) }))}</span></div>
      <div class="mon-supply-bar" role="img" aria-label="${esc(t("exist now, of the 1 billion there will ever be ({pct})", { pct: monPct(have / MON_TOTAL_GNK, 0) }))}">
        ${parts.length ? parts.map((p) => `<i class="${p.k}" style="width:${pct(p.gnk)}" title="${esc(p.label + ": " + short(p.gnk))}"></i>`).join("") : `<i class="rest" style="width:${pct(have)}"></i>`}
      </div>
      <div class="mon-supply-axis"><span>0</span><span>${esc(t("{n} still to be mined", { n: short(MON_TOTAL_GNK - have) }))}</span><span>1B</span></div>
      ${parts.length ? `<div class="mon-supply-rows">${parts.map((p) => `
        <div class="mon-supply-row"><i class="${p.k}"></i><span class="mon-supply-what"><b>${esc(p.label)}</b><span>${esc(p.text)}</span></span><b>${esc(short(p.gnk))}</b></div>`).join("")}</div>` : ""}
      ${more("Where does GNK come from?", `
        <p>${esc(t("The total is fixed at 1 billion GNK. 200 million went to Gonka's founders and 120 million to the Community Pool at the start. The other 680 million are mined: each epoch the network mints new GNK for the hosts, and that amount halves about every four years, so the last of it is mined decades from now."))}</p>
        <p><a href="#" data-open="https://gonka.ai/tokenomics.pdf">${esc(t("Gonka's tokenomics paper"))}</a></p>`)}
    </div>`;
}

/* The GPUs that took part, epoch by epoch. A count of cards treats an H100
   and a B300 alike, so pointing at an epoch also tells its mix. */
const monKindsLine = (kinds) => Object.entries(kinds || {}).sort((a, b) => b[1] - a[1])
  .map(([k, n]) => `${k === "Other" ? t("Other") : k} ${monNum(n)}`).join(" · ");
function monGpusCard(o) {
  const cap = o.capacity || [];
  const head = `<h3>${esc(t("GPUs hosts report, epoch by epoch"))}</h3>`;
  if (!cap.length) return `<div class="card">${head}<p class="small">${esc(t("Not collected yet. It fills in over the next few hours."))}</p></div>`;
  const now = cap[cap.length - 1];
  const plot = monPlot("gpus", {
    label: t("GPUs hosts report, epoch by epoch"), kind: "line", fmt: (v) => monNum(v),
    points: cap.map((c) => ({
      y: c.gpus, x: monDay(c.at) || String(c.epoch),
      tip: [t("{n} GPUs reported", { n: monNum(c.gpus) }), monKindsLine(c.kinds), monEpochWhen(c)]
    }))
  });
  return `<div class="card">${head}${monNowLine(t("{n} GPUs reported", { n: monNum(now.gpus) }), now.epoch, o.epoch.index)}<p class="small mon-unit">${esc(t("A count of GPUs: each one counts as 1, whatever its kind. Not H100 equivalents."))} ${esc(t("Hosts report these GPUs themselves, so the count is approximate."))}</p>${plot}
    <p class="small">${esc(t("{a} GPUs then, {b} in epoch {n}. Point at an epoch to see which kinds.", { a: monNum(cap[0].gpus), b: monNum(now.gpus), n: now.epoch }))}</p>
    ${more("What does this count?", `
      <p>${esc(t("Every card the hosts report on the machines that did work in that epoch. The hosts report their own hardware; the network does not check it. GPUs differ a great deal, so the mix matters as much as the number."))}</p>
      <p>${esc(t("Some hosts report far fewer GPUs than they run, so this line is lower than the real number, and it jumps when a host changes what it reports. The network's weight in H100s, on the GPU tile above, does not depend on what hosts report."))}</p>
      <p>${esc(t("The network keeps only each host's latest hardware report, so the past comes from Gonkascan's record, which it has kept every epoch. GNOT measures each new epoch itself, and the two agree."))}
        <a href="#" data-open="https://gonkascan.com">gonkascan.com</a></p>`)}
  </div>`;
}

/* The network's total weight, epoch by epoch (usage.json,
   scripts/usage-snapshot.js). Weight is what the machines proved they can
   compute, so it does not depend on what hosts report. What users paid for AI
   is collected too but not shown: the chain charges an answer still running
   when the books close its whole reservation, so it says little about use. */
function monUsageCards(o) {
  const use = o.usage || [];
  const notYet = `<p class="small">${esc(t("Not collected yet. It fills in over the next few hours."))}</p>`;
  const weight = use.filter((u) => u.weight > 0);
  const wHead = `<h3>${esc(t("Total weight, epoch by epoch"))}</h3>`;
  const wLast = weight[weight.length - 1];
  const wCard = !weight.length ? `<div class="card">${wHead}${notYet}</div>` : `<div class="card">${wHead}
    ${monNowLine(t("Total weight {n}", { n: monNum(wLast.weight) }), wLast.epoch, o.epoch.index)}
    <p class="small mon-unit">${esc(t("Measured by the network itself in each epoch's Proof of Compute, so it is accurate."))}</p>
    ${monPlot("weight", { label: t("Total weight, epoch by epoch"), kind: "line", fmt: (v) => monShortNum(v),
      points: weight.map((u) => ({ y: u.weight, x: monDay(u.at) || String(u.epoch), tip: [t("Total weight {n}", { n: monNum(u.weight) }), monEpochWhen(u)] })) })}
    <p class="small">${esc(t("{a} then, {b} in epoch {n}.", { a: monShortNum(weight[0].weight), b: monShortNum(wLast.weight), n: wLast.epoch }))}</p>
    ${more("What is weight?", `<p>${esc(t("What the network's machines proved they can compute in the epoch's Proof of Compute, added up. Rewards are shared out by it, and unlike the GPU count it does not depend on what hosts report."))}</p>`)}
  </div>`;
  return wCard;
}

/* ---- every host -------------------------------------------------------- */

function monHostRows(rows) {
  const topShare = Math.max(0.0001, ...rows.map((h) => h.share));
  // The last column is the share of its requests a host missed in the last finished epoch. Only when the network
  // recorded no requests for anyone that epoch does it hold the AI sessions' figure instead, and its heading says so.
  const recorded = ((MON.overview && MON.overview.hosts) || rows).some((h) => h.missedShare !== null);
  return `
    <div class="mon-table mon-hosts-table">
      <div class="mon-row mon-row-head"><span>#</span><span>${esc(t("Host"))}</span><span class="r">${esc(t("GPUs"))}${tip(TIPS.hostGpus)}</span><span>${esc(t("Models"))}</span><span class="r">${esc(t("Weight"))}${tip(TIPS.hostWeight)}</span><span>${esc(t("Share of the network"))}${tip(TIPS.share)}</span><span class="r">${esc(t("Last epoch"))}${tip(TIPS.lastEpochPaid)}</span><span class="r">${recorded ? esc(t("Requests missed")) + tip(TIPS.requestsMissed) : esc(t("Answers missed, per session")) + tip(TIPS.missedShare)}</span></div>
      ${rows.map((h) => {
        const mine = MON.nodes.find((n) => n.address === h.address);
        return `
        <button class="mon-row mon-row-link" data-go-node="${esc(h.address)}">
          <span class="mon-rank">${esc(String(MON.overview.hosts.indexOf(h) + 1))}</span>
          <span class="mono mon-host-cell">${mine && mine.name ? `<b class="mon-mine">${esc(mine.name)}</b> ` : ""}${esc(monShort(h.address))}${h.excluded || h.underReported || MON.answers[h.address] === false ? `<span class="mon-flags">${h.excluded ? `<i class="mon-flag">${esc(t("left out"))}</i>` : MON.answers[h.address] === false ? `<i class="mon-flag" title="${esc(t("Its public address does not answer: the node is switched off or cannot be reached."))}">${esc(t("not answering"))}</i>` : ""}${h.underReported ? `<i class="mon-flag soft" title="${esc(t("Its weight equals about {n} H100s, far more than the GPUs it reports.", { n: monNum(h.h100 || 0) }))}">${esc(t("reports too few GPUs"))}</i>` : ""}</span>` : ""}</span>
          <span class="r">${h.gpus === null ? "—" : esc(monNum(h.gpus))}</span>
          <span class="mon-muted mon-models-cell" title="${esc(h.models.map(monModel).join(", "))}">${esc(h.models.map(monModel).join(", "))}</span>
          <span class="r">${esc(monNum(h.weight))}</span>
          <span class="mon-share"><i style="width:${Math.max(2, Math.round(h.share / topShare * 100))}%"></i><b>${esc(monPct(h.share))}</b></span>
          <span class="r">${h.lastReward === null ? "—" : esc(monGnkShort(h.lastReward))}</span>
          ${(() => {
            // The share of requests when the network recorded them; otherwise its AI sessions' missed answers, per session.
            if (h.missedShare !== null) return `<span class="r ${h.missedShare > 0.05 ? "mon-bad" : ""}">${esc(monPct(h.missedShare))}</span>`;
            const w = h.work;
            if (!w || w.missedPer === null) return `<span class="r">—</span>`;
            const bad = w.missedVs === "much-more";
            // under "Requests missed" a per-session figure says what it is, so it is never read as a share of requests
            return `<span class="r ${bad ? "mon-bad" : ""}" title="${esc(t("{missed} missed in {sessions} AI sessions, epoch {n}", { missed: monNum(w.missed), sessions: monNum(w.sessions), n: w.epoch }))}">${esc(recorded ? t("{n} a session", { n: monPer(w.missedPer) }) : monPer(w.missedPer))}</span>`;
          })()}
        </button>`;
      }).join("")}
    </div>`;
}

/* ---- My nodes -------------------------------------------------------- */

const MON_LOCK = `<svg class="mon-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/></svg>`;

/**
 * Every node kept here as a card: whether it is in the epoch, its share, what
 * it earned last epoch, its GPUs. The figures come from the network page's
 * reading, so one question covers every card. "Follow a node" is the last card.
 */
function monMineHtml() {
  if (!MON.nodes.length) return monMineEmptyHtml();
  const o = MON.overview;
  const card = (n) => {
    const h = o ? o.hosts.find((x) => x.address === n.address) : null;
    const state = !o ? ["wait", t("Reading…")] : h ? (h.excluded ? ["bad", t("Left out of epoch {n}", { n: o.epoch.index })] : MON.answers[n.address] === false ? ["bad", t("Not answering")] : ["ok", t("In epoch {n}", { n: o.epoch.index })]) : ["bad", t("Not in epoch {n}", { n: o.epoch.index })];
    const fig = (label, value) => `<div><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
    return `
      <button class="mon-node-card" data-go-node="${esc(n.address)}">
        <span class="mon-nc-top"><span class="mon-nc-state ${state[0]}">${state[0] === "wait" ? CHAIN_MINI : "<i></i>"}${esc(state[1])}</span>${monMine(n) ? `<span class="pill ok mon-yours">${esc(t("Yours"))}</span>` : n.alert ? `<span class="mon-nc-bell" title="${esc(t("Alerts on"))}">${MON_BELL}</span>` : ""}</span>
        <span class="mon-nc-name">${esc(monName(n))}</span>
        <span class="mon-nc-addr mono">${esc(monShort(n.address))}</span>
        <span class="mon-nc-figs">
          ${fig(t("Share"), h ? monPct(h.share, 2) : "—")}
          ${fig(t("Last epoch"), h && h.lastReward !== null ? monGnkShort(h.lastReward) : "—")}
          ${fig(t("GPUs"), h && h.gpus !== null ? monNum(h.gpus) : "—")}
        </span>
        ${monWatched(n) && monDelegateIssues(n.address).length ? `<span class="mon-nc-warn">⚠ ${esc(t("A host it chose for another model needs a look"))}</span>` : ""}
      </button>`;
  };
  const linkable = MON.keyNames.length && !MON.nodes.some(monOwn);
  return `
    <div class="mon-title-row"><h1>${esc(t("My nodes"))}</h1>
      <span class="mon-title-sub">${esc(t(MON.nodes.length === 1 ? "1 node" : "{n} nodes", { n: monNum(MON.nodes.length) }))}</span></div>
    ${MON.undo ? `<div class="mon-undo-bar">${esc(t("Stopped following {name}.", { name: monName(MON.undo.node) }))} <button id="mon-undo">${esc(t("Undo"))}</button></div>` : ""}
    <div class="mon-nodes">
      ${MON.nodes.map(card).join("")}
      <button class="mon-node-card add" data-go="add">
        <span class="mon-nc-plus" aria-hidden="true">+</span>
        <span class="mon-nc-name">${esc(t("Follow a node"))}</span>
        <span class="mon-nc-addr">${esc(t("Yours or any other host's, by its address"))}</span>
      </button>
    </div>
    ${linkable ? `<p class="small mon-mine-hint">${esc(t("To vote from here, open your node and link its wallet."))}</p>` : ""}`;
}

/** Before there is a node: what My nodes will hold, locked, and the way in. */
function monMineEmptyHtml() {
  const what = [
    [t("Status"), t("whether it is in the epoch, and why not when it is not")],
    [t("Earnings"), t("what it earned, next to a typical host")],
    [t("Fees and collateral"), t("what is left for fees, and what is staked")],
    [t("Vote"), t("on the network's proposals, with your node")],
    [t("Your server"), t("a terminal to your server, from here")],
    [t("Shut down safely"), t("Gonka's steps for leaving, done for you")]
  ];
  // Just unfollowed the last node: the empty page still offers to take it back.
  return `
    ${MON.undo ? `<div class="mon-undo-bar">${esc(t("Stopped following {name}.", { name: monName(MON.undo.node) }))} <button id="mon-undo">${esc(t("Undo"))}</button></div>` : ""}
    <div class="mon-empty">
      <span class="mon-door-icon big">${MON_ICONS.mine}</span>
      <h1>${esc(t("My nodes"))}</h1>
      <p class="lede">${esc(t("Follow your own node, or any other host you want to keep an eye on."))}</p>
      <div class="btn-row">
        <button class="primary" data-go="add">${esc(t("Follow a node"))}</button>
        <button data-go-hosts="1">${esc(t("Find one among every host"))}</button>
      </div>
    </div>
    <div class="mon-locked">
      ${what.map(([a, b]) => `<div class="mon-lock-tile">${MON_LOCK}<b>${esc(a)}</b><span>${esc(b)}</span></div>`).join("")}
    </div>
    <p class="small" style="margin-top:12px">${esc(t("Voting works for a node whose wallet is on this computer, such as one set up with GNOT here. The command line and shutting down use the server's login."))}</p>`;
}

/* ---- adding a node ----------------------------------------------------- */

function monAddHtml() {
  return `
    <div class="mon-title-row"><h1>${esc(t("Follow a node"))}</h1></div>
    <div class="card">
      <label class="field"><span class="lbl">${esc(t("Node address"))}</span>
        <input type="text" id="mon-addr" class="mono" spellcheck="false" autocomplete="off" placeholder="gonka1…"></label>
      <label class="field"><span class="lbl">${esc(t("A name for it (optional)"))}</span>
        <input type="text" id="mon-name" maxlength="40" placeholder="${esc(t("My first node"))}"></label>
      <div class="btn-row"><button class="primary" id="mon-watch">${esc(t("Follow"))}</button></div>
      <p class="small" id="mon-add-err" style="color:var(--red)"></p>
      <p class="small">${esc(t("Your own node or any other host's: any node works, however it was set up. The address starts with gonka1."))} <a href="#" data-go-hosts="1">${esc(t("Or pick one from every host on the network."))}</a></p>
    </div>`;
}
function monWireAdd() {
  const add = async () => {
    const address = String($("#mon-addr").value || "").trim();
    if (!/^gonka1[02-9ac-hj-np-z]{38}$/.test(address)) { $("#mon-add-err").textContent = t("That does not look like a Gonka address. It starts with gonka1 and is 44 characters long."); return; }
    await monKeep(address, $("#mon-name").value);
    monGo("node", address);
  };
  $("#mon-watch").onclick = add;
  $("#mon-addr").onkeydown = (e) => { if (e.key === "Enter") add(); };
  $("#mon-addr").focus();
}

/* ---- one node ---------------------------------------------------------- */

function monNodePageHtml() {
  const kept = MON.nodes.find((n) => n.address === MON.address);
  const node = kept || { address: MON.address, name: "" };
  const own = monOwn(kept);
  const head = `
    <div class="mon-head">
      <div class="mon-head-id">
        <h1>${esc(monName(node))}${monMine(kept) ? ` <span class="pill ok mon-yours">${esc(t("Yours"))}</span>` : ""}</h1>
        <div class="mon-head-addr mono" id="mon-copy" title="${esc(t("Copy address"))}">${esc(node.address)}</div>
      </div>
      <div class="mon-head-tools">
        ${kept && !own ? `<button id="mon-alert" class="mon-quiet mon-alert${kept.alert ? " on" : ""}" aria-pressed="${kept.alert ? "true" : "false"}" title="${esc(t("GNOT looks at your nodes every 15 minutes while it runs, and tells you when something needs a look."))}">${MON_BELL}${esc(kept.alert ? t("Alerts on") : t("Alert me"))}</button>` : ""}
        ${kept ? phoneButtonHtml("mon-phone") : ""}
        ${kept ? `<button id="mon-rename" class="mon-quiet">${esc(t("Rename"))}</button><button id="mon-remove" class="mon-quiet">${esc(t("Unfollow"))}</button>`
               : `<button id="mon-keep" class="primary">${esc(t("Follow this node"))}</button>`}
      </div>
    </div>`;
  let body;
  if (MON.error && !MON.data) body = `<div class="warn-banner">${esc(t("Couldn't read the network: {why}", { why: MON.error }))}</div>`;
  else if (!MON.data) body = loadingHtml(t("Reading what the network says about this node…"), "", { page: true });
  else body = monNodeHtml(MON.data);
  // Your own node can act; a kept one whose wallet may be here can be linked to it.
  const acts = kept ? monActionsHtml(kept) : "";
  return head + acts + body;
}
function monWireNode() {
  const node = MON.nodes.find((n) => n.address === MON.address) || { address: MON.address, name: "" };
  $("#mon-copy").onclick = async () => { try { await navigator.clipboard.writeText(node.address); $("#mon-copy").classList.add("copied"); setTimeout(() => $("#mon-copy") && $("#mon-copy").classList.remove("copied"), 1200); } catch (_) {} };
  if ($("#mon-keep")) $("#mon-keep").onclick = async () => { await monKeep(MON.address, ""); monRenderMain(); };
  if ($("#mon-remove")) $("#mon-remove").onclick = () => monForget(MON.address);
  if ($("#mon-rename")) $("#mon-rename").onclick = () => monRename(node);
  // Alerts for a node that is only followed: the bell and the desktop notices, as for a node of your own.
  if ($("#mon-alert")) $("#mon-alert").onclick = async () => {
    const kept = MON.nodes.find((n) => n.address === MON.address);
    if (!kept) return;
    if (kept.alert) delete kept.alert; else kept.alert = true;
    await monSave();
    monRenderMain();
  };
  if ($("#mon-phone")) $("#mon-phone").onclick = openPhone;
  if (MON.nodes.some((n) => n.address === node.address)) monWireActions(node);
}

/* ---- your own node: vote, its server, the way out ---------------------- */

function monActionsHtml(node) {
  const open = MON.gov && MON.gov.proposals ? MON.gov.proposals.filter((p) => p.status === "VOTING_PERIOD").length : null;
  const on = MON.srv.address === node.address;
  const act = (id, title, sub, lit) => `
    <button class="mon-action${lit ? " on" : ""}" data-act="${id}" aria-expanded="${lit ? "true" : "false"}"><b>${esc(title)}</b><span>${esc(sub)}</span></button>`;
  const panel = MON.panel === "server" ? monServerHtml(node) : MON.panel === "shutdown" ? monShutdownHtml(node) : MON.panel === "link" ? monLinkHtml(node) : "";
  const linked = monOwn(node);
  return `
    <div class="mon-actions">
      ${act("vote", t("Vote"), !linked ? t("link your wallet first") : open === null ? t("on the network's proposals") : open === 0 ? t("No open votes") : open === 1 ? t("1 open vote") : t("{n} open votes", { n: open }), MON.panel === "link")}
      ${act("server", t("Your server"), on ? t("connected") : t("a command line on your server"), MON.panel === "server")}
      ${act("shutdown", t("Shut down safely"), t("Gonka's steps for leaving"), MON.panel === "shutdown")}
    </div>
    ${panel}`;
}
function monWireActions(node) {
  document.querySelectorAll("[data-act]").forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.act;
      // Voting signs with the node's wallet: until it is linked, Vote opens the link form.
      if (a === "vote" && monOwn(node)) { monGo("votes"); return; }
      const want = a === "vote" ? "link" : a;
      MON.panel = MON.panel === want ? null : want;
      if (MON.panel === "link") MON.link = { address: node.address, open: true };
      if (MON.panel === "shutdown") monLoadShutdown(node);
      monRenderMain();
    };
  });
  // Every panel closes the same way; a server stays connected when its panel closes.
  const close = $("#mon-panel-close");
  if (close) close.onclick = () => { MON.panel = null; monRenderMain(); };
  if (MON.panel === "server") monWireServer(node);
  if (MON.panel === "shutdown") monWireShutdown(node);
  if (MON.panel === "link") { monWireLink(node); monFocusLink(); }
}

/* Linking a node to its wallet, so it can vote, reach its server and shut
   down from here. Two ways: a wallet already saved on this computer (unlock
   it once; its address must be the node's), or the wallet's 24 words (checked
   against the node before anything is saved). Only the wallet's name is kept
   with the node; passphrases and words never are. */
const MON_KEY_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4.5"/><path d="M11.2 11.8 20 3M16.5 6.5l2.5 2.5M14 9l2 2"/></svg>`;

function monLinkHtml(node) {
  const l = MON.link && MON.link.address === node.address ? MON.link : null;
  if (!l || !l.open) {
    return `
      <div class="mon-linkcta">
        <span class="mon-yv-icon">${MON_KEY_ICON}</span>
        <div class="mon-yv-body">
          <b>${esc(t("Link your wallet"))}</b>
          <span>${esc(t("Voting signs with the node's own wallet. Link it once, and you vote from here."))}</span>
        </div>
        <button class="primary" id="mon-link">${esc(t("Link your wallet"))}</button>
      </div>`;
  }
  const saved = MON.keyNames.length > 0;
  const mode = monLinkMode(l, node);
  const tab = (id, label) => `<button type="button" class="${mode === id ? "on" : ""}" data-link-mode="${id}" role="radio" aria-checked="${mode === id}">${esc(label)}</button>`;
  return `
    <div class="card mon-link-form">
      <div class="mon-card-head"><h3>${esc(t("Link your wallet"))}</h3><button class="mon-quiet" id="mon-link-cancel">${esc(t("Cancel"))}</button></div>
      <p class="small mon-panel-lede">${esc(t("Voting signs with the node's own wallet. Link it once, and you vote from here."))}</p>
      <div class="seg" role="radiogroup">
        ${saved ? tab("saved", t("A wallet on this computer")) : ""}
        ${tab("words", t("Bring it here with its 24 words"))}
      </div>
      ${mode === "saved" ? `
        <div class="field-row two">
          <label class="field"><span class="lbl">${esc(t("Wallet on this computer"))}</span>
            <select id="mon-link-name">${MON.keyNames.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join("")}</select></label>
          <label class="field"><span class="lbl">${esc(t("Wallet passphrase"))}</span>
            <input type="password" id="mon-link-pass" autocomplete="off"></label>
        </div>
        <p class="small">${esc(t("The passphrase only unlocks the wallet to check its address. It is not kept."))}</p>` : `
        <label class="field"><span class="lbl">${esc(t("The wallet's 24 recovery words, in order"))}</span>
          <textarea id="mon-link-words" class="mono" rows="3" spellcheck="false" autocomplete="off"></textarea></label>
        <div class="field-row two">
          <label class="field"><span class="lbl">${esc(saved ? t("Passphrase of the wallets on this computer") : t("Choose a passphrase to lock it"))}</span>
            <input type="password" id="mon-link-pass" autocomplete="off"></label>
          ${saved ? "" : `<label class="field"><span class="lbl">${esc(t("The passphrase again"))}</span>
            <input type="password" id="mon-link-pass2" autocomplete="off"></label>`}
        </div>
        <p class="small">${esc(t("The words are checked against this node first: nothing is saved unless they are its wallet. The wallet is then kept on this computer, locked with the passphrase, the same way Host Setup does it. The words themselves are not kept, and never leave this computer."))}</p>`}
      <div class="btn-row"><button class="primary" id="mon-link-go" ${l.busy ? "disabled" : ""}>${l.busy ? loadingInline(t("Checking…")) : esc(t("Link"))}</button></div>
      ${l.error ? `<p class="small mon-err">${esc(l.error)}</p>` : ""}
    </div>`;
}

/* Which way to link first: a wallet here when this node's wallet is here (or
   which one it is can't be told), else its 24 words. */
function monLinkMode(l, node) {
  if (l.mode) return l.mode;
  if (!MON.keyNames.length) return "words";
  return !MON.keyAddresses.length || MON.keyAddresses.includes(node.address) ? "saved" : "words";
}
function monWireLink(node) {
  const l = MON.link && MON.link.address === node.address ? MON.link : null;
  if (!l || !l.open) {
    $("#mon-link").onclick = () => { MON.link = { address: node.address, open: true }; monRenderMain(); monFocusLink(); };
    return;
  }
  $("#mon-link-cancel").onclick = () => { MON.link = null; MON.panel = null; monRenderMain(); };
  document.querySelectorAll("[data-link-mode]").forEach((b) => { b.onclick = () => { l.mode = b.dataset.linkMode; l.error = null; monRenderMain(); monFocusLink(); }; });
  const mode = monLinkMode(l, node);
  const go = async () => {
    const passphrase = $("#mon-link-pass").value;
    let words = "";
    if (mode === "words") {
      words = $("#mon-link-words").value.trim().split(/\s+/).join(" ");
      if (words.split(" ").length < 12) { l.error = t("Enter the wallet's 24 recovery words."); monRenderMain(); return; }
      if (!MON.keyNames.length && passphrase !== ($("#mon-link-pass2") || {}).value) { l.error = t("The two passphrases are not the same."); monRenderMain(); return; }
      if (passphrase.length < 8) { l.error = t("Use a passphrase of at least 8 characters."); monRenderMain(); return; }
    } else if (!passphrase) { l.error = t("Enter the wallet passphrase."); monRenderMain(); return; }
    l.busy = true; l.error = null; monRenderMain();
    try {
      let name;
      if (mode === "words") {
        name = (await api("keyImportForNode", { address: node.address, mnemonic: words, passphrase })).name;
        MON.keyNames = await api("keyNames");
        MON.keyAddresses = await api("keyAddresses");
      } else {
        name = $("#mon-link-name") ? $("#mon-link-name").value : "";
        const k = await api("keyShow", { name, passphrase });
        if (k.address !== node.address) throw new Error(t("The wallet \"{name}\" is {address}, not this node's wallet.", { name, address: monShort(k.address) }));
      }
      node.wallet = name;
      // The setup on this computer may still know how to reach its server.
      const s = typeof loadSession === "function" ? loadSession() : null;
      if (!node.server && s && s.wallet && s.wallet.address === node.address) {
        node.server = s.mode === "local" ? { mode: "local" } : { mode: "ssh", ...s.ssh, auth: s.ssh && s.ssh.auth === "password" ? "password" : "key" };
      }
      await monSave();
      MON.link = null;
      MON.panel = null;
    } catch (e) { l.busy = false; l.error = e.message; }
    monRenderMain();
  };
  $("#mon-link-go").onclick = go;
  $("#mon-link-pass").onkeydown = (e) => { if (e.key === "Enter") go(); };
}
function monFocusLink() {
  const f = $("#mon-link-words") || $("#mon-link-pass");
  if (f) f.focus();
}

/* ---- a command line on your server ------------------------------------- */

const MON_QUICK = [
  ["Containers", "docker compose -f docker-compose.yml -f docker-compose.mlnode.yml ps"],
  ["Node log", "docker compose -f docker-compose.yml logs --tail 60 node"],
  ["GPUs", "nvidia-smi"],
  ["Disk space", "df -h"]
];

function monServerHtml(node) {
  const s = node.server || {};
  const v = MON.srv;
  if (v.address !== node.address) {
    // Not connected: how to reach it, filled in from last time.
    const local = s.mode === "local";
    const auth = s.auth === "password" ? "password" : "key";
    return `
      <div class="card mon-panel">
        <div class="mon-card-head"><h3>${esc(t("Connect to your server"))}</h3><button class="mon-quiet" id="mon-panel-close">${esc(t("Cancel"))}</button></div>
        ${local ? `<p class="small">${esc(t("This node runs on this computer."))}</p>` : `
        <div class="field-row">
          <label class="field"><span class="lbl">${esc(t("Server address (IP or hostname)"))}</span><input type="text" id="mon-s-host" class="mono" value="${esc(s.host || "")}" placeholder="203.0.113.42"></label>
          <label class="field"><span class="lbl">${esc(t("SSH port"))}</span><input type="number" id="mon-s-port" class="mono" value="${esc(String(s.port || 22))}"></label>
          <label class="field"><span class="lbl">${esc(t("Username"))}</span><input type="text" id="mon-s-user" class="mono" value="${esc(s.username || "root")}"></label>
        </div>
        <div class="field"><span class="lbl">${esc(t("How do you log in?"))}</span>
          <select id="mon-s-auth"><option value="key" ${auth === "key" ? "selected" : ""}>${esc(t("SSH key file"))}</option><option value="password" ${auth === "password" ? "selected" : ""}>${esc(t("Password"))}</option></select></div>
        <div id="mon-s-keybox" ${auth === "key" ? "" : "hidden"}>
          <div class="field-row two">
            <label class="field"><span class="lbl">${esc(t("Private key file"))}</span><input type="text" id="mon-s-key" class="mono" value="${esc(s.privateKeyPath || MON.sshKeyPath || "")}"></label>
            <label class="field"><span class="lbl">${esc(t("Key passphrase (leave empty if none)"))}</span><input type="password" id="mon-s-keypass" autocomplete="off"></label>
          </div>
          <button id="mon-s-pick" class="mon-quiet">${esc(t("Choose file…"))}</button>
        </div>
        <div id="mon-s-passbox" ${auth === "password" ? "" : "hidden"}>
          <label class="field"><span class="lbl">${esc(t("Password"))}</span><input type="password" id="mon-s-pass" autocomplete="off"></label>
        </div>`}
        <div class="btn-row"><button class="primary" id="mon-s-connect" ${v.busy ? "disabled" : ""}>${v.busy ? loadingInline(t("Connecting…")) : esc(t("Connect"))}</button></div>
        ${v.error ? `<p class="small mon-err">${esc(v.error)}</p>` : ""}
        <p class="small">${esc(t("Passwords and passphrases are used to connect and then forgotten. The address and username are kept for next time."))}</p>
      </div>`;
  }
  return `
    <div class="card mon-panel">
      <div class="mon-card-head"><h3>${esc(t("Your server"))}</h3><span class="small mono">${esc(v.info || "")}</span><button id="mon-s-off" class="mon-quiet">${esc(t("Disconnect"))}</button><button class="mon-quiet" id="mon-panel-close">${esc(t("Close"))}</button></div>
      <div class="mon-quick">${MON_QUICK.map(([label, cmd], i) => `<button class="mon-quiet" data-quick="${i}" title="${esc(cmd)}">${esc(t(label))}</button>`).join("")}</div>
      <pre class="mon-term-out mono" id="mon-term-out">${v.lines.map((l) => `<span class="${l.err ? "err" : l.cmd ? "cmd" : ""}">${esc(l.text)}</span>`).join("")}</pre>
      <form class="mon-term-form" id="mon-term-form" autocomplete="off">
        <span class="mono mon-term-prompt">${esc((v.cwd || "~") + " $")}</span>
        <input type="text" id="mon-term-in" class="mono" spellcheck="false" placeholder="${esc(t("run a command on your server — try: docker compose ps"))}" ${v.busy ? "disabled" : ""}>
      </form>
      <p class="small mon-ai">${esc(t("Stuck? Copy what you see here into an AI such as ChatGPT or Claude and ask what to do. Never paste a password or your 24 words."))}
        <button class="mon-quiet" id="mon-term-copy">${esc(t("Copy the output"))}</button></p>
    </div>`;
}
function monWireServer(node) {
  const v = MON.srv;
  if (v.address !== node.address) {
    const auth = $("#mon-s-auth");
    if (auth) auth.onchange = () => { $("#mon-s-keybox").hidden = auth.value !== "key"; $("#mon-s-passbox").hidden = auth.value !== "password"; };
    if ($("#mon-s-pick")) $("#mon-s-pick").onclick = async () => { const p = await api("pickFile"); if (p) $("#mon-s-key").value = p; };
    $("#mon-s-connect").onclick = () => monConnect(node);
    ["mon-s-pass", "mon-s-keypass"].forEach((id) => { const el = $("#" + id); if (el) el.onkeydown = (e) => { if (e.key === "Enter") monConnect(node); }; });
    return;
  }
  const out = $("#mon-term-out");
  if (out) out.scrollTop = out.scrollHeight;
  $("#mon-s-off").onclick = async () => { try { await api("mineDisconnect"); } catch (_) {} MON.srv = { address: null, busy: false, error: null, lines: [], cwd: "", history: v.history, idx: v.history.length }; monRenderMain(); };
  document.querySelectorAll("[data-quick]").forEach((b) => { b.onclick = () => monRun(MON_QUICK[Number(b.dataset.quick)][1]); });
  const input = $("#mon-term-in");
  $("#mon-term-form").onsubmit = (e) => { e.preventDefault(); const c = input.value.trim(); if (c) { input.value = ""; monRun(c); } };
  input.onkeydown = (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (!v.history.length) return;
    e.preventDefault();
    v.idx = Math.max(0, Math.min(v.history.length, v.idx + (e.key === "ArrowUp" ? -1 : 1)));
    input.value = v.history[v.idx] || "";
  };
  $("#mon-term-copy").onclick = async () => {
    try { await navigator.clipboard.writeText(v.lines.map((l) => l.text).join("")); $("#mon-term-copy").textContent = "✓"; setTimeout(() => { const b = $("#mon-term-copy"); if (b) b.textContent = t("Copy the output"); }, 1500); } catch (_) {}
  };
}

async function monConnect(node) {
  const v = MON.srv;
  const old = node.server || {};
  const server = old.mode === "local" ? { mode: "local" } : {
    mode: "ssh",
    host: $("#mon-s-host").value.trim(), port: Number($("#mon-s-port").value) || 22, username: $("#mon-s-user").value.trim(),
    auth: $("#mon-s-auth").value, privateKeyPath: $("#mon-s-key").value.trim()
  };
  const password = $("#mon-s-pass") ? $("#mon-s-pass").value : "";
  const passphrase = $("#mon-s-keypass") ? $("#mon-s-keypass").value : "";
  if (server.mode === "ssh" && (!server.host || !server.username)) { v.error = t("Address and username are required."); monRenderMain(); return; }
  if (server.mode === "ssh" && server.auth === "password" && !password) { v.error = t("Enter the password."); monRenderMain(); return; }
  if (server.mode === "ssh" && server.auth === "key" && !server.privateKeyPath) { v.error = t("Choose the private key file."); monRenderMain(); return; }
  v.busy = true; v.error = null; monRenderMain();
  try {
    const r = await api("mineConnect", { server, password, passphrase });
    MON.srv = { address: node.address, busy: false, error: null, info: r.info, cwd: r.cwd, lines: [], history: v.history, idx: v.history.length };
    node.server = server;
    await monSave();
  } catch (e) { v.busy = false; v.error = t("Couldn't connect: {why}", { why: e.message }); }
  monRenderMain();
  // a look at "that minute on its server" that was waiting for this connection runs now
  if (MON.srv.address === node.address && typeof minuteResume === "function") minuteResume(node.address);
  const input = $("#mon-term-in");
  if (input) input.focus();
}

/** Run one command and add what it said to the panel, without redrawing the page. */
async function monRun(cmd) {
  const v = MON.srv;
  if (v.busy) return;
  v.history.push(cmd); v.idx = v.history.length;
  const add = (text, kind) => {
    v.lines.push({ text, err: kind === "err", cmd: kind === "cmd" });
    if (v.lines.length > 1500) v.lines.splice(0, v.lines.length - 1500);
    const out = $("#mon-term-out");
    if (out) { const s = document.createElement("span"); if (kind) s.className = kind; s.textContent = text; out.appendChild(s); out.scrollTop = out.scrollHeight; }
  };
  add(`${v.cwd || "~"} $ ${cmd}\n`, "cmd");
  v.busy = true;
  const input = $("#mon-term-in");
  if (input) input.disabled = true;
  try {
    const r = await api("mineRun", { command: cmd });
    if (r.output) add(r.output.endsWith("\n") ? r.output : r.output + "\n");
    if (r.code) add(`(exit code ${r.code})\n`, "err");
    if (r.cwd) v.cwd = r.cwd;
  } catch (e) { add(e.message + "\n", "err"); }
  v.busy = false;
  const again = $("#mon-term-in");
  if (again) { again.disabled = false; again.focus(); }
  const p = document.querySelector(".mon-term-prompt");
  if (p) p.textContent = (v.cwd || "~") + " $";
}

/* ---- shutting down, Gonka's way ---------------------------------------- */

async function monLoadShutdown(node) {
  const asked = node.address;
  MON.down = { ...(MON.down && MON.down.address === asked ? MON.down : {}), address: asked, busy: true, error: null };
  try {
    const data = await api("mineShutdownStatus", { address: asked });
    if (MON.down && MON.down.address === asked) { MON.down.data = data; MON.down.busy = false; }
  } catch (e) {
    if (MON.down && MON.down.address === asked) { MON.down.error = e.message; MON.down.busy = false; }
  }
  if (MON.view === "node" && MON.address === asked && MON.panel === "shutdown") monRenderMain();
}

function monShutdownHtml(node) {
  const d = MON.down && MON.down.address === node.address ? MON.down : null;
  const linked = MON.srv.address === node.address;
  const guide = `<a href="#" data-open="https://gonka.ai/host/quickstart/#how-to-stop-your-node">${esc(t("Gonka's guide"))}</a>`;
  const head = `<div class="mon-card-head"><h3>${esc(t("Shut down safely"))}</h3>
    <button class="mon-quiet" id="mon-down-refresh">${esc(t("Check again"))}</button><button class="mon-quiet" id="mon-panel-close">${esc(t("Close"))}</button></div>
    <p class="small mon-panel-lede">${t("Four steps, as in {guide}. Leaving early can lose the last epoch's reward.", { guide })}</p>
    <div class="mon-down-ways">
      <p><b>${esc(t("Renting the server?"))}</b> ${esc(t("Do steps 1 to 3 here, then end the server at your provider: that switches the node off and stops the payments. You can end it sooner to stop paying sooner; that gives up the reward still to come."))}</p>
      <p><b>${esc(t("Your own machine?"))}</b> ${esc(t("Step 4 stops Gonka on it and leaves the machine itself on, free for anything else."))}</p>
    </div>`;
  if (!d || (!d.data && d.busy)) return `<div class="card mon-panel">${head}${loadingHtml(t("Reading where your node stands…"))}</div>`;
  if (!d.data) return `<div class="card mon-panel">${head}<div class="warn-banner">${esc(t("Couldn't read the network: {why}", { why: d.error }))}</div></div>`;
  const s = d.data;
  const step = (state, title, text, extra = "") => `
    <div class="mon-step ${state}"><i aria-hidden="true">${state === "done" ? "✓" : ""}</i>
      <div><b>${esc(title)}</b><p>${text}</p>${extra}</div></div>`;
  const needServer = linked ? "" : `<button class="mon-quiet" data-act-panel="server">${esc(t("Connect to your server"))}</button>`;

  // 1. Stop joining new epochs.
  let one;
  if (!d.off && (!linked || !s.machines)) {
    one = step("now", t("Stop joining new epochs"), esc(linked ? t("The node's admin API on the server did not answer. Is the node running?") : t("Connect to your server first: this step runs there.")), needServer);
  } else if (s.stopped || d.off) {
    one = step("done", t("Stop joining new epochs"), esc(t("Its GPUs will not take part in the next Proof of Compute.")),
      s.inEpoch ? `<button class="mon-quiet" id="mon-down-undo" ${d.doing ? "disabled" : ""}>${esc(t("Changed your mind? Switch them back on"))}</button>` : "");
  } else {
    const n = s.machines.length;
    one = step("now", t("Stop joining new epochs"),
      esc(t("The node keeps working until this epoch ends, then stays out of the next one. Until the next Proof of Compute this can be undone.")) +
      `<br><span class="small">${esc(t(n === 1 ? "1 machine: {list}" : "{n} machines: {list}", { n, list: s.machines.map((m) => `${m.id}${m.enabled ? "" : " (" + t("off") + ")"}`).join(", ") }))}</span>`,
      `<button class="primary" id="mon-down-stop" ${d.doing ? "disabled" : ""}>${esc(d.doing === "stop" ? t("Stopping…") : t("Stop joining new epochs"))}</button>`);
  }
  // 2. Finish this epoch.
  const two = s.inEpoch
    ? step(s.stopped ? "wait" : "later", t("Let it finish this epoch"), esc(t("It is still working in epoch {n}. Leave it running: it is paid for this epoch at about {when}, {span} from now.", { n: s.finish.epoch, when: monAt(s.finish.seconds), span: monSpan(s.finish.seconds) })))
    : step("done", t("Let it finish this epoch"), esc(t("The network no longer counts it in the current epoch.")));
  // 3. Collect the last reward.
  let three;
  const r = s.reward;
  if (!r) three = step("later", t("Collect its last reward"), esc(t("After this epoch, the node claims its reward by itself. Keep it running until then.")));
  else if (r.state === "none") three = step("done", t("Collect its last reward"), esc(t("Nothing is left to collect.")));
  else if (r.state === "claimed") three = step("done", t("Collect its last reward"), esc(t("Epoch {n}'s reward, {amount}, was claimed.", { n: r.epoch, amount: monGnk(r.amount) })));
  else if (r.state === "waiting") three = step("wait", t("Collect its last reward"), esc(t("Epoch {n}'s reward, {amount}, is claimed at about {when}, {span} from now. Keep the node running until then.", { n: r.epoch, amount: monGnk(r.amount), when: monAt(r.seconds), span: monSpan(r.seconds) })));
  else three = step("now", t("Collect its last reward"), esc(t("Epoch {n}'s reward, {amount}, has not been claimed. Claim it by hand, the way Gonka's guide does.", { n: r.epoch, amount: monGnk(r.amount) })),
    linked ? `<button class="primary" id="mon-down-claim" ${d.doing ? "disabled" : ""}>${esc(d.doing === "claim" ? t("Claiming…") : t("Claim it now"))}</button>` : needServer);
  // 4. Switch it off.
  // Stopping before the steps above are done is allowed (money can run out
  // mid-epoch): it gives up the reward still to come, and says so first.
  let four;
  const provider = esc(t("If you rent this server, end it at your provider too: switching off stops the node, not the rental."));
  if (d.off) four = step("done", t("Switch it off"), esc(t("Every container on the server is stopped. The node is off.")) + `<br><span class="small">${provider}</span>`);
  else if (!s.ready && linked && d.early) four = step("now", t("Switch it off"),
    esc(s.inEpoch
      ? t("Switching off now gives up epoch {n}'s reward: the node is paid for it only if it keeps working until the epoch ends. Rewards already claimed stay in your wallet.", { n: s.finish.epoch })
      : t("Switching off now gives up the reward that is still to be claimed. Rewards already claimed stay in your wallet.")),
    `<div class="btn-row"><button class="danger" id="mon-down-off-yes" ${d.doing ? "disabled" : ""}>${esc(d.doing === "off" ? t("Switching off…") : t("Yes, switch it off now"))}</button><button id="mon-down-early-no">${esc(t("Cancel"))}</button></div>`);
  else if (!s.ready) four = step("later", t("Switch it off"), esc(t("Once the steps above are done.")),
    linked ? `<button class="mon-quiet" id="mon-down-early">${esc(t("Switch off now anyway"))}</button>` : "");
  else if (!linked) four = step("now", t("Switch it off"), esc(t("Connect to your server first: this step runs there.")), needServer);
  else if (!d.confirm) four = step("now", t("Switch it off"), esc(t("Stops every container on the server.")), `<button class="primary" id="mon-down-off">${esc(t("Switch off the node"))}</button>`);
  else four = step("now", t("Switch it off"), esc(t("This stops the node for good: it earns nothing more until it is started and registered for an epoch again. Your wallet, its GNK and the server's files stay as they are.")),
    `<div class="btn-row"><button class="danger" id="mon-down-off-yes" ${d.doing ? "disabled" : ""}>${esc(d.doing === "off" ? t("Switching off…") : t("Yes, switch it off"))}</button><button id="mon-down-off-no">${esc(t("Cancel"))}</button></div>`);

  return `<div class="card mon-panel">${head}
    ${d.error ? `<div class="warn-banner">${esc(d.error)}</div>` : ""}
    <div class="mon-steps">${one}${two}${three}${four}</div>
    ${d.said ? `<pre class="mon-term-out mono small-out">${esc(d.said)}</pre>` : ""}
  </div>`;
}

function monWireShutdown(node) {
  const d = MON.down;
  const act = async (kind, call, args) => {
    d.doing = kind; d.error = null; monRenderMain();
    try {
      const r = await api(call, args);
      if (kind === "off") { d.off = true; d.said = r.output || ""; }
      else if (kind === "claim") d.said = r.message || "";
      else d.said = (r.results || []).filter((x) => !x.ok).map((x) => `${x.id}: ${x.said}`).join("\n");
    } catch (e) { d.error = e.message; }
    d.doing = null; d.confirm = false;
    await monLoadShutdown(node);
  };
  if ($("#mon-down-refresh")) $("#mon-down-refresh").onclick = () => monLoadShutdown(node).then(() => monRenderMain());
  document.querySelectorAll("[data-act-panel]").forEach((b) => { b.onclick = () => { MON.panel = b.dataset.actPanel; monRenderMain(); }; });
  if (!d) return;
  if ($("#mon-down-stop")) $("#mon-down-stop").onclick = () => act("stop", "mineSetMachines", { enabled: false });
  if ($("#mon-down-undo")) $("#mon-down-undo").onclick = () => act("undo", "mineSetMachines", { enabled: true });
  if ($("#mon-down-claim")) $("#mon-down-claim").onclick = () => act("claim", "mineClaimReward");
  if ($("#mon-down-off")) $("#mon-down-off").onclick = () => { d.confirm = true; monRenderMain(); };
  if ($("#mon-down-off-no")) $("#mon-down-off-no").onclick = () => { d.confirm = false; monRenderMain(); };
  if ($("#mon-down-off-yes")) $("#mon-down-off-yes").onclick = () => act("off", "mineSwitchOff");
  if ($("#mon-down-early")) $("#mon-down-early").onclick = () => { d.early = true; monRenderMain(); };
  if ($("#mon-down-early-no")) $("#mon-down-early-no").onclick = () => { d.early = false; monRenderMain(); };
}

/** Naming a node happens in the page: Electron has no prompt(). */
function monRename(node) {
  const h1 = document.querySelector(".mon-head-id h1");
  if (!h1) return;
  h1.innerHTML = `<input type="text" id="mon-name-edit" maxlength="40" value="${esc(node.name || "")}" placeholder="${esc(t("A name for it (optional)"))}">`;
  const input = $("#mon-name-edit");
  input.focus(); input.select();
  let finished = false;
  const done = async (keep) => {
    if (finished) return;
    finished = true;
    if (keep) { node.name = input.value.trim(); await monSave(); }
    monRenderMain();
  };
  input.onkeydown = (e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); };
  input.onblur = () => done(true);
}

/* Why the network left a node out, in plain words. Unknown reasons are shown
   as the network wrote them rather than guessed at. */
function monReason(reason) {
  const known = {
    failed_confirmation_poc: t("it failed a confirmation Proof of Compute"),
    inactive: t("it stopped answering"),
    invalid: t("too many of its answers were judged wrong")
  };
  return known[reason] || String(reason || "").replace(/_/g, " ");
}

function monNodeHtml(d) {
  const st = d.standing, ep = d.epoch, last = d.last, m = d.money;

  // ---- the one-line verdict ----
  let verdict;
  if (st.excluded) verdict = `<div class="mon-verdict bad"><span class="mon-dot"></span><div><b>${esc(t("Left out of epoch {n}", { n: ep.index }))}</b><span>${esc(t("The network removed it from this epoch: {why}.", { why: monReason(st.excluded.reason) }))}</span></div></div>`;
  else if (st.inEpoch && st.answers === false) verdict = `<div class="mon-verdict bad"><span class="mon-dot"></span><div><b>${esc(t("Not answering"))}</b><span>${esc(t("The network still counts it in epoch {n}, but its public address does not answer: the node is switched off or cannot be reached. Work sent to it now goes unanswered.", { n: ep.index }))}</span></div></div>`;
  else if (st.inEpoch) verdict = `<div class="mon-verdict good"><span class="mon-dot"></span><div><b>${esc(t("Taking part in epoch {n}", { n: ep.index }))}</b><span>${esc(t("The network counts this node in the current epoch, with {models}.", { models: st.models.map(monModel).join(", ") || "—" }))}</span></div></div>`;
  else if (st.known) verdict = `<div class="mon-verdict bad"><span class="mon-dot"></span><div><b>${esc(t("Not in epoch {n}", { n: ep.index }))}</b><span>${esc(t("The node is registered, but it is not among the {hosts} hosts in the current epoch. It earns nothing until it passes a Proof of Compute.", { hosts: ep.hosts }))}</span></div></div>`;
  else verdict = `<div class="mon-verdict bad"><span class="mon-dot"></span><div><b>${esc(t("The network has no node at this address"))}</b><span>${esc(t("Check the address. A node appears here once it has registered."))}</span></div></div>`;

  // ---- four figures across the top ----
  const tiles = `
    <div class="mon-tiles">
      <div class="mon-tile"><div class="mon-tile-label">${esc(t("Weight this epoch"))}${tip(TIPS.weight)}</div>
        <div class="mon-tile-num">${st.inEpoch ? esc(monNum(st.weight)) : "—"}</div>
        <div class="mon-tile-rest"><div class="mon-tile-sub">${st.inEpoch ? esc(t("{place} hosts · {share} of the network", { place: monPlace(st.place), share: monPct(st.share, 2) })) : "&nbsp;"}</div>
        ${(() => {
          // What its machines proved, times their model's rate this epoch (vote #115).
          const proved = d.hardware.nodes.reduce((a, n) => a + (n.pocWeight || 0), 0);
          const rated = d.hardware.nodes.filter((n) => n.rate != null && n.pocWeight);
          const models = [...new Set(rated.map((n) => n.models[0]))];
          if (!st.inEpoch || !proved || !rated.length || Math.abs(proved - st.weight) / proved < 0.05) return "";
          return `<div class="mon-tile-sub">${esc(models.length === 1
            ? t("{w} proved, {rate} for {model} this epoch", { w: monNum(proved), rate: monRate(rated[0].rate), model: monModel(models[0]) })
            : t("{w} proved, times each model's rate this epoch", { w: monNum(proved) }))}</div>`;
        })()}</div></div>
      <div class="mon-tile"><div class="mon-tile-label">${esc(t("Last epoch's reward"))}${tip(TIPS.lastReward)}</div>
        <div class="mon-tile-num">${last ? esc(monGnk(last.reward)) : "—"}</div>
        <div class="mon-tile-sub">${last ? esc([monUsd(last.reward), t("epoch {n}", { n: last.epoch }), monPlace(last.rewardPlace)].filter(Boolean).join(" · ")) : st.inEpoch ? esc(t("its first epoch is still running")) : "&nbsp;"}</div></div>
      ${d.now.estimate ? `
      <div class="mon-tile"><div class="mon-tile-label">${esc(t("This epoch, estimated"))}${tip(TIPS.estimate)}</div>
        <div class="mon-tile-num">${esc(monGnk(d.now.estimate))}</div>
        <div class="mon-tile-sub">${esc([monUsd(d.now.estimate), t("the network's own estimate")].filter(Boolean).join(" · "))}</div></div>` : `
      <div class="mon-tile"><div class="mon-tile-label">${esc(t("GPUs"))}${tip(TIPS.nodeGpus)}</div>
        <div class="mon-tile-num">${d.hardware.gpuCount ? esc(monNum(d.hardware.gpuCount)) : "—"}</div>
        <div class="mon-tile-sub">${d.hardware.gpuCount && d.hardware.stale ? esc(t(d.hardware.stale === "quiet" ? "last reported · server not answering" : "last reported · node inactive")) : d.hardware.gpuCount && st.answers === false ? esc(t("not answering")) : d.hardware.gpuCount ? esc(t(d.hardware.nodes.length === 1 ? "{n} working · 1 machine" : "{n} working · {m} machines", { n: monNum(d.hardware.nodes.filter((n) => /INFERENCE|POC|POW/i.test(n.status)).reduce((x, n) => x + n.gpus.reduce((y, g) => y + g.count, 0), 0)), m: monNum(d.hardware.nodes.length) })) : "&nbsp;"}</div></div>`}
      <div class="mon-tile"><div class="mon-tile-label">${esc(t("Still on its way"))}${tip(TIPS.onItsWay)}</div>
        <div class="mon-tile-num">${esc(monGnkShort(d.money.vesting.total))}</div>
        <div class="mon-tile-sub">${d.money.vesting.total > 0 && d.money.vesting.epochs ? esc([monUsd(d.money.vesting.total), t("unlocking over {n} epochs", { n: d.money.vesting.epochs })].filter(Boolean).join(" · ")) : "&nbsp;"}</div></div>
    </div>`;

  // Its GNK comes first after the figures: for most people it is the reason to look.
  // The Checkup follows the figures (renderer/checkup.js): what it made, what it missed, what it can do.
  return verdict + monAttentionCard(d) + tiles + chkCardHtml(d) + `<div class="mon-two">${monMoneyCard(d)}${monWorkCard(d)}</div>` + monRewardsCard(d) + monHardwareCard(d) + monChoicesCard(d) + monPocCard(d);
}

/* What deserves a look, in plain sentences. The codes and figures come from
   the service; the words are written here so they can be translated. */
/** One thing worth a look about a node, in words (the node's page and GNOT's bell both say it this way). */
function monAttentionText(a) {
  switch (a.code) {
    case "excluded": return t("The network left this node out of the current epoch: {why}.", { why: monReason(a.reason) });
    case "not-in-epoch": return t("The node is registered but is not in the current epoch, so it is earning nothing.");
    case "no-answer": return t("Its public address, {url}, does not answer. Until it does, it misses the work the network sends it, and that can cost this epoch's reward.", { url: a.url });
    case "machines-down": return t(a.machines.length === 1 ? "One of its {of} machines is not working: {list}." : "{n} of its {of} machines are not working: {list}.", { n: a.machines.length, of: a.of, list: a.machines.slice(0, 6).map((m) => `${m.id} (${m.status || "?"})`).join(", ") + (a.machines.length > 6 ? ` … +${monNum(a.machines.length - 6)} ${t("other")}` : "") });
    // Three hours or less before the next Proof of Compute, with a machine that is not working.
    case "poc-soon": {
      const list = a.machines.slice(0, 6).map((m) => `${m.id} (${m.status || "?"})`).join(", ") + (a.machines.length > 6 ? ` … +${monNum(a.machines.length - 6)}` : "");
      return [
        t(a.machines.length === 1 ? "The next Proof of Compute starts in about {time}, and one of its {of} machines is not working: {list}." : "The next Proof of Compute starts in about {time}, and {n} of its {of} machines are not working: {list}.", { time: monSpan(a.seconds), n: a.machines.length, of: a.of, list }),
        t("A machine that is not working at that moment brings no weight for the whole next epoch."),
        a.seconds >= 2 * 3600 ? t("Two to three hours before it is the recommended time to bring a machine back. It is entirely up to you.") : t("There is not much time left, but the choice is yours.")
      ].join(" ");
    }
    // The newest re-check of this epoch: machines of the node fell short in it, or gave no answer.
    case "remeasure-low": {
      const parts = [];
      if (a.none.length) parts.push(t("{list} gave no answer", { list: chkNames(a.none) }));
      if (a.low.length) parts.push(t("{list} fell short", { list: chkNames(a.low) }));
      return [
        t("A re-check, {when}: {what}.", { when: chkWhen(a), what: parts.join("; ") }),
        a.listed ? t(a.none.length + a.low.length === 1 ? "It was {status} at that time." : "They were {status} at that time.", { status: chkSaidWord(a.listed) }) : "",
        a.confirmed !== null && a.confirmed !== undefined ? t("So far this epoch is paid on {pct} of its weight.", { pct: monPct(Math.min(1, a.confirmed), 1) }) : "",
        t("An epoch is paid on its worst re-check. \"This epoch\" on its Checkup & Optimizer has each machine and the time.")
      ].filter(Boolean).join(" ");
    }
    case "no-allowance": return t("The wallet has no fee allowance for the node. Since Gonka v0.2.16 the node cannot pay its fees without one.");
    case "allowance-low": return t("Only {left} is left of the fee allowance. When it runs out the node cannot pay its fees until the allowance is renewed.", { left: monGnk(a.left) });
    case "wallet-low": return t("The wallet holds only {balance}. The node's fees are paid from it.", { balance: monGnk(a.balance) });
    case "choice-lapsed": return t("Its choice for {model} names a host that does not run {model} in this epoch. The network counts that as no choice: {pays} of the reward instead of {instead}.", { model: String(a.model).split("/").pop(), pays: monPct(a.pays, 0), instead: monPct(a.instead, 0) });
    case "no-choice": return t("It has made no choice for {model}, which it does not run. That costs {pays} of the reward; with a host chosen for it, {instead}.", { model: String(a.model).split("/").pop(), pays: monPct(a.pays, 0), instead: monPct(a.instead, 0) });
    case "confirmation": return t("This epoch's re-checks stand at {pct} of its weight.", { pct: monPct(a.ratio, 0) });
    // While the epoch runs: the two lines that cost the whole epoch (the Checkup lists them first).
    case "missing-now": return a.over
      ? t("So far this epoch it has missed {share} of its {n} requests. Over about 10%, the whole epoch can pay nothing.", { share: monPct(a.share, 1), n: monNum(a.of) })
      : t("So far this epoch it has missed {share} of its {n} requests. The line is about 10%: over it, the whole epoch can pay nothing.", { share: monPct(a.share, 1), n: monNum(a.of) });
    case "confirm-low": return a.over
      ? t("So far this epoch its re-checks stand at {pct} of its weight. Under about half, the whole epoch pays nothing.", { pct: monPct(a.ratio, 0) })
      : t("So far this epoch its re-checks stand at {pct} of its weight. The line is about half: under it, the whole epoch pays nothing.", { pct: monPct(a.ratio, 0) });
    case "no-reward": return t("It took part in epoch {n} but was paid nothing for it.", { n: a.epoch });
    case "missed": return t("In epoch {n} it missed {mine} of its requests. A typical host missed {typical}.", { n: a.epoch, mine: monPct(a.mine), typical: monPct(a.typical) });
    case "judged-wrong": return t("In epoch {n}, {mine} of its checked answers were judged wrong. For a typical host it was {typical}.", { n: a.epoch, mine: monPct(a.mine), typical: monPct(a.typical) });
    case "ds-missed": return t("In epoch {n} it missed {missed} answers in {sessions} AI sessions, about {mine} a session. A typical host missed about {typical}.", { n: a.epoch, missed: monNum(a.missed), sessions: monNum(a.sessions), mine: monPer(a.mine), typical: monPer(a.typical) });
    case "ds-wrong": return t("In epoch {n}, {invalid} of its answers were judged wrong in {sessions} AI sessions, about {mine} a session. For a typical host it was about {typical}.", { n: a.epoch, invalid: monNum(a.invalid), sessions: monNum(a.sessions), mine: monPer(a.mine), typical: monPer(a.typical) });
    default: return a.code;
  }
}

/** The newest epoch the node was paid for, as one line (monitor.paidLine): for the phone, once per epoch. */
function monPaidText(p) {
  if (!p) return "";
  if (!(p.paid > 0)) return t("Epoch {n} paid it nothing. Its weight was worth about {gnk}. The Checkup & Optimizer shows why.", { n: p.epoch, gnk: chkGnk(p.worth || p.lost) });
  if (!p.worth) return t("Epoch {n} paid it {gnk}.", { n: p.epoch, gnk: monGnk(p.paid * MON_NGONKA) });
  const part = Math.min(1, p.paid / p.worth);
  return t("Epoch {n} paid it {gnk}: {pct} of what its weight was worth.", { n: p.epoch, gnk: monGnk(p.paid * MON_NGONKA), pct: monPct(part, 0) })
    + (part < 0.995 ? " " + t("The Checkup & Optimizer shows what took the rest.") : "");
}

function monAttentionCard(d) {
  if (!d.standing.known) return "";
  const say = monAttentionText;
  if (!d.attention.length) return `<div class="mon-attention none"><b>${esc(t("Nothing needs your attention"))}</b><span>${esc(t("Nothing in what the network reports about this node stands out."))}</span></div>`;
  return `
    <div class="mon-attention">
      <b>${esc(d.attention.length === 1 ? t("One thing is worth a look") : t("{n} things are worth a look", { n: d.attention.length }))}</b>
      <ul>${d.attention.map((a) => `<li class="${a.level}">${esc(say(a))}</li>`).join("")}</ul>
    </div>`;
}

/** About when the current epoch ends: the next Proof of Compute. */
const monEpochEnds = (d) => monWhenFull(new Date(Date.now() + (d.epoch.secondsToNextPoc || 0) * 1000).toISOString());

/* Rewards, one bar an epoch. An epoch the node sat out leaves a gap with a
   mark on the line, so a missing bar is never mistaken for a missing reading. */
function monRewardsCard(d) {
  const lines = d.history;
  if (!lines.length) return "";
  const max = Math.max(0, ...lines.map((l) => (l.took ? l.reward : 0)));
  const tot = d.totals;
  if (tot.unknown === tot.of) {
    return `<div class="card"><h3>${esc(t("Rewards, epoch by epoch"))}</h3><p class="small">${esc(t("The record of past epochs could not be downloaded just now. Try Refresh in a moment."))}</p></div>`;
  }
  if (!tot.epochs) {
    const st = d.standing;
    return `<div class="card"><h3>${esc(t("Rewards, epoch by epoch"))}</h3><p class="small">${esc(st.inEpoch
      ? t("No rewards yet. Its first epoch, {n}, ends at the next Proof of Compute, {when}. Its reward is settled then and released a slice at a time.", { n: d.epoch.index, when: monEpochEnds(d) })
      : t("No rewards in the last {n} epochs.", { n: tot.of }))}</p></div>`;
  }
  const plot = monPlot("rewards", { label: t("Rewards, epoch by epoch"), kind: lines.length > 48 ? "line" : "bars", unit: "GNK", fmt: (v) => monShortNum(v),
    points: lines.map((l) => ({
      y: l.took ? l.reward / MON_NGONKA : null,
      gap: l.unknown ? "unknown" : l.took ? null : "none",
      x: monDay(l.at) || String(l.epoch),
      tip: [l.unknown ? t("Not collected yet") : l.took ? [monGnk(l.reward), monUsd(l.reward)].filter(Boolean).join(" · ") : t("Did not take part"), monEpochWhen(l)]
    })) });
  return `
    <div class="card">
      <h3>${esc(t("Rewards, epoch by epoch"))}</h3>
      ${plot}
      <p class="small">${esc(tot.epochs === 1 ? t("{total} from the one epoch it took part in, out of the last {of}.", { total: monGnk(tot.reward), of: tot.of }) : t("{total} over the {n} epochs it took part in, out of the last {of}. The tallest bar is {max}.", { total: monGnk(tot.reward), n: tot.epochs, of: tot.of, max: monGnk(max) }))} ${tot.unknown ? esc(tot.unknown === 1 ? t("The newest epoch is not collected yet; epochs are added a few times a day.") : t("{n} epochs are not collected yet; epochs are added a few times a day.", { n: tot.unknown })) : ""} ${MON.price ? esc(t("At today's price that is {usd}.", { usd: monUsd(tot.reward).replace("≈ ", "") })) : ""}</p>
    </div>`;
}

/* How well it worked, set beside a typical host: the middle one of all hosts
   that epoch. Worse is only called worse when it is clearly so. */
function monWorkCard(d) {
  const l = d.last, w = d.work;
  const WORD = { "much-more": t("much more than a typical host"), more: t("more than a typical host"), same: t("about the same as a typical host"), less: t("less than a typical host") };
  // Mine beside the middle host: a bar each in the same unit, which side it is
  // on in words, and the counts behind it. Red only when it is worth a look.
  const row = (label, mine, typical, vs, help, fmt, counts) => {
    const bad = vs === "much-more";
    const top = Math.max(mine, typical || 0, 0.0001);
    const word = [vs ? WORD[vs] : "", counts].filter(Boolean).join(" · ");
    return `
      <div class="mon-compare">
        <div class="mon-compare-top"><span>${esc(label)}${help ? tip(help) : ""}</span><b class="${bad ? "bad" : ""}">${esc(fmt(mine))}</b></div>
        <div class="mon-compare-bars">
          <div class="mon-cbar ${bad ? "bad" : ""}"><i style="width:${Math.max(1, Math.round(mine / top * 100))}%"></i><span>${esc(t("this node"))} · ${esc(fmt(mine))}</span></div>
          ${typical === null ? "" : `<div class="mon-cbar typ"><i style="width:${Math.max(1, Math.round(typical / top * 100))}%"></i><span>${esc(t("a typical host"))} · ${esc(fmt(typical))}</span></div>`}
        </div>
        ${word ? `<div class="small ${bad ? "bad" : ""}">${esc(word)}</div>` : ""}
      </div>`;
  };
  // Its AI work through devshards: what the chain recorded as its sessions closed.
  if (w && w.mine.sessions > 0) {
    return `
    <div class="card">
      <h3>${esc(t("How well it worked in epoch {n}", { n: w.epoch }))}</h3>
      <div class="mon-kv"><span>${esc(t("AI sessions it served"))}${tip(TIPS.sessions)}</span> <b>${esc(monNum(w.mine.sessions))}</b></div>
      ${row(t("Answers missed, per session"), w.missedPer, w.typical.missedPer, w.missedVs, TIPS.dsMissed, monPer, t("{n} missed in {sessions} sessions", { n: monNum(w.mine.missed), sessions: monNum(w.mine.sessions) }))}
      ${row(t("Answers judged wrong, per session"), w.invalidPer, w.typical.invalidPer, w.invalidVs, TIPS.dsWrong, monPer, t("{n} judged wrong in {sessions} sessions", { n: monNum(w.mine.invalid), sessions: monNum(w.mine.sessions) }))}
      <div class="mon-kv"><span>${esc(t("Users paid for its AI answers"))}${tip(TIPS.dsPaid)}</span> <b>${esc(monGnk(w.mine.paid))}</b></div>
      <p class="small">${esc(t("A typical host is the middle one of the {hosts} that served AI sessions in that epoch.", { hosts: w.hosts }))}${w.settling ? " " + esc(t("Its sessions are still closing, so these figures can still grow for a while.")) : ""}</p>
    </div>`;
  }
  if (!l || l.requestsRecorded === false) return `<div class="card"><h3>${esc(t("How well it worked"))}</h3><p class="small">${esc(!l && d.standing.inEpoch
    ? t("Its first epoch, {n}, is still running. When it ends at the next Proof of Compute, {when}, this shows how the node did.", { n: d.epoch.index, when: monEpochEnds(d) })
    : l ? t("Its results for epoch {n} are being collected and show here within the hour.", { n: l.epoch })
      : t("No finished epoch to show yet. This fills in after the node's first full epoch."))}</p></div>`;
  // The per-request counters from before devshards: called worse by the same
  // rule as the service's "missed" and "judged-wrong" attention.
  const vsOld = (mine, typical) => typical === null ? null : mine > typical * 1.5 && mine - typical > 0.01 ? "much-more" : mine < typical ? "less" : "same";
  return `
    <div class="card">
      <h3>${esc(t("How well it worked in epoch {n}", { n: l.epoch }))}</h3>
      <div class="mon-kv"><span>${esc(t("Requests answered"))}${tip(TIPS.requests)}</span> <b>${esc(monNum(l.requests))}</b></div>
      ${row(t("Requests it missed"), l.missedShare, l.typicalMissedShare, vsOld(l.missedShare, l.typicalMissedShare), TIPS.missed, monPct, t("{n} missed", { n: monNum(l.missed) }))}
      ${l.validated + l.invalidated > 0 ? row(t("Answers judged wrong"), l.invalidShare, l.typicalInvalidShare, vsOld(l.invalidShare, l.typicalInvalidShare), TIPS.invalid, monPct, t("{n} of {of} checked", { n: monNum(l.invalidated), of: monNum(l.validated + l.invalidated) })) : ""}
      <p class="small">${esc(t("A typical host is the middle one of the {hosts} that took part in that epoch.", { hosts: l.hosts }))}</p>
    </div>`;
}

/* The node's GNK, in plain words: all of it at the top, then one bar split
   into what its wallet holds now and what is still on its way, each with what
   it means and when the rest arrives; fees and collateral as two small
   figures under it, explained by their "i". */
function monMoneyCard(d) {
  const m = d.money, v = m.vesting;
  const stream = v.next || [];
  const total = m.balance + v.total;
  // Slice n arrives about n-1 epochs after the next Proof of Compute.
  const when = (i) => new Date(Date.now() + (d.epoch.secondsToNextPoc + i * d.epoch.hours * 3600) * 1000).toISOString();
  const nowPct = total > 0 ? Math.min(100, Math.max(m.balance > 0 ? 1.5 : 0, (m.balance / total) * 100)) : 0;
  const key = (cls, label, help, figure, usd, text) => `
    <div class="mon-gnk-key">
      <span class="mon-gnk-swatch ${cls}" aria-hidden="true"></span>
      <div class="mon-gnk-key-body">
        <div class="mon-gnk-top"><span>${esc(label)}${tip(help)}</span><b>${esc(figure)}</b>${usd ? `<em>${esc(usd)}</em>` : ""}</div>
        <p>${esc(text)}</p>
      </div>
    </div>`;
  const mini = (label, help, figure, sub) => `
    <div class="mon-gnk-mini"><span>${esc(label)}${tip(help)}</span><b>${esc(figure)}</b><em>${sub ? esc(sub) : "&nbsp;"}</em></div>`;

  const wallet = key("now", t("In its wallet"), "Rewards land here as they unlock, and the node's network fees are paid from it.",
    monGnk(m.balance), monUsd(m.balance), t("Ready to use now."));
  const coming = stream.length && v.total > 0
    ? key("later", t("Still on its way"), TIPS.onItsWay, monGnk(v.total), monUsd(v.total),
        t("About {gnk} arrives each epoch ({usd}), and an epoch is about {hours} hours. The last of it arrives around {date}.", {
          // `next` holds only the next 60 slices; `epochs` counts them all.
          gnk: monGnk(stream[0] || 0), usd: monUsd(stream[0] || 0) || "—", hours: Math.round(d.epoch.hours), date: monDate(when(Math.max(stream.length, v.epochs) - 1)) }))
    : key("later", t("Still on its way"), TIPS.onItsWay, monGnk(0), "", t("Nothing is waiting to be released."));
  const elsewhere = m.paidElsewhere ? `<p class="small">${esc(t("Its rewards are paid to another address, {who}, which holds {gnk}.", { who: monShort(m.recipient), gnk: monGnk(m.recipientBalance) }))}</p>` : "";
  const fees = m.allowance
    ? mini(t("Left for fees"), "Since Gonka v0.2.16 the node pays a small fee for each Proof of Compute, from its wallet, up to this allowance. When it runs out it has to be renewed; sending more GNK does not raise it.",
        m.allowance.limited ? monGnk(m.allowance.left) : t("no limit"), m.allowance.expires ? t("until {date}", { date: monDate(m.allowance.expires) }) : "")
    : "";
  const unbonding = m.unbonding.reduce((a, u) => a + u.amount, 0);
  const collateral = mini(t("Collateral"), "GNK the host has locked in the node's name. The network counts more of a node's weight when it has collateral. It can be withdrawn later, and part of it is taken if the node does bad work or is down too long.",
    monGnk(m.collateral), unbonding ? t("{gnk} being withdrawn", { gnk: monGnk(unbonding) }) : t("locked in the node's name"));
  const noAllowance = !m.allowance && d.standing.known
    ? `<div class="warn-banner">${esc(t("No fee allowance was found for this wallet. Since Gonka v0.2.16 a node needs one to pay its fees, or it is left out of the epoch."))}</div>` : "";
  return `
    <div class="card mon-gnk">
      <h3>${esc(t("Its GNK"))}</h3>
      <div class="mon-gnk-total"><b>${esc(monGnk(total))}</b><span>${esc([monUsd(total), t("in its wallet or on its way")].filter(Boolean).join(" · "))}</span></div>
      <div class="mon-gnk-bar" role="img" aria-label="${esc(t("{a} in its wallet, {b} still on its way", { a: monGnk(m.balance), b: monGnk(v.total) }))}"><i style="width:${nowPct.toFixed(1)}%"></i></div>
      ${wallet}${coming}${elsewhere}
      <div class="mon-gnk-minis">${fees}${collateral}</div>
      ${noAllowance}
    </div>`;
}

function monHardwareCard(d) {
  const h = d.hardware;
  if (!h.nodes.length) return `<div class="card"><h3>${esc(t("Hardware"))}</h3><p class="small">${esc(t("The network has no hardware listed for this node."))}</p></div>`;
  const kinds = Object.entries(h.gpuKinds).map(([k, n]) => `${n}× ${k}`).join(", ");
  return `
    <div class="card">
      <h3>${esc(t("Hardware the network sees"))}</h3>
      <p class="small">${esc(h.stale
        ? t(h.nodes.length === 1 ? "1 machine, as it last reported · {gpus}" : "{n} machines, as they last reported · {gpus}", { n: h.nodes.length, gpus: kinds || "—" })
        : t(h.nodes.length === 1 ? "{working} of 1 machine working · {gpus}" : "{working} of {n} machines working · {gpus}", { working: h.working, n: h.nodes.length, gpus: kinds || "—" }))}</p>
      ${h.stale ? `<div class="info-banner">${esc(t(h.stale === "quiet"
        ? "The node is not in this epoch and its server does not answer. The network keeps what each machine last reported, so the states below are old: none of these machines is counted as working."
        : "The network lists this node as inactive, and it is not in this epoch. The states below are what each machine last reported, not what it is doing now."))}</div>` : ""}
      ${h.underReported ? `<div class="warn-banner">${esc(t("Its weight equals about {n} H100s, but it reports {g} GPUs: it runs far more than it reports. Hosts report their own hardware, and the network does not check it.", { n: monNum(h.h100 || 0), g: monNum(h.gpuCount) }))}</div>` : h.h100 ? `<p class="small">${esc(t("Its weight equals about {n} H100s.", { n: monNum(h.h100) }))}</p>` : ""}
      <div class="mon-table mon-hw-table">
        <div class="mon-row mon-row-head"><span>${esc(t("Machine"))}</span><span>${esc(t("State"))}</span><span>${esc(t("GPUs"))}</span><span>${esc(t("Model"))}</span><span class="r">${esc(t("Proved"))}${tip(TIPS.machineWeight)}</span><span class="r">${esc(t("Counts"))}${tip(TIPS.machineCounts)}</span></div>
        ${h.nodes.map((n) => {
          const ok = /INFERENCE|POC|POW/i.test(n.status);
          return `<div class="mon-row">
            <span class="mono">${esc(n.id)}</span>
            <span${h.stale ? ` title="${esc(t("What it last reported"))}"` : ""}><i class="mon-led ${h.stale ? "" : ok ? "ok" : "bad"}"></i>${esc(n.status || "—")}</span>
            <span>${esc(n.gpus.map((g) => `${g.count}× ${g.type}${g.memory ? " (" + g.memory + ")" : ""}`).join(", ") || "—")}</span>
            <span>${esc(n.models.map(monModel).join(", ") || "—")}</span>
            <span class="r">${n.pocWeight ? esc(monNum(n.pocWeight)) : "—"}</span>
            <span class="r" title="${n.rate != null ? esc(t("{rate}, {model}'s rate this epoch", { rate: monRate(n.rate), model: monModel(n.models[0]) })) : ""}">${n.counts != null ? esc(monNum(n.counts)) : "—"}</span>
          </div>`;
        }).join("")}
      </div>
    </div>`;
}

function monPocCard(d) {
  const p = d.poc, st = d.standing, mt = d.maintenance;
  const lines = [];
  if (st.confirmationRatio !== null && st.known) lines.push(`<div class="mon-kv">${esc(t("Confirmation checks passed this epoch"))} <b>${esc(monPct(st.confirmationRatio, 0))}</b></div>`);
  if (st.epochsCompleted) lines.push(`<div class="mon-kv">${esc(t("Epochs completed"))} <b>${esc(monNum(st.epochsCompleted))}</b>${st.joined ? ` <span class="small">${esc(t("joined {date}", { date: monDate(st.joined) }))}</span>` : ""}</div>`);
  if (mt.credit) lines.push(`<div class="mon-kv">${esc(t("Maintenance time saved up"))} <b>${esc(t("{n} blocks", { n: monNum(mt.credit) }))}</b></div>`);
  if (mt.active) lines.push(`<div class="info-banner">${esc(t("The node is in a maintenance window right now."))}</div>`);
  const deleg = p.delegations.length ? `
    <h4>${esc(t("Validation weight it has delegated"))}</h4>
    <div class="mon-table">${p.delegations.map((x) => `<div class="mon-row two"><span>${esc(monModel(x.model))}</span><span class="mono">${esc(monShort(x.to))}</span></div>`).join("")}</div>
    <p class="small">${esc(t("For each model, the host this node lets validate on its behalf."))}</p>` : "";
  const refuse = p.refusals.length ? `<div class="mon-kv">${esc(t("Models it has refused"))} <b>${esc(p.refusals.map((x) => monModel(x.model)).join(", "))}</b></div>` : "";
  const intent = p.intents.length ? `<div class="mon-kv">${esc(t("Models it has declared for"))} <b>${esc(p.intents.map((x) => monModel(x.model)).join(", "))}</b></div>` : "";
  if (!lines.length && !deleg && !refuse && !intent) return "";
  return `<div class="card"><h3>${esc(t("Proof of Compute"))}</h3>${lines.join("")}${refuse}${intent}${deleg}</div>`;
}

/* ---- other models: the choice Gonka asks of every host ------------------ */
/*
 * For each model a host does not run, Gonka asks it to delegate it or refuse
 * it, and takes a share of the reward for each model left without a choice
 * (see RENDER.choices in app.js, whose choiceCost/choiceKeeps/pickDelegate
 * this uses). On every node's page: what it chose, what it keeps, and how
 * many hosts chose it. On your own nodes, with a linked wallet: change it.
 * The choices of every host are read once (about thirty questions) and kept
 * three minutes.
 */
function monChoicesData() {
  const fresh = MON.choicesData && Date.now() - MON.choicesData.readAt < 3 * 60 * 1000;
  if (!fresh && !MON.choicesLoading) {
    MON.choicesLoading = true;
    api("modelChoices").then((x) => { x.readAt = Date.now(); MON.choicesData = x; MON.choicesError = null; monWatchDelegates(); })
      .catch((e) => { MON.choicesError = e.message; })
      .finally(() => { MON.choicesLoading = false; if (!MON.choicesEdit || MON.choicesEdit.stage === "pick") monRenderMain(); });
  }
  return MON.choicesData || null;
}

/*
 * Your nodes' chosen hosts, checked before every epoch. A delegation counts
 * only while the chosen host runs that model in the epoch. While the tool is
 * open, every host's choices are read again every 15 minutes, and each of your
 * own nodes' delegates is looked at: one that no longer runs the model ("gone":
 * it counts as no choice now), or whose address did not answer at the data
 * job's last check ("quiet": it may miss the next epoch). The node's card and
 * page say so, and a desktop notice says it once per epoch. Nothing changes
 * without you: the page's button opens the choices with another host picked,
 * and you send them with your passphrase.
 */
function monDelegateIssues(address) {
  const cd = MON.choicesData;
  const me = cd && cd.hosts.find((h) => h.address === address);
  if (!me) return [];
  const out = [];
  for (const [model, c] of Object.entries(me.choices || {})) {
    if (c.mode !== "delegate" || (me.models || []).includes(model) || !cd.counted.some((x) => x.id === model)) continue;
    const h = (cd.byModel[model] || []).find((x) => x.address === c.to);
    if (!h) out.push({ model, to: c.to, kind: "gone" });
    else if (h.answers === false) out.push({ model, to: c.to, kind: "quiet" });
  }
  return out;
}
function monDelegateText(i) {
  return i.kind === "gone"
    ? t("Your chosen host for {m}, {h}, no longer runs it in this epoch, so your choice counts as no choice. Choose another host.", { m: monModel(i.model), h: monShort(i.to) })
    : t("Your chosen host for {m}, {h}, did not answer at the network's last check. If it is not in the next epoch, your choice counts as no choice. You can choose another host now.", { m: monModel(i.model), h: monShort(i.to) });
}
function monWatchDelegates() {
  const own = MON.nodes.filter(monOwn);
  if (!own.length) return;
  const cd = MON.choicesData && Date.now() - MON.choicesData.readAt < 15 * 60 * 1000 ? MON.choicesData : monChoicesData();
  if (!cd) return;   // read now; this runs again when it comes in
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem("gnot.delegateNotices") || "{}"); } catch (_) { /* none kept */ }
  let changed = false;
  for (const n of own) for (const i of monDelegateIssues(n.address)) {
    const key = `${n.address}|${i.model}|${i.to}|${i.kind}|${cd.epoch}`;
    if (seen[key]) continue;
    seen[key] = Date.now(); changed = true;
    try {
      const note = new Notification(t("{name}: a chosen host needs a look", { name: monName(n) }), { body: monDelegateText(i) });
      note.onclick = () => { window.focus(); if (document.body.classList.contains("on-monitor")) monGo("node", n.address, "mine"); };
    } catch (_) { /* no desktop notices here: the card and the page still say it */ }
  }
  if (changed) {
    const cut = Date.now() - 30 * 24 * 3600 * 1000;
    for (const k of Object.keys(seen)) if (seen[k] < cut) delete seen[k];
    try { localStorage.setItem("gnot.delegateNotices", JSON.stringify(seen)); } catch (_) { /* said again next time */ }
    if (MON.view === "mine") monRenderMain();
  }
}

function monChoicesCard(d) {
  const cd = monChoicesData();
  const head = `<h3>${esc(t("Other models"))}${tip("For each model a host does not run, Gonka asks it to delegate it to a host that runs it, or to refuse it. A model left without a choice costs the most.")}</h3>`;
  if (!cd) return `<div class="card">${head}${MON.choicesError ? `<p class="small">${esc(MON.choicesError)}</p>` : `<p class="small">${loadingInline(t("Reading every host's choices from the network…"))}</p>`}</div>`;
  const me = cd.hosts.find((h) => h.address === d.address);
  const runs = me ? me.models : [...new Set(d.hardware.nodes.flatMap((n) => n.models || []))];
  const mine = d.poc.delegations.map((x) => ({ model: x.model, mode: "delegate", to: x.to })).concat(d.poc.refusals.map((x) => ({ model: x.model, mode: "refuse" })));
  const k = choiceKeeps(runs, mine, cd), rates = choiceRates(cd);
  const best = 1 - Math.min(1, cd.counted.filter((c) => !runs.includes(c.id)).length * rates.delegate);
  const rows = cd.counted.map((c) => {
    const ch = mine.find((x) => x.model === c.id);
    const cost = choiceCost(c.id, runs, ch, cd);
    const what = runs.includes(c.id) ? t("runs it")
      : !ch ? t("no choice")
      : ch.mode === "refuse" ? t("refused")
      : cost === rates.delegate ? t("delegated to {h}", { h: monShort(ch.to) })
      : t("delegated to {h}, which no longer runs it in this epoch: counts as no choice", { h: monShort(ch.to) });
    return `<div class="mon-row two"><span>${esc(monModel(c.id))}</span><span>${esc(what)}${cost ? ` · <b>${esc(t("{p} of the reward", { p: Math.round(cost * 100) + "%" }))}</b>` : ""}</span></div>`;
  }).join("");
  const chosenBy = cd.counted.map((c) => (cd.byModel[c.id] || []).find((h) => h.address === d.address))
    .map((h, i) => (h && h.delegatedBy ? t(h.delegatedBy === 1 ? "1 host for {m} ({share} of the network)" : "{n} hosts for {m} ({share} of the network)",
      { n: h.delegatedBy, m: monModel(cd.counted[i].id), share: Math.round(h.delegatedShare * 100) + "%" }) : null)).filter(Boolean);
  const bad = cd.counted.some((c) => !runs.includes(c.id) && choiceCost(c.id, runs, mine.find((x) => x.model === c.id), cd) >= rates.none);
  const node = MON.nodes.find((n) => n.address === d.address);
  const own = monOwn(node);
  const ed = MON.choicesEdit && MON.choicesEdit.address === d.address ? MON.choicesEdit : null;
  const issues = own ? monDelegateIssues(d.address) : [];
  return `<div class="card">${head}
    ${issues.map((i) => `<p class="mon-deleg-warn ${i.kind === "gone" ? "bad" : "warn"}">⚠ ${esc(monDelegateText(i))}</p>`).join("")}
    <p>${bad ? `<span class="pill warn">${esc(t("A MODEL HAS NO CHOICE"))}</span> ` : ""}<span class="small">${esc(cd.counted.every((c) => runs.includes(c.id))
      ? t("It runs every model that counts: nothing is taken.")
      : k.keeps < best - 0.0001
        ? t("With its choices this node keeps {k} of its reward. With a host chosen for every model it does not run, it would keep {b}.", { k: Math.round(k.keeps * 100) + "%", b: Math.round(best * 100) + "%" })
        : t("With its choices this node keeps {k} of its reward (with no choice at all: {w}).", { k: Math.round(k.keeps * 100) + "%", w: Math.round(k.without * 100) + "%" }))}</span></p>
    <div class="mon-table">${rows}</div>
    ${chosenBy.length ? `<p class="small">${esc(t("Other hosts have chosen this one: {list}.", { list: chosenBy.join(", ") }))}</p>` : ""}
    ${own ? (ed ? monChoicesEditor(d, ed, runs, cd) : `<div class="btn-row" style="margin-top:8px"><button class="${bad || issues.length ? "primary" : ""}" id="mon-choices-edit">${esc(issues.length ? t("Choose another host") : bad ? t("Choose now") : t("Change the choices"))}</button></div>`)
      : node && !own && bad ? `<p class="small">${esc(t("Link this node's wallet to choose here."))}</p>` : ""}
  </div>`;
}

function monChoicesEditor(d, ed, runs, cd) {
  const rates = choiceRates(cd);
  const models = cd.counted.filter((c) => !runs.includes(c.id));
  const rows = models.map((c) => {
    const p = ed.picks[c.id] || {};
    const hosts = (cd.byModel[c.id] || []).filter((h) => h.address !== d.address);
    return `<div class="choice-model">
      <h4>${esc(monModel(c.id))}</h4>
      <label class="choice-opt"><input type="radio" name="mc-${esc(c.id)}" value="delegate" ${p.mode === "delegate" ? "checked" : ""} ${hosts.length ? "" : "disabled"} ${ed.stage !== "pick" ? "disabled" : ""}>
        <span><b>${esc(t("Delegate"))}</b> (${esc(t("you keep {k}", { k: Math.round((1 - rates.delegate) * 100) + "%" }))}) ${esc(t("to"))}
        <select data-mc-to="${esc(c.id)}" ${p.mode === "delegate" && ed.stage === "pick" ? "" : "disabled"}>${hosts.map((h) => `<option value="${esc(h.address)}" ${p.to === h.address ? "selected" : ""}>${esc(monShort(h.address))} · ${esc(t("{own} of the network, chosen by {n}", { own: Math.round((cd.total ? h.weight / cd.total : 0) * 100) + "%", n: h.delegatedBy }))}</option>`).join("")}</select></span></label>
      ${p.mode === "delegate" && hosts.some((h) => h.address === p.to) && hostRecordLine(hosts.find((h) => h.address === p.to)) ? `<div class="small choice-record">${esc(hostRecordLine(hosts.find((h) => h.address === p.to)))}</div>` : ""}
      <label class="choice-opt"><input type="radio" name="mc-${esc(c.id)}" value="refuse" ${p.mode === "refuse" ? "checked" : ""} ${ed.stage !== "pick" ? "disabled" : ""}>
        <span><b>${esc(t("Refuse"))}</b> (${esc(t("you keep {k}", { k: Math.round((1 - rates.refuse) * 100) + "%" }))})</span></label>
    </div>`;
  }).join("");
  const picks = models.map((c) => ({ model: c.id, ...(ed.picks[c.id] || {}) }));
  const k = choiceKeeps(runs, picks, cd);
  let flow = "";
  if (ed.stage === "pick" || ed.stage === "checking") flow = `
    <div class="mon-ballot-flow">
      <label>${esc(t("Wallet passphrase:"))} <input type="password" id="mon-mc-pass" autocomplete="off" ${ed.stage === "checking" ? "disabled" : ""}></label>
      <button class="primary" id="mon-mc-check" ${ed.stage === "checking" ? "disabled" : ""}>${ed.stage === "checking" ? loadingInline(t("Checking…")) : esc(t("Continue"))}</button>
      <button id="mon-mc-cancel">${esc(t("Cancel"))}</button>
    </div>`;
  else if (ed.stage === "confirm" || ed.stage === "sending") flow = `
    <div class="mon-ballot-flow">
      <span>${ed.nothing ? esc(t("The network already holds these choices: nothing to send.")) : esc(t("The network accepts these choices. The fee is about {fee}.", { fee: monGnk(ed.fee) }))}</span>
      ${ed.nothing ? "" : `<button class="primary" id="mon-mc-send" ${ed.stage === "sending" ? "disabled" : ""}>${ed.stage === "sending" ? loadingInline(t("Sending…")) : esc(t("Send the choices"))}</button>`}
      <button id="mon-mc-cancel" ${ed.stage === "sending" ? "disabled" : ""}>${esc(ed.nothing ? t("Close") : t("Cancel"))}</button>
    </div>`;
  else if (ed.stage === "done") flow = `<div class="mon-ballot-flow ok">${esc(t("Sent. The network shows the new choices within a minute; this page reads them again by itself."))}</div>`;
  return `<div class="choices-edit">
    <p class="small"><b>${esc(t("With these choices: keeps {k}.", { k: Math.round(k.keeps * 100) + "%" }))}</b></p>
    ${rows}${flow}${ed.error ? `<p class="small mon-err">${esc(ed.error)}</p>` : ""}</div>`;
}

function monWireChoices(main) {
  const d = MON.data;
  if (!d) return;
  const cd = MON.choicesData;
  if ($("#mon-choices-edit") && cd) $("#mon-choices-edit").onclick = () => {
    const node = MON.nodes.find((n) => n.address === d.address);
    const me = cd.hosts.find((h) => h.address === d.address);
    const runs = me ? me.models : [...new Set(d.hardware.nodes.flatMap((n) => n.models || []))];
    const picks = {};
    for (const c of cd.counted) {
      if (runs.includes(c.id)) continue;
      const dl = d.poc.delegations.find((x) => x.model === c.id), rf = d.poc.refusals.find((x) => x.model === c.id);
      // A host that left, or whose address did not answer at the last check, is replaced by GNOT's pick (shown before anything is sent).
      const stillRuns = dl && (cd.byModel[c.id] || []).some((h) => h.address === dl.to && h.answers !== false);
      picks[c.id] = rf ? { mode: "refuse" } : stillRuns ? { mode: "delegate", to: dl.to } : { mode: "delegate", to: pickDelegate(c.id, cd, node && node.address) };
    }
    MON.choicesEdit = { address: d.address, stage: "pick", picks };
    monRenderMain();
  };
  const ed = MON.choicesEdit;
  if (!ed || ed.address !== d.address || !cd) return;
  main.querySelectorAll("input[name^='mc-']").forEach((el) => el.onchange = () => {
    const model = el.name.slice(3);
    ed.picks[model] = el.value === "refuse" ? { mode: "refuse" } : { mode: "delegate", to: (ed.picks[model] && ed.picks[model].to) || pickDelegate(model, cd, d.address) };
    monRenderMain();
  });
  main.querySelectorAll("select[data-mc-to]").forEach((el) => el.onchange = () => { ed.picks[el.dataset.mcTo] = { mode: "delegate", to: el.value }; monRenderMain(); });
  const node = MON.nodes.find((n) => n.address === d.address);
  const choices = Object.entries(ed.picks).map(([model, p]) => ({ model, ...p }));
  const ask = (dryRun) => api("setModelChoices", { keyName: node.wallet, passphrase: ed.pass, address: d.address, choices, dryRun });
  if ($("#mon-mc-cancel")) $("#mon-mc-cancel").onclick = () => { MON.choicesEdit = null; monRenderMain(); };
  const check = async () => {
    const pass = $("#mon-mc-pass").value;
    if (!pass) return;
    ed.pass = pass; ed.stage = "checking"; ed.error = null; monRenderMain();
    try { const r = await ask(true); ed.nothing = !!r.skipped; ed.fee = r.fee; ed.stage = "confirm"; }
    catch (e) { ed.stage = "pick"; ed.pass = null; ed.error = e.message; }
    if (MON.choicesEdit === ed) monRenderMain();
  };
  if ($("#mon-mc-check")) { $("#mon-mc-check").onclick = check; $("#mon-mc-pass").onkeydown = (e) => { if (e.key === "Enter") check(); }; }
  if ($("#mon-mc-send")) $("#mon-mc-send").onclick = async () => {
    ed.stage = "sending"; ed.error = null; monRenderMain();
    try { await ask(false); ed.stage = "done"; ed.pass = null; setTimeout(() => { if (MON.choicesEdit === ed) { MON.choicesEdit = null; MON.choicesData = null; monLoad(true); } }, 30000); }
    catch (e) { ed.stage = "confirm"; ed.error = e.message; }
    if (MON.choicesEdit === ed) monRenderMain();
  };
}

/* ---- proposals --------------------------------------------------------- */

function monDoes(p) {
  const words = {
    upgrade: p.upgradeTo ? t("Upgrades the network to {name}", { name: p.upgradeTo.name }) : t("Upgrades the network's software"),
    settings: t("Changes the network's settings"),
    spend: t("Spends from the community pool"),
    contract: t("Runs a contract, often a payment"),
    payout: t("Pays out coins that unlock over time"),
    "model-add": t("Adds a model"),
    "model-remove": t("Removes a model"),
    other: t("Other")
  };
  return p.does.map((k) => words[k] || k).join(" · ");
}

/* ---- votes and the shared money -------------------------------------------- */

/** USDT in its smallest unit, as "1.3M USDT" (short) or "1,295,000 USDT". */
function monUsdt(units, short = true) {
  const dec = (MON.gov && MON.gov.money && MON.gov.money.usdt && MON.gov.money.usdt.decimals) || 6;
  const v = Number(units) / 10 ** dec;
  return (short ? monShortNum(v) : monNum(v, v < 100 ? 2 : 0)) + " USDT";
}

/** What a proposal pays and from where, in plain lines; "would pay" until it has passed. */
function monPays(p) {
  const x = p.pays || {};
  const did = p.status === "PASSED";
  const lines = [];
  if (x.toSale) lines.push(t(did ? "Moves {amount} from the community pool into the community sale" : "Would move {amount} from the community pool into the community sale", { amount: monGnk(x.toSale) }));
  if (x.pool) lines.push(t(did ? "Pays {amount} from the community pool" : "Would pay {amount} from the community pool", { amount: monGnk(x.pool) }));
  if (x.poolUsdt) lines.push(t(did ? "Pays {amount} from the community pool" : "Would pay {amount} from the community pool", { amount: monUsdt(x.poolUsdt, false) }));
  if (x.gov) lines.push(t(did ? "Pays {amount} from the governance account, unlocking over time" : "Would pay {amount} from the governance account, unlocking over time", { amount: monGnk(x.gov) }));
  if (x.usdt) lines.push(t(did ? "Pays {amount} from the community sale" : "Would pay {amount} from the community sale", { amount: monUsdt(x.usdt, false) }));
  return lines;
}

/** Where the network's shared money is: four figures, and how it works. */
function monMoneyHtml() {
  const m = MON.gov && MON.gov.money;
  if (!m) return "";
  const sale = (m.sale || [])[0] || null;
  const paidGnk = (m.paid.fromPool || 0) + (m.paid.fromGov || 0);
  const into = (m.payouts || []).find((r) => r.toSale);
  return `
    <h2 class="mon-h2">${esc(t("The network's shared money"))}</h2>
    <div class="mon-tiles">
      ${monTile(t("Community pool"), monGnkShort(m.pool.ngonka), monUsd(m.pool.ngonka))}
      ${sale ? monTile(t("Community sale"), monGnkShort(sale.ngonka), t("left to sell · {usdt} in hand", { usdt: monUsdt(sale.usdt) })) : ""}
      ${monTile(t("Governance account"), monGnkShort(m.govAccount.ngonka), monUsd(m.govAccount.ngonka))}
      ${monTile(t("Paid out by proposals"), monUsdt((m.paid.usdt || 0) + (m.paid.usdtFromPool || 0)), t("and {gnk}", { gnk: monGnkShort(paidGnk) }))}
    </div>
    ${more("How does this money work?", `
      <p>${esc(t("Only a passed proposal can spend from the community pool, the governance account or the community sale."))}</p>
      ${into ? `<p>${esc(t("Proposal #{id} ({date}) moved {amount} from the community pool into the community sale, a contract that sells it for USDT. Grants and bounties are paid in that USDT.", { id: into.id, date: monDate(into.ended), amount: monGnk(into.toSale) }))}</p>` : ""}
      <p>${esc(t("The governance account pays compensation and restitution, in coins that unlock over time."))}</p>`)}`;
}

/**
 * What a proposal asks for, in plain figures on the right of its card: GNK
 * with its value at today's price, and USDT. "Paid" once it has passed.
 */
function monAskHtml(p) {
  const x = p.pays || {};
  const gnk = (x.pool || 0) + (x.gov || 0) + (x.toSale || 0);
  const usdt = (x.usdt || 0) + (x.poolUsdt || 0);
  if (!gnk && !usdt) return "";
  const dec = (MON.gov && MON.gov.money && MON.gov.money.usdt && MON.gov.money.usdt.decimals) || 6;
  const label = p.status === "PASSED" ? t("Paid") : p.status === "VOTING_PERIOD" ? t("Asks for") : t("Asked for");
  return `
    <div class="mon-ask${p.status === "PASSED" ? " paid" : ""}">
      <span class="mon-ask-label">${esc(label)}</span>
      ${gnk ? `<b>${esc(monGnk(gnk))}</b>${MON.price ? `<span title="${esc(t("at today's price"))}">≈ $${esc(monNum(gnk / MON_NGONKA * MON.price))}</span>` : ""}` : ""}
      ${usdt ? `<b>${esc(monNum(usdt / Math.pow(10, dec)))} USDT</b>` : ""}
    </div>`;
}

/**
 * The top of the Votes page: which of your nodes votes, and whether it is
 * ready, or what it takes to vote from here.
 */
function monYourVoteHtml(live) {
  const own = MON.nodes.filter(monOwn);
  const o = MON.overview;
  if (own.length) {
    const weight = (n) => { const h = o && o.hosts.find((x) => x.address === n.address); return h ? t("{share} of the network's weight", { share: monPct(h.share, 2) }) : ""; };
    const weights = own.map((n) => ({ n, w: weight(n) })).filter((x) => x.w);
    // A vote counts by the node's weight when the vote closes, two days after
    // it opens (one fast-track kind: half a day). A node out of the epoch has
    // none; one that is off is out after the next Proof of Compute. Either
    // way its wallet can still sign, but the vote would count for nothing.
    const card = (state, text) => `
      <div class="mon-yourvote">
        <span class="mon-yv-icon">${MON_ICONS.votes}</span>
        <div class="mon-yv-body">
          <b>${esc(t("You vote with {names}", { names: own.map(monName).join(", ") }))}</b>
          <span>${esc(text)}</span>
        </div>
        <span class="mon-yv-state off"><i></i>${esc(state)}</span>
      </div>`;
    if (o && !weights.length) return card(t("No weight now"), t("A vote counts by the node's weight in the current epoch, and it is not in epoch {n}, so its vote would count for nothing now. It can vote again once it takes part in an epoch.", { n: o.epoch.index }));
    if (weights.length && weights.every((x) => MON.answers[x.n.address] === false)) return card(t("Node off"), t("Your node is not answering. A vote counts by the node's weight when the vote closes, and a node that is off is out of the network after the next Proof of Compute, so its vote would most likely count for nothing."));
    return `
      <div class="mon-yourvote ready">
        <span class="mon-yv-icon">${MON_ICONS.votes}</span>
        <div class="mon-yv-body">
          <b>${esc(t("You vote with {names}", { names: own.map(monName).join(", ") }))}</b>
          <span>${esc(live ? t("Choose Yes, No, No with veto or Abstain on the proposal below. Your node's vote counts by its weight.")
            : t("Ready. When a proposal opens, it appears here with Yes, No, No with veto and Abstain."))}</span>
          ${weights.length ? `<span class="mon-yv-weight">${esc(weights.map((x) => (own.length > 1 ? monName(x.n) + ": " : "") + x.w).join(" · "))}</span>` : ""}
        </div>
        <span class="mon-yv-state"><i></i>${esc(live ? t("Vote open") : t("Ready"))}</span>
      </div>`;
  }
  const kept = MON.nodes.length > 0;
  return `
    <div class="mon-yourvote">
      <span class="mon-yv-icon">${MON_ICONS.votes}</span>
      <div class="mon-yv-body">
        <b>${esc(kept ? t("Link your node to vote from here") : t("Follow your node to vote with it"))}</b>
        <span>${esc(kept ? t("A host votes with its node, and the vote counts by the node's weight. Link its wallet once, and its votes are cast from here.")
          : t("A host votes with its node, and the vote counts by the node's weight. Follow yours, link its wallet, and its votes are cast from here."))}</span>
      </div>
      ${kept ? `<button class="primary" id="mon-vote-link">${esc(t("Link your wallet"))}</button>` : `<button class="primary" data-go="add">${esc(t("Follow your node"))}</button>`}
    </div>`;
}

function monVotesHtml() {
  const g = MON.gov;
  const head = `<div class="mon-title-row"><h1>${esc(t("Votes"))}</h1>
    <span class="mon-title-sub">${esc(t("What the network is deciding, and what each proposal asks for."))}</span></div>`;
  if (!g) return head + loadingHtml(t("Reading the proposals…"), "", { page: true });
  if (g.error) return head + `<div class="warn-banner">${esc(t("Couldn't read the proposals: {why}", { why: g.error }))}</div>`;
  const live = g.proposals.filter((p) => p.status === "VOTING_PERIOD");
  const past = g.proposals.filter((p) => p.status !== "VOTING_PERIOD");
  const voteWord = { YES: t("Yes"), NO: t("No"), ABSTAIN: t("Abstain"), NO_WITH_VETO: t("No, with veto") };
  const outcome = { PASSED: t("Passed"), REJECTED: t("Rejected"), FAILED: t("Failed"), DEPOSIT_PERIOD: t("Waiting for its deposit") };
  const links = (text) => { const m = String(text).match(/https?:\/\/[^\s)]+/g) || []; return [...new Set(m)].slice(0, 3); };

  // A proposal folds to what it is, what it asks for and how the vote went;
  // click anywhere on it to see the votes by weight, what it pays, and its text.
  const card = (p, isLive) => {
    const cast = p.tally.voted;
    const pc = (n) => (cast > 0 ? n / cast : 0);
    const seg = (n) => (pc(n) * 100).toFixed(2);
    const turnout = p.turnout === null ? null : Math.min(1, p.turnout);
    // Your own nodes vote right here; the others kept here only show their vote.
    const mine = (MON.votes[p.id] || []).filter((v) => !monOwn(MON.nodes.find((n) => n.address === v.address)));
    // What was voted from this computer on a proposal that has ended (kept here; the chain no longer has it).
    const cast_here = (MON.myVotes || []).filter((v) => Number(v.id) === Number(p.id)).map((v) => {
      const n = MON.nodes.find((x) => x.address === v.address);
      return { name: n ? monName(n) : monShort(v.address), option: v.option,
        when: new Date(v.at).toLocaleDateString(monLang(), { month: "short", day: "numeric", year: "numeric" }) };
    });
    const open = isLive || MON.open.has(p.id);
    const why = !isLive && p.status === "REJECTED" && p.yesShare > p.threshold && turnout !== null && turnout < p.quorum
      ? t("Most votes were yes, but too few voted for it to count.") : "";
    const pays = monPays(p);
    const weightRow = (cls, label, n) => `
      <div class="mon-w-row"><span><i class="${cls}"></i>${esc(label)}</span><b>${esc(monNum(n))}</b><span>${esc(cast > 0 ? monPct(pc(n)) : "—")}</span></div>`;
    return `
      <div class="card mon-prop${open ? " open" : ""}${isLive ? " live" : ""}" data-prop="${p.id}" ${isLive ? "" : `role="button" tabindex="0" aria-expanded="${open}"`}>
        <div class="mon-prop-top">
          <span class="mon-prop-id">#${p.id}</span>
          ${isLive ? `<span class="pill ok">${esc(t("VOTING NOW"))}</span>` : `<span class="pill ${p.status === "PASSED" ? "ok" : "err"}">${esc(outcome[p.status] || p.status)}</span>`}
          <span class="small">${isLive ? esc(t("ends {date}", { date: monDate(p.ends) })) : esc(monDate(p.ends))}</span>
        </div>
        <div class="mon-prop-main">
          <div class="mon-prop-what">
            <h3>${esc(p.title)}</h3>
            <div class="mon-prop-does">${esc(monDoes(p))}</div>
          </div>
          ${monAskHtml(p)}
          ${isLive ? "" : `<span class="mon-prop-chev" aria-hidden="true">›</span>`}
        </div>
        ${cast > 0 ? `
          <div class="mon-tally" title="${esc(t("Yes {y} · No {n} · Veto {v} · Abstain {a}", { y: monPct(pc(p.tally.yes)), n: monPct(pc(p.tally.no)), v: monPct(pc(p.tally.veto)), a: monPct(pc(p.tally.abstain)) }))}">
            <i class="yes" style="width:${seg(p.tally.yes)}%"></i><i class="no" style="width:${seg(p.tally.no)}%"></i><i class="veto" style="width:${seg(p.tally.veto)}%"></i><i class="abs" style="width:${seg(p.tally.abstain)}%"></i>
          </div>` : `<p class="small">${esc(t("Nobody has voted yet."))}</p>`}
        <div class="mon-prop-more">
          ${cast > 0 ? `
            <div class="mon-w-table">
              <div class="mon-w-row mon-w-head"><span>${esc(t("Vote"))}</span><b>${esc(t("Weight"))}${tip(TIPS.voteWeight)}</b><span>${esc(t("Share of the votes"))}${tip(TIPS.voteShare)}</span></div>
              ${weightRow("yes", t("Yes"), p.tally.yes)}
              ${weightRow("no", t("No"), p.tally.no)}
              ${weightRow("veto", t("No, with veto"), p.tally.veto)}
              ${weightRow("abs", t("Abstain"), p.tally.abstain)}
              <div class="mon-w-row mon-w-total"><span>${esc(t("Total"))}</span><b>${esc(monNum(cast))}</b><span></span></div>
            </div>` : ""}
          ${isLive && turnout !== null ? `
            <div class="mon-turnout"><div class="mon-turnout-bar"><i style="width:${(turnout * 100).toFixed(1)}%"></i><b style="left:${(p.quorum * 100).toFixed(1)}%"></b></div>
            <span class="small">${esc(t("{voted} of the network's weight has voted. It needs {needs} to count.", { voted: monTurnout(turnout), needs: monPct(p.quorum, 0) }))}</span>
            ${p.voters ? `<span class="small mon-voters">${esc(t(p.voters === 1 ? "1 wallet has voted. A vote counts by the weight behind it, so a wallet with no weight adds nothing." : "{n} wallets have voted. A vote counts by the weight behind it, so a wallet with no weight adds nothing.", { n: monNum(p.voters) }))}</span>` : ""}</div>` : ""}
          ${isLive ? monBallotHtml(p) : ""}
          ${why ? `<p class="small">${esc(why)}</p>` : ""}
          ${pays.length ? `<div class="mon-prop-pays">${pays.map((l) => `<div>${esc(l)}</div>`).join("")}${p.pays.recipients ? `<div class="small">${esc(t("recipients: {n}", { n: p.pays.recipients }))}</div>` : ""}</div>` : ""}
          ${p.upgradeTo && p.upgradeTo.height ? `<p class="small">${esc(t("At block {h}.", { h: monNum(p.upgradeTo.height) }))}</p>` : ""}
          ${p.summary ? `<div class="mon-prop-text"><p>${esc(p.summary)}</p>
            ${links(p.summary).map((u) => `<a href="#" data-open="${esc(u)}">${esc(u.length > 70 ? u.slice(0, 70) + "…" : u)}</a>`).join("<br>")}</div>` : ""}
          ${isLive && mine.length ? `<div class="mon-myvote">${esc(t("Other nodes you follow:"))} ${mine.map((v) => `${esc(v.name)}: <b>${v.vote ? esc(voteWord[v.vote] || v.vote) : esc(t("has not voted"))}</b>`).join(" · ")}</div>` : ""}
          ${!isLive && cast_here.length ? `<div class="mon-myvote">${cast_here.map((v) => esc(t("{name} voted {option} from this computer, {when}.", { name: v.name, option: voteWord[v.option] || v.option, when: v.when }))).join(" ")}</div>` : ""}
        </div>
      </div>`;
  };

  // Which past proposals: all, passed, rejected; and the search.
  const kinds = [["all", t("All"), past],
    ["passed", t("Passed"), past.filter((p) => p.status === "PASSED")], ["rejected", t("Rejected"), past.filter((p) => p.status !== "PASSED")]];
  const kind = kinds.find((k) => k[0] === MON.propKind) || kinds[0];
  const raw = MON.propFilter.trim().toLowerCase();
  const q = raw.replace(/^#/, "");
  // "#12" or "12" finds proposal 12; anything else, the words in its title and text.
  const byId = /^#?\d+$/.test(raw) ? past.filter((p) => String(p.id) === q) : [];
  const shown = !q ? kind[2] : byId.length || raw.startsWith("#") ? byId : kind[2].filter((p) => `${p.title} ${p.summary || ""}`.toLowerCase().includes(q));

  return head + `
    ${monYourVoteHtml(live.length > 0)}
    ${live.length ? `<h2 class="mon-h2">${esc(t("Voting now"))}</h2>${live.map((p) => card(p, true)).join("")}`
      : `<div class="mon-none-open">${esc(t("Nothing is being voted on right now."))}</div>`}
    ${more("How does voting work?", `<p>${esc(t("A host votes with its node; a proposal passes when at least {quorum} of the network's weight votes and more than {threshold} of those votes are yes.", { quorum: monPct(g.rules.quorum, 0), threshold: monPct(g.rules.threshold, 0) }))}</p>`)}
    <h2 class="mon-h2">${esc(t("Every proposal ({n})", { n: monNum(g.proposals.length) }))}</h2>
    <div class="mon-prop-tools">
      <div class="mon-chips" role="tablist">${kinds.map(([id, label, list]) => `<button class="mon-chip${kind[0] === id ? " on" : ""}" data-kind="${id}" role="tab" aria-selected="${kind[0] === id}">${esc(label)} <span>${monNum(list.length)}</span></button>`).join("")}</div>
      <input type="text" id="mon-prop-filter" class="mon-search" placeholder="${esc(t("Find a proposal by its number or words in it"))}" value="${esc(MON.propFilter)}" spellcheck="false">
    </div>
    ${shown.length ? shown.map((p) => card(p, false)).join("") : `<p class="small">${esc(t("No proposal matches."))}</p>`}
    ${monMoneyHtml()}`;
}

/* Voting with your own node: choose, unlock the wallet, let the network check
   the vote without sending it, then send. The passphrase lives in memory only
   while the vote is being cast. */
const MON_OPTIONS = ["YES", "NO", "NO_WITH_VETO", "ABSTAIN"];
const monVoteWord = (o) => ({ YES: t("Yes"), NO: t("No"), ABSTAIN: t("Abstain"), NO_WITH_VETO: t("No, with veto") })[o] || o;

function monBallotHtml(p) {
  return MON.nodes.filter(monOwn).map((n) => {
    const now = ((MON.votes[p.id] || []).find((v) => v.address === n.address) || {}).vote || null;
    const b = MON.ballot && MON.ballot.id === p.id && MON.ballot.address === n.address ? MON.ballot : null;
    const busy = b && b.stage !== "done";
    const outOfEpoch = MON.overview && !MON.overview.hosts.some((h) => h.address === n.address);
    let flow = "";
    if (b && (b.stage === "pass" || b.stage === "checking")) flow = `
      <div class="mon-ballot-flow">
        <label>${esc(t("Vote {option} with {name}. Wallet passphrase:", { option: monVoteWord(b.option), name: monName(n) }))}
          <input type="password" id="mon-b-pass" autocomplete="off" ${b.stage === "checking" ? "disabled" : ""}></label>
        <button class="primary" id="mon-b-check" ${b.stage === "checking" ? "disabled" : ""}>${b.stage === "checking" ? loadingInline(t("Checking…")) : esc(t("Continue"))}</button>
        <button id="mon-b-cancel">${esc(t("Cancel"))}</button>
      </div>`;
    else if (b && (b.stage === "confirm" || b.stage === "sending")) flow = `
      <div class="mon-ballot-flow">
        <span>${esc(t("The network accepts this vote. The fee is about {fee}.", { fee: monGnk(b.fee) }))}</span>
        <button class="primary" id="mon-b-send" ${b.stage === "sending" ? "disabled" : ""}>${b.stage === "sending" ? loadingInline(t("Sending…")) : esc(t("Send the vote: {option}", { option: monVoteWord(b.option) }))}</button>
        <button id="mon-b-cancel" ${b.stage === "sending" ? "disabled" : ""}>${esc(t("Cancel"))}</button>
      </div>
      <p class="small">${esc(t("Like every vote, it is public on the chain, and it carries the note \"Voted with GNOT\" with the app's version number."))}</p>`;
    else if (b && b.stage === "done") flow = `<div class="mon-ballot-flow ok">${esc(t("Voted {option}. You can change the vote until it ends; the last one counts.", { option: monVoteWord(b.option) }))}</div>`;
    if (b && b.error) flow += `<p class="small mon-err">${esc(b.error)}</p>`;
    return `
      <div class="mon-ballot" data-ballot="${esc(n.address)}">
        <div class="mon-ballot-head"><b>${esc(t("Vote with {name}", { name: monName(n) }))}</b>
          <span class="small">${now ? esc(t("Its vote now: {vote}", { vote: monVoteWord(now) })) : esc(t("It has not voted."))}</span></div>
        <div class="mon-ballot-opts">${MON_OPTIONS.map((o) => `<button data-option="${o}" class="${b && b.option === o ? "on" : now === o ? "cast" : ""}" ${busy ? "disabled" : ""}>${esc(monVoteWord(o))}</button>`).join("")}</div>
        ${outOfEpoch ? `<p class="small mon-noweight"><b>${esc(t("This node has no weight right now: it is not in the current epoch."))}</b> ${esc(t("You can still vote. The vote is recorded, and it counts only if the node is in the epoch when the vote ends."))}</p>` : ""}
        ${flow}
      </div>`;
  }).join("");
}

function monWireBallots(main) {
  main.querySelectorAll("[data-ballot]").forEach((box) => {
    const id = Number(box.closest("[data-prop]").dataset.prop);
    box.querySelectorAll("[data-option]").forEach((btn) => {
      btn.onclick = () => {
        MON.ballot = { id, address: box.dataset.ballot, option: btn.dataset.option, stage: "pass" };
        monRenderMain();
        const p = $("#mon-b-pass");
        if (p) p.focus();
      };
    });
  });
  const b = MON.ballot;
  const node = b && MON.nodes.find((n) => n.address === b.address);
  if (!b || !node) return;
  const ask = (dryRun) => api("mineVote", { keyName: node.wallet, passphrase: b.pass, address: b.address, proposalId: b.id, option: b.option, dryRun });
  if ($("#mon-b-cancel")) $("#mon-b-cancel").onclick = () => { MON.ballot = null; monRenderMain(); };
  const check = async () => {
    const pass = $("#mon-b-pass").value;
    if (!pass) return;
    b.pass = pass; b.stage = "checking"; b.error = null; monRenderMain();
    try { b.fee = (await ask(true)).fee; b.stage = "confirm"; }
    catch (e) { b.stage = "pass"; b.pass = null; b.error = e.message; }
    if (MON.ballot === b) monRenderMain();
  };
  if ($("#mon-b-check")) { $("#mon-b-check").onclick = check; $("#mon-b-pass").onkeydown = (e) => { if (e.key === "Enter") check(); }; }
  if ($("#mon-b-send")) $("#mon-b-send").onclick = async () => {
    b.stage = "sending"; b.error = null; monRenderMain();
    try {
      b.txhash = (await ask(false)).txhash;
      b.stage = "done"; b.pass = null;
      const list = MON.votes[b.id] || (MON.votes[b.id] = []);
      const had = list.find((v) => v.address === b.address);
      if (had) had.vote = b.option; else list.push({ address: b.address, name: monName(node), vote: b.option });
      try { MON.myVotes = await api("monitorRememberVote", { id: b.id, address: b.address, option: b.option, txhash: b.txhash }); } catch (_) { /* the chain has it while the vote is open */ }
      // Then read the tally again, once the message has been seen.
      setTimeout(() => { if (MON.ballot === b) { MON.ballot = null; monLoadProposals(); } }, 20000);
    } catch (e) { b.stage = "confirm"; b.error = e.message; }
    if (MON.ballot === b) monRenderMain();
  };
}

/** A click anywhere on a past proposal folds it open or shut; links inside still work. */
function monWireVotes(main) {
  main.querySelectorAll(".mon-prop[data-prop]:not(.live)").forEach((el) => {
    const toggle = () => {
      const id = Number(el.dataset.prop);
      if (MON.open.has(id)) MON.open.delete(id); else MON.open.add(id);
      el.classList.toggle("open", MON.open.has(id));
      el.setAttribute("aria-expanded", MON.open.has(id) ? "true" : "false");
    };
    el.onclick = (e) => { if (e.target.closest("a, button, input, select")) return; if (window.getSelection && String(window.getSelection()).length) return; toggle(); };
    el.onkeydown = (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === el) { e.preventDefault(); toggle(); } };
  });
  main.querySelectorAll("[data-kind]").forEach((b) => { b.onclick = () => { MON.propKind = b.dataset.kind; monRenderMain(); }; });
  // One node to link: straight to its form. Several: the list, to pick which.
  const vl = $("#mon-vote-link");
  if (vl) vl.onclick = () => {
    const left = MON.nodes.filter((n) => !monOwn(n));
    if (left.length !== 1) { monGo("mine"); return; }
    monGo("node", left[0].address, "mine");
    MON.panel = "link";
    MON.link = { address: left[0].address, open: true };
    monRenderMain();
    monFocusLink();
  };
  const f = $("#mon-prop-filter");
  if (f) f.oninput = () => { MON.propFilter = f.value; const pos = f.selectionStart; monRenderMain(); const g = $("#mon-prop-filter"); if (g) { g.focus(); g.setSelectionRange(pos, pos); } };
}
