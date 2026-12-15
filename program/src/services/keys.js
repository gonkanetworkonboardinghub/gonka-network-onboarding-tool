/**
 * keys.js — everything involving the Account Key (cold wallet).
 *
 * HARD RULE: these operations run ONLY on the user's own computer, never on
 * the server — even in SSH mode. The mnemonic is returned to the renderer
 * for one-time display and is never written to disk by this app.
 *
 * The work is done natively by wallet.js — no Gonka CLI and no WSL, so it
 * runs on any Windows PC or Mac. Keys are stored in the CLI's own file
 * keyring format under <userData>/keyring, so a keyring made by earlier
 * versions (which ran the CLI) keeps working, and vice versa.
 */
const { app } = require("electron");
const path = require("path");
const fs = require("fs");
const K = require("../knowledge");
const wallet = require("./wallet");

/** The --keyring-dir the CLI used; the CLI adds "keyring-file" itself. */
function keyringDir() {
  const d = path.join(app.getPath("userData"), "keyring");
  fs.mkdirSync(d, { recursive: true });
  return d;
}
const keyringFileDir = () => path.join(keyringDir(), "keyring-file");

/**
 * Kept for the renderer's existing "Preparing…" call. The wallet is built in
 * now, so there's nothing to download, unpack or run.
 */
async function ensureCli() {
  return { builtin: true };
}

/**
 * Does a key with this name already exist? Checks the keyring's <name>.info
 * file on disk directly — passphrase-independent, so it works even when the
 * caller is trying to set a DIFFERENT passphrase than the existing keyring.
 */
function keyExists(name) {
  try {
    return fs.existsSync(path.join(keyringFileDir(), wallet.fileNameFor(`${name}.info`)));
  } catch (_) { return false; }
}

/** Names of every key already saved in the local keyring (no passphrase needed). */
function keyringKeyNames() {
  try {
    // File names escape "/" and "%" (see wallet.fileNameFor); undo that.
    const unescape = (s) => { try { return decodeURIComponent(s); } catch (_) { return s; } };
    return fs.readdirSync(keyringFileDir()).filter((f) => f.endsWith(".info"))
      .map((f) => unescape(f.replace(/\.info$/, "")));
  } catch (_) { return []; }
}

/**
 * The addresses of the wallets on this computer, read without the passphrase:
 * each one's "<hex address>.address" file is named by its address bytes.
 */
function keyringAddresses() {
  try {
    const { bech32 } = require("@scure/base");
    return fs.readdirSync(keyringFileDir()).filter((f) => /^[0-9a-f]{40}\.address$/.test(f))
      .map((f) => bech32.encode("gonka", bech32.toWords(Buffer.from(f.slice(0, 40), "hex"))));
  } catch (_) { return []; }
}

async function listKeys(passphrase) {
  const out = [];
  for (const name of keyringKeyNames()) {
    try {
      const k = wallet.loadKey(keyringFileDir(), name, passphrase);
      out.push({ name, type: "local", address: k.address, pubkey: wallet.pubkeyJson(k.pub) });
    } catch (_) { /* wrong passphrase or unreadable — leave it out, as the CLI does */ }
  }
  return out;
}

/**
 * Delete the local keyring entirely. The "file" backend protects the WHOLE
 * keyring with a single passphrase, so a forgotten passphrase locks the user
 * out of creating or importing anything. This gives them an escape hatch.
 * Only ever called after an explicit confirmation that warns the keys are
 * unrecoverable without their recovery phrases.
 */
function resetKeyring() {
  const removed = keyringKeyNames();
  fs.rmSync(keyringFileDir(), { recursive: true, force: true });
  return { removed };
}

// The file keyring protects ALL keys with one shared passphrase. Once any key
// exists, adding another requires that original passphrase — which reads as
// if the user mistyped the new one they just chose. Explain what's happening.
function sharedPassphraseError() {
  const names = keyringKeyNames();
  return new Error(
    "This computer already has a Gonka keyring, and it's protected by a different passphrase" +
    (names.length ? ` (it holds: ${names.join(", ")})` : "") + ".\n\n" +
    "All wallets on one computer share a single keyring passphrase, so to add a new wallet you must " +
    "enter that same existing passphrase.\n\n" +
    "If you don't remember it, use \"Reset the keyring\" to start fresh — that permanently deletes the " +
    "keys saved here, so only do it if you have their 24-word recovery phrases (or don't need them).");
}

function alreadySavedError(e) {
  return new Error(
    `This wallet is already saved on this computer as "${e.existingName}". Go back and choose ` +
    `"Unlock a key already saved on this computer", using the name "${e.existingName}".`);
}

/**
 * Create a new Account Key. Returns { address, pubkey, mnemonic }.
 * The mnemonic is shown ONCE in the UI and never stored by the app.
 */
async function createKey(name, passphrase) {
  if (keyExists(name)) {
    throw new Error(`A key named "${name}" already exists on this computer. Pick a different name, or go back and choose "I already have a wallet" to unlock it.`);
  }
  try {
    return wallet.createKey(keyringFileDir(), name, passphrase);
  } catch (e) {
    if (e.code === "BAD_PASSPHRASE") throw sharedPassphraseError();
    if (e.code === "ADDRESS_EXISTS") throw alreadySavedError(e);
    throw new Error("Key creation failed: " + e.message);
  }
}

/** Import an existing Account Key from its mnemonic. */
async function importKey(name, passphrase, mnemonic) {
  if (keyExists(name)) {
    throw new Error(
      `A key named "${name}" is already saved on this computer. If it's yours, go back and choose ` +
      `"Unlock a key already saved on this computer" instead — or pick a different key name to import into.`);
  }
  try {
    return wallet.importKey(keyringFileDir(), name, passphrase, mnemonic);
  } catch (e) {
    if (e.code === "BAD_PASSPHRASE") throw sharedPassphraseError();
    if (e.code === "ADDRESS_EXISTS") throw alreadySavedError(e);
    throw new Error("Import failed: " + e.message +
      "\nCheck that the words are in the right order and spelled exactly as written down.");
  }
}

/** Unlock a saved key. The private key stays in this process; only the address and pubkey go back. */
function unlock(name, passphrase) {
  try {
    return wallet.loadKey(keyringFileDir(), name, passphrase);
  } catch (e) {
    if (e.code === "NOT_FOUND") throw new Error(`There's no key named "${name}" on this computer.`);
    if (e.code === "BAD_PASSPHRASE") throw new Error("Couldn't read the key — is the passphrase correct?");
    throw new Error(`Couldn't read the key "${name}": ${e.message}`);
  }
}

async function showKey(name, passphrase) {
  const k = unlock(name, passphrase);
  return { address: k.address, pubkey: wallet.pubkeyJson(k.pub) };
}

const seedBase = (seedApiUrl) => String(seedApiUrl).replace(/\/+$/, "");

/**
 * The public note every transaction Host Setup signs carries. It lets anyone count the
 * nodes set up with GNOT straight from the chain, epoch by epoch, with the
 * transaction as proof, and without the app reporting anything anywhere. It says
 * nothing about the person; the Welcome step tells them before anything is signed.
 * scripts/onboarded-snapshot.js looks for the word GNOT, so keep it in.
 */
const GNOT_MEMO = `Set up with GNOT v${app.getVersion()}`;

/** The cold→warm fee allowance as the chain's REST answers it, or null when there is none. */
async function fetchAllowance(seed, cold, warm) {
  const res = await fetch(`${seed}/chain-api/cosmos/feegrant/v1beta1/allowance/${cold}/${warm}`, { signal: AbortSignal.timeout(10000) });
  if (res.ok) { const j = await res.json(); return (j && j.allowance && j.allowance.allowance) || null; }
  // None is answered as HTTP 500 {"code":13,"message":"fee-grant not found: not found"}.
  const body = await res.text().catch(() => "");
  if (/not found/i.test(body)) return null;
  throw new Error(`HTTP ${res.status}`);
}

/**
 * Whether an existing allowance has to be replaced, as Gonka's v0.2.17
 * grant-ml-ops-permissions decides it: from v0.2.17 the node's paid PoC
 * commits spend the allowance, and the chain rejects a second
 * MsgGrantAllowance, so a low or expiring one is revoked and granted again in
 * the same tx. A larger or unlimited limit and a later or absent expiration
 * are kept; allowance types other than BasicAllowance are left alone.
 * `minNgonka` is the remaining limit below which it counts as low.
 */
function allowanceRefresh(existing, expiration, defaultNgonka, minNgonka = defaultNgonka) {
  if (!existing || existing["@type"] !== "/cosmos.feegrant.v1beta1.BasicAllowance") {
    return { refresh: false, spendLimit: String(defaultNgonka), expiration };
  }
  const limits = existing.spend_limit || [];
  let spendLimit = String(defaultNgonka), low = false;
  if (!limits.length) spendLimit = null;   // unlimited
  else {
    const have = BigInt((limits.find((c) => c.denom === wallet.DENOM) || {}).amount || 0);
    low = have < BigInt(minNgonka);
    if (have >= BigInt(defaultNgonka)) spendLimit = String(have);
  }
  let exp = expiration, expiring = false;
  if (!existing.expiration) exp = null;
  // Lasting as long as the permissions is enough: both are granted together, to the
  // same moment, and a strict "later than" renewed a fresh allowance on every re-run.
  else if (new Date(existing.expiration) >= expiration) exp = new Date(existing.expiration);
  else expiring = true;
  return { refresh: low || expiring, low, expiring, spendLimit, expiration: exp };
}

/**
 * Grant the node's ML-operational (warm) key its permissions plus a fee
 * allowance — what `inferenced tx inference grant-ml-ops-permissions` sends,
 * signed LOCALLY with the cold key.
 */
async function grantMlOps({ keyName, passphrase, warmAddress, seedApiUrl, granterAddress }, onData) {
  const k = K.get();
  const seed = seedBase(seedApiUrl);
  const perms = k.mlOpsPermissions || [];
  const allowanceMsgs = (cold, existing, r) => [
    ...(existing ? [wallet.Msg.revokeAllowance(cold, warmAddress)] : []),
    wallet.Msg.grantAllowance(cold, warmAddress, r.spendLimit ? [{ denom: wallet.DENOM, amount: r.spendLimit }] : [], r.expiration)
  ];
  // Re-runs must not pay twice. The grant bundle costs ~0.0065 GNK in gas —
  // more than half the 0.01 GNK people send to set up — and blindly re-granting drained a wallet
  // to "insufficient funds" on its second launch. Skip when every permission
  // this version needs is already on-chain for this granter→grantee pair —
  // unless the fee allowance has run low (from v0.2.17 PoC commits spend it)
  // or ends before the permissions do; then only the allowance is renewed.
  let allowanceOnly = null;
  if (granterAddress) {
    try {
      const url = `${seed}/chain-api/cosmos/authz/v1beta1/grants/granter/${granterAddress}?pagination.limit=200`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const j = await res.json();
        const existing = (j.grants || []).filter((g) => g.grantee === warmAddress);
        const have = new Set(existing.map((g) => g.authorization && g.authorization.msg));
        const missing = perms.filter((p) => !have.has(p));
        if (existing.length && !missing.length) {
          let allowance, r;
          try {
            allowance = await fetchAllowance(seed, granterAddress, warmAddress);
            // The earliest grant end, so the allowance lasts as long as the permissions.
            const ends = existing.map((g) => g.expiration && new Date(g.expiration)).filter((d) => d && !isNaN(d));
            const grantsEnd = ends.length ? new Date(Math.min(...ends)) : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
            // Below half, not below the default as when the full tx goes anyway:
            // PoC commits spend it all the time, and each renewal costs gas.
            r = allowanceRefresh(allowance, grantsEnd, k.mlOpsFeeAllowanceNgonka, BigInt(k.mlOpsFeeAllowanceNgonka) / 2n);
          } catch (e) {
            onData && onData(`Warning: could not check existing feegrant allowance: ${e.message}\n`);
          }
          if (!r || (allowance && !r.refresh)) {
            onData && onData(`Permissions already granted on-chain (${existing.length} grants to this node) — skipped, no gas spent.\n`);
            return { ok: true, skipped: true, output: "already granted" };
          }
          allowanceOnly = { allowance, r };
          onData && onData(!allowance
            ? "Permissions already granted, but the node's fee allowance is gone — granting a new one.\n"
            : `Permissions already granted, but the node's fee allowance ${r.low ? "is running low" : "ends before the permissions do"} — renewing it.\n`);
        } else if (existing.length) onData && onData(`${missing.length} permission(s) this version needs are missing — granting again.\n`);
      }
    } catch (_) { /* can't check — fall through and send the tx */ }
  }

  const key = unlock(keyName, passphrase);
  const cold = key.address;
  let messages;
  if (allowanceOnly) {
    messages = allowanceMsgs(cold, allowanceOnly.allowance, allowanceOnly.r);
  } else {
    const expiration = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);   // the CLI's default: one year
    messages = perms.map((typeUrl) => wallet.Msg.grant(cold, warmAddress, typeUrl, expiration));

    // The chain rejects a duplicate fee allowance ("fee allowance already
    // exists"). As the v0.2.17 CLI does: grant one when there is none, keep a
    // valid one, and revoke and grant again in this tx one that is low or ends
    // before these permissions.
    let existing = null, checked = true;
    try { existing = await fetchAllowance(seed, cold, warmAddress); }
    catch (e) { checked = false; onData && onData(`Warning: could not check existing feegrant allowance: ${e.message}\n`); }
    const r = allowanceRefresh(existing, expiration, k.mlOpsFeeAllowanceNgonka);
    if (checked && (!existing || r.refresh)) {
      messages.push(...allowanceMsgs(cold, existing, r));
      onData && onData(existing ? "Refreshing the feegrant allowance from cold to warm in this transaction.\n"
        : "Including new feegrant allowance from cold to warm in this transaction.\n");
    } else if (checked) {
      onData && onData("Existing feegrant allowance from cold to warm is valid; skipping it.\n");
    } else {
      // Can't tell, so grant as before; the chain rejects it if one already exists.
      messages.push(...allowanceMsgs(cold, null, r));
    }
  }

  // This tx bundles 17 authz grants plus a feegrant allowance, so it's sized
  // by simulation, with 20% headroom. At the chain's price from v0.2.16
  // (1 ngonka per gas) that is about 1,020,000 ngonka — a tenth of the
  // 10,000,000 (0.01 GNK) people are asked to send to set up (knowledge.js
  // setupNgonka). scripts/check-chain.js dry-runs it against the live chain
  // daily and goes red if it ever costs more.
  const r = await wallet.signAndBroadcast({
    seed, priv: key.priv, messages, gasAdjustment: 1.2, gasPrice: k.gasPriceNgonka, memo: GNOT_MEMO, onData
  });
  return { ok: true, output: `txhash: ${r.txhash}\nTransaction confirmed successfully! Block height: ${r.height}` };
}

/**
 * Register the host with the user's own wallet (the automatic fallback when
 * the seed's registration doesn't land). Signed LOCALLY with the cold key.
 */
async function manualRegister({ keyName, passphrase, publicUrl, consensusKey, seedApiUrl, chainId }, onData) {
  const key = unlock(keyName, passphrase);
  const msg = wallet.Msg.submitNewParticipant({ creator: key.address, url: publicUrl, validatorKey: consensusKey, workerKey: "" });
  // Adjustment 2.0, not 1.3: a real run at 1.3 was included on-chain but
  // failed with "out of gas" (wanted 72,592, needed 82,934) — simulation
  // underestimates this message type, and every failed attempt still burns
  // the full fee. The caller confirms the participant record on-chain.
  const r = await wallet.signAndBroadcast({
    seed: seedBase(seedApiUrl), chainId, priv: key.priv, messages: [msg],
    gasAdjustment: 2.0, gasPrice: K.get().gasPriceNgonka, memo: GNOT_MEMO, onData, requireInclusion: false
  });
  return { ok: true, txhash: r.txhash, output: `txhash: ${r.txhash}` + (r.pending ? "\n(broadcast; not in a block yet)" : `\nconfirmed in block ${r.height}`) };
}

/** Deposit collateral, signed LOCALLY with the cold key. */
async function depositCollateral({ keyName, passphrase, amountNgonka, seedApiUrl, chainId }, onData) {
  const amount = String(amountNgonka).replace(/[^\d]/g, "");
  if (!amount || amount === "0") throw new Error("Enter an amount to deposit.");
  const key = unlock(keyName, passphrase);
  const msg = wallet.Msg.depositCollateral(key.address, { denom: wallet.DENOM, amount });
  // Adjustment 2.0, matching registration: a real run at 1.3 was included
  // on-chain and then failed "out of gas". A failed tx still burns the whole
  // fee, so headroom is cheaper than a retry. The caller confirms the
  // collateral record on-chain.
  const r = await wallet.signAndBroadcast({
    seed: seedBase(seedApiUrl), chainId, priv: key.priv, messages: [msg],
    gasAdjustment: 2.0, gasPrice: K.get().gasPriceNgonka, memo: GNOT_MEMO, onData, requireInclusion: false
  });
  return { ok: true, txhash: r.txhash, output: `txhash: ${r.txhash}\ncode: 0` };
}

/** Ask the network for collateral back, signed LOCALLY with the cold key. It arrives after the network's waiting time. */
async function withdrawCollateral({ keyName, passphrase, amountNgonka, seedApiUrl, chainId }, onData) {
  const amount = String(amountNgonka).replace(/[^\d]/g, "");
  if (!amount || amount === "0") throw new Error("Enter an amount to take back.");
  const key = unlock(keyName, passphrase);
  const msg = wallet.Msg.withdrawCollateral(key.address, { denom: wallet.DENOM, amount });
  const r = await wallet.signAndBroadcast({
    seed: seedBase(seedApiUrl), chainId, priv: key.priv, messages: [msg],
    gasAdjustment: 2.0, gasPrice: K.get().gasPriceNgonka, memo: GNOT_MEMO, onData, requireInclusion: false
  });
  return { ok: true, txhash: r.txhash, output: `txhash: ${r.txhash}\ncode: 0` };
}

/**
 * Bring a node's wallet onto this computer from its 24 words, for Monitor/Vote/Optimize.
 * The words are checked against the node FIRST: nothing is saved unless they
 * are that node's wallet. Saved like Host Setup's import (an encrypted key in
 * the keyring, under the keyring's passphrase; the words themselves are not
 * kept). Returns the wallet's name, also when it was already here.
 */
async function importForNode({ address, mnemonic, passphrase }) {
  let mine;
  try { mine = wallet.addressOf(wallet.pubOf(wallet.privFromMnemonic(mnemonic))); }
  catch (_) { throw new Error("Those are not 24 valid recovery words. Check that every word is spelled exactly as written down, in order."); }
  if (mine !== address) {
    throw new Error(`These words are the wallet ${mine.slice(0, 12)}…${mine.slice(-6)}, not this node's wallet (${address.slice(0, 12)}…${address.slice(-6)}).`);
  }
  // A name of its own, so it never meets one already here.
  const taken = new Set(keyringKeyNames());
  let name = `node-${address.slice(-6)}`;
  for (let i = 2; taken.has(name); i++) name = `node-${address.slice(-6)}-${i}`;
  try {
    wallet.importKey(keyringFileDir(), name, passphrase, mnemonic);
    return { name };
  } catch (e) {
    if (e.code === "ADDRESS_EXISTS") return { name: e.existingName, existed: true };   // the passphrase matched to get this far
    if (e.code === "BAD_PASSPHRASE") throw sharedPassphraseError();
    throw new Error("Couldn't save the wallet: " + e.message);
  }
}

/**
 * Vote on a proposal with the node's own wallet, signed LOCALLY with the cold
 * key, as Gonka's guide does with `inferenced tx gov vote --from <cold key>`.
 * With `dryRun` nothing is sent: the chain only says what it would cost, or
 * why it would refuse. `address` is the node the vote is for; a key that is
 * not that node's wallet is refused before anything is signed.
 */
async function vote({ keyName, passphrase, address, proposalId, option, seedApiUrl, dryRun }, onData) {
  if (!wallet.VOTE_OPTIONS[option]) throw new Error("Choose Yes, No, No with veto or Abstain.");
  const key = unlock(keyName, passphrase);
  if (address && key.address !== address) {
    throw new Error(`The wallet "${keyName}" is ${key.address}, not this node's wallet.`);
  }
  const seed = seedBase(seedApiUrl);
  const messages = [wallet.Msg.vote(proposalId, key.address, option)];
  const memo = `Voted with GNOT v${app.getVersion()}`;
  const said = (e) => {
    const m = String(e.message || e);
    if (/inactive proposal/i.test(m)) return new Error("This vote has closed.");
    if (/proposal.*(not found|doesn't exist|does not exist)/i.test(m)) return new Error("There is no such proposal.");
    if (/insufficient (funds|fee)/i.test(m)) return new Error("The wallet does not hold enough GNK for the fee.");
    return e;
  };
  try {
    // Headroom like the other transactions the wallet signs: a failed one
    // still burns its whole fee, and a vote's fee is a tiny amount anyway.
    if (dryRun) return await wallet.estimate({ seed, priv: key.priv, messages, gasAdjustment: 2.0, gasPrice: K.get().gasPriceNgonka, memo });
    const r = await wallet.signAndBroadcast({
      seed, priv: key.priv, messages, gasAdjustment: 2.0, gasPrice: K.get().gasPriceNgonka, memo, onData
    });
    return { txhash: r.txhash, height: r.height, fee: r.fee };
  } catch (e) { throw said(e); }
}

/**
 * The host's choice for each model it does not run, signed LOCALLY with the
 * cold key, as `inferenced tx inference set-poc-delegation <model> <host>` and
 * `refuse-poc-delegation <model>` do. Gonka takes it only from a registered
 * host. `choices` is [{ model, mode: "delegate" | "refuse", to }]. A choice the
 * chain already holds is not sent again, so a re-run pays nothing; if all are
 * there, nothing is signed. With `dryRun` nothing is sent.
 */
async function setModelChoices({ keyName, passphrase, address, choices, seedApiUrl, dryRun }, onData) {
  const key = unlock(keyName, passphrase);
  if (address && key.address !== address) {
    throw new Error(`The wallet "${keyName}" is ${key.address}, not this node's wallet.`);
  }
  const seed = seedBase(seedApiUrl);
  // What the chain holds now, so nothing is paid twice.
  let held = { delegations: [], refusals: [] };
  try {
    const res = await fetch(`${seed}/chain-api/productscience/inference/inference/poc_delegation/${key.address}`, { signal: AbortSignal.timeout(10000) });
    if (res.ok) held = await res.json();
  } catch (_) { /* can't tell: send them all */ }
  const has = (c) => c.mode === "refuse"
    ? (held.refusals || []).some((r) => r.model_id === c.model)
    : (held.delegations || []).some((d) => d.model_id === c.model && d.delegate_to === c.to);
  const todo = (choices || []).filter((c) => c && c.model && (c.mode === "refuse" || (c.mode === "delegate" && c.to)) && !has(c));
  if (!todo.length) return { skipped: true, sent: 0 };
  const messages = todo.map((c) => c.mode === "refuse"
    ? wallet.Msg.refusePoCDelegation(key.address, c.model)
    : wallet.Msg.setPoCDelegation(key.address, c.model, c.to));
  const said = (e) => {
    const m = String(e.message || e);
    if (/invalid model/i.test(m)) return new Error("Gonka does not know one of these models any more. Open this step again to see the current ones.");
    if (/participant not found/i.test(m)) return new Error("The host chosen for one of the models is not registered on Gonka. Pick another one.");
    if (/not.*(a )?participant|permission/i.test(m)) return new Error("Gonka takes this choice only from a registered host, and this node is not registered yet. GNOT sends it again once it is.");
    if (/insufficient (funds|fee)/i.test(m)) return new Error("The wallet does not hold enough GNK for the fee.");
    return e;
  };
  try {
    if (dryRun) return await wallet.estimate({ seed, priv: key.priv, messages, gasAdjustment: 2.0, gasPrice: K.get().gasPriceNgonka, memo: GNOT_MEMO });
    onData && onData(`Sending your choice for ${todo.length} model(s): ${todo.map((c) => `${c.model.split("/").pop()} ${c.mode === "refuse" ? "refused" : "delegated to " + c.to}`).join("; ")}\n`);
    const r = await wallet.signAndBroadcast({
      seed, priv: key.priv, messages, gasAdjustment: 2.0, gasPrice: K.get().gasPriceNgonka, memo: GNOT_MEMO, onData
    });
    return { txhash: r.txhash, height: r.height, fee: r.fee, sent: todo.length };
  } catch (e) { throw said(e); }
}

/** Account sequence (null when the account can't be read or doesn't exist yet). */
async function accountSequence(address, seedApiUrl) {
  try {
    const a = await wallet.getAccount(seedBase(seedApiUrl), address);
    return a ? Number(a.sequence) : null;
  } catch (_) { return null; }
}

/**
 * Create (or reuse) a local SSH keypair for connecting to rented servers.
 * The public half is what providers ask for at order time; the private half
 * never leaves this computer. Reuses an existing pair so the key shown
 * always matches what the user already uploaded to their provider.
 */
/** The existing SSH keypair, or null. Never creates one — used to show a key
 *  the user already generated without making them press "Create" again. */
function sshKeyInfo() {
  try {
    const dir = path.join(app.getPath("userData"), "ssh");
    const priv = path.join(dir, "gonka_ed25519");
    const pub = priv + ".pub";
    if (fs.existsSync(priv) && fs.existsSync(pub)) {
      return { privatePath: priv, publicKey: fs.readFileSync(pub, "utf8").trim(), existed: true };
    }
  } catch (_) {}
  return null;
}

function sshKeygen() {
  return new Promise((resolve, reject) => {
    const dir = path.join(app.getPath("userData"), "ssh");
    fs.mkdirSync(dir, { recursive: true });
    const priv = path.join(dir, "gonka_ed25519");
    const pub = priv + ".pub";
    if (fs.existsSync(priv) && fs.existsSync(pub)) {
      return resolve({ privatePath: priv, publicKey: fs.readFileSync(pub, "utf8").trim(), existed: true });
    }
    const { utils } = require("ssh2");
    if (!utils || typeof utils.generateKeyPair !== "function") {
      return reject(new Error("SSH key generation isn't available in this build — use password login instead."));
    }
    utils.generateKeyPair("ed25519", { comment: "gonka-host-setup" }, (err, keys) => {
      if (err) return reject(err);
      fs.writeFileSync(priv, keys.private, { mode: 0o600 });
      fs.writeFileSync(pub, keys.public + "\n");
      resolve({ privatePath: priv, publicKey: keys.public.trim(), existed: false });
    });
  });
}

/**
 * An SSH private key someone pasted instead of choosing its file: written to
 * GNOT's own folder on this computer, beside a created key, and only its path
 * is kept. A one-line field drops the key's line breaks, so they are put back.
 */
function tidyPrivateKey(text) {
  const m = String(text || "").match(/-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/);
  if (!m) throw new Error("That doesn't look like an SSH private key. Paste the whole key, from -----BEGIN to -----END, or choose its file.");
  // Old PEM keys can carry header lines (Proc-Type, DEK-Info) before the body.
  const lines = m[2].split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const headers = lines.filter((l) => /^[A-Za-z-]+:\s/.test(l));
  const body = lines.filter((l) => !/^[A-Za-z-]+:\s/.test(l)).join("").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(body)) throw new Error("The pasted SSH key is damaged. Paste it again, or choose its file.");
  const width = m[1] === "OPENSSH PRIVATE KEY" ? 70 : 64;
  return [`-----BEGIN ${m[1]}-----`, ...headers, ...(headers.length ? [""] : []), ...body.match(new RegExp(`.{1,${width}}`, "g")), `-----END ${m[1]}-----`, ""].join("\n");
}
function sshKeySave(text) {
  const key = tidyPrivateKey(text);
  const dir = path.join(app.getPath("userData"), "ssh");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "pasted_" + require("crypto").createHash("sha256").update(key).digest("hex").slice(0, 12));
  fs.writeFileSync(file, key, { mode: 0o600 });
  return { privatePath: file };
}

module.exports = {
  ensureCli, listKeys, createKey, importKey, showKey,
  grantMlOps, manualRegister, depositCollateral, withdrawCollateral, vote, setModelChoices, importForNode, accountSequence,
  keyringDir, sshKeygen, sshKeyInfo, sshKeySave, keyringKeyNames, keyringAddresses, resetKeyring,
  _internal: { tidyPrivateKey }
};
