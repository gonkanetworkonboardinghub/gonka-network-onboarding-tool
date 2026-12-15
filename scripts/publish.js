/**
 * publish.js — put the release staged in website/ live on the public repo.
 *
 *   node scripts/publish.js            → shows what would be published; changes nothing
 *   node scripts/publish.js --confirm  → publishes it
 *
 * Publishing, in this order:
 *   1. GitHub release v<version> on the public repo, with the Windows
 *      installer (twice: versioned + constant name), the Mac zips, and the
 *      Gonka Host Skill's zip (the folder people hand to their own AI);
 *   2. install.ps1, install.sh and README.md in the repo root;
 *   3. manifest.json — LAST, because the moment it changes every copy of the
 *      app and every install command starts using the new version. It also
 *      carries the list of the Gonka Host Skill's own files (`folder`), which
 *      a copy of the folder brings itself up to date from: before it goes
 *      live, that list is checked against the build's own signed list and
 *      against what the branch "skill" of the source repo really holds.
 * Every build's SHA-256 is checked against the manifest before upload and
 * against GitHub's own digest after, so a wrong or truncated file never goes
 * live. Each build must also carry GitHub's signature saying it was built by
 * the source repo's workflow from a real commit (build provenance); anyone can
 * check the same thing on a download with:
 *
 *   gh attestation verify <file> --repo gonkanetworkonboardinghub/gonka-network-onboarding-tool
 *
 * A build made on this machine has no such signature, so publishing it needs
 * --allow-unverified, and then nobody can prove where it came from.
 * Needs the GitHub CLI, logged in with write access to the public repo.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const web = path.join(root, "website");
const REPO = process.env.GONKA_PUBLIC_REPO || "gonkanetworkonboardinghub/gonka-host-setup";
const SOURCE_REPO = process.env.GONKA_SOURCE_REPO || "gonkanetworkonboardinghub/gonka-network-onboarding-tool";
const confirm = process.argv.includes("--confirm");
const allowUnverified = process.argv.includes("--allow-unverified");
const GH = (() => {
  const local = path.join(process.env.LOCALAPPDATA || "", "Programs", "gh", "bin", "gh.exe");
  return fs.existsSync(local) ? local : "gh";
})();
const gh = (args, input) => execFileSync(GH, args, { cwd: root, encoding: "utf8", input, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();
const sha256Of = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const die = (msg) => { console.error("\n" + msg + "\nNothing further was published."); process.exit(1); };
const K = require("../src/knowledge");
const L = require("./folder-list");

const manifest = JSON.parse(fs.readFileSync(path.join(web, "manifest.json"), "utf8"));
const app = manifest.app || {};
const version = app.latest;
if (!version) die("website/manifest.json has no app.latest — run scripts/release.js first.");
const tag = `v${version}`;

// The builds, each with the hash the manifest promises for it.
const builds = [
  { file: `Gonka-Network-Onboarding-Tool-Setup-${version}.exe`, sha: app.sha256 },
  { file: "Gonka-Network-Onboarding-Tool.exe", sha: app.sha256 }
];
const mac = app.mac && app.mac.latest === version ? app.mac : null;
if (mac) {
  for (const arch of ["arm64", "x64"]) builds.push({ file: `Gonka-Network-Onboarding-Tool-${version}-mac-${arch}.zip`, sha: mac[arch].sha256 });
}
for (const b of builds) {
  const p = path.join(web, b.file);
  if (!fs.existsSync(p)) die(`Missing website/${b.file}.`);
  if (sha256Of(p) !== b.sha) die(`website/${b.file} doesn't match the SHA-256 in manifest.json.`);
}
// GitHub's signature on each build: it says which repo, workflow and commit
// made this exact file. The two Windows files are the same bytes, so one check
// covers both.
const verified = {};
for (const b of builds) {
  if (verified[b.sha] !== undefined) continue;
  try {
    gh(["attestation", "verify", path.join(web, b.file), "--repo", SOURCE_REPO]);
    verified[b.sha] = true;
  } catch (e) {
    verified[b.sha] = false;
    const why = (e.stderr || e.stdout || "").toString().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 200);
    if (!allowUnverified) {
      die(`${b.file} has no valid GitHub build signature, so nobody could check where it came from.\n` +
        `  ${why}\n` +
        "  Builds made with `node scripts/release.js <version> --mac` are built and signed on GitHub.\n" +
        "  To publish this one anyway: add --allow-unverified.");
    }
  }
}

// The Gonka Host Skill's zip. It has one constant name, and the website links to
// /releases/latest/download/<that name>: a release without it would break that
// link for everyone, and a folder of the version before would have nowhere to
// get its newer copy from. So a release that would drop it is refused. The
// manifest promises no hash for it; GitHub's signature says where it was built.
const SKILL_ZIP = "Gonka-Host-Skill.zip";
const skillPath = path.join(web, SKILL_ZIP);
const hasSkill = fs.existsSync(skillPath);
let skillVerified = false;
if (hasSkill) {
  try { gh(["attestation", "verify", skillPath, "--repo", SOURCE_REPO]); skillVerified = true; }
  catch (e) {
    const why = (e.stderr || e.stdout || "").toString().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 200);
    if (!allowUnverified) {
      die(`${SKILL_ZIP} has no valid GitHub build signature, so nobody could check where it came from.\n` +
        `  ${why}\n` +
        "  `node scripts/release.js <version> --mac` has GitHub build and sign it.\n" +
        "  To publish this one anyway: add --allow-unverified.");
    }
  }
} else if (!process.argv.includes("--no-skill")) {
  let liveHasIt = false;
  try { liveHasIt = JSON.parse(gh(["api", `repos/${REPO}/releases/latest`, "--jq", "[.assets[].name]"])).includes(SKILL_ZIP); } catch (_) { /* nothing published yet */ }
  if (liveHasIt) {
    die(`The release that is live carries ${SKILL_ZIP} (the Gonka Host Skill), and website/ has none for this one.\n` +
      "  The website's download link for the folder would stop working.\n" +
      "  `node scripts/release.js <version> --mac` has GitHub build it; or pass --no-skill if dropping it is the point.");
  }
}

// The Gonka Host Skill's own files (the manifest's `folder` section): what a copy of the folder fetches when it brings
// itself up to date. A copy checks every file against the fingerprint in this list, so a wrong list cannot put a wrong
// file on anyone's computer; it would only make updates fail. That is still checked here, before the list goes live:
//   - it is exactly the list GitHub's build made and signed (website/skill-files.json);
//   - every entry is one the installed copies take (the Skill's own check of what GNOT publishes);
//   - the source repo really holds every file, at its size, at that commit, and the commit is on the branch "skill".
const SKILL_FILES = "skill-files.json";
const folder = manifest.folder || null;
const folderIsNew = !!(folder && folder.version === version);
let folderVerified = false, folderAt = "";
if (folderIsNew) {
  const listPath = path.join(web, SKILL_FILES);
  if (!fs.existsSync(listPath)) die(`manifest.json lists the Gonka Host Skill's files for ${version}, and website/${SKILL_FILES} (the build's own list) is missing.\n  \`node scripts/release.js <version> --mac\` stages both.`);
  const made = JSON.parse(fs.readFileSync(listPath, "utf8"));
  if (made.repo !== SOURCE_REPO) die(`The Skill's files are listed at ${made.repo}, not at the source repo (${SOURCE_REPO}).`);
  let want;
  try { want = L.published(made.files, { version, asOf: made.asOf, repo: made.repo, commit: made.commit }); } catch (e) { die("The build's list of the Skill's files cannot be published: " + e.message); }
  if (made.version !== version || JSON.stringify(want.files) !== JSON.stringify(folder.files)) die("The list of the Skill's files in manifest.json is not the one the build made (website/" + SKILL_FILES + ").");
  const took = (K._internal.acceptRemote({ folder }) || {}).folder || {};
  if (!Array.isArray(took.files) || JSON.stringify(took.files) !== JSON.stringify(folder.files)) die("A copy of the folder would not take the list of the Skill's files as it stands in manifest.json (acceptRemote in src/knowledge.js).");
  try { gh(["attestation", "verify", listPath, "--repo", SOURCE_REPO]); folderVerified = true; }
  catch (e) {
    const why = (e.stderr || e.stdout || "").toString().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 200);
    if (!allowUnverified) die(`${SKILL_FILES} has no valid GitHub build signature, so nobody could check where the list of the Skill's files came from.\n  ${why}\n  To publish anyway: add --allow-unverified.`);
  }
  let tree;
  try { tree = JSON.parse(gh(["api", `repos/${made.repo}/git/trees/${made.commit}?recursive=1`])); } catch (e) { die(`GitHub does not show the commit the Skill's files are listed at (${made.commit}).`); }
  if (tree.truncated) die("GitHub gave only part of the Skill's files at that commit, so they cannot be checked.");
  const held = new Map(tree.tree.filter((t) => t.type === "blob").map((t) => [t.path, t.size]));
  const off = made.files.filter((f) => held.get(f.path) !== f.bytes).map((f) => f.path);
  if (off.length) die(`The branch does not hold these files of the Skill as the build listed them: ${off.slice(0, 8).join(", ")}${off.length > 8 ? ` and ${off.length - 8} more` : ""}.`);
  let where = "";
  try { where = gh(["api", `repos/${made.repo}/compare/${made.commit}...skill`, "--jq", ".status"]); } catch (_) { /* said below */ }
  if (!["identical", "ahead"].includes(where)) die(`The commit the Skill's files are listed at (${made.commit.slice(0, 12)}) is not on the branch "skill" of ${made.repo}, so GitHub may stop serving it.`);
  folderAt = `${made.repo}@${made.commit.slice(0, 12)}`;
}

// Last line of defence for the settings the manifest carries besides the
// release block. Publishing a manifest that has lost one would silently turn
// off whatever it controls — for every copy of the app, at once.
const liveSettings = (() => {
  try {
    const encoded = gh(["api", `repos/${REPO}/contents/manifest.json`, "--jq", ".content"]).replace(/\s/g, "");
    const { app: _app, ...rest } = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    return rest;
  } catch (_) { return {}; }   // nothing published yet
})();
const { app: _newApp, ...newSettings } = manifest;
const dropped = Object.keys(liveSettings).filter((k) => !(k in newSettings));
if (dropped.length && !process.argv.includes("--drop-settings")) {
  die(`The manifest about to be published has lost ${dropped.length === 1 ? "a setting" : "settings"} that is live right now: ${dropped.join(", ")}.\n` +
    "  Whatever it controls would switch off for every copy of the app.\n" +
    "  Put it back in website/manifest.json, or pass --drop-settings if removing it is the point.");
}

const repoFiles = ["install.ps1", "install.sh", "README.md", "manifest.json"];   // manifest last
for (const f of repoFiles) if (!fs.existsSync(path.join(web, f))) die(`Missing website/${f}.`);

console.log(`Release ${tag} → github.com/${REPO}`);
for (const b of builds) console.log(`  release file  ${b.file}  (${(fs.statSync(path.join(web, b.file)).size / 1e6).toFixed(1)} MB, sha256 ok, ` +
  (verified[b.sha] ? "built and signed by GitHub" : "NOT SIGNED — built outside GitHub") + ")");
if (hasSkill) console.log(`  release file  ${SKILL_ZIP}  (${(fs.statSync(skillPath).size / 1e6).toFixed(1)} MB, the Gonka Host Skill, ` +
  (skillVerified ? "built and signed by GitHub" : "NOT SIGNED — built outside GitHub") + ")");
else console.log(`  (no ${SKILL_ZIP} in this release)`);
if (folderIsNew) console.log(`  the Skill's files  ${folder.files.length} of GNOT's own, listed in manifest.json at ${folderAt} (` + (folderVerified ? "the list built and signed by GitHub" : "THE LIST IS NOT SIGNED") + "; the branch holds every file)");
else console.log(folder ? `  the Skill's files  NO NEW LIST: manifest.json keeps the list of ${folder.version}. Copies of the folder will be told to get the zip again.`
  : "  the Skill's files  no list: copies of the folder do not bring themselves up to date, and are told to get the zip again.");
for (const f of repoFiles) console.log(`  repo file     ${f}`);
console.log(`  Windows: latest ${app.latest}, minSupported ${app.minSupported}` + (mac ? ` | Mac: latest ${mac.latest}${mac.minSupported ? ", minSupported " + mac.minSupported : ""}` : " | Mac: unchanged"));
if (!confirm) { console.log("\nDry run. Re-run with --confirm to publish."); process.exit(0); }

// 1. The release and its files. One file at a time, and only what GitHub does not hold already, so an upload that
// the connection cuts carries on at the file it stopped at when this is run again (2026-12-15: two tries in a row lost
// all five files, 510 MB, one to a stall and one to a dropped connection). A new release stays a draft, which nobody
// but the account sees, until every file is there and matches; only then is it made public.
const seen = () => { try { return JSON.parse(gh(["release", "view", tag, "--repo", REPO, "--json", "isDraft,assets"])); } catch (_) { return null; } };
const wanted = builds.map((b) => ({ file: path.join(web, b.file), name: b.file, sha: b.sha }));
if (hasSkill) wanted.push({ file: skillPath, name: SKILL_ZIP, sha: sha256Of(skillPath) });
const holds = (r, w) => !!r && (r.assets || []).some((x) => x.name === w.name && x.state === "uploaded" && x.digest === `sha256:${w.sha}`);
let rel = seen();
if (!rel) {
  console.log(`\nCreating release ${tag}, hidden until its ${wanted.length} files are there…`);
  gh(["release", "create", tag, "--draft", "--repo", REPO, "--title", `The Gonka Network Onboarding Tool ${version}`, "--notes", app.notes || `The Gonka Network Onboarding Tool ${version}`]);
  rel = seen();
  if (!rel) die(`Release ${tag} could not be made.`);
} else console.log(`\nRelease ${tag} exists${rel.isDraft ? " (not public yet)" : ""}: uploading what it lacks…`);
for (const w of wanted) {
  if (holds(rel, w)) { console.log(`  ${w.name}: GitHub holds it already`); continue; }
  let done = false;
  for (let go = 1; go <= 30 && !done; go++) {
    // a pause before another try, longer each time: a connection that is away for a minute must not use up every try
    if (go > 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(go - 1, 4) * 30000);
    let why = "";
    try { gh(["release", "upload", tag, w.file, "--repo", REPO, "--clobber"]); } catch (e) { why = String(e.stderr || e.message || "").split("\n").filter(Boolean)[0] || ""; }
    done = holds(seen(), w);
    if (!done) console.log(`  ${w.name}: try ${go} did not get through${why ? " (" + why.slice(0, 160) + ")" : ""}`);
  }
  if (!done) die(`${w.name} could not be uploaded in thirty tries. What GitHub holds stays; run this again to carry on.`);
  console.log(`  ${w.name}: uploaded`);
}
rel = seen();
for (const w of wanted) if (!holds(rel, w)) die(`GitHub's copy of ${w.name} doesn't match.`);
console.log("  all release files verified against GitHub's digests");
if (rel.isDraft) {
  gh(["release", "edit", tag, "--draft=false", "--latest", "--repo", REPO]);
  const out = seen();
  if (!out || out.isDraft) die(`Release ${tag} has its files, and could not be made public.`);
  console.log(`  release ${tag} is public`);
}

// 2 + 3. Repo files through the contents API (commits as the logged-in account).
for (const f of repoFiles) {
  const content = fs.readFileSync(path.join(web, f));
  let sha = null, same = false;
  try {
    const cur = JSON.parse(gh(["api", `repos/${REPO}/contents/${f}`, "--jq", "{sha, content}"]));
    sha = cur.sha;
    same = Buffer.from(cur.content.replace(/\s/g, ""), "base64").equals(content);
  } catch (_) { /* new file */ }
  if (same) { console.log(`  ${f} unchanged`); continue; }
  const body = JSON.stringify({ message: `${f} for ${tag}`, content: content.toString("base64"), ...(sha ? { sha } : {}) });
  gh(["api", "-X", "PUT", `repos/${REPO}/contents/${f}`, "--input", "-"], body);
  console.log(`  ${f} updated`);
}
console.log(`\nPublished ${tag}. The website's commands and every running copy now see ${version}.`);
