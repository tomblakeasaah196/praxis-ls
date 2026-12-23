/**
 * Binding signals — PURE. What a message says it is about, and whether that is
 * certain enough to link the conversation without asking (`certain`, below).
 *
 * Scan order: subject, first 4 KB of body, attachment filenames. Quoted history
 * last and at reduced confidence — a reference inside a forwarded chain often
 * belongs to a different shipment.
 */
"use strict";

const QUOTE_MARKERS = /^(>+\s|On .+ wrote:|Le .+ a écrit)/im;

/**
 * ISO 6346 check digit. An unvalidated 11-character token matches all sorts of
 * things; the check digit removes essentially all false positives.
 *
 * Letters map A=10 … skipping multiples of 11. Weight = 2^position.
 * Check digit = sum % 11, with 10 written as 0.
 */
function iso6346Valid(raw) {
  const s = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z]{4}\d{7}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = s[i];
    let n;
    if (ch >= "0" && ch <= "9") n = ch.charCodeAt(0) - 48;
    else {
      n = ch.charCodeAt(0) - 65 + 10;
      if (n >= 11) n += 1;
      if (n >= 22) n += 1;
      if (n >= 33) n += 1;
    }
    sum += n * (2 ** i);
  }
  const check = sum % 11 % 10;
  return check === Number(s[10]);
}

/** A number without its punctuation: how two spellings of one number are compared. */
const plain = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * The document numbers a text may be quoting, one list per word, longest first:
 * `Re:SLAS-SQ-2026-0004` gives SLAS-SQ-2026-0004, then SQ-2026-0004, then
 * 2026-0004. `from` and `to` say which parts of the word each one covers.
 *
 * Longest first, because a number is the whole number. The pattern this
 * replaces (`XX-2026-0004`) read the end of every number that carries a company
 * prefix, so no such number was ever recognised.
 *
 * Any punctuation joins the parts: a company chooses its separator, `/` and none
 * at all included, and a file name turns a `/` into something else. That is why
 * numbers are compared `plain`. Links are left out: they are full of digits and
 * none of them is a reference somebody typed.
 */
function referencesIn(text) {
  const out = [];
  for (const word of String(text || "").toUpperCase().replace(/HTTPS?:\/\/\S+/g, " ").split(/\s+/)) {
    const parts = [...word.matchAll(/[A-Z0-9]+/g)].slice(0, 12).map((m) => ({ text: m[0], at: m.index }));
    const found = [];
    for (let size = parts.length; size >= 1; size -= 1) {
      for (let from = 0; from + size <= parts.length; from += 1) {
        const last = parts[from + size - 1];
        const whole = word.slice(parts[from].at, last.at + last.text.length);
        const isNumber = size > 1 ? /^\d{2,}$/.test(last.text) : /^[A-Z][A-Z0-9]*\d{4,}$/.test(whole);
        if (isNumber) found.push({ text: whole, from, to: from + size });
      }
    }
    if (found.length) out.push(found);
  }
  return out;
}

/** Container numbers whose check digit is right. */
const containersIn = (text) =>
  [...new Set(String(text || "").toUpperCase().match(/\b[A-Z]{4}\d{7}\b/g) || [])].filter(iso6346Valid);

/**
 * What could be a bill of lading or an air waybill: a word of eight characters
 * or more with a digit in it, and `123-4567 8901`, which people type in two.
 */
function waybillsIn(text) {
  const s = String(text || "");
  const words = s.split(/[\s,;:()[\]"']+/).map(plain).filter((w) => w.length >= 8 && w.length <= 35 && /\d/.test(w));
  const awbs = (s.match(/\b\d{3}[- ]?\d{4} ?\d{4}\b/g) || []).map(plain);
  return [...new Set([...awbs, ...words])];
}

function splitQuoted(text) {
  const lines = String(text || "").split(/\r?\n/);
  const head = [];
  const quoted = [];
  let inQuote = false;
  for (const line of lines) {
    if (QUOTE_MARKERS.test(line) || /^>/.test(line)) inQuote = true;
    (inQuote ? quoted : head).push(line);
  }
  return { head: head.join("\n"), quoted: quoted.join("\n") };
}

/**
 * @param {object} message { subject, body_text, from_address, addresses[], filenames[] }
 *                         `addresses`: the outside people on it, when that is not just the sender
 * @param {object} world   { dossiers, invoices, pos, quotes, contacts, domains, existingBinding }
 * @returns {Array<{signal, entity_ref, entity_label, matched_text, confidence}>}
 */
function extract(message = {}, world = {}) {
  const subject = String(message.subject || "");
  const body = String(message.body_text || "").slice(0, 4096);
  const { head, quoted } = splitQuoted(body);
  const filenames = (message.filenames || []).join(" ");

  const out = [];
  const seen = new Set();
  const add = (s) => {
    const key = `${s.signal}|${s.entity_ref}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };

  if (world.existingBinding) {
    add({
      signal: "THREAD_HISTORY",
      entity_ref: world.existingBinding.entity_ref,
      entity_label: world.existingBinding.entity_label || null,
      matched_text: null,
      confidence: 0.99,
    });
  }

  const same = (a, b) => a && plain(a) === b;
  const scan = (text, confMul) => {
    for (const candidates of referencesIn(text)) {
      // Two numbers can share a word (`A-0004/A-0005`): the part of it that one
      // has used is not read again as the end of another.
      const used = [];
      for (const { text: r, from, to } of candidates) {
        if (used.some((u) => from < u.to && to > u.from)) continue;
        const key = plain(r);
        const d = (world.dossiers || []).find((x) => same(x.ref, key));
        const inv = (world.invoices || []).find((x) => same(x.doc_number, key));
        const po = (world.pos || []).find((x) => same(x.doc_number, key));
        const q = (world.quotes || []).find((x) => same(x.doc_number, key));
        if (d) add({ signal: "DOSSIER_REF", entity_ref: `dossier:${d.dossier_id}`, entity_label: d.ref, matched_text: r, confidence: round(0.97 * confMul), party_ref: d.party_ref || null });
        if (inv) add({ signal: "INVOICE_REF", entity_ref: inv.entity_ref || `invoice:${inv.invoice_id}`, entity_label: inv.label || inv.doc_number, matched_text: r, confidence: round(0.95 * confMul) });
        if (po) add({ signal: "PO_REF", entity_ref: `po:${po.po_id}`, entity_label: po.doc_number, matched_text: r, confidence: round(0.95 * confMul) });
        if (q) add({ signal: "QUOTE_REF", entity_ref: q.entity_ref || `quotation:${q.quotation_id}`, entity_label: q.label || q.doc_number, matched_text: r, confidence: round(0.92 * confMul) });
        if (d || inv || po || q) used.push({ from, to });
      }
    }
    for (const w of waybillsIn(text)) {
      const d = (world.dossiers || []).find((x) => x.bl_awb && plain(x.bl_awb) === w);
      if (d) add({ signal: "BL_AWB_NO", entity_ref: `dossier:${d.dossier_id}`, entity_label: d.ref, matched_text: w, confidence: round(0.88 * confMul), party_ref: d.party_ref || null });
    }
    for (const t of containersIn(text)) {
      const d = (world.dossiers || []).find((x) => [x.container_no, ...(x.containers || [])].some((c) => c && plain(c) === t));
      if (d) add({ signal: "CONTAINER_NO", entity_ref: `dossier:${d.dossier_id}`, entity_label: d.ref, matched_text: t, confidence: round(0.90 * confMul), party_ref: d.party_ref || null });
    }
  };

  scan(subject, 1);
  scan(head, 1);
  scan(filenames, 1);
  scan(quoted, 0.6);

  // Every party the address belongs to, not the first one: two are a question
  // for a person, and picking one of them silently is the wrong answer.
  const addresses = (message.addresses || [message.from_address]).map((x) => String(x || "").toLowerCase()).filter(Boolean);
  for (const c of world.contacts || []) {
    const email = String(c.email || "").toLowerCase();
    if (!addresses.includes(email)) continue;
    add({ signal: "SENDER_ADDRESS", entity_ref: c.entity_ref, entity_label: c.label || email, matched_text: email, confidence: 0.85 });
  }
  const domains = addresses.map((x) => x.split("@")[1]).filter(Boolean);
  for (const d of world.domains || []) {
    if (!domains.includes(d.domain)) continue;
    add({ signal: "SENDER_DOMAIN", entity_ref: d.entity_ref, entity_label: d.label || d.domain, matched_text: d.domain, confidence: 0.55 });
  }

  return out.sort((a, b) => b.confidence - a.confidence);
}

const PARTY = /^(client|lead):/;
/** Signals read off the words of the message: a number is a stronger claim than a sender. */
const NUMBERS = new Set(["DOSSIER_REF", "INVOICE_REF", "PO_REF", "QUOTE_REF", "CONTAINER_NO", "BL_AWB_NO"]);

/**
 * The one record a message is certainly about, or null (LED-02, owner 23/12/2026:
 * "attached automatically when it is certain, and the app asks when several match").
 *
 *   1. The numbers it quotes, outside the quoted history, all lead to one record.
 *   2. No number, and the address belongs to exactly one client or lead.
 *
 * A file beats its own client: an email quoting a file number and that client's
 * invoice is about the file. When the number is one client's and the address is
 * another's, that is two answers, so a person chooses. A company DOMAIN stays a
 * suggestion, since a colleague of a contact may be writing about something
 * else. So does a supplier's address: a carrier writes about every file it carries.
 */
function certain(suggestions = []) {
  const people = suggestions.filter((s) => s.signal === "SENDER_ADDRESS" && PARTY.test(s.entity_ref));
  const writers = [...new Set(people.map((s) => s.entity_ref))];

  const quoted = suggestions.filter((s) => NUMBERS.has(s.signal) && s.confidence >= 0.85);
  if (quoted.length) {
    const parties = new Set(quoted.map((s) => s.party_ref).filter(Boolean));
    const refs = [...new Set(quoted.map((s) => s.entity_ref))].filter((r) => !parties.has(r));
    if (refs.length !== 1) return null;
    const about = quoted.find((s) => s.entity_ref === refs[0]);
    const owner = about.party_ref || (PARTY.test(about.entity_ref) ? about.entity_ref : null);
    return owner && writers.length && !writers.includes(owner) ? null : about;
  }

  // A supplier's address beside a client's is still a question: whose mail is it?
  const everyone = suggestions.filter((s) => s.signal === "SENDER_ADDRESS");
  return writers.length === 1 && everyone.every((s) => s.entity_ref === writers[0]) ? people[0] : null;
}

function round(n) {
  return Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
}

module.exports = { extract, certain, plain, referencesIn, containersIn, waybillsIn, iso6346Valid, splitQuoted };
