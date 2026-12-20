/**
 * knowledge.js — the single place where Gonka-specific facts live.
 *
 * The Gonka quickstart changes often. When it does, you (the site owner)
 * update THIS file (or the remote manifest it can load) and re-release,
 * without touching the rest of the app.
 *
 * You can also host a JSON copy of `overridable` on your own website and
 * set REMOTE_MANIFEST_URL below. On every launch the app fetches it and
 * merges it over the built-in defaults, so most doc changes don't even
 * need a new app release.
 */

// Optional: e.g. "https://your-site.com/gonka-wizard-manifest.json"
// Set this to the JSON file on your website. It carries BOTH the release
// info (which version is current / minimum) and any Gonka fact overrides, so
// most changes reach users without shipping a new build at all.
// Example: "https://your-site.com/gonka-wizard/manifest.json"
const REMOTE_MANIFEST_URL =
  "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-host-setup/main/manifest.json";

const overridable = {
  chainId: "gonka-mainnet",
  // checkout: optional tag/commit to pin the deploy tree to. Left unset.
  //
  // 2026-07-26 findings, kept here so nobody re-treads this: ghcr.io's
  // inferenced/api :0.2.14 are published ARM64-ONLY, while :0.2.13 is amd64.
  // Pinning back to 0.2.13 does NOT rescue an x86 host — the live chain
  // reports v0.2.14 (app_version 13), so the older node binary exits at
  // startup ("app exited, no upgrade", cosmovisor). x86 hosts therefore
  // cannot join until Gonka publishes amd64 0.2.14 images; the launch step's
  // architecture preflight now says so plainly instead of failing obscurely.
  repo: { url: "https://github.com/gonka-ai/gonka.git", branch: "main", joinDir: "gonka/deploy/join" },

  // Public seed / genesis nodes. First reachable one is used. node3.gonka.ai
  // stopped answering on 2026-11-09 (no answer from here, Cloudflare 521 from
  // the website's server) and was still down on 11-12, so it is left out; a
  // manifest.json "seedNodes" can put it back without a release.
  seedNodes: [
    "http://node2.gonka.ai:8000",
    "http://node1.gonka.ai:8000"
  ],
  seedP2P: "tcp://node2.gonka.ai:5000",

  // Message types the node's ML-operational (warm) key may sign on the
  // account's behalf: the list `grant-ml-ops-permissions` grants in inferenced
  // v0.2.16 (inference-chain/x/inference/permissions.go). It must track the
  // chain — granting a type the chain has removed fails the whole tx (v0.2.14
  // dropped MsgStartInference, v0.2.16 dropped MsgRequestThresholdSignature →
  // "doesn't exist: invalid type") — so it lives here, where the remote
  // manifest can update it without an app release, and scripts/check-chain.js
  // compares it with Gonka's own file every day.
  mlOpsPermissions: [
    "/inference.inference.MsgClaimRewards",
    "/inference.inference.MsgSubmitPocBatch",
    "/inference.inference.MsgSubmitPocValidationsV2",
    "/inference.inference.MsgPoCV2StoreCommit",
    "/inference.inference.MsgSubmitPoCChallengeValidations",
    "/inference.inference.MsgPoCChallengeStoreCommit",
    "/inference.inference.MsgMLNodeWeightDistribution",
    "/inference.inference.MsgSubmitSeed",
    "/inference.inference.MsgBridgeExchange",
    "/inference.inference.MsgSubmitNewUnfundedParticipant",
    "/inference.inference.MsgSubmitHardwareDiff",
    "/inference.inference.MsgDeclarePoCIntent",
    "/inference.bls.MsgSubmitDealerPart",
    "/inference.bls.MsgSubmitVerificationVector",
    "/inference.bls.MsgRespondDealerComplaints",
    "/inference.bls.MsgSubmitPartialSignature",
    "/inference.bls.MsgSubmitGroupKeyValidationSignature"
  ],
  // Fee allowance granted to the warm key alongside (DefaultMLOpsFeeAllowance,
  // 10 GNK). From v0.2.16 the node pays its epoch fees out of this allowance.
  mlOpsFeeAllowanceNgonka: "10000000000",
  // Price per unit of gas for the wallet's transactions. From v0.2.16 the chain
  // sets it: 1 ngonka per gas for grants, sends and collateral (fee_params in
  // the chain's own parameters). Before that nothing was charged at all, and
  // this said 10.
  gasPriceNgonka: 1,
  // What Gonka's guide suggests a new host keeps in the wallet for fees: from
  // v0.2.16 a node pays for every Proof of Compute it takes part in, and
  // without the balance it stays registered but is left out of the epoch.
  feeStartGnk: 10,

  // The last state of the Gonka network a person checked this app against.
  // scripts/check-chain.js compares it with the live network every day: a newer
  // chain, or a kind of fee the chain charges that is not listed here, means
  // the app needs looking at before anyone trusts it with a rented server.
  // Overridable, so "we looked, it still fits" can be published without an app
  // update. realRun is the last time a node was set up from start to finish
  // on a real server — older than the chain it names until the next real run,
  // and the daily check keeps saying so.
  // "wasm" arrives with v0.2.17 (smart-contract transactions, at the cosmos
  // rate). The app sends none, so it changes nothing here.
  // 2026-10-30: a node set up start to finish with GNOT 1.8.5 on a rented
  // 8× A100 took part in epoch 442 and claimed its reward on 31 October.
  // 2026-12-19: looked at against v0.2.17, live since 2026-12-18. Unfunded registration is retired there (the seed
  // answers 410 Gone): the wallet signs MsgSubmitNewParticipant, as built for it in October, and pays the one-time
  // surcharge of 500,000 gas, about 0.001 GNK, well inside setupNgonka. New fee groups: "onboarding" (that
  // registration, at the cosmos rate), and "ibc", "devshard" and "vesting", whose messages the app never sends.
  // No node has been set up from start to finish on v0.2.17 yet: realRun still says so.
  checkedAgainst: { chain: "v0.2.17", on: "2026-12-19", realRun: "2026-10-30", feeGroups: ["epoch", "cosmos", "wasm", "ibc", "onboarding", "devshard", "vesting"] },

  // Where the daily comparison with the live network is published. The app
  // reads it at start: to say so plainly when Gonka has changed and this copy
  // has not been checked against it yet, and to take Gonka's own corrected
  // permission list by itself. Empty means never read.
  compatUrl: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/data/compat.json",

  // Every host's results for the recent epochs, kept as one file by the same
  // job (scripts/epochs-snapshot.js). Gonka Host Monitor/Vote/Optimize draws a node's
  // reward history from it; asking the chain for thirty epochs at once gets a
  // caller refused. Empty means the app asks the chain, a few epochs at a time.
  epochsUrl: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/data/epochs.json",

  // Each host's GPUs and the network's totals (supply, community pool), kept by
  // the same job (scripts/network-snapshot.js) for the network page.
  networkUrl: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/data/network.json",
  // Where the shared money is and what each passed proposal paid
  // (scripts/governance-snapshot.js), for Monitor/Vote/Optimize's Votes page.
  governanceUrl: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/data/governance.json",
  // The GPUs that took part each epoch, and of what kind
  // (scripts/capacity-snapshot.js), for the network page's GPU chart.
  capacityUrl: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/data/capacity.json",
  // The network's total weight each epoch (scripts/usage-snapshot.js), for the
  // network page's weight chart.
  usageUrl: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/data/usage.json",
  // An H100 equivalent: this much weight counts as one H100 GPU. One fixed
  // yardstick (the one Gonka's own page used in December 2026), so the figure
  // moves only when the network's measured weight does, never with what hosts
  // report about their hardware.
  h100Weight: 594,
  // What the network charges for one token in an AI session, in ngonka (params
  // devshard_escrow_params.token_price): what was paid, divided by this, is tokens.
  devshardTokenPrice: 10,
  // What each host paid in network fees over about the last epoch, by size
  // (scripts/fees-snapshot.js), for Host Setup's fee card.
  feesUrl: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/data/fees.json",
  // Every host's Checkup: what it made, what it missed and to what, and what
  // it can do today, for a node's page in Gonka Host Monitor. The app works it
  // out on the computer it runs on, from public data
  // (src/services/checkup-build.js); checkupLocal: false in the published
  // manifest switches that off for every copy. checkupUrl, when set, names a
  // ready-made file to read instead; it is empty, and nothing is published.
  checkupLocal: true,
  checkupUrl: "",

  // API paths (relative to a node base URL)
  api: {
    governanceModels: "/v1/governance/models",
    participants: "/v2/participants/",           // + address
    accounts: "/v2/accounts/",                   // + address
    epochParticipants: "/v1/epochs/current/participants",
    latestEpoch: "/api/v1/epochs/latest",
    chainRpc: "/chain-rpc/",
    inferenceParams: "/chain-api/productscience/inference/inference/params",
    collateral: "/chain-api/productscience/inference/collateral/collateral/" // + address
  },

  // Hardware guidance shown in the scan step.
  requirements: {
    // Gonka's ML node images (deploy/join/docker-compose.mlnode.yml, and its
    // release notes in docs/release-candidate-gpu-profile.md, Oct 2026): the
    // main one is built for CUDA 13, an NVIDIA driver 580 or newer; a CUDA
    // 12.9 image is the fallback for older drivers, which GNOT picks by itself
    // (deploy.ensureMlnodeCompose). The quickstart's prerequisites still say
    // "between 12.6 and 12.9", but its model sections say CUDA 13, or 12.9
    // with the -cu129 image, and GLM needs CUDA 13. Below 12.9 is untested.
    cudaMin: "12.9",
    cudaMain: "13.0",
    driverMain: 580,
    // Below this a driver cannot run either image at all.
    cudaFloor: "12.6",
    networkNode: { cpuCores: 16, ramGB: 64, diskGB: 1000 },
    mlNodeRamToVramRatio: 1.5
  },

  // Ports policy from the quickstart.
  ports: {
    public: [5000, 8000, 8443],
    internalOnly: [26657, 9100, 9200, 5050, 8080]
  },

  // HTTPS / SSL questionnaire branches.
  // env: [{ key, label, secret, hint }] — extra config.env vars for this provider.
  // VERIFY these against the live gonka.ai questionnaire before each release;
  // Cloudflare is confirmed from the docs, the others follow the same issuer's
  // conventional variable names and should be double-checked.
  dnsProviders: [
    { id: "cloudflare", label: "Cloudflare", acmeName: "cloudflare",
      env: [{ key: "CF_DNS_API_TOKEN", label: "Cloudflare DNS API token", secret: true,
              hint: "Create in Cloudflare dashboard → My Profile → API Tokens → Edit zone DNS" }] },
    { id: "route53", label: "AWS Route 53", acmeName: "route53",
      env: [
        { key: "AWS_ACCESS_KEY_ID", label: "AWS access key ID", secret: false },
        { key: "AWS_SECRET_ACCESS_KEY", label: "AWS secret access key", secret: true },
        { key: "AWS_REGION", label: "AWS region (e.g. us-east-1)", secret: false }
      ] },
    { id: "gcloud", label: "Google Cloud DNS", acmeName: "gcloud",
      env: [
        { key: "GCE_PROJECT", label: "GCP project ID", secret: false },
        { key: "GCE_SERVICE_ACCOUNT_JSON_B64", label: "Service-account JSON key, base64-encoded", secret: true }
      ] },
    { id: "azuredns", label: "Azure DNS", acmeName: "azure",
      env: [
        { key: "AZURE_CLIENT_ID", label: "Azure client ID", secret: false },
        { key: "AZURE_CLIENT_SECRET", label: "Azure client secret", secret: true },
        { key: "AZURE_TENANT_ID", label: "Azure tenant ID", secret: false },
        { key: "AZURE_SUBSCRIPTION_ID", label: "Azure subscription ID", secret: false }
      ] },
    { id: "digitalocean", label: "DigitalOcean DNS", acmeName: "digitalocean",
      env: [{ key: "DO_AUTH_TOKEN", label: "DigitalOcean API token", secret: true }] },
    { id: "hetzner", label: "Hetzner DNS", acmeName: "hetzner",
      env: [{ key: "HETZNER_API_KEY", label: "Hetzner DNS API token", secret: true }] }
  ],

  // Friendly names for GPU classes, used to rank node-config-*.json matches.
  // Order matters: the first match wins, so longer/newer names come first
  // (B300 before B200 is not required here, but keep classes distinct).
  // Gonka adds hardware classes over time — B300 appeared with the DeepSeek
  // V4 configs. An unknown class isn't fatal any more (the UI is null-safe),
  // but until a class is listed here its config files can't be matched to a
  // machine. Changed with a release only: the published manifest cannot set it (see acceptRemote).
  gpuClasses: [
    { match: /B300/i, id: "B300" },
    { match: /B200/i, id: "B200" },
    { match: /H200/i, id: "H200" },
    { match: /H100/i, id: "H100" },
    { match: /A100/i, id: "A100" }
  ],

  // Reference deployments published in the official docs (gonka.ai quickstart)
  // that are NOT shipped as files in the repo's deploy/join folder — the docs
  // name file paths for them, but those files 404 on the repo (verified
  // 2026-07-09). Transcribed verbatim from the docs page. Each entry is a
  // complete, paste-ready node-config.json. A repo file for the same
  // model+GPU class always takes precedence over an entry here; entries whose
  // model leaves the live governance-approved list are hidden automatically.
  // Changed with a release only: the published manifest cannot set them (see acceptRemote).
  curatedConfigs: [
    {
      model: "MiniMaxAI/MiniMax-M2.7", gpuClass: "A100", gpuCount: 4,
      label: "MiniMax M2.7 — 4×A100",
      note: "Uses the marlin MoE backend (A100 can't use the FP8 FlashInfer path). Needs VLLM_USE_FLASHINFER_MOE_FP8=0 for the mlnode service — pre-set in the shipped docker-compose.mlnode.yml since MLNode 3.0.14.",
      nodeConfig: [{
        id: "node1", host: "inference", inference_port: 5000, poc_port: 8080, max_concurrent: 500,
        models: { "MiniMaxAI/MiniMax-M2.7": { args: [
          "--moe-backend", "marlin",
          "--tensor-parallel-size", "4",
          "--gpu-memory-utilization", "0.95",
          "--max-num-seqs", "128",
          "--enable-auto-tool-choice",
          "--max-model-len", "180000",
          "--kv-cache-dtype", "fp8",
          "--tool-call-parser", "minimax_m2",
          "--reasoning-parser", "minimax_m2_append_think"
        ] } }
      }]
    },
    {
      model: "MiniMaxAI/MiniMax-M2.7", gpuClass: "H100", gpuCount: 4,
      label: "MiniMax M2.7 — 4×H100",
      note: "FLASHINFER attention backend with FP8 kv-cache.",
      nodeConfig: [{
        id: "node1", host: "inference", inference_port: 5000, poc_port: 8080, max_concurrent: 500,
        models: { "MiniMaxAI/MiniMax-M2.7": { args: [
          "--tensor-parallel-size", "4",
          "--attention-backend", "FLASHINFER",
          "--gpu-memory-utilization", "0.92",
          "--max-num-seqs", "128",
          "--enable-auto-tool-choice",
          "--max-model-len", "180000",
          "--kv-cache-dtype", "fp8",
          "--tool-call-parser", "minimax_m2",
          "--reasoning-parser", "minimax_m2_append_think"
        ] } }
      }]
    },
    {
      model: "MiniMaxAI/MiniMax-M2.7", gpuClass: "H200", gpuCount: 2,
      label: "MiniMax M2.7 — 2×H200",
      note: "Hopper reference class for MiniMax — the PoC golden vectors for MiniMax M2.7 were recorded on this exact configuration.",
      nodeConfig: [{
        id: "node1", host: "inference", inference_port: 5000, poc_port: 8080, max_concurrent: 500,
        models: { "MiniMaxAI/MiniMax-M2.7": { args: [
          "--tensor-parallel-size", "2",
          "--attention-backend", "FLASHINFER",
          "--gpu-memory-utilization", "0.92",
          "--max-num-seqs", "128",
          "--enable-auto-tool-choice",
          "--max-model-len", "180000",
          "--kv-cache-dtype", "fp8",
          "--tool-call-parser", "minimax_m2",
          "--reasoning-parser", "minimax_m2_append_think"
        ] } }
      }]
    },
    {
      model: "MiniMaxAI/MiniMax-M2.7", gpuClass: "B200", gpuCount: 2,
      label: "MiniMax M2.7 — 2×B200",
      note: "Blackwell reference class for MiniMax. Uses the FLASHINFER_TRTLLM MoE backend with FP8 kv-cache.",
      nodeConfig: [{
        id: "node1", host: "inference", inference_port: 5000, poc_port: 8080, max_concurrent: 500,
        models: { "MiniMaxAI/MiniMax-M2.7": { args: [
          "--tensor-parallel-size", "2",
          "--moe-backend", "FLASHINFER_TRTLLM",
          "--gpu-memory-utilization", "0.92",
          "--max-num-seqs", "128",
          "--enable-auto-tool-choice",
          "--max-model-len", "180000",
          "--kv-cache-dtype", "fp8",
          "--tool-call-parser", "minimax_m2",
          "--reasoning-parser", "minimax_m2_append_think"
        ] } }
      }]
    }
  ],

  // Default HF cache dir on the server.
  hfHome: "/mnt/shared",

  // The exact version (Hugging Face commit) of each model the network approved.
  // The weights step reads them from the chain itself (/v1/governance/models,
  // hf_commit), and Gonka's quickstart pins the same ones with
  // `hf download <model> --revision <commit>`. This list is only the fallback
  // for when no public node answers; the manifest can update it without a
  // release, and scripts/check-chain.js says when the chain's pins differ.
  // Read from the chain on 2026-11-18.
  modelRevisions: {
    "MiniMaxAI/MiniMax-M2.7": "d494266a4affc0d2995ba1fa35c8481cbd84294b",
    "deepseek-ai/DeepSeek-V4-Flash-0731": "7872f01b1d1fe23eabc4c98b48bffcef5a386062",
    "moonshotai/Kimi-K2.6": "5a49d036ab7472b7d5912ded487150ec1358c11d",
    "zai-org/GLM-5.2-FP8": "70311cfa0158cce7dd2cf5d2e04f68e3fdc3efc1",
    "zai-org/GLM-5.3-Flash": "04c4e9e95c5da8862dced7e5056455116f83a7e0"
  },

  // Collateral: recommended buffer multiplier over network max weight.
  collateralBufferX: 2,

  // What the app asks people to send before setting up, in ngonka (0.01 GNK):
  // the permissions grant costs about a tenth of it, and the registration, when
  // the network does not do it, less. scripts/check-chain.js dry-runs the grant
  // against the live chain daily and goes red if it ever costs more. (The
  // community faucet was dropped in October 2026: it paid 0.01 GNK into a
  // browser wallet of its own, often did not pay at all, and a node needs more
  // than that for its fees anyway.)
  setupNgonka: 10000000,

  // How long a setup took when one was timed from start to finish, said next to "two to three hours before a Proof of
  // Compute" so a person can judge a short window for themselves. A measurement, not a promise: a slower download or a
  // server that needs more fixing takes longer. The published manifest can replace it when a newer one is timed.
  setupTook: "For comparison, measured on Nov 29, 2026: on a rented 2x H200 server a setup took 1 h 37 min from the server's address to a node that was ready. The chain node catching up with the network was the longest part (about an hour).",

  // What the first day of a node really took out of a wallet, the same day: registering, the permissions, three
  // choices for the models it does not run and its first Proof of Compute. Said beside the fee figures.
  firstDayCostGnk: 0.0095,

  // Where the app says it was opened (src/services/usage.js), which is how the
  // website's Impact page counts computers. Empty means nothing is ever sent;
  // the published manifest can set it without a release.
  usageEndpoint: "https://gonkanetworkonboardingtool.com/functions/gnot-usage",

  // Use Gonka (src/services/use.js, renderer/use.js): asking Gonka's models from this app, through GNOT's own
  // Use Gonka service. `base` is that service's address. Empty means the tool is not shown and nothing of it can
  // be reached; the published manifest can set it without a release, and only to an address on GNOT's website.
  // maxTokens is the room one answer gets; timeoutMs how long one is waited for (a long file takes minutes).
  useGonka: { base: "https://gonkanetworkonboardingtool.com/functions/gnot-use", maxTokens: 8192, timeoutMs: 600000 },

  docs: {
    // Community-run explorer/dashboard (same site as the faucet) — usually the
    // fastest to update; participants list is the page people check for "am I in".
    // GNOT's website.
    website: "https://gonkanetworkonboardingtool.com",
    // This app's own code, public so anyone can read what it does — and check
    // that the build they installed came from it (see the repository's README).
    sourceCode: "https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool",
    quickstart: "https://gonka.ai/docs/host/quickstart/",
    // The guide's own part on what a host pays from v0.2.16, and how much to keep.
    fees: "https://gonka.ai/docs/host/quickstart/#fund-account-fees",
    // Getting GNK: Gonka's wallet guide shows sending GNK from Keplr or Tangem.
    // (No bridge or WGNK: the Ethereum bridge was exploited on 18 Nov 2026.)
    walletGuide: "https://gonka.ai/docs/wallet/wallet-and-transfer-guide/",
    keyManagement: "https://gonka.ai/host/key-management/",
    multiModelPoc: "https://gonka.ai/docs/host/multi_model_poc/",
    collateral: "https://gonka.ai/host/collateral/",
    faq: "https://gonka.ai/FAQ/",
    discord: "https://discord.com/invite/RADwCT2U6R",
    hardware: "https://gonka.ai/host/hardware-specifications/"
  }
};

let merged = { ...overridable };

/*
 * What the published manifest may change, and how far.
 *
 * The manifest is one file on GitHub, read at every start. It exists so a
 * Gonka fact that changed (an address, a fee, a version that is current) can
 * reach every copy the same hour. It must never be a way to make a copy do
 * something its public code does not show. So nothing is taken from it as it
 * comes: every value is checked here, a value that does not pass is left out
 * and the built-in one stays, and what is not named here cannot be set at all.
 *
 * In particular the manifest cannot:
 *   - name another repository to put on a server than Gonka's own on GitHub
 *   - add a permission for the server's key beyond Gonka's own node messages
 *     (a permission to move coins can never arrive this way), or raise the fee
 *     allowance above 100 GNK
 *   - send the "opened" note anywhere but GNOT's own website
 *   - point a link in the app, a data file or a download anywhere but Gonka's
 *     site, GitHub, Discord and GNOT's own addresses
 *   - change the ready-made node configurations or the list of DNS providers
 */
const OWN_MESSAGE = /^\/inference\.(inference|bls)\.Msg[A-Za-z0-9]+$/;
const text = (max, re) => (v) => (typeof v === "string" && v.length <= max && (!re || re.test(v)) ? v : undefined);
const number = (min, max) => (v) => (typeof v === "number" && isFinite(v) && v >= min && v <= max ? v : undefined);
const bool = (v) => (typeof v === "boolean" ? v : undefined);
const listOf = (item, min, max) => (v) => {
  if (!Array.isArray(v) || v.length < min || v.length > max) return undefined;
  const out = v.map(item);
  return out.every((x) => x !== undefined) ? out : undefined;
};
/** Only the keys named, each through its own check; a key that fails is left out. */
const shape = (fields) => (v) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out = {};
  for (const k of Object.keys(fields)) {
    if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
    const got = fields[k](v[k]);
    if (got !== undefined) out[k] = got;
  }
  return out;
};
const noDots = (v) => (v !== undefined && !v.includes("..") ? v : undefined);
const SAFE_PATH = /^[A-Za-z0-9._\/-]{1,160}$/;
// GNOT's own places on GitHub, and GNOT's website.
const ours = text(400, /^https:\/\/(raw\.githubusercontent\.com|github\.com)\/gonkanetworkonboardinghub\/[A-Za-z0-9._\/%-]+$/);
const oursOrOff = (v) => (v === "" ? "" : noDots(ours(v)));
const ourWebsite = (v) => (v === "" ? "" : text(200, /^https:\/\/gonkanetworkonboardingtool\.com\/functions\/[a-z0-9-]{1,60}$/)(v));
// The Use Gonka service: GNOT's website or a name under it, never anywhere else.
const ourService = (v) => (v === "" ? "" : text(200, /^https:\/\/([a-z0-9-]{1,40}\.)?gonkanetworkonboardingtool\.com(\/[a-z0-9-]{1,40}){0,4}$/)(v));
// A link the app opens in the browser: Gonka's site, GitHub, Discord, GNOT's website.
const link = text(400, /^https:\/\/((www\.)?gonka\.ai|github\.com|discord\.com|discord\.gg|(www\.)?gonkanetworkonboardingtool\.com)(\/[A-Za-z0-9._~\/#?&=%+-]*)?$/);
const sha256 = text(64, /^[0-9a-f]{64}$/);
const version = text(20, /^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
const release = text(400, /^https:\/\/github\.com\/gonkanetworkonboardinghub\/gonka-host-setup\/releases\/[A-Za-z0-9._\/%-]+$/);
const build = shape({ url: (v) => noDots(release(v)), sha256 });
const ngonkaUpTo = (max) => (v) => (typeof v === "string" && /^\d{1,15}$/.test(v) && BigInt(v) <= max ? v : undefined);

const ACCEPT = {
  chainId: text(40, /^[a-z0-9-]{3,40}$/),
  repo: shape({
    url: text(120, /^https:\/\/github\.com\/gonka-ai\/[A-Za-z0-9._-]{1,60}$/),
    branch: (v) => noDots(text(80, /^[A-Za-z0-9._\/-]{1,80}$/)(v)),
    joinDir: (v) => noDots(text(160, /^[A-Za-z0-9._-][A-Za-z0-9._\/-]{0,159}$/)(v))
  }),
  seedNodes: listOf(text(120, /^https?:\/\/[A-Za-z0-9.-]{1,100}(:\d{1,5})?$/), 1, 12),
  seedP2P: text(120, /^tcp:\/\/[A-Za-z0-9.-]{1,100}:\d{1,5}$/),
  mlOpsPermissions: listOf(text(120, OWN_MESSAGE), 8, 40),
  mlOpsFeeAllowanceNgonka: ngonkaUpTo(100000000000n),          // at most 100 GNK
  gasPriceNgonka: number(0, 1000),
  feeStartGnk: number(0, 1000),
  checkedAgainst: shape({
    chain: text(30, /^v?[0-9][0-9A-Za-z.-]*$/), on: text(10, /^\d{4}-\d{2}-\d{2}$/), realRun: text(10, /^\d{4}-\d{2}-\d{2}$/),
    feeGroups: listOf(text(20, /^[a-z]{1,20}$/), 0, 10)
  }),
  compatUrl: oursOrOff, epochsUrl: oursOrOff, networkUrl: oursOrOff, governanceUrl: oursOrOff,
  capacityUrl: oursOrOff, usageUrl: oursOrOff, feesUrl: oursOrOff, checkupUrl: oursOrOff,
  checkupLocal: bool,
  h100Weight: number(50, 100000), devshardTokenPrice: number(1, 1000000),
  api: shape(Object.fromEntries(Object.keys(overridable.api).map((k) => [k, (v) => noDots(text(160, /^\/[A-Za-z0-9._\/-]{1,159}$/)(v))]))),
  requirements: shape({
    cudaMin: text(10, /^\d{1,3}\.\d{1,3}$/), cudaMain: text(10, /^\d{1,3}\.\d{1,3}$/), cudaFloor: text(10, /^\d{1,3}\.\d{1,3}$/),
    driverMain: number(300, 2000),
    networkNode: shape({ cpuCores: number(1, 1024), ramGB: number(1, 8192), diskGB: number(1, 1000000) }),
    mlNodeRamToVramRatio: number(0.1, 10)
  }),
  ports: shape({ public: listOf(number(1, 65535), 1, 20), internalOnly: listOf(number(1, 65535), 1, 20) }),
  hfHome: (v) => noDots(text(160, /^\/[A-Za-z0-9._\/-]{1,159}$/)(v)),
  modelRevisions: (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    const out = {};
    for (const k of Object.keys(v).slice(0, 60)) {
      if (/^[A-Za-z0-9._-]{1,80}\/[A-Za-z0-9._-]{1,120}$/.test(k) && typeof v[k] === "string" && /^[0-9a-f]{40}$/.test(v[k])) out[k] = v[k];
    }
    return out;
  },
  collateralBufferX: number(1, 10),
  setupNgonka: number(0, 10000000000),                         // at most 10 GNK
  setupTook: text(600),
  firstDayCostGnk: number(0, 1000),
  usageEndpoint: ourWebsite,
  useGonka: shape({ base: ourService, maxTokens: number(256, 65536), timeoutMs: number(10000, 1800000) }),
  docs: shape(Object.fromEntries(Object.keys(overridable.docs).map((k) => [k, link]))),
  // The release channel (src/update.js). A download is only ever one of GNOT's own release files, with its fingerprint.
  app: shape({
    latest: version, minSupported: version, notes: text(4000), urgent: bool,
    url: (v) => noDots(release(v)), installer: (v) => noDots(release(v)), sha256,
    mac: shape({
      latest: version, minSupported: version, notes: text(4000), urgent: bool,
      page: (v) => noDots(ours(v)) || link(v), arm64: build, x64: build
    })
  }),
  urgent: bool,
  // The Gonka Host Skill's own files (folder/program/gnot.js, "update"): each one named, with its fingerprint, from GNOT's own places.
  folder: shape({
    version, asOf: text(10, /^\d{4}-\d{2}-\d{2}$/), notes: text(4000),
    files: listOf(shape({ path: (v) => noDots(text(200, /^[\w.\-\/]{1,200}$/)(v)), url: (v) => noDots(ours(v)), sha256 }), 0, 3000)
  })
};
/** The manifest as it came, reduced to what it may set. Never throws. */
function acceptRemote(remote) {
  try { return shape(ACCEPT)(remote) || {}; } catch (_) { return {}; }
}

async function loadRemoteManifest() {
  if (!REMOTE_MANIFEST_URL) return merged;
  try {
    const res = await fetch(REMOTE_MANIFEST_URL, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const remote = await res.json();
      merged = deepMerge(JSON.parse(JSON.stringify(plain(overridable))), acceptRemote(remote));
      // What the manifest cannot set is the built-in value itself (the GPU classes hold patterns, which a copy would lose).
      merged.gpuClasses = overridable.gpuClasses;
      merged.curatedConfigs = overridable.curatedConfigs;
      merged.dnsProviders = overridable.dnsProviders;
    }
  } catch (e) {
    // Offline or manifest missing — built-in defaults are used.
  }
  return merged;
}
/** The built-in facts without the parts that are not plain data. */
function plain(o) { const { gpuClasses, ...rest } = o; return rest; }

/**
 * The manifest's `app` section read again, for an app that has been open a
 * while and looks for a release that came out since. Only the release
 * channel: the rest of the knowledge stays as it was loaded at the start.
 * Null when it cannot be read.
 */
async function fetchRemoteApp() {
  if (!REMOTE_MANIFEST_URL) return null;
  try {
    const res = await fetch(REMOTE_MANIFEST_URL, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) return null;
    const remote = await res.json();
    const app = acceptRemote({ app: remote && remote.app }).app;
    return app && Object.keys(app).length ? app : null;
  } catch (_) { return null; }
}

function deepMerge(base, over) {
  for (const k of Object.keys(over)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (over[k] && typeof over[k] === "object" && !Array.isArray(over[k]) &&
        base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) {
      base[k] = deepMerge(base[k], over[k]);
    } else {
      base[k] = over[k];
    }
  }
  return base;
}

/**
 * Read the daily comparison with the live network (scripts/check-chain.js).
 *
 * Two things come out of it. `compat` is what the app shows a person when the
 * network has moved past what this copy was checked against. And when Gonka's
 * permission list has changed, the comparison carries Gonka's own current list,
 * already accepted by the live chain in a dry run — the app takes it, so a
 * changed list mends itself within a day instead of breaking the grant step
 * until somebody publishes a fix.
 *
 * Kept apart from loadRemoteManifest on purpose: the comparison itself must
 * judge the app WITHOUT its own correction, or it would call a stale list fine
 * and the correction would vanish the next day.
 */
const COMPAT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

async function loadCompat() {
  if (!merged.compatUrl) return merged;
  try {
    // Short on purpose: this runs before the window opens.
    const res = await fetch(merged.compatUrl, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return merged;
    const c = await res.json();
    const age = Date.now() - Date.parse(c.asOf);
    if (!(age >= 0 && age < COMPAT_MAX_AGE_MS)) return merged;   // stale or undated: ignore it whole
    merged.compat = {
      ok: !!c.ok, asOf: c.asOf,
      chain: (c.chain && c.chain.version) || null,
      upgrade: (c.chain && c.chain.upgrade && c.chain.upgrade.name) || null,
      problems: (c.problems || []).map((p) => p.id)
    };
    // Only ever Gonka's own messages, and only a list of a believable size: a
    // permission to move coins must never arrive this way.
    const list = c.fix && c.fix.mlOpsPermissions;
    if (Array.isArray(list) && list.length >= 8 && list.length <= 40 && list.every((p) => OWN_MESSAGE.test(p))) {
      merged.mlOpsPermissions = list;
      merged.compat.listMended = true;
    }
  } catch (e) {
    // Offline or not published — the app goes on with what it has.
  }
  return merged;
}

function get() { return merged; }

module.exports = { get, loadRemoteManifest, loadCompat, fetchRemoteApp, REMOTE_MANIFEST_URL, _internal: { acceptRemote, deepMerge, settable: Object.keys(ACCEPT) } };
