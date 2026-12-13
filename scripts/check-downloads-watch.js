/**
 * check-downloads-watch.js: does the downloads watch see what it is there to see?
 *
 *   node scripts/check-downloads-watch.js
 *
 * No network. Two made-up servers on this computer stand in for GitHub: one is
 * the public address (it only says where a file is kept), the other is the
 * storage (it hands out the bytes, or fails in the ways the real one did on
 * 13 December 2026).
 */
"use strict";
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const W = require("./downloads-watch.js");

Object.assign(W.settings, { firstByteMs: 700, idleMs: 500, wholeMs: 6000, goes: 2, waitMs: 5 });

let passed = 0, failed = 0;
const ok = (cond, what, seen) => {
  if (cond) { passed++; console.log("  ok  " + what); }
  else { failed++; console.log("  NO  " + what + (seen !== undefined ? "\n        saw: " + String(typeof seen === "string" ? seen : JSON.stringify(seen)).slice(0, 600) : "")); }
};

const bytesOf = (seed, n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed * 7 + (i >> 8)) & 255; return b; };
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const FILES = { win: bytesOf(1, 700000), arm: bytesOf(2, 500000), x64: bytesOf(3, 500000), skill: bytesOf(4, 90000) };

const seen = { publicGets: [], asked: {}, storeGets: {} };
let flakyLeft = 0;
let scene = {};        // which storage behaviour each published name gets in this test
let apiMode = "right"; // right | down | different
let noticeMode = "right";
let front, store, FRONT, STORE;

const NAMES = {
  "Gonka-Network-Onboarding-Tool-Setup-9.9.9.exe": "win",
  "Gonka-Network-Onboarding-Tool.exe": "win",
  "Gonka-Network-Onboarding-Tool-9.9.9-mac-arm64.zip": "arm",
  "Gonka-Network-Onboarding-Tool-9.9.9-mac-x64.zip": "x64",
  "Gonka-Host-Skill.zip": "skill"
};

function manifest() {
  return {
    app: {
      latest: "9.9.9",
      url: `${FRONT}/latest/download/Gonka-Network-Onboarding-Tool.exe`,
      installer: `${FRONT}/download/v9.9.9/Gonka-Network-Onboarding-Tool-Setup-9.9.9.exe`,
      sha256: sha(FILES.win),
      mac: {
        arm64: { url: `${FRONT}/download/v9.9.9/Gonka-Network-Onboarding-Tool-9.9.9-mac-arm64.zip`, sha256: sha(FILES.arm) },
        x64: { url: `${FRONT}/download/v9.9.9/Gonka-Network-Onboarding-Tool-9.9.9-mac-x64.zip`, sha256: sha(FILES.x64) }
      }
    }
  };
}

function frontDoor(req, res) {
  const p = req.url;
  if (p === "/raw/manifest.json") {
    if (noticeMode === "gone") { res.writeHead(404); return res.end("404: Not Found"); }
    if (noticeMode === "broken") { res.writeHead(200); return res.end("<html>not the notice</html>"); }
    res.writeHead(200, { "Content-Type": "text/plain" }); return res.end(JSON.stringify(manifest()));
  }
  if (p === "/raw/install.ps1" || p === "/raw/install.sh") {
    res.writeHead(200); return res.end("# the install command\n" + "x".repeat(600) + "\n$manifestUrl = '…/manifest.json'\n");
  }
  if (p === "/api/latest") {
    if (apiMode === "down") { res.writeHead(500); return res.end("oops"); }
    const assets = Object.keys(NAMES).map((name) => ({ name, state: "uploaded", size: FILES[NAMES[name]].length, digest: "sha256:" + (apiMode === "different" ? sha(Buffer.from("x")) : sha(FILES[NAMES[name]])) }));
    res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ tag_name: "v9.9.9", assets }));
  }
  // A published file's public address. It never hands out bytes: it says where the file is kept.
  const name = decodeURIComponent(p.split("/").pop());
  if (req.method === "GET") seen.publicGets.push(p);
  if (req.method === "HEAD" && p.startsWith("/download/")) seen.asked[name] = (seen.asked[name] || 0) + 1;   // this is the ask GitHub counts
  if (scene[name] === "not-in-the-release") { res.writeHead(404); return res.end(); }
  if (p.startsWith("/latest/download/")) { res.writeHead(302, { Location: `/download/v9.9.9/${name}` }); return res.end(); }
  if (p.startsWith("/download/")) { res.writeHead(302, { Location: `${STORE}/kept/${encodeURIComponent(name)}?sig=made-up` }); return res.end(); }
  res.writeHead(404); res.end();
}

function storage(req, res) {
  const name = decodeURIComponent(req.url.split("?")[0].split("/").pop());
  seen.storeGets[name] = (seen.storeGets[name] || 0) + 1;
  const body = FILES[NAMES[name]];
  const how = scene[name] || "whole";
  const partly = Math.floor(body.length * 0.4);
  if (how === "503" || (how === "flaky" && flakyLeft-- > 0)) {
    res.writeHead(503, { "Content-Type": "text/html" });
    return res.end("<?xml version=\"1.0\"?><html><head><title>503 first byte timeout</title></head><body><h1>Error 503 first byte timeout</h1><p>first byte timeout</p><p>Varnish cache server</p></body></html>");
  }
  if (how === "404") { res.writeHead(404); return res.end("BlobNotFound"); }
  if (how === "silent") return;                                   // takes the request, never answers
  if (how === "other-bytes") { const b = Buffer.from(body); b[10] ^= 255; res.writeHead(200, { "Content-Length": b.length }); return res.end(b); }
  res.writeHead(200, { "Content-Length": body.length, "Content-Type": "application/octet-stream" });
  if (how === "stops") { res.write(body.subarray(0, partly)); return setTimeout(() => req.socket.destroy(), 60); }
  if (how === "stalls") { return res.write(body.subarray(0, partly)); }   // sends a part, then nothing, connection open
  res.end(body);
}

const where = () => ({ manifest: `${FRONT}/raw/manifest.json`, scripts: `${FRONT}/raw/`, api: `${FRONT}/api/latest`, skill: `${FRONT}/latest/download/Gonka-Host-Skill.zip` });
const line = (o, what) => o.text.split("\n").find((l) => l.includes(what)) || "";
async function go(s = {}, opts = {}) { scene = s; return W.run(where(), opts); }

(async () => {
  front = http.createServer(frontDoor); store = http.createServer(storage);
  await new Promise((r) => front.listen(0, "127.0.0.1", r));
  await new Promise((r) => store.listen(0, "127.0.0.1", r));
  FRONT = "http://127.0.0.1:" + front.address().port; STORE = "http://127.0.0.1:" + store.address().port;
  const SETUP = "Gonka-Network-Onboarding-Tool-Setup-9.9.9.exe", PLAIN = "Gonka-Network-Onboarding-Tool.exe", ARM = "Gonka-Network-Onboarding-Tool-9.9.9-mac-arm64.zip", X64 = "Gonka-Network-Onboarding-Tool-9.9.9-mac-x64.zip", SKILL = "Gonka-Host-Skill.zip";

  console.log("\nEverything is as it should be");
  let o = await go();
  ok(o.ok && o.results.length === 8 && o.results.every((r) => r.ok), "all eight are fetched and found right: the notice, both installer names, both Mac files, the Skill folder, both install commands", o.text);
  ok(/All 8 come through\./.test(o.text) && /version 9\.9\.9/.test(o.text), "it says so in one line, with the version");
  const FIVE = [SETUP, PLAIN, ARM, X64, SKILL];
  ok(seen.publicGets.length === 0 && FIVE.every((n) => seen.asked[n] === 1), "each file's public address was asked once and never fetched: one run moves each of GitHub's five counters by one, no more", seen);
  ok(FIVE.every((n) => o.asks[n] === 1) && Object.keys(o.asks).length === 5 && /GitHub's download counters moved by 5 through this check \(5 files\)/.test(o.text), "the run knows what it asked, and says so", o.asks);
  ok(seen.storeGets[SETUP] === 1 && seen.storeGets[PLAIN] === 1 && seen.storeGets[ARM] === 1 && seen.storeGets[X64] === 1 && seen.storeGets[SKILL] === 1, "each file's bytes were fetched once, from where they are kept", seen.storeGets);
  ok(/checksum right/.test(line(o, "Skill folder")), "the Skill folder's checksum is taken from GitHub's list, the only place it is published", line(o, "Skill folder"));
  ok(/Every published GNOT file comes through whole/.test(o.md) && !/What to do/.test(o.md), "the note for a good run says so and asks for nothing");

  console.log("\nThe ways it really failed on 13 December 2026");
  seen.asked = {}; seen.storeGets = {};
  o = await go({ [SETUP]: "503" });
  let l = line(o, "app's own update");
  ok(seen.storeGets[SETUP] === 2 && seen.asked[SETUP] === 1 && o.asks[SETUP] === 1, "the second go fetches from the same storage address: tried twice, asked once", [seen.storeGets[SETUP], seen.asked[SETUP], o.asks[SETUP]]);
  ok(!o.ok && /FAIL/.test(l) && /answered HTTP 503 \("503 first byte timeout"\)/.test(l) && /Tried 2 times, the same each time/.test(l), "the storage answers 503: it says so in the server's own words, and that it was tried again", l);
  ok(/GitHub's own list still shows the file as present with the right checksum/.test(l), "it adds that GitHub's own list shows nothing wrong", l);
  ok(o.results.filter((r) => !r.ok).length === 1 && /1 of 8 do not come through/.test(o.text), "the other seven are still reported as fine");
  ok(/A published GNOT file does not come through/.test(o.md) && /What to do:\*\* upload the same file again/.test(o.md) && o.md.includes("`" + SETUP + "`"), "the note names the file and what to do", o.md);
  o = await go({ [PLAIN]: "stops" });
  l = line(o, "install command fetches it");
  ok(!o.ok && /stopped after 280,000 of 700,000 bytes/.test(l), "the file stops part of the way: it says after how many bytes of how many", l);
  o = await go({ [ARM]: "stalls" });
  l = line(o, "Apple chips");
  ok(!o.ok && /sent nothing more for 1 seconds, after 200,000 of 500,000 bytes/.test(l), "the file goes quiet part of the way: it does not wait for ever, and says where it stood", l);

  console.log("\nOther ways a file can fail people");
  o = await go({ [X64]: "silent" });
  ok(!o.ok && /gave no answer within 1 seconds/.test(line(o, "Mac app, Intel")), "the storage never answers: it says so", line(o, "Mac app, Intel"));
  o = await go({ [SKILL]: "404" });
  ok(!o.ok && /answered HTTP 404 \("BlobNotFound"\)/.test(line(o, "Skill folder")), "the storage has lost the file: it says so", line(o, "Skill folder"));
  o = await go({ [ARM]: "other-bytes" });
  l = line(o, "Apple chips");
  ok(!o.ok && /The whole file came \(500,000 bytes\), but its checksum is \w{12}… and the published one is \w{12}…/.test(l), "a whole file with the wrong bytes is a failure too", l);
  o = await go({ [SETUP]: "not-in-the-release" });
  ok(!o.ok && /answered HTTP 404 when asked where the file is kept/.test(line(o, "app's own update")) && !o.asks[SETUP], "the release no longer has the file: it says so, and no ask is written down for a file that is not there", line(o, "app's own update"));

  console.log("\nOne hiccup is not an alarm");
  flakyLeft = 1;
  o = await go({ [X64]: "flaky" });
  l = line(o, "Mac app, Intel");
  ok(o.ok && /It took 2 goes; the first said: the file server .* answered HTTP 503/.test(l), "a file that fails once and then comes is fine, and the hiccup is written down", l);

  console.log("\nThe notice and GitHub's list");
  noticeMode = "gone";
  o = await go();
  ok(!o.ok && /answered HTTP 404/.test(line(o, "update notice")) && o.results.some((r) => /Skill folder/.test(r.what) && r.ok), "the update notice is gone: that is an alarm, and what can still be checked is checked", o.text);
  ok(/What to do:\*\* open the repository of the published files/.test(o.md), "the note says where to look", o.md);
  noticeMode = "broken";
  o = await go();
  ok(!o.ok && /not readable as JSON/.test(line(o, "update notice")), "the update notice is not the notice any more: it says so", line(o, "update notice"));
  noticeMode = "right";
  apiMode = "down";
  o = await go();
  ok(o.ok && /whole \(no published checksum to compare with\)/.test(line(o, "Skill folder")), "GitHub's list cannot be read: no alarm, the files are still fetched whole", line(o, "Skill folder"));
  apiMode = "different";
  o = await go({ [ARM]: "503" });
  ok(/GitHub's own list shows a different file under this name/.test(line(o, "Apple chips")), "GitHub's list shows another file: it says that instead", line(o, "Apple chips"));
  apiMode = "right";

  console.log("\nThe drill");
  seen.asked = {}; seen.storeGets = {};
  o = await go({}, { drill: true });
  ok(Object.keys(seen.asked).length === 0 && Object.keys(seen.storeGets).length === 0 && Object.keys(o.asks).length === 0, "a drill fetches nothing and asks nothing: GitHub's counters do not move", [seen.asked, seen.storeGets]);
  ok(!o.ok && o.results.length === 1 && /This was a drill of the alarm\. Nothing was fetched and nothing was asked: the files were not checked\./.test(o.text), "a drill fails the run with one made-up line, and says that the files were not checked", o.text);
  ok(/This is a drill of the alarm/.test(o.md) && !/What to do/.test(o.md), "the drill's note says it is a drill");

  ok(seen.publicGets.length === 0, "in all of the above no public address was ever fetched", seen.publicGets);

  console.log("\nThe tally of what was asked");
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-tally-"));
    const file = path.join(dir, "asks.json");
    fs.writeFileSync(file, JSON.stringify({ about: "kept", since: "2026-12-13", versions: { "9.9.9": { byHand: { note: "by hand", asks: { [SETUP]: 3 } }, runs: 0, asks: {} } } }));
    const good = await go();
    W.tally(file, good); let t = W.tally(file, good);
    const e = t.versions["9.9.9"];
    ok(e.runs === 2 && FIVE.every((n) => e.asks[n] === 2), "two runs: two asks written down for each of the five files", e);
    ok(e.byHand.asks[SETUP] === 3 && t.since === "2026-12-13" && t.about === "kept", "what was put there by hand stays as it is", e.byHand);
    ok(t.last.allCameThrough === true && t.last.version === "9.9.9", "it notes when it last ran and how that went", t.last);
    t = W.tally(file, { ...good, version: "10.0.0" });
    ok(t.versions["10.0.0"].runs === 1 && t.versions["9.9.9"].runs === 2, "a new version gets its own count; the earlier one keeps its own", Object.keys(t.versions));
    const fresh = path.join(dir, "new.json");
    t = W.tally(fresh, good);
    ok(t.versions["9.9.9"].runs === 1 && /were not people/.test(t.about) && JSON.parse(fs.readFileSync(fresh, "utf8")).versions["9.9.9"].asks[SKILL] === 1, "with no tally yet, the first run starts one that says what it is", t);

    // On the timer: at most one check in so many hours.
    const at = (minutesAgo, good) => fs.writeFileSync(file, JSON.stringify({ last: { at: new Date(Date.now() - minutesAgo * 60000).toISOString(), allCameThrough: good } }));
    at(30, true);
    ok(W.minutesUntilDue(file, 4) === 210, "checked half an hour ago and all was well: the next check is due in three and a half hours", W.minutesUntilDue(file, 4));
    at(241, true);
    ok(W.minutesUntilDue(file, 4) === 0, "checked more than four hours ago: due now");
    at(30, false);
    ok(W.minutesUntilDue(file, 4) === 0, "the last check found something wrong: the next start checks again, without waiting");
    ok(W.minutesUntilDue(path.join(dir, "none.json"), 4) === 0, "no tally yet: due now");
    fs.writeFileSync(file, JSON.stringify({ last: { at: new Date(Date.now() + 86400000).toISOString(), allCameThrough: true } }));
    ok(W.minutesUntilDue(file, 4) === 0, "a tally dated in the future does not stop the watch");

    // As a program: started on the timer too soon, it asks nothing and ends well; a drill ends badly and leaves the tally alone.
    at(30, true);
    const before = fs.readFileSync(file, "utf8");
    const run = (args) => spawnSync(process.execPath, [path.join(__dirname, "downloads-watch.js"), "--asks", file, "--report", path.join(dir, "r.md"), ...args], { encoding: "utf8", timeout: 20000 });
    let c = run(["--gap", "4"]);
    ok(c.status === 0 && /Not checked this time/.test(c.stdout) && /due in 210 minutes/.test(c.stdout) && fs.readFileSync(file, "utf8") === before, "started too soon on the timer: nothing is asked, the run ends well and says when the next check is due", c.stdout + c.stderr);
    c = run(["--drill", "--gap", "4"]);
    ok(c.status === 1 && /DRILL/.test(c.stdout) && fs.readFileSync(file, "utf8") === before && /This is a drill of the alarm/.test(fs.readFileSync(path.join(dir, "r.md"), "utf8")), "a drill ends badly on purpose, writes its note and leaves the tally alone", c.stdout + c.stderr);
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log("\nRun as the timer runs it");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-watch-"));
  const report = path.join(tmp, "report.md");
  // The real addresses are fixed in the script, so as a program it can only be
  // pointed at a place where nothing listens: it must fail in words and still write its note.
  const child = spawnSync(process.execPath, ["-e", `
    const W = require(${JSON.stringify(path.join(__dirname, "downloads-watch.js"))});
    Object.assign(W.settings, { firstByteMs: 500, idleMs: 500, goes: 1, waitMs: 1 });
    W.run({ manifest: "http://127.0.0.1:9/manifest.json", scripts: "http://127.0.0.1:9/", api: "http://127.0.0.1:9/api", skill: "http://127.0.0.1:9/skill.zip" })
      .then((o) => { require("fs").writeFileSync(${JSON.stringify(report)}, o.md); console.log(o.text); process.exit(o.ok ? 0 : 1); });
  `], { encoding: "utf8", timeout: 20000 });
  ok(child.status === 1 && /FAIL/.test(child.stdout) && fs.existsSync(report) && /do not come through/.test(fs.readFileSync(report, "utf8")), "nothing can be reached: exit code 1, a readable report, and the note is written", (child.stdout || "") + (child.stderr || ""));
  fs.rmSync(tmp, { recursive: true, force: true });

  front.close(); store.close();
  front.closeAllConnections && front.closeAllConnections(); store.closeAllConnections && store.closeAllConnections();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
