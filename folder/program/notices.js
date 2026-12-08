/**
 * notices.js — what is worth a look about a node, as sentences: what happened, what it costs, and what to do next.
 *
 * The engine (src/services/monitor.js) gives a code and its figures; the GNOT app writes its own sentence for each on
 * its screen. Here every one also names the next step and whose step it is, because an AI reads it out and a person
 * acts on it. A reminder never does anything by itself: whatever needs the wallet stays the person's.
 *
 * level: 2 = look now (the epoch's pay is at stake), 1 = it costs GNK or soon will, 0 = worth knowing.
 */
module.exports = function make(G) {
  const { Words, pct, when, span } = G;
  const num = (n, max = 0) => Words.num(n, max);
  const gnkOf = (ngonka, max = 3) => (Number(ngonka) / 1e9).toLocaleString("en", { maximumFractionDigits: max }) + " GNK";
  const model = (m) => String(m || "").split("/").pop();
  const short = (a) => String(a || "").slice(0, 12) + "…" + String(a || "").slice(-6);
  const REASON = { failed_confirmation_poc: "it failed a re-check", inactive: "it stopped answering", invalid: "too many of its answers were judged wrong" };
  const YOURS = "the person runs, in a terminal window of their own:";

  /**
   * Every notice about one node, worst first. `d` is the engine's overview of it; `suggest` may name a host for a
   * model ({ [model]: { to, why } }), found by the caller only when a choice has to be made again.
   */
  function forNode(d, { suggest = {} } = {}) {
    const st = d.standing || {}, ep = d.epoch || {}, list = [];
    const E = ep.list || ep.index, a = d.address;
    const nextPoc = ep.secondsToNextPoc ? `${when(Date.now() + ep.secondsToNextPoc * 1000)} (in ${span(ep.secondsToNextPoc * 1000)})` : "the next one";
    const add = (level, key, title, text, todo) => list.push({ level, key: a + "|" + key, code: key.split("|")[0], title, text, todo });
    const liveSaid = ((d.checkup && d.checkup.todo) || []).some((m) => /^live-/.test(m.kind));
    const choose = (m) => `${YOURS}   gnot node choices set` + (suggest[m] ? `\n      Suggested host for ${model(m)}: ${suggest[m].to}${suggest[m].why ? "   (" + suggest[m].why + ")" : ""}. Every host that runs it: gnot node choices` : "\n      Every host that runs it, with its record: gnot node choices");

    for (const x of d.attention || []) {
      switch (x.code) {
        case "excluded":
          add(2, "excluded", `Left out of epoch ${E}`, `The network left this node out of epoch ${E}: ${REASON[x.reason] || String(x.reason || "no reason given").replace(/_/g, " ")}. It is paid nothing for this epoch.`,
            `Before the next Proof of Compute, ${nextPoc}: \`gnot server check\`, then \`gnot server diagnostics\` to see which machine stopped and why. It can join again at that Proof of Compute.`);
          break;
        case "not-in-epoch":
          add(1, "not-in-epoch", `Not in epoch ${E}`, `The node is registered and is not on the list of epoch ${E}, so it earns nothing this epoch.`,
            `If it should be running: \`gnot setup verify\` says what is missing. It can join at the next Proof of Compute, ${nextPoc}. If it was shut down on purpose there is nothing to do; \`gnot node forget\` stops these reminders.`);
          break;
        case "no-answer":
          add(st.inEpoch ? 2 : 1, "no-answer", "Its public address does not answer", `${x.url || "Its public address"} does not answer from this computer.` + (st.inEpoch ? ` It is in epoch ${E}: while it is down it misses the requests the network sends it, and over about 10% missed the whole epoch can pay nothing.` : ""),
            "Now: `gnot server check` says whether the server is up, `gnot server diagnostics` shows the last lines of each part. If the server was ended on purpose there is nothing to do.");
          break;
        case "machines-down":
          add(1, "machines-down", `${x.machines.length} of its ${x.of} machine${x.of === 1 ? "" : "s"} not working`, `Not working now: ${x.machines.slice(0, 12).map((m) => m.id + (m.status ? " (" + String(m.status).toLowerCase() + ")" : "")).join(", ")}${x.machines.length > 12 ? ", …" : ""}.`,
            "On that machine: `gnot server diagnostics` shows the ML node's last lines. While the epoch runs, leave the machines that work alone: a restart during a re-check can cost the epoch.");
          break;
        case "poc-soon": {
          const k = x.machines.length;
          add(2, "poc-soon|" + x.sig, `${k} of its ${x.of} machine${x.of === 1 ? "" : "s"} not working, and the next Proof of Compute is ${span(x.seconds * 1000)} away`,
            `Not working now: ${x.machines.slice(0, 12).map((m) => m.id + (m.status ? " (" + String(m.status).toLowerCase() + ")" : "")).join(", ")}${k > 12 ? ", …" : ""}. The next Proof of Compute starts ${nextPoc}. A machine that is not working at that moment brings no weight for the whole next epoch.`,
            (x.seconds >= 2 * 3600 ? "Two to three hours before it is the recommended time to bring a machine back; it is entirely up to the person." : "There is not much time left, but the choice is the person's.")
              + " On that machine: `gnot server diagnostics` shows the ML node's last lines. Leave the machines that work alone.");
          break;
        }
        case "remeasure-low": {
          const names = (ids) => ids.slice(0, 6).join(", ") + (ids.length > 6 ? ` and ${ids.length - 6} more` : "");
          const parts = [];
          if (x.none.length) parts.push(`${names(x.none)} gave no answer`);
          if (x.low.length) parts.push(`${names(x.low)} fell short`);
          const k = x.none.length + x.low.length;
          add(1, "remeasure-low|" + x.sig, `A re-check, ${x.atEst ? "about " : ""}${when(new Date(x.at).getTime())}: ${k} of its ${x.of} machine${x.of === 1 ? "" : "s"} failed`,
            `${parts.join("; ")}.${x.listed ? ` ${k === 1 ? "It was" : "They were"} ${/INFERENCE/i.test(x.listed) ? "serving" : /FAIL/i.test(x.listed) ? "down" : /STOP/i.test(x.listed) ? "stopped" : String(x.listed).toLowerCase()} at that time.` : ""}${x.confirmed !== null && x.confirmed !== undefined ? ` So far this epoch is paid on ${pct(Math.min(1, x.confirmed), 1)} of its weight.` : ""} An epoch is paid on its worst re-check.`,
            "`gnot server minute` asks the node's server what it shows for those minutes: a restart, a GPU or memory error, the machine's own log lines. It only reads. `gnot checkup` has each machine and the time.");
          break;
        }
        case "no-allowance":
          add(2, "no-allowance", "The node has no leave to pay its fees", "The wallet has given the node's working key no leave to pay fees from it. Without it the node cannot pay the fee of a Proof of Compute and is left out of the epoch.",
            `Before the next Proof of Compute, ${nextPoc}, ${YOURS}   gnot node sign`);
          break;
        case "allowance-low":
          add(1, "allowance-low", `Only ${gnkOf(x.left)} left of what the node may spend on fees`, "When that runs out the node cannot pay the fee of a Proof of Compute and is left out of the epoch.",
            `To renew it, ${YOURS}   gnot node sign`);
          break;
        case "wallet-low":
          add(1, "wallet-low", `The wallet holds only ${gnkOf(x.balance, 4)}`, "The fee of every Proof of Compute is paid from it. With too little, the node stays registered and is left out of the epoch.",
            `Before the next Proof of Compute, ${nextPoc}, the person sends GNK to ${a}. \`gnot wallet show\` says what an epoch costs.`);
          break;
        case "choice-lapsed":
          add(1, "choice-lapsed|" + x.model, `Its say on ${model(x.model)} goes to a host that no longer runs it`,
            `${x.to} does not run ${model(x.model)} in epoch ${E}. The network counts that as no choice: ${pct(x.pays, 0)} of this node's reward instead of ${pct(x.instead, 0)}, in every epoch until the choice is made again.`,
            "To hand it to another host, " + choose(x.model));
          break;
        case "no-choice":
          add(1, "no-choice|" + x.model, `No choice on the network for ${model(x.model)}`,
            `This node does not run ${model(x.model)} and has made no choice for it. The network takes ${pct(x.pays, 0)} of its reward for that, in every epoch; handing its say to a host that runs it costs ${pct(x.instead, 0)}.`,
            "To make the choice, " + choose(x.model));
          break;
        case "missing-now":
          if (!liveSaid) add(x.over ? 2 : 1, "missing-now", `It has missed ${pct(x.share, 1)} of its requests this epoch`, `So far in epoch ${E}: ${pct(x.share, 1)} of ${num(x.of)} requests missed. The line is about 10%: over it, the whole epoch can pay nothing.`,
            "Now: `gnot node status` says whether its address answers; `gnot server diagnostics` shows the machine that stopped answering.");
          break;
        case "confirm-low":
          if (!liveSaid) add(x.over ? 2 : 1, "confirm-low", `So far this epoch its re-checks stand at ${pct(x.ratio, 0)} of its weight`, "An epoch is paid on its worst re-check. The line is about half: under it, the whole epoch pays nothing.",
            "`gnot checkup` names the machines that failed, and when; look at those machines first.");
          break;
        case "confirmation":
          add(0, "confirmation", `This epoch's re-checks stand at ${pct(x.ratio, 0)} of its weight`, "An epoch is paid on its worst re-check.", "`gnot checkup` names the machines that failed.");
          break;
        case "no-reward":
          add(0, "no-reward|" + x.epoch, `Paid nothing for epoch ${x.epoch}`, `It took part in epoch ${x.epoch} and was paid nothing for it.`, "`gnot checkup` says what that epoch was lost to and what to do about it.");
          break;
        case "missed":
          add(0, "missed|" + x.epoch, `It missed ${pct(x.mine, 1)} of its requests in epoch ${x.epoch}`, `The middle host missed ${pct(x.typical, 1)}.`, "`gnot checkup` says what that cost and what to try.");
          break;
        case "judged-wrong":
          add(0, "judged-wrong|" + x.epoch, `${pct(x.mine, 1)} of its checked answers were judged wrong in epoch ${x.epoch}`, `For the middle host it was ${pct(x.typical, 1)}.`, "`gnot checkup` says what that cost and what to try.");
          break;
        case "ds-missed":
          add(0, "ds-missed|" + x.epoch, `In its AI sessions it missed many more answers than the middle host`, `Epoch ${x.epoch}: ${num(x.mine, 1)} missed a session over ${num(x.sessions)} sessions; the middle host ${num(x.typical, 1)}.`, "`gnot checkup` lists it with what to try.");
          break;
        case "ds-wrong":
          add(0, "ds-wrong|" + x.epoch, `In its AI sessions many more of its answers were judged wrong than the middle host's`, `Epoch ${x.epoch}: ${num(x.mine, 2)} a session; the middle host ${num(x.typical, 2)}.`, "`gnot checkup` lists it with what to try.");
          break;
        default:
          add(0, String(x.code), String(x.code).replace(/-/g, " "), "", "`gnot node status --json` has the figures.");
      }
    }
    return list.sort((p, q) => q.level - p.level);
  }

  /** A notice as the lines an AI reads out. */
  function lines(n, indent = "  ") {
    const mark = n.level >= 2 ? "!!" : n.level === 1 ? "! " : "· ";
    const L = [`${indent}${mark} ${n.title}`];
    if (n.text) L.push(`${indent}   ${n.text}`);
    if (n.todo) L.push(`${indent}   What to do: ${n.todo}`);
    return L;
  }

  /** Where a node stands in the epoch, in one line that is true at every moment, also right after a Proof of Compute. */
  function standingLine(d) {
    const st = d.standing || {}, ep = d.epoch || {}, E = ep.list || ep.index;
    const now = st.inEpoch ? `in epoch ${E}` : st.excluded ? `LEFT OUT of epoch ${E} (${REASON[st.excluded.reason] || st.excluded.reason || "no reason given"})` : `not in epoch ${E}`;
    if (!st.counting) return now;
    const t = st.counting.listInSeconds;
    return `${now}. Epoch ${st.counting.epoch} had its Proof of Compute and its list of nodes is not made yet: `
      + (t === null ? "it can be read about 25 minutes after the Proof of Compute." : t <= 0 ? "it is due any minute." : `it can be read at about ${when(Date.now() + t * 1000, true)} (in ${span(t * 1000)}).`)
      + " Until then nobody can say whether a node is in it";
  }

  return { forNode, lines, standingLine, short, model };
};
