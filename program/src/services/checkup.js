/**
 * checkup.js — what a host made, what it missed and to what, and what it can
 * do about it, worked out from the network's own records.
 *
 * Arithmetic only: no network, no Electron. The data job
 * (scripts/checkup-snapshot.js) feeds it the chain's records and publishes the
 * result; Gonka Host Monitor shows it on a node's page.
 *
 * HOW A HOST IS PAID, as the records show it (tested on every host and epoch
 * of epochs 435–464 on 2026-11-23: the parts add up to the unpaid GNK exactly):
 *
 *   paid = minted × (confirmation weight ÷ all hosts' weight)
 *                 × (1 − fees for the models it does not run)   [+ fees it receives]
 *
 * The confirmation weight is the host's weight as the network measured it
 * again during the epoch. So what a host misses splits three ways and no more:
 *
 *   lost      a whole epoch paid nothing
 *   cut       its weight was confirmed lower than at the epoch's start
 *   fees      for the models it does not run (5% delegated, 10% refused,
 *             15% no choice, per model)
 *
 * THE TWO LINES THAT COST A WHOLE EPOCH, as the records show them:
 *   - weight confirmed at under about half (the chain's setting is 0.5; every
 *     failure in those 30 epochs was at 43% or lower, none at 46% or higher);
 *   - more than about 10% of requests missed (every loss had 10.5% or more; a
 *     few hosts with more were still paid, so it "can" pay nothing).
 */
const LINES = {
  confirmation: 0.5,        // under this, the epoch pays nothing
  missed: 0.10,             // over this, the epoch can pay nothing
  closeConfirmation: 0.7,   // paid, yet worth saying how close it came
  closeMissed: 0.07,
  badCut: 0.05,             // an epoch confirmed more than this much lower is a bad one
  manyHosts: 0.45,          // an epoch that hit this part of the other hosts or more hit about half of the network at once
                            // (decided 2026-12-04: 12 of 25 is 48%, and that reads as about half; 11 of 27, 41%, does not)
  mostHosts: 2 / 3,         // …and this part or more: most of the network
  liveCloseMissed: 0.05,    // while the epoch is running, say so earlier
  minRequests: 300          // a share of very few requests says little
};

/**
 * One host in one finished epoch.
 *   r: { e, minted, all, w, cw, paid, requests, missed, reason, claimed }
 * minted and paid in GNK; all, w, cw are weights; reason is the chain's own
 * word when it left the host out of the epoch. null when the row cannot be
 * judged yet (nothing paid, not claimed, and nothing explains it).
 */
function split(r) {
  const full = r.all > 0 ? (r.w / r.all) * r.minted : 0;
  const ratio = r.w > 0 ? r.cw / r.w : null;
  const total = (r.requests || 0) + (r.missed || 0);
  const missed = total > 0 ? r.missed / total : null;
  if (!(r.paid > 0)) {
    const cause = r.reason === "failed_confirmation_poc" ? "confirmation" : missed !== null && missed > LINES.missed ? "missed" : "other";
    if (cause === "other" && !r.reason && r.claimed === false) return null;   // its pay may simply not have landed yet
    return { e: r.e, full, paid: 0, lost: full, cut: 0, fees: 0, received: 0, ratio, missed, cause, reason: r.reason || "" };
  }
  const onConfirmed = r.all > 0 ? (r.cw / r.all) * r.minted : 0;
  const fees = onConfirmed - r.paid;            // negative: it was paid more than its confirmed weight, so it received fees
  return {
    e: r.e, full, paid: r.paid, lost: 0, cut: full - onConfirmed, fees: Math.max(0, fees), received: Math.max(0, -fees), ratio, missed, cause: null,
    close: (ratio !== null && ratio < LINES.closeConfirmation) || (missed !== null && missed > LINES.closeMissed)
  };
}

/**
 * A host's days added up. `days` are split() results; `window` is the list of
 * epochs looked at, newest first; `machineDay` is what today's machine fixes
 * would add per epoch (an estimate, used only for "had it been fixed earlier").
 */
function summarize(days, window, machineDay = 0) {
  const sum = (list, k) => list.reduce((s, x) => s + (x[k] || 0), 0);
  const worth = sum(days, "full"), lost = sum(days, "lost");
  return {
    epochs: days.length,
    worth, made: sum(days, "paid"), lost,
    confirmCut: Math.max(0, sum(days, "cut")),
    feesPaid: sum(days, "fees"), feesReceived: sum(days, "received"),
    paidWorth: worth - lost,                                   // what its weight was worth in the epochs it was paid
    zero: days.filter((x) => x.cause).map((x) => ({ e: x.e, gnk: x.full, cause: x.cause, ratio: x.ratio, missed: x.missed })).sort((a, b) => b.e - a.e),
    close: days.filter((x) => x.close).map((x) => ({ e: x.e, ratio: x.ratio, missed: x.missed })).sort((a, b) => b.e - a.e),
    // Had it all been fixed 7, 14 or 30 epochs ago. Lost, cut and fees are from the records; machine fixes are
    // rough (today's gaps, as if they had been there in every epoch it took part in).
    windows: [7, 14, 30].map((k) => {
      const from = window[Math.min(k, window.length) - 1];
      const ds = days.filter((x) => x.e >= from);
      return { epochs: k, in: ds.length, made: sum(ds, "paid"), lost: sum(ds, "lost"), cut: Math.max(0, sum(ds, "cut")), fees: sum(ds, "fees"), rough: ds.length * machineDay };
    })
  };
}

/**
 * This epoch so far, from the chain's running record of the host.
 *   now: { requests, missed, confirmation, leftOut }  (confirmation null when
 *        unknown; leftOut is the chain's reason when it has already removed
 *        the host from this epoch)
 * level 3 = the epoch is already lost, 2 = over a line that costs the whole
 * epoch, 1 = close to one, 0 = clear.
 */
function live(now) {
  if (!now) return null;
  const total = (now.requests || 0) + (now.missed || 0);
  const missedShare = total > 0 ? now.missed / total : null;
  if (now.leftOut) return { total, missedShare, confirmation: now.confirmation === undefined ? null : now.confirmation, level: 3, flags: [{ code: "left-out", level: 3, reason: now.leftOut }] };
  const flags = [];
  if (missedShare !== null && total >= LINES.minRequests) {
    if (missedShare > LINES.missed) flags.push({ code: "missed", level: 2, share: missedShare, of: total });
    else if (missedShare > LINES.liveCloseMissed) flags.push({ code: "missed", level: 1, share: missedShare, of: total });
  }
  const c = now.confirmation;
  if (c !== null && c !== undefined) {
    if (c < LINES.confirmation) flags.push({ code: "confirmation", level: 2, ratio: c });
    else if (c < LINES.closeConfirmation) flags.push({ code: "confirmation", level: 1, ratio: c });
  }
  return { total, missedShare, confirmation: c === undefined ? null : c, level: flags.reduce((m, x) => Math.max(m, x.level), 0), flags };
}

/**
 * The to-do list of a host, biggest first. `host` is its record from the
 * snapshot (summary fields + moves found today); `now` is live() for it, or
 * null. Each item is a kind and its figures; the screen writes the words.
 *   size   what it is placed by: GNK per epoch
 *   key    stable across readings: the same thing has the same key next time
 */
function todo(host, now) {
  const list = [];
  const n = Math.max(1, host.epochs || 0);
  if (now && now.level > 0) for (const f of now.flags) list.push({ kind: "live-" + f.code, key: "live-" + f.code, size: Infinity, level: f.level, share: f.share, of: f.of, ratio: f.ratio, reason: f.reason, atStake: host.fullDay || 0 });
  if ((host.zero || []).length) {
    const by = {};
    for (const z of host.zero) by[z.cause] = (by[z.cause] || 0) + 1;
    list.push({ kind: "lost", key: "lost", size: host.lost / n, gnk: host.lost, times: host.zero.length, epochs: host.epochs, by, e: host.zero.length === 1 ? host.zero[0].e : null });
  }
  if (host.paidWorth > 0 && host.confirmCut / host.paidWorth >= 0.01) {
    list.push({ kind: "confirm", key: "confirm", size: host.confirmCut / n, gnk: host.confirmCut, epochs: host.epochs, lower: host.confirmCut / host.paidWorth });
  }
  for (const m of host.moves || []) list.push({ ...m, key: m.key || m.kind });
  return list.sort((a, b) => (b.size || 0) - (a.size || 0));
}

/** What today's fixes would add per epoch: everything with a figure of its own. (Kinds kept from before that rested on reported GPUs are left out.) */
const couldAdd = (host) => (host.moves || []).filter((m) => m.kind !== "model" && m.kind !== "peer" && m.gnkDay != null).reduce((s, m) => s + m.gnkDay, 0);

/*
 * MEASURED AGAIN, machine by machine (read in Gonka's own code and on the live
 * chain, 2026-11-23: inference-chain/x/inference/module/confirmation_poc.go).
 *
 * About four times an epoch, at a block nobody knows ahead (the chain's
 * expected_confirmations_per_epoch = 4), the network makes the machines prove
 * their work again: two blocks' notice (inference_validation_cutoff), then 35
 * blocks of proving (poc_stage_duration). A sample of the machines is told to
 * keep serving inference instead, and those count in full. The host's
 * confirmed weight, which the whole epoch is paid on, is the LOWEST of those
 * readings (foldEventReadings: "min-take"). If a reading is under half of its
 * weight after the chain's tolerance, the host is left out of the epoch.
 *
 * The chain answers, per re-measurement, what every machine proved
 * (all_mlnode_weight_distributions/{trigger height}) and, for the newest one
 * only, which machines it kept serving (preserved_nodes_snapshot). The machine
 * figures themselves stay: on 2026-12-01 they were read back to epoch 430
 * (an earlier note here said the chain erases them after an epoch; it does
 * not). So a finished epoch can be read machine by machine too: machinesIn().
 *
 * A reading is not in the units of the weight at the epoch's start (the chain
 * scales each by how long the proving really ran, the same for every host), so
 * a machine is judged against the network's middle machine in the same
 * re-measurement: 1.00 = it did as the middle machine did. Under 0.909 it is
 * "low": that figure is the chain's own tolerance (pocDeviationCoeff).
 */
const TOLERANCE = 0.909;
const middleOf = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

/**
 * One host's machines in an epoch's re-measurements.
 *   all     [{ host, id, w, eff }]  every machine of the epoch on the whole network: the work it proved at the
 *           epoch's start, and eff = that work × its model's rate (its part of its host's weight)
 *   events  [{ n, height, at, raw: { "host|id": reading }, kept: ["host|id", …] | null }]   kept null = the chain no longer says
 * Each machine in each event is one of:
 *   held     it proved as the network's middle machine did (rel ≥ 0.909)
 *   low      it proved clearly less (rel is how much of the middle machine's result)
 *   kept     the network told it to keep serving inference: counted in full
 *   none     it gave no reading and was not kept serving: counted as nothing
 *   unknown  it gave no reading, and the chain no longer says whether it was kept serving
 * short = the part of the host's weight that came out low or missing in that event, as a share.
 */
function remeasured(host, all, events) {
  const mine = all.filter((x) => x.host === host && x.w > 0);
  const total = mine.reduce((s, x) => s + (x.eff || 0), 0);
  const rows = new Map(mine.map((x) => [x.id, { id: x.id, w: x.w, got: [] }]));
  const evs = [];
  for (const ev of events) {
    const ratios = [];
    for (const x of all) { const r = ev.raw[`${x.host}|${x.id}`]; if (x.w > 0 && r > 0) ratios.push(r / x.w); }
    const mid = ratios.length >= 10 ? middleOf(ratios) : null;       // too few machines measured to call a middle
    const kept = ev.kept ? new Set(ev.kept) : null;
    const e = { n: ev.n, height: ev.height, at: ev.at || null, judged: mid !== null, held: 0, low: 0, kept: 0, none: 0, unknown: 0, short: 0 };
    let short = 0;
    for (const x of mine) {
      const key = `${host}|${x.id}`, r = ev.raw[key];
      let cell;
      if (r > 0) {
        const rel = mid ? r / x.w / mid : null;
        cell = rel !== null && rel < TOLERANCE ? { state: "low", rel } : { state: "held", rel };
        if (cell.state === "low") short += (x.eff || 0) * (1 - rel);
      } else if (kept) {
        cell = { state: kept.has(key) ? "kept" : "none" };
        if (cell.state === "none") short += x.eff || 0;
      } else cell = { state: "unknown" };
      e[cell.state]++;
      rows.get(x.id).got.push(cell);
    }
    e.short = total > 0 ? short / total : 0;
    evs.push(e);
  }
  const bad = (c) => c.state === "low" || c.state === "none";
  const weight = (m) => m.got.reduce((s, c) => s + (c.state === "none" ? 1 : c.state === "low" ? 1 - c.rel : 0), 0) * m.w;
  return {
    events: evs, machines: mine.length,
    // the machines there is something to say about, the costliest first
    flagged: [...rows.values()].filter((m) => m.got.some(bad)).sort((a, b) => weight(b) - weight(a)),
    unknown: [...rows.values()].filter((m) => !m.got.some(bad) && m.got.some((c) => c.state === "unknown")).map((m) => m.id),
    worst: evs.reduce((m, e) => Math.max(m, e.short), 0)
  };
}

/*
 * A FINISHED EPOCH, MACHINE BY MACHINE: which re-measurement took the weight off, when, and which machines.
 *
 * The chain keeps what every machine proved in every re-measurement of a past epoch (checkup-build.js readMachines).
 * It does not keep which machines it told to keep serving, and those give no reading either while counting in full
 * (about a quarter of all readings are missing this way, in epochs where nothing was taken off anybody). So:
 *
 *   low      a machine that gave a reading under 91% of what the network's middle machine proved in the same
 *            re-measurement. That is a fact of the record.
 *   silent   a machine that gave no reading. Kept serving, or proved nothing: the record does not say which. It is
 *            only named when the low readings do not explain what the epoch took off.
 *
 * The epoch is paid on its worst re-measurement. That one is found by what it could have taken off: for each
 * re-measurement, `lo` is the part of the host's weight that came out low (certain) and `hi` is that plus every
 * silent machine (the most it can have been). `short` is what the epoch really took off: 1 − confirmed weight ÷ the
 * work its machines proved at the start (at the epoch's rates). The deciding re-measurement is
 *   - for an epoch that paid nothing: the first one that could have put it under half (after it, the host is out);
 *   - otherwise the one whose low readings explain `short`, or failing that, the one with the most low readings
 *     among those that could explain it with silent machines counted in.
 * how: "low" (the low readings explain it), "both", "silent" (only machines with no reading could), "" (the readings
 * do not show it). Figures within 8 points count as explained: the chain's own units are not exact to us.
 *
 * Where the kept-serving list of a re-measurement was read in time (checkup-build.js readMachines: ev[k][3] = 1, and a
 * reading of -1 for a machine that was kept serving), nothing is left to weigh: a machine kept serving counts in full,
 * and one with no reading was asked to prove and proved nothing. That one is listed with the low ones, at 0.
 *
 *   rec     { models, ev: [[sequence, height, time, 1 when its kept-serving list was read]], hosts: { address: [[id, model index, work, reading…]] } }
 *   rates   { model id: rate }     cw: the host's confirmed weight in that epoch     lost: the epoch paid it nothing
 * Returns null when the record has nothing on the host, else
 *   { events, machines, short, how, n (which re-measurement, from 1; 0 = none found), at,
 *     low: [[id, part of the middle machine's result]] worst first, lowN,
 *     silent: [id] (those that did give a reading elsewhere in the epoch first), silentN, silentAll (how many of them
 *     gave no reading in the whole epoch),
 *     lowAny: [[id, worst result, time of it, in how many re-measurements]]   every machine that came out low at all,
 *     per: [[machines that came out low, machines with no result on record]]   one for each re-measurement, in order }
 */
const NEAR = 0.08;
/**
 * The network's side of an epoch's machine record, worked out once per record:
 *   mids   the middle machine's reading ÷ work in each re-measurement (null when fewer than ten were measured)
 *   work   { model index: the middle machine's work at the epoch's start } for models with ten machines or more
 *   low    per re-measurement, { address: how many of its machines came out low or proved nothing } and how many
 *          hosts had a machine measured in it: "was it network-wide" is judged by the number of hosts
 */
const netMemo = new WeakMap();
function netOf(rec) {
  if (netMemo.has(rec)) return netMemo.get(rec);
  const K = rec && rec.ev ? rec.ev.length : 0, mids = [], low = [];
  for (let k = 0; k < K; k++) {
    const r = [];
    for (const list of Object.values(rec.hosts)) for (const x of list) if (x[2] > 0 && x[3 + k] > 0) r.push(x[3 + k] / x[2]);
    mids.push(r.length >= 10 ? middleOf(r) : null);
  }
  for (let k = 0; k < K; k++) {
    const by = {}; let hosts = 0;
    for (const [a, list] of Object.entries(rec.hosts)) {
      let measured = 0, bad = 0;
      for (const x of list) {
        if (!(x[2] > 0) || x[3 + k] < 0) continue;
        if (x[3 + k] > 0) { measured++; if (mids[k] && x[3 + k] / x[2] / mids[k] < TOLERANCE) bad++; }
        else if (rec.ev[k][3]) { measured++; bad++; }
      }
      if (measured) hosts++;
      if (bad) by[a] = bad;
    }
    low.push({ by, hosts });
  }
  const per = {};
  for (const list of Object.values(rec.hosts)) for (const x of list) if (x[2] > 0) (per[x[1]] = per[x[1]] || []).push(x[2]);
  const work = {};
  for (const [mi, a] of Object.entries(per)) if (a.length >= 10) work[mi] = middleOf(a);
  const out = { mids, low, work };
  netMemo.set(rec, out);
  return out;
}

/*
 * ITS MACHINES, EPOCH BY EPOCH: one row a machine, one column an epoch, from the machine records the store holds.
 *
 * A cell says how the machine did in that epoch's re-measurements, as a short code:
 *   "h"     held: every reading it gave was within the chain's tolerance of the network's middle machine
 *   "l63"   low: its lowest reading was 63% of the middle machine's (under 91%)
 *   "n"     it was asked to prove and proved nothing (only said when the kept-serving list of that re-measurement was read)
 *   "q"     no reading in the re-measurement that took weight off the epoch, which the low readings do not explain
 *           (machinesIn: how "silent" or "both"): it may be one of the machines behind it
 *   "s"     no reading in any re-measurement, and the record does not say whether it was kept serving
 *   "k"     kept serving every time: counted in full
 *   "u"     the epoch had no re-measurement
 *   "z"     it was listed and proved no work at the epoch's Proof of Compute: no weight from it that epoch
 *   "g"     a gap: it was among the host's machines before and after, and not in this epoch. The chain lists only the
 *           machines that proved work at the epoch's Proof of Compute, so it proved none, or it was taken out for it
 *   ""      before it was first listed, or after it was last listed, or an epoch with no machine record for the host
 *
 * The columns are the epochs looked at, all of them, so the picture lines up with the epoch-by-epoch chart: an epoch
 * the host took no part in, or whose machines have not been read yet, is an empty column (counts: null).
 *
 * Returns null when no epoch of the window has the host's machines on record, else
 *   { epochs: [e…], on, rows: [[id, [code…], [work at the start…]]…], counts: [[machines, held, low, nothing, silent, zero] | null…],
 *     renamed, now, everLow, gaps, worst: { id, epochs } | null, together: […], togetherN, less: […], lessN }
 *   on = how many of the epochs have its machines on record.
 *   mach is the host's { epoch: machinesIn() } (for "q"); now = its machines in the newest epoch, which are the first
 *   `now` rows; everLow = how many of those came out low or proved nothing at least once; gaps = how many of them
 *   have a gap.
 *
 *   rows      machines of the newest epoch first, the ones that came out low most often on top. Left out (renamed:
 *             true) for a host that gives its machines new names every epoch: a row would be one cell long
 *   together  re-measurements in which a quarter or more of its machines, and at least three, came out low or proved
 *             nothing at once, while fewer than about half of the other hosts had any such machine: the newest first,
 *             { e, n, k, at, ids, low, of, share (what their names share, or ""), others: { hit, of } }
 *   less      machines that prove clearly less than they did, and went on doing so: { id, since, before, after, by }.
 *             before and after are the middle of its own work at the start of the epochs before and since, as
 *             measured, and by is how much less that is. It has to show twice: in its own work, and next to the
 *             network's middle machine on the same model in each epoch (so a change every machine saw does not
 *             count; on 2026-12-02 that second test alone named machines whose work had not moved, because stronger
 *             machines had joined and moved the middle).
 *   more      the mirror of it: machines that prove clearly more than they did, and went on doing so (the same two
 *             tests, turned round). by is how much more. This is how a change tried on one machine shows.
 *   epochs    is { epoch: { mach: record } } (the store's own epochs), window the epochs looked at.
 */
const TOGETHER = { part: 0.25, least: 3 };
const LESS = { fall: 0.8, stays: 0.87, before: 4, after: 3 };
const MORE = { rise: 1.2, stays: 1.12, after: 2 };       // a rise shows sooner than a fall has to: two epochs are enough to say "it seems to have worked"
function machineGrid(address, epochs, window, mach) {
  const cols = window.slice(), counts = [], by = new Map(), together = [];
  for (let ci = 0; ci < cols.length; ci++) {
    const e = cols[ci];
    const rec = epochs && epochs[e] && epochs[e].mach;
    const rows = rec && rec.hosts && rec.hosts[address];
    if (!rows || !rows.length) { counts.push(null); continue; }
    const K = rec.ev.length, net = netOf(rec);
    const c = [rows.length, 0, 0, 0, 0, 0];
    const lowAt = Array.from({ length: K }, () => []);
    let asked = Array(K).fill(0);
    for (const x of rows) {
      const id = String(x[0]), w = x[2];
      let code;
      if (!(w > 0)) code = "z";
      else if (!K) code = "u";
      else {
        let worst = null, got = 0, kept = 0, nothing = 0;
        for (let k = 0; k < K; k++) {
          const v = x[3 + k];
          if (v < 0) { kept++; continue; }
          asked[k]++;
          if (v > 0) {
            got++;
            if (net.mids[k]) { const r = v / w / net.mids[k]; if (worst === null || r < worst) worst = r; if (r < TOLERANCE) lowAt[k].push(id); }
          } else if (rec.ev[k][3]) { nothing++; lowAt[k].push(id); }
        }
        code = nothing ? "n" : worst !== null && worst < TOLERANCE ? "l" + Math.max(0, Math.round(worst * 100)) : got ? "h" : kept ? "k" : "s";
        // the re-measurement that took the weight off, where the low readings do not explain it: no reading there
        const m = mach && mach[e];
        if (m && m.n && (m.how === "silent" || m.how === "both") && x[3 + m.n - 1] === 0 && code[0] !== "l" && code !== "n") code = "q";
      }
      c[code === "z" ? 5 : code === "s" || code === "q" ? 4 : code === "n" ? 3 : code[0] === "l" ? 2 : 1]++;
      const row = by.get(id) || { id, codes: [], works: [], models: [] };
      row.codes[ci] = code; row.works[ci] = w; row.models[ci] = x[1];
      by.set(id, row);
    }
    counts.push(c);
    const working = rows.filter((x) => x[2] > 0).length;
    for (let k = 0; k < K; k++) {
      // where the kept-serving list was not read, a machine with no reading is not counted as asked: it may have been kept
      const of = rec.ev[k][3] ? asked[k] : rows.filter((x) => x[2] > 0 && x[3 + k] > 0).length;
      if (lowAt[k].length < TOGETHER.least || !(of > 0) || lowAt[k].length / Math.max(of, working * TOGETHER.part) < TOGETHER.part) continue;
      const others = Object.keys(net.low[k].by).filter((a) => a !== address).length;
      const hostsOf = Math.max(0, net.low[k].hosts - 1);
      if (hostsOf > 0 && others / hostsOf >= LINES.manyHosts) continue;       // about half of the other hosts or more had it too: not this node's
      together.push({ e, n: k + 1, k: K, at: rec.ev[k][2] || "", ids: lowAt[k].slice(0, 12), low: lowAt[k].length, of, share: sharedName(lowAt[k], rows.map((x) => String(x[0]))), others: { hit: others, of: hostsOf } });
    }
  }
  const on = counts.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
  if (!on.length) return null;
  const N = cols.length, last = on[on.length - 1];
  const rows = [...by.values()].map((r) => {
    let first = -1, end = -1;
    for (let i = 0; i < N; i++) if (r.codes[i] !== undefined) { if (first < 0) first = i; end = i; }
    for (let i = 0; i < N; i++) if (r.codes[i] === undefined) { r.codes[i] = i > first && i < end && counts[i] ? "g" : ""; r.works[i] = 0; }
    return r;
  });
  const bad = (r) => r.codes.filter((c) => c === "n" || c[0] === "l").length;
  const quiet = (r) => r.codes.filter((c) => c === "q" || c === "g" || c === "z").length;
  // a host that gives its machines new names every epoch: of the names of an epoch, under half were there the epoch before
  const stay = [];
  for (let j = 1; j < on.length; j++) {
    const i = on[j], p = on[j - 1];
    let both = 0, here = 0;
    for (const r of rows) if (r.codes[i] && r.codes[i] !== "g") { here++; if (r.codes[p] && r.codes[p] !== "g") both++; }
    if (here) stay.push(both / here);
  }
  const renamed = stay.length >= 2 && middleOf(stay) < 0.5;
  rows.sort((a, b) => Number(!!b.codes[last]) - Number(!!a.codes[last]) || bad(b) - bad(a) || quiet(b) - quiet(a) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const nowRows = rows.filter((r) => r.codes[last]);
  const troubled = nowRows.filter((r) => bad(r) > 0);

  /* proves less than it did: its work next to the network's middle machine on the same model, epoch by epoch */
  const less = [], more = [];
  if (!renamed) for (const r of nowRows) {
    const pts = [];
    for (const i of on) {
      const rec = epochs[cols[i]].mach, mid = r.works[i] > 0 ? netOf(rec).work[r.models[i]] : 0;
      if (mid > 0 && rec.models[r.models[i]] === epochs[cols[last]].mach.models[r.models[last]]) pts.push({ i, w: r.works[i], x: r.works[i] / mid });
    }
    if (pts.length < LESS.before + LESS.after || pts[pts.length - 1].i !== last) continue;
    let best = null;
    for (let p = LESS.before; p <= pts.length - LESS.after; p++) {
      const fell = (key) => {
        const before = middleOf(pts.slice(0, p).map((q) => q[key])), after = middleOf(pts.slice(p).map((q) => q[key]));
        // clearly less, and it has stayed down
        return before > 0 && after <= LESS.fall * before && pts.slice(p).every((q) => q[key] <= LESS.stays * before) ? after / before : null;
      };
      const own = fell("w"), next = fell("x");
      if (own === null || next === null) continue;
      if (!best || own < best.ratio) best = { p, ratio: own };
    }
    if (best) { less.push({ id: r.id, since: cols[pts[best.p].i], before: Math.round(middleOf(pts.slice(0, best.p).map((q) => q.w))), after: Math.round(middleOf(pts.slice(best.p).map((q) => q.w))), by: Number((1 - best.ratio).toFixed(3)) }); continue; }
    let up = null;
    for (let p = LESS.before; p <= pts.length - MORE.after; p++) {
      const rose = (key) => {
        const before = middleOf(pts.slice(0, p).map((q) => q[key])), after = middleOf(pts.slice(p).map((q) => q[key]));
        return before > 0 && after >= MORE.rise * before && pts.slice(p).every((q) => q[key] >= MORE.stays * before) ? after / before : null;
      };
      const own = rose("w"), next = rose("x");
      if (own === null || next === null) continue;
      if (!up || own > up.ratio) up = { p, ratio: own };
    }
    if (up) more.push({ id: r.id, since: cols[pts[up.p].i], before: Math.round(middleOf(pts.slice(0, up.p).map((q) => q.w))), after: Math.round(middleOf(pts.slice(up.p).map((q) => q.w))), by: Number((up.ratio - 1).toFixed(3)) });
  }
  less.sort((a, b) => (b.before - b.after) - (a.before - a.after));
  more.sort((a, b) => (b.after - b.before) - (a.after - a.before));
  together.reverse();
  return {
    epochs: cols, on: on.length, counts, renamed,
    rows: renamed ? [] : rows.slice(0, 240).map((r) => [r.id, r.codes, r.works]),
    now: counts[last][0], everLow: renamed ? null : troubled.length, gaps: renamed ? null : nowRows.filter((r) => r.codes.includes("g")).length,
    worst: !renamed && troubled.length ? { id: troubled[0].id, epochs: bad(troubled[0]) } : null,
    together: together.slice(0, 6), togetherN: together.length,
    less: less.slice(0, 8), lessN: less.length,
    more: more.slice(0, 8), moreN: more.length
  };
}
/** What the names of some machines share and the host's other machines do not: "SM-02" for SM-02-001, SM-02-007. "" when nothing tells them apart. */
function sharedName(ids, all) {
  if (ids.length < 2) return "";
  let p = ids[0];
  for (const id of ids) { let i = 0; while (i < p.length && i < id.length && p[i] === id[i]) i++; p = p.slice(0, i); }
  p = p.replace(/[\d]*$/, "").replace(/[-_. ]+$/, "");
  if (p.length < 2) return "";
  const set = new Set(ids);
  return all.some((id) => !set.has(id) && id.startsWith(p)) || !all.some((id) => !set.has(id)) ? "" : p;
}
function machinesIn(address, rec, rates, cw, lost) {
  const rows = rec && rec.hosts && rec.hosts[address];
  const K = rec && rec.ev ? rec.ev.length : 0;
  if (!rows || !rows.length) return null;
  const eff = (x) => x[2] * (Number((rates || {})[rec.models[x[1]]]) || 0);
  const total = rows.reduce((s, x) => s + eff(x), 0);
  if (!(total > 0)) return null;
  const mids = netOf(rec).mids;
  const rel = (x, k) => (x[2] > 0 && x[3 + k] > 0 && mids[k] ? x[3 + k] / x[2] / mids[k] : null);
  const evs = [];
  for (let k = 0; k < K; k++) {
    let lo = 0, hi = 0;
    const low = [], silent = [];
    for (const x of rows) {
      if (!(x[2] > 0)) continue;
      if (x[3 + k] < 0) continue;                                 // kept serving: counted in full
      const r = rel(x, k);
      if (r === null) {
        if (!(x[3 + k] > 0)) {
          if (rec.ev[k][3]) { lo += eff(x); hi += eff(x); low.push([x[0], 0, x[2]]); }      // asked to prove, proved nothing
          else { hi += eff(x); silent.push(x); }
        }
        continue;
      }
      if (r < TOLERANCE) { lo += eff(x) * (1 - r); hi += eff(x) * (1 - r); low.push([x[0], Number(r.toFixed(3)), x[2]]); }
    }
    evs.push({ k, lo: lo / total, hi: hi / total, low: low.sort((a, b) => a[1] - b[1]), silent });
  }
  const short = Math.min(1, Math.max(0, 1 - (Number(cw) || 0) / total));
  let pick = null, how = "";
  if (lost) {
    pick = evs.find((e) => e.hi >= LINES.confirmation - NEAR) || null;
    if (pick) how = pick.lo >= LINES.confirmation - NEAR ? "low" : pick.lo > 0.02 ? "both" : "silent";
  } else if (short > 0.03) {
    const byLow = evs.slice().sort((a, b) => b.lo - a.lo)[0];
    if (byLow && byLow.lo >= short - NEAR && byLow.lo > 0.02) { pick = byLow; how = "low"; }
    else {
      pick = evs.filter((e) => e.hi >= short - NEAR).sort((a, b) => b.lo - a.lo || b.hi - a.hi)[0] || null;
      if (pick) how = pick.lo > 0.02 ? "both" : "silent";
    }
  }
  // every machine that came out low at all in this epoch: its worst result, when, and how often
  const any = new Map();
  for (const e of evs) for (const [id, r, w] of e.low) {
    const a = any.get(id) || { id, worst: 2, at: "", times: 0, w: 0 };
    a.times++;
    if (r < a.worst) { a.worst = r; a.at = rec.ev[e.k][2] || ""; a.w = w; }
    any.set(id, a);
  }
  if (pick && !pick.low.length && !pick.silent.length) { pick = null; how = ""; }
  const measured = (x) => x.slice(3).some((v) => v > 0);
  const silent = pick && how !== "low" ? pick.silent.slice().sort((a, b) => Number(measured(b)) - Number(measured(a)) || eff(b) - eff(a)) : [];
  return {
    events: K, machines: rows.filter((x) => x[2] > 0).length, short: Number(short.toFixed(4)), how,
    n: pick ? pick.k + 1 : 0, at: pick ? rec.ev[pick.k][2] || "" : "",
    low: pick ? pick.low.slice(0, 12) : [], lowN: pick ? pick.low.length : 0,
    silent: silent.slice(0, 12).map((x) => x[0]), silentN: silent.length, silentAll: silent.filter((x) => !measured(x)).length,
    lowAny: [...any.values()].sort((a, b) => b.times - a.times || a.worst - b.worst).slice(0, 40).map((a) => [a.id, a.worst, a.at, a.times, a.w]),
    per: evs.map((e) => [e.low.length, e.silent.length])
  };
}

/*
 * BEFORE AND AFTER. The day somebody first marks a thing as done, the screen
 * keeps how the node stood (baseline): what it kept of what its weight was
 * worth over the epochs before (made ÷ worth: epochs lost, weight confirmed
 * lower and fees all show in that one figure), and the work its machines
 * proved that day, model by model. From then on every finished epoch is set
 * against the same epoch "without the changes" (since):
 *
 *   its weight without = the work its machines proved that day × this epoch's rate of each model
 *   worth without      = minted × weight without ÷ (all hosts' weight − its weight + its weight without)
 *   made without       = worth without × what it kept before
 *
 * "Made" is the chain's record. "Without the changes" is an estimate: it
 * assumes the machines would have gone on proving what they proved that day
 * and that the node would have kept what it kept before. What the changes
 * brought splits exactly in two: more weight, and keeping more of it.
 */

/*
 * WHAT CHANGED ON THE NODE, noticed by itself. Each time the Checkup is looked at in a new epoch, how the node is made
 * up (snapshot) is set beside how it was made up the last time, and what differs is written down with the epoch:
 *
 *   machines   machines it lists                     gpus     GPUs it reports
 *   model+ / model-   a model it runs now and did not, or the other way round
 *   fee        the part of its pay it gives up for models it does not run
 *   work       the work its machines proved on a model at the epoch's start, when it moved by a tenth or more
 *
 * A change is { k, a, b, m? }: the kind, the figure before and now, and the model it is about.
 * journal(start, host, epoch, at) returns what the screen keeps: { snap, snapEpoch, log: [{ e, at, ch: [change…] }] }.
 */
function snapshot(host) {
  const work = {};
  for (const [m, w] of Object.entries((host && host.work) || {})) work[m] = Math.round(w);
  return { machines: (host && host.machines) || 0, gpus: (host && host.gpus) || 0, models: ((host && host.models) || []).slice().sort(), fee: Number(((host && host.feeRate) || 0).toFixed(4)), work };
}
function changes(a, b) {
  const out = [];
  if (!a || !b) return out;
  if (a.machines !== b.machines) out.push({ k: "machines", a: a.machines, b: b.machines });
  if (a.gpus !== b.gpus) out.push({ k: "gpus", a: a.gpus, b: b.gpus });
  for (const m of b.models) if (!a.models.includes(m)) out.push({ k: "model+", m });
  for (const m of a.models) if (!b.models.includes(m)) out.push({ k: "model-", m });
  if (Math.abs(a.fee - b.fee) >= 0.005) out.push({ k: "fee", a: a.fee, b: b.fee });
  for (const m of Object.keys(b.work)) {
    const x = a.work[m] || 0, y = b.work[m] || 0;
    if (x > 0 && y > 0 && Math.abs(y / x - 1) >= 0.1) out.push({ k: "work", m, a: x, b: y });
  }
  return out;
}
function journal(start, host, epoch, at) {
  const now = snapshot(host), log = ((start && start.log) || []).slice();
  if (!start || !start.snap) return { snap: now, snapEpoch: epoch, log };
  if (start.snapEpoch === epoch) return { snap: start.snap, snapEpoch: epoch, log };       // one look an epoch is written down
  const ch = changes(start.snap, now);
  if (ch.length) log.push({ e: epoch, at: at || null, ch });
  return { snap: now, snapEpoch: epoch, log: log.slice(-60) };
}

/** How a node stands today, to be kept when it starts changing things. `host` is its record in the Checkup's file. */
function baseline(host, window) {
  const paidWorth = host.paidWorth || 0;
  // what it was paid of everything those epochs held for it (paid + missed): the share the screen shows, never over 100%.
  // (`keep` is paid over what its own weight was worth; with fees received from other hosts it can pass 1, so it is
  // used only to estimate "as it stood that day", never shown.)
  const whole = (host.made || 0) + (host.lost || 0) + (host.confirmCut || 0) + (host.feesPaid || 0);
  return {
    from: window.from, to: window.to, epochs: host.epochs || 0,
    keep: host.worth > 0 ? host.made / host.worth : null,
    paidShare: whole > 0 ? (host.made || 0) / whole : null,
    lostTimes: (host.zero || []).length,
    cutShare: paidWorth > 0 ? host.confirmCut / paidWorth : 0,
    feeShare: paidWorth - host.confirmCut > 0 ? host.feesPaid / (paidWorth - host.confirmCut) : 0,
    work: host.work && Object.keys(host.work).length ? host.work : null
  };
}

/**
 * Every finished epoch since the start, against the same epoch without the changes.
 *   start   { epoch, base, rows? }   the epoch that was running when it started (still "before"), baseline() of that
 *           day, and the rows worked out on earlier visits: the file only holds the last 30 epochs, so the screen
 *           keeps each epoch once it has been compared and hands them back here
 *   host    its record in the file: days = [[epoch, paid, lost, cut, fees, its weight], …]
 *   epochs  { epoch: { minted, all, rates: { model: rate } } }
 * A row is [epoch, made, made without, worth, worth without, lost (0/1), cut, fees].
 * null when the start has nothing to compare with; epochs: 0 while no epoch has finished since.
 */
function since(start, host, epochs) {
  const b = start && start.base;
  if (!b || b.keep === null || b.keep === undefined) return null;
  const by = new Map();
  for (const r of (start.rows || [])) if (Array.isArray(r) && r.length >= 8 && r[0] > start.epoch) by.set(r[0], r);
  for (const x of ((host && host.days) || [])) {
    const [e, paid, lostGnk, cutGnk, feesGnk, w] = x;
    const ep = epochs && epochs[e];
    if (!(e > start.epoch) || !ep || x.length < 6) continue;
    const full = ep.all > 0 ? (w / ep.all) * ep.minted : 0;
    // the weight it would have had with the machines of the day it started
    const wWithout = b.work ? Object.entries(b.work).reduce((s, [model, raw]) => s + raw * ((ep.rates || {})[model] || 0), 0) : w;
    const all = ep.all - w + wWithout;
    const fullWithout = all > 0 ? (wWithout / all) * ep.minted : 0;
    by.set(e, [e, paid, fullWithout * b.keep, full, fullWithout, lostGnk > 0 ? 1 : 0, cutGnk, feesGnk]);   // a fresh reading replaces a kept one
  }
  const rows = [...by.values()].sort((x, y) => x[0] - y[0]);
  if (!rows.length) return { epochs: 0 };
  let made = 0, without = 0, worth = 0, worthWithout = 0, lost = 0, paidWorth = 0, cut = 0, fees = 0, missed = 0;
  for (const [, paid, w0, full, fullWithout, wasLost, cutGnk, feesGnk] of rows) {
    made += paid; without += w0; worth += full; worthWithout += fullWithout;
    if (wasLost) { lost++; missed += full; } else { paidWorth += full; cut += cutGnk; fees += feesGnk; missed += Math.max(0, cutGnk) + Math.max(0, feesGnk); }
  }
  // paid of everything those epochs held for it (paid + missed), as at the top of the card: never over 100%, also for a
  // host that is paid fees by other hosts. A start kept before 2026-12-07 has no such figure: its old one, held at 100%.
  const shareBefore = b.paidShare !== null && b.paidShare !== undefined ? b.paidShare : Math.min(1, b.keep);
  return {
    epochs: rows.length, from: rows[0][0], to: rows[rows.length - 1][0],
    made, without, brought: made - without,
    fromWeight: (worth - worthWithout) * b.keep,           // its machines prove more (or less) than on the day it started
    fromKeeping: made - worth * b.keep,                    // it keeps more (or less) of what its weight is worth
    weightKnown: !!b.work,
    keepBefore: shareBefore, keepSince: made + missed > 0 ? made / (made + missed) : null,
    lostBefore: [b.lostTimes || 0, b.epochs || 0], lostSince: [lost, rows.length],
    cutBefore: b.cutShare || 0, cutSince: paidWorth > 0 ? cut / paidWorth : null,
    feeBefore: b.feeShare || 0, feeSince: paidWorth - cut > 0 ? fees / (paidWorth - cut) : null,
    rows
  };
}

/*
 * WHAT A HOST'S RECORDS SHOW, cause by cause, so the screen can say it plainly
 * and say what is still going on:
 *
 *   normal   how much lower its weight is confirmed in its own middle epoch
 *            (the middle of the epochs it was paid in).
 *   usual    what is usual for the network: how much lower the network's
 *            middle host is confirmed in its middle epoch (usualNet). THE
 *            YARDSTICK IS THE OTHER HOSTS, NEVER THIS HOST'S OWN MIDDLE EPOCH.
 *            Until 2026-12-06 it was its own: a host confirmed 5% lower in
 *            most of its epochs was told that all of it was "the small cut
 *            every host sees, nothing to do", while the middle host saw 1.3%
 *            and five hosts none. Per paid epoch:
 *              usual part  min(cut, usual × what its weight was worth)
 *              over        the rest: beyond what is usual for the network
 *   bad      the epochs confirmed more than 5% lower, what each cost, and what
 *            it cost over the usual. With how many hosts were hit in the same
 *            epoch: many at once points away from this node alone.
 *   overSmall, smallEpochs
 *            what it cost over the usual in its other paid epochs (each 5%
 *            lower or less), and in how many: a little in many epochs. Its
 *            own. 0 when no yardstick is given.
 *   byEpoch  { epoch: { full, over, others, wide } } for every epoch it took
 *            part in: what its weight was worth, what its cut cost over the
 *            usual, and how many of the other hosts were hit.
 *   lost     its lost epochs, each with how many hosts lost the same one.
 *   fees     in how many epochs they were taken, from when to when, and
 *            whether they are still taken today.
 *
 *   host    its record in the file: days = [[epoch, paid, lost, cut, fees, its weight], …], zero, feeRate
 *   epochs  { epoch: { minted, all } }   to turn its weight into what it was worth
 *   hit     { epoch: [hosts in it, hosts that lost it, hosts confirmed over 5% lower, the share of the
 *           network's weight those hosts held] } or null
 *   usualNet  the network's middle host's `normal` (usualOf below), or null: then its own stands in, as before
 */
function detail(host, epochs, hit, usualNet = null) {
  const at = (e) => (hit && hit[e]) || null;
  const rows = ((host && host.days) || []).map((x) => {
    const [e, paid, lost, cut, fees, w] = x;
    const ep = epochs && epochs[e];
    const full = ep && ep.all > 0 && w > 0 ? (w / ep.all) * ep.minted : paid + lost + cut + fees;
    // its own part of the network's weight in that epoch, to leave it out when the others are counted
    return { e, paid, lost, cut, fees, full, mine: ep && ep.all > 0 && w > 0 ? w / ep.all : 0 };
  });
  const paidRows = rows.filter((r) => !(r.lost > 0) && r.full > 0);
  const normal = paidRows.length ? middleOf(paidRows.map((r) => r.cut / r.full)) : 0;
  const known = typeof usualNet === "number" && Number.isFinite(usualNet) && usualNet >= 0;
  const usual = known ? usualNet : normal;
  const overOf = (r) => Math.max(0, r.cut - usual * r.full);
  const isBad = (r) => r.full > 0 && r.cut / r.full > LINES.badCut;
  /*
   * WAS IT NETWORK-WIDE? Judged by the OTHER hosts, never with this one counted in: a big host's own weight used to
   * count toward "half of the network was hit", which excused it for its own trouble (found 1 Dec 2026: a host with
   * 14% of the weight was told "may not be this node" when the others that were hit held 46% of the rest).
   *   others   { hit, of, part, share }: how many of the other hosts were hit in that epoch (paid nothing, or
   *            confirmed more than 5% lower), of how many, what part of them that is, and (not shown) the share of
   *            the others' weight those hosts held
   *   wide     "most" when two thirds of the other hosts or more were hit, "half" when about half or more (LINES.manyHosts), "" when fewer
   * Some hosts are hit in nearly every epoch (usualHit: the part of the hosts hit in the middle epoch), so
   * "a few others had it too" says nothing: only well above the usual points away from this node.
   */
  const mineAt = new Map(rows.map((r) => [r.e, r.mine]));
  // machine by machine, where the epoch's machines are on record (machinesIn above): host.mach = { epoch: … }
  const machAt = (e) => (host && host.mach && host.mach[e]) || null;
  /*
   * MACHINE BY MACHINE (2026-12-06: "what machines need the most attention ... how many times, what epochs, when,
   * how"). For every machine that came out low in a re-measurement, or gave no reading in the one that took weight off
   * an epoch: in how many epochs, its lowest result, the last time, and each of those epochs.
   *   at     [[epoch, lowest result as a part of the middle machine's, when, in how many re-measurements of that
   *          epoch, its work at the epoch's start, the epoch's re-measurements]], the newest first
   *   quiet  [[epoch, when, which re-measurement, of how many]]: no reading in the re-measurement that took the weight
   *          off (machinesIn: how "silent" or "both"). The records do not say whether it proved nothing or was kept
   *          serving, so it is named, never counted as low.
   */
  const roll = new Map();
  const rolled = (id) => { let a = roll.get(id); if (!a) { a = { id, epochs: 0, times: 0, worst: 2, worstW: 0, last: null, at: [], quiet: [] }; roll.set(id, a); } return a; };
  for (const [e, m] of Object.entries((host && host.mach) || {})) {
    for (const [id, worst, when, times, w] of m.lowAny || []) {
      const a = rolled(id);
      a.epochs++; a.times += times;
      if (worst < a.worst) { a.worst = worst; a.worstW = w || 0; }
      if (!a.last || Number(e) > a.last.e) a.last = { e: Number(e), at: when, rel: worst, w: w || 0 };
      a.at.push([Number(e), worst, when || "", times, w || 0, m.events || 0]);
    }
    for (const id of m.silent || []) rolled(id).quiet.push([Number(e), m.at || "", m.n || 0, m.events || 0]);
  }
  for (const a of roll.values()) { a.at.sort((p, q) => q[0] - p[0]); a.quiet.sort((p, q) => q[0] - p[0]); }
  // self: this host is itself among the hosts hit in that epoch (it lost it, or was confirmed more than 5% lower)
  const others = (e, self = true) => {
    const h = at(e);
    if (!h) return null;
    const my = mineAt.get(e) || 0;
    const hitN = Math.max(0, h[1] + h[2] - (self ? 1 : 0)), of = Math.max(0, h[0] - 1);
    // part: how many of the other hosts, as a share of them (what "network-wide" is judged by); share: the part of the others' weight those hosts held
    return { hit: hitN, of, part: of > 0 ? hitN / of : 0, share: my < 1 ? Math.min(1, Math.max(0, (h[3] - (self ? my : 0)) / (1 - my))) : 0 };
  };
  // BY THE NUMBER OF HOSTS, not by their weight (decided 2026-12-01): "the network" here means the hosts. By weight,
  // 9 of 25 hosts in trouble read as "about half of the network" when those 9 were large.
  const wide = (o) => (!o ? "" : o.part >= LINES.mostHosts ? "most" : o.part >= LINES.manyHosts ? "half" : "");
  const bad = paidRows.filter(isBad).map((r) => {
    const h = at(r.e), o = others(r.e);
    return { e: r.e, share: r.cut / r.full, full: r.full, gnk: r.cut, over: overOf(r), hitHosts: h ? h[1] + h[2] : null, hosts: h ? h[0] : null, others: o, wide: wide(o), many: wide(o) !== "", mach: machAt(r.e) };
  }).sort((a, b) => b.e - a.e);
  // over the usual in its other paid epochs: counted only against the network's yardstick, never against its own middle
  const small = known ? paidRows.filter((r) => !isBad(r) && overOf(r) > 0.5) : [];
  const byEpoch = {};
  for (const r of rows) {
    const self = r.lost > 0 || isBad(r), o = others(r.e, self);
    byEpoch[r.e] = { full: r.full, over: r.lost > 0 ? 0 : overOf(r), others: o, wide: self ? wide(o) : "" };
  }
  const hitShares = Object.values(hit || {}).filter((h) => h && h[0] > 0).map((h) => (h[1] + h[2]) / h[0]);
  const feeRows = rows.filter((r) => r.fees > 0.5);
  const feeBase = feeRows.reduce((a, r) => a + Math.max(0, r.full - r.cut), 0);
  return {
    normal, usual, usualKnown: known,
    overSmall: small.reduce((a, r) => a + overOf(r), 0), smallEpochs: small.length,
    byEpoch,
    bad, badGnk: bad.reduce((a, b) => a + b.gnk, 0), badOver: bad.reduce((a, b) => a + b.over, 0),
    lost: ((host && host.zero) || []).map((z) => { const h = at(z.e), o = others(z.e); return { ...z, lostHosts: h ? h[1] : null, hosts: h ? h[0] : null, others: o, wide: wide(o), many: wide(o) !== "", mach: machAt(z.e) }; }),
    // the machines that came out low in a re-measurement, over all its epochs on record: the most often first
    // (then the ones that only gave no reading when an epoch lost weight)
    machines: [...roll.values()].sort((a, b) => b.epochs - a.epochs || a.worst - b.worst || b.quiet.length - a.quiet.length || String(a.id).localeCompare(String(b.id), undefined, { numeric: true })).slice(0, 120),
    machEpochs: Object.keys((host && host.mach) || {}).length,
    // in the middle epoch of those looked at, the part of the hosts that were hit
    usualHit: hitShares.length ? middleOf(hitShares) : null,
    feesEpochs: feeRows.length,
    feesFirst: feeRows.length ? feeRows[0].e : null, feesLast: feeRows.length ? feeRows[feeRows.length - 1].e : null,
    feesShare: feeBase > 0 ? feeRows.reduce((a, r) => a + r.fees, 0) / feeBase : 0,
    feeNow: (host && host.feeRate) || 0
  };
}

/**
 * What is usual for the network: how much lower the middle host is confirmed in its middle epoch. Over the hosts that
 * took part in at least minEpochs of the epochs looked at. null when there are too few of them to say (under three).
 */
function usualOf(hosts, epochs, minEpochs = 5) {
  const list = Object.values(hosts || {}).filter((h) => h && h.epochs >= minEpochs).map((h) => detail(h, epochs || {}, null).normal);
  return list.length >= 3 ? middleOf(list) : null;
}

/**
 * A host's place among the hosts of this epoch, by how much of what its weight was worth it missed (the least
 * first). Only hosts that took part in at least minEpochs of the epochs looked at: fewer says little.
 * { place, of, mine, middle, least } or null.
 */
function place(hosts, address, minEpochs = 5) {
  const score = (h) => (h.lost + h.confirmCut + h.feesPaid) / h.worth;
  const list = Object.entries(hosts || {}).filter(([, h]) => h.epochs >= minEpochs && h.worth > 0).map(([a, h]) => ({ a, s: score(h) })).sort((x, y) => x.s - y.s);
  const i = list.findIndex((x) => x.a === address);
  if (i < 0 || list.length < 3) return null;
  return { place: i + 1, of: list.length, mine: list[i].s, middle: middleOf(list.map((x) => x.s)), least: list[0].s };
}

module.exports = { LINES, TOLERANCE, split, summarize, live, todo, couldAdd, remeasured, machinesIn, machineGrid, baseline, since, snapshot, changes, journal, detail, usualOf, place, middleOf };
