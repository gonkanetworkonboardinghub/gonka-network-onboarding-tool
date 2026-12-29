/**
 * workspace.js — the tools the model is allowed to use on this computer, in Use Gonka.
 *
 * Everything here is bound to one folder the person picked. A path that would
 * land outside it is refused, every time, however it is written: "..", an
 * absolute path, a drive letter, or a symbolic link pointing away. The folder
 * IS the permission — nothing outside it can be read or written, and the model
 * never sees a path it wasn't given.
 *
 * Reading and listing happen straight away. Writing does not: the screen shows
 * what would be written and only calls run() for a write after the person says
 * yes (renderer/use.js). A change to a piece of a file is a write like any other:
 * describe() says what the file would be, and that is what is shown and, after a
 * yes, written. Nothing here runs commands.
 *
 * Deleting is one file at a time, never a folder, and never for good: remove()
 * hands the file to the computer's own bin (the app passes that step in), and
 * run() refuses a delete, so there is no other way to it.
 *
 * at(folder) gives the tools for that one folder. Which folders may be used at
 * all is kept by src/services/use.js: only folders the person chose through
 * the system's own folder window.
 */
const fs = require("fs");
const path = require("path");
const { unspill } = require("./toolargs");

const MAX_READ = 200 * 1024;        // a file bigger than this is cut short, and says so
const READ_CHARS = 40000;           // how much of a file the model is handed in one go; a longer file is read in parts
const MAX_WRITE = 2 * 1024 * 1024;  // a single write
const MAX_LIST = 400;               // entries per listing

/* What can be read at all. The models on Gonka read and write text; they cannot
   look at a picture, and nothing here decodes PDFs or Office files, so those
   are refused by name rather than handed over as broken text. */
const KIND_BY_EXT = {
  ".png": "picture", ".jpg": "picture", ".jpeg": "picture", ".gif": "picture", ".webp": "picture",
  ".bmp": "picture", ".svg": "text", ".pdf": "pdf", ".doc": "document", ".docx": "document",
  ".xls": "spreadsheet", ".xlsx": "spreadsheet", ".ppt": "slides", ".pptx": "slides",
  ".zip": "archive", ".exe": "program", ".mp3": "sound", ".mp4": "video", ".mov": "video"
};

const TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List the files and folders inside the working folder, or inside one of its subfolders.",
      parameters: {
        type: "object",
        properties: { folder: { type: "string", description: "Subfolder to list, relative to the working folder. Defaults to the working folder itself." } }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a text file from the working folder. A long file comes in parts: the answer says when there is more, and from which line to read on.",
      parameters: {
        type: "object",
        properties: {
          file: { type: "string", description: "Path of the file, relative to the working folder." },
          from: { type: "number", description: "The line to start reading at. Leave it out to read from the top." }
        },
        required: ["file"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or replace a text file in the working folder, or add to the end of one. The person is asked before this happens. A long file is written in parts: the first part with append false, each later part with append true.",
      // the name and "append" come before the text, so that the file is known while its text is still arriving
      parameters: {
        type: "object",
        properties: {
          file: { type: "string", description: "Path of the file to write, relative to the working folder." },
          append: { type: "boolean", description: "False, the usual case: text is the whole file and replaces what was there. True: text is added to the end of the file. Use true to write a long file in several parts." },
          text: { type: "string", description: "The text to write." }
        },
        required: ["file", "append", "text"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "change_file",
      description: "Change a piece of a text file in the working folder, without writing the file again. Everything else in the file stays as it is. The person is asked before this happens. For several changes, call it once for each.",
      parameters: {
        type: "object",
        properties: {
          file: { type: "string", description: "Path of the file, relative to the working folder." },
          find: { type: "string", description: "The piece to replace, copied exactly as it stands in the file now: a few whole lines, enough of them to stand only once in the file." },
          replace: { type: "string", description: "What goes in its place. Empty to take the piece out." }
        },
        required: ["file", "find", "replace"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "delete_file",
      description: "Delete one file from the working folder. It is moved to the computer's bin (Recycle Bin or Trash), so the person can get it back. The person is asked before this happens, unless they chose not to be asked. One file per call; a folder cannot be deleted.",
      parameters: {
        type: "object",
        properties: { file: { type: "string", description: "Path of the file to delete, relative to the working folder." } },
        required: ["file"]
      }
    }
  }
];

/** Does this tool change anything on disk? Those need a yes first. */
const NEEDS_PERMISSION = new Set(["write_file", "change_file", "delete_file"]);

/* ---------- changing a piece of a file ----------
 * Puts `replace` where `find` stands in `whole`. The piece must mean exactly one place in the file.
 * It is looked for as it was written; then line by line, without regard to spaces at the ends of the lines; then
 * without regard to how far the lines are moved in (the new lines are then moved in by as much as the old ones were).
 * -> { text, line, how: "exact" | "ends" | "indent" }  or  { error: "empty" | "many" | "none", count, near: { line, text } }
 */
function changeText(whole, find, replace) {
  const W = String(whole == null ? "" : whole), F = String(find == null ? "" : find);
  let R = String(replace == null ? "" : replace);
  if (!F.trim()) return { error: "empty" };
  // a model that escapes line breaks twice sends them written out: a piece with no line break in it and several "\n"
  const spilled = (s) => !s.includes("\n") && (s.match(/\\n/g) || []).length >= 2;
  if (!/\\n/.test(F) && spilled(R)) R = unspill(R);
  const tries = [[F, R]];
  if (spilled(F)) tries.push([unspill(F), unspill(R)]);
  for (const [f, r0] of tries) {
    const at = W.indexOf(f);
    if (at < 0) continue;
    if (W.indexOf(f, at + 1) >= 0) return { error: "many", count: Math.max(2, W.split(f).length - 1) };
    let r = r0, from = at, to = at + f.length;
    // a piece that takes its line break along leaves one behind; whole lines that are taken out leave no empty line
    if (r && /\n$/.test(f) && !/\n$/.test(r)) r += "\n";
    if (r && /^\n/.test(f) && !/^\n/.test(r)) r = "\n" + r;
    if (!r && (from === 0 || W[from - 1] === "\n") && !/\n$/.test(f)) { if (W[to] === "\n") to++; else if (W.startsWith("\r\n", to)) to += 2; else if (to === W.length && from > 0) from--; }
    return { text: W.slice(0, from) + r + W.slice(to), line: W.slice(0, at + (/^\n/.test(f) ? 1 : 0)).split("\n").length, how: "exact" };
  }
  const eol = W.includes("\r\n") ? "\r\n" : "\n", wl = W.split(/\r?\n/);
  const strip = (s) => { const a = String(s).replace(/\r/g, "").split("\n"); while (a.length && !a[0].trim()) a.shift(); while (a.length && !a[a.length - 1].trim()) a.pop(); return a; };
  const moved = (s) => /^[ \t]*/.exec(s)[0];
  for (const [how, norm] of [["ends", (s) => s.replace(/\s+$/, "")], ["indent", (s) => s.trim()]]) {
    for (const [f, r] of tries) {
      const fl = strip(f), n = fl.length;
      if (!n) continue;
      const want = fl.map(norm), hits = [];
      for (let i = 0; i + n <= wl.length; i++) { let k = 0; while (k < n && norm(wl[i + k]) === want[k]) k++; if (k === n) hits.push(i); }
      if (!hits.length) continue;
      if (hits.length > 1) return { error: "many", count: hits.length };
      const i = hits[0];
      let rl = strip(r);
      if (how === "indent") {
        const have = moved(wl[i]), had = moved(fl[0]);
        if (have !== had && have.endsWith(had)) { const add = have.slice(0, have.length - had.length); rl = rl.map((x) => (x.trim() ? add + x : x)); }
        else if (have !== had && had.endsWith(have)) { const drop = had.slice(0, had.length - have.length); rl = rl.map((x) => (x.startsWith(drop) ? x.slice(drop.length) : x)); }
      }
      return { text: [...wl.slice(0, i), ...rl, ...wl.slice(i + n)].join(eol), line: i + 1, how };
    }
  }
  // not there: where its first line is, and what the file reads there, helps the model to send it right
  const fl = strip(tries[tries.length - 1][0]), key = (fl[0] || "").trim();
  let at = key ? wl.findIndex((l) => l.trim() === key) : -1;
  if (at < 0 && key.length >= 12) at = wl.findIndex((l) => l.includes(key));
  return { error: "none", near: at < 0 ? undefined : { line: at + 1, text: wl.slice(at, at + Math.min(14, Math.max(4, fl.length + 2))).map((l) => l.slice(0, 240)).join("\n") } };
}
/** What the model is told when a change could not be made. `see`: how it can look at the file as it stands. */
/**
 * The lines around a change, as the file reads now, for the model to see what its change made (a model that changes
 * a file without seeing the outcome does not notice a line it doubled). Found by comparing before and after.
 */
function readsNow(before, after) {
  const a = String(before).split("\n"), b = String(after).split("\n");
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const from = Math.max(0, p - 2), to = Math.max(from + 1, Math.min(b.length, b.length - s + 2));
  let lines = b.slice(from, to).map((l) => l.replace(/\r$/, "").slice(0, 200));
  if (lines.length > 30) lines = [...lines.slice(0, 15), "[... " + (lines.length - 30) + " more lines ...]", ...lines.slice(-15)];
  return { from_line: from + 1, to_line: to, text: lines.join("\n") };
}
const changeTold = (c, name, see) => (c.error === "empty" ? "Nothing to look for was given, so nothing was changed. \"find\" must hold the piece of " + name + " to replace, copied exactly from the file."
  : c.error === "many" ? "That piece stands " + c.count + " times in " + name + ", so it is not clear which place is meant. Nothing was changed. Send the change again with more of the file around the piece: a line or two before or after it, copied exactly."
    : c.near ? "That piece is not in " + name + " as you wrote it, so nothing was changed. Its first line is line " + c.near.line + " of the file, and the file reads there:\n" + c.near.text + "\nCopy the piece exactly from the file and send the change again."
      : "That piece is not in " + name + ", not even its first line, so nothing was changed. " + see + " Copy the piece exactly from the file and send the change again.");
/** The piece to look for and what goes in its place, under the names the tool asks for or the ones models are used to. */
const changeArgs = (a) => {
  const pick = (...keys) => { for (const k of keys) if (a && typeof a[k] === "string") return a[k]; return ""; };
  return { file: pick("file", "path", "name"), find: pick("find", "old", "old_text", "old_string", "old_str", "search"), replace: pick("replace", "new", "new_text", "new_string", "new_str", "with") };
};

/** System errors read like a stack trace; the person reads these. */
function plainError(e, args) {
  const what = (args && (args.file || args.folder)) || "that";
  if (e.code === "ENOENT") return new Error(`There is no "${what}" in this folder.`);
  if (e.code === "EISDIR") return new Error(`"${what}" is a folder, not a file.`);
  if (e.code === "ENOTDIR") return new Error(`"${what}" is a file, not a folder.`);
  if (e.code === "EACCES" || e.code === "EPERM") return new Error(`This computer won't let the app open "${what}".`);
  if (e.code === "EBUSY") return new Error(`"${what}" is open in another program.`);
  return e;
}

/** The tools, bound to one folder. Throws when the folder is gone. */
function at(folder) {
  const root = fs.realpathSync(String(folder || ""));
  if (!fs.statSync(root).isDirectory()) throw new Error("That isn't a folder.");

  /** The one rule: everything stays inside the chosen folder. */
  function resolveInside(p) {
    const joined = path.resolve(root, String(p || "."));
    // realpath what exists (so a symbolic link can't lead out), and check the
    // rest by name — the file being written may not exist yet.
    let check = joined;
    while (!fs.existsSync(check) && path.dirname(check) !== check) check = path.dirname(check);
    const real = fs.realpathSync(check) + joined.slice(check.length);
    const rel = path.relative(root, real);
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("That path is outside the folder you chose.");
    return real;
  }
  const shortPath = (abs) => path.relative(root, abs).split(path.sep).join("/") || ".";

  function listFiles({ folder: sub = "." } = {}) {
    const dir = resolveInside(sub);
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= MAX_LIST) { out.push({ note: "…more files not listed" }); break; }
      if (e.name === "node_modules" || e.name.startsWith(".git")) { out.push({ name: e.name, kind: "skipped" }); continue; }
      let size = null;
      try { size = e.isFile() ? fs.statSync(path.join(dir, e.name)).size : null; } catch (_) {}
      out.push({ name: e.name, kind: e.isDirectory() ? "folder" : "file", ...(size === null ? {} : { size }) });
    }
    return { folder: shortPath(dir), entries: out };
  }

  function readFile({ file } = {}) {
    if (!String(file || "").trim()) throw new Error("No file name was given. Say which file to read.");
    const abs = resolveInside(file);
    const st = fs.statSync(abs);
    if (!st.isFile()) throw new Error("That is a folder, not a file.");
    const kind = KIND_BY_EXT[path.extname(abs).toLowerCase()];
    if (kind && kind !== "text") {
      throw new Error(kind === "picture" ? "That is a picture, and the Gonka network takes text only for now."
        : kind === "pdf" ? "That is a PDF, and this app can't read PDFs yet."
        : `That is a ${kind} file, and this app can only read text.`);
    }
    if (fs.readFileSync(abs).includes(0)) throw new Error("That file isn't text, so there is nothing to read out of it.");
    if (st.size > MAX_READ) {
      return { file: shortPath(abs), size: st.size, truncated: true, text: fs.readFileSync(abs, "utf8").slice(0, MAX_READ) };
    }
    return { file: shortPath(abs), size: st.size, text: fs.readFileSync(abs, "utf8") };
  }

  /**
   * Reading for the model. What it is handed must be whole or say that it is not: a long file comes in parts of
   * whole lines, each with the line to read on from. (Handed a silently shortened file, a model takes it for the
   * whole file and "mends" it where it was cut.)
   */
  function readPart({ file, from } = {}) {
    const whole = readFile({ file });
    const lines = whole.text.split("\n"), total = lines.length;
    const start = Math.min(Math.max(1, Math.floor(Number(from)) || 1), total);
    let end = start - 1, size = 0;
    while (end < total && (end === start - 1 || size + lines[end].length + 1 <= READ_CHARS)) { size += lines[end].length + 1; end++; }
    const out = { file: whole.file, size: whole.size, lines: total, text: lines.slice(start - 1, end).join("\n") };
    if (start > 1 || end < total) { out.from = start; out.to = end; }
    if (out.text.length > READ_CHARS * 1.5) { out.text = out.text.slice(0, READ_CHARS); out.more = true; out.note = "Line " + start + " of this file is very long and is cut off here. The rest of that line is not shown."; }
    else if (end < total) { out.more = true; out.note = "These are lines " + start + " to " + end + " of " + total + ". The file goes on: read the rest with read_file and \"from\": " + (end + 1) + "."; }
    else if (whole.truncated) { out.more = true; out.note = "This file is too long to read to its end here: what follows line " + end + " cannot be read."; }
    else if (start > 1) out.note = "These are lines " + start + " to " + end + ", the end of the file.";
    return out;
  }

  // The file's text arrives as "content" (toolargs.js gives it that name); "text" is what the tool calls it.
  const textOf = (args) => String(args.content != null ? args.content : args.text != null ? args.text : "");
  function writeFile(args = {}) {
    const { file, append } = args;
    // Without a name the path resolves to the folder itself, and the error that
    // came back ("that is a folder, not a file") told nobody anything.
    if (!String(file || "").trim()) throw new Error("No file name was given. Say which file to write, such as notes.md.");
    const abs = resolveInside(file);
    const text = textOf(args);
    if (Buffer.byteLength(text, "utf8") > MAX_WRITE) throw new Error("That file is too big to write in one go.");
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const existed = fs.existsSync(abs);
    // Adding to the end is what makes a long file possible at all: the whole of
    // it has to fit in one reply otherwise, and a long reply is the thing that
    // gets cut off or packed wrong.
    if (append && existed) {
      const before = fs.statSync(abs).size;
      fs.appendFileSync(abs, text, "utf8");
      return { file: shortPath(abs), bytes: fs.statSync(abs).size, added: Buffer.byteLength(text, "utf8"), appendedTo: before };
    }
    fs.writeFileSync(abs, text, "utf8");
    return { file: shortPath(abs), bytes: Buffer.byteLength(text, "utf8"), replaced: existed };
  }

  function run(name, args = {}) {
    try {
      switch (name) {
        case "list_files": return listFiles(args);
        case "read_file": return readPart(args);
        case "write_file": return writeFile(args);
        // a file is deleted only through remove(), which needs the system's bin: never from here
        case "delete_file": throw new Error("A file is deleted through the app's own step, into the computer's bin.");
        default: throw new Error("Unknown tool: " + name);
      }
    } catch (e) { throw plainError(e, args); }
  }

  /** What a call would do, for the person to approve: the whole text, so nothing is written unseen. */
  function describe(name, args = {}) {
    if (name === "write_file") {
      const text = textOf(args);
      let exists = false, before = "";
      try { const abs = resolveInside(args.file); exists = fs.existsSync(abs); if (exists && args.append) before = fs.readFileSync(abs, "utf8"); } catch (_) {}
      return {
        file: String(args.file || ""), bytes: Buffer.byteLength(text, "utf8"), replaces: exists && !args.append,
        appends: !!args.append && exists, content: text, whole: before + text
      };
    }
    if (name === "change_file") {
      try {
        const a = changeArgs(args);
        if (!a.file.trim()) throw new Error("No file name was given. Say which file to change.");
        const abs = resolveInside(a.file), st = fs.statSync(abs);
        if (!st.isFile()) throw new Error("That is a folder, not a file.");
        const kind = KIND_BY_EXT[path.extname(abs).toLowerCase()];
        if ((kind && kind !== "text") || fs.readFileSync(abs).includes(0)) throw new Error("That file isn't text, so no piece of it can be changed.");
        if (st.size > MAX_WRITE) throw new Error("That file is too big to change here.");
        const was = fs.readFileSync(abs, "utf8"), c = changeText(was, a.find, a.replace);
        if (c.error) return { file: shortPath(abs), error: changeTold(c, shortPath(abs), "Read the file with read_file to see it as it stands now.") };
        return { file: shortPath(abs), bytes: Buffer.byteLength(c.text, "utf8"), replaces: true, appends: false, whole: c.text, line: c.line, reads_now: readsNow(was, c.text) };
      } catch (e) { throw plainError(e, args); }
    }
    if (name === "delete_file") {
      try { const abs = deletable(args.file); return { file: shortPath(abs), bytes: fs.statSync(abs).size, deletes: true }; }
      catch (e) { throw plainError(e, args); }
    }
    if (name === "read_file") return { file: String(args.file || "") };
    if (name === "list_files") return { folder: String(args.folder || ".") };
    return {};
  }

  /**
   * Which file a delete means: one file inside the folder, named as it is. Never the folder itself, never a
   * subfolder, and never a link (taking a link away could mean the file it points to, somewhere else).
   */
  function deletable(file) {
    if (!String(file || "").trim()) throw new Error("No file name was given. Say which file to delete.");
    const abs = resolveInside(file);
    if (abs === root) throw new Error("That is the folder itself. Only a single file can be deleted here.");
    const named = path.resolve(root, String(file));
    const st = fs.lstatSync(fs.existsSync(named) ? named : abs);
    if (st.isSymbolicLink()) throw new Error("That is a link to something else, not a file. It is left as it is.");
    if (st.isDirectory()) throw new Error("That is a folder. Only a single file can be deleted here.");
    if (!st.isFile()) throw new Error("That is not a file, so it is left as it is.");
    return abs;
  }
  /**
   * Deleting. Nothing is deleted here for good: the file is handed to `trash`, which the app gives (the system's own
   * bin: Recycle Bin, Trash), so the person can get it back. Without a bin to hand it to, nothing happens.
   */
  async function remove(file, trash) {
    let abs;
    try { abs = deletable(file); } catch (e) { throw plainError(e, { file }); }
    if (typeof trash !== "function") throw new Error("This computer's bin could not be reached, so nothing was deleted.");
    const name = shortPath(abs);
    try { await trash(abs); } catch (_) { throw new Error(`This computer could not move "${name}" to its bin, so it was not deleted.`); }
    if (fs.existsSync(abs)) throw new Error(`This computer could not move "${name}" to its bin, so it was not deleted.`);
    return { file: name, deleted: true, note: "The file is in the computer's bin now (Recycle Bin or Trash). The person can get it back from there." };
  }

  /** The whole file, for showing it to the person. */
  const read = (file) => { try { return readFile({ file }); } catch (e) { throw plainError(e, { file }); } };

  return { root, run, describe, resolveInside, read, remove };
}

module.exports = { at, TOOLS, NEEDS_PERMISSION, MAX_WRITE, changeText };
