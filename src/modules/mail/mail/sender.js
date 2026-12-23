/**
 * WHO SENT A MESSAGE, read the same way by every provider.
 *
 * A message whose sender could not be read used to be stored as
 * `unknown@unknown` and shown as "unknown" in the list and "From
 * unknown@unknown" in the reader (Smart LS, operations mailbox, 21 Dec 2026:
 * a colleague's RFC arrived with her signature in the body and no sender on
 * the row). Reply then addressed the placeholder. Two gaps made that likelier
 * than it should be, both closed here:
 *
 *   1. Only the FIRST entry of the From line was read. An unquoted comma in a
 *      display name, `From: Happy, Line <line.happy@smartls.cm>` (Outlook's
 *      "Last, First"), parses as two entries, and the first has a name and no
 *      address. The address is now taken from the first entry that has one,
 *      and the fragments before it are put back together as the name.
 *   2. Nothing else was tried. A From with no usable address now falls back to
 *      Sender, then Reply-To, then Return-Path: the mailbox that actually sent
 *      it, then the one the sender asked replies to go to, then the envelope.
 *
 * Pure: the providers hand in what they parsed, so the rule is tested without
 * a mail server.
 */
"use strict";

/**
 * Stored when no address can be read at all. `email_message.from_address` is
 * NOT NULL, so the row needs something; the client shows "Unknown sender" for
 * it and never offers it as a reply address, and the sender pass in
 * mail.service.js asks the provider again for every row that holds it.
 */
const UNKNOWN_SENDER = "unknown@unknown";

const isAddress = (s) => typeof s === "string" && /^[^\s@<>]+@[^\s@<>]+$/.test(s.trim());

const cleanName = (s) => {
  const name = String(s || "").replace(/\s+/g, " ").trim();
  return name || null;
};

/** mailparser AddressObject (or an array of them) → flat [{address, name}], groups opened. */
function entriesOf(obj) {
  const out = [];
  const visit = (v) => {
    if (!v) return;
    if (Array.isArray(v.group)) {
      v.group.forEach(visit);
      return;
    }
    out.push({ address: typeof v.address === "string" ? v.address.trim() : "", name: v.name || "" });
  };
  for (const o of [].concat(obj || [])) {
    if (o && Array.isArray(o.value)) o.value.forEach(visit);
  }
  return out;
}

/**
 * The sender in one header's entries: the first entry with an address, and its
 * name. Address-less entries just before it are the pieces of a display name
 * the comma split, so they are joined back in front of it.
 */
function senderIn(entries) {
  const at = entries.findIndex((e) => isAddress(e.address));
  if (at < 0) {
    const named = entries.find((e) => cleanName(e.name));
    return { address: null, name: named ? cleanName(named.name) : null };
  }
  const pieces = [];
  for (let i = at - 1; i >= 0 && !isAddress(entries[i].address); i -= 1) {
    if (cleanName(entries[i].name)) pieces.unshift(cleanName(entries[i].name));
  }
  const own = cleanName(entries[at].name);
  if (own) pieces.push(own);
  const name = pieces.length ? pieces.join(", ") : null;
  const address = entries[at].address.trim();
  // An address printed as the name is not a name (Exchange does this).
  return { address, name: name && name.toLowerCase() !== address.toLowerCase() ? name : null };
}

/**
 * `{ from, fromName }` from mailparser's parse of a whole message.
 *
 * @param {object} parsed simpleParser's result
 * @returns {{from: string|null, fromName: string|null}}
 */
function fromParsedMail(parsed) {
  const p = parsed || {};
  const header = (n) => (p.headers && typeof p.headers.get === "function" ? p.headers.get(n) : null);
  const primary = senderIn(entriesOf(p.from));
  if (primary.address) return { from: primary.address, fromName: primary.name };
  for (const fallback of [header("sender"), p.replyTo || header("reply-to"), header("return-path")]) {
    const s = senderIn(entriesOf(fallback));
    if (s.address) return { from: s.address, fromName: primary.name || s.name };
  }
  return { from: null, fromName: primary.name };
}

/** Every address in a raw header value, in order. */
const addressesIn = (s) => String(s || "").match(/[^\s<>@,;:"()]+@[^\s<>@,;:"()]+/g) || [];

/**
 * The display name in a raw From value, or null. `"Lau, Angela" <a@lau.com>`
 * and `Angela Lau <a@lau.com>` both give the name; a bare address gives null.
 */
function displayNameIn(value) {
  const m = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(String(value || ""));
  const name = m ? cleanName(m[1]) : null;
  return name && !name.includes("@") ? name : null;
}

/**
 * `{ from, fromName }` from raw header values, for a provider that hands back
 * header strings (Gmail).
 *
 * @param {(name: string) => string|null} h the message's header by name
 */
function fromRawHeaders(h) {
  const fromValue = h("From");
  const name = displayNameIn(fromValue);
  for (const v of [fromValue, h("Sender"), h("Reply-To"), h("Return-Path")]) {
    const address = addressesIn(v)[0];
    if (address) return { from: address, fromName: name || (v === fromValue ? null : displayNameIn(v)) };
  }
  return { from: null, fromName: name };
}

module.exports = {
  UNKNOWN_SENDER,
  fromParsedMail,
  fromRawHeaders,
  displayNameIn,
  addressesIn,
  // for the tests
  entriesOf,
  senderIn,
};
