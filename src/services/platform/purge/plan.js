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
const labels = require("./labels");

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
  client: ["client"],
  supplier: ["supplier"],
  lead: ["lead"],
};

/**
 * PARTY PURGES (PRG-07). Nullable links that are PART of a test party, so they
 * go with it rather than being cleared: what the owner listed (Library
 * documents, portal access, leads, meetings, quote requests) and the
 * supplier's own paperwork. Anything else that merely names the party keeps its
 * row and loses the link, and the preview says so.
 */
const PARTY_OWNED = [
  "document_vault.client_id", "portal_access.client_id", "meeting.client_id", "meeting.lead_id",
  "quote_request.client_id", "comms_group.client_id", "entity_person.client_id", "entity_person.supplier_id",
  "success_story.client_id", "contact_enquiry.lead_id",
  "purchase_order.supplier_id", "supplier_invoice.supplier_id", "office_expense.supplier_id",
];

/** How each table is named in an `entity_ref` ("client:<uuid>"), for the links no foreign key declares. */
const ENTITY_PREFIX = {
  client_master: "client", supplier_master: "supplier", lead: "lead", dossier: "dossier", quotation: "quotation",
  invoice: "invoice", costing: "costing", quote_request: "quote_request", purchase_order: "po", meeting: "meeting",
};

/**
 * Rows that belong to a party although no foreign key says so: polymorphic
 * (party_kind, party_id) tables, and portal sign-ins that only this client's
 * access opened. `mail` marks Library rows that may be mail attachments, which
 * stay when the request keeps the emails.
 */
const LOOSE = {
  client_master: [
    { table: "party_alias", where: "party_kind = 'client' AND party_id = $1" },
    { table: "party_verified_domain", where: "party_kind = 'CLIENT' AND party_id = $1" },
    { table: "party_change_request", where: "party_kind = 'client' AND party_id = $1" },
    { table: "compliance_doc_request", where: "party_kind = 'client' AND party_id = $1" },
    {
      table: "portal_user",
      where: `lower(email::text) IN (SELECT lower(subject_email::text) FROM portal_access WHERE client_id = $1)
              AND NOT EXISTS (SELECT 1 FROM portal_access pa WHERE lower(pa.subject_email::text) = lower(portal_user.email::text)
                                AND pa.client_id IS DISTINCT FROM $1)`,
    },
  ],
  supplier_master: [
    { table: "party_alias", where: "party_kind = 'supplier' AND party_id = $1" },
    { table: "party_verified_domain", where: "party_kind = 'SUPPLIER' AND party_id = $1" },
    { table: "party_change_request", where: "party_kind = 'supplier' AND party_id = $1" },
    { table: "compliance_doc_request", where: "party_kind = 'supplier' AND party_id = $1" },
    { table: "document_vault", where: "supplier_id = $1", mail: true },
  ],
};

/** Rows about a record, found by its entity_ref ("client:<uuid>"): reminders, flags, suggestions. */
const BY_REF = [
  { table: "notification", col: "entity_ref" },
  { table: "reminder", col: "entity_ref" },
  { table: "compliance_flag", col: "entity_ref" },
  { table: "compliance_waiver", col: "entity_ref" },
  { table: "email_binding_suggestion", col: "entity_ref" },
  { table: "email_attachment_classification", col: "suggested_entity_ref" },
];

const key = (table, id) => `${table}:${catalogue.keyPart(id)}`;

const existsCache = new WeakMap();
/** Does this table exist in the purge's schema? An older tenant may lack a newer one. */
async function tableExists(c, table) {
  let m = existsCache.get(c);
  if (!m) existsCache.set(c, (m = new Map()));
  if (!m.has(table)) {
    const { rows } = await c.query("SELECT to_regclass($1) IS NOT NULL AS ok", [table]);
    m.set(table, rows[0].ok);
  }
  return m.get(table);
}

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
  if (table === "email_thread") {
    return { what: "Email", number: row.subject || null, status: null, date: row.last_message_at || row.created_at };
  }
  if (table === "document_vault") {
    return { what: "File", number: row.original_name || row.title || row.doc_type || null, status: row.status, date: row.created_at };
  }
  return { what: labels.what(table), number: null, status: row.status || null, date: row.created_at || null };
}

/**
 * Build the plan.
 *
 * @param c         a client on the tenant schema (search_path set)
 * @param input     { type, id, exclude?: string[], include?: string[], mail?: 'delete'|'unlink' }
 *                  exclude/include hold `<type>:<id>` keys of children and
 *                  related records the admin unticked or ticked; `mail` is the
 *                  request's choice for a party's emails (PRG-07)
 * @param opts.cat      a catalogue (tests); loaded from pg_catalog otherwise
 * @param opts.claimed  keys an earlier item of the same request already removes:
 *                      not walked again, not unlinked (batch.js)
 */
async function build(c, input, opts = {}) {
  const t = typeOf(input.type);
  if (!t) throw new AppError("PURGE_BAD_TYPE", `Unknown record type: ${input.type}`, 422);
  const cat = opts.cat || (await catalogue.load(c));
  const exclude = new Set(input.exclude || []);
  const include = new Set(input.include || []);
  const claimed = opts.claimed || new Set();
  const party = !!t.party;
  const mailChoice = party ? (input.mail === "unlink" ? "unlink" : "delete") : null;
  // Nullable links the type says belong to the record (types.js, `owned`).
  const owned = new Set([...(t.owned || []), ...(party ? PARTY_OWNED : [])]);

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
  const taken = (k) => nodes.has(k) || claimed.has(k);

  const addNode = (table, pk, row, meta) => {
    const id = catalogue.idOf(pk, row);
    const k = key(table, id);
    if (taken(k)) return null;
    const node = { key: k, table, pk, id, row, ...meta, ...labelFor(table, row) };
    nodes.set(k, node);
    return node;
  };
  const addUnlink = (table, pk, row, column, refersTo, by = "purge") => {
    const id = catalogue.idOf(pk, row);
    const rk = key(table, id);
    unlink.set(`${rk}|${column}`, { key: rk, table, pk, id, column, value: row[column], refers_to: refersTo, by });
  };

  // A Library row that is also a mail attachment stays when the request keeps the emails.
  const mailVault = new Map();
  const keepsMail = async (table, row) => {
    if (mailChoice !== "unlink" || table !== "document_vault") return false;
    if (!mailVault.has(row.doc_id)) {
      const { rows } = await c.query("SELECT 1 FROM email_attachment WHERE vault_id = $1 LIMIT 1", [row.doc_id]);
      mailVault.set(row.doc_id, rows.length > 0);
    }
    return mailVault.get(row.doc_id);
  };

  // Already going with an earlier item of the same request: nothing more to plan.
  const rootKey = key(t.table, input.id);
  if (claimed.has(rootKey)) {
    const plan = {
      root: { type: input.type, table: t.table, id: input.id, key: rootKey, ...labelFor(t.table, root) },
      party, covered: true, selection: { exclude: [], include: [] }, candidates: [], nodes: [], unlink: [], detach: [],
      journal: [], files: [], numbers: [], counts: {}, total: 0, warnings: [], blockers: [],
      mail: party ? { choice: mailChoice, threads: 0, messages: 0, attachments: 0 } : undefined,
    };
    plan.hash = hashOf(plan);
    Object.defineProperty(plan, "rows", { value: new Map(), enumerable: false });
    return plan;
  }

  // 1 and 2: the root, its children and its related records.
  addNode(t.table, t.pk, root, { via: "root", phase: "doc", parent: null });
  const chooseTyped = async (parentType, parentRow, parentKey, depth) => {
    const pt = TYPES[parentType];
    const kids = await pt.children(c, parentRow);
    for (const kid of kids) {
      const kt = TYPES[kid.type];
      const k = key(kt.table, kid.id);
      if (taken(k)) continue;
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
    if (taken(k) || candidates.some((x) => x.key === k)) continue;
    const row = await rowOf(c, rt.table, rt.pk, rel.id);
    if (!row) continue;
    const ticked = include.has(k) || (rel.ticked && !exclude.has(k));
    candidates.push({ key: k, type: rel.type, role: "related", ticked, why: rel.why, parent: null, ...labelFor(rt.table, row) });
    if (!ticked) continue;
    addNode(rt.table, rt.pk, row, { via: "related", phase: "doc", parent: null });
    await chooseTyped(rel.type, row, k, 1);
  }

  // 3: the walk.
  // Every row found is walked in turn, until nothing new turns up: a message
  // under a thread has attachments of its own. (Until PRG-07 the walk went one
  // level below what it was given, which a party's tree is deeper than.)
  let walked = 0;
  const walk = async () => {
    while (walked < nodes.size && nodes.size <= MAX_ROWS) await walkOnce();
  };
  const walkOnce = async () => {
    const list = [...nodes.values()];
    const from = walked;
    walked = list.length;
    for (let i = from; i < list.length; i += 1) {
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
          const rid = childPk ? catalogue.idOf(childPk, r) : null;
          const rk = childPk ? key(fk.child_table, rid) : null;
          if (rk && taken(rk)) continue;
          if (PAYMENT_TABLES.has(fk.child_table)) {
            block("payment", `${n.what}${n.number ? " " + n.number : ""} has ${PAYMENT_LABEL[fk.child_table]}. Reverse or unallocate the payment in the app first.`, { node: n.key, table: fk.child_table });
            continue;
          }
          if (fk.on_delete === "n" || fk.on_delete === "d") {
            if (rk) unlink.set(`${rk}|${fk.child_col}`, { key: rk, table: fk.child_table, pk: childPk, id: rid, column: fk.child_col, value, refers_to: n.key, by: "database" });
            continue;
          }
          // A sealed message's archive row is never removed: the purge detaches it (15170).
          if (fk.child_table === "email_archive") {
            if (fk.nullable && childPk) addUnlink(fk.child_table, childPk, r, fk.child_col, n.key);
            else block("sealed", `${n.what}${n.number ? " " + n.number : ""} is sealed in the mail archive, and this organisation's database cannot detach it yet.`, { node: n.key });
            continue;
          }
          if (cat.isAppendOnly(fk.child_table)) {
            block("append_only", `${n.what}${n.number ? " " + n.number : ""} has ${labels.words(fk.child_table)}, which are kept for good and cannot be removed.`, { node: n.key, table: fk.child_table });
            continue;
          }
          if (fk.on_delete !== "c" && fk.nullable && owned.has(`${fk.child_table}.${fk.child_col}`) && (await keepsMail(fk.child_table, r))) {
            if (childPk) addUnlink(fk.child_table, childPk, r, fk.child_col, n.key);
            continue;
          }
          if (fk.on_delete === "c" || !fk.nullable || owned.has(`${fk.child_table}.${fk.child_col}`)) {
            if (!childPk) {
              block("no_key", `The ${labels.words(fk.child_table)} of ${n.what}${n.number ? " " + n.number : ""} could not be listed one by one, so they cannot be removed safely.`, { node: n.key, table: fk.child_table });
              continue;
            }
            addNode(fk.child_table, childPk, r, { via: fk.on_delete === "c" ? "cascade" : "owned", phase: n.phase, parent: n.key });
            continue;
          }
          if (!childPk) {
            block("no_key", `The ${labels.words(fk.child_table)} that point at ${n.what}${n.number ? " " + n.number : ""} could not be listed one by one, so their link cannot be cleared safely.`, { node: n.key, table: fk.child_table });
            continue;
          }
          unlink.set(`${rk}|${fk.child_col}`, { key: rk, table: fk.child_table, pk: childPk, id: rid, column: fk.child_col, value, refers_to: n.key, by: "purge" });
        }
        if (nodes.size > MAX_ROWS) break;
      }
      if (nodes.size > MAX_ROWS) {
        block("too_large", `This would remove more than ${MAX_ROWS} rows. Purge it in smaller parts.`);
        break;
      }
    }
  };
  await walk();

  // 3b (parties): rows that belong to the party with no foreign key to say so.
  let mail;
  if (party) {
    await addLoose(c, cat, nodes, { addNode, addUnlink, keepsMail });
    await walk();
    mail = await planMail(c, nodes, mailChoice, { addNode, addUnlink, taken });
    await walk();
  }

  // 4: journal entries.
  const docNodes = () => [...nodes.values()].filter((n) => n.phase === "doc");
  for (const n of docNodes()) {
    if (n.table !== "invoice") continue;
    // A party purge takes test data only: posted accounting refuses it (PRG-07).
    if (party) continue;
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
    for (const f of rows) {
      if (await keepsMail("document_vault", f)) {
        // The email keeps its attachment; only the attachment's link to what goes is cleared.
        if (f.entity_ref && refs.includes(f.entity_ref)) addUnlink("document_vault", "doc_id", f, "entity_ref", n.key);
        continue;
      }
      addNode("document_vault", "doc_id", f, { via: "file", phase: "file", parent: n.key });
    }
  }
  await walk();

  for (const k of [...unlink.keys()]) if (nodes.has(unlink.get(k).key)) unlink.delete(k);

  // Parties: what makes it more than test data refuses it, in plain words.
  const detach = party ? await partyChecks(c, cat, nodes, unlink, block) : [];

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

  // Warnings: what the client already received. For a party, an invoice the
  // client received is a refusal (partyChecks), so it is not warned about twice.
  for (const n of docNodes()) {
    if (party && n.table === "invoice") continue;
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
    // What each table is called where a person reads it (labels.js).
    labels: labelsFor([...Object.keys(counts), ...[...unlink.values()].map((u) => u.table)]),
  };
  if (party) Object.assign(plan, { party: true, covered: false, mail, detach });
  plan.hash = hashOf(plan);
  // The rows themselves are for the purge's snapshot, never for the wire.
  Object.defineProperty(plan, "rows", { value: new Map([...nodes].map(([k, n]) => [k, n.row])), enumerable: false });
  return plan;
}

/**
 * Parties, 3b: the rows LOOSE and BY_REF name, for every record of the tree
 * that has them. They go with the party, and the walk then takes what hangs
 * off them.
 */
async function addLoose(c, cat, nodes, h) {
  for (const n of [...nodes.values()]) {
    for (const l of LOOSE[n.table] || []) {
      const pk = cat.pkOf(l.table);
      if (!pk || !(await tableExists(c, l.table))) continue;
      const { rows } = await c.query(`SELECT * FROM ${catalogue.ident(l.table)} WHERE ${l.where}`, [n.id]);
      for (const r of rows) {
        if (l.mail && (await h.keepsMail(l.table, r))) {
          h.addUnlink(l.table, pk, r, "supplier_id", n.key);
          continue;
        }
        h.addNode(l.table, pk, r, { via: "owned", phase: l.table === "document_vault" ? "file" : n.phase, parent: n.key });
      }
    }
    const prefix = ENTITY_PREFIX[n.table];
    if (!prefix) continue;
    const ref = `${prefix}:${n.id}`;
    for (const b of BY_REF) {
      const pk = cat.pkOf(b.table);
      if (!pk || !(await tableExists(c, b.table))) continue;
      const { rows } = await c.query(`SELECT * FROM ${catalogue.ident(b.table)} WHERE ${catalogue.ident(b.col)} = $1`, [ref]);
      for (const r of rows) h.addNode(b.table, pk, r, { via: "owned", phase: n.phase, parent: n.key });
    }
    // Tasks and calendar events filed against the record.
    for (const table of ["task", "calendar_event"]) {
      const pk = cat.pkOf(table);
      if (!pk || !(await tableExists(c, table))) continue;
      const { rows } = await c.query(
        `SELECT * FROM ${catalogue.ident(table)} WHERE entity_type = ANY($1::text[]) AND entity_id = $2`,
        [[prefix, n.table], n.id],
      );
      for (const r of rows) h.addNode(table, pk, r, { via: "owned", phase: n.phase, parent: n.key });
    }
  }
}

/**
 * Parties, the emails (owner's choice per request, PRG-07). The emails of a
 * party are the threads bound to anything in its tree (email_thread.entity_ref,
 * or converted into one of its records), and the threads whose attachments the
 * Library filed under the party.
 *
 *   delete  the threads go, with their messages, attachments and files. A
 *           message sealed in the mail archive is detached from its archive
 *           row, which keeps its hashes so the chain still verifies (15170).
 *   unlink  the threads stay in the mailbox; their link to what goes is
 *           cleared, and so is the Library filing of their attachments.
 */
async function planMail(c, nodes, choice, h) {
  const out = { choice, threads: 0, messages: 0, attachments: 0 };
  if (!(await tableExists(c, "email_thread"))) return out;
  const refs = [];
  const clientIds = [];
  const supplierIds = [];
  for (const n of nodes.values()) {
    const p = ENTITY_PREFIX[n.table];
    if (p) refs.push(`${p}:${n.id}`);
    if (n.table === "client_master") clientIds.push(n.id);
    if (n.table === "supplier_master") supplierIds.push(n.id);
  }
  if (!refs.length) return out;
  const { rows: found } = await c.query(
    `SELECT t.*, t.participants::text[] AS participants FROM email_thread t
      WHERE t.entity_ref = ANY($1::text[]) OR t.converted_entity_ref = ANY($1::text[])
         OR t.email_thread_id IN (
              SELECT m.email_thread_id FROM email_message m
                JOIN email_attachment a ON a.email_message_id = m.email_message_id
                JOIN document_vault v ON v.doc_id = a.vault_id
               WHERE v.client_id = ANY($2::uuid[]) OR v.supplier_id = ANY($3::uuid[]) OR v.entity_ref = ANY($1::text[]))
      ORDER BY t.created_at`,
    [refs, clientIds, supplierIds],
  );
  // A thread an earlier item of the same request already removes is counted there.
  const threads = found.filter((t) => !h.taken(key("email_thread", t.email_thread_id)));
  const { rows: sendLog } = (await tableExists(c, "email_send_log"))
    ? await c.query("SELECT * FROM email_send_log WHERE entity_ref = ANY($1::text[])", [refs])
    : { rows: [] };
  const root = [...nodes.values()][0];
  const refSet = new Set(refs);
  if (threads.length) {
    const ids = threads.map((t) => t.email_thread_id);
    const { rows: [n] } = await c.query(
      `SELECT (SELECT count(*) FROM email_message WHERE email_thread_id = ANY($1::uuid[]))::int AS messages,
              (SELECT count(*) FROM email_attachment a JOIN email_message m ON m.email_message_id = a.email_message_id
                WHERE m.email_thread_id = ANY($1::uuid[]))::int AS attachments`,
      [ids],
    );
    Object.assign(out, { threads: threads.length, messages: n.messages, attachments: n.attachments });
    const { rows: files } = await c.query(
      `SELECT DISTINCT v.* FROM document_vault v
         JOIN email_attachment a ON a.vault_id = v.doc_id
         JOIN email_message m ON m.email_message_id = a.email_message_id
        WHERE m.email_thread_id = ANY($1::uuid[])`,
      [ids],
    );
    if (choice === "delete") {
      for (const t of threads) h.addNode("email_thread", "email_thread_id", t, { via: "mail", phase: "doc", parent: root.key });
      for (const f of files) h.addNode("document_vault", "doc_id", f, { via: "mail", phase: "file", parent: root.key });
      // A certified copy (15785) IS those emails, on paper. Its key only clears
      // itself when a conversation goes, so a purge has to take it by name.
      if (await tableExists(c, "email_certified_copy")) {
        const { rows: copies } = await c.query("SELECT * FROM email_certified_copy WHERE email_thread_id = ANY($1::uuid[])", [ids]);
        const { rows: pdfs } = await c.query("SELECT * FROM document_vault WHERE doc_id = ANY($1::uuid[])", [copies.map((x) => x.document_vault_id).filter(Boolean)]);
        for (const x of copies) h.addNode("email_certified_copy", "email_certified_copy_id", x, { via: "mail", phase: "doc", parent: root.key });
        for (const f of pdfs) h.addNode("document_vault", "doc_id", f, { via: "mail", phase: "file", parent: root.key });
      }
    } else {
      for (const t of threads) {
        if (t.entity_ref && refSet.has(t.entity_ref)) h.addUnlink("email_thread", "email_thread_id", t, "entity_ref", root.key);
        if (t.converted_entity_ref && refSet.has(t.converted_entity_ref)) h.addUnlink("email_thread", "email_thread_id", t, "converted_entity_ref", root.key);
      }
      for (const f of files) {
        if (f.supplier_id && supplierIds.includes(f.supplier_id)) h.addUnlink("document_vault", "doc_id", f, "supplier_id", root.key);
        if (f.entity_ref && refSet.has(f.entity_ref)) h.addUnlink("document_vault", "doc_id", f, "entity_ref", root.key);
      }
    }
  }
  // What Praxis itself sent about these records: a log line per email.
  for (const s of sendLog) {
    if (choice === "delete") h.addNode("email_send_log", "email_send_id", s, { via: "mail", phase: "doc", parent: root.key });
    else h.addUnlink("email_send_log", "email_send_id", s, "entity_ref", root.key);
  }
  return out;
}

/** Statuses of an invoice the client has not been given. */
const UNISSUED = ["DRAFT", "SUBMITTED_FOR_VALIDATION", "SUBMITTED_FOR_APPROVAL"];

/**
 * Parties: refuse what is not test data (PRG-07, the owner's rule 4): posted
 * accounting, an invoice the client was given, a payment. Plain words, the
 * record named, and what to do. Returns the links to DETACH before the
 * deletes: two rows of the tree that point at each other (a company that is
 * both client and supplier) can only go once one link is cleared.
 */
async function partyChecks(c, cat, nodes, unlink, block) {
  const name = (n) => `${n.what}${n.number ? " " + n.number : ""}`;
  const tail = "A purge removes test data only: leave this one out, or undo it in the app first.";
  const ids = [];
  for (const n of nodes.values()) {
    const r = n.row;
    ids.push(String(n.id));
    if (n.table === "journal_entry" || n.table === "journal_line") {
      block("posted", `${name(n)} is in the accounts. ${tail}`, { node: n.key });
      continue;
    }
    if (r.entry_id && n.pk !== "entry_id") block("posted", `${name(n)} is posted in the accounts. ${tail}`, { node: n.key });
    if (Number(r.amount_paid) > 0) block("payment", `${name(n)} has a payment recorded against it. ${tail}`, { node: n.key });
    if (n.table === "invoice") {
      if (r.type !== "PROFORMA" && !UNISSUED.includes(r.status)) {
        block("sent", `${name(n)} was issued to the client. ${tail}`, { node: n.key });
      } else {
        const sent = await sentSignals(c, n, nodes);
        if (sent.length) block("sent", `${sent[0]} ${tail}`, { node: n.key });
      }
    }
  }
  for (const u of unlink.values()) {
    if (u.table === "journal_line" || u.table === "journal_entry") {
      const n = nodes.get(u.refers_to);
      block("posted", `${n ? name(n) : "A record"} appears in the accounts. ${tail}`, { node: u.refers_to });
    }
  }
  // Entries that name a record of the tree as their source.
  if (ids.length && (await tableExists(c, "journal_entry"))) {
    const { rows } = await c.query(
      `SELECT entry_no, substring(source_doc_ref from '[0-9a-fA-F-]{36}$') AS id FROM journal_entry
        WHERE substring(source_doc_ref from '[0-9a-fA-F-]{36}$') = ANY($1::text[]) LIMIT 50`,
      [ids],
    );
    for (const e of rows) {
      const n = [...nodes.values()].find((x) => String(x.id) === e.id);
      if (n) block("posted", `${name(n)} is posted in the accounts (journal entry #${e.entry_no}). ${tail}`, { node: n.key });
    }
  }

  // Two rows of the tree that point at each other through nullable links.
  const byTable = new Map();
  for (const n of nodes.values()) {
    if (!byTable.has(n.table)) byTable.set(n.table, []);
    byTable.get(n.table).push(n);
  }
  const detach = new Map();
  for (const p of nodes.values()) {
    for (const fk of cat.referencing(p.table)) {
      if (!fk.nullable || !["a", "r"].includes(fk.on_delete)) continue;
      const v = p.row[fk.parent_col];
      if (v === null || v === undefined) continue;
      for (const ch of byTable.get(fk.child_table) || []) {
        if (ch.key === p.key || String(ch.row[fk.child_col]) !== String(v)) continue;
        const back = cat.referencing(ch.table).some((fk2) =>
          fk2.child_table === p.table && p.row[fk2.child_col] !== null && p.row[fk2.child_col] !== undefined
            && String(p.row[fk2.child_col]) === String(ch.row[fk2.parent_col]));
        if (back) detach.set(`${ch.key}|${fk.child_col}`, { key: ch.key, table: ch.table, pk: ch.pk, id: ch.id, column: fk.child_col });
      }
    }
  }
  return [...detach.values()];
}

/** [one, many] for each table named in a plan. */
function labelsFor(tables) {
  const out = {};
  for (const t of new Set(tables)) out[t] = [labels.words(t, 1), labels.words(t, 2)];
  return out;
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

module.exports = {
  labelsFor, build, planNumbers, hashOf, PAYMENT_TABLES, MAX_ROWS, dmy };
