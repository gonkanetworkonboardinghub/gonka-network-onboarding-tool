/**
 * check-page.js — the Checkup page the folder's program makes (folder/program/page.js), checked without the network.
 *
 *   node scripts/check-page.js
 *
 * It fails when page-style.js is behind the app's sheets, and it builds a page from a small made-up reading
 * (scripts/fixtures/page-sample.json) and looks at what came out: that the page loads nothing from anywhere, that
 * nothing on it looks like a control and does nothing, that every node and reminder is there, that names are
 * escaped, and that the page still says what the app says.
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const Make = require("./make-page-style");

let ok = 0, bad = 0;
function check(name, pass, detail) {
  if (pass) ok++; else { bad++; console.log(`FAIL  ${name}${detail !== undefined ? "\n   " + JSON.stringify(detail) : ""}`); }
}
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const short = (a) => a.slice(0, 10) + "…" + a.slice(-6);
const count = (text, what) => text.split(what).length - 1;

/* ---- (a) the styles are the app's, as they are today ---------------------- */

const kept = fs.existsSync(Make.TARGET) ? fs.readFileSync(Make.TARGET, "utf8").replace(/\r\n/g, "\n") : null;
check("page-style.js is what scripts/make-page-style.js would write now (run: node scripts/make-page-style.js)", kept !== null && kept === Make.make());
if (kept === null) { console.log(`check-page: ${ok} passed, ${bad + 1} failed (there is no page-style.js to build a page with)`); process.exit(1); }

const Style = require(path.join(root, "folder", "program", "page-style.js"));
check("the styles carry all three of the app's themes", ["grey", "blue", "light"].every((t) => Style.css.includes(`:root[data-theme="${t}"]`)));
check("the styles carry the Checkup's own rules", [".card.chk.chk-fold", ".chk-bar.tall", ".chk-epochs", ".chk-thing summary", ".chk-hero-fig", ".chk-line-track", ".chk-chip.yours", "details.chk-more-row", ".chk i.own", ".chk-ba-chart", ".mon-tile", ".mon-attention li.bad::before", ".mon-tip"].every((s) => Style.css.includes(s)),
  [".card.chk.chk-fold", ".chk-bar.tall", ".chk-epochs", ".chk-thing summary", ".chk-hero-fig", ".chk-line-track", ".chk-chip.yours", "details.chk-more-row", ".chk i.own", ".chk-ba-chart", ".mon-tile", ".mon-attention li.bad::before", ".mon-tip"].filter((s) => !Style.css.includes(s)));
check("rules of other screens are left out", !/\.rack-unit|#console|\.tool-card|\.mnemonic|\.earn-table|\.mon-door/.test(Style.css));
check("the two typefaces are inside, and nothing else is fetched", count(Style.fonts, "@font-face") === 2 && count(Style.fonts, "url(data:font/woff2;base64,") === 2 && !/url\(\s*(?!["']?data:)/.test(Style.css + Style.fonts));

/* ---- (b) a page from the sample ------------------------------------------- */

const Page = require(path.join(root, "folder", "program", "page.js"));
const sample = JSON.parse(read("scripts/fixtures/page-sample.json"));
const html = Page.build(sample);
const body = html.slice(html.indexOf("<body"), html.indexOf("<script>"));          // the markup: no sheet, no script
const script = html.slice(html.indexOf("<script>"), html.lastIndexOf("</script>"));
const text = body.replace(/<\/?(code|b|strong|i|u|em|small|span|a)\b[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const section = (n) => { const from = body.indexOf(`id="pg-node-${n}"`), to = body.indexOf('<section class="pg-node"', from); return body.slice(from, to === -1 ? body.length : to); };

// one file, under 600 KB
check("the page is one file under 600 KB", Buffer.byteLength(html) < 600 * 1024, Buffer.byteLength(html));
check("it is a whole page", /^<!DOCTYPE html>/.test(html) && /<\/html>\s*$/.test(html) && count(html, "<body") === 1);

// it loads nothing
const noData = html.replace(/url\("data:[^"]*"\)|url\('data:[^']*'\)|url\(data:[^)]*\)/g, "url()");
check("no address of the web is anywhere in it", !/https?:\/\//i.test(noData), (noData.match(/.{0,40}https?:\/\/.{0,40}/i) || [])[0]);
check("no sheet is loaded", !/<link\b/i.test(html) && !/@import/i.test(html));
check("no script is loaded", !/<script\b[^>]*\bsrc\s*=/i.test(html) && count(html, "<script") === 1);
check("every url(…) carries its own data", !/url\(\s*["']?(?!data:)[^"')]/i.test(html.replace(/url\(\)/g, "")), (html.match(/url\(\s*["']?(?!data:)[^"')].{0,40}/i) || [])[0]);
check("no picture, frame, form or anything else that fetches", !/<(img|iframe|frame|object|embed|video|audio|source|track|form|input|base|meta\s+http-equiv="refresh")\b/i.test(html) && !/\b(src|srcset|poster|action|ping|background)\s*=\s*["']/i.test(body));
check("the page's own script reaches for nothing", !/fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\s*\(|\.src\s*=|window\.open|location\.(href|assign|replace)/.test(script));
check("the page tells the browser to refuse anything from outside", /<meta http-equiv="Content-Security-Policy" content="default-src 'none';[^"]*">/.test(html) && !/unsafe-eval/.test(html));

// nothing looks like a control and does nothing
const buttons = body.match(/<button\b[^>]*>/g) || [], links = body.match(/<a\b[^>]*>/g) || [];
check("every button is one the page's script answers (the Checkup opens and closes)", buttons.length > 0 && buttons.every((b) => /\bdata-chk-toggle\b/.test(b)) && script.includes("[data-chk-toggle]"), buttons.filter((b) => !/\bdata-chk-toggle\b/.test(b)));
check("every link goes to a place on this page", links.every((a) => { const m = a.match(/\bhref="#(pg-[\w-]+)"/); return m && body.includes(`id="${m[1]}"`); }), links);
check("none of the app's acting controls is left", !/data-chk-mark|data-chk-restart|data-chk-stop|data-chk-forget|data-go-node|data-go=|data-open=|href="#"|\bonclick=/.test(body), (body.match(/.{0,30}(data-chk-mark|data-chk-restart|data-chk-stop|data-chk-forget|data-go-node|href="#").{0,30}/) || [])[0]);
check("what a click does in the app is said as a command", text.includes("run node program/gnot.js checkup."));
check("the page does not tell the reader to click what cannot be clicked", !/Click a host|Open a host|fills in by itself|Its page here|on this page shows|is refreshed|Click to undo|Remove from this list|Stop comparing|Start again from today|Count again from today/.test(text));
const ids = [...body.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
check("no two things on the page have the same name", new Set(ids).size === ids.length, ids.filter((x, i) => ids.indexOf(x) !== i));
check("each button names the part it opens", [...body.matchAll(/aria-controls="([^"]+)"/g)].every((m) => ids.includes(m[1])));
check("what the pointer reads out is also there as a plain title", count(body, "data-chk-tip=") > 40 && [...body.matchAll(/data-chk-tip="[^"]*"(.{0,8})/g)].every((m) => m[1] === ' title="'));

// the header and the foot
check("the header: whose page it is, the version, when it was made, the epoch", body.includes("<h1>Gonka Host Skill, by GNOT</h1>") && text.includes("Version 0.0.0-sample · made ") && text.includes("· epoch 474") && /made \w{3} \d{1,2}, 2026, \d{1,2}:\d\d/.test(text));
check("the foot: made here, from the network's own records, nothing sent", text.includes("This page was made on this computer from the network's own records. Nothing on it was sent anywhere."));

// the reminders
check("\"Needs a look\" stands above the nodes", body.includes("<b>Needs a look</b>") && body.indexOf("Needs a look") < body.indexOf('id="pg-node-1"'));
check("every reminder is there: title, text and what to do", sample.notices.every((x) => [x.title, x.text, x.todo].every((s) => !s || body.includes(esc(s)))));
check("each reminder is marked by how urgent it is, in the app's own box", body.includes('<div class="mon-attention">') && body.includes('<li class="bad">') && body.includes('<li class="warn">') && body.includes('<li class="note">'));
const calm = Page.build({ ...sample, notices: [] });
check("with no reminder, one calm line", calm.includes('<div class="mon-attention none"><b>Nothing needs a look</b>') && !calm.includes("<b>Needs a look</b>"));

// the nodes
check("every node has its heading: its name, and its address in short", sample.nodes.every((n, i) => section(i + 1).includes(`<h1>${esc(n.name || short(n.address))}</h1>`) && section(i + 1).includes(esc(short(n.address)))),
  sample.nodes.map((n) => n.name || short(n.address)));
check("every node has its own card", count(body, 'class="card chk chk-fold') >= sample.nodes.length && sample.nodes.every((n, i) => section(i + 1).includes('class="card chk chk-fold')));
check("names are escaped: a name with <b> and & shows as typed", body.includes("Rack &lt;b&gt;one&lt;/b&gt; &amp; two") && !body.includes("<b>one</b>") && body.includes("Old &quot;spare&quot; node") && html.includes("<title>Checkup &amp; Optimizer · Gonka Host Skill, by GNOT</title>"));
const one = Page.build({ ...sample, nodes: [sample.nodes[0]], network: null });
check("a name is escaped in the page's title too", one.includes("<title>Checkup &amp; Optimizer of Rack &lt;b&gt;one&lt;/b&gt; &amp; two · Gonka Host Skill, by GNOT</title>"));

// the first node: everything the app's card has
const a = section(1);
check("the card is open: paid and what was missed, each in a frame with its GNK and its share; one bar under them; and the chart", a.includes('class="card chk chk-fold open"') && count(a, 'class="chk-hero"') === 1 && (a.match(/class="chk-hero-fig /g) || []).length === 3
  && a.includes("Missed, within its reach") && a.includes("Missed, network-wide") && !/could have been paid/i.test(a) && a.includes("chk-hero-bar") && count(a, 'class="chk-epochs"') === 1);
check("its parts stand in one order: now, the chart, this epoch, what to do, what else, network-wide, the machines, the reminders, since", (() => {
  const at = ["<h4>Right now ", "<h4>Epoch by epoch ", 'class="chk-nowbox"', "<h4>What to do ", "<h4>What else could add ", 'data-chk-sec="Network-wide"', "<h4>Machines ", 'data-chk-sec="Reminders"', 'data-chk-sec="Since you got GNOT"'].map((k) => a.indexOf(k));
  return at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1]));
})());
check("what to do is a numbered list: each thing a name, one sentence and its figure, folded", count(a, '<ol class="chk-things">') === 3
  && /<span class="chk-n">1<\/span><span class="chk-thing-t"><b>2 epochs paid nothing<\/b><small>[^<]+<\/small><\/span><span class="chk-amt"><b>53,708 GNK<\/b>/.test(a) && !/<li class="chk-thing"><details open/.test(a));
check("an epoch is a line of a table, with what happened beside it", /<td[^>]*>(<span>)?Epoch 4\d\d(<\/span>)?/.test(a) && a.includes("What happened") && a.includes("Other hosts hit"));
check("since you got this folder, from the day kept in my-node: the folder never says GNOT here", a.includes('data-chk-sec="Since you got GNOT"') && text.includes("Since you got this folder") && !text.includes("Since you got GNOT") && count(a, 'class="chk-ba-col"') === 8);
check("what changed on the node since, noticed by itself: each change with its epoch, in a table", a.includes("What changed on the node") && text.includes("2 machines more: 12 → 14") && text.includes("Work proved on MiniMax-M2.7: 188,400 → 219,800 (17% more)") && text.includes("Gives up 5% of its pay for models it does not run, 10% before"));
check("its place among the hosts that day and now, and the epochs in a row with none lost", text.includes("Its place among the hosts") && text.includes("19 of 22") && text.includes("17 of 23") && text.includes("Epochs in a row with none lost"));
check("…in neutral words: what was paid, as it stood that day, the difference; never what anything \"brought\"", a.includes("Paid to it since") && a.includes("As it stood that day") && a.includes("The difference") && !/changes brought|Without the changes|thanks to/i.test(a));
check("this epoch: a line drawn to scale with a mark at each re-check, then each failed one with its machines", a.includes("data-chk-line=") && count(a, 'class="chk-pin bad"') === 4 && a.includes("When this page was made") && a.includes("<b>rack-07</b> <em>no answer</em>") && a.includes("An epoch is paid on its worst re-check."));
check("the reminders: what the folder tells without being asked, and the two commands that switch it on", ["A machine stops working close to a Proof of Compute", "A machine fails a re-check", "Something can cost the whole epoch", "An epoch is paid: how much, and of how much", "node program/gnot.js schedule on", "node program/gnot.js phone"].every((x) => text.includes(x)) && text.includes("This folder tells you when:"));
check("few words: none of the old card's, and one word for one thing", !/Stop losing|Earn more|This epoch so far|[Nn]o reading|[Cc]ame out low|[Mm]easured again|[Mm]easures again|re-measure|\b[Hh]eld\b|Of what it missed|Missed in those epochs/.test(text),
  (text.match(/.{0,40}(Stop losing|Earn more|This epoch so far|[Nn]o reading|[Cc]ame out low|[Mm]easured again|[Mm]easures again|re-measure|\b[Hh]eld\b|Of what it missed|Missed in those epochs).{0,40}/) || [])[0]);

// nothing to tick off (2026-12-06: "who cares and who would do it"): the list is the list, and it asks no command of the reader
check("nothing on the list is ticked off, and no command for it is named", !/chk-mark|marked as done|Mark as done|checkup (done|undo)|No longer found|since you marked it/i.test(body + text),
  ((body + text).match(/.{0,40}(chk-mark|marked as done|Mark as done|checkup (done|undo)|No longer found|since you marked it).{0,40}/i) || [])[0]);
check("a warning about the running epoch wears its sign, and stands open", /<li class="chk-thing live l2"><details open><summary><span class="chk-warn" aria-hidden="true">!<\/span><span class="chk-thing-t"><b>This epoch: too many requests missed<\/b>/.test(a));

// a brand-new node, a node that left, a node with nothing to read
const b = section(2);
check("a brand-new node: the app's card with nothing in it yet, and why", b.includes("<b>No rewards yet</b>") && b.includes("Its first epoch, 474, ends at the next Proof of Compute, ") && b.includes("in 0 of the last 30 epochs") && b.includes("no epoch finished yet") && !b.includes("The same") && count(b, 'class="chk-col none"') === 30);
check("a node that has left the epoch: the app's own line", section(3).includes("This node took part in 11 epochs of the last 30 and is not in the current one. It made 48,211 GNK, and lost 2,630 GNK in 1 whole epoch."));
const none = Page.build({ ...sample, nodes: [{ address: sample.nodes[0].address, name: "Nothing yet", d: null }], network: null });
check("a node with no Checkup to show is never an empty place", none.includes("No Checkup &amp; Optimizer could be read for this node just now.") && none.includes('class="card chk chk-fold open"'));
const waiting = Page.build({ ...sample, nodes: [{ address: sample.nodes[0].address, name: "Waiting", d: { address: sample.nodes[0].address, standing: {}, checkup: { now: null, host: null, todo: [], couldAdd: 0, preparing: { working: true, note: "epoch 470" }, problem: "", remeasured: null } } }], network: null });
check("a Checkup still being worked out: the app's note, and how to get the page once it is done", waiting.includes("Working out this node&#39;s Checkup") && waiting.includes("Make this page again in a minute: node program/gnot.js checkup") && !waiting.includes("fills in by itself"));

// the network
const net = body.slice(body.indexOf('id="pg-network"'));
check("the network's part is there, closed until asked for", net.includes("<h1>The Gonka network</h1>") && net.includes('id="chk-net"') && !net.includes('class="card chk chk-fold open"') && net.includes("Checkup &amp; Optimizer of the network"));
check("the person's own node links to its card and is marked as theirs", net.includes(`<a href="#pg-node-1">Rack &lt;b&gt;one&lt;/b&gt; &amp; two</a> <span class="pill ok mon-yours">Yours</span>`) && count(net, 'class="chk-mine"') === sample.network.rows.filter((r) => r.mine).length);
const onPage = [...new Set(html.match(/gonka1[a-z0-9]{38,}/g) || [])], ownOnPage = new Set(sample.nodes.map((n) => n.address));
check("every other host is there without its name: by its size group and what it missed", count(net, "<tr") === sample.network.rows.length + 1 && net.includes("Every host, without its name") && net.includes("1st half by size · top 50%") && net.includes("2nd half by size · top 50% to 100%") && net.includes("the most missed first"));
// his notes of 2026-12-09: one way of naming a size group, with its numbers; a small drawing under each; the list says the
// names are left out on purpose; and the way to the details of one's own node
check("a size group is named one way, with its numbers, and drawn under every row and in the key", !/larger half|smaller half|One of the top|Between the top|Smaller 50%|Top 50% by size|[Ss]ize group \d of/.test(net) && /<span class="chk-size-bar"><i style="flex:50 1 0;height:30%"><\/i><i class="on" style="flex:50 1 0;height:100%"><\/i><\/span>/.test(net) && count(net, 'class="chk-size"') === sample.network.rows.length + 2 && count(net, '<i class="on"') === sample.network.rows.length + 2);
check("the list says the names are left out on purpose, and how many hosts each size group holds", net.includes("No names here, on purpose") && net.includes("points at nobody") && net.includes("Size groups") && net.includes("<b>1st half by size</b><small>top 50% · 3 hosts</small>") && net.includes("<b>2nd half by size</b><small>top 50% to 100% · 3 hosts</small>"));
check("the way to one's own node: its link on this page, and nothing that looks like a button", net.includes("Your nodes are in this list") && net.includes('<a href="#pg-node-1">Open Rack') && !net.includes("Connect my node") && !/<button\b(?![^>]*data-chk-toggle)/.test(net));
const noneMine = Page.build({ ...sample, nodes: [], network: { ...sample.network, rows: sample.network.rows.map(({ mine, ...r }) => r) } });
check("with no node of one's own on the page: the folder's own way to it, in a sentence", noneMine.includes("Want the details for your own node?") && noneMine.includes("For your own node, tell your AI, or run node program/gnot.js checkup. It shows what it missed, in which epochs and on which machines") && !noneMine.includes("Connect my node") && !noneMine.includes("My nodes") && !noneMine.includes("recovery words"));
check("no address is anywhere on the page but the person's own nodes'", onPage.length > 0 && onPage.every((a) => ownOnPage.has(a)) && !JSON.stringify(sample.network).replace(/"mine":"[^"]*"/g, "").includes("gonka1"), onPage.filter((a) => !ownOnPage.has(a)));
check("nobody else's Checkup & Optimizer is offered", !net.includes("&lt;its address&gt;") && !net.includes("Open a host") && !net.includes("Click a host") && !net.includes("pg-host"));
const netOnly = Page.build({ ...sample, nodes: [], network: sample.network }), without = Page.build({ ...sample, network: null });
check("alone on the page, the network's part is open; left out, it is not there", netOnly.includes('class="card chk chk-fold open" id="chk-net"') && !without.includes('id="pg-network"') && Page.build({ ...sample, networkOpen: true }).includes('class="card chk chk-fold open" id="chk-net"'));

/* ---- the page and the app stay one ----------------------------------------- */

const v = Make.vocabulary();
const classes = new Set([...body.matchAll(/\bclass="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)));
const tags = new Set([...body.matchAll(/<([a-z][a-z0-9]*)\b/g)].map((m) => m[1]));
check("every class on the page is one scripts/make-page-style.js looks for in the app's sheets", [...classes].every((c) => v.classes.has(c)), [...classes].filter((c) => !v.classes.has(c)));
check("every element on the page is one scripts/make-page-style.js looks for", [...tags].every((t) => v.tags.has(t)), [...tags].filter((t) => !v.tags.has(t)));
const checkup = read("renderer/checkup.js"), others = read("renderer/monitor.js") + read("renderer/app.js") + read("renderer/index.html");
const inSource = (src, s) => src.includes(JSON.stringify(s).slice(1, -1));
check("each sentence the page rewords is still a sentence of the app (PAGE_WORDS in page.js)", Object.keys(Page.PAGE_WORDS).every((k) => inSource(checkup, k)), Object.keys(Page.PAGE_WORDS).filter((k) => !inSource(checkup, k)));
check("each sentence the page borrows from the app's other screens is still the app's (APP_WORDS in page.js)", Object.values(Page.APP_WORDS).every((s) => inSource(others, s)), Object.values(Page.APP_WORDS).filter((s) => !inSource(others, s)));
check("the page has the app's Checkup wording, not a copy", ["Paid", "Missed, within its reach", "Missed, network-wide", "Its weight was worth", "Right now", "This epoch", "What to do", "What else could add", "Machines", "Epoch by epoch"].every((x) => text.includes(x) && inSource(checkup, x)));
check("…and nothing of the parts taken off the card: no machine picture, no \"Planning a restart?\", no \"could have been paid\"", !/Every machine, epoch by epoch|Planning a restart|could have been paid|data-chk-grid/i.test(body) && !/var CELL/.test(script));
const own = read("folder/program/page.js");
check("the page's own words: GNOT by its one name, and no word it must not use", !/GNOH|Onboarding Hub|\bfree\b|open[- ]source/i.test(own) && own.includes("Gonka Host Skill, by GNOT"));
const builder = read("scripts/build-folder.js");
check("the folder is built with the page, its styles and the app's Checkup code (scripts/build-folder.js copies folder/program/*.js and renderer/checkup.js)",
  /"folder", "program"\)\)\) if \(\/\\\.js\$\/\.test\(f\)\) copy\(/.test(builder) && /"renderer", "checkup\.js"\), path\.join\(prog, "renderer", "checkup\.js"\)/.test(builder));

/* ---- asking the engine as the app asks -------------------------------------- */

let asked = null;
const M = { overview: (seeds, address, how) => { asked = { seeds, address, how }; return "d"; }, checkupNetwork: (seeds) => ({ seeds }) };
const start = { at: "2026-11-21T14:05:00.000Z", epoch: "464", base: { keep: 0.9 }, rows: new Array(500).fill([1]) };
check("a node's reading is the app's own: the last 30 epochs, with the day it started changing things", Page.nodeData(M, ["seed"], " gonka1x ", start) === "d" && asked.address === "gonka1x" && asked.how.epochs === 30
  && asked.how.start.epoch === 464 && asked.how.start.rows.length === 400 && asked.how.start.base === start.base && asked.seeds[0] === "seed", asked);
check("with no such day, none is given", (Page.nodeData(M, ["seed"], "gonka1x", null), asked.how.start === null) && (Page.nodeData(M, ["seed"], "gonka1x", { epoch: 0 }), asked.how.start === null));
check("the network's reading is the app's own", Page.networkData(M, ["seed"]).seeds[0] === "seed");

/* ---- the list: what was within its reach, what was network-wide, and nothing told twice ---- */
{
  const W = require(path.join(root, "folder", "program", "words.js")).load(root);
  const host = (more) => ({ epochs: 30, made: 50000, worth: 52000, lost: 1000, confirmCut: 600, feesPaid: 300, zero: [{ e: 462, gnk: 1000, cause: "confirmation", ratio: 0.12 }], close: [], models: ["A"],
    windows: [{ epochs: 30, in: 30, made: 50000, rough: 3000 }], ...more });
  // how much of the rest of the network was hit in an epoch, as the engine hands it over (src/services/checkup.js detail)
  const hitBy = (share) => ({ others: { hit: Math.round(share * 25), of: 25, share }, wide: share >= 2 / 3 ? "most" : share >= 0.5 ? "half" : "" });
  const detail = (lostShare) => ({ normal: 0.016, feesEpochs: 21, feesLast: 472, usualHit: 0.35,
    bad: [{ e: 470, share: 0.21, gnk: 300, over: 280, hitHosts: 3, hosts: 26, ...hitBy(0.1) }, { e: 464, share: 0.06, gnk: 100, over: 80, hitHosts: 14, hosts: 26, ...hitBy(0.8) }],
    lost: [{ e: 462, gnk: 1000, cause: "confirmation", ratio: 0.12, lostHosts: 6, hosts: 26, ...hitBy(lostShare) }] });
  const todo = [{ kind: "lost", key: "lost", size: 33, gnk: 1000, times: 1, epochs: 30, by: { confirmation: 1 }, e: 462 }, { kind: "confirm", key: "confirm", size: 20, gnk: 600, epochs: 30, lower: 0.02 },
    { kind: "fees", key: "fees", size: 10, gnkDay: 10, run: 1, of: 3, rate: 0.1, missing: ["B", "C"] }];
  const c = (lostShare) => ({ host: host(), detail: detail(lostShare), todo, window: { from: 443, to: 472, epochs: 30 }, normalNet: 0.016 });
  const near = (x, y) => Math.abs(x - y) < 1e-6;
  const keys = (list) => list.map((f) => f.key).join();

  // an epoch lost while most of the network was hit: not something to do, and nobody is told to "stop losing"
  const wide = W.chkFindings(c(0.8), {});
  check("an epoch lost when most of the network was hit is not on the list of what to do", keys(wide.reach) === "fees,confirm" && !wide.can.some((f) => f.key === "lost"), keys(wide.can));
  check("…it stands under \"Network-wide\", a line of its table, with how much of the network was hit", !!wide.wide && wide.wide.table.rows.some((r) => r[0] && r[0].t === "Epoch 462" && /paid nothing/.test(r[1]) && r[2] === "1,000 GNK" && /most of the network/.test(JSON.stringify(r[3]))), wide.wide && wide.wide.table.rows);
  check("…with the small cut every host gets as its last line, and the figures of the table add up to its heading", (() => { const rows = wide.wide.table.rows, word = (x) => (x && typeof x === "object" ? x.t : x), n = (x) => Number(String(word(x)).replace(/[^\d.]/g, ""));
    return word(rows[rows.length - 1][0]) === "The small cut every host gets" && Math.abs(rows.reduce((s, r) => s + n(r[2]), 0) - wide.wide.gnk) <= 1 && near(wide.wideGnk, wide.wide.gnk); })(), wide.wide.gnk);
  const half = W.chkFindings(c(0.5), {});
  check("about half of the network hit is network-wide too: not laid at the node's door", !half.can.some((f) => f.key === "lost") && near(half.wide.half, 1000) && /about half of the network/.test(JSON.stringify(half.wide.table.rows)), half.wide);
  const own = W.chkFindings(c(0.2), {});
  const lostOwn = own.reach.find((f) => f.key === "lost");
  check("an epoch lost with under half of the others hit was within its reach: on the list, named by its number, with what to do", !!lostOwn && lostOwn.title === "Epoch 462 paid nothing" && near(lostOwn.gnk, 1000) && lostOwn.steps.length >= 2, lostOwn && lostOwn.title);
  check("the list is the biggest first", keys(own.reach) === "lost,fees,confirm" && own.reach.every((f, i, all) => i === 0 || all[i - 1].gnk >= f.gnk), own.reach.map((f) => f.key + ":" + Math.round(f.gnk)));
  for (const [name, f] of [["most of the network hit", wide], ["about half hit", half], ["its own", own]]) {
    check(`${name}: the things of "What to do" add up to what was within its reach, to the GNK`, near(f.reach.reduce((s, x) => s + x.gnk, 0), f.reachGnk) && near(f.reachGnk, f.split.own), [f.reach.map((x) => x.gnk), f.reachGnk]);
    check(`${name}: paid, within its reach and network-wide are the whole its shares are parts of, and nothing else`, near(f.whole, f.paid + f.reachGnk + f.wideGnk) && near(f.paid, 50000), [f.paid, f.reachGnk, f.wideGnk, f.whole]);
    check(`${name}: within its reach and network-wide together are all it missed`, near(f.reachGnk + f.wideGnk, 1000 + 600 + 300), [f.reachGnk, f.wideGnk]);
  }
  const fees = own.reach.find((f) => f.key === "fees");
  check("the models it does not run: what the fees took in these epochs, from the records, not a forecast for a day", !!fees && fees.title === "Run all 3 models" && fees.fig === "<b>300 GNK</b>" && fees.figKey === "fig:past" && !fees.est && !/a day/.test(fees.fig + fees.fact), fees);
  const conf = own.reach.find((f) => f.key === "confirm");
  check("failed re-checks: its own part only (the epoch when most of the network was hit is not in it), an epoch a line", !!conf && conf.title === "Pass every re-check" && near(conf.gnk, 280) && conf.table.rows.length === 1 && conf.table.rows[0][0].t === "Epoch 470", conf && [conf.gnk, conf.table.rows]);
  const hero = W.chkHeroWords(c(0.2), own);
  check("the three figures at the top: paid, missed within its reach, missed network-wide; each with its GNK and its share of the whole", hero.parts.map((p) => p.cls + ":" + Math.round(p.gnk) + ":" + p.share).join() === "made:50000:96%,own:1580:3%,normal:320:0.6%"
    && near(hero.whole, 51900) && hero.took === "in 30 of the last 30 epochs", hero.parts.map((p) => [p.cls, p.gnk, p.share]));
  check("…each under its name, and each with an \"i\" that explains it with the node's own numbers", hero.parts.map((p) => p.key).join("|") === "Paid|Missed, within its reach|Missed, network-wide"
    && hero.parts.every((p) => /^[\d,]+ GNK: [\d.]+% of the 51,900 GNK its weight was worth in these epochs\.$/.test(p.tip[0])), hero.parts.map((p) => p.tip));
  // what a host is paid in fees from other hosts is in "paid" and was never part of what its own weight was worth:
  // measured against that worth it came to more than 100 (seen 2026-12-07: "109"). Every share is a part of paid + missed.
  const rich = { ...c(0.2), host: host({ made: 56000, feesReceived: 6000 }) };
  const richHero = W.chkHeroWords(rich, W.chkFindings(rich, {}));
  check("…a node that is paid fees by other hosts is never shown as paid more than its worth: the shares are parts of one whole", richHero.parts.every((p) => parseFloat(p.share) <= 100) && near(richHero.whole, 56000 + 1580 + 320)
    && Math.abs(richHero.parts.reduce((s, p) => s + parseFloat(p.share), 0) - 100) <= 1.1 && /includes 6,000 GNK in fees from other hosts/.test(richHero.parts[0].sub) && /6,000 GNK of it are fees from other hosts/.test(richHero.parts[0].tip.join(" ")),
  richHero.parts.map((p) => [p.share, p.sub]));
  const heroHtml = W.chkHeroHtml(c(0.2), own);
  check("…on the screen: three frames, the bar's parts say their share inside, and no arrow from one figure to another", count(heroHtml, 'class="chk-hero-fig ') === 3 && count(heroHtml, 'class="chk-i"') >= 4 && /Paid · 50,000 GNK · 96%/.test(heroHtml)
    && /Its weight was worth/.test(heroHtml) && !/chk-hero-arrow|→/.test(heroHtml), heroHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 400));
  const all = [wide, half, own].flatMap((f) => f.can);
  check("few words: a name of a few words, one sentence, at most three steps", all.every((f) => f.title.length <= 44 && f.fact.length <= 130 && f.steps.length <= 3 && f.steps.every((s) => s.length <= 170)), all.filter((f) => f.title.length > 44 || f.fact.length > 130 || f.steps.length > 3).map((f) => f.title));
  check("no part of the Checkup says \"Stop losing\", \"Earn more\" or the old words for a re-check", !/Stop losing|Earn more|re-measure|[Mm]easured again|[Mm]easures again|[Nn]o reading|[Cc]ame out low/.test((JSON.stringify([wide, half, own, hero]) + checkup.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""))),
    ((JSON.stringify([wide, half, own, hero]) + checkup.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")).match(/.{0,50}(Stop losing|Earn more|re-measure|[Mm]easured again|[Mm]easures again|[Nn]o reading|[Cc]ame out low).{0,50}/) || [])[0]);
  check("…and no sentence says a machine \"held\"", !/\bt\("[^"]*\b[Hh]eld\b/.test(checkup) && !/\b[Hh]eld\b/.test(JSON.stringify([wide, half, own, hero])));

  /* ---- the page's sample: everything at once ---- */
  const d0 = { ...sample.nodes[0].d, address: sample.nodes[0].address }, c0 = d0.checkup;
  const f0 = W.chkFindings(c0, d0);
  check("right now: what the running epoch can still cost, then the machines that are not working; never a number, always a sign", keys(f0.now) === "live-missed,down" && f0.now[0].live && f0.now[0].level === 2 && /at stake/.test(f0.now[0].fig)
    && count(W.chkListHtml("Right now", "", f0.now, 0), 'class="chk-warn"') === 2 && !/class="chk-n"/.test(W.chkListHtml("Right now", "", f0.now, 0)), keys(f0.now));
  check("what to do: from the records, the biggest first, and its figures add up to the heading's", keys(f0.reach) === "lost,fees,confirm" && Math.abs(f0.reach.reduce((s, x) => s + x.gnk, 0) - f0.reachGnk) < 1e-6 && f0.reach.every((x) => !x.est && x.figKey === "fig:past"), f0.reach.map((x) => x.key + ":" + x.gnk));
  check("what else could add: estimates, each marked as one, never added into what was missed", f0.more.length === 1 && f0.more.every((x) => x.est && /chk-est/.test(x.fig)) && Math.abs(f0.whole - f0.paid - f0.reachGnk - f0.wideGnk) < 1e-6, f0.more.map((x) => x.key));
  check("the figure in a name is the figure in its sentence: 2 epochs paid nothing, one for each cause", f0.reach[0].title === "2 epochs paid nothing" && f0.reach[0].fact === "Of its 29 epochs: 1 missed too many requests; 1 failed a re-check with under half its weight." && f0.reach[0].table.rows.length === 2, f0.reach[0].fact);

  W.CHK_NOW = new Date(sample.madeAt).getTime();                // "now" for the line: the moment the sample was made
  const nw = W.chkNowWords(d0);
  check("this epoch: how it stands in one sentence, then the rule", nw.head === "Epoch 474 · 2 re-checks so far" && nw.result.cls === "bad" && nw.result.text === "So far: paid on 94.7% of its weight. About 1,551 GNK of this epoch's 29,257 GNK lost." && nw.rule === "An epoch is paid on its worst re-check.", nw.result);
  check("…a failed re-check names its machines: no answer, or how much it did", nw.rows.length === 2 && nw.rows.every((x) => x.fail) && nw.rows[0].bad.map((b) => b.id + " " + b.what).join() === "rack-07 no answer,rack-03 did 74%" && nw.rows[0].short === 0.053, nw.rows[0]);
  check("…with no re-check yet it says so, and a clean epoch says it is paid in full", W.chkNowWords({ checkup: { remeasured: { epoch: 474, machines: 3, events: [], flagged: [], confirmed: 1 } } }).result.text === "No re-check yet this epoch."
    && W.chkNowWords({ checkup: { remeasured: { epoch: 474, machines: 3, events: [{ n: 1, at: "2026-11-30T02:14:00.000Z", low: 0, none: 0, short: 0 }], flagged: [], confirmed: 1 } } }).result.text === "So far: paid in full. Its 1 re-check passed.");
  const line = W.chkLineHtml(nw);
  check("…and the epoch is drawn to scale: its start, the next Proof of Compute, a mark at each re-check, and now", (() => {
    const span = (line.match(/data-chk-line="(\d+),(\d+)"/) || []).slice(1).map(Number), at = [...line.matchAll(/class="chk-pin bad" style="left:([\d.]+)%"/g)].map((m) => Number(m[1]));
    const now = Number((line.match(/class="chk-line-now" style="left:([\d.]+)%"/) || [])[1]);
    return span.length === 2 && Math.abs((span[1] - span[0]) / 3600000 - 24) < 0.01 && at.length === 2 && at[0] < at[1] && at[1] < now && now > 0 && now < 100 && /Epoch 474 began/.test(line) && /Next Proof of Compute/.test(line);
  })(), line.slice(0, 300));
  check("…a reading without the epoch's length draws no line, and says the rest all the same", W.chkLineHtml(W.chkNowWords({ ...d0, epoch: { index: 474, phase: "Inference" } })) === "" && /So far: paid on 94\.7%/.test(W.chkAgainHtml({ ...d0, epoch: { index: 474, phase: "Inference" } })));

  /* ---- the machines ---- */
  const mw = W.chkMachinesWords(c0);
  const look = mw.rows.filter((r) => !r.fine), fineRows = mw.rows.filter((r) => r.fine);
  check("machines: every one is listed, the one with the most trouble first: not working, then the one that proves less, then the slower ones, then the fine ones", mw.rows.map((r) => r.id).join() === "rack-07,rack-11,rig-4,rack-03,rack-09,rig-1,rig-2,rig-3"
    && look.length === 5 && mw.rows[0].say === "not working now" && /^proves 90% less since epoch 463$/.test(mw.rows[2].say) && /^does 56% of its best ones$/.test(mw.rows[3].say), mw.rows.map((r) => r.id + ": " + r.say));
  check("…a fine machine says so, with the epochs it is fine in", fineRows.length === 3 && fineRows.every((r) => r.cls === "ok" && /^fine · no failed re-check in its \d+ epochs$/.test(r.say)), fineRows.map((r) => r.say));
  check("…one count everywhere: the machines the node lists, how many need a look, and the ones with nothing on record yet", mw.head === "12 machines · 5 need a look" && mw.rest === "4 more machines have nothing on record yet." && look.length + fineRows.length + 4 === 12 && mw.gone.length === 0, [mw.head, mw.rest]);
  check("…a machine that proves less has what to try, and a mark that is not colour alone: its line says what is wrong", mw.rows[2].steps.length === 2 && mw.rows.every((r) => r.say.length > 0 && (r.cls === "bad" || r.cls === "warn" || r.cls === "ok")));
  const mh = W.chkMachinesHtml(c0, mw);
  check("…on the screen a machine is a line that opens", count(mh, '<details class="chk-mrow">') + count(mh, 'class="chk-mrow flat"') === 8 && mh.includes('<b class="nm">rack-07</b>') && mh.includes('<i class="chk-dot ok"') && !/The other \d+ are fine/.test(mh), mh.length);
  // a machine the node no longer lists is not mixed in with the ones it has: it stands apart, as an earlier machine
  const left = { ...c0, host: { ...c0.host, mnow: [["rig-1", "M", 0.4], ["rig-2", "M", 0.3], ["rig-3", "M", 0.2], ["rig-4", "M", 0.1]] }, todo: c0.todo.filter((x) => x.kind !== "down" && x.kind !== "uneven"),
    detail: { ...c0.detail, machines: [{ id: "old-9", epochs: 3, worst: 0.2, worstW: 500, at: [[450, 0.2, "2026-11-06T10:00:00.000Z", 1, 500, 3]], quiet: [] }, { id: "rig-2", epochs: 1, worst: 0.7, worstW: 900, at: [[470, 0.7, "2026-11-26T10:00:00.000Z", 1, 900, 4]], quiet: [] }] } };
  const lw = W.chkMachinesWords(left), lh = W.chkMachinesHtml(left, lw);
  check("a machine the node no longer lists stands apart, as an earlier machine: never counted among \"more machines\"", lw.rows.map((r) => r.id).join() === "rig-4,rig-2,rig-1,rig-3" && lw.gone.map((r) => r.id).join() === "old-9"
    && /1 earlier machine, no longer on the node/.test(lh) && lh.indexOf("old-9") > lh.indexOf("1 earlier machine, no longer on the node") && !/more machines?</.test(lh), [lw.rows.map((r) => r.id), lw.gone.map((r) => r.id)]);
  const failed = { ...c0, detail: { ...c0.detail, machines: [{ id: "rack-03", epochs: 2, worst: 0.31, worstW: 900, at: [[470, 0.31, "2026-11-26T10:00:00.000Z", 1, 900, 4], [466, 0.6, "2026-11-22T10:00:00.000Z", 2, 900, 5]], quiet: [] }, { id: "rack-05", epochs: 0, worst: 2, worstW: 0, at: [], quiet: [[470, "2026-11-26T10:00:00.000Z"]] }] } };
  const fw = W.chkMachinesWords(failed), r03 = fw.rows.find((r) => r.id === "rack-03"), r05 = fw.rows.concat(fw.gone).find((r) => r.id === "rack-05");
  check("…a machine that failed re-checks says in how many epochs and how badly at worst; opened, an epoch a line, the newest first", r03.say === "does 56% of its best ones · failed a re-check in 2 epochs (at worst did 31%)" && r03.table.rows.length === 2 && r03.table.rows[0][0].t === "Epoch 470" && r03.table.rows[0][1].t === "did 31% of its 900" && r03.table.rows[0][1].sub === "in 1 of 4 re-checks", r03 && [r03.say, r03.table.rows[0]]);
  check("…with no result on record it \"may have failed\": never said as a fact", r05.say === "may have failed in 1 epoch" && r05.table.rows[0][1].t === "may have failed: no result on record", r05 && r05.say);
  const renamedHost = { ...c0, host: { ...c0.host, grid: { ...c0.host.grid, renamed: true, rows: [] } }, todo: c0.todo.filter((x) => x.kind !== "down" && x.kind !== "uneven"), detail: failed.detail };
  const rn = W.chkMachinesWords(renamedHost);
  check("a host that renames its machines every epoch: the newest first, told that one machine can stand under several names, and no count of the rest", rn.renamed && /new names every epoch/.test(rn.note) && rn.rest === "" && rn.head === "12 machines" && rn.rows.every((r) => !r.fine) && rn.gone.length === 0
    && /chk-mrow/.test(W.chkMachinesHtml(renamedHost, rn)), [rn.head, rn.note]);
  check("…and it is not told to start with the machine that fails most often", !/fails most often/.test(JSON.stringify(W.chkFindings(renamedHost, d0).reach)) && /new names every epoch, so go by the newest epochs/.test(JSON.stringify(W.chkFindings(renamedHost, d0).reach)));
  const calm = W.chkMachinesWords({ ...c0, todo: [], detail: { ...c0.detail, machines: [] }, host: { ...c0.host, grid: { ...c0.host.grid, less: [] } } });
  check("with nothing on record against any machine every one is listed as fine, and the head says so", calm.rows.length === 4 && calm.rows.every((r) => r.fine) && calm.head === "12 machines · all fine" && calm.calm === "", [calm.head, calm.rows.length]);
  const bare = W.chkMachinesWords({ ...c0, todo: [], detail: { ...c0.detail, machines: [] }, host: { ...c0.host, mnow: null, grid: { ...c0.host.grid, less: [], rows: [], now: 0 } } });
  check("…and with no machine named in the records it says so in one line, once", bare.rows.length === 0 && bare.calm === "All 12 machines are fine: nothing on record against them." && bare.rest === "", bare && [bare.calm, bare.rest]);

  /* ---- one epoch, opened from the chart ---- */
  const lines = (w) => Object.fromEntries(w.rows.map((r) => [r.k, r]));
  const e455 = W.chkEpochWords(c0, 455, f0), e449 = W.chkEpochWords(c0, 449, f0), e471 = W.chkEpochWords(c0, 471, f0), e472 = W.chkEpochWords(c0, 472, f0);
  check("an epoch that paid nothing says why, what was lost, and names the thing on the list", e455.verdict.label === "Paid nothing" && lines(e455)["What happened"].t === "It missed 14.2% of its requests. Over about 10%, an epoch can pay nothing."
    && e455.figs.map((x) => x.value).join(" | ") === "26,857 GNK | 0 GNK | 26,857 GNK · 100%" && e455.note === "What to do: \"2 epochs paid nothing\", on the list below.", [e455.verdict, e455.figs, e455.note]);
  check("…a failed re-check says how much of its weight its machines did", lines(e449)["What happened"].t === "In a re-check its machines did 31% of its weight. Under about half, an epoch pays nothing.", lines(e449)["What happened"]);
  check("an epoch paid on less: what a re-check took off, its fees a line of their own, and the thing on the list", e471.verdict.label === "Paid less" && /^A re-check took 7% off its weight\./.test(lines(e471)["What happened"].t) && lines(e471).Fees.t === "2,466 GNK for models it did not run" && /"Pass every re-check"/.test(e471.note), e471.rows);
  check("an epoch with only the fees and the usual small cut names the bigger one first", /^Fees for models it does not run took 9\.9% off\. Re-checks took 1% off: the small cut every host gets\.$/.test(lines(e472)["What happened"].t) && /"Run all 3 models"/.test(e472.note) && e472.next === null && e472.prev === 471, lines(e472)["What happened"]);
  check("an epoch it did not take part in has no breakdown", W.chkEpochWords(c0, 446, f0) === null && W.chkEpochWords(c0, 1, f0) === null);
  // the machines of the re-check an epoch was paid on are the ones its line in the list names: never what a machine did after the epoch was lost
  const mach = { events: 4, machines: 8, short: 0.6, how: "both", n: 2, at: "2026-11-11T10:00:00.000Z", low: [["rack-01", 0.43, 900], ["rack-02", 0.51, 800]], lowN: 2, silent: ["rack-04"], silentN: 1,
    lowAny: [["rack-01", 0.02, "2026-11-11T20:00:00.000Z", 2, 900], ["rack-02", 0.03, "2026-11-11T20:00:00.000Z", 2, 800], ["rack-06", 0.01, "2026-11-11T20:00:00.000Z", 1, 700]] };
  const withMach = { ...c0, host: { ...c0.host, mach: { 449: mach } } };
  const cost = lines(W.chkEpochWords(withMach, 449, f0))["The one that cost"];
  check("an epoch's breakdown names the machines of the re-check it was paid on, as its line in the list does", !!cost && cost.lines.join(" | ") === "rack-01 did 43% of its 900 | rack-02 did 51% of its 800 | rack-04: no result on record, may have failed"
    && !lines(W.chkEpochWords(withMach, 449, f0)).Machines && !/rack-06|did 2%/.test(JSON.stringify(W.chkEpochWords(withMach, 449, f0))), cost);
  const ep = W.chkEpochHtml(c0, { ...d0 }, f0);
  check("no epoch is open until one is asked for", ep === "");

  /* ---- the card ---- */
  const card = W.chkCardHtml(d0);
  const at = ["<h4>Right now ", "<h4>Epoch by epoch ", 'class="chk-nowbox"', "<h4>What to do ", "<h4>What else could add ", 'data-chk-sec="Network-wide"', "<h4>Machines "].map((k) => card.indexOf(k));
  check("the card: the three figures, then now, the chart, this epoch, what to do, what else, network-wide, the machines; each named once", card.indexOf('class="chk-hero"') > 0 && card.indexOf('class="chk-hero"') < at[0] && at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1]))
    && ["<h4>Right now ", "<h4>What to do ", "<h4>What else could add ", "<h4>Machines ", 'class="chk-nowbox"'].every((k) => count(card, k) === 1), at);
  const glance = (card.match(/<span class="chk-glance">[\s\S]*?<\/span><\/span>/) || [""])[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  check("closed, the card says what was paid and what was missed, each with its GNK and its share, and has no \"What to do\"", /^Paid 692,793 GNK 89% of what its weight was worth Missed, within its reach 78,688 GNK 10% of what its weight was worth Missed, network-wide 6,466 GNK 0\.8% · nothing to do Place /.test(glance)
    && !/What to do|could have|\d things?\b/i.test(glance), glance);
  check("\"What to do\" says its figure is what was missed in those epochs: nothing that reads like a forecast", card.includes("<b>78,688 GNK</b> missed in 29 epochs, within its reach") && !/within its reach, in \d+ epochs/.test(card));
  check("the running epoch stands in a frame of its own, its name in the middle", /<div class="chk-nowbox">\s*<div class="chk-nowbox-head"><span class="k"><i class="chk-live" aria-hidden="true"><\/i>This epoch/.test(card) && card.includes('<b>Epoch 474</b><span class="n">2 re-checks so far</span>'));
  check("…the report is one button with a sentence beside it", count(card, "data-chk-report") === 1 && card.includes("These epochs on one page, to save as a PDF and hand on."));
  check("…a thing stands folded; only a serious warning about the running epoch stands open", count(card, '<li class="chk-thing live l2"><details open>') === 1 && !/<li class="chk-thing"><details open/.test(card));
  check("…numbers run on from \"What to do\" into \"What else could add\"", [1, 2, 3, 4].every((n) => count(card, `<span class="chk-n">${n}</span>`) === 1) && count(card, `<span class="chk-n">5</span>`) === 0, [1, 2, 3, 4, 5].map((n) => count(card, `<span class="chk-n">${n}</span>`)));
  check("the card says the node's size in H100 equivalents, and each machine counted this epoch says its own", /H100 equivalents[\s\S]{0,600}?<b>232<\/b>/.test(card) && count(card, " H100 eq.</span>") === 4, count(card, " H100 eq.</span>"));
  // The sample card was kept from before: it still holds "other hosts' same GPUs prove more" and "move GPUs to another model".
  check("advice built on the GPUs hosts report is never shown, not even from a card kept from before", (c0.todo || []).some((m) => m.kind === "peer") && !f0.more.some((x) => x.kind === "peer" || x.kind === "model") && !/per GPU|same GPUs|Move [A-Z0-9]+ GPUs/.test(card), f0.more.map((x) => x.kind));
  check("…what was network-wide stands folded, with its figure and \"nothing to do\" on the line that opens it", /<details class="chk-sec" data-chk-sec="Network-wide"><summary>.*?6,466 GNK · nothing to do<\/span><\/summary>/.test(card));
  check("…with nothing to do it says so in one calm line, and what is fine is ticked", (() => { const fine = { ...d0, checkup: { ...c0, todo: [], remeasured: null, detail: { ...c0.detail, bad: [], lost: [], machines: [] }, host: { ...c0.host, lost: 0, confirmCut: 0, feesPaid: 0, zero: [], grid: { ...c0.host.grid, less: [], together: [], togetherN: 0 } } } };
    const html = W.chkCardHtml(fine); return /Nothing to do: nothing within its reach was missed in these epochs\./.test(html) && /class="chk-ok"/.test(html) && /✓ /.test(html) && /class="chk-hero-fig own good"/.test(html) && />Nothing</.test(html) && /nothing within its reach was missed/.test(html); })());
  // every heading and figure with an "i" has words behind it
  const asked = [...new Set([...checkup.matchAll(/chk[HI]\("([^"]+)"\)/g)].map((m) => m[1]))];
  check("every \"i\" on the Checkup has words behind it: no label that points at nothing", asked.length > 20 && asked.every((k) => W.chkI(k).length > 0), asked.filter((k) => !W.chkI(k).length));
  check("…and every figure of a thing says what kind of figure it is", ["fig:past", "fig:day", "fig:live"].every((k) => W.chkI(k).length > 0));
  check("it is called the Checkup & Optimizer", card.includes("Checkup &amp; Optimizer") || card.includes("Checkup & Optimizer"));

  /* ---- a finished epoch as a line ---- */
  const dated = { ...c0, began: { 449: "2026-11-11T02:00:00.000Z", 450: "2026-11-12T02:00:00.000Z" }, beganEst: { 450: true },
    evAt: { 449: ["2026-11-11T06:00:00.000Z", "2026-11-11T10:00:00.000Z", "2026-11-11T20:00:00.000Z", "2026-11-11T23:00:00.000Z"] },
    host: { ...c0.host, mach: { 449: { ...mach, per: [[0, 0], [2, 1], [3, 0], [0, 2]] } } } };
  const w449 = W.chkEpochWords(dated, 449, f0), pins = w449.line ? w449.line.rows : [];
  check("an opened epoch has its own line: from when it began to when it ended, a dot at each re-check", !!w449.line && w449.line.past && pins.length === 4 && (w449.line.span.end - w449.line.span.start) / 3600000 === 24 && !w449.line.span.startEst && w449.line.span.endEst
    && !lines(w449)["Re-checks"], w449.line);
  check("…green where every machine passed, red at the re-check that cost the epoch, which names its machines; what came after an epoch was lost is not laid at a machine's door", pins.map((p) => (p.fail ? "red" : p.dim ? "grey" : "green")).join() === "green,red,grey,grey"
    && pins[1].tip.join(" | ") === "Re-check 2 · " + pins[1].when + " | The one that cost the epoch. | rack-01 did 43% of its 900 | rack-02 did 51% of its 800 | 1 machine has no result on record"
    && pins[0].tip[1] === "Every machine passed" && pins[2].tip[1] === "The epoch was already lost." && !/rack-06|did 2%/.test(JSON.stringify(w449)), pins.map((p) => p.tip));
  // an epoch that was paid, on less: each re-check says what its machines did
  const paidLess = { ...dated, began: { 471: "2026-12-03T02:00:00.000Z", 472: "2026-12-04T02:00:00.000Z" }, evAt: { 471: ["2026-12-03T05:00:00.000Z", "2026-12-03T12:00:00.000Z", "2026-12-03T21:00:00.000Z"] },
    host: { ...c0.host, mach: { 471: { events: 3, machines: 8, short: 0.07, how: "low", n: 2, at: "2026-12-03T12:00:00.000Z", low: [["rack-03", 0.4, 900]], lowN: 1, silent: [], silentN: 0,
      lowAny: [["rack-03", 0.4, "2026-12-03T12:00:00.000Z", 1, 900], ["rack-05", 0.8, "2026-12-03T21:00:00.000Z", 1, 700]], per: [[0, 0], [1, 0], [1, 3]] } } } };
  const w471 = W.chkEpochWords(paidLess, 471, f0), p471 = w471.line ? w471.line.rows : [];
  check("…in an epoch that was paid on less: the re-check it was paid on says so, another failed one names its machine, and a machine with no result is said too", p471.map((p) => (p.fail ? "red" : p.dim ? "grey" : "green")).join() === "green,red,red"
    && p471[1].tip.slice(1).join(" | ") === "The one the epoch was paid on. | rack-03 did 40% of its 900" && p471[2].tip.slice(1).join(" | ") === "rack-05 did 80% of its 700 | 3 machines have no result on record", p471.map((p) => p.tip));
  const lineHtml = W.chkLineHtml(w449.line);
  check("…drawn whole, with no \"Now\" on it, and its end named as the epoch's end", /class="chk-line past"/.test(lineHtml) && !/chk-line-now|data-chk-line/.test(lineHtml) && /Epoch 449 began/.test(lineHtml) && /Epoch 449 ended/.test(lineHtml) && /about /.test(lineHtml)
    && count(lineHtml, 'class="chk-pin bad"') === 1 && count(lineHtml, 'class="chk-pin dim"') === 2 && count(lineHtml, 'class="chk-pin"') === 1, lineHtml.slice(0, 300));
  check("…an epoch whose start or end is not known has no line, and says how many re-checks it had in words", (() => { const w = W.chkEpochWords({ ...dated, began: { 449: "2026-11-11T02:00:00.000Z" } }, 449, f0); return w.line === null && /in this epoch/.test(lines(w)["Re-checks"].t); })());

  /* ---- the network's card is as it was ---- */
  const netCard = body.slice(body.indexOf('id="chk-net"'));
  check("the network's Checkup says how much was not paid when much of the network was hit, as one bar and no table of those epochs", netCard.includes("Checkup &amp; Optimizer of the network") && !netCard.includes("Their share of the network") && !netCard.includes("How much of the network"));
  check("…and this epoch's hosts at risk are not listed there: that is on each host's own page", !netCard.includes("Where it stands") && !/Epoch \d+ so far/.test(netCard));
}

console.log(`check-page: ${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
