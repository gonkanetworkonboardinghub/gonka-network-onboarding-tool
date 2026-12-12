/**
 * Executor layer. One interface, two drivers:
 *   - LocalDriver  → the server is THIS machine (Linux, or Windows via WSL)
 *   - SshDriver    → the server is remote (rented from Spheron etc.)
 *
 * Both expose:
 *   exec(cmd, { onData, timeoutMs, env }) → { code, stdout, stderr }
 *   writeFile(remotePath, content)
 *   readFile(remotePath) → string
 *   dispose()
 *
 * All commands run through `bash -lc`, so the same command strings work
 * against both drivers. Sensitive values (passphrases) must be passed with
 * shq() escaping and are never logged.
 */

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

/** Shell-escape a value for safe single-quoted interpolation. */
function shq(s) {
  return "'" + String(s).replace(/'/g, `'\\''`) + "'";
}

class LocalDriver {
  constructor() {
    this.kind = "local";
    // On Windows, run everything inside WSL so bash/docker work.
    this.useWsl = process.platform === "win32";
  }

  exec(cmd, opts = {}) {
    return new Promise((resolve) => {
      // WSL note: `--exec` (-e) is required. Without it, wsl.exe routes the
      // command through interop that expands $VARIABLES before bash ever
      // parses them — a Windows PATH containing "Program Files (x86)" then
      // injects bare parentheses into the script (syntax error), and awk's
      // $2 silently vanishes (this corrupted the RAM reading). --exec passes
      // argv to bash verbatim.
      // Always run from $HOME, like an SSH session would. Otherwise relative
      // paths (the cloned gonka repo!) land in the app's install directory —
      // which every app update wipes, forcing a full re-download — and on
      // Windows that's also the slow /mnt/c filesystem instead of WSL-native.
      const homed = `cd "$HOME" 2>/dev/null; ${cmd}`;
      const args = this.useWsl ? ["-e", "bash", "-lc", homed] : ["-lc", homed];
      const bin = this.useWsl ? "wsl" : "bash";
      const child = spawn(bin, args, { env: { ...process.env, ...(opts.env || {}) } });
      let stdout = "", stderr = "", done = false;
      const timer = opts.timeoutMs
        ? setTimeout(() => { if (!done) { child.kill("SIGKILL"); } }, opts.timeoutMs)
        : null;
      child.stdout.on("data", (d) => { const t = d.toString(); stdout += t; opts.onData && opts.onData(t, "stdout"); });
      child.stderr.on("data", (d) => { const t = d.toString(); stderr += t; opts.onData && opts.onData(t, "stderr"); });
      if (opts.stdin) { child.stdin.write(opts.stdin); }
      child.stdin.end();
      child.on("close", (code) => { done = true; if (timer) clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
      child.on("error", (err) => { done = true; if (timer) clearTimeout(timer); resolve({ code: 127, stdout, stderr: String(err) }); });
    });
  }

  async writeFile(p, content) {
    if (this.useWsl) {
      // Write via a heredoc-free base64 round trip to avoid quoting issues.
      const b64 = Buffer.from(content, "utf8").toString("base64");
      const r = await this.exec(`mkdir -p $(dirname ${shq(p)}) && echo ${shq(b64)} | base64 -d > ${shq(p)}`);
      if (r.code !== 0) throw new Error(r.stderr || "write failed");
      return;
    }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content, "utf8");
  }

  async readFile(p) {
    if (this.useWsl) {
      const r = await this.exec(`cat ${shq(p)}`);
      if (r.code !== 0) throw new Error(r.stderr || "read failed");
      return r.stdout;
    }
    return fs.readFileSync(p, "utf8");
  }

  dispose() {}
}

/**
 * The private key in a key file, ready for ssh2, or an error that says what to
 * do. Takes "~/.ssh/key" as people write it, and the public half (".pub"),
 * often picked by mistake, when its private half sits beside it.
 */
function usableKey(file, passphrase) {
  let p = String(file).trim().replace(/^["']|["']$/g, "");
  if (/^~(?=$|[\\/])/.test(p)) p = path.join(os.homedir(), p.slice(1));
  if (/\.pub$/i.test(p) && fs.existsSync(p.slice(0, -4))) p = p.slice(0, -4);
  let data;
  try { data = fs.readFileSync(p); }
  catch (e) {
    // Said in words, without this computer's folders: a provider's example
    // ("ssh -i <private-key-path> user@host") names a key that is not a file.
    if (e.code === "ENOENT") {
      const shown = String(file).trim();
      throw new Error(`There is no SSH key file called "${shown}" on this computer` +
        (/[<>]/.test(shown) ? ": that is a placeholder from your provider's example command, not a file" : "") +
        `. If you made your key in GNOT, choose "Create an SSH key for me". Otherwise choose your key file, or paste the key itself.`);
    }
    throw new Error("Could not read the SSH key file: " + e.message);
  }
  const { utils } = require("ssh2");
  const key = utils.parseKey(data, passphrase || undefined);
  if (key instanceof Error) {
    if (/passphrase|encrypted/i.test(key.message)) throw new Error("This SSH key is protected by a passphrase. Enter it under Key passphrase.");
    throw new Error("This file isn't an SSH private key (" + key.message + "). Choose the key file without .pub, or paste the key itself.");
  }
  const k = Array.isArray(key) ? key[0] : key;
  if (k && typeof k.isPrivateKey === "function" && !k.isPrivateKey()) throw new Error("This is the public half of the key (the .pub file). Choose the private one, the file without .pub.");
  return data;
}

/*
 * Each server's identity, remembered.
 *
 * An SSH server proves who it is with a key of its own. The first time this
 * computer connects to an address, that key's fingerprint is written down
 * (trust on first use, as OpenSSH does). Every later connection to the same
 * address must show the same key: if it does not, the connection stops before
 * any password or command is sent, because something else may be answering in
 * the server's place. A person who installed the server again, or was given
 * the address of a new one, says so, and the new identity replaces the old.
 *
 * The file holds nothing secret: an address, a fingerprint and a date.
 */
let knownServersFile = null;
/** Where the identities are kept. Unset (some of the checks in scripts/), nothing is remembered and nothing refused. */
function setKnownServersFile(file) { knownServersFile = file || null; }
function readKnownServers() {
  try { const j = JSON.parse(fs.readFileSync(knownServersFile, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch (_) { return {}; }
}
function rememberServer(where, sha256) {
  if (!knownServersFile) return;
  try {
    const all = readKnownServers();
    all[where] = { sha256, since: new Date().toISOString().slice(0, 10) };
    fs.mkdirSync(path.dirname(knownServersFile), { recursive: true });
    fs.writeFileSync(knownServersFile, JSON.stringify(all, null, 2));
  } catch (_) { /* asked again next time */ }
}
/** A key's fingerprint as OpenSSH prints it (ssh-keygen -lf): SHA256: and the hash in base64. */
const fingerprint = (hex) => "SHA256:" + Buffer.from(String(hex || ""), "hex").toString("base64").replace(/=+$/, "");
const serverKey = (host, port) => `${String(host || "").trim().toLowerCase()}:${Number(port) || 22}`;
/**
 * What to make of the key a server showed. Pure.
 *   first     nothing was known for this address: connect, and remember it
 *   same      the key known for this address: connect
 *   replaced  another key, and the person said the server is new: connect, and remember the new one
 *   changed   another key: do not connect
 *   unkept    no file to remember in: connect
 */
function judgeIdentity(known, seen, trustNew) {
  if (!/^[0-9a-f]{64}$/.test(seen)) return { state: "changed", ok: false, seen, before: known || null };
  if (!known || !known.sha256) return { state: "first", ok: true, seen };
  if (known.sha256 === seen) return { state: "same", ok: true, seen };
  return trustNew ? { state: "replaced", ok: true, seen, before: known } : { state: "changed", ok: false, seen, before: known };
}
function identityChangedError(host, id) {
  const before = id.before || {};
  const e = new Error(
    `The server at ${host} does not identify itself as it did when this computer first connected to it` +
    (before.since ? ` (${before.since})` : "") + ". " +
    (before.sha256 ? `Its fingerprint then: ${fingerprint(before.sha256)}. ` : "") + `Now: ${fingerprint(id.seen)}. ` +
    "Nothing was sent to it. That is expected if you installed the server again or rented a new one at the same address. " +
    "If you did not, do not go on: something between this computer and the server may be answering in its place.");
  e.code = "SERVER_IDENTITY_CHANGED";
  e.identity = { host, now: fingerprint(id.seen), before: before.sha256 ? fingerprint(before.sha256) : null, since: before.since || null };
  return e;
}

class SshDriver {
  constructor() {
    this.kind = "ssh";
    this.identity = null;     // what the last connection made of the server's key: { state, fingerprint }
    this.conn = null;
    this.cfg = null;          // how to connect, kept in memory only, to connect again
    this.reopening = null;
    this.disposed = false;
  }

  /**
   * cfg: { host, port, username, password?, privateKeyPath?, passphrase?, trustNewIdentity? }
   * trustNewIdentity: the person said this address now belongs to a new or
   * reinstalled server; the key it shows replaces the one remembered. It
   * counts for this one connection only.
   */
  connect(cfg) {
    this.cfg = { ...cfg };      // a copy of its own: what the caller holds is never changed
    this.disposed = false;
    return this.open();
  }

  /**
   * Open the connection. One that drops later (providers close idle ones, and
   * networks blip: on 29 October 2026 a Spheron server's connection was gone
   * after the setup sat waiting, and every command after it said "Not
   * connected") is marked gone, and the next command opens a new one.
   */
  open() {
    const cfg = this.cfg;
    const { Client } = require("ssh2");
    return new Promise((resolve, reject) => {
      const conn = new Client();
      let settled = false;
      const connCfg = {
        host: cfg.host,
        port: cfg.port || 22,
        username: cfg.username,
        readyTimeout: 20000,
        keepaliveInterval: 15000
      };
      // A key and a password can both be given: each is tried in turn. A key
      // that can't be used only stops the connection when there is no password.
      if (cfg.privateKeyPath) {
        try {
          connCfg.privateKey = usableKey(cfg.privateKeyPath, cfg.passphrase);
          if (cfg.passphrase) connCfg.passphrase = cfg.passphrase;
        } catch (e) {
          if (!cfg.password) return reject(e);
        }
      }
      if (cfg.password) {
        connCfg.password = cfg.password;
        connCfg.tryKeyboard = true;
        conn.on("keyboard-interactive", (n, i, il, prompts, finish) => finish(prompts.map(() => cfg.password)));
      }
      if (!connCfg.privateKey && !connCfg.password) return reject(new Error("Enter a password, or an SSH key file."));
      // The server's own key is looked at before anything is sent to it (see "Each server's identity", above).
      const where = serverKey(cfg.host, cfg.port);
      let id = null;
      connCfg.hostHash = "sha256";
      connCfg.hostVerifier = (hashed) => {
        const seen = String(hashed || "").toLowerCase();
        id = knownServersFile ? judgeIdentity(readKnownServers()[where], seen, !!cfg.trustNewIdentity) : { state: "unkept", ok: true, seen };
        return id.ok;
      };
      const gone = () => { if (this.conn === conn) this.conn = null; };
      conn
        .on("ready", () => {
          settled = true; this.conn = conn;
          if (id && (id.state === "first" || id.state === "replaced")) rememberServer(where, id.seen);
          if (id) this.identity = { state: id.state, fingerprint: fingerprint(id.seen) };
          // Said once: from here on the address is known, and a dropped connection opened again must show the same key.
          delete cfg.trustNewIdentity;
          resolve();
        })
        .on("error", (err) => {
          if (settled) return gone();
          settled = true;
          reject(id && !id.ok ? identityChangedError(cfg.host, id) : err);
        })
        .on("close", gone)
        .on("end", gone)
        .connect(connCfg);
    });
  }

  /** The live connection, opened again when it has dropped. */
  async live(onData) {
    if (this.conn) return this.conn;
    if (this.disposed || !this.cfg) throw new Error("Not connected to a server yet.");
    if (!this.reopening) this.reopening = this.open().finally(() => { this.reopening = null; });
    try { await this.reopening; }
    catch (e) { const err = new Error("The connection to your server dropped, and GNOT couldn't connect again: " + (e.message || e)); if (e && e.code) err.code = e.code; throw err; }
    onData && onData("(The connection to your server had dropped; GNOT connected again.)\n", "stdout");
    return this.conn;
  }

  /** Run fn on the live connection; if the connection turns out to be gone before anything started, connect again and run it once more. */
  async withConn(fn, onData) {
    const conn = await this.live(onData);
    try { return await fn(conn); }
    catch (e) {
      if (!/Not connected|No response from server|socket|ECONNRESET|EPIPE/i.test(String(e && e.message))) throw e;
      if (this.conn === conn) this.conn = null;
      return fn(await this.live(onData));
    }
  }

  async exec(cmd, opts = {}) {
    const full = `bash -lc ${shq(cmd)}`;
    try {
      return await this.withConn((conn) => new Promise((resolve, reject) => {
        // ssh2 throws "Not connected" right away when the socket has closed: nothing ran, so it can run again.
        conn.exec(full, { pty: false, env: opts.env }, (err, stream) => {
          if (err) return /Not connected|No response from server/i.test(String(err.message || err)) ? reject(err) : resolve({ code: 255, stdout: "", stderr: String(err) });
          let stdout = "", stderr = "";
          const timer = opts.timeoutMs ? setTimeout(() => { try { stream.close(); } catch (_) {} }, opts.timeoutMs) : null;
          stream.on("data", (d) => { const t = d.toString(); stdout += t; opts.onData && opts.onData(t, "stdout"); });
          stream.stderr.on("data", (d) => { const t = d.toString(); stderr += t; opts.onData && opts.onData(t, "stderr"); });
          if (opts.stdin) stream.write(opts.stdin);
          stream.on("close", (code) => { if (timer) clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
        });
      }), opts.onData);
    } catch (e) {
      return { code: 255, stdout: "", stderr: String((e && e.message) || e) };
    }
  }

  writeFile(remotePath, content) {
    return this.withConn((conn) => new Promise((resolve, reject) => {
      conn.sftp((err, sftp) => {
        if (err) return reject(err);
        const dir = remotePath.split("/").slice(0, -1).join("/") || "/";
        // mkdir -p over exec (sftp has no recursive mkdir)
        this.exec(`mkdir -p ${shq(dir)}`).then(() => {
          const ws = sftp.createWriteStream(remotePath);
          ws.on("close", () => resolve());
          ws.on("error", reject);
          ws.end(Buffer.from(content, "utf8"));
        });
      });
    }));
  }

  readFile(remotePath) {
    return this.withConn((conn) => new Promise((resolve, reject) => {
      conn.sftp((err, sftp) => {
        if (err) return reject(err);
        sftp.readFile(remotePath, (e, buf) => (e ? reject(e) : resolve(buf.toString("utf8"))));
      });
    }));
  }

  dispose() {
    this.disposed = true;
    try { this.conn && this.conn.end(); } catch (_) {}
    this.conn = null;
  }
}

/**
 * localExec — always runs on THIS machine (used for cold-key operations,
 * which must never touch the server, even in SSH mode).
 */
const localMachine = new LocalDriver();

module.exports = { LocalDriver, SshDriver, localMachine, shq, setKnownServersFile, _internal: { usableKey, judgeIdentity, fingerprint, serverKey, identityChangedError } };
