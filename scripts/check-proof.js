/**
 * check-proof.js — "this node is mine" (src/services/proof.js), against a real signed line and a stand-in chain.
 *
 *   node scripts/check-proof.js
 *
 * The first line checked was made by Gonka's own program (inferenced signature create) with a key made for
 * this test and thrown away; only what is public about it is here: the address, the public key, the sentence
 * and the signature. Checked:
 *   - that line is accepted for its node, by the node's own key;
 *   - a letter changed, another code, another node, another key: refused;
 *   - a line signed by a key the node gave its inference permissions to is accepted, and by a key that only
 *     holds some other permission, or one that ran out, is not;
 *   - whatever is pasted (the one line, the whole of what the program printed, something else) is read right;
 *   - what is kept for a proven node passes again later with no network, and not after a change by hand;
 *   - the keys are read from the chain's two pages, and nothing else is asked of it.
 *
 * A second real line is here too: the same sentence signed by another throwaway key that sat in a
 * password-protected keyring, the way a node's server keeps its key, with everything the program printed.
 * The other keys here are made in memory by this script and are gone when it ends. No real node, no network.
 */
const http = require("http");
const path = require("path");
const { secp256k1 } = require("@noble/curves/secp256k1");
const { sha256 } = require("@noble/hashes/sha256");
const proof = require(path.join(__dirname, "..", "src", "services", "proof.js"));

let failed = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (name, got, want = true) => {
  const ok = typeof want === "function" ? !!want(got) : same(got, want);
  console.log(`${ok ? "ok   " : "FAIL "} ${name}${ok ? "" : "  — got " + JSON.stringify(got) + (typeof want === "function" ? "" : ", wanted " + JSON.stringify(want))}`);
  if (!ok) failed++;
};
const fails = async (fn) => { try { await fn(); return ""; } catch (e) { return e.message; } };

// ── The real line ────────────────────────────────────────────────────────────────────────────────────────
const NODE = "gonka1334t6xjhkv7w5vse9pp3e4uw7amu6gefmrmw82";
const NODE_KEY = "A+LVG0Mc9YOp4IfqenOKnJlMVK9Y/OtG0wNviPSWNwKQ";
const CODE = "7F3K-29QD";
const SIGNATURE = "iFgQk/+NeRA/xcn0SzKOZaeqQFALDdUGaAXSaR/DEsAvmcoWBOyxCDVhmPBfVm3Ata39LR3D3j2jT0bCnYzmqA==";
const SENTENCE = "GNOT: I run the Gonka node gonka1334t6xjhkv7w5vse9pp3e4uw7amu6gefmrmw82. Code 7F3K-29QD. This line proves that and does nothing else.";

// The same sentence, signed by a key kept the way a node's server keeps its own (inferenced 0.2.5, --keyring-backend
// file, the password typed in): everything the program printed, both streams, as a person would paste it.
const SERVER = "gonka1vh8wsc5hzc3l9hsq238t7sf3zq6t6tqxrjwgq4";
const SERVER_KEY = "A1+vB95sc6e1ARnjEhXBU3ECusDp1HfNocbG3MQ7WQMU";
const SERVER_SIGNATURE = "/2KBIAK8msMZ6sKTlXzH701q0FeMri1jrc3wvgpDiUQlkD8ScnomE+4N/jCmo74Zwk7hrOhEkarQxCD/RZF9bQ==";
const SERVER_PRINTED = [
  "Address: gonka1vh8wsc5hzc3l9hsq238t7sf3zq6t6tqxrjwgq4",
  "2026/12/07 19:26:09 INFO Hash for signing hash=\"^\\xf6bPh\\x17\\x1e\\x97Y\\xb1\\x9dQ\\xbb\\x95\\x15\\a(\\xe8\\x10]=\\xcf\\xbe\\xc6N\\xc5o \\x0e\\x86\\xa6\"",
  "2026/12/07 19:26:09 INFO Generated signature type=0 signature=\"/2KBIAK8msMZ6sKTlXzH701q0FeMri1jrc3wvgpDiUQlkD8ScnomE+4N/jCmo74Zwk7hrOhEkarQxCD/RZF9bQ==\"",
  "Signature: /2KBIAK8msMZ6sKTlXzH701q0FeMri1jrc3wvgpDiUQlkD8ScnomE+4N/jCmo74Zwk7hrOhEkarQxCD/RZF9bQ==",
  ""
].join("\n");

// A key made here, signing the way the node's program does: the sentence's bytes, hashed once, 64 bytes out.
const makeKey = () => {
  const secret = secp256k1.utils.randomPrivateKey();
  const pub = Buffer.from(secp256k1.getPublicKey(secret, true));
  return { address: proof.addressOf(pub), key: pub.toString("base64"), sign: (text) => Buffer.from(secp256k1.sign(sha256(Buffer.from(text, "utf8")), secret).toCompactRawBytes()).toString("base64") };
};

(async () => {
  // ── the sentence and the code ──
  check("the sentence is the one that was signed", proof.sentence(NODE, CODE), SENTENCE);
  check("nothing in the sentence that a shell changes inside double quotes", /[$`!"\\]/.test(proof.sentence(NODE, CODE)), false);
  check("the command is Gonka's own program and the sentence in quotes", proof.command(NODE, CODE), `inferenced signature create "${SENTENCE}"`);
  const codes = Array.from({ length: 200 }, () => proof.newCode());
  check("a new code has the form XXXX-XXXX", codes.every((c) => proof.isCode(c)), true);
  check("no letter or digit in a code that reads as another (0 O 1 I L)", codes.some((c) => /[01OIL]/.test(c)), false);
  check("codes differ", new Set(codes).size > 190, true);
  check("a code in small letters is not a code", proof.isCode("7f3k-29qd"), false);
  check("an address is known", proof.isAddress(NODE), true);
  check("an address with one letter changed is not", proof.isAddress(NODE.replace("334t", "344t")), false);
  check("an address of another network is not", proof.isAddress("cosmos1334t6xjhkv7w5vse9pp3e4uw7amu6gefmrmw82"), false);
  check("no sentence for something that is not an address", await fails(() => proof.sentence("gonka1abc", CODE)), "not a Gonka address");
  check("no sentence for something that is not a code", await fails(() => proof.sentence(NODE, "$(rm)")), "not a code");
  check("the public key stands for the address", proof.addressOf(Buffer.from(NODE_KEY, "base64")), NODE);

  // ── the real line, by the node's own key ──
  const keys = { account: NODE_KEY, granted: [] };
  check("the real line is accepted", proof.check({ address: NODE, code: CODE, pasted: SIGNATURE, keys }), { ok: true, by: "account", signer: NODE, signature: SIGNATURE });
  check("another code: refused", proof.check({ address: NODE, code: "7F3K-29QE", pasted: SIGNATURE, keys }), { ok: false, why: "no-fit" });
  const flipped = SIGNATURE.slice(0, 10) + (SIGNATURE[10] === "A" ? "B" : "A") + SIGNATURE.slice(11);
  check("one letter of the signature changed: refused", proof.check({ address: NODE, code: CODE, pasted: flipped, keys }), { ok: false, why: "no-fit" });
  const stranger = makeKey();
  check("somebody else's key handed in as the node's: nothing to check against", proof.check({ address: NODE, code: CODE, pasted: SIGNATURE, keys: { account: stranger.key, granted: [] } }), { ok: false, why: "no-keys" });
  check("the same line for another node: refused", proof.check({ address: stranger.address, code: CODE, pasted: SIGNATURE, keys: { account: stranger.key, granted: [] } }), { ok: false, why: "no-fit" });
  check("a stranger signing the node's sentence: refused", proof.check({ address: NODE, code: CODE, pasted: stranger.sign(SENTENCE), keys }), { ok: false, why: "no-fit" });
  check("the chain gave no key: said so", proof.check({ address: NODE, code: CODE, pasted: SIGNATURE, keys: { account: null, granted: [] } }), { ok: false, why: "no-keys" });

  // ── what gets pasted ──
  const whole = [
    `2026-12-07T10:00:00Z INF Signature created signature=${SIGNATURE} address=${NODE}`,
    `Address: ${NODE}`,
    `Signature: ${SIGNATURE}`,
    "",
  ].join("\r\n");
  check("everything the program printed: the signature is found once", proof.signaturesIn(whole), [SIGNATURE]);
  check("everything the program printed is accepted", proof.check({ address: NODE, code: CODE, pasted: whole, keys }).ok, true);
  check("the line with spaces and a new line around it", proof.check({ address: NODE, code: CODE, pasted: `  \n${SIGNATURE}\n  `, keys }).ok, true);
  check("the sentence pasted back and no signature: nothing", proof.check({ address: NODE, code: CODE, pasted: SENTENCE, keys }), { ok: false, why: "nothing" });
  check("an address pasted: nothing", proof.check({ address: NODE, code: CODE, pasted: NODE, keys }), { ok: false, why: "nothing" });
  check("nothing pasted: nothing", proof.check({ address: NODE, code: CODE, pasted: "", keys }), { ok: false, why: "nothing" });
  check("88 letters that are no signature: refused", proof.check({ address: NODE, code: CODE, pasted: "A".repeat(86) + "==", keys }), { ok: false, why: "no-fit" });
  const twoLines = `${stranger.sign(SENTENCE)}\n${SIGNATURE}`;
  check("two lines pasted, the second one fits: accepted", proof.check({ address: NODE, code: CODE, pasted: twoLines, keys }).ok, true);

  // ── a key the node works with ──
  const server = makeKey(), spare = makeKey();
  const withServer = { account: NODE_KEY, granted: [{ address: server.address, key: server.key }, { address: spare.address, key: spare.key }] };
  const byServer = proof.check({ address: NODE, code: CODE, pasted: server.sign(SENTENCE), keys: withServer });
  check("signed by the server's key: accepted, and said which key", [byServer.ok, byServer.by, byServer.signer], [true, "server", server.address]);
  check("signed by the node's second server: accepted", proof.check({ address: NODE, code: CODE, pasted: spare.sign(SENTENCE), keys: withServer }).signer, spare.address);
  check("the node's own key still counts beside them", proof.check({ address: NODE, code: CODE, pasted: SIGNATURE, keys: withServer }).by, "account");
  check("a server key listed under another address: not counted", proof.check({ address: NODE, code: CODE, pasted: server.sign(SENTENCE), keys: { account: NODE_KEY, granted: [{ address: spare.address, key: server.key }] } }), { ok: false, why: "no-fit" });
  check("only a server key known (the account never sent anything): still accepted", proof.check({ address: NODE, code: CODE, pasted: server.sign(SENTENCE), keys: { account: null, granted: [{ address: server.address, key: server.key }] } }).ok, true);
  check("the server's line for another code: refused", proof.check({ address: NODE, code: "ABCD-EFGH", pasted: server.sign(SENTENCE), keys: withServer }), { ok: false, why: "no-fit" });

  // ── the real line of a server's key ──
  const realServer = { account: NODE_KEY, granted: [{ address: SERVER, key: SERVER_KEY }] };
  check("the server's real public key stands for its address", proof.addressOf(Buffer.from(SERVER_KEY, "base64")), SERVER);
  check("what the program printed for the server's key: one signature in it", proof.signaturesIn(SERVER_PRINTED), [SERVER_SIGNATURE]);
  check("the server's real line is accepted for the node it works for", proof.check({ address: NODE, code: CODE, pasted: SERVER_PRINTED, keys: realServer }), { ok: true, by: "server", signer: SERVER, signature: SERVER_SIGNATURE });
  check("…and not when that key is not one of the node's", proof.check({ address: NODE, code: CODE, pasted: SERVER_PRINTED, keys }), { ok: false, why: "no-fit" });
  check("…and what is kept for it stands, with and without the chain's keys", [proof.stands(proof.record(NODE, CODE, proof.check({ address: NODE, code: CODE, pasted: SERVER_PRINTED, keys: realServer }), realServer)), proof.stands(proof.record(NODE, CODE, proof.check({ address: NODE, code: CODE, pasted: SERVER_PRINTED, keys: realServer }), realServer), realServer)], [true, true]);

  // ── the two commands ──
  const cmds = proof.commands(NODE, CODE);
  check("on the node's server: Gonka's program in the node's own container, the keyring that asks for its password", cmds.server, `docker exec -it api inferenced signature create "${SENTENCE}" --keyring-backend file`);
  check("where the wallet is kept: the node's own key is named", cmds.wallet, `inferenced signature create "${SENTENCE}" --account-address ${NODE} --keyring-backend file`);
  check("no command carries a password, a passphrase or recovery words", Object.values(cmds).some((c) => /PASSWORD|passphrase|mnemonic|recover|\$|`/i.test(c)), false);

  // ── whose node ──
  const kept = proof.record(NODE, CODE, proof.check({ address: NODE, code: CODE, pasted: SIGNATURE, keys }), keys);
  check("its wallet is on this computer: yours, with nothing asked", proof.yours(NODE, { wallets: [NODE], nodes: [] }), "wallet");
  check("a line is kept for it and stands: yours", proof.yours(NODE, { wallets: [], nodes: [{ address: NODE, proof: kept }] }), "line");
  check("followed, and no line: not yours", proof.yours(NODE, { wallets: [], nodes: [{ address: NODE }] }), "");
  check("another wallet on this computer: not yours", proof.yours(NODE, { wallets: [SERVER], nodes: [] }), "");
  check("a line kept for another node: not yours", proof.yours(SERVER, { wallets: [], nodes: [{ address: SERVER, proof: kept }] }), "");
  check("a line changed by hand: not yours", proof.yours(NODE, { wallets: [], nodes: [{ address: NODE, proof: { ...kept, code: "ABCD-EFGH" } }] }), "");
  check("nothing known at all: not yours", [proof.yours(NODE), proof.yours("gonka1nope", { wallets: ["gonka1nope"] })], ["", ""]);

  // ── who counts as the node's server ──
  const grant = (grantee, msg, expiration) => ({ granter: NODE, grantee, authorization: { "@type": "/cosmos.authz.v1beta1.GenericAuthorization", msg }, expiration });
  const soon = new Date(Date.now() + 86400e3).toISOString(), past = new Date(Date.now() - 86400e3).toISOString();
  const bank = makeKey(), old = makeKey();
  const grants = [
    grant(server.address, "/inference.inference.MsgStartInference", soon),
    grant(server.address, "/inference.inference.MsgFinishInference", soon),
    grant(server.address, "/inference.bls.MsgSubmitDealerPart", soon),
    grant(spare.address, "/inference.inference.MsgValidation", null),
    grant(bank.address, "/cosmos.bank.v1beta1.MsgSend", soon),
    grant(old.address, "/inference.inference.MsgStartInference", past),
    grant(NODE, "/inference.inference.MsgStartInference", soon),
  ];
  check("the node's servers: the keys with an inference permission that still runs, each once", proof.granteesIn(grants, NODE), [server.address, spare.address]);
  check("no permissions: no servers", proof.granteesIn([], NODE), []);

  // ── what is kept ──
  const rec = proof.record(NODE, CODE, proof.check({ address: NODE, code: CODE, pasted: whole, keys }), keys);
  check("kept: the node, the code, the line, who signed", [rec.address, rec.code, rec.signature, rec.by, rec.signer, rec.key], [NODE, CODE, SIGNATURE, "account", NODE, NODE_KEY]);
  check("what is kept passes again with no network", proof.stands(rec), true);
  check("kept for a server's line passes too", proof.stands(proof.record(NODE, CODE, byServer, withServer)), true);
  check("nothing is kept for a line that was refused", proof.record(NODE, CODE, { ok: false, why: "no-fit" }, keys), null);
  check("the node changed by hand: no longer passes", proof.stands({ ...rec, address: stranger.address, signer: stranger.address }), false);
  check("the code changed by hand: no longer passes", proof.stands({ ...rec, code: "ABCD-EFGH" }), false);
  check("another key written in: no longer passes", proof.stands({ ...rec, key: stranger.key }), false);
  check("\"account\" written over a server's line: no longer passes", proof.stands({ ...proof.record(NODE, CODE, byServer, withServer), by: "account" }), false);
  check("something typed by hand: does not pass", proof.stands({ address: NODE, code: CODE, by: "account", signer: NODE }), false);
  const serverRec = proof.record(NODE, CODE, byServer, withServer);
  check("a server's line, with the chain's keys at hand and the key still the node's: passes", proof.stands(serverRec, withServer), true);
  check("a server's line after the node took the permissions from that key: no longer passes", proof.stands(serverRec, { account: NODE_KEY, granted: [{ address: spare.address, key: spare.key }] }), false);
  const madeUp = { address: NODE, code: CODE, signature: stranger.sign(SENTENCE), by: "server", signer: stranger.address, key: stranger.key, at: "2026-12-07T00:00:00.000Z" };
  check("a made-up key written in as \"the server's\": does not pass once the chain's keys are at hand", proof.stands(madeUp, withServer), false);
  check("the node's own line needs nothing from the chain to keep passing", proof.stands(rec, { account: null, granted: [] }), true);
  check("nothing: does not pass", proof.stands(null), false);

  // ── the keys, read from a stand-in chain on this computer ──
  const asked = [];
  const account = (address, key) => ({ account: { "@type": "/cosmos.auth.v1beta1.BaseAccount", address, pub_key: key ? { "@type": "/cosmos.crypto.secp256k1.PubKey", key } : null, account_number: "1", sequence: "2" } });
  const silent = makeKey();   // an account that never sent anything: the chain has no key for it
  const pages = {
    [`/chain-api/cosmos/auth/v1beta1/accounts/${NODE}`]: [200, account(NODE, NODE_KEY)],
    [`/chain-api/cosmos/auth/v1beta1/accounts/${server.address}`]: [200, account(server.address, server.key)],
    [`/chain-api/cosmos/auth/v1beta1/accounts/${spare.address}`]: [200, account(spare.address, null)],
    [`/chain-api/cosmos/auth/v1beta1/accounts/${silent.address}`]: [404, { code: 5, message: "not found" }],
    [`/chain-api/cosmos/authz/v1beta1/grants/granter/${NODE}?pagination.limit=200`]: [200, { grants, pagination: { next_key: null, total: String(grants.length) } }],
    [`/chain-api/cosmos/authz/v1beta1/grants/granter/${silent.address}?pagination.limit=200`]: [200, { grants: [], pagination: {} }],
    [`/chain-api/cosmos/authz/v1beta1/grants/granter/${stranger.address}?pagination.limit=200`]: [500, { message: "down" }],
    [`/chain-api/cosmos/auth/v1beta1/accounts/${stranger.address}`]: [200, account(stranger.address, stranger.key)],
  };
  const chain = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const [status, body] = pages[req.url] || [404, { code: 5 }];
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => chain.listen(0, "127.0.0.1", r));
  const seed = `http://127.0.0.1:${chain.address().port}/`;
  try {
    const read = await proof.keysFor(seed, NODE);
    check("read from the chain: the node's key, and its server's (the one whose key the chain holds)", read, { account: NODE_KEY, granted: [{ address: server.address, key: server.key }] });
    check("only read, and only the node's two pages and its servers' keys", asked, [
      `GET /chain-api/cosmos/auth/v1beta1/accounts/${NODE}`,
      `GET /chain-api/cosmos/authz/v1beta1/grants/granter/${NODE}?pagination.limit=200`,
      `GET /chain-api/cosmos/auth/v1beta1/accounts/${server.address}`,
      `GET /chain-api/cosmos/auth/v1beta1/accounts/${spare.address}`,
    ]);
    check("the real line against what the chain gave", proof.check({ address: NODE, code: CODE, pasted: whole, keys: read }).by, "account");
    check("the server's line against what the chain gave", proof.check({ address: NODE, code: CODE, pasted: server.sign(SENTENCE), keys: read }).by, "server");
    check("the key of a permission that ran out, or of another kind, against what the chain gave: refused", [old, bank].map((k) => proof.check({ address: NODE, code: CODE, pasted: k.sign(SENTENCE), keys: read }).why), ["no-fit", "no-fit"]);
    check("an account the chain has no key for: no keys, no error", await proof.keysFor(seed, silent.address), { account: null, granted: [] });
    check("the chain not answering is an error, not a refusal", await fails(() => proof.keysFor(seed, stranger.address)), (m) => /could not read the node's permissions/.test(m));
    check("not an address: nothing is asked", [await fails(() => proof.keysFor(seed, "gonka1nope")), asked.length], ["not a Gonka address", 8]);
    check("several addresses of the network: the first that answers is used", await proof.keysFor(["http://127.0.0.1:9/", seed], NODE), read);
    check("none of them answers: an error", await fails(() => proof.keysFor(["http://127.0.0.1:9/"], NODE)), (m) => m.length > 0);
  } finally {
    chain.close();
  }

  console.log(failed ? `\n${failed} FAILED` : "\nall ok");
  process.exit(failed ? 1 : 0);
})();
