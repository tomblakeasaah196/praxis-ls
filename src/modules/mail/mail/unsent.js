/**
 * Is this an email, or something somebody is still writing? (MAI-33)
 *
 * Outlook saves an unfinished email to the server's Drafts folder every few
 * minutes, each time as a new message under a new Message-ID. The sync stored
 * every version as an email of its own, so a conversation showed emails that
 * were never sent, and the answer clock counted them as the answer.
 *
 * A draft is told by what the SERVER says about it, in this order:
 *
 *   1. the folder: everything in Drafts is a draft, nothing in Sent is one;
 *   2. a `Received` header: a mail server delivered it, so it is an email
 *      whatever else is odd about it;
 *   3. the draft flag (IMAP `\Draft`, Outlook `isDraft`, Gmail's DRAFT label);
 *   4. last, and never in the Inbox: nobody is named as the sender and no
 *      server ever handled it. That is a draft thrown away in a program that
 *      does not keep the flag. A missing sender alone is not enough: an email
 *      whose sender Praxis could not read (sender.js) has a `Received` header.
 *
 * PURE. The providers hand in what they parsed.
 */
"use strict";

const { headerValue } = require("./threading");

/** A header, from mailparser's Map, Gmail's `[{ name, value }]` list, or a plain object. */
function header(headers, name) {
  if (Array.isArray(headers)) {
    const hit = headers.find((h) => h && String(h.name).toLowerCase() === name.toLowerCase());
    return hit && hit.value !== undefined && hit.value !== null ? String(hit.value).trim() || null : null;
  }
  return headerValue(headers, name);
}

/** Only an adapter that hands over the headers can say one is absent. */
const hasHeaders = (headers) => Boolean(headers)
  && (Array.isArray(headers) ? headers.length > 0 : (headers.size || Object.keys(headers).length) > 0);

/**
 * @param {object} m      the normalized message
 * @param {string} folder the canonical folder it is in
 */
function isUnsentDraft(m = {}, folder = "INBOX") {
  if (folder === "DRAFTS") return true;
  if (folder === "SENT") return false;
  if (header(m.headers, "received")) return false;
  if (m.isDraft === true) return true;
  return folder !== "INBOX" && !m.from && hasHeaders(m.headers);
}

/**
 * The program a draft was written in, by the name people know it by, or null
 * when the headers do not say. Shown as "Written in Outlook"; without it the
 * draft is simply "Written outside Praxis".
 */
const PROGRAMS = [
  [/thunderbird/i, "Thunderbird"],
  [/outlook/i, "Outlook"],
  [/apple mail|iphone mail|ipad mail/i, "Apple Mail"],
  [/zoho/i, "Zoho Mail"],
  [/roundcube/i, "Roundcube"],
  [/evolution/i, "Evolution"],
];
function writtenIn(headers) {
  const said = [header(headers, "x-mailer"), header(headers, "user-agent")].filter(Boolean).join(" ");
  const hit = said && PROGRAMS.find(([like]) => like.test(said));
  return hit ? hit[1] : null;
}

/** What each program wraps its own signature in, so Praxis does not add a second one under it. */
const SIGNATURE_MARKS = /_MailAutoSig|id=["']?(?:x_)*Signature|class=["']?[^"'>]{0,80}(?:gmail_signature|moz-signature)|AppleMailSignature|data-smartmail=["']?gmail_signature|zmail_signature/i;
const hasOwnSignature = (html) => SIGNATURE_MARKS.test(String(html || ""));

/**
 * Are these two saves of ONE draft? Outlook gives every save a new Message-ID,
 * so the id cannot say. What stays the same is the provider's own name for the
 * draft where it has one, and Outlook's Thread-Index, which is made when the
 * draft is started and is different for two drafts answering the same email.
 */
function sameDraft(a = {}, b = {}) {
  if (a.draft_ref && b.draft_ref) return a.draft_ref === b.draft_ref;
  return Boolean(a.thread_index && b.thread_index && a.thread_index === b.thread_index);
}

module.exports = { isUnsentDraft, writtenIn, hasOwnSignature, sameDraft, header };
