const { app, BrowserWindow, ipcMain, shell, dialog, screen, Tray, Menu, nativeImage, safeStorage, protocol } = require("electron");
const path = require("path");
const fs = require("fs");
const builtPage = require("./src/services/builtpage");

// A page Gonka built is shown under an address of its own, so that to the app's page it is a stranger
// (src/services/builtpage.js). The address must be made known before the app is ready.
protocol.registerSchemesAsPrivileged([{ scheme: builtPage.SCHEME, privileges: { standard: true, secure: true } }]);

// Keep user data where every earlier version kept it. The app was called
// "Gonka Host Setup" until 1.1.0 and Electron names this folder after the app,
// so the rename would otherwise strand wallets, the SSH key, saved progress,
// language and theme. Must run before anything touches userData.
app.setPath("userData", path.join(app.getPath("appData"), "Gonka Host Setup"));

// One copy at a time. Two of them share the same folder and fight over the same
// files — wallets, saved progress, the keyring. Opening the app again just
// brings the window it already has to the front.
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

const K = require("./src/knowledge");
const { LocalDriver, SshDriver, localMachine, shq, setKnownServersFile } = require("./src/executor");
// Each server's identity is remembered here the first time, and a server that shows another one later is not talked to (src/executor).
setKnownServersFile(path.join(app.getPath("userData"), "known-servers.json"));
const scan = require("./src/services/scan");
const fixes = require("./src/services/fixes");
const keys = require("./src/services/keys");
const configgen = require("./src/services/configgen");
const deploy = require("./src/services/deploy");
const netdata = require("./src/services/netdata");
const monitor = require("./src/services/monitor");
const mynode = require("./src/services/mynode");
const earnings = require("./src/services/earnings");
const rentals = require("./src/services/rentals");
const usage = require("./src/services/usage");
const updates = require("./src/update");
const updater = require("./src/updater");

let win = null;
// Watching your nodes after the window is closed (renderer/watch.js checks,
// src/background.js decides). quitting: closing now really closes GNOT.
const Background = require("./src/background");
let quitting = false, tray = null;
let watchState = { own: 0, count: 0, labels: null };
const startHidden = Background.startsHidden(process.argv, process.platform === "darwin" ? (() => { try { return app.getLoginItemSettings(); } catch (_) { return null; } })() : null);
let driver = null;          // active server driver (local or ssh)
let lastScanFacts = {};     // cached scan facts for fixes / config suggestions
let updateState = { state: "ok", checked: false };   // set once at boot
let confirmClose = true;    // ask before closing mid-setup (see createWindow)
let updating = false;

/** Open a link in the person's browser: a web address or a mail address, nothing else (src/outside.js says why). */
const { outsideLink } = require("./src/outside");
function openOutside(url) {
  const s = outsideLink(url);
  if (!s) return false;
  shell.openExternal(s).catch(() => {});
  return true;
}

function log(line, stream = "stdout") {
  if (win && !win.isDestroyed()) win.webContents.send("wizard:log", { line, stream });
}
const onData = (t, s) => log(t, s);

/* How big the window opens, and how big everything in it is drawn. At a fixed
   1120 × 760 and actual size the app looked small on an ordinary screen, so it
   opens at most of the screen and draws everything an eighth larger on a
   full-size screen (a little less on a smaller one, a tenth smaller on a small
   laptop screen). A quarter larger and 90% of the screen turned out a size
   too big, so both came down by a tenth in October 2026. Ctrl + / Ctrl − /
   Ctrl 0 change it (the window has no menu, so nothing did before), and the
   choice is kept in ui.json. */
const uiFile = () => path.join(app.getPath("userData"), "ui.json");
function readUi() { try { return JSON.parse(fs.readFileSync(uiFile(), "utf8")) || {}; } catch (_) { return {}; } }
function saveUi(patch) { try { fs.writeFileSync(uiFile(), JSON.stringify({ ...readUi(), ...patch })); } catch (_) {} }
const ZOOM_MIN = 0.8, ZOOM_MAX = 1.5;
/** An eighth larger than actual size on a full-size screen, less on a smaller one (a quarter was a size too big, October 2026). */
function defaultZoom() {
  const wa = screen.getPrimaryDisplay().workAreaSize;
  if (wa.width >= 1800 && wa.height >= 1000) return 1.125;
  if (wa.width >= 1500 && wa.height >= 860) return 1.04;
  return 0.9;
}
function windowSize() {
  const wa = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(wa.width, Math.max(880, Math.min(1440, Math.round(wa.width * 0.81))));
  const height = Math.min(wa.height, Math.max(610, Math.min(900, Math.round(wa.height * 0.81))));
  const saved = Number(readUi().zoom);
  return { width, height, zoom: saved >= ZOOM_MIN && saved <= ZOOM_MAX ? saved : defaultZoom() };
}

function createWindow() {
  const size = windowSize();
  win = new BrowserWindow({
    width: size.width,
    height: size.height,
    minWidth: 830,
    minHeight: 580,
    show: !startHidden,
    backgroundColor: "#0e131c",
    title: "The Gonka Network Onboarding Tool",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      // The countdown to the Proof of Compute and every "still working" clock
      // must keep the second, also while the window sits behind another one.
      backgroundThrottling: false,
      zoomFactor: size.zoom
    }
  });
  win.removeMenu?.();
  // Chromium also remembers a zoom per page on its own and puts it back on
  // load, over the one asked for above; set it on every load, so ui.json (or
  // the default for this screen) is what counts.
  let zoomNow = size.zoom;
  win.webContents.on("did-finish-load", () => win.webContents.setZoomFactor(zoomNow));
  // Bigger / smaller / back to the start, kept for next time.
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) return;
    const now = win.webContents.getZoomFactor();
    if (input.key === "0") {
      // Back to the size the app starts at on this screen; forget the choice.
      e.preventDefault();
      zoomNow = defaultZoom();
      win.webContents.setZoomFactor(zoomNow);
      saveUi({ zoom: null });
      return;
    }
    let next = null;
    if (input.key === "=" || input.key === "+") next = now + 0.1;
    else if (input.key === "-" || input.key === "_") next = now - 0.1;
    if (next === null) return;
    e.preventDefault();
    next = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next)) * 100) / 100;
    zoomNow = next;
    win.webContents.setZoomFactor(next);
    saveUi({ zoom: next });
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  // The window shows GNOT's own page and nothing else, ever. A link opens in the person's browser (when it is a web
  // address: see openOutside), and nothing can take this window to another page: a page from the internet inside this
  // window could ask the program for anything the app's own page can.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  // (The app's own page loading again is not leaving it: "Start over" and a finished setup do that.)
  const pageOf = (url) => { try { const u = new URL(url); u.hash = ""; u.search = ""; return u.toString(); } catch (_) { return ""; } };
  let ownPage = pageOf(require("url").pathToFileURL(path.join(__dirname, "renderer", "index.html")).toString());
  win.webContents.once("did-finish-load", () => { ownPage = pageOf(win.webContents.getURL()) || ownPage; });
  win.webContents.on("will-navigate", (e, url) => {
    if (pageOf(url) === ownPage) return;
    e.preventDefault();
    openOutside(url);
  });
  win.webContents.on("will-redirect", (e) => { e.preventDefault(); });
  win.webContents.on("will-attach-webview", (e) => { e.preventDefault(); });
  // A frame inside the page shows one thing only: a page Gonka built, served by the app itself in a closed box
  // (src/services/builtpage.js). Such a page cannot take its frame anywhere else.
  win.webContents.on("will-frame-navigate", (e) => {
    if (e.isMainFrame) return;
    if (builtPage.isOurs(e.url) || e.url === "about:blank" || e.url === "about:srcdoc") return;
    e.preventDefault();
  });
  // Of everything a page can ask the computer for, GNOT's page needs two: showing a notice, and copying text when a
  // Copy button is pressed. Camera, microphone, location, screen and the rest are refused, and a frame inside the
  // page (what Gonka built) is refused all of these too.
  const ALLOWED = new Set(["notifications", "clipboard-sanitized-write"]);
  const ownPageAsks = (details) => !details || details.isMainFrame !== false;
  // One thing more, and it is for what Gonka built: holding the pointer, which a game that looks around with the
  // mouse needs. This ask is reported as the app page's own whichever frame made it, so it cannot be told apart by
  // who asks; what keeps it to built pages is that only their frame is marked as allowed to ask (GNOT's own page
  // never does). Esc lets the pointer go.
  const mayHave = (permission, details) => permission === "pointerLock" || (ALLOWED.has(permission) && ownPageAsks(details));
  win.webContents.session.setPermissionRequestHandler((_wc, permission, done, details) => done(mayHave(permission, details)));
  win.webContents.session.setPermissionCheckHandler((_wc, permission, _origin, details) => mayHave(permission, details));

  // Guard against accidentally closing mid-setup and losing an SSH session /
  // progress. The renderer turns it off on the home screen (unless a server
  // is still connected) and once a setup is finished.
  ipcMain.on("app:allowClose", () => { confirmClose = false; });
  ipcMain.on("app:closeGuard", (_e, on) => { confirmClose = !!on; });
  // What is running right now, if anything (the renderer says): closing then
  // would stop it partway, so the window asks to wait — whatever the screen.
  let runningNow = "";
  ipcMain.on("app:busy", (_e, label) => { runningNow = String(label || "").slice(0, 200); });
  win.on("close", (e) => {
    if (win.isDestroyed() || quitting) return;
    if (runningNow) {
      const wait = dialog.showMessageBoxSync(win, {
        type: "warning",
        buttons: ["Wait", "Close anyway"],
        defaultId: 0,
        cancelId: 0,
        title: "Gonka Host Setup",
        message: "GNOT is still working",
        detail: `It is in the middle of: ${runningNow}\n\nClosing now stops it partway. Wait until it finishes, then close GNOT.`
      });
      if (wait === 0) { e.preventDefault(); return; }
      return;
    }
    if (confirmClose) {
      const choice = dialog.showMessageBoxSync(win, {
        type: "question",
        buttons: ["Stay", "Close anyway"],
        defaultId: 0,
        cancelId: 0,
        title: "Gonka Host Setup",
        message: "Close the setup wizard?",
        detail: "Your server keeps running and any progress on it is saved — but this window's connection will close, and you'll reconnect to continue. Close it?"
      });
      if (choice === 0) e.preventDefault();
      return;
    }
    // Nothing of a setup to protect: keep watching your nodes near the clock?
    const act = Background.onClose({ watchOn: readUi().bgWatch, own: watchState.own,
      updatePending: updateState && updateState.checked && updateState.state === "required" });
    if (act === "close") return;
    e.preventDefault();
    if (act === "hide") { hideToTray(); return; }
    const L = watchState.labels || {};
    dialog.showMessageBox(win, {
      type: "question",
      buttons: [L.keep || "Keep watching", L.quitNow || "Quit GNOT"],
      defaultId: 0,
      cancelId: 1,
      title: "GNOT",
      message: L.ask || "Keep watching your nodes?",
      detail: L.askDetail || "GNOT can stay near the clock and tell you when one of your nodes needs a look. You can quit it from there at any time.",
      checkboxLabel: L.login || "Start GNOT with the computer",
      checkboxChecked: false
    }).then(({ response, checkboxChecked }) => {
      saveUi({ bgWatch: response === 0 });
      if (response === 0) { if (checkboxChecked) setLoginItem(true); hideToTray(); }
      else { quitting = true; if (!win.isDestroyed()) win.close(); }
    });
  });
}

/* ---- watching from near the clock ------------------------------------- */
function showWindow() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
const loginItemOn = () => { try { return !!app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin; } catch (_) { return false; } };
function setLoginItem(on) {
  try { app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: true, args: ["--hidden"] }); } catch (_) { /* not on this system */ }
  if (tray) trayMenu();
}
function trayMenu() {
  if (!tray) return;
  const L = watchState.labels || {};
  tray.setToolTip(L.tip || "GNOT");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: L.open || "Open GNOT", click: showWindow },
    { type: "separator" },
    { label: L.watch || "Watch my nodes in the background", type: "checkbox", checked: readUi().bgWatch !== false,
      click: (i) => saveUi({ bgWatch: i.checked }) },
    { label: L.login || "Start GNOT with the computer", type: "checkbox", checked: loginItemOn(), click: (i) => setLoginItem(i.checked) },
    { type: "separator" },
    { label: L.quit || "Quit GNOT", click: () => { quitting = true; app.quit(); } }
  ]));
}
function ensureTray() {
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "renderer", "tray.png")));
  tray.on("click", showWindow);
  trayMenu();
}
function hideToTray() {
  ensureTray();
  if (win && !win.isDestroyed()) win.hide();
}
ipcMain.on("watch:state", (_e, st) => {
  watchState = { own: Number(st && st.own) || 0, count: Number(st && st.count) || 0, labels: (st && st.labels) || null };
  trayMenu();
});
ipcMain.on("app:showWindow", () => showWindow());
app.on("before-quit", () => { quitting = true; });
// Use Gonka: a chat that still waits to be saved with the code goes before the app closes. At most three
// seconds are waited for it, and only when something is waiting.
let useFlushed = false;
app.on("before-quit", (e) => {
  if (useFlushed) return;
  useFlushed = true;
  let waits = false;
  try { waits = useGonka.status().on && useGonka.hasWaiting(); } catch (_) { waits = false; }
  if (!waits) return;
  e.preventDefault();
  Promise.race([useGonka.flush().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]).then(() => app.quit());
});

app.whenReady().then(async () => {
  await K.loadRemoteManifest();
  // The daily comparison with the live Gonka network: what to tell a person when
  // the network has changed, and Gonka's own permission list when ours is stale.
  await K.loadCompat();
  // The manifest doubles as the release channel. Never throws: an unreachable
  // website must not stop someone opening the app.
  try { updateState = updates.evaluate(VERSION, K.get().app, { platform: process.platform, arch: process.arch }); }
  catch (_) { updateState = { state: "ok", checked: false }; }
  // What a frame gets when it asks for a page Gonka built: that page with its own strict rules, or nothing.
  protocol.handle(builtPage.SCHEME, (request) => {
    const a = builtPage.answer(request.url, request.method);
    return new Response(a.body, { status: a.status, headers: a.headers });
  });
  createWindow();
  if (startHidden) ensureTray();
  // Say the app is open, so the website can count computers exactly instead of
  // guessing from downloads. At most once an hour, whatever the timer does; the
  // timer covers a window left open for days.
  usage.opened().catch(() => {});
  setInterval(() => { usage.opened().catch(() => {}); }, 15 * 60 * 1000).unref?.();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const ok = (data) => ({ ok: true, data });
const fail = (e) => ({ ok: false, error: (e && e.message) || String(e) });
const wrap = (fn) => async (_evt, args) => { try { return ok(await fn(args || {})); } catch (e) { return fail(e); } };
const needDriver = () => { if (!driver) throw new Error("Not connected to a server yet."); return driver; };

/* ------------------------------------------------------------------ */
/* IPC: app + knowledge                                                */
/* ------------------------------------------------------------------ */
ipcMain.handle("app:knowledge", wrap(async () => K.get()));
// Release date stamped into package.json by scripts/release.js (absent in dev runs).
const RELEASED = (() => { try { return require("./package.json").gonkaReleased || null; } catch (_) { return null; } })();
// The app's own version. The same as app.getVersion() once packaged; in a run
// from source that call returns Electron's version instead, which made the
// version line read "v44.4.5".
const VERSION = (() => { try { return require("./package.json").version || app.getVersion(); } catch (_) { return app.getVersion(); } })();
ipcMain.handle("app:updateState", wrap(async () => ({
  ...updateState,
  current: VERSION,
  released: RELEASED,
  autoUpdate: updater.canSelfUpdate(updateState)
})));

// An open app looks again every hour (the renderer asks): a release that came
// out since it started is announced while it runs, installed at the next
// opening — or now, when nothing is running and the person says so.
ipcMain.handle("app:updateCheck", wrap(async () => {
  const remote = await K.fetchRemoteApp();
  if (remote) {
    try {
      const u = updates.evaluate(VERSION, remote, { platform: process.platform, arch: process.arch });
      if (u.checked) updateState = u;
    } catch (_) { /* keep what was known */ }
  }
  return { ...updateState, current: VERSION, released: RELEASED, autoUpdate: updater.canSelfUpdate(updateState) };
}));

// Download the new version, verify it, start its installer (Windows) or the
// bundle swap (macOS), and get out of the way. Either one waits for this
// process to exit and then reopens the app on the new version. Progress on
// the server is unaffected; the wizard resumes where it was.
ipcMain.handle("app:installUpdate", wrap(async () => {
  const u = updateState;
  if (!u || !u.checked || u.state === "ok") throw new Error("There's no update to install.");
  if (!updater.canSelfUpdate(u)) throw new Error("This copy can't update itself — download the new version from the website.");
  if (updating) throw new Error("Already updating.");
  updating = true;
  try {
    const onProgress = (got, total) => {
      if (win && !win.isDestroyed()) win.webContents.send("update:progress", { got, total });
    };
    if (process.platform === "darwin") await updater.startMacUpdate(u, app.getPath("temp"), onProgress);
    else await updater.startWindowsUpdate(u, app.getPath("temp"), onProgress);
    confirmClose = false;
    setTimeout(() => app.quit(), 400);   // let this reply reach the window first
    return { installing: u.latest };
  } catch (e) {
    updating = false;
    throw e;
  }
}));
ipcMain.handle("app:platform", wrap(async () => ({ platform: process.platform })));
ipcMain.handle("app:openExternal", wrap(async ({ url }) => {
  if (!openOutside(url)) throw new Error("That is not a web address, so GNOT did not open it.");
  return true;
}));
// Is this the path of a file on this computer? A pasted "ssh -i KEY user@host" names
// a key that is often only a placeholder; Connect uses it when it is real.
ipcMain.handle("app:fileExists", wrap(async ({ path: p }) => {
  let f = String(p || "").trim().replace(/^["']|["']$/g, "");
  if (!f || f.length > 1000) return false;
  if (/^~(?=$|[\\/])/.test(f)) f = path.join(require("os").homedir(), f.slice(1));
  try { return fs.statSync(f).isFile(); } catch (_) { return false; }
}));
ipcMain.handle("app:pickFile", wrap(async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile", "showHiddenFiles"] });
  return r.canceled ? null : r.filePaths[0];
}));

/* ------------------------------------------------------------------ */
/* IPC: connection                                                     */
/* ------------------------------------------------------------------ */
/** A connection to a server: this machine (through WSL on Windows) or SSH. */
async function openDriver(mode, ssh) {
  if (mode === "local") {
    const d = new LocalDriver();
    if (process.platform === "win32") {
      const wsl = await d.exec("echo WSL_OK");
      if (!wsl.stdout.includes("WSL_OK")) {
        throw new Error("Windows detected but WSL isn't available. Install WSL2 with Ubuntu (run `wsl --install` in PowerShell as admin), or choose the remote-server option.");
      }
    }
    const probe = await d.exec("uname -a");
    return { driver: d, kind: "local", info: probe.stdout.trim() };
  }
  const s = new SshDriver();
  try { await s.connect({ ...ssh, trustNewIdentity: false }); }
  catch (e) {
    if (!e || e.code !== "SERVER_IDENTITY_CHANGED" || !win || win.isDestroyed()) throw e;
    const id = e.identity || {};
    const pick = await dialog.showMessageBox(win, {
      type: "warning",
      buttons: ["Stop", "It is a new or reinstalled server: connect"],
      defaultId: 0,
      cancelId: 0,
      title: "GNOT",
      message: `The server at ${id.host} looks different than last time`,
      detail:
        `When this computer first connected to ${id.host}${id.since ? " (" + id.since + ")" : ""}, the server identified itself with the fingerprint\n${id.before || "(not kept)"}\n\n` +
        `Now it shows\n${id.now}\n\n` +
        "Nothing was sent to it.\n\n" +
        "This is expected if you installed the server again, or rented a new server that was given the same address. Then choose to connect, and GNOT remembers the new fingerprint.\n\n" +
        "If you did neither, choose Stop: something between this computer and the server may be answering in its place. Check the server at your provider before you connect again."
    });
    if (pick.response !== 1) throw new Error(`GNOT did not connect: the server at ${id.host} shows another fingerprint than the one remembered, and you chose to stop. Nothing was sent to it.`);
    await s.connect({ ...ssh, trustNewIdentity: true });
  }
  if (s.identity && s.identity.state === "first") log(`First connection to this server from this computer. GNOT remembered its fingerprint (${s.identity.fingerprint}) and will stop if a server at this address ever shows another one.\n`);
  if (s.identity && s.identity.state === "replaced") log(`GNOT now remembers this server's new fingerprint (${s.identity.fingerprint}).\n`);
  const probe = await s.exec("uname -a && whoami");
  return { driver: s, kind: "ssh", info: probe.stdout.trim() };
}

ipcMain.handle("conn:connect", wrap(async ({ mode, ssh }) => {
  if (driver) { driver.dispose(); driver = null; }
  termCwd = null;   // new machine: forget the old terminal directory
  const o = await openDriver(mode, ssh);
  driver = o.driver;
  return { kind: o.kind, info: o.info };
}));

ipcMain.handle("conn:disconnect", wrap(async () => { if (driver) driver.dispose(); driver = null; termCwd = null; return true; }));

/* ------------------------------------------------------------------ */
/* IPC: scan + fixes                                                   */
/* ------------------------------------------------------------------ */
ipcMain.handle("scan:run", wrap(async () => {
  const res = await scan.runScan(needDriver());
  lastScanFacts = res.facts;
  return res;
}));
ipcMain.handle("fix:plan", wrap(async ({ id }) => fixes.planFix(id, lastScanFacts)));
ipcMain.handle("fix:run", wrap(async ({ id }) => {
  const r = await fixes.runFix(needDriver(), id, lastScanFacts, onData);
  if (r.code !== 0) throw new Error(r.stderr || "Fix failed — see the log.");
  return true;
}));

/* ------------------------------------------------------------------ */
/* IPC: local wallet (cold key) — never touches the server             */
/* ------------------------------------------------------------------ */
ipcMain.handle("keys:ensureCli", wrap(async () => keys.ensureCli((t) => log(t))));
ipcMain.handle("keys:create", wrap(async ({ name, passphrase }) => keys.createKey(name, passphrase)));
ipcMain.handle("keys:import", wrap(async ({ name, passphrase, mnemonic }) => keys.importKey(name, passphrase, mnemonic)));
ipcMain.handle("keys:importForNode", wrap(async ({ address, mnemonic, passphrase }) => {
  if (!monitor.looksLikeAddress(address)) throw new Error("That is not a Gonka address.");
  return keys.importForNode({ address: String(address).trim(), mnemonic, passphrase });
}));
ipcMain.handle("keys:show", wrap(async ({ name, passphrase }) => keys.showKey(name, passphrase)));
ipcMain.handle("keys:grant", wrap(async (a) => keys.grantMlOps(a, onData)));
ipcMain.handle("keys:manualRegister", wrap(async (a) => keys.manualRegister(a, onData)));
ipcMain.handle("keys:deposit", wrap(async (a) => keys.depositCollateral(a, onData)));
ipcMain.handle("keys:sequence", wrap(async ({ address, seedApiUrl }) => keys.accountSequence(address, seedApiUrl)));
ipcMain.handle("keys:sshKeygen", wrap(async () => keys.sshKeygen()));

ipcMain.handle("keys:sshKeyInfo", wrap(async () => keys.sshKeyInfo()));
ipcMain.handle("keys:sshKeySave", wrap(async ({ text }) => keys.sshKeySave(text)));
ipcMain.handle("keys:names", wrap(async () => keys.keyringKeyNames()));
ipcMain.handle("keys:addresses", wrap(async () => keys.keyringAddresses()));
ipcMain.handle("keys:resetKeyring", wrap(async () => keys.resetKeyring()));

/* ------------------------------------------------------------------ */
/* IPC: config generation                                              */
/* ------------------------------------------------------------------ */
ipcMain.handle("config:generateEnv", wrap(async ({ answers, templateText }) =>
  // Default the model cache to the disk the scan found room on.
  configgen.generateConfigEnv({ hfHome: lastScanFacts.hfHomePath, ...answers }, templateText)));
ipcMain.handle("config:rankNodeConfigs", wrap(async ({ files, gpus }) =>
  configgen.rankNodeConfigs(files, gpus || lastScanFacts.gpus || [])));
ipcMain.handle("config:modelsIn", wrap(async ({ jsonText }) => configgen.modelsInConfig(jsonText)));

/* ------------------------------------------------------------------ */
/* IPC: deploy (server)                                                */
/* ------------------------------------------------------------------ */
ipcMain.handle("deploy:clone", wrap(async () => deploy.cloneRepo(needDriver(), onData)));
ipcMain.handle("deploy:listNodeConfigs", wrap(async () => deploy.listNodeConfigs(needDriver())));
ipcMain.handle("deploy:readRepoFile", wrap(async ({ rel }) => deploy.readRepoFile(needDriver(), rel)));
ipcMain.handle("deploy:hardenPorts", wrap(async () => deploy.hardenPorts(needDriver(), onData)));
ipcMain.handle("deploy:writeConfigs", wrap(async (a) =>
  deploy.writeConfigs(needDriver(), { gpuCount: (lastScanFacts.gpus || []).length, ...a })));
ipcMain.handle("deploy:serverKeyName", wrap(async () => deploy.readServerKeyName(needDriver())));
// Preflight: verify the compose images actually have a build for this
// server's CPU architecture before pulling gigabytes and launching.
ipcMain.handle("deploy:archPreflight", wrap(async () => {
  const driver = needDriver();
  const [images, arch] = await Promise.all([deploy.listComposeImages(driver), deploy.serverArch(driver)]);
  const results = await netdata.checkImageArchs(images, arch);
  return { arch, checked: results.length, bad: results.filter((r) => !r.ok) };
}));
ipcMain.handle("deploy:pull", wrap(async () => deploy.pullImages(needDriver(), onData)));
ipcMain.handle("deploy:startCore", wrap(async () => {
  const d = needDriver();
  // Relocate the growing data dirs onto the roomiest disk BEFORE the node
  // starts writing chain state — on rented boxes the root disk is far too
  // small and fills mid-sync, corrupting the database.
  const big = lastScanFacts.weightsMount;
  if (big && big !== "/") {
    const res = await deploy.prepareDataDirs(d, big, onData);
    if (res.moved && res.moved.length) {
      log(`Chain data will live on ${big} (the largest disk): ${res.moved.join(", ")}\n`);
    }
  }
  return deploy.startCore(d, onData);
}));
// Which of Gonka's public nodes answer this server (not this computer), fastest first.
ipcMain.handle("deploy:reachableSeeds", wrap(async () => deploy.reachableSeeds(needDriver())));
// The server's state for whoever helps: containers, the chain node's log, disk, memory. No secrets.
ipcMain.handle("deploy:diagnostics", wrap(async () => deploy.diagnostics(needDriver())));
ipcMain.handle("deploy:warmKeyExists", wrap(async () => deploy.warmKeyExists(needDriver())));
ipcMain.handle("deploy:createWarmKey", wrap(async () => deploy.createWarmKey(needDriver(), onData)));
ipcMain.handle("deploy:getConsensusKey", wrap(async () => deploy.getConsensusKey(needDriver())));
ipcMain.handle("deploy:register", wrap(async () => deploy.registerHost(needDriver(), onData)));
ipcMain.handle("deploy:launchAll", wrap(async () =>
  deploy.launchAll(needDriver(), onData, (lastScanFacts.gpus || []).length)));
ipcMain.handle("deploy:downloadWeights", wrap(async ({ models }) =>
  deploy.downloadWeights(needDriver(), models, onData, lastScanFacts.hfHomePath)));
ipcMain.handle("deploy:containers", wrap(async () => deploy.containersStatus(needDriver())));
ipcMain.handle("deploy:nodeSync", wrap(async () => deploy.nodeSyncStatus(needDriver())));
ipcMain.handle("deploy:feeBudget", wrap(async () => deploy.feeBudget(needDriver())));
ipcMain.handle("deploy:mlnode", wrap(async () => deploy.mlnodeStatus(needDriver())));

/* ------------------------------------------------------------------ */
/* IPC: live network data                                              */
/* ------------------------------------------------------------------ */
ipcMain.handle("net:seed", wrap(async () => netdata.firstReachableSeed()));
ipcMain.handle("net:models", wrap(async ({ seed }) => netdata.governanceModels(seed)));
ipcMain.handle("net:participant", wrap(async ({ seed, address }) => netdata.participant(seed, address)));
ipcMain.handle("net:balance", wrap(async ({ seed, address }) => netdata.balanceOf(seed, address)));
ipcMain.handle("net:allowanceLeft", wrap(async ({ seed, address }) => netdata.allowanceLeft(seed, address)));
ipcMain.handle("net:epochParticipants", wrap(async ({ seed }) => netdata.epochParticipants(seed)));
ipcMain.handle("net:recommendCollateral", wrap(async ({ seed, myWeight }) => netdata.recommendCollateral(seed, myWeight)));
ipcMain.handle("net:collateralOf", wrap(async ({ seed, address }) => netdata.collateralOf(seed, address)));
ipcMain.handle("net:repoGpuConfigs", wrap(async () => netdata.repoGpuConfigs()));
ipcMain.handle("net:earnings", wrap(async ({ seed, force }) => earnings.estimate(seed, { force })));
ipcMain.handle("net:gnkPrice", wrap(async () => earnings.gnkPrice()));
// What renting each setup costs right now, against what it earns (dedicated servers only).
ipcMain.handle("net:rentals", wrap(async ({ seed, force }) => rentals.estimate(await earnings.estimate(seed), { force })));
ipcMain.handle("net:probe", wrap(async ({ url }) => netdata.probeUrl(url)));
ipcMain.handle("net:nextPoc", wrap(async ({ seed }) => netdata.nextPoc(seed)));
ipcMain.handle("net:modelActivity", wrap(async ({ seed }) => netdata.modelActivity(seed)));
ipcMain.handle("net:modelHosts", wrap(async ({ seed }) => netdata.modelHosts(seed)));
ipcMain.handle("net:payingModels", wrap(async ({ seed }) => netdata.payingModels(seed)));
ipcMain.handle("net:releaseArch", wrap(async ({ arch }) => netdata.releaseArchStatus(arch || "amd64")));
ipcMain.handle("net:chainHeight", wrap(async ({ seed }) => netdata.chainHeight(seed)));

// Gonka Host Monitor/Vote/Optimize: public facts about a node somebody already runs.
// Nothing here needs a key or a server; the seed is remembered for a while so
// every refresh does not start by looking for one again.
const monitorDir = () => path.join(app.getPath("userData"), "monitor");
// The Checkup is worked out on this computer and kept here (src/services/checkup-build.js).
monitor.setCheckupDir(path.join(app.getPath("userData"), "checkup"));
// Gonka's public nodes do not all answer the same questions, so the tool is
// given every one of them, the one that answers first in front.
let monitorSeed = { url: null, at: 0 };
async function seedForMonitor() {
  if (!monitorSeed.url || Date.now() - monitorSeed.at > 5 * 60 * 1000) monitorSeed = { url: await netdata.firstReachableSeed(), at: Date.now() };
  return [...new Set([monitorSeed.url, ...K.get().seedNodes])];
}
ipcMain.handle("monitor:network", wrap(async () => monitor.network(await seedForMonitor())));
ipcMain.handle("monitor:networkOverview", wrap(async () => monitor.networkOverview(await seedForMonitor())));
// Every host without its name; only the nodes that are this person's own carry their address (yoursBy, below).
ipcMain.handle("monitor:checkupNetwork", wrap(async () => monitor.checkupNetwork(await seedForMonitor(),
  { mine: [...new Set([...keys.keyringAddresses(), ...monitor.loadNodes(monitorDir()).map((n) => n.address)])].filter((a) => yoursBy(a)) })));
ipcMain.handle("monitor:checkupState", wrap(async () => monitor.checkupState()));
// The Checkup was looked at: counted at most once a day, with nothing about which node (src/services/usage.js).
ipcMain.handle("usage:checkup", wrap(async () => usage.checkup().catch(() => ({ sent: false }))));
/*
 * The Checkup's one-page report, saved as a PDF (renderer/checkup.js chkShowReport). The window is showing the sheet
 * and its print styles leave only the sheet, so what is saved is what the person sees. A normal Save window asks
 * where; nothing is written anywhere else. Open and Show in folder only ever act on the file saved last.
 */
let reportSaved = "";
ipcMain.handle("report:savePdf", wrap(async ({ name, title }) => {
  if (!win || win.isDestroyed()) throw new Error("no window");
  const base = String(name || "GNOT report").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "GNOT report";
  const dir = reportSaved ? path.dirname(reportSaved) : app.getPath("documents");
  const pick = await dialog.showSaveDialog(win, { title: String(title || "Save as PDF").slice(0, 80), defaultPath: path.join(dir, base + ".pdf"), filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (pick.canceled || !pick.filePath) return { saved: false };
  const file = /\.pdf$/i.test(pick.filePath) ? pick.filePath : pick.filePath + ".pdf";
  // One page: the sheet is laid out as on the screen (about 860 px wide), so it is printed a little smaller, and smaller still if it would spill onto a second page.
  let data = null;
  for (const scale of [0.8, 0.72, 0.64, 0.56]) {
    data = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: "A4", scale });
    if ((data.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length <= 1) break;
  }
  fs.writeFileSync(file, data);
  reportSaved = file;
  return { saved: true, path: file, name: path.basename(file) };
}));
ipcMain.handle("report:open", wrap(async () => { if (!reportSaved || !fs.existsSync(reportSaved)) return false; const err = await shell.openPath(reportSaved); return !err; }));
ipcMain.handle("report:reveal", wrap(async () => { if (!reportSaved || !fs.existsSync(reportSaved)) return false; shell.showItemInFolder(reportSaved); return true; }));
ipcMain.handle("monitor:hardwareSetups", wrap(async () => monitor.hardwareSetups()));
ipcMain.handle("monitor:typicalFees", wrap(async () => monitor.typicalFees()));
ipcMain.handle("monitor:modelChoices", wrap(async () => monitor.modelChoices(await seedForMonitor())));
ipcMain.handle("monitor:choicesOf", wrap(async ({ address }) => {
  if (!monitor.looksLikeAddress(address)) throw new Error("That is not a Gonka address.");
  return monitor.choicesOf(await seedForMonitor(), String(address).trim());
}));
ipcMain.handle("keys:setModelChoices", wrap(async (a) => keys.setModelChoices(a, onData)));
// Whether each host's public address answers (monitor.answers), in the order asked.
ipcMain.handle("monitor:answers", wrap(async ({ urls }) =>
  Promise.all((Array.isArray(urls) ? urls : []).slice(0, 300).map((u) => monitor.answers(u)))));
/*
 * Whose node (src/services/proof.js). A node's own Checkup & Optimizer is for whoever runs it: the node whose wallet
 * is on this computer, or one whose operator signed GNOT's sentence with the node's key and pasted the line here.
 * Any other node gets what every followed node gets. The signed line is kept with the followed node; only this
 * process writes it, after checking it against the keys the chain holds, and the window is never taken at its word.
 */
const proof = require("./src/services/proof");
const proofGone = new Set();          // nodes whose kept line no longer stands (the node took its permissions from that key)
const proofLooked = new Map();        // when each kept line was last held against the chain
function yoursBy(address) {
  if (keys.keyringAddresses().includes(address)) return "wallet";
  return proofGone.has(address) ? "" : proof.yours(address, { nodes: monitor.loadNodes(monitorDir()) });
}
/** A line signed by a server's key: once a day, quietly, is that key still one the node works with? */
async function proofLook(address) {
  if (Date.now() - (proofLooked.get(address) || 0) < 24 * 3600 * 1000) return;
  proofLooked.set(address, Date.now());
  try {
    const nodes = monitor.loadNodes(monitorDir()), n = nodes.find((x) => x.address === address);
    if (!n || !n.proof || n.proof.by !== "server") return;
    const now = await proof.keysFor(await seedForMonitor(), address);
    if (proof.stands(n.proof, now)) return;
    proofGone.add(address);
    delete n.proof;
    monitor.saveNodes(monitorDir(), nodes);
  } catch (_) { proofLooked.delete(address); /* the network could not be read: asked again next time */ }
}
/** The list the window hands back, with the lines this process keeps: none is added, changed or dropped by the window. */
function withProofs(nodes) {
  const kept = new Map(monitor.loadNodes(monitorDir()).filter((n) => n.proof && proof.stands(n.proof)).map((n) => [n.address, n.proof]));
  return (Array.isArray(nodes) ? nodes : []).map((n) => {
    if (!n || typeof n !== "object") return n;
    const { proof: _handed, ...rest } = n;
    const mine = proofGone.has(n.address) ? null : kept.get(n.address) || null;
    return mine ? { ...rest, proof: mine } : rest;
  });
}
ipcMain.handle("monitor:overview", wrap(async ({ address, epochs, start }) => {
  if (!monitor.looksLikeAddress(address)) throw new Error("That is not a Gonka address.");
  // `start`: the day this computer's user began changing things on the node (kept by the screen), for "before and after"
  const from = start && typeof start === "object" && Number(start.epoch) > 0 && start.base && typeof start.base === "object" ? { epoch: Number(start.epoch), base: start.base, rows: Array.isArray(start.rows) ? start.rows.slice(-400) : [] } : null;
  const a = String(address).trim(), by = yoursBy(a);
  const view = await monitor.overview(await seedForMonitor(), a,
    { epochs: Math.min(180, Math.max(7, Number(epochs) || 30)), start: from, own: !!by });
  view.yours = by;                    // "wallet" | "line" | "": the screen offers the sentence to sign when it is ""
  if (by === "line") proofLook(a);
  return view;
}));
ipcMain.handle("monitor:nodes", wrap(async () => monitor.loadNodes(monitorDir())));
ipcMain.handle("monitor:saveNodes", wrap(async ({ nodes }) => monitor.saveNodes(monitorDir(), withProofs(nodes))));
// The sentence to sign for a node, with the code this computer made for it (kept by the screen until the line comes).
ipcMain.handle("proof:begin", wrap(async ({ address, code }) => {
  const a = String(address || "").trim();
  if (!proof.isAddress(a)) throw new Error("That is not a Gonka address.");
  const c = proof.isCode(code) ? code : proof.newCode();
  return { code: c, sentence: proof.sentence(a, c), commands: proof.commands(a, c) };
}));
// What was pasted, held against the keys the chain has for the node. Accepted: the line is kept and the node followed.
ipcMain.handle("proof:check", wrap(async ({ address, code, pasted }) => {
  const a = String(address || "").trim();
  if (!proof.isAddress(a) || !proof.isCode(code)) throw new Error("That is not a Gonka address.");
  const text = String(pasted || "").slice(0, 20000);
  if (!proof.signaturesIn(text).length) return { ok: false, why: "nothing" };
  const now = await proof.keysFor(await seedForMonitor(), a);
  const r = proof.check({ address: a, code, pasted: text, keys: now });
  if (!r.ok) return { ok: false, why: r.why };
  const nodes = monitor.loadNodes(monitorDir());
  let n = nodes.find((x) => x.address === a);
  if (!n) { n = { address: a, name: "" }; nodes.unshift(n); }
  n.proof = proof.record(a, code, r, now);
  proofGone.delete(a);
  proofLooked.set(a, Date.now());
  return { ok: true, by: r.by, nodes: monitor.saveNodes(monitorDir(), nodes) };
}));
// Warnings to the phone, through the person's own Telegram bot or Discord/Slack channel (src/services/phone.js).
// The key or link is sealed by the operating system and stays in this process: the window is only ever told the
// bot's name and whether it is ready, and hands over the text to send.
const phoneBox = () => require("./src/services/phone").make(path.join(app.getPath("userData"), "phone.json"), {
  can: () => { try { return safeStorage.isEncryptionAvailable(); } catch (_) { return false; } },
  shut: (text) => safeStorage.encryptString(text).toString("base64"),
  open: (text) => safeStorage.decryptString(Buffer.from(text, "base64"))
});
ipcMain.handle("phone:status", wrap(async () => phoneBox().status()));
ipcMain.handle("phone:telegram", wrap(async ({ key }) => phoneBox().useTelegram(key)));
ipcMain.handle("phone:findChat", wrap(async () => phoneBox().findChat()));
ipcMain.handle("phone:link", wrap(async ({ link, hello }) => phoneBox().useLink(link, String(hello || "").slice(0, 500))));
ipcMain.handle("phone:send", wrap(async ({ text }) => phoneBox().send(String(text || "").slice(0, 20000))));
ipcMain.handle("phone:paid", wrap(async ({ on }) => phoneBox().setPaid(on)));
ipcMain.handle("phone:off", wrap(async () => phoneBox().off()));
/*
 * Use Gonka (src/services/use.js): asking Gonka's models, through GNOT's own Use Gonka service. The use code is
 * sealed by the operating system and stays in this process; the window is handed it only to show it to the person
 * whose code it is. A folder gets on the list only through the system's own folder window, and the tools work
 * inside a listed folder and nowhere else (src/services/workspace.js). Nothing here signs or sends GNK.
 */
const useGonka = require("./src/services/use").make(path.join(app.getPath("userData"), "use"), {
  base: () => ((K.get().useGonka || {}).base || ""),
  maxTokens: () => (K.get().useGonka || {}).maxTokens || 8192,
  timeoutMs: () => (K.get().useGonka || {}).timeoutMs || 600000,
  safeStorage
});
const useEvent = (id) => (ev) => { if (win && !win.isDestroyed()) win.webContents.send("use:event", { id, ...ev }); };
// While the tool has no service address it is off, and then nothing of it answers: not the asking, and not
// the folders, the files or the conversations either. Only the question "is it on?" is answered.
const useWrap = (fn) => wrap(async (a) => { if (!useGonka.status().on) throw new Error("Use Gonka is not switched on in this version."); return fn(a); });
ipcMain.handle("use:status", wrap(async () => useGonka.status()));
ipcMain.handle("use:info", useWrap(async () => useGonka.info()));
ipcMain.handle("use:stats", useWrap(async () => useGonka.stats()));
ipcMain.handle("use:start", useWrap(async () => useGonka.start()));
ipcMain.handle("use:me", useWrap(async () => useGonka.me()));
ipcMain.handle("use:setCode", useWrap(async ({ code }) => useGonka.setCode(code)));
ipcMain.handle("use:codeSaved", useWrap(async ({ yes }) => useGonka.setCodeSaved(yes !== false)));
// Chats saved with the code: bring this computer and the locked copy to the same state; change how they are saved.
ipcMain.handle("use:sync", useWrap(async ({ force } = {}) => useGonka.sync(!!force)));
ipcMain.handle("use:chatsMode", useWrap(async ({ mode }) => useGonka.setChatsMode(mode === "device" ? "device" : "code")));
// One file with every chat, locked with the code. Where it is saved, and which file is opened, is chosen by the
// person in the system's own window; the window of the app never names a path.
let useFilePicked = "";
ipcMain.handle("use:fileSave", useWrap(async () => {
  const day = new Date().toISOString().slice(0, 10);
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("documents"), "use-gonka-chats-" + day + ".gnot"), filters: [{ name: "Use Gonka chats", extensions: ["gnot"] }] });
  if (r.canceled || !r.filePath) return null;
  return { count: useGonka.exportFile(r.filePath) };
}));
// `again`: the file picked a moment ago, now with the code it was saved with.
ipcMain.handle("use:fileOpen", useWrap(async ({ again, code } = {}) => {
  if (!again || !useFilePicked) {
    const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: [{ name: "Use Gonka chats", extensions: ["gnot", "json"] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    useFilePicked = r.filePaths[0];
  }
  try { const added = useGonka.importFile(useFilePicked, again ? String(code || "") : ""); useFilePicked = ""; return { added }; }
  catch (e) { if (e.needsCode) return { needsCode: true }; useFilePicked = ""; throw e; }
}));
ipcMain.handle("use:setModel", useWrap(async ({ id }) => useGonka.setModel(id)));
ipcMain.handle("use:setAsk", useWrap(async ({ mode }) => useGonka.setAsk(mode)));
ipcMain.handle("use:turn", useWrap(async ({ id, model, messages, folderId, round, web }) =>
  useGonka.turn({ id: String(id || ""), model, messages, tools: useGonka.toolsFor(folderId || null, web || null), round: Number(round) || 0 }, useEvent(String(id || "")))));
// The internet for an answer: one search, or one page, done by the Use Gonka service.
ipcMain.handle("use:web", useWrap(async ({ id, kind, query, url, from, lang }) => useGonka.web({ id: String(id || ""), kind, query, url, from, lang })));
ipcMain.handle("use:stop", useWrap(async ({ id, here }) => useGonka.stop(String(id || ""), { here: here === true })));
ipcMain.handle("use:noteAnswer", useWrap(async (a) => useGonka.noteAnswer(a)));
ipcMain.handle("use:chats", useWrap(async () => useGonka.listChats()));
ipcMain.handle("use:chatLoad", useWrap(async ({ id }) => useGonka.loadChat(id)));
ipcMain.handle("use:chatSave", useWrap(async ({ chat }) => useGonka.saveChat(chat || {})));
ipcMain.handle("use:chatChange", useWrap(async ({ id, change }) => useGonka.changeChat(id, change || {})));
ipcMain.handle("use:chatDelete", useWrap(async ({ id }) => useGonka.deleteChat(id)));
ipcMain.handle("use:folders", useWrap(async () => useGonka.folders()));
// The only way a folder gets on the list: the person picks it in the system's own window.
ipcMain.handle("use:folderPick", useWrap(async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] });
  return r.canceled || !r.filePaths[0] ? null : useGonka.addFolder(r.filePaths[0]);
}));
ipcMain.handle("use:folderChange", useWrap(async ({ id, change }) => useGonka.changeFolder(id, change || {})));
ipcMain.handle("use:folderRemove", useWrap(async ({ id }) => useGonka.removeFolder(id)));
ipcMain.handle("use:wsDescribe", useWrap(async (a) => useGonka.wsDescribe(a)));
// Deleting a file never removes it for good: it goes to the system's own bin (Recycle Bin, Trash), where the person finds it again.
ipcMain.handle("use:wsRun", useWrap(async (a) => (a && a.name === "delete_file" ? useGonka.wsDelete(a, (abs) => shell.trashItem(abs)) : useGonka.wsRun(a))));
ipcMain.handle("use:wsRead", useWrap(async (a) => useGonka.wsRead(a)));
// A file Gonka wrote is text, and what the system does with a file goes by its name: a page opens in the
// browser, a note in the editor, but a script would RUN. So only kinds that open as something to read are
// opened; anything else is shown in its folder instead, for the person to decide.
const USE_OPENS = new Set([".html", ".htm", ".txt", ".md", ".csv", ".json", ".css", ".xml", ".log", ".svg"]);
ipcMain.handle("use:wsOpen", useWrap(async (a) => {
  const abs = useGonka.wsPath(a);
  if (!USE_OPENS.has(path.extname(abs).toLowerCase())) { shell.showItemInFolder(abs); return { shown: true }; }
  const err = await shell.openPath(abs);
  if (err) throw new Error("This computer could not open that file.");
  return { opened: true };
}));
ipcMain.handle("use:wsReveal", useWrap(async (a) => { shell.showItemInFolder(useGonka.wsPath(a)); return true; }));
// The preview beside a chat: the page's text goes in, the address its closed box shows comes back.
ipcMain.handle("use:built", useWrap(async ({ text } = {}) => builtPage.put(text)));
ipcMain.handle("monitor:proposals", wrap(async () => monitor.proposals(await seedForMonitor())));
// The votes cast from this computer: the chain forgets a vote once voting ends.
ipcMain.handle("monitor:myVotes", wrap(async () => monitor.loadVotes(monitorDir())));
ipcMain.handle("monitor:rememberVote", wrap(async (v) => monitor.rememberVote(monitorDir(), v)));
ipcMain.handle("monitor:voteOf", wrap(async ({ id, address }) => {
  if (!monitor.looksLikeAddress(address)) throw new Error("That is not a Gonka address.");
  return monitor.voteOf(await seedForMonitor(), Number(id), String(address).trim());
}));
ipcMain.handle("net:myEpochWeight", wrap(async ({ seed, address }) => netdata.myEpochWeight(seed, address)));

/* ------------------------------------------------------------------ */
/* IPC: user terminal — run a command on the connected server          */
/* ------------------------------------------------------------------ */
// Deliberately simple: one command per press, with a remembered working
// directory so `cd` behaves the way people expect. Not a PTY, so interactive
// programs (vim, top, less) can't work — we say so plainly instead of leaving
// someone staring at a hung prompt.
let termCwd = null;
const INTERACTIVE = /^(vi|vim|nano|top|htop|less|more|man|watch|tmux|screen)\b/;

// Start where the deployment lives when it exists — that's where nearly
// every useful command wants to run.
async function termStartDir(d) {
  const r = await d.exec(`cd ${K.get().repo.joinDir} 2>/dev/null && pwd || pwd`);
  return (r.stdout || "").trim() || "~";
}

/** Run one command from `cwd`; returns the output and the directory it leaves. */
async function termCommand(d, cwd, command) {
  const cmd = String(command || "").trim();
  if (!cmd) return { output: "", cwd };
  if (INTERACTIVE.test(cmd)) {
    throw new Error(
      `"${cmd.split(/\s+/)[0]}" needs a full interactive terminal, which this window can't provide. ` +
      `Use a non-interactive form instead — for example "tail -n 50 <file>" rather than less, ` +
      `or "nvidia-smi" rather than watch.`);
  }
  // `cd` must be handled here: every exec is its own shell, so a plain
  // `cd foo` would succeed and then be immediately forgotten.
  const cdOnly = cmd.match(/^cd(?:\s+(.*))?$/);
  if (cdOnly) {
    const target = (cdOnly[1] || "~").trim();
    const r = await d.exec(`cd ${shq(cwd)} && cd ${target} && pwd`);
    const next = (r.stdout || "").trim();
    if (r.code !== 0 || !next) throw new Error((r.stderr || `cd: ${target}: no such file or directory`).trim());
    return { output: "", cwd: next };
  }
  const r = await d.exec(`cd ${shq(cwd)} 2>/dev/null; ${cmd}`, { timeoutMs: 120000 });
  return { output: (r.stdout || "") + (r.stderr || ""), code: r.code, cwd };
}

ipcMain.handle("term:cwd", wrap(async () => {
  if (!driver) return { cwd: null, connected: false };
  if (!termCwd) termCwd = await termStartDir(driver);
  return { cwd: termCwd, connected: true };
}));

ipcMain.handle("term:run", wrap(async ({ command }) => {
  const d = needDriver();
  if (!termCwd) termCwd = await termStartDir(d);
  const r = await termCommand(d, termCwd, command);
  termCwd = r.cwd;
  return r;
}));

/* ------------------------------------------------------------------ */
/* IPC: your own node, from Gonka Host Monitor/Vote/Optimize                    */
/* ------------------------------------------------------------------ */
// The monitor reaches a node's server on a connection of its own, so using
// it never disturbs a setup that is still running on another server.
let mineDriver = null, mineCwd = null;
const needMine = () => { if (!mineDriver) throw new Error("Not connected to your server."); return mineDriver; };

ipcMain.handle("mine:connect", wrap(async ({ server, password, passphrase }) => {
  if (mineDriver) { mineDriver.dispose(); mineDriver = null; }
  mineCwd = null;
  const s = server || {};
  const o = await openDriver(s.mode === "local" ? "local" : "ssh", {
    host: s.host, port: s.port, username: s.username,
    privateKeyPath: s.auth === "key" ? s.privateKeyPath : undefined,
    password: s.auth === "password" ? password : undefined,
    passphrase: s.auth === "key" ? passphrase || undefined : undefined
  });
  mineDriver = o.driver;
  mineCwd = await termStartDir(mineDriver);
  return { kind: o.kind, info: o.info, cwd: mineCwd };
}));
ipcMain.handle("mine:disconnect", wrap(async () => { if (mineDriver) mineDriver.dispose(); mineDriver = null; mineCwd = null; return true; }));
ipcMain.handle("mine:run", wrap(async ({ command }) => {
  const d = needMine();
  if (!mineCwd) mineCwd = await termStartDir(d);
  const r = await termCommand(d, mineCwd, command);
  mineCwd = r.cwd;
  return r;
}));
// What the connected server shows for the minutes around a re-measurement (src/services/machinelog.js): read-only.
// The sentences go to the window with marks where a time belongs, and the window writes those in its own language.
ipcMain.handle("mine:minute", wrap(async ({ at, machines }) => {
  const L = require("./src/services/machinelog");
  const r = await L.look(needMine(), { at, machines: (Array.isArray(machines) ? machines : []).map(String).slice(0, 40) });
  return { ...r, said: L.describe(r, { when: (s) => `@@w${Math.round(s)}@@`, span: (s) => `@@s${Math.round(s)}@@` }) };
}));
ipcMain.handle("mine:vote", wrap(async (a) => keys.vote({ ...a, seedApiUrl: (await seedForMonitor())[0] })));
ipcMain.handle("mine:shutdownStatus", wrap(async ({ address }) => {
  if (!monitor.looksLikeAddress(address)) throw new Error("That is not a Gonka address.");
  return mynode.shutdownStatus(await seedForMonitor(), mineDriver, String(address).trim());
}));
ipcMain.handle("mine:setMachines", wrap(async ({ enabled }) => mynode.setMachines(needMine(), !!enabled)));
ipcMain.handle("mine:claimReward", wrap(async () => mynode.claimReward(needMine())));
ipcMain.handle("mine:switchOff", wrap(async () => mynode.switchOff(needMine())));
