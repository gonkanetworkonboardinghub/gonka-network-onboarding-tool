/**
 * outside.js — which links may leave the app.
 *
 * A link in the app opens in the person's own browser. Some links come from
 * text other people wrote: a proposal on the chain, the address a host
 * registered. The operating system starts whatever program a link names, so
 * a link of another kind ("file:", "smb:", a program's own scheme) could run
 * something on the computer. Only a web address or a mail address is ever
 * handed over; anything else is left alone.
 */

/** The link as it may be opened, or null. */
function outsideLink(url) {
  let u;
  try { u = new URL(String(url || "").trim()); } catch (_) { return null; }
  if (!/^(https?|mailto):$/.test(u.protocol)) return null;
  // A web address needs a host, and carries no name or password in front of it.
  if (u.protocol !== "mailto:" && (!u.hostname || u.username || u.password)) return null;
  const s = u.toString();
  return s.length <= 2000 ? s : null;
}

module.exports = { outsideLink };
