/**
 * stats-snapshot.js — how much GNOT is actually being used, from sources
 * anyone can check for themselves.
 *
 *   node scripts/stats-snapshot.js <out.json>
 *
 * There is no account, no server and no tracking in this app, so there is no
 * private number to publish. What there is:
 *
 *   installs   the constant-named Windows file, which only the install
 *              command downloads (scripts/install.ps1 asks for it first)
 *   updates    the version-named Windows file, which only the in-app updater
 *              downloads (src/updater.js asks for it first) — plus anyone who
 *              downloads by hand from the Releases page
 *   mac        the Mac zips, which cannot be split the same way: the install
 *              script and the updater both fetch the same file
 *
 * These are GitHub's own download counters, public at
 * https://api.github.com/repos/<repo>/releases — so every figure here can be
 * checked against the source without trusting us. They count downloads, not
 * people: one person who installs on two computers is two.
 *
 * One thing is taken off first: our own downloads watch. It checks a few times
 * a day that every published file can still be fetched, and GitHub counts each
 * check as a download of each file. The watch writes down every ask it makes
 * (scripts/downloads-watch.js, asks.json on the `watch-data` branch, open to
 * anyone), and those are taken off here, file by file and version by version,
 * so that a check never looks like a person installing GNOT. If the tally
 * cannot be read, nothing is written: no figure is better than a wrong one.
 *
 * GitHub shows a check in its counters only some minutes after it was made
 * (6 to 11 minutes when measured). In between, the tally is ahead of the
 * counters, and taking it off would hide a real download for a while. So the
 * figures are not renewed until half an hour after the watch's last check;
 * the job that runs this keeps the last figures until then.
 */
const fs = require("fs");
const path = require("path");

const REPO = process.env.GONKA_PUBLIC_REPO || "gonkanetworkonboardinghub/gonka-host-setup";
const CONST_WIN = /^Gonka-(Network-Onboarding-Tool|Host-Setup)\.exe$/;
const VERSIONED_WIN = /^Gonka-(Network-Onboarding-Tool|Host-Setup)-Setup-.*\.exe$/;
const MAC = /-mac-(arm64|x64)\.zip$/;

// Where the downloads watch keeps the tally of its own asks: the address for
// people, and the one this program reads, which has no cache in between (a
// tally five minutes old could miss a check GitHub has already counted).
const WATCH_TALLY = "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/watch-data/asks.json";
const WATCH_TALLY_FRESH = process.env.GNOT_WATCH_TALLY ||
  "https://api.github.com/repos/gonkanetworkonboardinghub/gonka-network-onboarding-tool/contents/asks.json?ref=watch-data";
const SETTLE_MINUTES = 30;

/**
 * How many minutes are left until GitHub's counters can be taken to show the
 * watch's last check; 0 when the figures may be renewed.
 */
function minutesToSettle(tally, now = Date.now()) {
  const at = Date.parse(tally && tally.last && tally.last.at);
  if (!Number.isFinite(at) || at > now) return 0;
  const left = at + SETTLE_MINUTES * 60000 - now;
  return left > 0 ? Math.ceil(left / 60000) : 0;
}

// Downloads that were our own test robot, not people. Until October 2026 the
// Windows build check downloaded the published 1.0.2 installer on every build
// to test upgrading from it — 17 times, counted from the Actions history (the
// "Updating an open 1.0.2 install" step of every windows job that ran it).
// The check now uses a copy kept in the ci-fixtures release of the source
// repository, so this number will never grow, and it is taken off here.
const ROBOT = { "1.0.2": 17 };

// Runs of the install command that were a test, not a person installing. On
// 26 September 2026 at 18:24 UTC the command was run once, on 1.3.4, purely to
// capture what it prints for a video. The snapshots on the data branch show
// the install counter going from 0 to 2 in that one hour and never moving
// since; the other one, about 19:09 UTC, was the publisher installing afresh
// to record the video now on the Download page — a person installing, so it
// stays.
const TEST_INSTALLS = { "1.3.4": 1 };

// How many of the downloads GitHub counted before the app could count for
// itself were made by people other than us. On 10 October 2026 all 58 were
// traced one by one — the automated runs' own logs, every command run while
// building, the update files still on the publisher's computer, and old
// readings of these counters — and the whole ledger is in
// docs/downloads-audit-2026-10-10.txt. 24 were our robots, 9 were checks made
// while building, 17 were the publisher's own computer, 6 came before anyone had
// been told the app existed, and 2 match nobody: both 1.1.0 for Windows, in the
// week the first messages went out. Those 2 are what the website adds to the
// computers the app itself has counted since. They may have been one person.
const AUDIT = {
  asOf: "2026-10-10",
  downloadsExamined: 58,
  byOtherPeople: 2,
  ledger: "https://github.com/gonkanetworkonboardinghub/gonka-network-onboarding-tool/blob/main/docs/downloads-audit-2026-10-10.txt"
};

/**
 * How often our own watch (and the tests made by hand that its tally lists)
 * asked for one file of one version. Each ask is a download GitHub counted
 * that was not a person.
 */
function askedByUs(tally, version, name) {
  const e = tally && tally.versions && tally.versions[version];
  if (!e) return 0;
  const n = (o) => Math.max(0, Math.floor(Number(o && o[name]) || 0));
  return n(e.asks) + n(e.byHand && e.byHand.asks);
}

/**
 * The figures, from GitHub's list of releases and the watch's tally. Nothing
 * is fetched here, so scripts/check-stats-snapshot.js can try it on made-up lists.
 */
function figures(releases, tally) {

  // Before 1.3.0 the install command and the updater fetched the SAME file, so
  // those downloads cannot be told apart and are not pretended to be. From
  // 1.3.0 they fetch different files and the split is real.
  const SPLIT_FROM = "1.3.0";
  const atLeast = (a, b) => {
    const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return true;
  };
  // The day the first message went out about GNOT. Downloads have no date of
  // their own, so this counts releases published since then — which is a floor,
  // not a total: older versions have been downloaded since that day too.
  const FIRST_MESSAGE = "2026-09-16";

  const versions = releases
    .filter((r) => !r.draft)
    .map((r) => {
      const version = r.tag_name.replace(/^v/, "");
      // A file's count never goes below zero: GitHub counts several asks made
      // close together as fewer, so the tally can be a little ahead of it.
      const ours = (a) => Math.min(a.download_count, askedByUs(tally, version, a.name));
      const count = (re) => (r.assets || []).filter((a) => re.test(a.name)).reduce((n, a) => n + a.download_count - ours(a), 0);
      const watch = (r.assets || []).filter((a) => CONST_WIN.test(a.name) || VERSIONED_WIN.test(a.name) || MAC.test(a.name)).reduce((n, a) => n + ours(a), 0);
      const robot = ROBOT[r.tag_name.replace(/^v/, "")] || 0;
      const tests = TEST_INSTALLS[r.tag_name.replace(/^v/, "")] || 0;
      const constName = Math.max(0, count(CONST_WIN) - tests), versioned = Math.max(0, count(VERSIONED_WIN) - robot), mac = count(MAC);
      const split = atLeast(version, SPLIT_FROM);
      return {
        version,
        published: r.published_at,
        windows: constName + versioned,
        mac,
        downloads: constName + versioned + mac,
        ...(robot ? { robotLeftOut: robot } : {}),
        ...(watch ? { watchLeftOut: watch } : {}),
        split,
        ...(split ? { installs: constName, updates: versioned } : {})
      };
    })
    .sort((a, b) => (a.published < b.published ? 1 : -1));

  const sum = (list, k) => list.reduce((n, v) => n + (v[k] || 0), 0);
  const sinceFirstMessage = versions.filter((v) => v.published >= FIRST_MESSAGE);
  const data = {
    asOf: new Date().toISOString(),
    source: `https://api.github.com/repos/${REPO}/releases`,
    latest: versions[0] ? { version: versions[0].version, published: versions[0].published } : null,
    releases: versions.length,
    audited: AUDIT,
    // Our own downloads watch, taken off before anything else is added up.
    watch: {
      tally: WATCH_TALLY,
      since: (tally && tally.since) || null,
      leftOut: sum(versions, "watchLeftOut")
    },
    // What the website shows. Exact where GitHub makes it exact, and labelled
    // as mixed where it cannot be split, never turned into a number of people.
    exact: {
      // From 1.3.0 the install command and the updater fetch different files:
      // every download of the constant-named file is the install command being
      // run, and every download of the versioned file is an update.
      since: (versions.filter((v) => v.split).map((v) => v.published).sort()[0] || "").slice(0, 10),
      installs: sum(versions.filter((v) => v.split), "installs"),
      updates: sum(versions.filter((v) => v.split), "updates"),
      testInstallsLeftOut: Object.values(TEST_INSTALLS).reduce((a, b) => a + b, 0)
    },
    mixed: {
      // Windows before 1.3.0 used one file for both, and the Mac zips always
      // do, so these cannot be told apart. Our own test robot is taken off;
      // our own computer's updates are in here and cannot be separated.
      downloads: sum(versions.filter((v) => !v.split), "windows") + sum(versions, "mac"),
      robotLeftOut: Object.values(ROBOT).reduce((a, b) => a + b, 0)
    },
    totals: {
      downloads: sum(versions, "downloads"),
      windows: sum(versions, "windows"),
      mac: sum(versions, "mac"),
      // Only counted where the two files actually differ.
      installs: sum(versions.filter((v) => v.split), "installs"),
      updates: sum(versions.filter((v) => v.split), "updates"),
      splitFrom: SPLIT_FROM
    },
    // Every release is a forced update, so the computer this app is built on
    // downloads each one too. Taking one copy per version out leaves what other
    // people downloaded. It is stated on the page as the subtraction it is, so
    // anyone can redo it from GitHub's own figures.
    byOthers: {
      downloads: Math.max(0, sum(versions, "downloads") - versions.length),
      ownCopyPerVersion: 1
    },
    // How many different computers, not how many downloads. A copy downloads a
    // given version once, so the busiest single version is a floor: that many
    // computers had to exist for it. The ceiling is every download being a
    // different computer. The truth is between the two, and the page says so
    // rather than picking a number out of the middle.
    computers: (() => {
      const busiest = versions.reduce((m, v) => (v.downloads > m.downloads ? v : m), versions[0] || { downloads: 0, version: null });
      return {
        atLeast: Math.max(0, busiest.downloads - 1),   // less the machine it is built on
        atMost: Math.max(0, sum(versions, "downloads") - versions.length),
        busiestVersion: busiest.version
      };
    })(),
    sinceFirstMessage: {
      date: FIRST_MESSAGE,
      releases: sinceFirstMessage.length,
      downloads: sum(sinceFirstMessage, "downloads"),
      atLeast: true          // older versions were downloaded after that date too
    },
    versions,
    note: "GitHub's own download counters, public at the address above. They count downloads, not people. " +
      "Versions before " + SPLIT_FROM + " used one file for both installing and updating, so those cannot be told apart; " +
      "from " + SPLIT_FROM + " the install command and the app's updater fetch different files, and the split is exact. " +
      "Mac uses one file for both either way. " +
      "Our own downloads watch checks a few times a day that every file can still be fetched, and GitHub counts each check; " +
      "those are taken off, from the watch's own tally, so that a check is never shown as a download."
  };
  return data;
}

module.exports = { figures, askedByUs, minutesToSettle, WATCH_TALLY, SETTLE_MINUTES };
if (require.main !== module) return;

const out = process.argv[2];
if (!out) {
  console.error("Usage: node scripts/stats-snapshot.js <out.json>");
  process.exit(1);
}

(async () => {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "gonka-onboarding-hub" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = "Bearer " + process.env.GITHUB_TOKEN;
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`, { headers, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const releases = await res.json();
  if (!Array.isArray(releases)) throw new Error("unexpected answer from GitHub");

  // The watch's tally. Without it the watch's checks would be counted as
  // downloads, so a figure is only written when it could be read.
  const ask = { "User-Agent": "gonka-onboarding-hub", Accept: "application/vnd.github.raw+json" };
  if (process.env.GITHUB_TOKEN && WATCH_TALLY_FRESH.startsWith("https://api.github.com/")) ask.Authorization = "Bearer " + process.env.GITHUB_TOKEN;
  const t = await fetch(WATCH_TALLY_FRESH, { headers: ask, signal: AbortSignal.timeout(20000) })
    .catch(() => { throw new Error("the downloads watch's tally could not be reached; nothing written, because the watch's checks would be counted as downloads"); });
  if (!t.ok) throw new Error(`the downloads watch's tally could not be read (${t.status}); nothing written, because the watch's checks would be counted as downloads`);
  const tally = await t.json();
  if (!tally || typeof tally.versions !== "object" || !tally.versions) throw new Error("the downloads watch's tally is not readable; nothing written");
  const wait = minutesToSettle(tally);
  if (wait) throw new Error(`the downloads watch checked the files less than ${SETTLE_MINUTES} minutes ago, and GitHub's counters need a while to show a check; the last figures are kept, and new ones can be made in ${wait} minutes`);

  const data = figures(releases, tally);
  const versions = data.versions;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(data, null, 2) + "\n");
  console.log(`${out}: ${versions.length} releases, ${data.byOthers.downloads} downloads by other people ` +
    `(${data.totals.downloads} counted, less one per version for the build machine) ` +
    `(${data.totals.mac} of them Mac); at least ${data.sinceFirstMessage.downloads} since ${data.sinceFirstMessage.date}; ` +
    `installs vs updates separated from ${data.totals.splitFrom}; ${data.watch.leftOut} checks by our own watch left out`);
})().catch((e) => { console.error("FAILED: " + e.message); process.exit(1); });
