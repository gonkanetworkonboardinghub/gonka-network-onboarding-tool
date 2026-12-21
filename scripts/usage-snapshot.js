/**
 * usage-snapshot.js — the network's total weight and its AI use, epoch by epoch.
 *
 *   node scripts/usage-snapshot.js <previous.json> <out.json>
 *
 * Two lines for the network page's charts, read from the chain and nothing else:
 *
 *   w     the epoch's total weight (epoch_group_data total_weight): what the
 *         network proved it can compute, and what rewards are split by. The
 *         chain keeps it for every epoch, so the whole history is read once.
 *   paid  what users paid for AI in the epoch, in ngonka. The network's AI
 *         runs through devshards, and when an epoch settles each host's
 *         devshard results for it carry its `cost`, which Gonka's own code
 *         works out as (input tokens + output tokens) × the per-token price
 *         (devshard/state/machine.go, tokenCost). Added up over the epoch's
 *         hosts; `hosts` says how many had devshard results. The chain keeps
 *         these results only until the next epoch ends (in October 2026 epoch
 *         439's were there during epoch 440, and 438's were gone), so each
 *         epoch is read while it is the last one, and the line starts at 439.
 *   p     the per-token price in ngonka while the epoch was on, [lowest,
 *         highest] over the models and the times it was read: every run reads
 *         the price now for the epoch that is on, and the last epoch's at its
 *         first and last block, which the nodes still answer for about an
 *         epoch (older state is pruned).
 *
 *   tp    what one token costs in an AI session, in ngonka (params
 *         devshard_escrow_params.token_price), as read while the epoch was on.
 *   tok   tokens, epoch by epoch, kept for good (the other lines keep 180
 *         epochs): { from, unit, v }. An epoch's figure is paid ÷ tp, in units
 *         of ten million tokens. The epochs before GNOT's own record are taken
 *         from src/services/tokens-past.js. null = an epoch whose results
 *         nobody read while the chain still kept them.
 *
 * An epoch's results are not all there when it ends: the chain books them over
 * the hours after. On 19 December 2026 epoch 493 read 21.9, then 32.3, then
 * 46.5 billion tokens within seven minutes of its end and 91.6 billion five
 * hours later; epoch 494 read 12.6 billion a few minutes after its end, and
 * that first figure stood in `tok` for a day while the real one was 93.2
 * billion. So the last epoch is read again on every run; `paidAt` says since
 * when its figure has stood, the epoch enters `tok` only once it has stood for
 * SETTLED_MS, and its `tok` figure follows `paid` for as long as the chain
 * still answers for it.
 *
 * paid ÷ tp is about the tokens processed, not exactly: an answer still running
 * when an escrow's books close is charged its whole reservation, the input plus
 * the most it may write (devshard settleLiveRecordLocked), and sessions are
 * booked to the epoch their books close in. Over epochs 439 to 492 it came to
 * the same as counts made by reading the engines (the middle epoch within 1%,
 * single epochs up to a third apart). `p` is NOT the price to divide by: in
 * October 2026 paid ÷ p read ten times too high. The chain's own token counters
 * (developer/stats_by_epochs_backwards and the like) read zero since inference
 * moved to devshards.
 */
const fs = require("fs");
const K = require("../src/knowledge");
const PAST = require("../src/services/tokens-past");

const KEEP = 180;
const SETTLED_MS = 60 * 60 * 1000;   // a figure that has not moved for this long is the epoch's own (while booking it moves by the minute)
const MAX_QUESTIONS = 260;       // about three and a half minutes at the pace below
const GAP_MS = 800;              // one question every 0.8 s: a pace the nodes accept for ever
const INF = "/chain-api/productscience/inference/inference";

const [prevPath, outPath] = process.argv.slice(2);
if (!outPath) {
  console.error("Usage: node scripts/usage-snapshot.js <previous.json> <out.json>");
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let asked = 0;
const budgetLeft = () => MAX_QUESTIONS - asked;

/** One question, at the pace the node accepts (at a past block when height is given). null = the chain has no such record. */
async function getJson(url, height) {
  for (let attempt = 0; ; attempt++) {
    if (asked++) await sleep(GAP_MS);
    const res = await fetch(url, { headers: height ? { "x-cosmos-block-height": String(height) } : {}, signal: AbortSignal.timeout(30000) });
    if (res.status === 404) return null;
    if ((res.status === 503 || res.status === 429) && attempt < 4) { await sleep(5000 * (attempt + 1)); continue; }
    const body = await res.json().catch(() => null);
    if (body && body.code === 5) return null;               // "not found", said as an error
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}: ${JSON.stringify(body).slice(0, 160)}`);
    return body;
  }
}

(async () => {
  await K.loadRemoteManifest();
  const k = K.get();

  // The first public node that says which epoch it is.
  let seed = null, current = 0;
  for (const s of k.seedNodes) {
    try {
      const latest = await getJson(s + k.api.latestEpoch);
      const index = Number(((latest || {}).epoch_stages || {}).epoch_index || ((latest || {}).latest_epoch || {}).index);
      if (index) { seed = s; current = index; break; }
    } catch (_) { /* try the next node */ }
  }
  if (!seed) throw new Error("no Gonka node said which epoch it is");

  const have = {};
  let keptTok = null;
  let prevAsOf = null;
  try {
    const prev = JSON.parse(fs.readFileSync(prevPath, "utf8"));
    for (const e of prev.epochs || []) have[e.e] = e;
    if (Date.parse(prev.asOf) > 0) prevAsOf = prev.asOf;
    if (prev.tok && Array.isArray(prev.tok.v) && prev.tok.from === PAST.from && prev.tok.v.length >= PAST.v.length) keptTok = prev.tok.v;
  } catch (_) { /* first run */ }
  const row = (e) => (have[e] = have[e] || { e });

  /** The epoch's total weight and its hosts, biggest first. */
  async function group(e) {
    const g = await getJson(`${seed}${INF}/epoch_group_data/${e}`);
    const d = g && g.epoch_group_data;
    if (!d) return null;
    const members = (d.validation_weights || []).slice().sort((a, b) => Number(b.weight) - Number(a.weight)).map((m) => m.member_address);
    return { w: Number(d.total_weight) || 0, members, start: Number(d.poc_start_block_height) || 0 };
  }
  /** What users paid for AI in a settled epoch, host by host. null when it has no devshard results (yet, or any more). */
  async function paidIn(e, g) {
    // The biggest host first: no results there means none to read, for one question.
    const first = await getJson(`${seed}${INF}/devshard_host_epoch_stats/${e}/${g.members[0]}`);
    if (!(first && first.found)) return null;
    // Each host's own results too, for its page's "how well it worked":
    // [missed, judged wrong, paid (ngonka), checks asked, checks done, AI sessions].
    const one = (st) => [Number(st.missed) || 0, Number(st.invalid) || 0, Number(st.cost) || 0,
      Number(st.required_validations) || 0, Number(st.completed_validations) || 0, Number(st.escrow_count) || 0];
    const h = { [g.members[0]]: one(first.stats) };
    let paid = Number(first.stats.cost) || 0, hosts = 1;
    for (const a of g.members.slice(1)) {
      const j = await getJson(`${seed}${INF}/devshard_host_epoch_stats/${e}/${a}`);
      if (j && j.found && j.stats) { paid += Number(j.stats.cost) || 0; hosts++; h[a] = one(j.stats); }
    }
    return { paid, hosts, h };
  }

  /** Add the per-token prices (now, or at a past block) to an epoch's [lowest, highest]. */
  async function notePrice(e, height) {
    const prices = await getJson(`${seed}${INF}/all_model_per_token_prices`, height);
    const list = ((prices && prices.model_prices) || []).map((m) => Number(m.price)).filter((x) => x > 0);
    if (!list.length) return false;
    const r = row(e), lo = Math.min(...list), hi = Math.max(...list);
    r.p = r.p ? [Math.min(r.p[0], lo), Math.max(r.p[1], hi)] : [lo, hi];
    return true;
  }

  // 1. The epoch that is on: its weight, and the per-token price now.
  let currentStart = 0;
  try {
    const g = await group(current);
    if (g) { row(current).w = g.w; currentStart = g.start; }
    await notePrice(current);
    // What one token costs in an AI session now: what is paid, divided by this, is tokens.
    const params = await getJson(`${seed}${INF}/params`);
    const tp = Number((((params || {}).params || {}).devshard_escrow_params || {}).token_price);
    if (tp > 0) row(current).tp = tp;
  } catch (err) { console.error(`epoch ${current}: ${err.message}`); }

  // 2. What users paid in the last epoch, and the one before if a run missed it while it could still be read.
  const startedAt = new Date().toISOString();
  let readPaid = [];
  for (const e of [current - 1, current - 2]) {
    if (e < 1 || (e === current - 2 && have[e] && have[e].paid != null)) continue;
    try {
      const g = await group(e);
      if (!g || !g.members.length || g.members.length + 2 > budgetLeft()) continue;
      row(e).w = g.w;
      const r = await paidIn(e, g);
      if (r) {
        // Since when this figure has stood: now when it moved, and for a record written before
        // `paidAt` existed, the time of the read that already had it.
        const x = row(e);
        if (x.paid !== r.paid) x.paidAt = startedAt;
        else if (!x.paidAt) x.paidAt = prevAsOf || startedAt;
        Object.assign(x, r);
        readPaid.push(e);
      }
      // Its price at its first and last block, while the nodes still keep that state (about an epoch).
      if (e === current - 1 && !(have[e].pAt) && g.start && currentStart) {
        try {
          const a = await notePrice(e, g.start), b = await notePrice(e, currentStart - 1);
          if (a && b) have[e].pAt = [g.start, currentStart - 1];
        } catch (_) { /* that state is gone: only what was paid is known */ }
      }
    } catch (err) { console.error(`epoch ${e}: ${err.message}`); }
  }

  // 3. The weight of every epoch the file lacks, newest first: one question each.
  const first = Math.max(1, current - KEEP + 1);
  let weighed = 0;
  for (let e = current - 1; e >= first && budgetLeft() > 0; e--) {
    if (have[e] && have[e].w) continue;
    try { const g = await group(e); if (g && g.w) { row(e).w = g.w; weighed++; } }
    catch (err) { console.error(`epoch ${e}: ${err.message}`); }
  }

  // 4. Tokens, epoch by epoch, kept for good: each finished epoch's paid ÷ the price of one token while it was on
  //    (or the nearest price read after it). An epoch nobody read while the chain kept its results stays empty.
  //    The last epoch waits until its figure has stood for SETTLED_MS (see the top of this file), and the figures of
  //    GNOT's own record follow `paid`, so one read too early is put right by the next run.
  const tokV = keptTok ? keptTok.slice() : PAST.v.slice();
  const tokOf = (e) => {
    const x = have[e];
    const tp = (x && x.tp) || (have[e + 1] || {}).tp || (have[current] || {}).tp;
    return x && x.paid != null && tp > 0 ? Math.round(x.paid / tp / PAST.unit) : null;
  };
  const settled = (e) => e < current - 1 || (!!(have[e] && have[e].paidAt) && Date.parse(startedAt) - Date.parse(have[e].paidAt) >= SETTLED_MS);
  for (let e = PAST.from + PAST.v.length; e < PAST.from + tokV.length; e++) {
    const t = tokOf(e);
    if (t != null) tokV[e - PAST.from] = t;
  }
  if (tokV.length > PAST.v.length && PAST.from + tokV.length - 1 === current - 1 && !settled(current - 1)) tokV.pop();
  for (let e = PAST.from + tokV.length; e < current; e++) {
    const t = tokOf(e);
    if (t != null && settled(e)) tokV.push(t);
    else if (e < current - 2) tokV.push(null);
    else break;
  }

  const epochs = Object.values(have).filter((x) => x.e >= first && x.e <= current).sort((a, b) => a.e - b.e);
  // Hosts' own results are kept for the last 30 epochs only: enough for a node's page, and the file stays small.
  for (const x of epochs) if (x.h && x.e < current - 30) delete x.h;
  for (const x of epochs) if (x.paidAt && x.e < current - 1) delete x.paidAt;
  if (!epochs.length) throw new Error("nothing could be read");
  const out = {
    asOf: new Date().toISOString(),
    epoch: current,
    method: "w: epoch_group_data total_weight. paid: the sum over the epoch's hosts of devshard_host_epoch_stats cost, in ngonka " +
      "((input + output tokens) x per-token price, devshard/state/machine.go), read while the chain still keeps it (until the next epoch ends). " +
      "p: all_model_per_token_prices while the epoch was on, [lowest, highest]. tp: params devshard_escrow_params.token_price, ngonka a token in an AI session. " +
      "tok: tokens per epoch from epoch tok.from, in units of tok.unit: paid / tp (about: unfinished answers are charged their whole reservation); null = not read in time. " +
      "An epoch's results are booked over the hours after it ends: paidAt is since when the last epoch's figure has stood, and it enters tok once it has stood for an hour. " +
      "h: each host's devshard_host_epoch_stats as [missed, invalid, cost, required_validations, completed_validations, escrow_count], last 30 epochs.",
    from: epochs[0].e, to: epochs[epochs.length - 1].e,
    epochs,
    tok: { from: PAST.from, unit: PAST.unit, v: tokV }
  };
  fs.writeFileSync(outPath, JSON.stringify(out) + "\n");
  const last = have[current - 1] || {};
  const noWeight = epochs.filter((x) => x.e < current && !x.w).length;
  console.log(`usage ${out.from}-${out.to}: epoch ${current} weight ${(have[current] || {}).w || "?"}, price ${(have[current] || {}).p ? have[current].p.join("-") : "?"}; ` +
    `epoch ${current - 1} paid ${last.paid != null ? (last.paid / 1e9).toFixed(2) + " GNK by " + last.hosts + " hosts" : "not settled or not readable"}; ` +
    `paid read for ${readPaid.join(", ") || "none"}; ${weighed} weights filled in, ${noWeight} still missing (${asked} questions)`);
})().catch((e) => { console.error("usage-snapshot failed: " + e.message); process.exit(1); });
