/* minute.js — "that minute on its server" (2026-12-02).

   The network's records say which machine failed a re-check and when, to the minute. Why is on the host's own server.
   From the Checkup's "This epoch", one press asks the connected server (the node page's
   "Your server") what it shows for those minutes: a restart, a GPU or memory error, the machine's own log lines
   (src/services/machinelog.js). It only reads; nothing on the server is changed.

   Not connected yet: the panel says so and opens "Your server"; once the connection is made the look runs by
   itself. */

const MINUTE = { want: null, busy: false, result: null, error: "" };

/** The buttons under "This epoch": one for each of the newest three re-checks a machine failed. */
function chkMinuteButtons(d) {
  const r = d.checkup && d.checkup.remeasured;
  if (!r || typeof monKept !== "function" || !monKept(d.address)) return "";
  const hit = r.events.map((e, i) => ({ e, i })).filter((x) => x.e.low + x.e.none > 0).slice(-3);
  if (!hit.length) return "";
  return `<div class="chk-minute">
      ${hit.map((x) => `<button type="button" class="mon-quiet" data-chk-minute="${x.i}">${esc(t("Look at {when} on its server", { when: chkWhen(x.e) }))}</button>`).join("")}
      <span class="small">${esc(t("Reads what its server shows for that minute: a restart, a GPU or memory error, the machine's log. Changes nothing."))}</span>
    </div>`;
}
/** Which machines failed one of this epoch's re-checks. */
function chkMinuteMachines(r, i) {
  return (r.flagged || []).filter((m) => m.got[i] && (m.got[i].state === "low" || m.got[i].state === "none")).map((m) => m.id);
}

// Times come from the main process as marks ("@@w<seconds>@@" a moment, "@@s<seconds>@@" a length of time), so they
// are written here in this window's language and time zone.
const minuteVals = (v) => Object.fromEntries(Object.entries(v || {}).map(([k, x]) => [k, typeof x === "string"
  ? x.replace(/@@w(\d+)@@/g, (_, s) => minuteFmt.when(Number(s))).replace(/@@s(\d+)@@/g, (_, s) => minuteFmt.span(Number(s))) : x]));
const minuteFill = (x) => (x ? t(x[0], minuteVals(x[1])) : "");
const minuteFmt = {
  when: (sec) => new Date(sec * 1000).toLocaleString(monLang(), { weekday: "short", hour: "numeric", minute: "2-digit" }),
  span: (sec) => monSpan(sec)
};

function minuteBodyHtml() {
  const w = MINUTE.want;
  if (!w) return "";
  const what = `<p class="sheet-lead">${esc(t("{when}: {list}", { when: chkWhen({ at: w.at, atEst: w.atEst }), list: chkNames(w.machines, 6) }))}</p>`;
  if (MON.srv.address !== w.address) {
    return `${what}
      <p class="small">${esc(t("The network's records say which machine failed the re-check, and when. Why is on the node's own server: a restart, a GPU or memory error, what the machine wrote in those minutes."))}</p>
      <p class="small">${esc(t("Connect to the server and GNOT looks at those minutes for you. It only reads: nothing on the server is changed, stopped or restarted."))}</p>
      <div class="btn-row"><button class="primary" id="minute-connect">${esc(t("Connect its server"))}</button></div>`;
  }
  if (MINUTE.busy) return what + loadingHtml(t("Asking the server about those minutes…"), "");
  if (MINUTE.error) return `${what}<p class="phone-said bad">${esc(MINUTE.error)}</p><div class="btn-row"><button class="primary" id="minute-again">${esc(t("Try again"))}</button></div>`;
  const r = MINUTE.result;
  if (!r) return what;
  if (!r.reached) return `${what}<p class="phone-said bad">${esc(t("The server answered, but not with what was asked for. Is Docker installed on it, and is this the server the node runs on?"))}</p><div class="btn-row"><button class="primary" id="minute-again">${esc(t("Try again"))}</button></div>`;
  const d = r.said;
  const mark = (level) => (level >= 2 ? "bad" : level === 1 ? "warn" : "note");
  const rows = d.rows.map((x) => `
      <tr class="${mark(x.level)}"><td><b>${esc(minuteFill(x.what))}</b>${x.lines.length ? `<details class="minute-lines"><summary>${esc(x.lines.length === 1 ? t("The line") : t("The lines"))}</summary><pre class="mono">${esc(x.lines.join("\n"))}</pre></details>` : ""}</td>
        <td>${esc(minuteFill(x.todo)) || "—"}</td></tr>`).join("");
  const here = r.machines.filter((m) => m.here !== null);
  return `${what}
    ${d.quiet ? `<p class="chk-calm">${esc(minuteFill(d.quiet))}</p>
      <p class="small">${esc(t("Then the cause is not one this server writes down. Try: watch the machine's GPU while a measurement runs (nvidia-smi), and see whether another program uses it. If the machine runs on another server, connect to that one and look there."))}</p>` : ""}
    ${rows ? `<div class="chk-table minute-table"><table><tr><th>${esc(t("What the server shows"))}</th><th>${esc(t("What to try"))}</th></tr>${rows}</table></div>` : ""}
    ${here.length ? `<p class="small">${esc(t("As the node lists them now:"))} ${here.map((m) => `<b>${esc(m.id)}</b> ${esc(String(m.status || "?").toLowerCase())}${m.here === false ? " (" + esc(m.host) + ")" : ""}`).join(" · ")}</p>` : ""}
    ${d.notes.map((n) => `<p class="small">${esc(minuteFill(n))}</p>`).join("")}
    <p class="sheet-foot">${esc(t("Read from the server just now, for {from} to {to}. Nothing on the server was changed. Lines are cut short, and anything in them that looks like a password or a key is masked.", { from: minuteFmt.when(r.from), to: minuteFmt.when(r.to) }))}</p>
    <div class="btn-row"><button class="mon-quiet" id="minute-again">${esc(t("Look again"))}</button></div>`;
}

function minutePaint() {
  const body = document.getElementById("minute-body");
  if (!body) return;
  body.innerHTML = minuteBodyHtml();
  if ($("#minute-connect")) $("#minute-connect").onclick = () => {
    const close = $("#sheet-x");
    if (close) close.click();
    MON.panel = "server";
    monRenderMain();
    const p = document.querySelector(".mon-panel");
    if (p) p.scrollIntoView({ block: "center" });
  };
  if ($("#minute-again")) $("#minute-again").onclick = minuteRun;
}

async function minuteRun() {
  const w = MINUTE.want;
  if (!w || MINUTE.busy || MON.srv.address !== w.address) return;
  MINUTE.busy = true; MINUTE.error = ""; MINUTE.result = null;
  minutePaint();
  try {
    const r = await api("mineMinute", { at: w.at, machines: w.machines });
    MINUTE.result = r;
  } catch (e) { MINUTE.error = t("The server could not be asked: {why}", { why: e.message }); }
  MINUTE.busy = false;
  minutePaint();
}

/** Open the panel for one re-check of a node: { address, at, atEst, machines }. */
function openMinute(want) {
  if ($("#sheet")) return;
  MINUTE.want = want; MINUTE.result = null; MINUTE.error = "";
  const el = document.createElement("div");
  el.id = "sheet";
  el.innerHTML = `<div class="sheet-box wide minute-box" role="dialog" aria-modal="true" aria-label="${esc(t("Those minutes on its server"))}">
      <div class="sheet-top"><span class="tool-name">${esc(t("Those minutes on its server"))}</span><button class="sheet-x" id="sheet-x" aria-label="${esc(t("Close"))}">×</button></div>
      <div id="minute-body"></div>
    </div>`;
  const onKey = (e) => { if (e.key === "Escape") close(); };
  function close() { el.remove(); document.removeEventListener("keydown", onKey); }
  el.onclick = (e) => { if (e.target === el) close(); };
  document.body.appendChild(el);
  $("#sheet-x").onclick = close;
  document.addEventListener("keydown", onKey);
  minutePaint();
  if (MON.srv.address === want.address) minuteRun();
}

/** Called once a node's server is connected: a look that was waiting for the connection runs now. */
function minuteResume(address) {
  const w = MINUTE.want;
  if (!w || w.address !== address || MINUTE.result || $("#sheet")) return;
  openMinute(w);
}

/** The buttons, wired (renderer/checkup.js chkWire). */
function chkWireMinute(main, d) {
  main.querySelectorAll("[data-chk-minute]").forEach((b) => {
    b.onclick = () => {
      const r = d && d.checkup && d.checkup.remeasured, i = Number(b.dataset.chkMinute);
      if (!r || !r.events[i]) return;
      openMinute({ address: d.address, at: r.events[i].at, atEst: !!r.events[i].atEst, machines: chkMinuteMachines(r, i) });
    };
  });
}
