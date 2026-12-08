/**
 * check-phone.js — warnings to the phone (src/services/phone.js), against stand-ins on this computer.
 *
 *   node scripts/check-phone.js
 *
 * A small server here plays Telegram and a Discord/Slack channel. Checked:
 *   - what counts as a bot's key and as a channel's link, and that nothing else is ever written to;
 *   - the two steps for Telegram (the key, then who the bot writes to) and the one step for a channel;
 *   - a long message goes out in parts, each within what the service takes;
 *   - the key and the link are sealed when the computer can seal, are never part of what a screen is told, and
 *     never part of an error;
 *   - switching it off leaves nothing behind.
 *
 * No real bot, no real channel, no network.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

let failed = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (name, got, want = true) => {
  const ok = typeof want === "function" ? !!want(got) : same(got, want);
  console.log(`${ok ? "ok   " : "FAIL "} ${name}${ok ? "" : "  — got " + JSON.stringify(got) + (typeof want === "function" ? "" : ", wanted " + JSON.stringify(want))}`);
  if (!ok) failed++;
};
const fails = async (fn) => { try { await fn(); return ""; } catch (e) { return e.message; } };

const KEY = "123456789:" + "A".repeat(35), OTHER = "987654321:" + "B".repeat(35);
const got = [];                       // every request the stand-in was sent
let updates = [], webhookStatus = 204, sendStatus = 200;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let json = {};
    try { json = JSON.parse(body || "{}"); } catch (_) { /* kept as nothing */ }
    got.push({ path: req.url, json });
    const reply = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(data === undefined ? "" : JSON.stringify(data)); };
    const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url);
    if (m) {
      if (m[1] !== KEY) return reply(401, { ok: false, error_code: 401, description: "Unauthorized" });
      if (m[2] === "getMe") return reply(200, { ok: true, result: { id: 1, is_bot: true, first_name: "My node", username: "my_node_bot" } });
      if (m[2] === "getUpdates") return reply(200, { ok: true, result: updates });
      if (m[2] === "sendMessage") return sendStatus === 200 ? reply(200, { ok: true, result: { message_id: got.length } }) : reply(sendStatus, { ok: false, description: "Forbidden: bot was blocked by the user " + KEY });
      return reply(404, { ok: false });
    }
    if (/^\/api\/webhooks\//.test(req.url) || /^\/services\//.test(req.url)) return reply(webhookStatus);
    reply(404);
  });
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const HERE = `http://127.0.0.1:${server.address().port}`;
  process.env.GNOT_PHONE_TELEGRAM = HERE;
  process.env.GNOT_PHONE_LINKS = HERE;
  const P = require("../src/services/phone");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gnot-phone-check-"));
  const file = path.join(dir, "phone.json");

  /* ---- what counts as a key, and as a link ---- */
  check("a bot's key as @BotFather writes it", [P.looksLikeKey(KEY), P.looksLikeKey("  " + KEY + "\n")], [true, true]);
  check("anything else is not a key", [P.looksLikeKey(""), P.looksLikeKey("hello"), P.looksLikeKey("123:abc"), P.looksLikeKey(KEY + " extra"), P.looksLikeKey("https://t.me/my_node_bot")], [false, false, false, false, false]);
  check("a Discord channel's link", [P.linkKind("https://discord.com/api/webhooks/123456789012345678/abc_DEF-123"), P.linkKind("https://discordapp.com/api/webhooks/1/abc"), P.linkKind("https://ptb.discord.com/api/webhooks/1/abc")], ["discord", "discord", "discord"]);
  check("a Slack channel's link", P.linkKind("https://hooks.slack.com/services/T00000000/B00000000/abcDEF123"), "slack");
  check("no other address is ever posted to", [
    P.linkKind("http://discord.com/api/webhooks/1/abc"), P.linkKind("https://discord.com.evil.example/api/webhooks/1/abc"), P.linkKind("https://example.org/api/webhooks/1/abc"),
    P.linkKind("https://hooks.slack.com/other/T0/B0/x"), P.linkKind("https://discord.com/channels/1/2"), P.linkKind("not a link"), P.linkKind("")], [null, null, null, null, null, null, null]);
  process.env.GNOT_PHONE_LINKS = "https://example.org";
  check("the stand-in for GNOT's own checks can only be this computer", P.linkKind("https://example.org/api/webhooks/1/abc"), null);
  process.env.GNOT_PHONE_LINKS = HERE;

  /* ---- long messages ---- */
  const long = Array.from({ length: 60 }, (_, i) => `Node ${i}: ` + "word ".repeat(30).trim()).join("\n\n");
  const parts = P.pieces(long, 1900);
  check("a long message is cut into parts that fit", [parts.length > 1, parts.every((p) => p.length <= 1900)], [true, true]);
  check("…between paragraphs, losing nothing", parts.join("\n\n"), long);
  check("a short one stays whole, and nothing makes no part", [P.pieces("hello", 1900), P.pieces("  ", 1900)], [["hello"], []]);
  check("one endless word is still cut", P.pieces("x".repeat(5000), 1900).map((p) => p.length), [1900, 1900, 1200]);

  /* ---- Telegram: the key, then who the bot writes to ---- */
  // a seal that is easy to see through here, so the checks can tell sealed from not
  const seal = { can: () => true, shut: (s) => "sealed:" + Buffer.from(s).toString("base64"), open: (s) => Buffer.from(String(s).replace(/^sealed:/, ""), "base64").toString() };
  const box = P.make(file, seal);
  check("nothing connected to begin with", box.status(), { kind: null, ready: false, paid: true });
  check("a key that is not a key is turned down before anything is sent", [await fails(() => box.useTelegram("hello")), got.length], (x) => /not a bot's key/.test(x[0]) && x[1] === 0);
  const wrong = await fails(() => box.useTelegram(OTHER));
  check("a key Telegram does not know: said so, and not kept", [/does not know this key/.test(wrong), fs.existsSync(file)], [true, false]);
  check("…and the key is not in what is said", wrong.includes(OTHER), false);
  const first = await box.useTelegram("  " + KEY + " ");
  check("the right key: the bot is named, and it does not know who to write to yet", [first.kind, first.bot, first.botName, first.ready], ["telegram", "my_node_bot", "My node", false]);
  const kept = fs.readFileSync(file, "utf8");
  check("the key is kept sealed, never in the clear", [kept.includes(KEY), JSON.parse(kept).sealed, /^sealed:/.test(JSON.parse(kept).secret)], [false, true, true]);
  check("what a screen is told never holds the key", JSON.stringify(box.status()).includes(KEY), false);
  check("sending before anybody pressed Start says what to do", await fails(() => box.send("x")), (m) => /press Start/.test(m));
  check("nobody has written to the bot yet: not found, nothing kept", [(await box.findChat()).found, box.status().ready], [false, false]);
  updates = [
    { update_id: 1, message: { chat: { id: 111, type: "private", first_name: "Old", last_name: "Chat" }, text: "/start" } },
    { update_id: 2, my_chat_member: { chat: { id: -500, type: "group", title: "Gone group" }, new_chat_member: { status: "left" } } },
    { update_id: 3, message: { chat: { id: 222, type: "private", first_name: "Sam" }, text: "/start" } }];
  const found = await box.findChat();
  check("the newest chat that wrote to it is the one", [found.found, found.chat, found.group, found.ready], [true, "Sam", false, true]);
  got.length = 0;
  await box.send("Node one: the next Proof of Compute starts in about 2 h 10 min.");
  check("a message goes to that chat, as plain text", [got.length, got[0].path === `/bot${KEY}/sendMessage`, got[0].json.chat_id, got[0].json.text], [1, true, 222, "Node one: the next Proof of Compute starts in about 2 h 10 min."]);
  got.length = 0;
  await box.send(long);
  check("a long one goes out in parts Telegram takes", [got.length > 1, got.every((g) => g.json.text.length <= 3900), got.map((g) => g.json.text).join("\n\n") === long], [true, true, true]);
  updates = [{ update_id: 4, message: { chat: { id: -900, type: "supergroup", title: "Node team" }, text: "/start" } }];
  const group = await box.findChat();
  check("a group the bot was added to can be the chat", [group.chat, group.group], ["Node team", true]);
  sendStatus = 403;
  const blocked = await fails(() => box.send("x"));
  check("a bot that was stopped: said with what to do, and without the key", [/press Start/.test(blocked), blocked.includes(KEY)], [true, false]);
  sendStatus = 500;
  check("whatever Telegram answers, the key is never repeated", (await fails(() => box.send("x"))).includes(KEY), false);
  sendStatus = 200;
  check("the line about what each epoch paid can be switched off and on", [box.setPaid(false).paid, box.status().ready, box.setPaid(true).paid], [false, true, true]);

  /* ---- a computer that cannot seal ---- */
  const plainFile = path.join(dir, "plain.json");
  const plain = P.make(plainFile, { can: () => false, shut: () => { throw new Error("no"); }, open: () => { throw new Error("no"); } });
  await plain.useTelegram(KEY);
  check("no way to seal: kept in a file of its own, and said so", [JSON.parse(fs.readFileSync(plainFile, "utf8")).sealed, plain.status().sealed], [false, false]);
  if (process.platform !== "win32") check("…that only its owner can read", (fs.statSync(plainFile).mode & 0o077), 0);
  const lost = P.make(file, { can: () => true, shut: seal.shut, open: () => { throw new Error("another computer"); } });
  check("a kept key that can no longer be opened: said, with what to do", [lost.status().ready, lost.status().broken, await fails(() => lost.send("x"))], [false, true, "The kept key can no longer be opened on this computer. Connect the phone again."]);

  /* ---- a Discord or Slack channel ---- */
  const DISCORD = `${HERE}/api/webhooks/123/secret-part`, SLACK = `${HERE}/services/T1/B1/secretpart`;
  const chan = P.make(path.join(dir, "chan.json"), seal);
  check("not a channel's link: turned down, nothing sent", [await fails(() => chan.useLink("https://example.org/hook")), chan.status().kind], (x) => /not the link/.test(x[0]) && x[1] === null);
  got.length = 0;
  const d = await chan.useLink(DISCORD, "GNOT is connected.");
  check("a Discord channel: a first message goes through, then it is kept and ready", [d.kind, d.ready, got.length, got[0].json], ["discord", true, 1, { content: "GNOT is connected." }]);
  check("the link is kept sealed and never told to a screen", [fs.readFileSync(path.join(dir, "chan.json"), "utf8").includes("secret-part"), JSON.stringify(chan.status()).includes("secret-part")], [false, false]);
  got.length = 0;
  await chan.send(long);
  check("a long message goes out in parts Discord takes", [got.length > 1, got.every((g) => g.json.content.length <= 1900)], [true, true]);
  got.length = 0;
  const s = await chan.useLink(SLACK, "GNOT is connected.");
  await chan.send("hello");
  check("a Slack channel takes the same, in its own shape", [s.kind, got.map((g) => g.json)], ["slack", [{ text: "GNOT is connected." }, { text: "hello" }]]);
  webhookStatus = 404;
  const dead = await fails(() => chan.send("x"));
  check("a link that was removed: said with what to do, and without the link", [/no longer takes this link/.test(dead), dead.includes("secretpart")], [true, false]);
  const never = P.make(path.join(dir, "never.json"), seal);
  check("a link that does not work is not kept", [/no longer takes/.test(await fails(() => never.useLink(DISCORD))), never.status().kind], [true, null]);
  webhookStatus = 204;

  /* ---- off ---- */
  check("switching it off leaves nothing behind", [box.off(), fs.existsSync(file)], [{ kind: null, ready: false, paid: true }, false]);
  check("…and then there is nothing to send to", await fails(() => box.send("x")), "No phone is connected yet.");

  /* ---- nothing answers ---- */
  await new Promise((r) => server.close(r));
  const quiet = P.make(path.join(dir, "quiet.json"), seal);
  const down = await fails(() => quiet.useTelegram(KEY));
  check("Telegram cannot be reached: said plainly, without the key or the address", [/could not be reached/.test(down), down.includes(KEY), down.includes("127.0.0.1")], [true, false, false]);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `\n${failed} FAILED` : "\nAll good.");
  process.exit(failed ? 1 : 0);
})();
