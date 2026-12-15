/**
 * check-network-checkup.js — the website's network file (scripts/network-checkup.js) names no host.
 *
 *   node scripts/check-network-checkup.js
 *
 * Runs the script on a made-up Checkup file (no real host is in it) and reads the result back:
 * no address and nothing that could name a host, one row a host with its size group, the most missed first,
 * totals that add up; and it refuses a file of an older kind.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

let failed = 0;
const check = (what, got, want) => {
  const ok = typeof want === "function" ? want(got) : JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: got ${JSON.stringify(got)}${typeof want === "function" ? "" : `, wanted ${JSON.stringify(want)}`}`}`);
  if (!ok) failed++;
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-network-checkup-"));
const addr = (i) => "gonka1qsample" + String.fromCharCode(97 + i) + "0".repeat(25);
const host = (share, more) => ({ share, fullDay: share * 1000, weight: share * 100, epochs: 30, made: 100, lost: 0, confirmCut: 0, feesPaid: 0, worth: 100, zero: [], moves: [], live: { requests: 100, missed: 0, confirmation: 1, leftOut: "" }, ...more });
const hosts = {};
// eight made-up hosts, the largest first; what each missed differs, so the order of the list can be told
[[0.30, { made: 80, lost: 20, zero: [455] }], [0.20, { made: 95, confirmCut: 5 }], [0.15, {}], [0.12, { made: 40, lost: 60, zero: [450, 451, 452], epochs: 12 }],
 [0.09, { made: 90, lost: 10, zero: [460] }], [0.07, {}], [0.04, { made: 70, lost: 25, confirmCut: 5, zero: [441, 442] }], [0.03, { made: 99, confirmCut: 1 }]]
  .forEach(([share, more], i) => { hosts[addr(i)] = host(share, more); });
const full = {
  v: 2, asOf: "2026-12-10T00:00:00.000Z", epoch: 471, mintedNow: 1000, window: { from: 440, to: 469, epochs: 30 }, epochs: {}, gone: [], hosts,
  net: {
    minted: 30000, paid: 26000, lostAll: 3000, lost: { nothing: { n: 7, gnk: 3000 } }, hostsHit: 4, hostsAll: 9,
    perEpoch: Array.from({ length: 30 }, (_, i) => [440 + i, 1000, i === 5 ? 500 : 880, i === 5 ? 400 : 90]),
    hit: { 445: [9, 6, 1], 446: [9, 1, 0] }
  }
};
const inFile = path.join(dir, "checkup-full.json"), outFile = path.join(dir, "network-checkup.json");
fs.writeFileSync(inFile, JSON.stringify(full));
const script = path.join(__dirname, "network-checkup.js");
const run = (a, b) => spawnSync(process.execPath, [script, a, b], { encoding: "utf8", env: { ...process.env, GNOT_CHECKUP_FILE: "" } });

const made = run(inFile, outFile);
check("the script finishes on a Checkup file of today's kind", made.status, 0);
if (made.status !== 0) console.log(made.stdout + made.stderr);
const text = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "{}";
const out = JSON.parse(text);

check("no address is in the file", /gonka1/.test(text), false);
check("nothing that names a host: no address, name, share or weight", /"(address|mine|name|share|made|worth|weight|fullDay)"/.test(text), false);
check("a row carries only these nine things", [...new Set((out.rows || []).flatMap((r) => Object.keys(r)))].sort(), ["band", "cutPart", "epochs", "lost", "lostPart", "mined", "missed", "part", "zero"]);
check("the row that missed the most: what it mined, what it missed, and how much of that was whole epochs", [(out.rows || [{}])[0].mined, (out.rows || [{}])[0].missed, (out.rows || [{}])[0].lost], [40, 60, 60]);
check("what the rows mined in all is what their hosts were paid", (out.rows || []).reduce((s, r) => s + r.mined, 0), 80 + 95 + 100 + 40 + 90 + 100 + 70 + 99);
check("in no row is more lost in whole epochs than was missed", (out.rows || []).every((r) => r.lost <= r.missed && r.mined >= 0), true);
check("one row a host", (out.rows || []).length, 8);
check("every row has a size group", (out.rows || []).every((r) => /^(q[1-4]|h[12])$/.test(r.band)), true);
check("the size groups hold every host once", Object.values(out.bands || {}).reduce((s, n) => s + n, 0), 8);
check("the most missed first", (out.rows || []).map((r) => r.missed), (m) => m.length === 8 && m.every((v, i) => i === 0 || m[i - 1] >= v) && m[0] > 0);
check("the network's totals are the file's", [out.net.minted, out.net.paid, out.net.lostAll, out.net.timesLost, out.net.hostsHit, out.net.hostsAll], [30000, 26000, 3000, 7, 4, 9]);
check("epoch by epoch, oldest first, four whole numbers each", [out.net.perEpoch.length, out.net.perEpoch[0], out.net.perEpoch[5]], [30, [440, 1000, 880, 90], [445, 1000, 500, 400]]);
check("how many hosts were hit in an epoch, by number of hosts", out.net.hit, { 445: [9, 6, 1], 446: [9, 1, 0] });
check("the window and the running epoch are said", [out.v, out.window, out.epoch], [2, { from: 440, to: 469, epochs: 30 }, 471]);
check("the file does not say how it is worked out", /scripts\/|\.js\b|formula/i.test(out.about || ""), false);

// a file of an older kind is refused, and nothing is written
const oldFile = path.join(dir, "old.json"), oldOut = path.join(dir, "old-out.json");
fs.writeFileSync(oldFile, JSON.stringify({ ...full, v: 1 }));
const refused = run(oldFile, oldOut);
check("a Checkup file of an older kind is refused", [refused.status !== 0, fs.existsSync(oldOut)], [true, false]);

// an epoch that does not add up is refused
const badFile = path.join(dir, "bad.json"), badOut = path.join(dir, "bad-out.json");
fs.writeFileSync(badFile, JSON.stringify({ ...full, net: { ...full.net, perEpoch: [[440, 1000, 2000, 0]] } }));
const bad = run(badFile, badOut);
check("an epoch that paid more than was minted is refused", [bad.status !== 0, fs.existsSync(badOut)], [true, false]);

// The size group is of the same epochs as the amount beside it (2026-12-15). Twelve made-up hosts: the one with the
// smallest share of the running epoch carried the most over the thirty epochs and missed the most; the one with the
// largest share of the running epoch joined late and carried the least.
const sized = {};
[0.30, 0.15, 0.10, 0.09, 0.08, 0.07, 0.06, 0.05, 0.04, 0.03, 0.02, 0.01].forEach((share, i) => {
  sized[addr(i)] = host(share, i === 11 ? { worth: 5000, made: 4000, lost: 1000, zero: [455, 456] } : i === 0 ? { worth: 10, made: 9, confirmCut: 1, epochs: 2 } : { worth: 100 + (12 - i), made: 100 + (12 - i) });
});
const sizedFile = path.join(dir, "sized-full.json"), sizedOut = path.join(dir, "sized.json");
fs.writeFileSync(sizedFile, JSON.stringify({ ...full, hosts: sized }));
const sizedRun = run(sizedFile, sizedOut);
const sizedRows = sizedRun.status === 0 ? JSON.parse(fs.readFileSync(sizedOut, "utf8")).rows : [];
check("twelve hosts make four groups of three", [sizedRun.status, sizedRows.length, ["q1", "q2", "q3", "q4"].map((k) => (JSON.parse(sizedRun.status === 0 ? fs.readFileSync(sizedOut, "utf8") : "{}").bands || {})[k])], [0, 12, [3, 3, 3, 3]]);
check("a host that carried the most over the list's epochs is in the 1st quarter, however small it is in the running epoch", [sizedRows[0] && sizedRows[0].missed, sizedRows[0] && sizedRows[0].band], [1000, "q1"]);
check("a host that carried the least over the list's epochs is in the 4th quarter, however large it is in the running epoch", (sizedRows.find((r) => r.missed === 1) || {}).band, "q4");

console.log(failed ? `\n${failed} FAILED` : "\nall good");
process.exit(failed ? 1 : 0);
