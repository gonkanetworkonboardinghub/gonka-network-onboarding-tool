/**
 * page.js — the Checkup as a page: one file that opens in any browser and looks like the Checkup in the GNOT app.
 *
 *   const html = require("./page").build({ version, madeAt, epoch, notices, nodes, network });
 *
 * Nothing is drawn again here. The markup is made by the app's own screen code (renderer/checkup.js, loaded the way
 * words.js loads it, with real HTML escaping this time), and the styles are the app's own rules (page-style.js, made
 * from the app's sheets by scripts/make-page-style.js). So the page says and shows what the app does, and goes on
 * doing so when the app changes.
 *
 * What a page cannot do, it does not pretend to do. In the app a click opens an epoch's own breakdown or a host's
 * page; a page that was written to disk has no such click. Every such control is taken out, and where a command
 * does the same, a plain line says which. What does work on a page stays: the Checkup opens and closes, the steps fold, and pointing at a bar or an
 * epoch's column reads it out.
 *
 * The page loads nothing: no script, font, picture or sheet from anywhere, and its own rule (a Content-Security-
 * Policy line in its head) makes the browser refuse if anything ever tried.
 *
 *   input.version   the program's version
 *   input.madeAt    when the page was made (a Date, a number or an ISO time); shown in this computer's own time
 *   input.epoch     the epoch that is running
 *   input.notices   [{ level: "bad" | "warn" | "note", title, text, todo }]: reminders, already in words, for the top
 *   input.nodes     [{ address, name, d, start }]
 *                     d      what the app's screen gets for a node: monitor.overview(seeds, address, { epochs: 30, start })
 *                     start  the day it started changing things: my-node/state.json → start[address] (the same one given to overview)
 *   input.network   what the app's network page gets: monitor.checkupNetwork(seeds); null leaves that part out
 *   input.networkOpen   true shows the network's part open; left out, it is open only when the page has no node
 *
 * A node's card is shown open, as the app shows it once "Open" was pressed.
 */
const fs = require("fs");
const path = require("path");
const Words = require("./words");
const Style = require("./page-style");

const HERE = __dirname;
const BUILT = fs.existsSync(path.join(HERE, "src", "knowledge.js"));            // the folder as people get it
const ROOT = BUILT ? HERE : path.join(HERE, "..", "..");                         // or the repository, while working on it
const RUN = "node program/gnot.js";

const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const unesc = (s) => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const short = (a) => (a && a.length > 20 ? a.slice(0, 10) + "…" + a.slice(-6) : a || "");

/*
 * The few sentences of the app that tell the reader to do something only the app can do (click a host, wait for the
 * screen to fill in). The page says what works there instead. The key is the app's sentence, word for word:
 * scripts/check-page.js fails when the app no longer has one of them, so a rewording can never go stale unseen.
 */
const PAGE_WORDS = {
  // the folder stands without the app: what the app says about itself, the page says about the folder
  "Since you got GNOT": "Since you got this folder",
  "From the day GNOT first had this node, each finished epoch is set beside the same epoch as the node stood that day.":
    "From the day this folder first followed this node, each finished epoch is set beside the same epoch as the node stood that day.",
  "GNK it was paid in the finished epochs since the day GNOT first had this node.":
    "GNK it was paid in the finished epochs since the day this folder first followed this node.",
  "The epochs up to the day GNOT first had this node.":
    "The epochs up to the day this folder first followed this node.",
  "GNOT has kept how this node stood on {day}. Once epoch {n} has been paid and is in the records (a day or two after it ends), this shows how it has gone since, next to how it stood that day.":
    "This folder has kept how this node stood on {day}. Once epoch {n} has been paid and is in the records (a day or two after it ends), this shows how it has gone since, next to how it stood that day.",
  "Since GNOT first had this node": "Since this folder first followed this node",
  "Made with GNOT": "Made with the Gonka Host Skill, by GNOT",
  "These epochs on one page, to save as a PDF and hand on.":
    `These epochs on one page, to save as a PDF and hand on: tell your AI, or run ${RUN} report`,
  // the reminders: the app has buttons for them, the folder has two commands
  "Turn on reminders: GNOT warns while the epoch can still be saved.":
    `Turn on reminders, to hear of it while the epoch can still be saved: ${RUN} schedule on`,
  "GNOT tells you when:": "This folder tells you when:",
  "GNOT looks at the node every 15 minutes while it runs, and tells you when something needs a look.":
    "This folder can look at the node every 15 minutes, and tell you when something needs a look.",
  "Changes GNOT noticed by itself, each with the epoch it was first seen in: machines, GPUs, models, model fees, and the work its machines prove.":
    "Changes this folder noticed by itself, each with the epoch it was first seen in: machines, GPUs, models, model fees, and the work its machines prove.",
  "It tries again when this page is refreshed.":
    `To try again, make this page again in a few minutes: ${RUN} checkup`,
  "It reads the last 30 finished epochs from the network, on this computer: about a minute the first time, then only the new epochs. This page fills in by itself.":
    `It reads the last 30 finished epochs from the network, on this computer: about a minute the first time, then only the new epochs. Make this page again in a minute: ${RUN} checkup`,
  "The rest fills in by itself, in about a minute.":
    `For the rest, make this page again in a minute: ${RUN} checkup`,
  "The rest is read again in a few minutes.":
    `For the rest, make this page again in a few minutes: ${RUN} checkup`,
  // a page does not move: the mark on the epoch's line is the moment the page was made
  "Now": "When this page was made",
  // an epoch's own breakdown opens with a click, which a page does not have: the page says what does work on it
  "click an epoch to open it": "point at an epoch to read it",
  "Click a column to open that epoch.": "",
  // the network's list: the way to one's own node. The app has a button for it; the folder has its command.
  // (the rest of the network's card needs no words of its own here: it names no host and offers nobody else's Checkup)
  "Connect my node": "",
  "Go to My nodes": "",
  "Connect it to see {what}.": `For your own node, tell your AI, or run ${RUN} checkup. It shows {what}.`,
  "Open it under My nodes and press \"This is my node\". Then you see {what}.": `For your own node, tell your AI, or run ${RUN} checkup. It shows {what}.`,
  "You follow it by its address, then show that it is yours: its wallet on this computer, or one signed sentence. GNOT asks for no recovery words and no passphrase for this.": "",
};

/*
 * Sentences the app says on the same screen as the Checkup, in files the folder does not carry (renderer/monitor.js,
 * renderer/app.js, renderer/index.html). They are written out here word for word, and scripts/check-page.js fails
 * when the app's own differ, so the page still says what the app says.
 */
const APP_WORDS = {
  network: "The Gonka network",                                    // the title of the app's network page
  colors: "Colors",                                                // the app's choice of colours, and its three names
  grey: "Dark — grey", blue: "Dark — blue", light: "Light",
  // a node in its first epoch (the app's "Rewards, epoch by epoch" card says it)
  firstEpoch: "No rewards yet. Its first epoch, {n}, ends at the next Proof of Compute, {when}. Its reward is settled then and released a slice at a time."
};

/* ---- the app's screen code, set up for a page ------------------------------ */

/**
 * The app's Checkup code with what the app's screen would have around it: the start of the
 * before-and-after (the app keeps it in the browser's store, the folder in my-node), the names of the followed
 * nodes, and the Checkup shown open.
 */
function screen(nodes, networkOpen) {
  const box = Words.load(ROOT);
  box.esc = esc;                                                    // a page needs real escaping (words.js makes plain text)
  box.t = (key, vars) => Words.fill(Object.prototype.hasOwnProperty.call(PAGE_WORDS, key) ? PAGE_WORDS[key] : key, vars);
  box.MON = { nodes: nodes.map((n) => ({ address: n.address, name: n.name })), view: "node" };
  const starts = {};
  for (const n of nodes) if (n.start) starts[n.address] = n.start;
  box.localStorage.setItem("gnot.checkupStart", JSON.stringify(starts));
  box.localStorage.setItem("gnot.checkup.open.node", "1");
  box.localStorage.setItem("gnot.checkup.open.network", networkOpen ? "1" : "0");
  return box;
}

/* ---- what a page cannot do: taken out, and said in a plain line ------------- */

/** Where the element that opens at `at` ends: the place just after its closing tag. */
function endOf(html, at, tag) {
  const re = new RegExp("<(/?)" + tag + "\\b", "g");
  re.lastIndex = at;
  let depth = 0, m;
  while ((m = re.exec(html))) { depth += m[1] ? -1 : 1; if (depth === 0) return html.indexOf(">", m.index) + 1; }
  return -1;
}
const code = (s) => `<code>${esc(s)}</code>`;

/**
 * A node that has not finished an epoch yet has nothing in the records: its card is all noughts and an empty chart.
 * The app says why on the same screen, under its rewards; a page that only carries the Checkup says it at the top of
 * the card, in the app's words and on the app's own terms (in the epoch, no epoch taken part in, the records read).
 */
function firstEpochNote(d, madeAt, box) {
  const st = (d && d.standing) || {}, tot = d && d.totals, ep = d && d.epoch;
  if (!st.inEpoch || !tot || tot.epochs || tot.unknown === tot.of || !ep || !ep.index || !(ep.secondsToNextPoc >= 0)) return "";
  const when = box.monWhenFull(new Date(new Date(madeAt).getTime() + ep.secondsToNextPoc * 1000).toISOString());
  // the app's sentence, its first few words as the note's heading (the app's notes are built that way)
  const said = Words.fill(APP_WORDS.firstEpoch, { n: ep.index, when }), cut = said.indexOf(". ");
  return `<div class="chk-prep"><div><b>${esc(said.slice(0, cut))}</b><p class="small">${esc(said.slice(cut + 2))}</p></div></div>`;
}

/** A node's card as the app made it, for a page. */
function nodeCard(html, node, n, note, box) {
  // several cards on one page: each has its own name for what its button opens
  html = html.split('id="chk-card"').join(`id="chk-card-${n}"`).split('"chk-card-body"').join(`"chk-card-${n}-body"`);
  // a note for the top of the card goes where the app puts its own (under the line that says which epochs)
  if (note) html = html.replace(/<p class="chk-when">[\s\S]*?<\/p>/, (when) => when + note);
  // an epoch's own breakdown opens with a click in the app. A page has no such click, so nothing on it is dressed as one.
  html = html.replace(/ data-chk-epoch="\d+" role="button" aria-label="[^"]*"/g, "").replace(/ data-chk-epoch="\d+"/g, "")
    .replace(/class="chk-col opens/g, 'class="chk-col').replace(/<div id="chk-epoch"><\/div>/g, "");
  // the reminders: what the folder tells without being asked, and the two commands that switch it on
  if (box && !/data-chk-sec="Reminders"/.test(html)) {
    const remind = box.chkFoldSecHtml("Reminders", "", `<p class="small">${esc(box.t("GNOT tells you when:"))}</p>
      <ul class="chk-remind">${box.CHK_REMIND.map((x) => `<li>${esc(box.t(x))}</li>`).join("")}</ul>
      <p class="small">${esc("On this computer:")} ${code(RUN + " schedule on")} ${esc("looks every 15 minutes and shows a notice on the desktop.")}<br>${esc("On your phone:")} ${code(RUN + " phone")} ${esc("sends the same through your own Telegram bot, or a Discord or Slack channel of yours.")}</p>`);
    const since = html.indexOf('<details class="chk-sec" data-chk-sec="Since you got GNOT"'), end = html.lastIndexOf('<div class="chk-end">');
    const at = since !== -1 ? since : end;
    if (at !== -1) html = html.slice(0, at) + remind + html.slice(at);
  }
  // "count again from today": the folder has no command for it
  html = html.replace(/<span\b[^>]*\bclass="chk-ba-links"[^>]*>[\s\S]*?<\/span>/g, "");
  return html;
}

/** The network's card for a page. Its hosts have no names; the person's own node, which is on this page, is a link to its card. */
function networkCard(html, nodes) {
  return html.replace(/<a\b[^>]*\bdata-go-node="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, (tag, addr, label) => {
    const address = unesc(addr), at = nodes.findIndex((n) => n.address === address);
    return at !== -1 ? `<a href="#pg-node-${at + 1}">${label}</a>` : `<span class="pg-host" title="${esc(address)}">${label}</span>`;
  });
}

/**
 * Nothing on a page may look like a control and do nothing. Whatever the passes above did not know (a button the app
 * gains one day) is made plain here: only the buttons the page's own script answers stay buttons, and only links to
 * a place on this page stay links.
 */
function noDeadControls(html) {
  html = html.replace(/<button\b([^>]*)>([\s\S]*?)<\/button>/g, (tag, attrs, inner) => {
    if (/\bdata-chk-toggle\b/.test(attrs)) return tag;
    const cls = (attrs.match(/\bclass="([^"]*)"/) || [])[1];
    return `<span${cls ? ` class="${cls}"` : ""}>${inner}</span>`;
  });
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/g, (tag, attrs, inner) => (/\bhref="#pg-[\w-]+"/.test(attrs) ? tag : `<span>${inner}</span>`));
}

/** What the pointer reads out on a bar or a column, also as a plain title: there when the page's script is not. */
function plainTitles(html) {
  return html.replace(/(\sdata-chk-tip="([^"]*)")/g, (all, attr, value) => {
    let rows = [];
    try { rows = JSON.parse(unesc(value)); } catch (_) { return all; }
    return `${attr} title="${esc(rows.filter(Boolean).join("\n")).replace(/\n/g, "&#10;")}"`;
  });
}

/* ---- the page -------------------------------------------------------------- */

/* The page's own few rules: only what a page needs and the app's window does not. Nothing of the Checkup is styled here. */
const OWN = `
/* the page scrolls as a whole (in the app, a part of the window scrolls) */
html, body { height: auto; min-height: 100%; }
body { overflow: auto; }
.mon-title-row select { width: auto; margin-left: auto; }
.pg-node { margin-top: 30px; }
.chk-prep + .chk-tiles { margin-top: 12px; }
.mon-attention li strong { display: block; font-weight: 600; }
/* a mark on a page is a picture, not a button; a host that is not on this page is a name, not a link; an address is not copied with a click */
.pg-host, .mon-head-addr { cursor: default; }
/* a command with an address in it is long: it may break rather than run out of the card */
.pg-foot code { overflow-wrap: anywhere; }
.pg-foot { margin: 26px 2px 0; line-height: 1.6; }
/* a window as narrow as a telephone: less air at the sides, and long figures may break */
@media (max-width: 640px) {
  .mon-page { padding: 18px 12px 40px; }
  .chk-top { padding: 14px 14px; }
  .chk-body { padding: 0 14px 16px; }
  .chk-amt { white-space: normal; }
  /* a thin part of the bar has no room for its figure: the key under the bar gives it */
  .chk-bar.tall i.narrow b { display: none; }
  /* the two ends of a chart's scale keep apart when their words take two lines */
  .chk-axis { gap: 14px; }
  .chk-axis span + span { text-align: right; }
}
@media print { .chk-toggle, .chk-end, #pg-theme { display: none; } body::before { display: none; } }
`;

/* The page's own script: the same few answers to the hand the app gives (renderer/checkup.js chkWire), and nothing that reaches out. */
const SCRIPT = `
(function () {
  var doc = document, root = doc.documentElement;
  // the colours, as in the app: grey, blue or light, remembered on this computer
  var pick = doc.getElementById("pg-theme");
  function theme(v) { if (!/^(grey|blue|light)$/.test(v)) v = "grey"; root.setAttribute("data-theme", v); if (pick) pick.value = v; return v; }
  var kept = "grey";
  try { kept = localStorage.getItem("gonka-theme") || "grey"; } catch (_) {}
  kept = theme(kept);
  if (pick) pick.onchange = function () { kept = theme(pick.value); try { localStorage.setItem("gonka-theme", kept); } catch (_) {} };
  window.onbeforeprint = function () { root.setAttribute("data-theme", "light"); };
  window.onafterprint = function () { theme(kept); };
  // the Checkup opens and closes
  doc.querySelectorAll("[data-chk-toggle]").forEach(function (b) {
    b.onclick = function () {
      var card = b.closest("[data-chk-fold]");
      if (!card) return;
      var open = !card.classList.contains("open");
      card.classList.toggle("open", open);
      var body = card.querySelector(".chk-body"), top = card.querySelector(".chk-top");
      if (body) body.hidden = !open;
      if (top) top.setAttribute("aria-expanded", open ? "true" : "false");
      if (!open && b.hasAttribute("data-chk-end")) { card.scrollIntoView({ block: "start" }); if (top) top.focus({ preventScroll: true }); }
    };
  });
  // a link to a node's card opens that card
  doc.querySelectorAll('a[href^="#pg-node-"]').forEach(function (a) {
    a.addEventListener("click", function () {
      var card = doc.querySelector(a.getAttribute("href") + " [data-chk-fold]:not(.open) [data-chk-toggle]");
      if (card) card.click();
    });
  });
  // the readout on a bar's part or an epoch's column: with the pointer, with the keyboard, or with a tap
  var tip = doc.getElementById("mon-tip");
  function show(el, x, y, given) {
    var rows = given || [];
    if (!given) try { rows = JSON.parse(el.getAttribute("data-chk-tip")); } catch (_) { return; }
    tip.textContent = "";
    rows.filter(function (r) { return r; }).forEach(function (text, i) {
      var row = doc.createElement(i === 0 ? "b" : "span");
      row.appendChild(doc.createTextNode(text));
      tip.appendChild(row);
    });
    tip.style.display = "block";
    var w = tip.offsetWidth, h = tip.offsetHeight, left = x + 14;
    if (left + w > window.innerWidth - 8) left = x - w - 14;
    tip.style.left = Math.max(8, left) + "px";
    tip.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, y - h - 10)) + "px";
  }
  function hide() { tip.style.display = "none"; }
  doc.querySelectorAll("[data-chk-tip]").forEach(function (el) {
    el.removeAttribute("title");                 // the readout says it; the plain title was for a page without this script
    el.onpointermove = function (e) { show(el, e.clientX, e.clientY); };
    el.onpointerleave = function (e) { if (e.pointerType === "mouse") hide(); };
    el.onclick = function (e) { show(el, e.clientX, e.clientY); e.stopPropagation(); };
    el.onfocus = function () { var r = el.getBoundingClientRect(); show(el, r.left + r.width / 2, r.top); };
    el.onblur = hide;
  });
  doc.addEventListener("click", hide);
  window.addEventListener("scroll", hide, true);
})();
`;

const LEVELS = ["bad", "warn", "note"];
/** "Needs a look": the reminders, in the app's own box for what deserves attention. */
function noticesHtml(notices) {
  const list = (notices || []).filter((x) => x && (x.title || x.text || x.todo));
  if (!list.length) return `<div class="mon-attention none"><b>Nothing needs a look</b><span>Nothing stood out when this page was made.</span></div>`;
  const item = (x) => `<li class="${LEVELS.includes(x.level) ? x.level : "note"}">${x.title ? `<strong>${esc(x.title)}</strong>` : ""}${esc(x.text || "")}${x.todo ? `${x.text ? "<br>" : ""}${esc(x.todo)}` : ""}</li>`;
  return `<div class="mon-attention"><b>Needs a look</b><ul>${list.map(item).join("")}</ul></div>`;
}

/**
 * The page, as one string of HTML.
 */
function build(input) {
  const inp = input || {};
  const nodes = (inp.nodes || []).filter((n) => n && n.address).map((n) => ({ address: String(n.address), name: String(n.name || ""), d: n.d || null, start: n.start || null }));
  const network = inp.network || null;
  const given = new Date(inp.madeAt || Date.now()), madeAt = Number.isNaN(given.getTime()) ? new Date() : given;
  // the nodes' cards are shown open; the network's is open when it is all the page has, or when asked for
  const box = screen(nodes, inp.networkOpen === undefined ? !nodes.length : !!inp.networkOpen);
  const t = box.t;
  box.CHK_NOW = madeAt.getTime();                                   // "now" on this page: the moment it was made

  const parts = [];
  nodes.forEach((node, i) => {
    const d = node.d ? { ...node.d, address: node.address } : null;
    let card = d && d.checkup ? box.chkCardHtml(d) : "";
    // nothing to show at all (no Checkup could be read): say so in the Checkup's own card, never an empty place
    if (!card) card = box.chkPlainHtml("", t("Checkup & Optimizer"), "", `<p class="small">${esc("No Checkup & Optimizer could be read for this node just now.")} ${esc(PAGE_WORDS["It tries again when this page is refreshed."])}</p>`);
    parts.push(`
    <section class="pg-node" id="pg-node-${i + 1}">
      <div class="mon-head"><div class="mon-head-id"><h1>${esc(node.name || short(node.address))}</h1>${node.name ? `<div class="mon-head-addr mono" title="${esc(node.address)}">${esc(short(node.address))}</div>` : ""}</div></div>
      ${nodeCard(card, { ...node, d }, i + 1, firstEpochNote(d, madeAt, box), box)}
    </section>`);
  });
  if (network) {
    const card = box.chkNetworkHtml(network);
    if (card) parts.push(`
    <section class="pg-node" id="pg-network">
      <div class="mon-head"><div class="mon-head-id"><h1>${esc(APP_WORDS.network)}</h1></div></div>
      ${networkCard(card, nodes)}
    </section>`);
  }

  const epoch = inp.epoch || (nodes[0] && nodes[0].d && nodes[0].d.checkup && nodes[0].d.checkup.epoch) || (network && network.epoch) || null;
  const made = box.monWhenFull(madeAt.toISOString());
  const sub = [inp.version ? "Version " + inp.version : "", "made " + made, epoch ? "epoch " + epoch : ""].filter(Boolean).join(" · ");
  const title = (nodes.length === 1 ? `Checkup & Optimizer of ${nodes[0].name || short(nodes[0].address)}` : "Checkup & Optimizer") + " · Gonka Host Skill, by GNOT";
  const body = plainTitles(noDeadControls(`
  <section id="monitor"><main class="mon-main" id="mon-main"><div class="mon-page mon-page-node">
    <div class="mon-title-row"><h1>Gonka Host Skill, by GNOT</h1><span class="mon-title-sub">${esc(sub)}</span>
      <select id="pg-theme" aria-label="${esc(APP_WORDS.colors)}">${["grey", "blue", "light"].map((v) => `<option value="${v}">${esc(APP_WORDS[v])}</option>`).join("")}</select></div>
    ${noticesHtml(inp.notices)}
    ${parts.join("\n")}
    <p class="small pg-foot">This page was made on this computer from the network's own records. Nothing on it was sent anywhere. To make it again with the newest figures, tell your AI, or run ${code(RUN + " checkup")}.</p>
  </div></main></section>
  <div class="mon-tip" id="mon-tip"></div>`));

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<style>
${Style.fonts}
${Style.css}
</style>
<style>${OWN}</style>
</head>
<body class="on-monitor">${body}
<script>${SCRIPT}</script>
</body>
</html>
`;
}

/**
 * The one-page report of a node (renderer/checkup.js chkReportHtml), as a page of its own: a light sheet with
 * nothing around it, to print or save as a PDF. "" when there is no Checkup to make it from.
 *   input { node: { address, name, d, start }, madeAt }
 */
function report(input) {
  const inp = input || {}, n = inp.node || {};
  if (!n.address || !n.d || !n.d.checkup) return "";
  const node = { address: String(n.address), name: String(n.name || ""), start: n.start || null };
  const given = new Date(inp.madeAt || Date.now()), madeAt = Number.isNaN(given.getTime()) ? new Date() : given;
  const box = screen([node], false);
  const sheet = box.chkReportHtml({ ...n.d, address: node.address }, { name: node.name, madeAt: madeAt.toISOString() });
  if (!sheet) return "";
  const title = `Node report of ${node.name || short(node.address)} · Gonka Host Skill, by GNOT`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<style>
${Style.fonts}
${Style.css}
</style>
<style>${OWN}
/* the report stands alone on its page, on a quiet ground; printed, only the sheet is left */
body.pg-report { background: #dededb; padding: 26px 16px 40px; }
.pg-print { max-width: 860px; margin: 0 auto 12px; color: #3a3a40; font-size: 13px; }
@media print { body.pg-report { background: #ffffff; padding: 0; } .pg-print { display: none; } }
</style>
</head>
<body class="pg-report">
<p class="pg-print">To print this page or save it as a PDF: Ctrl+P (on a Mac, Cmd+P). It was made on this computer; nothing on it was sent anywhere.</p>
${plainTitles(noDeadControls(sheet))}
</body>
</html>
`;
}

/*
 * What the app's screen gets, asked of the engine the way the app asks (main.js "monitor:overview" and
 * "monitor:checkupNetwork"). The Checkup has to be worked out first, as gnot.js checkupReport() waits for it.
 * nodeData is the one reading checkupReport() makes already: hand its result here instead of asking twice.
 */
/** `d` for one node. `start` is my-node/state.json → start[address], or null. */
function nodeData(M, seeds, address, start) {
  const from = start && typeof start === "object" && Number(start.epoch) > 0 && start.base && typeof start.base === "object"
    ? { epoch: Number(start.epoch), base: start.base, rows: Array.isArray(start.rows) ? start.rows.slice(-400) : [] } : null;
  return M.overview(seeds, String(address).trim(), { epochs: 30, start: from });
}
/** `network`: every host over the same 30 epochs (one more reading of the epoch's list of hosts). */
function networkData(M, seeds) { return M.checkupNetwork(seeds); }

module.exports = { build, report, nodeData, networkData, PAGE_WORDS, APP_WORDS, RUN };
