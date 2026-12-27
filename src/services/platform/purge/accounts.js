/**
 * The accounts (Q21, step 4 of plan.js): the journal entries the purged papers
 * posted go with them, with any reversal of them, and only while their period
 * is OPEN.
 *
 * An entry belongs to a paper that carries its id (`entry_id`) or that it names
 * as its source. An invoice's entry is the sale itself. Any other paper's entry
 * that touches a cash or bank account is money that moved, and a purge never
 * undoes money: it refuses, and says which paper.
 */
"use strict";

const catalogue = require("./catalogue");
const links = require("./links");
const { REF_ID } = require("./traces");

/**
 * Add the entries of these rows to the plan.
 * @param h  the plan being built (plan.js)
 */
async function entriesOf(c, h, fresh) {
  const docs = fresh.filter((n) => n.phase === "doc" && links.isUuid(n.id));
  if (!docs.length || !h.cat.pkOf("journal_entry")) return;
  const columns = h.cat.referencing("journal_entry").filter((fk) => fk.child_table !== "journal_entry" && fk.child_table !== "journal_line");
  const carried = new Map(); // entry id -> the row that carries it
  for (const n of docs) for (const fk of columns) if (fk.child_table === n.table && n.row[fk.child_col]) carried.set(n.row[fk.child_col], n.key);
  const { rows } = await c.query(
    `SELECT * FROM journal_entry WHERE entry_id = ANY($1::uuid[]) OR ${REF_ID("source_doc_ref")} = ANY($2::text[]) ORDER BY created_at`,
    [[...carried.keys()], docs.map((n) => n.id)],
  );
  const found = [];
  for (const e of rows) {
    // A cost of the file carries the entry of the payment that made it. When
    // that payment's paper stays, so does its entry.
    const source = links.idIn(e.source_doc_ref);
    if (source && !h.gone(source) && (await h.files.filedElsewhere(e.source_doc_ref)) === true) continue;
    const parent = carried.get(e.entry_id) || h.ownerOf(links.idIn(e.source_doc_ref));
    const node = h.addNode("journal_entry", "entry_id", e, { via: "journal", phase: "journal", parent });
    if (node) found.push(node);
  }
  const others = found.filter((n) => (h.nodes.get(n.parent) || {}).table !== "invoice");
  if (others.length) {
    const { rows: money } = await c.query("SELECT DISTINCT entry_id FROM journal_line WHERE entry_id = ANY($1::uuid[]) AND account_code LIKE '5%'", [others.map((n) => n.id)]);
    for (const m of money) {
      const n = others.find((x) => x.id === m.entry_id);
      h.block("paid", `${h.nameOf(n.parent)} moved money: journal entry #${n.row.entry_no} touches a cash or bank account. ${h.undo(n.parent)}`, { node: n.parent });
    }
  }

  // The customer advance an invoice consumed when it was posted is money
  // received: the purge cannot give it back to the advance (no allocation row
  // records which invoice used which advance), so it refuses.
  for (const n of docs) {
    if (n.table !== "invoice") continue;
    const sale = rows.find((e) => e.entry_id === n.row.entry_id);
    if (!sale || !sale.source_doc_ref) continue;
    const { rows: adv } = await c.query(
      `SELECT entry_id FROM journal_entry
        WHERE source_doc_ref = $1 AND entity_id = $2 AND entry_date = $3
          AND description = 'Apply customer advance to invoice' LIMIT 1`,
      [sale.source_doc_ref, sale.entity_id, sale.entry_date],
    );
    if (adv.length) h.block("payment", `${h.nameOf(n.key)} used a customer advance when it was posted. Reverse it in the app first.`, { node: n.key, table: "advance" });
  }
}

/** Reversals of the entries found go with them, whatever reversed them. */
async function reversals(c, h) {
  for (let pass = 0; pass < 5; pass += 1) {
    const ids = [...h.nodes.values()].filter((n) => n.table === "journal_entry").map((n) => n.id);
    if (!ids.length) return;
    const { rows } = await c.query("SELECT * FROM journal_entry WHERE corrects_entry_id = ANY($1::uuid[])", [ids]);
    const fresh = rows.filter((r) => !h.taken(h.key("journal_entry", r.entry_id)));
    if (!fresh.length) return;
    for (const e of fresh) h.addNode("journal_entry", "entry_id", e, { via: "journal", phase: "journal", parent: h.key("journal_entry", e.corrects_entry_id) });
  }
}

/** The entries as the preview lists them, refusing any that is not in an OPEN period. */
async function listed(c, h) {
  const entries = [...h.nodes.values()].filter((n) => n.table === "journal_entry");
  if (!entries.length) return [];
  const { rows: periods } = await c.query(
    `SELECT p.period_id, p.code, p.status, j.code AS journal_code, je.entry_id
       FROM journal_entry je
       JOIN accounting_period p ON p.period_id = je.period_id
       JOIN journal j ON j.journal_id = je.journal_id
      WHERE je.entry_id = ANY($1::uuid[])`,
    [entries.map((n) => n.id)],
  );
  const byEntry = new Map(periods.map((p) => [p.entry_id, p]));
  return entries.map((n) => {
    const p = byEntry.get(n.id) || {};
    if (n.row.status === "validated" && p.status !== "OPEN") {
      h.block("period_closed", `Journal entry ${p.journal_code || ""} #${n.row.entry_no} is in period ${p.code || "?"}, which is ${String(p.status || "missing").toLowerCase()}. Reopen the period or post a reversal instead.`, { node: n.key });
    }
    return {
      key: n.key, entry_id: n.id, entry_no: n.row.entry_no, journal: p.journal_code || null,
      period: p.code || null, period_status: p.status || null, date: n.row.entry_date,
      status: n.row.status, description: n.row.description,
    };
  });
}

/**
 * Parties: refuse what is not test data (PRG-07, the owner's rule 4). Anything
 * of the tree that is in the accounts refuses it, whatever its period.
 */
async function refusePosted(c, h, unlink, tail) {
  const ids = [];
  for (const n of h.nodes.values()) {
    if (links.isUuid(n.id)) ids.push(n.id);
    if (n.table === "journal_entry" || n.table === "journal_line") h.block("posted", `${h.nameOf(n.key)} is in the accounts. ${tail}`, { node: n.key });
    else if (n.row.entry_id) h.block("posted", `${h.nameOf(n.key)} is posted in the accounts. ${tail}`, { node: n.key });
  }
  for (const u of unlink.values()) {
    if (u.table !== "journal_line" && u.table !== "journal_entry") continue;
    h.block("posted", `${h.nodes.has(u.refers_to) ? h.nameOf(u.refers_to) : "A record"} appears in the accounts. ${tail}`, { node: u.refers_to });
  }
  if (!ids.length || !h.cat.pkOf("journal_entry")) return;
  const { rows } = await c.query(
    `SELECT entry_no, ${REF_ID("source_doc_ref")} AS id FROM ${catalogue.ident("journal_entry")}
      WHERE ${REF_ID("source_doc_ref")} = ANY($1::text[]) LIMIT 50`,
    [ids],
  );
  for (const e of rows) h.block("posted", `${h.nameOf(h.ownerOf(e.id))} is posted in the accounts (journal entry #${e.entry_no}). ${tail}`, { node: h.ownerOf(e.id) });
}

module.exports = { entriesOf, reversals, listed, refusePosted };
