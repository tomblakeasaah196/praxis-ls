/**
 * One email that was sent once and filed twice (MAI-35).
 *
 * The mail host files a copy in Sent when it sends, and Outlook uploads a copy
 * of its own a moment later. The two are one email, under two Message-IDs, so
 * Praxis stored two; in two conversations when the email answered nothing,
 * because then nothing in either copy names the other. Measured on LIVE, 29 Dec
 * 2026: 166 pairs, and in every case the client received one email, under the
 * first id.
 *
 * ── TWO DIFFERENT EMAILS ARE NEVER JOINED ───────────────────────────────────
 *
 * Joining two that are different would hide something a person sent, which is
 * worse than showing one twice. So a pair must agree on EVERY one of these: the
 * mailbox, the second it was sent, the subject, To, Cc, what it answers, its
 * files by name and by fingerprint (SHA-256), and the text, letter for letter.
 *
 * An email with no text has less to agree on. With files, every one of them,
 * pictures included, must have the same fingerprint. With none either, its two
 * ids must have been made together by one Outlook.
 *
 * What two copies of one email do NOT share, measured on the same 166: the
 * Thread-Index, and the time in Outlook's ids, which are seconds apart, and
 * were 15 hours apart once. They say nothing here, for or against.
 *
 * ── WHICH COPY STAYS: THE ONE THE CLIENT GOT ────────────────────────────────
 *
 * By evidence, best first: a colleague's mailbox received it under that id; a
 * reply names that id; the server wrote on it as it passed. Only when nothing
 * says so does the order of Outlook's own counter decide, and the first one
 * made is the one that was sent.
 *
 * PURE. No I/O.
 */
"use strict";

const { normaliseId, normaliseReferences } = require("./threading");
const { header } = require("./unsent");

/** How far apart one Outlook makes the two ids of one email. Seconds, not minutes. */
const ONE_SEND_SECONDS = 10;

/**
 * Outlook's Message-ID: `<000401dc7a11$0f3b2a10$2db17e30$@example.com>`. A
 * counter, the time it was made (a Windows FILETIME in two halves), a part that
 * is new each time, and the sender's domain or computer. Null for any other id.
 */
const OUTLOOK_ID = /^<([0-9a-f]{4})([0-9a-f]{8})\$([0-9a-f]{8})\$([0-9a-f]{8})\$@([^>\s]+)>$/i;
function parseOutlookId(id) {
  const m = OUTLOOK_ID.exec(normaliseId(id) || "");
  if (!m) return null;
  return {
    counter: parseInt(m[1], 16),
    // 100-nanosecond steps → seconds.
    madeAt: Number(BigInt(`0x${m[2]}${m[3]}`) / 10000000n),
    host: m[5].toLowerCase(),
  };
}

const plain = (v) => String(v || "").trim().toLowerCase();
const people = (v) => [...new Set([].concat(v || []).map(plain).filter(Boolean))].sort();
const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
const second = (d) => { const t = new Date(d).getTime(); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
const subjectOf = (s) => String(s || "").replace(/\s+/g, " ").trim();
/** The text without spaces and signs, which each copy lays out in its own way. */
const letters = (text) => String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The attached files: the same names, and the same fingerprints wherever both rows have them. */
function sameFiles(a, b) {
  const attached = (files) => files.filter((f) => !f.inline);
  const names = (files) => files.map((f) => plain(f.name)).sort();
  const [x, y] = [attached(a), attached(b)];
  if (!same(names(x), names(y))) return false;
  return [...new Set(names(x))].every((name) => {
    const sums = (files) => files.filter((f) => plain(f.name) === name).map((f) => f.sum).sort();
    const [p, q] = [sums(x), sums(y)];
    return [...p, ...q].some((sum) => !sum) || same(p, q);
  });
}

/** Everything that came with it, pictures included, is known and is the same. */
function sameBytes(a, b) {
  const sums = (files) => files.map((f) => f.sum).sort();
  return [...a, ...b].every((f) => f.sum) && same(sums(a), sums(b));
}

/** Two ids that one Outlook made for one press of Send. */
function madeTogether(ia, ib) {
  const a = parseOutlookId(ia);
  const b = parseOutlookId(ib);
  return Boolean(a && b && a.host === b.host && Math.abs(a.madeAt - b.madeAt) <= ONE_SEND_SECONDS);
}

/**
 * Are these two rows one email? `{ same: boolean, why }`; `why` is what the
 * decision rested on.
 *
 * A row: email_connection_id, direction, folder, sent_via, received_at,
 * subject, to_address, cc_address, message_id_header, in_reply_to,
 * references_header, body_text; `html_text`, the words of its HTML, given where
 * `body_text` may not be the whole text; and `files`, each `{ name, sum, inline }`,
 * or null when not known yet: "not compared" is no answer, and the caller asks
 * again once they are.
 */
function sameSend(a, b) {
  const no = (why) => ({ same: false, why });
  if (a.email_connection_id !== b.email_connection_id) return no("mailbox");
  for (const m of [a, b]) {
    if (m.direction !== "OUT" || m.folder !== "SENT") return no("not sent");
    // What Praxis sent itself is known by its own id, and adopted by it.
    if (m.sent_via === "PRAXIS") return no("sent from Praxis");
  }
  const ia = normaliseId(a.message_id_header);
  const ib = normaliseId(b.message_id_header);
  if (!ia || !ib || ia === ib) return no("id");
  if (second(a.received_at) === null || second(a.received_at) !== second(b.received_at)) return no("time");
  if (subjectOf(a.subject) !== subjectOf(b.subject)) return no("subject");
  if (!same(people(a.to_address), people(b.to_address)) || !same(people(a.cc_address), people(b.cc_address))) return no("recipients");
  if (normaliseId(a.in_reply_to) !== normaliseId(b.in_reply_to)
    || !same(normaliseReferences(a.references_header) || [], normaliseReferences(b.references_header) || [])) return no("answers");
  if (letters(a.body_text) !== letters(b.body_text)) return no("text");
  if (!a.files || !b.files) return { same: true, why: "not compared" };
  if (letters(a.html_text) !== letters(b.html_text)) return no("text");
  if (!sameFiles(a.files, b.files)) return no("files");
  if (letters(a.body_text) || letters(a.html_text)) return { same: true, why: "same text" };
  if (a.files.length || b.files.length) return sameBytes(a.files, b.files) ? { same: true, why: "same files" } : no("files");
  return madeTogether(ia, ib) ? { same: true, why: "ids made together" } : no("no text");
}

/** Headers a mail server adds as it takes an email in. The copy Outlook uploads has none. */
const passedThroughServer = (headers) =>
  Boolean(header(headers, "received") || header(headers, "dkim-signature") || header(headers, "x-zohomail-dkim")
    || header(headers, "x-zohomailclient") || header(headers, "x-zoho-virus-status"));

/** Above 0 when counter `x` came before `y`. It has four hex digits, and starts again from 0. */
const ahead = (x, y) => (((y - x) & 0xffff) << 16) >> 16;

/**
 * Which of the two the client got: "a" or "b", and what said so.
 *
 * `seen` counts, per Message-ID (bracketed), how many mailboxes of this company
 * `received` it and how many stored replies name it (`answered`).
 */
function delivered(a, b, seen = new Map()) {
  const of = (m) => seen.get(normaliseId(m.message_id_header)) || { received: 0, answered: 0 };
  const pick = (x, y, why) => (x === y ? null : { copy: x > y ? "a" : "b", why });
  const oa = parseOutlookId(a.message_id_header);
  const ob = parseOutlookId(b.message_id_header);
  const headers = pick(Number(passedThroughServer(a.headers)), Number(passedThroughServer(b.headers)), "server headers");
  return pick(of(a).received, of(b).received, "received")
    || pick(of(a).answered, of(b).answered, "answered")
    // A stored row has no headers any more: only when both do is a difference
    // between them worth more than Outlook's own order.
    || (a.headers && b.headers && headers)
    || (oa && ob && (pick(ahead(oa.counter, ob.counter), 0, "made first") || pick(ob.madeAt, oa.madeAt, "made first")))
    || headers
    // Nothing to tell them apart: the one stored first stays.
    || { copy: "a", why: "stored first" };
}

module.exports = { sameSend, delivered, parseOutlookId, passedThroughServer, ONE_SEND_SECONDS };
