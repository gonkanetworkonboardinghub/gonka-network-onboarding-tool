/**
 * checkup-snapshot.js — every host's Checkup, written to a file.
 *
 *   node scripts/checkup-snapshot.js <store.json> <out.json>
 *
 * The working out is in src/services/checkup-build.js (the app and the folder's program use the same);
 * this writes the result to <out.json> and keeps what the chain said about finished epochs in <store.json>.
 * It only reads public data.
 */
const fs = require("fs");
const path = require("path");
const { build } = require("../src/services/checkup-build");

const [storePath, outPath] = process.argv.slice(2);
if (!outPath) { console.error("Usage: node scripts/checkup-snapshot.js <store.json> <out.json>"); process.exit(1); }

build({ storePath }).then(({ out, line }) => {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out) + "\n");
  console.log(line);
}).catch((e) => { console.error("FAILED: " + e.message); process.exit(1); });
