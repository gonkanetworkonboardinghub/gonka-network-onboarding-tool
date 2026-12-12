/**
 * build-folder.js — put the "Gonka Host Skill" folder (by GNOT) together, as people get it.
 *
 *   node scripts/build-folder.js <out-dir>
 *
 * The folder holds the documents (folder/docs), the small program
 * (folder/program) with the app's own engine beside it (src, and the Checkup's
 * wording from renderer/checkup.js), and the few outside packages the engine
 * needs, copied from node_modules so the folder runs with nothing to install
 * but Node itself. It also writes <out-dir>/../folder-files.json: every file
 * with its SHA-256, the list `gnot update` checks a download against once the
 * folder is published.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const out = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("Usage: node scripts/build-folder.js <out-dir>"); process.exit(1); }
if (fs.existsSync(out) && fs.readdirSync(out).some((n) => n !== "my-node")) {
  // never wipe what a person keeps: only a folder this script made before, and never its my-node
  if (!fs.existsSync(path.join(out, "program", "gnot.js"))) { console.error("That folder exists and is not a GNOT folder: " + out); process.exit(1); }
  for (const n of fs.readdirSync(out)) if (n !== "my-node") fs.rmSync(path.join(out, n), { recursive: true, force: true });
}
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
const copyDir = (from, to, skip = () => false) => {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (skip(a, e)) continue;
    if (e.isDirectory()) copyDir(a, b, skip); else copy(a, b);
  }
};

// the documents
for (const f of fs.readdirSync(path.join(root, "folder", "docs"))) copy(path.join(root, "folder", "docs", f), path.join(out, f));
copy(path.join(root, "folder", "docs", "AGENTS.md"), path.join(out, "CLAUDE.md"));          // Claude Code reads this name by itself

// the Checkup page wears the app's own styles: they are made again here whenever the app's sheets changed
{ const P = require("./make-page-style"); if (fs.readFileSync(P.TARGET, "utf8").replace(/\r\n/g, "\n") !== P.make()) { console.error("build-folder: folder/program/page-style.js is behind the app's sheets. Run: node scripts/make-page-style.js"); process.exit(1); } }

// the program and the engine
const prog = path.join(out, "program");
for (const f of fs.readdirSync(path.join(root, "folder", "program"))) if (/\.js$/.test(f)) copy(path.join(root, "folder", "program", f), path.join(prog, f));
// What only GNOT's own checks may do (answer the person's questions from a list typed ahead) is taken out of the copy
// people get: there, a step that is the person's can only be run by a person at a terminal.
{
  const p = path.join(prog, "setup.js"), src = fs.readFileSync(p, "utf8");
  const cut = src.replace(/[ \t]*\/\/ check-only:start[\s\S]*?\/\/ check-only:end/, "  const AS_PERSON = false, typedAhead = null;");
  if (cut === src || /GNOT_CHECK_AS_PERSON/.test(cut)) { console.error("build-folder: the check-only lines were not taken out of setup.js"); process.exit(1); }
  fs.writeFileSync(p, cut);
}
// The engine, without the four files that only the app uses (how the app updates and installs itself, its
// background window, and which links its window may open): the folder never loads them, and a person or an AI judging the folder should not have to read
// code that downloads and runs an installer and wonder whether the folder does that. It does not.
const APP_ONLY = new Set(["update.js", "updater.js", "background.js", "outside.js"].map((n) => path.join(root, "src", n)));
copyDir(path.join(root, "src"), path.join(prog, "src"), (a) => APP_ONLY.has(a));
for (const n of ["update.js", "updater.js", "background.js", "outside.js"]) if (fs.existsSync(path.join(prog, "src", n))) { console.error("build-folder: an app-only file was copied: " + n); process.exit(1); }
copy(path.join(root, "renderer", "checkup.js"), path.join(prog, "renderer", "checkup.js"));
copy(path.join(root, "LICENSE"), path.join(prog, "LICENSE"));
const pkg = require(path.join(root, "package.json"));
fs.writeFileSync(path.join(prog, "package.json"), JSON.stringify({ name: "gonka-host-skill", version: pkg.version, description: "The small program of the Gonka Host Skill, by GNOT", license: pkg.license, private: true }, null, 2) + "\n");

// the outside packages the engine needs, and what they need in turn
const want = new Set(), queue = Object.keys(pkg.dependencies || {});
while (queue.length) {
  const name = queue.shift();
  if (want.has(name)) continue;
  const dir = path.join(root, "node_modules", name);
  if (!fs.existsSync(path.join(dir, "package.json"))) continue;             // an optional one that was never installed
  want.add(name);
  const p = require(path.join(dir, "package.json"));
  queue.push(...Object.keys(p.dependencies || {}));                         // optional ones (native speed-ups) are left out: the engine runs without them
}
for (const name of want) {
  copyDir(path.join(root, "node_modules", name), path.join(prog, "node_modules", name),
    (a, e) => e.isDirectory() ? /^(test|tests|docs|examples?|\.github|build|deps|node_modules)$/.test(e.name) : /\.(md|markdown|map|ts|flow|gyp|cc|h|c)$/i.test(e.name) && !/license/i.test(e.name));
}

// the way to start it on Mac and Linux (everywhere: node program/gnot.js <command>)
// No gnot.cmd. A .cmd file hands its arguments to cmd.exe, which splits quoted text at spaces and runs whatever
// follows an & or || on the person's own computer. The one form that is safe everywhere is `node program/gnot.js …`.
fs.writeFileSync(path.join(out, "gnot"), "#!/bin/sh\nexec node \"$(dirname \"$0\")/program/gnot.js\" \"$@\"\n", { mode: 0o755 });
fs.writeFileSync(path.join(out, ".gitignore"), "my-node/\n");

// every file and its digest, for `gnot update`
const files = [];
const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const a = path.join(dir, e.name); if (e.name === "my-node") continue; if (e.isDirectory()) walk(a); else files.push(a); } };
walk(out);
const list = files.sort().map((f) => ({ path: path.relative(out, f).split(path.sep).join("/"), sha256: crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"), bytes: fs.statSync(f).size }));
fs.writeFileSync(path.join(out, "..", "folder-files.json"), JSON.stringify({ version: pkg.version, asOf: new Date().toISOString().slice(0, 10), files: list }, null, 2) + "\n");
const total = list.reduce((s, f) => s + f.bytes, 0);
console.log(`folder built: ${out}\n${list.length} files, ${(total / 1e6).toFixed(1)} MB; packages: ${[...want].join(", ")}`);
