/**
 * folder-list.js — the Gonka Host Skill's list of its own files, and what GNOT publishes from it.
 *
 * Two lists, both made here so that the build, the release and the checks agree:
 *
 *   program/files.json   inside the folder: every file but the list itself, each with its fingerprint (SHA-256).
 *   the published list   the `folder` section of manifest.json: GNOT's own files (everything outside the outside
 *                        packages in program/node_modules), each with its fingerprint and where it sits on GitHub.
 *
 * `gnot update` (folder/program/gnot.js) reads the published list, takes the files that changed, and through the newer
 * copy's own program/files.json (one of those files) brings the outside packages along and puts aside what is no
 * longer part of the Skill. The published list stays short that way, and it names only plain file names: the copies
 * people already have refuse a list with any other kind of name in it (a package folder that starts with @, say).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const OWN_LIST = "program/files.json";
const PACKAGES = "program/node_modules/";
// What every copy of the Skill takes as a file name in the published list (the rule in the copies of 1.9.2 and before).
const PLAIN = /^[\w.\-/]{1,200}$/;
const sha256Of = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Every file of a folder as people get it (never its my-node), with fingerprint and size. */
function listFolder(dir) {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const a = path.join(d, e.name); if (d === dir && (e.name === "my-node" || e.name === ".git")) continue; if (e.isDirectory()) walk(a); else files.push(a); } };
  walk(dir);
  return files.map((f) => ({ path: path.relative(dir, f).split(path.sep).join("/"), sha256: sha256Of(f), bytes: fs.statSync(f).size })).sort(byPath);
}

/** Write the folder's own list of itself, and give back every file of the folder, the list among them. */
function writeOwnList(dir, version) {
  const own = path.join(dir, ...OWN_LIST.split("/"));
  fs.rmSync(own, { force: true });
  const inside = listFolder(dir);
  // one file to a line, so a change between two versions reads plainly
  fs.writeFileSync(own, `{"version":${JSON.stringify(version)},"files":[\n` + inside.map((f) => JSON.stringify({ path: f.path, sha256: f.sha256 })).join(",\n") + "\n]}\n");
  return listFolder(dir);
}

/**
 * The `folder` section GNOT publishes: its own files, each at one fixed commit of a repository of GNOT's on GitHub.
 *   list    every file of the folder ({ path, sha256 }), as the build wrote it
 *   repo    "owner/name" of the repository that holds the folder, commit: the 40-letter commit the files sit at
 */
function published(list, { version, asOf, notes, repo, commit }) {
  if (!/^gonkanetworkonboardinghub\/[\w.-]+$/.test(String(repo))) throw new Error("the folder's files must sit in one of GNOT's own repositories: " + repo);
  if (!/^[0-9a-f]{40}$/.test(String(commit))) throw new Error("the folder's files must sit at one fixed commit: " + commit);
  if (!list.some((f) => f.path === OWN_LIST)) throw new Error(`the folder has no ${OWN_LIST}: an update could not bring the outside packages along`);
  const own = list.filter((f) => !f.path.startsWith(PACKAGES));
  const odd = own.filter((f) => !PLAIN.test(f.path) || f.path.includes("..") || !/^[0-9a-f]{64}$/.test(f.sha256));
  if (odd.length) throw new Error("these files have names the copies people already have would refuse: " + odd.map((f) => f.path).join(", "));
  return {
    version, asOf, notes: notes || "",
    files: own.map((f) => ({ path: f.path, url: `https://raw.githubusercontent.com/${repo}/${commit}/${f.path}`, sha256: f.sha256 }))
  };
}

module.exports = { OWN_LIST, PACKAGES, PLAIN, listFolder, writeOwnList, published };
