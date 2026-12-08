/**
 * check-epoch-list.js — "is this node in the epoch?" is answered right at every moment, also in the half hour after a
 * Proof of Compute. No network: Gonka's nodes are stood in for.
 *
 *   node scripts/check-epoch-list.js
 *
 * What it guards: on 29 November 2026 a node that had just joined epoch 474 was told "not in this epoch", because the
 * network's "current" list was still epoch 473's for about 35 minutes after the Proof of Compute. The newest epoch's
 * list is now asked for by its number as soon as it exists; before that, the answer is "being counted", never "out".
 * And a say handed to a host that left counts as no choice, in the reminders and in the Checkup alike.
 */
const path = require("path");
const root = path.join(__dirname, "..");

let passed = 0, failed = 0;
const check = (name, ok, got) => { if (ok) passed++; else { failed++; console.log("FAILED: " + name + (got !== undefined ? "   got: " + JSON.stringify(got) : "")); } };

const OLD = "gonka1oldhost000000000000000000000000000000", NEW = "gonka1newnode000000000000000000000000000000", GONE = "gonka1gonehost00000000000000000000000000000";
const part = (index, weight, models) => ({ index, weight, models, inference_url: "http://" + index + ":8000", ml_nodes: [{ ml_nodes: [{ node_id: "node1", poc_weight: weight * 3 }] }] });
const list = (epoch, hosts) => ({ active_participants: { epoch_id: epoch, epoch_group_id: epoch, participants: hosts } });

/** One moment on a stand-in network. `height` says where the chain is; the stages are those of epoch 474. */
function network({ height, currentEpoch, madeList }) {
  const asked = [];
  const stages = { epoch_index: 474, poc_start: 7306689, poc_validation_end: 7306969, set_new_validators: 7307089, claim_money: 7307090, next_poc_start: 7322080 };
  const answers = (url) => {
    const p = url.replace(/^https?:\/\/[^/]+/, "");
    asked.push(p);
    if (p === "/v1/epochs/current/participants") return currentEpoch === 474 ? list(474, [part(OLD, 100, ["A", "B"]), part(NEW, 10, ["A"])]) : list(473, [part(OLD, 100, ["A", "B"]), part(GONE, 50, ["B"])]);
    if (p === "/api/v1/epochs/latest") return { phase: "Inference", block_height: height, latest_epoch: { index: 474 }, epoch_stages: stages, epoch_params: { epoch_length: 15391 } };
    if (p === "/v1/epochs/474/participants") return madeList ? list(474, [part(OLD, 100, ["A", "B"]), part(NEW, 10, ["A"])]) : 404;
    if (/excluded_participants/.test(p)) return { items: [] };
    if (/current_epoch_group_data/.test(p)) return { epoch_group_data: { epoch_index: currentEpoch, validation_weights: [{ member_address: OLD, weight: "100", confirmation_weight: "50" }], confirmation_weight_scales: [{ model_id: "A", effective_coefficient: { value: "3", exponent: -1 } }] } };
    return 404;
  };
  global.fetch = async (url) => { const a = answers(String(url)); return a === 404 ? { status: 404, ok: false, json: async () => null } : { status: 200, ok: true, json: async () => a }; };
  return asked;
}
const fresh = () => { for (const k of Object.keys(require.cache)) if (/services[\\/](monitor|netdata)\.js$|knowledge\.js$/.test(k)) delete require.cache[k]; return require(path.join(root, "src", "services", "monitor.js")); };
const SEEDS = ["http://one.example:8000", "http://two.example:8000"];

(async () => {
  // 1. During the Proof of Compute: the new epoch's list is not made yet.
  let asked = network({ height: 7306800, currentEpoch: 473, madeList: false });
  let m = await fresh().members(SEEDS);
  check("while a Proof of Compute is counted, the list read is still the last epoch's", m.epoch === 473 && m.hosts.length === 2, m.epoch);
  check("…and it says which epoch is being counted and from which block its list exists", m.counting && m.counting.epoch === 474 && m.counting.listMadeAt === 7306969, m.counting);
  check("…and the list is not asked for before it can exist", !asked.includes("/v1/epochs/474/participants"), asked);

  // 2. The moment of the real mistake: the new list is made, "current" still names the old one.
  asked = network({ height: 7307079, currentEpoch: 473, madeList: true });
  m = await fresh().members(SEEDS);
  check("once the new epoch's list is made it is read by the epoch's number, though \"current\" still names the old one", m.epoch === 474 && m.hosts.some((h) => h.address === NEW), [m.epoch, m.hosts.map((h) => h.address)]);
  check("…so a node that has just joined is in the epoch", !!m.hosts.find((h) => h.address === NEW) && !m.counting, m.counting);
  check("…and weights confirmed in the last epoch are not hung on the new one", m.hosts.every((h) => h.confirmed === undefined) && Object.keys(m.rates).length === 0, [m.hosts.map((h) => h.confirmed), m.rates]);
  check("the list as it was read is handed on, for the Checkup to use the same one", Array.isArray(m.participants) && m.participants.length === 2);

  // 3. After the change-over: one reading, nothing extra.
  asked = network({ height: 7307200, currentEpoch: 474, madeList: true });
  m = await fresh().members(SEEDS);
  check("after the change-over \"current\" is the new epoch and nothing more is asked", m.epoch === 474 && !asked.includes("/v1/epochs/474/participants") && !m.counting, asked);
  check("…with this epoch's own confirmed weights and rates", m.hosts.find((h) => h.address === OLD).confirmed === 0.5 && Math.abs(m.rates.A - 0.3) < 1e-9, [m.hosts[0].confirmed, m.rates]);

  // 3b. The app's own reading of the list (netdata.js, used by its setup pages) follows the same rule.
  for (const k of Object.keys(require.cache)) if (/services[\/]netdata\.js$/.test(k)) delete require.cache[k];
  const N0 = require(path.join(root, "src", "services", "netdata.js"));
  network({ height: 7307079, currentEpoch: 473, madeList: true });
  let ep = await N0.epochParticipants(SEEDS[0]);
  check("the app's reading takes the new epoch's list as soon as it is made", ep.active_participants.epoch_id === 474 && ep.active_participants.participants.some((p) => p.index === NEW), ep.active_participants.epoch_id);
  network({ height: 7306800, currentEpoch: 473, madeList: false });
  ep = await N0.epochParticipants(SEEDS[0]);
  check("…and the last epoch's while the new one does not exist yet", ep.active_participants.epoch_id === 473);
  network({ height: 7307200, currentEpoch: 474, madeList: true });
  ep = await N0.epochParticipants(SEEDS[0]);
  check("…and \"current\" once the network has changed over", ep.active_participants.epoch_id === 474);

  // 4. What a choice for a model a node does not run really costs.
  const M = fresh();
  const hosts = [{ address: OLD, models: ["A", "B"] }, { address: NEW, models: ["A"] }];
  const rates = { delegate: 0.05, refuse: 0.1, none: 0.15 };
  const cost = (delegations, refusals = []) => M.choiceCost({ counted: ["A", "B", "C"], rates, runs: ["A"], delegations, refusals, hosts });
  check("a say handed to a host that runs the model costs the low rate", cost([{ model: "B", to: OLD }])[0].mode === "delegate" && cost([{ model: "B", to: OLD }])[0].rate === 0.05);
  const lapsed = cost([{ model: "B", to: GONE }])[0];
  check("handed to a host that is not in the epoch, it is lapsed and costs what no choice costs", lapsed.mode === "lapsed" && lapsed.rate === 0.15 && lapsed.to === GONE, lapsed);
  check("…the same when the host is there and no longer runs that model", cost([{ model: "B", to: NEW }])[0].mode === "lapsed");
  check("a refusal costs the middle rate, no choice the highest, and its own model is not on the list", (() => { const c = cost([], [{ model: "B" }]); return c.length === 2 && c[0].mode === "refuse" && c[0].rate === 0.1 && c[1].model === "C" && c[1].mode === "none" && c[1].rate === 0.15; })(), cost([], [{ model: "B" }]));

  // 5. The reminders say what to do, and whose step it is.
  const Words = require(path.join(root, "folder", "program", "words.js"));
  const pct = (x, d = 0) => (Number(x) * 100).toLocaleString("en", { maximumFractionDigits: d }) + "%";
  const N = require(path.join(root, "folder", "program", "notices.js"))({ Words, pct, when: (ms) => new Date(ms).toISOString(), span: (ms) => Math.round(ms / 60000) + "m" });
  const view = (standing, attention) => ({ address: NEW, epoch: { index: 474, list: 474, secondsToNextPoc: 3600 }, standing, attention, checkup: { todo: [] } });
  const said = N.forNode(view({ inEpoch: true }, [{ level: "warn", code: "choice-lapsed", model: "org/B", to: GONE, pays: 0.15, instead: 0.05 }, { level: "bad", code: "no-answer", url: "http://x:8000" }]), { suggest: { "org/B": { to: OLD, why: "steady" } } });
  check("the worst comes first", said[0].code === "no-answer" && said[0].level === 2, said.map((n) => n.code));
  const lap = said.find((n) => n.code === "choice-lapsed");
  check("a lapsed choice says what it costs", lap && /15%/.test(lap.text) && /5%/.test(lap.text) && lap.text.includes(GONE), lap && lap.text);
  check("…names the host to change to, and that the step is the person's own", lap && lap.todo.includes(OLD) && /terminal window of their own/.test(lap.todo) && /gnot node choices set/.test(lap.todo), lap && lap.todo);
  check("every reminder names a next step", said.every((n) => n.todo && n.todo.length > 20));
  check("a reminder never tells an AI to run a step that is the person's", !said.some((n) => /(^|[^a-z])run `?gnot (node sign|node choices set|vote|wallet)/i.test(n.todo.replace(/the person runs/g, ""))), said.map((n) => n.todo));
  const counting = N.standingLine(view({ inEpoch: false, counting: { epoch: 475, listInSeconds: 600 } }, []));
  check("while the next epoch is counted, nobody is told \"out\" of it", /not in epoch 474/.test(counting) && /Epoch 475 had its Proof of Compute/.test(counting) && /nobody can say/.test(counting), counting);
  check("a node on the list is simply in", N.standingLine(view({ inEpoch: true }, [])) === "in epoch 474");
  const M2 = fresh();
  check("\"not in the epoch\" is not raised while the list is still being made", !M2.attention({ standing: { known: true, inEpoch: false, counting: { epoch: 475 } }, hardware: { nodes: [] }, money: { allowance: { limited: false }, balance: 1e9 }, epoch: {}, last: null }).some((a) => a.code === "not-in-epoch"));
  check("…and is, once it is made and the node is not on it", M2.attention({ standing: { known: true, inEpoch: false, counting: null }, hardware: { nodes: [] }, money: { allowance: { limited: false }, balance: 1e9 }, epoch: {}, last: null }).some((a) => a.code === "not-in-epoch"));
  check("a lapsed choice is raised from the node's own page", M2.attention({ standing: { known: true, inEpoch: true }, hardware: { nodes: [] }, money: { allowance: { limited: false }, balance: 1e9 }, epoch: { list: 474 }, last: null, choices: { rates, list: [lapsed] } }).some((a) => a.code === "choice-lapsed" && a.pays === 0.15 && a.instead === 0.05));

  console.log(`check-epoch-list: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("check-epoch-list stopped: " + e.stack); process.exit(1); });
