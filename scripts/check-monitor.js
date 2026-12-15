/**
 * check-monitor.js — the figures Gonka Host Monitor/Vote/Optimize shows, and how it asks.
 *
 *   node scripts/check-monitor.js
 *
 * A host will act on what this tool says about their node, so each figure is
 * pinned down here against made-up network answers with known results:
 *
 *   - one epoch's line: reward, share, place among the hosts, and the middle
 *     ("typical") host it is compared with — and the difference between an
 *     epoch the node sat out and one that could not be read;
 *   - the whole picture, and the list of things worth a look: each warning
 *     appears when it should and not otherwise;
 *   - proposals: the yes share, the turnout, what is being asked for;
 *   - the list of watched nodes: nothing but real addresses is ever saved;
 *   - the asking itself, against small stand-in nodes on this computer: a node
 *     that fails is passed over, one that says "slow down" is waited for, a
 *     missing record is an answer and not a failure.
 *
 * No Electron, no Gonka node, no key, no money.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const M = require("../src/services/monitor");
const { median, place, epochLine, tidyProposal, askedIn, ask, unpackEpochs } = M._internal;

let failed = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (name, got, want) => {
  const ok = typeof want === "function" ? !!want(got) : same(got, want);
  console.log(`${ok ? "ok   " : "FAIL "} ${name}${ok ? "" : "  — got " + JSON.stringify(got) + (typeof want === "function" ? "" : ", wanted " + JSON.stringify(want))}`);
  if (!ok) failed++;
};
const near = (x) => (got) => Math.abs(got - x) < 1e-9;

const ME = "gonka1" + "a".repeat(38), B = "gonka1" + "c".repeat(38), C = "gonka1" + "d".repeat(38), D = "gonka1" + "e".repeat(38);
const row = (address, rewarded, requests, missed, validated, invalidated, claimed = true) =>
  ({ address, rewarded, earned: 0, burned: 0, requests, missed, validated, invalidated, claimed });

(async () => {
  /* ---- small sums ---- */
  check("middle of an odd list", median([5, 1, 3]), 3);
  check("middle of an even list", median([4, 1, 3, 2]), 2.5);
  check("middle of nothing", median([]), null);
  check("place among others", place([{ address: ME, w: 5 }, { address: B, w: 9 }, { address: C, w: 1 }], "w", ME), { rank: 2, of: 3 });
  check("ties share the better place", place([{ address: ME, w: 5 }, { address: B, w: 5 }, { address: C, w: 9 }], "w", ME), { rank: 2, of: 3 });
  check("not in the list: no place", place([{ address: B, w: 5 }], "w", ME), null);

  /* ---- one epoch ---- */
  const rows = [row(ME, 400e9, 90, 10, 80, 20), row(B, 300e9, 198, 2, 99, 1), row(C, 200e9, 100, 0, 50, 0), row(D, 100e9, 97, 3, 0, 0)];
  const l = epochLine(7, rows, ME);
  check("took part", [l.took, l.epoch, l.hosts], [true, 7, 4]);
  check("reward as the chain has it", l.reward, 400e9);
  check("share of all rewards", l.rewardShare, near(0.4));
  check("first by reward", l.rewardPlace, { rank: 1, of: 4 });
  check("missed share: 10 of 100 given", l.missedShare, near(0.1));
  check("judged-wrong share: 20 of 100 checked", l.invalidShare, near(0.2));
  check("a typical host's missed share is the middle one", l.typicalMissedShare, near((0.01 + 0.03) / 2));
  check("…and a host nobody checked is left out of the judged-wrong middle", l.typicalInvalidShare, near(0.01));
  check("sat the epoch out", epochLine(7, rows, "gonka1" + "f".repeat(38)), { epoch: 7, took: false, hosts: 4 });
  check("epoch that could not be read is not 'sat out'", epochLine(7, null, ME), { epoch: 7, took: false, unknown: true, hosts: 0 });
  check("no requests at all: nothing missed", epochLine(7, [row(ME, 1, 0, 0, 0, 0)], ME).missedShare, 0);

  /* ---- the whole picture ---- */
  const now = { index: 10, phase: "Inference", height: 1500, secPerBlock: 5, pocStart: 1000, nextPocStart: 2000, epochBlocks: 1000, confirmationPocActive: false };
  const member = (address, weight) => ({ address, weight, models: ["org/Model-A"], url: "", nodes: [{ id: "n1", pocWeight: weight }], votingPower: weight });
  const healthyRaw = () => ({
    address: ME,
    record: { participant: { status: "ACTIVE", epochs_completed: 4, join_time: "1791143840304", inference_url: "http://x", current_epoch_stats: { inference_count: "5", missed_requests: "0", validated_inferences: "5", invalidated_inferences: "0", confirmationPoCRatio: { value: "1", exponent: 0 } } } },
    hardware: { nodes: { hardware_nodes: [{ local_id: "n1", status: "INFERENCE", models: ["org/Model-A"], hardware: [{ type: "NVIDIA H100 | 80GB", count: 4 }], version: "v3" }] } },
    delegation: { delegations: [{ model_id: "org/Model-B", delegate_to: B }], refusals: [], intents: [] },
    maintenance: {}, credit: { credit_blocks: "0" },
    collateral: { amount: { denom: "ngonka", amount: "500000000" } }, unbonding: { unbondings: [] },
    balance: { balances: [{ denom: "ngonka", amount: "3000000000" }] },
    allowances: { allowances: [{ grantee: B, allowance: { spend_limit: [{ denom: "ngonka", amount: "9000000000" }], expiration: "2027-10-04T00:00:00Z" } }] },
    recipient: ME, schedule: { vesting_schedule: { epoch_amounts: [{ coins: [{ denom: "ngonka", amount: "10" }] }, { coins: [{ denom: "ngonka", amount: "20" }] }, { coins: [] }] } },
    recipientBalance: { balances: [{ denom: "ngonka", amount: "3000000000" }] },
    estimate: { settle_amount: { reward_coins: "123" } }
  });
  const mem = () => ({ epoch: 10, hosts: [member(ME, 300), member(B, 600), member(C, 100)], excluded: [] });
  const quiet = [row(ME, 400e9, 99, 1, 99, 1), row(B, 300e9, 99, 1, 99, 1), row(C, 200e9, 99, 1, 99, 1)];
  const hist = () => [{ epoch: 8, rows: null }, { epoch: 9, rows: quiet }];
  const view = (change = {}) => {
    const input = { address: ME, now: { ...now, ...(change.now || {}) }, mem: mem(), hist: hist(), raw: healthyRaw() };
    if (change.raw) change.raw(input.raw);
    if (change.mem) change.mem(input.mem);
    if (change.hist) input.hist = change.hist;
    const v = M.summarise(input);
    if (change.view) change.view(v);
    v.attention = M.attention(v);
    return v;
  };
  const codes = (v) => v.attention.map((a) => a.code);

  const v = view();
  check("in the epoch, with its share and place", [v.standing.inEpoch, v.standing.weight, v.standing.place], [true, 300, { rank: 2, of: 3 }]);
  check("share of the network's weight", v.standing.share, near(0.3));
  check("time to the next Proof of Compute: 500 blocks at 5 s", v.epoch.secondsToNextPoc, 2500);
  check("halfway through the epoch", v.epoch.progress, near(0.5));
  check("the network's estimate for this epoch", v.now.estimate, 123);
  check("last finished epoch is the newest one that could be read", v.last.epoch, 9);
  check("an unread epoch is counted as unread, not as zero", [v.totals.epochs, v.totals.of, v.totals.unknown, v.totals.reward], [1, 2, 1, 400e9]);
  check("hardware: one machine, four GPUs, working", [v.hardware.nodes.length, v.hardware.gpuCount, v.hardware.working, v.hardware.gpuKinds], [1, 4, 1, { "NVIDIA H100": 4 }]);
  check("money: wallet, collateral, allowance left", [v.money.balance, v.money.collateral, v.money.allowance.left, v.money.allowance.limited], [3e9, 5e8, 9e9, true]);
  check("still to arrive: the stream added up", [v.money.vesting.total, v.money.vesting.epochs, v.money.vesting.next7], [30, 3, 30]);
  check("delegations as the chain lists them", v.poc.delegations, [{ model: "org/Model-B", to: B }]);
  check("a healthy node: nothing needs a look", codes(v), []);

  check("left out of the epoch, with the reason", view({ mem: (m) => { m.hosts = m.hosts.filter((h) => h.address !== ME); m.excluded = [{ address: ME, reason: "failed_confirmation_poc", height: 9 }]; } }).attention[0],
    { level: "bad", code: "excluded", reason: "failed_confirmation_poc" });
  check("registered but not in the epoch", codes(view({ mem: (m) => { m.hosts = m.hosts.filter((h) => h.address !== ME); } }))[0], "not-in-epoch");
  const FAR = { nextPocStart: 1500 + 4 * 720 };      // four hours to the next Proof of Compute
  check("a machine that is not working", view({ now: FAR, raw: (r) => { r.hardware.nodes.hardware_nodes.push({ local_id: "n2", status: "FAILED", models: [], hardware: [] }); } }).attention[0],
    { level: "warn", code: "machines-down", machines: [{ id: "n2", status: "FAILED" }], of: 2 });
  /* ---- seen coming: the Proof of Compute, and the re-measurements ---- */
  const oneDown = (r) => { r.hardware.nodes.hardware_nodes.push({ local_id: "n2", status: "FAILED", models: [], hardware: [] }); };
  const soon = view({ raw: oneDown }).attention[0];                                    // 2,500 seconds to go
  check("under three hours before the Proof of Compute, a machine that is not working is a notice of its own", [soon.level, soon.code, soon.notify, soon.seconds, soon.machines, soon.of],
    ["bad", "poc-soon", true, 2500, [{ id: "n2", status: "FAILED" }], 2]);
  check("…said in place of the plain line, not beside it", codes(view({ raw: oneDown })), ["poc-soon"]);
  check("…and with three hours and a minute to go it is the plain line still", codes(view({ now: { nextPocStart: 1500 + 2172 }, raw: oneDown })), ["machines-down"]);
  check("every machine working: nothing is said before the Proof of Compute", codes(view()), []);
  check("the mark of a list of machines does not depend on their order", [M._internal.sigOf(["b", "a"]) === M._internal.sigOf(["a", "b"]), M._internal.sigOf(["a"]) === M._internal.sigOf(["a", "b"])], [true, false]);
  const again = (events, flagged, confirmed = 0.9) => ({ epoch: 10, running: 0, confirmed, events, machines: 4, flagged, unknown: [], worst: 0 });
  const ev = (n, height, low, none) => ({ n, height, at: "2026-12-02T10:00:00.000Z", atEst: false, judged: true, held: 4 - low - none, low, kept: 0, none, unknown: 0, short: 0 });
  const lowOne = again([ev(1, 100, 0, 0), ev(2, 200, 1, 1)], [{ id: "m1", w: 10, got: [{ state: "held", rel: 1 }, { state: "low", rel: 0.4 }] }, { id: "m2", w: 10, got: [{ state: "held", rel: 1 }, { state: "none" }] }]);
  const told = view({ view: (v) => { v.checkup = { now: null, remeasured: lowOne }; } }).attention.find((a) => a.code === "remeasure-low");
  check("the newest re-measurement found machines low: which, when, and the weight confirmed so far", [told.level, told.notify, told.sig, told.n, told.low, told.none, told.of, told.confirmed], ["warn", true, "200", 2, ["m1"], ["m2"], 4, 0.9]);
  const listedAs = (a, b) => M._internal.lowAgain(again([ev(1, 100, 1, 1)], [{ id: "m1", w: 10, got: [{ state: "low", rel: 0.4, said: a }] }, { id: "m2", w: 10, got: [{ state: "none", said: b }] }])).listed;
  check("what the node reported about those machines then is said when it is the same for all of them, and not \"proving\"", [listedAs("FAILED", "FAILED"), listedAs("FAILED", "STOPPED"), listedAs("POC", "POC"), listedAs(undefined, undefined)], ["FAILED", "", "", ""]);
  check("an earlier re-measurement that came out low is not said again once a later one held", M._internal.lowAgain(again([ev(1, 100, 2, 0), ev(2, 200, 0, 0)], [{ id: "m1", w: 10, got: [{ state: "low", rel: 0.4 }, { state: "held", rel: 1 }] }])), null);
  check("the newest one is found by its height, whatever the order they come in", M._internal.lowAgain(again([ev(2, 200, 1, 0), ev(1, 100, 0, 0)], [{ id: "m1", w: 10, got: [{ state: "low", rel: 0.4 }, { state: "held", rel: 1 }] }])).low, ["m1"]);
  check("no re-measurement yet: nothing", [M._internal.lowAgain(null), M._internal.lowAgain(again([], []))], [null, null]);
  check("with machines found low, the confirmed weight is said once: not as a line of its own as well",
    codes(view({ raw: (r) => { r.record.participant.current_epoch_stats.confirmationPoCRatio = { value: "9", exponent: -1 }; }, view: (v) => { v.checkup = { now: null, remeasured: lowOne }; } })), ["remeasure-low"]);
  /* ---- what the newest epoch paid ---- */
  const paid = (days, hist2) => { const v = view(hist2 ? { hist: hist2 } : {}); v.checkup = { host: days ? { days } : null }; return M._internal.paidLine(v); };
  check("paid, and the Checkup has that epoch: what it was paid and what its weight was worth", paid([[8, 300, 0, 0, 0, 1], [9, 400, 0, 40, 60, 1]]), { epoch: 9, paid: 400, worth: 500, lost: 0 });
  check("paid, and the Checkup does not have that epoch yet: the pay alone", paid([[8, 300, 0, 0, 0, 1]]), { epoch: 9, paid: 400, worth: null, lost: 0 });
  const zero = [{ epoch: 9, rows: [row(ME, 0, 99, 1, 99, 1), row(B, 3, 99, 1, 99, 1), row(C, 2, 99, 1, 99, 1)] }];
  check("paid nothing, and the Checkup knows the epoch was lost: said with what it was worth", paid([[9, 0, 500, 0, 0, 1]], zero), { epoch: 9, paid: 0, worth: 500, lost: 500 });
  check("paid nothing and nothing says it was lost: not said yet, its pay may not have landed", [paid(null, zero), paid([[9, 0, 0, 0, 0, 1]], zero)], [null, null]);

  check("no fee allowance", codes(view({ raw: (r) => { r.allowances = { allowances: [] }; } })), ["no-allowance"]);
  check("fee allowance nearly used up", codes(view({ raw: (r) => { r.allowances.allowances[0].allowance.spend_limit[0].amount = "900000000"; } })), ["allowance-low"]);
  check("an allowance with no limit is not 'low'", codes(view({ raw: (r) => { r.allowances.allowances[0].allowance.spend_limit = []; } })), []);
  check("wallet nearly empty", codes(view({ raw: (r) => { r.balance.balances[0].amount = "50000000"; } })), ["wallet-low"]);
  check("failed some confirmation checks", codes(view({ raw: (r) => { r.record.participant.current_epoch_stats.confirmationPoCRatio = { value: "5", exponent: -1 }; } })), ["confirmation"]);
  check("took part and was paid nothing", codes(view({ hist: [{ epoch: 9, rows: [row(ME, 0, 99, 1, 99, 1), row(B, 3, 99, 1, 99, 1), row(C, 2, 99, 1, 99, 1)] }] })), ["no-reward"]);
  check("missed clearly more than a typical host", codes(view({ hist: [{ epoch: 9, rows: [row(ME, 4, 90, 10, 99, 1), row(B, 3, 99, 1, 99, 1), row(C, 2, 99, 1, 99, 1)] }] })), ["missed"]);
  check("judged wrong clearly more than a typical host", codes(view({ hist: [{ epoch: 9, rows: [row(ME, 4, 99, 1, 90, 10), row(B, 3, 99, 1, 99, 1), row(C, 2, 99, 1, 99, 1)] }] })), ["judged-wrong"]);
  check("a little more than typical raises nothing", codes(view({ hist: [{ epoch: 9, rows: [row(ME, 4, 985, 15, 99, 1), row(B, 3, 99, 1, 99, 1), row(C, 2, 99, 1, 99, 1)] }] })), []);
  check("the worst comes first", codes(view({ mem: (m) => { m.hosts = m.hosts.filter((h) => h.address !== ME); }, raw: (r) => { r.balance.balances[0].amount = "1"; } })), ["not-in-epoch", "wallet-low"]);
  const nobody = view({ raw: (r) => { r.record = null; r.hardware = null; r.allowances = null; r.balance = null; }, mem: (m) => { m.hosts = m.hosts.filter((h) => h.address !== ME); } });
  check("an address the network does not know: said so, and no warnings invented", [nobody.standing.known, codes(nobody)], [false, []]);
  check("rewards paid to another address are followed there", view({ raw: (r) => { r.recipient = B; } }).money.paidElsewhere, true);

  /* ---- the prepared history file ---- */
  const kept = unpackEpochs({ hosts: [ME, B], epochs: [{ e: 5, r: [[0, 7, 1, 10, 2, 8, 1, 1], [1, 9, 0, 4, 0, 4, 0, 0]] }] });
  check("the history file opens back into rows", kept[5], [
    { address: ME, rewarded: 7, earned: 1, requests: 10, missed: 2, validated: 8, invalidated: 1, claimed: true, burned: 0 },
    { address: B, rewarded: 9, earned: 0, requests: 4, missed: 0, validated: 4, invalidated: 0, claimed: false, burned: 0 }]);
  check("an empty or broken history file is just empty", [unpackEpochs(null), unpackEpochs({})], [{}, {}]);

  /* ---- a host's record in the delegation list (2026-11-20) ---- */
  const { hostRecord, modelsRun } = M._internal;
  const hfile = { hosts: [ME, B], models: ["m/A", "m/B"], epochs: [
    { e: 5, r: [[0, 1, 1, 90, 10, 0, 0, 1], [1, 1, 1, 50, 0, 0, 0, 1]], m: [[0, [0, 1]], [1, [1]]] },
    { e: 6, r: [[0, 1, 1, 100, 0, 0, 0, 1]], m: [[0, [0]], [1, [0]]] },
    { e: 7, r: [[0, 1, 1, 100, 0, 0, 0, 1], [1, 1, 1, 50, 0, 0, 0, 1]] }] };
  const hRan = modelsRun(hfile), hBy = unpackEpochs(hfile);
  const net = { hosts: { [ME]: { models: { "m/A": 16 } } }, reach: { hosts: { [B]: { ok: false } } } };
  check("which hosts ran which model opens back per epoch", [...hRan[5]["m/A"]].sort(), [ME, B].sort());
  check("an epoch read before models were kept has none", hRan[7], undefined);
  check("a host's record: epochs, epochs with the model, missed share, GPUs", hostRecord(ME, "m/A", hBy, hRan, net),
    { epochs: 3, epochsPlus: true, modelEpochs: 2, modelPlus: true, missedShare: 10 / 300, gpus: 16, answers: null });
  check("a host that sat out an epoch, ran a model once, and did not answer", hostRecord(B, "m/B", hBy, hRan, net),
    { epochs: 2, epochsPlus: true, modelEpochs: 1, modelPlus: true, missedShare: 0, gpus: null, answers: false });
  check("a model it joined later is not counted from the first epoch", hostRecord(ME, "m/B", hBy, hRan, net).modelPlus, false);
  check("with no files nothing is invented", hostRecord(ME, "m/A", null, null, null),
    { epochs: null, epochsPlus: false, modelEpochs: null, modelPlus: false, missedShare: null, gpus: null, answers: null });

  /* ---- proposals ---- */
  const prop = tidyProposal({
    id: "9", title: "T", summary: "S", status: "PROPOSAL_STATUS_PASSED",
    messages: [{ "@type": "/cosmos.distribution.v1beta1.MsgCommunityPoolSpend", amount: [{ denom: "ngonka", amount: "50000000000000" }] },
      { "@type": "/cosmos.upgrade.v1beta1.MsgSoftwareUpgrade", plan: { name: "v9", height: "77" } }],
    final_tally_result: { yes_count: "60", no_count: "10", no_with_veto_count: "10", abstain_count: "20" }
  }, { totalWeight: 400, quorum: 0.25, threshold: 0.5 });
  check("yes share leaves abstentions out", prop.yesShare, near(60 / 80));
  check("turnout counts everyone who voted", prop.turnout, near(0.25));
  check("what it asks for, added up", prop.asked, 50000e9);
  check("what it does, in kinds", prop.does, ["spend", "upgrade"]);
  check("which version an upgrade moves to", prop.upgradeTo, { name: "v9", height: 77 });
  check("a live vote carries how many wallets voted", tidyProposal({ id: "1", status: "PROPOSAL_STATUS_VOTING_PERIOD", messages: [] }, { totalWeight: 10, voters: 6 }).voters, 6);
  check("…and null when that is unknown", tidyProposal({ id: "1", status: "PROPOSAL_STATUS_PASSED", messages: [] }, { totalWeight: 10 }).voters, null);
  // Nov 9, 2026: 211,072 voted of 2,233,602 voting power is 9.45%, not the 10.3% the hosts' weights gave.
  check("turnout is measured against the total it is given", tidyProposal({ id: "1", status: "PROPOSAL_STATUS_VOTING_PERIOD", messages: [] }, { totalWeight: 2233602, liveTally: { yes_count: "211072" } }).turnout, near(211072 / 2233602));
  check("a live tally replaces the final one", tidyProposal({ id: "1", status: "PROPOSAL_STATUS_VOTING_PERIOD", messages: [], final_tally_result: {} }, { totalWeight: 10, liveTally: { yes_count: "4" } }).tally.yes, 4);
  check("amounts in other coins are not counted as GNK", askedIn([{ amount: [{ denom: "uusdt", amount: "5" }] }]), 0);
  // Proposal #116's shape: GNK moved from the pool into the governance account and paid out
  // from there, vested; USDT paid both straight from the pool and from the community sale.
  const GOV = "gonka1" + "g".repeat(38), SALE = "gonka1" + "s".repeat(38), U = "ibc/USDT";
  const p116 = M._internal.payoutsIn([
    { "@type": "/cosmos.distribution.v1beta1.MsgCommunityPoolSpend", recipient: B, amount: [{ denom: U, amount: "10000000000" }] },
    { "@type": "/cosmwasm.wasm.v1.MsgExecuteContract", contract: SALE, msg: { withdraw_ibc: { denom: U, amount: "59425000000", recipient: ME } } },
    { "@type": "/cosmos.distribution.v1beta1.MsgCommunityPoolSpend", recipient: GOV, amount: [{ denom: "ngonka", amount: "85000000000000" }] },
    { "@type": "/inference.streamvesting.MsgBatchTransferWithVesting", sender: GOV, outputs: [{ recipient: B, amount: [{ denom: "ngonka", amount: "30000000000000" }] }, { recipient: ME, amount: [{ denom: "ngonka", amount: "55000000000000" }] }] }
  ], { gov: GOV, sale: [SALE], usdtDenom: U });
  check("GNK moved into the governance account and paid from there counts once", [p116.pool, p116.gov, p116.toSale], [0, 85000e9, 0]);
  check("USDT paid straight from the pool is counted too", [p116.poolUsdt, p116.usdt], [10000e6, 59425e6]);
  check("the governance account is not counted as a recipient", p116.recipients, 2);

  // A 403 from the website server's gateway says nothing; the data job's knock decides (settleKnock).
  const sk = M._internal.settleKnock;
  const R = { at: new Date(Date.now() - 3600e3).toISOString(), hosts: { [B]: { ok: false, status: null }, [ME]: { ok: true, status: 200 } } };
  check("a 403, the data job saw it off: not answering", sk({ ok: true, status: 403 }, R, B).ok, false);
  check("a 403, the data job saw it answer: answering", sk({ ok: true, status: 403 }, R, ME).ok, true);
  check("a 403 and no record of the host: still answering, never a false alarm", sk({ ok: true, status: 403 }, R, "gonka1" + "x".repeat(38)).ok, true);
  check("a record over 12 hours old is not used", sk({ ok: true, status: 403 }, { ...R, at: new Date(Date.now() - 13 * 3600e3).toISOString() }, B).ok, true);
  check("a 200 is never overruled", sk({ ok: true, status: 200 }, R, B).ok, true);
  check("no answer at all stays not answering", sk({ ok: false, status: null }, R, ME).ok, false);

  /* ---- the list of watched nodes ---- */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-monitor-"));
  const saved = M.saveNodes(dir, [{ address: ME, name: "  My\u0007 node  " }, { address: "gonka1nope" }, { address: ME, name: "again" }, { address: " " + B + " ", name: "x".repeat(90) }, null, { address: "cosmos1" + "a".repeat(38) }]);
  check("only real addresses are saved, once each, names tidied", saved, [{ address: ME, name: "My node" }, { address: B, name: "x".repeat(40) }]);
  check("…and read back the same", M.loadNodes(dir), saved);
  const own = M.saveNodes(dir, [
    { address: ME, name: "Mine", wallet: " gonka-account-key ", server: { host: "1.2.3.4", port: "2222", username: "root", auth: "key", privateKeyPath: "C:\\k\\id", password: "secret", passphrase: "secret" } },
    { address: B, wallet: "w", server: { host: "5.6.7.8", username: "ubuntu", auth: "password", password: "secret", privateKeyPath: "x" } },
    { address: "gonka1" + "e".repeat(38), server: { mode: "local", host: "ignored" } },
    { address: "gonka1" + "d".repeat(38), server: { host: "bad host", username: "root" } }]);
  check("a node's own wallet and server are kept, never a password", own, [
    { address: ME, name: "Mine", wallet: "gonka-account-key", server: { mode: "ssh", host: "1.2.3.4", port: 2222, username: "root", auth: "key", privateKeyPath: "C:\\k\\id" } },
    { address: B, name: "", wallet: "w", server: { mode: "ssh", host: "5.6.7.8", port: 22, username: "ubuntu", auth: "password" } },
    { address: "gonka1" + "e".repeat(38), name: "", server: { mode: "local" } },
    { address: "gonka1" + "d".repeat(38), name: "" }]);
  check("…nothing secret reaches the file", /secret/.test(fs.readFileSync(path.join(dir, "nodes.json"), "utf8")), false);
  check("…and it reads back the same", M.loadNodes(dir), own);
  fs.writeFileSync(path.join(dir, "nodes.json"), "not json");
  check("a damaged list reads as empty", M.loadNodes(dir), []);
  check("no more than fifty nodes", M.saveNodes(dir, Array.from({ length: 80 }, (_, i) => ({ address: "gonka1" + String(i).padStart(2, "0").replace(/1/g, "q") + "a".repeat(36) }))).length, (n) => n <= 50);
  check("a join time in milliseconds is read as such", M._internal.joinedAt(1790852087811).slice(0, 10), "2026-10-01");
  check("…and one in seconds (the hosts there from the start) too, not as January 1970", M._internal.joinedAt(1755848273).slice(0, 10), "2025-08-22");
  check("an address is 'gonka1' and 38 more of the right letters", [M.looksLikeAddress(ME), M.looksLikeAddress("gonka1" + "b".repeat(38)), M.looksLikeAddress(ME + "a"), M.looksLikeAddress("")], [true, false, false, false]);
  fs.rmSync(dir, { recursive: true, force: true });

  /* ---- answers per AI session beside the middle host: one rule everywhere ---- */
  const { beside } = M._internal;
  check("252 missed in 69 sessions beside a typical 3.67 is about the same", beside(252 / 69, 3.67, 0.5, 69), "same");
  check("19 a session beside 3.7 is much more, and worth a look", beside(19.1, 3.7, 0.5, 932), "much-more");
  check("1.6 judged wrong beside 0.52 is much more", beside(114 / 72, 0.52, 0.2, 72), "much-more");
  check("…but with fewer than 5 sessions it is only more", beside(1.6, 0.52, 0.2, 3), "more");
  check("5.0 beside 3.7 is more, not much more", beside(5.0, 3.7, 0.5, 100), "more");
  check("1.0 beside 3.7 is less", beside(0.96, 3.67, 0.5, 72), "less");
  check("a gap inside the slack is the same, however the ratio looks", [beside(0.3, 0.1, 0.2, 50), beside(0.0, 0.15, 0.2, 50)], ["same", "same"]);
  check("no typical host, no verdict", beside(2, null, 0.5, 10), null);

  /* ---- the asking, against stand-in nodes ---- */
  const hits = {};
  const node = (name, answer) => new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      hits[name] = (hits[name] || 0) + 1;
      const a = answer(req.url, hits[name]);
      setTimeout(() => { res.writeHead(a.status, { "content-type": "application/json" }); res.end(JSON.stringify(a.body || {})); }, a.wait || 0);
    });
    srv.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() }));
  });
  const good = await node("good", () => ({ status: 200, body: { from: "good" } }));
  const broken = await node("broken", () => ({ status: 500 }));
  const none = await node("none", () => ({ status: 404 }));
  const busy = await node("busy", (url, n) => (n === 1 ? { status: 503 } : { status: 200, body: { from: "busy" } }));
  const dead = "http://127.0.0.1:9";
  const cfDown = await node("cfDown", () => ({ status: 521 }));

  check("a node that fails is passed over", await ask([broken.url, good.url], "/kind-a/one"), { from: "good" });
  hits.broken = 0;
  await ask([broken.url, good.url], "/kind-a/two");
  check("…and is left alone for that kind of question afterwards", hits.broken, 0);
  check("a node that cannot be reached is passed over", await ask([dead, good.url], "/kind-b/one"), { from: "good" });
  check("a record that does not exist is an answer, not a failure", await ask([none.url], "/kind-c/one"), null);
  const t0 = Date.now();
  check("told to slow down: it waits and asks again", await ask([busy.url], "/kind-d/one"), { from: "busy" });
  check("…after a pause, not at once", Date.now() - t0, (ms) => ms >= 1900);
  // Nov 9, 2026: node3 down behind Cloudflare (521) plus one refusal used to give the question up.
  check("a node down behind Cloudflare is not a refusal", await ask([cfDown.url, broken.url, good.url], "/kind-f/one"), { from: "good" });
  check("…and what went wrong is kept", M.recentTrouble().trouble.some((x) => /Cloudflare 521/.test(x.error)), true);
  check("when no node answers, it fails plainly", await ask([dead], "/kind-e/one").then(() => "answered", () => "failed"), "failed");
  for (const n of [good, broken, none, busy, cfDown]) n.close();

  /* ---- one share of the network everywhere: the Checkup reads the running epoch live ----
     Nov 28, 2026: the Checkup's "Share now" came from its kept file, worked out during epoch 471, while the "Every host"
     table beside it read epoch 472: one host showed 4.8% in one and 15.9% in the other. */
  const epochNode = (epochId, list) => node("epoch" + epochId, (url) => (/excluded_participants/.test(url) ? { status: 200, body: { items: [] } }
    : /current_epoch_group_data/.test(url) ? { status: 200, body: { epoch_group_data: { validation_weights: [] } } }
    : { status: 200, body: { active_participants: { epoch_id: epochId, participants: list.map(([index, weight]) => ({ index, weight: String(weight), models: [] })) } } }));
  const keptHost = (shareThen, live, more = {}) => ({ share: shareThen, fullDay: shareThen * 1000, weight: shareThen * 100, epochs: 30, made: 100, lost: 0, confirmCut: 0, feesPaid: 0, worth: 100, zero: [], moves: [], live, ...more });
  const keptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gnot-kept-checkup-")), "checkup.json");
  fs.writeFileSync(keptFile, JSON.stringify({ v: 2, asOf: new Date().toISOString(), epoch: 471, mintedNow: 1000, window: { from: 440, to: 469, epochs: 30 }, net: {}, epochs: {}, gone: [],
    hosts: { [ME]: keptHost(0.3, { requests: 500, missed: 500, confirmation: 1, leftOut: "" }, { made: 80, lost: 20, zero: [455] }), [B]: keptHost(0.7, { requests: 1000, missed: 0, confirmation: 1, leftOut: "" }, { made: 95, confirmCut: 5 }) } }));
  process.env.GNOT_CHECKUP_FILE = keptFile;
  const e472 = await epochNode(472, [[ME, 60], [C, 40]]);
  const n472 = await M.checkupNetwork([e472.url], { named: true });
  const mine = n472.hosts.find((h) => h.address === ME), left = n472.hosts.find((h) => h.address === B);
  check("the Checkup says which epoch is running, and that its kept file is from an earlier one", [n472.epoch, n472.fileEpoch, n472.behind], [472, 471, true]);
  check("a host's share is this epoch's, read live: not the kept file's", mine.share, near(0.6));
  check("…and what is at stake follows it", mine.fullDay, near(600));
  check("a host that is not in the running epoch has no share now", left.share, null);
  check("an earlier epoch's 'so far' is never shown as this epoch's", [mine.now, left.now], [null, null]);
  check("the hosts stand in the order of this epoch's shares", n472.hosts.map((h) => h.address), [ME, B]);
  const e471 = await epochNode(471, [[ME, 30], [B, 70]]);
  const n471 = await M.checkupNetwork([e471.url], { named: true });
  check("worked out in the running epoch: not behind, and its 'so far' shows", [n471.behind, n471.hosts.find((h) => h.address === ME).now.level], [false, 2]);
  check("…with the same live shares", n471.hosts.map((h) => [h.address, Number(h.share.toFixed(3))]), [[B, 0.7], [ME, 0.3]]);
  check("with the network out of reach, the kept shares stand in", (await M.checkupNetwork(null, { named: true })).hosts.map((h) => h.share), [0.7, 0.3]);

  /* Every host, WITHOUT ITS NAME: what any screen is handed. A row says which part of the hosts it is by size and
     what it missed, the most missed first; nothing in it says whose it is, unless it is the asker's own node. */
  const plain = await M.checkupNetwork(null);
  check("asked the usual way, the list names no host: not one address in it", [JSON.stringify(plain).includes("gonka1"), "hosts" in plain, "gone" in plain, "versions" in plain], [false, false, false, false]);
  check("each row: its part by size, what it mined and missed (and how much of that in whole epochs), and nothing else", plain.rows, [
    { band: "h2", epochs: 30, zero: 1, mined: 80, missed: 20, lost: 20, part: 0.2, lostPart: 0.2, cutPart: 0 },
    { band: "h1", epochs: 30, zero: 0, mined: 95, missed: 5, lost: 0, part: 0.05, lostPart: 0, cutPart: 0.05 }]);
  check("the most missed stands first, whatever the host's size", plain.rows.map((r) => r.missed), [20, 5]);
  check("how many hosts each part holds is said", [plain.bands, plain.hostsListed], [{ h2: 1, h1: 1 }, 2]);
  const withMine = await M.checkupNetwork(null, { mine: [ME] });
  check("the asker's own node carries its address, and only that one", [withMine.rows.map((r) => r.mine || null), JSON.stringify(withMine).includes(B)], [[ME, null], false]);
  check("a node that is not the asker's is never marked, whatever is handed in", (await M.checkupNetwork(null, { mine: "gonka1nobody" })).rows.some((r) => r.mine), false);
  const partsOf = (n) => Array.from({ length: n }, (_, i) => M.sizeBand(i, n)).reduce((a, k) => { a[k] = (a[k] || 0) + 1; return a; }, {});
  check("always four equal parts: 20 hosts are five, five, five and five; 21 are six, five, five and five", [partsOf(20), partsOf(21), partsOf(100)], [{ q1: 5, q2: 5, q3: 5, q4: 5 }, { q1: 6, q2: 5, q3: 5, q4: 5 }, { q1: 25, q2: 25, q3: 25, q4: 25 }]);
  check("under twelve hosts, two halves", [partsOf(12), partsOf(11), partsOf(8)], [{ q1: 3, q2: 3, q3: 3, q4: 3 }, { h1: 6, h2: 5 }, { h1: 4, h2: 4 }]);
  check("no part ever points at one host or two (from six hosts up)", Array.from({ length: 295 }, (_, i) => i + 6).filter((n) => Object.values(partsOf(n)).some((k) => k < 3)), []);
  check("no part of its own for the very largest, however many hosts there are", Array.from({ length: 295 }, (_, i) => i + 6).filter((n) => Object.keys(partsOf(n)).some((k) => !/^(q[1-4]|h[12])$/.test(k))), []);
  check("the largest host is always in the first part, the smallest in the last", [M.sizeBand(0, 21), M.sizeBand(20, 21), M.sizeBand(0, 100), M.sizeBand(24, 100), M.sizeBand(25, 100), M.sizeBand(99, 100), M.sizeBand(0, 8), M.sizeBand(7, 8)], ["q1", "q4", "q1", "q1", "q2", "q4", "h1", "h2"]);
  delete process.env.GNOT_CHECKUP_FILE;
  e472.close(); e471.close();

  console.log(failed ? `\n${failed} FAILED` : "\nall good");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("check-monitor failed:", e); process.exit(1); });
