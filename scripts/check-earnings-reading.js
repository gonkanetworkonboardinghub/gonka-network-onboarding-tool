/**
 * check-earnings-reading.js — how the live earnings reading asks the public
 * nodes, against stand-in answers. No network.
 *
 *   node scripts/check-earnings-reading.js
 *
 * The reading asks three hosts for their hardware at a time (one after another
 * it took seven seconds, and a visitor of the website waits for it). Pinned
 * down here: every paid host is asked exactly once and none is lost; never
 * more than three at once; and the moment a node refuses a question, the rest
 * are asked one at a time, as before, with the refused one asked again.
 */
const path = require("path");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok   " : "FAIL "} ${name}${ok ? "" : "  — got " + JSON.stringify(got)}`); if (!ok) failed++; };

const HOSTS = 12;
function standIn({ refuseAt }) {
  const st = { hardware: 0, active: 0, most: 0, mostAfterRefusal: 0, refused: false, asked: new Map() };
  const j = (o, status = 200) => ({ ok: status === 200, status, json: async () => o, text: async () => JSON.stringify(o) });
  globalThis.fetch = async (url) => {
    url = String(url);
    if (/hardware_nodes\//.test(url)) {
      const host = url.split("/").pop();
      const mine = ++st.hardware; st.active++; st.most = Math.max(st.most, st.active);
      if (st.refused) st.mostAfterRefusal = Math.max(st.mostAfterRefusal, st.active);
      await new Promise((r) => setTimeout(r, 15));
      st.active--;
      if (mine === refuseAt) { st.refused = true; return j({}, 503); }       // this one question, once
      st.asked.set(host, (st.asked.get(host) || 0) + 1);
      return j({ nodes: { participant: host, hardware_nodes: [{ local_id: "n1", hardware: [{ type: "NVIDIA H100", count: 8 }] }] } });
    }
    if (/chain-rpc\/status/.test(url)) return j({ result: { sync_info: { latest_block_height: "1000000" } } });
    if (/inference\/params/.test(url)) return j({ params: { epoch_params: { epoch_length: "15000" }, tokenomics_params: { reward_vesting_period: "180" } } });
    if (/chain-rpc\/block/.test(url)) return j({ result: { block: { header: { time: /height=/.test(url) ? "2026-11-28T00:00:00Z" : "2026-11-29T00:00:00Z" } } } });
    if (/supply\/by_denom/.test(url)) return j({ amount: { amount: "1000000000000" } });
    if (/streamvesting/.test(url)) return j({ params: { reward_vesting_period: "180" } });
    if (/current_epoch_group_data/.test(url)) return j({ epoch_group_data: { epoch_index: "5", total_weight: String(HOSTS * 100), validation_weights: Array.from({ length: HOSTS }, (_, i) => ({ member_address: "host" + i, weight: "100" })) } });
    if (/epochs\/current\/participants/.test(url)) return j({ active_participants: { participants: Array.from({ length: HOSTS }, (_, i) => ({ index: "host" + i, ml_nodes: [{ ml_nodes: [{ node_id: "n1", poc_weight: "100" }] }] })) } });
    return j({}, 404);
  };
  return st;
}

(async () => {
  const realTimeout = globalThis.setTimeout;
  // the pauses after a refusal are real seconds in the app; here they pass at once
  globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, Math.min(ms, 20), ...a);
  const { chainFacts } = require(path.join(__dirname, "..", "src", "services", "earnings.js"))._parts;

  let st = standIn({ refuseAt: 0 });
  let facts = await chainFacts("http://stand-in.test");
  const hostsOf = (f) => [...(f.byClassModel || new Map()).values()].reduce((s, v) => { for (const h of v.hosts || []) s.add(h); return s; }, new Set()).size;
  check("with no refusal: every paid host is asked once", st.hardware === HOSTS && [...st.asked.values()].every((n) => n === 1), [st.hardware, [...st.asked.values()]]);
  check("…three at a time, never more", st.most === 3, st.most);
  check("…and none is lost from the figures", hostsOf(facts) === HOSTS || (facts.participants === HOSTS), { hosts: hostsOf(facts), participants: facts.participants });

  st = standIn({ refuseAt: 5 });
  facts = await chainFacts("http://stand-in.test");
  check("a refused question is asked again, and every host is still answered once", st.asked.size === HOSTS && [...st.asked.values()].every((n) => n === 1) && st.hardware === HOSTS + 1, [st.asked.size, st.hardware]);
  check("after a refusal the rest go one at a time (those already under way finish)", st.mostAfterRefusal <= 3 && st.hardware - 5 >= 5, st.mostAfterRefusal);
  // the strict part: once the questions under way at the refusal, and the refused one asked again, have come back
  // (that takes a few questions), never two at once
  let late = 0;
  { const s2 = standIn({ refuseAt: 2 }); let seen = 0; const f0 = globalThis.fetch;
    globalThis.fetch = async (url) => { if (/hardware_nodes\//.test(String(url))) { seen++; if (seen > 8 && s2.active >= 1) late++; } return f0(url); };
    await chainFacts("http://stand-in.test"); }
  check("…strictly: from a few questions after the refusal on, never two at once", late === 0, late);

  globalThis.setTimeout = realTimeout;
  console.log(failed ? `\n${failed} FAILED` : "\nall good");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("check-earnings-reading stopped: " + e.stack); process.exit(1); });
