/**
 * proof.js — "this node is mine", shown without anything secret.
 *
 * A node's own Checkup & Optimizer is made for whoever runs that node. A node whose wallet is on this
 * computer needs nothing. For every other node its operator signs one plain sentence with Gonka's own
 * program, in their own terminal, and pastes the line it prints:
 *
 *     inferenced signature create "GNOT: I run the Gonka node gonka1…. Code ABCD-EFGH. This line proves that and does nothing else."
 *
 * That is all this file is about: the sentence, the code in it, and checking a pasted line against the
 * keys the chain holds for the node. Two keys count: the node's own account key, and a key the node has
 * given its inference permissions to (the key its server works with), so the wallet that holds the GNK
 * need not be touched. Nothing here asks for a passphrase or for recovery words, nothing is sent to GNOT,
 * and nothing is written to the chain.
 *
 * The sentence is readable on purpose: the operator sees exactly what is signed. It has no character a
 * shell would change inside double quotes (no $, `, !, " or backslash), and it is not a request the
 * network would accept for anything.
 *
 * Plain Node: the app and the folder program both use it.
 */
const crypto = require("crypto");
const { secp256k1 } = require("@noble/curves/secp256k1");
const { sha256 } = require("@noble/hashes/sha256");
const { ripemd160 } = require("@noble/hashes/ripemd160");
const { bech32 } = require("@scure/base");

const PREFIX = "gonka";
/** Letters and digits that cannot be mistaken for one another when read off a screen (no 0 O 1 I L). */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
const ADDRESS = /^gonka1[02-9ac-hj-np-z]{38}$/;
/** Permissions of the inference module: the key that holds one of them works for the node. */
const NODE_PERMISSION = "/inference.inference.Msg";

/** A new code for one request, made on this computer: a line signed for it fits no other copy of GNOT. */
function newCode() {
  const pick = () => ALPHABET[crypto.randomInt(ALPHABET.length)];
  const four = () => pick() + pick() + pick() + pick();
  return `${four()}-${four()}`;
}

const isCode = (code) => CODE.test(String(code || ""));
const isAddress = (address) => {
  const a = String(address || "");
  if (!ADDRESS.test(a)) return false;
  try { return bech32.decode(a).prefix === PREFIX; } catch (_) { return false; }
};

/** The one sentence that is signed. Changing a letter of it makes every signature made so far not fit. */
function sentence(address, code) {
  if (!isAddress(address)) throw new Error("not a Gonka address");
  if (!isCode(code)) throw new Error("not a code");
  return `GNOT: I run the Gonka node ${address}. Code ${code}. This line proves that and does nothing else.`;
}

/** What the operator types. Their own keyring options (where the key is kept) are theirs to add. */
function command(address, code) {
  return `inferenced signature create "${sentence(address, code)}"`;
}

/**
 * The same, written out for the two places a node's key is kept (Gonka's own deploy/join/docker-compose.yml: the
 * "api" container holds the key the node works with, in a keyring that asks for its password):
 *   server: on the node's server. Gonka's program picks the one key that is there.
 *   wallet: on the computer that keeps the node's wallet, which may hold several keys: the node's is named.
 * In both, the keyring's password is asked for by Gonka's program, in the operator's own terminal.
 */
function commands(address, code) {
  const text = sentence(address, code);
  return {
    server: `docker exec -it api inferenced signature create "${text}" --keyring-backend file`,
    wallet: `inferenced signature create "${text}" --account-address ${address} --keyring-backend file`
  };
}

/** The address a public key stands for. */
function addressOf(pubkey) {
  return bech32.encode(PREFIX, bech32.toWords(ripemd160(sha256(pubkey))));
}

/**
 * The signatures in whatever was pasted: the one line, or everything the program printed (it prints the
 * signature twice, once in a log line). A signature is 64 bytes, which is 88 letters ending in "==".
 */
function signaturesIn(pasted) {
  const found = String(pasted || "").match(/[A-Za-z0-9+/]{86}==/g) || [];
  return [...new Set(found)];
}

const fits = (text, signature, pubkey) => {
  try { return secp256k1.verify(Buffer.from(signature, "base64"), sha256(Buffer.from(text, "utf8")), pubkey) === true; }
  catch (_) { return false; }
};

/**
 * Does what was pasted prove that its writer runs the node?
 *   keys: { account: base64 public key | null, granted: [{ address, key: base64 }] }   (from keysFor)
 * → { ok: true, by: "account" | "server", signer, signature } or { ok: false, why }
 *   why: "nothing" (no signature in what was pasted) | "no-keys" (the chain gave no key to check against)
 *        | "no-fit" (a signature, but not of this sentence by a key of this node)
 */
function check({ address, code, pasted, keys }) {
  const text = sentence(address, code);
  const signatures = signaturesIn(pasted);
  if (!signatures.length) return { ok: false, why: "nothing" };
  const account = keys && keys.account ? Buffer.from(keys.account, "base64") : null;
  const granted = ((keys && keys.granted) || []).filter((g) => g && g.key).map((g) => ({ address: g.address, key: Buffer.from(g.key, "base64") }));
  // The account's key must be this address's key: a key handed in for another address proves nothing here.
  const own = account && account.length === 33 && addressOf(account) === address ? account : null;
  const server = granted.filter((g) => g.key.length === 33 && addressOf(g.key) === g.address && g.address !== address);
  if (!own && !server.length) return { ok: false, why: "no-keys" };
  for (const signature of signatures) {
    if (own && fits(text, signature, own)) return { ok: true, by: "account", signer: address, signature };
    for (const g of server) if (fits(text, signature, g.key)) return { ok: true, by: "server", signer: g.address, signature };
  }
  return { ok: false, why: "no-fit" };
}

/**
 * What is kept for a proven node, and the check that it still stands: the signature, the key that made it
 * and the code. With no network (no `keys`), the line must fit the key that is kept, and for the node's own
 * key that key must be the address's. With the keys read from the chain it must also still be a key of the
 * node: a server key the node took its permissions from no longer counts, and a key somebody made up and
 * wrote in as "the server's" never did.
 */
function record(address, code, result, keys) {
  if (!result || !result.ok) return null;
  const key = result.by === "account" ? keys.account : ((keys.granted || []).find((g) => g.address === result.signer) || {}).key;
  return { address, code, signature: result.signature, by: result.by, signer: result.signer, key, at: new Date().toISOString() };
}
function stands(rec, keys) {
  try {
    if (!rec || !isAddress(rec.address) || !isCode(rec.code) || !rec.key || !rec.signature) return false;
    const key = Buffer.from(rec.key, "base64");
    if (key.length !== 33 || addressOf(key) !== rec.signer) return false;
    if (rec.by === "account" && rec.signer !== rec.address) return false;
    if (rec.by === "server" && rec.signer === rec.address) return false;
    if (rec.by !== "account" && rec.by !== "server") return false;
    if (!fits(sentence(rec.address, rec.code), rec.signature, key)) return false;
    if (!keys || rec.by === "account") return true;
    return (keys.granted || []).some((g) => g && g.address === rec.signer && g.key === rec.key);
  } catch (_) { return false; }
}

/**
 * Whose node this is, for whoever asks: "wallet" when its wallet is on this computer, "line" when a signed line is
 * kept for it and stands, "" otherwise.
 *   wallets: the addresses of the wallets kept here;  nodes: the followed nodes, each with its kept line if any
 */
function yours(address, { wallets = [], nodes = [] } = {}) {
  if (!isAddress(address)) return "";
  if ((wallets || []).includes(address)) return "wallet";
  const n = (nodes || []).find((x) => x && x.address === address);
  return n && n.proof && n.proof.address === address && stands(n.proof) ? "line" : "";
}

const trimBase = (u) => String(u || "").replace(/\/+$/, "");
async function getJson(url, timeoutMs = 15000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  let body = null;
  try { body = await res.json(); } catch (_) {}
  return { status: res.status, body };
}
const findKey = (o) => {
  if (!o || typeof o !== "object") return null;
  if (o.pub_key && typeof o.pub_key.key === "string" && /secp256k1/.test(o.pub_key["@type"] || "")) return o.pub_key.key;
  for (const v of Object.values(o)) { const f = findKey(v); if (f) return f; }
  return null;
};

/** An account's public key as the chain holds it (it is there once the account has sent anything), or null. */
async function accountKey(seed, address) {
  const { status, body } = await getJson(`${trimBase(seed)}/chain-api/cosmos/auth/v1beta1/accounts/${address}`);
  if (status === 404 || (body && body.code === 5)) return null;
  if (status !== 200 || !body || !body.account) throw new Error(`could not read ${address} from the network (HTTP ${status})`);
  return findKey(body.account);
}

/** Who the node has given its inference permissions to: the keys its servers work with. */
function granteesIn(grants, address) {
  const now = Date.now();
  const seen = new Set();
  for (const g of grants || []) {
    const msg = (g.authorization && g.authorization.msg) || "";
    if (!g.grantee || g.grantee === address || !msg.startsWith(NODE_PERMISSION)) continue;
    if (g.expiration && new Date(g.expiration).getTime() < now) continue;
    seen.add(g.grantee);
  }
  return [...seen];
}

/**
 * The keys a line may be signed with, read from the chain: the node's own, and its servers' (at most `most`).
 * seed: one address of the network, or several to try in turn.
 */
async function keysFor(seed, address, most = 8) {
  if (!isAddress(address)) throw new Error("not a Gonka address");
  if (Array.isArray(seed)) {
    let last = new Error("no address of the network to ask");
    for (const s of seed.filter(Boolean).slice(0, 4)) { try { return await keysFor(s, address, most); } catch (e) { last = e; } }
    throw last;
  }
  const account = await accountKey(seed, address);
  const { status, body } = await getJson(`${trimBase(seed)}/chain-api/cosmos/authz/v1beta1/grants/granter/${address}?pagination.limit=200`);
  if (status !== 200 || !body) throw new Error(`could not read the node's permissions from the network (HTTP ${status})`);
  const granted = [];
  for (const grantee of granteesIn(body.grants, address).slice(0, most)) {
    const key = await accountKey(seed, grantee).catch(() => null);
    if (key) granted.push({ address: grantee, key });
  }
  return { account, granted };
}

module.exports = { newCode, isCode, isAddress, sentence, command, commands, addressOf, signaturesIn, check, record, stands, yours, granteesIn, accountKey, keysFor, NODE_PERMISSION };
