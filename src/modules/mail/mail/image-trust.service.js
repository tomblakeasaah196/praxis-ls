/**
 * Whose remote images load without asking (§5.6.3).
 *
 * ── WHAT A REMOTE IMAGE IS ──────────────────────────────────────────────────
 *
 * A read receipt. A 1×1 GIF in a supplier's footer tells their mailing tool the
 * moment an invoice was opened, from what address, on what device, every time
 * it is displayed. Q32 removed our own read tracking for the EU counterparties;
 * blocking other people's is the inbound half of the same decision, and the
 * reading pane has done it since §5.6.3 landed. What it did not have was any
 * memory: a client's logo stayed behind "Show images" on every message, which
 * is why branded mail never looked right on first open.
 *
 * ── WHO IS TRUSTED (owner decision, 15 Oct 2026) ────────────────────────────
 *
 *   sender      the reader said "Always show images from this sender". Per
 *               USER: a remote image reports the person who opens it, so one
 *               colleague's choice is not the mailbox's.
 *   party       the sender is a client, supplier or employee in master data,
 *               matched on the exact address. Leads are NOT included: a lead is
 *               somebody we have not done business with yet.
 *   contact     the sender is a saved contact person at a client, supplier or
 *               one of our own companies (`client_contact`, `supplier_contact`,
 *               `entity_contact`), matched on the exact address. The party row
 *               holds one address; the people we actually correspond with there
 *               are its contacts, and their signatures were the ones held back.
 *   written_to  this reader, or the mailbox the message arrived in, has sent
 *               mail TO this address (To, Cc or Bcc; drafts do not count). A
 *               person we chose to write to is a person we know.
 *   own_domain  the sender is on one of the tenant's own mailbox domains. A
 *               consumer domain (gmail.com, yahoo.fr) is never "own", or every
 *               Gmail user on earth would qualify through one connected inbox.
 *   sent        we sent it. Nothing in it reports to anyone but us.
 *
 * `contact` and `written_to` are the owner's decision of 3 Dec 2026 (B-12):
 * signature logos from the people a user deals with every day stayed behind
 * "Show images", which made every message from them look unfinished.
 *
 * Leads are still NOT trusted under any kind (15 Oct decision, kept): a lead is
 * somebody we have not done business with yet, and many are raised from the
 * public enquiry form, where anybody can type any address. A lead we have
 * written to is trusted as `written_to`, because of the writing.
 *
 * Images that came WITH the message (`cid:` parts, `data:` URIs) are not
 * remote and are never held, trusted or not (`message-body.ts`).
 *
 * ── WHO IS NEVER TRUSTED ────────────────────────────────────────────────────
 *
 * A message whose anti-spoof verdict is SUSPICIOUS or LIKELY_IMPERSONATION,
 * whatever list its From address is on. The From line is written by the
 * sender, so "is this a client's address" is exactly the question a spoofer
 * answers yes to; the verdict is the one thing here that is not.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/** Verdicts that override every kind of trust. */
const HELD = new Set(["SUSPICIOUS", "LIKELY_IMPERSONATION"]);

/**
 * Consumer mail domains. Connecting a personal Gmail inbox must not make every
 * Gmail sender "our own domain". The francophone set matters: half this
 * corridor's correspondence arrives from yahoo.fr and orange.fr addresses.
 */
const CONSUMER = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "outlook.fr", "hotmail.com", "hotmail.fr",
  "live.com", "live.fr", "msn.com", "yahoo.com", "yahoo.fr", "ymail.com", "icloud.com",
  "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.fr",
  "mail.com", "orange.fr", "free.fr", "laposte.net", "sfr.fr", "wanadoo.fr", "zoho.com",
]);

/** Read only: nothing is ever added to it, so one instance serves every empty lookup. */
const EMPTY = new Set();

const norm = (address) => String(address || "").trim().toLowerCase();
const domainOf = (address) => {
  const a = norm(address);
  const at = a.lastIndexOf("@");
  return at === -1 ? "" : a.slice(at + 1);
};

/** The caller's own list, newest first. */
async function list(client, actor) {
  const { rows } = await client.query(
    `SELECT email_image_trust_id, sender_address, created_at
       FROM email_image_trust WHERE user_id = $1 ORDER BY created_at DESC`,
    [actor.user_id],
  );
  return rows;
}

/** "Always show images from this sender." Idempotent: trusting twice is one row. */
async function add(client, actor, { sender }) {
  const address = norm(sender);
  if (!address.includes("@")) throw new AppError("VALIDATION_ERROR", "sender must be an email address", 422);
  const { rows } = await client.query(
    `INSERT INTO email_image_trust (user_id, sender_address) VALUES ($1, $2)
     ON CONFLICT (user_id, sender_address) DO UPDATE SET sender_address = EXCLUDED.sender_address
     RETURNING email_image_trust_id, sender_address, created_at`,
    [actor.user_id, address],
  );
  return rows[0];
}

/** Withdraw one. Only the caller's own: someone else's id is a 404. */
async function remove(client, actor, id) {
  const { rowCount } = await client.query(
    `DELETE FROM email_image_trust WHERE email_image_trust_id = $1 AND user_id = $2`,
    [id, actor.user_id],
  );
  if (!rowCount) throw new AppError("NOT_FOUND", "trusted sender not found", 404);
  return { email_image_trust_id: id, removed: true };
}

/**
 * Every lookup `annotate` needs, for a set of addresses, in four queries per
 * conversation opened (never one per message).
 *
 * `mailboxId` is the mailbox the conversation arrived in, for `written_to`.
 */
async function lookups(client, actor, addresses, mailboxId = null) {
  const [mine, parties, domains, written] = await Promise.all([
    client.query(
      `SELECT sender_address FROM email_image_trust WHERE user_id = $1 AND sender_address = ANY($2::text[])`,
      [actor.user_id, addresses],
    ),
    // The party rows match the functional indexes from 10736, as knownParty
    // does; the contact rows match the citext indexes from 14850.
    client.query(
      `SELECT lower(email) AS address, 'party' AS kind FROM client_master WHERE lower(email) = ANY($1::text[]) AND is_active
       UNION SELECT lower(email), 'party' FROM supplier_master WHERE lower(email) = ANY($1::text[]) AND is_active
       UNION SELECT lower(email), 'party' FROM employee        WHERE lower(email) = ANY($1::text[]) AND is_active
       UNION SELECT lower(email::text), 'contact' FROM client_contact   WHERE email = ANY($1::citext[]) AND is_active
       UNION SELECT lower(email::text), 'contact' FROM supplier_contact WHERE email = ANY($1::citext[]) AND is_active
       UNION SELECT lower(email::text), 'contact' FROM entity_contact   WHERE email = ANY($1::citext[]) AND is_active`,
      [addresses],
    ),
    client.query(
      `SELECT DISTINCT lower(split_part(email_address, '@', 2)) AS domain
         FROM email_connection WHERE status <> 'DISABLED'`,
    ),
    // One probe per sender address, each answered by the GIN index on the
    // recipients of sent mail (14850) and stopping at the first message found.
    // Sent by this reader from any mailbox, from a mailbox this reader owns
    // (mail sent from their phone syncs in with no Praxis author), or from the
    // mailbox this conversation is in.
    client.query(
      `SELECT a.address
         FROM unnest($1::text[]) AS a(address)
        WHERE EXISTS (
          SELECT 1 FROM email_message m
           WHERE m.direction = 'OUT'
             AND (m.to_address || m.cc_address || m.bcc_address) @> ARRAY[a.address::citext]
             AND m.folder <> 'DRAFTS'
             AND (m.email_connection_id = $2
                  OR m.origin_user_id = $3
                  OR m.email_connection_id IN (
                    SELECT c.email_connection_id FROM email_connection c WHERE c.owner_user_id = $3)))`,
      [addresses, mailboxId, actor.user_id],
    ),
  ]);
  return {
    mine: new Set(mine.rows.map((r) => r.sender_address)),
    parties: new Set(parties.rows.filter((r) => r.kind !== "contact").map((r) => r.address)),
    contacts: new Set(parties.rows.filter((r) => r.kind === "contact").map((r) => r.address)),
    own: new Set(domains.rows.map((r) => r.domain).filter((d) => d && !CONSUMER.has(d))),
    written: new Set(written.rows.map((r) => norm(r.address))),
  };
}

/** One message's answer, given the lookups. Pure, so the rules are testable. */
function decide(message, { mine, parties, contacts = EMPTY, written = EMPTY, own }) {
  if (message.direction === "OUT") return { trusted: true, reason: "sent" };
  if (HELD.has(message.auth_verdict)) return { trusted: false, reason: "held" };
  const address = norm(message.from_address);
  if (mine.has(address)) return { trusted: true, reason: "sender" };
  if (parties.has(address)) return { trusted: true, reason: "party" };
  if (contacts.has(address)) return { trusted: true, reason: "contact" };
  if (written.has(address)) return { trusted: true, reason: "written_to" };
  if (own.has(domainOf(address))) return { trusted: true, reason: "own_domain" };
  return { trusted: false, reason: null };
}

/**
 * Stamp `image_trust` on every message of a conversation the caller opened.
 *
 * A failure here must not cost the reader the conversation, so a lookup error
 * leaves every message untrusted, which is the state the pane already handles:
 * images held back behind "Show images".
 */
async function annotate(client, actor, thread) {
  const messages = (thread && thread.messages) || [];
  if (!messages.length) return thread;
  const addresses = [...new Set(messages.map((m) => norm(m.from_address)).filter(Boolean))];
  let found = { mine: EMPTY, parties: EMPTY, contacts: EMPTY, written: EMPTY, own: EMPTY };
  try {
    found = await lookups(client, actor, addresses, thread.email_connection_id || null);
  } catch (err) {
    logger.warn({ err, thread: thread.email_thread_id }, "[mail] image trust lookup failed; images stay held");
  }
  for (const m of messages) m.image_trust = decide(m, found);
  return thread;
}

module.exports = { list, add, remove, annotate, decide, CONSUMER, HELD };
