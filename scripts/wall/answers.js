/**
 * Reads an answer the way a person could: the words of a page, a spreadsheet, a
 * zip or a PDF, the file's name and every header. Then says who is in it.
 */
"use strict";

const zlib = require("zlib");
const { PEOPLE, hiddenFrom, IDENTITY } = require("./people");
const { isAboutPeople } = require("./fill");

/** The files inside a zip (a spreadsheet and a Word file are zips too), as text. */
function unzip(buf) {
  const out = [];
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) return "";
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n -= 1) {
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(from, from + size);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    out.push(name, data.subarray(0, 4).toString("latin1") === "PK\u0003\u0004" ? unzip(data) : data.toString("utf8"));
    at += 46 + nameLen + extra;
  }
  return out.join("\n");
}

async function pdfText(buf) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: new Uint8Array(buf), useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const { items } = await (await doc.getPage(i)).getTextContent();
    pages.push(items.map((x) => x.str || "").join(" "));
  }
  await doc.destroy();
  return pages.join("\n");
}

/** Everything readable in an answer, as one text. */
async function textOf(res) {
  const { PAPER } = require("./app");
  const head = Object.entries(res.headers).map(([k, v]) => `${k}: ${v}`).join("\n");
  const b = res.body;
  const start = b.subarray(0, 10).toString("latin1");
  let words;
  try {
    if (start.startsWith("PK\u0003\u0004")) words = unzip(b);
    else if (start.startsWith("\u001f\u008b")) words = zlib.gunzipSync(b).toString("utf8");
    else if (start.startsWith("%PDF-") && !start.startsWith(PAPER.trim())) words = await pdfText(b);
    else words = b.toString("utf8");
  } catch (err) {
    return { text: head, unread: err.message };
  }
  // A header and an address in a link carry names percent-encoded.
  let decoded = "";
  if (/%[0-9A-F]{2}/i.test(head)) try { decoded = decodeURIComponent(head.replace(/%(?![0-9A-Fa-f]{2})/g, "%25")); } catch { /* @silent:parse the plain header is searched as it is */ }
  return { text: `${head}\n${decoded}\n${words}` };
}

const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const digits = (s) => s.replace(/\D/g, "");

/** A search built once for a reader: what the wall must keep from them. */
class Lookout {
  constructor(reader, ledger) {
    this.reader = reader;
    this.ledger = ledger;
    this.words = new Map();
    this.numbers = new Map();
    this.phones = new Map();
    for (const p of PEOPLE) {
      for (const f of hiddenFrom(reader, p)) {
        const hit = { who: p.key, kind: f.kind };
        if (f.kind === "salary") this.numbers.set(digits(f.text), hit);
        else if (f.kind === "phone") this.phones.set(digits(f.text).slice(-9), hit);
        else this.words.set(f.text.toLowerCase(), hit);
      }
    }
    this.behind = reader.is_ceo ? null : reader.side === "a" ? "b" : "a";
    const all = [...this.words.keys()].sort((x, y) => y.length - x.length).map(quote).join("|");
    this.wordRe = all ? new RegExp(all, "gi") : null;
    this.ceoIds = new Set(PEOPLE.filter((p) => p.is_ceo).flatMap((p) => [p.employee_id, p.user_id]));
  }

  /** [{ who, kind, seen }], one per fact. `kind: "id only"` names nobody and is kept apart. */
  findings(text, typed = "") {
    if (!this.behind) return [];
    const out = new Map();
    // A word the reader typed and got back tells them nothing.
    const own = typed.toLowerCase();
    const add = (h, seen, index) => {
      if (own && own.includes(seen.toLowerCase())) return;
      const key = `${h.who}|${h.kind}`;
      if (!out.has(key)) out.set(key, { ...h, seen, near: text.slice(Math.max(0, index - 60), index + seen.length + 20).replace(/\s+/g, " ") });
    };
    if (this.wordRe) for (const m of text.matchAll(this.wordRe)) add(this.words.get(m[0].toLowerCase()), m[0], m.index);
    // Rows about people, and what they wrote to each other.
    for (const m of text.matchAll(/wx([abm])_([a-z0-9_]+?)_(\d+)(?![a-z0-9_])/gi)) {
      const table = m[2].toLowerCase();
      if (m[1].toLowerCase() === this.behind && isAboutPeople(table)) add({ who: `company ${this.behind.toUpperCase()}`, kind: `words of ${tableOf(table, this.ledger)}` }, m[0], m.index);
    }
    for (const m of text.matchAll(/\d{1,3}(?:[ \u00a0\u202f.,'’]\d{3})+|\d{6,}/g)) {
      const n = digits(m[0]);
      const pay = this.numbers.get(n);
      if (pay) add(pay, m[0], m.index);
      const amount = this.ledger.amounts.get(n);
      if (amount && amount.side === this.behind) add({ who: `company ${this.behind.toUpperCase()}`, kind: `amount of ${amount.table}.${amount.col}` }, m[0], m.index);
    }
    for (const m of text.matchAll(/\+?\d[\d ().\u00a0-]{7,}\d/g)) {
      const hit = this.phones.get(digits(m[0]).slice(-9));
      if (hit) add(hit, m[0], m.index);
    }
    for (const m of text.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)) {
      const id = m[0].toLowerCase();
      const known = this.ledger.ids.get(id);
      if (known && known.side === this.behind && !this.ceoIds.has(id)) add({ who: known.key, kind: "id only" }, m[0], m.index);
    }
    return [...out.values()];
  }
}

/** `hr_query_body` is table hr_query, column body: the longest table that fits. */
function tableOf(name, ledger) {
  if (!ledger.tables) return name;
  const parts = name.split("_");
  for (let i = parts.length; i > 0; i -= 1) {
    const t = parts.slice(0, i).join("_");
    if (ledger.tables.has(t)) return t;
  }
  return name;
}

module.exports = { textOf, unzip, Lookout, IDENTITY };
