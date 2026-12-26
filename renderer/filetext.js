/**
 * filetext.js — what a file says, read on this computer.
 *
 * A file added to a question (the plus button, a drop, a paste) is opened here, in this window, and only its
 * text goes on with the question. Nothing of the file itself leaves the computer.
 *
 * Read: plain text of any kind (notes, markdown, CSV, JSON, code, web pages), PDF, Word (.docx), Excel (.xlsx),
 * PowerPoint (.pptx) and the OpenDocument kinds (.odt, .ods, .odp). Not read: pictures, sound, video, the old
 * Office formats, and anything that is not text. Why not, is said in a sentence the screen shows as it is.
 *
 * PDFs are read by PDF.js (Mozilla, Apache-2.0), which lies beside this file in vendor/pdfjs and is only loaded
 * when the first PDF comes. The Office kinds are zip files of XML: they are opened with what the browser has.
 * The website runs this same file, word for word, with a few lines in front that say where PDF.js is.
 */
(function (root) {
  "use strict";

  const MAX_BYTES = 30 * 1024 * 1024;      // a larger file is not opened
  const MAX_PART = 40 * 1024 * 1024;       // one part of an Office file, unpacked

  /* The sentences a person is shown when a file cannot be read. Kept here, whole, so each can be translated. */
  const WHY = {
    picture: "The Gonka network takes text only for now, so a picture can't be read yet.",
    media: "Sound and video can't be read.",
    old: "This is an old Office format. Save it as .docx, .xlsx, .pptx or PDF, then add it again.",
    binary: "This kind of file has no text to read.",
    big: "This file is too large to read here.",
    empty: "There is no text in this file.",
    scan: "This PDF has no text in it: its pages are pictures.",
    locked: "This PDF is locked with a password.",
    broken: "This file could not be read. It may be damaged.",
    full: "There is no room left in this question. Ask about this file in a question of its own."
  };

  const PICTURE = /\.(png|jpe?g|jfif|gif|webp|bmp|ico|tiff?|heic|heif|avif|psd|raw|cr2|nef)$/i;
  const MEDIA = /\.(mp3|wav|ogg|oga|flac|m4a|aac|wma|mp4|m4v|mov|avi|mkv|webm|wmv|mpe?g)$/i;
  const OLD = /\.(doc|xls|ppt|pages|numbers|key)$/i;
  const NO_TEXT = /\.(zip|rar|7z|gz|tgz|bz2|xz|tar|exe|dll|msi|dmg|pkg|iso|bin|apk|jar|class|so|o|obj|woff2?|ttf|otf|eot|sqlite|db|mdb|epub|mobi)$/i;
  const extOf = (name) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || "")); return m ? m[1].toLowerCase() : ""; };

  /* ---- zip: the Office kinds are zip files ---- */

  const u16 = (b, i) => b[i] | (b[i + 1] << 8);
  const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
  /** The files in a zip, by name: { name: () => bytes }. Throws when it is not a zip that can be read here. */
  function zipOf(bytes) {
    let end = -1;
    for (let i = bytes.length - 22, stop = Math.max(0, bytes.length - 22 - 65536); i >= stop; i--) if (u32(bytes, i) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error("not a zip");
    const count = u16(bytes, end + 10);
    let at = u32(bytes, end + 16);
    const files = Object.create(null);
    for (let n = 0; n < count && at + 46 <= bytes.length; n++) {
      if (u32(bytes, at) !== 0x02014b50) break;
      const method = u16(bytes, at + 10), packed = u32(bytes, at + 20), size = u32(bytes, at + 24);
      const nameLen = u16(bytes, at + 28), extraLen = u16(bytes, at + 30), noteLen = u16(bytes, at + 32), local = u32(bytes, at + 42);
      const name = new TextDecoder("utf-8").decode(bytes.subarray(at + 46, at + 46 + nameLen));
      files[name] = async () => {
        if (size > MAX_PART) throw new Error("too large");
        if (u32(bytes, local) !== 0x04034b50) throw new Error("not a zip");
        const from = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
        const data = bytes.subarray(from, from + packed);
        if (method === 0) return data;
        if (method !== 8) throw new Error("packed in a way that can't be read here");
        const out = new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")));
        return new Uint8Array(await out.arrayBuffer());
      };
      at += 46 + nameLen + extraLen + noteLen;
    }
    return files;
  }
  const xmlOf = async (zip, name) => {
    if (!zip[name]) return null;
    const doc = new DOMParser().parseFromString(new TextDecoder("utf-8").decode(await zip[name]()), "application/xml");
    return doc.getElementsByTagName("parsererror").length ? null : doc;
  };
  const kids = (el, local) => Array.from(el.childNodes).filter((n) => n.nodeType === 1 && (!local || n.localName === local));
  const all = (el, local) => Array.from(el.getElementsByTagName("*")).filter((n) => n.localName === local);

  /* ---- Word ---- */
  function wordPara(p) {
    let out = "";
    const walk = (el) => {
      for (const n of kids(el)) {
        if (n.localName === "t") out += n.textContent;
        else if (n.localName === "tab") out += "\t";
        else if (n.localName === "br" || n.localName === "cr") out += "\n";
        else if (n.localName === "noBreakHyphen") out += "-";
        else if (n.localName !== "del" && n.localName !== "instrText" && n.localName !== "pPr" && n.localName !== "rPr") walk(n);
      }
    };
    walk(p);
    return out;
  }
  function wordBlocks(el, lines) {
    for (const n of kids(el)) {
      if (n.localName === "p") lines.push(wordPara(n));
      else if (n.localName === "tbl") for (const row of kids(n, "tr")) lines.push(kids(row, "tc").map((c) => { const inner = []; wordBlocks(c, inner); return inner.join(" ").trim(); }).join(" | "));
      else if (n.localName === "sdt" || n.localName === "sdtContent" || n.localName === "body" || n.localName === "smartTag" || n.localName === "customXml") wordBlocks(n, lines);
    }
  }
  async function wordText(zip) {
    const doc = await xmlOf(zip, "word/document.xml");
    if (!doc) throw new Error("no document");
    const lines = [];
    wordBlocks(doc.documentElement, lines);
    return lines.join("\n");
  }

  /* ---- Excel ---- */
  const colOf = (ref) => { let n = 0; for (const ch of String(ref || "").replace(/[^A-Za-z]/g, "").toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
  async function sheetText(zip, room) {
    const book = await xmlOf(zip, "xl/workbook.xml");
    if (!book) throw new Error("no workbook");
    const rels = await xmlOf(zip, "xl/_rels/workbook.xml.rels");
    const target = Object.create(null);
    if (rels) for (const r of all(rels, "Relationship")) target[r.getAttribute("Id")] = String(r.getAttribute("Target") || "").replace(/^\/?(xl\/)?/, "xl/");
    const shared = [];
    const ss = await xmlOf(zip, "xl/sharedStrings.xml");
    if (ss) for (const si of kids(ss.documentElement, "si")) shared.push(all(si, "t").filter((x) => x.parentNode.localName !== "rPh").map((x) => x.textContent).join(""));
    const sheets = all(book, "sheet");
    let out = "", n = 0;
    for (const s of sheets) {
      const id = s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") || s.getAttribute("r:id");
      const doc = await xmlOf(zip, target[id] || "xl/worksheets/sheet" + (n + 1) + ".xml");
      n++;
      if (!doc) continue;
      const rows = [];
      for (const row of all(doc, "row")) {
        const cells = [];
        for (const c of kids(row, "c")) {
          const type = c.getAttribute("t"), v = kids(c, "v")[0];
          let val = v ? v.textContent : "";
          if (type === "s") val = shared[Number(val)] || "";
          else if (type === "inlineStr") val = all(c, "t").map((x) => x.textContent).join("");
          else if (type === "b") val = val === "1" ? "TRUE" : "FALSE";
          const at = c.getAttribute("r") ? colOf(c.getAttribute("r")) : cells.length;
          while (cells.length < at) cells.push("");
          cells[at] = String(val).replace(/[\t\r\n]+/g, " ");
        }
        while (cells.length && cells[cells.length - 1] === "") cells.pop();
        if (cells.length) rows.push(cells.join("\t"));
      }
      out += (sheets.length > 1 || s.getAttribute("name") ? "[Sheet: " + (s.getAttribute("name") || n) + "]\n" : "") + rows.join("\n") + "\n\n";
      if (out.length > room) break;
    }
    return { text: out, count: sheets.length };
  }

  /* ---- PowerPoint ---- */
  async function slidesText(zip) {
    const names = Object.keys(zip).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));
    let out = "";
    for (let i = 0; i < names.length; i++) {
      const doc = await xmlOf(zip, names[i]);
      if (!doc) continue;
      const lines = all(doc, "p").map((p) => all(p, "t").map((x) => x.textContent).join("")).filter((x) => x.trim());
      out += "[Slide " + (i + 1) + "]\n" + lines.join("\n") + "\n\n";
    }
    return { text: out, count: names.length };
  }

  /* ---- OpenDocument (.odt, .ods, .odp) ---- */
  async function openDocText(zip, ext) {
    const doc = await xmlOf(zip, "content.xml");
    if (!doc) throw new Error("no content");
    const text = (el) => { let s = ""; for (const n of el.childNodes) { if (n.nodeType === 3) s += n.nodeValue; else if (n.nodeType === 1) s += n.localName === "tab" ? "\t" : n.localName === "line-break" ? "\n" : n.localName === "s" ? " " : text(n); } return s; };
    if (ext === "ods") {
      let out = "", count = 0;
      for (const table of all(doc, "table")) {
        count++;
        out += "[Sheet: " + (table.getAttributeNS("urn:oasis:names:tc:opendocument:xmlns:table:1.0", "name") || count) + "]\n";
        for (const row of kids(table, "table-row")) { const cells = kids(row, "table-cell").map((c) => text(c).replace(/[\t\r\n]+/g, " ")); while (cells.length && !cells[cells.length - 1]) cells.pop(); if (cells.length) out += cells.join("\t") + "\n"; }
        out += "\n";
      }
      return { text: out, count };
    }
    const lines = Array.from(doc.getElementsByTagName("*")).filter((n) => (n.localName === "p" || n.localName === "h") && !["p", "h"].includes(n.parentNode.localName)).map(text);
    return { text: lines.join("\n"), count: ext === "odp" ? all(doc, "page").length : 0 };
  }

  /* ---- PDF ---- */
  let pdfLib = null;
  const here = (rel) => new URL(rel, (root.document && root.document.baseURI) || root.location.href).href;
  function pdfjs() {
    // where PDF.js is: beside this file in the app; the website says where (GNOT_PDFJS: the three places, or a function that finds them)
    const at = root.GNOT_PDFJS || { lib: here("vendor/pdfjs/pdf.min.mjs"), worker: here("vendor/pdfjs/pdf.worker.min.mjs"), cmaps: here("vendor/pdfjs/cmaps/") };
    pdfLib = pdfLib || Promise.resolve(typeof at === "function" ? at() : at)
      .then((a) => import(/* @vite-ignore */ a.lib).then((lib) => { lib.GlobalWorkerOptions.workerSrc = a.worker; return { lib, cmaps: a.cmaps }; }))
      .catch((e) => { pdfLib = null; throw e; });
    return pdfLib;
  }
  async function pdfText(bytes, room) {
    const { lib, cmaps } = await pdfjs();
    const task = lib.getDocument({ data: bytes, cMapUrl: cmaps, cMapPacked: true, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
    let doc;
    try { doc = await task.promise; }
    catch (e) { const err = new Error(e && e.name === "PasswordException" ? "locked" : "broken"); err.why = err.message; throw err; }
    try {
      let out = "", read = 0;
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        let text = "";
        for (const it of content.items) { if (typeof it.str !== "string") continue; text += it.str; if (it.hasEOL) text += "\n"; }
        page.cleanup();
        read = i;
        text = text.replace(/[ \t]+\n/g, "\n").trim();
        if (text) out += (doc.numPages > 1 ? "[Page " + i + "]\n" : "") + text + "\n\n";
        if (out.length > room) break;
      }
      return { text: out, count: doc.numPages, read };
    } finally { try { await task.destroy(); } catch (_) { /* it is gone either way */ } }
  }

  /* ---- plain text ---- */
  function plainText(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
    const head = bytes.subarray(0, 8192);
    let zeros = 0, odd = 0;
    for (const b of head) { if (b === 0) zeros++; else if (b < 9 || (b > 13 && b < 32 && b !== 27)) odd++; }
    if (zeros || odd > head.length / 20) return null;                      // not text
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch (_) { /* an older encoding */ }
    let high = 0, cyr = 0;
    for (const b of head) { if (b >= 0x80) { high++; if (b >= 0xc0) cyr++; } }
    return new TextDecoder(high > head.length / 5 && cyr > high * 0.8 ? "windows-1251" : "windows-1252").decode(bytes);
  }

  const words = (s) => (String(s).match(/\S+/g) || []).length;
  const lines = (s) => { const t = String(s).replace(/\s+$/, ""); return t ? t.split("\n").length : 0; };

  /**
   * What the file says. room: how many signs of text this question still has room for.
   * -> { ok: true, kind: "text" | "pdf" | "word" | "sheet" | "slides", text, count, cut }   count: pages, words, sheets, slides or lines
   * -> { ok: false, why }                                                                    why: one of the sentences above
   */
  async function read(file, { room = 200000 } = {}) {
    const name = String((file && file.name) || ""), ext = extOf(name), type = String((file && file.type) || "");
    const no = (k) => ({ ok: false, why: WHY[k] || WHY.broken });
    if (PICTURE.test(name) || (/^image\//.test(type) && ext !== "svg")) return no("picture");
    if (MEDIA.test(name) || /^(audio|video)\//.test(type)) return no("media");
    if (OLD.test(name)) return no("old");
    if (NO_TEXT.test(name)) return no("binary");
    if (!(file.size > 0)) return no("empty");
    if (file.size > MAX_BYTES) return no("big");
    if (!(room > 200)) return no("full");
    let bytes;
    try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (_) { return no("broken"); }
    const isPdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
    const isZip = bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);
    let kind = "text", text = "", count = 0, cut = false, read = 0;
    try {
      if (isPdf || ext === "pdf") {
        const r = await pdfText(bytes, room);
        kind = "pdf"; text = r.text; count = r.count; read = r.read;
        if (!text.trim()) return no("scan");
        if (r.read < r.count) cut = true;
      } else if (isZip) {
        const zip = zipOf(bytes);
        if (zip["word/document.xml"]) { kind = "word"; text = await wordText(zip); count = words(text); }
        else if (zip["xl/workbook.xml"]) { kind = "sheet"; const r = await sheetText(zip, room); text = r.text; count = r.count; }
        else if (Object.keys(zip).some((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))) { kind = "slides"; const r = await slidesText(zip); text = r.text; count = r.count; }
        else if (zip["content.xml"] && /^od[tsp]$/.test(ext)) { const r = await openDocText(zip, ext); kind = ext === "ods" ? "sheet" : ext === "odp" ? "slides" : "word"; text = r.text; count = kind === "word" ? words(text) : r.count; }
        else return no("binary");
      } else {
        const s = plainText(bytes);
        if (s == null) return no("binary");
        text = s; count = lines(s);
      }
    } catch (e) { return no(e && e.why ? e.why : "broken"); }
    text = text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").replace(/\n{4,}/g, "\n\n\n").trim();
    if (!text) return no("empty");
    if (text.length > room) { text = text.slice(0, room); cut = true; }
    return { ok: true, kind, text, count, cut, read };
  }

  /** The question as the model is told it: the words, then each file's text between two lines that name it. */
  function withFiles(words_, files) {
    const list = (files || []).filter((f) => f && typeof f.text === "string" && f.text);
    if (!list.length) return String(words_ || "");
    return [String(words_ || "").trim(), ...list.map((f) => "[Attached file: " + f.name + (f.cut ? " (only its beginning: the file is longer than fits here)" : "") + "]\n" + f.text + "\n[End of " + f.name + "]")].filter(Boolean).join("\n\n");
  }

  root.FileText = { read, withFiles, WHY, MAX_BYTES, zipOf, plainText };
})(typeof window !== "undefined" ? window : globalThis);
