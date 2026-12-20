/* The Checkup & Optimizer: a part of Gonka Host Monitor.

   On a node's page it says, from the network's own records: what the node was
   paid over the last 30 finished epochs, what it missed, what to do about
   that, how each of its machines did, and how the epoch that is running now
   is going.
   On the network page it says what the hosts as a whole were paid and missed.

   THE RULE OF THIS FILE (2026-12-06, the full re-do): few words. A thing is a
   short name, one figure and one sentence; the rest opens with a click. What
   matters is what happened, when, where, why, and what to do about it. One
   word for one thing: a "re-check" is the network making the machines prove
   their work again during an epoch; a machine "passed" it, "fell short" or
   gave "no answer".

   The figures and codes come from the service (src/services/checkup.js has the
   arithmetic, scripts/checkup-snapshot.js the data); the words are written here
   so they can be translated. Amounts here are in GNK, not ngonka.

   This file shares one scope with app.js and monitor.js: every name starts
   with chk. */

const chkGnk = (n) => `${monNum(Math.round(n))} GNK`;
/** A share rounded to a whole percent (or to d decimals), marked as rounded: "≈ 85%". */
const chkAbout = (x, d = 0) => "≈ " + monPct(x, d);
const chkEpochs = (n) => t(n === 1 ? "1 epoch" : "{n} epochs", { n: monNum(n) });
const chkEst = () => `<span class="chk-est" title="${esc(t("An estimate: it trusts what the host reports about its own hardware and assumes the other hosts stay as they are."))}">${esc(t("estimate"))}</span>`;

/* ---- "i": what a title, a figure or a column means, read by pointing at it ------------------------------------ */

/*
 * Keyed by the English label it stands beside (or by a name of its own, for a figure). The first line is the readout's
 * title: null takes the label itself. Two short lines at most, and an example where a figure is easier shown than told.
 */
const CHK_INFO = {
  // the top of a node's card
  "Paid": [null, "GNK it was paid in these epochs."],
  "Missed, within its reach": [null, "Missed while the other hosts were fine: epochs that paid nothing, failed re-checks, and fees for models it did not run.", "\"What to do\" below adds up to this."],
  "Missed, network-wide": [null, "Missed when about half of the hosts or more were hit in the same epoch, and the small cut every host gets.", "Nothing to do about it."],
  "Network-wide": [null, "Missed when about half of the hosts or more were hit in the same epoch, and the small cut every host gets.", "Nothing to do about it."],
  "Its weight was worth": [null, "What these epochs would have paid it with nothing missed.", "Paid, plus everything it missed."],
  "Place": [null, "Hosts in order of how much of their worth they missed. The least missed comes first."],
  "Last 7 epochs": [null, "Of every 100 GNK its weight was worth, how much it was paid: the last 7 epochs it took part in, next to the 7 before."],
  "Epoch by epoch": [null, "One column is one epoch, about a day.", "Light: paid. Red: paid nothing. Striped: taken off the pay.", "Click a column to open that epoch."],
  // re-checks
  "Re-check": [null, "A few times an epoch, without warning, the network makes every machine prove its work again.", "The whole epoch is paid on the worst result."],
  "This epoch": [null, "The epoch that is running now, drawn from its start to the next Proof of Compute.", "A dot is a re-check. Red: a machine failed it.", "The whole epoch is paid on the worst re-check."],
  "now:cost": ["Of its weight", "The part of this node's weight that failed that re-check.", "Example: 2% means the epoch is paid on 98% at most."],
  // what to do
  "What to do": [null, "What it missed in these epochs that was within its reach, the biggest first.", "The figures are from the records, and add up to \"Missed, within its reach\" above."],
  "Right now": [null, "Things that cost GNK while they last: a warning about the epoch that is running, or a machine that is not working."],
  "What else could add": [null, "Things that could make it earn more from here on.", "Estimates: they trust the hardware hosts report, and the network changes."],
  "Checked, and fine": [null, "What the Checkup & Optimizer looked for and did not find."],
  "fig:past": ["From the records", "GNK it missed to this in these epochs.", "No estimate."],
  "fig:day": ["An estimate", "About how much more GNK a day with this done. An epoch is about a day.", "It trusts the hardware the host reports and takes the other hosts as they are."],
  "fig:live": ["At stake", "What this epoch is worth to it. Over the line, the whole epoch pays nothing."],
  // machines
  "Machines": [null, "Every machine of this node, the one with the most trouble first.", "Open a machine for its epochs."],
  "m:maybe": ["May have failed", "The epoch lost weight in a re-check, and this machine has no result on record for it.", "A finished epoch's records do not say whether it gave no answer or was not asked."],
  "Machine": [null, "The name its host gave the machine."],
  // tables
  "Epoch": [null, "One round of the network, about a day.", "Under it: when the re-check came, in this computer's time."],
  "Taken off": [null, "How much of its weight the re-check took off. The whole epoch is paid on what is left."],
  "Machines that failed": [null, "The machines that failed that re-check.", "\"Did 13% of its 27,000\": it proved 13% of what was expected of it. \"No answer\": it proved nothing."],
  "Cost": [null, "GNK it cost in that epoch, beyond the small cut every host gets."],
  "Lost": [null, "What its weight was worth in that epoch: the GNK it would have been paid."],
  "Other hosts hit": [null, "How many of the other hosts lost the epoch, or more than 5% of it, at the same time.", "About half or more (from 45%) points away from this node."],
  "Work it proved": [null, "The work the network measured for this machine at this epoch's Proof of Compute. More work is more pay."],
  "Next to its best ones": [null, "Its work as a share of what this node's best machines of the same kind prove."],
  "ML node software": [null, "The version of Gonka's ML node software the machine reports."],
  "Work per GPU": [null, "The work one GPU proves in machines of this kind on this model, across the network."],
  "Hosts": [null, "How many separate hosts the figure rests on. One host alone is not proof."],
  // one epoch, opened from the picture
  "One epoch": [null, "What the records hold about this one epoch for this node.", "The line is the epoch from its start to its end. A dot is a re-check. Red: a machine failed it. Green: every machine passed. Grey: a machine has no result on record.", "Earlier and Later step to the epoch before and after."],
  // more
  "Reminders": [null, "GNOT looks at the node every 15 minutes while it runs, and tells you when something needs a look.", "On this computer, and on your phone if you connect it."],
  "Since you got GNOT": [null, "From the day GNOT first had this node, each finished epoch is set beside the same epoch as the node stood that day.", "Kept on this computer. Nothing is sent."],
  "Paid to it since": [null, "GNK it was paid in the finished epochs since the day GNOT first had this node."],
  "As it stood that day": [null, "About what the same epochs would have paid with the machines it had that day, and with the part of its worth it was paid before."],
  "The difference": [null, "The first figure minus the second."],
  "What changed on the node": [null, "Changes GNOT noticed by itself, each with the epoch it was first seen in: machines, GPUs, models, model fees, and the work its machines prove."],
  "What changed": [null, "What was different on this node since the Checkup & Optimizer last looked at it."],
  "Before": [null, "The epochs up to the day GNOT first had this node."],
  "Since": [null, "The finished epochs since that day."],
  "Report (PDF)": [null, "These epochs on one page, to save as a PDF and hand on.", "Every figure on it is one this Checkup & Optimizer shows."],
  // the network's card
  "Minted for hosts": [null, "GNK the network made for hosts in these epochs.", "Each epoch mints a little less than the one before."],
  "Paid to hosts": [null, "What hosts were really paid of it."],
  "Not paid to them": [null, "Minted for hosts but not paid: epochs that paid a host nothing, weight confirmed lower, and fees for models not run."],
  "Hosts that lost a whole epoch": [null, "How many hosts had at least one epoch that paid them nothing."],
  "When much of the network was hit at once": [null, "Epochs in which half of the hosts or more had trouble.", "Trouble that hits so many hosts at once is probably not any one host's doing."],
  "Every host, without its name": [null, "Each host over the same epochs, the one that missed the most first.", "Names and addresses are left out on purpose. A row says only which size group its host is in."],
  "Size groups": [null, "For each host, what its weight was worth in each epoch of the list is added up: the same epochs as the amounts. The hosts are ranked by that total and cut into four equal groups. The 1st quarter holds the largest hosts, the 4th the smallest. It is not a host's size today.", "\"Top 25% to 50%\" says where the group lies in that line, counted from the largest host.", "A group always holds three hosts or more, so that it never points at one. With very few hosts there are two halves instead."],
  "Host, by size": [null, "Which size group the host is in. Its size is what its weight was worth in each epoch of the list, added up: the same epochs as the amounts beside it, not its size today. The 1st quarter holds the largest hosts.", "The drawing under it: one bar for each group, from the smallest hosts at the left to the largest at the right. This host's group is filled.", "A group always holds three hosts or more, so that it never points at one."],
  "Took part in": [null, "In how many of these epochs it was a host."],
  "Whole epochs lost": [null, "Epochs that paid it nothing."],
  "Missed": [null, "What its weight was worth, minus what it was paid."],
  "Missed, of its worth": [null, "What it missed, as a share of what its weight was worth.", "Example: worth 1,000 GNK, paid 900 GNK. It missed 10%."],
  "Paid and missed": [null, "Light: paid. Red: epochs that paid nothing. Striped: taken off its pay."],
  "Mined and missed": [null, "Mined is what the host was paid in these epochs. Missed is what it did not get.", "The bar: light is mined, red is epochs that paid nothing, striped is what was taken off its pay."]
};
/** The "i" for a label or a figure: point at it (or tab to it) and it says what the thing means. "" when there is nothing to say. */
function chkI(key) {
  const lines = CHK_INFO[key];
  if (!lines) return "";
  const rows = [t(lines[0] || key), ...lines.slice(1).map((x) => t(x))].filter(Boolean);      // (a page leaves out a line about something only the app can do)
  return ` <span class="chk-i" tabindex="0" role="note" aria-label="${esc(rows.slice(1).join(" "))}" data-chk-tip="${esc(JSON.stringify(rows))}">i</span>`;
}
/** An "i" whose lines carry this node's own figures: the readout's title, then its lines (already in the reader's language). */
function chkTipI(title, lines) {
  const rows = [title, ...(lines || [])].filter(Boolean);
  return rows.length < 2 ? "" : ` <span class="chk-i" tabindex="0" role="note" aria-label="${esc(rows.slice(1).join(" "))}" data-chk-tip="${esc(JSON.stringify(rows))}">i</span>`;
}
/** A part of a whole, as a percentage: one decimal under 10%. */
const chkShare = (v, whole) => (whole > 0 ? monPct(v / whole, v > 0 && v / whole < 0.1 ? 1 : 0) : "—");
/** A label with its "i", as HTML. */
const chkH = (key) => esc(t(key)) + chkI(key);
/** A column of a table: its label, and the key of its "i". */
const chkCol = (key, more) => ({ t: t(key), i: key, ...(more || {}) });

/* ---- the words for each thing to do ------------------------------------
   A thing is: a name of a few words (chkTitle), one figure (chkAmount), one
   sentence that says what happened (chkText), and three short steps at most
   (chkDo). scripts/check-page.js holds each to a length. */

function chkTitle(m) {
  switch (m.kind) {
    case "live-missed": return m.level === 2 ? t("This epoch: too many requests missed") : t("This epoch: close to the missed-requests line");
    case "live-confirmation": return m.level === 2 ? t("This epoch: its re-checks are too low") : t("This epoch: its re-checks are close to the line");
    case "live-left-out": return t("This epoch is lost: the network left it out");
    // said as what happened, never as an order: an epoch can be lost with the node not at fault
    case "lost": return m.times === 1 && m.e ? t("Epoch {e} paid nothing", { e: m.e }) : m.times === 1 ? t("1 epoch paid nothing") : t("{n} epochs paid nothing", { n: monNum(m.times) });
    case "confirm": return t("Pass every re-check");
    case "fees": return t("Run all {n} models", { n: m.of });
    case "down": return m.n === 1 ? t("Bring back 1 machine") : t("Bring back {n} machines", { n: monNum(m.n) });
    case "uneven": return m.behind === 1 ? t("Speed up 1 slower machine") : t("Speed up {n} slower machines", { n: monNum(m.behind) });
    case "peer": return m.tryV ? t("Try ML node software {v}", { v: m.tryV.version }) : t("Find what slows its {gpu} machines", { gpu: m.gpu });
    case "model": return t("Move {gpu} GPUs to {model}", { gpu: m.gpu, model: m.to });
    default: return m.kind;
  }
}
/** The figure beside a thing that is about today, as HTML: GNK and, where it is one, the word "estimate". "" when there is none. */
function chkAmount(m) {
  const day = (v) => esc(t("about +{gnk} a day", { gnk: chkGnk(v) })) + " " + chkEst();
  switch (m.kind) {
    case "live-missed": case "live-confirmation": return m.atStake > 0 ? esc(t("{gnk} at stake", { gnk: chkGnk(m.atStake) })) : "";
    case "live-left-out": return m.atStake > 0 ? esc(t("{gnk} lost this epoch", { gnk: chkGnk(m.atStake) })) : "";
    case "lost": return esc(chkGnk(m.gnk));
    case "confirm": return esc(chkGnk(m.gnk));
    case "fees": return m.gnkDay > 0 ? esc(t("about +{gnk} a day", { gnk: chkGnk(m.gnkDay) })) : "";
    case "peer": return m.single || !(m.gnkDay >= 0.5) ? "" : day(m.gnkDay);
    case "model": return m.perGpuDay > 0 ? esc(t("about +{gnk} a day per GPU", { gnk: chkGnk(m.perGpuDay) })) + " " + chkEst() : "";
    default: return m.gnkDay >= 0.5 ? day(m.gnkDay) : "";
  }
}
/** A thing in one sentence: what happened, or what stands in the way. */
function chkText(m) {
  switch (m.kind) {
    case "live-missed": return t("It has missed {share} of its {n} requests so far. Over about 10%, the epoch can pay nothing.", { share: monPct(m.share, 1), n: monNum(m.of) });
    case "live-confirmation": return t("Its re-checks stand at {pct} of its weight. Under about half, the epoch pays nothing.", { pct: monPct(m.ratio, 0) });
    case "live-left-out": return t("Removed from this epoch: {why}. It can earn again from the next Proof of Compute.", { why: monReason(m.reason) });
    case "lost": {
      const why = Object.entries(m.by || {}).sort((a, b) => b[1] - a[1]).map(([cause, k]) =>
        cause === "confirmation" ? t(k === 1 ? "1 failed a re-check with under half its weight" : "{k} failed a re-check with under half its weight", { k })
        : cause === "missed" ? t(k === 1 ? "1 missed too many requests" : "{k} missed too many requests", { k })
        : t(k === 1 ? "1 for a cause the records do not give" : "{k} for a cause the records do not give", { k })).join("; ");
      return t("Of its {epochs}: {why}.", { epochs: chkEpochs(m.epochs), why });
    }
    case "confirm": return t("Re-checks took {pct} off its pay on average over these {epochs}.", { epochs: chkEpochs(m.epochs), pct: monPct(m.lower, 1) });
    case "fees": return t("It runs {run} of the {of} models, and gives up {pct} of its pay for the rest.", { run: m.run, of: m.of, pct: monPct(m.rate, 0) });
    case "down": return t(m.n === 1 ? "1 of its {of} machines is not working right now." : "{n} of its {of} machines are not working right now.", { n: monNum(m.n), of: monNum(m.of) })
      + (m.proved > 0 ? " " + t(m.proved === 1 ? "1 proved work this epoch: it counts as zero at the next re-check." : "{k} proved work this epoch: they count as zero at the next re-check.", { k: monNum(m.proved) }) : "");
    case "uneven": return t(m.behind === 1 ? "1 of its {machines} like machines ({each} × {gpu}) does under 70% of what its best ones do." : "{behind} of its {machines} like machines ({each} × {gpu}) do under 70% of what its best ones do.",
      { machines: monNum(m.machines), each: m.each, gpu: m.gpu, behind: monNum(m.behind) });
    case "peer": return m.single
      ? t("On {model}, one other host's {gpu} GPUs prove about {best} each. These prove about {mine}.", { model: m.model, gpu: m.gpu, mine: monNum(m.per), best: monNum(m.bestPer) })
      : m.tryV ? t("On {model}, hosts with the same {gpu} GPUs prove about {pct} more per GPU with it.", { model: m.model, gpu: m.gpu, pct: monPct(m.tryV.low / m.per - 1, 0) })
      : t("On {model}, other hosts' {gpu} GPUs prove {pct} more per GPU.", { model: m.model, gpu: m.gpu, pct: monPct(m.bestPer / m.per - 1, 0) });
    case "model": return t("This epoch a {gpu} GPU counts {times} times as much on {to} as on {from}.", { gpu: m.gpu, times: monNum(m.times, 1), to: m.to, from: m.from });
    default: return "";
  }
}

/** Do the slower machines run other ML node software than the faster ones? Only said when both are known. */
const chkOtherSoftware = (fast, slow) => !!fast && (slow || []).some((v) => v && v !== fast);
/** "A, B and 3 more": a few names from a list. */
function chkNames(ids, max = 3) {
  const first = ids.slice(0, max).join(", ");
  return ids.length > max ? t("{list} and {n} more", { list: first, n: monNum(ids.length - max) }) : first;
}
/** One line on this epoch's re-checks of the node: which machines failed. "" before the first one. */
function chkAgainLine(r) {
  if (!r || !r.events.length) return "";
  const none = r.flagged.filter((x) => x.got.some((c) => c.state === "none")).map((x) => x.id);
  const low = r.flagged.filter((x) => !x.got.some((c) => c.state === "none")).map((x) => x.id);
  if (!none.length && !low.length) return t(r.events.length === 1 ? "This epoch: 1 re-check so far, and every machine passed." : "This epoch: {k} re-checks so far, and every machine passed.", { k: r.events.length });
  const parts = [];
  if (none.length) parts.push(t("{list} gave no answer", { list: chkNames(none) }));
  if (low.length) parts.push(t("{list} fell short", { list: chkNames(low) }));
  return t("This epoch so far: {what}.", { what: parts.join("; ") });
}
const chkChecklist = () => t("Check on it: every GPU is seen, nothing else uses them, and they are not hot or power-limited.");
/** What to do about a thing: three short steps at most, as plain text. Only what can be seen from outside is said as fact. */
function chkDo(m, d) {
  const c = (d && d.checkup) || {}, r = c.remeasured || null, st = (d && d.standing) || {};
  const again = chkAgainLine(r);
  switch (m.kind) {
    case "live-missed": return [
      st.answers === true ? t("Its public address answers from this computer, so look at the machines behind it.") : st.answers === false ? t("Its public address does not answer from this computer. Start there.") : "",
      t("Check that every machine listed as serving really answers."),
      t("The count starts again at the next Proof of Compute.")].filter(Boolean);
    case "live-confirmation": return [again && !/passed/.test(again) ? again : "",
      t("What this epoch lost stays lost. Get those machines working before the next re-check."),
      t("Leave the working machines alone until the epoch ends.")].filter(Boolean);
    case "live-left-out": return [t("Nothing brings this epoch back. Have every machine up before the next Proof of Compute.")];
    case "lost": return [
      (m.by || {}).confirmation ? t("Find the machines that failed: each epoch below names them, with the time. Read their logs for those minutes.") : "",
      (m.by || {}).missed ? t("Check that its public address answers from outside, and that every serving machine answers.") : "",
      t("Turn on reminders: GNOT warns while the epoch can still be saved.")].filter(Boolean);
    case "confirm": return [
      t("Leave working machines alone while an epoch runs: no restarts, no updates."),
      t("Fix the machine that fails most often first. \"Machines\" below has them in that order.")];
    case "fees": return [
      (m.missing || []).length ? t(m.missing.length === 1 ? "Not run: {list}." : "Not run: {list}.", { list: m.missing.join(", ") }) : "",
      t("Run it on one machine before a Proof of Compute. From then on, no fee."),
      m.cheaperDay > 0 ? t("Until then, delegate it to a host that runs it: the fee drops to {rate}.", { rate: monPct((m.rates || {}).delegate ?? 0.05, 0) }) : ""].filter(Boolean);
    case "down": return [
      t("On each one, check that the ML node software is running and sees every GPU."),
      m.proved > 0 && m.proved < m.n ? t("Start with the ones that proved work this epoch.") : ""].filter(Boolean);
    case "uneven": {
      const other = chkOtherSoftware(m.vBest, m.vSlow);
      return [
        other ? t("Its best ones run ML node software {fast}; slower ones run {slow}. Try {fast} on one.", { fast: m.vBest, slow: m.vSlow.filter((v) => v !== m.vBest).join(", ") })
          : m.vBest ? t("All run the same ML node software ({v}), so look at the machines themselves.", { v: m.vBest }) : "",
        chkChecklist(),
        t("Compare what it proves after the next Proof of Compute.")].filter(Boolean);
    }
    case "peer": {
      if (m.tryV) return [
        t("On one machine, set the ML node's image to {image} and restart it.", { image: "ghcr.io/gonka-ai/mlnode:" + m.tryV.version }),
        t("Compare what it proves after the next Proof of Compute."),
        t("If it proves more, do the rest. A try, not a promise.")];
      const rows = m.table || [], bestRow = rows.find((x) => x.version === m.bestV);
      return [
        m.v && m.bestV && m.v === m.bestV ? t("Same ML node software ({v}), so that is not it.", { v: m.v })
          : m.v && m.bestV && bestRow && bestRow.published === false ? t("The faster host runs a build of its own (\"{v}\"): nothing to copy there.", { v: m.bestV }) : "",
        chkChecklist(),
        m.bestHost ? t("A host to compare with: {host}.", { host: `${m.bestHost.slice(0, 10)}…${m.bestHost.slice(-6)}` }) : ""].filter(Boolean);
    }
    case "model": return [
      t("Set the model on a machine before a Proof of Compute. It counts from that epoch."),
      t("Move a few GPUs first: the more GPUs on a model, the less each one counts.")];
    default: return [];
  }
}

/* ---- this epoch: a line from its start to the next Proof of Compute, and its re-checks ---------------- */

/** When a re-check happened, in this computer's time. */
const chkWhen = (e) => (e.atEst ? t("about") + " " : "") + new Date(e.at).toLocaleString(monLang(), { weekday: "short", hour: "numeric", minute: "2-digit" });
const chkWhenMs = (ms) => new Date(ms).toLocaleString(monLang(), { weekday: "short", hour: "numeric", minute: "2-digit" });
/**
 * The running epoch as two moments, in milliseconds: { start, end }. The end is the top bar's own "next Proof of
 * Compute" when it counts this epoch, so both say the same time (one number everywhere); without a top bar it is
 * worked out from the blocks. null when the records do not give it.
 */
/** The moment "now" stands for: the clock, or (on a page that does not move) the moment the page was made. */
const chkNowMs = () => (typeof CHK_NOW === "number" ? CHK_NOW : Date.now());
function chkEpochSpan(d, r) {
  if (typeof pocState !== "undefined" && pocState && pocState.totalBlocks > 0 && !/poc/i.test(pocState.phase || "") && (!pocState.epoch || Number(pocState.epoch) === Number(r.epoch))) {
    const end = pocState.at + pocState.etaMs;
    return { start: end - pocState.totalBlocks * pocState.secPerBlock * 1000, end };
  }
  const ep = (d && d.epoch) || {};
  if (!(ep.hours > 0) || !(ep.blocksToNextPoc > 0) || !(ep.secondsToNextPoc > 0) || /poc/i.test(ep.phase || "")) return null;
  const per = ep.secondsToNextPoc / ep.blocksToNextPoc * 1000, last = (r.events || []).filter((e) => !e.atEst && e.height).pop();
  // anchored on a block whose time is known, so the same reading always draws the same line
  const end = last && ep.height ? Date.parse(last.at) + (ep.height + ep.blocksToNextPoc - last.height) * per : chkNowMs() + ep.secondsToNextPoc * 1000;
  return { start: end - ep.hours * 3600000, end };
}
/**
 * The epoch that is running, in plain parts, so the screen, the folder's page and the folder's text say the same:
 * { epoch, head, rows: [{ n, at, when, fail, bad: [{ id, what, said }], more, short }], result: { cls, text }, rule,
 *   unknown, span }, or null when its machines have not been read. A machine "passed", "fell short" (did 62% of
 * what the usual machine proved) or gave "no answer". Only the ones that did not pass are named.
 */
/** What a machine's own node reported about it in those minutes, in a plain word: serving, down, stopped. */
const chkSaidWord = (s) => (/INFERENCE/i.test(s) ? t("serving") : /FAIL/i.test(s) ? t("down") : /STOP/i.test(s) ? t("stopped") : String(s).toLowerCase());
function chkNowWords(d) {
  const c = d && d.checkup, r = c && c.remeasured;
  if (!r || !r.machines) return null;
  const k = r.events.length;
  const what = (g) => (g.state === "none" ? t("no answer") : t("did {pct}", { pct: monPct(g.rel, 0) }));
  // what its own node reported about the machine in those minutes, when it was not "proving"
  const said = (g) => (g.said && !/POC|POW/i.test(g.said) ? t("was {status}", { status: chkSaidWord(g.said) }) : "");
  const rows = r.events.map((e, i) => {
    const bad = (r.flagged || []).filter((x) => x.got[i] && (x.got[i].state === "none" || x.got[i].state === "low")).map((x) => ({ id: x.id, what: what(x.got[i]), said: said(x.got[i]) }));
    const all = Math.max(bad.length, (e.low || 0) + (e.none || 0));
    return { n: i + 1, at: Date.parse(e.at), when: chkWhen(e), fail: all > 0 || e.short > 0.0005, bad: bad.slice(0, 4), more: Math.max(0, all - Math.min(4, bad.length)), short: e.short || 0 };
  });
  const stake = c.host && c.host.fullDay > 0 ? c.host.fullDay : 0;
  const conf = k && r.confirmed !== null && r.confirmed !== undefined ? Math.min(1, r.confirmed) : null;
  const result = !k ? { cls: "", text: t("No re-check yet this epoch.") }
    : conf === null ? { cls: "", text: "" }
    : conf >= 0.995 ? { cls: "good", text: t(k === 1 ? "So far: paid in full. Its 1 re-check passed." : "So far: paid in full. All {k} re-checks passed.", { k }) }
    : { cls: "bad", text: t("So far: paid on {pct} of its weight.", { pct: monPct(conf, 1) }) + (stake ? " " + t("About {gnk} of this epoch's {all} lost.", { gnk: chkGnk((1 - conf) * stake), all: chkGnk(stake) }) : "") };
  const unknown = (r.unknown || []).length ? t(r.unknown.length === 1 ? "No result on record for 1 machine in an earlier re-check: {list}." : "No result on record for {n} machines in an earlier re-check: {list}.", { n: r.unknown.length, list: chkNames(r.unknown, 6) }) : "";
  const count = (k === 0 ? t("no re-check yet") : k === 1 ? t("1 re-check so far") : t("{k} re-checks so far", { k })) + (r.running ? " · " + t("one is running now") : "");
  return { epoch: r.epoch, k, title: t("Epoch {n}", { n: r.epoch }), count,
    head: t("Epoch {n}", { n: r.epoch }) + " · " + count,
    rows, result, rule: t("An epoch is paid on its worst re-check."), unknown, span: chkEpochSpan(d, r) };
}
/**
 * An epoch drawn to scale, with a numbered dot at each re-check. Red: a machine did not pass. The running epoch is
 * filled up to "now" and ends at the next Proof of Compute; a finished one (w.past) is drawn whole, from when it
 * began to when it ended. A row may bring its own readout (tip), and may be left unjudged (dim).
 */
function chkLineHtml(w) {
  const s = w.span;
  if (!s || !(s.end > s.start)) return "";
  const pos = (ms) => Math.min(100, Math.max(0, (ms - s.start) / (s.end - s.start) * 100));
  const now = w.past ? 100 : pos(chkNowMs());
  let prev = -10;
  const pins = w.rows.map((row) => {
    const x = Math.min(98.5, Math.max(pos(row.at), prev + 2.6)); prev = x;      // two close together stay readable
    const tip = row.tip || [t("Re-check {n} · {when}", { n: row.n, when: row.when }), ...(row.bad.length ? row.bad.map((b) => `${b.id}: ${b.what}`) : [row.fail ? t("{pct} of its weight failed", { pct: monPct(row.short, 1) }) : t("Every machine passed")]),
      row.more ? t("and {n} more", { n: monNum(row.more) }) : ""].filter(Boolean);
    return `<b class="chk-pin${row.fail ? " bad" : row.dim ? " dim" : ""}" style="left:${x.toFixed(2)}%" tabindex="0" data-chk-tip="${esc(JSON.stringify(tip))}">${row.n}</b>`;
  }).join("");
  const when = (ms, est) => (est ? t("about") + " " : "") + (w.past ? chkWhenPast(new Date(ms).toISOString()) : chkWhenMs(ms));
  return `
    <div class="chk-line${w.past ? " past" : ""}"${w.past ? "" : ` data-chk-line="${Math.round(s.start)},${Math.round(s.end)}"`} role="img" aria-label="${esc(w.past ? t("Epoch {n}, from its start to its end", { n: w.epoch }) : t("This epoch, from its start to the next Proof of Compute"))}">
      <div class="chk-line-track"><i style="width:${now.toFixed(2)}%"></i>${pins}${w.past ? "" : `<u class="chk-line-now" style="left:${now.toFixed(2)}%"><span>${esc(t("Now"))}</span></u>`}</div>
      <div class="chk-line-ends"><span><b>${esc(t("Epoch {n} began", { n: w.epoch }))}</b>${esc(when(s.start, s.startEst))}</span><span><b>${esc(w.past ? t("Epoch {n} ended", { n: w.epoch }) : t("Next Proof of Compute"))}</b>${esc(when(s.end, s.endEst))}</span></div>
    </div>`;
}
/** Moves "Now" along every epoch line on the screen, once in a while. */
function chkTickLine() {
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  for (const el of document.querySelectorAll("[data-chk-line]")) {
    const [start, end] = String(el.dataset.chkLine || "").split(",").map(Number);
    if (!(end > start)) continue;
    const x = Math.min(100, Math.max(0, (Date.now() - start) / (end - start) * 100)).toFixed(2) + "%";
    const now = el.querySelector(".chk-line-now"), fill = el.querySelector(".chk-line-track i");
    if (now) now.style.left = x;
    if (fill) fill.style.width = x;
  }
}
/**
 * "This epoch": read live from the chain, so it shows with or without the Checkup's file. The line, one sentence
 * that says how the epoch stands, and a row for each re-check a machine failed: when, which machines, how much.
 */
function chkAgainHtml(d) {
  const w = chkNowWords(d);
  if (!w) return "";
  const failed = w.rows.filter((x) => x.fail);
  const mach = (b) => `<span class="chk-now-m"><b>${esc(b.id)}</b> <em>${esc(b.what)}</em>${b.said ? ` <small title="${esc(t("What its own node reported about the machine in those minutes."))}">${esc(b.said)}</small>` : ""}</span>`;
  const rows = failed.length ? `<ul class="chk-now-rows">${failed.map((x) => `<li><b class="chk-pin bad">${x.n}</b><span class="when">${esc(x.when)}</span><span class="what">${x.bad.length ? x.bad.map(mach).join("") : `<span class="chk-dim">${esc(t("the records do not name the machines"))}</span>`}${x.more ? `<span class="chk-now-m chk-dim">${esc(t("and {n} more", { n: monNum(x.more) }))}</span>` : ""}</span><span class="cost">${x.short > 0.0005 ? `<b>${esc(monPct(x.short, 1))}</b> ${esc(t("of its weight"))}${chkI("now:cost")}` : ""}</span></li>`).join("")}</ul>` : "";
  // (its name stands in the middle, in a frame of its own: this is the epoch that is running, apart from the finished ones above)
  return `
    <div class="chk-nowbox">
      <div class="chk-nowbox-head"><span class="k"><i class="chk-live" aria-hidden="true"></i>${chkH("This epoch")}</span><b>${esc(w.title)}</b><span class="n">${esc(w.count)}</span></div>
      ${chkLineHtml(w)}
      <p class="chk-now-say ${w.result.cls}">${w.result.text ? `<b>${esc(w.result.text)}</b> ` : ""}${esc(w.rule)}${chkI("Re-check")}</p>
      ${rows}
      ${w.unknown ? `<p class="small">${esc(w.unknown)}</p>` : ""}
      ${failed.length && typeof chkMinuteButtons === "function" ? chkMinuteButtons(d) : ""}
    </div>`;
}

/** Machines that failed the same re-check while most other hosts were fine: one line on what to look for, or "". */
function chkTogetherLine(c) {
  const g = c && c.host && c.host.grid, tg = (g && g.together) || [];
  if (!tg.length) return "";
  const last = tg.slice().sort((a, b) => b.e - a.e || b.n - a.n)[0];
  const names = last.ids.slice(0, 3).join(", ") + (last.low > 3 ? " " + t("and {n} more", { n: monNum(last.low - 3) }) : "");
  return t("{names} failed together ({when}). Look for what they share: a server, a link, power, a script that restarts them.", { names, when: last.at ? chkWhenPast(last.at) : t("epoch {e}", { e: last.e }) });
}

/* ---- machines ------------------------------------------------------------ */

/*
 * EVERY MACHINE OF THE NODE, the one with the most trouble first (2026-12-07: "all the machines are shown? sorted
 * by the most problematic ones first?"). One line a machine; a line opens to its epochs. What can stand against a
 * machine, each from the records the list above is made from:
 *   - it failed a re-check (fell short, or gave no answer), or has no result on record for the re-check that cost
 *     an epoch (src/services/checkup.js detail(): machines)
 *   - it is not working now, or does less than the node's best machines of its kind (today's findings: down, uneven)
 *   - it proves clearly less than it did, and has stayed there (machineGrid: less)
 * A machine with nothing against it is listed after those, as fine; one that proves clearly more than it did
 * (machineGrid: more) says so. Names the node no longer lists stand apart, under a fold of their own.
 * In plain parts, so the screen, the folder's page and the folder's text say the same:
 *   { renamed, head, rows: [{ id, fine, cls: "bad" | "warn" | "ok", say, last, lines, steps, table }], gone: [the same], rest, calm, note }
 * A host that gives its machines new names every epoch: a name lives one epoch, so its rows are the names that had
 * trouble in these epochs, and `note` says that one machine can stand there under several names.
 */
function chkMachinesWords(c) {
  const h = c && c.host;
  if (!h) return null;
  const det = c.detail || {}, g = h.grid || null, todo = c.todo || [];
  const by = new Map();
  const of = (id) => { const k = String(id); let m = by.get(k); if (!m) { m = { id: k, epochs: 0, worst: 2, worstW: 0, at: [], quiet: [], down: "", slow: null, less: null }; by.set(k, m); } return m; };
  for (const x of det.machines || []) Object.assign(of(x.id), { epochs: x.epochs || 0, worst: x.worst, worstW: x.worstW || 0, at: x.at || [], quiet: x.quiet || [] });
  const down = todo.find((x) => x.kind === "down"), uneven = todo.find((x) => x.kind === "uneven");
  for (const x of (down && down.list) || []) of(x.id).down = String(x.status || "?").toLowerCase();
  for (const x of (uneven && uneven.list) || []) of(x.id).slow = { w: x.w, best: uneven.best };
  for (const x of (g && g.less) || []) of(x.id).less = x;
  // the most trouble first, for every host: not working, proving less, then how often it failed, how badly, how lately
  const trouble = (m) => m.epochs + m.quiet.length;
  const newestOf = (m) => Math.max(m.at[0] ? m.at[0][0] : 0, m.quiet[0] ? m.quiet[0][0] : 0);
  const list = [...by.values()].sort((a, b) => Number(!!b.down) - Number(!!a.down) || Number(!!b.less) - Number(!!a.less) || trouble(b) - trouble(a) || b.epochs - a.epochs || a.worst - b.worst
    || newestOf(b) - newestOf(a) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const epochCell = (e, at) => ({ t: t("Epoch {n}", { n: e }), sub: at ? chkWhenPast(at) : "", e });
  const rows = list.map((m) => {
    const say = [], lines = [];
    let steps = [];
    if (m.down) { say.push(t("not working now")); lines.push(t("Its node last reported it as {status}.", { status: m.down })); }
    if (m.less) {
      say.push(t("proves {pct} less since epoch {e}", { pct: monPct(m.less.by, 0), e: m.less.since }));
      lines.push(t("It proved about {before} up to epoch {e}, and about {after} since.", { before: monNum(m.less.before), after: monNum(m.less.after), e: m.less.since }));
      steps = [t("On its server, run nvidia-smi: every GPU should be listed, with nothing else using them."), t("Read its ML node's log from epoch {e} on.", { e: m.less.since })];
    }
    if (m.slow && m.slow.best > 0) { say.push(t("does {pct} of its best ones", { pct: monPct(m.slow.w / m.slow.best, 0) })); lines.push(t("It proves {w}; this node's best machines of the same kind prove {best}.", { w: monNum(m.slow.w), best: monNum(m.slow.best) })); }
    if (m.epochs) say.push(t(m.epochs === 1 ? "failed a re-check in 1 epoch" : "failed a re-check in {n} epochs", { n: monNum(m.epochs) }) + " (" + (m.worst === 0 ? t("no answer") : t(m.epochs === 1 ? "did {pct}" : "at worst did {pct}", { pct: monPct(m.worst, 0) })) + ")");
    if (m.quiet.length) say.push(t(m.epochs ? "may have failed in {n} more" : m.quiet.length === 1 ? "may have failed in 1 epoch" : "may have failed in {n} epochs", { n: monNum(m.quiet.length) }));
    // its epochs, the newest first: where it failed a re-check, and where it has no result for the one that cost the epoch
    const its = m.at.map(([e, rel, at, times, w, K]) => [e, 0, [epochCell(e, at), { t: rel === 0 ? t("no answer") : w > 0 ? t("did {pct} of its {w}", { pct: monPct(rel, 0), w: monNum(w) }) : t("did {pct}", { pct: monPct(rel, 0) }),
      sub: K > 0 ? t(times === 1 ? "in 1 of {k} re-checks" : "in {n} of {k} re-checks", { n: monNum(times), k: monNum(K) }) : "" }]])
      .concat(m.quiet.map(([e, at]) => [e, 1, [epochCell(e, at), { t: t("may have failed: no result on record") }]]))
      .sort((a, b) => b[0] - a[0] || a[1] - b[1]).map((x) => x[2]);
    const newest = [m.at[0] ? [m.at[0][0], m.at[0][2]] : null, m.quiet[0] ? [m.quiet[0][0], m.quiet[0][1]] : null].filter(Boolean).sort((a, b) => b[0] - a[0])[0] || null;
    return { id: m.id, fine: false, cur: !!(m.down || m.less || m.slow), cls: m.down || m.less || m.epochs >= 2 || (m.epochs && m.worst < 0.5) ? "bad" : "warn", say: say.join(" · "),
      last: newest ? (newest[1] ? chkWhenPast(newest[1]) : t("Epoch {n}", { n: newest[0] })) : "",
      lines, steps, table: its.length ? { cols: [chkCol("Epoch"), { t: t("In a re-check"), wide: 1 }], rows: its } : null };
  });
  const renamed = !!(g && g.renamed), now = g ? g.now || 0 : 0;
  const total = h.machines > 0 ? h.machines : now;             // the machines the node lists now: the same number as everywhere else
  // which machines the node has now: the ones it lists (mnow), or the newest epoch's rows of its record; a machine that is down, slower or proves less is one of them
  const nowIds = Array.isArray(h.mnow) && h.mnow.length ? new Set(h.mnow.map((x) => String(x[0]))) : g && !renamed ? new Set((g.rows || []).slice(0, now).map((r) => String(r[0]))) : null;
  const isNow = (r) => renamed || r.cur || !nowIds || nowIds.has(r.id);
  const mine = rows.filter(isNow), gone = rows.filter((r) => !isNow(r));
  // the machines it has now with nothing against them: listed too, after the others. One that proves clearly more than it did says so.
  const onRecord = new Map(((g && g.rows) || []).map(([id, codes]) => [String(id), (codes || []).filter((x) => x && x !== "g").length]));
  const better = new Map(((g && g.more) || []).map((x) => [String(x.id), x]));
  const fine = renamed || !nowIds ? [] : [...nowIds].filter((id) => !by.has(id)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((id) => {
    const up = better.get(id), on = onRecord.get(id) || 0;
    return up
      ? { id, fine: true, cur: false, cls: "ok", say: t("fine · proves {pct} more since epoch {e}", { pct: monPct(up.by, 0), e: up.since }), last: "",
        lines: [t("It proved about {before} up to epoch {e}, and about {after} since.", { before: monNum(up.before), after: monNum(up.after), e: up.since }),
          t("If something was changed on it around epoch {e}, it worked. Try the same on a like machine that proves less.", { e: up.since })], steps: [], table: null }
      : { id, fine: true, cur: false, cls: "ok", say: on > 0 ? t(on === 1 ? "fine · no failed re-check in its 1 epoch" : "fine · no failed re-check in its {n} epochs", { n: monNum(on) }) : t("new · no finished epoch yet"),
        last: "", lines: [], steps: [], table: null };
  });
  fine.sort((a, b) => Number(better.has(b.id)) - Number(better.has(a.id)));      // (the ones that prove more first; the rest stay by name)
  const unnamed = renamed || !g ? 0 : Math.max(0, total - mine.length - fine.length);
  return {
    renamed,
    head: g ? t(total === 1 ? "1 machine" : "{n} machines", { n: monNum(total) }) + (renamed ? "" : mine.length ? " · " + t(mine.length === 1 ? "1 needs a look" : "{n} need a look", { n: monNum(mine.length) }) : total > 0 ? " · " + t("all fine") : "") : "",
    rows: mine.concat(fine),
    gone,
    note: renamed && rows.length ? t("This host gives its machines new names every epoch, so one machine can stand here under several names.") : "",
    rest: unnamed && (mine.length || fine.length) ? t(unnamed === 1 ? "1 more machine has nothing on record yet." : "{n} more machines have nothing on record yet.", { n: monNum(unnamed) }) : "",
    calm: mine.length || fine.length ? "" : g ? t(total === 1 ? "Its machine is fine: nothing on record against it." : "All {n} machines are fine: nothing on record against them.", { n: monNum(total) })
      : t("Its machines have not been read yet. They fill in by themselves, a few epochs a minute.")
  };
}
/** …on the screen: a line a machine, which opens to its epochs. */
function chkMachinesHtml(c, words) {
  const w = words || chkMachinesWords(c);
  if (!w) return "";
  const SHOWN = 8, GONE = 60;
  const row = (r) => {
    const inside = `${r.lines.map((x) => `<p class="small">${esc(x)}</p>`).join("")}${r.steps.length ? `<div class="chk-do"><b>${esc(t("What to try"))}</b><ol>${r.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}${r.table ? chkFindingTable(r.table) : ""}`;
    const line = `<i class="chk-dot ${r.cls}" aria-hidden="true"></i><b class="nm">${esc(r.id)}</b><span class="say">${esc(r.say)}</span>${r.last ? `<span class="last">${esc(t("last: {when}", { when: r.last }))}</span>` : `<span class="last"></span>`}`;
    return inside ? `<details class="chk-mrow"><summary>${line}</summary>${inside}</details>` : `<div class="chk-mrow flat"><div class="sum">${line}</div></div>`;
  };
  const fold = (label, rows, more) => (rows.length ? `<details class="chk-more-row chk-mfold"><summary>${esc(label)}</summary><div class="chk-mlist">${rows.map(row).join("")}</div>${more ? `<p class="small">${esc(more)}</p>` : ""}</details>` : "");
  const first = w.rows.slice(0, SHOWN), others = w.rows.slice(SHOWN), fineIn = others.filter((r) => r.fine).length;
  // (what the fold holds is said on it: how many of them are fine)
  const moreLabel = t(others.length === 1 ? "1 more machine" : "{n} more machines", { n: monNum(others.length) })
    + (fineIn && fineIn === others.length ? " · " + t(fineIn === 1 ? "it is fine" : "all fine") : fineIn ? " · " + t("{n} of them fine", { n: monNum(fineIn) }) : "");
  return `${first.length ? `<div class="chk-mlist">${first.map(row).join("")}</div>` : w.calm ? `<p class="chk-calm">${esc(w.calm)}</p>` : ""}
    ${fold(w.renamed ? t("{n} more names, from earlier epochs", { n: monNum(others.length) }) : moreLabel, others, "")}
    ${fold(t(w.gone.length === 1 ? "1 earlier machine, no longer on the node" : "{n} earlier machines, no longer on the node", { n: monNum(w.gone.length) }), w.gone.slice(0, GONE),
    w.gone.length > GONE ? t("The {n} with the most trouble are shown.", { n: GONE }) : "")}
    ${[w.rest, w.note].filter(Boolean).map((x) => `<p class="small">${esc(x)}</p>`).join("")}`;
}

/* ---- reminders ------------------------------------------------------------ */

/*
 * REMINDERS (2026-12-06: "the power we would have is the reminders, easy, understandable reminders"). What the bell
 * tells (renderer/watch.js), said in four short lines, with the two switches right here: on this computer, and on
 * the phone (renderer/phone.js). Only in the app, and only for a node the person keeps: a page has no bell.
 */
const CHK_REMIND = ["A machine stops working close to a Proof of Compute", "A machine fails a re-check", "Something can cost the whole epoch", "An epoch is paid: how much, and of how much"];
function chkRemindWords(d) {
  if (typeof monKept !== "function" || typeof phoneButtonHtml !== "function" || !d || !d.address) return null;
  const kept = monKept(d.address) ? ((typeof MON !== "undefined" && MON && MON.nodes) || []).find((n) => n.address === d.address) || null : null;
  const own = !!kept && typeof monOwn === "function" && monOwn(kept);
  const on = own || !!(kept && kept.alert), phone = typeof phoneOn === "function" && phoneOn();
  return { kept: !!kept, own, on, phone,
    chip: !kept ? { cls: "half", text: t("Off") } : on ? { cls: "calm", text: phone ? t("On, and on your phone") : t("On") } : { cls: "half", text: t("Off") } };
}
function chkRemindHtml(d) {
  const w = chkRemindWords(d);
  if (!w) return "";
  const here = !w.kept ? `<span class="small">${esc(t("Follow this node first: the button is at the top of this page."))}</span>`
    : w.own ? `<span class="chk-chip calm">${esc(t("On: it is your node"))}</span>`
    : `<button type="button" class="mon-quiet mon-alert${w.on ? " on" : ""}" data-chk-alert aria-pressed="${w.on ? "true" : "false"}">${esc(w.on ? t("Alerts on") : t("Alert me"))}</button>`;
  return chkFoldSecHtml("Reminders", "", `
    <p class="small">${esc(t("GNOT tells you when:"))}</p>
    <ul class="chk-remind">${CHK_REMIND.map((x) => `<li>${esc(t(x))}</li>`).join("")}</ul>
    <div class="chk-remind-row"><span><b>${esc(t("On this computer"))}</b>${here}</span>${w.kept ? `<span><b>${esc(t("On your phone"))}</b>${phoneButtonHtml("chk-phone")}</span>` : ""}</div>
    <p class="small">${esc(t("It looks every 15 minutes while GNOT runs, also when it sits near the clock."))}</p>`, w.chip);
}

/* ---- before and after -------------------------------------------------- */

/*
 * SINCE YOU GOT GNOT. The first time GNOT has a Checkup for a node this person keeps (their own, or one they
 * follow), this computer keeps how the node stood that day (the baseline the Checkup hands over) and, from then on,
 * every finished epoch set against the same epoch "as it stood that day" (src/services/checkup.js since()). Kept
 * here, per node; nothing is sent.
 *
 * Decided 2026-12-02. It starts the same way for everyone, by itself, so nothing depends on a mark, and what a node
 * fixed before GNOT had it is never counted. And it claims nothing: it says what changed since that day and what
 * that comes to, never that GNOT did it.
 */
const CHK_START = "gnot.checkupStart";
function chkStarts() { try { return JSON.parse(localStorage.getItem(CHK_START) || "{}"); } catch (_) { return {}; } }
function chkStart(address) { return chkStarts()[address] || null; }
function chkSetStart(address, start) {
  const all = chkStarts();
  if (start) all[address] = start; else delete all[address];
  try { localStorage.setItem(CHK_START, JSON.stringify(all)); } catch (_) { /* compared for this session only */ }
}
/** A node this person keeps, seen with a Checkup for the first time: the day the count starts. true when it started now. */
function chkEnsureStart(address, c) {
  if (!address || !c || chkStart(address)) return false;
  if (typeof monKept === "function" && !monKept(address)) return false;
  return chkBegin(address, c);
}
/** Begin comparing from today, with how the node stands now. */
function chkBegin(address, c) {
  if (!c || !c.baseline || c.baseline.keep === null) return false;
  chkSetStart(address, { at: new Date().toISOString(), epoch: c.epoch, base: c.baseline, rows: [], place: c.place ? [c.place.place, c.place.of] : null });
  return true;
}
/** Keep the epochs that have been compared: the Checkup's file only holds the last 30. */
function chkKeepRows(address, c) {
  const st = chkStart(address);
  if (st && c && c.journal && c.journal.snap && !(c.since && Array.isArray(c.since.rows))) {      // no finished epoch yet: the node's make-up is kept all the same
    st.snap = c.journal.snap; st.snapEpoch = c.journal.snapEpoch; st.log = c.journal.log || [];
    chkSetStart(address, st);
  }
  if (!st || !c || !c.since || !Array.isArray(c.since.rows)) return;
  st.rows = c.since.rows.slice(-400);
  // …and what changed on the node, as the Checkup noticed it (src/services/checkup.js journal)
  if (c.journal && c.journal.snap) { st.snap = c.journal.snap; st.snapEpoch = c.journal.snapEpoch; st.log = c.journal.log || []; }
  chkSetStart(address, st);
}
const chkDay = (iso) => new Date(iso).toLocaleDateString(monLang(), { month: "short", day: "numeric" });
/** One change on the node, in words (src/services/checkup.js changes). */
function chkChangeWords(x) {
  const model = (m) => String(m || "").split("/").pop();
  if (x.k === "machines") { const n = Math.abs(x.b - x.a); return t(x.b > x.a ? (n === 1 ? "1 machine more: {a} → {b}" : "{n} machines more: {a} → {b}") : (n === 1 ? "1 machine fewer: {a} → {b}" : "{n} machines fewer: {a} → {b}"), { n: monNum(n), a: monNum(x.a), b: monNum(x.b) }); }
  if (x.k === "gpus") return t("GPUs it reports: {a} → {b}", { a: monNum(x.a), b: monNum(x.b) });
  if (x.k === "model+") return t("Now also runs {model}", { model: model(x.m) });
  if (x.k === "model-") return t("No longer runs {model}", { model: model(x.m) });
  if (x.k === "fee") return t("Gives up {b} of its pay for models it does not run, {a} before", { a: monPct(x.a, 0), b: monPct(x.b, 0) });
  if (x.k === "work") return t(x.b > x.a ? "Work proved on {model}: {a} → {b} ({pct} more)" : "Work proved on {model}: {a} → {b} ({pct} less)", { model: model(x.m), a: monNum(x.a), b: monNum(x.b), pct: monPct(Math.abs(x.b / x.a - 1), 0) });
  return "";
}
/** "What changed on the node": the changes the Checkup noticed since the day it was first had, newest first, as a table. */
function chkJournalHtml(st, c) {
  const log = ((c && c.journal && c.journal.log) || st.log || []).slice().reverse();
  const head = `<div class="chk-sub slim"><h4>${chkH("What changed on the node")}</h4><span>${esc(t("noticed by itself, newest first"))}</span></div>`;
  if (!log.length) return `${head}<p class="small">${esc(t("Nothing about its machines, GPUs, models or model fees has changed since {day}.", { day: chkDay(st.at) }))}</p>`;
  return `${head}${chkFindingTable({ cols: [chkCol("Epoch"), chkCol("What changed", { wide: 1 })],
    rows: log.slice(0, 12).map((x) => [{ t: t("Epoch {n}", { n: x.e }), sub: x.at ? chkDay(x.at) : "" }, { t: chkChangeWords(x.ch[0]), lines: x.ch.slice(1).map(chkChangeWords) }]) })}${log.length > 12 ? `<p class="small">${esc(t("The newest 12 of {n} are shown.", { n: monNum(log.length) }))}</p>` : ""}`;
}

/** "Since you got GNOT": a folded section at the foot of the card. */
function chkBeforeAfterHtml(d) {
  const c = d.checkup, st = chkStart(d.address);
  if (!st || !c) return "";
  const sn = c.since;
  const side = t("since {day}, epoch {n}", { day: chkDay(st.at), n: st.epoch });
  if (!sn || !sn.epochs) {
    return chkFoldSecHtml("Since you got GNOT", side, `<div class="chk-ba"><p class="chk-ba-wait">${esc(t("GNOT has kept how this node stood on {day}. Once epoch {n} has been paid and is in the records (a day or two after it ends), this shows how it has gone since, next to how it stood that day.", { day: chkDay(st.at), n: st.epoch + 1 }))}</p>${(st.log || []).length ? chkJournalHtml(st, c) : ""}</div>`);
  }
  const up = sn.brought >= 0.5, down = sn.brought <= -0.5;
  const pct = sn.without > 0 ? Math.abs(sn.brought) / sn.without : 0;
  const per100 = (v) => (v === null || v === undefined ? "—" : monNum(Math.round(v * 100)));
  const share = (v) => (v === null || v === undefined ? "—" : monPct(v, 1));
  const max = Math.max(1, ...sn.rows.map((r) => Math.max(r[1], r[2])));
  const cols = sn.rows.slice(-45).map((r) => {
    const tip = [t("Epoch {n}", { n: r[0] }), t("Paid {gnk}", { gnk: chkGnk(r[1]) }), t("As it stood that day: about {gnk}", { gnk: chkGnk(r[2]) })];
    return `<div class="chk-ba-col" tabindex="0" data-chk-tip="${esc(JSON.stringify(tip))}"><i class="made" style="height:${(100 * r[1] / max).toFixed(2)}%"></i><u style="bottom:${(100 * r[2] / max).toFixed(2)}%"></u></div>`;
  }).join("");
  const row = (label, before, after, better) => `<tr><td>${esc(label)}</td><td class="n">${esc(before)}</td><td class="n${better === true ? " chk-good" : better === false ? " chk-bad" : ""}"><b>${esc(after)}</b></td></tr>`;
  const cmp = (a, b, lowerIsBetter) => (a === null || b === null || a === undefined || b === undefined || Math.abs(a - b) < 0.005 ? null : lowerIsBetter ? b < a : b > a);
  const lostB = sn.lostBefore[1] ? sn.lostBefore[0] / sn.lostBefore[1] : 0, lostS = sn.lostSince[1] ? sn.lostSince[0] / sn.lostSince[1] : 0;
  let streak = 0;
  for (let i = sn.rows.length - 1; i >= 0 && !sn.rows[i][5]; i--) streak++;
  return chkFoldSecHtml("Since you got GNOT", side, `<div class="chk-ba">
    <div class="chk-tiles">
      <div class="mon-tile"><div class="mon-tile-label">${chkH("Paid to it since")}</div>
        <div class="mon-tile-num">${esc(chkGnk(sn.made))}</div>
        <div class="mon-tile-sub">${esc(chkEpochs(sn.epochs))}</div></div>
      <div class="mon-tile"><div class="mon-tile-label">${chkH("As it stood that day")} ${chkEst()}</div>
        <div class="mon-tile-num">${esc(t("about {gnk}", { gnk: chkGnk(sn.without) }))}</div>
        <div class="mon-tile-sub">${esc(t("the same epochs, as it stood on {day}", { day: chkDay(st.at) }))}</div></div>
      <div class="mon-tile chk-ba-result${up ? " up" : down ? " down" : ""}"><div class="mon-tile-label">${chkH("The difference")} ${chkEst()}</div>
        <div class="mon-tile-num">${up ? "+" : down ? "−" : ""}${esc(chkGnk(Math.abs(sn.brought)))}</div>
        <div class="mon-tile-sub">${esc(up ? t("{pct} more than as it stood that day", { pct: monPct(pct, 0) }) : down ? t("{pct} less than as it stood that day", { pct: monPct(pct, 0) }) : t("the same as it stood that day"))}</div></div>
    </div>
    <div class="chk-split">
      <div>
        <div class="chk-table"><table>
          <tr><th></th><th class="n">${chkH("Before")}</th><th class="n">${chkH("Since")}</th></tr>
          ${row(t("Paid for every 100 GNK its weight was worth"), per100(sn.keepBefore), per100(sn.keepSince), cmp(sn.keepBefore, sn.keepSince, false))}
          ${row(t("Epochs that paid nothing"), t("{n} of {of}", { n: sn.lostBefore[0], of: sn.lostBefore[1] }), t("{n} of {of}", { n: sn.lostSince[0], of: sn.lostSince[1] }), cmp(lostB, lostS, true))}
          ${row(t("Taken off by re-checks"), share(sn.cutBefore), share(sn.cutSince), cmp(sn.cutBefore, sn.cutSince, true))}
          ${row(t("Fees for models it does not run"), share(sn.feeBefore), share(sn.feeSince), cmp(sn.feeBefore, sn.feeSince, true))}
          ${st.place && c.place ? row(t("Its place among the hosts"), t("{n} of {of}", { n: st.place[0], of: st.place[1] }), t("{n} of {of}", { n: c.place.place, of: c.place.of }), cmp(st.place[0] / st.place[1], c.place.place / c.place.of, true)) : ""}
          ${row(t("Epochs in a row with none lost"), "—", monNum(streak), null)}
        </table></div>
        <ul class="chk-rows">
          ${sn.weightKnown ? `<li><span>${esc(t("From its machines proving more"))}</span><b>${sn.fromWeight >= 0 ? "+" : "−"}${esc(chkGnk(Math.abs(sn.fromWeight)))}</b></li>` : ""}
          <li><span>${esc(t("From being paid more of what its weight is worth"))}</span><b>${sn.fromKeeping >= 0 ? "+" : "−"}${esc(chkGnk(Math.abs(sn.fromKeeping)))}</b></li>
        </ul>
      </div>
      <div>
        <div class="chk-ba-chart" role="img" aria-label="${esc(t("Epoch by epoch since that day: what it was paid, and what it would have been paid as it stood that day"))}">${cols}</div>
        <div class="chk-axis"><span>${esc(t("Epoch {n}", { n: sn.from }))}</span><span>${esc(t("Epoch {n}", { n: sn.to }))}</span></div>
        <div class="chk-legend"><span><i class="made"></i>${esc(t("Paid"))}</span><span><u class="chk-ba-key"></u>${esc(t("As it stood that day"))}</span></div>
      </div>
    </div>
    <p class="small">${esc(t("\"As it stood that day\" is an estimate: the same epochs, with the machines it had on {day} and the part of its worth it was paid before.", { day: chkDay(st.at) }))}${sn.weightKnown ? "" : " " + esc(t("Its machines of that day are not on record, so only what it is paid of its weight's worth is compared."))} <span class="chk-ba-links"><a href="#" data-chk-restart>${esc(t("Count again from today"))}</a></span></p>
    ${chkJournalHtml(st, c)}
  </div>`);
}

/* ---- the picture: made and missed ------------------------------------- */

/** One whole split in three: paid, whole epochs lost, cut from its pay. The figures are listed beside it. */
function chkBar(made, lost, cut, tall) {
  const tot = made + lost + cut;
  if (!(tot > 0)) return "";
  const part = (cls, v, name) => v > 0 ? `<i class="${cls}${tall && v / tot < 0.08 ? " narrow" : ""}" style="flex:${(v / tot).toFixed(5)} 1 0" data-chk-tip="${esc(JSON.stringify([`${chkGnk(v)} · ${chkAbout(v / tot)}`, name]))}">${tall && v / tot >= 0.04 ? `<b>${esc(chkAbout(v / tot))}</b>` : ""}</i>` : "";
  return `<div class="chk-bar${tall ? " tall" : ""}" role="img" aria-label="${esc(t("Paid {made}, epochs that paid nothing {lost}, taken off the pay {cut}", { made: chkGnk(made), lost: chkGnk(lost), cut: chkGnk(cut) }))}">` +
    part("made", made, t("Paid")) + part("lost", lost, t("Epochs that paid nothing")) + part("cut", cut, t("Taken off the pay")) + `</div>`;
}

/**
 * Epoch by epoch: a column an epoch, what was paid at the bottom, what was cut above it, a lost epoch in full.
 * open: on a node's card a column opens that epoch's own breakdown (chkEpochHtml); the epoch that is open is marked.
 */
function chkEpochsChart(h, win, open) {
  const by = new Map((h.days || []).map((x) => [x[0], x]));
  const opens = (e) => (open ? ` data-chk-epoch="${e}" role="button" aria-label="${esc(t("Epoch {n}", { n: e }))}"` : "");
  const max = Math.max(1, ...(h.days || []).map((x) => x[1] + x[2] + x[3] + x[4]));
  let cols = "";
  for (let e = win.from; e <= win.to; e++) {
    const x = by.get(e);
    if (!x) { cols += `<div class="chk-col none" data-chk-tip="${esc(JSON.stringify([t("Epoch {n}", { n: e }), t("Did not take part")]))}"></div>`; continue; }
    const [, paid, lost, cut, fees] = x;
    const rows = [t("Epoch {n}", { n: e })];
    if (lost > 0) rows.push(t("Paid nothing: {gnk} lost", { gnk: chkGnk(lost) }));
    else {
      rows.push(t("Paid {gnk}", { gnk: chkGnk(paid) }));
      if (cut >= 1) rows.push(t("Taken off by re-checks: {gnk}", { gnk: chkGnk(cut) }));
      if (fees >= 1) rows.push(t("Fees for models it does not run: {gnk}", { gnk: chkGnk(fees) }));
    }
    const pc = (v) => (100 * v / max).toFixed(2);
    cols += `<div class="chk-col${open ? " opens" : ""}${open && open.e === e ? " sel" : ""}" tabindex="0"${opens(e)} data-chk-tip="${esc(JSON.stringify(rows))}">` +
      (lost > 0 ? `<i class="lost" style="height:${pc(lost)}%"></i>` : `<i class="cut" style="height:${pc(cut + fees)}%"></i><i class="made" style="height:${pc(paid)}%"></i>`) + `</div>`;
  }
  return `<div class="chk-epochs" role="img" aria-label="${esc(t("Epoch by epoch: what was paid, what was cut, and the epochs lost"))}">${cols}</div>
    <div class="chk-axis"><span>${esc(t("Epoch {n}", { n: win.from }))}</span><span>${esc(t("Epoch {n}", { n: win.to }))}</span></div>`;
}

/** The key under a bar. With the figures given, each part's share of the whole stands beside its name. */
function chkLegend(made, lost, cut) {
  const tot = (made || 0) + (lost || 0) + (cut || 0);
  const pct = (v) => (tot > 0 ? ` <b>${esc(chkAbout(v / tot, v > 0 && v / tot < 0.01 ? 1 : 0))}</b>` : "");
  return `<div class="chk-legend"><span><i class="made"></i>${esc(t("Paid"))}${pct(made)}</span><span><i class="lost"></i>${esc(t("Epochs that paid nothing"))}${pct(lost)}</span><span><i class="cut"></i>${esc(t("Taken off the pay"))}${pct(cut)}</span></div>`;
}

/* ---- whose doing an epoch was, and the machines behind it --------------- */

/** The part of the other hosts that were hit in an epoch (a kept Checkup from before 2 Dec 2026 has only the count). */
const chkPart = (o) => (o && typeof o.part === "number" ? o.part : o && o.of > 0 ? o.hit / o.of : 0);
/** Was a bad epoch network-wide? "most" | "half" | "own" (the others were mostly fine) | "unknown" (it could not be compared). */
const chkWhose = (x) => (x.wide === "most" ? "most" : x.wide === "half" ? "half" : x.others || x.hosts ? "own" : "unknown");
/** …as a table cell: how many of the other hosts were hit too, and what that points to. */
const chkWhoseCell = (w, x) => {
  const n = x && x.others ? t("{k} of {of}", { k: monNum(x.others.hit), of: monNum(x.others.of) }) : "";
  return w === "most" ? { t: t("most of the network"), cls: "wide", sub: n } : w === "half" ? { t: t("about half of the network"), cls: "half", sub: n } : w === "own" ? { t: t("not network-wide"), cls: "yours", sub: n } : "—";
};
/** The time of a re-check in a finished epoch, in this computer's time: "Wed, Nov 18, 5:56 PM". */
const chkWhenPast = (iso) => (iso ? new Date(iso).toLocaleString(monLang(), { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
/** "A did 13% of its 27,000" or "A gave no answer": a machine that failed a re-check. */
const chkLowName = ([id, rel, w]) => (rel === 0 ? t("{id} gave no answer", { id }) : w > 0 ? t("{id} did {pct} of its {w}", { id, pct: monPct(rel, 0), w: monNum(w) }) : t("{id} did {pct}", { id, pct: monPct(rel, 0) }));
/** The machines behind a bad epoch, in words: { lines, what, when }, or null when that epoch's machines are not on record. */
function chkMachWords(m) {
  if (!m) return null;
  if (!m.n) return { lines: [], what: t("the records do not name the machines"), when: "" };
  const parts = [];
  if (m.lowN > 3) parts.push(t("{k} of its {n} machines failed:", { k: monNum(m.lowN), n: monNum(m.machines) }));
  for (const x of m.low.slice(0, 3)) parts.push(chkLowName(x));
  if (m.lowN > 3) parts.push(t("and {n} more", { n: monNum(m.lowN - 3) }));
  if (m.how !== "low" && m.silentN) {
    parts.push(m.silentN >= m.machines ? t("no result on record for any of its {n} machines", { n: monNum(m.machines) })
      : m.silentN > 3 ? t("no result on record for {k} of its {n} machines ({list}, …)", { k: monNum(m.silentN), n: monNum(m.machines), list: m.silent.slice(0, 2).join(", ") })
      : t("no result on record for {list}", { list: m.silent.join(", ") }));
  }
  const day = chkWhenPast(m.at);
  // (in a table the day stays on one line: the spaces inside it do not break)
  return { lines: parts, what: parts.join("; ").replace(/:;/g, ":"), when: day.replace(/ /g, " ").replace(/-/g, "‑") };
}
/** …as table cells: the epoch with the time underneath, and the machines. */
const chkEpochCell = (x) => { const w = chkMachWords(x.mach); return w && w.when ? { t: t("Epoch {n}", { n: x.e }), sub: w.when, e: x.e } : { t: t("Epoch {n}", { n: x.e }), e: x.e }; };
const chkMachCell = (x) => { const w = chkMachWords(x.mach); return !w ? "—" : w.lines && w.lines.length > 1 ? { t: w.lines[0], lines: w.lines.slice(1) } : w.what; };

/* ---- one epoch, opened from the picture -------------------------------- */

/*
 * AN EPOCH'S OWN BREAKDOWN. A click on an epoch (its column in the picture, its name in a table, its square above
 * the machines) opens what the records hold about that one epoch for this node: what happened, when, which
 * machines, how the other hosts did, and what to do about it. The same records as the list below, cut by epoch, so
 * it brings no figure of its own. Which epoch is open is kept for this look only.
 */
let chkEpochOpen = { address: "", e: null };
/** Open an epoch of a node (e: null closes whichever is open). */
function chkSetEpoch(address, e) { chkEpochOpen = e === null || e === undefined || !address ? { address: "", e: null } : { address, e }; }
/** The epoch that is open on this node's card, or null. */
const chkEpochSel = (d) => (d && chkEpochOpen.address === d.address && chkEpochOpen.e !== null ? { e: chkEpochOpen.e } : null);
/** Times of one day run together: "Fri, Nov 13: 4:10 AM, 9:22 AM · Sat, Nov 14: 1:03 AM". */
function chkTimes(list) {
  const days = [];
  for (const iso of list || []) {
    if (!iso) continue;
    const at = new Date(iso);
    const day = at.toLocaleDateString(monLang(), { weekday: "short", month: "short", day: "numeric" }), time = at.toLocaleTimeString(monLang(), { hour: "numeric", minute: "2-digit" });
    const last = days[days.length - 1];
    if (last && last.day === day) last.times.push(time); else days.push({ day, times: [time] });
  }
  return days.map((x) => `${x.day}: ${x.times.join(", ")}`).join(" · ");
}
/**
 * One epoch of a node in plain parts, so the screen and anything else that wants it say the same:
 * { e, verdict: { cls, label }, figs: [{ label, value }], rows: [{ k, t, lines, chip }], note, prev, next }, or null
 * for an epoch it did not take part in. found: chkFindings(c, d), to name the thing on the list that says what to do.
 */
function chkEpochWords(c, e, found) {
  const h = c && c.host, x = h ? (h.days || []).find((r) => r[0] === e) : null;
  if (!x) return null;
  const det = c.detail || {}, be = (det.byEpoch || {})[e] || null;
  const [, paid, lost, cut, fees] = x;
  const full = be && be.full > 0 ? be.full : paid + lost + cut + fees;
  const missed = lost + cut + fees;
  const z = lost > 0 ? ((det.lost || []).find((r) => r.e === e) || (h.zero || []).find((r) => r.e === e) || { e, gnk: lost, cause: "other" }) : null;
  const b = z ? null : (det.bad || []).find((r) => r.e === e) || null;
  const m = (h.mach && h.mach[e]) || (z && z.mach) || (b && b.mach) || null;
  const others = (z && z.others) || (b && b.others) || (be && be.others) || null;
  const whose = z ? chkWhose(z) : b ? chkWhose(b) : "";
  const usual = det.usualKnown ? det.usual || 0 : null;
  const share = full > 0 ? cut / full : 0, over = be ? be.over || 0 : b ? b.over || 0 : 0;
  const wideCls = whose === "most" ? "wide" : whose === "half" ? "half" : "";

  const verdict = z ? { cls: wideCls || "now", label: t("Paid nothing") } : b ? { cls: wideCls || "yours", label: t("Paid less") } : { cls: "calm", label: full > 0 && (cut + fees) / full >= 0.1 ? t("Paid less") : cut >= 1 || fees >= 1 ? t("Paid, a little less") : t("Paid in full") };
  const happened = z ? (z.cause === "confirmation" ? t("In a re-check its machines did {pct} of its weight. Under about half, an epoch pays nothing.", { pct: monPct(z.ratio || 0, 0) })
      : z.cause === "missed" ? t("It missed {pct} of its requests. Over about 10%, an epoch can pay nothing.", { pct: monPct(z.missed || 0, 1) })
      : t("It was paid nothing, and the records do not say why."))
    : b ? t("A re-check took {pct} off its weight. The whole epoch was paid on what was left.", { pct: monPct(share, 0) })
    : [fees >= 1 && full > 0 ? t("Fees for models it does not run took {pct} off.", { pct: monPct(fees / full, fees / full < 0.1 ? 1 : 0) }) : "",
      cut >= 1 ? (usual !== null && over > 0.5 ? t("Re-checks took {pct} off. The usual host: {net}.", { pct: monPct(share, 1), net: monPct(usual, 1) }) : t("Re-checks took {pct} off: the small cut every host gets.", { pct: monPct(share, 1) }))
        : t("Every re-check passed.")].filter(Boolean).join(" ");

  const figs = [{ label: t("Its weight was worth"), value: chkGnk(full) }, { label: t("Paid"), value: chkGnk(paid) },
    { label: t("Missed"), value: missed >= 1 ? `${chkGnk(missed)} · ${monPct(full > 0 ? missed / full : 0, full > 0 && missed / full < 0.1 ? 1 : 0)}` : t("Nothing") }];

  const rows = [{ k: t("What happened"), t: happened }];
  const evs = ((c.evAt || {})[e] || []).filter(Boolean);
  const times = chkTimes(evs), K = m ? m.events : evs.length;
  // the epoch as a line, like the running one: from when it began to when it ended, a dot at each re-check. A dot
  // is red when a machine failed that re-check, green when every machine passed it, and grey when the records
  // cannot say (a machine has no result on record for it).
  let line = null;
  const began = (c.began || {})[e], ended = (c.began || {})[e + 1];
  if (began && ended && evs.length && Date.parse(ended) > Date.parse(began)) {
    const any = (m && m.lowAny) || [], same = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 1500;
    const per = m && Array.isArray(m.per) && m.per.length === evs.length ? m.per : null;     // [failed, no result] for each re-check
    const located = any.every((x) => (x[3] || 1) === 1);      // every failure has its re-check: the others can be said to have passed
    const clean = !z && !b && cut < 1;                        // paid on its full weight: no re-check took anything off
    const more = (n) => (n > 0 ? [t("and {n} more", { n: monNum(n) })] : []);
    line = { epoch: e, past: true, span: { start: Date.parse(began), end: Date.parse(ended), startEst: !!(c.beganEst || {})[e], endEst: !!(c.beganEst || {})[e + 1] },
      rows: evs.map((iso, i) => {
        const cost = !!((z || b) && m && m.n === i + 1);
        // (what a machine did in a re-check after the one that lost the epoch is not the cause: such a dot only says so)
        if (z && m && m.n && i + 1 > m.n) return { n: i + 1, at: Date.parse(iso), when: chkWhenPast(iso), fail: false, dim: true, tip: [t("Re-check {n} · {when}", { n: i + 1, when: chkWhenPast(iso) }), t("The epoch was already lost.")] };
        const here = any.filter((x) => x[2] && same(x[2], iso));
        const named = cost && (m.low || []).length ? m.low.slice(0, 4).map(chkLowName) : here.slice(0, 4).map(([id, worst, , , work]) => chkLowName([id, worst, work]));
        const failed = Math.max(per ? per[i][0] : 0, cost ? m.lowN || 0 : 0, here.length), quiet = per ? per[i][1] : cost && m.how && m.how !== "low" ? m.silentN || 0 : 0;
        const fail = cost || failed > 0;
        const dim = !fail && (per ? quiet > 0 : !clean && !(m && m.machines && located));
        const tip = [t("Re-check {n} · {when}", { n: i + 1, when: chkWhenPast(iso) }), cost ? t(z ? "The one that cost the epoch." : "The one the epoch was paid on.") : "",
          ...named, ...(named.length ? more(failed - named.length) : failed ? [t(failed === 1 ? "1 machine failed it" : "{n} machines failed it", { n: monNum(failed) })] : []),
          quiet ? t(quiet === 1 ? "1 machine has no result on record" : "{n} machines have no result on record", { n: monNum(quiet) }) : "",
          !fail && !dim ? t("Every machine passed") : ""].filter(Boolean);
        return { n: i + 1, at: Date.parse(iso), when: chkWhenPast(iso), fail, dim, tip };
      }) };
  }
  if (!line && (times || K)) rows.push({ k: t("Re-checks"), t: t(K === 1 ? "1 in this epoch" : "{k} in this epoch", { k: monNum(K) }), lines: [times].filter(Boolean) });
  if (m && m.machines) {
    const SHOWN = 8, silent = m.how && m.how !== "low" ? m.silentN || 0 : 0;
    const silentLine = !silent ? "" : silent >= m.machines ? t("None of its {n} machines has a result on record: they may have failed", { n: monNum(m.machines) }) : t("{list}: no result on record, may have failed", { list: chkNames(m.silent || [], 6) });
    if ((z || b) && m.n) {
      // the re-check the epoch was paid on, with its machines: the same ones its row in the list names. (What a
      // machine did in a later re-check of an epoch that was already lost is not the cause, so it is not listed.)
      const low = m.low || [], shown = Math.min(SHOWN, low.length);
      const lines = low.slice(0, shown).map(chkLowName).concat(m.lowN > shown ? [t("and {n} more", { n: monNum(m.lowN - shown) })] : []).concat(silentLine ? [silentLine] : []);
      rows.push({ k: t("The one that cost"), t: line && m.at ? t("Re-check {n} · {when}", { n: m.n, when: chkWhenPast(m.at) }) : chkWhenPast(m.at) || t("Re-check {n}", { n: m.n }), lines: lines.length ? lines : [t("the records do not name the machines")] });
      const here = new Set(low.map((x) => String(x[0])));
      const other = b ? (m.lowAny || []).filter((x) => !here.has(String(x[0]))).map((x) => x[0]) : [];
      if (other.length) rows.push({ k: t("Other re-checks"), t: t(other.length === 1 ? "{list} failed another one. It did not change the pay." : "{list} failed another one. That did not change the pay.", { list: chkNames(other, 6) }) });
    } else {
      // its machines in this epoch: every one that failed a re-check, with how and when
      const any = m.lowAny || [];
      const lines = any.slice(0, SHOWN).map(([id, worst, at, , work]) => chkLowName([id, worst, work]) + (at ? " · " + chkWhenPast(at) : "")).concat(any.length > SHOWN ? [t("and {n} more", { n: monNum(any.length - SHOWN) })] : []).concat(silentLine ? [silentLine] : []);
      rows.push({ k: t("Machines"), t: any.length ? t(any.length === 1 ? "1 of its {n} failed a re-check" : "{k} of its {n} failed a re-check", { k: monNum(any.length), n: monNum(m.machines) }) : silent ? t("None is on record as failed") : t(m.machines === 1 ? "Its machine passed" : "All {n} passed", { n: monNum(m.machines) }), lines });
    }
  }
  if (others && others.of > 0) rows.push({ k: t("Other hosts"), t: t("{k} of {of} were hit too ({pct})", { k: monNum(others.hit), of: monNum(others.of), pct: monPct(chkPart(others), 0) }),
    chip: z || b ? { cls: whose === "most" ? "wide" : whose === "half" ? "half" : "yours", text: whose === "most" ? t("most of the network") : whose === "half" ? t("about half of the network") : t("not network-wide") } : null });
  if (fees >= 1) rows.push({ k: t("Fees"), t: t("{gnk} for models it did not run", { gnk: chkGnk(fees) }) });
  // a close call: still paid, but near a line that costs the whole epoch
  const close = z ? null : (h.close || []).find((r) => r.e === e) || null;
  if (close) rows.push({ k: t("Close call"), t: close.ratio !== null && close.ratio !== undefined && close.ratio < 0.7 ? t("Its re-checks stood at {pct}. Under about half, it would have paid nothing.", { pct: monPct(close.ratio, 0) })
    : t("{pct} of its requests missed. Over about 10%, it can pay nothing.", { pct: monPct(close.missed || 0, 1) }) });
  const st = typeof chkStart === "function" && c.address ? chkStart(c.address) : null;
  const changed = (((c.journal && c.journal.log) || (st && st.log) || []).find((r) => r.e === e) || {}).ch || [];
  if (changed.length) rows.push({ k: t("Changed on the node"), t: chkChangeWords(changed[0]), lines: changed.slice(1).map(chkChangeWords) });

  // what to do about it stands once, on the list: name the thing there
  const on = (kind) => (found && found.reach ? found.reach.find((f) => f.kind === kind && !f.done) : null);
  const todo = z && whose !== "most" && whose !== "half" ? on("lost") : !z && (b ? whose !== "most" && whose !== "half" : over > 0.5) ? on("confirm") : !z && fees >= 1 ? on("fees") : null;
  const note = todo ? t("What to do: \"{title}\", on the list below.", { title: todo.title })
    : whose === "most" ? t("Nothing to do: most of the network was hit too.")
    : whose === "half" ? t("About half of the network was hit too, so it is not clear whose doing it was.") : "";
  const took = (h.days || []).map((r) => r[0]).sort((p, q) => p - q), i = took.indexOf(e);
  return { e, verdict, figs, line, rows, note, prev: i > 0 ? took[i - 1] : null, next: i >= 0 && i < took.length - 1 ? took[i + 1] : null };
}
/** The open epoch as HTML: "" when none is open on this node, or it is no longer among its epochs. */
function chkEpochHtml(c, d, found) {
  const sel = chkEpochSel(d);
  const w = sel ? chkEpochWords({ ...c, address: d.address }, sel.e, found || chkFindings(c, d)) : null;
  if (!w) return "";
  const step = (e, label) => (e === null ? `<span class="off">${esc(label)}</span>` : `<a href="#" data-chk-epoch="${e}" title="${esc(t("Epoch {n}", { n: e }))}">${esc(label)}</a>`);
  return `<div class="chk-ep" data-chk-ep="${w.e}">
    <div class="chk-ep-head">
      <div class="chk-ep-title"><b>${esc(t("Epoch {n}", { n: w.e }))}</b>${chkI("One epoch")}<span class="chk-chip ${w.verdict.cls}">${esc(w.verdict.label)}</span></div>
      <div class="chk-ep-nav">${step(w.prev, "‹ " + t("Earlier"))}${step(w.next, t("Later") + " ›")}<a href="#" data-chk-epoch-close>${esc(t("Close"))}</a></div>
    </div>
    ${w.line ? chkLineHtml(w.line) : ""}
    <div class="chk-ep-figs">${w.figs.map((f) => `<span><i>${esc(f.label)}</i><b>${esc(f.value)}</b></span>`).join("")}</div>
    <dl class="chk-ep-rows">${w.rows.map((r) => `<dt>${esc(r.k)}</dt><dd>${esc(r.t)}${r.chip ? ` <span class="chk-chip ${r.chip.cls}">${esc(r.chip.text)}</span>` : ""}${(r.lines || []).map((x) => `<div class="small">${esc(x)}</div>`).join("")}</dd>`).join("")}</dl>
    ${w.note ? `<p class="small chk-ep-note">${esc(w.note)}</p>` : ""}
  </div>`;
}
/** Open an epoch's breakdown on the node's card (or close it: the same column clicked again), without drawing the page again. */
function chkOpenEpoch(d, e, fromChart) {
  if (!d || !d.checkup) return;
  const same = chkEpochOpen.address === d.address && chkEpochOpen.e === e;
  chkSetEpoch(d.address, e === null || (same && fromChart) ? null : e);
  const box = document.getElementById("chk-epoch");
  if (!box) return;
  box.innerHTML = chkEpochHtml(d.checkup, d);
  const sel = chkEpochSel(d);
  document.querySelectorAll("#chk-card .chk-epochs .chk-col").forEach((col) => col.classList.toggle("sel", !!sel && Number(col.dataset.chkEpoch) === sel.e));
  const main = document.getElementById("mon-main");
  if (main) chkWire(main);                                   // the new lines have their own "i" and their own steps to other epochs
  // opened from a table further down: bring the breakdown into view, under the picture it belongs to
  if (sel && !fromChart && box.scrollIntoView) box.scrollIntoView({ block: "center", behavior: "smooth" });
}

/* ---- a node's Checkup: what it found ----------------------------------- */

/*
 * EVERYTHING THE CHECKUP FOUND about a node, each thing once, in plain parts, so the screen, the folder's page and
 * the folder's text all say the same:
 *   now     what costs GNK while it lasts: a warning about the running epoch, machines that are not working
 *   reach   what was within its reach in these epochs, from the records, the biggest first. Their figures add up to
 *           reachGnk: epochs that paid nothing, failed re-checks, fees for models it did not run. Only the epochs in
 *           which the other hosts were fine are in it (src/services/checkup.js detail(): "most" of the network hit
 *           at once is probably not this node, "about half" is not clear, anything less is this node's own).
 *   more    what could make it earn more from here on: estimates (slower machines, software, a model to move to)
 *   can     the three in that order, less what has stopped by itself
 *   wide    what it missed along with the network: { gnk, most, half, usual, table }, or null. Nothing to do.
 *   ok      what was looked for and not found, as short lines
 *   paid, reachGnk, wideGnk, whole   the top of the card: reachGnk + wideGnk = all it missed; paid + that = whole
 *   split   the same by whose doing: { own, half, most, normal, stopped, usual }
 * A thing: { group, key, kind, m, live, level, done, title, gnk, fig (HTML), figKey, est, fact, steps, table, notes }.
 * table: { what: "epochs" | "machines" | "figures", cols: [{ t, n }], rows: [[text | { t, cls, sub, lines, e }]] }.
 */
function chkFindings(c, d) {
  const h = c && c.host;
  if (!h) return { can: [], now: [], reach: [], more: [], wide: null, ok: [], split: null, paid: 0, reachGnk: 0, wideGnk: 0, whole: 0 };
  const det = c.detail || {}, todo = c.todo || [];
  const find = (kind) => todo.find((x) => x.kind === kind) || null;
  const sum = (list, k) => list.reduce((a, x) => a + (x[k] || 0), 0);
  const renamed = !!(h.grid && h.grid.renamed);      // a host that renames its machines every epoch: none can be followed
  const past = (gnk) => `<b>${esc(chkGnk(gnk))}</b>`;
  const thing = (o) => ({ live: false, level: 0, done: false, est: false, gnk: 0, fig: "", figKey: "fig:past", fact: "", steps: [], table: null, notes: [], m: null, ...o });
  const of = (list, w) => list.filter((x) => (w === "own" ? ["own", "unknown"].includes(chkWhose(x)) : chkWhose(x) === w));
  const now = [], reach = [], more = [];

  /* right now: warnings about the epoch that is running, then machines that are not working */
  for (const m of todo.filter((x) => /^live-/.test(x.kind)).sort((a, b) => (b.level || 0) - (a.level || 0))) {
    now.push(thing({ group: "now", key: m.key, kind: m.kind, m, live: true, level: m.level, gnk: m.atStake || 0, fig: chkAmount(m), figKey: "fig:live", title: chkTitle(m), fact: chkText(m), steps: chkDo(m, d) }));
  }
  const mDown = find("down");
  if (mDown) now.push(thing({ group: "now", key: mDown.key, kind: "down", m: mDown, gnk: mDown.gnkDay || 0, est: mDown.gnkDay > 0, fig: chkAmount(mDown), figKey: "fig:day", title: chkTitle(mDown), fact: chkText(mDown), steps: chkDo(mDown, d),
    table: { what: "machines", cols: [chkCol("Machine"), { t: t("Its node last reported") }], rows: (mDown.list || []).map((x) => [x.id, String(x.status || "?").toLowerCase()]) } }));

  /* re-checks that took weight off. WHAT IS USUAL is the network's middle host, never this node's own middle epoch
     (src/services/checkup.js detail()). What its other paid epochs cost over that is its own too: a little in many
     epochs. It is counted when it comes to half a percent of its pay or more, or when it stands beside epochs that
     were its own anyway; under that it is left with the usual, so the bar and the list never disagree. */
  const bad = (det.bad || []).slice().sort((a, b) => b.e - a.e);
  const ownBad = of(bad, "own"), halfBad = of(bad, "half"), mostBad = of(bad, "most");
  const badOwn = sum(ownBad, "over"), badHalf = sum(halfBad, "over"), badMost = sum(mostBad, "over");
  const mConfirm = find("confirm");
  const usualKnown = !!det.usualKnown;
  const smallAll = usualKnown ? det.overSmall || 0 : 0;
  const smallOwn = smallAll > 0.5 && (ownBad.length > 0 || ((h.paidWorth || 0) > 0 && smallAll / h.paidWorth >= 0.005)) ? smallAll : 0;
  const smallEpochs = smallOwn ? det.smallEpochs || 0 : 0;
  const normalCut = Math.max(0, (h.confirmCut || 0) - badOwn - badHalf - badMost - smallOwn);
  const confirmCan = (h.confirmCut || 0) > 0.5 && (ownBad.length > 0 || smallOwn > 0 || (!usualKnown && !!mConfirm && !bad.length));
  const together = chkTogetherLine(c);
  if (confirmCan) {
    const ownGnk = badOwn + smallOwn, ownEpochs = ownBad.length + smallEpochs;
    // the machine that failed most often over its epochs on record: where to start
    const roll = renamed ? [] : det.machines || [];
    const first = roll.find((x) => x.epochs >= 2 || x.worst < 0.8) || null;
    const startWith = first ? t(first.epochs === 1 ? "Start with {id}: it failed in 1 epoch{when}." : "Start with {id}: it failed in {k} epochs{when}.", { id: first.id, k: monNum(first.epochs), when: first.last && first.last.at ? ", " + t("last {when}", { when: chkWhenPast(first.last.at) }) : "" }) : "";
    const fact = ownBad.length ? t(ownEpochs === 1 ? "A failed re-check cut its pay in 1 epoch." : "Failed re-checks cut its pay in {k} epochs.", { k: monNum(ownEpochs) })
      : smallOwn ? t(smallEpochs === 1 ? "In 1 epoch its re-checks came out a little under the usual host's." : "In {k} epochs its re-checks came out a little under the usual host's.", { k: monNum(smallEpochs) })
      : chkText(mConfirm);
    const table = ownBad.length ? { what: "epochs", cols: [chkCol("Epoch"), chkCol("Taken off", { n: true }), chkCol("Machines that failed", { wide: true }), chkCol("Cost", { n: true })],
      rows: ownBad.map((b) => [chkEpochCell(b), monPct(b.share, 0), chkMachCell(b), chkGnk(b.over)])
        .concat(smallOwn ? [[{ t: t(smallEpochs === 1 ? "1 more epoch, a little" : "{k} more epochs, a little each", { k: monNum(smallEpochs) }), cls: "dim" }, "", "", chkGnk(smallOwn)]] : []) } : null;
    const close = (h.close || []).length ? [t("Close calls, still paid: {list}.", { list: h.close.slice(0, 6).map((x) => (x.ratio !== null && x.ratio < 0.7 ? t("epoch {n} (re-checks at {pct})", { n: x.e, pct: monPct(x.ratio, 0) }) : t("epoch {n} ({pct} of requests missed)", { n: x.e, pct: monPct(x.missed, 1) }))).join(", ") })] : [];
    const steps = chkDo({ kind: "confirm" }, d);
    reach.push(thing({ group: "reach", key: mConfirm ? mConfirm.key : "confirm", kind: "confirm", m: mConfirm, gnk: ownGnk, fig: ownGnk > 0.5 ? past(ownGnk) : "", title: t("Pass every re-check"), fact,
      steps: [startWith || (renamed ? t("Its machines get new names every epoch, so go by the newest epochs in the table below.") : steps[1]), together, steps[0]].filter(Boolean), table, notes: close }));
  }

  /* whole epochs that paid nothing */
  const lostRows = ((det.lost && det.lost.length ? det.lost : h.zero) || []).slice().sort((a, b) => b.e - a.e);
  const ownLostRows = of(lostRows, "own"), halfLostRows = of(lostRows, "half"), mostLostRows = of(lostRows, "most");
  const ownLost = sum(ownLostRows, "gnk"), halfLost = sum(halfLostRows, "gnk"), mostLost = sum(mostLostRows, "gnk");
  const why = (z) => (z.cause === "confirmation" ? t("re-checks at {pct} of its weight", { pct: monPct(z.ratio || 0, 0) }) : z.cause === "missed" ? t("missed {pct} of its requests", { pct: monPct(z.missed || 0, 1) }) : t("the records do not say why"));
  if ((h.lost || 0) > 0.5 && ownLostRows.length) {
    const m = find("lost"), one = ownLostRows.length === 1 ? ownLostRows[0] : null;
    const by = {};
    for (const z of ownLostRows) { const k = z.cause === "confirmation" || z.cause === "missed" ? z.cause : "other"; by[k] = (by[k] || 0) + 1; }
    const fact = one ? (one.cause === "confirmation" ? t("In a re-check its machines did {pct} of its weight. Under about half, an epoch pays nothing.", { pct: monPct(one.ratio || 0, 0) })
        : one.cause === "missed" ? t("It missed {pct} of its requests. Over about 10%, an epoch can pay nothing.", { pct: monPct(one.missed || 0, 1) })
        : t("The records do not say why."))
      : chkText({ kind: "lost", by, epochs: h.epochs });
    const table = { what: "epochs", cols: [chkCol("Epoch"), { t: t("What happened") }, chkCol("Machines that failed", { wide: true }), chkCol("Lost", { n: true })],
      rows: ownLostRows.map((z) => [z.cause === "confirmation" ? chkEpochCell(z) : { t: t("Epoch {n}", { n: z.e }), e: z.e }, why(z), z.cause === "confirmation" ? chkMachCell(z) : "—", chkGnk(z.gnk)]) };
    reach.push(thing({ group: "reach", key: m ? m.key : "lost", kind: "lost", m, gnk: ownLost, fig: past(ownLost), title: chkTitle({ kind: "lost", times: ownLostRows.length, e: one ? one.e : null }), fact,
      steps: chkDo({ kind: "lost", by }, d), table }));
  }

  /* fees for the models it does not run: its own choice, so its own whether or not it still pays them */
  const mFees = find("fees"), feesPaid = h.feesPaid || 0;
  if (mFees) reach.push(thing({ group: "reach", key: mFees.key, kind: "fees", m: mFees, gnk: feesPaid, fig: feesPaid > 0.5 ? past(feesPaid) : chkAmount(mFees), figKey: feesPaid > 0.5 ? "fig:past" : "fig:day", title: chkTitle(mFees), fact: chkText(mFees), steps: chkDo(mFees, d) }));
  else if (feesPaid > 0.5) reach.push(thing({ group: "reach", key: "fees", kind: "fees", done: true, gnk: feesPaid, fig: past(feesPaid), title: t("Fees for models it did not run"),
    fact: t("Up to epoch {e}. It runs all {n} models now, so nothing more is taken.", { e: det.feesLast !== null && det.feesLast !== undefined ? det.feesLast : c.window.to, n: (h.models || []).length }) }));

  /* machines that failed together, when nothing above says so */
  if (together && !confirmCan) reach.push(thing({ group: "reach", key: "together", kind: "together", title: t("Machines that failed together"), fact: together, steps: [t("Read their logs for those minutes.")] }));

  /* what could make it earn more, as found today: estimates */
  for (const m of todo.filter((x) => !/^live-/.test(x.kind) && !["lost", "confirm", "fees", "down"].includes(x.kind))) {
    let table = null;
    if (m.kind === "uneven") table = { what: "machines", cols: [chkCol("Machine"), chkCol("Work it proved", { n: true }), chkCol("Next to its best ones", { n: true }), chkCol("ML node software")],
      rows: (m.list || []).map((x) => [x.id, monNum(x.w), m.best > 0 ? monPct(x.w / m.best, 0) : "—", x.v || "—"])
        .concat([[{ t: t("Its best ones"), cls: "dim" }, { t: monNum(m.best), cls: "dim" }, { t: monPct(1, 0), cls: "dim" }, { t: m.vBest || "—", cls: "dim" }]]) };
    else if (m.kind === "peer") {
      const rows = (m.table || []).slice(0, 5);
      if (rows.length > 1) table = { what: "figures", cols: [chkCol("ML node software"), chkCol("Work per GPU", { n: true }), { t: t("Machines"), n: true }, chkCol("Hosts", { n: true })],
        rows: rows.map((r) => [r.version === m.v ? { t: r.version + " · " + t("its own"), cls: "dim" } : String(r.version), monNum(r.perGpu), monNum(r.machines), monNum(r.hosts)]) };
    }
    more.push(thing({ group: "more", key: m.key, kind: m.kind, m, gnk: m.gnkDay || 0, size: m.size || 0, est: true, fig: chkAmount(m), figKey: "fig:day", title: chkTitle(m), fact: chkText(m), steps: chkDo(m, d), table }));
  }

  reach.sort((a, b) => Number(a.done) - Number(b.done) || (b.gnk || 0) - (a.gnk || 0));
  more.sort((a, b) => (b.size || 0) - (a.size || 0));

  /* what it missed along with the network: nothing to do */
  const wideGnk = halfLost + mostLost + badHalf + badMost + normalCut;
  const wideRows = mostLostRows.concat(halfLostRows).map((z) => [z.e, [{ t: t("Epoch {n}", { n: z.e }), e: z.e }, t("paid nothing: {why}", { why: why(z) }), chkGnk(z.gnk), chkWhoseCell(chkWhose(z), z)]])
    .concat(mostBad.concat(halfBad).map((b) => [b.e, [{ t: t("Epoch {n}", { n: b.e }), e: b.e }, t("re-checks took {pct} off", { pct: monPct(b.share, 0) }), chkGnk(b.over), chkWhoseCell(chkWhose(b), b)]]))
    .sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  if (normalCut > 0.5) wideRows.push([{ t: t("The small cut every host gets"), cls: "dim" }, { t: usualKnown ? t("the usual host: up to {pct} an epoch", { pct: monPct(det.usual || 0, 1) }) : "", cls: "dim" }, { t: chkGnk(normalCut), cls: "dim" }, ""]);
  const wide = wideGnk > 0.5 ? { gnk: wideGnk, most: mostLost + badMost, half: halfLost + badHalf, usual: normalCut,
    table: { what: "epochs", cols: [chkCol("Epoch"), { t: t("What happened") }, { t: t("GNK"), n: true }, chkCol("Other hosts hit")], rows: wideRows } } : null;

  /* what was looked for and not found */
  const ok = [];
  if ((h.epochs || 0) > 0 && !(h.zero || []).length) ok.push(t("No epoch lost"));
  if ((h.epochs || 0) > 0 && !confirmCan && !bad.length) ok.push(t("Re-checks passed"));
  if (!mFees && feesPaid < 0.5 && (h.models || []).length) ok.push(t("Runs every model"));
  if (!mDown && (h.machines || 0) > 0) ok.push(t((h.machines || 0) === 1 ? "Its machine is working" : "Every machine is working"));

  const split = { own: ownLost + badOwn + smallOwn + feesPaid, half: halfLost + badHalf, most: mostLost + badMost, normal: normalCut, stopped: mFees ? 0 : feesPaid, usual: usualKnown ? det.usual || 0 : null };
  // whole: what its weight was worth in these epochs = paid + everything it missed. Every percentage at the top is a part of it.
  return { can: now.concat(reach.filter((f) => !f.done), more), now, reach, more, wide, ok, split, paid: h.made || 0, reachGnk: split.own, wideGnk, whole: (h.made || 0) + split.own + wideGnk };
}

/* ---- a node's Checkup: on the screen ----------------------------------- */

/** A table: epochs, machines or figures, one line each. */
function chkFindingTable(tb) {
  const cell = (x, col) => {
    const o = x && typeof x === "object" ? x : { t: x, cls: "" };
    const tag = o.cls && o.cls !== "dim";
    // e: the cell names an epoch, and opens that epoch's own breakdown (chkEpochHtml)
    const text = o.e ? `<a href="#" class="chk-ep-link" data-chk-epoch="${Number(o.e)}">${esc(o.t)}</a>` : esc(o.t);
    return `<td class="${col && col.n ? "n" : ""}${o.cls === "dim" ? " chk-dim" : ""}">${tag ? `<span class="chk-chip ${o.cls}">${esc(o.t)}</span>` : text}${(o.lines || []).map((y) => `<div>${esc(y)}</div>`).join("")}${o.sub ? `<div class="small">${esc(o.sub)}</div>` : ""}</td>`;
  };
  return `<div class="chk-table"><table><tr>${tb.cols.map((col) => `<th${col.n ? ` class="n"` : ""}${col.wide ? ` style="min-width:240px"` : ""}>${esc(col.t)}${col.i ? chkI(col.i) : ""}</th>`).join("")}</tr>${tb.rows.map((r) => `<tr>${r.map((x, i) => cell(x, tb.cols[i])).join("")}</tr>`).join("")}</table></div>`;
}
/** One thing, as a row that opens: its number, its name, one sentence, its figure. Inside: what to do, then its epochs or machines. */
function chkFindingHtml(f, number) {
  const inside = `${f.steps.length ? `<div class="chk-do"><b>${esc(t("What to do"))}</b><ol>${f.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}${f.table ? chkFindingTable(f.table) : ""}${f.notes.map((x) => `<p class="small">${esc(x)}</p>`).join("")}`;
  const mark = f.live || f.group === "now" ? `<span class="chk-warn" aria-hidden="true">!</span>` : f.done ? `<span class="chk-tick" aria-hidden="true">✓</span>` : `<span class="chk-n">${number}</span>`;
  const head = `${mark}<span class="chk-thing-t"><b>${esc(f.title)}</b><small>${esc(f.fact)}</small></span>${f.fig ? `<span class="chk-amt">${f.fig}${chkI(f.figKey)}</span>` : f.done ? `<span class="chk-amt"></span>` : ""}`;
  const cls = `chk-thing${f.live ? " live l" + f.level : ""}${f.done ? " done" : ""}`;
  // (a thing stands folded: its name says what to do and its figure how much; only a serious warning about the running epoch stands open)
  return inside ? `<li class="${cls}"><details${f.live && f.level >= 2 ? " open" : ""}><summary>${head}</summary><div class="chk-thing-in">${inside}</div></details></li>` : `<li class="${cls}"><div class="chk-thing-flat">${head}</div></li>`;
}
/** A list of things under a small heading: its name with its "i", and a few words or a figure beside it. */
function chkListHtml(key, side, list, from) {
  if (!list.length) return "";
  let n = from || 0;
  return `<div class="chk-sub"><h4>${chkH(key)}</h4>${side ? `<span>${side}</span>` : ""}</div><ol class="chk-things">${list.map((f) => chkFindingHtml(f, f.live || f.done || f.group === "now" ? 0 : ++n)).join("")}</ol>`;
}
/**
 * A whole split into named parts, as one bar with its key: [[class, GNK, name, a line more for its readout], …].
 * ofWhat: what the percentages are parts of, said in each part's readout, so a part is never read as a rate.
 */
function chkPartsBar(parts, total, ofWhat) {
  const shown = parts.filter((p) => p[1] > 0.5);
  if (!shown.length || !(total > 0)) return "";
  const pct = (v) => (ofWhat ? ofWhat(chkAbout(v / total)) : chkAbout(v / total));
  return `<div class="chk-bar tall chk-whose" role="img" aria-label="${esc(shown.map((p) => `${p[2]}: ${chkGnk(p[1])}`).join(", "))}">${shown.map(([cls, v, name, more]) => `<i class="${cls}${v / total < 0.08 ? " narrow" : ""}" style="flex:${(v / total).toFixed(5)} 1 0" data-chk-tip="${esc(JSON.stringify([`${chkGnk(v)} · ${pct(v)}`, name].concat(more ? [more] : [])))}"><b>${esc(v / total < 0.005 ? "< 1%" : chkAbout(v / total))}</b></i>`).join("")}</div>
    <div class="chk-legend">${shown.map(([cls, v, name]) => `<span><i class="${cls}"></i>${esc(name)} <b>${esc(chkGnk(v))}</b> · ${esc(chkAbout(v / total))}</span>`).join("")}</div>`;
}
/**
 * The top of the card, in plain parts: { whole, took, parts: [{ cls, key, gnk, share, sub, tip }], place, trend }.
 * What its weight was worth in these epochs, split in three: paid, missed within its reach, missed network-wide.
 * (2026-12-07: "paid X, could have been paid Y" made what was missed look small beside the total. So the missed
 * amount stands by itself, each part with its share of the whole, in its own frame, on the bar and in its "i".)
 */
function chkHeroWords(c, found) {
  const h = c.host, pl = c.place || null;
  const took = t("in {n} of the last {of} epochs", { n: monNum(h.epochs), of: monNum(c.window.epochs) });
  const whole = found.whole || 0, share = (v) => chkShare(v, whole), all = chkGnk(whole);
  const reach = found.reachGnk > 0.5 ? found.reachGnk : 0, wide = found.wideGnk > 0.5 ? found.wideGnk : 0;
  // is it getting better? what it was paid of its worth in the last 7 epochs, next to the 7 before
  const win = (k) => (h.windows || []).find((w) => w.epochs === k) || null, w7 = win(7), w14 = win(14);
  const rate = (w) => { const sum = w.made + w.lost + w.cut + w.fees; return sum > 0 ? w.made / sum : null; };
  let trend = null;
  if (w7 && w14 && w7.in > 0 && w14.in - w7.in > 0) {
    const before = { made: w14.made - w7.made, lost: w14.lost - w7.lost, cut: w14.cut - w7.cut, fees: w14.fees - w7.fees };
    const a = rate(w7), b = rate(before);
    if (a !== null && b !== null) trend = { now: a, before: b, dir: a - b > 0.01 ? "up" : b - a > 0.01 ? "down" : "" };
  }
  const ofWorth = (v) => t("{gnk}: {pct} of the {all} its weight was worth in these epochs.", { gnk: chkGnk(v), pct: share(v), all });
  const parts = [
    { cls: "made", key: "Paid", gnk: h.made || 0, share: share(h.made || 0),
      sub: took + (h.feesReceived > 1 ? " · " + t("includes {gnk} in fees from other hosts", { gnk: chkGnk(h.feesReceived) }) : ""),
      tip: [whole > 0 ? ofWorth(h.made || 0) : t("GNK it was paid in these epochs."), h.feesReceived > 1 ? t("{gnk} of it are fees from other hosts, for models they do not run.", { gnk: chkGnk(h.feesReceived) }) : ""] },
    { cls: "own", key: "Missed, within its reach", gnk: reach, share: share(reach), sub: reach ? t("what to do about it is below") : t("nothing within its reach was missed"),
      tip: [reach ? ofWorth(reach) : "", t("Missed while the other hosts were fine: epochs that paid nothing, failed re-checks, and fees for models it did not run."), reach ? t("\"What to do\" below adds up to this.") : ""] },
    { cls: "normal", key: "Missed, network-wide", gnk: wide, share: share(wide), sub: t("nothing to do"),
      tip: [wide ? ofWorth(wide) : "", t("Missed when about half of the hosts or more were hit in the same epoch, and the small cut every host gets."), t("Nothing to do about it.")] }
  ];
  return { whole, took, parts, place: pl ? { place: pl.place, of: pl.of } : null, trend };
}
function chkHeroHtml(c, found) {
  const w = chkHeroWords(c, found), h = c.host, none = !(h.epochs > 0);
  // a frame for each part: its colour on the bar, its name with its "i", its GNK, its share, and a few words
  const fig = (p) => {
    const empty = p.cls !== "made" && !(p.gnk > 0.5);
    if (p.cls === "normal" && empty) return "";                       // nothing was missed network-wide: no frame for it
    const value = none && p.cls !== "made" ? "—" : empty ? t("Nothing") : chkGnk(p.gnk);
    return `<div class="chk-hero-fig ${p.cls}${empty && !none ? " good" : ""}"><span><i class="${p.cls}"></i>${esc(t(p.key))}${chkTipI(t(p.key), p.tip)}</span><b>${esc(value)}${!none && !empty && w.whole > 0 ? `<u>${esc(p.share)}</u>` : ""}</b><small>${esc(none && p.cls !== "made" ? t("no epoch finished yet") : p.sub)}</small></div>`;
  };
  // the bar, to scale: a part says its name, its GNK and its share inside itself as far as it has room
  const shown = w.parts.filter((p) => p.gnk > 0.5);
  const inside = (p, part) => (part >= 0.3 ? `${t(p.key)} · ${chkGnk(p.gnk)} · ${p.share}` : part >= 0.13 ? `${chkGnk(p.gnk)} · ${p.share}` : part >= 0.045 ? p.share : "");
  const bar = w.whole > 0 && shown.length > 1 ? `<div class="chk-bar tall chk-hero-bar" role="img" aria-label="${esc(shown.map((p) => `${t(p.key)}: ${chkGnk(p.gnk)}, ${p.share}`).join("; "))}">${shown.map((p) => {
    const part = p.gnk / w.whole, text = inside(p, part);
    return `<i class="${p.cls}${part < 0.08 ? " narrow" : ""}" style="flex:${part.toFixed(5)} 1 0" data-chk-tip="${esc(JSON.stringify([t(p.key), `${chkGnk(p.gnk)} · ${p.share}`]))}">${text ? `<b>${esc(text)}</b>` : ""}</i>`;
  }).join("")}</div>` : "";
  const worth = !none && w.whole > 0 ? `<span>${esc(t("Its weight was worth"))}${chkI("Its weight was worth")}: <b>${esc(chkGnk(w.whole))}</b></span>` : "";
  const tr = w.trend ? `<span class="chk-trend ${w.trend.dir}">${esc(t("Last 7 epochs"))}${chkI("Last 7 epochs")}: <b>${esc(monPct(w.trend.now, 0))}</b> ${esc(t("of its worth paid"))} · ${esc(t("the 7 before: {pct}", { pct: monPct(w.trend.before, 0) }))}</span>` : "";
  return `<div class="chk-hero">
    <div class="chk-hero-figs">${w.parts.map(fig).join("")}</div>
    ${bar}
    <div class="chk-hero-foot">${worth}${w.place ? `<span>${esc(t("Place"))}${chkI("Place")}: <b>${esc(t("{place} of {of} hosts", { place: monNum(w.place.place), of: monNum(w.place.of) }))}</b></span>` : ""}${tr}</div>
  </div>`;
}

/** While this computer works the Checkup out (about a minute the first time). */
function chkPreparingHtml(p, oneNode) {
  return `<div class="chk-prep" data-chk-prep><span class="chk-spin" aria-hidden="true"></span><div>
    <b>${esc(oneNode ? t("Working out this node's Checkup & Optimizer") : t("Working out the network's Checkup & Optimizer"))}</b>
    <p class="small">${esc(t("It reads the last 30 finished epochs from the network, on this computer: about a minute the first time, then only the new epochs. This page fills in by itself."))}
      <span data-chk-prep-note>${p && p.note ? esc(t("Reading {what}…", { what: p.note })) : ""}</span></p></div></div>`;
}
/**
 * The kept Checkup was worked out during an earlier epoch. What is said about the running epoch is read live either way;
 * the finished epochs are being read again, and the page fills in by itself (chkWaitForIt, while it is being worked out).
 */
function chkBehindHtml(x) {
  if (!x || !x.behind) return "";
  const what = t("The finished epochs below were worked out during epoch {old}; epoch {now} is running now. Each host's share of the network is read live.", { old: monNum(x.fileEpoch), now: monNum(x.epoch) });
  return x.working
    ? `<div class="chk-prep" data-chk-prep><span class="chk-spin" aria-hidden="true"></span><div><b>${esc(t("Being brought up to date"))}</b>
        <p class="small">${esc(what)} ${esc(t("The rest fills in by itself, in about a minute."))} <span data-chk-prep-note></span></p></div></div>`
    : `<div class="chk-prep"><div><b>${esc(t("Not up to date yet"))}</b><p class="small">${esc(what)} ${esc(t("The rest is read again in a few minutes."))}</p></div></div>`;
}
function chkProblemHtml(problem) {
  return `<div class="chk-prep"><div><b>${esc(t("The Checkup & Optimizer could not be worked out just now"))}</b>
    <p class="small">${esc(problem)} ${esc(t("It tries again when this page is refreshed."))}</p></div></div>`;
}
/** Ask every few seconds until the working out is done, then load the page again. One wait at a time. */
function chkWaitForIt() {
  if (window.chkWaiting) return;
  window.chkWaiting = setInterval(async () => {
    let st = null;
    try { st = await api("monitorCheckupState"); } catch (_) { return; }
    const note = document.querySelector("[data-chk-prep-note]");
    if (note && st && st.note) note.textContent = t("Reading {what}…", { what: st.note });
    if (st && st.working) return;
    clearInterval(window.chkWaiting); window.chkWaiting = null;
    if (!document.querySelector("[data-chk-prep]")) return;      // the person has moved on
    if (MON.view === "node") monLoad(true); else { await monLoadOverview(true); monRenderMain(); }
  }, 3000);
}

/* ---- the Checkup opens and closes ---------------------------------------
   Closed, it is one bar: its name, a line that says what it is, its main
   figures and a button. Open, it is everything. Which way a person left it is
   remembered on this computer, for a node's page and the network page apart. */
const CHK_OPEN = "gnot.checkup.open.";
function chkIsOpen(where) { try { return localStorage.getItem(CHK_OPEN + where) === "1"; } catch (_) { return false; } }
function chkSetOpen(where, open) { try { localStorage.setItem(CHK_OPEN + where, open ? "1" : "0"); } catch (_) { /* for this look only */ } }
const CHK_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12h4.2l2.3-6.5 4.2 13 2.4-6.5h5.9"/></svg>`;
const CHK_CHEV = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>`;
/** The top of the Checkup: its mark, its name, and one line that says what it is. */
const chkTopHtml = (title, about) => `<span class="chk-badge">${CHK_ICON}</span><span class="chk-name"><b>${esc(title)}</b>${about ? `<small>${esc(about)}</small>` : ""}</span>`;
/** The Checkup with nothing to open yet: being worked out, or a short note. */
function chkPlainHtml(id, title, about, body) {
  return `<div class="card chk chk-fold open"${id ? ` id="${id}"` : ""}><div class="chk-top still">${chkTopHtml(title, about)}</div><div class="chk-body">${body}</div></div>`;
}
/** The Checkup as a section that opens and closes. glance: [{ label, value, sub, est, bad }], the figures the closed bar gives. */
function chkFoldHtml(where, id, title, about, when, glance, body) {
  const open = chkIsOpen(where);
  return `<div class="card chk chk-fold${open ? " open" : ""}" id="${id}" data-chk-fold="${where}">
    <button type="button" class="chk-top" data-chk-toggle aria-expanded="${open ? "true" : "false"}" aria-controls="${id}-body">
      ${chkTopHtml(title, about)}
      <span class="chk-toggle"><span class="closed">${esc(t("Open"))}</span><span class="opened">${esc(t("Close"))}</span>${CHK_CHEV}</span>
      <span class="chk-glance">${glance.filter(Boolean).map((g) => `<span><i>${esc(g.label)}</i><b${g.bad ? ` class="chk-bad"` : ""}>${esc(g.value)}</b>${g.est ? `<em><u>${esc(t("estimate"))}</u></em>` : g.sub ? `<em>${esc(g.sub)}</em>` : ""}</span>`).join("")}</span>
    </button>
    <div class="chk-body" id="${id}-body"${open ? "" : " hidden"}>
      <p class="chk-when">${esc(when)}</p>
      ${body}
      <div class="chk-end"><button type="button" class="mon-quiet" data-chk-toggle data-chk-end>${esc(t("Close"))}</button></div>
    </div>
  </div>`;
}

/*
 * WHOSE NODE (2026-12-07: "you don't want hundreds looking at your node and what problems might be there"). A node's
 * own Checkup & Optimizer is for whoever runs it. The node whose wallet is on this computer gets it with nothing
 * asked. For any other node the main process hands the page no Checkup at all (d.yours is ""), and this stands in
 * its place: one button, and behind it one sentence to sign with the node's key, in the operator's own terminal,
 * with Gonka's own program, and a field for the line it prints (src/services/proof.js). No passphrase and no
 * recovery words are asked for here, and nothing is sent anywhere: the line is held against the keys the network
 * has for the node, on this computer.
 */
const CHK_CODES = "gnot.proofCodes";
const CHKY = { address: "", open: false, where: "server", code: "", commands: null, pasted: "", busy: false, error: "" };
function chkYoursCodes() { try { return JSON.parse(localStorage.getItem(CHK_CODES) || "{}"); } catch (_) { return {}; } }
function chkYoursKeep(address, code) {
  const all = chkYoursCodes();
  if (code) all[address] = code; else delete all[address];
  try { localStorage.setItem(CHK_CODES, JSON.stringify(all)); } catch (_) { /* a new code next time */ }
}
function chkYoursWhy(why) {
  if (!why) return "";
  if (why === "nothing") return t("There is no signature in that. Paste the line that starts with \"Signature:\".");
  if (why === "no-fit") return t("That line was not made by this node's key for this sentence. Copy the command again, run it where this node's key is, and paste what it prints.");
  if (why === "no-keys") return t("The network holds no key for this node yet, so there is nothing to hold the line against. Try again once the node has taken part in an epoch.");
  return t("Couldn't read the network: {why}", { why: String(why).replace(/^net:/, "") });
}
function chkYoursHtml(d) {
  const y = CHKY.address === d.address && CHKY.open ? CHKY : null;
  const about = t("What this node was paid, what it missed, and what to do about it. For whoever runs the node.");
  const top = `<div class="chk-top still">${chkTopHtml(t("Checkup & Optimizer"), about)}${y ? "" : `<button type="button" class="chk-toggle chk-yours-go" data-chk-yours>${esc(t("This is my node"))}</button>`}</div>`;
  if (!y) return `<div class="card chk chk-fold chk-yours" id="chk-card">${top}</div>`;
  const where = y.where === "wallet" ? "wallet" : "server";
  const tab = (id, label) => `<button type="button" class="chk-yours-tab${where === id ? " on" : ""}" data-chk-yours-where="${id}" aria-pressed="${where === id ? "true" : "false"}">${esc(label)}</button>`;
  const cmd = y.commands ? y.commands[where] : "";
  return `<div class="card chk chk-fold open chk-yours" id="chk-card">${top}
    <div class="chk-body">
      <p class="chk-yours-lead">${esc(t("Show that this node is yours: sign one sentence with its key. The line is checked on this computer. Nothing is sent, and nothing changes on the network."))}</p>
      <div class="chk-yours-step"><b>1</b><div>
        <h4>${esc(t("Run this where the node's key is"))}</h4>
        <div class="chk-yours-tabs">${tab("server", t("On the node's server"))}${tab("wallet", t("Where its wallet is kept"))}</div>
        <div class="chk-yours-cmd"><code id="chk-yours-cmd">${esc(cmd || "…")}</code><button type="button" class="mon-quiet" data-chk-yours-copy${cmd ? "" : " disabled"}>${esc(t("Copy"))}</button></div>
        <p class="small">${esc(where === "server"
          ? t("Gonka's own program asks for the keyring password there, in your terminal: KEYRING_PASSWORD in the node's config.env.")
          : t("Gonka's own program asks for the keyring passphrase there, in your terminal."))}</p>
      </div></div>
      <div class="chk-yours-step"><b>2</b><div>
        <h4>${esc(t("Paste what it prints"))}</h4>
        <textarea class="mono" id="chk-yours-line" rows="3" spellcheck="false" placeholder="Signature: …">${esc(y.pasted || "")}</textarea>
        ${y.error ? `<p class="small chk-yours-err">${esc(chkYoursWhy(y.error))}</p>` : ""}
        <div class="btn-row"><button type="button" class="primary" data-chk-yours-check${y.busy || !cmd ? " disabled" : ""}>${esc(y.busy ? t("Checking…") : t("Check"))}</button><button type="button" class="mon-quiet" data-chk-yours-cancel>${esc(t("Cancel"))}</button></div>
      </div></div>
      <p class="small chk-yours-foot">${esc(t("GNOT asks for no recovery words and no passphrase for this. The sentence says the node is yours, and can be used for nothing else."))}</p>
    </div>
  </div>`;
}
async function chkYoursOpen(d) {
  Object.assign(CHKY, { address: d.address, open: true, busy: false, error: "", pasted: "", code: "", commands: null });
  monRenderMain();
  try {
    const r = await api("proofBegin", { address: d.address, code: chkYoursCodes()[d.address] || "" });
    if (CHKY.address !== d.address) return;
    CHKY.code = r.code; CHKY.commands = r.commands;
    chkYoursKeep(d.address, r.code);
  } catch (e) { CHKY.error = "net:" + e.message; }
  monRenderMain();
}
async function chkYoursCheck(d) {
  const box = document.getElementById("chk-yours-line");
  if (box) CHKY.pasted = box.value;
  if (!CHKY.pasted.trim()) { CHKY.error = "nothing"; monRenderMain(); return; }
  CHKY.busy = true; CHKY.error = ""; monRenderMain();
  try {
    const r = await api("proofCheck", { address: d.address, code: CHKY.code, pasted: CHKY.pasted });
    if (r && r.ok) {
      MON.nodes = r.nodes;                                  // followed now, with its line
      chkYoursKeep(d.address, "");
      Object.assign(CHKY, { address: "", open: false, busy: false, error: "", pasted: "", code: "", commands: null });
      chkSetOpen("node", true);                             // it opens on what they came for
      if (MON.address === d.address) { MON.data = null; MON.busy = false; monLoad(); }
      return;
    }
    CHKY.error = (r && r.why) || "no-fit";
  } catch (e) { CHKY.error = "net:" + e.message; }
  CHKY.busy = false;
  monRenderMain();
}
function chkWireYours(main, d) {
  main.querySelectorAll("[data-chk-yours]").forEach((b) => { b.onclick = () => { if (d) chkYoursOpen(d); }; });
  main.querySelectorAll("[data-chk-yours-where]").forEach((b) => { b.onclick = () => { const box = document.getElementById("chk-yours-line"); if (box) CHKY.pasted = box.value; CHKY.where = b.dataset.chkYoursWhere; monRenderMain(); }; });
  main.querySelectorAll("[data-chk-yours-copy]").forEach((b) => {
    b.onclick = async () => {
      const cmd = CHKY.commands && CHKY.commands[CHKY.where === "wallet" ? "wallet" : "server"];
      if (!cmd) return;
      try { await navigator.clipboard.writeText(cmd); b.textContent = "✓"; setTimeout(() => { if (b.isConnected) b.textContent = t("Copy"); }, 1500); } catch (_) { /* it can be selected by hand */ }
    };
  });
  main.querySelectorAll("[data-chk-yours-check]").forEach((b) => { b.onclick = () => { if (d) chkYoursCheck(d); }; });
  main.querySelectorAll("[data-chk-yours-cancel]").forEach((b) => { b.onclick = () => { Object.assign(CHKY, { address: "", open: false, busy: false, error: "", pasted: "" }); monRenderMain(); }; });
  const box = main.querySelector("#chk-yours-line");
  if (box) box.oninput = () => { CHKY.pasted = box.value; };
}

/*
 * A NODE'S CARD (the full re-do of 2026-12-06: "make it simple, and easy to use"; his notes of 2026-12-07). From the top:
 *   1. what its weight was worth, in three: paid, missed within its reach, missed network-wide. A frame each, and one bar
 *   2. right now: a warning about the running epoch, or machines that are not working (only when there are any)
 *   3. epoch by epoch: the picture; a click opens one epoch, with that epoch's own line
 *   4. this epoch: a line from its start to the next Proof of Compute, with its re-checks
 *   5. what to do: what it missed within its reach, from the records, the biggest first; then what else could add (estimates)
 *   6. machines: every one, the most trouble first
 *   7. more, folded: reminders, since you got GNOT
 * A thing is a short name, one figure and one sentence; the rest opens with a click.
 * Taken out on 2026-12-07 ("do we even need that section?"): the machine picture (its machines stand in the list)
 * and "Planning a restart?" (its one rule is a step under "Pass every re-check").
 */
function chkCardHtml(d) {
  if (d && d.yours === "") return chkYoursHtml(d);      // not shown to be this person's node: the sentence to sign stands here
  const c = d.checkup;
  if (!c) return "";
  const about = t("What this node was paid, what it missed, and what to do about it. Read from the network's own records.");
  if (!c.window) {                                      // not worked out yet: what is read live still shows
    const again = chkAgainHtml(d);
    const wait = c.preparing ? chkPreparingHtml(c.preparing, true) : c.problem ? chkProblemHtml(c.problem) : "";
    if (!again && !wait) return "";
    return chkPlainHtml("chk-card", t("Checkup & Optimizer"), "", `${wait}${again}`);
  }
  const when = t("Epochs {from} to {to} · worked out {when}", { from: c.window.from, to: c.window.to, when: monWhenFull(c.asOf) });
  const h = c.host;
  if (!h) {
    const g = c.gone;
    return chkPlainHtml("", t("Checkup & Optimizer"), when, `<p class="small">${esc(g
      ? t("This node took part in {epochs} of the last {of} and is not in the current one. It made {made}{lost}.", { epochs: chkEpochs(g.epochs), of: monNum(c.window.epochs), made: chkGnk(g.made), lost: g.times ? t(", and lost {gnk} in {times}", { gnk: chkGnk(g.lost), times: t(g.times === 1 ? "1 whole epoch" : "{n} whole epochs", { n: g.times }) }) : "" })
      : t("The Checkup & Optimizer covers the hosts in the current epoch. This node is not among them."))}</p>`);
  }
  const found = chkFindings(c, d);
  const things = (n) => t(n === 1 ? "1 thing" : "{n} things", { n: monNum(n) });
  const open = found.reach.filter((f) => !f.done);

  const picture = `
    <div class="chk-sub"><h4>${chkH("Epoch by epoch")}</h4><span>${esc(t("click an epoch to open it"))}</span></div>
    ${chkEpochsChart(h, c.window, { e: (chkEpochSel(d) || {}).e })}
    ${chkLegend()}
    <div id="chk-epoch">${chkEpochHtml(c, d, found)}</div>`;

  // what to do: what it missed within its reach, from the records. Its things add up to the figure beside its name,
  // which says "missed", in the past: it is what those epochs cost, never what the next ones will pay.
  const todo = found.reach.length
    ? chkListHtml("What to do", found.reachGnk > 0.5 ? `<b>${esc(chkGnk(found.reachGnk))}</b> ${esc(t(h.epochs === 1 ? "missed in 1 epoch, within its reach" : "missed in {n} epochs, within its reach", { n: monNum(h.epochs) }))}` : esc(things(open.length)), found.reach, 0)
    : `<div class="chk-sub"><h4>${chkH("What to do")}</h4></div><p class="chk-calm">${esc(found.now.length ? t("Nothing within its reach was missed in these epochs.") : t("Nothing to do: nothing within its reach was missed in these epochs."))}</p>`;
  const more = chkListHtml("What else could add", esc(t("estimates")), found.more, open.length);
  const fine = found.ok.length ? `<p class="chk-ok">${chkH("Checked, and fine")}${found.ok.map((x) => `<span>✓ ${esc(x)}</span>`).join("")}</p>` : "";
  const wide = found.wide ? chkFoldSecHtml("Network-wide", t("{gnk} · nothing to do", { gnk: chkGnk(found.wide.gnk) }),
    `<p class="small">${esc(t("Missed when about half of the hosts or more were hit in the same epoch, and the small cut every host gets."))}</p>${chkFindingTable(found.wide.table)}`) : "";

  const mw = chkMachinesWords(c);
  const machines = `<div class="chk-sub"><h4>${chkH("Machines")}</h4>${mw && mw.head ? `<span>${esc(mw.head)}</span>` : ""}</div>${chkMachinesHtml(c, mw)}`;
  const tools = [chkRemindHtml(d), chkBeforeAfterHtml(d)].filter(Boolean).join("");
  const note = h.underReported ? `<p class="small"><i>${esc(t("Its reported hardware does not add up to the work it does, so nothing here compares it per GPU with other hosts."))}</i></p>` : "";

  // the closed bar: the same three figures as the top of the open card, each with its share, and its place
  const pl = c.place || null, none = !(h.epochs > 0), ofWorth = (v) => t("{pct} of what its weight was worth", { pct: chkShare(v, found.whole) });
  const glance = [
    { label: t("Paid"), value: chkGnk(found.paid), sub: none ? t("no epoch finished yet") : ofWorth(found.paid) },
    { label: t("Missed, within its reach"), value: none ? "—" : found.reachGnk > 0.5 ? chkGnk(found.reachGnk) : t("Nothing"), sub: none ? "" : found.reachGnk > 0.5 ? ofWorth(found.reachGnk) : t("nothing within its reach was missed") },
    found.wideGnk > 0.5 ? { label: t("Missed, network-wide"), value: chkGnk(found.wideGnk), sub: t("{pct} · nothing to do", { pct: chkShare(found.wideGnk, found.whole) }) } : null,
    pl ? { label: t("Place"), value: t("{place} of {of}", { place: monNum(pl.place), of: monNum(pl.of) }), sub: t("the least missed comes first") } : null
  ];
  return chkFoldHtml("node", "chk-card", t("Checkup & Optimizer"), about, when, glance, `
    ${chkBehindHtml(c)}${h.epochs > 0 ? chkReportRowHtml() : ""}${chkHeroHtml(c, found)}${chkListHtml("Right now", "", found.now, 0)}${picture}${chkAgainHtml(d)}${todo}${more}${fine}${wide}${machines}${note}${tools}`);
}
/** A lesser section, folded until asked for: its name with its "i", a small label and a few words beside it, and what is in it. */
const chkSecOpen = new Set();      // the sections left open, for this look: they stay open when the page is drawn again
function chkFoldSecHtml(key, side, inside, chip) {
  return inside ? `<details class="chk-sec" data-chk-sec="${esc(key)}"${chkSecOpen.has(key) ? " open" : ""}><summary><span class="chk-sec-t">${chkH(key)}</span>${chip ? `<span class="chk-chip ${chip.cls}">${esc(chip.text)}</span>` : ""}${side ? `<span class="chk-sec-side">${esc(side)}</span>` : ""}</summary><div class="chk-sec-in">${inside}</div></details>` : "";
}

/* ---- the report to hand on --------------------------------------------- */

/*
 * ONE PAGE TO HAND ON. The same Checkup, cut down to what somebody who does not run the node needs: what it was
 * paid, what it missed and where that went, how it has gone since the day GNOT first had it, what
 * changed on it, and what to do. Every figure on it is one the Checkup already shows, worked out by the same code,
 * so the two can never differ. It claims nothing for GNOT: "since" is a date, not a cause. A light sheet whatever
 * the app's colours. "Download PDF" opens a save window and writes the file (main.js report:savePdf).
 */
function chkReportWords(d, opts) {
  const c = d && d.checkup, h = c && c.host;
  if (!c || !c.window || !h || !(h.epochs > 0)) return null;        // nothing finished to report on yet: no sheet, never an empty one
  const o = opts || {};
  const address = String(d.address || "");
  const kept = (typeof MON !== "undefined" && MON && Array.isArray(MON.nodes) ? MON.nodes : []).find((n) => n.address === address);
  const name = o.name || (kept && kept.name) || "";
  const short = address.length > 20 ? address.slice(0, 10) + "…" + address.slice(-6) : address;
  const hours = (d.epoch && d.epoch.hours) || 0;
  const found = chkFindings(c, d), hero = chkHeroWords(c, found);
  const pl = c.place || null;
  const part = (v) => chkShare(v, found.whole);          // a part of what its weight was worth: the same whole as on the card
  const ofWorth = (v) => t("{pct} of what its weight was worth", { pct: part(v) });
  const zeroWide = ((c.detail && c.detail.lost) || []).filter((z) => { const who = chkWhose(z); return who === "most" || who === "half"; }).length;
  const tiles = [
    { label: t("Paid"), value: chkGnk(h.made), sub: ofWorth(h.made) + " · " + hero.took },
    { label: t("Missed, within its reach"), value: found.reachGnk > 0.5 ? chkGnk(found.reachGnk) : t("Nothing"), sub: found.reachGnk > 0.5 ? ofWorth(found.reachGnk) : t("nothing within its reach was missed") },
    { label: t("Epochs that paid nothing"), value: h.zero.length ? monNum(h.zero.length) : t("None"), sub: h.zero.length ? t("{gnk} in all", { gnk: chkGnk(h.lost) }) + (zeroWide ? " · " + t(zeroWide === 1 ? "1 of them network-wide" : "{n} of them network-wide", { n: monNum(zeroWide) }) : "") : t("every epoch it took part in was paid") },
    { label: t("Place"), value: pl ? t("{place} of {of}", { place: monNum(pl.place), of: monNum(pl.of) }) : "—", sub: pl ? t("the least missed comes first") : t("it took part in too few epochs to compare") }
  ];
  // where what its weight was worth went: paid, within its reach (thing by thing), network-wide
  const where = { cols: [{ t: t("What its weight was worth") }, { t: t("GNK"), n: 1 }, { t: t("Of its worth"), n: 1 }], rows: [
    [{ t: t("Paid"), b: 1 }, monNum(Math.round(h.made)), part(h.made)],
    ...(found.reachGnk > 0.5 ? [[{ t: t("Missed, within its reach"), b: 1 }, monNum(Math.round(found.reachGnk)), part(found.reachGnk)]] : []),
    ...found.reach.filter((f) => f.gnk > 0.5).map((f) => [{ t: f.title, in: 1 }, monNum(Math.round(f.gnk)), part(f.gnk)]),
    ...(found.wideGnk > 0.5 ? [[{ t: t("Missed, network-wide"), b: 1 }, monNum(Math.round(found.wideGnk)), part(found.wideGnk)]] : [])
  ] };
  // since the day GNOT first had the node: the same figures as "Since you got GNOT"
  const st = chkStart(address), sn = c.since;
  let since = null;
  if (st && sn && sn.epochs) {
    const per100 = (v) => (v === null || v === undefined ? "—" : monNum(Math.round(v * 100)));
    const up = sn.brought >= 0.5, down = sn.brought <= -0.5;
    since = {
      head: t("Since GNOT first had this node"), side: t("{day}, epoch {n}", { day: chkDay(st.at), n: st.epoch }),
      table: { cols: [{ t: "" }, { t: t("Before"), n: 1 }, { t: t("Since"), n: 1 }], rows: [
        [t("Paid for every 100 GNK its weight was worth"), per100(sn.keepBefore), per100(sn.keepSince)],
        [t("Epochs that paid nothing"), t("{n} of {of}", { n: sn.lostBefore[0], of: sn.lostBefore[1] }), t("{n} of {of}", { n: sn.lostSince[0], of: sn.lostSince[1] })],
        ...(st.place && pl ? [[t("Its place among the hosts"), t("{n} of {of}", { n: st.place[0], of: st.place[1] }), t("{n} of {of}", { n: pl.place, of: pl.of })]] : [])
      ] },
      lines: [
        t("Paid to it in the {epochs} since: {gnk}.", { epochs: chkEpochs(sn.epochs), gnk: chkGnk(sn.made) }),
        t("The same epochs as it stood that day: about {gnk} (an estimate).", { gnk: chkGnk(sn.without) }),
        t("The difference: {sign}{gnk}.", { sign: up ? "+" : down ? "−" : "", gnk: chkGnk(Math.abs(sn.brought)) })
      ]
    };
  } else if (st) since = { head: t("Since GNOT first had this node"), side: t("{day}, epoch {n}", { day: chkDay(st.at), n: st.epoch }), table: null,
    lines: [t("How this node stood on {day} is kept. The comparison starts once epoch {n} has been paid and is in the records.", { day: chkDay(st.at), n: st.epoch + 1 })] };
  const log = ((c.journal && c.journal.log) || (st && st.log) || []).slice().reverse();
  const changes = log.slice(0, 5).map((x) => t("Epoch {n}", { n: x.e }) + ": " + x.ch.map(chkChangeWords).filter(Boolean).join("; "));
  return {
    kicker: t("Node report"), name: name || short, address: name ? short : "",
    file: t("GNOT report") + " " + (name || short.replace("…", "-")) + " " + t("epochs {from}-{to}", { from: c.window.from, to: c.window.to }),
    period: t("Epochs {from} to {to}", { from: c.window.from, to: c.window.to }),
    length: hours > 0 ? t("{n} epochs, about {days} days", { n: monNum(c.window.epochs), days: monNum(Math.round(c.window.epochs * hours / 24)) }) : chkEpochs(c.window.epochs),
    made: t("Made {when}", { when: monWhenFull(o.madeAt || new Date().toISOString()) }),
    tiles, where, since, changes,
    next: found.can.slice(0, 5).map((f) => ({ title: f.title, fact: f.fact, fig: f.fig || "" })), more: Math.max(0, found.can.length - 5),
    foot: [t("Read from the network's own records. A figure marked \"about\" is an estimate."), t("Made with GNOT") + " · gonkanetworkonboardingtool.com"]
  };
}
/** The row on a node's Checkup that offers the report. */
function chkReportRowHtml() {
  return `<div class="chk-report-row"><button class="chk-report-btn" data-chk-report>${esc(t("Report (PDF)"))}</button>${chkI("Report (PDF)")}<span class="small">${esc(t("These epochs on one page, to save as a PDF and hand on."))}</span></div>`;
}
/** The report as one sheet of HTML, or "" when there is no Checkup to make it from. */
function chkReportHtml(d, opts) {
  const w = chkReportWords(d, opts);
  if (!w) return "";
  const h = d.checkup.host;
  const cell = (x) => (x && typeof x === "object" ? (x.b ? `<b>${esc(x.t)}</b>` : x.in ? `<span class="chk-rp-in">${esc(x.t)}</span>` : esc(x.t)) : esc(x));
  const table = (tb) => `<div class="chk-table"><table><tr>${tb.cols.map((col) => `<th${col.n ? ` class="n"` : ""}>${esc(col.t)}</th>`).join("")}</tr>${tb.rows.map((r) => `<tr>${r.map((x, i) => `<td${tb.cols[i].n ? ` class="n"` : ""}>${cell(x)}</td>`).join("")}</tr>`).join("")}</table></div>`;
  const head = (text, side) => `<div class="chk-sub"><h4>${esc(text)}</h4>${side ? `<span>${esc(side)}</span>` : ""}</div>`;
  return `<div class="chk chk-report" id="chk-report">
    <div class="chk-rp-head">
      <div><div class="chk-rp-kicker">${esc(w.kicker)}</div><h1>${esc(w.name)}</h1>${w.address ? `<div class="chk-rp-addr mono">${esc(w.address)}</div>` : ""}</div>
      <div class="chk-rp-when"><b>${esc(w.period)}</b><span>${esc(w.length)}</span><span>${esc(w.made)}</span></div>
    </div>
    <div class="chk-tiles four">${w.tiles.map((x) => `<div class="mon-tile"><div class="mon-tile-label">${esc(x.label)}</div><div class="mon-tile-num">${esc(x.value)}</div><div class="mon-tile-sub">${esc(x.sub)}</div></div>`).join("")}</div>
    ${head(t("Epoch by epoch"), t("one column an epoch"))}
    ${chkEpochsChart(h, d.checkup.window)}
    ${chkLegend()}
    <div class="chk-rp-two">
      <div>${head(t("Where it went"))}${table(w.where)}</div>
      <div>${w.since ? `${head(w.since.head, w.since.side)}${w.since.table ? table(w.since.table) : ""}<ul class="chk-rp-list plain">${w.since.lines.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${head(t("What changed on the node"))}${w.changes.length ? `<ul class="chk-rp-list">${w.changes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p class="small">${esc(t("Nothing about its machines, GPUs, models or model fees was seen to change."))}</p>`}</div>
    </div>
    ${head(t("What to do"))}
    ${w.next.length ? `<ol class="chk-rp-list chk-rp-next">${w.next.map((x) => `<li><b>${esc(x.title)}</b>${x.fig ? ` <span class="chk-rp-fig">${x.fig}</span>` : ""}<div class="small">${esc(x.fact)}</div></li>`).join("")}</ol>${w.more ? `<p class="small">${esc(t(w.more === 1 ? "And 1 more, in the Checkup & Optimizer." : "And {n} more, in the Checkup & Optimizer.", { n: monNum(w.more) }))}</p>` : ""}`
      : `<p class="small">${esc(t("Nothing to do was found: nothing within its reach was missed, and its machines are working."))}</p>`}
    <div class="chk-rp-foot"><span>${esc(w.foot[0])}</span><span>${esc(w.foot[1])}</span></div>
  </div>`;
}
/** The report over the app's screen, with one button that saves it as a PDF. */
function chkShowReport(d) {
  const w = chkReportWords(d), sheet = chkReportHtml(d);
  if (!sheet || typeof document === "undefined" || !document.body) return false;
  chkCloseReport();
  const layer = document.createElement("div");
  layer.className = "chk-report-layer";
  layer.id = "chk-report-layer";
  layer.innerHTML = `<div class="chk-report-bar"><span id="chk-report-said">${esc(t("One page, to save as a PDF and hand on."))}</span><button class="primary" id="chk-report-save">${esc(t("Download PDF"))}</button><button id="chk-report-close">${esc(t("Close"))}</button></div>${sheet}`;
  document.body.appendChild(layer);
  document.body.classList.add("chk-printing");
  layer.querySelector("#chk-report-save").onclick = () => chkSaveReport(w.file);
  layer.querySelector("#chk-report-close").onclick = chkCloseReport;
  layer.onclick = (e) => { if (e.target === layer) chkCloseReport(); };
  return true;
}
/** "Download PDF": a save window, then the file. Says where it went, with a way to open it. */
async function chkSaveReport(name) {
  const said = document.getElementById("chk-report-said"), btn = document.getElementById("chk-report-save");
  if (!said || !btn) return;
  if (!window.gonka || !window.gonka.reportSavePdf) { window.print(); return; }      // (an older shell: the system's own print window can save a PDF too)
  btn.disabled = true; btn.textContent = t("Saving…");
  try {
    const res = await api("reportSavePdf", { name, title: t("Save the report as a PDF") });
    if (res && res.saved) {
      said.innerHTML = `<b>${esc(t("Saved: {name}", { name: res.name }))}</b> <a href="#" id="chk-report-open">${esc(t("Open it"))}</a> · <a href="#" id="chk-report-reveal">${esc(t("Show in folder"))}</a>`;
      said.querySelector("#chk-report-open").onclick = (e) => { e.preventDefault(); window.gonka.reportOpen(); };
      said.querySelector("#chk-report-reveal").onclick = (e) => { e.preventDefault(); window.gonka.reportReveal(); };
    }
  } catch (e) { said.textContent = t("The PDF could not be saved: {why}", { why: (e && e.message) || "?" }); }
  btn.disabled = false; btn.textContent = t("Download PDF");
}
function chkCloseReport() {
  const old = typeof document !== "undefined" && document.getElementById ? document.getElementById("chk-report-layer") : null;
  if (old && old.remove) old.remove();
  if (typeof document !== "undefined" && document.body && document.body.classList) document.body.classList.remove("chk-printing");
}

/* ---- the whole network's Checkup (the network page) -------------------- */

/** The network epoch by epoch: a column an epoch, what was paid at the bottom, what was cut above it, whole epochs lost on top. */
function chkNetEpochsHtml(n) {
  const rows = n.net.perEpoch || [], hit = n.net.hit || {};
  if (!rows.length) return "";
  const max = Math.max(1, ...rows.map((r) => r[1]));
  const pc = (v) => (100 * v / max).toFixed(2);
  const cols = rows.map(([e, minted, paid, lost]) => {
    const cut = Math.max(0, minted - paid - lost), h = hit[e];
    const tip = [t("Epoch {n}", { n: e }), t("Minted for hosts: {gnk}", { gnk: chkGnk(minted) }), t("Paid {gnk}", { gnk: chkGnk(paid) })];
    if (lost >= 1) tip.push(t("Whole epochs lost: {gnk}", { gnk: chkGnk(lost) }) + (h ? " · " + t(h[1] === 1 ? "1 of {of} hosts" : "{k} of {of} hosts", { k: monNum(h[1]), of: monNum(h[0]) }) : ""));
    if (cut >= 1) tip.push(t("Cut from pay: {gnk}", { gnk: chkGnk(cut) }) + (h && h[2] ? " · " + t(h[2] === 1 ? "1 host confirmed over 5% lower" : "{k} hosts confirmed over 5% lower", { k: monNum(h[2]) }) : ""));
    if (h && h[1] + h[2] > 0) tip.push(t("Hosts hit: {k} of {of} ({pct})", { k: monNum(h[1] + h[2]), of: monNum(h[0]), pct: monPct(h[0] > 0 ? (h[1] + h[2]) / h[0] : 0, 0) }));
    return `<div class="chk-col" tabindex="0" data-chk-tip="${esc(JSON.stringify(tip))}">${lost >= 1 ? `<i class="lost" style="height:${pc(lost)}%"></i>` : ""}${cut >= 1 ? `<i class="cut" style="height:${pc(cut)}%"></i>` : ""}<i class="made" style="height:${pc(paid)}%"></i></div>`;
  }).join("");
  // The epochs in which much of the network was hit at once (paid nothing, or confirmed more than 5% lower): "most"
  // when two thirds of the hosts or more were hit, "about half" from CHK_ABOUT_HALF on. By the number of hosts, as on a host's own Checkup.
  // With what was not paid in them, so it shows how much of what the network missed came at such times.
  const partOf = (h) => (h && h[0] > 0 ? (h[1] + h[2]) / h[0] : 0);
  const CHK_ABOUT_HALF = 0.45;   // the same line as LINES.manyHosts in src/services/checkup.js (scripts/check-checkup.js holds the two together)
  const grade = (h) => (!h ? "" : partOf(h) >= 2 / 3 ? "most" : partOf(h) >= CHK_ABOUT_HALF ? "half" : "");
  const unpaidOf = (r) => Math.max(0, r[1] - r[2]);
  const hard = rows.map((r) => ({ e: r[0], h: hit[r[0]], unpaid: unpaidOf(r), g: grade(hit[r[0]]) })).filter((x) => x.g).sort((a, b) => b.e - a.e);
  const unpaidAll = rows.reduce((a, r) => a + unpaidOf(r), 0);
  const inMost = hard.filter((x) => x.g === "most").reduce((a, x) => a + x.unpaid, 0), inHalf = hard.filter((x) => x.g === "half").reduce((a, x) => a + x.unpaid, 0);
  const nMost = hard.filter((x) => x.g === "most").length, nHalf = hard.length - nMost;
  const shares = Object.values(hit).filter((h) => h && h[0] > 0).map(partOf).sort((a, b) => a - b);
  const usual = shares.length ? (shares.length % 2 ? shares[(shares.length - 1) / 2] : (shares[shares.length / 2 - 1] + shares[shares.length / 2]) / 2) : null;
  const wide = hard.length ? `
    <div class="chk-sub"><h4>${chkH("When much of the network was hit at once")}</h4><span>${esc(t(hard.length === 1 ? "1 of the {n} epochs" : "{k} of the {n} epochs", { k: hard.length, n: rows.length }))}</span></div>
    <p class="small">${esc(t("Of the {gnk} not paid to hosts in these {n} epochs:", { gnk: chkGnk(unpaidAll), n: monNum(rows.length) }))}</p>
    ${chkPartsBar([
      ["wide", inMost, t(nMost === 1 ? "In the 1 epoch when most of the network was hit" : "In the {k} epochs when most of the network was hit", { k: nMost })],
      ["half", inHalf, t(nHalf === 1 ? "In the 1 epoch when about half of it was hit" : "In the {k} epochs when about half of it was hit", { k: nHalf })],
      ["normal", Math.max(0, unpaidAll - inMost - inHalf), t(rows.length - hard.length === 1 ? "In the 1 epoch where it does not seem to be a network-wide issue" : "In the {k} epochs where it does not seem to be a network-wide issue", { k: rows.length - hard.length })]], unpaidAll)}
    <p class="small">${esc(t("\"Hit\": paid nothing for the epoch, or confirmed more than 5% lower."))}${usual !== null ? " " + esc(t("In a usual epoch about {pct} of the hosts are hit.", { pct: monPct(usual, 0) })) : ""}</p>` : "";
  // Each epoch mints a little less than the one before (the network's own rule), so the columns get a little shorter.
  const first = rows[0], last = rows[rows.length - 1];
  const less = rows.length > 1 && first[1] > last[1] ? `<p class="small">${esc(t("A column's full height is what its epoch minted for hosts. By the network's own rule each epoch mints about {step} GNK less than the one before: from epoch {from} to epoch {to} that is {pct} less.",
    { step: monNum(Math.round((first[1] - last[1]) / (rows.length - 1))), pct: chkAbout(1 - last[1] / first[1], 1), from: first[0], to: last[0] }))}</p>` : "";
  return `
    <div class="chk-sub slim"><h4>${chkH("Epoch by epoch")}</h4><span>${esc(t("point at an epoch to read it"))}</span></div>
    <div class="chk-epochs" role="img" aria-label="${esc(t("Epoch by epoch: what was paid, what was cut, and the epochs lost"))}">${cols}</div>
    <div class="chk-axis"><span>${esc(t("Epoch {n} · {gnk} minted for hosts", { n: rows[0][0], gnk: chkGnk(rows[0][1]) }))}</span><span>${esc(t("Epoch {n} · {gnk} minted for hosts", { n: rows[rows.length - 1][0], gnk: chkGnk(rows[rows.length - 1][1]) }))}</span></div>
    ${less}${wide}`;
}

function chkNetworkHtml(n) {
  if (!n) return "";
  if (n.preparing) return chkPlainHtml("chk-net", t("Checkup & Optimizer of the network"), "", chkPreparingHtml(n.preparing, false));
  const net = n.net, unpaid = net.minted - net.paid, cutAll = unpaid - net.lostAll;
  const times = Object.values(net.lost).reduce((s, v) => s + v.n, 0);
  const glance = [
    { label: t("Paid to hosts"), value: chkGnk(net.paid), sub: t("{pct} of what was minted in {epochs}", { pct: chkAbout(net.paid / net.minted), epochs: chkEpochs(n.window.epochs) }) },
    { label: t("Not paid to them"), value: chkGnk(unpaid), sub: chkAbout(unpaid / net.minted) },
    { label: t("Hosts that lost a whole epoch"), value: t("{n} of {of}", { n: net.hostsHit, of: net.hostsAll }), sub: t("{n} times in all", { n: times }) }
  ];
  return chkFoldHtml("network", "chk-net", t("Checkup & Optimizer of the network"),
    t("What hosts were paid over the last {n} finished epochs, and what they missed. Read from the network's own records.", { n: n.window.epochs }),
    t("Epochs {from} to {to} · worked out {when}", { from: n.window.from, to: n.window.to, when: monWhenFull(n.asOf) }), glance, `
    ${chkBehindHtml(n)}
    <div class="chk-tiles four">
      <div class="mon-tile"><div class="mon-tile-label">${chkH("Minted for hosts")}</div><div class="mon-tile-num">${esc(monNum(Math.round(net.minted)))}</div><div class="mon-tile-sub">${esc(t("GNK in {epochs} · ≈ {n} an epoch", { epochs: chkEpochs(n.window.epochs), n: monNum(Math.round(net.minted / n.window.epochs)) }))}</div></div>
      <div class="mon-tile"><div class="mon-tile-label">${chkH("Paid to hosts")}</div><div class="mon-tile-num">${esc(monNum(Math.round(net.paid)))}</div><div class="mon-tile-sub">${esc(chkAbout(net.paid / net.minted))}</div></div>
      <div class="mon-tile"><div class="mon-tile-label">${chkH("Not paid to them")}</div><div class="mon-tile-num">${esc(monNum(Math.round(unpaid)))}</div><div class="mon-tile-sub">${esc(chkAbout(unpaid / net.minted))}</div></div>
      <div class="mon-tile"><div class="mon-tile-label">${chkH("Hosts that lost a whole epoch")}</div><div class="mon-tile-num">${esc(t("{n} of {of}", { n: net.hostsHit, of: net.hostsAll }))}</div><div class="mon-tile-sub">${esc(t("{n} times in all", { n: times }))}</div></div>
    </div>
    ${chkBar(net.paid, net.lostAll, cutAll, true)}
    ${chkLegend(net.paid, net.lostAll, cutAll)}
    ${chkNetEpochsHtml(n)}
    ${chkNetHostsHtml(n)}`);
}
/*
 * EVERY HOST, WITHOUT ITS NAME (his words, 2026-12-07: "one of the top 10% this much, one of the top 10% this much,
 * one between the top 10% and 25% this much…", from the biggest amount to the smallest). It shows that hosts of every
 * size miss, and points at nobody: a row has no address and no share. Only this person's own nodes are named.
 *
 * His notes of 2026-12-09, on a picture of the list:
 *   - one way of naming a size group, with its numbers ("some with numbers some without lets make it one format and I
 *     think with numbers"), and a small drawing under each that shows where in the sizes the group lies
 *   - said plainly on the list itself that the names are left out on purpose, and why
 *   - the way to one's own node, where the details are ("click here to connect it and view")
 * And of the same evening, on the first try ("Smaller 50% by size" beside "Top 25% by size"):
 *   - always four equal groups, each named the same way: which quarter, then where it lies ("1st quarter by size top
 *     25% and then 2nd quarter by size top 25% to 50%"); never a bare "size group 1 of 4"
 *   - the drawing goes from right to left: the largest hosts at the right
 */
const CHK_BANDS = {
  q1: "1st quarter by size · top 25%",
  q2: "2nd quarter by size · top 25% to 50%",
  q3: "3rd quarter by size · top 50% to 75%",
  q4: "4th quarter by size · top 75% to 100%",
  // with few hosts there are two halves, so that no group points at one host or two (src/services/monitor.js sizeCuts)
  h1: "1st half by size · top 50%",
  h2: "2nd half by size · top 50% to 100%"
};
/** Where each group lies among the hosts, in percent counted from the largest: what the drawing is cut by. */
const CHK_BAND_SPAN = { q1: [0, 25], q2: [25, 50], q3: [50, 75], q4: [75, 100], h1: [0, 50], h2: [50, 100] };
/** The groups a list is cut into, the largest hosts first: every one that holds a host. */
const chkBandsOf = (bands) => Object.keys(CHK_BAND_SPAN).filter((k) => bands && bands[k] > 0).sort((a, b) => CHK_BAND_SPAN[a][0] - CHK_BAND_SPAN[b][0]);
/**
 * The small drawing of a size group: one bar for each group, rising from the smallest hosts at the left to the largest
 * at the right, this group's bar filled. Under it, the numbers at this group's edges, counted from the largest (none at
 * the two ends). The words beside it say the same, so a screen reader passes over it.
 */
function chkSizeHtml(band, groups) {
  const span = CHK_BAND_SPAN[band];
  if (!span || groups.length < 2 || !groups.includes(band)) return "";
  const shown = [...groups].reverse(), tall = (i) => Math.round(30 + 70 * i / (shown.length - 1));
  const parts = shown.map((k, i) => `<i${k === band ? ` class="on"` : ""} style="flex:${CHK_BAND_SPAN[k][1] - CHK_BAND_SPAN[k][0]} 1 0;height:${tall(i)}%"></i>`).join("");
  const mark = (p) => (p > 0 && p < 100 ? `<b style="left:${100 - p}%">${esc(monPct(p / 100, 0))}</b>` : "");
  return `<span class="chk-size" aria-hidden="true"><span class="chk-size-bar">${parts}</span><span class="chk-size-nums">${mark(span[1])}${mark(span[0])}</span></span>`;
}
const CHK_NO_NAMES = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.6 8a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 0 1 7.2 0z"/><path d="M4.8 20c.6-3.8 3.5-6 7.2-6s6.6 2.2 7.2 6"/><path d="M3.5 3.5l17 17"/></svg>`;
/**
 * Above the list: that the names are left out on purpose and what a row does say, the size groups with how many hosts
 * each holds, and the way to the details of one's own node. Who is asked what:
 *   one of the rows is this person's own  → it is marked in the list; a link opens it
 *   nodes are followed, none shown as theirs → "My nodes", where a node's card has "This is my node"
 *   no node here yet                        → "Follow a node" (its address), then the same card
 * A page made by the folder has no such buttons: it gets the same sentences with the folder's own way (folder/program/page.js).
 */
function chkNetAboveHtml(n, groups) {
  const b = n.bands || {}, hosts = (k) => t(k === 1 ? "1 host" : "{n} hosts", { n: monNum(k || 0) });
  // in the key a group's name stands on two lines, so that four of them fit side by side: which quarter, then where it lies and how many hosts
  const named = (k) => { const [which, where] = t(CHK_BANDS[k]).split(" · "); return `<b>${esc(which)}</b><small>${esc([where, hosts(b[k])].filter(Boolean).join(" · "))}</small>`; };
  const key = groups.length > 1 ? `
      <div class="chk-key-head"><h4>${chkH("Size groups")}</h4><span>${esc(t("the 1st holds the largest hosts · in each drawing the largest are at the right"))}</span></div>
      <div class="chk-key">${groups.map((k) => `<div>${chkSizeHtml(k, groups)}${named(k)}</div>`).join("")}</div>` : "";
  const note = `
    <div class="chk-anon">
      <div class="chk-anon-note">${CHK_NO_NAMES}<div><b>${esc(t("No names here, on purpose"))}</b>
        <p>${esc(t("This list shows how hosts of every size are doing, and points at nobody. A row has no name and no address: only the size group its host is in."))}</p></div></div>${key}
    </div>`;
  const what = t("what it missed, in which epochs and on which machines, what to do about it, and what else could add to its pay");
  const own = [...new Set((n.rows || []).filter((r) => r.mine).map((r) => r.mine))];
  let ask;
  if (own.length) {
    const name = (a) => { const kept = MON.nodes.find((x) => x.address === a); return kept && kept.name ? kept.name : `${a.slice(0, 10)}…${a.slice(-6)}`; };
    ask = `<div><b>${esc(t(own.length === 1 ? "Your node is in this list" : "Your nodes are in this list"))}</b>
        <p>${esc(t(own.length === 1 ? "It is marked \"Yours\". Its own Checkup & Optimizer has the details: {what}." : "They are marked \"Yours\". Each one's own Checkup & Optimizer has the details: {what}.", { what }))}</p></div>
      <span class="chk-own-links">${own.slice(0, 4).map((a) => `<a href="#" data-go-node="${esc(a)}">${esc(t("Open {name}", { name: name(a) }))}</a>`).join("")}</span>`;
  } else {
    const followed = MON.nodes.length > 0;
    const how = followed
      ? t("Open it under My nodes and press \"This is my node\". Then you see {what}.", { what })
      : t("Connect it to see {what}.", { what });
    const small = followed ? "" : t("You follow it by its address, then show that it is yours: its wallet on this computer, or one signed sentence. GNOT asks for no recovery words and no passphrase for this.");
    const go = followed ? t("Go to My nodes") : t("Connect my node");
    ask = `<div><b>${esc(t("Want the details for your own node?"))}</b>
        <p>${esc(how)}</p>${small ? `<p class="chk-own-how">${esc(small)}</p>` : ""}</div>
      ${go ? `<button type="button" class="primary" data-go="${followed ? "mine" : "add"}">${esc(go)}</button>` : ""}`;
  }
  return `${note}
    <div class="chk-own">${ask}</div>`;
}
function chkNetHostsHtml(n) {
  const rows = n.rows || [];
  if (!rows.length) return "";
  const groups = chkBandsOf(n.bands);
  const who = (r) => {
    const label = esc(t(CHK_BANDS[r.band] || "")), drawn = chkSizeHtml(r.band, groups);
    if (!r.mine) return `<span class="chk-band-name">${label}</span>${drawn}`;
    const kept = MON.nodes.find((x) => x.address === r.mine), name = kept && kept.name ? kept.name : `${r.mine.slice(0, 10)}…${r.mine.slice(-6)}`;
    return `<a href="#" data-go-node="${esc(r.mine)}">${esc(name)}</a> <span class="pill ok mon-yours">${esc(t("Yours"))}</span><small class="chk-band">${label}</small>${drawn}`;
  };
  // What a host mined and what it missed, as parts of the two together: the same three numbers, worked out the same
  // way, as in the website's list. The two percentages always add up to exactly 100.0.
  const p1 = (v) => v.toLocaleString(monLang(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%";
  const split = (r) => {
    const mined = Math.max(0, Math.round(r.mined || 0)), missed = Math.max(0, Math.round(r.missed || 0)), total = mined + missed;
    if (!(total > 0)) return null;
    const lost = Math.min(missed, Math.max(0, Math.round(r.lost || 0)));
    const missedPct = Math.round((missed / total) * 1000) / 10;
    return { mined: mined / total, lost: lost / total, cut: (missed - lost) / total, a: p1(Math.round((100 - missedPct) * 10) / 10), b: p1(missedPct) };
  };
  const seg = (cls, v, label) => (v > 0.0005 ? `<i class="${cls}" style="flex:${v.toFixed(5)} 1 0" data-chk-tip="${esc(JSON.stringify([chkAbout(v, v < 0.1 ? 1 : 0), label]))}"></i>` : "");
  const bar = (r) => {
    const x = split(r);
    if (!x) return "—";
    return `<div class="chk-bar" role="img" aria-label="${esc(t("Mined {a}, missed {b}", { a: x.a, b: x.b }))}">`
      + seg("made", x.mined, t("Mined")) + seg("lost", x.lost, t("Epochs that paid nothing")) + seg("cut", x.cut, t("Taken off the pay")) + `</div><small class="chk-mm-pct">${esc(t("{a} mined · {b} missed", { a: x.a, b: x.b }))}</small>`;
  };
  return `
    <div class="chk-sub"><h4>${chkH("Every host, without its name")}</h4><span>${esc(t("the last {n} finished epochs · the most missed first", { n: n.window.epochs }))}</span></div>
    ${chkNetAboveHtml(n, groups)}
    <div class="chk-table wide"><table>
      <tr><th>${chkH("Host, by size")}</th><th colspan="2" class="chk-mm-h">${chkH("Mined and missed")}<small>${esc(t("from epoch {a} to epoch {b} ({n} epochs)", { a: monNum(n.window.from), b: monNum(n.window.to), n: monNum(n.window.epochs) }))}</small></th><th class="n">${chkH("Took part in")}</th></tr>
      ${rows.map((r) => `<tr${r.mine ? ` class="chk-mine"` : ""}><td>${who(r)}</td><td class="chk-mm"><span><small>${esc(t("Mined"))}</small><b>${esc(chkGnk(r.mined || 0))}</b></span><span><small>${esc(t("Missed"))}</small><b>${esc(chkGnk(r.missed))}</b></span></td><td class="bar">${bar(r)}</td><td class="n">${esc(t("{n} of {of} epochs", { n: monNum(r.epochs), of: monNum(n.window.epochs) }))}</td></tr>`).join("")}
    </table></div>
    <p class="small">${esc(t("Size is measured over the same {n} epochs as the amounts: epochs {a} to {b}. For each host, what its weight was worth in each of these epochs is added up. The hosts are then ranked by that total and cut into four equal groups. It is not the host's size today. A host that took part in fewer epochs has a smaller total.", { n: n.window.epochs, a: monNum(n.window.from), b: monNum(n.window.to) }))} ${esc(t("Mined is what the host was paid in these epochs. Missed is what it did not get: epochs that paid nothing, and what was taken off its pay. The two percentages are parts of mined and missed together."))}</p>`;
}

/*
 * AN EXAMPLE OF A NODE'S OWN CHECKUP & OPTIMIZER, WITH EVERY FIGURE BLOCKED (his words, 2026-12-10: a press on a row of
 * the nameless list "does open up something… what it actually looks like but the real numbers, stats, explanations,
 * everything is blurred with quick short explanation what this part would've showed if it was yours and connected…
 * really blocked and blurred so no one could do any tricks to somehow see it, maybe even not the real numbers and
 * stats of the node they pressed just whatever one").
 * So: seven pictures of a made-up node's card (scripts/fixtures/page-sample.json: no real host is in it), blurred in
 * the picture files themselves (renderer/peek), each beside a few words on what that part shows for a node that is
 * connected. It is the same whichever row is pressed and takes nothing from the row: there is nothing behind it.
 * The website's Checkup & Optimizer page shows the same seven pictures with the same words.
 */
const CHK_PEEK = [
  ["peek-1-paid-and-missed.png", "Paid, and missed", "Three figures for the last 30 epochs: what the node was paid, what it missed that was within its reach, and what it missed while much of the network was hit too."],
  ["peek-2-right-now.png", "Right now", "What needs a look in the epoch that is running, while that epoch can still be saved: which machine, and what to do."],
  ["peek-3-epoch-by-epoch.png", "Epoch by epoch", "One column for each epoch: paid, cut or lost. Pressing a column shows what happened in that epoch."],
  ["peek-4-this-epoch.png", "This epoch, as it runs", "The running epoch as a line, with every re-check on it: which machines passed, which fell short, and what that has cost so far."],
  ["peek-5-what-to-do.png", "What to do, biggest first", "A numbered list. Each line gives the GNK that was missed, names the epochs and the machines, and says what to do next."],
  ["peek-6-what-else-could-add.png", "What else could add", "Changes that could add to the node's pay, such as a model it does not run or a machine that is slower than its others. These are estimates, and are marked as estimates."],
  ["peek-7-machines.png", "Machines", "Every machine of the node, the one with the most trouble first, and what to try on it."]
];
const CHK_LOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>`;
/** The example, as markup. `end` is the box that says how to get it for one's own node (the same box as above the list). */
function chkPeekHtml(end) {
  return `<div class="chk-peek">
    <div class="chk-peek-top"><div><span class="chk-peek-label">${esc(t("For a node you run"))}</span><h3>${esc(t("Its own Checkup & Optimizer"))}</h3></div><button type="button" id="chk-peek-close">${esc(t("Close"))}</button></div>
    <div class="chk-peek-note">${CHK_LOCK}<div><b>${esc(t("An example. The figures are blocked."))}</b>
      <p>${esc(t("This is how a node's own Checkup & Optimizer is laid out. Nothing on this screen belongs to a real node: not to the host you pressed, and not to any other. A node's own figures are for whoever runs that node."))}</p></div></div>
    <ol class="chk-peek-list">${CHK_PEEK.map(([pic, title, text], i) => `
      <li><div class="chk-peek-txt"><span class="chk-peek-n">${i + 1}</span><b>${esc(t(title))}</b><p>${esc(t(text))}</p></div>
        <div class="chk-peek-pic"><img src="peek/${pic}" alt="" draggable="false"><span>${CHK_LOCK}${esc(t("For your own node"))}</span></div></li>`).join("")}
    </ol>
    <p class="small">${esc(t("Also there: reminders on your desktop and on your phone, and a one-page report to save as a PDF."))}</p>
    ${end ? `<div class="chk-own chk-peek-end">${end}</div>` : ""}
  </div>`;
}
/** The example over the app's screen. The same for every row: it is handed nothing about the row that was pressed. */
function chkShowPeek() {
  if (typeof document === "undefined" || !document.body) return false;
  chkClosePeek();
  // the way to one's own node: the box that stands above the list, without the button that opened this
  const box = document.querySelector("#mon-main .chk-own");
  let end = "";
  if (box) { const copy = box.cloneNode(true); copy.querySelectorAll("[data-chk-peek]").forEach((b) => b.remove()); end = copy.innerHTML; }
  const layer = document.createElement("div");
  layer.className = "chk-peek-layer";
  layer.id = "chk-peek-layer";
  layer.setAttribute("role", "dialog");
  layer.setAttribute("aria-modal", "true");
  layer.setAttribute("aria-label", t("A node's own Checkup & Optimizer: an example"));
  layer.innerHTML = chkPeekHtml(end);
  document.body.appendChild(layer);
  layer.querySelector("#chk-peek-close").onclick = chkClosePeek;
  layer.onclick = (e) => { if (e.target === layer) chkClosePeek(); };
  layer.onkeydown = (e) => { if (e.key === "Escape") chkClosePeek(); };
  // its buttons do what the same buttons above the list do
  layer.querySelectorAll("[data-go], [data-go-node]").forEach((b) => {
    b.onclick = (e) => {
      e.preventDefault();
      const same = box && (b.dataset.goNode ? box.querySelector(`[data-go-node="${b.dataset.goNode}"]`) : box.querySelector(`[data-go="${b.dataset.go}"]`));
      chkClosePeek();
      if (same) same.click();
    };
  });
  layer.tabIndex = -1;
  layer.focus({ preventScroll: true });
  return true;
}
function chkClosePeek() {
  const old = typeof document !== "undefined" && document.getElementById ? document.getElementById("chk-peek-layer") : null;
  if (old && old.remove) old.remove();
}
/**
 * In the app a row without a name can be pressed, and the box above the list says so. Done here, on the drawn page,
 * and not in the markup: a page made by the folder shares the markup and has no such press.
 */
function chkWirePeek(main) {
  const card = main.querySelector('[data-chk-fold="network"]');
  if (!card) return;
  const rows = [...card.querySelectorAll(".chk-table.wide tr")].filter((tr) => tr.querySelector("td") && !tr.classList.contains("chk-mine"));
  rows.forEach((tr) => {
    tr.classList.add("chk-peekable");
    tr.tabIndex = 0;
    tr.setAttribute("role", "button");
    tr.setAttribute("aria-label", t("See how a node's own Checkup & Optimizer is laid out"));
    tr.onclick = (e) => { if (!e.target.closest("a, button")) chkShowPeek(); };
    tr.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); chkShowPeek(); } };
  });
  const box = card.querySelector(".chk-own");
  if (box && rows.length && !box.querySelector("[data-chk-peek]")) {
    const words = box.querySelector("div");
    if (words) { const p = document.createElement("p"); p.className = "chk-own-how"; p.setAttribute("data-chk-peek", ""); p.textContent = t("Press any row without a name to see how a node's own Checkup & Optimizer is laid out."); words.appendChild(p); }
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("data-chk-peek", "");
    b.textContent = t("See an example");
    b.onclick = chkShowPeek;
    box.appendChild(b);
  }
}

/* ---- clicks and the readout ------------------------------------------- */

let chkToldAt = 0;
/** The Checkup is being looked at. The app counts that at most once a day, and never which node (src/services/usage.js). */
function chkTell() {
  if (Date.now() - chkToldAt < 60 * 60 * 1000) return;
  chkToldAt = Date.now();
  try { if (window.gonka && window.gonka.usageCheckup) window.gonka.usageCheckup().catch(() => {}); } catch (_) { /* counting never gets in the way */ }
}

function chkWire(main) {
  const d = MON.data;
  if (main.querySelector("[data-chk-prep]")) chkWaitForIt();
  if (main.querySelector("[data-chk-fold].open")) chkTell();    // shown open, as it was left (not the note that stands in while it is worked out)
  main.querySelectorAll("[data-chk-toggle]").forEach((b) => {
    b.onclick = () => {
      const card = b.closest("[data-chk-fold]");
      if (!card) return;
      const open = !card.classList.contains("open");
      if (open) chkTell();
      chkSetOpen(card.dataset.chkFold, open);
      card.classList.toggle("open", open);
      const body = card.querySelector(".chk-body"), top = card.querySelector(".chk-top");
      if (body) body.hidden = !open;
      if (top) top.setAttribute("aria-expanded", open ? "true" : "false");
      if (!open && b.hasAttribute("data-chk-end")) {          // closed from its foot: back to the bar, which is far above by now
        const page = document.getElementById("mon-main");
        card.scrollIntoView({ block: "start" });
        if (page) page.scrollTop -= 14;
        if (top) top.focus({ preventScroll: true });
      }
    };
  });
  if (typeof chkWireMinute === "function") chkWireMinute(main, d);
  chkWireYours(main, d);
  chkWirePeek(main);
  main.querySelectorAll("[data-chk-report]").forEach((b) => { b.onclick = () => { if (d && d.checkup) chkShowReport(d); }; });
  // a folded section stays as it was left while the page is drawn again (a refresh, or a switch pressed inside it)
  main.querySelectorAll("details.chk-sec[data-chk-sec]").forEach((el) => { el.ontoggle = () => { if (el.open) chkSecOpen.add(el.dataset.chkSec); else chkSecOpen.delete(el.dataset.chkSec); }; });
  // reminders: the same two switches as at the top of the node's page
  main.querySelectorAll("[data-chk-alert]").forEach((b) => { b.onclick = () => { const top = document.getElementById("mon-alert"); if (top) top.click(); }; });
  main.querySelectorAll("#chk-phone").forEach((b) => { b.onclick = () => { if (typeof openPhone === "function") openPhone(); }; });
  // the line of the running epoch: "Now" moves along it
  if (main.querySelector("[data-chk-line]") && !window.chkLineTimer) window.chkLineTimer = setInterval(chkTickLine, 30000);
  // an epoch opens its own breakdown: its column in the picture (the same one again closes it), its name in a table, its square above the machines
  main.querySelectorAll("[data-chk-epoch]").forEach((el) => {
    const go = (ev) => { ev.preventDefault(); const tip = document.getElementById("mon-tip"); if (tip) tip.style.display = "none"; chkOpenEpoch(d, Number(el.dataset.chkEpoch), !!el.closest(".chk-epochs")); };
    el.onclick = go;
    if (el.classList.contains("chk-col")) el.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") go(ev); };
  });
  main.querySelectorAll("[data-chk-epoch-close]").forEach((a) => { a.onclick = (ev) => { ev.preventDefault(); chkOpenEpoch(d, null, true); }; });
  main.querySelectorAll("[data-chk-restart]").forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); if (d && d.checkup && chkBegin(d.address, d.checkup)) { d.checkup.since = { epochs: 0 }; monRenderMain(); } };
  });
  // the readout on a bar's part, an epoch's column, a re-check's dot or an "i": with the pointer, or with the keyboard
  const show = (el, x, y, given) => {
    let rows = given || [];
    if (!given) try { rows = JSON.parse(el.dataset.chkTip); } catch (_) { return; }
    const tip = monTip();
    monTipFill(tip, rows, false);
    tip.style.display = "block";
    const w = tip.offsetWidth, hgt = tip.offsetHeight;
    let left = x + 14;
    if (left + w > window.innerWidth - 8) left = x - w - 14;
    tip.style.left = Math.max(8, left) + "px";
    tip.style.top = Math.max(8, Math.min(window.innerHeight - hgt - 8, y - hgt - 10)) + "px";
  };
  const hide = () => { const tip = document.getElementById("mon-tip"); if (tip) tip.style.display = "none"; };
  main.querySelectorAll("[data-chk-tip]").forEach((el) => {
    el.onpointermove = (e) => show(el, e.clientX, e.clientY);
    el.onpointerleave = hide;
    el.onfocus = () => { const r = el.getBoundingClientRect(); show(el, r.left + r.width / 2, r.top); };
    el.onblur = hide;
    // an "i" inside a line that opens does not open it
    if (el.classList.contains("chk-i")) el.onclick = (e) => { e.preventDefault(); e.stopPropagation(); };
  });
}
