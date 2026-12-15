/**
 * network-checkup.js — the network's Checkup & Optimizer as one small file for the website, with no host named.
 *
 *   node scripts/network-checkup.js <checkup.json> <out.json>
 *
 * Reads the full Checkup that scripts/checkup-snapshot.js works out (every host, by address) and writes only what
 * the app's network page shows to everyone under "Checkup & Optimizer of the network": the network's totals over
 * the last finished epochs, epoch by epoch, and every host WITHOUT ITS NAME (which quarter of the hosts it is in by
 * size, what it mined and what it missed, whole epochs lost, epochs taken part in). The rows are made by the app's own
 * code (checkupNetwork in src/services/monitor.js, handed this file), so the website and the app say the same.
 *
 * What the file says, and only that:
 *   window    the finished epochs looked at (the newest paid one is left out: its pay may still be landing)
 *   epoch     the epoch that was running when it was worked out (the size groups are NOT of that epoch: they are of the window's epochs, like the amounts)
 *   net       minted, paid, lostAll, timesLost, hostsHit, hostsAll;
 *             perEpoch [[epoch, minted, paid, lost], …] in whole GNK, oldest first;
 *             hit { epoch: [hosts in it, paid nothing, confirmed over 5% lower] }
 *   rows      [{ band, missed, part, zero, epochs, lostPart, cutPart }], the most missed first
 *   bands     how many hosts each size group holds
 * No address, no name, no share of the network: the script refuses to write a file with an address. A row does say
 * what its host mined (was paid) and missed over the window, in whole GNK: `mined`, `missed`, and `lost` (the part
 * of the missed that was whole epochs with no pay).
 */
const fs = require("fs");
const path = require("path");

const [inPath, outPath] = process.argv.slice(2);
if (!outPath) { console.error("Usage: node scripts/network-checkup.js <checkup.json> <out.json>"); process.exit(1); }
const f = JSON.parse(fs.readFileSync(inPath, "utf8"));
if (!f || f.v !== 2 || !f.net || !f.hosts || !f.window) throw new Error("not a Checkup file of the kind the app keeps today (v 2)");

// the app's own working out, handed the file: the same rows, in the same order, as its screen shows
process.env.GNOT_CHECKUP_FILE = path.resolve(inPath);
const M = require("../src/services/monitor");

const r = (n) => Math.round(n || 0);
const part = (n) => (n === null || n === undefined ? null : Math.round(n * 10000) / 10000);

M.checkupNetwork(null).then((n) => {
  if (!n || !n.rows || !n.rows.length || !n.net) throw new Error("the app's code made no list from this file");
  const net = n.net;
  const perEpoch = (net.perEpoch || []).map((x) => [x[0], r(x[1]), r(x[2]), r(x[3])]);
  if (!perEpoch.length) throw new Error("the Checkup file has no epoch-by-epoch totals");
  for (const [e, minted, paid, lost] of perEpoch) {
    if (!(minted > 0) || paid < 0 || lost < 0 || paid > minted * 1.05 || lost > minted * 1.05) throw new Error(`epoch ${e} does not add up: minted ${minted}, paid ${paid}, lost ${lost}`);
  }
  const hit = {};
  for (const [e, h] of Object.entries(net.hit || {})) if (h && h[0] > 0) hit[e] = [h[0], h[1] || 0, h[2] || 0];
  const rows = n.rows.map((x) => ({ band: x.band, mined: r(x.mined || 0), missed: r(x.missed), lost: r(x.lost || 0), part: part(x.part), zero: x.zero || 0, epochs: x.epochs || 0, lostPart: part(x.lostPart) || 0, cutPart: part(x.cutPart) || 0 }));
  const bands = {};
  for (const x of rows) bands[x.band] = (bands[x.band] || 0) + 1;
  const out = {
    v: 2, asOf: f.asOf, epoch: f.epoch,
    about: "The Checkup & Optimizer of the Gonka network, as the GNOT app shows it to everyone: the network's totals, and every host without its name. No host is named.",
    window: f.window,
    net: {
      minted: r(net.minted), paid: r(net.paid), lostAll: r(net.lostAll),
      timesLost: Object.values(net.lost || {}).reduce((s, v) => s + (v.n || 0), 0),
      hostsHit: net.hostsHit, hostsAll: net.hostsAll, perEpoch, hit
    },
    rows, bands
  };
  // what was not paid can never be less than the whole epochs lost, and the list must be the hosts counted
  if (out.net.minted - out.net.paid < out.net.lostAll - 1) throw new Error("more was lost in whole epochs than was not paid");
  if (rows.some((x) => !/^(q[1-4]|h[12])$/.test(x.band))) throw new Error("a row has no size group");
  const text = JSON.stringify(out);
  if (/gonka1[0-9a-z]{20,}/.test(text) || /"(address|mine|name|share|made|worth)"/.test(text)) throw new Error("something that could name a host slipped into the public file");
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, text + "\n");
  console.log(`network checkup: epochs ${f.window.from}–${f.window.to}, minted ${out.net.minted.toLocaleString("en")}, paid ${out.net.paid.toLocaleString("en")} (${(100 * out.net.paid / out.net.minted).toFixed(1)}%), ${rows.length} hosts without names in ${Object.keys(bands).length} size groups, ${text.length} bytes`);
}).catch((e) => { console.error("FAILED: " + e.message); process.exit(1); });
