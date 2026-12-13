/**
 * downloads-watch.js: can the files people fetch really be fetched?
 *
 *   node scripts/downloads-watch.js [--report <file.md>] [--asks <tally.json>] [--gap <hours>] [--drill]
 *
 * GNOT's installer and its updates are files kept on GitHub. On 13 December
 * 2026 GitHub listed them all as present, with the right checksums, and its
 * file server did not hand out the big ones: one answered "503 first byte
 * timeout", one stopped after 44 MiB. Nobody could install GNOT or update it,
 * and nothing said so. It was found only because the publisher happened to
 * open his own copy.
 *
 * So this does what a person's computer does, for every file there is:
 *
 *   - the Windows installer, under both of its names
 *   - the Mac app, for Apple chips and for Intel
 *   - the Gonka Host Skill folder
 *   - the update notice itself and the two install commands
 *
 * Each one is fetched WHOLE and its SHA-256 compared with the published one.
 * A list that says "present" proves nothing, and neither does the first
 * kilobyte: on 13 December the first 44 MiB of one file came from a cache
 * while the rest could not be had.
 *
 * It cannot be done without GitHub counting it. A file's bytes can only be
 * reached through its public address, and GitHub adds one to the file's
 * download counter each time that address is asked, also when it is only asked
 * where the file is kept (HEAD) and nothing is fetched from it. Measured on
 * 13 December 2026: one such ask moved each counter by one; several close
 * together were counted as fewer than their number.
 *
 * A check must never look like a person installing GNOT. So:
 *   - the watch asks each file's address once per run and fetches the bytes
 *     from where they are kept;
 *   - it writes down every ask, version by version, in a tally (--asks):
 *     asks.json on this repository's `watch-data` branch, open to anyone;
 *   - scripts/stats-snapshot.js takes the tally off before any download
 *     figure is published;
 *   - on the timer it checks at most once in --gap hours, however often it is
 *     started, so GitHub's own counters move by a few a day and no more;
 *   - a drill (--drill) fetches nothing and asks nothing.
 *
 * Exit code 0: everything comes through. 1: something does not, or the watch
 * could not find out. The report is written either way.
 */
"use strict";
const fs = require("fs");
const http = require("http");
const https = require("https");
const crypto = require("crypto");

const REPO = "gonkanetworkonboardinghub/gonka-host-setup";
const DEFAULTS = {
  manifest: `https://raw.githubusercontent.com/${REPO}/main/manifest.json`,
  scripts: `https://raw.githubusercontent.com/${REPO}/main/`,
  api: `https://api.github.com/repos/${REPO}/releases/latest`,
  skill: `https://github.com/${REPO}/releases/latest/download/Gonka-Host-Skill.zip`
};
const AGENT = "GNOT-downloads-watch";

// GitHub's own cache gives up on its storage after 60 seconds and says so, so
// waiting a little longer than that gets its words instead of our own.
const settings = {
  firstByteMs: 90 * 1000,     // no answer at all
  idleMs: 60 * 1000,          // an answer that stops arriving
  wholeMs: 8 * 60 * 1000,     // one file, start to end
  goes: 3,                    // one hiccup is not an alarm
  waitMs: 20 * 1000,
  hops: 6,
  freshMs: 3 * 60 * 1000      // a storage address is good for five minutes; within three it is used again, not asked for again
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secs = (ms) => `${Math.round(ms / 1000)} seconds`;
const since = (t) => `${Math.max(1, Math.round((Date.now() - t) / 1000))} s`;
const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const mb = (n) => (n / 1e6).toFixed(1);
const short = (sha) => String(sha).slice(0, 12) + "…";

/** What a server wrote in an error page, as one short line of plain words. */
function words(page) {
  const title = /<title>([^<]{1,120})<\/title>/i.exec(page);
  const text = (title ? title[1] : page.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 100);
  return text ? ` ("${text}")` : "";
}

/** One request; resolves when the answer's first line and headers are in. */
function ask(method, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "http:" ? http : https;
    const started = Date.now();
    let settled = false;
    const req = lib.request(u, { method, headers: { "User-Agent": AGENT, ...headers } }, (res) => {
      settled = true; clearTimeout(timer); resolve(res);
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(new Error(`${u.host} gave no answer within ${secs(settings.firstByteMs)}`));
    }, settings.firstByteMs);
    req.on("error", (e) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      reject(new Error(`the connection to ${u.host} failed after ${since(started)} (${e.code || e.message})`));
    });
    req.end();
  });
}

/**
 * Where the bytes of a published file are kept. The public address is only
 * asked (HEAD), never fetched. GitHub counts the ask as one download of the
 * file all the same, which is why the caller asks once and keeps a tally. As
 * soon as the trail leaves the public address's own host, that is the storage.
 */
async function whereKept(url) {
  const front = new URL(url).host;
  let at = url;
  for (let hop = 0; hop < settings.hops; hop++) {
    if (new URL(at).host !== front) return at;
    const res = await ask("HEAD", at);
    res.resume();
    const code = res.statusCode;
    if (code >= 300 && code < 400 && res.headers.location) { at = new URL(res.headers.location, at).toString(); continue; }
    if (code === 200) return at;
    throw new Error(`${front} answered HTTP ${code} when asked where the file is kept`);
  }
  throw new Error(`${front} kept sending the question on, ${settings.hops} times`);
}

/** The whole file from where it is kept: how many bytes, and their SHA-256. */
function fetchWhole(url) {
  const host = new URL(url).host;
  const started = Date.now();
  return ask("GET", url, { "Accept-Encoding": "identity" }).then((res) => new Promise((resolve, reject) => {
    if (res.statusCode !== 200) {
      let page = "", told = false;
      const tell = () => { if (told) return; told = true; clearTimeout(t); res.destroy(); reject(new Error(`the file server (${host}) answered HTTP ${res.statusCode}${words(page)} after ${since(started)}`)); };
      const t = setTimeout(tell, 5000);
      res.setEncoding("utf8");
      res.on("data", (d) => { if (page.length < 2000) page += d; });
      res.on("end", tell); res.on("error", tell); res.on("close", tell);
      return;
    }
    const total = Number(res.headers["content-length"]) || 0;
    const of = total ? ` of ${num(total)}` : "";
    const hash = crypto.createHash("sha256");
    let got = 0, over = false, idle = null;
    const stop = () => { over = true; clearTimeout(idle); clearTimeout(whole); };
    const fail = (why) => { if (over) return; stop(); res.destroy(); reject(new Error(why)); };
    const quiet = () => fail(`the file server (${host}) sent nothing more for ${secs(settings.idleMs)}, after ${num(got)}${of} bytes`);
    const whole = setTimeout(() => fail(`the file was not finished after ${secs(settings.wholeMs)}: ${num(got)}${of} bytes had come`), settings.wholeMs);
    idle = setTimeout(quiet, settings.idleMs);
    res.on("data", (d) => { got += d.length; hash.update(d); clearTimeout(idle); if (!over) idle = setTimeout(quiet, settings.idleMs); });
    res.on("end", () => {
      if (over) return;
      if (!res.complete || (total && got !== total)) return fail(`the file server (${host}) stopped after ${num(got)}${of} bytes`);
      stop();
      resolve({ bytes: got, sha256: hash.digest("hex"), ms: Date.now() - started });
    });
    const cut = () => fail(`the file server (${host}) stopped after ${num(got)}${of} bytes`);
    res.on("aborted", cut); res.on("error", cut); res.on("close", cut);
  }));
}

/** A small text file, fetched as it is. */
async function fetchText(url) {
  const res = await ask("GET", url, { "Accept-Encoding": "identity" });
  return new Promise((resolve, reject) => {
    let text = "", over = false;
    const t = setTimeout(() => { over = true; res.destroy(); reject(new Error(`${new URL(url).host} did not finish the answer within ${secs(settings.idleMs)}`)); }, settings.idleMs);
    res.setEncoding("utf8");
    res.on("data", (d) => { if (text.length < 4e6) text += d; });
    res.on("end", () => {
      if (over) return; over = true; clearTimeout(t);
      if (res.statusCode !== 200) return reject(new Error(`${new URL(url).host} answered HTTP ${res.statusCode}${words(text)}`));
      resolve(text);
    });
    res.on("error", (e) => { if (over) return; over = true; clearTimeout(t); reject(new Error(`the connection to ${new URL(url).host} broke (${e.code || e.message})`)); });
  });
}

/** Tries a thing a few times; one hiccup is not an alarm, the same failure every time is. */
async function severalGoes(what) {
  const tried = [];
  for (let go = 1; go <= settings.goes; go++) {
    try { return { ok: true, goes: go, tried, value: await what() }; }
    catch (e) { tried.push(e.message); if (go < settings.goes) await sleep(settings.waitMs); }
  }
  return { ok: false, goes: settings.goes, tried };
}

/**
 * One published file: found where it is kept, fetched whole, checksum compared.
 * The public address is asked once; a second go fetches from the same storage
 * address while it is still good, so one run moves GitHub's counter by one.
 */
async function checkFile(file) {
  let kept = null, keptAt = 0, asks = 0;
  const r = await severalGoes(async () => {
    if (!kept || Date.now() - keptAt > settings.freshMs) {
      kept = null;
      kept = await whereKept(file.url);
      keptAt = Date.now(); asks++;
    }
    const got = await fetchWhole(kept);
    if (file.sha256 && got.sha256 !== String(file.sha256).toLowerCase()) {
      throw new Error(`the whole file came (${num(got.bytes)} bytes), but its checksum is ${short(got.sha256)} and the published one is ${short(file.sha256)}`);
    }
    return got;
  });
  return { what: file.what, name: file.name, asks, ok: r.ok, goes: r.goes, tried: r.tried, bytes: r.value && r.value.bytes, ms: r.value && r.value.ms, compared: !!file.sha256, listed: file.listed };
}

/** One small text file: it comes, and it is what it should be. */
async function checkText(what, url, wrongWith) {
  const r = await severalGoes(async () => {
    const text = await fetchText(url);
    const wrong = wrongWith(text);
    if (wrong) throw new Error(wrong);
    return text;
  });
  return { what, ok: r.ok, goes: r.goes, tried: r.tried, text: r.value, small: true };
}

const fileName = (url) => decodeURIComponent(new URL(url).pathname.split("/").pop());

/**
 * The whole check. Returns { ok, results, version, text, md }.
 * `where` replaces the real addresses (the test uses a made-up server).
 */
async function run(where = {}, opts = {}) {
  if (opts.drill) {
    // The alarm is tested without touching the files: nothing fetched, nothing asked, nothing counted.
    const out = { ok: false, version: null, asks: {}, drill: true, results: [{ what: "DRILL: a made-up line to test the alarm", ok: false, goes: 1, tried: ["added on purpose, to see that the alarm reaches you"], drill: true }] };
    out.text = asText(out);
    out.md = asMarkdown(out);
    return out;
  }
  const at = { ...DEFAULTS, ...where };
  const results = [];
  let version = null;

  // 1. The update notice: every copy of the app reads it, and so do the install commands.
  let app = null;
  const notice = await checkText("The update notice (manifest.json)", at.manifest, (text) => {
    let m; try { m = JSON.parse(text); } catch (_) { return "it came, but it is not readable as JSON"; }
    const a = m && m.app;
    if (!a || !a.latest || !a.url || !a.installer || !/^[0-9a-f]{64}$/i.test(a.sha256 || "")) return "it came, but the Windows installer's address or checksum is missing from it";
    if (!a.mac || !a.mac.arm64 || !a.mac.x64 || !a.mac.arm64.url || !a.mac.x64.url) return "it came, but the Mac files' addresses are missing from it";
    return "";
  });
  results.push(notice);
  if (notice.ok) { app = JSON.parse(notice.text).app; version = app.latest; }

  // 2. What GitHub's own list says about the files. Only used to compare; a list is not a download.
  let listed = null;
  try {
    const headers = { Accept: "application/vnd.github+json" };
    if (process.env.GITHUB_TOKEN && /^https:\/\/api\.github\.com\//.test(at.api)) headers.Authorization = "Bearer " + process.env.GITHUB_TOKEN;
    const res = await ask("GET", at.api, headers);
    const text = await new Promise((resolve, reject) => { let s = ""; res.setEncoding("utf8"); res.on("data", (d) => { s += d; }); res.on("end", () => resolve(s)); res.on("error", reject); });
    if (res.statusCode === 200) {
      const rel = JSON.parse(text);
      listed = {};
      for (const a of rel.assets || []) listed[a.name] = { state: a.state, sha256: /^sha256:/.test(a.digest || "") ? a.digest.slice(7) : "", size: a.size };
    }
  } catch (_) { /* the list is a help, not the check */ }

  // 3. Every file a person's computer would fetch.
  const files = [];
  if (app) {
    files.push({ what: "Windows installer, as the app's own update fetches it", url: app.installer, sha256: app.sha256 });
    files.push({ what: "Windows installer, as the install command fetches it", url: app.url, sha256: app.sha256 });
    files.push({ what: "Mac app, Apple chips", url: app.mac.arm64.url, sha256: app.mac.arm64.sha256 });
    files.push({ what: "Mac app, Intel", url: app.mac.x64.url, sha256: app.mac.x64.sha256 });
  }
  files.push({ what: "Gonka Host Skill folder", url: at.skill, sha256: "" });
  for (const f of files) {
    f.name = fileName(f.url);
    const l = listed && listed[f.name];
    if (l && l.sha256 && !f.sha256) f.sha256 = l.sha256;     // the Skill folder's checksum is only in GitHub's list
    f.listed = l ? (l.state === "uploaded" && (!f.sha256 || l.sha256 === String(f.sha256).toLowerCase()) ? "right" : "different") : "unknown";
    results.push(await checkFile(f));
  }

  // 4. The two install commands people paste.
  for (const [name, label] of [["install.ps1", "The Windows install command (install.ps1)"], ["install.sh", "The Mac install command (install.sh)"]]) {
    results.push(await checkText(label, new URL(name, at.scripts).toString(), (text) =>
      text.length < 500 || !/manifest\.json/.test(text) ? "it came, but it is not the install command any more" : ""));
  }

  const ok = results.every((r) => r.ok);
  const asks = {};
  for (const r of results) if (r.name && r.asks) asks[r.name] = (asks[r.name] || 0) + r.asks;
  const out = { ok, results, version, asks, drill: false };
  out.text = asText(out);
  out.md = asMarkdown(out);
  return out;
}

/** What one line says, in plain words. */
function said(r) {
  if (r.ok) {
    const again = r.goes > 1 ? ` It took ${r.goes} goes; the first said: ${r.tried[0]}.` : "";
    if (r.small) return "comes, and reads right." + again;
    return `${mb(r.bytes)} MB in ${Math.max(1, Math.round(r.ms / 1000))} s, ${r.compared ? "checksum right" : "whole (no published checksum to compare with)"}.` + again;
  }
  if (r.drill) return r.tried[0] + ".";
  const last = r.tried[r.tried.length - 1];
  const same = r.tried.every((t) => t.replace(/\d[\d,.]*/g, "#") === last.replace(/\d[\d,.]*/g, "#"));
  let s = `${last.charAt(0).toUpperCase()}${last.slice(1)}. Tried ${r.goes} times${same ? ", the same each time" : `; before that: ${r.tried.slice(0, -1).join("; ")}`}.`;
  if (r.listed === "right") s += " GitHub's own list still shows the file as present with the right checksum.";
  if (r.listed === "different") s += " GitHub's own list shows a different file under this name.";
  return s;
}

const stamp = () => new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";

function asText(o) {
  const lines = [`Published GNOT files, checked ${stamp()}${o.version ? `, version ${o.version}` : ""}`, ""];
  for (const r of o.results) lines.push(`  ${r.ok ? "OK  " : "FAIL"}  ${r.what}: ${said(r)}`);
  const bad = o.results.filter((r) => !r.ok && !r.drill).length;
  const asked = Object.values(o.asks || {}).reduce((a, b) => a + b, 0);
  if (asked) lines.push("", `GitHub's download counters moved by ${asked} through this check (${Object.keys(o.asks).length} files); the tally has them.`);
  lines.push("", o.ok ? `All ${o.results.length} come through.` : bad ? `${bad} of ${o.results.length} do not come through.` : "This was a drill of the alarm. Nothing was fetched and nothing was asked: the files were not checked.");
  return lines.join("\n");
}

function asMarkdown(o) {
  const bad = o.results.filter((r) => !r.ok && !r.drill);
  const head = o.ok
    ? `**Every published GNOT file comes through whole.** Checked ${stamp()}${o.version ? `, version ${o.version}` : ""}.`
    : bad.length
      ? `**${bad.length === 1 ? "A published GNOT file does" : bad.length + " published GNOT files do"} not come through.** Checked ${stamp()}${o.version ? `, version ${o.version}` : ""}.`
      : `**This is a drill of the alarm.** Nothing was fetched and nothing was asked: the files were not checked. ${stamp()}.`;
  const rows = o.results.map((r) => `| ${r.ok ? "OK" : "**FAIL**"} | ${r.what} | ${said(r).replace(/\|/g, "/")} |`);
  const md = [head, "", "| | File | What happened |", "|---|---|---|", ...rows];
  if (bad.length) {
    const names = bad.filter((r) => r.name).map((r) => r.name);
    md.push("",
      "**What it means:** through that file nobody can install GNOT or update it until it is handed out again.",
      "",
      names.length
        ? `**What to do:** upload the same file again to the same release. On 13 December 2026 that cured exactly this, with the same bytes and the same checksum, so nothing changes for anyone. The file${names.length > 1 ? "s" : ""}: ${names.map((n) => "`" + n + "`").join(", ")}.`
        : "**What to do:** open the repository of the published files and see whether `manifest.json`, `install.ps1` and `install.sh` are still there and readable.",
      "",
      "Then start this watch by hand (Actions, Downloads watch, Run workflow) to see that everything comes through again.");
  }
  return md.join("\n") + "\n";
}

/**
 * Adds one run's asks to the tally file: per version, how often each file's
 * public address was asked. What was put there by hand is kept as it is.
 */
function tally(file, o) {
  let t = {};
  try { t = JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { /* the first run starts it */ }
  if (!t.about) t.about = "How often the downloads watch asked GitHub where each published GNOT file is kept. GitHub adds one to a file's download counter for each ask, so these are downloads that were not people.";
  if (!t.since) t.since = new Date().toISOString().slice(0, 10);
  if (!t.versions) t.versions = {};
  const v = o.version || "unknown";
  const e = t.versions[v] || (t.versions[v] = { runs: 0, asks: {} });
  if (!e.asks) e.asks = {};
  e.runs = (e.runs || 0) + 1;
  for (const [name, n] of Object.entries(o.asks || {})) e.asks[name] = (e.asks[name] || 0) + n;
  t.last = { at: new Date().toISOString(), version: v, allCameThrough: o.results.every((r) => r.ok) };
  fs.writeFileSync(file, JSON.stringify(t, null, 2) + "\n");
  return t;
}

/**
 * On the timer the watch may be started every hour; it really checks at most
 * once in `hours`, because each check moves GitHub's counters. Returns how
 * many minutes are left until the next check is due, 0 when it is due now. A
 * check that found something wrong is always followed by another at the next
 * start, so the trouble and its end are both seen without waiting.
 */
function minutesUntilDue(file, hours, now = Date.now()) {
  let last = null;
  try { last = JSON.parse(fs.readFileSync(file, "utf8")).last; } catch (_) { return 0; }
  if (!last || !last.at || last.allCameThrough !== true) return 0;
  const left = Date.parse(last.at) + hours * 3600 * 1000 - now;
  return left > 0 && left <= hours * 3600 * 1000 ? Math.ceil(left / 60000) : 0;
}

module.exports = { run, tally, minutesUntilDue, settings, whereKept, fetchWhole, words, DEFAULTS };

if (require.main === module) {
  const args = process.argv.slice(2);
  const reportAt = args.includes("--report") ? args[args.indexOf("--report") + 1] : "";
  const tallyAt = args.includes("--asks") ? args[args.indexOf("--asks") + 1] : "";
  const write = (md) => {
    if (reportAt) fs.writeFileSync(reportAt, md);
    if (process.env.GITHUB_STEP_SUMMARY) { try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md); } catch (_) { /* only a convenience */ } }
  };
  const drill = args.includes("--drill");
  const gap = args.includes("--gap") ? Number(args[args.indexOf("--gap") + 1]) : 0;
  const wait = !drill && gap > 0 && tallyAt ? minutesUntilDue(tallyAt, gap) : 0;
  if (wait) {
    const say = `Not checked this time: the last check, less than ${gap} hours ago, found everything coming through, and each check moves GitHub's download counters. The next one is due in ${wait} minutes.`;
    console.log(say);
    write(say + "\n");
    process.exit(0);
  }
  run({}, { drill }).then((o) => {
    console.log(o.text);
    write(o.md);
    if (tallyAt && !o.drill) tally(tallyAt, o);
    process.exit(o.ok ? 0 : 1);
  }).catch((e) => {
    console.error("The watch itself broke:", e && e.stack || e);
    write(`**The downloads watch itself broke, so nothing was checked.** ${stamp()}\n\n\`${String(e && e.message || e).replace(/`/g, "'")}\`\n`);
    process.exit(1);
  });
}
