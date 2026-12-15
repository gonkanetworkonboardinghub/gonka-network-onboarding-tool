/**
 * check-skill-update.js — the Gonka Host Skill brings itself up to date: tried for real, with no network.
 *
 *   node scripts/check-skill-update.js
 *
 * The folder is put together in a temporary place. One copy stays as a person has it; a second is turned into the
 * newer copy GNOT publishes (a document changed, the program changed, the launcher changed, a file added, an outside
 * package changed, a document dropped). The person's copy then runs its own `update` against a stand-in for GitHub on
 * this computer (scripts/fixtures/skill-update-stand-in.js), and what it leaves is compared with the newer copy, file
 * by file. Wrong files, cut downloads and lists that reach outside the folder are tried too.
 * Nothing is sent anywhere, and nothing outside the temporary place is written.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const L = require("./folder-list");
const K = require("../src/knowledge");

const root = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-skill-update-"));
const standIn = path.join(__dirname, "fixtures", "skill-update-stand-in.js");
const NEWER = "99.1.0", REPO = "gonkanetworkonboardinghub/gonka-network-onboarding-tool", COMMIT = "c0ffee".padEnd(40, "0");
const AT = `https://raw.githubusercontent.com/${REPO}/${COMMIT}/`;
const pad2 = (n) => String(n).padStart(2, "0");
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; })();

let passed = 0, failed = 0;
const check = (name, ok, got) => { if (ok) passed++; else { failed++; console.log("FAILED: " + name + (got !== undefined ? "   got: " + String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900) : "")); } };

const at = (dir, rel) => path.join(dir, ...rel.split("/"));
const read = (dir, rel) => fs.readFileSync(at(dir, rel));
const add = (dir, rel, text) => { fs.mkdirSync(path.dirname(at(dir, rel)), { recursive: true }); fs.writeFileSync(at(dir, rel), text); };
const append = (dir, rel, text) => fs.appendFileSync(at(dir, rel), text);
const sha = (body) => crypto.createHash("sha256").update(body).digest("hex");
/** Every file of a copy with its fingerprint (never its my-node), to compare two copies. */
const prints = (dir, but = []) => Object.fromEntries(L.listFolder(dir).filter((f) => !but.includes(f.path)).map((f) => [f.path, f.sha256]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---- the folder as it is built, and the newer copy GNOT would publish ---- */

const built = path.join(tmp, "built", "Gonka Host Skill");
{
  const b = spawnSync(process.execPath, [path.join(root, "scripts", "build-folder.js"), built], { encoding: "utf8" });
  if (b.status !== 0) { console.error("check-skill-update: the folder could not be put together\n" + b.stdout + b.stderr); process.exit(1); }
}
const WAS = JSON.parse(read(built, "program/package.json")).version;

/** A stand-in for GitHub: the newer copy, and the list GNOT publishes for it. */
function standFor(name, change) {
  const stand = path.join(tmp, name), copy = path.join(stand, "copy");
  fs.cpSync(built, copy, { recursive: true });
  append(copy, "GONKA.md", "\nA line only the newer copy has.\n");
  append(copy, "program/notices.js", "\n// a change only the newer copy has\n");
  append(copy, "gnot", "# a line only the newer copy has\n");
  add(copy, "program/src/services/brand-new.js", "module.exports = 1;\n");
  append(copy, "program/node_modules/@noble/hashes/LICENSE", "\nA line only the newer copy has.\n");
  const pk = JSON.parse(read(copy, "program/package.json")); pk.version = NEWER;
  add(copy, "program/package.json", JSON.stringify(pk, null, 2) + "\n");
  let list = L.writeOwnList(copy, NEWER);
  if (change) { change(copy); list = L.listFolder(copy); }
  const folder = L.published(list, { version: NEWER, asOf: "2099-01-01", notes: "Only a check.", repo: REPO, commit: COMMIT });
  const publish = (f) => fs.writeFileSync(path.join(stand, "manifest.json"), JSON.stringify({ app: { latest: NEWER, minSupported: NEWER }, folder: f }));
  publish(folder);
  return { stand, copy, list, folder, publish };
}
const G = standFor("github");
const CHANGED = ["GONKA.md", "gnot", "program/files.json", "program/node_modules/@noble/hashes/LICENSE", "program/notices.js", "program/package.json", "program/src/services/brand-new.js"];

/** The folder as a person has it: the older copy, a document the Skill once had, and a file of their own. */
function person(name) {
  const dir = path.join(tmp, name, "Gonka Host Skill");
  fs.cpSync(built, dir, { recursive: true });
  add(dir, "OLD-NOTE.md", "A document the Skill once had.\n");
  L.writeOwnList(dir, WAS);                                      // this copy's own list names that document
  add(dir, "my-notes.txt", "The person's own file.\n");          // in no list: an update leaves it alone
  return dir;
}

const askedOf = (stand) => { try { return fs.readFileSync(path.join(stand, "asked.log"), "utf8").split("\n").filter(Boolean); } catch (_) { return []; } };
/** Run a copy's own program, with the stand-in in place of the network. */
function run(dir, args, { stand = G.stand, ...more } = {}) {
  fs.rmSync(path.join(stand, "asked.log"), { force: true });
  const env = { ...process.env, GNOT_NO_COUNT: "1", GNOT_DATA: path.join(tmp, "data") };
  for (const k of ["GNOT_HOME", "GNOT_FRESH_START", "GNOT_STAND_IN_WRONG", "GNOT_STAND_IN_CUT"]) delete env[k];
  Object.assign(env, more, { GNOT_STAND_IN: stand });
  const program = dir === root ? path.join(root, "folder", "program", "gnot.js") : at(dir, "program/gnot.js");
  const r = spawnSync(process.execPath, ["-r", standIn, program, ...args], { cwd: dir, encoding: "utf8", env, timeout: 180000 });
  return { status: r.status, out: String(r.stdout || ""), err: String(r.stderr || ""), all: String(r.stdout || "") + String(r.stderr || ""), asked: askedOf(stand) };
}

/* ---- what GNOT publishes ---- */

check("the folder holds its own list of itself, with every file but the list", (() => {
  const own = JSON.parse(read(built, "program/files.json")), all = L.listFolder(built).filter((f) => f.path !== L.OWN_LIST);
  return own.version === WAS && same(own.files, all.map((f) => ({ path: f.path, sha256: f.sha256 })));
})());
check("the published list names GNOT's own files and none of the outside packages", G.folder.files.length > 20 && G.folder.files.every((f) => !f.path.startsWith(L.PACKAGES)) && G.folder.files.some((f) => f.path === L.OWN_LIST)
  && G.list.filter((f) => !f.path.startsWith(L.PACKAGES)).length === G.folder.files.length, G.folder.files.length);
check("…every name in it is one the copies people already have would take", G.folder.files.every((f) => /^[\w.\-/]+$/.test(f.path) && !f.path.includes("..")), G.folder.files.filter((f) => !/^[\w.\-/]+$/.test(f.path)));
check("…every file sits at one fixed commit of GNOT's own repository", G.folder.files.every((f) => f.url === AT + f.path));
check("…and it stays short (it rides in the list every copy of the app reads at its start)", JSON.stringify(G.folder).length < 30000, JSON.stringify(G.folder).length);
{
  const took = (K._internal.acceptRemote({ folder: G.folder }) || {}).folder || {};
  check("the Skill's own check of what GNOT publishes takes every entry", took.version === NEWER && Array.isArray(took.files) && took.files.length === G.folder.files.length && same(took.files, G.folder.files), took.files && took.files.length);
}
const refuses = (fn) => { try { fn(); return false; } catch (_) { return true; } };
check("a list is not made for another's repository, for a moving branch, or with a name old copies refuse",
  refuses(() => L.published(G.list, { version: NEWER, repo: "someone/else", commit: COMMIT })) && refuses(() => L.published(G.list, { version: NEWER, repo: REPO, commit: "main" }))
  && refuses(() => L.published([...G.list, { path: "@odd/name.js", sha256: "a".repeat(64) }], { version: NEWER, repo: REPO, commit: COMMIT }))
  && refuses(() => L.published(G.list.filter((f) => f.path !== L.OWN_LIST), { version: NEWER, repo: REPO, commit: COMMIT })));

/* ---- looking first ---- */

const A = person("a"), before = prints(A);
{
  const r = run(A, ["update", "--look"]);
  check("--look says what would change, file by file", r.status === 0 && /A newer copy is published/.test(r.out) && CHANGED.every((p) => r.out.includes(p)) && /OLD-NOTE\.md/.test(r.out) && /Only a check\./.test(r.out) && /Nothing was changed/.test(r.out), r.all);
  check("…and changes nothing", same(prints(A), before) && !fs.existsSync(at(A, "my-node/previous")) && !fs.existsSync(at(A, "my-node/update-incoming")));
}

/* ---- a file that is not the published one, a download that fails ---- */

for (const [what, env] of [
  ["a document that is not the one GNOT published", { GNOT_STAND_IN_WRONG: "GONKA.md" }],
  ["a file of an outside package that is not the published one", { GNOT_STAND_IN_WRONG: "program/node_modules/@noble/hashes/LICENSE" }],
  ["a list of the newer copy that is not the published one", { GNOT_STAND_IN_WRONG: "program/files.json" }]
]) {
  const r = run(A, ["update"], env);
  check(`${what} is refused, and nothing is changed`, r.status === 1 && /not the file GNOT published\. Nothing was changed/.test(r.err) && same(prints(A), before) && !fs.existsSync(at(A, "my-node/previous")) && !fs.existsSync(at(A, "my-node/update-incoming")), r.all);
}
{
  const r = run(A, ["update"], { GNOT_STAND_IN_CUT: "program/notices.js" });
  check("a download that fails leaves the folder as it was", r.status === 1 && /answered 503\. Nothing was changed/.test(r.err) && same(prints(A), before) && !fs.existsSync(at(A, "my-node/update-incoming")), r.all);
}

/* ---- the update itself ---- */
{
  const r = run(A, ["update"]);
  check("the update says what it brought", r.status === 0 && r.out.includes(`Brought up to date, from ${WAS} to ${NEWER}`) && /GONKA\.md/.test(r.out) && /files of the program/.test(r.out) && /1 file of the outside packages/.test(r.out)
    && /put aside: OLD-NOTE\.md/.test(r.out) && /Only a check\./.test(r.out) && /my-node[\\/]previous/.test(r.out), r.all);
  check("every file is now the newer copy's, to the byte", same(prints(A, ["my-notes.txt"]), prints(G.copy)), Object.keys(prints(A, ["my-notes.txt"])).filter((p) => prints(A)[p] !== prints(G.copy)[p]));
  check("the person's own file is left alone", fs.existsSync(at(A, "my-notes.txt")) && read(A, "my-notes.txt").toString() === "The person's own file.\n");
  const kept = at(A, "my-node/previous/" + today);
  check("the files as they were are kept, to compare", ["GONKA.md", "gnot", "program/notices.js", "program/package.json", "program/node_modules/@noble/hashes/LICENSE"].every((p) => fs.existsSync(at(kept, p)) && sha(read(kept, p)) === sha(read(built, p)))
    && !fs.existsSync(at(kept, "program/src/services/brand-new.js")));
  check("a document that is no longer part of the Skill is put aside, not deleted", !fs.existsSync(at(A, "OLD-NOTE.md")) && fs.existsSync(at(kept, "OLD-NOTE.md")));
  check("nothing half-done is left behind", !fs.existsSync(at(A, "my-node/update-incoming")));
  const files = r.asked.filter((u) => u.startsWith(AT)).map((u) => u.slice(AT.length)).sort();
  check("only the files that changed were fetched", same(files, [...CHANGED].sort()), files);
  check("an update asks nothing but GNOT's own places on GitHub", r.asked.length > 0 && r.asked.every((u) => u.startsWith("https://raw.githubusercontent.com/gonkanetworkonboardinghub/")), r.asked.filter((u) => !u.startsWith("https://raw.githubusercontent.com/gonkanetworkonboardinghub/")));
  if (process.platform !== "win32") check("the launcher is still one that Mac and Linux run", (fs.statSync(at(A, "gnot")).mode & 0o111) !== 0, fs.statSync(at(A, "gnot")).mode.toString(8));
  const again = run(A, ["update"]);
  check("a second update finds nothing to do and fetches no file", again.status === 0 && /Already up to date\./.test(again.out) && !again.asked.some((u) => u.startsWith(AT)), again.all);
  const help = run(A, ["--help"]);
  check("the copy now says it is the newer version", help.status === 0 && help.out.includes(`Gonka Host Skill ${NEWER}`), help.out.slice(0, 200));
}

/* ---- a copy people already have (1.9.2): its update takes GNOT's own files and nothing else ---- */
{
  const dir = path.join(tmp, "b", "Gonka Host Skill");
  fs.cpSync(built, dir, { recursive: true });
  fs.rmSync(at(dir, "program/files.json"));                       // such a copy has no list of itself
  for (const f of G.folder.files) if (sha(fs.existsSync(at(dir, f.path)) ? read(dir, f.path) : "") !== f.sha256) add(dir, f.path, read(G.copy, f.path));     // what its update does
  const help = run(dir, ["--help"]);
  check("after that first step the program starts, as the newer version", help.status === 0 && help.out.includes(`Gonka Host Skill ${NEWER}`), help.all.slice(0, 300));
  const r = run(dir, ["update"]);
  check("…and its next update brings the outside packages along", r.status === 0 && /1 file of the outside packages/.test(r.out) && same(prints(dir), prints(G.copy)), r.all);
}

/* ---- the every-day run ---- */
{
  const dir = person("c");
  const r = run(dir, ["daily"]);
  check("the every-day run brings the folder up to date and goes on", r.status === 0 && r.out.includes(`Brought up to date, from ${WAS} to ${NEWER}`) && /No node kept yet/.test(r.out) && same(prints(dir, ["my-notes.txt"]), prints(G.copy)), r.all);
  check("…with the new program, started afresh once", r.asked.filter((u) => u.endsWith("/manifest.json")).length === 2 && (r.out.match(/Brought up to date/g) || []).length === 1 && (r.out.match(/No node kept yet/g) || []).length === 1, r.asked.filter((u) => u.endsWith("/manifest.json")).length);
}

/* ---- lists that reach outside the folder ---- */
{
  const dir = person("d"), was = prints(dir);
  const entry = (p, url) => ({ path: p, url: url || AT + p, sha256: sha(read(G.copy, "GONKA.md")) });
  G.publish({ ...G.folder, files: [entry("my-node/state.json")] });
  let r = run(dir, ["update"]);
  check("a list that names what the person keeps (my-node) is refused", r.status === 1 && /outside this folder/.test(r.err) && same(prints(dir), was) && !fs.existsSync(at(dir, "my-node/state.json")), r.all);
  G.publish({ ...G.folder, files: [entry("../outside.txt")] });
  r = run(dir, ["update"]);
  check("a list that names a place above the folder is refused", r.status === 1 && /outside this folder/.test(r.err) && same(prints(dir), was) && !fs.existsSync(path.join(dir, "..", "outside.txt")) && !r.asked.some((u) => u.startsWith(AT)), r.all);
  G.publish({ ...G.folder, files: [entry("GONKA.md", "https://example.org/GONKA.md")] });
  r = run(dir, ["update"]);
  check("a list that points anywhere but GNOT's own places is refused, and that place is never asked", r.status === 1 && /outside GNOT's own places/.test(r.err) && same(prints(dir), was) && !r.asked.some((u) => u.includes("example.org")), r.all);
  G.publish(G.folder);

  // the newer copy's own list of itself, naming a place above the folder
  const bad = standFor("github-bad", (copy) => {
    const own = JSON.parse(read(copy, "program/files.json"));
    own.files.push({ path: "../escape.txt", sha256: "a".repeat(64) });
    add(copy, "program/files.json", JSON.stringify(own));
  });
  r = run(dir, ["update"], { stand: bad.stand });
  check("a newer copy whose own list names a place above the folder is refused, and nothing is changed", r.status === 1 && /outside this folder/.test(r.err) && same(prints(dir), was) && !fs.existsSync(path.join(dir, "..", "escape.txt")), r.all);
}

/* ---- too old, and nothing newer to take ---- */
{
  const dir = path.join(tmp, "e", "Gonka Host Skill");
  fs.cpSync(built, dir, { recursive: true });
  G.publish(L.published(L.listFolder(dir), { version: WAS, asOf: "2099-01-01", repo: REPO, commit: COMMIT }));
  const r = run(dir, ["update"]);
  check("a copy that is too old, with nothing newer published for it, is told to get the folder again", r.status === 0 && /older than the oldest one still supported/.test(r.out) && /Get the folder again/.test(r.out), r.all);
  G.publish(G.folder);
}

/* ---- GNOT's source is not a folder to bring up to date ---- */
{
  const r = run(root, ["update"], { GNOT_HOME: path.join(tmp, "home-source") });
  check("run from GNOT's source, an update changes nothing", /GNOT's source/.test(r.err) && !r.asked.some((u) => u.startsWith(AT)) && !fs.existsSync(path.join(root, "folder", "GONKA.md")) && !fs.existsSync(path.join(root, "folder", "program", "files.json")), r.all);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`check-skill-update: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
