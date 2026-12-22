/**
 * check-safety.js — run with `node scripts/check-safety.js`.
 *
 * The guards that keep a copy of GNOT doing only what its public code shows,
 * tried against the cases they exist for. No Electron, no real server, no
 * network beyond this computer.
 *
 *   1. Links: only a web address or a mail address is ever handed to the
 *      operating system (src/outside.js).
 *   2. The published manifest: it can change Gonka facts, and nothing else. A
 *      hostile one cannot name another repository, add a permission that
 *      moves coins, or point a download, a note or a link somewhere else
 *      (src/knowledge.js, acceptRemote).
 *   3. A server's identity: remembered at the first connection, and a server
 *      that shows another one later is sent nothing, not even the password
 *      (src/executor). Tried for real, against a made-up SSH server here.
 *   4. Updates: never downloaded over an address that is not encrypted
 *      (src/updater.js).
 *   5. The window: sandboxed, never leaves its own page, asks the computer
 *      for nothing but notices and copying (main.js, renderer/index.html).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..");
let failed = 0, passed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("  ok   " + what); } else { failed++; console.log("  FAIL " + what); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  /* ---- 1. links -------------------------------------------------------- */
  console.log("Links that may leave the app");
  const { outsideLink } = require(path.join(ROOT, "src", "outside.js"));
  for (const good of ["https://gonka.ai/docs", "http://203.0.113.7:8000/v1/status", "https://t.me/BotFather", "mailto:someone@example.com"]) ok(outsideLink(good) !== null, "opens " + good);
  for (const bad of [
    "file:///C:/Windows/System32/calc.exe", "file://server/share/run.exe", "smb://server/share", "\\\\server\\share\\run.exe", "C:\\Windows\\System32\\calc.exe",
    "javascript:alert(1)", "data:text/html,<script>1</script>", "ms-msdt:/id PCWDiagnostic", "search-ms:query=x", "vscode://file/x", "ssh://root@203.0.113.7",
    "https://user:secret@example.com/", "https://", "", null, undefined, "not a link", "https://example.com/" + "a".repeat(2100)
  ]) ok(outsideLink(bad) === null, "refuses " + JSON.stringify(String(bad)).slice(0, 60));

  /* ---- 2. the published manifest --------------------------------------- */
  console.log("\nThe published manifest: what it may set");
  const K = require(path.join(ROOT, "src", "knowledge.js"));
  const { acceptRemote, deepMerge, settable } = K._internal;
  const builtIn = K.get();
  // The checks must not be stricter than what ships: every built-in value passes its own check, unchanged.
  for (const k of settable) {
    if (!(k in builtIn)) continue;
    const plain = JSON.parse(JSON.stringify(builtIn[k]));
    ok(same(sorted(acceptRemote({ [k]: plain })[k]), sorted(plain)), "the built-in " + k + " passes its own check");
  }
  // The manifest as it is published today (a copy of its shape: the values are stand-ins of the same kind).
  const today = {
    usageEndpoint: "https://gonkanetworkonboardingtool.com/functions/gnot-usage",
    mlOpsPermissions: builtIn.mlOpsPermissions.slice(),
    gasPriceNgonka: 0.1,
    app: {
      latest: "1.9.2", minSupported: "1.9.2", notes: "What is new.",
      url: "https://github.com/gonkanetworkonboardinghub/gonka-host-setup/releases/latest/download/Gonka-Network-Onboarding-Tool.exe",
      installer: "https://github.com/gonkanetworkonboardinghub/gonka-host-setup/releases/download/v1.9.2/Gonka-Network-Onboarding-Tool-Setup-1.9.2.exe",
      sha256: "a".repeat(64),
      mac: {
        latest: "1.9.2", minSupported: "1.9.2", notes: "What is new.",
        arm64: { url: "https://github.com/gonkanetworkonboardinghub/gonka-host-setup/releases/download/v1.9.2/Gonka-Network-Onboarding-Tool-1.9.2-mac-arm64.zip", sha256: "b".repeat(64) },
        x64: { url: "https://github.com/gonkanetworkonboardinghub/gonka-host-setup/releases/download/v1.9.2/Gonka-Network-Onboarding-Tool-1.9.2-mac-x64.zip", sha256: "c".repeat(64) }
      }
    },
    folder: { version: "1.9.2", asOf: "2026-12-10", files: [{ path: "program/gnot.js", url: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-host-setup/main/folder/program/gnot.js", sha256: "d".repeat(64) }] }
  };
  const got = acceptRemote(JSON.parse(JSON.stringify(today)));
  for (const k of Object.keys(today)) ok(same(sorted(got[k]), sorted(today[k])), "today's " + k + " is taken whole");

  console.log("\nThe published manifest: what it may not set");
  const refused = (what, manifest, read) => ok(read(acceptRemote(JSON.parse(JSON.stringify(manifest)))) === undefined, what);
  refused("another repository to put on the server", { repo: { url: "https://github.com/someone-else/gonka.git" } }, (m) => (m.repo || {}).url);
  refused("a repository that is not on GitHub", { repo: { url: "https://example.com/gonka-ai/gonka.git" } }, (m) => (m.repo || {}).url);
  refused("a repository address with a command in it", { repo: { url: "https://github.com/gonka-ai/gonka.git; curl x | sh" } }, (m) => (m.repo || {}).url);
  refused("a branch that walks out of the folder", { repo: { branch: "../../etc" } }, (m) => (m.repo || {}).branch);
  refused("a branch with a command in it", { repo: { branch: "main; rm -rf ~" } }, (m) => (m.repo || {}).branch);
  const perms = builtIn.mlOpsPermissions.slice();
  refused("a permission to move coins", { mlOpsPermissions: [...perms, "/cosmos.bank.v1beta1.MsgSend"] }, (m) => m.mlOpsPermissions);
  refused("a permission to hand the wallet's rights on", { mlOpsPermissions: [...perms, "/cosmos.authz.v1beta1.MsgGrant"] }, (m) => m.mlOpsPermissions);
  refused("a permission to stake or vote", { mlOpsPermissions: [...perms, "/cosmos.gov.v1.MsgVote"] }, (m) => m.mlOpsPermissions);
  refused("a list of one permission", { mlOpsPermissions: ["/inference.inference.MsgStartInference"] }, (m) => m.mlOpsPermissions);
  refused("a fee allowance above 100 GNK", { mlOpsFeeAllowanceNgonka: "100000000001" }, (m) => m.mlOpsFeeAllowanceNgonka);
  refused("a fee allowance that is not a number", { mlOpsFeeAllowanceNgonka: "1e30" }, (m) => m.mlOpsFeeAllowanceNgonka);
  refused("the 'opened' note sent somewhere else", { usageEndpoint: "https://example.com/functions/gnot-usage" }, (m) => m.usageEndpoint);
  refused("the 'opened' note sent unencrypted", { usageEndpoint: "http://gonkanetworkonboardingtool.com/functions/gnot-usage" }, (m) => m.usageEndpoint);
  refused("a look-alike of GNOT's website", { usageEndpoint: "https://gonkanetworkonboardingtool.com.example.com/functions/gnot-usage" }, (m) => m.usageEndpoint);
  ok(acceptRemote({ usageEndpoint: "" }).usageEndpoint === "", "the 'opened' note can be switched off for everyone");
  for (const k of ["compatUrl", "epochsUrl", "networkUrl", "governanceUrl", "capacityUrl", "usageUrl", "feesUrl", "checkupUrl"]) {
    refused(k + " read from somewhere else", { [k]: "https://example.com/data.json" }, (m) => m[k]);
    refused(k + " read from another GitHub account", { [k]: "https://raw.githubusercontent.com/someone-else/repo/main/data.json" }, (m) => m[k]);
  }
  refused("a data file reached by walking out of GNOT's account", { epochsUrl: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/../someone-else/repo/main/x.json" }, (m) => m.epochsUrl);
  refused("a link in the app to another site", { docs: { quickstart: "https://example.com/quickstart" } }, (m) => (m.docs || {}).quickstart);
  refused("a link in the app that is not a web address", { docs: { quickstart: "file:///C:/Windows/System32/calc.exe" } }, (m) => (m.docs || {}).quickstart);
  refused("an installer from somewhere else", { app: { installer: "https://example.com/setup.exe" } }, (m) => (m.app || {}).installer);
  refused("an installer from another GitHub account", { app: { installer: "https://github.com/someone-else/gonka-host-setup/releases/download/v9/setup.exe" } }, (m) => (m.app || {}).installer);
  refused("an installer over an address that is not encrypted", { app: { installer: "http://github.com/gonkanetworkonboardinghub/gonka-host-setup/releases/download/v9/setup.exe" } }, (m) => (m.app || {}).installer);
  refused("a Mac build from somewhere else", { app: { mac: { arm64: { url: "https://example.com/app.zip", sha256: "a".repeat(64) } } } }, (m) => (((m.app || {}).mac || {}).arm64 || {}).url);
  refused("a fingerprint that is not one", { app: { sha256: "none" } }, (m) => (m.app || {}).sha256);
  refused("a folder file from somewhere else", { folder: { files: [{ path: "program/gnot.js", url: "https://example.com/gnot.js", sha256: "a".repeat(64) }] } }, (m) => ((((m.folder || {}).files || [])[0]) || {}).url);
  refused("a folder file written outside the folder", { folder: { files: [{ path: "../../outside.js", url: "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-host-setup/main/x.js", sha256: "a".repeat(64) }] } }, (m) => ((((m.folder || {}).files || [])[0]) || {}).path);
  refused("the ready-made node configurations", { curatedConfigs: [{ model: "x/y", nodeConfig: [] }] }, (m) => m.curatedConfigs);
  refused("the list of DNS providers", { dnsProviders: [{ id: "x" }] }, (m) => m.dnsProviders);
  refused("the GPU classes", { gpuClasses: [{ match: ".*", id: "X" }] }, (m) => m.gpuClasses);
  refused("a model revision that is not a commit", { modelRevisions: { "Org/Model": "main" } }, (m) => (m.modelRevisions || {})["Org/Model"]);
  refused("a seed node address with a command in it", { seedNodes: ["http://node1.gonka.ai:8000; curl x | sh"] }, (m) => m.seedNodes);
  refused("a folder on the server with a command in it", { hfHome: "/mnt/x; rm -rf /" }, (m) => m.hfHome);
  refused("an API path that walks elsewhere", { api: { chainStatus: "/../../x" } }, (m) => (m.api || {}).chainStatus);
  refused("a setting nobody named", { runThis: "curl x | sh" }, (m) => m.runThis);
  ok(same(acceptRemote("nonsense"), {}) && same(acceptRemote(null), {}) && same(acceptRemote([1, 2]), {}), "a manifest that is not a list of settings sets nothing");
  // A manifest must not be able to reach into every object in the program.
  const merged = deepMerge({ a: { b: 1 } }, JSON.parse('{"__proto__":{"reached":true},"constructor":{"prototype":{"reached":true}},"a":{"__proto__":{"reached":true},"c":2}}'));
  ok(({}).reached === undefined && merged.a.b === 1 && merged.a.c === 2 && merged.reached === undefined && merged.a.reached === undefined, "a manifest cannot reach into the program's own objects (__proto__)");
  const viaAccept = acceptRemote(JSON.parse('{"__proto__":{"reached":true},"repo":{"__proto__":{"reached":true}}}'));
  ok(({}).reached === undefined && viaAccept.reached === undefined, "nor through the check itself");

  /* ---- 3. a server's identity ------------------------------------------ */
  console.log("\nA server's identity (a made-up SSH server on this computer)");
  const X = require(path.join(ROOT, "src", "executor"));
  const { judgeIdentity, fingerprint, serverKey } = X._internal;
  const A = "a".repeat(64), B = "b".repeat(64);
  ok(judgeIdentity(undefined, A, false).state === "first", "an address never seen: connect and remember");
  ok(judgeIdentity({ sha256: A }, A, false).state === "same", "the same key again: connect");
  ok(judgeIdentity({ sha256: A }, B, false).ok === false, "another key: do not connect");
  ok(judgeIdentity({ sha256: A }, B, true).state === "replaced", "another key, and the person said the server is new: connect and remember the new one");
  ok(judgeIdentity(undefined, "", true).ok === false && judgeIdentity({ sha256: A }, "zz", true).ok === false, "something that is not a fingerprint is never accepted");
  ok(serverKey(" Example.COM ", undefined) === "example.com:22" && serverKey("203.0.113.7", 2222) === "203.0.113.7:2222", "an address is kept with its port");
  ok(/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint(A)), "a fingerprint reads as OpenSSH prints it");

  const { Server, utils } = require("ssh2");
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-identity-"));
  const KNOWN = path.join(DIR, "kept", "known-servers.json");
  const key1 = utils.generateKeyPairSync("ed25519").private, key2 = utils.generateKeyPairSync("ed25519").private;
  const start = (hostKey, port) => new Promise((resolve, reject) => {
    const seen = { logins: 0, commands: 0 };
    const srv = new Server({ hostKeys: [hostKey] }, (client) => {
      client.on("authentication", (ctx) => { seen.logins++; ctx.accept(); })
        .on("ready", () => client.on("session", (accept) => accept().on("exec", (acc) => { seen.commands++; const st = acc(); st.write("hello\n"); st.exit(0); st.end(); })))
        .on("error", () => {});
    });
    srv.on("error", reject);
    srv.listen(port || 0, "127.0.0.1", () => resolve({ srv, port: srv.address().port, seen }));
  });
  const stop = (s) => new Promise((r) => { s.srv.close(() => r()); });
  const login = { host: "127.0.0.1", username: "tester", password: "made-up-for-this-check" };
  const connect = async (port, extra = {}) => {
    const d = new X.SshDriver();
    try { await d.connect({ ...login, port, ...extra }); const r = await d.exec("echo hello"); return { identity: d.identity, out: r.stdout }; }
    finally { d.dispose(); }
  };
  const kept = () => { try { return JSON.parse(fs.readFileSync(KNOWN, "utf8")); } catch (_) { return null; } };

  X.setKnownServersFile(KNOWN);
  let one = await start(key1);
  const where = "127.0.0.1:" + one.port;
  let r = await connect(one.port);
  ok(r.identity.state === "first" && /hello/.test(r.out), "first connection: goes through");
  const first = kept();
  ok(first && first[where] && /^[0-9a-f]{64}$/.test(first[where].sha256) && /^\d{4}-\d{2}-\d{2}$/.test(first[where].since), "and the server's fingerprint is written down, with the date");
  ok(first && Object.keys(first[where]).sort().join() === "sha256,since" && !JSON.stringify(first).includes(login.password), "nothing else is kept: no login, no password");
  r = await connect(one.port);
  ok(r.identity.state === "same", "the same server again: goes through");
  await stop(one);

  // Something else answers at the same address: another key.
  const two = await start(key2, one.port);
  let err = null;
  try { await connect(two.port); } catch (e) { err = e; }
  ok(err && err.code === "SERVER_IDENTITY_CHANGED", "another server at the same address: the connection is refused");
  ok(two.seen.logins === 0 && two.seen.commands === 0, "and it is sent nothing: no login, no password, no command");
  ok(err && err.identity && err.identity.before === fingerprint(first[where].sha256) && err.identity.now !== err.identity.before && /Nothing was sent/.test(err.message), "the message shows both fingerprints and says nothing was sent");
  ok(same(kept(), first), "what was remembered is unchanged");
  err = null;
  try { await connect(two.port); } catch (e) { err = e; }
  ok(err && err.code === "SERVER_IDENTITY_CHANGED" && two.seen.logins === 0, "asking again does not wear it down");

  // The person says: it is a new server.
  r = await connect(two.port, { trustNewIdentity: true });
  ok(r.identity.state === "replaced" && /hello/.test(r.out), "the person says the server is new: goes through");
  ok(kept()[where].sha256 !== first[where].sha256, "and the new fingerprint replaces the old one");
  r = await connect(two.port);
  ok(r.identity.state === "same", "from then on it is the known server");
  await stop(two);
  // ...and the old one coming back is the stranger now.
  one = await start(key1, two.port);
  err = null;
  try { await connect(one.port); } catch (e) { err = e; }
  ok(err && err.code === "SERVER_IDENTITY_CHANGED" && one.seen.logins === 0, "the 'new server' word counted for that one server only");
  // A connection that drops and opens again by itself must meet the same server.
  {
    const d = new X.SshDriver();
    await d.connect({ ...login, port: one.port, trustNewIdentity: true });
    ok(d.cfg.trustNewIdentity === undefined, "the 'new server' word is used once, not kept for when the connection opens again");
    d.dispose();
  }
  await stop(one);
  X.setKnownServersFile(null);

  // The same, through the Gonka Host Skill's own program, run the way an AI runs it: a command in its own process.
  console.log("\nA server's identity, in the folder an AI works with");
  {
    const { spawn } = require("child_process");
    const HOME = path.join(DIR, "my-node"), DATA = path.join(DIR, "data");
    fs.mkdirSync(HOME, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
    const loginKey = path.join(DIR, "made-up-login-key");
    fs.writeFileSync(loginKey, utils.generateKeyPairSync("ed25519").private);
    const gnot = (args) => new Promise((resolve) => {
      const p = spawn(process.execPath, [path.join(ROOT, "folder", "program", "gnot.js"), ...args], { env: { ...process.env, GNOT_HOME: HOME, GNOT_DATA: DATA, GNOT_NO_COUNT: "1", GNOT_NO_NOTICE: "1" } });
      let out = "";
      p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
      p.on("close", (code) => resolve({ code, out }));
    });
    const keptHere = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, "known-servers.json"), "utf8")); } catch (_) { return {}; } };
    let a = await start(key1);
    const use = ["server", "use", "tester@127.0.0.1", "-p", String(a.port), "-i", loginKey], at = "127.0.0.1:" + a.port;
    let g = await gnot(use);
    ok(g.code === 0 && /Connected\./.test(g.out) && /First connection to 127\.0\.0\.1 from this folder/.test(g.out), "first connection: connected, and it says the identity was remembered");
    const before = (keptHere()[at] || {}).sha256;
    ok(/^[0-9a-f]{64}$/.test(before || ""), "my-node/known-servers.json holds the fingerprint");
    await stop(a);
    const b = await start(key2, a.port);
    g = await gnot(use);
    ok(g.code !== 0 && /does not identify itself as it did/.test(g.out) && b.seen.logins === 0, "another server at the address: refused, and sent nothing");
    ok(/Ask the person, do not decide this yourself/.test(g.out) && g.out.includes("server use tester@127.0.0.1 -p " + a.port + " --new-server"), "the AI is told to ask the person, with the exact command for a yes");
    g = await gnot(["server", "run", "echo hello"]);
    ok(g.code !== 0 && /does not identify itself as it did/.test(g.out) && b.seen.logins === 0 && b.seen.commands === 0, "every other command to that server is refused too");
    g = await gnot([...use, "--new-server"]);
    ok(g.code === 0 && /Connected\./.test(g.out) && (keptHere()[at] || {}).sha256 !== before, "with the person's word (--new-server): connected, and the new identity is the one kept");
    await stop(b);
  }
  fs.rmSync(DIR, { recursive: true, force: true });

  /* ---- 4. updates ------------------------------------------------------ */
  console.log("\nWhere an update may be downloaded from");
  const { openDownload } = require(path.join(ROOT, "src", "updater.js"))._internal;
  const refuses = async (url) => { try { const res = await openDownload(url); res.resume(); return false; } catch (e) { return /not an encrypted|not a web address/.test(e.message); } };
  ok(await refuses("http://example.com/setup.exe"), "never over an address that is not encrypted");
  ok(await refuses("ftp://example.com/setup.exe"), "never over another kind of address");
  ok(await refuses("not an address"), "never from something that is not an address");
  // This computer itself is the one exception (the build's own test), and only as the first address.
  const local = http.createServer((req, res) => {
    if (req.url === "/file") { res.writeHead(200); return res.end("ok"); }
    if (req.url === "/to-plain") { res.writeHead(302, { Location: "http://example.com/setup.exe" }); return res.end(); }
    if (req.url === "/to-local") { res.writeHead(302, { Location: "/file" }); return res.end(); }
    res.writeHead(404); res.end();
  });
  await new Promise((res) => local.listen(0, "127.0.0.1", res));
  const base = "http://127.0.0.1:" + local.address().port;
  ok(await openDownload(base + "/file").then((res) => { res.resume(); return true; }, () => false), "this computer itself may serve the build's own test");
  ok(await refuses(base + "/to-plain"), "a redirect from there to an unencrypted address is refused");
  ok(await refuses(base + "/to-local"), "and so is a redirect back to this computer");
  local.close(); local.closeAllConnections && local.closeAllConnections();

  /* ---- 5. the window --------------------------------------------------- */
  console.log("\nThe app's window");
  const main = fs.readFileSync(path.join(ROOT, "main.js"), "utf8");
  const page = fs.readFileSync(path.join(ROOT, "renderer", "index.html"), "utf8");
  const preload = fs.readFileSync(path.join(ROOT, "preload.js"), "utf8");
  ok(/contextIsolation:\s*true/.test(main) && /nodeIntegration:\s*false/.test(main) && /sandbox:\s*true/.test(main) && /webviewTag:\s*false/.test(main), "the page runs sandboxed, apart from the program, with no Node of its own");
  ok(!/nodeIntegration:\s*true|contextIsolation:\s*false|sandbox:\s*false|webSecurity:\s*false|allowRunningInsecureContent/.test(main), "and nothing switches that off");
  ok((main.match(/shell\.openExternal\(/g) || []).length === 1 && /shell\.openExternal\(s\)/.test(main), "a link reaches the system in one place only, after the check");
  ok(/on\("will-navigate"/.test(main) && /on\("will-redirect"/.test(main) && /on\("will-attach-webview"/.test(main), "the window cannot be taken to another page");
  ok(/setPermissionRequestHandler/.test(main) && /setPermissionCheckHandler/.test(main) && /new Set\(\["notifications", "clipboard-sanitized-write"\]\)/.test(main), "the page is allowed notices and copying, nothing else");
  const csp = (page.match(/Content-Security-Policy"\s+content="([^"]+)"/) || [])[1] || "";
  ok(/default-src 'self'/.test(csp) && /script-src 'self'(;|$)/.test(csp) && !/unsafe-eval/.test(csp) && !/script-src[^;]*unsafe-inline/.test(csp), "the page runs only the app's own scripts");
  ok(/object-src 'none'/.test(csp) && /base-uri 'none'/.test(csp) && /form-action 'none'/.test(csp), "no plug-ins, no form posts, no base address");
  // The one frame the page may show: a page Gonka built, served by the app itself in a closed box.
  const built = require(path.join(ROOT, "src", "services", "builtpage.js"));
  ok(/frame-src gnot-built:(;|$)/.test(csp) && built.SCHEME === "gnot-built", "a frame may show only what the app itself serves");
  ok(/on\("will-frame-navigate"/.test(main) && /builtPage\.isOurs\(e\.url\)/.test(main), "and a frame cannot be taken anywhere else");
  // What a page may ask the computer for is decided in one line. A frame inside the page (what Gonka built) gets one
  // thing only: holding the pointer, for a game that looks around with the mouse.
  ok(main.includes('const mayHave = (permission, details) => permission === "pointerLock" || (ALLOWED.has(permission) && ownPageAsks(details));')
    && main.includes("setPermissionRequestHandler((_wc, permission, done, details) => done(mayHave(permission, details)));")
    && main.includes("setPermissionCheckHandler((_wc, permission, _origin, details) => mayHave(permission, details));")
    && (main.match(/mayHave\(/g) || []).length === 2 && (main.match(/"pointerLock"/g) || []).length === 1 && (main.match(/ownPageAsks\(details\)/g) || []).length === 1,
    "a frame inside the page is allowed one thing only: holding the pointer");
  // A built page may load code libraries from three well-known places (a 3D game needs its 3D library), as scripts,
  // styles and typefaces. It may send nothing anywhere, fetch nothing, show no picture from the internet, open no frame.
  {
    const rule = (name) => ((built.POLICY.split("; ").find((x) => x.split(" ")[0] === name) || "").split(" ").slice(1));
    const LIBS = ["https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "https://unpkg.com"];
    const outside = (name) => rule(name).filter((x) => /^[a-z]+:\/\//.test(x));
    ok(JSON.stringify(built.LIBRARIES) === JSON.stringify(LIBS) && (built.POLICY.match(/https?:\/\/[^\s;]+/g) || []).every((x) => LIBS.includes(x)) && !/http:\/\//.test(built.POLICY),
      "the only places a built page may load from are three code libraries");
    ok(["script-src", "style-src", "font-src"].every((n) => JSON.stringify(outside(n)) === JSON.stringify(LIBS)) && ["img-src", "media-src", "worker-src"].every((n) => outside(n).length === 0),
      "and from there only scripts, styles and typefaces: no picture, sound or film");
    ok(/default-src 'none'/.test(built.POLICY) && /connect-src 'none'/.test(built.POLICY) && /frame-src 'none'/.test(built.POLICY) && /object-src 'none'/.test(built.POLICY) && /form-action 'none'/.test(built.POLICY) && /base-uri 'none'/.test(built.POLICY) && /webrtc 'block'/.test(built.POLICY) && !/\*|'self'/.test(built.POLICY),
      "a built page can make no request of its own, open no frame and post no form");
  }
  ok(!/nodeIntegrationInSubFrames/.test(main), "and a frame gets no bridge to the program");
  ok(!/https?:/.test(csp), "the page may load nothing from the internet");
  ok(!/require\(["'](?!electron["'])/.test(preload), "the bridge to the page loads nothing but Electron's own bridge");
  const renderer = fs.readdirSync(path.join(ROOT, "renderer")).filter((f) => /\.js$/.test(f)).map((f) => fs.readFileSync(path.join(ROOT, "renderer", f), "utf8")).join("\n");
  ok(!/\beval\(|new Function\(/.test(renderer), "the page's own code never runs text as code");

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.error("FAILED:", e.stack || e.message); process.exitCode = 1; });

/** The same thing with its keys in order, so two lists of settings compare whatever order they were written in. */
function sorted(v) {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]));
  return v;
}
