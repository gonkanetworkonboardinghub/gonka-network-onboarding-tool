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
 * yes (renderer/use.js). Nothing here runs commands.
 *
 * at(folder) gives the tools for that one folder. Which folders may be used at
 * all is kept by src/services/use.js: only folders the person chose through
 * the system's own folder window.
 */
const fs = require("fs");
const path = require("path");

const MAX_READ = 200 * 1024;        // a file bigger than this is cut short, and says so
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
      description: "Read a text file from the working folder.",
      parameters: {
        type: "object",
        properties: { file: { type: "string", description: "Path of the file, relative to the working folder." } },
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
  }
];

/** Does this tool change anything on disk? Those need a yes first. */
const NEEDS_PERMISSION = new Set(["write_file"]);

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
      throw new Error(kind === "picture" ? "That is a picture, and the models on Gonka read text only."
        : kind === "pdf" ? "That is a PDF, and this app can't read PDFs yet."
        : `That is a ${kind} file, and this app can only read text.`);
    }
    if (fs.readFileSync(abs).includes(0)) throw new Error("That file isn't text, so there is nothing to read out of it.");
    if (st.size > MAX_READ) {
      return { file: shortPath(abs), size: st.size, truncated: true, text: fs.readFileSync(abs, "utf8").slice(0, MAX_READ) };
    }
    return { file: shortPath(abs), size: st.size, text: fs.readFileSync(abs, "utf8") };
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
        case "read_file": return readFile(args);
        case "write_file": return writeFile(args);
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
    if (name === "read_file") return { file: String(args.file || "") };
    if (name === "list_files") return { folder: String(args.folder || ".") };
    return {};
  }

  return { root, run, describe, resolveInside };
}

module.exports = { at, TOOLS, NEEDS_PERMISSION, MAX_WRITE };
