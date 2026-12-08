/**
 * check-others.js — "What worked for others" (src/services/others.js) and the records it reads
 * (src/services/records.js), against made-up records.
 *
 *   node scripts/check-others.js
 *
 * A host may move machines or change software on the strength of this table, so each rule is pinned down:
 *   - a move is only counted when it is clear-cut: machines gone from one model and as many new ones on another, or
 *     a machine that kept its name and changed model; never more new ones than gone ones, never two models at once;
 *   - "after" is a fact of the record, "had they stayed" is the work before at the old model's rate in the same epoch;
 *   - a software change needs the same name, model and reported hardware, and is judged on the Proof of Compute
 *     after it, never on the epoch of the change; a machine that proved nothing afterwards is counted apart;
 *   - nothing rests on one host, and the node being looked at is never one of its own "others";
 *   - hosts are kept as a mark, never by address;
 *   - the words say what the figures say, on the screen and in the folder's text.
 *
 * No network. Files only in a folder of its own under the system's temporary folder.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const O = require("../src/services/others");
const R = require("../src/services/records");

let passed = 0, failed = 0;
const check = (name, ok, got) => { if (ok) passed++; else { failed++; console.log("FAILED: " + name + (got !== undefined ? "   got: " + JSON.stringify(got) : "")); } };

/* ---- the chain's record of each epoch's machines, made up ---- */
const A = "org/model-a", B = "org/model-b", C = "org/model-c";
const MODELS = [A, B, C];
// rates: model B counts double from epoch 12 on
const rates = (e) => ({ [A]: 1, [B]: e >= 12 ? 2 : 1.5, [C]: 0.5 });
const mach = (hosts) => ({ models: MODELS, ev: [], hosts: Object.fromEntries(Object.entries(hosts).map(([a, list]) => [a, list.map(([id, model, w]) => [id, MODELS.indexOf(model), w])])) });
const H = (n) => "gonka1host" + n;
const epochs = {
  10: { rates: rates(10), mach: mach({
    [H(1)]: [["a1", A, 100], ["a2", A, 100], ["a3", A, 100], ["b1", B, 50]],
    [H(2)]: [["x1", A, 200], ["x2", A, 200]],
    [H(3)]: [["k1", A, 100], ["k2", A, 100]],
    [H(4)]: [["m1", A, 100], ["m2", C, 100]],
    [H(5)]: [["s1", C, 100]],
    [H(6)]: [["p1", A, 100], ["p2", A, 100]] }) },
  11: { rates: rates(11), mach: mach({
    // host 1: two machines gone from A, two new ones on B: a move of 2
    [H(1)]: [["a1", A, 100], ["n1", B, 60], ["n2", B, 60], ["b1", B, 50]],
    // host 2: both gone from A, both new on B (every name new): a move of 2
    [H(2)]: [["y1", B, 110], ["y2", B, 110]],
    // host 3: one gone from A, two new on B: more new ones than gone ones, not a move
    [H(3)]: [["k1", A, 100], ["q1", B, 60], ["q2", B, 60]],
    // host 4: gone from two models at once, new on one: not a move
    [H(4)]: [["z1", B, 60], ["z2", B, 60]],
    // host 5: the machine kept its name and changed model
    [H(5)]: [["s1", A, 80]],
    // host 6: new names on the same model: not a move
    [H(6)]: [["r1", A, 100], ["r2", A, 100]] }) },
  12: { rates: rates(12), mach: mach({ [H(1)]: [["a1", A, 100], ["n1", B, 60], ["n2", B, 60], ["b1", B, 50]], [H(2)]: [["y1", B, 110], ["y2", B, 110]], [H(5)]: [["s1", A, 80]] }) },
  13: { rates: rates(13), mach: mach({ [H(1)]: [["a1", A, 100], ["n1", B, 60], ["n2", B, 60], ["b1", B, 50]], [H(2)]: [["y1", B, 110], ["y2", B, 110]], [H(5)]: [["s1", A, 80]] }) },
  // three epochs on: host 1's moved machines are still there; host 2 gave them new names
  14: { rates: rates(14), mach: mach({ [H(1)]: [["a1", A, 100], ["n1", B, 70], ["n2", B, 70], ["b1", B, 50]], [H(2)]: [["w1", B, 110], ["w2", B, 110]], [H(5)]: [["s1", A, 80]] }) },
  // an epoch whose machines were not read: nothing is made of the gap on either side of it
  16: { rates: rates(16), mach: mach({ [H(1)]: [["c1", C, 100]] }) }
};
const moves = O.modelMoves(epochs);
const of = (n, list = moves) => list.filter((x) => x.h === O.markOf(H(n)));
check("machines gone from one model and as many new ones on another: a move of that many", of(1).length === 1 && of(1)[0].n === 2 && of(1)[0].from === "model-a" && of(1)[0].to === "model-b" && of(1)[0].e === 11, of(1));
check("\"had they stayed\" is their work before at the old model's rate in the epoch of the move; \"after\" is what they count for on the new one", of(1)[0].stay === 200 && of(1)[0].after === 180, of(1)[0]);
check("three epochs on, where every moved machine is still listed under its name on the new model", of(1)[0].ls === 200 && of(1)[0].la === 280, of(1)[0]);
check("a host that gave every machine a new name as it moved them is a move too, and cannot be followed three epochs on", of(2).length === 1 && of(2)[0].n === 2 && of(2)[0].stay === 400 && of(2)[0].after === 330 && of(2)[0].ls === null && of(2)[0].la === null, of(2));
check("more new machines than gone ones is not counted as a move", of(3).length === 0, of(3));
check("machines gone from two models at once are not counted as a move", of(4).length === 0, of(4));
check("a machine that kept its name and changed model is a move of one", of(5).length === 1 && of(5)[0].n === 1 && of(5)[0].from === "model-c" && of(5)[0].to === "model-a" && of(5)[0].stay === 50 && of(5)[0].after === 80, of(5));
check("new names on the same model are not a move", of(6).length === 0, of(6));
check("nothing is made of two epochs that are not next to each other", !moves.some((x) => x.e === 16), moves.filter((x) => x.e === 16));
check("hosts are kept as a mark, never by address", moves.length > 0 && moves.every((x) => /^[0-9a-f]{12}$/.test(x.h)) && !JSON.stringify(moves).includes("gonka1"));
check("no rate for a model in that epoch: no figure is made up", O.modelMoves({ 10: { rates: {}, mach: epochs[10].mach }, 11: { rates: {}, mach: epochs[11].mach } }).length === 0);

/* ---- the records of what machines reported, made up ---- */
const HW = "8× NVIDIA H100 80GB HBM3 | 80GB";
const m = (v, w, more) => ({ model: A, hw: HW, gpus: 8, v, w, seen: 1, st: { INFERENCE: 1 }, last: "INFERENCE", ...(more || {}) });
const rec = (e, hosts) => ({ epoch: e, readings: 1, times: [], hosts: Object.fromEntries(Object.entries(hosts).map(([a, ms]) => [a, { w: 1, live: [], m: ms }])) });
const records = {
  20: rec(20, { [H(1)]: { g1: m("1.0", 1000), g2: m("1.0", 1000), g3: m("1.0", 1000), g4: m("1.0", 1000) }, [H(2)]: { h1: m("1.0", 2000), h2: m("1.0", 0) }, [H(3)]: { j1: m("1.0", 500) }, [H(4)]: { u1: m("unknown", 900), u2: m("1.0", 900) } }),
  21: rec(21, {
    // host 1: three machines to 2.0 (one of them on other hardware now: not the same machine doing the same job), one stays
    [H(1)]: { g1: m("2.0", 1000), g2: m("2.0", 990), g3: m("2.0", 1000, { hw: "4× NVIDIA H100 80GB HBM3 | 80GB" }), g4: m("1.0", 1000) },
    // host 2: one to 2.0; the other proved nothing before the change, so there is nothing to set it against
    [H(2)]: { h1: m("2.0", 2000), h2: m("2.0", 0) },
    [H(3)]: { j1: m("2.0", 500) },
    [H(4)]: { u1: m("2.0", 900), u2: m("1.0", 900, { model: B }) } }),
  22: rec(22, {
    [H(1)]: { g1: m("2.0", 1300), g2: m("2.0", 0), g3: m("2.0", 1000, { hw: "4× NVIDIA H100 80GB HBM3 | 80GB" }), g4: m("1.0", 1000) },
    [H(2)]: { h1: m("2.0", 2400), h2: m("2.0", 0) },
    // host 3: back to 1.0 the epoch after: its Proof of Compute on 2.0 cannot be told apart
    [H(3)]: { j1: m("1.0", 500) },
    [H(4)]: { u1: m("2.0", 900), u2: m("1.0", 900, { model: B }) } })
};
const kindOf = (hw) => (/H100/.test(hw) ? "H100" : "");
const soft = O.softwareChanges(records, kindOf);
const sOf = (n, list = soft) => list.filter((x) => x.h === O.markOf(H(n)));
check("a software change is counted on a machine that kept its name, its model and its reported hardware", sOf(1).length === 1 && sOf(1)[0].n === 2 && sOf(1)[0].a === "1.0" && sOf(1)[0].b === "2.0" && sOf(1)[0].g === "H100" && sOf(1)[0].m === "model-a" && sOf(1)[0].e === 21, sOf(1));
check("it is judged on the Proof of Compute after the change, set against the one before it", sOf(1)[0].k === 1 && sOf(1)[0].w0 === 1000 && sOf(1)[0].w1 === 1300, sOf(1)[0]);
check("a machine that proved nothing afterwards is counted apart, and kept out of the work before and after", sOf(1)[0].z === 1, sOf(1)[0]);
check("a machine that proved nothing before the change is not counted", sOf(2).length === 1 && sOf(2)[0].n === 1 && sOf(2)[0].w0 === 2000 && sOf(2)[0].w1 === 2400, sOf(2));
check("a machine that changed back before its next Proof of Compute: counted as changed, with no result; and changing back is a change of its own", sOf(3).length === 2 && sOf(3)[0].n === 1 && sOf(3)[0].k === 0 && sOf(3)[0].z === 0 && sOf(3)[0].p === 0 && sOf(3)[1].p === 1 && sOf(3)[1].a === "2.0" && sOf(3)[1].b === "1.0" && sOf(3)[1].e === 22, sOf(3));
check("\"unknown\" is not a version, and a machine on another model is not the same machine doing the same job", sOf(4).length === 0, sOf(4));
check("a machine whose hardware cannot be named is left out", O.softwareChanges(records, () => "").length === 0);
check("with only the epoch of the change on record, the change waits", (() => { const s = O.softwareChanges({ 20: records[20], 21: records[21] }, kindOf); return s.length > 0 && s.every((x) => x.k === 0 && x.z === 0 && x.p === x.n); })());

/* ---- one node's table ---- */
const others = O.collect({ epochs, records, kindOf });
check("collect: the moves, the software changes, and the epochs they were looked for in", others.moves.length === 3 && others.soft.length === 4 && others.epochs[0] === 10 && others.epochs[1] === 16 && others.softFrom === 20 && others.softTo === 22, others);
const NOBODY = "gonka1nobody";
const t1 = O.forHost(others, NOBODY, { models: ["model-a"], runs: [["H100", "model-a", "1.0", 6]] });
const mv = t1.rows.find((r) => r.kind === "model"), sw = t1.rows.find((r) => r.kind === "soft");
check("a move two hosts made is given a result: one counted for less, one for less still", !!mv && mv.from === "model-a" && mv.to === "model-b" && mv.hosts === 2 && mv.machines === 4 && mv.less === 2 && mv.more === 0 && mv.same === 0 && Math.abs(mv.lo - (330 / 400 - 1)) < 1e-9 && Math.abs(mv.hi - (180 / 200 - 1)) < 1e-9, mv);
check("three epochs on needs two hosts that can still be followed, or it says nothing", mv.later === null, mv.later);
check("what only one host did is left out and counted: one move, one software change", !t1.rows.some((r) => r.from === "model-c" || r.from === "2.0") && t1.single === 2, t1);
check("a software change two hosts made: more at both, on the machines that proved work both times", !!sw && sw.hosts === 2 && sw.machines === 2 && sw.more === 2 && sw.nothing === 1 && Math.abs(sw.lo - 0.2) < 1e-9 && Math.abs(sw.hi - 0.3) < 1e-9 && sw.kinds[0][0] === "H100" && sw.kinds[0][1] === 2, sw);
check("like this node: it runs the model they moved from; its machines of that kind report the software they changed from", mv.yours === "runs" && sw.yours === "same" && sw.gpu === "H100", [mv.yours, sw.yours]);
check("the changes like this node's come first", t1.rows[0].yours !== "" && t1.rows.every((r, i) => i === 0 || !(r.yours && !t1.rows[i - 1].yours)));
const t2 = O.forHost(others, NOBODY, { models: ["model-b"], runs: [["H100", "model-a", "2.0", 6]] });
check("a node that runs another model, on the newer software: not marked as alike, and told its machines report the newer one", t2.rows.find((r) => r.kind === "model").yours === "" && t2.rows.find((r) => r.kind === "soft").yours === "has");
const mine = O.forHost(others, H(1), { models: ["model-a", "model-b"], runs: [] });
check("the node being looked at is never one of its own \"others\": with it taken out, one host is left, and one host is not proof", mine.rows.length === 0 && mine.single === 4, mine);
check("a change that waits is said to wait", (() => { const w = O.forHost(O.collect({ epochs: {}, records: { 20: records[20], 21: records[21] }, kindOf }), NOBODY, null); return w && w.rows.length === 0 && w.waiting === 1; })());
check("nothing kept yet: no table", O.forHost(O.collect({ epochs: {}, records: {}, kindOf }), NOBODY, null) === null && O.forHost(null, NOBODY, null) === null);
check("within 5% either way is about the same", O.judge(1.04) === 0 && O.judge(0.96) === 0 && O.judge(1.05) === 1 && O.judge(0.95) === -1);
// three hosts, so "three epochs on" and the middle host can be said
const three = { moves: [1, 2, 3].map((n) => ({ e: 30 + n, h: O.markOf(H(n)), from: "model-a", to: "model-b", n: 2, stay: 100, after: 100 + 20 * n, ls: n < 3 ? 100 : null, la: n < 3 ? 90 + 20 * n : null })), soft: [], epochs: [30, 40], softFrom: null, softTo: null };
const t3 = O.forHost(three, NOBODY, { models: [] }).rows[0];
check("three hosts: the lowest, the middle and the highest; and three epochs on at the two that can still be followed", t3.hosts === 3 && Math.abs(t3.lo - 0.2) < 1e-9 && Math.abs(t3.mid - 0.4) < 1e-9 && Math.abs(t3.hi - 0.6) < 1e-9 && t3.later.hosts === 2 && t3.later.more === 2 && t3.first === 31 && t3.last === 33, t3);

/* ---- what was counted earlier and is carried with the program ---- */
const shipped = { epochs: [18, 21], soft: [{ e: 21, h: O.markOf(H(1)), g: "H100", m: "model-a", a: "1.0", b: "2.0", n: 2, k: 0, z: 0, w0: 0, w1: 0 }, { e: 19, h: O.markOf(H(7)), g: "H100", m: "model-a", a: "0.9", b: "1.0", n: 4, k: 4, z: 0, w0: 4000, w1: 4100 }] };
const both = O.collect({ epochs: {}, records, kindOf, shipped });
check("carried and counted here: the same change is taken once, the fuller count stands, and the rest is added", both.soft.length === 5 && both.soft.find((x) => x.e === 21 && x.h === O.markOf(H(1))).k === 1 && both.soft.some((x) => x.e === 19) && both.softFrom === 18 && both.softTo === 22, both.soft);
const seen = (() => { try { return require("../src/services/others-seen.json"); } catch (_) { return null; } })();
// No such file is carried today (the program then counts only from what this computer recorded itself). If one is ever carried, it must hold counts only.
check("a file carried with the program, if there is one, holds counts only: no address, no machine name", !seen || (Array.isArray(seen.soft) && seen.soft.length > 0 && !JSON.stringify(seen).includes("gonka1") && seen.soft.every((x) => /^[0-9a-f]{12}$/.test(x.h) && Object.keys(x).sort().join() === "a,b,e,g,h,k,m,n,p,w0,w1,z")), seen && seen.soft[0]);

/* ---- the records, written down ---- */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-check-others-"));
try {
  const reading = (at, extra) => ({ epoch: 50, at, hosts: { [H(1)]: { w: 5, live: { requests: 10, missed: 1, confirmation: 1 }, machines: [{ id: "g1", status: "INFERENCE", v: "1.0", model: A, w: 1000, gpus: 8, hw: HW }] } }, ...(extra || {}) });
  const f1 = R.keep(dir, reading("2026-12-02T10:00:00Z", { again: [{ h: "900", n: 0, at: null, raw: {}, kept: { [H(1)]: ["g1"] } }] }));
  check("a reading is written down in the one format: the machine, its software, its work, its status", f1 && f1.readings === 1 && f1.hosts[H(1)].m.g1.v === "1.0" && f1.hosts[H(1)].m.g1.w === 1000 && f1.hosts[H(1)].m.g1.last === "INFERENCE" && f1.hosts[H(1)].live.length === 1, f1);
  const f2 = R.keep(dir, reading("2026-12-02T10:20:00Z", { again: [{ h: "950", n: 1, at: null, raw: {}, kept: {} }] }));
  check("a reading minutes after the last one adds no reading, and its re-measurements are still kept", f2.readings === 1 && Object.keys(f2.again).length === 2, f2 && [f2.readings, Object.keys(f2.again || {})]);
  const f3 = R.keep(dir, reading("2026-12-02T11:30:00Z"));
  check("an hour later it is a second reading of the same epoch", f3.readings === 2 && f3.hosts[H(1)].m.g1.seen === 2);
  const kept = R.keptOf(dir, 50);
  check("the machines kept serving in a re-measurement, as written down: a list for each, also an empty one", JSON.stringify(kept["900"]) === JSON.stringify([`${H(1)}|g1`]) && Array.isArray(kept["950"]) && kept["950"].length === 0 && kept["999"] === undefined, kept);
  const file = { epoch: 51, readings: 1, times: [], hosts: {}, again: { 7: { n: 0, at: null, raw: {}, kept: null } } };
  R.foldAgain(file, [{ h: "7", n: 0, at: "2026-12-02T12:00:00Z", raw: { [H(1)]: { g1: 5 } }, kept: { [H(1)]: ["g1"] } }]);
  check("what an earlier writer left out of a re-measurement is added: the readings, the time, the machines kept serving", file.again[7].raw[H(1)].g1 === 5 && file.again[7].at && file.again[7].kept[H(1)][0] === "g1");
  R.keep(dir, { epoch: 51, at: "2026-12-03T10:00:00Z", hosts: {} });
  R.keep(dir, { epoch: 52, at: "2026-12-04T10:00:00Z", hosts: {} }, { most: 2 });
  check("only the newest epochs are kept", JSON.stringify(R.epochsIn(dir)) === "[51,52]", R.epochsIn(dir));
  check("load: every epoch the folder holds, and a file that is not a record is passed over", (() => { fs.writeFileSync(path.join(dir, "53.json"), "not a record"); const all = R.load(dir); return Object.keys(all).join() === "51,52" && all[51].epoch === 51; })());
  check("keeping records never gets in the way: a folder that cannot be written gives null, not an error", R.keep(path.join(dir, "53.json", "x"), reading("2026-12-02T10:00:00Z")) === null && R.keep("", reading("2026-12-02T10:00:00Z")) === null);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

/* ---- the screen: the table is no longer shown ----
   2026-12-06: "i dont really understand it and it does not look very helpful because multiple things there are actually
   worse and not really accurate". The changes other hosts make are still noticed by the service (the checks above);
   neither the card nor the folder's text shows them. */
const W = require("../folder/program/words").load(path.join(__dirname, ".."));
const src = (...p) => fs.readFileSync(path.join(__dirname, "..", ...p), "utf8");
check("the card and the folder's text no longer carry \"What worked for others\"", typeof W.chkOthersWords === "undefined" && typeof W.chkOthersHtml === "undefined"
  && !/What worked for others|chkOthers/.test(src("renderer", "checkup.js")) && !/What worked for others|chkOthers/.test(src("folder", "program", "gnot.js")));
check("…and no step on the list points at a table that is not there", (() => {
  const d = { checkup: { others: t1 }, standing: {} };
  return !W.chkDo({ kind: "model", from: "model-a", to: "model-b" }, d, true).some((x) => /worked for others/i.test(x));
})());

console.log(`check-others: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
