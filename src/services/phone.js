/**
 * phone.js — warnings to the phone, through a bot or a channel that is the person's own.
 *
 * GNOT has no server and no bot of its own, so nothing a host is told passes through anybody else. A host either
 * makes a Telegram bot (two minutes with Telegram's @BotFather, which hands out a key for it) or copies the link of a
 * Discord or Slack channel (an "incoming webhook"). GNOT then writes to that bot's chat, or posts to that link,
 * straight from this computer, and only while GNOT (or the folder's watch) runs.
 *
 * The key and the link are secrets of a small kind: whoever holds one can write as that bot or into that channel,
 * and nothing more (no wallet, no node, no server). They are kept as secrets all the same: sealed by the operating
 * system in the app (Electron's safeStorage, handed in as `seal`), in a file only its owner can read in the folder
 * program; never handed back to a screen, never printed, never part of an error message.
 *
 *   make(file, seal)   the kept connection: status, useTelegram, findChat, useLink, send, setPaid, off
 *   looksLikeKey, linkKind, pieces   small tests, for the screens and the checks
 *
 * For GNOT's own checks, two addresses on this computer can stand in for Telegram and for a channel
 * (GNOT_PHONE_TELEGRAM, GNOT_PHONE_LINKS). Anything that is not this computer is ignored there.
 */
const fs = require("fs");
const path = require("path");

const local = (address) => { try { const u = new URL(address); return /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname) ? u.origin : ""; } catch (_) { return ""; } };
const TELEGRAM = () => local(process.env.GNOT_PHONE_TELEGRAM || "") || "https://api.telegram.org";
const KEY = /^\d{5,12}:[A-Za-z0-9_-]{30,60}$/;
const tidy = (text) => String(text || "").trim();
/** A bot's key as @BotFather writes it: digits, a colon, 35 letters and digits. */
const looksLikeKey = (text) => KEY.test(tidy(text));

/** "discord" or "slack" for the link of a channel that takes messages, else null. */
function linkKind(link) {
  let u;
  try { u = new URL(tidy(link)); } catch (_) { return null; }
  const standIn = local(process.env.GNOT_PHONE_LINKS || "");
  if (standIn && u.origin === standIn) return /^\/api\/webhooks\//.test(u.pathname) ? "discord" : /^\/services\//.test(u.pathname) ? "slack" : null;
  if (u.protocol !== "https:") return null;
  if (/^(?:(?:ptb|canary)\.)?discord(?:app)?\.com$/.test(u.hostname) && /^\/api\/webhooks\/\d+\/[\w-]+\/?$/.test(u.pathname)) return "discord";
  if (u.hostname === "hooks.slack.com" && /^\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/?$/.test(u.pathname)) return "slack";
  return null;
}

/** A long text in parts no longer than `max`, cut between paragraphs, then lines, then words. */
function pieces(text, max) {
  const out = [];
  let rest = String(text || "").trim();
  while (rest.length > max) {
    const part = rest.slice(0, max + 1);
    let at = part.lastIndexOf("\n\n");
    if (at < max / 2) at = part.lastIndexOf("\n");
    if (at < max / 2) at = part.lastIndexOf(" ");
    if (at < max / 2) at = max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** One request. The address never appears in what is thrown: it holds the key. */
async function call(address, body, timeoutMs = 15000) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const res = await fetch(address, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}), signal: stop.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* a channel answers in plain words */ }
    return { status: res.status, json };
  } catch (_) {
    const e = new Error(stop.signal.aborted ? "It did not answer within 15 seconds. Try again in a moment." : "It could not be reached from this computer. Is the computer online?");
    e.offline = true;
    throw e;
  } finally { clearTimeout(timer); }
}

async function telegram(key, method, body) {
  const k = tidy(key);
  if (!looksLikeKey(k)) throw new Error("That is not a bot's key. @BotFather writes it as digits, a colon, then about 35 letters and digits. Copy that whole line.");
  const r = await call(`${TELEGRAM()}/bot${k}/${method}`, body);
  if (r.json && r.json.ok === true) return r.json.result;
  if (r.status === 401 || r.status === 404) throw new Error("Telegram does not know this key. Copy it again from @BotFather, the whole line.");
  if (r.status === 409) throw new Error("This bot is in use by another program, so it cannot say who wrote to it. Make a new bot for GNOT with @BotFather.");
  if (r.status === 403) throw new Error("The bot may no longer write to that chat: it was stopped or removed there. Open the bot in Telegram, press Start, and connect it again.");
  if (r.status === 429) throw new Error("Telegram asks to slow down. Try again in a minute.");
  const said = String((r.json && r.json.description) || "").split(k).join("…").slice(0, 160);
  throw new Error("Telegram answered: " + (said || "error " + r.status));
}

/** The bot behind a key: { name, username }. */
async function botOf(key) {
  const me = await telegram(key, "getMe");
  return { name: me.first_name || "", username: me.username || "" };
}

/**
 * The chat the bot should write to: the newest one that wrote to it (a person who pressed Start, or a group it was
 * added to and sent /start in). { id, name, group } or null when nobody has written to it yet.
 */
async function chatOf(key) {
  const ups = await telegram(key, "getUpdates", { timeout: 0, allowed_updates: ["message", "my_chat_member"] });
  for (const u of (ups || []).slice().reverse()) {
    const gone = u.my_chat_member && /left|kicked/.test(String((u.my_chat_member.new_chat_member || {}).status || ""));
    const c = (u.message && u.message.chat) || (u.my_chat_member && u.my_chat_member.chat);
    if (!c || c.id === undefined || gone) continue;
    return { id: c.id, name: c.title || [c.first_name, c.last_name].filter(Boolean).join(" ") || c.username || "", group: c.type !== "private" };
  }
  return null;
}

async function post(link, text) {
  const kind = linkKind(link);
  if (!kind) throw new Error("That is not the link of a Discord or Slack channel. A Discord one starts with https://discord.com/api/webhooks/ and a Slack one with https://hooks.slack.com/services/");
  for (const p of pieces(text, kind === "discord" ? 1900 : 3500)) {
    const r = await call(tidy(link), kind === "discord" ? { content: p } : { text: p });
    if (r.status >= 200 && r.status < 300) continue;
    if ([401, 403, 404, 410].includes(r.status)) throw new Error("The channel no longer takes this link: it was removed or replaced. Make a new one there and connect it again.");
    if (r.status === 429) throw new Error("The channel asks to slow down. Try again in a minute.");
    throw new Error("The channel answered with error " + r.status + ".");
  }
}

/**
 * The connection this computer keeps, in one file.
 *   seal  { can(), shut(text) → text, open(text) → text } or null: how the operating system seals a secret. Without
 *         it the file itself is the guard: it is written so that only its owner can read it.
 * Kept: { kind: "telegram" | "discord" | "slack", secret, sealed, bot, chat, chatName, group, paid, at }
 */
function make(file, seal = null) {
  const read = () => { try { const k = JSON.parse(fs.readFileSync(file, "utf8")); return k && k.kind ? k : null; } catch (_) { return null; } };
  const secretOf = (k) => {
    if (!k || !k.secret) return "";
    if (!k.sealed) return k.secret;
    try { return seal ? seal.open(k.secret) : ""; } catch (_) { return ""; }
  };
  const write = (k, secret) => {
    const sealed = !!(seal && seal.can());
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...k, secret: sealed ? seal.shut(secret) : secret, sealed, at: new Date().toISOString() }), { mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch (_) { /* Windows keeps to the user's own folder instead */ }
  };
  const need = () => {
    const k = read(), secret = secretOf(k);
    if (!k) throw new Error("No phone is connected yet.");
    if (!secret) throw new Error("The kept key can no longer be opened on this computer. Connect the phone again.");
    return { k, secret };
  };

  /** What a screen may know: never the key, never the link. */
  function status() {
    const k = read();
    if (!k) return { kind: null, ready: false, paid: true };
    const usable = !!secretOf(k);
    return {
      kind: k.kind, bot: k.bot || "", chat: k.chatName || "", group: !!k.group,
      ready: usable && (k.kind !== "telegram" || k.chat !== undefined && k.chat !== null),
      broken: !usable, paid: k.paid !== false, sealed: !!k.sealed
    };
  }
  /** Step one for Telegram: the key, tried on Telegram itself before it is kept. */
  async function useTelegram(key) {
    const bot = await botOf(key);
    write({ kind: "telegram", bot: bot.username, chat: null, chatName: "", paid: (read() || {}).paid !== false }, tidy(key));
    return { ...status(), botName: bot.name };
  }
  /** Step two: who the bot writes to. Kept only once somebody has written to the bot. */
  async function findChat() {
    const { k, secret } = need();
    if (k.kind !== "telegram") throw new Error("That is for a Telegram bot.");
    const chat = await chatOf(secret);
    if (!chat) return { found: false, ...status() };
    write({ ...k, chat: chat.id, chatName: chat.name, group: chat.group }, secret);
    return { found: true, ...status() };
  }
  /** A Discord or Slack channel: the link is kept only after a first message went through it. */
  async function useLink(link, hello) {
    const kind = linkKind(link);
    await post(link, hello || "GNOT is connected to this channel.");
    write({ kind, bot: "", chat: null, chatName: "", paid: (read() || {}).paid !== false }, tidy(link));
    return status();
  }
  async function send(text) {
    const { k, secret } = need();
    if (k.kind === "telegram") {
      if (k.chat === undefined || k.chat === null) throw new Error("The bot does not know who to write to yet. Open it in Telegram and press Start.");
      for (const p of pieces(text, 3900)) await telegram(secret, "sendMessage", { chat_id: k.chat, text: p, disable_web_page_preview: true });
    } else await post(secret, text);
    return true;
  }
  /** Whether the line about what each epoch paid is sent as well. */
  function setPaid(on) {
    const { k, secret } = need();
    write({ ...k, paid: !!on }, secret);
    return status();
  }
  function off() {
    try { fs.rmSync(file, { force: true }); } catch (_) { /* nothing was kept */ }
    return status();
  }
  return { status, useTelegram, findChat, useLink, send, setPaid, off };
}

module.exports = { make, looksLikeKey, linkKind, pieces };
