/**
 * build-website-rentals.js — write the website's "gnot-rentals" function
 * from the app's own code.
 *
 *   node scripts/build-website-rentals.js [outfile]
 *
 * The website's Mine or buy page shows what the app's Mine-or-buy panel
 * shows: what each rig earns, and what renting one costs at each provider. A
 * web page cannot ask the Gonka nodes (plain http, which a secure page may not
 * call) or Spheron (it answers an error to requests from another website), so
 * the page asks this server function, which can. It must work everything out
 * exactly as the app does, so it is not written by hand: this puts the app's
 * src/services/earnings.js, netdata.js and rentals.js in it whole, unchanged,
 * and works the figures out live from the network, with the same ten-minute
 * reading the app keeps. Change the app's code, run this again, and paste the
 * new file into the website.
 *
 * Two things the website's server cannot always have, and what stands in:
 *   - GNK price: markets limit how often one address may ask, and this server
 *     shares its address with many other websites. So the page reads the
 *     markets in the visitor's browser, as the app reads them from the user's
 *     computer (read-markets.js), and sends them as "markets". A market the
 *     browser could not read is taken from this server's own reading, and
 *     else from the data job's last reading of it (earnings.json;
 *     scripts/website-price.js), and the middle of all four is taken, as the app.
 *   - Gonka's setup files: GitHub's API also limits a shared address. When it
 *     will not list them, the setups the data job last listed stand in; and
 *     when that file comes from before a setup's GPU count was read whole, the
 *     setups as they were listed when this function was made
 *     (scripts/setups-as-made.json; "--list" reads them again).
 * Should the network not answer at all, the data job's last earnings.json is
 * answered, marked earningsLive: false.
 *
 * GET, or POST { markets } -> { asOf, providers, price, earningsAsOf, earningsLive, earnings }
 *   providers is the rentals comparison (as rentals.json); earnings is the
 *   app's earnings figures (as earnings.json), from the same reading. The
 *   network and the providers are read once a minute for every visitor; the
 *   price, and so every figure in dollars, is each visitor's own.
 */
const fs = require("fs");
const path = require("path");
const K = require("../src/knowledge");
const { priceCode } = require("./website-price");

const out = process.argv[2] || path.join(__dirname, "..", "docs", "website", "gnot-rentals.js");
const k = K.get();
// The website's platform refuses to save a function that names the app's own runtime, even in a line that can
// never run there. earnings.js has one such block: the app's own network requests, which it uses for SafeTrade.
// On the website that block always came to nothing, so it is written here as exactly that. Every other line of
// the three files goes in unchanged. Should the block not be found, this stops instead of guessing.
const APP_ONLY = /const appFetch = \(\(\) => \{\r?\n[^\n]*require\("electron"\)[^\n]*\n[^\n]*\n\}\)\(\);/;
const ON_SITE = "// On the website there is no app to borrow a request from: appFetch is null, and plain fetch is used.\nconst appFetch = null;";
const src = (file) => {
  const text = fs.readFileSync(path.join(__dirname, "..", "src", "services", file), "utf8").replace(/\r\n/g, "\n").trim();
  if (file !== "earnings.js") { if (/require\("electron"\)/.test(text)) throw new Error(file + " names the app's runtime: the website cannot save that"); return text; }
  if (!APP_ONLY.test(text)) throw new Error("earnings.js: the block with the app's own network requests was not found");
  const site = text.replace(APP_ONLY, ON_SITE);
  if (/require\("electron"\)/.test(site)) throw new Error("earnings.js still names the app's runtime");
  return site;
};
// What the three files read from knowledge.js, written as code so the patterns stay patterns.
const knowledge = `{
  seedNodes: ${JSON.stringify(k.seedNodes)},
  epochsUrl: ${JSON.stringify(k.epochsUrl)},
  repo: ${JSON.stringify(k.repo)},
  gpuClasses: [${k.gpuClasses.map((c) => `{ id: ${JSON.stringify(c.id)}, match: ${c.match.toString()} }`).join(", ")}],
  curatedConfigs: ${JSON.stringify(k.curatedConfigs)},
  requirements: ${JSON.stringify(k.requirements)},
  h100Weight: ${JSON.stringify(k.h100Weight)}
}`;
// Gonka's setup files as the app's code listed them last: node scripts/build-website-rentals.js --list
const AS_MADE = path.join(__dirname, "setups-as-made.json");
if (process.argv.includes("--list")) {
  require("../src/services/netdata").repoGpuConfigs().then((rows) => {
    if (!rows.length) throw new Error("no setup was listed");
    rows.sort((a, b) => (a.file + "|" + a.model).localeCompare(b.file + "|" + b.model));
    fs.writeFileSync(AS_MADE, "[\n" + rows.map((r) => "  " + JSON.stringify(r)).join(",\n") + "\n]\n");
    console.log(`${AS_MADE}: ${rows.length} setups`);
  }).catch((e) => { console.error("FAILED: " + e.message); process.exit(1); });
  return;
}
const asMade = JSON.parse(fs.readFileSync(AS_MADE, "utf8"));
const wrap = (name, file) => `const ${name} = (() => {
  const module = { exports: {} };
  const require = need;
${src(file)}
  return module.exports;
})();`;

const code = `// gnot-rentals — the website's live Mine or buy: what each rig earns and what renting one costs.
//
// GENERATED by scripts/build-website-rentals.js from the GNOT app's own code
// (src/services/earnings.js, netdata.js and rentals.js, whole and unchanged)
// in github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool, so the
// website works out every figure live, exactly as the app does. Do not edit
// it here: change the app's code, run the script again, and paste the new file.
//
// GET, or POST { markets } -> { asOf, providers, price, earningsAsOf, earningsLive, earnings }
//   markets: what the visitor's browser read of the GNK markets (read-markets.js),
//            [{ name, usd }]; the price is worked out from it, as the app's
//   earnings: what each rig earns (the same shape as earnings.json)
//   providers: what renting each rig costs, compared with those earnings

const EARNINGS_URL = ${JSON.stringify(k.epochsUrl.replace(/epochs\.json$/, "earnings.json"))};

// What the app knows about the network, as its knowledge.js has it.
const KNOWLEDGE = ${knowledge};
const modules = {};
const need = (name) => (name === "../knowledge" ? { get: () => KNOWLEDGE } : name === "./netdata" ? modules.netdata : {});

// ---- the app's src/services/netdata.js, as it is ----
${wrap("Netdata", "netdata.js")}
modules.netdata = Netdata;
// ---- the app's src/services/earnings.js, as it is ----
${wrap("Earnings", "earnings.js")}
// ---- the app's src/services/rentals.js, as it is ----
${wrap("Rentals", "rentals.js")}
// ---- end of the app's code ----

// The data job's last earnings.json: the price of each market that does not
// answer here, the setups when GitHub will not list them, and the whole
// answer should the network not answer at all. Read at most every ten minutes.
let published = { at: 0, f: null };
async function publishedEarnings() {
  if (!published.f || Date.now() - published.at > 10 * 60 * 1000) {
    try { published = { at: Date.now(), f: await (await fetch(EARNINGS_URL, { signal: AbortSignal.timeout(15000) })).json() }; }
    catch (_) { /* keep the last one */ }
  }
  return published.f;
}

${priceCode()}

// Gonka's setup files, from GitHub's API as the app reads them. GitHub limits
// how often one address may ask, so a listing is kept for an hour, and when
// none can be had the setups the data job last listed stand in.
//
// A data job from before 20 December 2026 read a setup's GPU count from one
// launch flag alone, so its file names setups for a single GPU that no model
// runs on. Its file carries no "setupsWhole" mark, and then the setups as they
// were listed when this function was made stand in instead.
const SETUPS_AS_MADE = [
${asMade.map((r) => "  " + JSON.stringify(r)).join(",\n")}
];
const listSetups = Netdata.repoGpuConfigs;
let setups = { at: 0, rows: null };
Netdata.repoGpuConfigs = async () => {
  if (setups.rows && Date.now() - setups.at < 60 * 60 * 1000) return setups.rows;
  try {
    const rows = await listSetups();
    if (rows.length) { setups = { at: Date.now(), rows }; return rows; }
  } catch (_) { /* refused or unreachable */ }
  if (setups.rows) return setups.rows;
  const f = await publishedEarnings();
  if (!f || !f.setupsWhole) return SETUPS_AS_MADE;
  return [...(f.configs || []).filter((c) => c.deployable !== false && !(c.copies > 1)), ...(f.noHosts || []).filter((c) => !(c.copies > 1))]
    .map((c) => ({ file: "published", gpuClass: c.gpuClass, model: c.model, gpuCount: c.gpuCount }));
};

/** The earnings, live from the first of Gonka's public nodes that answers, as the data job reads them. */
async function earningsNow() {
  let last = null;
  for (const seed of KNOWLEDGE.seedNodes) {
    try {
      const e = await Earnings.estimate(seed);
      if ((e.configs || []).length) return { e, live: true };
    } catch (err) { last = err; }
  }
  const f = await publishedEarnings();
  if (f) return { e: JSON.parse(JSON.stringify(f)), live: false };
  throw last || new Error("no Gonka node answered");
}

// The reading every visitor shares for a minute: the earnings, the data job's
// last file, and each provider's offers, read as Rentals.estimate reads them.
async function reading() {
  const [{ e, live }, pub] = await Promise.all([earningsNow(), publishedEarnings()]);
  const lists = [];
  for (const p of Rentals._parts.PROVIDERS) {
    const at = new Date().toISOString();
    try { lists.push({ p, at, list: await Rentals._parts.readFull(p) }); }
    catch (err) { lists.push({ p, at, error: err.message }); }
  }
  return { at: Date.now(), asOf: new Date().toISOString(), e, live, pub, lists };
}

// One visitor's answer: the shared reading, priced with what their browser read
// of the markets, and compared with each provider's offers as Rentals.estimate does.
function answer(r, browser) {
  const earnings = JSON.parse(JSON.stringify(r.e));
  const pub = r.pub;
  // The price as the app has it: the middle of the markets; each one the
  // browser could not read from this server's own reading, else the data job's.
  const price = priceFrom(browser, r.live ? earnings.price : null, pub && pub.price && { ...pub.price, asOf: pub.asOf });
  earnings.price = price;
  for (const c of earnings.configs || []) {
    c.usdPerDay = price.usd ? c.gnkPerDay * price.usd : null;
    c.breakEvenPerHour = price.usd ? c.usdPerDay / 24 : null;
  }
  // Setups the network does not pay for: named as the data job last named them when GitHub would not list the setups.
  if (!(earnings.withoutData || []).length && pub && setups.rows === null) earnings.withoutData = pub.withoutData || [];
  const providers = r.lists.map(({ p, at, list, error }) => error
    ? { id: p.id, name: p.name, site: p.site, catalog: p.catalog || p.site, at, offers: 0, error, servers: [], rows: [] }
    : { id: p.id, name: p.name, site: p.site, catalog: p.catalog || p.site, at, offers: list.length, error: null,
        servers: Rentals.servers(earnings, list), rows: Rentals.compare(earnings, list) });
  return JSON.stringify({ asOf: r.asOf, providers, price, earningsAsOf: earnings.asOf, earningsLive: r.live, earnings });
}

let kept = null, pending = null;
Deno.serve(async (req) => {
  const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Cache-Control": "public, max-age=60" };
  if (req.method === "OPTIONS") return new Response(null, { headers });
  let body = {};
  if (req.method === "POST") { try { body = await req.json(); } catch (_) { /* no body */ } }
  try {
    // One reading a minute; visitors asking at the same moment share it. A visitor never gets figures that were not
    // read live while a public node answers: the first one after a quiet spell waits for the reading (about three
    // seconds since the reading asks three hosts at a time; it was about ten). Answering with the data job's last
    // file instead was tried on Nov 29, 2026 and taken back the same day: that file is hours old more often than
    // not, and here a reading started after an answer was sent never finishes.
    if (!kept || Date.now() - kept.at >= 60 * 1000) {
      if (!pending) pending = reading().finally(() => { pending = null; });
      try { kept = await pending; } catch (e) { if (!kept) throw e; /* the last reading stands */ }
    }
    return new Response(answer(kept, marketsFrom(body)), { headers });
  } catch (e) {
    return new Response(JSON.stringify({ error: String((e && e.message) || e) }), { status: 502, headers });
  }
});
`;

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, code);
new (require("vm").Script)(code);   // it must at least parse
console.log(`${out}: ${code.split("\n").length} lines`);
