/**
 * builtpage.js — a page Gonka built, made ready to run in a closed box.
 *
 * The preview beside a chat RUNS the page: a game can be played, a calculator used. What a model wrote is not
 * trusted, so it runs where it can do nothing but be itself:
 *
 *  - It is served by the app under an address of its own (gnot-built://) and shown in a frame without
 *    "same origin". To the app's page it is a stranger: it cannot read the page, the code, the chats or the
 *    wallets, and it has no bridge to the program (the bridge exists in the app's own page only).
 *  - It reaches almost nothing on the internet: its policy allows its own scripts and styles and pictures
 *    written into the file, plus code libraries (scripts, styles, fonts) from three well-known library hosts,
 *    because a 3D page or a chart is usually built on one. No requests, no pictures or data from outside, no
 *    frames, no forms sent.
 *  - It cannot leave the frame: the app's page allows a frame to show gnot-built:// only, and main.js refuses
 *    every other address for a frame.
 *  - It keeps nothing: what it stores lives in memory until the preview is closed.
 *
 * The file in the person's folder is never changed by this; only the copy shown in the preview gets the few
 * lines below in front of it. The website does the same (the prototype's UseGonka.jsx): keep the two alike.
 */
const crypto = require("crypto");

const SCHEME = "gnot-built";
const HOST = "page";

/** What a built page may do. Its own scripts, styles and written-in pictures: yes. Anything from outside: no. */
const LIBRARIES = ["https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "https://unpkg.com"];
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' " + LIBRARIES.join(" "),
  "style-src 'unsafe-inline' " + LIBRARIES.join(" "),
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data: " + LIBRARIES.join(" "),
  "connect-src 'none'",
  "worker-src blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "webrtc 'block'"
].join("; ");

/* Runs before the page's own scripts. In a closed box the browser refuses storage and pop-up windows, and a
   page that asks for them would stop with an error. So: storage that lives in memory, and messages shown on
   the page itself. A link to another page cannot open in the box: a click on one shows where it leads instead. Old-style JavaScript on purpose: it is text put into somebody else's page. */
const SHIM = [
  "(function(){",
  "function mem(){var m=Object.create(null);var s={getItem:function(k){k=String(k);return k in m?m[k]:null},setItem:function(k,v){m[String(k)]=String(v)},removeItem:function(k){delete m[String(k)]},clear:function(){m=Object.create(null)},key:function(i){var a=Object.keys(m);return i<a.length?a[i]:null}};Object.defineProperty(s,\"length\",{get:function(){return Object.keys(m).length}});return s}",
  "[\"localStorage\",\"sessionStorage\"].forEach(function(n){var ok=false;try{window[n].getItem(\"\");ok=true}catch(e){}if(!ok){try{Object.defineProperty(window,n,{value:mem(),configurable:true})}catch(e){}}});",
  "try{document.cookie}catch(e){try{Object.defineProperty(document,\"cookie\",{get:function(){return\"\"},set:function(){},configurable:true})}catch(x){}}",
  "function say(t){try{var d=document.createElement(\"div\");d.textContent=String(t==null?\"\":t);d.setAttribute(\"style\",\"position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);max-width:84%;padding:10px 14px;border-radius:10px;background:#111;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);white-space:pre-wrap\");(document.body||document.documentElement).appendChild(d);setTimeout(function(){if(d.parentNode)d.parentNode.removeChild(d)},4500)}catch(e){}}",
  "window.alert=function(t){say(t)};window.confirm=function(t){say(t);return true};window.prompt=function(t,d){return d==null?\"\":String(d)};",
  "document.addEventListener(\"click\",function(e){var a=e.target&&e.target.closest?e.target.closest(\"a[href]\"):null;if(!a)return;var h=a.getAttribute(\"href\")||\"\";if(h.charAt(0)===\"#\"||/^javascript:/i.test(h))return;e.preventDefault();say(\"\\u2197 \"+h)},true);",
  "[\"RTCPeerConnection\",\"webkitRTCPeerConnection\"].forEach(function(n){try{Object.defineProperty(window,n,{value:undefined,configurable:false,writable:false})}catch(e){}});",
  "try{parent.postMessage(\"gnot-box-ready\",\"*\")}catch(e){}",
  // Holding the pointer, for a game that looks around with the mouse. The page asks as it always would. If the
  // hold is given, this does nothing. If it is refused, the page is told it has the pointer all the same, so the
  // game starts and looks around while the mouse is over it; Esc ends that, as it ends a real hold. The window
  // that shows the page is told when the pointer is held, so it can say how to get it back.
  "(function(){var P=Element.prototype,real=P.requestPointerLock,want=null,held=null,get=null;if(!real)return;",
  "try{var d=Object.getOwnPropertyDescriptor(Document.prototype,\"pointerLockElement\");get=d&&d.get}catch(e){}",
  "function tell(){try{document.dispatchEvent(new Event(\"pointerlockchange\"))}catch(e){}}",
  "function stand(){if(held||!want)return;held=want;tell()}",
  "function drop(){if(!held)return;held=null;want=null;tell()}",
  "try{Object.defineProperty(document,\"pointerLockElement\",{configurable:true,get:function(){return held||(get?get.call(document):null)}})}catch(e){}",
  "document.addEventListener(\"pointerlockerror\",function(e){if(!want)return;e.stopImmediatePropagation();stand()},true);",
  "P.requestPointerLock=function(){want=this;if(held){held=this;return Promise.resolve()}var r;try{r=real.apply(this,arguments)}catch(e){stand();return Promise.resolve()}return r&&r.then?r.then(function(){},function(){stand()}):r};",
  "var out=document.exitPointerLock;document.exitPointerLock=function(){if(held){drop();return}want=null;return out.apply(document,arguments)};",
  "document.addEventListener(\"keydown\",function(e){if(held&&e.key===\"Escape\")drop()},true);",
  "document.addEventListener(\"pointerlockchange\",function(){try{parent.postMessage({gnotBox:\"pointer\",held:!!document.pointerLockElement},\"*\")}catch(e){}});",
  "})();",
  // How wide and how tall the page is laid out, and whether it has a playing field (a canvas of some size), told to
  // the window that shows it: a page wider than its frame is shown whole, and so is a playing field taller than it.
  "function size(){try{var b=document.body;if(!b)return;var e=b.getElementsByTagName(\"*\"),l=0,r=window.innerWidth,bot=0,field=false,sy=window.pageYOffset||0,i,q,wide=document.documentElement.scrollWidth>r+4||b.scrollWidth>r+4;for(i=0;i<e.length&&i<4000;i++){q=e[i].getBoundingClientRect();if(q.width>0&&q.height>0){if(wide){if(q.left<l)l=q.left;if(q.right>r)r=q.right}if(q.bottom+sy>bot)bot=q.bottom+sy;if(e[i].tagName===\"CANVAS\"&&q.width>=200&&q.height>=150)field=true}}parent.postMessage({gnotBox:\"size\",w:Math.ceil(r-l),h:Math.ceil(bot),field:field},\"*\")}catch(x){}}",
  "var sizeT=0;function sizeSoon(){clearTimeout(sizeT);sizeT=setTimeout(size,120)}",
  "window.addEventListener(\"load\",function(){size();setTimeout(size,500);setTimeout(size,1600)});window.addEventListener(\"resize\",sizeSoon);",
  "})();"
].join("\n");

const HEAD = "<meta http-equiv=\"Content-Security-Policy\" content=\"" + POLICY + "\"><script>" + SHIM + "</" + "script>";

/** The page with the box's few lines in front of it (after its DOCTYPE line, so it is laid out as written). */
function boxed(html) {
  const s = String(html == null ? "" : html);
  const m = /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(s);
  const at = m ? m[0].length : 0;
  return s.slice(0, at) + HEAD + s.slice(at);
}

/* The pages being looked at: a handful, newest last. A page is asked for by a long random name, so no page
   can ask for another one. */
const KEEP = 8;
const MAX = 4 * 1024 * 1024;
const pages = new Map();

/** Take a page's text, give back the address the preview frame is to show. */
function put(html) {
  const text = String(html == null ? "" : html);
  if (text.length > MAX) throw new Error("This page is too long to preview here. Open it in your browser.");
  const name = crypto.randomBytes(18).toString("hex");
  pages.set(name, boxed(text));
  while (pages.size > KEEP) pages.delete(pages.keys().next().value);
  return { url: SCHEME + "://" + HOST + "/" + name };
}

/** The name in one of our addresses, or "" for anything else. */
function nameIn(url) {
  let u;
  try { u = new URL(String(url)); } catch (_) { return ""; }
  if (u.protocol !== SCHEME + ":" || u.host !== HOST) return "";
  const m = /^\/([0-9a-f]{36})$/.exec(u.pathname);
  return m ? m[1] : "";
}
const isOurs = (url) => !!nameIn(url);

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": POLICY,
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer"
};

/** What the app answers when a frame asks for an address of ours: the page, or nothing. */
function answer(url, method) {
  const name = nameIn(url);
  const text = name && String(method || "GET").toUpperCase() === "GET" ? pages.get(name) : undefined;
  if (typeof text !== "string") return { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "content-security-policy": "default-src 'none'" }, body: "" };
  return { status: 200, headers: { ...HEADERS }, body: text };
}

module.exports = { SCHEME, POLICY, LIBRARIES, SHIM, boxed, put, answer, isOurs };
