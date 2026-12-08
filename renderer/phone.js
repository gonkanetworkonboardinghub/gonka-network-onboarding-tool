/* phone.js — warnings on the phone too (2026-12-02).

   What the bell says, GNOT can also send to the person's phone: through a Telegram bot they make themselves, or the
   link of their own Discord or Slack channel. There is no GNOT bot and no GNOT server in between: the messages go
   from this computer straight to Telegram, Discord or Slack (src/services/phone.js), while GNOT runs.

   The key of the bot, or the link, is typed here once and handed to GNOT's main process, which seals it with the
   operating system and never hands it back: this window only ever learns the bot's name and whether it is ready.
   The watch (renderer/watch.js) hands over the text of each new thing; the same things as the desktop notices, and
   one line when an epoch is paid. */

const PHONE = { st: null, tab: "telegram", busy: "", said: "", bad: "" };
const PHONE_ICON = `<svg class="mon-bell" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M10.5 18.5h3"/></svg>`;

/** What is connected, as the main process tells it (never the key). Kept for the buttons that show it. */
async function phoneLoad() {
  try { PHONE.st = await api("phoneStatus"); } catch (_) { PHONE.st = null; }
  return PHONE.st;
}
const phoneOn = () => !!(PHONE.st && PHONE.st.ready);
/** The connection in a few words: "Telegram bot @name, writing to Sam". */
function phoneWhere(st) {
  if (!st || !st.kind) return "";
  if (st.kind === "telegram") return st.chat ? t("Telegram bot @{bot}, writing to {chat}", { bot: st.bot, chat: st.chat }) : t("Telegram bot @{bot}", { bot: st.bot });
  return st.kind === "discord" ? t("a Discord channel") : t("a Slack channel");
}
/** The button on a kept node's page and in the bell. */
function phoneButtonHtml(id) {
  return `<button type="button" id="${id}" class="mon-quiet mon-alert${phoneOn() ? " on" : ""}" title="${esc(t("What the bell tells you, sent to your phone as well: through your own Telegram bot, or a Discord or Slack channel of yours."))}">${PHONE_ICON}${esc(phoneOn() ? t("Phone on") : t("To my phone"))}</button>`;
}

function phoneBodyHtml() {
  const st = PHONE.st || {}, busy = PHONE.busy;
  const said = PHONE.bad ? `<p class="phone-said bad">${esc(PHONE.bad)}</p>` : PHONE.said ? `<p class="phone-said">${esc(PHONE.said)}</p>` : "";
  const what = `<p class="sheet-lead">${esc(t("What GNOT tells you in the bell, it can send to your phone as well:"))}</p>
    <ul>
      <li>${esc(t("a machine that is not working when the next Proof of Compute is three hours away or less;"))}</li>
      <li>${esc(t("a machine that fails a re-check;"))}</li>
      <li>${esc(t("anything that can cost the whole epoch, a host you chose that left, and a GNOT update;"))}</li>
      <li>${esc(t("one line when an epoch is paid: what it paid, and how much of what the node's weight was worth."))}</li>
    </ul>`;
  if (st.ready) {
    return `${what}
      <div class="phone-on"><b>${esc(t("Connected"))}</b><span>${esc(phoneWhere(st))}</span></div>
      <label class="phone-check"><input type="checkbox" id="phone-paid"${st.paid !== false ? " checked" : ""}> ${esc(t("Also the line when an epoch is paid"))}</label>
      ${said}
      <div class="btn-row"><button class="primary" id="phone-test"${busy ? " disabled" : ""}>${esc(busy === "test" ? t("Sending…") : t("Send a test message"))}</button>
        <button class="mon-quiet" id="phone-off"${busy ? " disabled" : ""}>${esc(t("Disconnect"))}</button></div>
      <p class="sheet-foot">${esc(t("For the nodes the bell watches: your own, and followed ones with \"Alert me\" on. Messages are sent while GNOT runs, also when it sits near the clock."))}</p>`;
  }
  const tabs = `<div class="phone-tabs" role="tablist">
      <button type="button" role="tab" data-phone-tab="telegram" class="${PHONE.tab === "telegram" ? "on" : ""}">Telegram</button>
      <button type="button" role="tab" data-phone-tab="link" class="${PHONE.tab === "link" ? "on" : ""}">${esc(t("Discord or Slack"))}</button></div>`;
  let steps;
  if (PHONE.tab === "telegram") {
    const has = st.kind === "telegram" && !st.broken;        // the key is in; the bot does not know who to write to yet
    steps = `<ol class="phone-steps">
      <li class="${has ? "done" : ""}">${esc(t("In Telegram, open @BotFather and send it /newbot. Give the bot any name you like. BotFather answers with the bot's key: one line of digits, a colon, then letters and digits."))}
        <div><button type="button" class="link-btn" data-phone-open="https://t.me/BotFather">${esc(t("Open @BotFather"))}</button></div></li>
      <li class="${has ? "done" : ""}">${esc(t("Paste the key here."))}
        ${has ? `<div class="phone-ok">${esc(t("Connected to @{bot}.", { bot: st.bot }))} <button type="button" class="link-btn" id="phone-again">${esc(t("Use another bot"))}</button></div>`
          : `<div class="phone-row"><input type="password" id="phone-key" autocomplete="off" spellcheck="false" placeholder="123456789:AAH…"><button class="primary" id="phone-connect"${busy ? " disabled" : ""}>${esc(busy === "key" ? t("Checking…") : t("Connect"))}</button></div>`}</li>
      <li>${esc(t("Open your bot in Telegram and press Start. For a group: add the bot to the group and send /start there."))}
        ${has ? `<div class="phone-row"><button type="button" class="link-btn" data-phone-open="https://t.me/${esc(st.bot)}">${esc(t("Open @{bot}", { bot: st.bot }))}</button>
          <button class="primary" id="phone-find"${busy ? " disabled" : ""}>${esc(busy === "find" ? t("Looking…") : t("I pressed Start"))}</button></div>` : ""}</li>
      </ol>`;
  } else {
    steps = `<ol class="phone-steps">
      <li>${esc(t("Discord: in the channel's settings, Integrations, Webhooks, New Webhook, then Copy Webhook URL. Slack: add \"Incoming Webhooks\" to the channel and copy the link it gives."))}</li>
      <li>${esc(t("Paste the link here. GNOT writes one line to the channel to see that it works."))}
        <div class="phone-row"><input type="password" id="phone-link" autocomplete="off" spellcheck="false" placeholder="https://…"><button class="primary" id="phone-connect-link"${busy ? " disabled" : ""}>${esc(busy === "link" ? t("Checking…") : t("Connect"))}</button></div></li>
      </ol>`;
  }
  return `${what}${tabs}${steps}${said}
    <p class="sheet-foot">${esc(t("The bot or the channel is your own. GNOT has no server in between: the messages go from this computer straight to Telegram, Discord or Slack. The key or link is kept sealed on this computer and is not shown again. With it, somebody could write as that bot or into that channel, and nothing more: it opens no wallet and no node."))}</p>`;
}

function phonePaint() {
  const body = document.getElementById("phone-body");
  if (!body) return;
  body.innerHTML = phoneBodyHtml();
  const run = async (name, fn) => {
    if (PHONE.busy) return;
    PHONE.busy = name; PHONE.bad = ""; PHONE.said = "";
    phonePaint();
    try { await fn(); } catch (e) { PHONE.bad = t(e.message); }
    PHONE.busy = "";
    phonePaint();
    phoneRefreshButtons();
  };
  body.querySelectorAll("[data-phone-tab]").forEach((b) => { b.onclick = () => { PHONE.tab = b.dataset.phoneTab; PHONE.bad = ""; PHONE.said = ""; phonePaint(); }; });
  body.querySelectorAll("[data-phone-open]").forEach((b) => { b.onclick = () => api("openExternal", { url: b.dataset.phoneOpen }).catch(() => {}); });
  const key = document.getElementById("phone-key"), link = document.getElementById("phone-link");
  if ($("#phone-connect")) {
    const go = () => run("key", async () => { const v = key.value; key.value = ""; PHONE.st = await api("phoneTelegram", { key: v }); PHONE.said = t("Connected to @{bot}.", { bot: PHONE.st.bot }); });
    $("#phone-connect").onclick = go;
    key.onkeydown = (e) => { if (e.key === "Enter") go(); };
    key.focus();
  }
  if ($("#phone-again")) $("#phone-again").onclick = () => run("off", async () => { PHONE.st = await api("phoneOff"); });
  if ($("#phone-find")) $("#phone-find").onclick = () => run("find", async () => {
    PHONE.st = await api("phoneFindChat");
    if (!PHONE.st.found) { PHONE.bad = t("Nobody has written to @{bot} yet. Open it in Telegram, press Start, then press the button here again.", { bot: PHONE.st.bot }); return; }
    PHONE.said = t("It writes to {chat}. Send a test message to see it arrive.", { chat: PHONE.st.chat });
    if (typeof watchSoon === "function") watchSoon();
  });
  if ($("#phone-connect-link")) {
    const go = () => run("link", async () => {
      const v = link.value; link.value = "";
      PHONE.st = await api("phoneLink", { link: v, hello: t("GNOT is connected to this channel. Warnings about your nodes will arrive here.") });
      PHONE.said = t("Connected. A first line is in the channel.");
      if (typeof watchSoon === "function") watchSoon();
    });
    $("#phone-connect-link").onclick = go;
    link.onkeydown = (e) => { if (e.key === "Enter") go(); };
    link.focus();
  }
  if ($("#phone-test")) $("#phone-test").onclick = () => run("test", async () => {
    await api("phoneSend", { text: t("GNOT: this is a test. Warnings about your nodes will arrive here.") });
    PHONE.said = t("Sent. Look at your phone.");
  });
  if ($("#phone-off")) $("#phone-off").onclick = () => run("off", async () => { PHONE.st = await api("phoneOff"); PHONE.said = t("Disconnected. Nothing about it is kept on this computer."); });
  if ($("#phone-paid")) $("#phone-paid").onchange = (e) => run("paid", async () => { PHONE.st = await api("phonePaid", { on: e.target.checked }); });
}

/** The buttons that show whether a phone is connected, wherever they are on screen now. */
function phoneRefreshButtons() {
  // (the node page's own button, and the one under "Reminders" on its Checkup)
  for (const id of ["mon-phone", "chk-phone"]) {
    document.querySelectorAll("#" + id).forEach((b) => { b.outerHTML = phoneButtonHtml(id); });
    if ($("#" + id)) $("#" + id).onclick = openPhone;
  }
  // the chip beside "Reminders" says whether the phone is on as well
  if (typeof chkRemindWords === "function" && typeof MON !== "undefined" && MON && MON.data) {
    const w = chkRemindWords(MON.data), chip = document.querySelector("details.chk-sec[data-chk-sec=\"Reminders\"] > summary .chk-chip");
    if (w && chip) { chip.className = "chk-chip " + w.chip.cls; chip.textContent = w.chip.text; }
  }
  if (typeof paintBell === "function") paintBell();
}

async function openPhone() {
  if ($("#sheet")) return;
  const el = document.createElement("div");
  el.id = "sheet";
  el.innerHTML = `<div class="sheet-box phone-box" role="dialog" aria-modal="true" aria-label="${esc(t("Warnings on your phone"))}">
      <div class="sheet-top"><span class="tool-name">${esc(t("Warnings on your phone"))}</span><button class="sheet-x" id="sheet-x" aria-label="${esc(t("Close"))}">×</button></div>
      <div id="phone-body"></div>
    </div>`;
  const onKey = (e) => { if (e.key === "Escape") close(); };
  function close() { el.remove(); document.removeEventListener("keydown", onKey); PHONE.bad = ""; PHONE.said = ""; phoneRefreshButtons(); }
  el.onclick = (e) => { if (e.target === el) close(); };
  document.body.appendChild(el);
  $("#sheet-x").onclick = close;
  document.addEventListener("keydown", onKey);
  await phoneLoad();
  phonePaint();
}

// what is connected is known from the start, so the buttons show it
setTimeout(() => { phoneLoad().then(phoneRefreshButtons); }, 1500);
