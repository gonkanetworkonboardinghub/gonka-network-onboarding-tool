/**
 * netdata.js — live reads from the Gonka network, from the app's main
 * process. Nothing here is hard-coded: models, params, and weights are
 * fetched at runtime so the wizard stays correct when the network changes.
 */
const K = require("../knowledge");

async function firstReachableSeed() {
  const k = K.get();
  for (const base of k.seedNodes) {
    try {
      const res = await fetch(base + k.api.epochParticipants, { signal: AbortSignal.timeout(8000) });
      if (res.ok) return base;
    } catch (_) {}
  }
  return k.seedNodes[0];
}

async function getJson(url, timeout = 12000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

/** Authoritative, governance-approved model list. */
async function governanceModels(seed) {
  const k = K.get();
  const j = await getJson(seed + k.api.governanceModels);
  return (j.models || []).map((m) => ({
    id: m.id, args: m.model_args || m.args || null, v_ram: m.v_ram || null,
    // The exact version the network approved (a Hugging Face commit).
    hfRepo: m.hf_repo || m.id, hfCommit: /^[0-9a-f]{40}$/.test(String(m.hf_commit || "")) ? m.hf_commit : null
  }));
}

async function participant(seed, address) {
  const k = K.get();
  try { return await getJson(seed + k.api.participants + address); }
  catch (_) { return null; }
}

async function account(seed, address) {
  const k = K.get();
  try { return await getJson(seed + k.api.accounts + address); }
  catch (_) { return null; }
}

/**
 * The list of the newest epoch's nodes.
 *
 * "current" goes on naming the LAST epoch's list for about ten minutes after the new one is made (the network changes
 * over at set_new_validators; the list exists from poc_validation_end on). A node that has just joined is on the new
 * list only, so "current" alone said "not in the epoch" of a node that was in it (seen 29 November 2026). When a
 * newer list exists it is read by its epoch's number instead. Before it exists, the last epoch's list is what there
 * is (monitor.js members() also says then that the new epoch is still being counted).
 */
async function epochParticipants(seed) {
  const k = K.get();
  const cur = await getJson(seed + k.api.epochParticipants);
  try {
    const latest = await getJson(seed + k.api.latestEpoch);
    const st = latest.epoch_stages || {}, newest = Number(st.epoch_index || (latest.latest_epoch || {}).index) || 0;
    const have = Number(((cur && cur.active_participants) || {}).epoch_id) || 0;
    if (newest > have && (!st.poc_validation_end || Number(latest.block_height) > Number(st.poc_validation_end) + 2)) {
      const next = await getJson(seed + k.api.epochParticipants.replace("/current/", `/${newest}/`)).catch(() => null);
      if (next && next.active_participants && (next.active_participants.participants || []).length) return next;
    }
  } catch (_) { /* the current list will do */ }
  return cur;
}

/**
 * Which models are actually being served and earned on THIS epoch, by how
 * many hosts — the chain's own active-participant list, so it can't be
 * stale docs or marketing. A governance-approved model with zero active
 * hosts is a caution sign (paused, re-bootstrapping, or abandoned).
 */
/**
 * share: the model's part of the network's measured work, 0 to 1. Each
 * participant lists its models and, at the same index, the ML nodes that
 * serve each one with their Proof of Compute weight (what the network itself
 * measured, not what the host says). A model's share is its ML nodes' weight
 * over all ML nodes' weight. null when the chain gives no ML node weights.
 */
function countActivity(list) {
  const act = {}, poc = {};
  let pocTotal = 0, several = 0;
  for (const p of list) {
    const measured = new Set();
    (p.models || []).forEach((m, i) => {
      if (!act[m]) act[m] = { hosts: 0, weight: 0, share: null };
      const group = ((p.ml_nodes || [])[i] || {}).ml_nodes || [];
      const w = group.reduce((a, n) => a + (Number(n.poc_weight) || 0), 0);
      // A host counts for a model only when the network measured its machines
      // doing that model's work at this epoch's Proof of Compute: never for
      // naming a model alone.
      if (w > 0) { act[m].hosts++; measured.add(m); }
      act[m].weight += Number(p.weight) || 0;
      poc[m] = (poc[m] || 0) + w;
      pocTotal += w;
    });
    if (measured.size > 1) several++;
  }
  if (pocTotal > 0) for (const m of Object.keys(act)) act[m].share = poc[m] / pocTotal;
  return { act, hosts: list.length, several };
}

async function modelActivity(seed) {
  const ep = await epochParticipants(seed);
  return countActivity((ep && ep.active_participants && ep.active_participants.participants) || []).act;
}

/**
 * The same count for step 1, with what makes it add up: how many hosts the
 * epoch's list has in all, and how many of them the network measured on more
 * than one model. Such a host is counted for each of its models, so the
 * hosts-per-model numbers together come to more than the hosts there are.
 */
async function modelHosts(seed) {
  const ep = await epochParticipants(seed);
  const c = countActivity((ep && ep.active_participants && ep.active_participants.participants) || []);
  return { byModel: c.act, hosts: c.hosts, several: c.several };
}

async function chainStatus(seed) {
  const k = K.get();
  try { return await getJson(seed + "/chain-rpc/status"); } catch (_) { return null; }
}

/**
 * When does the next Proof of Compute round start? The chain publishes the
 * exact start block (epoch_stages.next_poc_start); converting to wall-clock
 * time just needs the real block rate, measured from two block timestamps.
 * Epochs are ~23h, so the start time drifts earlier every day — this is the
 * only reliable way to plan a launch window.
 */
/** Current network tip height — cheap enough to poll from the Verify page. */
async function chainHeight(seed) {
  const now = await getJson(seed + "/chain-rpc/block");
  // time: when that block was made, for the countdown's quick look (pocEta).
  return { height: Number(now.result.block.header.height), time: Date.parse(now.result.block.header.time) || null };
}

/**
 * How long until block `nextStart`, from the newest block and the pace blocks
 * are being made at now.
 *
 * The next block is not a whole block away: part of it has already passed
 * since the newest one was made. That part is taken off, by this computer's
 * clock, and never more than one block's worth, so a clock that is minutes
 * wrong cannot throw the countdown off by more than a few seconds.
 */
function pocEta({ height, time, nextStart, secPerBlock, now = Date.now() }) {
  const blocksLeft = nextStart - height;
  if (!(blocksLeft > 0)) return 0;
  const sinceTip = time ? Math.min(secPerBlock * 1000, Math.max(0, now - time)) : 0;
  return Math.max(0, blocksLeft * secPerBlock * 1000 - sinceTip);
}

async function nextPoc(seed) {
  const k = K.get();
  const j = await getJson(seed + k.api.latestEpoch);
  const now = await getJson(seed + "/chain-rpc/block");
  const h = Number(now.result.block.header.height);
  const tNow = Date.parse(now.result.block.header.time);
  const back = Math.max(1, h - 5000);
  const old = await getJson(seed + "/chain-rpc/block?height=" + back);
  const tOld = Date.parse(old.result.block.header.time);
  const secPerBlock = (tNow - tOld) / 1000 / (h - back);
  const nextStart = Number(j.epoch_stages && j.epoch_stages.next_poc_start);
  if (!nextStart || !isFinite(secPerBlock) || secPerBlock <= 0) throw new Error("Epoch data unavailable");
  const startBlock = Number(j.epoch_stages && j.epoch_stages.poc_start) || 0;
  const blocksLeft = nextStart - h;
  // The pace over the last eight hours says how long an epoch is. How long
  // the blocks still to come will take is better told by the pace of late:
  // measured over about as many blocks as are left (300 to 5,000 of them).
  let secPerBlockNow = secPerBlock;
  const span = Math.min(5000, Math.max(300, blocksLeft));
  if (blocksLeft > 0 && span < 5000 && h - span > 1) {
    try {
      const near = await getJson(seed + "/chain-rpc/block?height=" + (h - span));
      const v = (tNow - Date.parse(near.result.block.header.time)) / 1000 / span;
      if (isFinite(v) && v > 0) secPerBlockNow = v;
    } catch (_) { /* the long measure will do */ }
  }
  return {
    phase: j.phase || "",
    epoch: Number((j.epoch_stages && j.epoch_stages.epoch_index) || (j.latest_epoch && j.latest_epoch.index)) || null,
    blocksLeft,
    etaMs: pocEta({ height: h, time: tNow, nextStart, secPerBlock: secPerBlockNow }),
    secPerBlock,
    // For the countdown's quick looks between two full readings (app.js).
    secPerBlockNow, nextStart, height: h,
    // for the epoch progress bar: how far along the current epoch is
    totalBlocks: startBlock ? nextStart - startBlock : 0
  };
}

function parseGithubRepo(url) {
  const m = url.match(/github\.com\/([^/]+)\/([^/.]+?)(\.git)?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

/**
 * For every reference node-config-*.json file currently in the repo, reads
 * which GPU class it targets (from the filename) and how many GPUs each
 * model in it needs — read directly from GitHub, so it reflects whatever the
 * repo has right now without needing a server connection or an app update.
 * One copy of a model runs on --tensor-parallel-size x --pipeline-parallel-size
 * GPUs (vLLM): Gonka's "prefill-max" files for MiniMax spread the model over
 * the same GPUs in stages (1 x 4 on H100, 1 x 2 on H200 and B200), and read
 * by the first number alone they looked like setups for a single GPU, which
 * no such file is (found 2026-12-20).
 * Returns rows: { file, gpuClass, model, gpuCount }.
 */
/**
 * Do the Docker images this deployment needs actually have a build for the
 * server's CPU architecture? Gonka has shipped releases (0.2.14) published
 * arm64-only, which makes an x86 host fail deep into the launch sequence with
 * confusing errors — a failed pull, or a chain node that starts and dies.
 * Checking the registry first turns 20 wasted minutes into one clear message.
 * Returns [{ image, archs, ok }] for images that could be checked.
 */
async function checkImageArchs(images, wantArch = "amd64") {
  const out = [];
  for (const ref of images) {
    const m = /^ghcr\.io\/([^/]+)\/([^:@]+)(?::([^@]+))?/.exec(ref);
    if (!m) continue;                       // only ghcr images are checkable here
    const [, owner, name, tag] = m;
    if (!tag || ref.includes("@sha256:")) continue;   // digest-pinned: skip
    try {
      const tk = await fetch(`https://ghcr.io/token?scope=repository:${owner}/${name}:pull`,
        { signal: AbortSignal.timeout(8000) });
      const { token } = await tk.json();
      const res = await fetch(`https://ghcr.io/v2/${owner}/${name}/manifests/${tag}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json"
        },
        signal: AbortSignal.timeout(10000)
      });
      if (!res.ok) continue;
      const idx = await res.json();
      let archs = (idx.manifests || [])
        .map((x) => x.platform && x.platform.architecture)
        .filter((a) => a && a !== "unknown");

      // A single-architecture manifest has no platform list — the arch lives in
      // the config blob. Gonka has switched between multi-arch indexes and
      // single-arch images, and skipping the latter meant an arm64-only image
      // would pass silently, which is exactly the case this check exists for.
      if (!archs.length && idx.config && idx.config.digest) {
        try {
          const cfgRes = await fetch(`https://ghcr.io/v2/${owner}/${name}/blobs/${idx.config.digest}`, {
            headers: { Authorization: `Bearer ${token}` },
            redirect: "follow",
            signal: AbortSignal.timeout(10000)
          });
          if (cfgRes.ok) {
            const cfg = await cfgRes.json();
            if (cfg.architecture) archs = [cfg.architecture];
          }
        } catch (_) { /* leave unknown rather than guessing */ }
      }
      if (!archs.length) continue;          // genuinely undeterminable — don't guess
      out.push({ image: ref, archs: [...new Set(archs)], ok: archs.includes(wantArch) });
    } catch (_) { /* registry unreachable — never block setup on this check */ }
  }
  return out;
}

/**
 * Can a server of this architecture run the CURRENT release at all? Reads the
 * compose files straight from GitHub (no server needed), then checks the
 * registry. This runs on the Welcome page so someone learns "x86 can't join
 * right now" BEFORE renting hardware — not twenty minutes into a paid launch.
 */
async function releaseArchStatus(wantArch = "amd64") {
  const k = K.get();
  const gh = parseGithubRepo(k.repo.url);
  if (!gh) return null;
  const inRepoPath = k.repo.joinDir.split("/").slice(1).join("/");
  const ref = k.repo.checkout || k.repo.branch;
  const base = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${ref}/${inRepoPath}`;
  const images = new Set();
  for (const f of ["docker-compose.yml", "docker-compose.mlnode.yml"]) {
    try {
      const res = await fetch(`${base}/${f}`, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) continue;
      const text = await res.text();
      for (const m of text.matchAll(/^\s*image:\s*(\S+)/gm)) images.add(m[1]);
    } catch (_) { /* offline — caller treats null as "unknown", never blocks */ }
  }
  if (!images.size) return null;
  const results = await checkImageArchs([...images], wantArch);
  if (!results.length) return null;
  return { arch: wantArch, checked: results.length, bad: results.filter((r) => !r.ok) };
}

async function repoGpuConfigs() {
  const k = K.get();
  const gh = parseGithubRepo(k.repo.url);
  if (!gh) return [];
  // joinDir's first segment is the local clone directory name (== repo name),
  // an artifact of `git clone` with no destination arg — not part of the
  // repo's own tree, which is what GitHub's contents API expects.
  const inRepoPath = k.repo.joinDir.split("/").slice(1).join("/");
  const url = `https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/${inRepoPath}?ref=${k.repo.branch}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "gonka-setup-wizard" },
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`GitHub API error: ${res.status}`);
  const list = await res.json();
  // Includes the plain node-config.json (no GPU-class suffix) too, so its
  // model reference gets cross-checked against governance approval just
  // like the classed files do.
  const files = (list || []).filter((f) => /^node-config(-.*)?\.json$/.test(f.name));

  // A GPU class GNOT does not know yet, named in Gonka's own file names
  // (node-config-<model>-<CLASS>[-variant].json, e.g. a future "-H20"), is
  // learnt from them, so its setups work without an app update. Matched as a
  // whole word, so a new "H20" never takes an "H200".
  for (const f of files) {
    const m = /^node-config-[^-]+-([A-Za-z]+\d+[A-Za-z0-9]*)(?:-[^.]+)?\.json$/.exec(f.name);
    if (!m || k.gpuClasses.some((c) => c.id.toUpperCase() === m[1].toUpperCase() || c.match.test(m[1]))) continue;
    k.gpuClasses.push({ match: new RegExp(`\\b${m[1]}\\b`, "i"), id: m[1].toUpperCase(), learnt: true });
  }
  const rows = [];
  await Promise.all(files.map(async (f) => {
    if (!f.download_url) return;
    const cls = k.gpuClasses.find((c) => c.match.test(f.name));
    try {
      const cfgRes = await fetch(f.download_url, { signal: AbortSignal.timeout(10000) });
      const cfg = await cfgRes.json();
      for (const node of cfg) {
        for (const [model, def] of Object.entries(node.models || {})) {
          const args = def.args || [];
          const sizeOf = (flag) => { const i = args.indexOf(flag); const n = i >= 0 ? parseInt(args[i + 1], 10) : NaN; return n > 0 ? n : null; };
          const tensor = sizeOf("--tensor-parallel-size"), stages = sizeOf("--pipeline-parallel-size");
          const gpuCount = tensor || stages ? (tensor || 1) * (stages || 1) : null;
          rows.push({ file: f.name, gpuClass: cls ? cls.id : null, model, gpuCount });
        }
      }
    } catch (_) { /* skip files that fail to fetch/parse */ }
  }));
  return rows;
}

function decToNumber(d) {
  // { value, exponent } decimal encoding used by inference params
  return Number(d.value) * Math.pow(10, Number(d.exponent));
}

/**
 * Recommended collateral, Option A from the quickstart:
 * MAX_WEIGHT × (1 − BASE_WEIGHT_RATIO) × COLLATERAL_PER_UNIT × buffer
 * If myWeight is provided (Option B), it is used instead of the network max.
 */
/**
 * This node's own weight in the current epoch.
 *
 * `/v1/epochs/current/participants` lists membership only — no weights — so
 * reading a weight from it always came back undefined and the collateral
 * advice silently fell back to the whole network's maximum. The real numbers
 * live in the epoch group's validation_weights:
 *   confirmation_weight = what Proof of Compute actually earned
 *   weight              = what counts after the collateral ratio is applied
 * Collateral has to cover the FORMER, so that is what callers should size to.
 */
/**
 * The models the network is actually paying for in the epoch running now.
 *
 * Governance approves a model long before (and long after) the network pays
 * anyone to serve it: Kimi-K2.6 sat "approved" for weeks while earning
 * nothing. This is the honest list — the epoch's own model groups — so a
 * model that stops paying drops out by itself, with no app update. Returns
 * null if the chain can't be read, meaning "don't know", never "none".
 */
async function payingModels(seed) {
  try {
    const j = await getJson(seed + "/chain-api/productscience/inference/inference/current_epoch_group_data");
    const list = (j && j.epoch_group_data && j.epoch_group_data.sub_group_models) || [];
    return list.length ? list : null;
  } catch (_) { return null; }
}

async function myEpochWeight(seed, address) {
  if (!address) return null;
  const j = await getJson(seed + "/chain-api/productscience/inference/inference/current_epoch_group_data");
  const list = (j && j.epoch_group_data && j.epoch_group_data.validation_weights) || [];
  const mine = list.find((x) => x.member_address === address);
  if (!mine) return null;
  return {
    weight: Number(mine.weight) || 0,
    confirmationWeight: Number(mine.confirmation_weight) || 0,
    reputation: Number(mine.reputation) || 0
  };
}

async function recommendCollateral(seed, myWeight = null) {
  const k = K.get();
  const params = await getJson(seed + k.api.inferenceParams);
  const cp = params.params.collateral_params;
  const baseRatio = decToNumber(cp.base_weight_ratio);
  const perUnit = decToNumber(cp.collateral_per_weight_unit);

  let weight = myWeight;
  if (weight == null) {
    const ep = await epochParticipants(seed);
    const list = ep?.active_participants?.participants || [];
    weight = Math.max(...list.map((p) => Number(p.weight) || 0), 0);
  }
  const deposit = Math.round(weight * (1 - baseRatio) * perUnit * k.collateralBufferX);
  return {
    weightUsed: weight,
    baseWeightRatio: baseRatio,
    collateralPerUnit: perUnit,
    buffer: k.collateralBufferX,
    depositNgonka: deposit
  };
}

async function collateralOf(seed, address) {
  const k = K.get();
  try { return await getJson(seed + k.api.collateral + address); } catch (_) { return null; }
}

/**
 * Balance in ngonka for an address. A brand-new wallet has no on-chain
 * account until it receives funds — the chain answers 404, which means
 * "0 balance", not "couldn't check". null is reserved for real network
 * failures where the balance is genuinely unknown.
 */
async function balanceOf(seed, address) {
  const k = K.get();
  // Primary source: the chain's own bank module. The /v2/accounts index only
  // knows addresses that are already participants, so it 404s for a freshly
  // funded wallet — which made the funding watcher report 0 forever.
  try {
    const bank = await getJson(seed + "/chain-api/cosmos/bank/v1beta1/balances/" + address);
    const coins = (bank && bank.balances) || [];
    const n = coins.find((c) => /ngonka/i.test(c.denom));
    if (n) return Number(n.amount);
    if (Array.isArray(coins)) return 0;   // account exists, holds nothing
  } catch (_) { /* fall through to the participant index */ }

  let acc;
  try { acc = await getJson(seed + k.api.accounts + address); }
  catch (e) {
    if (/HTTP 404/.test(String(e && e.message))) return 0;
    return null;
  }
  const bal = acc.balances || acc.balance || acc.coins || null;
  if (Array.isArray(bal)) {
    const n = bal.find((b) => /ngonka/i.test(b.denom));
    return n ? Number(n.amount) : 0;
  }
  if (bal && bal.amount != null) return Number(bal.amount);
  if (typeof acc.balance === "number") return acc.balance;
  return 0;
}

/**
 * Probe a public URL from THIS machine — a genuine outside-in reachability
 * test for the user's node (any HTTP response, even an error page, proves
 * the port is open; only a connection failure/timeout means unreachable).
 */
async function probeUrl(url, timeout = 8000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeout), redirect: "manual" });
    return { reachable: true, status: res.status };
  } catch (e) {
    return { reachable: false, error: String((e && e.cause) || e).slice(0, 200) };
  }
}

/**
 * What is left of the fee allowance a wallet gave its node's key, as the chain
 * has it now. The node pays its fees out of the wallet through this allowance,
 * so what it can spend is the wallet's balance capped by it. Pure: takes the
 * answer of cosmos/feegrant/v1beta1/issued/{wallet}.
 *   { found: false }                      the wallet gave no allowance
 *   { found: true, left, expires, over }  left in ngonka, null when unlimited;
 *                                         over when it has run out of time
 * With several, the one with the most left counts (as Monitor/Vote/Optimize shows it).
 */
function readAllowance(answer, now = Date.now()) {
  const list = ((answer && answer.allowances) || []).map((a) => {
    // Basic, or a periodic / message-limited one wrapped around a basic one.
    let inner = (a && a.allowance) || {};
    if (inner.allowance) inner = inner.allowance;
    if (inner.basic) inner = inner.basic;
    const limit = Array.isArray(inner.spend_limit) ? inner.spend_limit : [];
    const coin = limit.find((c) => /ngonka/i.test(c.denom));
    const over = !!inner.expiration && !(new Date(inner.expiration).getTime() > now);
    return { found: true, left: limit.length ? Number((coin || {}).amount || 0) : null, expires: inner.expiration || null, over };
  });
  if (!list.length) return { found: false };
  const worth = (x) => (x.over ? -1 : x.left === null ? Infinity : x.left);
  return list.sort((a, b) => worth(b) - worth(a))[0];
}
async function allowanceLeft(seed, address) {
  return readAllowance(await getJson(seed + "/chain-api/cosmos/feegrant/v1beta1/issued/" + address));
}

module.exports = {
  firstReachableSeed, governanceModels, participant, account,
  epochParticipants, chainStatus, recommendCollateral, collateralOf, balanceOf, allowanceLeft, readAllowance,
  repoGpuConfigs, probeUrl, nextPoc, pocEta, modelActivity, modelHosts, payingModels, checkImageArchs, releaseArchStatus, chainHeight, myEpochWeight
};
