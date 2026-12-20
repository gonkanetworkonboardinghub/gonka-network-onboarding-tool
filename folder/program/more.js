/**
 * more.js — what the GNOT app shows on its Monitor pages, as plain text for an
 * AI to read out: a node's own page, every host of the network, the network's
 * Checkup, and a notice on the desktop when a node needs a look.
 *
 * Everything here only reads public data. Nothing touches a wallet.
 */
const path = require("path");
const fs = require("fs");

module.exports = function register(G) {
  const { command, readState, keep, seeds, out, note, flags, args, HOME, RUN, M, N, K, Words, Notices, late, followed, addressFrom, yoursBy, gnk, pct, short, when, span } = G;
  const num = (n, max = 0) => Words.num(n, max);
  const gnkOf = (ngonka, max = 0) => (Number(ngonka) / 1e9).toLocaleString("en", { maximumFractionDigits: max }) + " GNK";
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" }) : "?");
  const nameOf = (address) => { const n = followed().find((x) => x.address === address); return n && n.name ? n.name : ""; };
  const modelOf = (m) => String(m || "").split("/").pop();
  const REASON = { failed_confirmation_poc: "it failed a re-check", inactive: "it stopped answering", invalid: "too many of its answers were judged wrong" };
  const VS = { "much-more": "many more than the middle host", more: "more than the middle host", same: "about the same as the middle host", less: "fewer than the middle host", "much-less": "far fewer than the middle host" };

  /* ---- one node's own page ------------------------------------------------ */

  async function nodeStatus(address) {
    const own = !!yoursBy(address);                            // somebody else's node: its public page, without what belongs to its Checkup & Optimizer
    const d = await M.overview(await seeds(), address, { epochs: 10, own });
    if (flags.has("--json")) return out(JSON.stringify({ address, epoch: d.epoch, standing: d.standing, now: d.now, last: d.last, totals: d.totals, history: d.history, work: d.work, hardware: d.hardware, money: d.money, choices: d.poc, attention: d.attention }, null, 2));
    const st = d.standing || {}, name = nameOf(address), L = [];
    L.push(`NODE ${address}${name ? `   "${name}"` : ""}`);
    if (!st.known) { L.push("The network has no record of this address as a host."); return out(L.join("\n")); }
    const where = Notices.standingLine(d);
    L.push(where.charAt(0).toUpperCase() + where.slice(1) + (st.inEpoch ? ` · ${pct(st.share, 1)} of the network's weight · place ${st.place ? st.place.rank + " of " + st.place.of : "?"} by weight` : "")
      + (st.models && st.models.length ? ` · runs ${st.models.map(modelOf).join(", ")}` : "") + ".");
    L.push(`Its public address ${st.url || "(none on record)"}` + (st.answers === true ? " answers." : st.answers === false ? " DOES NOT ANSWER from this computer: the node is switched off or cannot be reached." : " was not tried just now."));
    L.push(`A host since ${day(st.joined)} · ${num(st.epochsCompleted || 0)} epochs completed.`, "");

    const now = d.now || {}, asked = (now.requests || 0) + (now.missed || 0);
    const rm = d.checkup && d.checkup.remeasured;
    L.push("THIS EPOCH SO FAR");
    L.push(`  requests: ${asked ? `${num(asked)} sent to it, ${num(now.missed || 0)} missed (${pct((now.missed || 0) / asked, 1)})` : "none recorded yet"}`
      + (rm && rm.events && rm.events.length && rm.confirmed !== null ? ` · ${rm.events.length} re-check${rm.events.length === 1 ? "" : "s"} so far: paid on ${pct(Math.min(1, rm.confirmed))} of its weight` : " · no re-check yet"));
    const live = ((d.checkup && d.checkup.todo) || []).filter((m) => /^live-/.test(m.kind));
    if (live.length) L.push("  `gnot watch` says what is close to costing the epoch.");
    L.push("");

    const last = d.last;
    if (last && last.took) {
      L.push(`THE LAST FINISHED EPOCH (${last.epoch})`);
      L.push(`  paid ${gnkOf(last.reward)}` + (last.rewardPlace ? ` · place ${last.rewardPlace.rank} of ${last.rewardPlace.of} by pay` : "") + (last.typicalReward ? ` · the middle host was paid ${gnkOf(last.typicalReward)}` : "") + ` · reward ${last.claimed ? "claimed" : "not claimed yet"}`);
      if (last.requestsRecorded) L.push(`  requests missed: ${pct(last.missedShare, 1)}` + (last.typicalMissedShare !== null && last.typicalMissedShare !== undefined ? ` (the middle host ${pct(last.typicalMissedShare, 1)})` : "") + ` · answers judged wrong: ${pct(last.invalidShare, 1)}`);
      L.push("");
    } else if (last) L.push(`THE LAST FINISHED EPOCH (${last.epoch})`, "  it did not take part.", "");

    const t = d.totals;
    if (t) {
      L.push(`THE LAST ${t.of} EPOCHS`, `  took part in ${t.epochs} of ${t.of}` + (t.unknown ? ` (${t.unknown} could not be read)` : "") + ` · paid ${gnkOf(t.reward)} in all`);
      const rows = (d.history || []).slice(-10);
      if (rows.length) L.push("  " + rows.map((h) => `${h.epoch}: ${h.took ? gnkOf(h.reward) : "out"}`).join(" · "));
      L.push("");
    }

    const w = d.work;
    if (w && w.mine && w.mine.sessions) {
      L.push(`AI WORK (epoch ${w.epoch}${w.settling ? ", still being settled" : ""})`);
      L.push(`  ${num(w.mine.sessions)} AI sessions served · answers missed per session: ${num(w.missedPer, 1)} (the middle host ${num(w.typical.missedPer, 1)}; ${VS[w.missedVs] || w.missedVs || "?"})`
        + ` · judged wrong per session: ${num(w.invalidPer, 2)} (the middle host ${num(w.typical.invalidPer, 2)})`);
      L.push("");
    }

    const hw = d.hardware;
    if (hw && hw.nodes) {
      const kinds = Object.entries(hw.gpuKinds || {}).map(([k, n]) => `${n}x ${k.replace(/^NVIDIA /, "")}`).join(", ");
      L.push("MACHINES");
      // The network keeps each machine's last report. With an address that does not answer, that is what it said last, not what it does now.
      const lastSaid = st.answers === false && !hw.stale;
      L.push(`  ${hw.nodes.length} listed, ${hw.stale ? "none known to be working (its address does not answer; " + (hw.lastWorking || 0) + " reported working last)" : hw.working + (lastSaid ? " reported working when last heard from (its address does not answer now)" : " working")} · ${num(hw.gpuCount || 0)} GPUs reported${kinds ? " (" + kinds + ")" : ""}` + (hw.underReported ? " · it reports far fewer GPUs than its weight takes" : ""));
      // What it proved at the Proof of Compute, and what of it counts: each model has a rate the network sets every epoch.
      const proved = hw.nodes.reduce((a, n) => a + (n.pocWeight || 0), 0), counts = hw.nodes.reduce((a, n) => a + (n.counts || 0), 0);
      const rates = [...new Set(hw.nodes.filter((n) => n.rate != null && n.pocWeight).map((n) => `${modelOf(n.models[0])} x${num(n.rate, 3)}`))];
      if (st.inEpoch && proved > 0 && counts > 0) L.push(`  proved ${num(proved)} at the Proof of Compute · counts as ${num(counts)} at this epoch's rate${rates.length > 1 ? "s" : ""} (${rates.join(", ")}: the network sets a rate for each model every epoch, the same for every host)`
        + (st.weight && Math.abs(st.weight - counts) <= Math.max(2, counts * 0.002) ? " · all of that is in its weight" : st.weight ? ` · its weight on the epoch's list is ${num(st.weight)}` : ""));
      const down = hw.nodes.filter((n) => n.status && !/^(INFERENCE|POC|ACTIVE|RUNNING)$/i.test(n.status) && !(n.pocWeight > 0));
      if (down.length) L.push(`  not working: ${down.slice(0, 14).map((n) => n.id + " (" + String(n.status).toLowerCase() + ")").join(", ")}${down.length > 14 ? ", …" : ""}`);
      L.push("");
    }

    const m = d.money;
    if (m) {
      L.push("MONEY");
      L.push(`  the wallet holds ${gnkOf(m.balance, 3)}` + (m.allowance && m.allowance.found !== false && m.allowance.left !== undefined
        ? ` · the node may still spend ${m.allowance.left === null ? "any of it" : gnkOf(m.allowance.left, 3)} on its fees` + (m.allowance.expires ? ` (that leave ends ${day(m.allowance.expires)}; \`gnot node sign\` renews it)` : "")
        : " · the node has no leave to pay its fees from it: the person runs `gnot node sign`"));
      L.push(`  collateral with the network: ${gnkOf(m.collateral || 0, 4)}` + ((m.unbonding || []).length ? ` · being taken back: ${gnkOf(m.unbonding.reduce((a, u) => a + (Number(u.amount) || 0), 0), 4)}` : ""));
      if (m.vesting && m.vesting.total > 0) L.push(`  earned and still being released: ${gnkOf(m.vesting.total)}, one slice an epoch over ${m.vesting.epochs} epochs`);
      if (m.paidElsewhere && m.recipient) L.push(`  its rewards are paid to another address: ${m.recipient}`);
      L.push("");
    }

    const c = d.poc;
    if (c && ((c.delegations || []).length || (c.refusals || []).length)) {
      const runsIt = (id) => (st.models || []).includes(id);
      L.push("WHO IT HANDS ITS SAY TO, MODEL BY MODEL");
      for (const x of c.delegations || []) L.push(`  ${modelOf(x.model_id || x.model)}: ${x.delegate_to || x.to}` + (runsIt(x.model_id || x.model) ? "   (it runs this model itself; this only counts if it ever stops)" : ""));
      for (const x of c.refusals || []) L.push(`  ${modelOf(x.model_id || x.model)}: refused`);
      L.push("");
    }

    const again = (d.attention || []).filter((x) => x.code === "choice-lapsed" || x.code === "no-choice").map((x) => x.model);
    const suggest = again.length && late.suggest ? await late.suggest(await seeds(), address, again).catch(() => ({})) : {};
    const notices = Notices.forNode(d, { suggest });
    L.push(notices.length ? "WORTH A LOOK, worst first" : "Nothing stands out right now.");
    for (const n of notices) L.push(...Notices.lines(n));

    L.push("", own ? "More: `gnot checkup` (what it missed over 30 epochs and what to do), `gnot watch` (this epoch), `gnot votes`."
      : "More: `gnot watch` (this epoch), `gnot votes`. A node's Checkup & Optimizer is for whoever runs it: if this one is the person's own, `gnot node prove " + address + "` shows how to say so.");
    out(L.join("\n"));
  }

  /* ---- every host --------------------------------------------------------- */

  command("network", "network [checkup]", "Every host in the epoch: share, GPUs, models, last pay, requests missed. `network checkup`: what all hosts were paid and missed over 30 epochs", async () => {
    const sd = await seeds();
    if (args[1] === "checkup") return networkCheckup(sd);
    const o = await M.networkOverview(sd);
    if (flags.has("--json")) return out(JSON.stringify({ epoch: o.epoch, totalWeight: o.totalWeight, gpus: o.gpus, hosts: o.hosts, excluded: o.excluded, supply: o.supply, communityPool: o.communityPool }, null, 2));
    const left = new Set((o.excluded || []).map((x) => x.address || x));
    out(`THE GONKA NETWORK, epoch ${o.epoch && o.epoch.index}: ${o.hosts.length} hosts · total weight ${num(o.totalWeight)}` + (o.gpus && o.gpus.total ? ` · ${num(o.gpus.total)} GPUs reported on the machines that worked in epoch ${o.gpus.epoch}` : ""));
    if (o.last && o.last.epoch) out(`Last finished epoch ${o.last.epoch}: ${o.last.rewards ? gnkOf(o.last.rewards) + " paid to " + o.last.hosts + " hosts" : ""}`);
    out("");
    out("   #  host                 share   GPUs  models                                   last epoch      requests missed");
    o.hosts.forEach((h, i) => {
      const flagsOf = [left.has(h.address) || h.excluded ? "LEFT OUT" : "", h.underReported ? "reports too few GPUs" : "", nameOf(h.address) ? `"${nameOf(h.address)}"` : ""].filter(Boolean).join(" · ");
      const missed = h.missedShare !== null && h.missedShare !== undefined ? pct(h.missedShare, 1) : h.work && h.work.missedPer !== null && h.work.missedPer !== undefined ? num(h.work.missedPer, 1) + " a session" : "-";
      out(`  ${String(i + 1).padStart(2)}  ${short(h.address).padEnd(19)} ${pct(h.share, 1).padStart(6)}  ${String(h.gpus === null || h.gpus === undefined ? "-" : num(h.gpus)).padStart(5)}  ${h.models.map(modelOf).join(", ").slice(0, 40).padEnd(40)} ${(h.lastReward === null || h.lastReward === undefined ? "-" : gnkOf(h.lastReward)).padStart(13)}  ${missed.padStart(8)}${flagsOf ? "   " + flagsOf : ""}`);
    });
    out("\nShare: a host's weight as a part of all the weight in the epoch. Requests missed: the share of its requests it did not answer in the last finished epoch.");
    out("One host in full: `gnot node status <address>`. What all hosts were paid and missed over 30 epochs, without their names: `gnot network checkup`.");
  });

  async function networkCheckup(sd) {
    M.setCheckupDir(path.join(HOME, "checkup"), { hurry: true });
    if (!fs.existsSync(path.join(HOME, "checkup", "checkup.json"))) note("Working the Checkup & Optimizer out from the last 30 finished epochs and each one's machines (a few minutes the first time)…");
    await M.checkupFile({ wait: true });
    if (M.checkupState().working) await new Promise((r) => { const t = setInterval(() => { if (!M.checkupState().working) { clearInterval(t); r(); } }, 1000); });
    // every host without its name; only the person's own nodes carry theirs
    const mine = followed().map((x) => x.address).filter((a) => yoursBy(a));
    let n = await M.checkupNetwork(sd, { mine });
    if (n && n.behind) { note(`Epoch ${n.epoch} has started since the Checkup & Optimizer was worked out: bringing it up to date…`); await M.checkupRework(); n = await M.checkupNetwork(sd, { mine }); }
    if (!n || !n.net) throw new Error("The network's Checkup & Optimizer could not be worked out just now. Try again in a few minutes.");
    if (flags.has("--json")) return out(JSON.stringify(n, null, 2));
    const net = n.net, unpaid = net.minted - net.paid;
    out(`CHECKUP OF THE NETWORK: epochs ${n.window.from} to ${n.window.to} · worked out ${when(new Date(n.asOf).getTime())} · read from the network's own records\n`);
    out(`Minted for hosts:   ${gnk(net.minted)}   (about ${gnk(net.minted / n.window.epochs)} an epoch)`);
    out(`Paid to hosts:      ${gnk(net.paid)}   (${pct(net.paid / net.minted)})`);
    out(`Not paid to them:   ${gnk(unpaid)}   (${pct(unpaid / net.minted)}): ${gnk(net.lostAll)} in whole epochs lost, ${gnk(unpaid - net.lostAll)} cut from pay in other epochs`);
    out(`Hosts that lost a whole epoch: ${net.hostsHit} of ${net.hostsAll}\n`);
    // Every host WITHOUT ITS NAME (src/services/monitor.js checkupNetwork): which part of the hosts it belongs to by size,
    // and what it missed, the most first. Only the person's own nodes are named.
    // One way of naming a size group, with its numbers, the same as in the app (renderer/checkup.js CHK_BANDS).
    const BAND = { q1: "1st quarter by size · top 25%", q2: "2nd quarter by size · top 25% to 50%", q3: "3rd quarter by size · top 50% to 75%", q4: "4th quarter by size · top 75% to 100%", h1: "1st half by size · top 50%", h2: "2nd half by size · top 50% to 100%" };
    const GROUPS = ["q1", "q2", "q3", "q4", "h1", "h2"];      // the largest hosts first
    const b = n.bands || {}, hostsOf = (k) => (k === 1 ? "1 host" : (k || 0) + " hosts");
    out(`EVERY HOST, WITHOUT ITS NAME: the last ${n.window.epochs} finished epochs, in GNK, the most missed first`);
    out("No host is named here, on purpose: the list shows how hosts of every size are doing, and points at nobody. A row has no name and no address, only the size group its host is in.");
    out("  host, by size                                     mined        missed   mined · missed   took part");
    for (const r of n.rows || []) {
      const band = BAND[r.band] || "";
      const who = r.mine ? ((followed().find((x) => x.address === r.mine) || {}).name || short(r.mine)) + " (the person's own; " + band + ")" : band;
      // the two percentages are parts of mined and missed together, and add up to exactly 100.0
      const mined = Math.max(0, Math.round(r.mined || 0)), missed = Math.max(0, Math.round(r.missed || 0)), total = mined + missed;
      const missedPct = total > 0 ? Math.round((missed / total) * 1000) / 10 : 0;
      const parts = total > 0 ? (Math.round((100 - missedPct) * 10) / 10).toFixed(1) + "% · " + missedPct.toFixed(1) + "%" : "-";
      out(`  ${who.padEnd(38)} ${num(mined).padStart(17)}   ${num(missed).padStart(11)}   ${parts.padStart(14)}   ${(r.epochs + " of " + n.window.epochs).padStart(9)}`);
    }
    out(`\nSize groups: for each host, what its weight was worth in each of the list's epochs (epochs ${n.window.from} to ${n.window.to}, the same as the amounts) is added up; the hosts are ranked by that total and cut into equal groups. It is not a host's size today, and a host that took part in fewer epochs has a smaller total. The 1st group holds the largest: ${GROUPS.filter((k) => b[k] > 0).map((k) => BAND[k].replace(" by size", "") + " (" + hostsOf(b[k]) + ")").join(", ")}. A group always holds three hosts or more.`);
    out("Mined is what the host was paid in these epochs. Missed is what it did not get: epochs that paid nothing, and what was taken off its pay. The two percentages are parts of mined and missed together.");
    out("A node's own Checkup & Optimizer (what it missed to what, and what it can do now) is for whoever runs it: `gnot checkup` for the person's own node.");
  }

  /* ---- a notice on the desktop -------------------------------------------- */

  /** Best effort, and never in the way: a notice in the corner of the screen. Nothing is sent anywhere. */
  function notify(title, text) {
    if (process.env.GNOT_NO_NOTICE) return false;                     // GNOT's own checks: nothing pops up on the desktop
    try {
      const { spawn } = require("child_process");
      const clean = (x) => String(x).replace(/["'`$\\\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 230);
      const t = clean(title), m = clean(text);
      if (process.platform === "win32") {
        spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command",
          `Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Warning; $n.Visible = $true; $n.ShowBalloonTip(20000, '${t}', '${m}', 'Warning'); Start-Sleep -Seconds 21; $n.Dispose()`],
          { detached: true, stdio: "ignore", windowsHide: true }).unref();
      } else if (process.platform === "darwin") spawn("osascript", ["-e", `display notification "${m}" with title "${t}"`], { detached: true, stdio: "ignore" }).unref();
      else spawn("notify-send", ["-u", "critical", t, m], { detached: true, stdio: "ignore" }).unref();
      return true;
    } catch (_) { return false; }
  }

  /* ---- looking by itself ---------------------------------------------------- */

  /**
   * An AI only speaks while its chat is open. So that a person hears of trouble without asking, this computer's own
   * scheduler runs two of this program's commands: `watch --notify` every 15 minutes (a notice on the desktop when a
   * node needs a look) and `daily` once a day (the instructions brought up to date, today's Checkup page, and a look).
   * Both only read public data; neither touches a wallet. Nothing is installed: the scheduler is the system's own
   * (Task Scheduler on Windows, launchd on a Mac, cron on Linux), and `gnot schedule off` takes both entries out again.
   */
  // "was": the daily entry's name until December 2026. It is taken out wherever the entry is put in or taken out, so none is left behind.
  const TASKS = [{ id: "watch", name: "Gonka Host Skill - look every 15 minutes", args: ["watch", "--notify"] }, { id: "daily", name: "Gonka Host Skill - daily Checkup and Optimizer", was: "Gonka Host Skill - daily Checkup", args: ["daily", "--notify"] }];
  const FOLDER_DIR = path.join(__dirname, "..");
  const run = (cmd, argv) => new Promise((res) => {
    const { execFile } = require("child_process");
    execFile(cmd, argv, { windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => res({ ok: !err, out: String(stdout || ""), err: String(stderr || (err && err.message) || "") }));
  });
  function scheduleParts(at) {
    const node = process.execPath, prog = path.join(FOLDER_DIR, "program", "gnot.js"), [hh, mm] = at.split(":").map(Number);
    if (process.platform === "win32") {
      // a small script per entry, so nothing flashes on the screen every 15 minutes and the folder's name may have spaces
      const dir = path.join(HOME, "schedule");
      const vbs = (t) => path.join(dir, t.id + ".vbs");
      const text = (t) => [`Set s = CreateObject("WScript.Shell")`, `s.CurrentDirectory = "${FOLDER_DIR}"`, `s.Run """${node}"" ""${prog}"" ${t.args.join(" ")}", 0, False`].join("\r\n") + "\r\n";
      return { how: "Windows Task Scheduler (two entries, for this user, running only while you are signed in)", files: TASKS.map((t) => ({ file: vbs(t), text: text(t) })),
        on: TASKS.map((t) => ["schtasks", ["/Create", "/F", "/TN", t.name, "/TR", `wscript.exe "${vbs(t)}"`, ...(t.id === "watch" ? ["/SC", "MINUTE", "/MO", "15"] : ["/SC", "DAILY", "/ST", at])]]),
        off: TASKS.map((t) => ["schtasks", ["/Delete", "/F", "/TN", t.name]]), was: TASKS.filter((t) => t.was).map((t) => ["schtasks", ["/Delete", "/F", "/TN", t.was]]), check: TASKS.map((t) => ["schtasks", ["/Query", "/TN", t.name]]) };
    }
    if (process.platform === "darwin") {
      const dir = path.join(require("os").homedir(), "Library", "LaunchAgents"), label = (t) => "com.gnot.hostskill." + t.id, plist = (t) => path.join(dir, label(t) + ".plist");
      const x = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;");
      const text = (t) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${label(t)}</string>\n<key>WorkingDirectory</key><string>${x(FOLDER_DIR)}</string>\n<key>ProgramArguments</key><array><string>${x(node)}</string><string>${x(prog)}</string>${t.args.map((a) => "<string>" + a + "</string>").join("")}</array>\n`
        + (t.id === "watch" ? "<key>StartInterval</key><integer>900</integer>\n" : `<key>StartCalendarInterval</key><dict><key>Hour</key><integer>${hh}</integer><key>Minute</key><integer>${mm}</integer></dict>\n`) + "</dict></plist>\n";
      return { how: "launchd (two entries in your own Library/LaunchAgents)", files: TASKS.map((t) => ({ file: plist(t), text: text(t) })),
        on: TASKS.map((t) => ["launchctl", ["load", "-w", plist(t)]]), off: TASKS.map((t) => ["launchctl", ["unload", "-w", plist(t)]]), check: TASKS.map((t) => ["launchctl", ["list", label(t)]]), removeFiles: true };
    }
    // Linux: two lines in the user's own crontab, between two marks so they can be taken out again
    const q = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";
    const line = (t) => `${t.id === "watch" ? "*/15 * * * *" : `${mm} ${hh} * * *`} cd ${q(FOLDER_DIR)} && ${q(node)} ${q(prog)} ${t.args.join(" ")} >/dev/null 2>&1`;
    return { how: "cron (two lines in your own crontab)", cron: ["# Gonka Host Skill: begin", ...TASKS.map(line), "# Gonka Host Skill: end"], files: [], on: [], off: [], check: [] };
  }
  async function cronSet(lines) {
    const cur = await run("crontab", ["-l"]);
    const kept = (cur.ok ? cur.out : "").split("\n"), a = kept.indexOf("# Gonka Host Skill: begin"), b = kept.indexOf("# Gonka Host Skill: end");
    const rest = (a >= 0 && b > a ? [...kept.slice(0, a), ...kept.slice(b + 1)] : kept).join("\n").replace(/\n+$/, "");
    const text = (rest ? rest + "\n" : "") + (lines ? lines.join("\n") + "\n" : "");
    const tmp = path.join(HOME, "schedule-crontab.txt");
    fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(tmp, text);
    const r = await run("crontab", [tmp]);
    try { fs.unlinkSync(tmp); } catch (_) { /* a small text file */ }
    return r;
  }
  command("schedule", "schedule [on|off]", "Have this computer look by itself: a notice on the desktop when a node needs a look (every 15 minutes), and today's Checkup & Optimizer page once a day", async () => {
    const sub = args[1], kept = readState().schedule || {};
    const asked = [...flags].map((x) => /^--at=(\d{1,2}:\d{2})$/.exec(x)).find(Boolean);
    const at = (asked ? asked[1] : kept.at || "09:00").replace(/^(\d):/, "0$1:");
    const p = scheduleParts(at);
    if (sub === "off") {
      for (const [c, a] of [...p.off, ...(p.was || [])]) await run(c, a);
      if (p.cron) await cronSet(null);
      if (p.removeFiles) for (const f of p.files) { try { fs.unlinkSync(f.file); } catch (_) { /* not there */ } }
      keep((s) => { s.schedule = { on: false, at }; });
      return out("Switched off: this computer no longer looks by itself. `gnot schedule on` switches it on again.");
    }
    const says = () => {
      out("What it does, on this computer only:");
      out("  every 15 minutes   gnot watch --notify   looks at every followed node; shows a notice on the desktop when one needs a look. The same thing is not shown twice in a day (in an hour when an epoch's pay is at stake).");
      out(`  every day at ${at}   gnot daily --notify   brings the instructions and this program up to date (what an update changed is kept in my-node/previous), makes today's Checkup & Optimizer page (my-node/reports/checkup.html), and looks.`);
      out(`How: ${p.how}. Nothing is installed, and nothing is sent anywhere but the questions to the Gonka network that these commands always ask.`);
      out("Both only read public data. Neither can touch the wallet: whatever needs it stays a step of the person's.");
      out("It only looks while this computer is on. `gnot schedule off` takes both entries out again.");
    };
    if (sub !== "on") {
      out(kept.on ? `This computer looks by itself (since ${String(kept.since || "").slice(0, 10)}).` : "This computer does not look by itself yet: reminders reach the person only while an AI's chat is open.");
      says();
      return out(kept.on ? "\nTo stop it: gnot schedule off" : `\nTell the person what it does. Once they agree: gnot schedule on --yes   (another time of day: --at=18:30)`);
    }
    if (!followed().length) throw new Error("This folder follows no node yet, so there is nothing to look at. First: gnot node gonka1…");
    if (!flags.has("--yes")) { says(); return out("\nNothing was set up. Tell the person what it does. Once they agree: gnot schedule on --yes"); }
    for (const f of p.files) { fs.mkdirSync(path.dirname(f.file), { recursive: true }); fs.writeFileSync(f.file, f.text); }
    const failed = [];
    for (const [c, a] of p.was || []) await run(c, a);          // an entry under its earlier name: out, the new one takes its place
    for (const [c, a] of p.on) { const r = await run(c, a); if (!r.ok) failed.push(`${c} ${a.slice(0, 4).join(" ")}…: ${r.err.trim().split("\n")[0]}`); }
    if (p.cron) { const r = await cronSet(p.cron); if (!r.ok) failed.push("crontab: " + r.err.trim().split("\n")[0]); }
    if (failed.length) throw new Error("This computer's scheduler did not take it:\n  " + failed.join("\n  ") + "\nNothing else was changed. The two commands can still be run by hand, or scheduled another way: `gnot watch --notify` every 15 minutes, `gnot daily --notify` once a day.");
    keep((s) => { s.schedule = { on: true, at, since: new Date().toISOString(), os: process.platform }; });
    out(`Done: this computer now looks by itself. Every 15 minutes, and every day at ${at}.`);
    notify("Gonka Host Skill", "This is how a notice looks. One appears when a node needs a look.");
    out("A notice was just shown on the desktop, so the person knows what one looks like. If none appeared, notices are switched off for this computer's scripts: tell the person, and the daily page still gets made.");
  });

  /** Is this address on the newest epoch's list? */
  async function standingOf(address) { const m = await M.members(await seeds()); return { inEpoch: m.hosts.some((h) => h.address === address), epoch: m.epoch }; }

  return { nodeStatus, notify, nameOf, gnkOf, standingOf };
};
