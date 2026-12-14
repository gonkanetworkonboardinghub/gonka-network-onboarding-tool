/**
 * check-website-monitor.js — does the website's gnot-monitor function answer
 * what the app's Gonka Host Monitor/Vote/Optimize would?
 *
 *   node scripts/check-website-monitor.js           runs docs/website/gnot-monitor.js here
 *   node scripts/check-website-monitor.js <url>     asks the deployed function
 *
 * For the network, the proposals, the busiest host's page and one vote, it
 * compares the function's answer with the app's own src/services/monitor.js,
 * figure by figure. Balances and open tallies move, so a difference is read
 * again once before it counts. Exit 1 = they differ.
 */
const fs = require("fs");
const path = require("path");
const K = require("../src/knowledge");
const monitor = require("../src/services/monitor");

const url = process.argv[2];
const seeds = K.get().seedNodes;
// The notices of a node that exist only with the Checkup (attention() in src/services/monitor.js): never on the website.
const CHECKUP_ONLY = ["missing-now", "confirm-low", "remeasure-low"];

// The markets as a visitor's browser reads them and sends them with every question (read-markets.js is the app's gnkPrice).
let markets = null;
let handler = null;
async function ask(params) {
  if (!markets) markets = await require("../src/services/earnings").gnkPrice();
  const post = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...params, markets: markets.sources }) };
  if (url) {
    const res = await fetch(url, { ...post, signal: AbortSignal.timeout(120000) });
    const j = await res.json().catch(() => ({ error: `answered ${res.status} without JSON` }));
    if (j.error) throw new Error(`${params.view}: ${j.error}`);
    return j;
  }
  // Run the generated file here, with a stand-in for the website's Deno.serve.
  if (!handler) {
    globalThis.Deno = { serve: (h) => { handler = h; } };
    new Function(fs.readFileSync(path.join(__dirname, "..", "docs", "website", "gnot-monitor.js"), "utf8"))();
  }
  const res = await handler(new Request("https://example.test/functions/gnot-monitor", post));
  const j = await res.json();
  if (j.error) throw new Error(`${params.view}: ${j.error}`);
  return j;
}

// An epoch's start that is worked out from the pace of blocks moves by seconds between two reads.
const settled = (x) => x && JSON.stringify({ ...x, at: x.est ? "(estimated)" : x.at });
const pick = {
  network: (o) => ({
    epoch: o.epoch.index,
    hosts: o.hosts.map((h) => `${h.address} ${h.weight} ${h.gpus} ${h.lastReward} ${h.excluded}`),
    last: o.last && `${o.last.epoch} ${o.last.rewards} ${o.last.hosts} ${o.last.payout && o.last.payout.minted} ${o.last.payout && o.last.payout.paid}`,
    gpus: o.gpus && `${o.gpus.total} ${o.gpus.epoch} ${JSON.stringify(o.gpus.kinds)}`,
    models: o.models.map((m) => `${m.model} ${m.hosts}`),
    supply: o.supply, pool: o.communityPool,
    past: `${o.past.length} ${settled(o.past[o.past.length - 1])}`,
    capacity: `${o.capacity.length} ${settled(o.capacity[o.capacity.length - 1])}`
  }),
  votes: (g) => ({
    rules: g.rules, hosts: g.hosts, total: `${g.totalWeight} ${g.weightFrom}`,
    proposals: g.proposals.map((p) => `#${p.id} ${p.status} ${p.title} | ${p.does.join(",")} | ${JSON.stringify(p.pays)} | ${p.tally.yes} ${p.tally.no} ${p.tally.veto} ${p.tally.abstain} | ${p.turnout} ${p.voters}`),
    money: g.money && `${g.money.pool && g.money.pool.ngonka} ${g.money.govAccount && g.money.govAccount.ngonka}`
  }),
  node: (d) => ({
    standing: `${d.standing.known} ${d.standing.inEpoch} ${d.standing.weight} ${d.standing.place && d.standing.place.rank} ${d.standing.models.join(",")} ${d.standing.epochsCompleted}`,
    last: d.last && `${d.last.epoch} ${d.last.reward} ${d.last.requests} ${d.last.missed}`,
    totals: d.totals,
    history: d.history.map((l) => `${l.epoch} ${l.took} ${l.reward}`),
    money: `${d.money.balance} ${d.money.collateral} ${d.money.vesting.total} ${d.money.vesting.epochs} ${d.money.allowance && d.money.allowance.left}`,
    hardware: `${d.hardware.gpuCount} ${d.hardware.nodes.map((n) => n.id + ":" + n.status).join(",")}`,
    attention: d.attention.map((a) => a.code)
  })
};

function differences(name, a, b) {
  const out = [];
  for (const key of Object.keys(a)) {
    const x = JSON.stringify(a[key]), y = JSON.stringify(b[key]);
    if (x !== y) out.push(`${name}.${key}:\n    app      ${x.slice(0, 300)}\n    function ${String(y).slice(0, 300)}`);
  }
  return out;
}

(async () => {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const diffs = [];
    const siteNet = await ask({ view: "network" });
    const appNet = await monitor.networkOverview(seeds);
    diffs.push(...differences("network", pick.network(appNet), pick.network(siteNet)));
    console.log(`network: epoch ${siteNet.epoch.index}, ${siteNet.hosts.length} hosts, ${siteNet.gpus ? siteNet.gpus.total : "?"} GPUs, GNK $${siteNet.price && siteNet.price.usd}`);
    // The price: worked out from the markets sent, it is the app's to the cent.
    const appPrice = markets;
    const sitePrice = siteNet.price && siteNet.price.usd;
    if (appPrice.usd && !(sitePrice && Math.abs(sitePrice - appPrice.usd) / appPrice.usd < 0.0001)) diffs.push(`price: app ${appPrice.usd}, function ${sitePrice}`);
    const filled = ((siteNet.price && siteNet.price.sources) || []).filter((s) => s.readAt).map((s) => s.name);
    if (filled.length) diffs.push(`price: ${filled.join(", ")} taken from the published file, though the markets were sent`);
    const alone = await ask({ view: "price" });
    if (!(alone.price && alone.price.usd === sitePrice)) diffs.push(`view=price: ${alone.price && alone.price.usd}, the network's ${sitePrice}`);

    const siteGov = await ask({ view: "votes" });
    const appGov = await monitor.proposals(seeds);
    diffs.push(...differences("votes", pick.votes(appGov), pick.votes(siteGov)));
    const live = siteGov.proposals.filter((p) => p.status === "VOTING_PERIOD");
    console.log(`votes: ${siteGov.proposals.length} proposals, ${live.length} open`);

    const top = siteNet.hosts[0].address;
    const siteNode = await ask({ view: "node", address: top, epochs: 30 });
    const appNode = await monitor.overview(seeds, top, { epochs: 30 });
    // The website has no Checkup, on purpose, so the function can never raise the notices that come from it:
    // "missing-now", "confirm-low" and "remeasure-low", which in the app also take the place of the plain
    // "confirmation". Like is compared with like: the app's own attention() is asked again about the same reading
    // with the Checkup taken out, and that is what the function must say. Only those notices may differ between the
    // two; anything else the Checkup changes counts as a difference.
    const shown = appNode.attention.map((a) => a.code);
    const plain = monitor.attention({ ...appNode, checkup: null });
    const plainCodes = plain.map((a) => a.code);
    const fromCheckup = shown.filter((c) => !plainCodes.includes(c));
    const odd = [...fromCheckup.filter((c) => !CHECKUP_ONLY.includes(c)), ...plainCodes.filter((c) => !shown.includes(c) && c !== "confirmation")];
    if (odd.length) diffs.push(`node.attention: the Checkup changes more than its own notices: ${odd.join(", ")}`);
    if (fromCheckup.length) console.log(`node: the app's Checkup notices, not for the website: ${fromCheckup.join(", ")} (without the Checkup: ${plainCodes.join(", ") || "nothing"})`);
    diffs.push(...differences("node", pick.node({ ...appNode, attention: plain }), pick.node(siteNode)));
    console.log(`node ${top.slice(0, 12)}…: in epoch ${siteNode.standing.inEpoch}, last reward ${siteNode.last && siteNode.last.reward}, ${siteNode.hardware.gpuCount} GPUs`);

    const id = (live[0] || siteGov.proposals[0]).id;
    const siteVote = await ask({ view: "vote", id, address: top });
    const appVote = await monitor.voteOf(seeds, id, top);
    if (siteVote.vote !== appVote) diffs.push(`vote #${id}: app ${appVote}, function ${siteVote.vote}`);
    console.log(`vote on #${id}: ${siteVote.vote}`);
    // Whether each host answers: every host in the epoch has an answer, and the node seen down here is down there too.
    const siteAns = await ask({ view: "answers" });
    const hostsNow = (siteNet.hosts || []).map((h) => h.address);
    const missing = hostsNow.filter((a) => !(a in siteAns.answers));
    if (missing.length) diffs.push(`answers: no answer for ${missing.length} host(s)`);
    const down = Object.keys(siteAns.answers).filter((a) => siteAns.answers[a] === false);
    for (const a of down) { const h = siteNet.hosts.find((x) => x.address === a); if (h && (await monitor.answers(h.url)) !== false) diffs.push(`answers: ${a} down in the function, up in the app`); }
    console.log(`answers: ${Object.values(siteAns.answers).filter((v) => v === true).length} answer, ${down.length} do not${down.length ? " (" + down.map((a) => a.slice(0, 14)).join(", ") + ")" : ""}`);
    // The statuses the function saw, so a gateway answering in a node's place shows.
    const seen = {};
    for (const v of Object.values(siteAns.status || {})) seen[v === null ? "none" : v] = (seen[v === null ? "none" : v] || 0) + 1;
    console.log("answers, HTTP status seen:", JSON.stringify(seen));
    // A host this computer cannot reach must not be "answering" there.
    for (const h of siteNet.hosts) if (siteAns.answers[h.address] === true && (await monitor.answers(h.url)) === false) diffs.push(`answers: ${h.address} answers in the function (status ${(siteAns.status || {})[h.address]}), not here`);

    if (!diffs.length) { console.log(`${url ? "deployed function" : "generated function, run here"}: same as the app, figure for figure`); return; }
    if (attempt === 2) { console.log("DIFFERENT:\n  " + diffs.join("\n  ")); process.exitCode = 1; return; }
    console.log(`${diffs.length} differences on the first read; reading again in case something moved in between…`);
  }
})().catch((e) => { console.error("FAILED: " + e.message); process.exitCode = 1; });
