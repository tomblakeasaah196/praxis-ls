/**
 * Which numbers a purge hands back (PRG-02), for every paper that has one.
 *
 * THE RULE. A number is free again only when it is the LAST one given in its
 * series, counting down while the next one below is also being purged. Any
 * other number stays a gap, and the gap is recorded (Q21).
 *
 * WHICH COUNTER. A paper keeps its number, never the counter it came from, and
 * the counter cannot be guessed from the paper alone:
 *
 *   - the year is the paper's own (a delivery note made in December for a
 *     delivery in January is in January's series);
 *   - a payment request and a purchase request carry no company;
 *   - a client with no company took its code from the first company;
 *   - a client's or supplier's paper is counted in `doc_sequence` when they had
 *     a company THAT DAY, and in `party_document_sequence` when they had none.
 *
 * So the counters are read instead: every counter of the series is printed as
 * its number would read today (numbering.schemeFor and formatNumber, so a
 * tenant's own prefix, padding and reset hold), and the one whose last number
 * IS this paper's number is its counter. A paper that names its company is
 * matched to that company's counters only. When two counters could have given
 * the number, or another record still carries it, nothing is handed back: a gap
 * is harmless, the same number on two papers is not.
 *
 * TWO PAPERS, ONE COUNTER. A payment request and a cash advance share one, and
 * so do a bank reconciliation and a cash count. The counter's last number is
 * the highest either of them was given, so nothing more is needed.
 */
"use strict";

const numbering = require("../../documents/numbering.service");
const catalogue = require("./catalogue");

const byType = (r) => ({ FINAL: "MOD-51", CREDIT_NOTE: "MOD-51-CN", PROFORMA: "MOD-50" }[r.type] || null);

/**
 * Where each paper's number is and which series gave it. `col` is the column a
 * person reads the number from. `entity: false`: the row's company (if any) is
 * not proof of the counter's, so any counter of the series may hold it.
 * `party`: the second table a client's or supplier's paper may be counted in.
 * `highest`: no counter at all, the next one is the highest plus one.
 */
const NUMBERED = {
  invoice: { col: "doc_number", series: byType },
  company_letter: { col: "doc_number", series: (r) => (r.kind === "DUNNING_LETTER" ? "MOD-52-REL" : "MOD-09-AUT") },
  deposit_invoice: { col: "doc_number", series: "MOD-50-DI" },
  quotation: { col: "doc_number", series: "MOD-27" },
  costing: { col: "doc_number", series: "MOD-46", viaFile: true },
  client_master: { col: "ref", series: "MOD-03", entity: false },
  supplier_master: { col: "ref", series: "MOD-04", entity: false },
  transit_order: { col: "ot_number", series: "MOD-30" },
  delivery_note: { col: "doc_number", series: "MOD-32" },
  quote_request: { col: "public_ref", series: "MOD-20-INTAKE", entity: false },
  hr_contract: { col: "doc_number", series: "MOD-12" },
  purchase_request: { col: "doc_number", series: "MOD-62", entity: false },
  purchase_order: { col: "doc_number", series: "MOD-60" },
  goods_received_note: { col: "doc_number", series: "MOD-33" },
  supplier_invoice: { col: "doc_number", series: "MOD-61" },
  cash_request: { col: "doc_number", series: "MOD-49", entity: false },
  regie_advance: { col: "doc_number", series: "MOD-49" },
  salary_advance_request: { col: "doc_number", series: "MOD-17-ADV" },
  treasury_transfer: { col: "doc_number", series: "MOD-82" },
  debt_engagement: { col: "doc_number", series: "MOD-53" },
  reconciliation: { col: "doc_number", series: "MOD-09" },
  cash_count: { col: "doc_number", series: "MOD-09" },
  client_document: { col: "document_number", series: "MOD-03-DOC", entity: false, party: "client" },
  supplier_document: { col: "document_number", series: "MOD-04-DOC", entity: false, party: "supplier" },
  entity_document: { col: "document_number", series: "MOD-01-DOC" },
  client_application: { col: "ref", highest: /^(AO-\d{4}-)(\d+)$/ },
};

const FREED = "The last number issued in its series: the next document reuses it.";
const LATER = "Later numbers were already issued, so this number stays unused and the gap is recorded.";
const UNKNOWN = "Its series could not be identified, so the number is kept as a gap.";
const SHARED = "Another record carries the same number, so it is not handed out again.";

/** The number a row carries, or null. For its label as much as for its counter. */
function numberOf(table, row) {
  const f = NUMBERED[table];
  return (f && row[f.col]) || null;
}

/**
 * The numbered papers of a plan, each with what is needed to find its counter.
 * @param nodes  the plan's nodes, with their rows
 */
async function numbered(c, nodes) {
  const files = new Map();
  const list = [...nodes];
  for (const n of list) if (n.table === "dossier") files.set(n.id, n.row.entity_id);
  const missing = list.filter((n) => NUMBERED[n.table] && NUMBERED[n.table].viaFile && !files.has(n.row.dossier_id)).map((n) => n.row.dossier_id);
  if (missing.length) {
    const { rows } = await c.query("SELECT dossier_id, entity_id FROM dossier WHERE dossier_id = ANY($1::uuid[])", [missing]);
    for (const r of rows) files.set(r.dossier_id, r.entity_id);
  }
  const out = [];
  for (const n of list) {
    const f = NUMBERED[n.table];
    const number = numberOf(n.table, n.row);
    if (!number) continue;
    out.push({
      key: n.key, table: n.table, what: n.what, number: String(number),
      moduleKey: typeof f.series === "function" ? f.series(n.row) : f.series || null,
      entityId: f.viaFile ? files.get(n.row.dossier_id) || null : n.row.entity_id || null,
      anyEntity: f.entity === false, party: f.party || null, highest: !!f.highest,
    });
  }
  return out;
}

/**
 * Which of the numbers are freed, and which counters step back.
 *
 * @param docs  what `numbered` returned, or [{ key, what, number, moduleKey, entityId }]
 * @param lock  hold the counters until the transaction ends (the run, not the preview)
 * @returns     [{ key, what, number, outcome: 'freed'|'gap', reason, module_key, entity_id, year?, seq? }]
 *              plus `.updates` (non-enumerable): the counters to step back
 */
async function planNumbers(c, docs, { lock }) {
  const updates = [];
  const answer = new Map(); // doc -> { outcome, reason, year, seq }
  const say = (d, outcome, reason, more = {}) => answer.set(d, { outcome, reason, ...more });

  for (const d of docs) if (!d.highest && !d.moduleKey) say(d, "gap", UNKNOWN);
  await planHighest(c, docs.filter((d) => d.highest), say);

  const series = new Map();
  for (const d of docs) {
    if (d.highest || !d.moduleKey) continue;
    if (!series.has(d.moduleKey)) series.set(d.moduleKey, []);
    series.get(d.moduleKey).push(d);
  }
  for (const [moduleKey, all] of series) {
    const held = await heldByOthers(c, docs, all.filter((d) => d.anyEntity || !d.entityId));
    const counters = await countersOf(c, moduleKey, all, lock);
    // Each counter counted down on its own, through the numbers this purge removes.
    const runs = [];
    for (const k of counters) {
      const cfg = await numbering.schemeFor(c, moduleKey, k.entityId);
      const mine = new Map();
      for (const d of all) {
        if (held.has(d)) continue;
        // A paper that names its company came from that company's counter.
        if (!d.anyEntity && d.entityId && k.entityId !== d.entityId) continue;
        if (k.party && d.party !== k.party) continue;
        const other = mine.get(d.number);
        if (!other || (d.entityId && d.entityId === k.entityId)) mine.set(d.number, d);
      }
      const took = [];
      let seq = k.seq;
      while (seq > 0) {
        const d = mine.get(numbering.formatNumber(cfg, { year: k.year, seq }));
        if (!d) break;
        took.push({ d, seq });
        seq -= 1;
      }
      if (took.length) runs.push({ k, took });
    }
    // The paper's own company first, where two counters read the same number.
    const claims = new Map();
    for (const r of runs) for (const t of r.took) claims.set(t.d, [...(claims.get(t.d) || []), r]);
    const owner = new Map();
    for (const [d, rs] of claims) {
      const own = rs.filter((r) => d.entityId && r.k.entityId === d.entityId);
      owner.set(d, rs.length === 1 ? rs[0] : own.length === 1 ? own[0] : null);
    }
    for (const r of runs) {
      let to = r.k.seq;
      for (const t of r.took) {
        if (owner.get(t.d) !== r) break;
        say(t.d, "freed", FREED, { year: r.k.year, seq: t.seq });
        to = t.seq - 1;
      }
      if (to !== r.k.seq) updates.push({ ...(r.k.party ? { partyKind: r.k.party } : { moduleKey, entityId: r.k.entityId }), year: r.k.year, from: r.k.seq, to });
    }
    for (const d of all) {
      if (answer.has(d)) continue;
      say(d, "gap", held.has(d) ? SHARED : claims.has(d) || !counters.length ? UNKNOWN : LATER);
    }
  }

  const out = docs.map((d) => ({
    key: d.key, what: d.what, number: d.number, module_key: d.moduleKey || null, entity_id: d.entityId || null, ...answer.get(d),
  }));
  Object.defineProperty(out, "updates", { value: updates, enumerable: false });
  return out;
}

/** Every counter of a series: each company's, and a party's own when its papers have one. */
async function countersOf(c, moduleKey, docs, lock) {
  const hold = lock ? " FOR UPDATE" : "";
  const { rows } = await c.query(`SELECT entity_id, year, seq FROM doc_sequence WHERE module_key = $1${hold}`, [moduleKey]);
  const out = rows.map((r) => ({ entityId: r.entity_id, year: r.year, seq: Number(r.seq) }));
  const party = (docs.find((d) => d.party) || {}).party;
  if (party) {
    const { rows: own } = await c.query(`SELECT year, seq FROM party_document_sequence WHERE party_kind = $1${hold}`, [party]);
    out.push(...own.map((r) => ({ party, entityId: null, year: r.year, seq: Number(r.seq) })));
  }
  return out;
}

/** The papers whose number another record, one that stays, also carries. */
async function heldByOthers(c, docs, unsure) {
  const going = new Set(docs.map((d) => d.key));
  const out = new Set();
  if (!unsure.length) return out;
  // Papers that share a counter share its numbers too.
  const tables = Object.keys(NUMBERED).filter((t) => unsure.some((d) => d.table === t || NUMBERED[t].series === d.moduleKey));
  for (const table of tables) {
    const pk = await pkOf(c, table);
    if (!pk) continue;
    const col = catalogue.ident(NUMBERED[table].col);
    const { rows } = await c.query(
      `SELECT ${catalogue.ident(pk)} AS id, ${col} AS number FROM ${catalogue.ident(table)} WHERE ${col} = ANY($1::text[])`,
      [unsure.map((d) => d.number)],
    );
    for (const r of rows) {
      if (going.has(`${table}:${r.id}`)) continue;
      for (const d of unsure) if (d.number === String(r.number)) out.add(d);
    }
  }
  return out;
}

/** The table's key column, or null where this organisation has no such table yet. */
async function pkOf(c, table) {
  const { rows } = await c.query(
    `SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indisprimary AND i.indrelid = to_regclass($1)`,
    [table],
  );
  return rows[0] ? rows[0].attname : null;
}

/** Papers with no counter: the next one is the highest plus one, so the highest is free as soon as it is gone. */
async function planHighest(c, docs, say) {
  const going = new Set(docs.map((d) => d.key));
  for (const d of docs) {
    const { col, highest } = NUMBERED[d.table];
    const m = highest.exec(d.number);
    if (!m) {
      say(d, "gap", UNKNOWN);
      continue;
    }
    const { rows } = await c.query(
      `SELECT ${catalogue.ident(await pkOf(c, d.table))} AS id, ${catalogue.ident(col)} AS number FROM ${catalogue.ident(d.table)}
        WHERE ${catalogue.ident(col)} LIKE $1`,
      [`${m[1]}%`],
    );
    const later = rows.some((r) => {
      const o = highest.exec(String(r.number));
      return o && !going.has(`${d.table}:${r.id}`) && Number(o[2]) >= Number(m[2]);
    });
    say(d, later ? "gap" : "freed", later ? LATER : FREED);
  }
}

/** Step the counters back. Inside the purge's transaction, with the rows locked by planNumbers. */
async function apply(c, updates) {
  for (const u of updates) {
    if (u.partyKind) {
      await c.query("UPDATE party_document_sequence SET seq = $4 WHERE party_kind = $1 AND year = $2 AND seq = $3", [u.partyKind, u.year, u.from, u.to]);
    } else {
      await c.query("UPDATE doc_sequence SET seq = $5 WHERE module_key = $1 AND entity_id = $2 AND year = $3 AND seq = $4", [u.moduleKey, u.entityId, u.year, u.from, u.to]);
    }
  }
}

module.exports = { NUMBERED, numberOf, numbered, planNumbers, apply };
