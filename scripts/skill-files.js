/**
 * skill-files.js — the two small steps the release build needs to put the Gonka Host Skill's files on GitHub one by
 * one (.github/workflows/build.yml, job "skill-files"), where a copy's own `gnot update` fetches them.
 *
 *   node scripts/skill-files.js same <folder> <folder-files.json> [--but=a,b]
 *       Is <folder> exactly what the build listed: the same files, each with the same fingerprint? Ends with 1 if not.
 *       --but names files the folder may hold besides (what the branch adds: its README and .gitattributes).
 *
 *   node scripts/skill-files.js write <folder-files.json> <owner/repo> <commit> <source commit> <out.json>
 *       The build's list with where the files now sit: the list scripts/release.js publishes from.
 */
const fs = require("fs");
const L = require("./folder-list");

const [what, ...rest] = process.argv.slice(2);
const args = rest.filter((a) => !a.startsWith("--"));
const but = ((rest.find((a) => a.startsWith("--but=")) || "").slice(6)).split(",").filter(Boolean);
const die = (msg) => { console.error("skill-files: " + msg); process.exit(1); };

if (what === "same") {
  const [dir, listFile] = args;
  if (!listFile) die("usage: same <folder> <folder-files.json> [--but=a,b]");
  const want = JSON.parse(fs.readFileSync(listFile, "utf8")).files;
  const have = L.listFolder(dir).filter((f) => !but.includes(f.path));
  const w = new Map(want.map((f) => [f.path, f.sha256])), h = new Map(have.map((f) => [f.path, f.sha256]));
  const missing = [...w.keys()].filter((p) => !h.has(p)), extra = [...h.keys()].filter((p) => !w.has(p)), other = [...w.keys()].filter((p) => h.has(p) && h.get(p) !== w.get(p));
  if (missing.length || extra.length || other.length) {
    die(`${dir} is not the folder the build listed.` + (missing.length ? `\n  missing: ${missing.join(", ")}` : "") + (extra.length ? `\n  not in the list: ${extra.join(", ")}` : "") + (other.length ? `\n  not the same bytes: ${other.join(", ")}` : ""));
  }
  console.log(`${want.length} files, each the one the build listed.`);
} else if (what === "write") {
  const [listFile, repo, commit, source, outFile] = args;
  if (!outFile) die("usage: write <folder-files.json> <owner/repo> <commit> <source commit> <out.json>");
  const list = JSON.parse(fs.readFileSync(listFile, "utf8"));
  // made here once, so a list that could not be published stops the build and not the release
  const pub = L.published(list.files, { version: list.version, asOf: list.asOf, repo, commit });
  fs.writeFileSync(outFile, JSON.stringify({ version: list.version, asOf: list.asOf, repo, commit, source, files: list.files }, null, 2) + "\n");
  console.log(`${list.files.length} files of the Gonka Host Skill ${list.version} sit at ${repo}@${commit.slice(0, 12)}; ${pub.files.length} of them are GNOT's own and go in the published list.`);
} else die("usage: same | write (see the top of this file)");
