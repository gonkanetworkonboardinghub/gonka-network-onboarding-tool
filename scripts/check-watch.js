/**
 * check-watch.js — watching your nodes, and step 1's count of hosts.
 *
 *   node scripts/check-watch.js
 *
 *   - closing GNOT's window: when it closes GNOT and when GNOT keeps watching
 *     near the clock (src/background.js), and when it was started by the
 *     computer to watch quietly;
 *   - what is told at once and what also goes to the phone, each thing once
 *     (renderer/watch.js);
 *   - step 1's hosts per model (netdata.modelActivity): a host counts for a
 *     model only when the network measured its machines doing that model's
 *     work, never for naming it; and each model's share of the network.
 *
 * No Electron, no server, no network (the network's answer is made up).
 */
const B = require("../src/background");

let failed = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (name, got, want) => {
  const ok = same(got, want);
  console.log(`${ok ? "ok   " : "FAIL "} ${name}${ok ? "" : "  — got " + JSON.stringify(got) + ", wanted " + JSON.stringify(want)}`);
  if (!ok) failed++;
};

/* ---- closing the window ---- */
check("no node of your own: closing closes GNOT", B.onClose({ watchOn: true, own: 0, updatePending: false }), "close");
check("a node of your own, never asked: ask once", B.onClose({ watchOn: undefined, own: 1, updatePending: false }), "ask");
check("said yes before: keep watching near the clock", B.onClose({ watchOn: true, own: 2, updatePending: false }), "hide");
check("said no before: closing closes GNOT", B.onClose({ watchOn: false, own: 2, updatePending: false }), "close");
check("an update waiting: closing closes GNOT, so it installs at the next opening", B.onClose({ watchOn: true, own: 2, updatePending: true }), "close");
check("started by the computer to watch: no window", B.startsHidden(["gnot.exe", "--hidden"], null), true);
check("…or as a hidden login item on a Mac", B.startsHidden(["GNOT"], { wasOpenedAsHidden: true }), true);
check("opened by a person: the window shows", B.startsHidden(["gnot.exe"], { wasOpenedAsHidden: false }), false);

/* ---- step 1: hosts per model, as the network measured them ---- */
const P = (address, models, weights) => ({ index: address, weight: 10, models,
  ml_nodes: weights.map((ws) => ({ ml_nodes: ws.map((w) => ({ node_id: "n", poc_weight: String(w) })) })) });
const answer = { active_participants: { epoch_id: 465, participants: [
  P("a", ["m/A", "m/B"], [[100, 50], [30]]),
  P("b", ["m/A"], [[200]]),
  P("c", ["m/B"], [[0]]),          // names m/B, but no measured work on it
  P("d", ["m/C"], [[]])            // names m/C with no machines at all
] } };
global.fetch = async () => ({ ok: true, status: 200, json: async () => answer, text: async () => JSON.stringify(answer) });

(async () => {
  const N = require("../src/services/netdata");
  const act = await N.modelActivity("http://made-up");
  check("hosts with measured work only (a host naming a model is not counted)", [act["m/A"].hosts, act["m/B"].hosts, act["m/C"].hosts], [2, 1, 0]);
  const share = (m) => Math.round(act[m].share * 1000) / 1000;
  check("each model's share of the measured work", [share("m/A"), share("m/B"), share("m/C")], [Math.round(350 / 380 * 1000) / 1000, Math.round(30 / 380 * 1000) / 1000, 0]);
  const mh = await N.modelHosts("http://made-up");
  check("step 1: the same hosts per model", [mh.byModel["m/A"].hosts, mh.byModel["m/B"].hosts, mh.byModel["m/C"].hosts], [2, 1, 0]);
  check("…the hosts in all, and how many were measured on more than one model (naming a second model does not count)", [mh.hosts, mh.several], [4, 1]);

  /* ---- which nodes the bell watches: your own, and followed ones with "Alert me" on ---- */
  const fs = require("fs"), os = require("os"), path = require("path"), vm = require("vm");
  const quiet = { addEventListener() {}, getElementById: () => null, body: { classList: { add() {}, remove() {} } } };
  const page = vm.createContext({ document: quiet, window: { gonka: {} }, localStorage: { getItem: () => null, setItem() {} },
    setTimeout: () => 0, setInterval: () => 0, clearTimeout() {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "renderer", "watch.js"), "utf8"), page);
  const nodes = [{ address: "a", wallet: "mine" }, { address: "b" }, { address: "c", alert: true }, { address: "d", wallet: "someone-else" }, { address: "e", alert: "yes" }];
  check("a node whose wallet is here is watched; a followed one only with alerts on", page.watchedNodes(nodes, ["mine"]).map((n) => n.address), ["a", "c"]);
  check("no wallet on this computer: a followed node with alerts on is still watched", page.watchedNodes(nodes, []).map((n) => n.address), ["c"]);
  check("nothing kept: nothing watched", page.watchedNodes(null, null), []);
  /* ---- what is told at once, and what goes to the phone ---- */
  check("a thing is named by its node, its kind and the epoch", page.watchKey("a", { code: "missed" }, 7), "a|missed|7");
  check("…and by a mark of its own when it has one, so each re-measurement is said once", page.watchKey("a", { code: "remeasure-low", sig: "200" }, 7), "a|remeasure-low|7|200");
  check("told at once: what costs the epoch, the notices made for it, a chosen host that left, an update; not the rest",
    [{ level: "bad" }, { level: "warn", notify: true }, { level: "warn", delegate: true }, { level: "warn", update: true }, { level: "warn" }, { level: "note", line: true }].map((x) => page.watchSerious(x)), [true, true, true, true, false, false]);
  const kept = {}, texts = [];
  let status = { ready: true, paid: true }, down = false;
  const phonePage = vm.createContext({ document: quiet, window: { gonka: { phoneStatus: true } }, setTimeout: () => 0, setInterval: () => 0, clearTimeout() {},
    localStorage: { getItem: (k) => (k in kept ? kept[k] : null), setItem: (k, v) => { kept[k] = String(v); } },
    api: async (name, a) => { if (name === "phoneStatus") return status; if (down) throw new Error("offline"); texts.push(a.text); return true; } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "renderer", "watch.js"), "utf8"), phonePage);
  const things = [
    { key: "a|excluded|7", name: "one", level: "bad", text: "left out" },
    { key: "a|missed|7", name: "one", level: "warn", text: "missed more" },
    { key: "a|remeasure-low|7|200", name: "one", level: "warn", notify: true, text: "came out low" },
    { key: "a|paid|6", name: "one", level: "note", line: true, text: "Epoch 6 paid it 10 GNK." }];
  await phonePage.watchPhone(things);
  check("to the phone: the serious things and the line about the pay, in one message; what only the bell lists stays there", texts, ["one: left out\n\none: came out low\n\none: Epoch 6 paid it 10 GNK."]);
  await phonePage.watchPhone(things);
  check("the same things are not sent a second time", texts.length, 1);
  await phonePage.watchPhone(things.concat([{ key: "a|remeasure-low|7|300", name: "one", level: "warn", notify: true, text: "low again" }]));
  check("a later re-measurement is a new thing", texts[1], "one: low again");
  status = { ready: true, paid: false };
  await phonePage.watchPhone([{ key: "a|paid|7", name: "one", level: "note", line: true, text: "Epoch 7 paid it 11 GNK." }]);
  check("with the line about the pay switched off, it is not sent", texts.length, 2);
  status = { ready: true, paid: true }; down = true;
  await phonePage.watchPhone([{ key: "b|excluded|7", name: "two", level: "bad", text: "left out" }]);
  down = false;
  await phonePage.watchPhone([{ key: "b|excluded|7", name: "two", level: "bad", text: "left out" }]);
  check("what could not be sent is sent at the next look", texts.slice(2), ["two: left out"]);
  status = { ready: false, paid: true };
  await phonePage.watchPhone([{ key: "c|excluded|7", name: "three", level: "bad", text: "left out" }]);
  check("no phone connected: nothing is sent, and nothing is marked as sent", [texts.length, JSON.parse(kept["gnot.phoneSent"])["c|excluded|7"]], [3, undefined]);

  const M = require("../src/services/monitor");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-watch-check-"));
  const A = "gonka1" + "q".repeat(38), B2 = "gonka1" + "p".repeat(38), C = "gonka1" + "z".repeat(38);
  M.saveNodes(dir, [{ address: A, name: "one", alert: true }, { address: B2, name: "two" }, { address: C, name: "three", alert: "yes" }]);
  check("\"Alert me\" is kept with the node, and only as a plain yes", M.loadNodes(dir).map((n) => [n.name, n.alert === true]), [["one", true], ["two", false], ["three", false]]);
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(failed ? `\n${failed} FAILED` : "\nAll good.");
  process.exit(failed ? 1 : 0);
})();
