/**
 * The impact tree (PRG-01, Q23): everything a purge would remove, unlink,
 * renumber or refuse, worked out before anything is touched.
 *
 * HOW THE TREE IS FOUND
 *
 *   1. The record the admin picked, and its CHILDREN by meaning (types.js): a
 *      costing's quotations, an operation file's costings, quotations and
 *      invoices, an invoice's credit notes. Ticked; the admin may untick one.
 *   2. RELATED records (types.js), unticked unless provably part of it.
 *   3. The WALK: from every chosen record, down every foreign key the schema
 *      declares (catalogue.js), row by row. What the key says decides the row:
 *        ON DELETE CASCADE            goes with its parent (the database does it)
 *        ON DELETE SET NULL/DEFAULT   stays, link cleared (the database does it)
 *        NO ACTION, column NOT NULL   cannot exist without its parent: goes
 *        NO ACTION, column nullable   stays, link cleared by the purge
 *      so nothing the record holds is left behind and nothing it merely
 *      mentions is destroyed.
 *   4. JOURNAL entries the documents posted (their own entry_id, and entries
 *      whose source names the document), with any reversal of them. Removed
 *      only while their period is OPEN (Q21).
 *   5. FILES: the vault rows filed under each record, and each document's PDF.
 *
 * WHAT STOPS A PURGE (blockers; the console shows them and Run stays off)
 *
 *   - money received: a receipt, an allocation, a payment proof, or a customer
 *     advance tied to anything in the tree (answered 10/12/2026: always refuse;
 *     reverse or unallocate the payment on screen first);
 *   - a journal entry in a closed or frozen period;
 *   - a row of an append-only table pointing into the tree;
 *   - a tree larger than MAX_ROWS rows (ask for it in pieces).
 *
 * WHAT IT WARNS ABOUT: a document the client already received (emailed,
 * shared by link, visible on the portal). The console asks again before Run.
 *
 * The plan carries a HASH of what it would remove. The CEO approves a plan;
 * the purge re-plans at the moment it runs and refuses when the hash differs,
 * so a record added to the file after the approval is never removed unseen.
 */
"use strict";

const crypto = require("crypto");
const { AppError } = require("../../../utils/errors");
const numbering = require("../../documents/numbering.service");
const catalogue = require("./catalogue");
const { TYPES, typeOf } = require("./types");

const MAX_ROWS = 5000;

/** Money received. A purge never removes it (answered 10/12/2026). */
const PAYMENT_TABLES = new Set(["payment_receipt", "payment_allocation", "payment_proof", "payment_proof_allocation", "advance"]);

const PAYMENT_LABEL = {
  payment_receipt: "a payment receipt",
  payment_allocation: "a payment allocated to an invoice",
  payment_proof: "a payment proof sent by the client",
  payment_proof_allocation: "a payment proof naming an invoice",
  advance: "a customer advance (money received on a proforma)",
};

/** Where a document's number comes from: module key and corporate entity. */
const NUMBERED = {
  invoice: (r) => ({ moduleKey: { FINAL: "MOD-51", CREDIT_NOTE: "MOD-51-CN", PROFORMA: "MOD-50" }[r.type] || null, entityId: r.entity_id }),
  quotation: (r) => ({ moduleKey: "MOD-27", entityId: r.entity_id }),
  costing: (r, ctx) => ({ moduleKey: "MOD-46", entityId: ctx.dossierEntity(r.dossier_id) }),
};

/** entity_ref prefixes a record's files are filed under, beyond `<table>:<id>`. */
const FILE_REFS = {
  invoice: ["final_invoice", "credit_note", "proforma", "proforma_invoice"],
  quotation: [],
  costing: [],
  dossier: ["operations_file", "dossier"],
};

const key = (table, id) => `${table}:${id}`;

/** dd/mm/yyyy: a date a person reads (CLAUDE.md, second rule). */
function dmy(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(d);
}

async function rowOf(c, table, pk, id) {
  const { rows } = await c.query(`SELECT * FROM ${catalogue.ident(table)} WHERE ${catalogue.ident(pk)} = $1`, [id]);
  return rows[0] || null;
}

function labelFor(table, row) {
  const t = Object.values(TYPES).find((x) => x.table === table);
  if (t) {
    const d = t.describe(row);
    const what = t.labelFor ? t.labelFor(row) : t.label;
    return { what, number: d.number || null, status: d.status || null, amount: d.amount ?? null, currency: d.currency || null, date: d.date || null };
  }
  if (table === "journal_entry") {
    return { what: "Journal Entry", number: row.entry_no !== null && row.entry_no !== undefined ? `#${row.entry_no}` : null, status: row.status, date: row.entry_date };
  }
  if (table === "document_vault") {
    return { what: "File", number: row.original_name || row.title || row.doc_type || null, status: row.status, date: row.created_at };
  }
  return { what: table, number: null, status: row.status || null, date: row.created_at || null };
}

/**
 * Build the plan.
 *
 * @param c         a client on the tenant schema (search_path set)
 * @param input     { type, id, exclude?: string[], include?: string[] }
 *                  exclude/include hold `<type>:<id>` keys of children and
 *                  related records the admin unticked or ticked
 * @param opts.cat  a catalogue (tests); loaded from pg_catalog otherwise
 */
async function build(c, input, opts = {}) {
  const t = typeOf(input.type);
  if (!t) throw new AppError("PURGE_BAD_TYPE", `Unknown record type: ${input.type}`, 422);
  const cat = opts.cat || (await catalogue.load(c));
  const exclude = new Set(input.exclude || []);
  const include = new Set(input.include || []);
  // Nullable links the type says belong to the record (types.js, `owned`).
  const owned = new Set(t.owned || []);

  const root = await rowOf(c, t.table, t.pk, input.id);
  if (!root) throw new AppError("PURGE_NOT_FOUND", "That record does not exist, or was already removed.", 404);

  const nodes = new Map(); // key -> node, in discovery order
  const unlink = new Map(); // key|column -> entry
  const blockers = [];
  const warnings = [];
  const candidates = []; // children and related, for the console's ticks
  const blockerSeen = new Set();
  const block = (code, message, extra = {}) => {
    const k = `${code}|${message}`;
    if (blockerSeen.has(k)) return;
    blockerSeen.add(k);
    blockers.push({ code, message, ...extra });
  };

  const addNode = (table, pk, row, meta) => {
    const k = key(table, row[pk]);
    if (nodes.has(k)) return null;
    const node = { key: k, table, pk, id: row[pk], row, ...meta, ...labelFor(table, row) };
    nodes.set(k, node);
    return node;
  };

  // 1 and 2: the root, its children and its related records.
  addNode(t.table, t.pk, root, { via: "root", phase: "doc", parent: null });
  const chooseTyped = async (parentType, parentRow, parentKey, depth) => {
    const pt = TYPES[parentType];
    const kids = await pt.children(c, parentRow);
    for (const kid of kids) {
      const kt = TYPES[kid.type];
      const k = key(kt.table, kid.id);
      if (nodes.has(k)) continue;
      const row = await rowOf(c, kt.table, kt.pk, kid.id);
      if (!row) continue;
      const ticked = !exclude.has(k);
      candidates.push({ key: k, type: kid.type, role: "child", ticked, why: `part of ${pt.label.toLowerCase()}`, parent: parentKey, ...labelFor(kt.table, row) });
      if (!ticked) continue;
      addNode(kt.table, kt.pk, row, { via: "child", phase: "doc", parent: parentKey });
      if (depth < 3) await chooseTyped(kid.type, row, k, depth + 1);
    }
  };
  await chooseTyped(input.type, root, key(t.table, input.id), 0);

  const related = await t.related(c, root);
  for (const rel of related) {
    const rt = TYPES[rel.type];
    const k = key(rt.table, rel.id);
    if (nodes.has(k) || candidates.some((x) => x.key === k)) continue;
    const row = await rowOf(c, rt.table, rt.pk, rel.id);
    if (!row) continue;
    const ticked = include.has(k) || (rel.ticked && !exclude.has(k));
    candidates.push({ key: k, type: rel.type, role: "related", ticked, why: rel.why, parent: null, ...labelFor(rt.table, row) });
    if (!ticked) continue;
    addNode(rt.table, rt.pk, row, { via: "related", phase: "doc", parent: null });
    await chooseTyped(rel.type, row, k, 1);
  }

  // 3: the walk.
  let walked = 0;
  const walk = async () => {
    const list = [...nodes.values()];
    for (let i = walked; i < list.length; i += 1) {
      const n = list[i];
      for (const fk of cat.referencing(n.table)) {
        const value = n.row[fk.parent_col];
        if (value === null || value === undefined) continue;
        const childPk = cat.pkOf(fk.child_table);
        const { rows } = await c.query(
          `SELECT * FROM ${catalogue.ident(fk.child_table)} WHERE ${catalogue.ident(fk.child_col)} = $1 LIMIT ${MAX_ROWS + 1}`,
          [value],
        );
        for (const r of rows) {
          const rk = childPk ? key(fk.child_table, r[childPk]) : null;
          if (rk && nodes.has(rk)) continue;
          if (PAYMENT_TABLES.has(fk.child_table)) {
            block("payment", `${n.what}${n.number ? " " + n.number : ""} has ${PAYMENT_LABEL[fk.child_table]}. Reverse or unallocate the payment in the app first.`, { node: n.key, table: fk.child_table });
            continue;
          }
          if (fk.on_delete === "n" || fk.on_delete === "d") {
            if (rk) unlink.set(`${rk}|${fk.child_col}`, { key: rk, table: fk.child_table, pk: childPk, id: r[childPk], column: fk.child_col, value, refers_to: n.key, by: "database" });
            continue;
          }
          if (cat.isAppendOnly(fk.child_table)) {
            block("append_only", `${fk.child_table} is a permanent record and points at ${n.what}${n.number ? " " + n.number : ""}.`, { node: n.key, table: fk.child_table });
            continue;
          }
          if (fk.on_delete === "c" || !fk.nullable || owned.has(`${fk.child_table}.${fk.child_col}`)) {
            if (!childPk) {
              block("no_key", `${fk.child_table} has no primary key, so its rows under ${n.key} cannot be listed one by one.`, { node: n.key, table: fk.child_table });
              continue;
            }
            addNode(fk.child_table, childPk, r, { via: fk.on_delete === "c" ? "cascade" : "owned", phase: n.phase, parent: n.key });
            continue;
          }
          if (!childPk) {
            block("no_key", `${fk.child_table} has no primary key and links to ${n.key}.`, { node: n.key, table: fk.child_table });
            continue;
          }
          unlink.set(`${rk}|${fk.child_col}`, { key: rk, table: fk.child_table, pk: childPk, id: r[childPk], column: fk.child_col, value, refers_to: n.key, by: "purge" });
        }
        if (nodes.size > MAX_ROWS) break;
      }
      if (nodes.size > MAX_ROWS) {
        block("too_large", `This would remove more than ${MAX_ROWS} rows. Purge it in smaller parts.`);
        break;
      }
    }
    walked = nodes.size;
  };
  await walk();

  // 4: journal entries.
  const docNodes = () => [...nodes.values()].filter((n) => n.phase === "doc");
  for (const n of docNodes()) {
    if (n.table !== "invoice") continue;
    const refs = [`invoice:${n.id}`, `approval:${n.id}`, `final_invoice:${n.id}`, `credit_note:${n.id}`];
    const { rows } = await c.query(
      "SELECT * FROM journal_entry WHERE entry_id = $1 OR source_doc_ref = ANY($2::text[]) ORDER BY created_at",
      [n.row.entry_id || null, refs],
    );
    for (const e of rows) addNode("journal_entry", "entry_id", e, { via: "journal", phase: "journal", parent: n.key });
    // The customer advance an invoice consumed when it was posted is money
    // received: the purge cannot give it back to the advance (no allocation row
    // records which invoice used which advance), so it refuses.
    const sale = rows.find((e) => e.entry_id === n.row.entry_id);
    if (sale && sale.source_doc_ref) {
      const { rows: adv } = await c.query(
        `SELECT entry_id FROM journal_entry
          WHERE source_doc_ref = $1 AND entity_id = $2 AND entry_date = $3
            AND description = 'Apply customer advance to invoice' LIMIT 1`,
        [sale.source_doc_ref, sale.entity_id, sale.entry_date],
      );
      if (adv.length) block("payment", `${n.what}${n.number ? " " + n.number : ""} used a customer advance when it was posted. Reverse it in the app first.`, { node: n.key, table: "advance" });
    }
  }
  // Reversals of those entries go with them, whatever reversed them.
  for (let pass = 0; pass < 5; pass += 1) {
    const ids = [...nodes.values()].filter((n) => n.table === "journal_entry").map((n) => n.id);
    if (!ids.length) break;
    const { rows } = await c.query("SELECT * FROM journal_entry WHERE corrects_entry_id = ANY($1::uuid[])", [ids]);
    const fresh = rows.filter((r) => !nodes.has(key("journal_entry", r.entry_id)));
    if (!fresh.length) break;
    for (const e of fresh) addNode("journal_entry", "entry_id", e, { via: "journal", phase: "journal", parent: key("journal_entry", e.corrects_entry_id) });
  }
  const journalNodes = [...nodes.values()].filter((n) => n.table === "journal_entry");
  const journal = [];
  if (journalNodes.length) {
    const { rows: periods } = await c.query(
      `SELECT p.period_id, p.code, p.status, j.code AS journal_code, je.entry_id
         FROM journal_entry je
         JOIN accounting_period p ON p.period_id = je.period_id
         JOIN journal j ON j.journal_id = je.journal_id
        WHERE je.entry_id = ANY($1::uuid[])`,
      [journalNodes.map((n) => n.id)],
    );
    const byEntry = new Map(periods.map((p) => [p.entry_id, p]));
    for (const n of journalNodes) {
      const p = byEntry.get(n.id) || {};
      journal.push({
        key: n.key, entry_id: n.id, entry_no: n.row.entry_no, journal: p.journal_code || null,
        period: p.code || null, period_status: p.status || null, date: n.row.entry_date,
        status: n.row.status, description: n.row.description,
      });
      if (n.row.status === "validated" && p.status !== "OPEN") {
        block("period_closed", `Journal entry ${p.journal_code || ""} #${n.row.entry_no} is in period ${p.code || "?"}, which is ${String(p.status || "missing").toLowerCase()}. Reopen the period or post a reversal instead.`, { node: n.key });
      }
    }
  }

  // 5: files.
  const fileOwners = [...nodes.values()].filter((n) => n.table !== "document_vault");
  for (const n of fileOwners) {
    const typeName = Object.keys(TYPES).find((k) => TYPES[k].table === n.table);
    const refs = [key(n.table, n.id), ...((typeName && FILE_REFS[typeName]) || []).map((p) => `${p}:${n.id}`)];
    if (n.table === "invoice" || n.table === "quotation" || n.table === "costing") refs.push(`${n.table}:${n.id}`);
    const params = [refs];
    let sql = "SELECT * FROM document_vault WHERE entity_ref = ANY($1::text[])";
    // The file a record points at: a document's PDF, an employee paper's scan.
    const vaultIds = [n.row.pdf_vault_id, n.row.vault_id].filter(Boolean);
    if (vaultIds.length) {
      params.push(vaultIds);
      sql += ` OR doc_id = ANY($${params.length}::uuid[])`;
    }
    if (n.table === "dossier") {
      params.push(n.id);
      sql += ` OR dossier_id = $${params.length}`;
    }
    const { rows } = await c.query(sql, params);
    for (const f of rows) addNode("document_vault", "doc_id", f, { via: "file", phase: "file", parent: n.key });
  }
  await walk();

  for (const k of [...unlink.keys()]) if (nodes.has(unlink.get(k).key)) unlink.delete(k);

  // Numbers: freed when the purged number is the last one issued in its series.
  const entityOfDossier = new Map();
  for (const n of nodes.values()) if (n.table === "dossier") entityOfDossier.set(n.id, n.row.entity_id);
  const missingDossiers = [...nodes.values()].filter((n) => n.table === "costing" && !entityOfDossier.has(n.row.dossier_id)).map((n) => n.row.dossier_id);
  if (missingDossiers.length) {
    const { rows } = await c.query("SELECT dossier_id, entity_id FROM dossier WHERE dossier_id = ANY($1::uuid[])", [missingDossiers]);
    for (const r of rows) entityOfDossier.set(r.dossier_id, r.entity_id);
  }
  const ctx = { dossierEntity: (id) => entityOfDossier.get(id) || null };
  const numbered = [];
  for (const n of nodes.values()) {
    const f = NUMBERED[n.table];
    if (!f) continue;
    if (!n.row.doc_number) continue;
    const { moduleKey, entityId } = f(n.row, ctx);
    numbered.push({ key: n.key, what: n.what, number: n.row.doc_number, moduleKey, entityId });
  }
  const numbers = await planNumbers(c, numbered, { lock: false });

  // Warnings: what the client already received.
  for (const n of docNodes()) {
    const sent = await sentSignals(c, n, nodes);
    for (const s of sent) warnings.push({ code: "sent", node: n.key, message: s });
  }

  const files = [...nodes.values()].filter((n) => n.table === "document_vault").map((n) => ({
    key: n.key, doc_id: n.id, name: n.row.original_name || n.row.title || n.row.doc_type || "File",
    storage_path: n.row.storage_path, pending: String(n.row.storage_path || "").startsWith("pending://"),
  }));

  const counts = {};
  for (const n of nodes.values()) counts[n.table] = (counts[n.table] || 0) + 1;

  const plan = {
    root: { type: input.type, table: t.table, id: input.id, key: key(t.table, input.id), ...labelFor(t.table, root) },
    selection: { exclude: [...exclude], include: [...include] },
    candidates,
    nodes: [...nodes.values()].map(({ row: _row, ...n }) => n),
    unlink: [...unlink.values()],
    journal,
    files,
    numbers,
    counts,
    total: nodes.size,
    warnings,
    blockers,
  };
  plan.hash = hashOf(plan);
  // The rows themselves are for the purge's snapshot, never for the wire.
  Object.defineProperty(plan, "rows", { value: new Map([...nodes].map(([k, n]) => [k, n.row])), enumerable: false });
  return plan;
}

/** What the plan would REMOVE and CHANGE, hashed: what the CEO approves. */
function hashOf(plan) {
  const body = {
    nodes: plan.nodes.map((n) => n.key).sort(),
    unlink: plan.unlink.map((u) => `${u.key}|${u.column}`).sort(),
  };
  return crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

/**
 * Which numbers a purge frees. A number is freed only when it is the last one
 * issued in its series (its sequence's high-water mark), counting down while
 * the next one below is also being purged. Any other number leaves a gap, and
 * the gap is recorded (Q21).
 *
 * @param docs  [{ key, what, number, moduleKey, entityId }]
 * @returns     [{ key, what, number, outcome: 'freed'|'gap', reason, module_key, year?, seq? }]
 *              plus `.updates` (non-enumerable): the sequence changes to make
 */
async function planNumbers(c, docs, { lock }) {
  const out = [];
  const updates = [];
  const groups = new Map();
  for (const d of docs) {
    if (!d.moduleKey || !d.entityId) {
      out.push({ key: d.key, what: d.what, number: d.number, outcome: "gap", reason: "Its series could not be identified, so the number is kept as a gap.", module_key: d.moduleKey || null, entity_id: d.entityId || null });
      continue;
    }
    const g = `${d.moduleKey}|${d.entityId}`;
    if (!groups.has(g)) groups.set(g, { moduleKey: d.moduleKey, entityId: d.entityId, docs: [] });
    groups.get(g).docs.push(d);
  }
  for (const g of groups.values()) {
    const cfg = await numbering.schemeFor(c, g.moduleKey, g.entityId);
    const { rows } = await c.query(
      `SELECT year, seq FROM doc_sequence WHERE module_key = $1 AND entity_id = $2${lock ? " FOR UPDATE" : ""}`,
      [g.moduleKey, g.entityId],
    );
    const byNumber = new Map(g.docs.map((d) => [d.number, d]));
    const freed = new Map();
    for (const s of rows) {
      let seq = Number(s.seq);
      while (seq > 0) {
        const n = numbering.formatNumber(cfg, { year: s.year, seq });
        if (!byNumber.has(n)) break;
        freed.set(n, { year: s.year, seq });
        seq -= 1;
      }
      if (seq !== Number(s.seq)) updates.push({ moduleKey: g.moduleKey, entityId: g.entityId, year: s.year, from: Number(s.seq), to: seq });
    }
    for (const d of g.docs) {
      const f = freed.get(d.number);
      out.push(f
        ? { key: d.key, what: d.what, number: d.number, outcome: "freed", reason: "The last number issued in its series: the next document reuses it.", module_key: g.moduleKey, entity_id: g.entityId, year: f.year, seq: f.seq }
        : { key: d.key, what: d.what, number: d.number, outcome: "gap", reason: "Later numbers were already issued, so this number stays unused and the gap is recorded.", module_key: g.moduleKey, entity_id: g.entityId });
    }
  }
  Object.defineProperty(out, "updates", { value: updates, enumerable: false });
  return out;
}

/** Plain sentences saying how the client already got this document. */
async function sentSignals(c, n, nodes) {
  const out = [];
  const name = `${n.what}${n.number ? " " + n.number : ""}`;
  if (n.table === "invoice") {
    if (n.row.type === "FINAL" && !["DRAFT", "SUBMITTED_FOR_VALIDATION", "SUBMITTED_FOR_APPROVAL"].includes(n.row.status)) {
      out.push(`${name} is visible to the client on their portal.`);
    }
    const { rows } = await c.query("SELECT count(*)::int AS n FROM invoice_client_bundle WHERE invoice_id = $1 AND published_at IS NOT NULL", [n.id]);
    if (rows[0].n) out.push(`${name} was shared with the client in a document bundle.`);
  }
  if (n.table === "quotation") {
    if (n.row.sent_at) out.push(`${name} was sent to the client on ${dmy(n.row.sent_at)}.`);
    if (n.row.viewed_at) out.push(`The client opened ${name} on ${dmy(n.row.viewed_at)}.`);
  }
  if (n.table === "invoice" || n.table === "quotation" || n.table === "costing") {
    const fileIds = [...nodes.values()].filter((x) => x.table === "document_vault" && x.parent === n.key).map((x) => x.id);
    const { rows } = await c.query(
      `SELECT max(created_at) AS last FROM immutable_ledger
        WHERE action = 'document.sent' AND entity_ref LIKE $1`,
      [`%:${n.id}`],
    );
    const { rows: mail } = await c.query(
      `SELECT max(COALESCE(sent_at, queued_at)) AS last FROM email_send_log
        WHERE (entity_ref LIKE $1 OR document_vault_id = ANY($2::uuid[])) AND status IN ('SENT', 'DELIVERED')`,
      [`%:${n.id}`, fileIds],
    );
    const last = [rows[0].last, mail[0].last].filter(Boolean).sort().pop();
    if (last && !(n.table === "quotation" && n.row.sent_at)) out.push(`${name} was emailed to the client on ${dmy(last)}.`);
  }
  return out;
}

module.exports = { build, planNumbers, hashOf, PAYMENT_TABLES, MAX_ROWS, dmy };
