/**
 * epochs-snapshot.js — every host's results for the recent epochs, as one file.
 *
 *   node scripts/epochs-snapshot.js <previous.json> <out.json>
 *
 * Gonka Host Monitor/Vote/Optimize shows a node's rewards epoch by epoch, and how it
 * did next to the other hosts. The chain has all of that, but it does not
 * hand it over easily, and both ways it has refused were found the hard way:
 *
 *   - a public node answers about twenty quick questions from one address and
 *     then refuses (HTTP 503) until it has had a rest; one question every 0.7
 *     seconds goes on for ever;
 *   - from about 13 October 2026 the nodes cap what one question may cost
 *     ("Query gas limit exceeded: 10000000"), and the question that returned
 *     every host's results for an epoch in one go now always exceeds it.
 *
 * So this asks the cheap way, slowly, on GitHub's machine: an epoch's member
 * list (epoch_group_data), then each member's own result for that epoch. The
 * app then needs one small download, epochs.json on the data branch, instead
 * of hundreds of questions.
 *
 * It keeps the last KEEP epochs. Each run reads the epochs the previous file
 * lacks, newest first, up to MAX_QUESTIONS, and asks again about any result in
 * the newest two epochs not yet marked claimed, because that can still change.
 * Past epochs never change otherwise.
 *
 * Compact on purpose: addresses are listed once, and each row is
 *   [host, rewarded, earned, requests, missed, validated, invalidated, claimed]
 * with amounts in ngonka. Each epoch also carries `t`, when it began: the
 * time of its Proof of Compute's first block, in Unix seconds, so the charts
 * can say when an epoch was. Epochs read before `t` existed get it filled in
 * with whatever questions a run has left over.
 *
 * And `m`, which hosts ran which model that epoch: [[model, [host, …]], …],
 * models listed once in `models` like the addresses. Read from each model's
 * own member list (epoch_group_data/<epoch>?model_id=<model>), one question a
 * model, so the delegation list can say how long a host has run a model
 * (2026-11-20). Epochs read before `m` existed get it filled in, newest first,
 * with the questions a run has left over.
 */
const fs = require("fs");
const K = require("../src/knowledge");

const KEEP = 180;
const MAX_QUESTIONS = 450;       // about six minutes at the pace below
const GAP_MS = 800;              // one question every 0.8 s: a pace the nodes accept for ever
const INF = "/chain-api/productscience/inference/inference";

const [prevPath, outPath] = process.argv.slice(2);
if (!outPath) {
  console.error("Usage: node scripts/epochs-snapshot.js <previous.json> <out.json>");
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let asked = 0;

/** One question, at the pace the node accepts. null = the chain has no such record. */
async function getJson(url) {
  for (let attempt = 0; ; attempt++) {
    if (asked++) await sleep(GAP_MS);
    const res = await fetch(url, { signal: AbortSignal.timeout(40000) });
    if (res.status === 404) return null;
    if ((res.status === 503 || res.status === 429) && attempt < 4) { await sleep(5000 * (attempt + 1)); continue; }
    const body = await res.json().catch(() => null);
    if (body && body.code === 5) return null;               // "not found", said as an error
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}: ${JSON.stringify(body).slice(0, 160)}`);
    return body;
  }
}
const toRow = (s) => [s.participant_id, Number(s.rewarded_coins) || 0, Number(s.earned_coins) || 0,
  Number(s.inference_count) || 0, Number(s.missed_requests) || 0,
  Number(s.validated_inferences) || 0, Number(s.invalidated_inferences) || 0, s.claimed ? 1 : 0];

(async () => {
  await K.loadRemoteManifest();
  const k = K.get();

  // A node that answers the per-host question about a finished epoch. Just
  // after an epoch ends its results are not on the chain yet: on 28 October
  // 2026 a run a minute into epoch 440 found none for 439 on any node and kept
  // the old file for hours. So when no node has the newest epoch's results,
  // one that has the epoch before it will do, and the next run reads the newest.
  let seed = null, current = 0;
  for (const back of [1, 2]) {
    for (const s of k.seedNodes) {
      try {
        const latest = await getJson(s + k.api.latestEpoch);
        const index = Number(((latest || {}).epoch_stages || {}).epoch_index || ((latest || {}).latest_epoch || {}).index);
        if (!index) continue;
        const group = await getJson(`${s}${INF}/epoch_group_data/${index - back}`);
        const first = ((group && group.epoch_group_data && group.epoch_group_data.validation_weights) || [])[0];
        if (!first) continue;
        const probe = await getJson(`${s}${INF}/epoch_performance_summary/${index - back}/${first.member_address}`);
        if (probe && probe.epochPerformanceSummary) { seed = s; current = index - back + 1; break; }
      } catch (_) { /* try the next node */ }
    }
    if (seed) {
      if (back > 1) console.log(`epoch ${current} has no results on any node yet; reading up to epoch ${current - 1}`);
      break;
    }
  }
  if (!seed) throw new Error("no Gonka node gave past results");

  // What the previous file already holds, back in plain form.
  const have = {}, began = {}, ran = {};      // ran: epoch -> { model: [address, …] }
  try {
    const prev = JSON.parse(fs.readFileSync(prevPath, "utf8"));
    for (const e of prev.epochs || []) {
      have[e.e] = e.r.map((r) => [prev.hosts[r[0]], ...r.slice(1)]);
      if (e.t) began[e.e] = e.t;
      if (e.m && prev.models) {
        ran[e.e] = {};
        for (const [mi, list] of e.m) ran[e.e][prev.models[mi]] = list.map((i) => prev.hosts[i]).filter(Boolean);
      }
    }
  } catch (_) { /* first run */ }

  /** Which hosts ran each of the epoch's models, from each model's own member list. null if one could not be read. */
  async function modelsOf(e, group) {
    const models = ((group && group.epoch_group_data && group.epoch_group_data.sub_group_models) || []);
    if (!models.length || models.length > budgetLeft()) return null;
    const out = {};
    for (const model of models) {
      const g = await getJson(`${seed}${INF}/epoch_group_data/${e}?model_id=${encodeURIComponent(model)}`);
      const list = (g && g.epoch_group_data && g.epoch_group_data.validation_weights) || null;
      if (!list) return null;
      out[model] = list.map((m) => m.member_address).filter(Boolean);
    }
    return out;
  }

  /** When an epoch began: the time of the block its Proof of Compute started at. */
  async function startOf(group) {
    const height = Number(((group || {}).epoch_group_data || {}).poc_start_block_height);
    if (!height || budgetLeft() < 1) return null;
    const b = await getJson(`${seed}/chain-rpc/block?height=${height}`);
    const header = b && b.result && b.result.block && b.result.block.header;
    const t = header ? Date.parse(header.time) : NaN;
    return isFinite(t) ? Math.round(t / 1000) : null;
  }

  // The newest finished epoch with results, and never fewer epochs than the file held.
  const last = Math.max(current - 1, ...Object.keys(have).map(Number));
  const first = Math.max(1, last - KEEP + 1);
  const budgetLeft = () => MAX_QUESTIONS - asked;
  let filled = 0, rechecked = 0, stopped = false;

  /** Every member's result for one epoch, or null if it could not all be read. */
  async function readEpoch(e) {
    const group = await getJson(`${seed}${INF}/epoch_group_data/${e}`);
    const members = ((group && group.epoch_group_data && group.epoch_group_data.validation_weights) || []).map((m) => m.member_address);
    if (!members.length || members.length + 2 > budgetLeft()) return null;
    const rows = [];
    for (const a of members) {
      const j = await getJson(`${seed}${INF}/epoch_performance_summary/${e}/${a}`);
      if (j && j.epochPerformanceSummary) rows.push(toRow(j.epochPerformanceSummary));
    }
    if (rows.length && !began[e]) { try { const t = await startOf(group); if (t) began[e] = t; } catch (_) { /* filled in later */ } }
    if (rows.length && !ran[e]) { try { const m = await modelsOf(e, group); if (m) ran[e] = m; } catch (_) { /* filled in later */ } }
    return rows.length ? rows : null;
  }

  // 1. The newest two: ask again only about results not yet marked claimed.
  for (const e of [last - 1, last]) {
    if (!have[e]) continue;
    for (const r of have[e]) {
      if (r[7] || budgetLeft() < 1) continue;
      try {
        const j = await getJson(`${seed}${INF}/epoch_performance_summary/${e}/${r[0]}`);
        if (j && j.epochPerformanceSummary) { r.splice(0, r.length, ...toRow(j.epochPerformanceSummary)); rechecked++; }
      } catch (err) { console.error(`epoch ${e}, ${r[0]}: ${err.message}`); }
    }
  }
  // 2. The epochs the file lacks, newest first.
  for (let e = last; e >= first; e--) {
    if (have[e]) continue;
    if (budgetLeft() < 10) { stopped = true; break; }
    try {
      const rows = await readEpoch(e);
      if (rows) { have[e] = rows; filled++; } else if (budgetLeft() < 40) { stopped = true; break; }
    } catch (err) {
      console.error(`epoch ${e}: ${err.message}`);
    }
  }

  // 3. When each held epoch began, for those read before that was kept: two
  //    questions each (its group record, then that block), newest first.
  let dated = 0;
  for (let e = last; e >= first; e--) {
    if (!have[e] || began[e]) continue;
    if (budgetLeft() < 2) break;
    try {
      const t = await startOf(await getJson(`${seed}${INF}/epoch_group_data/${e}`));
      if (t) { began[e] = t; dated++; }
    } catch (err) { console.error(`epoch ${e} start: ${err.message}`); }
  }

  // 4. Which hosts ran which model, for the held epochs read before that was
  //    kept: one question for the epoch's record, then one a model, newest first.
  let modelled = 0;
  for (let e = last; e >= first; e--) {
    if (!have[e] || ran[e]) continue;
    if (budgetLeft() < 6) break;
    try {
      const m = await modelsOf(e, await getJson(`${seed}${INF}/epoch_group_data/${e}`));
      if (m) { ran[e] = m; modelled++; }
    } catch (err) { console.error(`epoch ${e} models: ${err.message}`); }
  }

  // Back to the compact form: each address and each model once.
  const hosts = [], at = new Map(), models = [], mat = new Map();
  const id = (address) => { if (!at.has(address)) { at.set(address, hosts.length); hosts.push(address); } return at.get(address); };
  const mid = (model) => { if (!mat.has(model)) { mat.set(model, models.length); models.push(model); } return mat.get(model); };
  const epochs = [];
  for (let e = first; e <= last; e++) {
    if (!have[e]) continue;
    const m = ran[e] ? Object.entries(ran[e]).map(([model, list]) => [mid(model), list.map(id)]) : null;
    epochs.push({ e, ...(began[e] ? { t: began[e] } : {}), r: have[e].map((r) => [id(r[0]), ...r.slice(1)]), ...(m ? { m } : {}) });
  }
  if (!epochs.length) throw new Error("nothing could be read");

  const out = { asOf: new Date().toISOString(), from: epochs[0].e, to: epochs[epochs.length - 1].e, hosts, models, epochs };
  fs.writeFileSync(outPath, JSON.stringify(out) + "\n");
  const missing = last - first + 1 - epochs.length;
  console.log(`epochs ${out.from}-${out.to}: ${epochs.length} held (${epochs.filter((x) => x.t).length} dated, ${dated} this run; ${epochs.filter((x) => x.m).length} with their models, ${modelled} this run), ${filled} filled in and ${rechecked} claims re-checked this run ` +
    `(${asked} questions), ${missing} still missing${stopped ? " — out of questions for this run, the next run goes on" : ""}; ${hosts.length} hosts, ${fs.statSync(outPath).size} bytes`);
})().catch((e) => { console.error("epochs-snapshot failed: " + e.message); process.exit(1); });
