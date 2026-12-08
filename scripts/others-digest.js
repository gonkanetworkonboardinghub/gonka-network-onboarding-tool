/**
 * others-digest.js — count the software changes in a folder of machine records.
 *
 *   node scripts/others-digest.js <records folder> [out file]
 *
 * "What worked for others" (src/services/others.js) says what happened when hosts changed the ML node software on
 * their machines. That can only be counted by whoever wrote down what the machines reported at the time
 * (src/services/records.js). A copy of GNOT writes it down from the day it is first used; this counts the changes
 * in a fuller set of records, so a new copy has something to show on its first day.
 *
 * What it writes is counts only: for each change, the epoch, a mark that tells hosts apart (never an address), the
 * kind of machine, the two versions, how many machines, and their work before and after. Default out file:
 * src/services/others-seen.json, which the program carries.
 */
const fs = require("fs");
const path = require("path");

function digest(folder) {
  const K = require("../src/knowledge");
  const Records = require("../src/services/records");
  const Others = require("../src/services/others");
  const { kindOfHw } = require("../src/services/checkup-build");
  const records = Records.load(folder);
  const epochs = Object.keys(records).map(Number).sort((a, b) => a - b);
  if (epochs.length < 2) throw new Error("fewer than two epochs of records in " + folder);
  const soft = Others.softwareChanges(records, kindOfHw(K.get())).sort((a, b) => a.e - b.e || a.h.localeCompare(b.h) || a.g.localeCompare(b.g) || a.a.localeCompare(b.a) || a.b.localeCompare(b.b));
  return { about: "Software changes on machines, counted from records of what machines reported: scripts/others-digest.js. Counts only; h tells hosts apart and is not an address.",
    epochs: [epochs[0], epochs[epochs.length - 1]], soft };
}

module.exports = { digest };

if (require.main === module) {
  const folder = process.argv[2], out = process.argv[3] || path.join(__dirname, "..", "src", "services", "others-seen.json");
  if (!folder) { console.error("Usage: node scripts/others-digest.js <records folder> [out file]"); process.exit(1); }
  try {
    const d = digest(path.resolve(folder));
    fs.writeFileSync(out, JSON.stringify(d, null, 1) + "\n");
    const hosts = new Set(d.soft.map((x) => x.h)).size;
    console.log(`others: epochs ${d.epochs[0]} to ${d.epochs[1]}: ${d.soft.reduce((s, x) => s + x.n, 0)} machines changed software, at ${hosts} host${hosts === 1 ? "" : "s"}, in ${d.soft.length} rows → ${out}`);
  } catch (e) { console.error("FAILED: " + e.message); process.exit(1); }
}
