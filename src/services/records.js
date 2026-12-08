/**
 * records.js — what the network's machines reported, epoch by epoch, kept.
 *
 * The chain keeps, for every past epoch, the work each machine proved. It does not keep what a machine reported
 * about itself at the time: its software version, its GPUs, its status. And it tells which machines it kept serving
 * during a re-measurement only for about a day. Whoever wants those later has to write them down as they are seen.
 *
 * This is the one format they are written down in, wherever that happens: a data job, the app when it works the
 * Checkup out, the folder's program. One file an epoch, <folder>/<epoch>.json:
 *
 *   epoch, readings, times[]                 when each reading was taken (UTC)
 *   hosts[address]
 *     w                                      its weight this epoch
 *     live[]  [reading, requests, missed, confirmation]   one row per reading
 *     m[machine id]
 *       model, hw ("8× NVIDIA H100 80GB HBM3 | 80GB"), gpus, v (software)
 *       w                                    the work it proved this epoch
 *       seen                                 readings it was listed in
 *       st { status: readings }              e.g. { INFERENCE: 5, FAILED: 1 }
 *       last                                 its status at the newest reading
 *   again[trigger height]                    one re-measurement
 *     n                                      which one of the epoch (0, 1, 2…)
 *     at                                     when its proving started (the block's own time, UTC)
 *     raw { address: { machine id: reading } }   what each machine proved in it ({} when not written down here: the chain keeps it)
 *     kept { address: [machine ids] } | null     the machines the network kept serving; null = not caught
 *     st { address: { machine id: status } }     each machine's status a little after its proving began; absent when
 *                                                not caught (only a recorder that asks for it writes it)
 *   againDone                                true once the epoch is over and nothing more can be added
 *
 * Arithmetic and files only: no network. It only ever holds public network data.
 */
const fs = require("fs");
const path = require("path");

/**
 * One reading folded into an epoch's file. `prev` is that epoch's file as it stands (or null), `reading` is
 * { epoch, at, hosts: { address: { w, live, machines: [...] } }, again? }. A reading of another epoch is never mixed
 * in: it starts that epoch's file.
 */
function merge(prev, reading) {
  const file = prev && Number(prev.epoch) === Number(reading.epoch) ? prev : { epoch: Number(reading.epoch), readings: 0, times: [], hosts: {} };
  const n = file.readings;                       // this reading's number, from 0
  file.readings = n + 1;
  file.times.push(reading.at);
  for (const [address, h] of Object.entries(reading.hosts || {})) {
    const host = (file.hosts[address] = file.hosts[address] || { w: 0, live: [], m: {} });
    host.w = h.w;
    if (h.live) host.live.push([n, h.live.requests, h.live.missed, h.live.confirmation]);
    for (const x of h.machines || []) {
      const m = (host.m[x.id] = host.m[x.id] || { model: "", hw: "", gpus: 0, v: "", w: 0, seen: 0, st: {}, last: "" });
      // what a machine is can change inside an epoch (a new version, another model): the newest reading stands
      m.model = x.model || m.model; m.hw = x.hw || m.hw; m.gpus = x.gpus || m.gpus; m.v = x.v || m.v;
      m.w = Math.max(m.w, x.w || 0);             // proved once, at the epoch's Proof of Compute
      m.seen++;
      const s = x.status || "none";
      m.st[s] = (m.st[s] || 0) + 1;
      m.last = s;
    }
  }
  foldAgain(file, reading.again);
  return file;
}

/**
 * Re-measurements folded into an epoch's file: [{ h, n, at, raw, kept, st }]. What machines proved in a finished one
 * never changes, so it is written once; the machines kept serving and the machines' statuses are added when they
 * were not caught the first time, and so are the readings when an earlier writer left them out. Returns how many
 * were new.
 */
function foldAgain(file, again) {
  let added = 0;
  for (const ev of again || []) {
    file.again = file.again || {};
    const key = String(ev.h);
    if (!file.again[key]) { file.again[key] = { n: ev.n, at: ev.at || null, raw: ev.raw || {}, kept: ev.kept || null, ...(ev.st ? { st: ev.st } : {}) }; added++; }
    else {
      const old = file.again[key];
      if (!old.kept && ev.kept) old.kept = ev.kept;
      if (!old.at && ev.at) old.at = ev.at;
      if (!old.st && ev.st) old.st = ev.st;
      if (ev.raw && Object.keys(ev.raw).length && !Object.keys(old.raw || {}).length) old.raw = ev.raw;
    }
  }
  return added;
}

const fileOf = (dir, e) => path.join(dir, `${e}.json`);
/** The epochs a folder holds, oldest first. */
function epochsIn(dir) {
  try { return fs.readdirSync(dir).map((f) => (/^(\d+)\.json$/.exec(f) || [])[1]).filter(Boolean).map(Number).sort((a, b) => a - b); } catch (_) { return []; }
}
/** One epoch's file, or null. */
function read(dir, e) {
  try { const f = JSON.parse(fs.readFileSync(fileOf(dir, e), "utf8")); return f && Number(f.epoch) === Number(e) && f.hosts ? f : null; } catch (_) { return null; }
}

/**
 * Write a reading down. A reading taken less than `gap` after the epoch's last one adds nothing worth its room (its
 * re-measurements are still folded in), and only the newest `most` epochs are kept. Returns the epoch's file, or
 * null when it could not be written: keeping records never gets in the way of what asked for the reading.
 */
function keep(dir, reading, { gap = 50 * 60 * 1000, most = 120 } = {}) {
  try {
    if (!dir || !reading || !(Number(reading.epoch) > 0)) return null;
    fs.mkdirSync(dir, { recursive: true });
    const prev = read(dir, reading.epoch);
    const last = prev && prev.times && prev.times.length ? new Date(prev.times[prev.times.length - 1]).getTime() : 0;
    let file;
    if (prev && last && new Date(reading.at).getTime() - last < gap) { foldAgain(prev, reading.again); file = prev; }
    else file = merge(prev, reading);
    fs.writeFileSync(fileOf(dir, reading.epoch), JSON.stringify(file) + "\n");
    for (const e of epochsIn(dir).slice(0, -most)) { try { fs.unlinkSync(fileOf(dir, e)); } catch (_) { /* tried again next time */ } }
    return file;
  } catch (_) { return null; }
}

/** Every epoch a folder holds: { epoch: file }. Read once per file and kept until the file changes. */
const cache = new Map();
function load(dir) {
  const out = {};
  for (const e of epochsIn(dir)) {
    const p = fileOf(dir, e);
    let at = 0;
    try { at = fs.statSync(p).mtimeMs; } catch (_) { continue; }
    const had = cache.get(p);
    const f = had && had.at === at ? had.file : read(dir, e);
    if (f) { cache.set(p, { at, file: f }); out[e] = f; }
  }
  while (cache.size > 260) cache.delete(cache.keys().next().value);
  return out;
}

/**
 * The machines the network kept serving in an epoch's re-measurements, as far as they were written down:
 * { trigger height: ["host|machine id", …] }. For a finished epoch whose lists the nodes no longer tell.
 */
function keptOf(dir, e) {
  const f = read(dir, e), out = {};
  for (const [h, ev] of Object.entries((f && f.again) || {})) {
    if (!ev || !ev.kept) continue;
    const list = [];
    for (const [a, ids] of Object.entries(ev.kept)) for (const id of ids || []) list.push(`${a}|${id}`);
    out[String(h)] = list;
  }
  return out;
}

module.exports = { merge, foldAgain, keep, load, read, epochsIn, keptOf };
