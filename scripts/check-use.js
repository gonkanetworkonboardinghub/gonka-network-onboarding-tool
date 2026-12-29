/**
 * check-use.js — Use Gonka's engine (src/services/use.js, workspace.js), checked without the network.
 *
 *   node scripts/check-use.js
 *
 * A small made-up service runs on this computer for the length of the check and answers the way the real one
 * is meant to. Looked at: nothing is reachable until the service has an address; the code is made here, kept
 * sealed and never sent (the service gets a login key made from it); a balance, an answer that streams, an answer
 * that asks for a file to be written, a stop in the middle, an empty balance; chats saved with the code as locked
 * pieces, between two computers; and that the folder tools never leave the folder that was chosen.
 * Everything is written under a throwaway folder in the system's temp place.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Use = require("../src/services/use");

let ok = 0, bad = 0;
function check(name, pass, detail) {
  if (pass) ok++; else { bad++; console.log(`FAIL  ${name}${detail !== undefined ? "\n   " + JSON.stringify(detail) : ""}`); }
}
// two lists that must be the same, item for item
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
const throwsWith = async (fn, re) => { try { await fn(); return false; } catch (e) { return re.test(e.message) ? true : e.message; } };

const seen = [];                 // every request the made-up service got
let balance = 100000000;         // 0.1 GNK
let mode = "ok";
let webNow = { read: true, search: true };   // what the made-up service says an answer can do on the internet
let webMode = "ok";
const accounts = new Map();      // login key -> { mode, pieces: name -> { t, data } }

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : null;
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || null, body });
    // the same service as one website function, asked with ?do=
    const fn = /^\/functions\/gnot-use\?do=(start|me|models|chat|pieces|piece|put|drop|mode|web)(?:&(.*))?$/.exec(req.url);
    if (fn) req.url = "/v1/" + (fn[1] === "chat" ? "chat/completions" : fn[1]) + (fn[2] ? "?" + fn[2] : "");
    const json = (status, v) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
    // the service never sees a code: only a login key made from it, 64 hex digits
    const key = (/^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization || "") || [])[1] || "";
    const acc = accounts.get(key) || null, known = !!acc;
    if (req.url === "/v1/start" && req.method === "POST") {
      if (!key) return json(400, { error: { message: "no login key" } });
      if (!acc) accounts.set(key, { mode: "code", pieces: new Map() });
      return json(200, { balance_ngonka: balance, started_ngonka: 100000000 });
    }
    if (req.url === "/v1/models") return json(200, { data: [{ id: "deepseek-v4-flash", name: "DeepSeek V4 Flash", note: "", since: "2026-08-13", since_epoch: 359 }, { id: "glm-5.3-flash", name: "GLM 5.3 Flash" }, { name: "no id" }], start_ngonka: 100000000, start_full_ngonka: 100000000, per_token_ngonka: 15, ...(webNow === undefined ? {} : { web: webNow }) });
    // the internet: the service searches and reads, and says in its own words when it cannot
    if (req.url === "/v1/web") {
      if (req.method !== "POST") return json(405, { error: { message: "POST only" } });
      if (!known) return json(401, { error: { message: "unknown code" } });
      if (webMode === "used") return json(429, { error: { message: "Today's searches with this code are used up. A page can still be read by its address." } });
      if (webMode === "gone") return json(404, { error: { message: "That page does not exist (404)." } });
      if (webMode === "slow") return setTimeout(() => json(200, { query: body.query, results: [] }), 4000);
      if (body.kind === "search") return json(200, { query: body.query, results: [{ title: "Harbor news", url: "https://example.org/harbor", text: "The harbor opens at nine.", date: "2026-12-26" }] });
      return json(200, { url: body.url, title: "Harbor", text: "The harbor opens at nine.", from: body.from || 0, to: 25, chars: 25, more_from: null, links: [{ text: "Tides", url: "https://example.org/tides" }] });
    }
    if (/^\/v1\/(pieces|piece|put|drop|mode)\b/.test(req.url)) {
      if (!known) return json(401, { error: { message: "unknown code" } });
      const what = /^\/v1\/(\w+)/.exec(req.url)[1];
      if (what === "pieces") return json(200, { mode: acc.mode, pieces: [...acc.pieces].map(([name, p]) => ({ name, t: p.t, size: p.data.length })), used: 0, max: 3000000 });
      if (what === "piece") { const name = decodeURIComponent((/name=([^&]*)/.exec(req.url) || [])[1] || ""); const p = acc.pieces.get(name); return p ? json(200, { name, t: p.t, data: p.data }) : json(404, { error: "no such piece" }); }
      if (what === "put") { if (acc.mode === "device") return json(409, { error: "Your chats are kept on your devices only." }); if (mode === "full") return json(413, { error: "The room for chats saved with your code is full. Delete some chats, or keep them on this device." }); acc.pieces.set(body.name, { t: body.t, data: body.data }); return json(200, { ok: true }); }
      if (what === "drop") { acc.pieces.delete(body.name); return json(200, { ok: true }); }
      acc.mode = body.mode === "device" ? "device" : "code"; if (acc.mode === "device") acc.pieces.clear();
      return json(200, { ok: true, mode: acc.mode });
    }
    if (req.url === "/v1/me") {
      if (!known) return json(401, { error: { message: "unknown code" } });
      return json(200, { balance_ngonka: balance, started_ngonka: 100000000, added_ngonka: 0, spent_ngonka: 100000000 - balance, tokens: 846, per_token_ngonka: 15,
        answers: 3, by_model: [{ id: "deepseek-v4-flash", answers: 3, tokens: 846, ngonka: 12690 }], chats: acc.mode, since: 1765600000000,
        pay: { address: "gonka1madeupaddressforthecheck", memo: global.__memoIsCode ? global.__theCode : "GNOT-4821-7F" },
        adds: [{ t: 1765700000000, ngonka: 100000000, tx: "7c1f3a09b2e44d51a6c08f2be5d7913c40aa6e18f3b9d2c7e6a1054bd9a9e2f0" }, { t: 1765600000000, ngonka: 5, tx: "not a transaction" }] });
    }
    if (req.url === "/v1/chat/completions") {
      if (!known) return json(401, { error: "unknown code" });
      if (mode === "empty") return json(402, { error: { message: "no balance" } });
      if (mode === "busy") return json(429, { error: { message: "full" } });
      if (mode === "room" && body.max_tokens) return json(400, { error: { message: "max_tokens is too large for this model" } });
      if (mode === "nostream" && body.stream && body.tools) return json(400, { error: { message: "streaming is not available with tools" } });
      const x = { ngonka: 12690, balance_ngonka: (balance -= 12690) };
      const last = body.messages[body.messages.length - 1];
      const wantsFile = body.tools && last.role !== "tool";
      // the file's text packed badly, the way models do: real line breaks inside the JSON string
      const args = mode === "badly" ? '{"file": "index.html", "content": "<h1>Sunrise</h1>\n<p>Bread at six.</p>"}'
        // a part of a long file, in the shape the tool asks for now: the name, whether it adds to the end, then the text
        : mode === "parts" || mode === "broken" ? JSON.stringify({ file: "long.html", append: true, text: "<p>one</p>\n<p>two</p>\n<p>three</p>\n<p>four</p>\n<p>five</p>\n" })
        : JSON.stringify({ file: "index.html", content: "<h1>Sunrise</h1>\n" });
      if (body.stream && wantsFile) {
        // a tool call arrives in pieces: its name first, then its arguments a few characters at a time
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const send = (v) => res.write("data: " + JSON.stringify(v) + "\n\n");
        send({ choices: [{ delta: { content: "One moment. " } }] });
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "write_file", arguments: "" } }] } }] });
        const cut = mode === "cut" ? Math.floor(args.length / 2) : mode === "broken" ? args.length - 14 : args.length;
        for (let i = 0; i < cut; i += 9) send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(i, Math.min(cut, i + 9)) } }] } }] });
        // "broken": the connection to the network broke in the middle of the file; the reply just ends
        if (mode !== "broken") send({ choices: [{ delta: {}, finish_reason: mode === "cut" ? "length" : "tool_calls" }] });
        send({ choices: [], usage: { prompt_tokens: 300, completion_tokens: 40 }, x_gonka: x });
        res.write("data: [DONE]\n\n"); return res.end();
      }
      if (body.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const send = (v) => res.write("data: " + JSON.stringify(v) + "\n\n");
        if (body.tools) { send({ choices: [{ delta: { content: "The page is in your folder." }, finish_reason: "stop" }] }); send({ choices: [], usage: { prompt_tokens: 380, completion_tokens: 9 }, x_gonka: x }); res.write("data: [DONE]\n\n"); return res.end(); }
        send({ id: "r1", choices: [{ delta: { reasoning_content: "thinking " } }] });
        send({ id: "r1", choices: [{ delta: { content: "Gonka is " } }] });
        const rest = () => {
          send({ id: "r1", choices: [{ delta: { content: "a network." }, finish_reason: "stop" }] });
          send({ id: "r1", choices: [], usage: { prompt_tokens: 49, completion_tokens: 797 }, x_gonka: x });
          res.write("data: [DONE]\n\n"); res.end();
        };
        if (mode === "slow") { const timer = setTimeout(rest, 4000); req.on("close", () => clearTimeout(timer)); res.on("close", () => clearTimeout(timer)); } else rest();
        return;
      }
      if (wantsFile) return json(200, { choices: [{ message: { content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "write_file", arguments: args } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 300, completion_tokens: 40 }, x_gonka: x });
      return json(200, { choices: [{ message: { content: "The page is in your folder." }, finish_reason: "stop" }], usage: { prompt_tokens: 380, completion_tokens: 9 }, x_gonka: x });
    }
    json(404, { error: "not here" });
  });
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const BASE = `http://127.0.0.1:${server.address().port}/v1`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-check-use-"));
  // a stand-in for the system's key store: what it seals cannot be read as text
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s, "utf8").map((b) => b ^ 0x5a),
    decryptString: (b) => Buffer.from(b).map((x) => x ^ 0x5a).toString("utf8")
  };

  /* ---- not switched on ---- */
  const off = Use.make(path.join(tmp, "off"), { base: () => "" });
  check("no address: Use Gonka says it is off", off.status().on === false);
  check("no address: nothing can be started", (await throwsWith(() => off.start(), /not switched on/)) === true);
  const plainHttp = Use.make(path.join(tmp, "http"), { base: () => "http://example.com/v1" });
  check("an address without https is refused", plainHttp.status().on === false && (await throwsWith(() => plainHttp.models(), /not switched on/)) === true);
  check("nothing was sent anywhere so far", seen.length === 0, seen);

  /* ---- the code ---- */
  const dir = path.join(tmp, "use");
  const U = Use.make(dir, { base: () => BASE, safeStorage, maxTokens: () => 4096, timeoutMs: () => 20000, turnWaitMs: () => 600, turnEveryMs: () => 60 });
  check("switched on, no code yet", U.status().on === true && U.status().hasCode === false);
  check("asking without a code says so", (await throwsWith(() => U.me(), /no code on this computer/)) === true);
  const first = await U.start();
  const CODE = first.code;
  global.__theCode = CODE;
  check("start: a code made on this computer, four groups of five signs, and what the service put on it", Use.CODE_SHAPE.test(CODE) && first.balance === 100000000 && first.started === 100000000, first);
  const stored = fs.readFileSync(path.join(dir, "state.json"), "utf8");
  check("the code is not kept as readable text", !stored.includes(CODE) && /"code": "s:/.test(stored), stored);
  const KEY = "Bearer " + Use.loginOf(CODE);
  check("start and me carry the login key made from the code", /^Bearer [0-9a-f]{64}$/.test(KEY) && seen.find((r) => r.url === "/v1/start").auth === KEY && seen.find((r) => r.url === "/v1/me").auth === KEY);
  check("the login key cannot be turned back into the code, and another code makes another key", !KEY.includes(CODE) && Use.loginOf("ABCDE-FGHJK-LMNPQ-RSTUV") !== Use.loginOf(CODE));
  check("usage from the service: answers, by model, how the chats are saved", first.answersN === 3 && first.byModel.length === 1 && first.byModel[0].n === 3 && first.byModel[0].tokens === 846 && first.chatsMode === "code" && first.since === 1765600000000, first);
  const starts = seen.filter((r) => r.url === "/v1/start").length;
  await U.start();
  check("a second start asks for no second code", seen.filter((r) => r.url === "/v1/start").length === starts);
  check("me: where to send GNK, and a mark for the memo that is not the code", first.pay && first.pay.address === "gonka1madeupaddressforthecheck" && first.pay.memo === "GNOT-4821-7F" && first.pay.memo !== CODE && first.perToken === 15 && first.adds.length === 2, first);
  check("a payment carries its transaction; what is no transaction is left out", first.adds[0].tx === "7C1F3A09B2E44D51A6C08F2BE5D7913C40AA6E18F3B9D2C7E6A1054BD9A9E2F0" && first.adds[1].tx === "", first.adds);
  global.__memoIsCode = true;
  check("a service that wants the code itself in the memo: adding GNK stays shut, the chain is public", (await U.me()).pay === null);
  global.__memoIsCode = false;
  check("a code of the wrong shape is refused", (await throwsWith(() => U.setCode("not a code!"), /does not look like/)) === true);
  check("a code the service does not know is refused", (await throwsWith(() => U.setCode("ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ"), /does not know this code/)) === true);
  check("a code typed with small letters and spaces is read as the same code", Use.tidyCode(CODE.toLowerCase().replace(/-/g, " ")) === CODE && (await U.setCode(" " + CODE.toLowerCase().replace(/-/g, "  "))).same === true);
  check("writing the code down is remembered, and a new code forgets it", U.setCodeSaved(true) === true && U.status().codeSaved === true);
  check("and the code that was there is kept", (await U.me()).code === CODE);
  const noStore = Use.make(path.join(tmp, "nostore"), { base: () => BASE });
  const plain = await noStore.start();
  check("without a key store the code is still not written as it reads", !fs.readFileSync(path.join(tmp, "nostore", "state.json"), "utf8").includes(plain.code) && (await noStore.me()).code === plain.code && plain.code !== CODE);
  const copied = Use.make(dir, { base: () => BASE, safeStorage: { ...safeStorage, decryptString: () => { throw new Error("other computer"); } } });
  check("a code that can't be read back counts as none", copied.status().hasCode === false && copied.status().codeUnreadable === true);

  /* ---- models ---- */
  const info = await U.info();
  const models = info.models;
  check("models: listed, the nameless one left out, with the day each came to Gonka", models.length === 2 && models[0].id === "deepseek-v4-flash" && models[0].since === Date.parse("2026-08-13") && models[0].sinceEpoch === 359 && models[1].name === "GLM 5.3 Flash" && models[1].since === 0, models);
  check("with them: what a newcomer starts with today, on a full day, and the price", info.start === 100000000 && info.startFull === 100000000 && info.perToken === 15, info);
  check("models are asked for without the code", seen.filter((r) => r.url === "/v1/models").every((r) => r.auth === null));
  check("no model chosen: says so", (await throwsWith(() => U.turn({ id: "x", messages: [] }), /No model chosen/)) === true);
  U.setModel("deepseek-v4-flash");
  check("the chosen model is remembered", U.status().model === "deepseek-v4-flash");
  // files in the folder are asked for one by one until the person says otherwise, and only "auto" means otherwise
  check("files are asked for until the person chooses not to be asked, and the choice is remembered", U.status().ask === "first" && U.setAsk("auto") === "auto" && U.status().ask === "auto" && U.setAsk("anything else") === "first" && U.status().ask === "first");
  const lastAsk = () => seen.filter((r) => r.url === "/v1/chat/completions").pop().body;

  /* ---- an answer that streams ---- */
  const pieces = [];
  const a = await U.turn({ id: "a1", messages: [{ role: "user", content: "What is Gonka?" }] }, (ev) => pieces.push(ev));
  check("stream: the words arrive in pieces", pieces.filter((p) => p.content).length === 2 && pieces[0].reasoning === "thinking ", pieces);
  check("stream: the whole answer, tokens and GNK", a.content === "Gonka is a network." && a.reasoning === "thinking " && a.usage.tin === 49 && a.usage.tout === 797 && a.usage.ngonka === 12690 && a.usage.balance === 100000000 - 12690 && a.finish === "stop" && a.toolCalls.length === 0 && a.hitLimit === false, a);
  check("stream: the room for the answer is asked for, and no tools", lastAsk().max_tokens === 4096 && lastAsk().stream === true && lastAsk().model === "deepseek-v4-flash" && !("tools" in lastAsk()) && lastAsk().x_round === 0, lastAsk());

  mode = "slow";
  const slow = U.turn({ id: "a2", messages: [{ role: "user", content: "hello" }] }, (ev) => { if (ev.content) setTimeout(() => U.stop("a2"), 50); });
  const stopped = await slow;
  check("stop: what had arrived is the answer", stopped.stopped === true && stopped.content === "Gonka is " && stopped.toolCalls.length === 0, stopped);
  check("stop: nothing left running", U.stop("a2") === false);
  const here = await U.turn({ id: "a3", messages: [{ role: "user", content: "hello" }] }, (ev) => { if (ev.content) setTimeout(() => U.stop("a3", { here: true }), 50); });
  check("one ask stopped here (it only thought, or went silent): the reply broke off, and what arrived counts", here.stopped === false && here.cut === true && here.finish === null && here.content === "Gonka is " && here.usage.tin > 0 && here.usage.tout > 0 && here.usage.tokens === here.usage.tin + here.usage.tout && U.stop("a3") === false, here);
  mode = "ok";

  /* ---- an answer that asks for a file ---- */
  const watched = [];
  const turn = await U.turn({ id: "t1", messages: [{ role: "user", content: "Build a page" }], tools: U.toolsFor("some-folder"), round: 2 }, (ev) => watched.push(ev));
  check("a later ask inside one answer says which it is", lastAsk().x_round === 2);
  check("tools: the call is read once all of it has come", turn.toolCalls.length === 1 && turn.toolCalls[0].id === "c1" && turn.toolCalls[0].name === "write_file" && turn.toolCalls[0].args.file === "index.html" && turn.toolCalls[0].args.content === "<h1>Sunrise</h1>\n" && turn.toolCalls[0].how === "clean" && turn.toolCalls[0].whole && turn.content === "One moment. ", turn);
  const seenTool = watched.filter((e) => e.type === "tool");
  check("tools: the file is seen while it is being written", seenTool.length >= 1 && seenTool[seenTool.length - 1].file === "index.html" && seenTool[seenTool.length - 1].tail.startsWith("<h1>Sunrise</h1>") && seenTool[seenTool.length - 1].name === "write_file", seenTool);
  check("tools: asked with all five, streaming", lastAsk().stream === true && lastAsk().tools.length === 5 && lastAsk().tools.map((x) => x.function.name).join() === "list_files,read_file,write_file,change_file,delete_file" && lastAsk().tool_choice === "auto");
  check("without a folder only the offer of a file goes along", U.toolsFor(null).length === 1 && U.toolsFor(null)[0].function.name === "write_file");

  /* ---- the internet: the service searches and reads; this app fetches nothing a model names ---- */
  check("the service says what an answer can do on the internet", info.web && info.web.read === true && info.web.search === true, info.web);
  same("with the internet the two tools for it go along, after the folder's", U.toolsFor("f", info.web).map((x) => x.function.name), ["list_files", "read_file", "write_file", "change_file", "delete_file", "search_web", "read_page"]);
  same("and without a folder too", U.toolsFor(null, info.web).map((x) => x.function.name), ["write_file", "search_web", "read_page"]);
  same("reading only: no search tool", U.toolsFor(null, { read: true, search: false }).map((x) => x.function.name), ["write_file", "read_page"]);
  check("no word of the internet from the service: no tool for it", U.toolsFor("f", null).length === 5 && U.toolsFor("f", {}).length === 5 && U.toolsFor("f", "yes").length === 5);
  webNow = undefined;
  check("an older service that says nothing about the internet: none here", (await U.info()).web === null);
  webNow = { read: false, search: false };
  check("a service with the internet switched off: none here", (await U.info()).web === null);
  webNow = { read: true, search: true };
  const found = await U.web({ id: "w1", kind: "search", query: "harbor opening hours", lang: "en" });
  const webAsk = seen.filter((r) => r.url === "/v1/web").pop();
  check("a search is asked of the service, with the login key and never the code", found.results.length === 1 && found.results[0].url === "https://example.org/harbor" && webAsk.method === "POST" && /^Bearer [0-9a-f]{64}$/.test(webAsk.auth) && !JSON.stringify(webAsk).includes(CODE), webAsk);
  same("what goes with a search: the words and the language, nothing else", webAsk.body, { kind: "search", query: "harbor opening hours", lang: "en" });
  const pageRead = await U.web({ kind: "read", url: "https://example.org/harbor", from: 12000 });
  same("what goes with a page: its address and where to read on", seen.filter((r) => r.url === "/v1/web").pop().body, { kind: "read", url: "https://example.org/harbor", from: 12000, lang: "" });
  check("a page comes back with its text and its links", pageRead.title === "Harbor" && pageRead.text === "The harbor opens at nine." && pageRead.links[0].url === "https://example.org/tides");
  webMode = "used";
  check("searches used up: said in the service's own words, not as \"Gonka is busy\"", (await throwsWith(() => U.web({ kind: "search", query: "x" }), /^Today's searches with this code are used up/)) === true);
  webMode = "gone";
  check("a page that is not there: said in the service's own words", (await throwsWith(() => U.web({ kind: "read", url: "https://example.org/none" }), /^That page does not exist/)) === true);
  webMode = "slow";
  const slowLook = U.web({ id: "w2", kind: "search", query: "slow" }), slowAt = Date.now();
  setTimeout(() => U.stop("w2"), 150);
  check("Stop ends a search that is under way", (await throwsWith(() => slowLook, /./)) !== false && Date.now() - slowAt < 2500, Date.now() - slowAt);
  webMode = "ok";
  mode = "badly";
  const packed = await U.turn({ messages: [{ role: "user", content: "Build a page" }], tools: U.toolsFor("f") });
  check("tools: a badly packed file is read out all the same, and says so", packed.toolCalls[0].how === "repaired" && packed.toolCalls[0].whole && /Bread at six/.test(packed.toolCalls[0].args.content), packed.toolCalls[0]);
  mode = "cut";
  const cut = await U.turn({ messages: [{ role: "user", content: "Build a page" }], tools: U.toolsFor("f") });
  check("tools: a call cut off in the middle is marked, never whole", cut.toolCalls.length === 1 && cut.toolCalls[0].whole === false && cut.hitLimit === true, cut);
  mode = "parts";
  const seenParts = [];
  const partTurn = await U.turn({ messages: [{ role: "user", content: "Build a page" }], tools: U.toolsFor("f") }, (ev) => seenParts.push(ev));
  const pc = partTurn.toolCalls[0];
  check("tools: the name, 'append', then the text are read, and the text is handed on under one name", pc.how === "clean" && pc.whole && pc.args.file === "long.html" && pc.args.append === true && /<p>five<\/p>\n$/.test(pc.args.content) && pc.args.text === undefined, pc);
  const lastSeen = seenParts.filter((e) => e.type === "tool").pop();
  check("tools: while a part arrives, its file and that it adds to the end are known", !!lastSeen && lastSeen.file === "long.html" && lastSeen.append === true && lastSeen.lines >= 5, lastSeen);
  mode = "broken";
  const broken = await U.turn({ messages: [{ role: "user", content: "Build a page" }], tools: U.toolsFor("f") });
  const bc = broken.toolCalls[0];
  check("tools: a write whose connection broke keeps what arrived of it", !!bc && bc.whole === false && broken.finish === null && !!bc.cut && bc.cut.file === "long.html" && bc.cut.append === true && bc.cut.text.startsWith("<p>one</p>\n<p>two</p>\n") && bc.cut.text.includes("<p>four</p>\n") && !bc.cut.text.includes("five"), bc);
  const wf = U.toolsFor(null)[0].function.parameters;
  check("the offer of a file asks for the name first, the text last", JSON.stringify(wf.required) === '["file","append","text"]' && Object.keys(wf.properties).join() === "file,append,text", wf);
  mode = "nostream";
  const whole = await U.turn({ messages: [{ role: "user", content: "Build a page" }], tools: U.toolsFor("f") }, (ev) => watched.push(ev));
  check("a service that won't stream with tools is asked for the whole answer", whole.toolCalls.length === 1 && whole.toolCalls[0].args.file === "index.html" && whole.toolCalls[0].whole && lastAsk().stream === false, whole);
  mode = "ok";
  const stopFile = U.turn({ id: "t2", messages: [{ role: "user", content: "Build a page" }], tools: U.toolsFor("f") }, (ev) => { if (ev.type === "tool") U.stop("t2"); });
  const halted = await stopFile;
  check("stopped while a file was arriving: no call comes back", halted.stopped === true ? halted.toolCalls.length === 0 : halted.toolCalls.length === 1, halted);
  mode = "room";
  const again = await U.turn({ messages: [{ role: "user", content: "hi" }, { role: "tool", tool_call_id: "c1", content: "{}" }], tools: U.toolsFor("f") });
  check("a service that refuses the room is asked again without it", again.content === "The page is in your folder." && seen.filter((r) => r.url === "/v1/chat/completions").slice(-2).map((r) => !!r.body.max_tokens).join() === "true,false");
  mode = "empty";
  check("an empty balance says to add GNK", (await throwsWith(() => U.turn({ messages: [{ role: "user", content: "hi" }] }), /used up\. Add GNK/)) === true);
  mode = "busy";
  const fullFrom = Date.now();
  check("a full service says to wait, after waiting for a turn", (await throwsWith(() => U.turn({ id: "b", messages: [] }), /busy right now/)) === true && Date.now() - fullFrom >= 600, Date.now() - fullFrom);
  // as many answers as the service writes at a time are being written: one more waits its turn and starts by itself
  const waits = [];
  const queued = U.turn({ id: "q1", messages: [{ role: "user", content: "What is Gonka?" }] }, (ev) => { if (ev.type === "wait") waits.push(ev.on); });
  setTimeout(() => { mode = "ok"; }, 200);
  const came = await queued;
  check("a full service: the answer waits its turn and starts by itself", came.content === "Gonka is a network." && waits[0] === true && waits[waits.length - 1] === false && waits.filter((w) => w === false).length === 1, { content: came.content, waits });
  mode = "busy";
  const leftLine = U.turn({ id: "q2", messages: [{ role: "user", content: "hello" }] }, (ev) => { if (ev.type === "wait" && ev.on) setTimeout(() => U.stop("q2"), 20); });
  const leftFrom = Date.now();
  check("stopped while it waits its turn: it ends at once, as stopped", (await throwsWith(() => leftLine, /^Stopped\.$/)) === true && Date.now() - leftFrom < 500 && U.stop("q2") === false, Date.now() - leftFrom);
  mode = "ok";
  const dead = Use.make(path.join(tmp, "dead"), { base: () => "http://127.0.0.1:9/v1" });
  check("a service that can't be reached says so in plain words", (await throwsWith(() => dead.models(), /could not be reached/)) === true);

  /* ---- on GNOT's website the service is one function ---- */
  const site = Use.make(path.join(tmp, "site"), { base: () => BASE.replace(/\/v1$/, "/functions/gnot-use"), safeStorage, maxTokens: () => 4096, timeoutMs: () => 20000 });
  const before = seen.length;
  await site.start();
  await site.models();
  site.setModel("deepseek-v4-flash");
  const viaSite = await site.turn({ id: "s1", messages: [{ role: "user", content: "What is Gonka?" }] });
  const asked = seen.slice(before).map((r) => r.method + " " + r.url);
  check("a website function is asked with ?do= and nothing else", asked.join(" | ") === "POST /functions/gnot-use?do=start | GET /functions/gnot-use?do=me | GET /functions/gnot-use?do=models | POST /functions/gnot-use?do=chat", asked);
  check("and the answer comes back the same way", !!viaSite && typeof viaSite.content === "string" && viaSite.content.length > 0, viaSite);

  /* ---- folders, and the tools inside one ---- */
  const work = path.join(tmp, "my-website"), outside = path.join(tmp, "outside");
  fs.mkdirSync(work); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "secret.txt"), "not yours");
  const fid = U.addFolder(work);
  check("a chosen folder is on the list, under its own name", U.folders().length === 1 && U.folders()[0].name === "my-website" && U.folders()[0].there === true, U.folders());
  check("choosing it twice lists it once", U.addFolder(work) === fid && U.folders().length === 1);
  check("something that is not a folder is refused", (await throwsWith(() => U.addFolder(path.join(outside, "secret.txt")), /isn't a folder/)) === true);
  const about = U.wsDescribe({ folderId: fid, name: "write_file", args: turn.toolCalls[0].args });
  check("before a write: the whole text is there to be shown", about.file === "index.html" && about.content === "<h1>Sunrise</h1>\n" && about.replaces === false && !fs.existsSync(path.join(work, "index.html")), about);
  const wrote = U.wsRun({ folderId: fid, name: "write_file", args: turn.toolCalls[0].args });
  check("a write lands in the folder", wrote.file === "index.html" && fs.readFileSync(path.join(work, "index.html"), "utf8") === "<h1>Sunrise</h1>\n", wrote);
  U.wsRun({ folderId: fid, name: "write_file", args: { file: "index.html", content: "<p>more</p>\n", append: true } });
  check("adding to the end adds", fs.readFileSync(path.join(work, "index.html"), "utf8") === "<h1>Sunrise</h1>\n<p>more</p>\n");
  U.wsRun({ folderId: fid, name: "write_file", args: { file: "parts.md", append: false, text: "one\n" } });
  U.wsRun({ folderId: fid, name: "write_file", args: { file: "parts.md", append: true, text: "two\n" } });
  check("a write in the tool's own words (file, append, text) lands too, part after part", fs.readFileSync(path.join(work, "parts.md"), "utf8") === "one\ntwo\n" && U.wsDescribe({ folderId: fid, name: "write_file", args: { file: "parts.md", append: true, text: "three\n" } }).whole === "one\ntwo\nthree\n");
  check("a change says it replaces", U.wsDescribe({ folderId: fid, name: "write_file", args: { file: "index.html", content: "x" } }).replaces === true);
  check("reading and listing", U.wsRun({ folderId: fid, name: "read_file", args: { file: "index.html" } }).text.startsWith("<h1>") && U.wsRun({ folderId: fid, name: "list_files", args: {} }).entries.some((e) => e.name === "index.html"));
  for (const [name, file] of [["..", "../outside/secret.txt"], ["an absolute path", path.join(outside, "secret.txt")], ["a path that climbs back", "sub/../../outside/secret.txt"]]) {
    check(`reading through ${name} is refused`, (await throwsWith(() => U.wsRun({ folderId: fid, name: "read_file", args: { file } }), /outside the folder/)) === true);
    check(`writing through ${name} is refused`, (await throwsWith(() => U.wsRun({ folderId: fid, name: "write_file", args: { file, content: "x" } }), /outside the folder/)) === true);
  }
  check("nothing outside was touched", fs.readFileSync(path.join(outside, "secret.txt"), "utf8") === "not yours" && fs.readdirSync(outside).length === 1);
  let linked = false;
  try { fs.symlinkSync(outside, path.join(work, "way-out"), "junction"); linked = true; } catch (_) { /* this system won't make one */ }
  if (linked) {
    check("a link that leads out of the folder is not followed", (await throwsWith(() => U.wsRun({ folderId: fid, name: "read_file", args: { file: "way-out/secret.txt" } }), /outside the folder/)) === true);
    check("nor written through", (await throwsWith(() => U.wsRun({ folderId: fid, name: "write_file", args: { file: "way-out/new.txt", content: "x" } }), /outside the folder/)) === true && !fs.existsSync(path.join(outside, "new.txt")));
  }
  // a long file is read in parts of whole lines, and each part says how to read on
  {
    const long = Array.from({ length: 2500 }, (_, i) => "line " + (i + 1) + " of a long file, with some words to make it longer").join("\n") + "\n";
    fs.writeFileSync(path.join(work, "long.txt"), long);
    const got = []; let from = 1, first = null, last = null, n = 0;
    for (; n < 20;) { const r = U.wsRun({ folderId: fid, name: "read_file", args: { file: "long.txt", from } }); n++; got.push(r.text); if (!first) first = r; last = r; if (!r.more) break; from = r.to + 1; }
    check("a long file is read in parts: whole lines, how many there are, and where to read on", first.more === true && first.from === 1 && first.lines === 2501 && /read the rest with read_file and "from": \d+/.test(first.note) && JSON.stringify(first).length < 60000, { from: first.from, to: first.to, note: first.note });
    check("read in parts to its end, the file is whole", n > 1 && !last.more && got.join("\n") === long && /the end of the file/.test(last.note), { n });
    const small = U.wsRun({ folderId: fid, name: "read_file", args: { file: "parts.md" } });
    check("a short file comes whole, with no word about parts", small.more === undefined && small.note === undefined && small.from === undefined && small.lines === 3 && small.text === "one\ntwo\n", small);
    check("the person's own look at a file is the whole file", U.wsRead({ folderId: fid, file: "long.txt" }).text === long);
    const rf = U.toolsFor(fid).find((x) => x.function.name === "read_file").function;
    check("the model is told that a long file comes in parts", /comes in parts/.test(rf.description) && !!rf.parameters.properties.from && JSON.stringify(rf.parameters.required) === '["file"]');
  }
  // a piece of a file is changed without writing the file again
  fs.writeFileSync(path.join(work, "game.js"), "var speed = 0;\nfunction step() {\n  speed += 1;\n  draw();\n}\nfunction draw() {\n  paint(speed);\n}\n");
  // ---- deleting: one file, into the computer's bin, never for good from here ----
  {
    fs.writeFileSync(path.join(work, "old-note.md"), "old\n"); fs.mkdirSync(path.join(work, "sub"), { recursive: true }); fs.writeFileSync(path.join(work, "sub", "deep.txt"), "deep\n");
    const bin = [];
    const trash = async (abs) => { bin.push(abs); fs.renameSync(abs, abs + ".in-the-bin"); };
    const says = U.wsDescribe({ folderId: fid, name: "delete_file", args: { file: "old-note.md" } });
    check("a delete is described first: which file, and nothing is gone yet", says.file === "old-note.md" && says.deletes === true && fs.existsSync(path.join(work, "old-note.md")));
    check("the engine deletes nothing through the ordinary run", (await throwsWith(() => U.wsRun({ folderId: fid, name: "delete_file", args: { file: "old-note.md" } }), /into the computer's bin/)) === true && fs.existsSync(path.join(work, "old-note.md")));
    check("without the system's bin nothing is deleted", (await throwsWith(() => U.wsDelete({ folderId: fid, args: { file: "old-note.md" } }), /nothing was deleted/)) === true && fs.existsSync(path.join(work, "old-note.md")));
    const gone = await U.wsDelete({ folderId: fid, args: { file: "old-note.md" } }, trash);
    check("a delete hands the file to the bin, and only that file", gone.deleted === true && gone.file === "old-note.md" && bin.length === 1 && bin[0] === path.join(fs.realpathSync(work), "old-note.md") && !fs.existsSync(path.join(work, "old-note.md")) && fs.existsSync(path.join(work, "old-note.md.in-the-bin")));
    const deep = await U.wsDelete({ folderId: fid, args: { file: "sub/deep.txt" } }, trash);
    check("a file in a subfolder is deleted by its path", deep.file === "sub/deep.txt" && !fs.existsSync(path.join(work, "sub", "deep.txt")));
    const n = bin.length;
    check("a folder is not deleted", (await throwsWith(() => U.wsDelete({ folderId: fid, args: { file: "sub" } }, trash), /folder/)) === true && fs.existsSync(path.join(work, "sub")));
    check("nor the chosen folder itself", (await throwsWith(() => U.wsDelete({ folderId: fid, args: { file: "." } }, trash), /folder itself/)) === true && (await throwsWith(() => U.wsDelete({ folderId: fid, args: { file: "" } }, trash), /No file name/)) === true);
    check("a file that is not there is said so", (await throwsWith(() => U.wsDelete({ folderId: fid, args: { file: "nope.txt" } }, trash), /There is no "nope.txt"/)) === true);
    for (const [name, file] of [["..", "../outside/secret.txt"], ["an absolute path", path.join(outside, "secret.txt")]]) {
      check(`deleting through ${name} is refused`, (await throwsWith(() => U.wsDelete({ folderId: fid, args: { file } }, trash), /outside the folder/)) === true && fs.existsSync(path.join(outside, "secret.txt")));
    }
    if (fs.existsSync(path.join(work, "way-out"))) check("a link is not deleted, nor what it points to", (await throwsWith(() => U.wsDelete({ folderId: fid, args: { file: "way-out" } }, trash), /outside the folder|link/)) === true && fs.existsSync(path.join(outside, "secret.txt")));
    check("nothing else reached the bin", bin.length === n);
    check("a bin that fails leaves the file and says so", (await throwsWith(() => U.wsDelete({ folderId: fid, args: { file: "parts.md" } }, async () => { throw new Error("no bin"); }), /could not move "parts.md" to its bin/)) === true && fs.existsSync(path.join(work, "parts.md")));
    check("deleting needs a yes, like writing", U.needsPermission("delete_file") === true && U.needsPermission("write_file") === true && U.needsPermission("read_file") === false);
    const M = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
    check("the app's bin is the system's own: a file is trashed, never unlinked", /a.name === "delete_file" \? useGonka\.wsDelete\(a, \(abs\) => shell\.trashItem\(abs\)\)/.test(M) && !/unlinkSync|rmSync|fs\.rm\(|fs\.unlink\(/.test(fs.readFileSync(path.join(__dirname, "..", "src", "services", "workspace.js"), "utf8")));
  }
  const chg = U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "game.js", find: "  speed += 1;", replace: "  speed += 2;" } });
  check("a change tells the model how the lines read now", chg.reads_now && chg.reads_now.from_line === 1 && chg.reads_now.to_line === 5 && chg.reads_now.text === "var speed = 0;\nfunction step() {\n  speed += 2;\n  draw();\n}", chg.reads_now);
  {
    const dbl = U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "game.js", find: "  draw();", replace: "  draw();\n  draw();" } });
    check("a line doubled by a change shows in what the model is told", (dbl.reads_now.text.match(/draw\(\);/g) || []).length === 2 && dbl.reads_now.from_line === 3 && dbl.reads_now.to_line === 7, dbl.reads_now);
    const cut = U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "game.js", find: "  paint(speed);\n", replace: "" } });
    check("lines taken out: the model sees what stands around the gap", cut.reads_now.text === "}\nfunction draw() {\n}\n" && cut.reads_now.from_line === 5, cut.reads_now);
  }
  check("a change to a piece: the file as it would be, the line, and nothing written yet", chg.replaces === true && chg.line === 3 && chg.whole === "var speed = 0;\nfunction step() {\n  speed += 2;\n  draw();\n}\nfunction draw() {\n  paint(speed);\n}\n" && /speed \+= 1;/.test(fs.readFileSync(path.join(work, "game.js"), "utf8")), chg);
  const loose = U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "game.js", find: "speed += 1;   \ndraw();", replace: "speed += 3;\ndraw();" } });
  check("a piece copied without its spaces in front is found, and the new lines are moved in alike", !loose.error && /\n  speed \+= 3;\n  draw\(\);\n/.test(loose.whole), loose);
  const twice = U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "game.js", find: "}", replace: "} // end" } });
  check("a piece that stands twice is refused, and the model is told to give more of it", /stands 2 times in game\.js/.test(twice.error || "") && twice.whole === undefined, twice);
  const none = U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "game.js", find: "  speed += 1;\n  paint();", replace: "x" } });
  check("a piece that is not there is refused, with what the file reads at its first line", /not in game\.js as you wrote it/.test(none.error || "") && /line 3 of the file/.test(none.error) && /draw\(\);/.test(none.error), none);
  check("a change with nothing to look for is refused", /Nothing to look for/.test(U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "game.js", find: " ", replace: "x" } }).error || ""));
  check("a change to a file that is not there says so plainly", (await throwsWith(() => U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "nope.js", find: "a", replace: "b" } }), /There is no "nope\.js" in this folder/)) === true);
  check("a change through .. is refused", (await throwsWith(() => U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "../outside.js", find: "a", replace: "b" } }), /outside the folder/)) === true);
  check("a change to a picture is refused", (await throwsWith(() => { fs.writeFileSync(path.join(work, "b.png"), "x"); return U.wsDescribe({ folderId: fid, name: "change_file", args: { file: "b.png", find: "x", replace: "y" } }); }, /isn't text/)) === true);
  check("a change needs the person's yes, like a write", U.needsPermission("change_file") === true && U.needsPermission("write_file") === true && U.needsPermission("read_file") === false);
  {
    const toolArgs = require("../src/services/toolargs");
    const packedChange = toolArgs.read('{"file": "game.js", "find": "say("hi");\nnext();", "replace": "say("ho");\nnext();"}', "change_file");
    check("a badly packed change is read out all the same", packedChange.how === "repaired" && packedChange.args.file === "game.js" && packedChange.args.find === 'say("hi");\nnext();' && packedChange.args.replace === 'say("ho");\nnext();', packedChange);
    check("a change cut off in the middle is marked, never whole", toolArgs.read('{"file": "game.js", "find": "say(', "change_file").how === "cut");
  }
  check("a picture is refused by name", (() => { fs.writeFileSync(path.join(work, "a.png"), "x"); try { U.wsRun({ folderId: fid, name: "read_file", args: { file: "a.png" } }); return false; } catch (e) { return /picture/.test(e.message); } })());
  check("a file without a name is refused", (await throwsWith(() => U.wsRun({ folderId: fid, name: "write_file", args: { content: "x" } }), /No file name/)) === true);
  check("an unknown tool is refused", (await throwsWith(() => U.wsRun({ folderId: fid, name: "run_command", args: { cmd: "dir" } }), /Unknown tool/)) === true);
  check("the path of a file for opening it stays inside too", U.wsPath({ folderId: fid, file: "index.html" }) === path.join(fs.realpathSync(work), "index.html") && (await throwsWith(() => U.wsPath({ folderId: fid, file: "../outside/secret.txt" }), /outside the folder/)) === true);
  check("only write_file needs a yes", U.needsPermission("write_file") && !U.needsPermission("read_file") && !U.needsPermission("list_files"));
  U.changeFolder(fid, { name: "  Bakery  ", open: false });
  check("a folder's name here can change; its place cannot", U.folders()[0].name === "Bakery" && U.folders()[0].open === false && U.folders()[0].path === fs.realpathSync(work));

  /* ---- conversations ---- */
  const saved = U.saveChat({ id: "../../evil", title: "Build a page", folderId: fid, msgs: [{ who: "you", text: "Build a page" }] });
  check("a conversation's name can't lead out of its folder", saved.id === "evil" && fs.existsSync(path.join(dir, "chats", "evil.json")) && fs.readdirSync(tmp).every((f) => !/evil/.test(f)));
  const second = U.saveChat({ title: "What is Gonka?", msgs: [] });
  check("conversations are listed, newest first, with their folder", U.listChats().length === 2 && U.listChats()[0].id === second.id && U.listChats().find((c) => c.id === "evil").folderId === fid, U.listChats());
  await new Promise((r) => setTimeout(r, 5));
  U.changeChat("evil", { title: "Sunrise page" });
  check("a rename counts as a change: it comes first, and reaches the other places the code is used in", U.loadChat("evil").title === "Sunrise page" && U.listChats()[0].id === "evil");
  U.changeChat("evil", { model: "some/model-1" });
  check("a chat keeps the model it is answered by", U.loadChat("evil").model === "some/model-1" && U.loadChat("evil").title === "Sunrise page" && U.loadChat(second.id).model === undefined);
  U.changeChat(second.id, { folderId: "no-such-folder" });
  check("a move to a folder that is not on the list lands in none", U.loadChat(second.id).folderId === null);
  U.removeFolder(fid);
  check("a folder taken off the list: its files stay, its tools stop", fs.existsSync(path.join(work, "index.html")) && U.folders().length === 0 && (await throwsWith(() => U.wsRun({ folderId: fid, name: "list_files", args: {} }), /not on the list/)) === true);
  U.deleteChat("evil");
  check("a deleted conversation is gone", U.listChats().length === 1 && (await throwsWith(() => U.loadChat("evil"), /not on this computer/)) === true);

  /* ---- the list of answers ---- */
  U.noteAnswer({ what: "  What   is Gonka,\n in a few sentences?  ", model: "MiniMax M2.7", tin: 49, tout: 797, ngonka: 12690, where: "app" });
  const list = U.answers();
  check("an answer is listed with its tokens and GNK", list.length === 1 && list[0].what === "What is Gonka, in a few sentences?" && list[0].tin === 49 && list[0].tout === 797 && list[0].ngonka === 12690 && list[0].t > 0, list);
  for (let i = 0; i < 520; i++) U.noteAnswer({ what: "q" + i, model: "m", tin: 1, tout: 1, ngonka: 30 });
  check("the list stops growing at 500, newest kept", U.answers().length === 500 && U.answers()[0].what === "q519");
  check("the list comes with the balance", (await U.me()).answers.length === 500);
  await U.flush();
  check("the questions never went to the service's own calls", seen.filter((r) => r.url !== "/v1/chat/completions" && r.url !== "/functions/gnot-use?do=chat").every((r) => !r.body || !JSON.stringify(r.body).includes("Gonka")));
  /* ---- chats saved with the code: locked pieces, between two computers ---- */
  const A = Use.make(path.join(tmp, "pc-a"), { base: () => BASE, safeStorage }), B = Use.make(path.join(tmp, "pc-b"), { base: () => BASE, safeStorage });
  const meA = await A.start();
  const accA = accounts.get(Use.loginOf(meA.code));
  const talk = { id: "capp000000001", title: "What is Gonka?", folderId: null, msgs: [{ id: "q", who: "you", text: "What is Gonka?" }, { id: "a", who: "gonka", state: "done", parts: [{ type: "text", text: "Gonka is a network." }, { type: "file", name: "index.html", verb: "create", stage: "done", lines: 2, content: "<h1>Sunrise</h1>\n", folderId: "abc123", where: "Bakery" }] }] };
  A.saveChat(talk);
  await A.flush();
  check("a chat is saved with the code as one locked piece", accA.pieces.size === 1 && accA.pieces.has(talk.id) && /^[A-Za-z0-9+/=]+$/.test(accA.pieces.get(talk.id).data));
  check("what the service keeps cannot be read: no words, no code", !JSON.stringify([...accA.pieces]).includes("Gonka") && !JSON.stringify([...accA.pieces]).includes(meA.code));
  check("the lock opens with the code and with no other", Use.unlock(meA.code, accA.pieces.get(talk.id).data).title === "What is Gonka?" && (() => { try { Use.unlock(CODE, accA.pieces.get(talk.id).data); return false; } catch (_) { return true; } })());
  // a chat locked in a browser by the website's Use Gonka page, with a made-up code: the same lock, so it opens here
  check("a chat locked on the website opens here", Use.unlock("ABCDE-FGHJK-LMNPQ-RSTUV", "AQFrqSPtOYWuIBbSYghNH+AB1sUpq8ua4tKolOcgERxcU0ShnU8+3rnFIOwRP+fVamKe+sPkJfF8IiAv0Nh3KownYHoZfmRaltxixn1c8axhV4rGz+7c3wiTtLV22Nw9vp7E9HWji0Bgjocy9+MKH24R1ZzHjyBHvVQDo34U1GBqKYiSg4jtMpyE51TiuA==").title === "From the website");
  const meB = await B.setCode(meA.code.toLowerCase());
  check("a code that was typed counts as written down, one that was just made does not", B.status().codeSaved === true && A.status().codeSaved === false);
  check("the code typed on another computer brings its chats, words and files", meB.code === meA.code && B.listChats().length === 1 && B.loadChat(talk.id).msgs[1].parts[1].content === "<h1>Sunrise</h1>\n" && B.loadChat(talk.id).files.length === 1, B.listChats());
  await new Promise((r) => setTimeout(r, 5));
  B.changeChat(talk.id, { title: "About Gonka" });
  await B.flush();
  const s1 = await A.sync(true);
  check("a change on one computer reaches the other; the newer side wins", s1.changed === true && A.loadChat(talk.id).title === "About Gonka", s1);
  check("a second look changes nothing", (await A.sync(true)).changed === false);
  A.saveChat({ id: "capp000000002", title: "Second", folderId: null, msgs: [] });
  await A.flush(); await B.sync(true);
  B.deleteChat("capp000000002");
  await B.flush(); await A.sync(true);
  check("a chat deleted on one computer goes on the other", B.listChats().length === 1 && A.listChats().length === 1 && accA.pieces.size === 1, [...accA.pieces.keys()]);
  mode = "full";
  A.saveChat({ id: "capp000000003", title: "No room", folderId: null, msgs: [] });
  await A.flush();
  check("a full room says so in plain words, and the chat stays here", /room for chats saved with your code is full/.test(A.status().syncTrouble) && A.listChats().length === 2);
  mode = "ok";
  check("to this device only: the locked copy is deleted at once, the chats stay here", (await A.setChatsMode("device")) === "device" && accA.pieces.size === 0 && A.listChats().length === 2 && A.status().chatsMode === "device" && A.status().syncTrouble === "");
  A.saveChat({ id: "capp000000004", title: "Only here", folderId: null, msgs: [] });
  await A.flush();
  check("from then on nothing is saved with the code", accA.pieces.size === 0);
  const sB = await B.sync(true);
  check("the other computer learns it and keeps what it has", sB.mode === "device" && B.status().chatsMode === "device" && B.listChats().length === 1, sB);
  const fileAt = path.join(tmp, "chats.gnot");
  check("everything into one file, locked with the code", A.exportFile(fileAt) === 3 && !fs.readFileSync(fileAt, "utf8").includes("Only here") && JSON.parse(fs.readFileSync(fileAt, "utf8")).gnot === "use-gonka-chats");
  const C = Use.make(path.join(tmp, "pc-c"), { base: () => BASE, safeStorage });
  check("a file from another code asks for that code", (() => { try { C.importFile(fileAt); return false; } catch (e) { return e.needsCode === true; } })());
  check("with the code the file opens; opened twice it adds nothing", C.importFile(fileAt, meA.code) === 3 && C.listChats().length === 3 && C.importFile(fileAt, meA.code) === 0);
  check("a file that is not from Use Gonka is refused", (() => { fs.writeFileSync(path.join(tmp, "x.gnot"), "{}"); try { C.importFile(path.join(tmp, "x.gnot")); return false; } catch (e) { return /not a file saved from Use Gonka/.test(e.message); } })());
  check("back to with my code: everything here is locked and saved with it", (await A.setChatsMode("code")) === "code" && accA.pieces.size === 3, [...accA.pieces.keys()]);
  // another code typed where chats are saved with the code used until now
  const D = Use.make(path.join(tmp, "pc-d"), { base: () => BASE, safeStorage });
  const meD = await D.start();
  D.saveChat({ id: "cdev000000001", title: "Saved with D's code", folderId: null, msgs: [] });
  await D.flush();
  D.saveChat({ id: "cdev000000002", title: "Not saved yet", folderId: null, msgs: [] });
  await D.setCode(meA.code);
  const idsD = D.listChats().map((c) => c.id);
  check("another code typed: its chats come, the saved ones of the old code make room, one that was nowhere else stays", idsD.includes(talk.id) && !idsD.includes("cdev000000001") && idsD.includes("cdev000000002") && accounts.get(Use.loginOf(meD.code)).pieces.has("cdev000000001"), idsD);
  await D.flush(); await A.sync(true);
  check("the website's groups of chats are left alone", (() => { accA.pieces.set("index", { t: Date.now(), data: Use.lock(meA.code, { v: 1, folders: [{ id: "fweb", name: "Recipes" }], t: 1 }) }); return true; })() && (await A.sync(true)).changed === false && accA.pieces.has("index") && A.folders().length === 0);

  check("the code went nowhere: every call carries a login key or nothing", seen.every((r) => r.auth === null || /^Bearer [0-9a-f]{64}$/.test(r.auth)) && !JSON.stringify(seen).includes(CODE) && !JSON.stringify(seen).includes(meA.code));

  // The app's bridge: while the tool is off, nothing of it answers but "is it on?"; and the screen only shows
  // a model's words escaped, and a built page with scripts off.
  const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  const handlers = [...mainSrc.matchAll(/ipcMain\.handle\("(use:[A-Za-z]+)",\s*(\w+)\(/g)].map((m) => ({ name: m[1], by: m[2] }));
  check("the bridge has its handlers", handlers.length >= 20, handlers.length);
  check("off means off: every action but the status is closed without an address", handlers.every((h) => (h.name === "use:status" ? h.by === "wrap" : h.by === "useWrap")), handlers.filter((h) => h.name !== "use:status" && h.by !== "useWrap"));
  check("the closing looks at the address each time", /const useWrap = \(fn\) => wrap\(async \(a\) => \{ if \(!useGonka\.status\(\)\.on\) throw/.test(mainSrc));
  const preloadSrc = fs.readFileSync(path.join(__dirname, "..", "preload.js"), "utf8");
  check("every handler is reachable from the window, and no other use: channel is", handlers.every((h) => preloadSrc.includes("\"" + h.name + "\"")) && [...preloadSrc.matchAll(/"(use:[A-Za-z]+)"/g)].every((m) => m[1] === "use:event" || handlers.some((h) => h.name === m[1])));
  const screen = fs.readFileSync(path.join(__dirname, "..", "renderer", "use.js"), "utf8");
  {
    check("the window: what a tool said goes back to the model whole, never cut in the middle", screen.includes("content: told(o.result) })") && !/JSON\.stringify\(o\.result\)\.slice\(/.test(screen) && screen.includes("Read a file to its end before you change it"));
    check("the window: after an allowed change the model is told how the lines read now", screen.includes("changed_at_line: about.line, reads_now: about.reads_now"));
    check("the window: lost in thought after its file was written, the model is told the file is there, and the person that it is ready", screen.includes("content: base ? NUDGE_GO_ON : made ? NUDGE_FILE_THERE(made.name) : R.pushes === 1 ? NUDGE : NUDGE_AGAIN") && screen.includes("text: made ? t(\"Done. {file} is ready.\", { file: made.name }) : t(\"It thought for so long") && /NUDGE_FILE_THERE = \(name\) => "[^\n]*is already written\.[^\n]*Do not write the file again\.";/.test(screen));
    // the line heading a model's handed-back notes never shows, whole or while it arrives
    {
      const at = screen.indexOf("const THINK_MARK = "), end = screen.indexOf("const cleanAnswer = ", at);
      const noMark = at > 0 && end > at ? new Function(screen.slice(at, end).replace(/\/\*\*[\s\S]*?\*\//g, "") + "; return { noMark, THINK_MARK };")() : null;
      check("the window: the line heading handed-back notes is taken out of what is shown", !!noMark && noMark.noMark(noMark.THINK_MARK + "\n\nThe file is complete.").trim() === "The file is complete." && noMark.noMark("Fine. " + noMark.THINK_MARK.slice(0, 40)) === "Fine. " && noMark.noMark("A sum (2 + 2) stays, and so does (I was there).") === "A sum (2 + 2) stays, and so does (I was there)." && screen.includes("const cleanAnswer = (text) => noNotes(noMark(text))") && screen.includes("THINK_MARK + \"\\n\\n\" + notesOf(thinking)"));
    }
    // the app's notes about tools are never shown as the model's words, and a model that only writes one is told so
    {
      const at = screen.indexOf("const NOTE_BLOCK = "), end = screen.indexOf("const cleanAnswer = ", at);
      const N = at > 0 && end > at ? new Function(screen.slice(at, end) + "; return { noNotes, fakedNote, claimsChange, claimsDelete };")() : null;
      check("the window: a line that says a file was saved, written by the model itself, is taken out of what is shown", !!N && N.noNotes("Let me rewrite it.\n\n[The file osu-clone.html was saved.]\n\nDone.").replace(/\n{2,}/g, "\n") === "Let me rewrite it.\nDone." && N.fakedNote("x [The file osu-clone.html was saved.] y") === "file");
      check("the window: so is a copy of the app's own note, whole or still arriving", !!N && N.noNotes("[Note from the app, not written by the person. What your tool calls did in your reply before this message:\n- Your tool call created a.html (3 lines).\nEnd of the note.]\nHello") === "\nHello" && N.noNotes("Fine. [The file a.html was sa") === "Fine. " && N.fakedNote("[Note from the app, x\n- y\nEnd of the note.]") === "file");
      check("the window: words that are no such note stay", !!N && N.noNotes("A list [1] and [the file] stay.") === "A list [1] and [the file] stay." && N.fakedNote("The file was saved in [folder].") === "" && N.fakedNote("[For this answer the internet was used. Searched: \"x\".]") === "web");
      check("the window: words that say one of the chat's files was changed are noticed, in more than one language", !!N && N.claimsChange("Done — osu-clone.html is rebuilt from scratch.", ["osu-clone.html"]) === "osu-clone.html" && N.claimsChange("Я исправил ошибку в game.js.", ["game.js"]) === "game.js" && N.claimsChange("osu-clone.html draws circles and sliders.", ["osu-clone.html"]) === "" && N.claimsChange("I fixed it.", ["osu-clone.html"]) === "");
      check("the window: words that say a file of the chat was deleted are noticed, and told apart from a change", !!N && N.claimsDelete("Clock.html has been deleted.", ["clock.html"]) === "clock.html" && N.claimsDelete("Файл game.js удалён.", ["game.js"]) === "game.js" && N.claimsDelete("I fixed the bug in game.js.", ["game.js"]) === "" && N.claimsDelete("clock.html was not deleted.", ["clock.html"]) === "" && N.claimsDelete("old.html has been deleted.", ["clock.html"]) === "");
      check("the window: a sentence that says something was not done is no such claim", !!N && N.claimsChange("It was not deleted: there is no nope.html. The files here: index.html.", ["index.html"]) === "" && N.claimsChange("Я ничего не менял в game.js.", ["game.js"]) === "" && N.claimsChange("I could not find the bug. I rewrote the loop in game.js anyway.", ["game.js"]) === "game.js");
      check("the window: a file deleted in a chat on the website keeps its text and can be shown as brought back", screen.includes('(st === "deleted" && !p.folderId && p.verb !== "delete")') && screen.includes('t("brought back")') && /"brought back": \{ ru: /.test(fs.readFileSync(path.join(__dirname, "..", "renderer", "i18n.js"), "utf8")));
      const ans = screen.slice(screen.indexOf("async function answer(R, tot)"), screen.indexOf("const TOLD_MAX"));
      check("the window: a file that is said to be deleted and is still there: the model is told to delete it, and the words are taken back", /const gone = names\.length \? claimsDelete\(words, names\) : "";/.test(ans) && /gone \? NOT_DELETED\(gone\) : NOT_CHANGED\(mine\)/.test(ans) && /const untrue = \(faked === "file" && !acted\) \|\| \(faked === "web" && !!R\.web && !R\.webPart\) \|\| !!gone;/.test(ans) && /const NOT_DELETED = \(name\) => "You wrote that "/.test(screen));
      check("the window: plain words about a change are asked about only when no tool was called in the answer, and words that say what did not happen are taken back", /const names = !faked && !acted && !seen\.size && chat\.folderId \? \[/.test(ans) && /const mine = !gone && names\.length && !hinted \? claimsChange\(words, names\)/.test(ans) && /if \(untrue\) put\("", ""\);/.test(ans));
      check("the window: an answer that only says it saved a file is told that nothing happened, at most twice, then the person is told", /const faked = fakedNote\(parts\.answer\), acted = m\.parts\.some\(\(p\) => p\.type === "file"\);/.test(ans) && /if \(more && !cutShort && \(untrue \|\| mine\) && claims < MAX_CLAIMS\) \{\s*claims\+\+;/.test(ans) && /NOT_SAVED\(!!chat\.folderId\)/.test(ans) && ans.includes('t("(It said a file was saved, changed or deleted, but nothing happened to any file. Ask again.)")') && /const MAX_CLAIMS = 2;/.test(screen));
      const hist = screen.slice(screen.indexOf("const noteOfFile = "), screen.indexOf("/** A file waits here"));
      check("the window: what the tools did is told with the person's next words, never as the model's own", /content: \(notes\.length \? appNote\(notes\) \+ "\\n\\n" : ""\) \+ \(m\.text \|\| ""\)/.test(hist) && /p\.type === "text" \? noNotes\(p\.text\)\.trim\(\) : ""/.test(hist) && !/\[The file \$\{p\.name\} was saved\.\]/.test(screen));
    }
    // a file is deleted only after it was described and, when asked for, allowed; this chat's cards of it say so
    {
      const at = screen.indexOf("async function doDelete("), end = screen.indexOf("function haltChat(", at), body = at > 0 && end > at ? screen.slice(at, end) : "";
      const describes = body.indexOf('api("useWsDescribe", { folderId: chat.folderId, name: "delete_file"'), asks = body.indexOf("await gate(R, tot)"), runs = body.indexOf('api("useWsRun", { folderId: chat.folderId, name: "delete_file", args: { file: name } })');
      check("the window: a delete is described, then asked for, then done, in that order", describes > 0 && asks > describes && runs > asks, { describes, asks, runs });
      check("the window: a file this chat did not make is asked for either way before it is deleted", /p\.must = !savedHere\(R, name\);\s*const asking = askOf\(chat\) !== "auto" \|\| p\.must;/.test(body));
      check("the window: a delete that is not allowed deletes nothing", /if \(a !== "allow"\) \{ p\.stage = "denied"; redraw\(m\); return \{ refused: true/.test(body) && body.split('api("useWsRun"').length === 2);
      check("the window: once deleted, this chat's cards of the file hand out its text no more", /q\.stage = "deleted"; delete q\.content; delete q\.whole;/.test(body));
      const table = fs.readFileSync(path.join(__dirname, "..", "renderer", "i18n.js"), "utf8");
      const need = ["Gonka wants to delete {file} from {folder}", "The file goes to your computer's Recycle Bin or Trash, so you can get it back.", "deleted from {folder}", "deleted", "not deleted", "Done. {file} is deleted.", "(It said a file was saved, changed or deleted, but nothing happened to any file. Ask again.)", "When Gonka makes, changes or deletes a file in your folder:", "Either way, it asks which folder it may use, and before it first changes or deletes a file that this chat did not make."];
      const missing = need.filter((k) => { const a = table.indexOf("    " + JSON.stringify(k) + ": {"); if (a < 0) return true; const line = table.slice(a, table.indexOf("\n", a)); return !["ru", "zh", "hi", "es", "ar", "fr", "pt", "de", "it", "pl"].every((l) => line.includes(" " + l + ": \"")) || !screen.includes(JSON.stringify(k)); });
      check("the window: every new sentence is on the screen and in all ten other languages", missing.length === 0, missing);
    }
    // a change to a piece of a file: asked for like any write, and what was shown is what is written
    const at = screen.indexOf("async function doChange("), end = screen.indexOf("async function doDelete(", at), body = at > 0 && end > at ? screen.slice(at, end) : "";
    const describes = body.indexOf('api("useWsDescribe", { folderId: chat.folderId, name: "change_file"'), asks = body.indexOf("await gate(R, tot)"), writes = body.indexOf('api("useWsRun", { folderId: chat.folderId, name: "write_file", args: { file: name, content: about.whole, append: false } })');
    check("the window: a change is described, then asked for, then written, in that order, and written as it was shown", describes > 0 && asks > describes && writes > asks, { describes, asks, writes });
    check("the window: a change that is not allowed writes nothing and says the file is as it was", /if \(a !== "allow"\) \{ asItWas\(""\); return \{ refused: true/.test(body) && body.split('api("useWsRun"').length === 2);
    // "Don't ask, just do it": the folder is asked for either way, and so is the first change to a file the chat did not make
    {
      const write = screen.indexOf("// where may it go?") > 0 ? screen.slice(screen.indexOf("// where may it go?"), at) : "";
      check("the window: which folder Gonka may use is asked whatever was chosen", /p\.stage = "folder"; m\.state = "waiting"; redraw\(m\); toBottom\(true\);\s+const a = await gate\(R, tot\);\s+if \(!a \|\| !a\.folder\)/.test(write));
      check("the window: a written file is asked for unless the person chose not to be asked, and a file the chat did not make either way", write.includes('p.must = p.verb !== "create" && !savedHere(R, name);') && write.includes('const asking = askOf(chat) !== "auto" || p.must;') && write.includes('const a = asking ? await gate(R, tot) : "allow";'));
      check("the window: a changed piece follows the same rule", body.includes("p.must = !savedHere(R, name);") && body.includes('const asking = askOf(chat) !== "auto" || p.must;') && body.includes('const a = asking ? await gate(R, tot) : "allow";'));
      check("the window: nothing but the person's own choice turns the asking off", (screen.match(/U\.ask = /g) || []).length === 2 && screen.includes('U.ask = st.ask === "auto" ? "auto" : "first";') && screen.includes('const a = mode === "auto" ? "auto" : "first";\n    U.ask = a;') && (screen.match(/setAsk\("auto"\)/g) || []).length === 1
        && (screen.match(/\.ask = /g) || []).length === 4 && screen.includes("if (c && c.ask !== a) { c.ask = a; ") && screen.includes('if (c && c.ask !== "auto" && c.ask !== "first") c.ask = U.ask;'));
      // each chat keeps its own choice; a chat from before that goes by the choice made last
      {
        const line = (screen.match(/const askOf = \(chat\) => [^\n]+;/) || [""])[0];
        const askOf = line ? new Function("U", line + " return askOf;") : null;
        const of = (U, chat) => askOf(U)(chat);
        check("the window: asking first or not is each chat's own choice", !!askOf && [of({ ask: "first" }, { ask: "auto" }), of({ ask: "auto" }, { ask: "first" }), of({ ask: "auto" }, {}), of({ ask: "first" }, {}), of({ ask: "first" }, null), of({ ask: "auto" }, { ask: "yes" })], ["auto", "first", "auto", "first", "first", "auto"]);
        check("the window: a new chat starts with the choice made last, and the choice is saved with the chat", screen.includes("model: U.model || undefined, ask: U.ask }") && screen.includes("ask: chat.ask || undefined, msgs:") && screen.includes('api("useChatChange", { id: c.id, change: { ask: a } })'));
        check("the window: choosing not to be asked lets go only this chat's waiting file, and never one that is asked for either way", screen.includes("const R = c && RUNS.get(c.id);") && screen.includes('if (p && !p.must) R.gate.resolve("allow");'));
      }
      const sAt = screen.indexOf("const sameFile = "), sEnd = screen.indexOf("const gate = (R, tot)", sAt);
      const own = sAt > 0 && sEnd > sAt ? new Function(screen.slice(sAt, sEnd).replace(/^\s*\/\/.*$/gm, "") + "; return { sameFile, savedHere };")() : null;
      const R = (parts) => ({ chat: { folderId: "f1" }, msgs: [{ who: "you", text: "hi" }, { who: "gonka", parts }] });
      check("the window: a file counts as the chat's own only when this chat saved it into this folder",
        !!own && own.savedHere(R([{ type: "file", name: "index.html", folderId: "f1", stage: "done" }]), "./Index.html") === true
        && own.savedHere(R([{ type: "file", name: "js\\game.js", folderId: "f1", stage: "part" }]), "js/game.js") === true
        && own.savedHere(R([{ type: "file", name: "index.html", folderId: "f1", stage: "writing", first: "create" }]), "index.html") === true
        && own.savedHere(R([{ type: "file", name: "index.html", folderId: "f2", stage: "done" }]), "index.html") === false
        && own.savedHere(R([{ type: "file", name: "index.html", folderId: "f1", stage: "denied" }]), "index.html") === false
        && own.savedHere(R([{ type: "file", name: "index.html", folderId: "f1", stage: "ask" }]), "index.html") === false
        && own.savedHere(R([{ type: "text", text: "index.html" }]), "index.html") === false
        && own.savedHere(R([{ type: "file", name: "notes.md", folderId: "f1", stage: "done" }]), "index.html") === false
        && own.sameFile("", "") === false);
    }
    check("the window: a change goes its own way, and the model is told to mend a piece rather than write the file again", screen.includes('if (tc.name === "change_file") return doChange(R, tc, tot);') && screen.includes("Never write a whole file again to mend a mistake or to change a part of it"));
  }
  // A built page runs, so it must run as a stranger: its own scripts and nothing more, never the app's own page.
  check("thinking that broke off is never shown as the answer: only when the model ended its reply itself", /if \(!words && thought && r\.finish === "stop" && /.test(screen) && !/if \(!words && thought && !m\.parts/.test(screen));
  check("a model that only thinks is stopped here, given its notes back and told to act on them", /api\("useStop", \{ id: run, here: true \}\)/.test(screen) && /content: STOPPED_THINKING\(thought\) \}, \{ role: "user", content: base \? NUDGE_GO_ON : made \? NUDGE_FILE_THERE\(made\.name\) : R\.pushes === 1 \? NUDGE : NUDGE_AGAIN \}/.test(screen) && /R\.pushes < MAX_PUSHES/.test(screen) && /R\.pushes = 0;/.test(screen) && /THINK_MAX_MS = 2 \* 60 \* 1000/.test(screen) && /clearInterval\(watching\)/.test(screen));
  check("a reply that was cut off in its words goes on by itself, a few times, and then says why and what to do",
    /const brokeOff = !r\.finish && !hitLimit;/.test(screen) && /if \(goOns < MAX_GO_ONS && more\) \{/.test(screen) && /convo\.push\(\{ role: "assistant", content: words \}, \{ role: "user", content: GO_ON \}\);/.test(screen)
    && /carry = \{ part: text, said: text\.text \};/.test(screen) && /endWith\(hitLimit \? LIMIT\(\) : BROKE\(\)\);/.test(screen) && /const MAX_GO_ONS = 4;/.test(screen)
    && /Write \\"go on\\" to get the rest\.\)/.test(screen) && !/The answer broke off here/.test(screen));
  check("a reply that brought nothing at all is asked for once more", /if \(again < MAX_AGAIN && more\) \{ again\+\+; continue; \}/.test(screen));
  check("the service part: a connection that breaks while a reply is coming is a reply that was cut off, not a failure",
    /else if \(content \|\| reasoning \|\| calls\.length\) cut = true;/.test(fs.readFileSync(path.join(__dirname, "..", "src", "services", "use.js"), "utf8")));
  {
    const part = fs.readFileSync(path.join(__dirname, "..", "src", "services", "use.js"), "utf8");
    check("the service part: a host that fails in the middle of its reply is a reply that was cut off, and its half-written file is kept",
      /if \(content \|\| reasoning \|\| calls\.length\) \{ cut = true; continue; \}/.test(part));
    check("the service part: a reply that fails before anything came is asked for again",
      /said\.soft = true;/.test(part) && /if \(!\(e && e\.soft\) \|\| ctl\.signal\.aborted \|\| tries >= \(num\(round\) > 0 \? SOFT_TRIES : 1\)\) throw e;/.test(part) && /const SOFT_TRIES = 3;/.test(part));
  }
  // Thinking that comes as ordinary words: the page's own functions, tried on what hosts really sent (2026-12-23).
  {
    const a = screen.indexOf("  const T_OPEN = "), b = screen.indexOf("  /** An answer that was cut off inside a block of code");
    const think = a > 0 && b > a ? new Function(screen.slice(a, b) + "; return { splitThinking, looksLikeThinking, bareThinkEnd, hasThinkMark, joinSeam };")() : null;
    check("the window: the reading of thinking can be tried by itself", !!think);
    if (think) {
      const END = "<" + "/think>", START = "<" + "think>";
      check("thinking with only an end mark: everything before the mark is thinking", think.splitThinking("The user wants a game. I'll plan it." + END + "\n\n\nHere it is.").answer === "Here it is." && think.bareThinkEnd("plan" + END + "answer") && !think.bareThinkEnd(START + "plan" + END + "answer"));
      check("words held back as thinking: all of them are thinking until a mark comes", think.splitThinking("The user wants a game. I'll plan it.", "thinking").answer === "" && think.splitThinking("plan" + END + "Hi", "thinking").answer === "Hi");
      check("a reply that begins as a model talking to itself is known by its first words",
        ["The user wants a simple rocket game. I'll create a single HTML file", "Okay, the user is asking for a dashboard.", "Let me think about this step by step.", "We need to produce a small HTML game.", "1. **Analyze the Request:** The user wants a rocket game", "\u7528\u6237\u60f3\u8981\u4e00\u4e2a\u6e38\u620f", "\u041f\u043e\u043b\u044c\u0437\u043e\u0432\u0430\u0442\u0435\u043b\u044c \u0445\u043e\u0447\u0435\u0442 \u0438\u0433\u0440\u0443"].every((x) => think.looksLikeThinking(x)));
      check("and an answer to the person is not taken for thinking",
        ["Gonka is a decentralized AI network: people called hosts run AI models", "Sure! Here's a simple rocket game you can play in the browser.", "Let me know if you'd like any changes to the game!", "I'll create a simple rocket game for you.", "Done. rocket.html is ready.", "To install Node.js, first download the installer from the official site.", "So, the main difference between the two is how they store data."].every((x) => !think.looksLikeThinking(x)));
      check("a text that goes on talking to itself is known further in, and one that speaks to the person is not",
        think.looksLikeThinking("A rocket game needs a canvas and a loop. " + "The user wants something simple, so I should keep it small. Let me plan the parts. I need to draw the rocket. Wait, the stars should move too. Actually, I'll use requestAnimationFrame. Hmm, maybe I should add a score. ".repeat(4))
        && !think.looksLikeThinking("A rocket game needs a canvas and a loop. " + "You steer the rocket with the arrow keys, and your score grows as you dodge the rocks. When you hit one, the game ends and you can press space to start again. ".repeat(5)));
      check("two pieces of one answer are put together as one text", think.joinSeam("The rocket fl", "ies up fast.", "") === "The rocket flies up fast." && think.joinSeam("The rocket flies.", "It is red.", "") === "The rocket flies. It is red."
        && think.joinSeam("The rocket flies.", "It is red.", "\n\n") === "The rocket flies.\n\nIt is red." && think.joinSeam("one two three four five six seven", "four five six seven eight nine", "") === "one two three four five six seven eight nine");
    }
    check("the first words of a reply are not shown until it is known what they are", /let lead = "", checkAt = RECHECK_FROM, letGo = false;/.test(screen) && /const held = !marked && lead !== "answer";/.test(screen)
      && /if \(lead !== "thinking"\) lead = "answer";/.test(screen) && /const onlyThinks = !wrote && !said && thinkSince/.test(screen)
      && /const asThinking = !marked && lead === "thinking" && !\(r\.finish === "stop" && !r\.toolCalls\.length\);/.test(screen));
    check("how a model's thinking came is remembered for its next reply", /if \(bareThinkEnd\(r\.content\)\) noteShape\(mdl, "inline"\);/.test(screen) && /shapeOf\(R\.model\) === "inline" \? "maybe"/.test(screen));
  }
  check("a built page runs in a closed box: its own scripts, the pointer for a game, and nothing more", /<iframe[^>]*sandbox="allow-scripts allow-pointer-lock"/.test(screen) && (screen.match(/sandbox="/g) || []).length === 1
    && !/allow-same-origin|allow-popups|allow-top-navigation|allow-forms|allow-modals|allow-downloads|allow-presentation|allow-orientation-lock/.test(screen) && !/\.srcdoc\s*=|srcdoc="/.test(screen));
  check("the box tells the window only how large its page is and whether the pointer is held, and the window takes that from its own frame alone",
    screen.includes("if (!fr || e.source !== fr.contentWindow || !e.data) return;") && (screen.match(/addEventListener\("message"/g) || []).length === 1 && (screen.match(/e\.data\.gnotBox/g) || []).length === 2 && !/e\.data\.(html|text|url|code|run)\b/.test(screen));
  check("the person is told that a page which does not respond in the box opens in the browser", screen.includes('t("It runs in a closed box and remembers nothing. If it does not respond here, open it in your browser.")') && screen.includes('t("Press Esc to get your mouse back")'));
  const Built = require("../src/services/builtpage");
  const shown = Built.put("<!DOCTYPE html>\n<html><body><p>hello</p></body></html>");
  const served = Built.answer(shown.url, "GET");
  same("the app serves a built page by a long random name, with its strict rules", [/^gnot-built:\/\/page\/[0-9a-f]{36}$/.test(shown.url), served.status, served.headers["content-security-policy"] === Built.POLICY, /<p>hello<\/p>/.test(served.body)], [true, 200, true, true]);
  check("its DOCTYPE stays first, and the box's lines come before anything of the page", /^<!DOCTYPE html><meta http-equiv="Content-Security-Policy"[^>]*><script>/.test(served.body) && served.body.indexOf("<html>") > served.body.indexOf("</script>"));
  same("any other name, address or way of asking gets nothing", [Built.answer("gnot-built://page/" + "0".repeat(36), "GET").status, Built.answer(shown.url, "POST").status, Built.answer(shown.url.replace("://page/", "://other/"), "GET").status, Built.answer("file:///C:/x.html", "GET").status, Built.isOurs("https://example.com/")], [404, 404, 404, 404, false]);
  check("a page far too long is not previewed", (() => { try { Built.put("x".repeat(4 * 1024 * 1024 + 1)); return false; } catch (e) { return /too long to preview/.test(e.message); } })());
  {
    // the lines put in front of a built page: what they do to the pointer, and what they tell the window
    const vm = require("vm");
    const mk = (refuse) => {
      const seen = [], posted = [], L = {};
      const doc = { body: null, documentElement: { scrollWidth: 0 }, cookie: "", addEventListener: (n, f) => { (L[n] = L[n] || []).push(f); }, dispatchEvent: (e) => { (L[e.type] || []).forEach((f) => f(e)); return true; }, exitPointerLock: () => { seen.push("real exit"); }, createElement: () => ({ setAttribute() {}, style: {} }) };
      function Element() {} Element.prototype.requestPointerLock = function () { seen.push("real ask"); return refuse ? Promise.reject(new Error("no")) : Promise.resolve(); };
      function Document() {} Object.defineProperty(Document.prototype, "pointerLockElement", { configurable: true, get: () => null });
      const w = { document: doc, Element, Document, Event: function (type) { this.type = type; this.stopImmediatePropagation = () => {}; }, Promise, Object, String, Math, parent: { postMessage: (m) => posted.push(m) }, addEventListener() {}, setTimeout() {}, clearTimeout() {}, innerWidth: 500, localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null } };
      w.window = w; vm.runInNewContext(Built.SHIM, w);
      return { w, doc, seen, posted, L, el: new Element() };
    };
    const a = mk(true); const asked = a.el.requestPointerLock();
    await asked.catch(() => "rejected"); await new Promise((r) => setImmediate(r));
    const held = a.doc.pointerLockElement === a.el;
    (a.L.keydown || []).forEach((f) => f({ key: "Escape" }));
    same("a game that asks for the pointer and is refused is told it has it, so it starts; Esc ends that", [a.seen.join(), held, a.doc.pointerLockElement, a.posted.filter((m) => m && m.gnotBox === "pointer").map((m) => m.held).join()], ["real ask", true, null, "true,false"]);
    const b = mk(false); await b.el.requestPointerLock(); await new Promise((r) => setImmediate(r));
    same("where the pointer is really given, the box's lines stay out of it", [b.seen.join(), b.doc.pointerLockElement], ["real ask", null]);
    check("the box's lines send the window nothing but 'ready', a size and whether the pointer is held", (Built.SHIM.match(/postMessage\(/g) || []).length === 3 && Built.SHIM.includes('postMessage("gnot-box-ready"') && Built.SHIM.includes('postMessage({gnotBox:"size",w:Math.ceil(r-l),h:Math.ceil(bot),field:field}') && Built.SHIM.includes('postMessage({gnotBox:"pointer",held:!!document.pointerLockElement}'));
  }
  check("the screen opens no window and runs no text as code", !/window\.open\(|\beval\(|new Function\(/.test(screen));

  /* ----- files added to a question: read on this computer, only their text goes on ----- */
  {
    const vm = require("vm"), zlib = require("zlib");
    const win = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "renderer", "filetext.js"), "utf8"), { window: win, TextDecoder, Uint8Array, DataView, DecompressionStream, Response, Blob, File, Promise, URL, console, document: { baseURI: "file:///x/renderer/index.html" } });
    const FT = win.FileText;
    const zip = (entries) => { const parts = [], central = []; let at = 0;
      for (const [name, text] of entries) { const raw = Buffer.from(text, "utf8"), packed = zlib.deflateRawSync(raw), crc = zlib.crc32(raw), n = Buffer.from(name, "utf8");
        const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
        parts.push(local, n, packed);
        const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
        central.push(c, n); at += 30 + n.length + packed.length; }
      const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
      return Buffer.concat([...parts, cd, end]); };
    const read = (name, data, room) => FT.read(new File([data], name), { room: room === undefined ? 200000 : room });
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const docx = zip([["word/document.xml", '<?xml version="1.0"?><w:document ' + W + '><w:body><w:p><w:r><w:t>First &amp; second</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Month</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Loaves</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>']]);
    const xlsx = zip([["xl/workbook.xml", '<workbook xmlns:r="r"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>'], ["xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'], ["xl/sharedStrings.xml", "<sst><si><t>Month</t></si></sst>"], ["xl/worksheets/sheet1.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>41.5</v></c></row></sheetData></worksheet>']]);
    const pptx = zip([["ppt/slides/slide2.xml", "<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>"], ["ppt/slides/slide1.xml", "<p:sld><a:p><a:r><a:t>First</a:t></a:r></a:p></p:sld>"]]);
    // Word, Excel and PowerPoint files are zips of small pages; the window reads those pages with the browser's own
    // reader, which this check does not have. What is checked here: each file opens and gives its parts whole.
    const part = async (bytes, name) => { const z = FT.zipOf(new Uint8Array(bytes)); return z[name] ? new TextDecoder().decode(await z[name]()) : null; };
    same("a Word, Excel or PowerPoint file is opened here, on this computer, part by part", [/First &amp; second/.test(await part(docx, "word/document.xml")), /<v>41\.5<\/v>/.test(await part(xlsx, "xl/worksheets/sheet1.xml")), /Second/.test(await part(pptx, "ppt/slides/slide2.xml")), await part(docx, "no/such.xml")], [true, true, true, null]);
    check("a file that only looks like one of those is turned away, not guessed at", (await read("report.docx", zip([["readme.txt", "x"]]))).why === FT.WHY.binary && (await read("other.zip", zip([["readme.txt", "x"]]))).why === FT.WHY.binary);
    const txt = await read("notes.txt", "one\nдва\n三"), ru = await read("old.txt", Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x2c, 0x20, 0xec, 0xe8, 0xf0])), long = await read("big.txt", "x".repeat(5000), 1000);
    same("a text file is read as it is, in the alphabet it was written in, and a long one is cut to the room there is", [txt.text, txt.count, ru.text, long.text.length, long.cut], ["one\nдва\n三", 3, "Привет, мир", 1000, true]);
    const no = async (name, data) => { const r = await read(name, data); return r.ok ? "READ" : r.why; };
    same("what cannot be read says why, in a sentence: a picture, sound, an old Office file, a file with no text, an empty one",
      [await no("photo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])), await no("song.mp3", Buffer.from("ID3")), await no("old.doc", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), await no("x.dat", Buffer.from([1, 2, 0, 0, 0, 255])), await no("empty.txt", "")],
      [FT.WHY.picture, FT.WHY.media, FT.WHY.old, FT.WHY.binary, FT.WHY.empty]);
    check("a file that is no room for is not half-added", (await read("notes.txt", "hello", 0)).why === FT.WHY.full);
    check("a question goes on with its files' text between plain marks", FT.withFiles("What is this?", [{ name: "a.txt", text: "alpha" }]) === "What is this?\n\n[Attached file: a.txt]\nalpha\n[End of a.txt]" && FT.withFiles("Hi", []) === "Hi");
    const I18N = (() => { const store = {}; const sb = { window: {}, localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } } }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "renderer", "i18n.js"), "utf8"), sb); return sb.window.I18N; })();
    check("every sentence a file can be turned away with is in all ten languages", Object.values(FT.WHY).every((k) => ["ru", "zh", "hi", "es", "ar", "fr", "pt", "de", "it", "pl"].every((l) => { I18N.set(l); return !!I18N.maybe(k); })));
    I18N.set("en");
    check("a file is read in the window, never sent anywhere: the reader asks for no address", !/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|https?:\/\//.test(fs.readFileSync(path.join(__dirname, "..", "renderer", "filetext.js"), "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "")));
    check("the PDF reader is the app's own copy, beside its page", fs.existsSync(path.join(__dirname, "..", "renderer", "vendor", "pdfjs", "pdf.min.mjs")) && fs.existsSync(path.join(__dirname, "..", "renderer", "vendor", "pdfjs", "pdf.worker.min.mjs")) && fs.existsSync(path.join(__dirname, "..", "renderer", "vendor", "pdfjs", "LICENSE")));
    check("the window: a file is added with the plus button, a drop or a paste, and a question can go with files alone", screen.includes('id="a-plus"') && screen.includes('<input type="file" id="a-file" multiple hidden>') && screen.includes("const canSend = ") && screen.includes("ATT_ROOM = 200000") && screen.includes("ATT_MAX = 8"));
    check("the window: the newest files go along whole while there is room, older ones as a line that says so", screen.includes("window.FileText.withFiles(") && screen.includes("[A file was added here earlier: "));
  }

  /* ----- the small things of this round ----- */
  check("the home screen: the way into Use Gonka without typing is a button with words, and the card carries no \"New\" tag", screen.includes('<button class="home-ask-go" id="tool-use"><span>${esc(t("Open Use Gonka"))}</span>') && !screen.includes("tool-badge live") && fs.readFileSync(path.join(__dirname, "..", "renderer", "i18n.js"), "utf8").includes('"Open Use Gonka": {'));
  check("the window: no example questions stand on the home screen or on a new chat", !/EXAMPLES|examplesAway|data-hex|data-exx?\b|home-chip|a-start/.test(screen) && screen.includes('t("What shall Gonka do for you?")') && screen.includes('id="h-input"'));
  check("the window: the code works with or without its dashes, and the person is told so where the code is shown and where it is typed", (screen.match(/t\("The dashes only make it easier to read\. When you type your code in, it works with or without them, in capital or small letters\."\)/g) || []).length === 2 && screen.includes('t("With or without the dashes, in capital or small letters: both work.")'));
  {
    const E = require("../src/services/use");
    const tidy = E.tidyCode;
    check("a code typed without dashes, with spaces or in small letters is the same code", typeof tidy === "function" && (tidy("abcde-fghij-klmno-pqrst") === "ABCDE-FGHIJ-KLMNO-PQRST" && tidy("ABCDEFGHIJKLMNOPQRST") === "ABCDE-FGHIJ-KLMNO-PQRST" && tidy(" abcde fghij\tklmno pqrst ") === "ABCDE-FGHIJ-KLMNO-PQRST"));
  }
  check("the window: a typed code says it is loading the account while the service is asked", screen.includes('said.classList.add("is-wait"); said.innerHTML = \'<i class="a-spin"></i><span>\' + esc(t("Loading your account…")) + "</span>";'));
  check("the window: a question that waits for its turn says the other answers are still being written", (screen.match(/t\("Your other answers are still being written\. This one is next\."\)/g) || []).length === 2 && !screen.includes("Waiting for another answer to finish"));
  const figures = screen.slice(screen.indexOf("function loadStats("), screen.indexOf("/* ================= the windows:"));
  check("the window: the figures shown to everyone are counts, never GNK, and nothing shows while there is none", screen.includes('api("useStats")') && /const s = U\.stats, want = !!\(s && s\.accounts > 0\);/.test(screen) && !/GNK|ngonka|balance|canvas class="(?!a-num-globe)/.test(figures));
  const drawStatCode = figures.slice(figures.indexOf("function drawStat("), figures.indexOf("function openNumbers("));
  check("the window: on every chat, new or open, only the name of the figures shows, never a figure: beside the box in two short lines where the window has the room, else in one thin line under the box", screen.includes('<button class="a-stat a-stat-side" id="a-stat-side" hidden></button></div><div class="a-stat-under" id="a-stat-under" hidden><button class="a-stat a-stat-plain" id="a-stat-under-b"></button></div></div>') && drawStatCode.includes('<i>${esc(t("Use Gonka with GNOT"))}</i><b>${esc(t("Total usage"))}</b>') && drawStatCode.includes('<span>${esc(t("Use Gonka with GNOT: total usage"))}</span>${ICON.chev}') && !/num\(|tokens|so far/.test(drawStatCode) && drawStatCode.includes("want = !!(s && s.accounts > 0);") && !drawStatCode.includes("U.msgs.length") && !screen.includes("a-under") && !screen.includes("a-hello-stat") && !figures.includes("sheetEl()") && figures.includes('<h1>${esc(t("Use Gonka with GNOT: total usage"))}</h1>'));
  check("the window: the box gives up a tenth of its width at most for that name; in a smaller window the name leaves the box alone and stands under it", drawStatCode.includes("BOX_FULL = 780, BOX_LEAST = 700") && drawStatCode.includes("if (all - need >= BOX_LEAST) width = all;") && drawStatCode.includes("side.hidden = !width;") && drawStatCode.includes("under.hidden = !want || !!width;"));
  const numbersCode = figures.slice(figures.indexOf("function drawNumbers("));
  check("the window: the page of the figures shows accounts, tokens and each model's share, and nothing that was taken out of it", ['t("Accounts")', 't("Tokens processed")', 't("Which model answered")', 't("Share")', 't("How this is counted")'].every((x) => numbersCode.includes(x)) && !/t\("Answers"\)|On average|in one answer|per account|Last counted|Only counts|own tests|\.answers|asOf/.test(figures));
  check("the window: the figures are asked again after each own answer, and every quarter of a minute while their page is open", screen.includes('U.statsAt = 0; if (U.page === "numbers") loadStats(0);') && figures.includes("loadStats(10 * 1000); }, 15 * 1000);") && figures.includes("clearInterval(U.pageTimer); U.pageTimer = 0;") && figures.includes('const body = $("#a-num-body"); if (!body) return;'));
  check("the window: the talk follows the newest words only while the reader is at its end, and scrolling up ends that at once", screen.includes("if (FOLLOW.on) el.scrollTop = el.scrollHeight;") && !/scrollHeight - \w+\.scrollTop - \w+\.clientHeight < 260/.test(screen) && screen.includes('el.addEventListener("wheel", (e) => { if (e.deltaY < 0) followUp(); else if (e.deltaY > 0) FOLLOW.upAt = 0; }, { passive: true });') && screen.includes('const th = $("#a-thread"), near = FOLLOW.on;') && screen.includes('$("#a-down").onclick = () => toBottom(true);'));
  check("the window: a growing text is drawn a few times a second, not every frame", screen.includes("const DRAW_EVERY_MS = 90, DRAW_LONG_EVERY_MS = 240, DRAW_LONG_FROM = 20000;") && !/requestAnimationFrame\(\(\) => \{ waitingDraw/.test(screen));
  check("the window: the page of the figures goes away when a chat is opened or Use Gonka is left, and comes back after a change of language", /async function show\(id, folderId\) \{\s+closeNumbers\(\);/.test(screen) && screen.includes("closeMenu(); closeSheet(); closeNumbers();") && screen.includes('if (U.page === "numbers") openNumbers();'));
  {
    // what the service says is passed on as counts only
    const S = fs.readFileSync(path.join(__dirname, "..", "src", "services", "use.js"), "utf8");
    const fn = S.slice(S.indexOf("async function stats()"), S.indexOf("function setModel("));
    check("the figures the app passes on: accounts, answers, tokens, and each model's answers and tokens", /accounts: num\(/.test(fn) && /answers: num\(/.test(fn) && /tokens: num\(/.test(fn) && /models: \(Array\.isArray/.test(fn) && /asOf: num\(/.test(fn) && !/ngonka|balance|memo/.test(fn));
  }

  server.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* the system clears it */ }
  console.log(`check-use: ${ok} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("check-use stopped: " + (e && e.stack || e)); process.exit(1); });
