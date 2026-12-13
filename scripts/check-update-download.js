/**
 * check-update-download.js — run with `node scripts/check-update-download.js`.
 *
 * The download of an update (src/updater.js), tried against what a real
 * connection does to a file of this size: it is cut in the middle, it goes
 * silent, the server sends the whole file again instead of the rest, or the
 * file is not the published one. A made-up server on this computer plays the
 * download server. No Electron, and nothing leaves this computer.
 *
 * Every update is required, so a download that gives up at the first cut
 * leaves a person in front of a screen they cannot pass. What is tried here:
 *
 *   1. a cut is carried on from the byte that was reached, never started over
 *      without need, and the finished file is the published one;
 *   2. a connection that keeps being cut ends with a sentence that says what
 *      happened, how far it got and what to do, and leaves no file behind;
 *   3. what is not the connection (a missing file, a wrong checksum) is not
 *      tried again and again;
 *   4. the earlier updates' installers in the temporary folder are cleared,
 *      and nothing else there is touched.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const U = require(path.join(ROOT, "src", "updater.js"));
const { settings, wasCut, clearEarlierInstallers } = U._internal;

let failed = 0, passed = 0;
const ok = (cond, what, more) => { if (cond) { passed++; console.log("  ok   " + what); } else { failed++; console.log("  FAIL " + what + (more === undefined ? "" : "  got " + JSON.stringify(more))); } };

const FILE = crypto.randomBytes(3 * 1024 * 1024 + 12345);
const SHA = crypto.createHash("sha256").update(FILE).digest("hex");
const MB = 1024 * 1024;
// The made-up server cuts this long after its bytes are on their way, so that a slow machine has read them by then.
const CUT_AFTER_MS = 150;

/* The made-up download server. `seen[path]` is every request it got there: the part that was asked for, or null. */
const seen = {};
const partOf = (req) => { const m = /^bytes=(\d+)-$/.exec(req.headers.range || ""); return m ? Number(m[1]) : null; };
/** Answers with the file from `from` on, and cuts the connection after `stopAfter` bytes (never, when that is left out). */
function send(res, from, stopAfter, { asPart = from > 0, sayFrom = from, silent = false } = {}) {
  const rest = FILE.subarray(from);
  const head = { "Content-Length": rest.length };
  if (asPart) head["Content-Range"] = `bytes ${sayFrom}-${FILE.length - 1}/${FILE.length}`;
  res.writeHead(asPart ? 206 : 200, head);
  if (stopAfter === undefined) return res.end(rest);
  res.write(rest.subarray(0, stopAfter), () => { if (!silent) setTimeout(() => res.socket && res.socket.destroy(), CUT_AFTER_MS); });
}
const routes = {
  "/whole": (req, res) => send(res, 0),
  // Cut twice, each time after some more of the file; a server that sends parts, as GitHub's does.
  "/cut-twice": (req, res, n) => { const from = partOf(req) || 0; send(res, from, n <= 2 ? 700 * 1024 : undefined); },
  // A server that knows no parts: the whole file every time, cut the first time.
  "/no-parts": (req, res, n) => send(res, 0, n === 1 ? MB : undefined, { asPart: false }),
  // Never a single byte.
  "/always-cut": (req) => req.socket.destroy(),
  // The server's own error, every time (what a file server says when its storage does not answer).
  "/always-503": (req, res) => { res.writeHead(503, { "Retry-After": "0" }); res.end("503 first byte timeout"); },
  // One good megabyte, then cut at that same place every time.
  "/cut-same-place": (req, res, n) => { const from = partOf(req) || 0; send(res, from, n === 1 ? MB : 0); },
  // Half a megabyte, then silence on an open connection; the next request gets the rest.
  "/silent": (req, res, n) => { const from = partOf(req) || 0; send(res, from, n === 1 ? MB / 2 : undefined, { silent: true }); },
  // No length said, and the connection closed after the last byte without the proper ending.
  "/whole-but-unfinished": (req, res, n) => {
    const from = partOf(req);
    if (from !== null && from >= FILE.length) { res.writeHead(416, { "Content-Range": `bytes */${FILE.length}` }); return res.end(); }
    res.writeHead(200);
    res.write(FILE, () => setTimeout(() => res.socket && res.socket.end(), CUT_AFTER_MS));
  },
  "/missing": (req, res) => { res.writeHead(404); res.end("no such file"); },
  "/busy-then-fine": (req, res, n) => { if (n === 1) { res.writeHead(503); return res.end(); } send(res, 0); },
  // A broken server: asked for the rest, it sends the file from its first byte and calls that a part.
  "/wrong-part": (req, res, n) => {
    const from = partOf(req);
    if (n === 1) return send(res, 0, MB);
    if (from !== null) return send(res, 0, undefined, { asPart: true, sayFrom: 0 });
    send(res, 0);
  }
};
const server = http.createServer((req, res) => {
  const list = (seen[req.url] = seen[req.url] || []);
  list.push(partOf(req));
  const route = routes[req.url];
  if (!route) { res.writeHead(404); return res.end(); }
  route(req, res, list.length);
});

(async () => {
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const base = "http://127.0.0.1:" + server.address().port;
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-update-check-"));
  const dest = path.join(DIR, "update.exe");
  const whole = () => fs.existsSync(dest) && Buffer.compare(fs.readFileSync(dest), FILE) === 0;
  const fetchIt = async (paths, sha = SHA) => {
    for (const p of paths) delete seen[p];
    const ticks = [];
    try { const r = await U.downloadVerified(paths.map((p) => base + p), sha, dest, (got, total) => ticks.push([got, total])); return { ok: true, bytes: r.bytes, ticks }; }
    catch (e) { return { ok: false, err: e.message, ticks }; }
  };
  const real = { ...settings };
  Object.assign(settings, { idleMs: 1500, waitMs: 5 });   // the same rules, without the waiting
  ok(real.idleMs === 60 * 1000 && real.emptyGoes === 3 && real.goes >= 20, "as shipped: a minute of silence counts as a cut, three empty goes end it", real);

  /* ---- 1. a cut is carried on ------------------------------------------ */
  console.log("\nA cut connection is carried on from where it stopped");
  let r = await fetchIt(["/whole"]);
  ok(r.ok && whole() && r.bytes === FILE.length && seen["/whole"].length === 1, "an undisturbed download: one request, the published file", r.err || seen["/whole"]);

  r = await fetchIt(["/cut-twice"]);
  let s = seen["/cut-twice"];
  ok(r.ok && whole(), "cut twice in the middle: the finished file is the published one", r.err);
  ok(s.length === 3 && s[0] === null && s[1] > 0 && s[2] > s[1], "each new request asked only for what was missing", s);
  ok(r.ticks.length > 0 && r.ticks.every((t, i) => i === 0 || t[0] >= r.ticks[i - 1][0]) && r.ticks[r.ticks.length - 1][0] === FILE.length && r.ticks.every((t) => t[1] === FILE.length),
    "the progress shown never jumps back, and ends at the whole file", r.ticks.slice(-2));

  r = await fetchIt(["/no-parts"]);
  s = seen["/no-parts"];
  ok(r.ok && whole() && s.length === 2 && s[1] === MB, "a server that sends the whole file again: started over, and still the published file", r.err || s);

  r = await fetchIt(["/silent"]);
  s = seen["/silent"];
  ok(r.ok && whole() && s.length === 2 && s[1] > 0, "a connection that goes silent counts as cut, and is carried on", r.err || s);

  r = await fetchIt(["/whole-but-unfinished"]);
  s = seen["/whole-but-unfinished"];
  ok(r.ok && whole() && s.length === 2 && s[1] === FILE.length, "cut after the last byte: nothing is fetched twice, the checksum decides", r.err || s);

  r = await fetchIt(["/busy-then-fine"]);
  ok(r.ok && whole() && seen["/busy-then-fine"].length === 2, "a server that is busy for a moment is asked again", r.err);

  r = await fetchIt(["/wrong-part"]);
  s = seen["/wrong-part"];
  ok(r.ok && whole() && s.length === 3 && s[1] > 0 && s[2] === null, "a server that sends the wrong part: the file is started over, never patched together", r.err || s);

  /* ---- 2. a connection that keeps being cut ---------------------------- */
  console.log("\nA connection that keeps being cut ends with a plain sentence");
  r = await fetchIt(["/always-cut"]);
  ok(!r.ok && /sent nothing, every time it was asked/.test(r.err) && /Press Update now again in a few minutes/.test(r.err) && !/aborted|ECONNRESET|socket hang up/.test(r.err),
    "nothing ever arrives: it says so, and what to do, in plain words", r.err);
  ok(seen["/always-cut"].length === 3 && !fs.existsSync(dest), "after three goes that brought nothing, and no file is left", seen["/always-cut"]);

  r = await fetchIt(["/cut-same-place"]);
  s = seen["/cut-same-place"];
  ok(!r.ok && /stopped after 1 of 3 MB/.test(r.err) && /Press Update now again in a few minutes/.test(r.err), "stuck at the same place: it says how far it got", r.err);
  ok(s.length === 4 && s[0] === null && s.slice(1).every((from) => from === s[1]) && s[1] > 0 && !fs.existsSync(dest), "one good go and three empty ones, each asking for the rest only", s);

  r = await fetchIt(["/always-503"]);
  ok(!r.ok && /answered HTTP 503 every time/.test(r.err) && /the server's trouble, not this computer's/.test(r.err) && seen["/always-503"].length === 3,
    "the server answers with its own error every time: it says that it is the server, after three goes", r.err || seen["/always-503"]);
  {
    // A port on this computer where nothing listens: the one case that points at the computer's own connection.
    const idle = http.createServer(); await new Promise((res) => idle.listen(0, "127.0.0.1", res));
    const closedPort = idle.address().port; await new Promise((res) => idle.close(res));
    let said = "";
    try { await U.downloadVerified(["http://127.0.0.1:" + closedPort + "/setup.exe"], SHA, dest); } catch (e) { said = e.message; }
    ok(/could not reach the download server/.test(said) && /Check its internet connection/.test(said), "a server that cannot be reached at all: it says to check the internet connection", said);
  }

  /* ---- 3. what is not the connection ----------------------------------- */
  console.log("\nWhat is not the connection is not tried again and again");
  r = await fetchIt(["/missing"]);
  ok(!r.ok && /HTTP 404/.test(r.err) && seen["/missing"].length === 1, "a missing file: one request, and the answer says so", r.err || seen["/missing"]);
  r = await fetchIt(["/whole"], "0".repeat(64));
  ok(!r.ok && /doesn't match its published checksum/.test(r.err) && seen["/whole"].length === 1 && !fs.existsSync(dest), "a file that is not the published one: refused, deleted, not fetched again", r.err);
  r = await fetchIt(["/whole"], "not a checksum");
  ok(!r.ok && /no valid checksum/.test(r.err) && !seen["/whole"], "no checksum in the manifest: nothing is fetched at all", r.err);
  ok(wasCut(Object.assign(new Error("aborted"), { code: "ECONNRESET" })) && wasCut(new Error("socket hang up")) && wasCut({ code: "ETIMEDOUT" })
    && !wasCut(Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })) && !wasCut(new Error("self-signed certificate")) && !wasCut(null),
    "a full disk or a certificate that does not hold is not taken for a cut");

  console.log("\nTwo addresses");
  r = await fetchIt(["/missing", "/whole"]);
  ok(r.ok && whole(), "the first address has no such file: the second one is used", r.err);
  r = await fetchIt(["/always-cut", "/cut-twice"]);
  ok(r.ok && whole() && seen["/cut-twice"].length === 3, "the first address is cut every time: the second one is used, cuts and all", r.err);
  r = await fetchIt(["/always-cut", "/missing"]);
  ok(!r.ok && /sent nothing, every time it was asked/.test(r.err), "both fail: what is said is what happened at the first address, the exact file of this version", r.err);

  /* ---- 4. earlier installers ------------------------------------------- */
  console.log("\nThe installers of earlier updates");
  Object.assign(settings, real);
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-update-tmp-"));
  const ours = ["Gonka-Network-Onboarding-Tool-1.2.0.exe", "Gonka-Network-Onboarding-Tool-1.8.29.exe", "Gonka-Network-Onboarding-Tool-1.9.0.exe"];
  const keep = "Gonka-Network-Onboarding-Tool-1.9.3.exe";
  const others = ["Gonka-Network-Onboarding-Tool-Setup-1.9.0.exe", "Gonka-Network-Onboarding-Tool-1.9.0.exe.bak", "Other-Tool-1.9.0.exe", "gonka-network-onboarding-tool-1.9.0.exe.txt", "notes.txt", "Gonka-Network-Onboarding-Tool-1.9.exe"];
  for (const f of [...ours, keep, ...others]) fs.writeFileSync(path.join(TMP, f), "x");
  fs.mkdirSync(path.join(TMP, "Gonka-Network-Onboarding-Tool-1.1.1.exe"));   // a folder of that name is not an installer
  const cleared = clearEarlierInstallers(TMP, keep);
  const left = fs.readdirSync(TMP).sort();
  ok(cleared === ours.length && ours.every((f) => !left.includes(f)), "the earlier updates' installers are cleared", [cleared, left]);
  ok(left.includes(keep) && others.every((f) => left.includes(f)) && left.includes("Gonka-Network-Onboarding-Tool-1.1.1.exe") && left.length === others.length + 2,
    "the one being fetched stays, and so does every file that is not exactly one of them", left);
  ok(clearEarlierInstallers(path.join(TMP, "no such folder"), keep) === 0, "a folder that is not there: nothing happens");

  fs.rmSync(DIR, { recursive: true, force: true });
  fs.rmSync(TMP, { recursive: true, force: true });
  server.close(); server.closeAllConnections && server.closeAllConnections();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
