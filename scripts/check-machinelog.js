/**
 * check-machinelog.js — "that minute on its server" (src/services/machinelog.js), against made-up server answers.
 *
 *   node scripts/check-machinelog.js
 *
 * A host acts on what this says about a machine, so each finding is pinned down:
 *   - the commands only read, name only plain machine ids, and never open the settings file;
 *   - a reboot, a container restart, a GPU error, a kill for lack of memory, a stopped container: each found when
 *     it is in the window (or shortly before), and not otherwise;
 *   - a machine that runs on another server is said to be elsewhere;
 *   - a quiet server is called quiet, and a server that could not be read is not;
 *   - nothing that looks like a secret reaches the screen.
 *
 * No server, no network.
 */
const L = require("../src/services/machinelog");

let passed = 0, failed = 0;
const check = (name, ok, got) => { if (ok) passed++; else { failed++; console.log("FAILED: " + name + (got !== undefined ? "   got: " + JSON.stringify(got) : "")); } };

const AT = "2026-12-02T14:05:00Z", T = Math.floor(new Date(AT).getTime() / 1000);
const isoAt = (sec) => new Date(sec * 1000).toISOString();
const local = (sec) => new Date(sec * 1000).toISOString().slice(0, 19).replace("T", " ");

/* ---- the commands ---- */
const cmd = L.script({ at: AT, machines: ["node-07", "bad id;rm -rf /", "$(reboot)", "node.12"] });
check("a machine's name with anything but plain characters never reaches the server's command line", !/rm -rf|reboot/.test(cmd) && /node-07/.test(cmd) && /node\[\.\]12/.test(cmd));
check("the window is the minutes around the proving", cmd.includes(`--since ${isoAt(T - L.BEFORE).replace(".000Z", "Z")} --until ${isoAt(T + L.AFTER).replace(".000Z", "Z")}`) && cmd.includes(`--since @${T - L.BEFORE} --until @${T + L.AFTER}`));
check("it only reads: nothing is restarted, stopped, removed, written or changed", !/\b(restart|stop|start|rm|kill|up -d|down|exec|chmod|chown|mv|cp|tee|sudo|apt|systemctl)\b/.test(cmd.replace(/grep -iE '[^']*'/g, "")) && !/>\s*[^&\s/]/.test(cmd.replace(/2>\/dev\/null|>\/dev\/null 2>&1|2>&1/g, "")));
check("the settings file is never opened", !/config\.env/.test(cmd));
check("from the API's log, only lines that name the machines asked about", /docker logs [^|]* api 2>&1 \| grep -E 'node-07\|node\[\.\]12'/.test(cmd));
check("with no machine named, the API's log is not read at all", !/ api 2>&1/.test(L.script({ at: AT, machines: [] })));
check("no time: nothing to run", (() => { try { L.script({ at: "nonsense" }); return false; } catch (e) { return /No time/.test(e.message); } })());

/* ---- made-up answers ---- */
const answer = (o = {}) => [
  "##GNOT now", String(o.now === undefined ? Math.floor(Date.now() / 1000) : o.now),
  "##GNOT boot", o.boot === undefined ? local(T - 40 * 86400) : o.boot, "+0000",
  "##GNOT containers", ...(o.containers || [
    `/node|ghcr.io/x/inferenced:1|running|${isoAt(T - 9 * 86400)}|0001-01-01T00:00:00Z|0|false|${isoAt(T - 9 * 86400)}`,
    `/api|ghcr.io/x/api:1|running|${isoAt(T - 9 * 86400)}|0001-01-01T00:00:00Z|0|false|${isoAt(T - 9 * 86400)}`,
    `/join-mlnode-308-1|ghcr.io/x/mlnode:3|running|${isoAt(T - 9 * 86400)}|0001-01-01T00:00:00Z|0|false|${isoAt(T - 9 * 86400)}`,
    `/watchtower|x/watchtower|running|${isoAt(T - 60)}|0001-01-01T00:00:00Z|0|false|${isoAt(T - 60)}`]),
  "##GNOT kernel", ...(o.kernel || []),
  "##GNOT kernel-near", ...(o.near || []),
  "##GNOT journal", o.journal || "yes",
  "##GNOT nodes", JSON.stringify(o.nodes || [{ node: { id: "node-07", host: "inference" }, state: { current_status: "INFERENCE" } }, { node: { id: "node-12", host: "10.0.0.12" }, state: { current_status: "FAILED" } }]),
  "##GNOT ml join-mlnode-308-1", ...(o.ml || []),
  "##GNOT mlcount join-mlnode-308-1", String(o.mlcount === undefined ? 420 : o.mlcount),
  "##GNOT api", ...(o.api || []),
  "##GNOT end"].join("\n");
const look = (o, machines = ["node-07"]) => L.read(answer(o), { at: AT, machines });
const kinds = (r) => r.findings.map((f) => f.kind);

const calm = look();
check("a server with nothing in the window is called quiet, and nothing is made up", calm.reached && calm.quiet && kinds(calm).length === 0, kinds(calm));
check("a container that is not Gonka's is left out, even one that started in the window", !calm.containers.some((c) => c.name === "watchtower") && calm.containers.length === 3);
check("the server's clock is compared with this computer's", Math.abs(calm.clock) <= 2 && look({ now: Math.floor(Date.now() / 1000) + 600 }).clock >= 598);

const reboot = look({ boot: local(T - 12 * 60), containers: [`/join-mlnode-308-1|x|running|${isoAt(T - 11 * 60)}|0001-01-01T00:00:00Z|0|false|${isoAt(T - 9 * 86400)}`] });
check("the server started 12 minutes before: said once, as the server, not once more for each container that started with it", kinds(reboot).join() === "rebooted" && reboot.findings[0].when === T - 12 * 60 && reboot.findings[0].before === true && reboot.findings[0].level === 2, reboot.findings);
check("a server that started after the window is said as that", kinds(look({ boot: local(T + 3600) })).join() === "rebooted-after");
check("a server that has run for weeks is not mentioned", !kinds(look({ boot: local(T - 3 * 86400) })).includes("rebooted"));
check("the server's time zone is taken into account", kinds(look({ boot: local(T - 12 * 60 + 2 * 3600) })).join() === "rebooted-after" && L.read(answer({ boot: local(T - 12 * 60 + 2 * 3600) }).replace("+0000", "+0200"), { at: AT, machines: [] }).findings[0].kind === "rebooted");

const restarted = look({ containers: [`/join-mlnode-308-1|x|running|${isoAt(T - 4 * 60)}|0001-01-01T00:00:00Z|2|false|${isoAt(T - 9 * 86400)}`, `/api|x|running|${isoAt(T - 9 * 86400)}|0001-01-01T00:00:00Z|0|false|${isoAt(T - 9 * 86400)}`] });
check("the ML node's container started 4 minutes before the proving: found, with the time", kinds(restarted).join() === "restarted" && restarted.findings[0].who === "join-mlnode-308-1" && restarted.findings[0].when === T - 4 * 60 && restarted.findings[0].before, restarted.findings);
check("…and one that started during the window, after the proving began, is found too", look({ containers: [`/api|x|running|${isoAt(T + 120)}|0001-01-01T00:00:00Z|0|false|${isoAt(T - 9 * 86400)}`] }).findings[0].before === false);
const later = look({ containers: [`/join-mlnode-308-1|x|running|${isoAt(T + 7200)}|0001-01-01T00:00:00Z|0|false|${isoAt(T + 7200)}`], mlcount: 0 });
check("a container made anew since then: said, and that its earlier log is gone", kinds(later).includes("restarted-after") && later.findings.find((f) => f.kind === "restarted-after").gone === true && kinds(later).includes("log-gone"), later.findings);
check("a container that started an hour before is not blamed", !kinds(look({ containers: [`/join-mlnode-308-1|x|running|${isoAt(T - 3600)}|0001-01-01T00:00:00Z|0|false|${isoAt(T - 9 * 86400)}`] })).includes("restarted"));
check("a container that is not running is said", look({ containers: [`/join-mlnode-308-1|x|exited|${isoAt(T - 9 * 86400)}|${isoAt(T + 30)}|0|false|${isoAt(T - 9 * 86400)}`] }).findings[0].kind === "stopped");
check("a container stopped for lack of memory is said first", look({ containers: [`/join-mlnode-308-1|x|running|${isoAt(T - 2 * 60)}|${isoAt(T - 3 * 60)}|1|true|${isoAt(T - 9 * 86400)}`] }).findings[0].kind === "container-oom");
check("a container that keeps restarting is worth a look", kinds(look({ containers: [`/join-mlnode-308-1|x|running|${isoAt(T - 5 * 3600)}|0001-01-01T00:00:00Z|7|false|${isoAt(T - 9 * 86400)}`] })).join() === "restarts-often");

const k = (sec, text) => `${isoAt(sec).replace(".000Z", "+0000")} gpu-host kernel: ${text}`;
const gpu = look({ kernel: [k(T + 20, "NVRM: Xid (PCI:0000:3b:00): 79, pid=1234, GPU has fallen off the bus.")] });
check("a GPU error in the window: found, with its line and time", gpu.findings[0].kind === "gpu-error" && gpu.findings[0].level === 2 && gpu.findings[0].when === T + 20 && /Xid/.test(gpu.findings[0].lines[0]), gpu.findings);
const mem = look({ kernel: [k(T - 60, "Out of memory: Killed process 4242 (python3) total-vm:9000kB")] });
check("a process stopped for lack of memory in the window: found", mem.findings[0].kind === "memory" && mem.findings[0].n === 1);
const early = look({ near: [k(T - 30 * 60, "NVRM: Xid (PCI:0000:3b:00): 31, pid=9")] });
check("the same shortly before the window is worth a look, and marked as earlier", early.findings[0].kind === "gpu-error" && early.findings[0].level === 1 && early.findings[0].earlier === true && !early.quiet);
check("a disk error is found", look({ kernel: [k(T, "blk_update_request: I/O error, dev nvme0n1, sector 1")] }).findings[0].kind === "disk");

const ml = look({ ml: ["2026-12-02 14:05:31 ERROR poc: CUDA out of memory. Tried to allocate 2.00 GiB", "2026-12-02 14:05:40 ERROR generation timed out"] });
check("the ML node's own lines that name trouble are shown, as worth a look", ml.findings[0].kind === "ml-trouble" && ml.findings[0].n === 2 && ml.findings[0].who === "join-mlnode-308-1" && !ml.quiet);
check("no line at all from that window, with the container older than it: said as an empty log", kinds(look({ mlcount: 0 })).join() === "log-empty" && look({ mlcount: 0 }).quiet);

const two = look({}, ["node-07", "node-12", "node-99"]);
check("where each machine runs: on this server, on another one, or not known to the node", JSON.stringify(two.machines.map((m) => [m.id, m.here, m.host])) === JSON.stringify([["node-07", true, "inference"], ["node-12", false, "10.0.0.12"], ["node-99", null, ""]]), two.machines);
check("a machine on another server is said to be elsewhere, with its address", two.findings.some((f) => f.kind === "elsewhere" && f.machines[0].id === "node-12" && f.machines[0].host === "10.0.0.12") && two.quiet);

const said = look({ api: ['time=2026-12-02T14:05:10Z level=ERROR msg="poc start failed" node_id=node-07 err="connection refused" password=hunter2 key=' + "A1b2".repeat(16)] });
check("what the node itself wrote about that machine in the window is shown", said.findings[0].kind === "node-said" && /connection refused/.test(said.findings[0].lines[0]));
check("…with anything that looks like a secret masked", !/hunter2/.test(JSON.stringify(said)) && !said.findings[0].lines[0].includes("A1b2A1b2"));
check("recovery words in a log line never reach the screen", !/abandon/.test(L.mask("mnemonic words abandon ability able about above absent absorb abstract absurd abuse access accident end")) );
check("an ordinary sentence is left as it is", L.mask("the node did not answer and the request was not sent again after that time") === "the node did not answer and the request was not sent again after that time");

const none = L.read("bash: docker: command not found\n", { at: AT, machines: ["node-07"] });
check("a server that could not be read is not called quiet", none.reached === false && none.quiet === false);
const noDocker = L.read(answer({ containers: [" "] }).replace("##GNOT ml join-mlnode-308-1\n##GNOT mlcount join-mlnode-308-1\n420\n", ""), { at: AT, machines: [] });
check("a login that cannot read Docker is said", kinds(noDocker).includes("no-docker"), kinds(noDocker));
check("whether the kernel's messages could be read is kept", look({ journal: "no" }).journal === false && calm.journal === true);

(async () => {
  let ran = "";
  const r = await L.look({ exec: async (c) => { ran = c; return { stdout: answer({ kernel: [k(T, "NVRM: Xid 79")] }), stderr: "" }; } }, { at: AT, machines: ["node-07"] });
  check("over a connection: the commands are run once and what came back is read", ran === L.script({ at: AT, machines: ["node-07"] }) && r.findings[0].kind === "gpu-error");
  console.log(`check-machinelog: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
