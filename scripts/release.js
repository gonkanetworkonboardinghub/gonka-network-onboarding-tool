/**
 * release.js — cut a new version, build it for Windows and macOS, stage the upload.
 *
 *   node scripts/release.js 1.1.0 --notes="What changed" --mac
 *   node scripts/release.js 1.1.0 --notes="…" --mac --urgent   (open copies must update as soon as nothing runs)
 *   node scripts/release.js 1.1.0 --mac=path/to/zips  (Mac builds made elsewhere)
 *   (no --mac: Windows only; Mac users stay on their current release)
 *
 * With `--mac`, everything is built on GitHub: the source is committed and a
 * v<version> tag pushed, .github/workflows/build.yml builds and tests both
 * platforms, and this downloads the Mac zips and the Windows installer it
 * made, with the Gonka Host Skill's zip (the folder people hand to their own
 * AI, built from the same commit). GitHub also signs each of those files as built from that commit, so
 * anyone can check a download came from the public source. The same build puts the Skill's files, one by one, on the
 * branch "skill" of the source repo, and the list of them goes into manifest.json (`folder`): that is what a copy of
 * the folder brings itself up to date from (`gnot update`, folder/program/gnot.js; scripts/folder-list.js).
 * To check a download:
 *
 *   gh attestation verify <file> --repo gonkanetworkonboardinghub/gonka-network-onboarding-tool
 *
 * Without `--mac` the Windows installer is built on this machine instead, and
 * carries no such signature. Needs the GitHub CLI (`gh`), logged in.
 *
 * The apps are not code-signed: a trusted signature must carry a verified
 * legal name, and the publisher chose not to put one on it. People never
 * meet SmartScreen or Gatekeeper anyway, because nothing they run comes from
 * a browser download:
 *   - first install: the website's one-line command (install.ps1 on
 *     Windows, install.sh on macOS) fetches the build, checks its SHA-256
 *     and installs it;
 *   - every update after that: the app downloads, verifies and installs it
 *     itself (src/updater.js).
 * Both rely on manifest.json carrying the right URLs and hashes, which is
 * exactly what this script writes.
 *
 * Every release is required: minSupported is always the new version, so
 * every older copy is blocked until it updates (see src/update.js).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const RELEASE_BASE = process.env.GONKA_RELEASE_BASE || "https://github.com/gonkanetworkonboardinghub/gonka-host-setup";
const LIVE_MANIFEST = "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-host-setup/main/manifest.json";
const MAC_WORKFLOW = "build.yml";
const SKILL_ZIP = "Gonka-Host-Skill.zip";   // one constant name: /releases/latest/download/<name> is the website's link
const SKILL_FILES = "skill-files.json";     // the build's list of the Skill's files, and the commit of the branch "skill" they sit at
// The GitHub CLI: on PATH, or where it was unpacked for this machine's user.
const GH = (() => {
  const local = path.join(process.env.LOCALAPPDATA || "", "Programs", "gh", "bin", "gh.exe");
  return fs.existsSync(local) ? local : "gh";
})();

const version = process.argv[2];
const notes = (process.argv.find((a) => a.startsWith("--notes=")) || "").replace("--notes=", "");
const macArg = process.argv.find((a) => a === "--mac" || a.startsWith("--mac="));
// Urgent: copies that are open update as soon as nothing is running, not just at
// their next opening. Only for a release an older version must not keep running with.
const urgent = process.argv.includes("--urgent");

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Usage: node scripts/release.js <x.y.z> [--notes="..."] [--mac | --mac=<dir>]');
  process.exit(1);
}

// Never cut a release on an Electron that no longer gets security fixes.
if (!process.argv.includes("--allow-old-electron")) {
  try {
    execFileSync(process.execPath, [path.join(__dirname, "check-electron.js")], { cwd: root, stdio: "inherit" });
  } catch (_) {
    console.error("\nStopping: the release would ship known holes. Add --allow-old-electron to do it anyway.");
    process.exit(1);
  }
}

// Never cut a release that no longer fits the live Gonka network. 1.3.9 went
// out two days after the chain's v0.2.16 upgrade had broken the grant step,
// because nothing looked. Exit code 2 means the chain could not be reached,
// which is not a reason to block a release.
if (!process.argv.includes("--allow-chain-mismatch")) {
  try {
    execFileSync(process.execPath, [path.join(__dirname, "check-chain.js")], { cwd: root, stdio: "inherit" });
  } catch (e) {
    if (e.status === 1) {
      console.error("\nStopping: Gonka Host Setup would not work on the live network. Add --allow-chain-mismatch to release anyway.");
      process.exit(1);
    }
  }
}

const sha256Of = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The mac block currently published, so a Windows-only release doesn't drop it. */
async function publishedMacBlock() {
  try {
    const res = await fetch(LIVE_MANIFEST, { signal: AbortSignal.timeout(10000) });
    if (res.ok) return ((await res.json()).app || {}).mac || null;
  } catch (_) {}
  try { return (JSON.parse(fs.readFileSync(path.join(root, "website", "manifest.json"), "utf8")).app || {}).mac || null; } catch (_) {}
  return null;
}

/**
 * Everything the published manifest carries besides the release block.
 *
 * The manifest is two things at once: which version is current, and settings
 * that can be changed without shipping a new app (knowledge.js `overridable`).
 * Rebuilding it from scratch each release would quietly drop those settings —
 * it nearly dropped the address the app sends its usage totals to, which would
 * have broken the counting for everyone with nobody noticing.
 */
async function publishedSettings() {
  const strip = (m) => { const { app: _app, ...rest } = m || {}; return rest; };
  try {
    const res = await fetch(LIVE_MANIFEST, { signal: AbortSignal.timeout(10000) });
    if (res.ok) return strip(await res.json());
  } catch (_) {}
  try { return strip(JSON.parse(fs.readFileSync(path.join(root, "website", "manifest.json"), "utf8"))); } catch (_) {}
  return {};
}

/** Commit, tag, push; wait for the build; download what it made and signed. */
async function buildOnGitHub() {
  try { sh(GH, ["auth", "status"]); } catch (_) {
    throw new Error("--mac needs the GitHub CLI, logged in (gh auth login).");
  }
  if (!fs.existsSync(path.join(root, ".git"))) throw new Error("--mac needs this folder to be the git repo that GitHub builds from.");
  const tag = `v${version}`;
  sh("git", ["add", "-A"]);
  try { sh("git", ["commit", "-m", `Release ${tag}`]); } catch (_) { /* nothing new to commit */ }
  const commit = sh("git", ["rev-parse", "HEAD"]);
  // To the public main branch, whatever this working copy's own branch is called. Not forced: it is refused
  // unless this commit follows what is public now.
  sh("git", ["push", "origin", "HEAD:refs/heads/main"]);
  sh("git", ["tag", "-f", tag]);
  sh("git", ["push", "-f", "origin", tag]);
  console.log(`pushed ${commit.slice(0, 7)} as ${tag}; waiting for the Mac build to start…`);

  let runId = null;
  for (let i = 0; i < 40 && !runId; i++) {
    await sleep(6000);
    const runs = JSON.parse(sh(GH, ["run", "list", "--workflow", MAC_WORKFLOW, "--limit", "10", "--json", "databaseId,headSha,createdAt"]));
    const mine = runs.filter((r) => r.headSha === commit).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (mine) runId = mine.databaseId;
  }
  if (!runId) throw new Error("The build never started on GitHub. Check the Actions tab of the source repo.");
  console.log(`Build running (run ${runId}) — usually 15–25 minutes for both platforms…`);
  const code = await new Promise((resolve) => {
    require("child_process").spawn(GH, ["run", "watch", String(runId), "--exit-status", "--interval", "30"], { cwd: root, stdio: "ignore" })
      .on("exit", resolve).on("error", () => resolve(1));
  });
  if (code !== 0) throw new Error(`The GitHub build failed. See: gh run view ${runId} --log-failed`);
  console.log("Both platforms and the Gonka Host Skill built and passed their checks on GitHub.");
  const out = {};
  // "skill-build" holds the Gonka Host Skill's zip (the folder people hand to their own AI): it ships with every
  // release, under one constant name, so the website's link to it never changes.
  for (const [key, artifact] of [["macDir", "mac-build"], ["winDir", "windows-build"], ["skillDir", "skill-build"]]) {
    const dir = path.join(root, "dist", `${artifact}-${version}`);
    fs.rmSync(dir, { recursive: true, force: true });
    sh(GH, ["run", "download", String(runId), "-n", artifact, "-D", dir]);
    out[key] = dir;
  }
  // "skill-files" is the list of the Skill's files as they sit on the branch "skill". The job that makes it may fail
  // without stopping a release (build.yml): then there is no list, and this release says so below.
  out.filesDir = path.join(root, "dist", `skill-files-${version}`);
  fs.rmSync(out.filesDir, { recursive: true, force: true });
  try { sh(GH, ["run", "download", String(runId), "-n", "skill-files", "-D", out.filesDir]); } catch (_) { out.filesDir = null; }
  return out;
}

(async () => {
  const pkgPath = path.join(root, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const previous = { version: pkg.version, released: pkg.gonkaReleased };
  const restore = () => {
    pkg.version = previous.version;
    if (previous.released) pkg.gonkaReleased = previous.released; else delete pkg.gonkaReleased;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  };
  pkg.version = version;
  // The date the app shows in its version line. A re-run of the same version keeps the first date.
  if (previous.version !== version || !pkg.gonkaReleased) pkg.gonkaReleased = today();
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  console.log(`version ${previous.version} -> ${version} (released ${pkg.gonkaReleased})`);

  // With --mac, GitHub builds both platforms and signs what it built. Without
  // it, Windows is built here and the Mac zips come from wherever --mac=<dir>
  // points (or the last release's Mac files stay live).
  let macDir = null, winDir = null, skillDir = null, filesDir = null;
  if (macArg === "--mac") {
    try { ({ macDir, winDir, skillDir, filesDir } = await buildOnGitHub()); }
    catch (e) {
      restore();
      console.error("\nTHE GITHUB BUILD FAILED — version restored to " + previous.version + ". Nothing was staged.\n" + e.message);
      process.exit(1);
    }
  } else {
    if (macArg) macDir = path.resolve(macArg.slice("--mac=".length));
    const { build, Platform } = require("electron-builder");
    try {
      // A copy: electron-builder may annotate the config it's given, and pkg is
      // written back to package.json below.
      const config = JSON.parse(JSON.stringify(pkg.build || {}));
      await build({ targets: Platform.WINDOWS.createTarget(), config, publish: "never", projectDir: root });
    } catch (e) {
      restore();
      console.error("\nWINDOWS BUILD FAILED — version restored to " + previous.version + ".\n" + (e && e.message ? e.message : e));
      process.exit(1);
    }
  }

  const dist = winDir || path.join(root, "dist");
  const exe = fs.readdirSync(dist).find((f) => f.endsWith(`${version}.exe`) && !f.includes("__uninstaller"));
  if (!exe) {
    console.error(`Built installer not found in ${path.relative(root, dist) || "dist"}/ — did the build fail?`);
    process.exit(1);
  }
  const exePath = path.join(dist, exe);
  const sha256 = sha256Of(exePath);

  // Two names for the same Windows file. The versioned one is what the app and
  // install.ps1 download — it never changes once published, so it always
  // matches the manifest's checksum. The constant one is served by GitHub at
  // /releases/latest/download/<name>, so the website's direct link never changes.
  const constName = "Gonka-Network-Onboarding-Tool.exe";
  const fileName = exe.replace(/\s+/g, "-");   // GitHub turns spaces into dots
  const tag = `v${version}`;
  const download = (name) => `${RELEASE_BASE}/releases/download/${tag}/${name}`;

  const manifest = {
    ...(await publishedSettings()),
    app: {
      latest: version,
      minSupported: version,   // every update is required
      url: `${RELEASE_BASE}/releases/latest/download/${constName}`,
      installer: download(fileName),
      sha256,
      notes: notes || "",
      ...(urgent ? { urgent: true } : {})
    }
  };

  const macZips = [];
  if (macDir) {
    const mac = { latest: version, minSupported: version, notes: notes || "" };
    for (const arch of ["arm64", "x64"]) {
      const name = `Gonka-Network-Onboarding-Tool-${version}-mac-${arch}.zip`;
      const file = path.join(macDir, name);
      if (!fs.existsSync(file)) {
        restore();
        console.error(`Mac build is missing ${name} in ${macDir}. Nothing was staged.`);
        process.exit(1);
      }
      mac[arch] = { url: download(name), sha256: sha256Of(file) };
      macZips.push(file);
    }
    manifest.app.mac = mac;
  } else {
    const prior = await publishedMacBlock();
    if (prior) manifest.app.mac = prior;
  }

  // The Gonka Host Skill's own files, each at the commit the build put them at: what a copy of the folder brings
  // itself up to date from. Without a list from this build, whatever list is live stays (an earlier version's, or
  // none), and copies of the folder are told to get the zip again.
  const skillFiles = filesDir && fs.existsSync(path.join(filesDir, SKILL_FILES)) ? path.join(filesDir, SKILL_FILES) : null;
  if (skillFiles) {
    const made = JSON.parse(fs.readFileSync(skillFiles, "utf8"));
    try {
      if (made.version !== version) throw new Error(`the build's list is of version ${made.version}`);
      manifest.folder = require("./folder-list").published(made.files, { version, asOf: made.asOf, notes: notes || "", repo: made.repo, commit: made.commit });
    } catch (e) {
      restore();
      console.error("The list of the Gonka Host Skill's files cannot be published: " + e.message + "\nNothing was staged.");
      process.exit(1);
    }
  }

  pkg.gonkaMinSupported = manifest.app.minSupported;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

  const web = path.join(root, "website");
  fs.mkdirSync(web, { recursive: true });
  // Clear out the previous release's builds so the folder only ever holds
  // what needs uploading now.
  for (const f of fs.readdirSync(web)) {
    if (/^(Gonka-Host-Setup|Gonka-Network-Onboarding-Tool)(-Setup-.*\.exe|-.*-mac-.*\.zip|\.exe)$/.test(f) || f === SKILL_ZIP || f === SKILL_FILES) fs.rmSync(path.join(web, f));
  }
  fs.copyFileSync(exePath, path.join(web, fileName));
  fs.copyFileSync(exePath, path.join(web, constName));
  for (const z of macZips) fs.copyFileSync(z, path.join(web, path.basename(z)));
  // The Gonka Host Skill's zip, as GitHub built and signed it. A build made on this machine has none: publish.js
  // then refuses to publish, because the website's link to the folder would stop working.
  const skillZip = skillDir ? path.join(skillDir, SKILL_ZIP) : null;
  if (skillZip && !fs.existsSync(skillZip)) {
    restore();
    console.error(`The GitHub build is missing ${SKILL_ZIP}. Nothing further was staged.`);
    process.exit(1);
  }
  if (skillZip) fs.copyFileSync(skillZip, path.join(web, SKILL_ZIP));
  // The build's own list, as GitHub signed it: publish.js checks the manifest's list against it. It is not uploaded.
  if (skillFiles) fs.copyFileSync(skillFiles, path.join(web, SKILL_FILES));
  fs.writeFileSync(path.join(web, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  fs.copyFileSync(path.join(root, "scripts", "install.ps1"), path.join(web, "install.ps1"));
  fs.copyFileSync(path.join(root, "scripts", "install.sh"), path.join(web, "install.sh"));

  console.log("\n────────────────────────────────────────────────────────");
  console.log(`release ${version}   Windows ${(fs.statSync(exePath).size / 1e6).toFixed(1)} MB   sha256 ${sha256}`);
  console.log(winDir ? "              built and signed by GitHub from this commit" : "              built on this machine (no GitHub signature)");
  const carried = Object.keys(manifest).filter((k) => k !== "app");
  if (carried.length) console.log(`              settings carried over: ${carried.join(", ")}`);
  for (const z of macZips) console.log(`              ${path.basename(z)}   ${(fs.statSync(z).size / 1e6).toFixed(1)} MB`);
  if (skillZip) console.log(`              ${SKILL_ZIP}   ${(fs.statSync(skillZip).size / 1e6).toFixed(1)} MB   (the Gonka Host Skill)`);
  else console.log(`              (no ${SKILL_ZIP}: it is built on GitHub, with --mac)`);
  if (skillFiles) console.log(`              the Skill's files: ${manifest.folder.files.length} of GNOT's own, listed at ${manifest.folder.files[0].url.split("/").slice(3, 6).join("/").slice(0, 80)} (copies of the folder bring themselves up to date)`);
  else if (skillZip) console.log("              NO LIST OF THE SKILL'S FILES from this build (the job \"skill-files\" failed: see the run on GitHub)." +
    (manifest.folder ? ` The list of ${manifest.folder.version} stays.` : "") + "\n              Copies of the folder will be told to get the zip again. Nothing else is held up.");
  if (!macDir) console.log("              (Windows only — Mac users keep " + ((manifest.app.mac && manifest.app.mac.latest) || "no Mac release") + ")");
  console.log("\nSTAGED FOR UPLOAD in website/ — in this order:");
  console.log(`  1. GitHub → Releases → new release, tag EXACTLY ${tag}, attach:`);
  console.log(`       ${fileName}`);
  console.log(`       ${constName}`);
  for (const z of macZips) console.log(`       ${path.basename(z)}`);
  if (skillZip) console.log(`       ${SKILL_ZIP}`);
  console.log("  2. GitHub → Code tab → upload manifest.json, install.ps1 and install.sh");
  console.log("     (always all three; an unchanged file is simply skipped by GitHub).");
  console.log("  Step 2 goes live the moment it's committed, so do it after step 1.");
  console.log("\nRequired update: every older copy is blocked until it updates to " + version + ".");
  console.log("────────────────────────────────────────────────────────");
})();
