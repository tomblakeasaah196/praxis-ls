/**
 * What can be proved about each email of a copy: our seal, the sender's own
 * signature, and for what we sent, whether it was answered.
 *
 * ── THE SIGNATURE IS TIED TO THE WORDS THAT PRINT ───────────────────────────
 *
 * The sender's signature covers the message as the mail server holds it, and
 * the copy prints what Praxis stored. So a good signature is only claimed when
 * the two say the same: same sender, same subject, same words. Compared as
 * words, not as HTML, because a provider re-spells the markup and we clean it.
 */
"use strict";

const { logger } = require("../../../config/logger");
const dkim = require("./dkim");
const seal = require("./seal");
const { words } = require("./words");

/** The words of an HTML body, or of the text part when there is no HTML. */
function bodyWords(html, text) {
  if (!html) return words(text);
  // Required here: its parser is ESM only, which Jest's runtime cannot load.
  const sanitize = require("sanitize-html");
  const plain = sanitize(String(html), {
    allowedTags: [], allowedAttributes: {},
    nonTextTags: ["style", "script", "title", "xml", "noscript", "textarea", "option", "head"],
  });
  // What comes back is escaped text: only these are left as entities.
  return words(plain.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&"));
}

const domainOf = (address) => String(address || "").toLowerCase().split("@").pop();
const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();

/** Does the original say what the copy prints? */
function matchesOriginal(m, parsed, wordsOf = bodyWords) {
  const from = parsed.from && parsed.from.value && parsed.from.value[0] && parsed.from.value[0].address;
  if (!same(from, m.from_address)) return false;
  if (words(parsed.subject) !== words(m.subject)) return false;
  const printed = m.body_html ? wordsOf(m.body_html, null) : words(m.body_text);
  const candidates = [parsed.html && wordsOf(parsed.html, null), parsed.text && words(parsed.text)];
  return candidates.some((c) => c === printed) || (!printed && candidates.every((c) => !c));
}

/**
 * The sender's signature on one received email.
 *
 * @param {object} m   the stored row
 * @param {Buffer|null} raw   the original, or null when the server no longer has it
 */
async function senderSignature(m, raw, { lookup, wordsOf } = {}) {
  if (!raw || !raw.length) return { state: "UNAVAILABLE" };
  try {
    const found = await dkim.verify(raw, domainOf(m.from_address), { lookup });
    if (!["SENDER", "SERVICE", "ARRIVAL"].includes(found.state)) return found;
    const { simpleParser } = require("mailparser");
    const parsed = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
    return { ...found, matches: matchesOriginal(m, parsed, wordsOf) };
  } catch (err) {
    logger.warn({ err, message_id: m.email_message_id }, "[mail] a sender's signature could not be checked");
    return { state: "UNAVAILABLE" };
  }
}

module.exports = { senderSignature, matchesOriginal, bodyWords, sealOf: seal.check };
