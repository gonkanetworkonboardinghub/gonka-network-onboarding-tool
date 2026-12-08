/**
 * check-report.js — the one-page report (renderer/checkup.js chkReportWords / chkReportHtml, folder/program/page.js
 * report), checked without the network.
 *
 *   node scripts/check-report.js
 *
 * What is checked, on the made-up reading the page check uses (scripts/fixtures/page-sample.json):
 *   - every figure on the report is the Checkup's own figure for the same node (one number everywhere);
 *   - what it missed adds up, part by part;
 *   - "since" is a date and what the records show, and claims nothing for GNOT;
 *   - the folder's page is one file that loads nothing, has nothing on it that looks like a control, escapes names,
 *     and says "this folder" where the app says GNOT;
 *   - a node with nothing to report gets no sheet, never an empty one.
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const Page = require(path.join(root, "folder", "program", "page.js"));
const Words = require(path.join(root, "folder", "program", "words.js"));

let pass = 0, fail = 0;
const check = (what, ok, got) => { if (ok) pass++; else { fail++; console.log("FAILED: " + what + (got !== undefined ? "\n   got: " + JSON.stringify(got) : "")); } };
const sample = JSON.parse(fs.readFileSync(path.join(root, "scripts", "fixtures", "page-sample.json"), "utf8"));
const node = sample.nodes[0], c = node.d.checkup, h = c.host;
const gnk = (n) => Math.round(n).toLocaleString("en") + " GNK";
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ");

/* ---- the words, as the app says them ---- */
const W = Words.load(root);
W.MON = { nodes: [{ address: node.address, name: node.name }] };
W.localStorage.setItem("gnot.checkupStart", JSON.stringify({ [node.address]: node.start }));
const d = { ...node.d, address: node.address };
const w = W.chkReportWords(d, { madeAt: "2026-12-02T12:00:00.000Z" });
const missed = h.lost + h.confirmCut + h.feesPaid;
const found = W.chkFindings(c, d);
const word = (x) => (x && typeof x === "object" ? x.t : x);
const num = (s) => Number(String(word(s)).replace(/,/g, ""));
check("the report names the node and its epochs", w.kicker === "Node report" && w.name === node.name && /^gonka1.{4}…/.test(w.address) && w.period === `Epochs ${c.window.from} to ${c.window.to}`, [w.name, w.address, w.period]);
check("paid, missed within its reach, epochs that paid nothing and its place are the Checkup's own figures", w.tiles[0].value === gnk(h.made) && w.tiles[1].label === "Missed, within its reach" && w.tiles[1].value === gnk(found.reachGnk) && w.tiles[2].value === String(h.zero.length) && w.tiles[3].value === `${c.place.place} of ${c.place.of}`, w.tiles.map((x) => x.value));
check("what was missed stands by itself, with its share of what the node's weight was worth: from the records, never a forecast", w.tiles[1].sub === `${W.chkShare(found.reachGnk, found.whole)} of what its weight was worth` && /^\d+(\.\d)?% of what its weight was worth · /.test(w.tiles[0].sub)
  && !/a day|would|will |could have been/i.test(JSON.stringify(w.tiles)), [w.tiles[0].sub, w.tiles[1].sub]);
check("where it went: paid, missed within its reach thing by thing, missed network-wide; the things add up to their heading", (() => {
  const rows = w.where.rows, at = rows.findIndex((r) => word(r[0]) === "Missed, within its reach"), end = rows.findIndex((r) => word(r[0]) === "Missed, network-wide");
  const things = rows.slice(at + 1, end === -1 ? rows.length : end);
  return word(rows[0][0]) === "Paid" && num(rows[0][1]) === Math.round(h.made) && at === 1 && things.length === found.reach.filter((f) => f.gnk > 0.5).length
    && Math.abs(things.reduce((s, r) => s + num(r[1]), 0) - num(rows[at][1])) <= 2 && end > at && num(rows[end][1]) === Math.round(found.wideGnk);
})(), w.where.rows.map((r) => r.map(word)));
check("…and the three shares are parts of one whole: paid, within its reach and network-wide come to 100%, none over it", (() => {
  const rows = w.where.rows, share = (name) => parseFloat(word(rows.find((r) => word(r[0]) === name)[2]));
  const three = [share("Paid"), share("Missed, within its reach"), share("Missed, network-wide")];
  return Math.abs(found.whole - (h.made + found.reachGnk + found.wideGnk)) < 2 && three.every((x) => x >= 0 && x <= 100) && Math.abs(three[0] + three[1] + three[2] - 100) <= 1.1;
})(), w.where.rows.map((r) => word(r[2])));
check("…and paid, within its reach and network-wide together are what its weight was worth", Math.abs(found.reachGnk + found.wideGnk - missed) < 2, [found.reachGnk, found.wideGnk, missed]);
check("since: a date, the records, and the estimate marked as one", w.since && w.since.head === "Since GNOT first had this node" && /epoch \d+$/.test(w.since.side) && w.since.table.rows.length >= 2
  && w.since.lines[0] === `Paid to it in the ${c.since.epochs} epochs since: ${gnk(c.since.made)}.` && w.since.lines[1] === `The same epochs as it stood that day: about ${gnk(c.since.without)} (an estimate).` && w.since.lines[2] === `The difference: +${gnk(c.since.brought)}.`, w.since);
check("what changed on the node: the Checkup's own journal, newest first", w.changes.length === Math.min(5, c.journal.log.length) && /^Epoch \d+: /.test(w.changes[0]), w.changes);
check("what to do: the Checkup's own list, in its order, five at most, each with its one sentence", w.next.length === Math.min(5, found.can.length) && w.next.every((x, i) => x.title === found.can[i].title && x.fact === found.can[i].fact) && w.more === Math.max(0, found.can.length - 5), w.next.map((x) => x.title));
check("the file is named after the node and its epochs", w.file === `GNOT report ${node.name} epochs ${c.window.from}-${c.window.to}`, w.file);
check("the foot says where the figures are from and marks the estimates", /Read from the network's own records\./.test(w.foot[0]) && /estimate/.test(w.foot[0]) && /^Made with GNOT · gonkanetworkonboardingtool\.com$/.test(w.foot[1]), w.foot);
const all = JSON.stringify(w);
check("it claims nothing for GNOT, and promises nothing", !/thanks to|because of GNOT|GNOT (saved|earned|made|brought|fixed)|will (earn|save|make)|guarantee/i.test(all));
check("no \"free\", no \"only\", no source to go and look at", !/\bfree\b|the only|nobody else|anyone can|public record|open source/i.test(all));

const sheet = W.chkReportHtml(d, { madeAt: "2026-12-02T12:00:00.000Z" });
check("the sheet carries its parts once each", ["Node report", "Epoch by epoch", "Where it went", "Since GNOT first had this node", "What changed on the node", "What to do"].every((x) => sheet.split("<h4>" + x + "</h4>").length + sheet.split('<div class="chk-rp-kicker">' + x + "</div>").length === 3), sheet.length);
check("the sheet has the epochs as a picture and four tiles", /class="chk-epochs"/.test(sheet) && sheet.split('class="mon-tile"').length === 5);
check("a name is escaped on the sheet", sheet.includes("Rack &lt;b&gt;one&lt;/b&gt; &amp; two") === (typeof W.esc("<") === "string" && W.esc("<") !== "<") || text(sheet).includes("Rack <b>one</b> & two"));
check("the row on the Checkup that offers it: one button, one sentence, and its \"i\"", /<button class="chk-report-btn" data-chk-report>Report \(PDF\)<\/button>/.test(W.chkReportRowHtml()) && W.chkReportRowHtml().includes("These epochs on one page, to save as a PDF and hand on.") && W.chkI("Report (PDF)").length > 0);
const none = sample.nodes[1];
check("a node with nothing to report gets no sheet", W.chkReportHtml({ ...none.d, address: none.address }) === "" && W.chkReportWords({ checkup: null }) === null);

/* ---- "Download PDF" in the app: a save window and a file, not the system's print window ---- */
const mainJs = fs.readFileSync(path.join(root, "main.js"), "utf8"), preload = fs.readFileSync(path.join(root, "preload.js"), "utf8");
const screen = fs.readFileSync(path.join(root, "renderer", "checkup.js"), "utf8"), css = fs.readFileSync(path.join(root, "renderer", "styles.css"), "utf8");
check("the button is \"Download PDF\": it opens a save window and writes the file", /ipcMain\.handle\("report:savePdf"/.test(mainJs) && /showSaveDialog\(/.test(mainJs) && /printToPDF\(/.test(mainJs) && /reportSavePdf/.test(preload) && /api\("reportSavePdf"/.test(screen) && screen.includes("Download PDF"));
check("…the system's print window is only what an older shell falls back to", (screen.match(/window\.print\(\)/g) || []).length === 1 && /if \(!window\.gonka \|\| !window\.gonka\.reportSavePdf\) \{ window\.print\(\); return; \}/.test(screen));
check("…the PDF is one page: printed smaller until it fits", /for \(const scale of \[0\.8, 0\.72, 0\.64, 0\.56\]\)/.test(mainJs) && /\.length <= 1\) break;/.test(mainJs));
check("…after saving it says where the file went, with a way to open it and to see it in its folder", screen.includes("Saved: {name}") && screen.includes("Open it") && screen.includes("Show in folder") && /ipcMain\.handle\("report:open"/.test(mainJs) && /ipcMain\.handle\("report:reveal"/.test(mainJs) && /reportOpen/.test(preload) && /reportReveal/.test(preload));
check("…the file's name can hold nothing a file name must not", /replace\(\/\[\\\\\/:\*\?"<>\|/.test(mainJs));
const print = (css.match(/@media print \{[\s\S]*?\n\}/) || [""])[0];
check("…on paper the sheet is light whatever the theme, with white margins, and its four tiles stay in one row", /:root \{ color-scheme: light !important; \}/.test(print) && /html \{ background: #ffffff !important; \}/.test(print)
  && /\.chk-report \.chk-tiles\.four \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\) !important; \}/.test(print) && /\.chk-report \.chk-tiles \.mon-tile \{ margin: 0 !important; \}/.test(print) && /@page \{ size: A4; margin: 13mm; \}/.test(css), print.slice(0, 300));

/* ---- the folder's page ---- */
const html = Page.report({ node, madeAt: "2026-12-02T12:00:00.000Z" });
const body = html.slice(html.indexOf("<body"));
check("the folder's report is a whole page, one file, under 400 KB", /^<!DOCTYPE html>/.test(html) && /<\/html>\s*$/.test(html) && Buffer.byteLength(html) < 400 * 1024, Buffer.byteLength(html));
const noData = html.replace(/url\("data:[^"]*"\)|url\('data:[^']*'\)|url\(data:[^)]*\)/g, "url()");
check("it loads nothing: no web address, no sheet, no script, no picture", !/https?:\/\//i.test(noData) && !/<link\b/i.test(html) && !/@import/i.test(html) && !/<script\b/i.test(html) && !/<(img|iframe|form|input)\b/i.test(html));
check("nothing on it looks like a control", !/<button\b/i.test(body) && !/<a\b/i.test(body) && !/<select\b/i.test(body));
check("it says how to print it, and that nothing was sent", /Ctrl\+P/.test(body) && /nothing on it was sent anywhere/.test(body));
check("the name is escaped on the page", body.includes("Rack &lt;b&gt;one&lt;/b&gt; &amp; two") && !body.includes("Rack <b>one</b>"));
const said = text(body);
check("it says \"this folder\" where the app says GNOT", /Since this folder first followed this node/.test(said) && /Made with the Gonka Host Skill, by GNOT/.test(said) && !/Since GNOT first had this node|Made with GNOT/.test(said), said.slice(0, 200));
check("the same figures stand on the page", said.includes(gnk(h.made)) && said.includes(gnk(found.reachGnk)) && said.includes(`${c.place.place} of ${c.place.of}`) && !/could have been paid/i.test(said));
check("no report for a node with no Checkup", Page.report({ node: { address: "gonka1qqqq", name: "", d: null } }) === "" && Page.report({}) === "" && Page.report({ node: none, madeAt: "2026-12-02T12:00:00.000Z" }) === "");
check("the paper is set for printing, and only the sheet is printed", /@page \{ size: A4;/.test(html) && /@media print/.test(html) && /chk-report/.test(html));

/* ---- the Checkup page offers it, in the folder's words ---- */
const page = Page.build(sample);
check("the Checkup page says how to get the report, and has no dead button for it", /These epochs on one page, to save as a PDF and hand on: tell your AI, or run node program\/gnot\.js report/.test(text(page)) && !/<button[^>]*data-chk-report/.test(page));

console.log(`check-report: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
