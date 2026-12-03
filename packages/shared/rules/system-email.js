"use strict";
/**
 * The System Email sender: what a From address is, and whether it matches the
 * account the mail server is signed in as.
 *
 * ── WHY THIS EXISTS (3 Dec 2026) ──────────────────────────────────────────────
 *
 * A tenant configured its own SMTP (Zoho, signed in as its support mailbox) on
 * a screen that had no From field. With no From of its own the sender fell back
 * to the Praxis no-reply address, so the tenant's server was asked to send "as"
 * praxisls.com while signed in as the tenant. Zoho refused every message with
 * `550 5.7.1 Sender is not allowed to relay emails`, password resets included.
 * Zoho, Microsoft 365, Gmail and most cPanel hosts all enforce "the From must be
 * the signed-in account (or an alias of it)".
 *
 * So the API and the System Email form share one answer to three questions:
 * is this an address, which address does a From header carry, and does it match
 * the sign-in. The API uses the last to warn on Test; the form uses it to
 * pre-fill the From with the sign-in and to say when the two differ.
 */
const { z } = require("zod");

/** RFC 5321's path limit, less the angle brackets. */
const MAX_ADDRESS = 254;
/** A display name is a label, not a paragraph. */
const MAX_NAME = 120;

/*
 * Deliberately plain: one `@`, something on both sides, a dot in the domain,
 * and none of the characters that would let an address smuggle a second header
 * or a display name. Every class excludes `@`, so the match is linear.
 */
const ADDRESS = /^[^\s@<>"]+@[^\s@<>".]+(\.[^\s@<>".]+)+$/;

/** `billing@example.com` → true; `apikey`, `""`, a display-form string → false. */
function isEmailAddress(value) {
  const s = String(value ?? "").trim();
  return s.length > 0 && s.length <= MAX_ADDRESS && ADDRESS.test(s);
}

/**
 * The address a From carries, lower-cased: `"Acme" <Billing@Example.com>` and
 * `billing@example.com` both give `billing@example.com`. Null when there is none.
 */
function addressOf(from) {
  const s = String(from ?? "").trim();
  if (!s || s.length > MAX_ADDRESS + MAX_NAME + 8) return null;
  const lt = s.lastIndexOf("<");
  const gt = s.lastIndexOf(">");
  const bare = lt !== -1 && gt > lt ? s.slice(lt + 1, gt).trim() : s;
  return isEmailAddress(bare) ? bare.toLowerCase() : null;
}

/**
 * Does the From match the SMTP sign-in?
 *
 *   true   same mailbox (case does not matter);
 *   false  a different address: the server may refuse it unless it is an alias;
 *   null   nothing can be said, because the sign-in is not an address (an API
 *          key, a relay user name) or there is no From.
 */
function fromMatchesUser(from, smtpUser) {
  const user = addressOf(smtpUser);
  const addr = addressOf(from);
  if (!user || !addr) return null;
  return user === addr;
}

/**
 * A display name made safe to sit inside the quotes of a From header.
 *
 * Quotes, backslashes, angle brackets and control characters (line breaks
 * included) become spaces, so the name can neither close its quotes nor start
 * a header of its own; runs of space collapse; the result is capped at `max`
 * characters (counted as characters, not UTF-16 halves, so an accented or
 * emoji name is never cut through the middle). Non-ASCII is left as it is:
 * the mailer encodes it (RFC 2047) when it writes the header.
 */
function cleanDisplayName(name, max = MAX_NAME) {
  // eslint-disable-next-line no-control-regex
  const s = String(name ?? "").replace(/[\u0000-\u001f\u007f"\\<>]/g, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join("").trim() : s;
}

/**
 * The From header for an address and an optional display name. An address
 * already in display form (`"Acme" <a@example.com>`) is returned as it is.
 */
function formatFrom(address, name) {
  const a = String(address ?? "").trim();
  if (!a) return null;
  if (a.includes("<")) return a;
  const n = cleanDisplayName(name);
  return n ? `"${n}" <${a}>` : a;
}

/**
 * The display name of a system email sent for an organisation through the
 * Praxis fallback sender: `SmartLS via Praxis LS` (owner decision, 3 Dec 2026).
 * The recipient sees whose email it is AND that Praxis carried it, the same
 * shape Google Calendar and Docusign use. French reads it the same, so there is
 * one form. The organisation's part is capped at MAX_ORG_NAME so a long legal
 * name cannot push the address out of an inbox's sender column.
 */
const VIA_SUFFIX = "via Praxis LS";
const MAX_ORG_NAME = 60;
function viaDisplayName(orgName) {
  const n = cleanDisplayName(orgName, MAX_ORG_NAME);
  return n ? `${n} ${VIA_SUFFIX}` : null;
}

const ADDRESS_MESSAGE = "Enter an email address, such as billing@example.com.";
const FROM_REQUIRED_MESSAGE = "Enter the address this server sends from.";

/**
 * Must a From be entered? Yes when the organisation has its own mail server
 * and its sign-in is not an address (an API key, a relay user name), because
 * then nothing else can stand in for the sender and every message, password
 * resets included, fails with MAIL_FROM_MISSING. When the sign-in IS an
 * address, a blank From sends as the sign-in, which its server accepts.
 */
function fromRequired(smtpHost, smtpUser, from) {
  return Boolean(String(smtpHost ?? "").trim()) && !String(from ?? "").trim() && !isEmailAddress(smtpUser);
}

/** A From or Reply-to as the API stores it: an address (bare or display form),
 *  or null / blank to clear it. */
const optionalAddress = z
  .union([
    z.null(),
    z.literal(""),
    z
      .string()
      .trim()
      .max(MAX_ADDRESS + MAX_NAME + 8)
      .refine((v) => v === "" || addressOf(v) !== null, ADDRESS_MESSAGE),
  ])
  .optional();

/** The sender fields of `PUT /smartcomm/config/email`. */
const senderFields = {
  from: optionalAddress,
  from_name: z.union([z.null(), z.string().trim().max(MAX_NAME)]).optional(),
  reply_to: optionalAddress,
};

module.exports = {
  MAX_ADDRESS,
  MAX_NAME,
  ADDRESS_MESSAGE,
  FROM_REQUIRED_MESSAGE,
  isEmailAddress,
  addressOf,
  fromMatchesUser,
  fromRequired,
  formatFrom,
  cleanDisplayName,
  VIA_SUFFIX,
  MAX_ORG_NAME,
  viaDisplayName,
  senderFields,
};
