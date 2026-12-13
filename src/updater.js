/**
 * updater.js — fetch a new installer and prove it's the one we published.
 *
 * Why the app downloads updates itself instead of opening a browser: files a
 * browser saves are tagged "came from the internet", and both Windows
 * SmartScreen and macOS Gatekeeper stop unsigned apps carrying that tag. A
 * file the app fetches over HTTPS isn't tagged, so an update installs with no
 * warning and nobody has to go hunting for the download.
 *
 * Nothing runs unless its SHA-256 matches the manifest. A mismatch — a broken
 * download, the wrong asset — deletes the file and reports why.
 *
 * A connection that is cut does not end the update: the download carries on
 * from the byte it reached (see `settings`), and the checksum is taken from
 * the finished file as it lies on the disk.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");
const { Transform } = require("stream");
const http = require("http");
const https = require("https");
const { pipeline } = require("stream/promises");

/**
 * How a cut connection is met. A download of this size is cut now and then, by
 * a router, a hotspot or a server, and one cut must not end an update that
 * everyone has to take. So the download carries on from the byte it reached,
 * and only gives up when several goes in a row bring nothing new.
 */
const settings = {
  idleMs: 60 * 1000,   // nothing arrives for this long: the connection counts as cut
  waitMs: 1000,        // the wait before the next go; it doubles, up to eight times this
  emptyGoes: 3,        // goes in a row that brought no new byte before an address is given up
  goes: 40             // and never more goes than this for one address
};
const CUT_CODES = new Set(["ECONNRESET", "ECONNABORTED", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN",
  "ENETDOWN", "ENETUNREACH", "EHOSTUNREACH", "ERR_STREAM_PREMATURE_CLOSE"]);
/** Was this the connection (worth another go), and not the address, the file or the disk? */
const wasCut = (e) => !!e && (e.again === true || CUT_CODES.has(e.code) || /^aborted$|socket hang up/i.test(e.message || ""));

/**
 * Opens a download the plain way, with Node's own http client rather than
 * fetch. Not a style choice: Electron 44.4.5's bundled fetch crashes the whole
 * process — assert(!this.paused) inside its HTTP parser — when a download is
 * slowed by writing to disk and the server then closes the connection, which
 * is exactly what installing an update does. A crash there would strand
 * people, because the app makes updates compulsory. This path has no such
 * problem, and follows the redirect GitHub sends to its file storage.
 *
 * Only ever over HTTPS, the redirects too: an address that is not encrypted is
 * refused, whatever the manifest says. The one exception is this computer
 * itself (http://127.0.0.1), and only as the first address, never as a
 * redirect: the build's own test serves the new version from the machine it
 * runs on (.github/workflows/build.yml), and nothing outside a computer can
 * answer at that address.
 *
 * `from`: the byte to carry on from, when part of the file is already here.
 */
function openDownload(url, redirectsLeft = 5, first = true, from = 0) {
  return new Promise((resolve, reject) => {
    let at;
    try { at = new URL(String(url)); } catch (_) { return reject(new Error("The download address is not a web address.")); }
    const thisComputer = first && at.protocol === "http:" && at.hostname === "127.0.0.1";
    if (at.protocol !== "https:" && !thisComputer) return reject(new Error("The download address is not an encrypted one (https), so it was not used."));
    const headers = { "User-Agent": "Gonka-Network-Onboarding-Tool" };
    if (from > 0) headers.Range = `bytes=${from}-`;
    const req = (thisComputer ? http : https).get(url, { headers }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (!redirectsLeft) return reject(new Error("The download server kept redirecting."));
        return resolve(openDownload(new URL(res.headers.location, url).toString(), redirectsLeft - 1, false, from));
      }
      // 206: the rest of the file, from the byte asked for. 416: there is no such byte, so the file is already whole.
      if (code === 200 || (from > 0 && (code === 206 || code === 416))) return resolve(res);
      res.resume();
      const err = new Error(`The download server answered HTTP ${code}.`);
      err.status = code;
      err.again = code >= 500 || code === 408 || code === 429;   // the server's own trouble is worth another go; a missing file is not
      reject(err);
    });
    req.setTimeout(settings.idleMs, () => req.destroy(Object.assign(new Error("Nothing arrived from the download server for a while."), { again: true })));
    req.on("error", reject);
  });
}

const sizeOf = (file) => { try { return fs.statSync(file).size; } catch (_) { return 0; } };
const drop = (file) => { try { fs.rmSync(file, { force: true }); } catch (_) { /* held by another program: the next download writes over it */ } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A file being written is only as long as it will stay once it is closed. */
const closed = (stream) => new Promise((resolve) => {
  if (!stream || stream.closed) return resolve();
  stream.once("close", resolve);
  setTimeout(resolve, 3000).unref();
});
async function sha256Of(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

const UNREACHABLE = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETDOWN", "ENETUNREACH", "EHOSTUNREACH", "ETIMEDOUT"]);
/**
 * What the person is told when the goes are used up: what happened, how far it
 * got, and what to do. It also says whose side it is on as far as that can be
 * known. A server that answers with its own error, or that stops at the same
 * byte each time, is the server; only a server that cannot be reached at all
 * points at this computer's connection.
 */
function gaveUp(have, total, why) {
  const mb = (n) => Math.round(n / 1e6);
  let text;
  if (why && why.status) {
    text = `The download server could not hand out the update: it answered HTTP ${why.status} every time it was asked. That is the server's trouble, not this computer's. Press Update now again in a few minutes.`;
  } else if (have) {
    text = `The download stopped after ${mb(have)}${total ? " of " + mb(total) : ""} MB, and carrying on from there did not get further. Press Update now again in a few minutes. If other downloads on this computer stop as well, check its internet connection.`;
  } else if (why && UNREACHABLE.has(why.code)) {
    text = "This computer could not reach the download server. Check its internet connection, then press Update now again.";
  } else {
    text = "The download server sent nothing, every time it was asked. Press Update now again in a few minutes. If other websites do not open either, check this computer's internet connection.";
  }
  const err = new Error(text);
  err.cause = why;
  return err;
}

/**
 * One address, the whole file onto the disk, however many goes it takes.
 * After a cut the next go asks only for the bytes that are missing; a server
 * that sends the whole file anyway simply starts it over.
 */
async function fetchWhole(url, dest, onProgress) {
  fs.rmSync(dest, { force: true });
  let have = 0;       // bytes of the file that are on the disk
  let total = 0;      // the file's whole size, once the server has said it
  let empty = 0;      // goes in a row that brought nothing new
  let lastErr = null;
  for (let go = 0; go < settings.goes; go++) {
    if (go) await sleep(settings.waitMs * Math.min(2 ** empty, 8));
    const before = have;
    let out = null;
    try {
      const res = await openDownload(url, 5, true, have);
      if (res.statusCode === 416) { res.resume(); return have; }   // nothing is missing: the checksum decides
      if (res.statusCode === 200) {                                 // the whole file, from its first byte
        have = 0;
        total = Number(res.headers["content-length"]) || 0;
      } else {
        const part = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(String(res.headers["content-range"] || "").trim());
        if (!part || Number(part[1]) !== have) {
          res.destroy();
          drop(dest);                                               // not the part asked for: start the file over
          throw Object.assign(new Error("The download server sent another part of the file than the one asked for."), { again: true });
        }
        if (part[2] !== "*") total = Number(part[2]);
      }
      const base = have;
      let seen = 0;
      let lastTick = 0;
      const meter = new Transform({
        transform(chunk, _enc, cb) {
          seen += chunk.length;
          const now = Date.now();
          if (onProgress && now - lastTick > 150) { lastTick = now; onProgress(base + seen, total); }
          cb(null, chunk);
        }
      });
      out = fs.createWriteStream(dest, { flags: base ? "a" : "w" });
      await pipeline(res, meter, out);
      have = sizeOf(dest);
      if (onProgress) onProgress(have, total);
      if (total && have < total) throw Object.assign(new Error("The download ended before the whole file had arrived."), { again: true });
      return have;
    } catch (e) {
      await closed(out);
      have = sizeOf(dest);
      if (!wasCut(e)) throw e;
      lastErr = e;
      empty = have > before ? 0 : empty + 1;
      if (empty >= settings.emptyGoes) break;
    }
  }
  throw gaveUp(have, total, lastErr);
}

/**
 * @param {string[]} urls      tried in order; falsy entries are skipped
 * @param {string}   sha256    expected hex digest from the manifest
 * @param {string}   dest      where to save the installer
 * @param {(got:number,total:number)=>void} [onProgress]
 */
async function downloadVerified(urls, sha256, dest, onProgress) {
  const want = String(sha256 || "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) {
    throw new Error("The update has no valid checksum in the manifest, so it can't be verified — not installing it.");
  }
  let checksumErr = null;
  let firstErr = null;
  for (const url of urls.filter(Boolean)) {
    try {
      const bytes = await fetchWhole(url, dest, onProgress);
      // Checked as it lies on the disk: that is the file that would be run.
      if ((await sha256Of(dest)) !== want) {
        drop(dest);
        checksumErr = new Error("The downloaded update doesn't match its published checksum, so it wasn't run. Try again in a few minutes.");
        continue;
      }
      return { path: dest, bytes };
    } catch (e) {
      drop(dest);
      if (e && e.code === "ENOSPC") e = new Error("This computer's disk is full, so the update could not be saved. Free some space, then press Update now again.");
      firstErr = firstErr || e;
    }
  }
  // A checksum failure says more than a missing file at the fallback address, and so does what
  // happened at the first address: that one is the exact file of this version.
  throw checksumErr || firstErr || new Error("The manifest has no download address for this update.");
}

const started = (child) => new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
// The environment for whatever relaunches the app. ELECTRON_RUN_AS_NODE must
// not leak through: macOS's `open` passes the caller's environment on, and an
// app started with it runs as bare Node and exits instead of opening a window.
const relaunchEnv = () => { const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; return env; };
const run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, (err, _out, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve()));
});

/** The .app bundle this process runs from on macOS, or null (dev runs, other OSes). */
function macBundlePath(execPath = process.execPath) {
  const bundle = path.resolve(execPath, "..", "..", "..");
  return bundle.endsWith(".app") ? bundle : null;
}

/** Can this copy replace itself? The folder holding it must be writable. */
function canSelfUpdate(u, platform = process.platform) {
  if (!u || !u.sha256) return false;
  if (platform === "win32") return !!(u.installer || u.url);
  if (platform === "darwin") {
    const bundle = macBundlePath();
    if (!u.installer || !bundle) return false;
    try { fs.accessSync(path.dirname(bundle), fs.constants.W_OK); return true; } catch (_) { return false; }
  }
  return false;
}

/**
 * The installers of earlier updates, which this app itself saved in the
 * temporary folder under exactly this name: each has done its work and is over
 * 100 MB, so they go before the next one arrives. Nothing else is touched, and
 * one that another program is holding is simply left.
 */
function clearEarlierInstallers(tmpDir, keep) {
  let cleared = 0;
  let names = [];
  try { names = fs.readdirSync(tmpDir); } catch (_) { return 0; }
  for (const name of names) {
    if (name === keep || !/^Gonka-Network-Onboarding-Tool-\d+\.\d+\.\d+\.exe$/.test(name)) continue;
    const file = path.join(tmpDir, name);
    try { if (fs.lstatSync(file).isFile()) { fs.rmSync(file); cleared++; } } catch (_) { /* in use, or gone already */ }
  }
  return cleared;
}

/**
 * Windows: run the new NSIS installer with --updated. It waits for this
 * process to exit instead of asking the user to close the app, installs over
 * it, and relaunches the new version.
 */
async function startWindowsUpdate(u, tmpDir, onProgress) {
  const name = `Gonka-Network-Onboarding-Tool-${u.latest}.exe`;
  const dest = path.join(tmpDir, name);
  clearEarlierInstallers(tmpDir, name);
  await downloadVerified([u.installer, u.url], u.sha256, dest, onProgress);
  const child = spawn(dest, ["--updated"], { detached: true, stdio: "ignore", env: relaunchEnv() });
  await started(child);
  child.unref();
}

/**
 * macOS: unpack the new .app beside the installed one, then hand off to a
 * detached shell that waits for this process to exit, swaps the bundles and
 * reopens the app. Staging next to the old bundle keeps the swap a rename on
 * one volume, so a half-copied app can never be what launches.
 */
async function startMacUpdate(u, tmpDir, onProgress) {
  const bundle = macBundlePath();
  if (!bundle) throw new Error("This copy isn't running from an installed app, so it can't update itself.");
  const work = fs.mkdtempSync(path.join(tmpDir, "gonka-update-"));
  const zip = path.join(work, "update.zip");
  await downloadVerified([u.installer], u.sha256, zip, onProgress);
  const unpacked = path.join(work, "unpacked");
  await run("/usr/bin/ditto", ["-x", "-k", zip, unpacked]);
  const inner = fs.readdirSync(unpacked).find((f) => f.endsWith(".app"));
  if (!inner) throw new Error("The update download doesn't contain the app.");
  const staged = `${bundle}.update`;
  fs.rmSync(staged, { recursive: true, force: true });
  await run("/usr/bin/ditto", [path.join(unpacked, inner), staged]);

  const log = path.join(tmpDir, "gonka-update.log");
  const swap = [
    'pid="$1"; app="$2"; staged="$3"; work="$4"; log="$5"',
    'exec >>"$log" 2>&1',
    'echo "$(date) update: waiting for pid $pid to exit"',
    // Wait (up to 30 s) for the running app to quit.
    'for i in $(seq 1 150); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done',
    'rm -rf "$app.old"',
    'if mv "$app" "$app.old" && mv "$staged" "$app"; then rm -rf "$app.old"; echo "swapped in the new version"',
    'else echo "swap failed, keeping the old version"; [ -d "$app" ] || mv "$app.old" "$app"; fi',
    'xattr -dr com.apple.quarantine "$app" 2>/dev/null',
    'rm -rf "$work"',
    // Reopen. `open` can quietly do nothing while LaunchServices still thinks
    // the old copy is running, so check, then insist, then launch it directly.
    'running() { pgrep -f "$app/Contents/MacOS/" >/dev/null 2>&1; }',
    'waitrun() { for i in $(seq 1 25); do running && return 0; sleep 0.4; done; return 1; }',
    'open "$app"; if waitrun; then echo "reopened"; exit 0; fi',
    'echo "open did not start it; trying open -n"; open -n "$app"; if waitrun; then echo "reopened (open -n)"; exit 0; fi',
    'echo "starting the executable directly"; nohup "$app/Contents/MacOS/$(basename "$app" .app)" >/dev/null 2>&1 &'
  ].join("\n");
  const child = spawn("/bin/bash", ["-c", swap, "gonka-update", String(process.pid), bundle, staged, work, log],
    { detached: true, stdio: "ignore", env: relaunchEnv() });
  await started(child);
  child.unref();
}

module.exports = { downloadVerified, canSelfUpdate, macBundlePath, startWindowsUpdate, startMacUpdate, _internal: { openDownload, settings, wasCut, clearEarlierInstallers } };
