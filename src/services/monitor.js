/**
 * monitor.js — what the network says about a node somebody already runs.
 *
 * Gonka Host Monitor/Vote/Optimize is for a node that is already up, whoever set it up.
 * Everything here is read from the chain's public answers about an address: no
 * key, no password, no access to anybody's server. That is what lets a host
 * point the app at any node and trust it at once.
 *
 * Two halves, kept apart on purpose:
 *   - the reads (network(), host(), history()) fetch and tidy what the chain says;
 *   - summarise() turns those into the numbers the screen shows — pure, so
 *     scripts/check-monitor.js can test every figure without a network.
 *
 * Amounts stay in ngonka (1 GNK = 1,000,000,000) until the screen formats them.
 * A node's history comes from epochs.json, which the data job keeps
 * (scripts/epochs-snapshot.js): the chain no longer answers that cheaply.
 */
const fs = require("fs");
const path = require("path");
const K = require("../knowledge");
const Checkup = require("./checkup");
const Others = require("./others");
const TOKENS_PAST = require("./tokens-past");

const INF = "/chain-api/productscience/inference";

// Answers normally come in well under a second: a node that does not answer at
// all should cost seconds, not half a minute.
async function getJson(url, timeoutMs = 10000, height = 0) {
  // height: how things stood at that block. Measured 2026-12-02: the public nodes answer for 20,000 blocks back
  // (about 29 hours) and refuse 40,000 (HTTP 500, "failed to load state at height").
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), ...(height ? { headers: { "x-cosmos-block-height": String(height) } } : {}) });
  if (res.status === 404) return null;                    // "nothing recorded" is an answer, not a failure
  if (res.status === 503 || res.status === 429) { const e = new Error("the node asked us to slow down"); e.slowDown = true; throw e; }
  // Cloudflare's own answers when the node behind it is down (520-530; node3 since Nov 9, 2026, as the
  // website's server sees it): the node cannot be reached, nothing was refused. Counted as a refusal, it
  // left a question one refusal from being given up on.
  if (res.status >= 520 && res.status <= 530) throw new Error(`node down (Cloudflare ${res.status}) at ${url}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}
/**
 * Ask Gonka's public nodes, at a pace they accept.
 *
 * Measured in October 2026: a node answers about twenty questions in a burst
 * from one address and then refuses (HTTP 503) until it has had a rest, while
 * one every 0.7 seconds goes on for ever. A screen that fired its fifty
 * questions together got refusals and took half a minute. So every question
 * waits for a turn: each node has an allowance that starts at ALLOWANCE and
 * refills at PER_SECOND, and a refusal is answered by waiting, not by asking
 * again at once.
 *
 * The nodes are not equal either: node2 answered most questions but failed
 * (HTTP 500) on every host's past results and on the reward estimate, node1
 * answered everything, node3 did not answer at all. So each question goes to
 * whichever node has the most allowance left among those not known to fail
 * that kind of question, which spreads a read over the nodes; a node that
 * fails a kind is left alone for that kind for a while, one that cannot be
 * reached is left alone altogether, and a merely slow one is joined by the
 * next after a moment.
 */
const ALLOWANCE = 15;
const PER_SECOND = 1.3;
const SLOW_MS = 2500;
const AVOID_KIND_MS = 10 * 60 * 1000;
const AVOID_NODE_MS = 3 * 60 * 1000;
const pace = {};                 // node -> { left, at }
const failed = {};               // "node|kind" or "node|*" -> until when to leave it alone
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The last questions that went wrong, oldest first: what the website's server can say about itself. */
const trouble = [];
function noteTrouble(node, path, e) {
  trouble.push({ at: new Date().toISOString(), node, path: String(path).split("?")[0], error: String((e && e.message) || e).replace(/ from https?:\/\/\S+/, "").slice(0, 200) });
  if (trouble.length > 40) trouble.shift();
}
function recentTrouble() {
  const now = Date.now();
  return {
    trouble: trouble.slice(),
    leftAlone: Object.entries(failed).filter(([, until]) => until > now).map(([what, until]) => ({ what, forSeconds: Math.round((until - now) / 1000) })),
    allowance: Object.fromEntries(Object.keys(pace).map((n) => [n, Math.round(allowance(n).left * 10) / 10]))
  };
}
function allowance(node) {
  const p = pace[node] || (pace[node] = { left: ALLOWANCE, at: Date.now() });
  const now = Date.now();
  p.left = Math.min(ALLOWANCE, p.left + (now - p.at) / 1000 * PER_SECOND);
  p.at = now;
  return p;
}
async function turn(node) {
  for (;;) {
    const p = allowance(node);
    if (p.left >= 1) { p.left -= 1; return; }
    await sleep(Math.ceil((1 - p.left) / PER_SECOND * 1000));
  }
}
async function paced(node, path, timeoutMs, height) {
  for (let attempt = 0; ; attempt++) {
    await turn(node);
    try { return await getJson(node + path, timeoutMs, height); }
    catch (e) {
      if (e.slowDown) noteTrouble(node, path, new Error(`asked to slow down (try ${attempt + 1})`));
      if (!e.slowDown || attempt >= 2) throw e;
      allowance(node).left = 0;                          // told to slow down: start the allowance again
      await sleep(2000 * (attempt + 1));
    }
  }
}
function ask(seeds, path, timeoutMs, height) {
  // A question about an earlier block is a kind of its own: a node refusing one that is too old says nothing about
  // the same question asked for now.
  const kind = path.replace(/^\/chain-api\/productscience\/inference\//, "").split("/").slice(0, 2).join("/").replace(/\?.*$/, "") + (height ? "@earlier" : "");
  const now = Date.now();
  const avoid = (n) => (failed[n + "|" + kind] || 0) > now || (failed[n + "|*"] || 0) > now;
  const fit = seeds.filter((n) => !avoid(n));
  // Most allowance first; the ones to avoid stay as a last resort.
  const order = [...fit.sort((a, b) => allowance(b).left - allowance(a).left), ...seeds.filter(avoid)];
  return new Promise((resolve, reject) => {
    let done = false, pending = 0, next = 0, last = null, timer = null, refusals = 0;
    const start = () => {
      if (done || next >= order.length) return;
      const node = order[next++];
      pending++;
      paced(node, path, timeoutMs, height).then((answer) => {
        pending--;
        if (done) return;
        done = true; clearTimeout(timer);
        resolve(answer);
      }, (e) => {
        pending--; last = e;
        noteTrouble(node, path, e);
        // An HTTP error is about this kind of question; anything else means the node cannot be reached.
        failed[node + "|" + (/^HTTP \d/.test(String(e.message)) ? kind : "*")] = Date.now() + (/^HTTP \d/.test(String(e.message)) ? AVOID_KIND_MS : AVOID_NODE_MS);
        if (done) return;
        // Two nodes refusing the same question is the answer: the question itself
        // is refused (since mid-October 2026 the nodes cap what one may cost).
        if (/^HTTP \d/.test(String(e.message)) && ++refusals >= 2) { done = true; clearTimeout(timer); reject(e); return; }
        if (next < order.length) { clearTimeout(timer); start(); }
        else if (pending === 0) { done = true; reject(last || new Error("no Gonka node answered")); }
      });
      if (next < order.length) timer = setTimeout(start, SLOW_MS);
    };
    if (!order.length) reject(new Error("no Gonka node to ask"));
    else start();
  });
}
/** A read that may fail without sinking everything else on the screen. */
const soft = (p) => p.then((v) => v, () => undefined);
const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
const coins = (list) => num(((list || []).find((c) => /ngonka/i.test(c.denom)) || {}).amount);

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

let blockPace = { sec: 0, at: 0 };
/** Where the network is in its epoch, and how fast blocks come. */
async function epochNow(seeds) {
  const k = K.get();
  const [j, tip] = await Promise.all([ask(seeds, k.api.latestEpoch), ask(seeds, "/chain-rpc/block")]);
  const height = num(tip.result.block.header.height);
  const tNow = Date.parse(tip.result.block.header.time);
  // How fast blocks come changes little: measured over 5,000 blocks, kept for half an hour.
  if (!blockPace.sec || Date.now() - blockPace.at > 30 * 60 * 1000) {
    const back = Math.max(1, height - 5000);
    const old = await ask(seeds, "/chain-rpc/block?height=" + back);
    blockPace = { sec: (tNow - Date.parse(old.result.block.header.time)) / 1000 / (height - back), at: Date.now() };
  }
  const secPerBlock = blockPace.sec;
  const st = j.epoch_stages || {};
  return {
    index: num(st.epoch_index || (j.latest_epoch || {}).index),
    phase: j.phase || "",
    confirmationPocActive: !!j.is_confirmation_poc_active,
    height, secPerBlock,
    pocStart: num(st.poc_start), nextPocStart: num(st.next_poc_start),
    // The list of an epoch's nodes is made when its Proof of Compute has been checked (poc_validation_end), and the
    // network changes over to it a little later (set_new_validators): 280 and 400 blocks after the start in November 2026.
    listMadeAt: num(st.poc_validation_end), listInForceAt: num(st.set_new_validators),
    epochBlocks: num((j.epoch_params || {}).epoch_length),
    // The block where hosts claim the previous epoch's reward, and the next one.
    claimMoney: num(st.claim_money), nextClaimMoney: num((j.next_epoch_stages || {}).claim_money)
  };
}

/** Everyone taking part in the current epoch, and anyone thrown out of it. */
async function members(seeds) {
  const k = K.get();
  const [first, latest] = await Promise.all([ask(seeds, k.api.epochParticipants, 40000), soft(ask(seeds, k.api.latestEpoch))]);
  let cur = first;
  const listOf = (x) => (x && x.active_participants) || x || {};
  // After a Proof of Compute, "current" goes on naming the LAST epoch's list for a while: the new list is made about
  // 25 minutes after the start and the network changes over to it about 10 minutes after that. A node that has just
  // joined is on the new list and not on the old one, so reading "current" then says "not in the epoch" of a node
  // that is in it (seen 29 November 2026, a minute before the change-over). So the newest epoch's list is asked for
  // by its number as soon as it exists; until it does, `counting` says which epoch is being counted and from which
  // block its list can be read.
  const st = (latest && latest.epoch_stages) || {};
  const newest = num(st.epoch_index || ((latest && latest.latest_epoch) || {}).index), heightNow = num(latest && latest.block_height);
  let counting = null;
  if (newest && newest > num(listOf(cur).epoch_id || listOf(cur).epoch_group_id)) {
    const madeAt = num(st.poc_validation_end);
    const next = !madeAt || !heightNow || heightNow > madeAt + 2
      ? await soft(ask(seeds, k.api.epochParticipants.replace("/current/", `/${newest}/`), 40000)) : null;
    if (next && (listOf(next).participants || []).length) cur = next;
    else counting = { epoch: newest, pocStart: num(st.poc_start), listMadeAt: madeAt, listInForceAt: num(st.set_new_validators), height: heightNow };
  }
  const ap = listOf(cur);
  const epoch = num(ap.epoch_id || ap.epoch_group_id);
  const hosts = (ap.participants || []).map((p) => ({
    address: p.index,
    weight: num(p.weight),
    models: p.models || [],
    url: p.inference_url || "",
    nodes: (p.ml_nodes || []).flatMap((g, i) => (g.ml_nodes || []).map((n) => ({ id: n.node_id, pocWeight: num(n.poc_weight), model: (p.models || [])[i] || "" }))),
    votingPower: (p.voting_powers || []).reduce((a, v) => a + num(v.voting_power), 0)
  }));
  const [ex, group] = await Promise.all([
    soft(ask(seeds, `${INF}/inference/excluded_participants/${epoch}`)),
    soft(ask(seeds, `${INF}/inference/current_epoch_group_data`))
  ]);
  const excluded = ((ex && ex.items) || []).map((x) => ({ address: x.address, reason: x.reason || "", height: num(x.exclusion_block_height) }));
  // Each model's weight rate this epoch (Gonka's dynamic coefficient, vote
  // #115): a machine counts what it proved times its model's rate. The
  // network moves the rates every epoch so each model gets its target share
  // of the weight (a third each in October 2026).
  const rates = {};
  for (const c of ((group && group.epoch_group_data && group.epoch_group_data.confirmation_weight_scales) || [])) {
    const e = c.effective_coefficient;
    if (c.model_id && e && e.value !== undefined) rates[c.model_id] = num(e.value) * Math.pow(10, num(e.exponent));
  }
  // Each host's weight as the network has confirmed it so far this epoch (the epoch is paid on it). Only from the
  // same epoch's own record: in the minutes before the change-over that record is still the last epoch's.
  const groupEpoch = num(group && group.epoch_group_data && group.epoch_group_data.epoch_index);
  for (const v of ((group && group.epoch_group_data && (!groupEpoch || groupEpoch === epoch) && group.epoch_group_data.validation_weights) || [])) {
    const h = hosts.find((x) => x.address === v.member_address);
    if (h && v.confirmation_weight !== undefined && num(v.weight) > 0) h.confirmed = num(v.confirmation_weight) / num(v.weight);
  }
  return { epoch, hosts, excluded, rates: !groupEpoch || groupEpoch === epoch ? rates : {}, counting, participants: ap.participants || [] };
}

/**
 * Who chose what for the models they do not run, across the epoch's hosts.
 *
 * Gonka asks every host, for each model it does not run, to delegate it (a
 * host that runs it checks the work for this one, for a share of its reward),
 * or to refuse it; no choice costs more. Read from the chain's own rules:
 * params.delegation_params gives the rates (in November 2026: delegate 5%,
 * refuse 10%, nothing 15%, per model, added up), params.poc_params.models the
 * models that count. A delegation only counts while the chosen host runs that
 * model and is in the epoch; otherwise the chain treats it as no choice
 * (inference-chain/x/inference/module/delegation_weight_calculator.go).
 *
 * One question per host (about thirty), at the paced rate: kept two minutes.
 */
let choicesCache = { at: 0, data: null };
/** The chain's own rules for those choices: what each costs, and which models count from this epoch on. */
async function choiceRules(seeds, epoch) {
  const params = await ask(seeds, `${INF}/inference/params`);
  const p = (params && params.params) || {};
  const dec = (d) => (d && d.value !== undefined ? num(d.value) * Math.pow(10, num(d.exponent)) : null);
  const dp = p.delegation_params || {};
  const rates = { delegate: dec(dp.delegation_share), refuse: dec(dp.refusal_penalty), none: dec(dp.no_participation_penalty) };
  const counted = ((p.poc_params || {}).models || []).map((x) => ({ id: x.model_id, penaltyStart: num(x.penalty_start_epoch) }))
    .filter((x) => x.id && (!x.penaltyStart || x.penaltyStart <= epoch + 1));
  return { p, rates, counted };
}
/**
 * What a host's choice for each model it does not run really costs in this epoch. A say handed to a host that does
 * not run that model in the epoch (it left, or dropped the model) is "lapsed": the chain counts it as no choice.
 */
function choiceCost({ counted, rates, runs, delegations, refusals, hosts }) {
  return counted.filter((m) => !runs.includes(m)).map((model) => {
    const d = delegations.find((x) => x.model === model), refused = refusals.some((x) => x.model === model);
    const holds = !!(d && hosts.some((h) => h.address === d.to && (h.models || []).includes(model)));
    const mode = d ? (holds ? "delegate" : "lapsed") : refused ? "refuse" : "none";
    return { model, mode, to: d ? d.to : null, rate: mode === "delegate" ? rates.delegate : mode === "refuse" ? rates.refuse : rates.none };
  });
}
async function modelChoices(seeds) {
  if (choicesCache.data && Date.now() - choicesCache.at < 2 * 60 * 1000) return choicesCache.data;
  const m = await members(seeds);
  const { p, rates, counted } = await choiceRules(seeds, m.epoch);
  // Hosts on Gonka's own lists (developer access, transfer agents) are never
  // GNOT's default pick: Gonka asks hosts not to all lean on the same few.
  const listed = new Set([...(((p.developer_access_params || {}).allowed_developer_addresses) || []),
    ...(((p.transfer_agent_access_params || {}).allowed_transfer_addresses) || [])]);
  const hosts = [];
  for (const h of m.hosts) {
    const d = await soft(ask(seeds, `${INF}/inference/poc_delegation/${h.address}`));
    const choices = {};
    for (const x of ((d && d.delegations) || [])) choices[x.model_id] = { mode: "delegate", to: x.delegate_to };
    for (const x of ((d && d.refusals) || [])) choices[x.model_id] = { mode: "refuse" };
    hosts.push({ address: h.address, weight: h.weight, models: h.models, choices, read: !!d, listed: listed.has(h.address) });
  }
  const total = hosts.reduce((a, h) => a + h.weight, 0);
  // How long each host has been there and run each model, how many requests it
  // missed, and its GPUs on the model (the data job's files; empty when unknown).
  const [byEpoch, file] = await Promise.all([epochArchive().catch(() => null), networkFile().catch(() => null)]);
  const byModel = {};
  for (const model of counted.map((c) => c.id)) {
    byModel[model] = hosts.filter((h) => h.models.includes(model)).map((h) => {
      const from = hosts.filter((o) => o.address !== h.address && o.choices[model] && o.choices[model].mode === "delegate" && o.choices[model].to === h.address);
      const w = from.reduce((a, o) => a + o.weight, 0);
      return { address: h.address, weight: h.weight, delegatedBy: from.length, delegatedWeight: w, delegatedShare: total ? w / total : 0, listed: h.listed,
        ...hostRecord(h.address, model, byEpoch, archive.ran, file) };
    }).sort((a, b) => b.weight - a.weight);
  }
  const data = { epoch: m.epoch, total, rates, counted, hosts, byModel, at: Date.now() };
  choicesCache = { at: Date.now(), data };
  return data;
}

/** One host's choices for the models it does not run, as the chain holds them now: [{ model, mode, to }]. */
async function choicesOf(seeds, address) {
  const d = await ask(seeds, `${INF}/inference/poc_delegation/${address}`);
  return ((d && d.delegations) || []).map((x) => ({ model: x.model_id, mode: "delegate", to: x.delegate_to }))
    .concat(((d && d.refusals) || []).map((x) => ({ model: x.model_id, mode: "refuse" })));
}

/**
 * Every host's results for the recent epochs, as one file.
 *
 * The same GitHub job that publishes the website's numbers keeps it
 * (scripts/epochs-snapshot.js): it reads each epoch from the chain once, at a
 * pace the node accepts, so the app does not have to ask thirty questions to
 * draw one chart. Kept in memory for ten minutes. null when it cannot be had.
 */
let archive = { at: 0, byEpoch: null, began: {}, ran: {} };
async function epochArchive() {
  const url = K.get().epochsUrl;
  if (!url) return null;
  if (archive.byEpoch && Date.now() - archive.at < 10 * 60 * 1000) return archive.byEpoch;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return archive.byEpoch;
    const file = await res.json();
    archive = { at: Date.now(), byEpoch: unpackEpochs(file), began: epochStarts(file), ran: modelsRun(file) };
  } catch (_) { /* keep whatever was read before */ }
  return archive.byEpoch;
}
/** epoch -> { model: Set of the hosts that ran it }, for the epochs the file has that for (its `m`). */
function modelsRun(file) {
  const hosts = (file && file.hosts) || [], models = (file && file.models) || [], out = {};
  for (const e of (file && file.epochs) || []) {
    if (!e.m) continue;
    out[e.e] = {};
    for (const [mi, list] of e.m) if (models[mi]) out[e.e][models[mi]] = new Set(list.map((i) => hosts[i]).filter(Boolean));
  }
  return out;
}
/**
 * What the delegation list says about a host, from the epochs file and the
 * network file, all as the network recorded it:
 *   epochs       how many of the file's epochs it took part in (plus: it was
 *                there in the file's first one, so it may be longer)
 *   modelEpochs  how many epochs it ran `model` (modelPlus: the same, for the
 *                first epoch the file knows models for); null when not known
 *   missedShare  requests it missed in the last 10 epochs, of all it was sent
 *   gpus         GPUs it reports on working machines that serve `model`
 *   answers      whether its public address answered at the data job's last check
 */
function hostRecord(address, model, byEpoch, ran, file) {
  const eps = Object.keys(byEpoch || {}).map(Number).sort((a, b) => a - b);
  const inIt = eps.filter((e) => byEpoch[e].some((r) => r.address === address));
  const mEps = Object.keys(ran || {}).map(Number).sort((a, b) => a - b);
  const mIn = mEps.filter((e) => ran[e][model] && ran[e][model].has(address));
  let sent = 0, missed = 0;
  for (const e of eps.slice(-10)) for (const r of byEpoch[e]) if (r.address === address) { sent += r.requests + r.missed; missed += r.missed; }
  const h = file && file.hosts && file.hosts[address];
  const reach = file && file.reach && file.reach.hosts && file.reach.hosts[address];
  return {
    epochs: eps.length ? inIt.length : null, epochsPlus: !!(eps.length && inIt[0] === eps[0]),
    modelEpochs: mEps.length ? mIn.length : null, modelPlus: !!(mEps.length && mIn[0] === mEps[0]),
    missedShare: sent > 0 ? missed / sent : null,
    gpus: h && h.models && h.models[model] != null ? h.models[model] : null,
    answers: reach ? !!reach.ok : null      // its public address at the data job's last check
  };
}
/** epoch -> when it began (Unix seconds), for the epochs the file has dated. */
function epochStarts(file) {
  const out = {};
  for (const e of (file && file.epochs) || []) if (e.t) out[e.e] = num(e.t);
  return out;
}
/**
 * When an epoch began, as an ISO time, and whether that is the chain's own
 * record (`est: false`) or worked out from the current epoch and the pace of
 * blocks, for an epoch the file has not dated yet.
 */
function epochWhen(e, now) {
  const t = archive.began[e];
  if (t) return { at: new Date(t * 1000).toISOString(), est: false };
  if (!now || !now.secPerBlock || !now.epochBlocks) return { at: null, est: true };
  const startNow = Date.now() - Math.max(0, now.height - now.pocStart) * now.secPerBlock * 1000;
  return { at: new Date(startNow - (now.index - e) * now.epochBlocks * now.secPerBlock * 1000).toISOString(), est: true };
}
/** The file's compact rows back into the rows the screen works from. */
function unpackEpochs(file) {
  const hosts = (file && file.hosts) || [];
  const out = {};
  for (const e of (file && file.epochs) || []) {
    out[e.e] = (e.r || []).map((r) => ({
      address: hosts[r[0]], rewarded: num(r[1]), earned: num(r[2]), requests: num(r[3]), missed: num(r[4]),
      validated: num(r[5]), invalidated: num(r[6]), claimed: !!r[7], burned: 0
    })).filter((r) => r.address);
  }
  return out;
}

/**
 * The last `count` finished epochs, oldest first: [{ epoch, rows }], with rows
 * null for an epoch the prepared file does not have yet.
 *
 * Only from the prepared file. The chain used to answer "every host's results
 * for this epoch" in one question; from about 13 October 2026 the public nodes
 * cap what a question may cost and refuse that one, and asking each host in
 * turn is thirty questions an epoch — fine for the data job, too many for a
 * screen. The job runs several times a day, so the newest epoch can be missing
 * for a few hours; it shows as "not collected yet".
 */
async function history(seeds, currentEpoch, count) {
  const kept = (await epochArchive()) || {};
  const out = [];
  for (let e = Math.max(1, currentEpoch - count); e <= currentEpoch - 1; e++) out.push({ epoch: e, rows: kept[e] || null });
  return out;
}

/** Everything the chain holds about one address. Each part may be missing. */
async function host(seeds, address) {
  const q = (p) => soft(ask(seeds, p));
  const [record, hardware, delegation, maintenance, credit, collateral, unbonding, balance, allowances, recipients, estimate] = await Promise.all([
    q(`${INF}/inference/participant/${address}`),
    q(`${INF}/inference/hardware_nodes/${address}`),
    q(`${INF}/inference/poc_delegation/${address}`),
    q(`${INF}/inference/maintenance_status/${address}`),
    q(`${INF}/inference/maintenance_credit/${address}`),
    q(`${INF}/collateral/collateral/${address}`),
    q(`${INF}/collateral/unbonding/${address}`),
    q(`/chain-api/cosmos/bank/v1beta1/balances/${address}`),
    q(`/chain-api/cosmos/feegrant/v1beta1/issued/${address}`),
    q(`${INF}/inference/list_claim_recipients/${address}`),
    q(`${INF}/inference/estimate_bitcoin_reward/${address}`)   // refused ("out of gas") since mid-October 2026; shown only if it answers
  ]);
  // Rewards can be paid to another address; that is where the vesting lives.
  const entries = ((recipients && recipients.entries) || []).slice().sort((a, b) => num(a.epoch) - num(b.epoch));
  const recipient = entries.length ? entries[entries.length - 1].recipient : address;
  const [schedule, recipientBalance] = await Promise.all([
    q(`${INF}/streamvesting/vesting_schedule/${recipient}`),
    recipient === address ? Promise.resolve(balance) : q(`/chain-api/cosmos/bank/v1beta1/balances/${recipient}`)
  ]);
  return { address, record, hardware, delegation, maintenance, credit, collateral, unbonding, balance, allowances, recipient, schedule, recipientBalance, estimate };
}

/* ------------------------------------------------------------------ */
/* The numbers the screen shows                                        */
/* ------------------------------------------------------------------ */

const median = (list) => {
  const a = list.filter((x) => isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
/** 1 = best. Ties share the better place. null when the address is not in the list. */
function place(rows, key, address) {
  const mine = rows.find((r) => r.address === address);
  if (!mine) return null;
  return { rank: rows.filter((r) => r[key] > mine[key]).length + 1, of: rows.length };
}
const share = (part, whole) => (whole > 0 ? part / whole : 0);
/** Of the requests a host was given, the part it did not answer. */
const missedShare = (r) => share(r.missed, r.requests + r.missed);
/** Of its answers that were checked, the part judged wrong. */
const invalidShare = (r) => share(r.invalidated, r.validated + r.invalidated);

/** One epoch's results for one host, with where it stood among the others. */
function epochLine(epoch, rows, address) {
  if (!rows) return { epoch, took: false, unknown: true, hosts: 0 };
  const mine = rows.find((r) => r.address === address);
  if (!mine) return { epoch, took: false, hosts: rows.length };
  const total = rows.reduce((a, r) => a + r.rewarded, 0);
  return {
    epoch, took: true, hosts: rows.length,
    reward: mine.rewarded, work: mine.earned, claimed: mine.claimed,
    requests: mine.requests, missed: mine.missed, validated: mine.validated, invalidated: mine.invalidated,
    // Some epochs carry no request counts for any host at all (434, 438 and
    // 440 in October 2026): not recorded, which is not the same as none answered.
    requestsRecorded: rows.some((r) => r.requests + r.missed > 0),
    missedShare: missedShare(mine), invalidShare: invalidShare(mine),
    rewardShare: share(mine.rewarded, total),
    rewardPlace: place(rows, "rewarded", address),
    typicalMissedShare: median(rows.map(missedShare)),
    typicalInvalidShare: median(rows.filter((r) => r.validated + r.invalidated > 0).map(invalidShare)),
    typicalReward: median(rows.map((r) => r.rewarded))
  };
}

/**
 * A participant's join_time as an ISO date. Hosts that joined later give
 * milliseconds; the ones there from the network's start (join_height 0) give
 * seconds (1755848273, 22 August 2025), which read as milliseconds land in
 * January 1970.
 */
const joinedAt = (v) => new Date(v < 1e11 ? v * 1000 : v).toISOString();

function summarise({ address, now, mem, hist, raw }) {
  const me = mem.hosts.find((h) => h.address === address) || null;
  const out = mem.excluded.find((x) => x.address === address) || null;
  const totalWeight = mem.hosts.reduce((a, h) => a + h.weight, 0);
  const rec = (raw.record && raw.record.participant) || null;
  const stats = (rec && rec.current_epoch_stats) || {};
  const dec = (d) => (d && d.value !== undefined ? num(d.value) * Math.pow(10, num(d.exponent)) : null);

  const lines = hist.map((h) => ({ ...epochLine(h.epoch, h.rows, address), ...epochWhen(h.epoch, now) }));
  const took = lines.filter((l) => l.took);
  const last = took.length ? took[took.length - 1] : null;

  const nodes = (((raw.hardware || {}).nodes || {}).hardware_nodes || []).map((n) => ({
    id: n.local_id, status: n.status || "", models: n.models || [], version: n.version || "",
    gpus: (n.hardware || []).map((g) => ({ type: String(g.type || "").split("|")[0].trim(), memory: (String(g.type || "").split("|")[1] || "").trim(), count: num(g.count) })),
    pocWeight: me ? ((me.nodes.find((x) => x.id === n.local_id) || {}).pocWeight || 0) : 0
  })).map((n) => {
    // What counts for the epoch: what it proved times its model's rate.
    const rate = n.models.length && mem.rates ? mem.rates[n.models[0]] : undefined;
    return { ...n, rate: rate != null ? rate : null, counts: rate != null && n.pocWeight ? Math.floor(n.pocWeight * rate) : null };
  });
  const gpuCount = nodes.reduce((a, n) => a + n.gpus.reduce((b, g) => b + g.count, 0), 0);
  const gpuKinds = {};
  for (const n of nodes) for (const g of n.gpus) gpuKinds[g.type] = (gpuKinds[g.type] || 0) + g.count;

  // What is left of the allowance the node's own key may spend on fees.
  const allowance = ((raw.allowances && raw.allowances.allowances) || []).map((a) => ({
    grantee: a.grantee,
    left: coins((a.allowance || {}).spend_limit),
    limited: Array.isArray((a.allowance || {}).spend_limit) && (a.allowance || {}).spend_limit.length > 0,
    expires: (a.allowance || {}).expiration || null
  })).sort((a, b) => b.left - a.left)[0] || null;

  const stream = (((raw.schedule || {}).vesting_schedule || {}).epoch_amounts || []).map((e) => coins(e.coins));
  const sum = (a) => a.reduce((x, y) => x + y, 0);

  return {
    address,
    epoch: {
      index: now.index, phase: now.phase, height: now.height,
      blocksToNextPoc: Math.max(0, now.nextPocStart - now.height),
      secondsToNextPoc: Math.max(0, (now.nextPocStart - now.height) * now.secPerBlock),
      progress: now.nextPocStart > now.pocStart ? Math.min(1, Math.max(0, (now.height - now.pocStart) / (now.nextPocStart - now.pocStart))) : 0,
      hours: now.epochBlocks * now.secPerBlock / 3600,
      hosts: mem.hosts.length,
      // the epoch whose list of nodes everything here is read from (the newest one whose list exists)
      list: mem.epoch
    },
    standing: {
      known: !!rec,
      inEpoch: !!me,
      // A Proof of Compute has been held and its list of nodes is not made yet: nobody can say "in" or "out" of that
      // epoch before then. { epoch, listInSeconds }: when the list can be read, as near as the block pace tells.
      counting: mem.counting ? { epoch: mem.counting.epoch, listInSeconds: mem.counting.listMadeAt ? Math.max(0, (mem.counting.listMadeAt + 2 - now.height) * now.secPerBlock) : null } : null,
      excluded: out ? { reason: out.reason, height: out.height } : null,
      status: rec ? String(rec.status || "") : "",
      weight: me ? me.weight : 0,
      share: me ? share(me.weight, totalWeight) : 0,
      place: me ? place(mem.hosts, "weight", address) : null,
      models: me ? me.models : [],
      epochsCompleted: rec ? num(rec.epochs_completed) : 0,
      joined: rec && num(rec.join_time) ? joinedAt(num(rec.join_time)) : null,
      url: rec ? rec.inference_url || "" : "",
      confirmationRatio: dec(stats.confirmationPoCRatio)
    },
    now: {                                           // this epoch so far, as the node's own record has it
      requests: num(stats.inference_count), missed: num(stats.missed_requests),
      validated: num(stats.validated_inferences), invalidated: num(stats.invalidated_inferences),
      estimate: num((((raw.estimate || {}).settle_amount) || {}).reward_coins)
    },
    last,
    history: lines,
    totals: { epochs: took.length, of: lines.length, unknown: lines.filter((l) => l.unknown).length, reward: sum(took.map((l) => l.reward)), requests: sum(took.map((l) => l.requests)) },
    attention: [],
    hardware: { nodes, gpuCount, gpuKinds, working: nodes.filter((n) => /INFERENCE|POC|POW/i.test(n.status)).length },
    poc: {
      delegations: ((raw.delegation || {}).delegations || []).map((d) => ({ model: d.model_id, to: d.delegate_to })),
      refusals: ((raw.delegation || {}).refusals || []).map((d) => ({ model: d.model_id })),
      intents: ((raw.delegation || {}).intents || []).map((d) => ({ model: d.model_id }))
    },
    maintenance: {
      credit: num((raw.credit || {}).credit_blocks),
      active: !!((raw.maintenance || {}).active_reservation),
      scheduled: (raw.maintenance || {}).scheduled_reservation || null
    },
    money: {
      balance: coins((raw.balance || {}).balances),
      collateral: num(((raw.collateral || {}).amount || {}).amount),
      unbonding: ((raw.unbonding || {}).unbondings || []).map((u) => ({ amount: num((u.amount || {}).amount), epoch: num(u.completion_epoch) })),
      allowance,
      recipient: raw.recipient,
      paidElsewhere: raw.recipient !== address,
      recipientBalance: coins((raw.recipientBalance || {}).balances),
      vesting: { total: sum(stream), epochs: stream.length, next: stream.slice(0, 60), next7: sum(stream.slice(0, 7)), next30: sum(stream.slice(0, 30)) }
    }
  };
}

/**
 * What deserves a look, worst first. Only things the network's own answers
 * show; each is a code and its figures, and the screen writes the sentence.
 * "Clearly more than typical" means over one and a half times the middle host
 * and more than one point above it, so ordinary noise never raises a flag.
 */
const clearlyMore = (mine, typical) => typical !== null && typical !== undefined && mine > typical * 1.5 && mine - typical > 0.01;

/**
 * Where a host's answers missed (or judged wrong) per AI session sit beside the
 * middle host's: "much-more" (twice or more: worth a look), "more" (a quarter
 * more or over), "less" (a fifth less or under) or "same". slack keeps small
 * figures from counting as a difference, and fewer than 5 sessions are never
 * called much more. One rule for a node's card, the hosts list and what is
 * worth a look, so they never disagree.
 */
const WORK_SLACK = { missed: 0.5, invalid: 0.2 };
function beside(mine, typical, slack, sessions) {
  if (mine === null || mine === undefined || typical === null || typical === undefined) return null;
  if (mine - typical > slack && mine >= typical * 2) return sessions >= 5 ? "much-more" : "more";
  if (mine - typical > slack && mine >= typical * 1.25) return "more";
  if (typical - mine > slack && mine <= typical * 0.8) return "less";
  return "same";
}

const POC_SOON = 3 * 3600;
/** A short mark of a list of names, the same whatever their order: a notice is said once for each different list. */
function sigOf(ids) {
  let h = 0;
  for (const ch of ids.slice().sort().join("|")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ids.length + "-" + h.toString(36);
}
/**
 * The newest finished re-measurement of the running epoch, when machines of the host came out low in it or proved
 * nothing (remeasured() in src/services/checkup.js): null when there is none, or every machine measured held.
 *   { epoch, n, height, at, atEst, low: [id], none: [id], of, confirmed, listed: what the node reported about them then, or "" }
 */
function lowAgain(r) {
  if (!r || !r.events || !r.events.length) return null;
  let i = 0;
  r.events.forEach((e, k) => { if (e.height > r.events[i].height) i = k; });
  const e = r.events[i];
  if (!(e.low + e.none > 0)) return null;
  const names = (state) => (r.flagged || []).filter((m) => m.got[i] && m.got[i].state === state).map((m) => m.id);
  // what the node itself reported about those machines while it ran, when it reported the same about every one of them
  // and that was not "proving" (remeasuredFor: cell.said)
  const said = [...new Set((r.flagged || []).map((m) => m.got[i]).filter((c) => c && (c.state === "low" || c.state === "none")).map((c) => c.said || ""))];
  const listed = said.length === 1 && said[0] && !/POC|POW/i.test(said[0]) ? said[0] : "";
  return { epoch: r.epoch, n: e.n, height: e.height, at: e.at, atEst: !!e.atEst, low: names("low"), none: names("none"), of: r.machines, confirmed: r.confirmed === undefined ? null : r.confirmed, listed };
}
/**
 * The newest finished epoch the node took part in, once its pay is known: what it was paid, and, when the Checkup has
 * that epoch, what its weight was worth in it (the Checkup's own row: paid + lost + confirmed lower + fees, in GNK).
 * null while the pay may simply not have landed yet. { epoch, paid (GNK), worth (GNK) | null, lost (GNK) }
 */
function paidLine(v) {
  const l = v.last;
  if (!l) return null;
  const day = ((v.checkup && v.checkup.host && v.checkup.host.days) || []).find((x) => x[0] === l.epoch) || null;
  const paid = (l.reward || 0) / 1e9;
  if (!day) return paid > 0 ? { epoch: l.epoch, paid, worth: null, lost: 0 } : null;
  const worth = day[1] + day[2] + day[3] + day[4];
  if (!(paid > 0) && !(day[2] > 0)) return null;
  return { epoch: l.epoch, paid, worth: worth > 0 ? worth : null, lost: day[2] };
}

function attention(v) {
  const out = [];
  const add = (level, code, data = {}) => out.push({ level, code, ...data });
  const st = v.standing, l = v.last, m = v.money;
  if (!st.known) return out;
  // Somebody else's node (overview says so): the plain notices every followed node gets, and none of the warnings
  // that belong to a node's own Checkup & Optimizer (the time left to the Proof of Compute, what a choice costs,
  // the running epoch seen coming, the re-checks machine by machine).
  const own = v.own !== false;
  if (st.excluded) add("bad", "excluded", { reason: st.excluded.reason });
  // While a Proof of Compute is being counted, a node that is not on the last epoch's list may well be on the next
  // one: "not in the epoch" is said only once that list exists.
  else if (!st.inEpoch && !st.counting) add("bad", "not-in-epoch");
  else if (st.answers === false) add("bad", "no-answer", { url: st.url });
  const down = v.hardware.nodes.filter((n) => !/INFERENCE|POC|POW/i.test(n.status));
  // The next Proof of Compute sets the weight for the whole next epoch. With three hours or less to go, a machine that
  // is not working is said with the time left, and as a notice; the plain line about it is not said as well.
  const toPoc = v.epoch && v.epoch.secondsToNextPoc > 0 ? v.epoch.secondsToNextPoc : null;
  const machines = down.map((n) => ({ id: n.id, status: n.status }));
  if (own && down.length && toPoc !== null && toPoc <= POC_SOON && !v.hardware.stale) add("bad", "poc-soon", { notify: true, sig: sigOf(down.map((n) => n.id)), seconds: toPoc, machines, of: v.hardware.nodes.length });
  else if (down.length) add(st.inEpoch ? "warn" : "bad", "machines-down", { machines, of: v.hardware.nodes.length });
  if (!m.allowance) add("bad", "no-allowance");
  else if (m.allowance.limited && m.allowance.left < 1e9) add("warn", "allowance-low", { left: m.allowance.left });
  if (m.balance < 1e8) add("warn", "wallet-low", { balance: m.balance });
  // A say handed to a host that no longer runs the model, or no choice at all: the highest of the three rates.
  for (const c of (own && v.choices && v.choices.list) || []) {
    if (c.mode === "lapsed") add("warn", "choice-lapsed", { model: c.model, to: c.to, pays: c.rate, instead: v.choices.rates.delegate, epoch: v.epoch.list });
    else if (c.mode === "none") add("warn", "no-choice", { model: c.model, pays: c.rate, instead: v.choices.rates.delegate, epoch: v.epoch.list });
  }
  // While the epoch runs: the two lines that cost the whole epoch, seen coming (src/services/checkup.js).
  const lv = own && st.inEpoch && !st.excluded && v.checkup ? v.checkup.now : null;     // left out already: said above, once
  for (const f of (lv && lv.flags) || []) {
    add(f.level === 2 ? "bad" : "warn", f.code === "missed" ? "missing-now" : "confirm-low", { over: f.level === 2, share: f.share, of: f.of, ratio: f.ratio });
  }
  // The newest re-measurement of this epoch, when machines of the node came out low in it or proved nothing: which
  // ones and when, said once for each re-measurement. It carries the confirmed weight too, unless a line above does.
  const again = own && st.inEpoch && !st.excluded ? lowAgain(v.checkup && v.checkup.remeasured) : null;
  const flagged = ((lv && lv.flags) || []).some((f) => f.code === "confirmation");
  if (again) add("warn", "remeasure-low", { notify: true, sig: String(again.height), ...again, confirmed: flagged ? null : again.confirmed });
  else if (st.inEpoch && st.confirmationRatio !== null && st.confirmationRatio < 1 && !flagged) add("warn", "confirmation", { ratio: st.confirmationRatio });
  if (l) {
    if (l.reward === 0) add("warn", "no-reward", { epoch: l.epoch });
    if (clearlyMore(l.missedShare, l.typicalMissedShare)) add("warn", "missed", { epoch: l.epoch, mine: l.missedShare, typical: l.typicalMissedShare });
    if (l.validated + l.invalidated > 0 && clearlyMore(l.invalidShare, l.typicalInvalidShare)) add("warn", "judged-wrong", { epoch: l.epoch, mine: l.invalidShare, typical: l.typicalInvalidShare });
  }
  // AI work through devshards: twice or more the middle host's missed or wrong
  // answers per session. A note, listed after anything that stops it earning.
  const w = v.work;
  if (w) {
    if (w.missedVs === "much-more") add("note", "ds-missed", { epoch: w.epoch, missed: w.mine.missed, sessions: w.mine.sessions, mine: w.missedPer, typical: w.typical.missedPer });
    if (w.invalidVs === "much-more") add("note", "ds-wrong", { epoch: w.epoch, invalid: w.mine.invalid, sessions: w.mine.sessions, mine: w.invalidPer, typical: w.typical.invalidPer });
  }
  const rank = { bad: 0, warn: 1, note: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/**
 * How a host's AI work went in the newest epoch the data job has its devshard
 * results for (usage.json h: the chain keeps them only until the next epoch
 * ends): AI sessions served, answers missed and judged wrong, and what users
 * paid it, beside the middle host of that epoch, per session so a small host
 * and a big one compare fairly. null when there are none for this address.
 */
function devshardWork(use, address, current) {
  const eps = ((use && use.epochs) || []).filter((u) => u.h && u.h[address]).sort((a, b) => b.e - a.e);
  const u = eps[0];
  if (!u) return null;
  const one = (a) => ({ missed: a[0], invalid: a[1], paid: a[2], sessions: a[5] });
  const all = Object.values(u.h).map(one).filter((x) => x.sessions > 0);
  const per = (x, k) => x[k] / x.sessions;
  const mine = one(u.h[address]);
  const missedPer = mine.sessions ? per(mine, "missed") : null, invalidPer = mine.sessions ? per(mine, "invalid") : null;
  const typical = { sessions: median(all.map((x) => x.sessions)), missedPer: median(all.map((x) => per(x, "missed"))), invalidPer: median(all.map((x) => per(x, "invalid"))), paid: median(all.map((x) => x.paid)) };
  return {
    epoch: u.e, hosts: all.length, mine, missedPer, invalidPer, typical,
    missedVs: beside(missedPer, typical.missedPer, WORK_SLACK.missed, mine.sessions),
    invalidVs: beside(invalidPer, typical.invalidPer, WORK_SLACK.invalid, mine.sessions),
    // The chain adds results as the epoch's AI sessions close, through the next epoch.
    settling: u.e >= current - 1
  };
}

/**
 * Whether a host's public address answers at all. The network learns that a
 * node is gone only when it sends it work and hears nothing back, which for a
 * small node can take hours; its address tells at once. Measured 2026-10-31:
 * all 29 running hosts answered "/" within a third of a second, and a node whose
 * server had been ended an hour before did not answer in 8. Asked twice before
 * saying no: one lost answer is not a node gone. null when there is no public
 * address to ask.
 */
async function answers(url, address) {
  const k = await knock(url, address);
  return k ? k.ok : null;
}

/**
 * What a host's public address answers: { ok, status }, status being the last
 * HTTP status seen (null for none). A node's own front page answers "/" with
 * 200 (Gonka's dashboard). A 5xx is not the node: the website's server reaches
 * the internet through a gateway that answers by itself when a node is not
 * there, and it said every host answered, the ended one too (2026-10-31).
 * null when there is no public address to ask.
 */
async function knock(url, address) {
  const own = await knockHere(url);
  // A 403 says nothing about the node (see settleKnock): ask what the data job saw.
  if (own && own.status === 403 && address) {
    const file = await networkFile();
    return settleKnock(own, file && file.reach, address);
  }
  return own;
}

/**
 * When a knock from here cannot tell, what the data job's knock from GitHub's
 * machines saw (network.json "reach", scripts/network-snapshot.js) decides, if
 * it is less than REACH_MAX_AGE old. A 403 cannot tell: the website's server
 * reaches the internet through a gateway that hands back 403 for most hosts,
 * one that was switched off too (seen 2026-11-09, when 21 of 26 hosts answered
 * it 403 and every live one answered 200 from anywhere else). Without a recent
 * record a 403 still counts as answering, so there is never a false alarm.
 */
const REACH_MAX_AGE = 12 * 3600 * 1000;
function settleKnock(own, reach, address, now = Date.now()) {
  if (!own || own.status !== 403 || !reach || !reach.hosts || !address) return own;
  const age = now - Date.parse(reach.at || "");
  if (!(age >= 0 && age < REACH_MAX_AGE)) return own;
  const seen = reach.hosts[address];
  if (!seen || typeof seen.ok !== "boolean") return own;
  return { ok: seen.ok, status: own.status, seenBy: "data", seenAt: reach.at };
}

/** One knock from this computer: { ok, status }, or null when there is no public address to ask. */
async function knockHere(url) {
  let u;
  try { u = new URL(String(url || "")); } catch (_) { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  // Hosts tell their own address: one on a private network is not asked.
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)/i.test(u.hostname)) return null;
  let status = null;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(u.origin + "/", { signal: AbortSignal.timeout(4000) });
      res.arrayBuffer().catch(() => {});
      status = res.status;
      if (status < 500) return { ok: true, status };
    } catch (_) { /* once more */ }
  }
  return { ok: false, status };
}

/**
 * The whole picture for one address.
 *
 * own: whoever asks runs this node (its wallet is on their computer, or they signed for it: src/services/proof.js).
 * Only then does the picture carry the node's Checkup & Optimizer and the warnings that come with it. For any other
 * node it is what every followed node gets: its weight, its machines, what it was paid, and the plain notices.
 * Nothing is left out by forgetting to say so: without `own`, there is no Checkup.
 */
async function overview(seeds, address, { epochs = 30, start = null, own = false } = {}) {
  const [now, mem, raw, file, use] = await Promise.all([epochNow(seeds), members(seeds), host(seeds, address), networkFile(), usageFile()]);
  const me = mem.hosts.find((h) => h.address === address);
  // Its public address, from the epoch's list or, for a node out of the epoch, from its own record.
  const url = me ? me.url : ((raw.record && raw.record.participant && raw.record.participant.inference_url) || "");
  const [hist, knocked, rules] = await Promise.all([history(seeds, mem.epoch || now.index, epochs), url ? knock(url, address) : null, soft(choiceRules(seeds, mem.epoch || now.index))]);
  const view = summarise({ address, now, mem, hist, raw });
  view.own = own === true;
  // What its choice for each model it does not run costs this epoch (only for a node that is in the epoch).
  view.choices = rules && me ? { rates: rules.rates, list: choiceCost({ counted: rules.counted.map((c) => c.id), rates: rules.rates, runs: me.models || [], delegations: view.poc.delegations, refusals: view.poc.refusals, hosts: mem.hosts }) } : null;
  view.standing.answers = knocked ? knocked.ok : null;
  // When that was found out: null means just now; a time means the data job's check from GitHub
  // (the website's server cannot reach most hosts itself), which can be hours old.
  view.standing.answersCheckedAt = knocked && knocked.seenAt ? knocked.seenAt : null;
  // The network keeps each machine's last report for ever, even after the server is gone. Out of the epoch and with a
  // server that does not answer (or a node the network lists as inactive), those reports say what the machines were
  // doing, not what they do now: nothing is counted as working.
  const st = view.standing;
  if (!st.inEpoch && view.hardware.nodes.length && (st.answers === false || /INACTIVE/i.test(st.status))) {
    view.hardware.stale = st.answers === false ? "quiet" : "inactive";
    view.hardware.lastWorking = view.hardware.working;
    view.hardware.working = 0;
  }
  view.work = devshardWork(use, address, mem.epoch || now.index);
  // Its weight in H100s, and whether it reports far fewer GPUs than that weight
  // takes (scripts/network-snapshot.js): hosts report their own hardware.
  const g = file && file.hosts && file.hosts[address];
  view.hardware.h100 = view.standing.weight > 0 ? view.standing.weight / K.get().h100Weight : null;
  view.hardware.underReported = !!(g && g.underReported);
  if (!view.own) {                                    // somebody else's node: no Checkup & Optimizer, and it is not even read
    view.checkup = null;
    view.attention = attention(view);
    view.paid = paidLine(view);
    return view;
  }
  // This epoch's re-measurements, machine by machine: read live, so they are there without the Checkup's file.
  const remeasured = me ? (await soft(remeasuredFor(seeds, address, mem, now))) || null : null;
  // The epoch is paid on the lowest re-measurement so far. Once one has finished, the warning goes by that figure too:
  // the node's own running record only holds the newest one, which can look fine after an earlier one came out low.
  view.checkup = await checkupFor(address, view, start, remeasured && remeasured.events.length && remeasured.confirmed !== null ? remeasured.confirmed : null, mem.epoch || null);
  view.checkup.remeasured = remeasured;
  // When each epoch of the Checkup began (the next one's start is its end), so an epoch's own breakdown can draw it
  // as a line. beganEst marks a time worked out from the pace of blocks, for an epoch the records have not dated.
  if (view.checkup.window) {
    const began = {}, beganEst = {};
    for (let e = view.checkup.window.from; e <= view.checkup.window.to + 1; e++) {
      const w = epochWhen(e, now);
      if (w.at) { began[e] = w.at; if (w.est) beganEst[e] = true; }
    }
    view.checkup.began = began; view.checkup.beganEst = beganEst;
  }
  view.attention = attention(view);
  view.paid = paidLine(view);
  return view;
}

/**
 * Every host's Checkup, as one file: what each made over the last 30 finished
 * epochs, what it missed and to what, and the moves found today
 * (scripts/checkup-snapshot.js works it out; src/services/checkup.js has the
 * arithmetic). Kept in memory for ten minutes. null when there is none: the
 * address is unset until the file is published, and GNOT_CHECKUP_FILE names a
 * file on this computer for trying the Checkup before then.
 */
let checkupCache = { at: 0, file: null };
/**
 * Where this computer keeps the Checkup it works out (set once by whoever runs
 * this: the app gives a folder in its own data, the folder's program its own).
 * With a folder set, and no file or address given, the Checkup is worked out
 * here from public data (src/services/checkup-build.js): about a minute the
 * first time, then only the new epochs. Nothing about it is sent anywhere.
 */
let checkupDir = null;
const CHECKUP_FRESH = 30 * 60 * 1000;          // worked out again after half an hour
let checkupWork = { running: null, note: "", error: "", startedAt: 0 };
/**
 * Where the Checkup is kept. hurry: nothing else is reading the network meanwhile (the folder's program waits for it),
 * so the machines of past epochs are read at full pace; in the app they are read slowly, behind the open pages.
 */
let checkupHurry = false;
function setCheckupDir(dir, opts) { checkupDir = dir || null; checkupHurry = !!(opts && opts.hurry); }
/** What the working out is doing, for a screen that waits for it. */
function checkupState() {
  return { can: !!((checkupDir && K.get().checkupLocal !== false) || process.env.GNOT_CHECKUP_FILE || K.get().checkupUrl), ready: !!checkupCache.file, asOf: checkupCache.file ? checkupCache.file.asOf : null,
    working: !!checkupWork.running, note: checkupWork.note, error: checkupWork.error, startedAt: checkupWork.startedAt || null };
}
function checkupWorkOut() {
  if (checkupWork.running || !checkupDir) return checkupWork.running;
  checkupWork = { running: null, note: "", error: "", startedAt: Date.now() };
  checkupWork.running = (async () => {
    try {
      fs.mkdirSync(checkupDir, { recursive: true });
      const { out } = await require("./checkup-build").build({ storePath: path.join(checkupDir, "store.json"), note: (text) => { checkupWork.note = text; },
        // handed over once the figures are worked out, while the machines of past epochs are still being read
        early: (first) => { checkupCache = { at: Date.now(), file: first }; }, behind: !checkupHurry });
      checkupCache = { at: Date.now(), file: out };
      try { fs.writeFileSync(path.join(checkupDir, "checkup.json"), JSON.stringify(out)); } catch (_) { /* it is still in memory */ }
    } catch (e) { checkupWork.error = e.message; }
    finally { checkupWork.running = null; checkupWork.note = ""; }
  })();
  return checkupWork.running;
}
/**
 * The kept Checkup was worked out during an earlier epoch than the one running. Its 30 finished epochs still stand;
 * what it says about "this epoch" does not. It is worked out again at once (not more often than every five minutes,
 * so a network that cannot be read is not asked in a loop). Says whether it is behind.
 */
function checkupCatchUp(file, epochNow) {
  if (!file || !epochNow || !file.epoch || file.epoch === epochNow) return false;
  const own = !(process.env.GNOT_CHECKUP_FILE || K.get().checkupUrl) && checkupDir && K.get().checkupLocal !== false;
  if (own && !checkupWork.running && Date.now() - (checkupWork.startedAt || 0) > 5 * 60 * 1000) checkupWorkOut();
  return true;
}
/** Work the Checkup out now and wait for it (the folder's program, when the kept one is an epoch behind). */
async function checkupRework() { const w = checkupWorkOut(); if (w) await w; return checkupCache.file; }

/**
 * The Checkup, from wherever it comes. wait: false hands back what there is at
 * once (null the very first time) and lets the working out go on by itself;
 * a screen then asks checkupState() until it is ready.
 */
async function checkupFile({ wait = true } = {}) {
  const local = process.env.GNOT_CHECKUP_FILE, url = K.get().checkupUrl;
  if (local || url) {
    if (checkupCache.file && Date.now() - checkupCache.at < 10 * 60 * 1000) return checkupCache.file;
    try {
      let file;
      if (local) file = JSON.parse(fs.readFileSync(local, "utf8"));
      else {
        const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return checkupCache.file;
        file = await res.json();
      }
      if (file && file.v === 2 && file.hosts) checkupCache = { at: Date.now(), file };
    } catch (_) { /* keep whatever was read before */ }
    return checkupCache.file;
  }
  if (!checkupDir || K.get().checkupLocal === false) return null;
  if (!checkupCache.file) {                    // the one this computer worked out last time
    try {
      const kept = path.join(checkupDir, "checkup.json");
      const file = JSON.parse(fs.readFileSync(kept, "utf8"));
      if (file && file.v === 2 && file.hosts) checkupCache = { at: fs.statSync(kept).mtimeMs, file };
    } catch (_) { /* none yet */ }
  }
  if (checkupCache.file && Date.now() - checkupCache.at < CHECKUP_FRESH) return checkupCache.file;
  const work = checkupWorkOut();               // an older one shows meanwhile
  if (wait && !checkupCache.file && work) await work;
  return checkupCache.file;
}

/**
 * One node's Checkup, for its page. The past and today's moves come from the
 * file; "this epoch so far" is read live from the node's own record, so it is
 * there even when the file is not.
 */
async function checkupFor(address, view, start, confirmedSoFar = null, epochNow = null) {
  const st = view.standing;
  const readings = [st.confirmationRatio, confirmedSoFar].filter((x) => typeof x === "number" && Number.isFinite(x));
  const now = st.inEpoch || st.excluded
    ? Checkup.live({ requests: view.now.requests, missed: view.now.missed, confirmation: readings.length ? Math.min(...readings) : st.confirmationRatio, leftOut: st.excluded ? st.excluded.reason || "excluded" : "" })
    : null;
  const file = await checkupFile({ wait: false });
  if (!file) { const st = checkupState(); return { now, host: null, todo: [], couldAdd: 0, preparing: st.working ? st : null, problem: !st.working && st.error ? st.error : "" }; }
  const behind = checkupCatchUp(file, epochNow);
  // Its share of the running epoch is read live, from the chain's own list of this epoch's hosts: the one figure every
  // screen shows. The kept file's share is from the moment it was worked out, which can be an epoch ago.
  const kept = file.hosts[address] || null, shareNow = st.inEpoch ? st.share || 0 : 0;
  const host = kept ? { ...kept, share: shareNow, fullDay: shareNow * (file.mintedNow || 0) } : null;
  // what is at stake this epoch: its share of the GNK minted for it
  const atStake = host ? host.fullDay : (st.share || 0) * (file.mintedNow || 0);
  // what is usual for the network (the middle host's small cut in an epoch): the yardstick this node's own cut is set against
  const normalNet = Checkup.usualOf(file.hosts, file.epochs || {});
  return {
    asOf: file.asOf, epoch: epochNow || file.epoch, fileEpoch: file.epoch, behind, working: checkupState().working, window: file.window, now, host,
    gone: host ? null : (file.gone || []).find((g) => g.address === address) || null,
    todo: Checkup.todo(host || { fullDay: atStake }, now),
    couldAdd: host ? Checkup.couldAdd(host) : 0,
    // what its records show cause by cause, the same for the network's middle host, and its place among the hosts
    detail: host ? Checkup.detail(host, file.epochs || {}, (file.net || {}).hit || null, normalNet) : null,
    // how many of those epochs have had their machines read (the rest are still being read)
    machEpochs: file.machEpochs === undefined ? null : file.machEpochs,
    normalNet,
    // when the network measured again in each epoch, for an epoch's own breakdown: { epoch: [time, …] }
    evAt: Object.fromEntries(Object.entries(file.epochs || {}).filter(([, x]) => x && Array.isArray(x.ev)).map(([e, x]) => [e, x.ev])),
    place: host ? Checkup.place(file.hosts, address) : null,
    // how it stands today, for the screen to keep on the day it starts changing things; and, once it has started,
    // every finished epoch since against the same epoch without the changes
    baseline: host ? Checkup.baseline(host, file.window) : null,
    since: host && start && start.base ? Checkup.since(start, host, file.epochs || {}) : null,
    // what changed on the node since the last look in an earlier epoch, for the screen to keep (Checkup.journal)
    journal: host && start && start.base ? Checkup.journal(start, host, file.epoch, file.asOf) : null,
    software: file.software || null,
    // what other hosts changed and what happened next, the changes made on machines like this node's first (others.js)
    others: host ? Others.forHost(file.others || null, address, host) : null
  };
}

/*
 * This epoch's re-measurements (the chain calls each a confirmation Proof of
 * Compute event), machine by machine, for one host: see remeasured() in
 * src/services/checkup.js for what is read and how a machine is judged.
 *
 * A finished re-measurement never changes, so its figures and its block's time
 * are kept in memory; which machines the network kept serving is only told for
 * the newest one, so it is remembered here for as long as GNOT stays open.
 */
const remeasureCache = { raw: new Map(), time: new Map(), kept: new Map(), asked: new Map(), status: new Map() };
/**
 * Which machines the network kept serving in one re-measurement, read as things stood a few blocks after its proving
 * began: ["host|machine id", …]. The nodes only tell the newest one when asked for now, but they answer for earlier
 * blocks for about a day (getJson above), so an older one can still be read. null when the node no longer has it.
 *   event  { trigger_height, generation_start_height }
 */
async function keptAt(seeds, event, askWith = ask) {
  const trigger = String(event.trigger_height);
  const at = num(event.generation_start_height || event.trigger_height) + 5;
  const snap = await soft(askWith(seeds, `${INF}/inference/preserved_nodes_snapshot`, 15000, at));
  const s = snap && snap.snapshot;
  if (!s || String(s.episode_anchor_height) !== trigger) return null;
  const list = [];
  for (const m of s.model_preserved_nodes || []) for (const p of m.participants || []) for (const id of p.node_ids || []) list.push(`${p.participant_id}|${id}`);
  return list;
}
async function remeasuredFor(seeds, address, mem, now) {
  const epoch = mem.epoch || now.index;
  const got = await ask(seeds, `${INF}/inference/confirmation_poc_events/${epoch}`);
  const done = ((got && got.events) || []).filter((e) => e.phase === "CONFIRMATION_POC_COMPLETED");
  const running = ((got && got.events) || []).length - done.length;
  // which machines the network kept serving in the newest re-measurement
  const snap = await soft(ask(seeds, `${INF}/inference/preserved_nodes_snapshot`));
  const s = snap && snap.snapshot;
  if (s && s.episode_anchor_height && !remeasureCache.kept.has(String(s.episode_anchor_height))) {
    const list = [];
    for (const m of s.model_preserved_nodes || []) for (const p of m.participants || []) for (const id of p.node_ids || []) list.push(`${p.participant_id}|${id}`);
    remeasureCache.kept.set(String(s.episode_anchor_height), list);
  }
  const events = [];
  for (const e of done) {
    const h = String(e.trigger_height);
    if (!remeasureCache.raw.has(h)) {
      const d = await ask(seeds, `${INF}/inference/all_mlnode_weight_distributions/${h}`, 40000);
      const raw = {};
      for (const x of (d && d.distributions) || []) for (const w of x.weights || []) raw[`${x.participant_address}|${w.node_id}`] = num(w.weight);
      remeasureCache.raw.set(h, raw);
    }
    if (!remeasureCache.time.has(h)) {
      const b = await soft(ask(seeds, `/chain-api/cosmos/base/tendermint/v1beta1/blocks/${e.generation_start_height || h}`));
      const at = b && b.block && b.block.header && b.block.header.time;
      // the block's own time; failing that, worked out from the pace of the blocks
      remeasureCache.time.set(h, at ? { at: new Date(at).toISOString(), est: false }
        : { at: new Date(Date.now() - Math.max(0, now.height - num(h)) * now.secPerBlock * 1000).toISOString(), est: true });
    }
    // an earlier one whose kept-serving list was not caught while it was the newest: asked for as things stood then, once
    if (!remeasureCache.kept.has(h) && !remeasureCache.asked.has(h)) {
      remeasureCache.asked.set(h, true);
      const list = await keptAt(seeds, e);
      if (list) remeasureCache.kept.set(h, list);
    }
    const when = remeasureCache.time.get(h);
    events.push({ n: num(e.event_sequence), height: num(h), at: when.at, atEst: when.est, raw: remeasureCache.raw.get(h), kept: remeasureCache.kept.get(h) || null });
  }
  for (const m of [remeasureCache.raw, remeasureCache.time, remeasureCache.kept, remeasureCache.asked]) while (m.size > 24) m.delete(m.keys().next().value);
  while (remeasureCache.status.size > 60) remeasureCache.status.delete(remeasureCache.status.keys().next().value);
  const all = [];
  for (const h of mem.hosts) for (const n of h.nodes || []) all.push({ host: h.address, id: n.id, w: n.pocWeight, eff: n.pocWeight * (num(mem.rates[n.model]) || 0) });
  const out = Checkup.remeasured(address, all, events);
  out.events.forEach((e, i) => { e.atEst = events[i].atEst; });
  // What the node itself reported about its machines while a re-measurement was proving, read as things stood then
  // (20 blocks into the proving; the chain answers for earlier blocks for about a day). Asked once, and only for a
  // re-measurement in which one of this host's machines came out low or gave no reading: cell.said = that status.
  for (let i = 0; i < done.length; i++) {
    const e = out.events[i];
    if (!e || !(e.low + e.none > 0)) continue;
    const key = `${done[i].trigger_height}|${address}`;
    if (!remeasureCache.status.has(key)) {
      const then = await soft(ask(seeds, `${INF}/inference/hardware_nodes/${address}`, 15000, num(done[i].generation_start_height || done[i].trigger_height) + 20));
      const list = then && then.nodes && Array.isArray(then.nodes.hardware_nodes) ? then.nodes.hardware_nodes : null;
      remeasureCache.status.set(key, list ? Object.fromEntries(list.map((n) => [n.local_id, String(n.status || "")])) : null);
    }
    const said = remeasureCache.status.get(key);
    if (said) for (const m of out.flagged) { const c = m.got[i]; if (c && (c.state === "low" || c.state === "none") && said[m.id] !== undefined) c.said = said[m.id]; }
  }
  const me = mem.hosts.find((h) => h.address === address);
  // confirmed: its weight as confirmed so far, against its weight at the epoch's start (1 = nothing taken off)
  return { epoch, running, confirmed: me && me.confirmed !== undefined ? me.confirmed : null, ...out };
}

/**
 * Which part of the hosts one belongs to by size, for the list without names. rank counts from 0, the largest first;
 * a part holds whole hosts, rounded up. Size is what a host's weight was worth over the epochs the list covers: the
 * same epochs as the amounts beside it (checkupNetwork below). Until 2026-12-15 it was the share of the one running
 * epoch, and a host that had been among the largest for most of thirty epochs and was small that day stood in a low
 * group beside a large amount.
 * Always four equal parts (his word, 2026-12-09: no lump for the smaller half, and no part of its own for the very
 * largest, which with three well-known hosts in it would come close to pointing at them):
 *   "q1"  the largest quarter, top 25%        "q2"  top 25% to 50%
 *   "q3"  top 50% to 75%                      "q4"  the smallest quarter, top 75% to 100%
 * A part must never point at one host or two: every part holds three hosts or more. So under 12 hosts there are two
 * halves instead, "h1" (top 50%) and "h2". The words a screen shows for each are in renderer/checkup.js (CHK_BANDS)
 * and folder/program/more.js: one way of naming them, with the numbers.
 */
const BAND_LEAST = 3;
function sizeCuts(of) {
  const at = (p) => Math.ceil(of * p), wide = (cuts) => cuts.every(([n], i) => n - (i ? cuts[i - 1][0] : 0) >= BAND_LEAST) && of - cuts[cuts.length - 1][0] >= BAND_LEAST;
  const four = [[at(0.25), "q1"], [at(0.50), "q2"], [at(0.75), "q3"], [of, "q4"]], two = [[at(0.50), "h1"], [of, "h2"]];
  return wide(four.slice(0, 3)) ? four : two;
}
function sizeBand(rank, of) {
  const cuts = sizeCuts(of), hit = cuts.find(([n]) => rank + 1 <= n);
  return (hit || cuts[cuts.length - 1])[1];
}
/**
 * The network's Checkup & Optimizer: what all hosts were paid and missed over its epochs, and every host WITHOUT ITS
 * NAME (decided 2026-12-07: the list should show that even the big ones miss, and point at nobody). A row says which
 * part of the hosts it belongs to by size and what it missed; the rows come with the most missed first. Size and
 * amount are of the same epochs: the size is what the host's weight was worth over them. A row carries
 * no address and no share of the network. Since 2026-12-15 it does carry what the host was paid over the list's epochs
 * ("mined": the same figure a node's own Checkup & Optimizer calls Paid), so that what it missed stands in proportion:
 * 190,000 GNK missed reads differently beside 400,000 mined than beside 4,000,000. `lost` is the part of the missed
 * that was whole epochs with no pay.
 *   mine:  the asker's own nodes (src/services/proof.js). Only their rows carry an address, so a person finds theirs.
 *   named: the rows as they are worked out, host by host. GNOT's own checks ask for it; no screen does.
 * null when there is no file yet.
 */
async function checkupNetwork(seeds, { mine = [], named = false } = {}) {
  const file = await checkupFile({ wait: false });
  if (!file) return checkupState().working ? { preparing: checkupState() } : null;
  // Each host's share of the running epoch is read live, from the same list of this epoch's hosts as the "Every host"
  // table and a node's own page: one figure everywhere. (The kept file's is from the moment it was worked out.)
  const mem = seeds ? await soft(members(seeds)) : null;
  const live = mem && mem.hosts && mem.hosts.length ? mem : null;
  const total = live ? live.hosts.reduce((a, h) => a + h.weight, 0) : 0;
  const behind = live ? checkupCatchUp(file, live.epoch) : false;
  const hosts = Object.entries(file.hosts).map(([address, h]) => {
    const me = live ? live.hosts.find((x) => x.address === address) : null;
    const shareNow = live ? (me ? share(me.weight, total) : null) : h.share;      // null: not in the running epoch
    const host = { ...h, share: shareNow || 0, fullDay: (shareNow || 0) * (file.mintedNow || 0) };
    // what the file says about "this epoch so far" belongs to the epoch it was worked out in
    const now = behind ? null : Checkup.live(h.live);
    const first = Checkup.todo(host, now)[0] || null;
    return { address, share: shareNow, epochs: h.epochs, made: h.made, lost: h.lost, cut: h.confirmCut + h.feesPaid, missed: h.lost + h.confirmCut + h.feesPaid,
      worth: h.worth, zero: (h.zero || []).length,
      couldAdd: Checkup.couldAdd(host), fullDay: host.fullDay, now, first };
  }).sort((a, b) => (b.share || 0) - (a.share || 0) || b.made - a.made);
  const head = { asOf: file.asOf, epoch: live ? live.epoch : file.epoch, fileEpoch: file.epoch, behind, working: checkupState().working, liveShare: !!live, window: file.window, net: file.net };
  if (named) return { ...head, hosts, gone: file.gone || [], versions: file.versions || [] };
  const own = new Set(Array.isArray(mine) ? mine : []);
  // The size group: by what a host's weight was worth over the file's epochs, the same ones its missed amount is of.
  // (The order of `hosts` above, by the share of the running epoch, stays as it is for the checks that ask by name.)
  const worthOf = (h) => (h.worth > 0 ? h.worth : h.made + h.missed);
  const bySize = new Map([...hosts].sort((a, b) => worthOf(b) - worthOf(a) || b.made - a.made).map((h, i) => [h.address, i]));
  const rows = hosts.map((h) => {
    const worth = worthOf(h);
    const row = { band: sizeBand(bySize.get(h.address), hosts.length), epochs: h.epochs, zero: h.zero, mined: h.made, missed: h.missed, lost: h.lost, part: worth > 0 ? h.missed / worth : null,
      lostPart: worth > 0 ? h.lost / worth : 0, cutPart: worth > 0 ? h.cut / worth : 0 };
    if (own.has(h.address)) row.mine = h.address;
    return row;
  }).sort((a, b) => b.missed - a.missed);
  // how many hosts each part holds, so the list can say what "the top 10%" means in hosts
  const bands = {};
  for (const r of rows) bands[r.band] = (bands[r.band] || 0) + 1;
  return { ...head, rows, bands, hostsListed: rows.length };
}

/**
 * Each host's GPUs and the network's totals, as one file kept by the data job
 * (scripts/network-snapshot.js): the GPUs are only told host by host. Kept in
 * memory for ten minutes. null when it cannot be had.
 */
let netFile = { at: 0, data: null };
async function networkFile() {
  const url = K.get().networkUrl;
  if (!url) return null;
  if (netFile.data && Date.now() - netFile.at < 10 * 60 * 1000) return netFile.data;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (res.ok) netFile = { at: Date.now(), data: await res.json() };
  } catch (_) { /* keep whatever was read before */ }
  return netFile.data;
}

/**
 * What the network's working machines run each model on, and how much memory
 * each kind of GPU has, as network.json carries them (scripts/network-snapshot.js).
 * Host Setup's first step shows them. Null when the file has neither yet.
 */
async function hardwareSetups() {
  const f = await networkFile();
  if (!f || (!f.models && !f.vram)) return null;
  return { asOf: f.asOf || null, models: f.models || {}, vram: f.vram || {} };
}

/**
 * The GPUs that took part each epoch, and of what kind, as capacity.json
 * carries them (scripts/capacity-snapshot.js). Kept in memory for ten
 * minutes; null when it cannot be had.
 */
let capFile = { at: 0, data: null };
/** The network's total weight each epoch (scripts/usage-snapshot.js), kept ten minutes. */
let useFile = { at: 0, data: null };
async function usageFile() {
  const url = K.get().usageUrl;
  if (!url) return null;
  if (useFile.data && Date.now() - useFile.at < 10 * 60 * 1000) return useFile.data;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (res.ok) useFile = { at: Date.now(), data: await res.json() };
  } catch (_) { /* keep whatever was read before */ }
  return useFile.data;
}

/**
 * What hosts paid in network fees over about the last epoch (fees.json, from
 * scripts/fees-snapshot.js), summed up for Host Setup's fee card: the hosts
 * with under 1% of the network's weight — one 8-GPU server or less — and the
 * biggest payment of all, in ngonka. Kept ten minutes; null when unknown.
 */
let feeFile = { at: 0, data: null };
async function typicalFees() {
  const url = K.get().feesUrl;
  if (!url) return null;
  if (!feeFile.data || Date.now() - feeFile.at > 10 * 60 * 1000) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (res.ok) feeFile = { at: Date.now(), data: await res.json() };
    } catch (_) { /* keep whatever was read before */ }
  }
  const f = feeFile.data;
  const paid = ((f && f.hosts) || []).filter((h) => h.fees != null);
  if (!paid.length) return null;
  const small = paid.filter((h) => h.share < 0.01).map((h) => h.fees).sort((a, b) => a - b);
  return {
    asOf: f.asOf, hours: f.hours, hosts: paid.length,
    small: small.length ? { hosts: small.length, low: small[0], high: small[small.length - 1], typical: median(small) } : null,
    most: Math.max(...paid.map((h) => h.fees))
  };
}

async function capacityFile() {
  const url = K.get().capacityUrl;
  if (!url) return null;
  if (capFile.data && Date.now() - capFile.at < 10 * 60 * 1000) return capFile.data;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (res.ok) capFile = { at: Date.now(), data: await res.json() };
  } catch (_) { /* keep whatever was read before */ }
  return capFile.data;
}

/**
 * What an epoch minted for its hosts, what they were paid, and why the rest
 * was not, as the chain's reward code works (x/inference/keeper
 * bitcoin_rewards.go): the schedule mints initial × e^(decay × epochs since
 * genesis); each host's share is its weight over ALL the epoch's weight; a
 * host that fails the missed-requests test, or was left out, gets nothing;
 * weight not confirmed during the epoch, and anything over the 30% cap on one
 * host, is cut. What is cut is not shared among the others: it goes to the
 * governance account. `nothing` is the full share of the hosts paid nothing;
 * `rest` is everything else that was not paid. Null when it cannot be worked out.
 */
let rewardParams = { at: 0, p: null };
async function epochPayout(seeds, e, rows) {
  if (!rewardParams.p || Date.now() - rewardParams.at > 60 * 60 * 1000) {
    const j = await ask(seeds, K.get().api.inferenceParams);
    rewardParams = { at: Date.now(), p: j && j.params && j.params.bitcoin_reward_params };
  }
  const bp = rewardParams.p;
  const g = await ask(seeds, `${INF}/inference/epoch_group_data/${e}`);
  const vws = (g && g.epoch_group_data && g.epoch_group_data.validation_weights) || [];
  if (!bp || !bp.use_bitcoin_rewards || !vws.length || !rows.length) return null;
  const decay = num(bp.decay_rate && bp.decay_rate.value) * Math.pow(10, num(bp.decay_rate && bp.decay_rate.exponent));
  const minted = num(bp.initial_epoch_reward) * Math.exp(decay * (e - num(bp.genesis_epoch)));
  const total = vws.reduce((a, v) => a + Math.max(0, num(v.weight)), 0);
  const paid = rows.reduce((a, r) => a + r.rewarded, 0);
  if (!(minted > 0) || !(total > 0) || paid > minted * 1.01) return null;
  let nothing = 0, nothingHosts = 0, partHosts = 0;
  for (const v of vws) {
    const full = Math.max(0, num(v.weight)) / total * minted;
    const got = (rows.find((r) => r.address === v.member_address) || { rewarded: 0 }).rewarded;
    if (full > 0 && got === 0) { nothing += full; nothingHosts++; }
    else if (got < full * 0.98) partHosts++;
  }
  const notPaid = Math.max(0, minted - paid);
  nothing = Math.min(nothing, notPaid);
  return { minted, paid, notPaid, nothing, nothingHosts, rest: notPaid - nothing, partHosts };
}

/**
 * The network page: where the epoch is, who is in it, what they run, what was
 * paid out, what exists, and how all of it moved over the recent epochs.
 */
async function networkOverview(seeds, { epochs = 180 } = {}) {
  // An H100 equivalent is weight over one fixed yardstick: measured, never from what hosts report.
  const yardstick = K.get().h100Weight;
  const [now, mem, file, kept, cap, use] = await Promise.all([epochNow(seeds), members(seeds), networkFile(), epochArchive(), capacityFile(), usageFile()]);
  const byEpoch = kept || {};
  const totalWeight = mem.hosts.reduce((a, h) => a + h.weight, 0);
  const finished = Object.keys(byEpoch).map(Number).filter((e) => e < mem.epoch).sort((a, b) => a - b);
  const lastEpoch = finished.length ? finished[finished.length - 1] : null;
  const lastRows = lastEpoch ? byEpoch[lastEpoch] : [];
  const sum = (a) => a.reduce((x, y) => x + y, 0);

  // The past, one entry an epoch: how many hosts took part and what was paid.
  const past = finished.slice(-epochs).map((e) => ({ epoch: e, ...epochWhen(e, now), hosts: byEpoch[e].length, rewards: sum(byEpoch[e].map((r) => r.rewarded)) }));

  // Everyone in the current epoch, with what they run and how they did last epoch.
  const files = (file && file.hosts) || {};
  // An epoch with no request counts for anyone: "missed" is unknown, not 0%.
  const lastRecorded = lastRows.some((r) => r.requests + r.missed > 0);
  // AI work through devshards in the newest epoch the data job has results for:
  // each host's missed and wrong answers in its AI sessions, and the middle host's rate.
  const wu = ((use && use.epochs) || []).filter((u) => u.h).sort((a, b) => b.e - a.e)[0] || null;
  const wRows = wu ? Object.values(wu.h).filter((a) => a[5] > 0) : [];
  const typicalMissedPer = wRows.length ? median(wRows.map((a) => a[0] / a[5])) : null;
  const hosts = mem.hosts.map((h) => {
    const g = files[h.address] || null;
    const last = lastRows.find((r) => r.address === h.address) || null;
    const ds = wu && wu.h[h.address];
    return {
      work: ds ? { epoch: wu.e, missed: ds[0], invalid: ds[1], sessions: ds[5], missedPer: ds[5] ? ds[0] / ds[5] : null, typicalMissedPer,
        missedVs: ds[5] ? beside(ds[0] / ds[5], typicalMissedPer, WORK_SLACK.missed, ds[5]) : null } : null,
      address: h.address,
      url: h.url,
      weight: h.weight,
      share: share(h.weight, totalWeight),
      models: h.models,
      gpus: g ? g.gpus : null,
      gpusWorking: g ? g.working : null,
      kinds: g ? g.kinds : null,
      // It reports far fewer GPUs than its weight takes, and its weight in H100s (scripts/network-snapshot.js).
      underReported: !!(g && g.underReported),
      h100: h.weight > 0 ? h.weight / yardstick : null,
      lastReward: last ? last.rewarded : null,
      missedShare: last && lastRecorded ? missedShare(last) : null,
      invalidShare: last && last.validated + last.invalidated > 0 ? invalidShare(last) : null
    };
  }).sort((a, b) => b.weight - a.weight);
  const out = new Set(mem.excluded.map((x) => x.address));

  // Which models the hosts serve, by how many hosts.
  const models = {};
  for (const h of mem.hosts) for (const m of h.models) models[m] = (models[m] || 0) + 1;

  const totals = (file && file.totals) || null;
  const lastRewards = lastRows.length ? sum(lastRows.map((r) => r.rewarded)) : null;
  // The GPUs that took part, epoch by epoch (oldest first), and of what kind:
  // measured by GNOT's data job while the epoch was on, or else Gonkascan's record.
  const capacity = ((cap && cap.epochs) || []).filter((c) => c.e > now.index - epochs && (c.g != null || c.gs != null)).map((c) => ({
    epoch: c.e, ...epochWhen(c.e, now), gpus: c.g != null ? c.g : c.gs, kinds: c.k || {}, measured: c.g != null
  }));
  // ONE count of the network's GPUs, wherever one is shown: the newest point of
  // that record, so a tile, a headline and the end of the chart can never
  // differ. It is the GPUs hosts report on the machines that took part in that
  // epoch, and it carries its own epoch, so an earlier epoch's count is never
  // passed off as this one's. Every GPU a host lists, on machines working or
  // not, stays with that host (hosts[].gpus) and is not added up anywhere.
  const took = capacity.length ? capacity[capacity.length - 1] : null;
  // The last epoch ended when this one began.
  const tokens = tokensLine(use, now.index, Date.parse(epochWhen(now.index, now).at || "") || 0);
  return {
    epoch: {
      index: now.index, phase: now.phase,
      secondsToNextPoc: Math.max(0, (now.nextPocStart - now.height) * now.secPerBlock),
      progress: now.nextPocStart > now.pocStart ? Math.min(1, Math.max(0, (now.height - now.pocStart) / (now.nextPocStart - now.pocStart))) : 0,
      hours: now.epochBlocks * now.secPerBlock / 3600
    },
    hosts: hosts.map((h) => ({ ...h, excluded: out.has(h.address) })),
    excluded: mem.excluded,
    totalWeight,
    // The network's compute, said in H100 GPUs: all the weight over the yardstick.
    h100: totalWeight > 0 ? { weight: totalWeight, per: yardstick, equivalent: Math.round(totalWeight / yardstick) } : null,
    // The GPUs hosts report — not checked by the network — and what is real: the
    // network's weight in H100s, and the hosts whose weight their GPUs cannot make.
    gpus: took ? { total: took.gpus, epoch: took.epoch, kinds: took.kinds, measured: took.measured,
      h100: (totals && totals.h100) || null, underReported: (totals && totals.underReported) || null } : null,
    models: Object.entries(models).map(([model, n]) => ({ model, hosts: n })).sort((a, b) => b.hosts - a.hosts),
    last: lastEpoch ? { epoch: lastEpoch, rewards: lastRewards, hosts: lastRows.length, payout: await soft(epochPayout(seeds, lastEpoch, lastRows)) } : null,
    supply: file ? file.supply : null,
    communityPool: file ? file.communityPool : null,
    past,
    capacity,
    // The network's total weight, epoch by epoch (oldest first). What users paid
    // for AI is in the file too but not passed on: an answer still running when
    // an epoch's books close is charged its whole reservation, so it says little.
    usage: ((use && use.epochs) || []).filter((u) => u.e > now.index - epochs).map((u) => ({
      epoch: u.e, ...epochWhen(u.e, now),
      weight: u.w > 0 ? u.w : null
    })),
    // Tokens, epoch by epoch, from the first epoch they were counted in (oldest
    // first; null = an epoch nobody read while the network still kept it).
    tokens: tokens.line.map((x) => ({ ...x, ...epochWhen(x.epoch, now) })),
    // The epoch that has ended and whose tokens are not in the line yet (null = none is waiting).
    tokensCounting: tokens.counting
  };
}

/**
 * The tokens the network processed in each finished epoch: the past as it was
 * read once (tokens-past.js), then GNOT's own record, each epoch's "paid"
 * divided by the price of one token. usage.json carries the line (`tok`).
 *
 * An epoch's results are not all there when it ends: the chain books them over
 * the hours after (epoch 493 read a quarter of its tokens minutes after its end
 * and all of them five hours later). The record's `paid` is read again on
 * every run, and `tok` once kept a first reading for good: epoch 494 stood at
 * 12.6 billion for a day when it was 93.2 billion (2026-12-20). So:
 *  - the epochs of GNOT's own record follow `paid` wherever the record has it;
 *  - the last epoch is left out until its figure is the epoch's own: once it
 *    has stood for an hour where the record says since when (`paidAt`), else
 *    once the record was read six hours after the epoch ended (`endedAt`, ms).
 * Returns { line, counting }: counting is the ended epoch still left out, or null.
 */
const TOKENS_STOOD_MS = 60 * 60 * 1000, TOKENS_LATE_MS = 6 * 60 * 60 * 1000;
function tokensLine(use, current, endedAt) {
  const { from, unit } = TOKENS_PAST;
  const own = from + TOKENS_PAST.v.length;
  const kept = use && use.tok && Array.isArray(use.tok.v) && use.tok.from === from && use.tok.v.length >= TOKENS_PAST.v.length ? use.tok.v : TOKENS_PAST.v;
  const v = kept.slice();
  const price = K.get().devshardTokenPrice;
  const row = {};
  for (const u of (use && use.epochs) || []) row[u.e] = u;
  const tokOf = (e) => {
    const u = row[e];
    const tp = (u && u.tp) || (row[e + 1] || {}).tp || (row[current] || {}).tp || price;
    return u && u.paid != null && tp > 0 ? Math.round(u.paid / tp / unit) : undefined;
  };
  for (let e = own; e < from + v.length; e++) { const x = tokOf(e); if (x !== undefined) v[e - from] = x; }
  for (let e = from + v.length; e < current; e++) {
    const x = tokOf(e);
    if (x !== undefined) v.push(x);
    else if (e < current - 2) v.push(null);        // the network no longer keeps it
    else break;                                    // not read yet
  }
  // The last epoch, while its figure may still be growing.
  const last = current - 1;
  let counting = null;
  if (last >= own) {
    const asOf = Date.parse((use && use.asOf) || "") || 0;
    const u = row[last];
    const settled = u && u.paidAt ? asOf - Date.parse(u.paidAt) >= TOKENS_STOOD_MS : endedAt > 0 && asOf - endedAt >= TOKENS_LATE_MS;
    if (!settled) counting = last;
    if (!settled && from + v.length - 1 === last) v.pop();
    else if (from + v.length - 1 < last) counting = last;
  }
  return { line: v.map((x, i) => ({ epoch: from + i, tokens: x == null ? null : x * unit })).filter((x) => x.epoch < current), counting };
}

/** Who is on the network right now — to pick a node from, and to compare with. */
async function network(seeds) {
  const mem = await members(seeds);
  const total = mem.hosts.reduce((a, h) => a + h.weight, 0);
  return {
    epoch: mem.epoch,
    hosts: mem.hosts.map((h) => ({ address: h.address, weight: h.weight, share: share(h.weight, total), models: h.models, nodes: h.nodes.length }))
      .sort((a, b) => b.weight - a.weight),
    excluded: mem.excluded
  };
}

/* ------------------------------------------------------------------ */
/* Proposals                                                           */
/* ------------------------------------------------------------------ */

/** What a proposal would do, from the kinds of message it carries. */
const WHAT_IT_DOES = {
  MsgSoftwareUpgrade: "upgrade",
  MsgUpdateParams: "settings",
  MsgCommunityPoolSpend: "spend",
  MsgExecuteContract: "contract",
  MsgInstantiateContract2: "contract",
  MsgMigrateContract: "contract",
  MsgBatchTransferWithVesting: "payout",
  MsgTransferWithVesting: "payout",
  MsgRegisterModel: "model-add",
  MsgDeleteGovernanceModel: "model-remove"
};
/** Every ngonka amount anywhere inside a proposal's messages, added up. */
function askedIn(messages) {
  let total = 0;
  (function walk(o) {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") {
      if (/ngonka/i.test(String(o.denom || "")) && o.amount) total += num(o.amount);
      Object.values(o).forEach(walk);
    }
  })(messages);
  return total;
}
/**
 * What a proposal pays, and from where, read from its messages the same way
 * scripts/governance-snapshot.js does: from the community pool, into the
 * community sale, from the governance account (in coins that unlock over
 * time), or in USDT from the community sale. `ctx` names the governance
 * account, the sale contracts and the USDT token (from governance.json).
 */
function payoutsIn(messages, ctx = {}) {
  const coinsOf = (list) => (list || []).reduce((a, c) => (/^ngonka$/i.test(c.denom) ? a + num(c.amount) : a), 0);
  const usdtOf = (list) => (ctx.usdtDenom ? (list || []).reduce((a, c) => (c.denom === ctx.usdtDenom ? a + num(c.amount) : a), 0) : 0);
  const sale = new Set(ctx.sale || []);
  const out = { pool: 0, toSale: 0, gov: 0, usdt: 0, poolUsdt: 0, recipients: 0 };
  const to = new Set();
  for (const m of messages || []) {
    const type = String(m["@type"] || "").split(".").pop();
    if (type === "MsgCommunityPoolSpend") {
      // GNK sent from the pool to the governance account only moves it there;
      // the governance account's own payout of it is counted below, once.
      if (ctx.gov && m.recipient === ctx.gov) continue;
      const a = coinsOf(m.amount), u = usdtOf(m.amount);
      if (sale.has(m.recipient)) out.toSale += a;
      else { out.pool += a; out.poolUsdt += u; if (a || u) to.add(m.recipient); }
    } else if (type === "MsgBatchTransferWithVesting" && (!ctx.gov || m.sender === ctx.gov)) {
      for (const o of m.outputs || []) { out.gov += coinsOf(o.amount); to.add(o.recipient); }
    } else if (type === "MsgTransferWithVesting" && (!ctx.gov || m.sender === ctx.gov || m.from_address === ctx.gov)) {
      out.gov += coinsOf(m.amount); to.add(m.recipient || m.to_address);
    } else if (type === "MsgMultiSend" && (!ctx.gov || (m.inputs || []).some((i) => i.address === ctx.gov))) {
      for (const o of m.outputs || []) { out.gov += coinsOf(o.coins); to.add(o.address); }
    } else if (type === "MsgExecuteContract" && m.msg && m.msg.withdraw_ibc && (!ctx.usdtDenom || m.msg.withdraw_ibc.denom === ctx.usdtDenom)) {
      out.usdt += num(m.msg.withdraw_ibc.amount); to.add(m.msg.withdraw_ibc.recipient);
    }
  }
  to.delete(undefined);
  out.recipients = to.size;
  return out;
}

/** governance.json from the data branch: the shared money and every payout. */
let govFile = { at: 0, data: null };
async function governanceFile() {
  const url = K.get().governanceUrl;
  if (!url) return null;
  if (govFile.data && Date.now() - govFile.at < 10 * 60 * 1000) return govFile.data;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (res.ok) govFile = { at: Date.now(), data: await res.json() };
  } catch (_) { /* keep whatever was read before */ }
  return govFile.data;
}

function tidyProposal(p, { totalWeight, quorum, threshold, liveTally, voters, ctx }) {
  const t = liveTally || p.final_tally_result || {};
  const yes = num(t.yes_count), no = num(t.no_count), veto = num(t.no_with_veto_count), abstain = num(t.abstain_count);
  const voted = yes + no + veto + abstain;
  const kinds = [...new Set((p.messages || []).map((m) => String(m["@type"] || "").split(".").pop()))];
  const upgrade = (p.messages || []).find((m) => /MsgSoftwareUpgrade$/.test(String(m["@type"])));
  return {
    id: num(p.id),
    title: p.title || "",
    summary: p.summary || "",
    status: String(p.status || "").replace("PROPOSAL_STATUS_", ""),      // VOTING_PERIOD, PASSED, REJECTED, FAILED, DEPOSIT_PERIOD
    submitted: p.submit_time || null, starts: p.voting_start_time || null, ends: p.voting_end_time || null,
    proposer: p.proposer || "",
    does: [...new Set(kinds.map((k) => WHAT_IT_DOES[k] || "other"))],
    kinds,
    asked: askedIn(p.messages),
    pays: payoutsIn(p.messages, ctx),
    upgradeTo: upgrade && upgrade.plan ? { name: upgrade.plan.name, height: num(upgrade.plan.height) } : null,
    tally: { yes, no, veto, abstain, voted },
    // How many wallets voted, weight or not (live votes only; null when unknown).
    voters: Number.isFinite(voters) ? voters : null,
    // Of those who voted yes or no; abstaining counts toward turnout only.
    yesShare: share(yes, yes + no + veto),
    turnout: totalWeight > 0 ? share(voted, totalWeight) : null,
    quorum, threshold
  };
}

/** The newest proposals, live ones first, with how the vote stands. */
/**
 * Every proposal there has ever been, newest first. All of them (about 800 KB
 * for the first 115) are read at most every half hour; in between only the
 * newest few are read again, which is where votes and outcomes still change.
 */
let propCache = { at: 0, list: null };
async function everyProposal(seeds) {
  const page = (key, limit) => ask(seeds, `/chain-api/cosmos/gov/v1/proposals?pagination.reverse=true&pagination.limit=${limit}` +
    (key ? "&pagination.key=" + encodeURIComponent(key) : ""), 60000);
  if (!propCache.list || Date.now() - propCache.at > 30 * 60 * 1000) {
    const all = [];
    let key = null;
    for (let i = 0; i < 20; i++) {
      const r = await page(key, 200);
      all.push(...((r && r.proposals) || []));
      key = r && r.pagination && r.pagination.next_key;
      if (!key) break;
    }
    propCache = { at: Date.now(), list: all };
    return all;
  }
  const fresh = ((await page(null, 12)) || {}).proposals || [];
  const byId = new Map(propCache.list.map((p) => [String(p.id), p]));
  for (const p of fresh) byId.set(String(p.id), p);
  propCache.list = [...byId.values()].sort((a, b) => num(b.id) - num(a.id));
  return propCache.list;
}

/**
 * All the voting power there is: what the chain measures a vote's turnout
 * against, the bonded validators' power. Hosts' epoch weights add up to less
 * (Nov 9, 2026: 2,048,550 against 2,233,602), so a turnout measured against
 * them read too high: 10% where the chain counted 9.4%. Gonka's staking pool
 * reports 0, so the validator set is added up instead. 0 when unknown.
 */
async function votingPowerTotal(seeds) {
  let total = 0, seen = 0;
  for (let i = 0; i < 10; i++) {
    const r = await ask(seeds, `/chain-api/cosmos/base/tendermint/v1beta1/validatorsets/latest?pagination.limit=200&pagination.offset=${seen}`);
    const vals = (r && r.validators) || [];
    total += vals.reduce((a, v) => a + num(v.voting_power), 0);
    seen += vals.length;
    if (!vals.length || seen >= num(r && r.pagination && r.pagination.total)) break;
  }
  return total;
}

/** How many wallets have voted on a proposal, whatever their weight. */
async function votersOf(seeds, id) {
  let n = 0, key = "";
  for (let i = 0; i < 10; i++) {
    const r = await ask(seeds, `/chain-api/cosmos/gov/v1/proposals/${id}/votes?pagination.limit=200` + (key ? "&pagination.key=" + encodeURIComponent(key) : ""));
    n += ((r && r.votes) || []).length;
    key = r && r.pagination && r.pagination.next_key;
    if (!key) break;
  }
  return n;
}

async function proposals(seeds) {
  const [list, params, mem, money, power] = await Promise.all([
    everyProposal(seeds),
    soft(ask(seeds, "/chain-api/cosmos/gov/v1/params/tallying")),
    soft(members(seeds)),
    governanceFile(),
    soft(votingPowerTotal(seeds))
  ]);
  const ctx = money ? { gov: money.govAccount && money.govAccount.address, sale: (money.sale || []).map((s) => s.address), usdtDenom: money.usdt && money.usdt.denom } : {};
  const hostsWeight = mem ? mem.hosts.reduce((a, h) => a + h.weight, 0) : 0;
  // Turnout is measured as the chain measures it; the hosts' weights only stand in when that cannot be read.
  const totalWeight = power > 0 ? power : hostsWeight;
  const tp = (params && params.params) || {};
  const rules = { quorum: num(tp.quorum), threshold: num(tp.threshold), veto: num(tp.veto_threshold) };
  const raw = list || [];
  const out = [];
  for (const p of raw) {
    const live = /VOTING_PERIOD/.test(String(p.status));
    const [tally, voters] = live ? await Promise.all([soft(ask(seeds, `/chain-api/cosmos/gov/v1/proposals/${p.id}/tally`)), soft(votersOf(seeds, p.id))]) : [null, undefined];
    out.push(tidyProposal(p, { totalWeight, quorum: rules.quorum, threshold: rules.threshold, liveTally: tally && tally.tally, voters, ctx }));
  }
  out.sort((a, b) => (Number(b.status === "VOTING_PERIOD") - Number(a.status === "VOTING_PERIOD")) || (b.id - a.id));
  return { rules, totalWeight, weightFrom: power > 0 ? "chain" : "hosts", hosts: mem ? mem.hosts.length : 0, proposals: out, money: money || null };
}

/** How one address voted on a proposal that is still open (the chain forgets votes afterwards). */
async function voteOf(seeds, id, address) {
  const j = await soft(ask(seeds, `/chain-api/cosmos/gov/v1/proposals/${id}/votes/${address}`));
  const opt = j && j.vote && ((j.vote.options || [])[0] || {}).option;
  return opt ? String(opt).replace("VOTE_OPTION_", "") : null;        // YES, NO, ABSTAIN, NO_WITH_VETO
}

const looksLikeAddress = (s) => /^gonka1[02-9ac-hj-np-z]{38}$/.test(String(s || "").trim());

/* The nodes a person has chosen to watch: an address and the name they gave
   it, kept in a small file on this computer and nowhere else. A node of
   their own also keeps the name of its wallet in this computer's keyring and
   how to reach its server. Never a password or a passphrase: those are asked
   for each time. */
const MAX_NODES = 50;
const tidyText = (s, max) => String(s || "").replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, max);
function tidyServer(s) {
  if (!s || typeof s !== "object") return null;
  if (s.mode === "local") return { mode: "local" };
  const host = tidyText(s.host, 253);
  const username = tidyText(s.username, 64);
  if (!host || !username || /\s/.test(host)) return null;
  const port = Math.round(Number(s.port) || 22);
  const auth = s.auth === "password" ? "password" : "key";
  const out = { mode: "ssh", host, port: port >= 1 && port <= 65535 ? port : 22, username, auth };
  if (auth === "key" && s.privateKeyPath) out.privateKeyPath = tidyText(s.privateKeyPath, 1024);
  return out;
}
function tidyNode(n) {
  const out = { address: String(n.address).trim(), name: tidyText(n.name, 40) };
  const wallet = tidyText(n.wallet, 64);
  if (wallet) out.wallet = wallet;
  const server = tidyServer(n.server);
  if (server) out.server = server;
  // "Alert me": a followed node GNOT watches like one of your own (renderer/watch.js).
  if (n.alert === true) out.alert = true;
  // The line its operator signed to show the node is theirs (src/services/proof.js). Only its shape is looked at
  // here; whether it stands is checked by whoever opens the node's Checkup & Optimizer with it.
  const proof = tidyProof(n.proof, out.address);
  if (proof) out.proof = proof;
  return out;
}
function tidyProof(p, address) {
  if (!p || typeof p !== "object" || p.address !== address) return null;
  const s = (x, max) => (typeof x === "string" && x.length <= max ? x : "");
  const out = { address, code: s(p.code, 9), signature: s(p.signature, 88), by: p.by === "server" ? "server" : "account", signer: s(p.signer, 64), key: s(p.key, 44), at: s(p.at, 30) };
  return out.code && out.signature && out.signer && out.key ? out : null;
}
function loadNodes(dir) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(dir, "nodes.json"), "utf8"));
    return Array.isArray(list) ? list.filter((n) => n && looksLikeAddress(n.address)).slice(0, MAX_NODES).map(tidyNode) : [];
  } catch (_) { return []; }
}
function saveNodes(dir, nodes) {
  const seen = new Set();
  const clean = [];
  for (const n of Array.isArray(nodes) ? nodes : []) {
    const address = String((n && n.address) || "").trim();
    if (!looksLikeAddress(address) || seen.has(address)) continue;
    seen.add(address);
    clean.push(tidyNode({ ...n, address }));
    if (clean.length >= MAX_NODES) break;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "nodes.json"), JSON.stringify(clean, null, 1));
  return clean;
}

/**
 * The votes cast from this computer, newest first: votes.json beside
 * nodes.json. The chain only keeps a vote while its proposal is open, so
 * without this a host could not see afterwards how they voted. One entry per
 * proposal and address (a changed vote replaces the earlier one); no secret
 * is in it, only what the chain itself showed while the vote was open.
 */
const VOTE_OPTIONS = ["YES", "NO", "NO_WITH_VETO", "ABSTAIN"];
const MAX_VOTES = 2000;
function loadVotes(dir) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(dir, "votes.json"), "utf8"));
    return Array.isArray(list)
      ? list.filter((v) => v && Number(v.id) > 0 && looksLikeAddress(v.address) && VOTE_OPTIONS.includes(v.option)).slice(0, MAX_VOTES)
      : [];
  } catch (_) { return []; }
}
function rememberVote(dir, v) {
  const id = Number(v && v.id), address = String((v && v.address) || "").trim(), option = String((v && v.option) || "");
  if (!(id > 0) || !looksLikeAddress(address) || !VOTE_OPTIONS.includes(option)) throw new Error("That is not a vote.");
  const txhash = /^[0-9A-Fa-f]{64}$/.test(String((v && v.txhash) || "")) ? String(v.txhash).toUpperCase() : undefined;
  const entry = { id, address, option, at: Date.now(), ...(txhash ? { txhash } : {}) };
  const rest = loadVotes(dir).filter((x) => !(Number(x.id) === id && x.address === address));
  const list = [entry, ...rest].slice(0, MAX_VOTES);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "votes.json"), JSON.stringify(list, null, 1));
  return list;
}

module.exports = {
  epochNow, members, modelChoices, choiceRules, choiceCost, choicesOf, history, host, overview, answers, knock, network, networkOverview, hardwareSetups, typicalFees, summarise,
  proposals, voteOf,
  looksLikeAddress, loadNodes, saveNodes, loadVotes, rememberVote,
  attention, recentTrouble, checkupNetwork, sizeBand, checkupState, setCheckupDir, checkupFile, checkupRework,
  // spare: the most allowance any of these nodes has left (15 = nobody has asked for a while)
  _internal: { spare: (seeds) => Math.max(0, ...seeds.map((n) => allowance(n).left)), median, place, epochLine, missedShare, invalidShare, tidyProposal, askedIn, payoutsIn, ask, clearlyMore, beside, unpackEpochs, joinedAt, settleKnock, knockHere, hostRecord, modelsRun, keptAt, lowAgain, paidLine, sigOf, POC_SOON }
};
