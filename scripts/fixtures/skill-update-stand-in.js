/**
 * skill-update-stand-in.js — what the Gonka Host Skill's program is given in place of the network, while
 * scripts/check-skill-update.js tries its update. Loaded ahead of the program (`node -r <this file> program/gnot.js …`).
 *
 * Nothing leaves the computer. Every address the program asks is written down (asked.log), and only two kinds get an
 * answer, both from the folder named in GNOT_STAND_IN:
 *   - GNOT's published list (manifest.json)             → <folder>/manifest.json
 *   - a file of the published copy of the Skill         → <folder>/copy/<path>
 * GNOT_STAND_IN_WRONG=<path>  that file comes changed (not what was published)
 * GNOT_STAND_IN_CUT=<path>    that file's download fails
 * Everything else fails, the way it does with no connection.
 */
const fs = require("fs");
const path = require("path");

const dir = process.env.GNOT_STAND_IN;
if (!dir) throw new Error("skill-update-stand-in: GNOT_STAND_IN is not set");
const LIST = "https://raw.githubusercontent.com/gonkanetworkonboardinghub/gonka-host-setup/main/manifest.json";
const COPY = /^https:\/\/raw\.githubusercontent\.com\/gonkanetworkonboardinghub\/gonka-network-onboarding-tool\/[0-9a-f]{40}\/(.+)$/;
const answer = (status, body) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => JSON.parse(body.toString("utf8")), text: async () => body.toString("utf8"),
  arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
});

globalThis.fetch = async (asked) => {
  const url = String(asked && asked.url ? asked.url : asked);
  fs.appendFileSync(path.join(dir, "asked.log"), url + "\n");
  if (url === LIST) return answer(200, fs.readFileSync(path.join(dir, "manifest.json")));
  const m = COPY.exec(url);
  if (m) {
    const rel = decodeURIComponent(m[1]);
    if (process.env.GNOT_STAND_IN_CUT === rel) return answer(503, Buffer.from("cut"));
    const file = path.join(dir, "copy", ...rel.split("/"));
    if (rel.includes("..") || !fs.existsSync(file)) return answer(404, Buffer.from("not here"));
    const body = fs.readFileSync(file);
    return answer(200, process.env.GNOT_STAND_IN_WRONG === rel ? Buffer.concat([body, Buffer.from("\nnot what was published\n")]) : body);
  }
  throw new TypeError("fetch failed (this check has no network)");
};
