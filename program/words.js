/**
 * words.js — the Checkup's wording, the very lines the app shows.
 *
 * The app writes its Checkup words in renderer/checkup.js, for a screen. This
 * loads that same file here, with plain stand-ins for the few screen helpers it
 * leans on, so the folder's program says exactly what the app says and never a
 * second, slightly different version of it.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] !== undefined ? v[k] : m));
const num = (n, max = 0) => Number(n).toLocaleString("en", { maximumFractionDigits: max });
const reasons = { failed_confirmation_poc: "it failed a confirmation Proof of Compute", inactive: "it stopped answering", invalid: "too many of its answers were judged wrong" };

/** HTML from the screen's code, as plain text. */
function plain(html) {
  return String(html || "")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<\/t[dh]>/gi, "  |  ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
}

function load(root) {
  const file = path.join(root, "renderer", "checkup.js");
  const store = new Map();
  const box = {
    t: fill,
    esc: (s) => String(s === undefined || s === null ? "" : s),
    monNum: num,
    monPct: (share, max = 1) => (Number(share) * 100).toLocaleString("en", { maximumFractionDigits: max }) + "%",
    monLang: () => "en",
    monWhenFull: (iso) => (iso ? new Date(iso).toLocaleString("en", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : ""),
    monReason: (r) => reasons[r] || String(r || "").replace(/_/g, " "),
    monRenderMain: () => {}, monLoad: () => {}, monLoadOverview: async () => {}, monTip: () => ({ style: {} }), monTipFill: () => {},
    api: async () => null,
    MON: {},
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    window: {}, document: { querySelector: () => null, getElementById: () => null, createElement: () => ({ style: {} }) },
    setInterval, clearInterval, console, Date, JSON, Math, Number, String, Object, Array, Map, Set
  };
  vm.createContext(box);
  // function declarations become the box's own; the few `const chk… =` helpers are handed over by name
  const names = ["chkGnk", "chkEpochs", "chkWhen", "chkAbout", "chkShare", "CHK_REMIND"];
  vm.runInContext(fs.readFileSync(file, "utf8") + "\n;" + names.map((n) => `this.${n} = typeof ${n} !== "undefined" ? ${n} : undefined;`).join(""), box, { filename: file });
  return box;
}

module.exports = { load, plain, num, fill };
