/**
 * others.js — what worked for others: each time a host changed something that can be followed from outside, and
 * what its machines counted for afterwards.
 *
 * Arithmetic only: no network, no files. checkup-build.js hands it the kept records and keeps the result in the
 * Checkup's file; monitor.js turns it into one node's table (forHost).
 *
 * Two kinds of change can be followed, and no more are claimed:
 *
 * MACHINES MOVED TO ANOTHER MODEL. From the chain's own record of each finished epoch's machines (the store's
 * epochs[e].mach). At one host, from one epoch to the next, machines stop being listed on one model and the same
 * number of new ones are listed on another: that is counted as a move of those machines (hosts give a machine a
 * new name when they move it; of 1,625 machine names in 31 epochs, 2 were ever listed under two models). Also a
 * machine that keeps its name and changes model. Anything less clear-cut is left out: machines gone from two
 * models at once, more new ones than gone ones, and so on.
 *   after    what the moved machines count for in the epoch of the move: the work they proved on the new model ×
 *            that model's rate. A fact of the record.
 *   stay     what they would have counted for in that same epoch on the old model: the work they proved on it the
 *            epoch before × the old model's rate in the epoch of the move. An estimate: it assumes they would have
 *            proved the same work again.
 *   later    the same two figures three epochs on, when every moved machine is still listed on the new model
 *            under the same name. It shows whether a gain lasted as other hosts followed.
 *
 * THE ML NODE SOFTWARE CHANGED ON A MACHINE. From the records of what machines reported (records.js): a machine
 * with the same name, the same model and the same reported hardware in two epochs in a row, reporting another
 * software version. The version a machine reports is the newest reading of the epoch, so the work it proved in the
 * epoch of the change may belong to either version:
 *   w0       the work it proved at the Proof of Compute of the epoch before the change (the old version, certainly)
 *   w1       the work it proved at the Proof of Compute of the epoch after it, when it still reports the new version
 *            there (the new version, certainly). Until that epoch is on record the change waits.
 * A machine that proved nothing at that next Proof of Compute is counted apart (z) and kept out of w0 and w1: a
 * machine can go down for many reasons, and one dead machine would read as "the new software proves half".
 *
 * WHAT IS TRUSTED. The work is what the network measured. Which model a machine runs is the chain's record. The
 * software version and the GPUs are what the host reports. Nothing here rests on one host: a change is only given
 * a result when two separate hosts or more made it, and the node being looked at is never one of its own "others".
 *
 * Hosts are kept as a mark (the first 12 hex digits of the SHA-256 of the address), never by address: all that is
 * needed is to tell them apart.
 */
const crypto = require("crypto");

const BAND = 0.05;                 // within 5% either way is "about the same"
const LATER = 3;                   // epochs on
const short = (m) => String(m).split("/").pop();
const middleOf = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };
const markOf = (address) => crypto.createHash("sha256").update(String(address)).digest("hex").slice(0, 12);
const judge = (ratio) => (ratio >= 1 + BAND ? 1 : ratio <= 1 - BAND ? -1 : 0);
const NO_VERSION = /^(unknown|none|n\/a|)$/i;

/**
 * Every clear-cut move of machines from one model to another in the store's epochs:
 * [{ e, h, from, to, n, stay, after, ls, la }]  (ls, la: stay and after three epochs on, or null).
 */
function modelMoves(epochs) {
  const es = Object.keys(epochs || {}).map(Number).filter((e) => epochs[e] && epochs[e].mach && epochs[e].mach.hosts).sort((a, b) => a - b);
  const rate = (e, m) => Number(((epochs[e] || {}).rates || {})[m]) || 0;
  const list = (e, a) => { const r = epochs[e].mach; return (r.hosts[a] || []).filter((x) => x[2] > 0).map((x) => ({ id: String(x[0]), m: r.models[x[1]], w: x[2] })); };
  const out = [];
  for (const e of es) {
    const p = e - 1;
    if (!epochs[p] || !epochs[p].mach) continue;
    for (const a of Object.keys(epochs[e].mach.hosts)) {
      const A = list(p, a), B = list(e, a);
      if (!A.length || !B.length) continue;
      const byA = new Map(A.map((x) => [x.id, x])), byB = new Map(B.map((x) => [x.id, x]));
      const groups = [];                                       // { from, to, was: [machine before], is: [machine after] }
      // machines that kept their name and changed model
      const kept = B.filter((x) => byA.has(x.id) && byA.get(x.id).m !== x.m);
      const pairs = new Map();
      for (const x of kept) {
        const key = `${byA.get(x.id).m}|${x.m}`;
        if (!pairs.has(key)) pairs.set(key, { from: byA.get(x.id).m, to: x.m, was: [], is: [] });
        pairs.get(key).was.push(byA.get(x.id)); pairs.get(key).is.push(x);
      }
      groups.push(...pairs.values());
      // machines gone from one model, and as many new ones on another
      const gone = A.filter((x) => !byB.has(x.id)), fresh = B.filter((x) => !byA.has(x.id));
      if (gone.length && gone.length === fresh.length) {
        const gm = new Set(gone.map((x) => x.m)), fm = new Set(fresh.map((x) => x.m));
        if (gm.size === 1 && fm.size === 1 && gone[0].m !== fresh[0].m) groups.push({ from: gone[0].m, to: fresh[0].m, was: gone, is: fresh });
      }
      for (const g of groups) {
        const rA = rate(e, g.from), rB = rate(e, g.to);
        if (!(rA > 0) || !(rB > 0)) continue;
        const wWas = g.was.reduce((s, x) => s + x.w, 0), wIs = g.is.reduce((s, x) => s + x.w, 0);
        let ls = null, la = null;
        const e3 = e + LATER;
        if (epochs[e3] && epochs[e3].mach && rate(e3, g.from) > 0 && rate(e3, g.to) > 0) {
          const then = new Map(list(e3, a).map((x) => [x.id, x]));
          if (g.is.every((x) => then.has(x.id) && then.get(x.id).m === g.to)) {
            ls = wWas * rate(e3, g.from);
            la = g.is.reduce((s, x) => s + then.get(x.id).w, 0) * rate(e3, g.to);
          }
        }
        out.push({ e, h: markOf(a), from: short(g.from), to: short(g.to), n: g.is.length, stay: Math.round(wWas * rA), after: Math.round(wIs * rB), ls: ls === null ? null : Math.round(ls), la: la === null ? null : Math.round(la) });
      }
    }
  }
  return out;
}

/**
 * Every software change on a machine that can be followed in the records ({ epoch: file }, records.js), folded per
 * host, epoch, kind of machine and pair of versions:
 * [{ e, h, g (GPU kind as reported), m (model), a (version before), b (version after), n (machines), k (of them,
 *    those that proved work at the next Proof of Compute too), z (those that proved nothing there), p (those whose
 *    next epoch is not on record yet), w0, w1 (the work of the k machines before and after) }]
 * A machine that changed again before its next Proof of Compute, or changed model or hardware, is in n and in none
 * of k, z and p: it was changed, and no result can ever be read for it.
 * kindOf(hw) names the GPU kind of a reported hardware line ("" when it cannot be said, e.g. mixed GPUs).
 */
function softwareChanges(records, kindOf) {
  const es = Object.keys(records || {}).map(Number).sort((a, b) => a - b);
  const rows = new Map();
  for (const e of es) {
    const P = records[e - 1], E = records[e], N = records[e + 1];
    if (!P || !E) continue;
    for (const [addr, host] of Object.entries(E.hosts || {})) {
      const before = (P.hosts || {})[addr];
      if (!before) continue;
      for (const [id, m] of Object.entries(host.m || {})) {
        const q = (before.m || {})[id];
        if (!q || !q.v || !m.v || q.v === m.v || NO_VERSION.test(q.v) || NO_VERSION.test(m.v)) continue;
        if (q.model !== m.model || q.hw !== m.hw || !(q.w > 0)) continue;       // another model or other hardware: not the same machine doing the same job
        const g = kindOf ? kindOf(m.hw) : "";
        if (!g) continue;
        const key = `${e}|${addr}|${g}|${m.model}|${q.v}|${m.v}`;
        const row = rows.get(key) || { e, h: markOf(addr), g, m: short(m.model), a: q.v, b: m.v, n: 0, k: 0, z: 0, p: 0, w0: 0, w1: 0 };
        row.n++;
        const x = N && (N.hosts || {})[addr] && (N.hosts[addr].m || {})[id];
        if (!N) row.p++;                                        // the epoch after is not on record yet: it waits
        else if (x && x.v === m.v && x.model === m.model && x.hw === m.hw) {
          if (x.w > 0) { row.k++; row.w0 += q.w; row.w1 += x.w; } else row.z++;
        }
        rows.set(key, row);
      }
    }
  }
  return [...rows.values()];
}

/** Software changes from two sources as one list: a row of the same host, epoch, kind and versions is taken once (the second list's stands). */
function mergeSoft(first, second) {
  const key = (r) => `${r.e}|${r.h}|${r.g}|${r.m}|${r.a}|${r.b}`;
  const by = new Map();
  for (const r of first || []) by.set(key(r), r);
  for (const r of second || []) { const old = by.get(key(r)); if (!old || r.k + (r.z || 0) >= old.k + (old.z || 0)) by.set(key(r), r); }
  return [...by.values()].sort((x, y) => x.e - y.e);
}

/**
 * Everything that can be said from what is kept: { moves, soft, epochs: [first, last] | null, softFrom, softTo }.
 *   epochs    the store's epochs ({ epoch: { rates, mach } })
 *   records   { epoch: file } of what machines reported (records.js load), or null
 *   shipped   { epochs: [first, last], soft: [...] } counted earlier from fuller records and carried with the program, or null
 */
function collect({ epochs, records, kindOf, shipped } = {}) {
  const es = Object.keys(epochs || {}).map(Number).filter((e) => epochs[e] && epochs[e].mach).sort((a, b) => a - b);
  const recE = Object.keys(records || {}).map(Number).sort((a, b) => a - b);
  const ship = shipped && Array.isArray(shipped.soft) ? shipped : null;
  const firsts = [recE.length > 1 ? recE[0] : null, ship && ship.epochs ? ship.epochs[0] : null].filter((x) => x !== null);
  const lasts = [recE.length > 1 ? recE[recE.length - 1] : null, ship && ship.epochs ? ship.epochs[1] : null].filter((x) => x !== null);
  return {
    moves: modelMoves(epochs),
    // what is carried cannot wait for anything: the records it was counted from end where they end
    soft: mergeSoft(ship ? ship.soft.map((r) => ({ ...r, p: 0 })) : [], softwareChanges(records || {}, kindOf)),
    epochs: es.length > 1 ? [es[0], es[es.length - 1]] : null,
    softFrom: firsts.length ? Math.min(...firsts) : null, softTo: lasts.length ? Math.max(...lasts) : null
  };
}

/**
 * One node's table. `others` is collect()'s result; `address` is the node looked at (its own changes are not
 * "others"); `host` is its record in the Checkup's file ({ models: [short names], runs: [[GPU kind, model, version,
 * machines]] }) or null.
 * Returns null when nothing is kept yet, else
 *   { rows, single, waiting, epochs, softFrom, softTo }
 *   rows     only changes that two other hosts or more made, the ones like this node's first:
 *            { kind: "model" | "soft", from, to, hosts, machines, times, first, last,
 *              kinds                 software changes: [[GPU kind as reported, machines]], the most machines first
 *              more, same, less      how many of those hosts' machines counted for more, about the same, less
 *              lo, mid, hi           the hosts' results as a change (0.25 = 25% more): the lowest, the middle, the highest
 *              later                 { hosts, more, same, less } three epochs on, or null (model moves only)
 *              nothing               software changes: how many of their machines proved nothing at the next Proof of
 *                                    Compute (counted apart, and not in the result)
 *              yours                 "runs" (it runs the model they moved from), "same" (it has machines of one of those
 *                                    kinds on the software they changed from), "has" (its machines of such a kind run
 *                                    the software they changed to), "" (nothing alike)
 *              gpu                   with "same" or "has": the GPU kind of this node's machines that it is about }
 *   single   how many changes only one other host made (left out: one host alone is not proof)
 *   waiting  how many software changes two hosts or more made whose next Proof of Compute is not on record yet
 */
function forHost(others, address, host) {
  if (!others || (!(others.moves || []).length && !(others.soft || []).length && !others.epochs)) return null;
  const me = address ? markOf(address) : "";
  const rows = [];
  let single = 0, waiting = 0;
  const finish = (row, per) => {
    // per: [{ ratio, later }] one for each host
    const ch = per.map((x) => x.ratio - 1).sort((a, b) => a - b);
    row.more = per.filter((x) => judge(x.ratio) > 0).length; row.less = per.filter((x) => judge(x.ratio) < 0).length; row.same = per.length - row.more - row.less;
    row.lo = ch[0]; row.hi = ch[ch.length - 1]; row.mid = middleOf(ch);
    const lt = per.filter((x) => x.later !== null && x.later !== undefined);
    row.later = lt.length >= 2 ? { hosts: lt.length, more: lt.filter((x) => judge(x.later) > 0).length, less: lt.filter((x) => judge(x.later) < 0).length } : null;
    if (row.later) row.later.same = row.later.hosts - row.later.more - row.later.less;
    rows.push(row);
  };

  const mv = new Map();
  for (const x of others.moves || []) {
    if (x.h === me || !(x.stay > 0)) continue;
    const key = `${x.from}|${x.to}`;
    if (!mv.has(key)) mv.set(key, []);
    mv.get(key).push(x);
  }
  for (const list of mv.values()) {
    const by = new Map();
    for (const x of list) { const o = by.get(x.h) || { stay: 0, after: 0, ls: 0, la: 0 }; o.stay += x.stay; o.after += x.after; if (x.ls > 0 && x.la !== null) { o.ls += x.ls; o.la += x.la; } by.set(x.h, o); }
    if (by.size < 2) { single++; continue; }
    const yours = host && (host.models || []).includes(list[0].from) ? "runs" : "";
    finish({ kind: "model", from: list[0].from, to: list[0].to, hosts: by.size, machines: list.reduce((s, x) => s + x.n, 0), times: list.length,
      first: Math.min(...list.map((x) => x.e)), last: Math.max(...list.map((x) => x.e)), yours },
    [...by.values()].map((o) => ({ ratio: o.after / o.stay, later: o.ls > 0 ? o.la / o.ls : null })));
  }

  const sw = new Map();
  for (const x of others.soft || []) {
    if (x.h === me) continue;
    const key = `${x.a}|${x.b}`;                      // one machine before and after: any kind of machine can stand in one row
    if (!sw.has(key)) sw.set(key, []);
    sw.get(key).push(x);
  }
  for (const list of sw.values()) {
    const all = new Set(list.map((x) => x.h));
    const by = new Map();
    for (const x of list) if (x.k > 0 && x.w0 > 0) { const o = by.get(x.h) || { w0: 0, w1: 0 }; o.w0 += x.w0; o.w1 += x.w1; by.set(x.h, o); }
    if (by.size < 2) { if (all.size >= 2 && list.some((x) => x.p > 0)) waiting++; else single++; continue; }
    const counted = list.filter((x) => by.has(x.h) && x.k > 0);
    const kinds = new Map();
    for (const x of counted) kinds.set(x.g, (kinds.get(x.g) || 0) + x.k);
    const mine = ((host && host.runs) || []).filter((r) => kinds.has(r[0]));
    const same = mine.find((r) => r[2] === list[0].a), has = mine.find((r) => r[2] === list[0].b);
    finish({ kind: "soft", from: list[0].a, to: list[0].b, kinds: [...kinds.entries()].sort((x, y) => y[1] - x[1]), hosts: by.size,
      machines: counted.reduce((s, x) => s + x.k, 0), nothing: list.filter((x) => by.has(x.h)).reduce((s, x) => s + (x.z || 0), 0), times: counted.length,
      first: Math.min(...counted.map((x) => x.e)), last: Math.max(...counted.map((x) => x.e)), yours: same ? "same" : has ? "has" : "", gpu: same ? same[0] : has ? has[0] : "" },
    [...by.values()].map((o) => ({ ratio: o.w1 / o.w0, later: null })));
  }
  const rank = (r) => (r.yours === "runs" || r.yours === "same" ? 1 : 0);
  rows.sort((a, b) => rank(b) - rank(a) || b.hosts - a.hosts || b.machines - a.machines || String(a.from + a.to).localeCompare(String(b.from + b.to)));
  return { rows, single, waiting, epochs: others.epochs || null, softFrom: others.softFrom ?? null, softTo: others.softTo ?? null };
}

module.exports = { BAND, LATER, modelMoves, softwareChanges, mergeSoft, collect, forHost, markOf, judge };
