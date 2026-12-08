/**
 * machinelog.js — what a node's own server shows about the minutes in which the network measured its machines again.
 *
 * The network's record says WHICH machine came out low and WHEN, to the minute. It cannot say WHY: that is on the
 * host's server. With a connection to it (the node page's "Your server", or the folder's `gnot server use`), this
 * reads the few things that explain most low results, for a window around that minute:
 *
 *   - when the server itself started (a reboot shortly before, or after);
 *   - every container: when it last started, how often it restarted, whether it was stopped for lack of memory;
 *   - the kernel's messages in the window: a GPU error (NVIDIA "Xid", a card that fell off the bus), a process
 *     stopped for lack of memory, a disk error;
 *   - the ML node containers' own log lines in the window that name trouble;
 *   - what the node says about each of its machines now, and which server each one runs on, so a machine that runs
 *     elsewhere is said to be elsewhere instead of looked for here.
 *
 * It only reads. Nothing is changed, stopped or restarted, and the node's settings file (config.env) is never opened.
 * From the API container's log only the lines of that window that name one of the machines asked about are taken,
 * cut short, and anything in them that looks like a secret is masked: that log can carry settings.
 *
 *   script({ at, machines, before, after })   the commands to run on the server (one string)
 *   read(text, { at, machines, before, after })   what came back, as findings
 *   look(driver, …)   both, over a connection (driver.exec)
 *
 * A finding is { kind, level (2 = this explains it, 1 = worth a look, 0 = for the record), who, when, n, lines }:
 * the screen and the folder write the sentence. Nothing here claims a cause the record does not show.
 */
const BEFORE = 6 * 60, AFTER = 8 * 60;                 // the window, around the minute the proving began
const NEAR = 45 * 60;                                  // a start this long before still matters: models take time to load
const plainId = (id) => /^[A-Za-z0-9._:-]{1,128}$/.test(String(id));
const MARK = "##GNOT ";
const TROUBLE = "error|fail|fatal|exception|traceback|timeout|timed out|refused|unreachable|killed|oom|out of memory|cuda|restart|panic|not ready|unhealthy|disconnect";
const KERNEL = "xid|nvrm|fallen off the bus|out of memory|oom-kill|oom_reaper|killed process|i/o error|ext4-fs error|hardware error|thermal|throttl";
const iso = (sec) => new Date(sec * 1000).toISOString().replace(/\.\d+Z$/, "Z");

/** The commands, as one line for a shell on the server. Only reads. */
function script({ at, machines = [], before = BEFORE, after = AFTER }) {
  const t = Math.floor(new Date(at).getTime() / 1000);
  if (!Number.isFinite(t) || t <= 0) throw new Error("No time to look at.");
  const from = t - before, to = t + after, ids = machines.filter(plainId).slice(0, 40);
  const idsRe = ids.map((x) => x.replace(/[.]/g, "[.]")).join("|");
  const window = `--since ${iso(from)} --until ${iso(to)}`;
  return [
    `echo "${MARK}now"; date -u +%s`,
    `echo "${MARK}boot"; (uptime -s 2>/dev/null | head -1); date +%z`,
    `echo "${MARK}containers"; for c in $(docker ps -a --format '{{.Names}}' 2>/dev/null | head -80); do docker inspect -f '{{.Name}}|{{.Config.Image}}|{{.State.Status}}|{{.State.StartedAt}}|{{.State.FinishedAt}}|{{.RestartCount}}|{{.State.OOMKilled}}|{{.Created}}' "$c" 2>/dev/null; done`,
    `echo "${MARK}kernel"; (journalctl -k -o short-iso --utc --no-pager --since @${from} --until @${to} 2>/dev/null || true) | grep -iE '${KERNEL}' | tail -n 30 | cut -c1-300`,
    `echo "${MARK}kernel-near"; (journalctl -k -o short-iso --utc --no-pager --since @${t - NEAR} --until @${from} 2>/dev/null || true) | grep -iE '${KERNEL}' | tail -n 10 | cut -c1-300`,
    `echo "${MARK}journal"; (journalctl -k --no-pager -n 1 >/dev/null 2>&1 && echo yes || echo no)`,
    `echo "${MARK}nodes"; curl -s -m 8 http://127.0.0.1:9200/admin/v1/nodes 2>/dev/null | head -c 400000; echo`,
    `for c in $(docker ps -a --format '{{.Names}}' 2>/dev/null | grep -i mlnode | head -12); do echo "${MARK}ml $c"; docker logs ${window} "$c" 2>&1 | grep -iE '${TROUBLE}' | tail -n 25 | cut -c1-300; echo "${MARK}mlcount $c"; docker logs ${window} "$c" 2>&1 | wc -l; done`,
    ids.length ? `echo "${MARK}api"; docker logs ${window} api 2>&1 | grep -E '${idsRe}' | grep -iE '${TROUBLE}|state|status|poc' | tail -n 40 | cut -c1-300` : "",
    `echo "${MARK}end"`
  ].filter(Boolean).join("; ");
}

/** The words recovery phrases are made of (the wallet's own list); empty if it cannot be loaded. */
let recoveryWords = null;
function wordSet() {
  if (recoveryWords) return recoveryWords;
  try { recoveryWords = new Set(require("@scure/bip39/wordlists/english").wordlist); } catch (_) { recoveryWords = new Set(); }
  return recoveryWords;
}
/** Twelve or more recovery-list words in a row, masked: a log line must never carry a recovery phrase to a screen. */
function maskWords(line) {
  const set = wordSet();
  if (!set.size) return line.replace(/\b(?:[a-z]{3,8} ){11,23}[a-z]{3,8}\b/g, "•••");
  const parts = line.split(/(\s+)/);                      // words and the gaps between them, in order
  let run = [];
  const close = () => { if (run.length >= 12) { for (let k = run[0]; k <= run[run.length - 1]; k++) parts[k] = k === run[0] ? "•••" : ""; } run = []; };
  for (let i = 0; i < parts.length; i += 2) {
    if (set.has(parts[i].toLowerCase().replace(/^["'([]+|["',.)\]]+$/g, ""))) run.push(i); else close();
  }
  close();
  return parts.join("");
}
/** Anything that looks like a secret in a log line, masked. */
const mask = (line) => maskWords(String(line)
  .replace(/((?:pass(?:word|phrase)?|secret|token|mnemonic|seed|private[_-]?key|api[_-]?key|keyring\w*|authorization)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi, "$1•••")
  // a long run of key-like characters (not a file's path)
  .replace(/[A-Za-z0-9+/_-]{48,}={0,2}/g, (run) => (/^[0-9a-fA-F]+$/.test(run) || (/[A-Z]/.test(run) && /[a-z]/.test(run) && /\d/.test(run) && run.split("/").length < 4) ? "•••" : run)));

function sections(text) {
  const out = {}, order = [];
  let name = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (line.startsWith(MARK)) { name = line.slice(MARK.length).trim(); out[name] = []; order.push(name); continue; }
    if (name !== null && line.trim()) out[name].push(line);
  }
  return { out, order };
}
const timeOf = (s) => { const t = new Date(s).getTime(); return Number.isFinite(t) && t > 86400000 ? Math.floor(t / 1000) : null; };

/**
 * What the server's answer shows.
 *   { at, from, to, reached, clock: seconds the server's clock is off (null unknown), boot, journal: whether the
 *     kernel's messages could be read, containers: [{ name, image, status, started, finished, restarts, oom, created }],
 *     machines: [{ id, here: true|false|null, host, status }]   the machines asked about, as the node lists them now
 *     findings: [{ kind, level, who, when, n, lines }] the most telling first
 *     quiet: true when nothing in the window stands out on this server }
 */
function read(text, { at, machines = [], before = BEFORE, after = AFTER, now = Date.now() }) {
  const t = Math.floor(new Date(at).getTime() / 1000), from = t - before, to = t + after;
  const { out } = sections(text);
  const reached = "end" in out || "now" in out;
  const serverNow = out.now && out.now[0] ? Number(out.now[0]) : null;
  const clock = serverNow ? Math.round(serverNow - now / 1000) : null;
  const findings = [];
  const add = (kind, level, more = {}) => findings.push({ kind, level, ...more });

  // the server's own start
  let boot = null;
  if (out.boot && out.boot[0]) {
    const zone = (out.boot[1] || "+0000").trim();
    const z = /^[+-]\d{4}$/.test(zone) ? zone.slice(0, 3) + ":" + zone.slice(3) : "+00:00";
    boot = timeOf(out.boot[0].trim().replace(" ", "T") + z);
  }
  if (boot !== null && boot >= t - NEAR && boot <= to) add("rebooted", 2, { when: boot, before: boot <= t });
  else if (boot !== null && boot > to) add("rebooted-after", 1, { when: boot });

  // containers: started in or shortly before the window, or since
  const containers = (out.containers || []).map((l) => {
    const p = l.split("|");
    return { name: String(p[0] || "").replace(/^\//, ""), image: p[1] || "", status: p[2] || "", started: timeOf(p[3]), finished: timeOf(p[4]), restarts: Number(p[5]) || 0, oom: p[6] === "true", created: timeOf(p[7]) };
  }).filter((c) => c.name);
  if (reached && !containers.length) add("no-docker", 0);
  const ours = (c) => /mlnode|^api$|^node$|inference|vllm|proxy|bridge|tmkms/i.test(c.name);
  for (const c of containers.filter(ours)) {
    const rebootToo = boot !== null && c.started !== null && Math.abs(c.started - boot) < 600;   // it started because the server did: said once
    if (c.oom) add("container-oom", 2, { who: c.name, when: c.finished });
    if (c.started !== null && c.started >= t - NEAR && c.started <= to && !rebootToo) add("restarted", 2, { who: c.name, when: c.started, before: c.started <= t, n: c.restarts });
    else if (c.started !== null && c.started > to && !rebootToo) add("restarted-after", /mlnode/i.test(c.name) ? 1 : 0, { who: c.name, when: c.started, gone: c.created !== null && c.created > to });
    else if (c.status && c.status !== "running") add("stopped", 2, { who: c.name, when: c.finished, status: c.status });
    else if (c.restarts >= 3) add("restarts-often", 1, { who: c.name, n: c.restarts });
  }

  // the kernel's messages
  const kLine = (l) => ({ when: timeOf(l.split(" ")[0]), text: mask(l.replace(/^\S+\s+\S+\s+/, "")).slice(0, 220) });
  const kernel = (out.kernel || []).map(kLine), near = (out["kernel-near"] || []).map(kLine);
  const pick = (list, re) => list.filter((k) => re.test(k.text));
  const GPU = /xid|nvrm|fallen off the bus/i, MEM = /out of memory|oom-kill|oom_reaper|killed process/i, DISK = /i\/o error|ext4-fs error/i, HEAT = /thermal|throttl/i;
  for (const [kind, re, level] of [["gpu-error", GPU, 2], ["memory", MEM, 2], ["disk", DISK, 2], ["heat", HEAT, 1]]) {
    const inWindow = pick(kernel, re), before2 = pick(near, re);
    if (inWindow.length) add(kind, level, { when: inWindow[0].when, n: inWindow.length, lines: inWindow.slice(0, 4).map((k) => k.text) });
    else if (before2.length) add(kind, Math.min(level, 1), { when: before2[before2.length - 1].when, n: before2.length, lines: before2.slice(-3).map((k) => k.text), earlier: true });
  }

  // the ML node containers' own lines
  const mlNames = Object.keys(out).filter((k) => k.startsWith("ml ")).map((k) => k.slice(3));
  for (const name of mlNames) {
    const lines = (out["ml " + name] || []).map(mask), total = Number((out["mlcount " + name] || ["0"])[0]) || 0;
    const c = containers.find((x) => x.name === name);
    if (lines.length) add("ml-trouble", 1, { who: name, n: lines.length, lines: lines.slice(-6).map((l) => l.slice(0, 220)) });
    else if (!total && c && c.created !== null && c.created > to) add("log-gone", 0, { who: name, when: c.created });
    else if (!total) add("log-empty", 0, { who: name });
  }

  // what the node says about each machine asked about, and where it runs
  let list = null;
  try { const j = JSON.parse((out.nodes || []).join("\n")); if (Array.isArray(j)) list = j; } catch (_) { /* the admin API did not answer */ }
  const localHost = (h) => !h || /^(localhost|127\.|0\.0\.0\.0|::1|host\.docker\.internal)/i.test(h) || /^[a-z][a-z0-9_-]*$/i.test(h);   // a bare name is a container on this server
  const asked = machines.map((id) => {
    const x = list ? list.find((n) => String((n.node || {}).id) === String(id)) : null;
    if (!x) return { id, here: null, host: "", status: "" };
    const host = String((x.node || {}).host || (x.node || {}).inference_host || (x.node || {}).poc_host || "");
    return { id, here: localHost(host), host, status: String((x.state || {}).current_status || "") };
  });
  const api = (out.api || []).map(mask).map((l) => l.slice(0, 220));
  if (api.length) add("node-said", 1, { n: api.length, lines: api.slice(-8) });

  const elsewhere = asked.filter((m) => m.here === false);
  if (elsewhere.length) add("elsewhere", 0, { machines: elsewhere.map((m) => ({ id: m.id, host: m.host })) });
  findings.sort((a, b) => b.level - a.level);
  return {
    at: t, from, to, reached, clock, boot, journal: out.journal ? out.journal[0] === "yes" : null,
    containers: containers.filter(ours), machines: asked, findings,
    quiet: reached && !findings.some((f) => f.level >= 1)
  };
}

/**
 * What was found, as sentences: for the app's screen (which translates them) and the folder's text alike.
 *   fmt.when(seconds since 1970) → a time in the reader's own zone;  fmt.span(seconds) → "4 min"
 * Returns { rows: [{ level, what: [sentence, values], todo: [sentence, values] | null, lines: [text] }],
 *           notes: [[sentence, values]], quiet: [sentence, values] | null }
 * A sentence is written with {names} for its values, the way the app's own sentences are. Nothing here names a cause
 * the server's record does not show: where it is a guess, the step says "try".
 */
function describe(r, fmt) {
  const rows = [], notes = [];
  const row = (f, what, todo, lines) => rows.push({ level: f.level, what, todo: todo || null, lines: lines || f.lines || [] });
  const ago = (when) => fmt.span(Math.abs(r.at - when));
  for (const f of r.findings) {
    const v = { who: f.who || "", time: f.when ? fmt.when(f.when) : "", span: f.when ? ago(f.when) : "", n: f.n || 0 };
    switch (f.kind) {
      case "rebooted":
        row(f, [f.before ? "The server itself started {span} before the measurement, at {time}." : "The server itself restarted during the measurement, at {time}.", v],
          ["After a start the machines load their models before they can prove, so a measurement in those minutes comes out low or empty. If the restart was planned, keep the next one short and do one server at a time. If it was not, the provider's console says why the server restarted.", v]);
        break;
      case "rebooted-after":
        row(f, ["The server has restarted since, at {time}. What it kept in memory about those minutes is gone.", v],
          ["The provider's console says whether it was restarted from there, and why.", v]);
        break;
      case "container-oom":
        row(f, ["{who} was stopped by the server for lack of memory.", v],
          ["The server ran out of memory (RAM, not the GPU's). See what else runs on it, or give it more; `free -g` shows how much is left now.", v]);
        break;
      case "restarted":
        row(f, [f.before ? "{who} started {span} before the measurement, at {time}." : "{who} restarted during the measurement, at {time}.", v],
          ["A part that has just started is still loading, so it proves little or nothing. Its last lines before that start say what stopped it: an update, a crash, or a restart by hand. Try: docker logs --until {time} --tail 60 {who}", { ...v, time: f.when ? new Date(f.when * 1000).toISOString().replace(/\.\d+Z$/, "Z") : "" }]);
        break;
      case "restarted-after":
        row(f, [f.gone ? "{who} has been made anew since, at {time}: its log from those minutes is gone." : "{who} has been started again since, at {time}.", v],
          f.gone ? ["Nothing more can be read about those minutes from this part. If a machine comes out low again, look the same day.", v] : null);
        break;
      case "stopped":
        row(f, ["{who} is not running now ({status}).", { ...v, status: f.status || "" }],
          ["Its last lines say why it stopped. Try: docker logs --tail 80 {who}", v]);
        break;
      case "restarts-often":
        row(f, ["{who} has restarted {n} times since it was made.", v],
          ["Something keeps stopping it. Its last lines before a restart say what. Try: docker logs --tail 200 {who}", v]);
        break;
      case "gpu-error":
        row(f, [f.earlier ? "The server's kernel reported a GPU error {span} before the measurement, at {time}." : "The server's kernel reported a GPU error in those minutes, at {time}.", v],
          ["The line names an Xid number: NVIDIA's list of Xid errors says whether it points at the card, its power or cable, heat, or the driver. A card that \"fell off the bus\" comes back only after the server restarts; if it happens again, try that card in another slot or on another cable.", v]);
        break;
      case "memory":
        row(f, [f.earlier ? "The server stopped a program for lack of memory {span} before the measurement, at {time}." : "The server stopped a program for lack of memory in those minutes, at {time}.", v],
          ["The line names the program. If it is the ML node, the server has too little memory (RAM) for what runs on it: see what else runs there, or give it more.", v]);
        break;
      case "disk":
        row(f, [f.earlier ? "The server's kernel reported a disk error {span} before the measurement, at {time}." : "The server's kernel reported a disk error in those minutes, at {time}.", v],
          ["A disk that gives errors stalls whatever reads from it. Try: check the disk's health (smartctl -a on that disk), and tell the provider if it is a rented server.", v]);
        break;
      case "heat":
        row(f, [f.earlier ? "The server's kernel reported heat or throttling {span} before the measurement, at {time}." : "The server's kernel reported heat or throttling in those minutes, at {time}.", v],
          ["A card or processor that is too hot is slowed down, and proves less. Try: nvidia-smi shows each card's temperature now; look at the cooling of that machine.", v]);
        break;
      case "ml-trouble":
        row(f, [f.n === 1 ? "{who} wrote one line that names trouble in those minutes." : "{who} wrote {n} lines that name trouble in those minutes.", v],
          ["Read them below: they are the machine's own words about those minutes. \"CUDA out of memory\" means the GPU's memory was full; a timeout means it was busy or slow to switch from serving to proving.", v]);
        break;
      case "node-said":
        row(f, [f.n === 1 ? "The node wrote one line about these machines in those minutes." : "The node wrote {n} lines about these machines in those minutes.", v],
          ["Read them below: \"refused\" or \"unreachable\" means the node could not reach the machine at that moment, so look at the machine's server and the network between them.", v]);
        break;
      case "elsewhere":
        row(f, [f.machines.length === 1 ? "{list} runs on another server ({host}), not on this one." : "{list} run on other servers, not on this one.", { list: f.machines.map((m) => m.id).join(", "), host: f.machines[0].host }],
          ["This server only shows the node's side. Connect to that machine's own server and look at the same minutes there.", v], []);
        break;
      case "log-gone":
      case "log-empty":
        row(f, ["{who} has no log lines from those minutes.", v], null);
        break;
      case "no-docker":
        row(f, ["No container could be read on the server, so their starts and logs were not looked at: Docker is not there, or this login may not use it.", v],
          ["If the node runs on this server, connect as a user that may run docker (root, or a member of the docker group).", v]);
        break;
      default:
        row(f, [String(f.kind), v], null);
    }
  }
  if (r.clock !== null && Math.abs(r.clock) > 120) notes.push(["The server's clock and this computer's differ by about {span}, so the times here may be off by that much.", { span: fmt.span(Math.abs(r.clock)) }]);
  if (r.journal === false) notes.push(["The kernel's messages could not be read with this login. GPU errors and programs stopped for lack of memory show there: try as root.", {}]);
  const quiet = r.quiet ? ["Nothing in what this server keeps stands out for those minutes: no restart, no GPU, memory or disk error, no line that names trouble.", {}] : null;
  return { rows, notes, quiet };
}

/** Ask a connected server, and read what it says. */
async function look(driver, { at, machines = [], before = BEFORE, after = AFTER } = {}) {
  const r = await driver.exec(script({ at, machines, before, after }), { timeoutMs: 90000 });
  return read((r.stdout || "") + "\n" + (r.stderr || ""), { at, machines, before, after });
}

module.exports = { script, read, look, describe, mask, BEFORE, AFTER, NEAR, _internal: { plainId, sections } };
