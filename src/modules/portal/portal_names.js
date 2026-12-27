/**
 * Who wrote what in a client's conversation: the login lives in the identity schema,
 * the message in the business one, so a controller joins the two.
 */
"use strict";
const authService = require("../portal_auth/portal_auth.service");

/**
 * Who at the client did it. A message, a file sent for a request and a proof of
 * payment carry the person's login id or email (business data); the NAME is on
 * the login, in the identity schema, so it is read apart and joined here — the
 * way `peopleWithLogins` joins a grant to its login. A name staff corrected
 * later shows on everything that person already sent.
 *
 * `refs` are `{ id, email }`; the result looks one up, or answers null.
 */
async function portalNames(req, refs) {
  const ids = refs.map((r) => r && r.id).filter(Boolean);
  const emails = refs.map((r) => r && r.email).filter(Boolean);
  if (!ids.length && !emails.length) return () => null;
  const { byId, byEmail } = await req.identityDb((c) => authService.namesFor(c, { ids, emails }));
  return (r) =>
    (r && r.id && byId.get(r.id)) || (r && r.email && byEmail.get(String(r.email).toLowerCase())) || null;
}

/** Name the colleague who wrote each client message (`author.name`). */
async function nameAuthors(req, messages) {
  const list = (messages || []).filter((m) => m && m.direction === "CLIENT" && m.author);
  const ref = (m) => ({ id: m.author.portal_user_id, email: m.author.email });
  const lookup = await portalNames(req, list.map(ref));
  for (const m of list) m.author.name = m.author.name || lookup(ref(m));
  return messages;
}

module.exports = { portalNames, nameAuthors };
