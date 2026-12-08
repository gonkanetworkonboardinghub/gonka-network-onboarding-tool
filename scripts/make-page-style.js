/**
 * make-page-style.js — the app's own styles, for the Checkup page the folder's program makes.
 *
 *   node scripts/make-page-style.js          writes folder/program/page-style.js
 *
 * The page (folder/program/page.js) is the app's Checkup markup, built by the app's own code
 * (renderer/checkup.js), shown outside the app. Its look has to be the app's too, and stay the app's:
 * so nothing is drawn again here. This reads renderer/styles.css and renderer/polish.css, in the order
 * the app loads them, and keeps every rule that can apply to something on the page: the variables of
 * all three themes, the type, the card, and each rule whose selector only names things the page has.
 * A rule that names anything the page does not have (another screen's class, the step rail, a form
 * field) can never apply there and is left out. The order of the rules is kept, so what wins over what
 * is the same as in the app.
 *
 * What "the page has" is read from the markup's own sources: every class written in renderer/checkup.js
 * and in folder/program/page.js. The few class names those two put together while running are listed
 * under RUNNING below; scripts/check-page.js fails when a built page carries a class this file does not
 * know, and when page-style.js is older than what this would write now.
 *
 * The folder is put together without the CSS files (scripts/build-folder.js copies folder/program/*.js),
 * which is why the result is a .js file: it travels with the program.
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const TARGET = path.join(root, "folder", "program", "page-style.js");
const SHEETS = ["renderer/styles.css", "renderer/polish.css"];                 // as renderer/index.html loads them
const MARKUP = ["renderer/checkup.js", "folder/program/page.js"];             // where the page's markup is written

/* Class names the markup puts together while it runs (a variable, or a word plus a number), so they are in no class="…". */
const RUNNING = [
  "made", "lost", "cut",                   // the three parts of a bar and of a column (renderer/checkup.js chkBar, chkCauses)
  "chk-thing", "live", "done",             // a thing on the list: a warning about the running epoch, or one already done (chkFindingHtml)
  "l1", "l2", "l3",                        // how urgent a warning about the running epoch is
  "good", "open", "wait",                  // what was found since a thing was marked as done (chkSince)
  "now", "yours", "try", "half", "wide", "calm",   // whose doing a finding was, as a small label (chkFindings)
  "own", "normal", "stopped", "narrow",    // the parts of what it missed, by whose doing (chkSplitHtml)
  "bad", "warn", "note",                   // how urgent a line under "Needs a look" is (page.js)
  "ok",                                    // a machine with nothing against it, in the list of machines (chkMachinesWords)
  "dim", "past"                            // a re-check the records do not place, and the line of a finished epoch (chkLineHtml)
];
/* The elements the page is made of. */
const TAGS = ["html", "body", "section", "main", "header", "footer", "div", "span", "p", "br", "a", "b", "i", "u", "em", "small", "strong", "code",
  "h1", "h2", "h3", "h4", "ul", "ol", "li", "dl", "dt", "dd", "table", "tbody", "tr", "th", "td", "details", "summary", "button", "select", "option", "label", "svg", "path"];
/*
 * A control that acts in the app is not a control on the page (page.js puts plain text in its place). Where the
 * app's rule is written for the control, the same rule is also given to what stands in its place, so that is drawn
 * by the app's own declarations: [the app's selector, the page's selector].
 */
const ALSO = [
  [".chk-table a", ".chk-table span.pg-host"]                                  // a host in a table, which the app opens with a click
];
/* The typefaces put inside the page (latin; other scripts fall back to the next font in the app's own list). */
const FONTS = ["inter-latin-wght-normal.woff2", "jetbrains-mono-latin-wght-normal.woff2"];

/* ---- reading CSS ----------------------------------------------------------- */

/** CSS without its comments (a comment mark inside a quoted string is left alone). */
function uncomment(css) {
  let out = "", i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== ch) j += css[j] === "\\" ? 2 : 1;
      out += css.slice(i, j + 1); i = j + 1;
    } else if (ch === "/" && css[i + 1] === "*") {
      const j = css.indexOf("*/", i + 2);
      i = j === -1 ? css.length : j + 2;
      out += " ";
    } else { out += ch; i++; }
  }
  return out;
}
/** The place of the character that closes what opens at `from` ("{" … "}"), or of the first of `stops` outside quotes and brackets. */
function scan(css, from, stops) {
  let depth = 0;
  for (let i = from; i < css.length; i++) {
    const ch = css[i];
    if (ch === '"' || ch === "'") { i++; while (i < css.length && css[i] !== ch) i += css[i] === "\\" ? 2 : 1; continue; }
    if (stops) { if (depth === 0 && stops.includes(ch)) return i; if (ch === "(" || ch === "[") depth++; else if (ch === ")" || ch === "]") depth--; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) return i; }
  }
  return -1;
}
const tidy = (s) => s.replace(/\s+/g, " ").trim();
/** A sheet as a list: { sel, body } for a rule, { at, body } for @font-face, @keyframes and @page, { at, rules } for @media and @supports. */
function parse(css, file) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    if (/\s/.test(css[i])) { i++; continue; }
    const stop = scan(css, i, "{;");
    if (stop === -1) { if (tidy(css.slice(i))) throw new Error(`${file}: could not read the end of the sheet: ${tidy(css.slice(i)).slice(0, 80)}`); break; }
    const head = tidy(css.slice(i, stop));
    if (css[stop] === ";") throw new Error(`${file}: "${head}" is not understood here (a sheet that loads another one cannot go into a page that loads nothing)`);
    const end = scan(css, stop, null);
    if (end === -1) throw new Error(`${file}: "${head}" is opened and never closed`);
    const inside = css.slice(stop + 1, end);
    if (head[0] === "@") {
      const name = head.split(/[\s(]/)[0];
      if (name === "@media" || name === "@supports") out.push({ at: head, rules: parse(inside, file) });
      else if (name === "@font-face" || name === "@keyframes" || name === "@page") out.push({ at: head, body: tidy(inside) });   // @page: the paper the one-page report prints on
      else throw new Error(`${file}: ${name} is not understood by scripts/make-page-style.js yet: teach it there`);
    } else {
      if (inside.includes("{")) throw new Error(`${file}: "${head}" has rules inside rules, which scripts/make-page-style.js does not read yet`);
      out.push({ sel: head, body: tidy(inside) });
    }
    i = end + 1;
  }
  return out;
}
/** The selectors of a rule, one by one (the commas inside brackets do not count). */
function selectors(list) {
  const out = [];
  let i = 0;
  while (i <= list.length) {
    const stop = scan(list, i, ",");
    out.push(tidy(list.slice(i, stop === -1 ? list.length : stop)));
    if (stop === -1) break;
    i = stop + 1;
  }
  return out.filter(Boolean);
}

/* ---- what the page has ----------------------------------------------------- */

/**
 * Every class name written in a file of markup: what stands in class="…", and the quoted words inside a ${…}
 * there (`class="chk-bar${tall ? " tall" : ""}"` gives chk-bar and tall). Ids the same way.
 */
function namesIn(src, attr) {
  const names = new Set(), word = /^-?[A-Za-z_][\w-]*$/;
  const take = (text) => { for (const w of text.split(/\s+/)) if (word.test(w)) names.add(w); };
  const open = attr + '="';
  let i = 0;
  while ((i = src.indexOf(open, i)) !== -1) {
    const before = src[i - 1];
    i += open.length;
    if (before && /[\w-]/.test(before)) continue;                             // data-class="…" and the like
    let plain = "", depth = 0;
    for (; i < src.length; i++) {
      const ch = src[i];
      if (depth === 0) {
        if (ch === '"') break;
        if (ch === "$" && src[i + 1] === "{") { depth = 1; i++; plain += " "; continue; }
        plain += ch;
      } else if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === '"' || ch === "'") {
        const end = src.indexOf(ch, i + 1);
        if (end === -1) break;
        take(src.slice(i + 1, end)); i = end;
      }
    }
    take(plain);
  }
  if (attr === "class") for (const m of src.matchAll(/classList\.(?:add|remove|toggle|contains)\(\s*"([^"]+)"/g)) take(m[1]);
  return names;
}
function vocabulary() {
  const classes = new Set(RUNNING), ids = new Set();
  for (const f of MARKUP) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    for (const c of namesIn(src, "class")) classes.add(c);
    for (const c of namesIn(src, "id")) ids.add(c);
  }
  return { classes, ids, tags: new Set(TAGS) };
}

/** Take away every name(…) of a selector, so what is left is what the thing itself has to be. */
function withoutBrackets(sel) {
  let out = "", depth = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (depth === 0) out += ch;
  }
  return out;
}
/** Can this selector match something on the page? Only when every class, id and element it names is one the page has. */
function canApply(sel, v) {
  const bare = withoutBrackets(sel).replace(/::?[\w-]+/g, "");                // :hover, ::before, :not(…) and [hidden] say nothing about what it is
  for (const m of bare.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) if (!v.classes.has(m[1])) return false;
  for (const m of bare.matchAll(/#([A-Za-z_][\w-]*)/g)) if (!v.ids.has(m[1])) return false;
  for (const part of bare.split(/[\s>+~]+/)) {
    const tag = (part.match(/^[A-Za-z][\w-]*/) || [""])[0];
    if (tag && !v.tags.has(tag.toLowerCase())) return false;
  }
  return true;
}

/* ---- the rules the page needs ---------------------------------------------- */

function keep(rules, v, used) {
  const out = [];
  for (const r of rules) {
    if (r.rules) { const inner = keep(r.rules, v, used); if (inner.length) out.push({ at: r.at, rules: inner }); continue; }
    if (r.at) { out.push(r); continue; }                                      // @keyframes and @font-face: sorted out below
    const sels = selectors(r.sel).filter((s) => canApply(s, v));
    if (!sels.length) continue;
    for (const [app, page] of ALSO) if (sels.includes(app)) { sels.push(page); used.add(app); }
    out.push({ sel: sels.join(", "), body: r.body });
  }
  return out;
}
const bodies = (rules) => rules.flatMap((r) => (r.rules ? bodies(r.rules) : r.at ? [] : [r.body]));
/** Keep a set of moves only when a kept rule plays it. */
function withMoves(rules) {
  const played = bodies(rules).flatMap((b) => [...b.matchAll(/animation(?:-name)?\s*:([^;]+)/g)].map((m) => m[1])).join(" ");
  const plays = (name) => new RegExp("(^|[\\s,])" + name.replace(/[-]/g, "\\-") + "($|[\\s,;!])").test(played);
  const pick = (list) => list.map((r) => (r.rules ? { at: r.at, rules: pick(r.rules) } : r))
    .filter((r) => (r.rules ? r.rules.length : !r.at || !/^@keyframes\b/.test(r.at) || plays(r.at.replace(/^@keyframes\s+/, ""))));
  return pick(rules);
}
const print = (rules, pad = "") => rules.map((r) => (r.rules ? `${pad}${r.at} {\n${print(r.rules, pad + "  ")}\n${pad}}` : `${pad}${r.sel || r.at} { ${r.body} }`)).join("\n");

/** The typefaces as rules that carry the font itself: nothing is fetched. */
function fonts(rules) {
  const out = [];
  for (const r of rules) {
    if (r.at !== "@font-face") continue;
    const file = (r.body.match(/url\(\s*["']?fonts\/([^"')]+)["']?\s*\)/) || [])[1];
    if (!file) throw new Error("a typeface in renderer/polish.css is not read from renderer/fonts: " + r.body.slice(0, 80));
    if (!FONTS.includes(file)) continue;
    const data = fs.readFileSync(path.join(root, "renderer", "fonts", file)).toString("base64");
    out.push({ at: "@font-face", body: r.body.replace(/url\([^)]*\)/, `url(data:font/woff2;base64,${data})`) });
  }
  if (out.length !== FONTS.length) throw new Error("not every typeface of FONTS was found in renderer/polish.css");
  return out;
}

/** What page-style.js should hold right now, as text. The same input always gives the same text. */
function make() {
  const v = vocabulary();
  const all = SHEETS.flatMap((f) => parse(uncomment(fs.readFileSync(path.join(root, f), "utf8")), f));
  const used = new Set();
  const rules = withMoves(keep(all.filter((r) => r.at !== "@font-face"), v, used));
  for (const [app] of ALSO) if (!used.has(app)) throw new Error(`the app's sheets no longer have the rule "${app}": see ALSO in scripts/make-page-style.js`);
  const css = print(rules), faces = print(fonts(all));
  // nothing in it may fetch anything: the only url(…) allowed carries its own data
  for (const m of (css + faces).matchAll(/url\(\s*["']?([^"')]{0,40})/g)) if (!/^data:/.test(m[1])) throw new Error("a rule the page needs loads a file: url(" + m[1] + "…). Put it inside the page, or leave the rule out.");
  if (/@import/.test(css)) throw new Error("a rule the page needs loads another sheet");
  const lines = (text) => text.split("\n").map((l) => "    " + JSON.stringify(l)).join(",\n");
  const notice = FONTS.map((f) => fs.readFileSync(path.join(root, "renderer", "fonts", /^inter/.test(f) ? "Inter-LICENSE.txt" : "JetBrainsMono-LICENSE.txt"), "utf8").split("\n")[0].split(") ")[0] + ")");
  return [
    "/*",
    " * page-style.js — the app's own styles, for the Checkup page (page.js).",
    " *",
    " * MADE BY scripts/make-page-style.js from " + SHEETS.join(" and ") + ". Do not change it by hand:",
    " * change the app's sheets, then run   node scripts/make-page-style.js",
    " * (scripts/check-page.js fails while this file is behind them).",
    " *",
    " * The two typefaces inside `fonts` are the app's own, under the SIL Open Font License 1.1 (https://openfontlicense.org):",
    ...notice.map((n) => " *   " + n),
    " */",
    "module.exports = {",
    "  /* the app's rules that can apply to the page, in the app's order */",
    "  css: [",
    lines(css),
    "  ].join(\"\\n\"),",
    "  /* the app's two typefaces (latin), carried inside the page so that nothing is fetched */",
    "  fonts: [",
    lines(faces),
    "  ].join(\"\\n\")",
    "};",
    ""
  ].join("\n");
}

/* vocabulary: for scripts/check-page.js, which fails when a built page carries a class or an element this file never looked for */
module.exports = { make, vocabulary, TARGET };

if (require.main === module) {
  const text = make();
  const before = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, "utf8") : "";
  if (before === text) console.log("page-style.js is up to date (" + (text.length / 1024).toFixed(0) + " KB)");
  else { fs.writeFileSync(TARGET, text); console.log("page-style.js written: " + (text.length / 1024).toFixed(0) + " KB"); }
}
