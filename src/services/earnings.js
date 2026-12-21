/**
 * earnings.js — what a given rig actually mines on Gonka right now.
 *
 * Everything here is measured, not modelled:
 *   - how much GNK the chain minted over the last full epoch (supply now vs
 *     supply one epoch ago), which is what gets shared out;
 *   - the weight each paid participant holds this epoch
 *     (current_epoch_group_data.validation_weights — these sum to total_weight,
 *     the number rewards are split by);
 *   - which GPUs are behind that weight, because every participant publishes
 *     its hardware (hardware_nodes) and each ml node's Proof of Compute weight.
 *
 * Divide those and you get GNK per GPU per day for each GPU class, observed
 * from nodes actually running — no benchmark, no promise. The configurations
 * come from the same place as the wizard's first step (the Gonka repo's
 * node-config files), so the table people see here is the table they can
 * actually deploy.
 *
 * Nothing here is a forecast: earnings fall when more weight joins, a fresh
 * node ramps up over its first epochs, and the GNK price moves. The UI says so.
 */
const netdata = require("./netdata");
const K = require("../knowledge");

const GPU_CLASSES = [
  [/B300/i, "B300"], [/B200/i, "B200"], [/H200/i, "H200"], [/H100/i, "H100"], [/A100/i, "A100"],
  // Hosts run these and are paid for them, but Gonka publishes no setup for
  // them, so they are listed with a † only. (\bH20\b leaves H200 alone.)
  [/\bH20\b/i, "H20"], [/RTX\s*5090/i, "RTX 5090"], [/RTX\s*4090/i, "RTX 4090"],
  [/RTX\s*PRO\s*6000/i, "RTX PRO 6000"], [/MI355X/i, "MI355X"], [/MI300X/i, "MI300X"]
];
/**
 * Servers are mostly rented whole, with 8 GPUs. Gonka's ML node starts as many
 * copies of a setup as the server has room for (mlnode runner.py: GPUs ÷ GPUs
 * per copy), so an 8-GPU server with a 4-GPU setup runs two and earns twice.
 */
const FULL_SERVER = 8;
/** A class+model pair needs at least this many GPUs behind it to be quoted on its own. */
const MIN_SAMPLE_GPUS = 8;
/** A rig the network runs but no config covers needs at least this many GPUs behind it to be listed at all. */
const MIN_OBSERVED_GPUS = 4;
/** ...and at least this many hosts running it, since each host reports its own hardware. */
const MIN_OBSERVED_HOSTS = 2;
/** A machine earning more than this many times the middle machine of its GPU kind, per GPU, is not the hardware it reports. */
const LEFT_OUT_ABOVE = 3;
const CACHE_MS = 10 * 60 * 1000;

let cache = null;

const median = (a) => {
  const v = [...a].sort((x, y) => x - y);
  if (!v.length) return 0;
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};

const classOf = (type) => (GPU_CLASSES.find(([re]) => re.test(String(type))) || [, null])[1];

async function getJson(url, timeout = 15000, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}

// SafeTrade turns plain programs away, but answers browsers and the app's own network requests. Inside the app
// those are used; under plain node (the check scripts, the folder program) SafeTrade simply does not answer.
const appFetch = (() => {
  try { const e = require("electron"); return e && e.net && typeof e.net.fetch === "function" ? (url, opt) => e.net.fetch(url, opt) : null; }
  catch (_) { return null; }
})();

/**
 * The GNK price. GNK trades in one place, SafeTrade (GNK/USDT), so that market
 * is read itself; CoinGecko, which follows the same market with a delay, is
 * read beside it. The median is used. When SafeTrade answered and CoinGecko's
 * own reading is more than an hour old, CoinGecko is left out: an old price is
 * not the price now. (16 December 2026: CoinGecko had not looked at SafeTrade
 * for 37 hours, and CoinPaprika had stopped listing GNK altogether.) The
 * Ethereum token is left out on purpose since the exploit of 18 November 2026:
 * its price no longer stands for GNK.
 */
async function gnkPrice() {
  const tryOne = async (name, fn) => {
    try {
      const got = await fn();
      const usd = Number(got && typeof got === "object" ? got.usd : got);
      return usd > 0 && isFinite(usd) ? { name, usd, at: (got && got.at) || 0 } : null;
    } catch (_) { return null; }
  };
  const read = (await Promise.all([
    tryOne("SafeTrade", async () => {
      // its own last trade, in USDT; shown as dollars (the two differ by about a tenth of a percent)
      const ask = typeof appFetch === "function" ? appFetch : fetch;
      const res = await ask("https://safe.trade/api/v2/trade/public/tickers/gnkusdt", { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error("SafeTrade -> " + res.status);
      return Number((await res.json()).last);
    }),
    tryOne("CoinGecko", async () => {
      const g = (await getJson("https://api.coingecko.com/api/v3/simple/price?ids=gonka&vs_currencies=usd&include_last_updated_at=true")).gonka;
      return { usd: Number(g.usd), at: Number(g.last_updated_at) * 1000 || 0 };
    })
    // Not here on purpose: crypto.com and Bitget publish a GNK price page but
    // have no GNK market to quote.
  ])).filter(Boolean);
  const live = read.some((s) => s.name === "SafeTrade");
  const sources = read
    .filter((s) => !(live && s.name === "CoinGecko" && s.at && Date.now() - s.at > 60 * 60 * 1000))
    .map((s) => ({ name: s.name, usd: s.usd }));

  if (!sources.length) return { usd: null, sources: [] };
  const sorted = sources.map((s) => s.usd).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const usd = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { usd, sources };
}

/** Minting, weight and the GPUs behind it, for the epoch that just paid out. */
async function chainFacts(seed) {
  const base = String(seed).replace(/\/+$/, "");
  // Gonka's public nodes refuse (HTTP 503) when asked many questions in a row:
  // in October 2026 node2 refused 13 of 28 hosts' hardware asked back to back,
  // and every refused host had silently dropped out of the figures. So a
  // refused or failed question is asked again of the next public node, after
  // a pause; only "not found" is an answer.
  const nodes = [base, ...K.get().seedNodes.map((s) => String(s).replace(/\/+$/, "")).filter((s) => s !== base)];
  let refused = false;          // a node has refused a question during this reading: from then on, one question at a time
  const api = async (p, height, first = 0) => {
    let last = null;
    for (let i = 0; i < nodes.length * 2; i++) {
      try { return await getJson(nodes[(first + i) % nodes.length] + p, 20000, height ? { "x-cosmos-block-height": String(height) } : {}); }
      catch (e) {
        last = e;
        if (/ -> 404$/.test(e.message)) throw e;
        refused = true;
        await new Promise((r) => setTimeout(r, i + 1 < nodes.length ? 300 : 2000));
      }
    }
    throw last;
  };

  // Questions that do not wait for each other are asked two or three at a time, never more: the reading took seven
  // seconds one question after another, and a visitor of the website waits for it. (Many at once is what the public
  // nodes refuse.)
  const head = Number((await api("/chain-rpc/status")).result.sync_info.latest_block_height);
  const [paramsAnswer, blockNow, supplyNowAnswer] = await Promise.all([
    api("/chain-api/productscience/inference/inference/params"),
    api("/chain-rpc/block"),
    api("/chain-api/cosmos/bank/v1beta1/supply/by_denom?denom=ngonka")
  ]);
  const params = paramsAnswer.params;
  const epochLen = Number(params.epoch_params.epoch_length);
  const [blockPrev, supplyPrevAnswer] = await Promise.all([
    api("/chain-rpc/block?height=" + (head - epochLen)),
    api("/chain-api/cosmos/bank/v1beta1/supply/by_denom?denom=ngonka", head - epochLen)
  ]);

  // Real elapsed time, not the nominal block count: epochs drift.
  const tNow = new Date(blockNow.result.block.header.time).getTime();
  const tPrev = new Date(blockPrev.result.block.header.time).getTime();
  const epochHours = (tNow - tPrev) / 3.6e6;

  const supplyNow = BigInt(supplyNowAnswer.amount.amount);
  const supplyPrev = BigInt(supplyPrevAnswer.amount.amount);
  const mintedGnk = Number(supplyNow - supplyPrev) / 1e9;

  // Rewards do not land in one piece: each epoch's award is cut into slices
  // released one per epoch, so what you mine today arrives over months.
  let vestingEpochs = Number(params.tokenomics_params && params.tokenomics_params.reward_vesting_period) || 0;
  try {
    const sv = await api("/chain-api/productscience/inference/streamvesting/params");
    vestingEpochs = Number(sv.params.reward_vesting_period) || vestingEpochs;
  } catch (_) { /* the tokenomics param above is the same number */ }

  const [egdAnswer, activeAnswer] = await Promise.all([
    api("/chain-api/productscience/inference/inference/current_epoch_group_data"),
    api("/v1/epochs/current/participants")
  ]);
  const egd = egdAnswer.epoch_group_data;
  const totalWeight = Number(egd.total_weight);
  const memberWeight = new Map((egd.validation_weights || []).map((m) => [m.member_address, Number(m.weight)]));
  const active = activeAnswer.active_participants;

  // Every paid host's hardware. Asked host by host it was most of the reading's time (26 hosts, one after another).
  // Now three are asked at a time, each starting at a different public node, and a refused question is still asked
  // again of the next node after a pause (see `api`). Not more than three: six readings run back to back at four
  // at a time had the nodes refusing by the fourth (the figures stayed right, the reading got slow again). And the
  // moment a node refuses anything, the reading goes back to one host after another for the rest of its way. (The chain's list of every host's hardware in one answer is
  // 5 MB and takes as long to arrive.) What a host answered is kept by its address for the pass below.
  const paidHosts = (active.participants || []).filter((p) => memberWeight.get(p.index) &&
    (p.ml_nodes || []).some((g) => (g.ml_nodes || []).some((n) => Number(n.poc_weight || 0) > 0)));
  const hardwareOf = new Map();
  let nextHost = 0;
  await Promise.all(Array.from({ length: Math.min(3, paidHosts.length) }, async (_, lane) => {
    for (;;) {
      if (refused && lane > 0) return;       // the nodes are refusing: the first lane goes on alone, one host after another, as before
      const i = nextHost++;
      if (i >= paidHosts.length) return;
      const a = paidHosts[i].index;
      try { hardwareOf.set(a, { answer: await api("/chain-api/productscience/inference/inference/hardware_nodes/" + a, undefined, lane) }); }
      catch (e) { hardwareOf.set(a, { error: e }); }
    }
  }));

  // Per node, not pooled: a few stragglers (a node that joined mid-epoch, or
  // spent part of it failing validation) drag a pooled average well below what
  // a healthy node of the same kind earns, so the median is the honest answer
  // to "what would mine get".
  const byClass = new Map();        // "H100"        -> { gpus, perGpu: [] }
  const byClassModel = new Map();   // "H100|model"  -> { gpus, perGpu: [] }
  // How many machines run exactly this setup now, and for how many hosts:
  // "H100|model|8" -> { machines, hosts }. Only machines with one kind of GPU.
  const sizes = new Map();
  const bump = (map, key, gpus, weight, nodeGpus, host) => {
    const cur = map.get(key) || { gpus: 0, perGpu: [], nodeGpus: [], hosts: new Set(), byHost: new Map() };
    cur.gpus += gpus;
    if (gpus > 0) {
      cur.perGpu.push(weight / gpus); cur.nodeGpus.push(nodeGpus || gpus); cur.hosts.add(host);
      (cur.byHost.get(host) || cur.byHost.set(host, []).get(host)).push(weight / gpus);
    }
    map.set(key, cur);
  };

  // Every machine with its slice of the weight, before anything is counted.
  const machines = [];
  for (const p of active.participants || []) {
    const paid = memberWeight.get(p.index);
    if (!paid) continue;                       // not in the paid set this epoch
    // A node can appear under several models; its PoC weight is the same node.
    const poc = new Map();
    for (const group of p.ml_nodes || []) for (const n of group.ml_nodes || []) {
      const w = Number(n.poc_weight || 0);
      if (w > 0) poc.set(n.node_id, Math.max(w, poc.get(n.node_id) || 0));
    }
    const pocTotal = [...poc.values()].reduce((a, b) => a + b, 0);
    if (!pocTotal) continue;

    let answer = null;
    try {
      const got = hardwareOf.get(p.index);
      if (got && got.error) throw got.error;
      answer = got ? got.answer : await api("/chain-api/productscience/inference/inference/hardware_nodes/" + p.index);
    } catch (e) {
      if (/ -> 404$/.test(e.message)) continue;   // no published hardware: it just isn't counted
      // Not one public node would say: figures without this host would be wrong, so none are given.
      throw new Error(`No public Gonka node would tell ${p.index}'s hardware just now (${e.message}).`);
    }
    const hardware = (answer && answer.nodes && answer.nodes.hardware_nodes) || [];
    const byId = new Map(hardware.map((n) => [n.local_id, n]));

    for (const [nodeId, w] of poc) {
      const node = byId.get(nodeId);
      if (!node || !(node.hardware || []).length) continue;
      const share = (w / pocTotal) * paid;     // this node's slice of what the member is paid for
      const gpus = node.hardware.reduce((a, h) => a + Number(h.count || 0), 0) || 1;
      // Its kind of GPU: the one it has most of.
      const kind = classOf([...node.hardware].sort((a, b) => Number(b.count || 0) - Number(a.count || 0))[0].type);
      machines.push({ host: p.index, node, share, gpus, kind, perGpu: share / gpus });
    }
  }

  // Hosts report their own hardware and the network does not check it. In
  // October 2026 three of the largest hosts reported each of their machines as
  // a single H100 while the machine carried the weight of dozens of GPUs
  // (17,000 to 79,000 Proof of Compute weight, where a real 4 × H100 has 3,400
  // to 5,300): taken at their word, they made a 4 × H100 look fifteen times
  // better than it is. A machine whose weight per GPU is more than
  // LEFT_OUT_ABOVE times the middle machine of its kind cannot be the hardware
  // it reports, so it is left out of the figures — and counted, so the screen
  // can say so.
  const typicalOfKind = new Map();
  for (const m of machines) if (m.kind) (typicalOfKind.get(m.kind) || typicalOfKind.set(m.kind, []).get(m.kind)).push(m.perGpu);
  for (const [kind, list] of typicalOfKind) typicalOfKind.set(kind, median(list));
  const leftOut = new Map();                   // kind -> { machines, hosts }
  for (const { host, node, share, gpus, kind, perGpu } of machines) {
    const typical = kind ? typicalOfKind.get(kind) : 0;
    if (typical > 0 && perGpu > typical * LEFT_OUT_ABOVE) {
      const cur = leftOut.get(kind) || { machines: 0, hosts: new Set() };
      cur.machines++; cur.hosts.add(host);
      leftOut.set(kind, cur);
      continue;
    }
    const models = (node.models || []).length ? node.models : [null];
    const only = node.hardware.length === 1 ? classOf(node.hardware[0].type) : null;
    if (only) for (const model of models) {
      if (!model) continue;
      const key = `${only}|${model}|${gpus}`;
      const cur = sizes.get(key) || { machines: 0, hosts: new Set() };
      cur.machines++; cur.hosts.add(host);
      sizes.set(key, cur);
    }
    for (const h of node.hardware) {
      const cls = classOf(h.type);
      if (!cls) continue;
      const count = Number(h.count) || 0;
      const part = share * (count / gpus);
      bump(byClass, cls, count, part, gpus, host);
      for (const model of models) {
        if (!model) continue;
        bump(byClassModel, cls + "|" + model, count / models.length, part / models.length, gpus, host);
      }
    }
  }

  return {
    epochIndex: Number(egd.epoch_index),
    epochHours,
    mintedGnk,
    totalWeight,
    // What the network is actually serving this epoch. A model nobody runs has
    // no observed weight, so quoting earnings for it would be a guess.
    runningModels: egd.sub_group_models || [],
    vestingEpochs,
    participants: (egd.validation_weights || []).length,
    gnkPerWeight: totalWeight ? mintedGnk / totalWeight : 0,
    rewardParams: params.bitcoin_reward_params || null,
    api,
    byClass, byClassModel, sizes, leftOut,
    // Hosts with any machine left out above: the same rule (3 x the middle machine of
    // its kind) by which the network page marks a host that reports far fewer GPUs
    // than its weight takes. Their other machines still count in the figures; they
    // are only kept out of the range.
    overReporters: new Set([...leftOut.values()].flatMap((x) => [...x.hosts]))
  };
}

/**
 * What a working host is paid, against its full share of an epoch's reward
 * (what was minted × its weight ÷ all the weight). A host that missed too much
 * work, or was left out, is paid nothing, and its share goes to the governance
 * account rather than to the others — so it says nothing about what a working
 * rig earns, yet it had been pulling every figure down by 10–40%, depending on
 * how many others failed that epoch. The hosts that were paid got about 90% of
 * their full share in every epoch measured (Oct 2026). The median over the hosts
 * paid in the last three finished epochs, from epochs.json and each epoch's
 * weights. Null when it cannot be read or does not add up.
 */
/**
 * Every host's pay for the recent epochs (epochs.json). The data job hands over
 * the file it has just read (GNOT_EPOCHS_FILE), so its figures are never one run
 * behind; the app reads the published copy. Null when there is neither.
 */
async function epochsRecord() {
  // (typeof: the website's copy of this file runs where there may be no process)
  const local = typeof process !== "undefined" && process.env ? process.env.GNOT_EPOCHS_FILE : "";
  if (local) return JSON.parse(require("fs").readFileSync(local, "utf8"));
  const url = K.get().epochsUrl;
  return url ? getJson(url, 20000) : null;
}

/**
 * What the network MINTS, in measured terms only: the GNK minted a day, the network's weight said in H100 GPUs
 * (weight over one fixed yardstick, knowledge h100Weight), and so what is minted a day for one H100 equivalent.
 * Nothing here comes from the GPUs hosts report. Each epoch mints a little less than the one before (the
 * network's own setting): `lessPerEpoch` is that part, `halfYears` how long until an epoch mints half as much.
 */
function minting(facts, perDay) {
  const per = Number(K.get().h100Weight) || 0;
  const bp = facts.rewardParams;
  const rate = bp && bp.use_bitcoin_rewards && bp.decay_rate
    ? Number(bp.decay_rate.value) * Math.pow(10, Number(bp.decay_rate.exponent)) : NaN;
  const falls = isFinite(rate) && rate < 0;
  const gnkPerDay = facts.mintedGnk * perDay;
  const h100 = facts.totalWeight > 0 && per > 0 ? facts.totalWeight / per : 0;
  return {
    gnkPerDay, weight: facts.totalWeight, per, h100,
    perH100PerDay: h100 > 0 ? gnkPerDay / h100 : null,
    lessPerEpoch: falls ? 1 - Math.exp(rate) : null,
    halfYears: falls && facts.epochHours > 0 ? Math.log(2) / -rate * facts.epochHours / 24 / 365.25 : null
  };
}

async function typicalShare(facts) {
  const bp = facts.rewardParams;
  if (!bp || !bp.use_bitcoin_rewards) return null;
  try {
    const file = await epochsRecord();
    if (!file) return null;
    const hosts = file.hosts || [];
    const done = (file.epochs || [])
      .filter((e) => e.e < facts.epochIndex && (e.r || []).some((r) => Number(r[1]) > 0))
      .sort((a, b) => b.e - a.e).slice(0, 3);
    const decay = Number(bp.decay_rate && bp.decay_rate.value) * Math.pow(10, Number(bp.decay_rate && bp.decay_rate.exponent));
    const ratios = [], epochs = [];
    const groups = await Promise.all(done.map((ep) => facts.api(`/chain-api/productscience/inference/inference/epoch_group_data/${ep.e}`)));
    for (const [k, ep] of done.entries()) {
      const g = groups[k];
      const vws = (g && g.epoch_group_data && g.epoch_group_data.validation_weights) || [];
      const all = vws.reduce((a, v) => a + Math.max(0, Number(v.weight) || 0), 0);
      const minted = Number(bp.initial_epoch_reward) / 1e9 * Math.exp(decay * (ep.e - Number(bp.genesis_epoch)));
      if (!(all > 0) || !(minted > 0)) continue;
      const got = new Map(ep.r.map((r) => [hosts[r[0]], Number(r[1] || 0) / 1e9]));
      for (const v of vws) {
        const full = Math.max(0, Number(v.weight) || 0) / all * minted, paid = got.get(v.member_address) || 0;
        if (full > 0 && paid > 0) ratios.push(paid / full);
      }
      epochs.push(ep.e);
    }
    if (ratios.length < 5) return null;
    ratios.sort((a, b) => a - b);
    const share = ratios.length % 2 ? ratios[(ratios.length - 1) / 2] : (ratios[ratios.length / 2 - 1] + ratios[ratios.length / 2]) / 2;
    // Outside this range means a misread file or a rule the code here does not know.
    if (!(share > 0.3 && share < 1.05)) return null;
    return { share, epochs, hosts: ratios.length };
  } catch (_) { return null; }
}

/**
 * What the hosts were actually paid in the last finished epoch, from the
 * record of every host's rewarded coins that the data job publishes
 * (epochs.json): between 59% and 89% of what was minted in October 2026. Shown
 * as it is, and used for the figures only when typicalShare() cannot be read —
 * most of the gap is hosts paid nothing, which a working rig is not. Null when
 * the record cannot be read or does not add up.
 */
async function lastPaid(currentEpoch, mintedGnk) {
  try {
    const file = await epochsRecord();
    if (!file) return null;
    const done = (file.epochs || [])
      .filter((e) => e.e < currentEpoch && (e.r || []).some((r) => Number(r[1]) > 0))
      .sort((a, b) => b.e - a.e)[0];
    if (!done) return null;
    const gnk = done.r.reduce((a, r) => a + Number(r[1] || 0), 0) / 1e9;
    const share = mintedGnk ? gnk / mintedGnk : 0;
    // A share outside this range means a half-collected epoch or a misread file.
    if (!(share > 0.2 && share < 1.05)) return null;
    return { epoch: done.e, gnk, share, hosts: done.r.filter((r) => Number(r[1]) > 0).length };
  } catch (_) { return null; }
}

/**
 * Per deployable configuration: the models and GPU counts the wizard's first
 * step offers, priced with what that class of GPU is earning today.
 */
async function estimate(seed, { force = false } = {}) {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.data;

  const [facts, price, repoRows] = await Promise.all([
    chainFacts(seed),
    gnkPrice(),
    netdata.repoGpuConfigs().catch(() => [])
  ]);
  const repoKeys = new Set(repoRows.map((r) => r.model + "|" + r.gpuClass));
  const rows = repoRows.concat(
    (K.get().curatedConfigs || []).filter((c) => !repoKeys.has(c.model + "|" + c.gpuClass)));
  const perDay = facts.epochHours ? 24 / facts.epochHours : 0;
  // A rig's share of the network's weight now, times what is minted, times the
  // part of its full share a working host is actually paid. Without that part,
  // what all hosts were paid last epoch; without either, what was minted.
  const paid = await lastPaid(facts.epochIndex, facts.mintedGnk);
  const typical = await typicalShare(facts);
  if (typical && facts.totalWeight) facts.gnkPerWeight = facts.mintedGnk / facts.totalWeight * typical.share;
  else if (paid && facts.totalWeight) facts.gnkPerWeight = paid.gnk / facts.totalWeight;

  // Machines reporting the same setup earn very different amounts (Nov 2026: one
  // 8 x H200 at about 600 GNK a day, others of that kind three to four times as
  // much): hosts report their own hardware and the network does not check it, and
  // tuning and time on the network differ. So each figure, the middle machine,
  // also carries where half the hosts running it fall: each host by its middle
  // machine, the lowest and highest quarter of hosts left aside, and hosts that
  // report far fewer GPUs than their weight takes left out. Lowest-to-highest was
  // tried first and was 3-5 x wide, each end a single host (the user, 2026-11-10).
  const quantile = (sorted, q) => {
    const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  };
  const spread = (entry) => {
    const perHost = [...entry.byHost.entries()].filter(([h]) => !facts.overReporters.has(h)).map(([, list]) => median(list)).sort((a, b) => a - b);
    const all = entry.byHost.size;
    return perHost.length ? { lo: quantile(perHost, 0.25), hi: quantile(perHost, 0.75), n: perHost.length, all } : { lo: 0, hi: 0, n: 0, all };
  };
  const rangeOf = (lo, hi, n, gpuCount) => (n >= 4 && hi > lo ? {
    low: lo * gpuCount * facts.gnkPerWeight * perDay,
    high: hi * gpuCount * facts.gnkPerWeight * perDay,
    hosts: n
  } : null);
  const hug = (r, mid) => (r ? { ...r, low: Math.min(r.low, mid), high: Math.max(r.high, mid) } : null);
  const weightPerGpu = (gpuClass, model) => {
    const pair = facts.byClassModel.get(gpuClass + "|" + model);
    if (pair && pair.gpus >= MIN_SAMPLE_GPUS) return { w: median(pair.perGpu), ...spread(pair), gpus: pair.gpus, basis: "model" };
    const cls = facts.byClass.get(gpuClass);
    if (cls && cls.gpus > 0) return { w: median(cls.perGpu), ...spread(cls), gpus: cls.gpus, basis: "class" };
    return null;
  };

  const running = new Set(facts.runningModels);
  const skipped = new Set();
  const seen = new Set();
  const configs = [];
  // Setups Gonka publishes for a kind of GPU no host runs now: nothing to
  // measure, so they are named rather than priced.
  const noHosts = [];
  // Machines running exactly this rig now, and the hosts they belong to.
  const runningNow = (gpuClass, model, gpuCount) => {
    const s = facts.sizes.get(`${gpuClass}|${model}|${gpuCount}`);
    return { machines: s ? s.machines : 0, hosts: s ? s.hosts.size : 0 };
  };
  const rig = (row, per, gpuCount, copies) => {
    const gnkPerDay = per.w * gpuCount * facts.gnkPerWeight * perDay;
    return {
      model: row.model,
      gpuClass: row.gpuClass,
      gpuCount,
      // How many copies of the setup the ML node runs on this many GPUs.
      copies,
      ...runningNow(row.gpuClass, row.model, gpuCount),
      weight: Math.round(per.w * gpuCount),
      gnkPerDay,
      // Where half the hosts running it fall, in GNK a day at this rig's size (see spread above).
      // Only where this exact model is measured on this kind of GPU: a figure borrowed from the
      // kind's other models (basis "class") mixes models, and its range landed below the figure.
      // The range reaches the figure itself when the biggest hosts sit at one end (8 x B300, Nov 2026).
      range: per.basis === "model" ? hug(rangeOf(per.lo, per.hi, per.n, gpuCount), per.w * gpuCount * facts.gnkPerWeight * perDay) : null,
      // Every host behind the figure (over-reporters too): the page says so when it is too few for a range.
      measuredHosts: per.all,
      usdPerDay: price.usd ? gnkPerDay * price.usd : null,
      // What the whole rig may cost per hour before it stops paying for itself.
      breakEvenPerHour: price.usd ? (gnkPerDay * price.usd) / 24 : null,
      basis: per.basis,          // "model" = GPUs of this class running this model; "class" = all of this class
      sampleGpus: Math.round(per.gpus),
      deployable: true
    };
  };
  for (const row of rows) {
    if (!row.gpuClass || !row.model || !row.gpuCount) continue;
    if (running.size && !running.has(row.model)) { skipped.add(row.model); continue; }
    const key = `${row.model}|${row.gpuClass}|${row.gpuCount}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const per = weightPerGpu(row.gpuClass, row.model);
    // The same setup on a whole server too, when it divides evenly.
    const whole = row.gpuCount < FULL_SERVER && FULL_SERVER % row.gpuCount === 0 && !seen.has(`${row.model}|${row.gpuClass}|${FULL_SERVER}`);
    if (whole) seen.add(`${row.model}|${row.gpuClass}|${FULL_SERVER}`);
    if (!per) {
      const none = { model: row.model, gpuClass: row.gpuClass, machines: 0, hosts: 0 };
      noHosts.push({ ...none, gpuCount: row.gpuCount, copies: 1 });
      if (whole) noHosts.push({ ...none, gpuCount: FULL_SERVER, copies: FULL_SERVER / row.gpuCount });
      continue;
    }
    configs.push(rig(row, per, row.gpuCount, 1));
    if (whole) configs.push(rig(row, per, FULL_SERVER, FULL_SERVER / row.gpuCount));
  }

  // Models the network pays for that no published configuration covers — GLM
  // is one today. People do run them, with a node-config they wrote themselves,
  // so leaving them out of the table looks like the app is hiding something.
  // They are listed exactly as the network shows them, marked not deployable.
  // Hosts declare their own hardware, so a kind only one host reports is left
  // out: one host's say-so put an RTX 4090 above an H100 (Oct 2026).
  for (const [key, v] of facts.byClassModel) {
    const [gpuClass, model] = key.split("|");
    if (!running.has(model) || v.gpus < MIN_OBSERVED_GPUS || v.hosts.size < MIN_OBSERVED_HOSTS) continue;
    if (configs.some((c) => c.model === model && c.gpuClass === gpuClass)) continue;
    const gpuCount = Math.round(median(v.nodeGpus)) || 1;
    const w = median(v.perGpu);
    const gnkPerDay = w * gpuCount * facts.gnkPerWeight * perDay;
    configs.push({
      model, gpuClass, gpuCount,
      ...runningNow(gpuClass, model, gpuCount),
      weight: Math.round(w * gpuCount),
      gnkPerDay,
      range: (({ lo, hi, n }) => hug(rangeOf(lo, hi, n, gpuCount), gnkPerDay))(spread(v)),
      measuredHosts: spread(v).all,
      usdPerDay: price.usd ? gnkPerDay * price.usd : null,
      breakEvenPerHour: price.usd ? (gnkPerDay * price.usd) / 24 : null,
      basis: "model",
      sampleGpus: Math.round(v.gpus),
      deployable: false
    });
  }
  configs.sort((a, b) => b.gnkPerDay - a.gnkPerDay);

  const classes = [...facts.byClass.entries()].filter(([, v]) => v.hosts.size >= MIN_OBSERVED_HOSTS).map(([id, v]) => ({
    id, gpus: v.gpus, nodes: v.perGpu.length,
    gnkPerGpuPerDay: median(v.perGpu) * facts.gnkPerWeight * perDay
  })).sort((a, b) => b.gnkPerGpuPerDay - a.gnkPerGpuPerDay);

  const data = {
    asOf: new Date().toISOString(),
    epoch: {
      index: facts.epochIndex,
      hours: facts.epochHours,
      mintedGnk: facts.mintedGnk,
      // What the hosts were paid, and in which epoch: the amount shared out.
      // "minted" when the payout record could not be read (then the figures
      // run high, by as much as the part that does not reach the hosts).
      basis: typical ? "typical" : paid ? "paid" : "minted",
      // The part of its full share a working host was paid, and from which epochs.
      typicalShare: typical ? typical.share : null,
      typicalEpochs: typical ? typical.epochs : null,
      paidGnk: paid ? paid.gnk : null,
      paidEpoch: paid ? paid.epoch : null,
      paidHosts: paid ? paid.hosts : null,
      paidShare: paid ? paid.share : null,
      totalWeight: facts.totalWeight,
      participants: facts.participants,
      gnkPerWeight: facts.gnkPerWeight,
      networkGnkPerDay: (paid ? paid.gnk : facts.mintedGnk) * perDay
    },
    price,
    vesting: {
      epochs: facts.vestingEpochs,
      days: facts.vestingEpochs * facts.epochHours / 24
    },
    // What is minted, per H100 equivalent of measured weight (see minting above).
    minting: minting(facts, perDay),
    // A setup's GPU count is read whole here (netdata.js repoGpuConfigs). A reader that falls back on a
    // published copy of this answer looks for the mark, and leaves an older copy's setups alone.
    setupsWhole: true,
    // Every setup Gonka publishes for a model the network serves now: its kind of GPU and how many it takes.
    // What a node can run, whoever runs it today: read from the published setups, not from hosts' reports.
    setups: [...new Map(rows.filter((r) => r.gpuClass && r.model && r.gpuCount && !(running.size && !running.has(r.model)))
      .map((r) => [r.model + "|" + r.gpuClass + "|" + r.gpuCount, { model: r.model, gpuClass: r.gpuClass, gpuCount: r.gpuCount }])).values()],
    classes,
    configs,
    // Configurations the repo offers for models the network is not serving this
    // epoch: no observed weight, so they are left out rather than guessed at.
    withoutData: [...skipped].sort(),
    // Setups Gonka publishes that no host runs now, so nothing can be measured.
    noHosts,
    // Machines left out because their weight cannot come from the GPUs their
    // host reports (more than leftOutAbove × the middle machine of that kind).
    leftOutAbove: LEFT_OUT_ABOVE,
    leftOut: [...facts.leftOut].map(([gpuClass, v]) => ({ gpuClass, machines: v.machines, hosts: v.hosts.size }))
      .sort((a, b) => b.machines - a.machines)
  };
  cache = { at: Date.now(), data };
  return data;
}

module.exports = { estimate, gnkPrice };
// For the website's own function: the same price code.
module.exports._parts = { getJson, gnkPrice, chainFacts };
