/**
 * check-stats-snapshot.js: do the download figures leave out our own checks?
 *
 *   node scripts/check-stats-snapshot.js
 *
 * No network. Our downloads watch asks GitHub for every published file a few
 * times a day, and GitHub counts each ask as a download. The figures must
 * never show those as people: this tries scripts/stats-snapshot.js on made-up
 * lists of releases and made-up tallies.
 */
"use strict";
const { figures, askedByUs, minutesToSettle, SETTLE_MINUTES } = require("./stats-snapshot.js");

let passed = 0, failed = 0;
const ok = (cond, what, seen) => {
  if (cond) { passed++; console.log("  ok  " + what); }
  else { failed++; console.log("  NO  " + what + (seen !== undefined ? "\n        saw: " + JSON.stringify(seen).slice(0, 500) : "")); }
};

const asset = (name, download_count) => ({ name, download_count });
const release = (v, published, counts) => ({
  tag_name: "v" + v, draft: false, published_at: published,
  assets: [
    asset(`Gonka-Network-Onboarding-Tool-Setup-${v}.exe`, counts.setup),
    asset("Gonka-Network-Onboarding-Tool.exe", counts.plain),
    asset(`Gonka-Network-Onboarding-Tool-${v}-mac-arm64.zip`, counts.arm),
    asset(`Gonka-Network-Onboarding-Tool-${v}-mac-x64.zip`, counts.x64),
    asset("Gonka-Host-Skill.zip", counts.skill || 0)
  ]
});
const names = (v) => ({
  setup: `Gonka-Network-Onboarding-Tool-Setup-${v}.exe`, plain: "Gonka-Network-Onboarding-Tool.exe",
  arm: `Gonka-Network-Onboarding-Tool-${v}-mac-arm64.zip`, x64: `Gonka-Network-Onboarding-Tool-${v}-mac-x64.zip`, skill: "Gonka-Host-Skill.zip"
});
const version = (data, v) => data.versions.find((x) => x.version === v);

// Two versions. 9.9.9 is the one the watch has been checking; 9.9.8 came before the watch.
const RELEASES = [
  release("9.9.9", "2026-12-11T00:00:00Z", { setup: 10, plain: 7, arm: 6, x64: 5, skill: 9 }),
  release("9.9.8", "2026-12-01T00:00:00Z", { setup: 4, plain: 2, arm: 1, x64: 1 })
];
const N = names("9.9.9");

console.log("\nWithout a tally the figures are GitHub's own");
let d = figures(RELEASES, { versions: {} });
let v = version(d, "9.9.9");
ok(v.updates === 10 && v.installs === 7 && v.mac === 11 && v.downloads === 28 && v.watchLeftOut === undefined, "nothing asked by us: every count is as GitHub gives it", v);
ok(d.totals.downloads === 36 && d.exact.installs === 9 && d.exact.updates === 14 && d.watch.leftOut === 0, "and so are the sums", [d.totals, d.exact, d.watch]);

console.log("\nThe watch's checks are taken off");
const TALLY = {
  since: "2026-12-13",
  versions: {
    "9.9.9": {
      byHand: { note: "tests by hand", asks: { [N.setup]: 3, [N.plain]: 3, [N.arm]: 5, [N.x64]: 0 } },
      runs: 4,
      asks: { [N.setup]: 4, [N.plain]: 4, [N.arm]: 4, [N.x64]: 4, [N.skill]: 4 }
    }
  }
};
d = figures(RELEASES, TALLY);
v = version(d, "9.9.9");
ok(askedByUs(TALLY, "9.9.9", N.setup) === 7 && askedByUs(TALLY, "9.9.9", N.x64) === 4 && askedByUs(TALLY, "9.9.8", N.plain) === 0, "what we asked is the watch's runs plus the tests by hand, for that version only");
ok(v.updates === 3, "10 counted for the versioned installer, 7 of them ours: 3 updates by others", v);
ok(v.installs === 0, "7 counted for the install command's file, 7 of them ours: no install is shown", v);
ok(v.mac === 1, "Mac: 6 counted with 9 asked is nothing (never less than nothing), 5 counted with 4 asked is 1", v);
ok(v.watchLeftOut === 7 + 7 + 6 + 4 && v.downloads === 4, "it says how many it left out for the version: 24", v);
ok(d.watch.leftOut === 24 && d.watch.since === "2026-12-13" && /watch-data\/asks\.json$/.test(d.watch.tally), "and in all, with where the tally is", d.watch);
const old = version(d, "9.9.8");
ok(old.updates === 4 && old.installs === 2 && old.mac === 2 && old.watchLeftOut === undefined, "a version the watch never asked for keeps every count, though its file has the same name", old);
ok(d.totals.downloads === 4 + 8 && d.exact.installs === 2 && d.exact.updates === 7 && d.totals.mac === 3, "the sums are made from what is left", [d.totals, d.exact]);
ok(d.byOthers.downloads === 12 - 2 && d.computers.atMost === 10, "and so is everything worked out from the sums", [d.byOthers, d.computers]);
ok(/Our own downloads watch/.test(d.note) && /taken off/.test(d.note), "the note under the figures says that the watch is taken off");

console.log("\nOdd tallies do no harm");
d = figures(RELEASES, { versions: { "9.9.9": { asks: { [N.setup]: "x", [N.plain]: -5, [N.arm]: 2.9 } } } });
v = version(d, "9.9.9");
ok(v.updates === 10 && v.installs === 7 && v.mac === 6 - 2 + 5, "a count that is not a whole number above zero takes nothing off, or only its whole part", v);
d = figures(RELEASES, null);
ok(version(d, "9.9.9").downloads === 28 && d.watch.leftOut === 0 && d.watch.since === null, "no tally at all leaves GitHub's counts as they are (the program itself refuses to write then)");

console.log("\nThe figures wait until GitHub has counted the last check");
{
  const now = Date.parse("2026-12-14T00:00:00Z");
  const checked = (minutesAgo) => ({ versions: {}, last: { at: new Date(now - minutesAgo * 60000).toISOString() } });
  ok(SETTLE_MINUTES === 30 && minutesToSettle(checked(3), now) === 27, "the watch checked 3 minutes ago: no new figures for another 27 minutes", minutesToSettle(checked(3), now));
  ok(minutesToSettle(checked(29.5), now) === 1 && minutesToSettle(checked(30), now) === 0 && minutesToSettle(checked(500), now) === 0, "half an hour after the check they may be made again");
  ok(minutesToSettle({ versions: {} }, now) === 0 && minutesToSettle({ versions: {}, last: null }, now) === 0 && minutesToSettle({ versions: {}, last: { at: "nonsense" } }, now) === 0, "a tally with no last check does not hold the figures back");
  ok(minutesToSettle(checked(-600), now) === 0, "nor does one dated in the future");
}

console.log("\nWhat was taken off before the watch existed still is");
d = figures([{ tag_name: "v1.0.2", draft: false, published_at: "2026-09-10T00:00:00Z", assets: [asset("Gonka-Host-Setup-Setup-1.0.2.exe", 20)] }], { versions: {} });
v = version(d, "1.0.2");
ok(v.windows === 3 && v.robotLeftOut === 17, "the test robot's 17 downloads of 1.0.2 are still left out", v);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
