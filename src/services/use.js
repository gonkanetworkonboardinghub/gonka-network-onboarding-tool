/**
 * use.js — "Use Gonka": asking Gonka's models from this app.
 *
 * The network takes payment only through prepaid sessions that a short, voted
 * list of addresses may open, so people reach it through a service that holds
 * one. Here that service is GNOT's own Use Gonka service, the same one the GNOT
 * website's chat talks to. It speaks the usual chat-completions language, plus
 * three small calls of its own:
 *
 * (On GNOT's website the service is ONE function, so a base that ends in /functions/<name> is asked
 * with ?do=start, ?do=me, ?do=models and ?do=chat instead of these paths.)
 *   POST /start  (Bearer key)    -> { balance_ngonka, started_ngonka }
 *        Opens the balance of a code that was made ON THIS COMPUTER. No account, no email. The service never
 *        sees the code: "key" is a login key made from it (a one-way fingerprint). started_ngonka is what the
 *        service put on it to start with; it is 0 when the day's starting amounts are all taken.
 *   GET  /me     (Bearer key)    -> { balance_ngonka, started_ngonka, added_ngonka, spent_ngonka, tokens, answers,
 *                                     by_model: [{ id, answers, tokens, ngonka }], chats: "code" | "device", since,
 *                                     per_token_ngonka, pay: { address, memo }, adds: [{ t, ngonka, tx }] }
 *        pay.memo is a mark of its own for the memo field, NEVER the code: a payment is a public record on the chain,
 *        and the code opens the balance. adds[].tx is the payment's transaction on the chain (64 hex digits).
 *   GET  /models                 -> { data: [{ id, name, note }], start_ngonka, per_token_ngonka, web: { read, search } | null }
 *        start_ngonka is what a newcomer starts with today; 0 when the day's starting amounts are taken.
 *        web says what an answer can do on the internet through the service: read a page, search (null: neither).
 *   POST /web    (Bearer key)    { kind: "search", query } -> { query, results: [{ title, url, text, date? }] }
 *                                { kind: "read", url, from } -> { url, title, text, from, to, chars, more_from, links }
 *        The SERVICE searches and fetches; this app never fetches an address a model names. Nothing searched or read
 *        is stored there, only how many searches and pages a code used in a day.
 *   POST /chat/completions (Bearer key)    as everywhere; each answer carries `usage`, and
 *        `x_gonka: { ngonka, balance_ngonka }`: what it cost and what is left.
 *   Chats saved "with my code" (the start; the person can change it to "on this device"):
 *   GET  /pieces -> { mode, pieces: [{ name, t, size }], used, max }     GET /piece?name= -> { name, t, data }
 *   POST /put { name, t, data }    POST /drop { name }    POST /mode { mode }
 *        `data` is a chat locked on this computer with a second key made from the code, so the service keeps
 *        pieces it cannot open. The GNOT website does exactly the same: a code typed there brings the same chats.
 *
 * What stays on this computer and goes nowhere: the code, the list of folders, the files in them, and the list
 * of answers with what was asked. The conversations stay here too when the person chose "on this device"; saved
 * "with my code" they also go to the service, locked. The code is kept sealed by the operating system's own key
 * store where there is one. It is never sent anywhere: not to the service either.
 *
 * Until the service has an address (knowledge.js useGonka.base) nothing here is
 * reachable, and the home screen shows no Use Gonka card.
 *
 * make(dir, deps) keeps everything under `dir`. deps: base() the service's
 * address, safeStorage (Electron's, optional), maxTokens(), timeoutMs(), fetch,
 * turnWaitMs() and turnEveryMs() (how long an answer waits its turn, and how often it asks again).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const toolArgs = require("./toolargs");
const workspace = require("./workspace");

const OFF = "Use Gonka is not switched on in this version.";

/* ---- the internet: two tools that the service carries out (see doWeb in the website's gnot-use function) ---- */
const SEARCH_TOOL = {
  type: "function",
  function: {
    name: "search_web",
    description: "Search the internet. Gives back a few results, each with its title, its address and a short piece of its text. For what is current, and for what you are not sure of.",
    parameters: { type: "object", properties: { query: { type: "string", description: "What to search for: a few words, as one types them into a search engine." } }, required: ["query"] }
  }
};
const READ_TOOL = {
  type: "function",
  function: {
    name: "read_page",
    description: "Read one page of the internet, by its address. Only an address that stands in this chat is opened: one the person wrote, one a search found, or a link on a page you read here. A long page comes in parts.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "The page's full address, copied exactly." },
        from: { type: "integer", description: "Only to read on in a long page: the number the last part gave. Leave it out to read from the top." }
      },
      required: ["url"]
    }
  }
};
const webOf = (w) => (w && typeof w === "object" && (w.read || w.search) ? { read: !!w.read, search: !!w.search } : null);
const MAX_ANSWERS = 500;      // the list of answers kept on this computer
const FILE_KEEP = 200000;     // a file's text is kept in its chat up to this length, so the chat shows it elsewhere too

/* ---- the code, and the two keys made from it. The GNOT website does the same, sign for sign. ---- */
const SIGNS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // 32 signs, none that look alike
const CODE_SHAPE = /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/;
const makeCode = () => [0, 1, 2, 3].map(() => Array.from(crypto.randomBytes(5), (b) => SIGNS[b % 32]).join("")).join("-");
/** A code as a person may type it: small letters, spaces instead of the lines, no lines at all. */
const tidyCode = (text) => { const raw = String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); return raw.length === 20 ? raw.match(/.{5}/g).join("-") : raw; };
const loginOf = (code) => crypto.createHash("sha256").update("gnot-use login 1:" + code, "utf8").digest("hex");
const lockKeyOf = (code) => crypto.createHash("sha256").update("gnot-use lock 1:" + code, "utf8").digest();
/** value -> locked text. Layout: 1 (version), 0 or 1 (packed small), 12 random bytes, the locked bytes with their seal. */
function lock(code, value) {
  const body = zlib.deflateRawSync(Buffer.from(JSON.stringify(value), "utf8"));
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", lockKeyOf(code), iv);
  return Buffer.concat([Buffer.from([1, 1]), iv, c.update(body), c.final(), c.getAuthTag()]).toString("base64");
}
/** locked text -> value. Throws when the code is not the one it was locked with. */
function unlock(code, text) {
  const all = Buffer.from(String(text || ""), "base64");
  if (all.length < 31 || all[0] !== 1) throw new Error("This was saved by a newer version of GNOT.");
  const d = crypto.createDecipheriv("aes-256-gcm", lockKeyOf(code), all.subarray(2, 14));
  d.setAuthTag(all.subarray(all.length - 16));
  let body = Buffer.concat([d.update(all.subarray(14, all.length - 16)), d.final()]);
  if (all[1] === 1) body = zlib.inflateRawSync(body);
  return JSON.parse(body.toString("utf8"));
}

const roomRefused = (e) => /max_?(new_?)?tokens|context length|maximum context|too (large|long)/i.test(String(e && e.message));

function make(dir, deps = {}) {
  const baseOf = deps.base || (() => "");
  const safe = deps.safeStorage || null;
  /*
   * How much room an answer gets, and how long to wait for it. Services default to something small, and a reply
   * that runs out of room in the middle of a tool call arrives as half a line of JSON. Nothing streams while
   * tools are in play, so a whole file arrives at once at the end: minutes of silence are normal.
   */
  const maxTokens = deps.maxTokens || (() => 8192);
  const timeoutMs = deps.timeoutMs || (() => 600000);
  // The service writes a few answers at a time for one code. One more waits its turn here and starts by itself.
  const turnWaitMs = deps.turnWaitMs || (() => 5 * 60 * 1000);
  const turnEveryMs = deps.turnEveryMs || (() => 2500);
  const pause = (ms, signal) => new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
  const fetchFn = deps.fetch || fetch;

  const stateFile = () => path.join(dir, "state.json");
  const answersFile = () => path.join(dir, "answers.json");
  const chatsDir = () => { const d = path.join(dir, "chats"); fs.mkdirSync(d, { recursive: true }); return d; };
  const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (_) { return fallback; } };
  const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
  const state = () => { const s = read(stateFile(), {}); return { code: null, model: null, ...s, folders: Array.isArray(s.folders) ? s.folders : [] }; };
  const num = (v) => Math.max(0, Math.round(Number(v) || 0));
  const newId = () => crypto.randomBytes(6).toString("hex");
  const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);

  /* ---- the code ---------------------------------------------------------- */

  /** Null when there is none, or when the saved one can't be read back on this computer (a copied profile). */
  function codeOf(s = state()) {
    if (!s.code) return null;
    try {
      const buf = Buffer.from(String(s.code).slice(2), "base64");
      const code = String(s.code).startsWith("s:") ? safe.decryptString(buf) : buf.toString("utf8");
      return CODE_SHAPE.test(code) ? code : null;
    } catch (_) { return null; }
  }
  function keepCode(code) {
    const s = state();
    s.codeSaved = false;
    s.code = safe && safe.isEncryptionAvailable() ? "s:" + safe.encryptString(code).toString("base64") : "p:" + Buffer.from(code, "utf8").toString("base64");
    write(stateFile(), s);
  }

  /* ---- talking to the service -------------------------------------------- */

  /** The login key rides in every request, so it may only travel encrypted, except to this computer itself (tests). */
  function base() {
    const b = String(baseOf() || "").trim().replace(/\/+$/, "");
    let u;
    try { u = new URL(b); } catch (_) { throw new Error(OFF); }
    const local = u.hostname === "127.0.0.1" || u.hostname === "localhost";
    if (u.protocol !== "https:" && !local) throw new Error(OFF);
    return b;
  }
  /** On GNOT's website the service is one function, asked with ?do=start|me|models|chat; anywhere else, the usual paths. */
  const addressOf = (b, pathname, query = "") => (/\/functions\/[a-z0-9-]+$/.test(b) ? b + "?do=" + pathname.split("/")[1] + (query ? "&" + query : "") : b + pathname + (query ? "?" + query : ""));
  async function errorOf(res, own) {
    let body = null;
    try { body = await res.json(); } catch (_) {}
    const e = body && body.error;
    const said = typeof e === "string" ? e : (e && e.message) || "";
    // own: the service's own sentence is the answer (the internet: "today's searches are used up", "the page did not open")
    const err = new Error(own && said && res.status !== 401 && res.status !== 402 ? said :
      res.status === 402 ? "Your GNK is used up. Add GNK to go on."
        : res.status === 401 || (res.status === 403 && !said) ? "Use Gonka does not know this code."
          : res.status === 429 ? "Gonka is busy right now. Wait a moment and ask again."
            : said && res.status !== 500 ? said : `The service answered ${res.status}. ${said}`.trim());
    err.status = res.status;
    return err;
  }
  async function call(pathname, { method = "GET", body, code, auth = true, signal, timeout = 30000, query = "", own = false } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (auth) {
      const c = code || codeOf();
      if (!c) throw new Error("There is no code on this computer yet.");
      headers.Authorization = "Bearer " + loginOf(c);     // the code itself is never sent
    }
    const url = addressOf(base(), pathname, query);
    let res;
    try {
      res = await fetchFn(url, {
        method, headers, body: body ? JSON.stringify(body) : undefined,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout)
      });
    } catch (e) {
      if (signal && signal.aborted) { const stop = new Error("Stopped."); stop.stopped = true; throw stop; }
      const late = e && e.name === "TimeoutError";
      const lost = new Error(late ? "No answer came in time. Gonka may be busy; ask again."
        : "The Use Gonka service could not be reached. Check the internet connection and ask again.");
      lost.soft = !late;      // a connection that could not be made: turn asks again (see there)
      throw lost;
    }
    if (!res.ok) throw await errorOf(res, own);
    return res;
  }

  /** What this window may know without asking the service anything. */
  function status() {
    const s = state();
    let on = true;
    try { base(); } catch (_) { on = false; }
    return { on, hasCode: !!codeOf(s), codeUnreadable: !!s.code && !codeOf(s), codeSaved: !!s.codeSaved, model: s.model || null, ask: s.ask === "auto" ? "auto" : "first", folders: folders(), chatsMode: syncState().mode, syncTrouble };
  }

  /** A code for this computer, the first time something is asked. It is made here; nothing is asked of the person. */
  async function start() {
    if (codeOf()) return me();
    const code = makeCode();
    await call("/start", { method: "POST", code, body: {} });
    keepCode(code);
    writeSync({ sync: {}, gone: [], mode: "code" });
    return me();
  }

  /**
   * A code the person already has, from the website or another computer. Checked with the service before it takes
   * the place of anything. Chats that are saved with the code used until now stay with that code and make room
   * here; chats that are on this computer only are nowhere else, so they stay.
   */
  async function setCode(text) {
    const c = tidyCode(text);
    if (!CODE_SHAPE.test(c)) throw new Error("That does not look like a code. A code has four groups of five signs.");
    const old = codeOf();
    if (c === old) return { ...(await me()), same: true };
    let j;
    try { j = await (await call("/me", { code: c })).json(); }
    catch (e) { throw e.status === 401 || e.status === 403 ? new Error("Use Gonka does not know this code. Check each sign.") : e; }
    const sy = syncState();
    if (old && sy.mode !== "device") for (const chat of listChats()) if (sy.sync[chat.id] === chat.updated) fs.rmSync(path.join(chatsDir(), safeId(chat.id) + ".json"), { force: true });
    writeSync({ sync: {}, gone: [], mode: j && j.chats === "device" ? "device" : "code" });
    keepCode(c);
    setCodeSaved(true);   // a person who types a code has it: they are not told to write it down again
    const now = await me();
    if (now.chatsMode !== "device") await sync(true);
    return now;
  }

  /** The balance and what came in, from the service; the list of answers, from this computer. */
  async function me() {
    const j = await (await call("/me")).json();
    const code = codeOf();
    return {
      code, balance: num(j.balance_ngonka), started: num(j.started_ngonka), added: num(j.added_ngonka), spent: num(j.spent_ngonka),
      tokens: num(j.tokens), perToken: Number(j.per_token_ngonka) || 0, since: num(j.since), answersN: num(j.answers),
      byModel: (Array.isArray(j.by_model) ? j.by_model : []).slice(0, 50).map((m) => ({ id: String(m.id || ""), n: num(m.answers), tokens: num(m.tokens), ngonka: num(m.ngonka) })),
      chatsMode: noteMode(j.chats === "device" ? "device" : "code"),
      // No memo of its own, or the code itself as the memo: adding GNK stays shut. A payment's memo is public for good.
      pay: j.pay && j.pay.address && j.pay.memo && String(j.pay.memo) !== code ? { address: String(j.pay.address), memo: String(j.pay.memo) } : null,
      adds: (Array.isArray(j.adds) ? j.adds : []).slice(0, 200).map((a) => ({ t: Number(a.t) || 0, ngonka: num(a.ngonka), tx: /^[0-9a-f]{64}$/i.test(String(a.tx || "")) ? String(a.tx).toUpperCase() : "" })),
      answers: answers()
    };
  }

  /** What anybody may know before they have a code: the models, what a newcomer starts with today, the price. */
  async function info() {
    const j = await (await call("/models", { auth: false })).json();
    return {
      models: ((j && j.data) || []).map((m) => ({ id: String(m.id || ""), name: String(m.name || m.id || ""), note: String(m.note || ""), since: Date.parse(m.since) || 0, sinceEpoch: num(m.since_epoch) })).filter((m) => m.id),
      start: num(j && j.start_ngonka), startFull: num(j && j.start_full_ngonka) || num(j && j.start_ngonka), perToken: Number(j && j.per_token_ngonka) || 0,
      web: webOf(j && j.web)        // what an answer can do on the internet here: { read, search }, or null
    };
  }
  /**
   * The internet, for an answer that needs it: one search, or one page. The service does it; this computer fetches
   * nothing a model names. What comes back is what the model is told. id: the answer it belongs to, so that Stop ends it.
   */
  const looking = new Map();
  async function web({ id, kind, query, url, from, lang } = {}) {
    const k = kind === "search" ? "search" : "read";
    const body = k === "search" ? { kind: k, query: String(query || "").slice(0, 300), lang: String(lang || "").slice(0, 5) }
      : { kind: k, url: String(url || "").slice(0, 2000), from: Math.max(0, Math.floor(Number(from) || 0)), lang: String(lang || "").slice(0, 5) };
    const ctl = new AbortController();
    if (id) looking.set(id, ctl);
    try { return await (await call("/web", { method: "POST", body, signal: ctl.signal, timeout: 45000, own: true })).json(); }
    finally { if (id && looking.get(id) === ctl) looking.delete(id); }
  }
  const models = async () => (await info()).models;
  /** How much Use Gonka was used by everyone since it opened: accounts, answers and tokens, and which model answered
   *  how much. No GNK, nothing about anyone. */
  async function stats() {
    const j = await (await call("/stats", { auth: false })).json();
    return {
      accounts: num(j && j.accounts), tokens: num(j && j.tokens), answers: num(j && j.answers),
      models: (Array.isArray(j && j.models) ? j.models : []).map((m) => ({ id: String((m && m.id) || ""), name: String((m && (m.name || m.id)) || ""), answers: num(m && m.answers), tokens: num(m && m.tokens) })).filter((m) => m.id),
      since: /^\d{4}-\d{2}-\d{2}$/.test(String(j && j.since)) ? String(j.since) : "", asOf: num(j && j.as_of)
    };
  }
  function setModel(id) { const s = state(); s.model = String(id || "") || null; write(stateFile(), s); return s.model; }
  /** Files in the folder: asked for one by one ("first", the start), or made and changed without asking ("auto"). */
  function setAsk(mode) { const s = state(); s.ask = mode === "auto" ? "auto" : "first"; write(stateFile(), s); return s.ask; }
  /** The person said they wrote their code down (or took that back). */
  function setCodeSaved(yes) { const s = state(); s.codeSaved = yes !== false; write(stateFile(), s); return s.codeSaved; }

  /* ---- asking ------------------------------------------------------------ */

  const running = new Map();   // request id -> AbortController

  /** Tokens in and out, and what the service says it cost and left. */
  function usageOf(data) {
    const u = (data && data.usage) || {}, x = (data && data.x_gonka) || {};
    const tin = num(u.prompt_tokens), tout = num(u.completion_tokens);
    return {
      tin, tout, tokens: tin + tout,
      ngonka: x.ngonka === undefined ? null : num(x.ngonka),
      balance: x.balance_ngonka === undefined ? null : num(x.balance_ngonka)
    };
  }

  /** What a write that is still arriving says so far: the file's name, how many lines, and the last few. */
  function peek(raw) {
    const s = String(raw || "");
    const name = /"file"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(s);
    const at = /"(?:text|content)"\s*:\s*"/.exec(s);
    let text = "";
    if (at) {
      const rest = s.slice(at.index + at[0].length);
      const end = /(^|[^\\])(\\\\)*"/.exec(rest);          // the quote that closes it, if it has come
      const body = end ? rest.slice(0, end.index + end[0].length - 1) : rest.replace(/\\$/, "");
      text = body.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_m, c) => (c === "n" ? "\n" : c === "t" ? "\t" : c === "r" ? "" : c[0] === "u" ? String.fromCharCode(parseInt(c.slice(1), 16)) : c));
    }
    const lines = text ? text.split("\n") : [];
    return { file: name ? name[1].replace(/\\(.)/g, "$1") : "", append: /"append"\s*:\s*true/.test(s), lines: lines.length, chars: text.length, tail: lines.slice(-5).map((l) => l.slice(0, 160)).join("\n") };
  }

  /**
   * One turn: the question and everything said before go out, and the model either answers with words or asks
   * for tools to be run (create a file, read one). The loop around this lives in the screen, because a call that
   * changes something has to be shown to the person and agreed to before it happens.
   *
   * Everything streams. onEvent receives { type: "delta", content, reasoning } as the words arrive and
   * { type: "tool", index, name, file, lines, tail } while a tool call is arriving, a few times a second, so a
   * long file is seen being written instead of waited for in silence. A call is only handed back once all of
   * it is here; one that was cut off in the middle is marked, never run. Stopped by the person: the words that
   * had arrived are the answer, and no tool call comes back.
   *
   * When the service says it is already writing as many answers for this code as it writes at a time, this one
   * waits its turn: onEvent gets { type: "wait", on: true }, the ask is made again every little while, and
   * { type: "wait", on: false } follows when it was taken. Only after turnWaitMs() does it give up.
   */
  const SOFT_TRIES = 3;      // how many times a later reply of an answer is asked for again when it fails before anything came
  async function turn({ id, model, messages, tools, round } = {}, onEvent = () => {}) {
    const m = model || state().model;
    if (!m) throw new Error("No model chosen yet.");
    const ctl = new AbortController();
    if (id) running.set(id, ctl);
    try {
      const withTools = tools && tools.length ? { tools, tool_choice: "auto" } : {};
      const ask = (stream, room) => call("/chat/completions", {
        method: "POST", timeout: timeoutMs(), signal: ctl.signal,
        // x_round: an answer can take several asks (a file is written, then words follow); only the first counts as an answer
        body: { model: m, messages, ...withTools, stream, ...(stream ? { stream_options: { include_usage: true } } : {}), ...(room ? { max_tokens: maxTokens() } : {}), x_round: num(round) }
      });
      const first = async () => {
        try { return await ask(true, true); }
        catch (e) {
          if (roomRefused(e)) return ask(true, false);
          // A service that will not stream an answer that may call tools is asked for the whole answer at once.
          if (withTools.tools && (e.status === 400 || e.status === 422)) return ask(false, true);
          throw e;
        }
      };
      let content = "", reasoning = "", finish = null, stopped = false, cut = false;
      let last = {}, calls = [];
      // A reply that failed before anything of it came (a host that did not start, a connection that dropped for a
      // moment) is asked for again: once for the first reply of an answer, a few times for a later one, where giving
      // up would throw away what the answer already holds. The website has the same.
      for (let tries = 0; ; tries++) {
        content = ""; reasoning = ""; finish = null; stopped = false; cut = false; last = {}; calls = [];
        try {
          let res, waited = false;
          for (const from = Date.now(); ;) {
            try { res = await first(); break; }
            catch (e) {
              if (e.status !== 429 || Date.now() - from >= turnWaitMs()) throw e;
              waited = true;
              onEvent({ type: "wait", on: true });
              await pause(turnEveryMs(), ctl.signal);
              if (ctl.signal.aborted) { const stop = new Error("Stopped."); stop.stopped = true; throw stop; }
            }
          }
          if (waited) onEvent({ type: "wait", on: false });
          if (/application\/json/i.test(res.headers.get("content-type") || "")) {
            // the whole answer in one piece
            const data = await res.json();
            const choice = (data.choices && data.choices[0]) || {};
            const msg = choice.message || {};
            content = msg.content || ""; reasoning = msg.reasoning_content || msg.reasoning || ""; finish = choice.finish_reason || null;
            Object.assign(last, { usage: data.usage, x_gonka: data.x_gonka });
            (msg.tool_calls || []).forEach((c) => calls.push({ id: c.id, name: c.function && c.function.name, raw: (c.function && c.function.arguments) || "{}" }));
            if (content || reasoning) onEvent({ type: "delta", content, reasoning });
          } else {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buf = "", told = 0;
            const tell = (i, force) => {
              const now = Date.now();
              if (!force && now - told < 180) return;
              told = now;
              onEvent({ type: "tool", index: i, name: calls[i].name || "", ...peek(calls[i].raw) });
            };
            try {
              for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                buf += decoder.decode(value, { stream: true });
                let nl;
                while ((nl = buf.indexOf("\n")) >= 0) {
                  const line = buf.slice(0, nl).trim();
                  buf = buf.slice(nl + 1);
                  if (!line.startsWith("data:")) continue;
                  const data = line.slice(5).trim();
                  if (data === "[DONE]") continue;
                  let j;
                  try { j = JSON.parse(data); } catch (_) { continue; }
                  if (j.error) {
                    // A host that fails in the middle of its reply is the same as a connection that broke: what arrived
                    // counts, and the answer goes on from there. The closing figures still follow, so reading goes on.
                    if (content || reasoning || calls.length) { cut = true; continue; }
                    const said = new Error(typeof j.error === "string" ? j.error : j.error.message || "The service reported an error.");
                    said.soft = true;      // nothing had come yet: it is asked for again
                    throw said;
                  }
                  if (j.usage) last.usage = j.usage;
                  if (j.x_gonka) last.x_gonka = j.x_gonka;
                  const choice = j.choices && j.choices[0];
                  if (!choice) continue;
                  // Why it stopped comes on the last piece; without it an answer that ran out of room just ends mid-sentence.
                  if (choice.finish_reason) finish = choice.finish_reason;
                  const d = choice.delta;
                  if (!d) continue;
                  const piece = { type: "delta", content: d.content || "", reasoning: d.reasoning_content || d.reasoning || "" };
                  if (piece.content || piece.reasoning) { content += piece.content; reasoning += piece.reasoning; onEvent(piece); }
                  for (const c of d.tool_calls || []) {
                    const i = Number(c.index) || 0;
                    calls[i] = calls[i] || { id: null, name: "", raw: "" };
                    if (c.id) calls[i].id = c.id;
                    if (c.function && c.function.name) calls[i].name = c.function.name;
                    if (c.function && typeof c.function.arguments === "string") calls[i].raw += c.function.arguments;
                    tell(i, false);
                  }
                }
              }
            } catch (e) {
              // Stopped by the person: nothing of it counts. Stopped here (the window saw a model that only thinks, or a
              // reply that went silent; see stop) or out of time: the reply broke off, and what arrived of it counts.
              if (ctl.signal.aborted) { if (ctl.here) cut = true; else stopped = true; }
              else if (e && e.name === "TimeoutError") cut = true;
              // The connection broke while the reply was coming: what arrived still counts, and the answer goes on from
              // there (see answer in renderer/use.js). When nothing had come yet, it is asked for again (below).
              else if (content || reasoning || calls.length) cut = true;
              else if (e && e.soft) throw e;
              else { const lost = new Error("The Use Gonka service could not be reached. Check the internet connection and ask again."); lost.soft = true; throw lost; }
            }
            if (!stopped) calls.forEach((c, i) => { if (c) tell(i, true); });
          }
          break;
        } catch (e) {
          if (!(e && e.soft) || ctl.signal.aborted || tries >= (num(round) > 0 ? SOFT_TRIES : 1)) throw e;
          await pause((tries + 1) * 2000, ctl.signal);
          if (ctl.signal.aborted) { if (ctl.here) { cut = true; break; } const stop = new Error("Stopped."); stop.stopped = true; throw stop; }
        }
      }

      const usage = usageOf(last);
      // a reply stopped here ends without its figures: it is counted the way the service counts it then
      if (cut && !last.usage) {
        usage.tin = Math.ceil(JSON.stringify({ model: m, messages, ...withTools, stream: true }).length / 4);
        usage.tout = Math.ceil((content.length + reasoning.length + calls.reduce((a, c) => a + (c ? String(c.raw || "").length + String(c.name || "").length : 0), 0)) / 4);
        usage.tokens = usage.tin + usage.tout;
      }
      return {
        content, reasoning, finish, stopped, cut, model: m, usage,
        // `how` says what had to be done to read the arguments: nothing, a repair, or nothing doing because they
        // stop in the middle. Models pack a whole file into a JSON string and get the escaping wrong all the
        // time; see toolargs.js.
        toolCalls: stopped ? [] : calls.filter(Boolean).map((c, i) => {
          const raw = c.raw || "{}";
          const { args, how } = toolArgs.read(raw, c.name);
          // a write that was cut off on the way: what did arrive of it, so that it need not be written all over again
          const cut = how === "cut" && c.name === "write_file" ? toolArgs.cutWrite(raw) : undefined;
          return { id: c.id || "call_" + i, name: c.name, args, rawArgs: raw, how, whole: how === "clean" || how === "repaired", cut };
        }),
        // A service does not always admit to stopping at the limit, so the token count is checked too.
        hitLimit: finish === "length" || (usage.tout > 0 && usage.tout >= maxTokens() - 8)
      };
    } finally { if (id) running.delete(id); }
  }

  /** Stops an ask. here: only this one ask is ended, as a reply that broke off; the answer it belongs to goes on. */
  function stop(id, { here = false } = {}) {
    const look = looking.get(id);
    if (look && !here) { looking.delete(id); look.abort(); }      // it was looking something up: that ends too
    const ctl = running.get(id);
    if (ctl) { if (here) ctl.here = true; ctl.abort(); }
    return !!ctl;
  }

  /* ---- the list of answers, on this computer only ------------------------- */

  const answers = () => { const a = read(answersFile(), []); return Array.isArray(a) ? a : []; };
  /** One finished answer: when, what was asked (its first words), the model, the tokens and the GNK. */
  function noteAnswer({ what, model, tin, tout, ngonka, where } = {}) {
    const list = answers();
    list.unshift({ t: Date.now(), what: String(what || "").replace(/\s+/g, " ").trim().slice(0, 120), model: String(model || ""), tin: num(tin), tout: num(tout), ngonka: ngonka == null ? null : num(ngonka), where: String(where || "") });
    write(answersFile(), list.slice(0, MAX_ANSWERS));
    return list.length;
  }

  /* ---- conversations: on this computer, and with the code as locked pieces when the person has it so ---- */

  function listChats() {
    const out = [];
    for (const f of fs.readdirSync(chatsDir())) {
      if (!f.endsWith(".json")) continue;
      const c = read(path.join(chatsDir(), f), null);
      if (c && c.id) out.push({ id: c.id, title: c.title || "", folderId: c.folderId || null, updated: c.updated || 0, files: Array.isArray(c.files) ? c.files : [] });
    }
    return out.sort((a, b) => b.updated - a.updated);
  }
  function loadChat(id) {
    const c = read(path.join(chatsDir(), safeId(id) + ".json"), null);
    if (!c) throw new Error("That conversation is not on this computer any more.");
    return c;
  }
  /** Saved here, and a moment later with the code. `quiet` is for a chat that just came from there. */
  function saveChat(chat, { touch = true, quiet = false } = {}) {
    const c = { ...chat, id: safeId(chat.id || newId()) };
    if (touch || !c.updated) c.updated = Date.now();
    fs.writeFileSync(path.join(chatsDir(), c.id + ".json"), JSON.stringify(c));
    if (!quiet) push(c.id);
    return { id: c.id, updated: c.updated };
  }
  /** A new name, another folder. It counts as a change, so it reaches the other places the code is used in. */
  function changeChat(id, change = {}) {
    const c = loadChat(id);
    if (typeof change.title === "string" && change.title.trim()) c.title = change.title.trim().slice(0, 80);
    if ("folderId" in change) c.folderId = change.folderId && state().folders.some((f) => f.id === change.folderId) ? change.folderId : null;
    // the model this chat is answered by: each chat keeps its own
    if (typeof change.model === "string") c.model = change.model.slice(0, 160) || null;
    // how this chat goes about files in its folder: each chat keeps its own
    if (change.ask === "auto" || change.ask === "first") c.ask = change.ask;
    return saveChat(c);
  }
  function deleteChat(id) {
    const name = safeId(id);
    fs.rmSync(path.join(chatsDir(), name + ".json"), { force: true });
    const sy = syncState();
    if (sy.sync[name] != null) { delete sy.sync[name]; if (!sy.gone.includes(name)) sy.gone.push(name); writeSync(sy); flushGone().catch(() => {}); }
    return true;
  }

  /* ---- chats that go with the code: locked pieces at the service ---------- */

  const syncFile = () => path.join(dir, "sync.json");
  /** sync: chat id -> the time of the version that is saved with the code. gone: deleted here, still to be deleted there. */
  function syncState() {
    const s = read(syncFile(), {});
    return { sync: s.sync && typeof s.sync === "object" ? s.sync : {}, gone: Array.isArray(s.gone) ? s.gone : [], mode: s.mode === "device" ? "device" : "code" };
  }
  const writeSync = (v) => write(syncFile(), v);
  /** What the service says about how this code's chats are saved (another computer may have changed it). */
  function noteMode(mode) {
    const sy = syncState();
    if (sy.mode !== mode) writeSync(mode === "device" ? { sync: {}, gone: [], mode } : { ...sy, mode });
    return mode;
  }
  const withCode = () => !!codeOf() && syncState().mode !== "device";
  let syncTrouble = "", syncing = null, lastSync = 0;
  const waiting = new Map();
  /** A changed chat is saved with the code a moment later, so quick changes go as one. */
  function push(name) {
    if (!withCode()) return;
    clearTimeout(waiting.get(name));
    const timer = setTimeout(() => { waiting.delete(name); send(name).catch(() => {}); }, 900);
    if (timer.unref) timer.unref();
    waiting.set(name, timer);
  }
  /** What goes with the code of one chat: its words, and each file's name and text. Never where a folder is on this computer. */
  const pieceOf = (c) => ({ v: 1, id: c.id, title: c.title || "", folderId: c.folderId || null, updated: c.updated, msgs: Array.isArray(c.msgs) ? c.msgs : [] });
  async function send(name) {
    if (!withCode()) return false;
    const c = read(path.join(chatsDir(), safeId(name) + ".json"), null);
    if (!c || !c.id) return false;
    try {
      await call("/put", { method: "POST", body: { name: c.id, t: c.updated, data: lock(codeOf(), pieceOf(c)) } });
      const sy = syncState(); sy.sync[c.id] = c.updated; writeSync(sy);
      syncTrouble = "";
      return true;
    } catch (e) { if (e.status !== 409) syncTrouble = e.message; return false; }
  }
  /** Everything that still waits to be saved with the code goes now (the app is closing, or a check wants it). */
  async function flush() {
    const names = [...waiting.keys()];
    names.forEach((n) => { clearTimeout(waiting.get(n)); waiting.delete(n); });
    for (const n of names) await send(n);
    await flushGone();
  }
  async function flushGone() {
    if (!withCode()) return;
    for (const name of [...syncState().gone]) {
      try { await call("/drop", { method: "POST", body: { name } }); const sy = syncState(); sy.gone = sy.gone.filter((x) => x !== name); writeSync(sy); } catch (_) { break; }
    }
  }
  /** The files a chat made in folders of this computer, for the list at the left. */
  const filesOf = (msgs) => {
    const files = [];
    (msgs || []).forEach((m) => ((m && m.parts) || []).forEach((p) => { if (p && p.type === "file" && p.stage === "done" && p.folderId && !files.some((x) => x.name === p.name && x.folderId === p.folderId)) files.push({ name: p.name, folderId: p.folderId }); }));
    return files;
  };
  /**
   * Brings this computer and the pieces saved with the code to the same state. The newer side of each chat wins.
   * A chat that was saved with the code before and is no longer there was deleted somewhere else: it goes here too.
   * The website's groups of chats (the piece "index") are left alone: this app's folders are real folders here.
   * Answers { mode, changed, trouble }.
   */
  function sync(force) {
    if (!withCode()) return Promise.resolve({ mode: syncState().mode, changed: false, trouble: "" });
    if (syncing) return syncing;
    if (!force && Date.now() - lastSync < 20000) return Promise.resolve({ mode: "code", changed: false, trouble: syncTrouble });
    syncing = (async () => {
      let changed = false;
      try {
        await flushGone();
        const j = await (await call("/pieces")).json();
        syncTrouble = "";
        if (j.mode === "device") { noteMode("device"); return { mode: "device", changed: false, trouble: "" }; }
        const remote = new Map(((j && j.pieces) || []).map((p) => [String(p.name), num(p.t)]));
        const code = codeOf();
        const sy = syncState();
        const mineOf = () => new Map(listChats().map((c) => [c.id, c.updated || 0]));
        let mine = mineOf();
        for (const [name, t] of remote) {
          if (name === "index" || name !== safeId(name) || sy.gone.includes(name)) continue;
          const here = mine.get(name) || 0;
          if (t <= here && sy.sync[name] != null) continue;
          if (t < here) continue;                               // this computer's is newer: it is sent below
          if (t === here && sy.sync[name] === t) continue;
          let value;
          try { value = unlock(code, (await (await call("/piece", { query: "name=" + encodeURIComponent(name) })).json()).data); } catch (_) { continue; }
          if (!value || value.id !== name) continue;
          const msgs = Array.isArray(value.msgs) ? value.msgs : [];
          fs.writeFileSync(path.join(chatsDir(), name + ".json"), JSON.stringify({ id: name, title: String(value.title || "").slice(0, 80), folderId: value.folderId || null, updated: num(value.updated) || t, msgs, files: filesOf(msgs) }));
          sy.sync[name] = t; changed = true;
        }
        for (const name of Object.keys(sy.sync)) {
          if (remote.has(name)) continue;
          fs.rmSync(path.join(chatsDir(), safeId(name) + ".json"), { force: true });
          delete sy.sync[name]; changed = true;
        }
        writeSync({ ...syncState(), sync: sy.sync });
        // what this computer has and the service has not, or has older
        mine = mineOf();
        for (const [id, t] of mine) if (!remote.has(id) || remote.get(id) < t) await send(id);
        return { mode: "code", changed, trouble: syncTrouble };
      } catch (e) { syncTrouble = e.message; return { mode: syncState().mode, changed, trouble: syncTrouble }; }
      finally { lastSync = Date.now(); syncing = null; }
    })();
    return syncing;
  }
  /** How the chats are saved. To "device": the locked copy at the service is deleted at once. To "code": everything here is locked and saved with it. */
  async function setChatsMode(mode) {
    const to = mode === "device" ? "device" : "code";
    if (codeOf()) await call("/mode", { method: "POST", body: { mode: to } });
    waiting.forEach((timer) => clearTimeout(timer)); waiting.clear();
    writeSync({ sync: {}, gone: [], mode: to });
    syncTrouble = "";
    if (to === "code" && codeOf()) await sync(true);
    return to;
  }

  /* ---- one file with every chat, locked with the code (the same file the website saves and opens) ---- */

  function exportFile(filePath) {
    const code = codeOf();
    if (!code) throw new Error("There is no code on this computer yet.");
    const chats = listChats().map((c) => pieceOf(loadChat(c.id))).map(({ v, ...c }) => c);
    fs.writeFileSync(filePath, JSON.stringify({ gnot: "use-gonka-chats", v: 1, made: new Date().toISOString(), data: lock(code, { v: 1, folders: [], chats }) }));
    return chats.length;
  }
  /** Opens a saved file. `code` is asked for when the file was locked with another code than the one in use here. */
  function importFile(filePath, code) {
    const none = "This is not a file saved from Use Gonka.";
    let j;
    try { if (fs.statSync(filePath).size > 40e6) throw new Error(none); j = JSON.parse(fs.readFileSync(filePath, "utf8")); } catch (_) { throw new Error(none); }
    if (!j || j.gnot !== "use-gonka-chats" || typeof j.data !== "string") throw new Error(none);
    let value;
    try { value = unlock(tidyCode(code) || codeOf() || "", j.data); }
    catch (_) { const e = new Error("This file was locked with another code. Type the code it was saved with."); e.needsCode = true; throw e; }
    const mine = new Map(listChats().map((c) => [c.id, c.updated || 0]));
    let added = 0;
    for (const c of (value && value.chats) || []) {
      const id = c && c.id ? safeId(c.id) : "";
      if (!id || (mine.has(id) && mine.get(id) >= (num(c.updated) || 0))) continue;
      const msgs = Array.isArray(c.msgs) ? c.msgs : [];
      saveChat({ id, title: String(c.title || "").slice(0, 80), folderId: c.folderId || null, updated: num(c.updated) || Date.now(), msgs, files: filesOf(msgs) }, { touch: false });
      added++;
    }
    return added;
  }

  /* ---- folders the person chose, and the tools inside one ----------------- */

  function folders() {
    return state().folders.map((f) => {
      let there = false;
      try { there = fs.statSync(f.path).isDirectory(); } catch (_) {}
      return { id: f.id, name: f.name, path: f.path, open: !!f.open, there };
    });
  }
  /** Only ever called with what the system's own folder window returned (main.js). */
  function addFolder(dirPath) {
    const real = fs.realpathSync(String(dirPath || ""));
    if (!fs.statSync(real).isDirectory()) throw new Error("That isn't a folder.");
    const s = state();
    const had = s.folders.find((f) => f.path === real);
    if (had) { had.open = true; write(stateFile(), s); return had.id; }
    const f = { id: newId(), name: path.basename(real) || real, path: real, open: true };
    s.folders.push(f);
    write(stateFile(), s);
    return f.id;
  }
  function changeFolder(id, change = {}) {
    const s = state();
    const f = s.folders.find((x) => x.id === id);
    if (!f) throw new Error("That folder is not on the list any more.");
    if (typeof change.name === "string" && change.name.trim()) f.name = change.name.trim().slice(0, 60);
    if ("open" in change) f.open = !!change.open;
    write(stateFile(), s);
    return true;
  }
  /** Off the list. The folder itself and everything in it stay exactly as they are. */
  function removeFolder(id) {
    const s = state();
    s.folders = s.folders.filter((f) => f.id !== id);
    write(stateFile(), s);
    return true;
  }
  function toolsAt(folderId) {
    const f = state().folders.find((x) => x.id === folderId);
    if (!f) throw new Error("That folder is not on the list any more.");
    try { return workspace.at(f.path); } catch (_) { throw new Error("That folder can't be found on this computer any more."); }
  }
  const wsDescribe = ({ folderId, name, args } = {}) => toolsAt(folderId).describe(name, args || {});
  const wsRun = ({ folderId, name, args } = {}) => toolsAt(folderId).run(name, args || {});
  /** One file of a chosen folder goes to the computer's bin. `trash` is the system's own (main.js hands it over). */
  const wsDelete = ({ folderId, args } = {}, trash) => toolsAt(folderId).remove((args || {}).file, trash);
  /** The full path of a file inside a chosen folder, for opening it. Refused when it would land outside. */
  const wsPath = ({ folderId, file } = {}) => {
    const abs = toolsAt(folderId).resolveInside(file);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`There is no "${file}" in this folder.`);
    return abs;
  };
  const wsRead = ({ folderId, file } = {}) => toolsAt(folderId).read(file);

  return {
    status, start, setCode, me, info, web, stats, models, setModel, setAsk, setCodeSaved, turn, peek, stop, noteAnswer, answers,
    listChats, loadChat, saveChat, changeChat, deleteChat,
    sync, flush, setChatsMode, exportFile, importFile,
    // is anything still waiting to be saved with the code, or to be deleted there?
    hasWaiting: () => waiting.size > 0 || (withCode() && syncState().gone.length > 0),
    folders, addFolder, changeFolder, removeFolder, wsDescribe, wsRun, wsDelete, wsPath, wsRead,
    // With a folder: look, read, write, delete. Without one the model may still offer a file; the person is then asked where it may go.
    // When the service says an answer can use the internet, the two tools for it go along too.
    toolsFor: (folderId, webNow) => {
      const w = webOf(webNow);
      return [...(folderId ? workspace.TOOLS : workspace.TOOLS.filter((x) => x.function.name === "write_file")), ...(w && w.search ? [SEARCH_TOOL] : []), ...(w && w.read ? [READ_TOOL] : [])];
    },
    needsPermission: (name) => workspace.NEEDS_PERMISSION.has(name)
  };
}

module.exports = { make, OFF, FILE_KEEP, tidyCode, CODE_SHAPE, loginOf, lock, unlock };
