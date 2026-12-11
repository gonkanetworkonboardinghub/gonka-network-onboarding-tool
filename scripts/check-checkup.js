/**
 * check-checkup.js — does the Checkup's arithmetic hold?
 *
 *   node scripts/check-checkup.js
 *
 * No network: made-up epochs go through the same functions the data job and
 * the app use (src/services/checkup.js).
 */
const C = require("../src/services/checkup");

let ok = 0, bad = 0;
const near = (a, b) => Math.abs(a - b) < 1e-6;
function check(name, pass, detail) {
  if (pass) ok++; else { bad++; console.log(`FAIL  ${name}${detail !== undefined ? "\n   " + JSON.stringify(detail) : ""}`); }
}
// an epoch that mints 1,000 GNK among hosts weighing 10,000 in all; this host weighs 1,000 (worth 100 GNK)
const row = (over) => ({ e: 100, minted: 1000, all: 10000, w: 1000, cw: 1000, paid: 100, requests: 1000, missed: 0, reason: "", claimed: true, ...over });

// ---- one host in one epoch ----
let d = C.split(row({}));
check("paid in full: nothing missed", near(d.full, 100) && near(d.paid, 100) && near(d.cut, 0) && near(d.fees, 0) && near(d.received, 0) && d.cause === null && !d.close, d);

d = C.split(row({ cw: 900, paid: 81 }));      // confirmed 10% lower, then 10% fees: 100 → 90 → 81
check("confirmed lower, then fees: the two parts", near(d.cut, 10) && near(d.fees, 9) && near(d.received, 0), d);
check("the parts add up to what was missed", near(d.full - d.paid, d.cut + d.fees), d);

d = C.split(row({ paid: 130 }));              // paid more than its weight was worth: it received fees
check("paid over its weight: fees received, none paid", near(d.received, 30) && near(d.fees, 0) && near(d.cut, 0), d);

d = C.split(row({ cw: 300, paid: 0, reason: "failed_confirmation_poc" }));
check("failed confirmation: the whole epoch is lost", d.cause === "confirmation" && near(d.lost, 100) && near(d.cut, 0) && near(d.ratio, 0.3), d);

d = C.split(row({ paid: 0, requests: 800, missed: 200 }));
check("too many requests missed: the whole epoch is lost", d.cause === "missed" && near(d.lost, 100) && near(d.missed, 0.2), d);

d = C.split(row({ paid: 0, claimed: false }));
check("nothing paid, not claimed, nothing explains it: not judged yet", d === null, d);

d = C.split(row({ paid: 0, claimed: true }));
check("nothing paid and claimed: lost, cause not in the records", d && d.cause === "other" && near(d.lost, 100), d);

d = C.split(row({ cw: 600, paid: 60 }));
check("paid, but confirmed at 60%: a close call", d.close === true && d.cause === null, d);
d = C.split(row({ requests: 920, missed: 80 }));
check("paid, but 8% of requests missed: a close call", d.close === true, d);

// ---- a host's epochs added up ----
const window = [110, 109, 108, 107, 106, 105, 104, 103, 102, 101];        // newest first
const days = [
  C.split(row({ e: 110, cw: 900, paid: 81 })),                           // cut 10, fees 9
  C.split(row({ e: 109 })),                                              // clean
  C.split(row({ e: 105, cw: 0, paid: 0, reason: "failed_confirmation_poc" })),   // lost 100
  C.split(row({ e: 101, paid: 95 }))                                     // fees 5
];
const s = C.summarize(days, window, 20);
check("added up: made, lost, cut, fees", near(s.made, 276) && near(s.lost, 100) && near(s.confirmCut, 10) && near(s.feesPaid, 14) && s.epochs === 4, s);
check("made + lost + cut + fees = what its weight was worth", near(s.made + s.lost + s.confirmCut + s.feesPaid - s.feesReceived, s.worth), s);
check("lost epochs are listed, newest first", s.zero.length === 1 && s.zero[0].e === 105 && s.zero[0].cause === "confirmation", s.zero);
const w7 = s.windows[0];                       // the last 7 epochs: 110…104 → epochs 110, 109, 105
check("fixed 7 epochs ago: only the epochs it took part in since", w7.in === 3 && near(w7.made, 181) && near(w7.lost, 100) && near(w7.cut, 10) && near(w7.fees, 9) && near(w7.rough, 60), w7);
const w30 = s.windows[2];                      // a window longer than the record: everything
check("a window longer than the record takes everything there is", w30.in === 4 && near(w30.fees, 14), w30);

// ---- this epoch so far ----
check("clear of both lines", C.live({ requests: 5000, missed: 20, confirmation: 1 }).level === 0);
let l = C.live({ requests: 850, missed: 150, confirmation: 1 });
check("15% of requests missed: over the line", l.level === 2 && l.flags[0].code === "missed" && near(l.flags[0].share, 0.15), l);
l = C.live({ requests: 930, missed: 70, confirmation: 1 });
check("7% of requests missed: close", l.level === 1 && l.flags[0].code === "missed", l);
check("a share of very few requests is not flagged", C.live({ requests: 8, missed: 4, confirmation: 1 }).level === 0);
l = C.live({ requests: 0, missed: 0, confirmation: 0 });
check("weight confirmed at nothing: over the line", l.level === 2 && l.flags[0].code === "confirmation", l);
check("weight confirmed at 60%: close", C.live({ requests: 0, missed: 0, confirmation: 0.6 }).level === 1);
check("confirmation unknown is not flagged", C.live({ requests: 0, missed: 0, confirmation: null }).level === 0);
l = C.live({ requests: 0, missed: 0, confirmation: 0, leftOut: "failed_confirmation_poc" });
check("already left out of the epoch: said once, as lost", l.level === 3 && l.flags.length === 1 && l.flags[0].code === "left-out" && l.flags[0].reason === "failed_confirmation_poc", l);
check("no record at all: nothing to say", C.live(null) === null);

// ---- the to-do list ----
const host = { ...s, fullDay: 100, moves: [{ kind: "fees", gnkDay: 9, size: 9 }, { kind: "down", gnkDay: 40, size: 40 }, { kind: "model", gnkDay: null, perGpuDay: 3, fits: 8, size: 24 }] };
let list = C.todo(host, null);
check("biggest first: by GNK per epoch", list.map((m) => m.kind).join(",") === "down,lost,model,fees,confirm", list.map((m) => [m.kind, m.size]));
list = C.todo(host, C.live({ requests: 850, missed: 150, confirmation: 1 }));
check("an epoch being lost now comes first, with what is at stake", list[0].kind === "live-missed" && list[0].atStake === 100 && list[0].level === 2, list[0]);
check("every thing has a key to be marked by", list.every((m) => typeof m.key === "string" && m.key.length > 0), list.map((m) => m.key));
check("could add: the moves with a figure, never a model move", near(C.couldAdd(host), 49));
check("a host with nothing found has an empty list", C.todo({ epochs: 30, zero: [], lost: 0, confirmCut: 0, paidWorth: 3000, moves: [] }, C.live({ requests: 9000, missed: 9, confirmation: 1 })).length === 0);
check("a cut under 1% of its pay is not worth a line", !C.todo({ epochs: 30, zero: [], lost: 0, confirmCut: 20, paidWorth: 3000, moves: [] }, null).some((m) => m.kind === "confirm"));

// ---- measured again, machine by machine ----
// a network of 12 machines of 1,000 each; host "me" has four of them; this re-measurement reads 10% under the start for everyone
const allM = [];
for (let i = 0; i < 8; i++) allM.push({ host: "other", id: "o" + i, w: 1000, eff: 300 });
for (const id of ["a", "b", "c", "d"]) allM.push({ host: "me", id, w: 1000, eff: 300 });
const rawOf = (over) => { const r = {}; for (const x of allM) r[`${x.host}|${x.id}`] = 900; return { ...r, ...over }; };
let rm = C.remeasured("me", allM, [{ n: 0, height: 10, raw: rawOf({}), kept: [] }]);
check("every machine did as the network's middle machine: nothing flagged", rm.flagged.length === 0 && rm.events[0].held === 4 && near(rm.worst, 0), rm);
rm = C.remeasured("me", allM, [{ n: 0, height: 10, raw: rawOf({ "me|b": 720 }), kept: [] }]);
check("a machine 20% under the middle is low, and sized", rm.flagged.length === 1 && rm.flagged[0].id === "b" && rm.flagged[0].got[0].state === "low" && near(rm.flagged[0].got[0].rel, 0.8) && near(rm.events[0].short, 0.05), rm);
rm = C.remeasured("me", allM, [{ n: 0, height: 10, raw: rawOf({ "me|b": 830 }), kept: [] }]);
check("8% under the middle is inside the chain's tolerance: held", rm.flagged.length === 0 && rm.events[0].held === 4, rm.events);
rm = C.remeasured("me", allM, [{ n: 0, height: 10, raw: rawOf({ "me|c": 0, "me|d": 0 }), kept: ["me|c"] }]);
check("no reading: kept serving counts in full, not kept counts as nothing", rm.events[0].kept === 1 && rm.events[0].none === 1 && rm.flagged.length === 1 && rm.flagged[0].id === "d" && near(rm.events[0].short, 0.25), rm);
rm = C.remeasured("me", allM, [{ n: 0, height: 10, raw: rawOf({ "me|c": 0 }), kept: null }]);
check("no reading and the chain no longer says why: unknown, never called missing", rm.flagged.length === 0 && rm.unknown.join() === "c" && rm.events[0].unknown === 1 && near(rm.events[0].short, 0), rm);
rm = C.remeasured("me", allM, [{ n: 0, height: 10, raw: rawOf({}), kept: [] }, { n: 1, height: 20, raw: rawOf({ "me|a": 450 }), kept: [] }]);
check("two re-measurements: the worst one is the one that counts", rm.events.length === 2 && near(rm.events[0].short, 0) && near(rm.events[1].short, 0.125) && near(rm.worst, 0.125) && rm.flagged[0].got.length === 2, rm);
rm = C.remeasured("me", allM.slice(8), [{ n: 0, height: 10, raw: { "me|a": 900, "me|b": 500 }, kept: [] }]);
check("too few machines measured to call a middle: nobody is called low", rm.events[0].judged === false && rm.events[0].low === 0, rm.events);

// ---- before and after ----
// Before: it kept 80% of what its weight was worth (made 800 of 1,000). Its machines proved 1,000 on model "m".
const base = C.baseline({ epochs: 10, worth: 1000, made: 800, paidWorth: 900, confirmCut: 45, feesPaid: 85.5, zero: [{ e: 3 }], work: { m: 1000 } }, { from: 1, to: 10 });
check("the day it starts: what it kept, lost, was cut and paid in fees before", near(base.keep, 0.8) && base.lostTimes === 1 && near(base.cutShare, 0.05) && near(base.feeShare, 0.1) && base.work.m === 1000, base);
// Each epoch mints 1,000 GNK among hosts weighing 10,000; the model's rate is 1.
const eps = { 12: { minted: 1000, all: 10000, rates: { m: 1 } }, 13: { minted: 1000, all: 10000, rates: { m: 1 } } };
check("no epoch has finished since: nothing to compare yet", C.since({ epoch: 11, base }, { days: [[11, 80, 0, 5, 9, 1000]] }, eps).epochs === 0);
// same weight as before (1,000 of 10,000 = worth 100), but now paid in full: it keeps 100% instead of 80%
let sn = C.since({ epoch: 11, base }, { days: [[11, 80, 0, 5, 9, 1000], [12, 100, 0, 0, 0, 1000], [13, 100, 0, 0, 0, 1000]] }, eps);
check("same machines, keeps everything now: all of it comes from keeping more", sn.epochs === 2 && near(sn.made, 200) && near(sn.without, 160) && near(sn.brought, 40) && near(sn.fromWeight, 0) && near(sn.fromKeeping, 40) && near(sn.keepSince, 1), sn);
// machines now prove 2,000 (its weight is 2,000 of 11,000 = worth 181.8), and it still keeps 80%
sn = C.since({ epoch: 11, base }, { days: [[12, 145.4545, 0, 0, 0, 2000]] }, { 12: { minted: 1000, all: 11000, rates: { m: 1 } } });
check("machines prove twice as much, keeps the same share: all of it comes from weight", near(sn.without, 80) && Math.abs(sn.brought - 65.4545) < 1e-3 && Math.abs(sn.fromWeight - 65.4545) < 1e-3 && Math.abs(sn.fromKeeping) < 1e-3, sn);
check("the two parts add up to what the changes brought", near(sn.fromWeight + sn.fromKeeping, sn.brought), sn);
// A host that is paid fees by other hosts: paid 1,090 on a weight worth 1,000, with 20 missed. Measured against its
// worth alone that read "109 for every 100" (seen 2026-12-07). What is shown is a part of paid + missed: 1,090 of 1,110.
const rich = C.baseline({ epochs: 10, worth: 1000, made: 1090, paidWorth: 1000, lost: 0, confirmCut: 15, feesPaid: 5, feesReceived: 110, zero: [], work: { m: 1000 } }, { from: 1, to: 10 });
check("a host paid fees by other hosts: what it was paid is a part of paid + missed, never over 100%", rich.keep > 1 && near(rich.paidShare, 1090 / 1110) && rich.paidShare <= 1, rich);
const snr = C.since({ epoch: 11, base: rich }, { days: [[12, 115, 0, 2, 1, 1000]] }, eps);          // paid 115 (15 of it fees from others), 3 missed
check("…and since then the same way", near(snr.keepBefore, 1090 / 1110) && near(snr.keepSince, 115 / 118) && snr.keepSince <= 1, snr);
check("…a start kept before that figure existed is held at 100%", C.since({ epoch: 11, base: { ...rich, paidShare: undefined } }, { days: [[12, 115, 0, 2, 1, 1000]] }, eps).keepBefore === 1);
check("…an epoch that paid nothing is all missed", near(C.since({ epoch: 11, base }, { days: [[12, 0, 100, 0, 0, 1000], [13, 100, 0, 0, 0, 1000]] }, eps).keepSince, 0.5));
// the model's rate halves: without the changes its weight would have halved too, so no change is credited to it
sn = C.since({ epoch: 11, base }, { days: [[12, 40.404, 0, 0, 0, 500]] }, { 12: { minted: 1000, all: 9900, rates: { m: 0.5 } } });
check("a model's rate moving is not counted as the node's doing", Math.abs(sn.brought) < 0.5 && Math.abs(sn.fromWeight) < 0.5, sn);
sn = C.since({ epoch: 11, base }, { days: [[12, 0, 100, 0, 0, 1000], [13, 90, 0, 5, 5, 1000]] }, eps);
check("an epoch lost since is counted, and what was cut and paid in fees since", sn.lostSince[0] === 1 && sn.lostSince[1] === 2 && near(sn.cutSince, 0.05) && near(sn.feeSince, 5 / 95), sn);
sn = C.since({ epoch: 11, base: { ...base, work: null } }, { days: [[12, 100, 0, 0, 0, 1000]] }, eps);
check("no record of the machines that day: only what it keeps is compared", sn.weightKnown === false && near(sn.fromWeight, 0) && near(sn.brought, 20), sn);
// the file only holds the last 30 epochs: rows compared on an earlier visit are handed back and still count
sn = C.since({ epoch: 11, base, rows: [[12, 100, 80, 100, 100, 0, 0, 0], [5, 1, 1, 1, 1, 0, 0, 0]] }, { days: [[13, 100, 0, 0, 0, 1000]] }, { 13: eps[13] });
check("epochs compared on an earlier visit stay in the total; one from before the start does not", sn.epochs === 2 && sn.from === 12 && sn.to === 13 && near(sn.made, 200) && near(sn.without, 160), sn);
sn = C.since({ epoch: 11, base, rows: [[12, 1, 1, 1, 1, 0, 0, 0]] }, { days: [[12, 100, 0, 0, 0, 1000]] }, eps);
check("a fresh reading of an epoch replaces the kept one", sn.epochs === 1 && near(sn.made, 100) && near(sn.without, 80), sn);
check("a start with nothing to compare with says nothing", C.since({ epoch: 11, base: { keep: null } }, { days: [[12, 100, 0, 0, 0, 1000]] }, eps) === null);

// ---- cause by cause ----
// Five epochs, each minting 1,000 GNK among hosts weighing 10,000. Its weight is 1,000, so each epoch is worth 100 to it.
const eps5 = Object.fromEntries([1, 2, 3, 4, 5].map((e) => [e, { minted: 1000, all: 10000 }]));
const hostD = { feeRate: 0, zero: [{ e: 3, gnk: 100, cause: "confirmation", ratio: 0.1, missed: 0 }],
  days: [[1, 93, 0, 2, 5, 1000], [2, 88, 0, 2, 10, 1000], [3, 0, 100, 0, 0, 1000], [4, 80, 0, 20, 0, 1000], [5, 98, 0, 2, 0, 1000]] };
// epoch 3 hit 8 of 20 hosts holding 60% of the weight; epoch 4 hit 1 of 20 holding 10%
const hitD = { 3: [20, 6, 2, 0.6], 4: [20, 0, 1, 0.1] };
const dt = C.detail(hostD, eps5, hitD);
check("a normal epoch is the middle of the epochs it was paid in", near(dt.normal, 0.02), dt);
check("an epoch confirmed over 5% lower is a bad one, with what it cost beyond a normal epoch", dt.bad.length === 1 && dt.bad[0].e === 4 && near(dt.bad[0].share, 0.2) && near(dt.badGnk, 20) && near(dt.badOver, 18), dt.bad);
check("a bad epoch that hit few hosts is not called network-wide", dt.bad[0].wide === "" && dt.bad[0].many === false && dt.bad[0].hitHosts === 1 && dt.bad[0].hosts === 20, dt.bad);
check("the other hosts are counted with this one left out: nobody else was hit in that epoch", dt.bad[0].others.hit === 0 && dt.bad[0].others.of === 19 && near(dt.bad[0].others.share, 0), dt.bad[0].others);
// its own 10% of the weight is left out: 60% of the network hit is (60 − 10) / 90 = 56% of the others' weight, and 7 of the other 19 hosts
check("a lost epoch says how many of the OTHER hosts were hit, and what part of them that is", dt.lost.length === 1 && dt.lost[0].lostHosts === 6 && dt.lost[0].others.hit === 7 && dt.lost[0].others.of === 19 && near(dt.lost[0].others.part, 7 / 19) && near(dt.lost[0].others.share, 0.5 / 0.9), dt.lost);
// by the NUMBER of the other hosts, not their weight: 7 of 19 is not half of the network, though those 7 held 56% of the others' weight
check("network-wide is judged by how many of the other hosts were hit, not by their weight", dt.lost[0].wide === "" && C.detail(hostD, eps5, { 3: [20, 6, 2, 0.95] }).lost[0].wide === "", dt.lost[0]);
// 10 of 19 (53%) and 9 of 19 (47%) are about half; 8 of 19 (42%) is not; 13 of 19 (68%) is most
check("about half of the other hosts or more (from 45%) is \"about half of the network\"; two thirds or more is \"most\"", C.detail(hostD, eps5, { 3: [20, 8, 3, 0.2] }).lost[0].wide === "half" && C.detail(hostD, eps5, { 3: [20, 10, 4, 0.2] }).lost[0].wide === "most" && C.detail(hostD, eps5, { 3: [20, 7, 3, 0.9] }).lost[0].wide === "half" && C.detail(hostD, eps5, { 3: [20, 6, 3, 0.9] }).lost[0].wide === "", [C.detail(hostD, eps5, { 3: [20, 7, 3, 0.9] }).lost[0].others, C.detail(hostD, eps5, { 3: [20, 6, 3, 0.9] }).lost[0].others]);
check("the network's own Checkup draws \"about half\" at the same line", (() => { const m = /const CHK_ABOUT_HALF = ([0-9.]+);/.exec(require("fs").readFileSync(require("path").join(__dirname, "..", "renderer", "checkup.js"), "utf8")); return !!m && Number(m[1]) === C.LINES.manyHosts && C.LINES.manyHosts === 0.45; })());
check("a big host's own weight no longer makes its own trouble look network-wide", (() => { const big = { ...hostD, days: hostD.days.map((x) => [x[0], x[1], x[2], x[3], x[4], 4000]) }; const r = C.detail(big, eps5, { 3: [20, 1, 0, 0.55] }).lost[0]; return r.wide === "" && r.others.hit === 0 && near(r.others.share, 0.25); })());
check("how usual it is for hosts to be hit is handed over too: the part of the hosts hit in the middle epoch", near(dt.usualHit, (8 / 20 + 1 / 20) / 2), dt.usualHit);
check("fees: in how many epochs, from when to when, their share, and that they have stopped", dt.feesEpochs === 2 && dt.feesFirst === 1 && dt.feesLast === 2 && dt.feeNow === 0 && near(dt.feesShare, 15 / 196), dt);
const dt0 = C.detail(hostD, eps5, null);
check("with no count of the hosts hit, nothing is said about them", dt0.bad[0].hosts === null && dt0.bad[0].others === null && dt0.bad[0].wide === "" && dt0.lost[0].wide === "" && dt0.usualHit === null, dt0);
// WHAT IS USUAL IS THE NETWORK'S MIDDLE HOST, not this host's own middle epoch (2026-12-06: a host confirmed 5% lower in
// most of its epochs was told that all of it was "the small cut every host sees"). Its paid epochs: 2%, 2%, 20%, 2%.
const dtU = C.detail(hostD, eps5, { ...hitD, 5: [20, 1, 2, 0.2] }, 0.01);
check("with the network's yardstick, a bad epoch costs what goes beyond the middle host's level", dtU.usualKnown === true && near(dtU.usual, 0.01) && near(dtU.normal, 0.02) && near(dtU.bad[0].over, 19) && near(dtU.badOver, 19), dtU.bad);
check("…and what its other paid epochs cost over that level is its own too: a little in many epochs", near(dtU.overSmall, 3) && dtU.smallEpochs === 3, [dtU.overSmall, dtU.smallEpochs]);
check("…a host no lower than the middle host has nothing over the usual", (() => { const x = C.detail(hostD, eps5, hitD, 0.02); return near(x.overSmall, 0) && x.smallEpochs === 0 && near(x.bad[0].over, 18); })());
check("with no yardstick given its own middle epoch stands in, and nothing small is counted", dt.usualKnown === false && near(dt.usual, 0.02) && dt.overSmall === 0 && dt.smallEpochs === 0, [dt.usual, dt.overSmall]);
check("every epoch it took part in is handed over: its worth, what its cut cost over the usual, and the other hosts hit", Object.keys(dtU.byEpoch).length === 5 && near(dtU.byEpoch[4].full, 100) && near(dtU.byEpoch[4].over, 19) && near(dtU.byEpoch[1].over, 1) && dtU.byEpoch[3].over === 0 && dtU.byEpoch[1].others === null, dtU.byEpoch);
// in an epoch it was hit itself, it is left out of the count of the others; in one it was not, every hit host is another host
check("…the other hosts hit: itself left out where it was hit, nobody left out where it was not", dtU.byEpoch[4].others.hit === 0 && dtU.byEpoch[3].others.hit === 7 && dtU.byEpoch[5].others.hit === 3 && dtU.byEpoch[5].others.of === 19 && dtU.byEpoch[5].wide === "", [dtU.byEpoch[4].others, dtU.byEpoch[5].others]);
{
  const dayOf = (cut) => [[1, 100 - cut, 0, cut, 0, 1000], [2, 100 - cut, 0, cut, 0, 1000], [3, 100 - cut, 0, cut, 0, 1000], [4, 100 - cut, 0, cut, 0, 1000], [5, 100 - cut, 0, cut, 0, 1000]];
  const three = { a: { epochs: 5, days: dayOf(0) }, b: { epochs: 5, days: dayOf(2) }, c: { epochs: 5, days: dayOf(6) }, d: { epochs: 2, days: dayOf(50).slice(0, 2) } };
  check("what is usual for the network is the middle host's middle epoch, hosts with too few epochs left out", near(C.usualOf(three, eps5), 0.02), C.usualOf(three, eps5));
  check("…and with under three hosts to go by, nothing is said to be usual", C.usualOf({ a: three.a, b: three.b }, eps5) === null && C.usualOf({}, eps5) === null);
}
// its place among the hosts: by how much of its worth it missed
const hs = { a: { epochs: 30, worth: 100, lost: 0, confirmCut: 2, feesPaid: 0 }, b: { epochs: 30, worth: 100, lost: 10, confirmCut: 5, feesPaid: 5 },
  c: { epochs: 30, worth: 100, lost: 0, confirmCut: 5, feesPaid: 5 }, d: { epochs: 2, worth: 100, lost: 0, confirmCut: 0, feesPaid: 0 } };
const pl = C.place(hs, "c");
check("its place: the least missed comes first, and hosts with too few epochs are left out", pl.place === 2 && pl.of === 3 && near(pl.mine, 0.1) && near(pl.middle, 0.1) && near(pl.least, 0.02), pl);
check("a host that took part in too few epochs has no place", C.place(hs, "d") === null);

// ---- a finished epoch, machine by machine ----
{
  // host B: ten machines that always prove as expected (they make the network's middle); host A: three machines
  const others = Array.from({ length: 10 }, (_, i) => ["b" + i, 0, 1000, 1000, 1000, 1000]);
  const rec = (mine) => ({ models: ["m/A"], ev: [[0, 100, "2026-11-01T10:00:00.000Z"], [1, 200, "2026-11-01T16:00:00.000Z"], [2, 300, "2026-11-01T22:00:00.000Z"]], hosts: { A: mine, B: others } });
  const rates = { "m/A": 0.5 };
  // one machine at a tenth in the second re-measurement: a third of its weight × 0.9 = 30% off, and the epoch confirmed 30% lower
  const low = C.machinesIn("A", rec([["a1", 0, 1000, 1000, 1000, 1000], ["a2", 0, 1000, 1000, 100, 1000], ["a3", 0, 1000, 1000, 1000, 1000]]), rates, 1050, false);
  check("a machine that proved a tenth of the middle machine's result is named, with which re-measurement and when", low.how === "low" && low.n === 2 && low.at === "2026-11-01T16:00:00.000Z" && low.lowN === 1 && low.low[0][0] === "a2" && near(low.low[0][1], 0.1) && low.low[0][2] === 1000 && low.silentN === 0 && near(low.short, 0.3), low);
  check("…and it is counted among the machines that came out low at all", low.lowAny.length === 1 && low.lowAny[0][0] === "a2" && low.lowAny[0][3] === 1);
  check("…and each re-check says how many of its machines failed it and how many have no result on record: for the epoch's own line", low.per.map((x) => x.join()).join(" ") === "0,0 1,0 0,0", low.per);
  // a machine with no reading while nothing was taken off: kept serving, so it is not named
  const kept = C.machinesIn("A", rec([["a1", 0, 1000, 1000, 0, 1000], ["a2", 0, 1000, 1000, 1000, 1000], ["a3", 0, 1000, 1000, 1000, 1000]]), rates, 1500, false);
  check("a machine with no reading in an epoch that took nothing off is not named", kept.how === "" && kept.n === 0 && kept.silentN === 0 && kept.lowN === 0, kept);
  // the same, but the epoch was confirmed a third lower: only the missing reading can explain it
  const gone = C.machinesIn("A", rec([["a1", 0, 1000, 1000, 0, 1000], ["a2", 0, 1000, 1000, 1000, 1000], ["a3", 0, 1000, 1000, 1000, 1000]]), rates, 1000, false);
  check("…and is named when only it can explain what the epoch took off", gone.how === "silent" && gone.n === 2 && gone.silent.join() === "a1" && gone.silentN === 1, gone);
  check("…a machine with no result is counted at its re-check, apart from the ones that failed", gone.per.map((x) => x.join()).join(" ") === "0,0 0,1 0,0", gone.per);
  // an epoch that paid nothing: the first re-measurement that could have put it under half
  const lost = C.machinesIn("A", rec([["a1", 0, 1000, 1000, 0, 0], ["a2", 0, 1000, 1000, 0, 0], ["a3", 0, 1000, 1000, 0, 0]]), rates, 0, true);
  check("an epoch that paid nothing: the first re-measurement in which its machines gave no reading", lost.how === "silent" && lost.n === 2 && lost.silentN === 3 && lost.machines === 3 && near(lost.short, 1), lost);
  check("a host the record does not have is not judged", C.machinesIn("Z", rec([]), rates, 0, false) === null);
  // …and detail() hands each bad epoch its machines, and the machines that came out low most often
  const hostM = { ...hostD, mach: { 1: low, 2: { ...low, lowAny: [["a2", 0.4, "2026-11-02T16:00:00.000Z", 2]] } } };
  const dm = C.detail(hostM, eps5, hitD);
  check("the machines that came out low over its epochs: how often, the lowest, and the last time", dm.machEpochs === 2 && dm.machines.length === 1 && dm.machines[0].id === "a2" && dm.machines[0].epochs === 2 && near(dm.machines[0].worst, 0.1) && dm.machines[0].worstW === 1000 && dm.machines[0].last.e === 2, dm.machines);
}

// ---- where the kept-serving list of a re-measurement was read: nothing is left to weigh ----
{
  const others = Array.from({ length: 10 }, (_, i) => ["b" + i, 0, 1000, 1000, 1000]);
  const rates = { "m/A": 0.5 };
  const rec = (mine, known) => ({ models: ["m/A"], ev: [[0, 100, "2026-11-01T10:00:00.000Z", ...(known ? [1] : [])], [1, 200, "2026-11-01T16:00:00.000Z", ...(known ? [1] : [])]], hosts: { A: mine, B: others } });
  // a1 was kept serving in the second re-measurement (-1), a2 gave no reading there and was not kept
  const mine = [["a1", 0, 1000, 1000, -1], ["a2", 0, 1000, 1000, 0], ["a3", 0, 1000, 1000, 1000]];
  const m = C.machinesIn("A", rec(mine, true), rates, 1000, false);
  check("a machine kept serving is never named; one that was asked and proved nothing is, as a fact", m.how === "low" && m.n === 2 && m.lowN === 1 && m.low[0][0] === "a2" && m.low[0][1] === 0 && m.silentN === 0, m);
  const u = C.machinesIn("A", rec([["a1", 0, 1000, 1000, 0], ["a2", 0, 1000, 1000, 0], ["a3", 0, 1000, 1000, 1000]], false), rates, 1000, false);
  check("…and without the list a missing reading stays a maybe", u.how === "silent" && u.lowN === 0 && u.silentN === 2, u);
}

// ---- its machines, epoch by epoch ----
{
  const net = (k) => Array.from({ length: 12 }, (_, i) => ["b" + i, 0, 1000, ...Array(k).fill(1000)]);
  const ev = (k) => Array.from({ length: k }, (_, i) => [i, 100 + i, "2026-11-0" + (i + 1) + "T10:00:00.000Z"]);
  const ep = (mine, k = 2, more) => ({ mach: { models: ["m/A"], ev: ev(k), hosts: { A: mine, B: net(k), ...(more || {}) } } });
  const epochs = {
    1: ep([["a1", 0, 1000, 1000, 1000], ["a2", 0, 1000, 1000, 1000], ["a3", 0, 1000, 1000, 1000]]),
    2: ep([["a1", 0, 1000, 1000, 600], ["a3", 0, 1000, 0, 0]]),                                  // a1 low at 60%; a2 missing (a gap); a3 no reading
    // 3: no record at all
    4: ep([["a1", 0, 1000, 1000, 1000], ["a2", 0, 1000, 1000, 1000], ["a3", 0, 1000, 1000, 1000]], 0),   // no re-measurement
    5: ep([["a1", 0, 1000, 400, 1000], ["a2", 0, 1000, 1000, 1000], ["a3", 0, 1000, 1000, 1000]])
  };
  const g = C.machineGrid("A", epochs, [1, 2, 3, 4, 5], { 2: { n: 2, how: "silent" } });
  const row = (id) => g.rows.find((r) => r[0] === id);
  check("the picture has a column for every epoch looked at, and says how many are on record", g.epochs.join() === "1,2,3,4,5" && g.on === 4 && g.counts[2] === null, g);
  check("a square: held, low with how low, no re-measurement", row("a1")[1].join() === "h,l60,,u,l40", row("a1"));
  check("a machine missing from an epoch in between is a gap, and an epoch with no record is empty", row("a2")[1].join() === "h,g,,u,h" && g.gaps === 1, row("a2"));
  check("no reading in the re-measurement that took the weight off: it may be one of the machines behind it", row("a3")[1][1] === "q", row("a3"));
  check("the machine that came out low most often comes first, and is named", g.rows[0][0] === "a1" && g.everLow === 1 && g.worst.id === "a1" && g.worst.epochs === 2 && g.now === 3 && !g.renamed, g);
  check("each epoch's count: machines, held, low", g.counts[1][0] === 2 && g.counts[1][2] === 1 && g.counts[4][2] === 1 && g.counts[0][1] === 3, g.counts);
  check("a host the records do not have has no picture", C.machineGrid("Z", epochs, [1, 2, 3, 4, 5]) === null);

  // new names every epoch: no rows, the counts stay
  const renamed = {};
  for (let e = 1; e <= 5; e++) renamed[e] = ep([["x" + e + "a", 0, 1000, 1000, 1000], ["x" + e + "b", 0, 1000, 500, 1000]]);
  const gr = C.machineGrid("A", renamed, [1, 2, 3, 4, 5]);
  check("a host that renames its machines every epoch gets no rows, only each epoch's count", gr.renamed && gr.rows.length === 0 && gr.everLow === null && gr.counts.every((c) => c[2] === 1), gr);

  // proves less than it did: its own work fell and stayed down, while the network's middle machine did not
  const less = {};
  for (let e = 1; e <= 10; e++) less[e] = ep([["a1", 0, e <= 5 ? 1000 : 100, 1000, 1000].map((v, i) => (i >= 3 && e > 5 ? 100 : v)), ["a2", 0, 1000, 1000, 1000]]);
  const gl = C.machineGrid("A", less, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  check("a machine that proves a tenth of what it did, and stays there, is named with since when", gl.lessN === 1 && gl.less[0].id === "a1" && gl.less[0].since === 6 && gl.less[0].before === 1000 && gl.less[0].after === 100 && near(gl.less[0].by, 0.9), gl.less);
  // the same fall for every machine on the network is not this machine's
  const all = {};
  for (let e = 1; e <= 10; e++) { const w = e <= 5 ? 1000 : 100; all[e] = { mach: { models: ["m/A"], ev: ev(1), hosts: { A: [["a1", 0, w, w]], B: Array.from({ length: 12 }, (_, i) => ["b" + i, 0, w, w]) } } }; }
  check("…and a fall every machine on the network saw is not counted", C.machineGrid("A", all, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).lessN === 0);
  // the network's middle machine moving, with its own work unchanged, is not a fall either (found 2026-12-02)
  const moved = {};
  for (let e = 1; e <= 10; e++) { const w = e <= 5 ? 1000 : 1600; moved[e] = { mach: { models: ["m/A"], ev: ev(1), hosts: { A: [["a1", 0, 1000, 1000]], B: Array.from({ length: 12 }, (_, i) => ["b" + i, 0, w, w]) } } }; }
  check("…nor is the network's middle machine moving while its own work stays", C.machineGrid("A", moved, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).lessN === 0);

  // came out low together: three of four in one re-measurement, and no other host had it
  const tog = { 1: ep([["a1", 0, 1000, 1000, 300], ["a2", 0, 1000, 1000, 300], ["a3", 0, 1000, 1000, 300], ["a4", 0, 1000, 1000, 1000]]) };
  const gt = C.machineGrid("A", tog, [1]);
  check("machines that came out low in the same re-measurement are named together, with when and how many of the other hosts had it", gt.togetherN === 1 && gt.together[0].e === 1 && gt.together[0].n === 2 && gt.together[0].low === 3 && gt.together[0].of === 4 && gt.together[0].ids.join() === "a1,a2,a3" && gt.together[0].others.hit === 0 && gt.together[0].others.of === 1, gt.together);
  // …but not when half of the other hosts had a machine come out low in it too
  const wide = { 1: ep([["a1", 0, 1000, 1000, 300], ["a2", 0, 1000, 1000, 300], ["a3", 0, 1000, 1000, 300], ["a4", 0, 1000, 1000, 1000]], 2, { D: [["d1", 0, 1000, 1000, 300]] }) };
  check("…and not when half of the other hosts or more had it too: that is the network's", C.machineGrid("A", wide, [1]).togetherN === 0);
}

// ---- what changed on the node, noticed by itself ----
{
  const hostA = { machines: 12, gpus: 96, models: ["m/B", "m/A"], feeRate: 0.1, work: { "m/A": 100000.4, "m/B": 5000 } };
  const hostB = { machines: 14, gpus: 112, models: ["m/A", "m/C"], feeRate: 0.05, work: { "m/A": 126000, "m/C": 900 } };
  const ch = C.changes(C.snapshot(hostA), C.snapshot(hostB));
  const kinds = ch.map((x) => x.k + (x.m ? ":" + x.m : "")).join();
  check("a change in machines, GPUs, models, model fees and work is each noticed, with the figures before and now", kinds === "machines,gpus,model+:m/C,model-:m/B,fee,work:m/A" && ch[0].a === 12 && ch[0].b === 14 && near(ch[4].a, 0.1) && near(ch[4].b, 0.05) && ch[5].a === 100000 && ch[5].b === 126000, ch);
  check("work that moved by under a tenth is not a change, nor is the same node twice", C.changes(C.snapshot(hostA), C.snapshot({ ...hostA, work: { "m/A": 105000, "m/B": 5000 } })).length === 0 && C.changes(C.snapshot(hostA), C.snapshot(hostA)).length === 0);
  const first = C.journal({ base: {} }, hostA, 100, "2026-12-01T00:00:00.000Z");
  check("the first look keeps how the node is made up, and writes nothing down", first.snapEpoch === 100 && first.log.length === 0 && first.snap.machines === 12, first);
  const same = C.journal({ base: {}, ...first }, hostB, 100, "2026-12-01T06:00:00.000Z");
  check("a second look in the same epoch changes nothing", same.log.length === 0 && same.snap.machines === 12 && same.snapEpoch === 100, same);
  const next = C.journal({ base: {}, ...first }, hostB, 101, "2026-12-02T00:00:00.000Z");
  check("a look in a later epoch writes down what changed, with the epoch", next.log.length === 1 && next.log[0].e === 101 && next.log[0].ch.length === 6 && next.snap.machines === 14 && next.snapEpoch === 101, next);
  const quiet = C.journal({ base: {}, ...next }, hostB, 102, "2026-12-03T00:00:00.000Z");
  check("…and nothing when nothing changed", quiet.log.length === 1 && quiet.snapEpoch === 102);
}

// ---- a machine that proves more than it did ----
{
  const ev = [[0, 100, "2026-11-01T10:00:00.000Z"]];
  const up = {};
  for (let e = 1; e <= 8; e++) { const w = e <= 5 ? 1000 : 1400; up[e] = { mach: { models: ["m/A"], ev, hosts: { A: [["a1", 0, w, w], ["a2", 0, 1000, 1000]], B: Array.from({ length: 12 }, (_, i) => ["b" + i, 0, 1000, 1000]) } } }; }
  const g = C.machineGrid("A", up, [1, 2, 3, 4, 5, 6, 7, 8]);
  check("a machine that proves clearly more, and stays there, is named with since when", g.moreN === 1 && g.more[0].id === "a1" && g.more[0].since === 6 && g.more[0].before === 1000 && g.more[0].after === 1400 && near(g.more[0].by, 0.4) && g.lessN === 0, g.more);
  const all = {};
  for (let e = 1; e <= 8; e++) { const w = e <= 5 ? 1000 : 1400; all[e] = { mach: { models: ["m/A"], ev, hosts: { A: [["a1", 0, w, w]], B: Array.from({ length: 12 }, (_, i) => ["b" + i, 0, w, w]) } } }; }
  check("…and a rise every machine on the network saw is not counted", C.machineGrid("A", all, [1, 2, 3, 4, 5, 6, 7, 8]).moreN === 0);
}

/* ---- machine by machine: each machine's own epochs are kept (2026-12-06) ---- */
{
  const mach = (more) => ({ events: 3, machines: 4, short: 0.2, how: "low", n: 2, at: "2026-11-25T08:00:00.000Z", low: [], lowN: 0, silent: [], silentN: 0, silentAll: 0, lowAny: [], ...more });
  const host = { days: [[468, 100, 0, 0, 0, 10], [469, 100, 0, 0, 0, 10], [470, 100, 0, 0, 0, 10]], zero: [], close: [], mach: {
    468: mach({ events: 4, lowAny: [["m1", 0.3, "2026-11-24T08:00:00.000Z", 2, 100], ["m2", 0.8, "2026-11-24T09:00:00.000Z", 1, 50]] }),
    469: mach({ how: "both", lowAny: [["m1", 0.6, "2026-11-25T08:00:00.000Z", 1, 100]], silent: ["m3"], silentN: 1 }),
    470: mach({ how: "silent", n: 1, events: 2, at: "2026-11-26T08:00:00.000Z", silent: ["m3", "m2"], silentN: 2 }) } };
  const roll = C.detail(host, {}, null, null).machines, by = Object.fromEntries(roll.map((x) => [x.id, x]));
  check("a machine's epochs are kept, the newest first: how low, when, in how many of the epoch's re-measurements, and of what work",
    JSON.stringify(by.m1.at) === JSON.stringify([[469, 0.6, "2026-11-25T08:00:00.000Z", 1, 100, 3], [468, 0.3, "2026-11-24T08:00:00.000Z", 2, 100, 4]]) && by.m1.epochs === 2 && by.m1.worst === 0.3 && by.m1.quiet.length === 0, by.m1);
  check("…and the epochs in which it gave no reading in the re-measurement that took the weight off, with which one that was",
    JSON.stringify(by.m3.quiet) === JSON.stringify([[470, "2026-11-26T08:00:00.000Z", 1, 2], [469, "2026-11-25T08:00:00.000Z", 2, 3]]) && by.m3.epochs === 0 && by.m3.at.length === 0 && by.m2.quiet.length === 1 && by.m2.epochs === 1, [by.m3, by.m2]);
  check("the one that came out low most often is first, and a machine with only missing readings comes after the ones that came out low", roll.map((x) => x.id).join() === "m1,m2,m3", roll.map((x) => x.id));
}

// The example of a node's own Checkup & Optimizer (a press on a row without a name): made-up, blurred in the picture
// files, the same for every row.
{
  const fs = require("fs"), path = require("path");
  const src = fs.readFileSync(path.join(__dirname, "..", "renderer", "checkup.js"), "utf8");
  const pics = [...src.matchAll(/\["(peek-[a-z0-9-]+\.png)"/g)].map((m) => m[1]);
  check("the example has its seven pictures, and each is in the app", pics.length === 7 && pics.every((f) => fs.existsSync(path.join(__dirname, "..", "renderer", "peek", f))), pics);
  check("the example is handed nothing about the row that was pressed", /function chkShowPeek\(\) \{/.test(src) && /tr\.onclick = \(e\) => \{ if \(!e\.target\.closest\("a, button"\)\) chkShowPeek\(\); \};/.test(src) && /function chkPeekHtml\(end\) \{/.test(src));
  const list = src.slice(src.indexOf("function chkNetHostsHtml("), src.indexOf(" * AN EXAMPLE OF A NODE'S OWN CHECKUP & OPTIMIZER"));
  const above = src.slice(src.indexOf("function chkNetAboveHtml("), src.indexOf("function chkNetHostsHtml("));
  check("the list's own markup carries no press: the folder's page shares it and has none", list.length > 500 && above.length > 500 && !/peek/i.test(list) && !/peek/i.test(above));
  const words = src.slice(src.indexOf("const CHK_PEEK ="), src.indexOf("function chkShowPeek("));
  check("the example's words name no host and give no figure of one", words.length > 500 && !/gonka1/.test(words) && !/\d[\d,.]*\s*(GNK|%)/.test(words));
}

console.log(`check-checkup: ${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
