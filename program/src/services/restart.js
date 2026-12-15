/**
 * restart.js — before a restart: what taking a machine out for a while can cost, and how to keep that small.
 *
 * It is asked before maintenance; it is not an alarm. Arithmetic only: no network, no Electron.
 *
 * WHAT IT RESTS ON (src/services/checkup.js, and folder/docs/GONKA.md section 3):
 *   - During an epoch the network measures every host's machines again, a few times, at moments it does not
 *     announce, about three minutes each. The epoch is paid on the lowest re-measurement. A machine that is down in
 *     one proves nothing, so the whole epoch is paid lower by about that machine's part of the node's weight. With
 *     under half of the node's weight confirmed, the epoch pays nothing.
 *   - A machine that is not back and ready when the next Proof of Compute starts counts for nothing in the whole
 *     next epoch.
 *
 * WHAT IT DOES NOT DO, ON PURPOSE (decided 2026-12-02). It never looks at when the network measured, to name a
 * moment at which it would not. Only how many times an epoch it measured is read; every moment of the epoch counts
 * as equally likely. So the only things this can say make the risk smaller are the honest ones: fewer machines at
 * once, a shorter time, and being back well before the Proof of Compute. Do not add a "best moment".
 */
const { LINES } = require("./checkup");

const CHECK_MINUTES = 3;                 // how long one re-measurement gives a machine to prove
const DOWN_FOR = [5, 15, 30, 60];        // the lengths of a restart the screen sets side by side, in minutes
const RECOMMENDED = { from: 2 * 3600, to: 3 * 3600 };   // finishing two to three hours before a Proof of Compute is what is recommended

/**
 * How many times an epoch the network measured again, over the epochs whose machines have been read.
 *   epochs  the store's { epoch: { mach: { ev: [...] } } };  window  the epochs looked at
 * null with fewer than five such epochs: too few to say "on average".
 */
function again(epochs, window) {
  const counts = (window || []).map((e) => epochs && epochs[e] && epochs[e].mach && Array.isArray(epochs[e].mach.ev) ? epochs[e].mach.ev.length : null).filter((n) => n !== null);
  if (counts.length < 5) return null;
  return { epochs: counts.length, mean: counts.reduce((s, n) => s + n, 0) / counts.length, least: Math.min(...counts), most: Math.max(...counts) };
}

/**
 * The chance that the network measures while a machine is down for `minutes`, when it measures `mean` times an
 * epoch of `epochMinutes`, each time for CHECK_MINUTES, and every moment is as likely as another. An estimate.
 */
function chance(minutes, mean, epochMinutes) {
  if (!(minutes > 0) || !(mean > 0) || !(epochMinutes > 0)) return null;
  const part = Math.min(1, (minutes + CHECK_MINUTES) / epochMinutes);
  return part >= 1 ? 1 : 1 - Math.exp(mean * Math.log(1 - part));
}

/**
 * A host's machines of the running epoch, each with its part of the node's weight, the largest first.
 *   list  [{ id, model, weight }]  (weight: its work after its model's rate; only machines counted this epoch)
 */
function parts(list) {
  const all = (list || []).reduce((s, x) => s + (x.weight > 0 ? x.weight : 0), 0);
  if (!(all > 0)) return [];
  return list.filter((x) => x.weight > 0).map((x) => [String(x.id), String(x.model || ""), Number((x.weight / all).toFixed(4))]).sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
}

/**
 * What a restart risks, for one host.
 *   machines  parts() of it;  idle  how many of its machines are not counted this epoch
 *   atStake   what this epoch pays it at its full weight, in GNK
 *   again     again() of the network;  epochHours  how long an epoch is
 * Returns null without machines. Else:
 *   machines  [{ id, model, part, gnk, whole }]   gnk: what this epoch is paid less if the network measures while it
 *             is down; whole: that is the whole epoch (the rest of the node would be under the line)
 *   one       the node has a single counted machine
 *   half      how many of its largest machines, down together, would put it under the line
 *   odds      [[minutes, chance]] for DOWN_FOR, or [] when again is not known
 */
function plan({ machines, idle = 0, atStake = 0, again: ag = null, epochHours = 0 } = {}) {
  const list = (machines || []).filter((m) => m && m[2] > 0);
  if (!list.length) return null;
  const rows = list.map(([id, model, part]) => {
    const whole = 1 - part < LINES.confirmation;
    return { id, model, part, gnk: whole ? atStake : part * atStake, whole };
  });
  let sum = 0, half = 0;
  for (const r of rows) { sum += r.part; half++; if (1 - sum < LINES.confirmation) break; }
  const epochMinutes = epochHours * 60;
  return {
    machines: rows, idle, atStake, one: rows.length === 1, half: 1 - sum < LINES.confirmation ? half : rows.length,
    again: ag, check: CHECK_MINUTES,
    odds: ag ? DOWN_FOR.map((m) => [m, chance(m, ag.mean, epochMinutes)]).filter((x) => x[1] !== null) : []
  };
}

/**
 * Where the epoch stands for a restart begun now.
 *   secondsToPoc  to the next Proof of Compute;  measuring  the network is measuring again right now
 *   phase         the epoch's phase as the chain names it
 * "measuring": wait until it is over. "poc": a Proof of Compute is under way or its list is being made.
 * "under2": under two hours left. "window": inside the two to three hours. "time": more than three hours.
 */
function timing({ secondsToPoc, measuring = false, phase = "" } = {}) {
  if (measuring) return "measuring";
  if (/poc/i.test(phase || "")) return "poc";            // the same test the app's epoch bar uses for "Proof of Compute now"
  if (!(secondsToPoc >= 0)) return "";
  return secondsToPoc < RECOMMENDED.from ? "under2" : secondsToPoc <= RECOMMENDED.to ? "window" : "time";
}

module.exports = { CHECK_MINUTES, DOWN_FOR, RECOMMENDED, again, chance, parts, plan, timing };
