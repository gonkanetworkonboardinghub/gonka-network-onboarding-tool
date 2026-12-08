/**
 * check-restart.js — "Before a restart" (src/services/restart.js). Off the Checkup card since 2026-12-07; the
 * service is kept, and one of its parts is still in use (which machines a node lists now).
 *
 *   node scripts/check-restart.js
 *
 * What is checked:
 *   - how many times an epoch the network measured again is counted, and nothing else is read from those records:
 *     never when it measured (the planner must not name a moment at which the network would not);
 *   - the chance that a restart meets a re-measurement grows with its length and with how often the network
 *     measures, and is the plain share of the epoch for one re-measurement;
 *   - a machine's part of the node, what a re-measurement during its restart costs, and when that is the whole epoch
 *     (the rest of the node under half of its weight: the same line as everywhere else);
 *   - where the epoch stands for a restart begun now: two to three hours before a Proof of Compute is what is
 *     recommended; under two hours there is not much time and the choice is the person's;
 *   - the card no longer has the section, and the node's view no longer plans one.
 */
const fs = require("fs");
const path = require("path");
const R = require("../src/services/restart");
const { LINES } = require("../src/services/checkup");
const Words = require("../folder/program/words");

let pass = 0, fail = 0;
const check = (what, ok, got) => { if (ok) pass++; else { fail++; console.log("FAILED: " + what + (got !== undefined ? "\n   got: " + JSON.stringify(got) : "")); } };
const near = (a, b, by = 1e-9) => Math.abs(a - b) <= by;

/* ---- how often the network measured ---- */
const ev = (n) => Array.from({ length: n }, (_, i) => [i, 1000 + i, "2026-11-29T14:23:56.434Z"]);
const epochs = {};
[4, 4, 3, 6, 1, 8].forEach((n, i) => { epochs[470 + i] = { mach: { ev: ev(n) } }; });
epochs[476] = {};                                   // its machines not read yet
const window6 = [476, 475, 474, 473, 472, 471, 470];
const ag = R.again(epochs, window6);
check("again: the epochs whose machines were read are counted, the others left out", ag && ag.epochs === 6 && near(ag.mean, 26 / 6) && ag.least === 1 && ag.most === 8, ag);
check("again: with fewer than five such epochs there is no average to speak of", R.again(epochs, [470, 471, 472, 473]) === null);
check("again: nothing to read gives null", R.again(null, window6) === null && R.again({}, []) === null);
const src = fs.readFileSync(path.join(__dirname, "..", "src", "services", "restart.js"), "utf8");
check("the planner reads how many times the network measured, never when", !/\.ev\[/.test(src) && !/trigger|height|getHours|getUTCHours|Date\.parse|new Date/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), null);

/* ---- the chance ---- */
check("chance: one re-measurement an epoch is the plain share of the epoch, with its three minutes", near(R.chance(12, 1, 1440), 15 / 1440), R.chance(12, 1, 1440));
check("chance: longer is more, and more re-measurements are more", R.chance(30, 4, 1440) > R.chance(15, 4, 1440) && R.chance(15, 6, 1440) > R.chance(15, 4, 1440));
check("chance: four re-measurements, fifteen minutes, a day-long epoch: about 1 in 20", near(R.chance(15, 4, 1440), 1 - Math.pow(1 - 18 / 1440, 4)) && Math.round(1 / R.chance(15, 4, 1440)) === 20, R.chance(15, 4, 1440));
check("chance: a stop as long as the epoch is certain to be measured", R.chance(2000, 3, 1440) === 1);
check("chance: nothing known gives null, never a made-up figure", R.chance(15, 0, 1440) === null && R.chance(0, 4, 1440) === null && R.chance(15, 4, 0) === null);

/* ---- a machine's part of the node ---- */
const ps = R.parts([{ id: "b", model: "M1", weight: 300 }, { id: "a", model: "M1", weight: 300 }, { id: "c", model: "M2", weight: 400 }, { id: "off", model: "M1", weight: 0 }]);
check("parts: the largest first, by name where equal, a machine with no weight left out", JSON.stringify(ps) === JSON.stringify([["c", "M2", 0.4], ["a", "M1", 0.3], ["b", "M1", 0.3]]), ps);
check("parts: nothing counted gives an empty list", R.parts([{ id: "x", model: "M", weight: 0 }]).length === 0 && R.parts([]).length === 0 && R.parts(null).length === 0);

/* ---- the plan ---- */
const plan = R.plan({ machines: ps, idle: 1, atStake: 10000, again: { epochs: 30, mean: 4, least: 1, most: 8 }, epochHours: 24 });
check("plan: a re-measurement during a machine's restart costs its part of the epoch", plan.machines[0].gnk === 4000 && !plan.machines[0].whole && plan.machines[1].gnk === 3000, plan.machines);
check("plan: how many of its largest machines, down together, put it under the line", plan.half === 2 && !plan.one, plan.half);
check("plan: the chance for 5, 15, 30 and 60 minutes, growing", plan.odds.length === 4 && plan.odds.map((x) => x[0]).join() === "5,15,30,60" && plan.odds.every((x, i, a) => !i || x[1] > a[i - 1][1]), plan.odds);
check("plan: machines not counted this epoch are carried, and what is at stake", plan.idle === 1 && plan.atStake === 10000 && plan.check === 3);
const big = R.plan({ machines: [["big", "M", 0.6], ["small", "M", 0.4]], atStake: 5000, again: null, epochHours: 24 });
check("plan: a machine that carries over half of the node costs the whole epoch", big.machines[0].whole && big.machines[0].gnk === 5000 && !big.machines[1].whole && big.machines[1].gnk === 2000 && big.half === 1, big);
check("plan: without the network's count there are no odds, and the rest still stands", big.odds.length === 0 && big.again === null);
const halfHalf = R.plan({ machines: [["a", "M", 0.5], ["b", "M", 0.5]], atStake: 1000, epochHours: 24 });
check("plan: exactly half left is still paid: the line is under half, as everywhere else", LINES.confirmation === 0.5 && !halfHalf.machines[0].whole && halfHalf.machines[0].gnk === 500 && halfHalf.half === 2, halfHalf);
const single = R.plan({ machines: [["only", "M", 1]], atStake: 800, epochHours: 24 });
check("plan: a node with one machine risks the whole epoch", single.one && single.machines[0].whole && single.machines[0].gnk === 800 && single.half === 1, single);
check("plan: no machines counted, no plan", R.plan({ machines: [], atStake: 100 }) === null && R.plan({}) === null && R.plan() === null);

/* ---- where the epoch stands ---- */
check("timing: while the network measures, not now", R.timing({ secondsToPoc: 50000, measuring: true, phase: "Inference" }) === "measuring");
check("timing: during a Proof of Compute, not now", R.timing({ secondsToPoc: 0, phase: "PoCGenerate" }) === "poc" && R.timing({ secondsToPoc: 100, phase: "PoCValidate" }) === "poc");
check("timing: under two hours there is not much time", R.timing({ secondsToPoc: 7199, phase: "Inference" }) === "under2");
check("timing: two to three hours is the recommended time", R.timing({ secondsToPoc: 7200, phase: "Inference" }) === "window" && R.timing({ secondsToPoc: 10800, phase: "Inference" }) === "window");
check("timing: more than three hours, there is time", R.timing({ secondsToPoc: 10801, phase: "Inference" }) === "time");
check("timing: an unknown clock says nothing", R.timing({ phase: "Inference" }) === "" && R.timing() === "");

/* ---- off the card ---- */
// Taken off the Checkup on 2026-12-07 (it confused more than it helped). What a machine's part of the node is stays
// in use (checkup-build.js mnow: which machines the node lists now); the planner above is kept, and is not shown.
const W = Words.load(path.join(__dirname, ".."));
check("the card has no \"Planning a restart?\" section, and no words for one", typeof W.chkRestartWords === "undefined" && typeof W.chkRestartHtml === "undefined"
  && !/Planning a restart/.test(fs.readFileSync(path.join(__dirname, "..", "renderer", "checkup.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")));
check("the node's view does not plan one", !/Restart\.plan|require\("\.\/restart"\)/.test(fs.readFileSync(path.join(__dirname, "..", "src", "services", "monitor.js"), "utf8")));

console.log(`check-restart: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
