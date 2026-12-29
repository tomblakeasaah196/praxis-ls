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
 *   3b. TRACES: rows that name a record without a declared link: signatures and
 *      their codes, approvals, bells, reminders, tasks, unsent emails, secure
 *      links (traces.js, links.js).
 *   4. JOURNAL entries the documents posted, with any reversal of them. Removed
 *      only while their period is OPEN (Q21; accounts.js).
 *   5. FILES: the vault rows filed under each record, each document's PDF, and
 *      every earlier version of it (files.js).
 *   6. EMAILS: kept with their link cleared, or removed too, as the request
 *      says (mail-plan.js).
 *      Steps 3 to 6 are repeated until nothing new turns up.
 *
 * WHAT STOPS A PURGE (blockers; the console shows them and Run stays off)
 *
 *   - money received: a receipt, an allocation, a payment proof, or a customer
 *     advance tied to anything in the tree (answered 10/12/2026: always refuse;
 *     reverse or unallocate the payment on screen first);
 *   - money that already left on a paper (money.js), a declaration lodged with
 *     customs, a paper another one still rests on (rules.js);
 *   - a journal entry in a closed or frozen period;
 *   - a row of an append-only table pointing into the tree;
 *   - a tree larger than MAX_ROWS rows (ask for it in pieces).
 *
 * WHAT IT WARNS ABOUT: a document somebody outside already has (emailed,
 * shared by link, visible on the portal, signed, received), money an approved
 * bank reconciliation or cash count had counted (money.js), and that its number
 * will be used again (signals.js). The console asks again before Run.
 *
 * The plan carries a HASH of what it would remove. The CEO approves a plan;
 * the purge re-plans at the moment it runs and refuses when the hash differs,
 * so a record added to the file after the approval is never removed unseen.
 */
"use strict";

const crypto = require("crypto");
const { AppError } = require("../../../utils/errors");
const catalogue = require("./catalogue");
const { TYPES, typeOf } = require("./types");
const labels = require("./labels");
const links = require("./links");
const traces = require("./traces");
const { fileRules, storedFiles, ownFiles } = require("./files");
const accounts = require("./accounts");
const signals = require("./signals");
const rules = require("./rules");
const everyday = require("./everyday-rules");
const money = require("./money");
const { planMail } = require("./mail-plan");
const { numberOf, numbered, planNumbers } = require("./numbers");

const { dmy } = signals;
const MAX_ROWS = 5000;

/** Money received. A purge never removes it (answered 10/12/2026). */
const PAYMENT_TABLES = new Set(["payment_receipt", "payment_allocation", "payment_proof", "payment_proof_allocation", "advance", "invoice_advance", "invoice_advance_move"]);

const PAYMENT_LABEL = {
  payment_receipt: "a payment receipt",
  payment_allocation: "a payment allocated to an invoice",
  payment_proof: "a payment proof sent by the client",
  payment_proof_allocation: "a payment proof naming an invoice",
  advance: "a customer advance (money received on a proforma)",
  invoice_advance: "a customer advance taken off an invoice",
  invoice_advance_move: "a customer advance used on an invoice after it was posted",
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
  "client_application.client_id",
];

/**
 * Rows that belong to a party and that no link names in a way the traces can
 * follow: portal sign-ins that only this client's access opened, and the
 * supplier a Library document was filed under. `mail` marks Library rows that
 * may be mail attachments, which stay when the request keeps the emails.
 */
const LOOSE = {
  client_master: [
    {
      table: "portal_user",
      where: `lower(email::text) IN (SELECT lower(subject_email::text) FROM portal_access WHERE client_id = $1)
              AND NOT EXISTS (SELECT 1 FROM portal_access pa WHERE lower(pa.subject_email::text) = lower(portal_user.email::text)
                                AND pa.client_id IS DISTINCT FROM $1)`,
    },
  ],
  supplier_master: [
    { table: "document_vault", where: "supplier_id = $1", mail: "supplier_id" },
  ],
};

const key = (table, id) => `${table}:${catalogue.keyPart(id)}`;

/** The row of a record of type `t`. One without a number also carries what people call it, `of` (everyday.js, `named`), which is no column of its own. */
async function rowOf(c, t, id) {
  const { rows } = await c.query(`SELECT x.*${t.named ? `, ${t.named} AS purge_name` : ""} FROM ${catalogue.ident(t.table)} x WHERE x.${catalogue.ident(t.pk)} = $1`, [id]);
  if (!rows[0]) return null;
  const { purge_name: of, ...row } = rows[0];
  return t.named ? Object.defineProperty(row, "of", { value: of, enumerable: false }) : row;
}

function labelFor(table, row) {
  if (table === "document_vault") {
    return { what: "File", number: row.original_name || row.title || row.doc_type || null, status: row.status, date: row.created_at };
  }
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
  return { what: labels.what(table), number: numberOf(table, row), status: row.status || null, date: row.created_at || null };
}

/**
 * Build the plan.
 *
 * @param c         a client on the tenant schema (search_path set)
 * @param input     { type, id, exclude?: string[], include?: string[], mail?: 'delete'|'unlink' }
 *                  exclude/include hold `<table>:<id>` keys of children and
 *                  related records the admin unticked or ticked; `mail` is the
 *                  request's choice for the emails. Unsaid, a client's,
 *                  supplier's or lead's emails go with it and anything else's
 *                  are kept (owner's answers of 10/12/2026 and 26/12/2026)
 * @param opts.cat      a catalogue (tests); loaded from pg_catalog otherwise
 * @param opts.claimed  keys an earlier item of the same request already removes:
 *                      not walked again, not unlinked (batch.js)
 * @param opts.asked    keys of every record the same request asks for: a rule
 *                      that wants two papers gone together finds the other here
 */
async function build(c, input, opts = {}) {
  const t = typeOf(input.type);
  if (!t) throw new AppError("PURGE_BAD_TYPE", `Unknown record type: ${input.type}`, 422);
  const cat = opts.cat || (await catalogue.load(c));
  const exclude = new Set(input.exclude || []);
  const include = new Set(input.include || []);
  const claimed = opts.claimed || new Set();
  const party = !!t.party;
  const mailChoice = input.mail || defaultMail(input.type);

  const root = await rowOf(c, t, input.id);
  if (!root) throw new AppError("PURGE_NOT_FOUND", "That record does not exist, or was already removed.", 404);
  const rootKey = key(t.table, input.id);

  // Already going with an earlier item of the same request: nothing more to plan.
  if (claimed.has(rootKey)) {
    const plan = {
      root: { type: input.type, table: t.table, id: input.id, key: rootKey, ...labelFor(t.table, root) },
      party, covered: true, selection: { exclude: [], include: [] }, candidates: [], nodes: [], unlink: [], detach: [],
      journal: [], files: [], numbers: [], counts: {}, total: 0, warnings: [], notes: [], blockers: [],
      mail: { choice: mailChoice, threads: 0, messages: 0, attachments: 0 },
    };
    plan.hash = hashOf(plan);
    Object.defineProperty(plan, "rows", { value: new Map(), enumerable: false });
    Object.defineProperty(plan, "numbered", { value: [], enumerable: false });
    return plan;
  }

  const h = planState({ cat, claimed, asked: opts.asked || new Set(), exclude, rootKey, owned: new Set([...links.OWNED, ...(t.owned || []), ...(party ? PARTY_OWNED : [])]) });
  h.files = fileRules(c, h, { mailChoice, party });
  const { nodes, unlink } = h;

  // 1 and 2: the root, its children and its related records.
  const candidates = await choose(c, h, { type: input.type, t, root, include });

  // 3 to 5: the walk, the traces, the accounts and the files, until nothing new turns up.
  let settled = 0;
  const settle = async () => {
    for (;;) {
      await walk(c, h);
      const fresh = [...nodes.values()].slice(settled);
      if (!fresh.length || h.tooLarge) break;
      settled += fresh.length;
      if (party) await addLoose(c, h, fresh);
      await traces.collect(c, h, fresh);
      // A party purge takes test data only: posted accounting refuses it (PRG-07).
      if (!party) await accounts.entriesOf(c, h, fresh);
      await h.files.add(fresh);
      if (settled < nodes.size) continue;
      await traces.windowsAndCodes(c, h);
      if (!party) await accounts.reversals(c, h);
    }
  };
  await settle();
  // 6: the emails, once the tree is whole, and whatever hangs off them.
  const mail = await planMail(c, h, mailChoice, { party });
  await settle();

  for (const k of [...unlink.keys()]) if (nodes.has(unlink.get(k).key)) unlink.delete(k);

  await rules.refuse(c, h, { party });
  const journal = party ? [] : await accounts.listed(c, h);
  // Parties: what makes it more than test data refuses it, in plain words.
  if (party) await partyChecks(c, h);
  const detach = cycles(h);

  // Warnings: what somebody outside already has. For a party, an invoice the
  // client received is a refusal (partyChecks), so it is not warned about twice.
  const warnings = [];
  for (const n of nodes.values()) {
    if (n.phase !== "doc" || (party && n.table === "invoice")) continue;
    for (const s of await signals.received(c, h, n)) warnings.push({ code: "sent", node: n.key, message: s });
  }

  for (const s of await money.counted(c, h)) warnings.push({ code: "counted", message: s });

  // Numbers: freed when the purged number is the last one issued in its series.
  const docs = await numbered(c, nodes.values());

  const files = [...(await storedFiles(c, [...nodes.values()].filter((n) => n.table === "document_vault"))), ...ownFiles(nodes.values())];

  const counts = {};
  for (const n of nodes.values()) counts[n.table] = (counts[n.table] || 0) + 1;

  const plan = {
    root: { type: input.type, table: t.table, id: input.id, key: rootKey, ...labelFor(t.table, root) },
    party,
    covered: false,
    selection: { exclude: [...exclude], include: [...include], mail: mailChoice },
    candidates,
    nodes: [...nodes.values()].map(({ row: _row, ...n }) => n),
    unlink: [...unlink.values()],
    detach,
    journal,
    files,
    mail,
    numbers: [],
    counts,
    total: nodes.size,
    warnings,
    // Said, and asked about by nobody: what stays of a chat, who was hired.
    notes: await everyday.notes(c, h),
    blockers: h.blockers,
    // What each table is called where a person reads it (labels.js).
    labels: labelsFor([...Object.keys(counts), ...[...unlink.values()].map((u) => u.table)]),
  };
  setNumbers(plan, await planNumbers(c, docs, { lock: false }));
  plan.hash = hashOf(plan);
  // The rows themselves are for the purge's snapshot, never for the wire; the
  // numbered papers are for working the numbers out again when it runs.
  Object.defineProperty(plan, "rows", { value: new Map([...nodes].map(([k, n]) => [k, n.row])), enumerable: false });
  Object.defineProperty(plan, "numbered", { value: docs, enumerable: false });
  return plan;
}

/** What happens to the emails when the request does not say. */
function defaultMail(type) {
  return TYPES[type] && TYPES[type].party ? "delete" : "unlink";
}

/**
 * Give a plan its numbers, and the warning that goes with them: a paper
 * somebody outside holds, whose number the next paper will carry. Called again
 * by batch.js, where the numbers are worked out for the whole request at once.
 */
function setNumbers(plan, numbers) {
  plan.numbers = [...numbers];
  const held = new Set(plan.warnings.filter((w) => w.code === "sent").map((w) => w.node));
  plan.warnings = plan.warnings.filter((w) => w.code !== "number");
  for (const n of plan.numbers) {
    if (n.outcome !== "freed" || !held.has(n.key)) continue;
    plan.warnings.push({ code: "number", node: n.key, message: signals.reused(n.number, signals.HOLDER[n.key.split(":")[0]]) });
  }
}

/**
 * The plan being built, and what every rule may do to it: add a row that goes,
 * clear a link on a row that stays, refuse the whole purge.
 */
function planState({ cat, claimed, asked, exclude, rootKey, owned }) {
  const nodes = new Map(); // key -> node, in discovery order
  const byId = new Map(); // a row's uuid -> its key
  const claimedIds = new Map([...claimed].map((k) => [k.slice(k.indexOf(":") + 1), k]));
  const unlink = new Map(); // key|column -> entry
  const blockers = [];
  const seen = new Set();
  const ticked = (k) => ["child", "related"].includes((nodes.get(k) || {}).via);
  const h = {
    cat, nodes, unlink, blockers, owned, key,
    walked: 0,
    tooLarge: false,
    words: labels.words,
    /** This request already removes that row, in this item or an earlier one. */
    taken: (k) => nodes.has(k) || claimed.has(k),
    /** Removed by this request, by any of its items, even one planned after this one. */
    going: (k) => nodes.has(k) || claimed.has(k) || asked.has(k),
    /** `taken`, from the row's id alone. */
    gone: (id) => byId.has(id) || claimedIds.has(id),
    excluded: (k) => exclude.has(k),
    ownerOf: (id) => byId.get(id) || claimedIds.get(id) || rootKey,
    ids: () => [...byId.keys()],
    nameOf(k) {
      const n = nodes.get(k);
      return n ? `${n.what}${n.number ? " " + n.number : ""}` : "A record";
    },
    /** What to do about a paper that refuses: it can be unticked only when the console offers it with a tick. */
    keep: (k) => (ticked(k) ? "Untick it to keep it." : "Leave this one out."),
    undo: (k) => (ticked(k) ? "Untick it to keep it, or undo the payment in the app first." : "Undo the payment in the app first."),
    block(code, message, extra = {}) {
      const k = `${code}|${message}`;
      if (seen.has(k)) return;
      seen.add(k);
      blockers.push({ code, message, ...extra });
    },
    addNode(table, pk, row, meta) {
      const id = catalogue.idOf(pk, row);
      const k = key(table, id);
      if (h.taken(k)) return null;
      const node = { key: k, table, pk, id, row, ...meta, ...labelFor(table, row) };
      nodes.set(k, node);
      if (links.isUuid(id)) byId.set(id, k);
      return node;
    },
    /** `extra.set` replaces the value instead of clearing it; `extra.remove` takes one id out of a list. */
    addUnlink(table, pk, row, column, refersTo, extra = {}) {
      const id = catalogue.idOf(pk, row);
      const rk = key(table, id);
      if (h.taken(rk)) return;
      const k = `${rk}|${column}`;
      const { remove, ...more } = extra;
      const entry = { key: rk, table, pk, id, column, value: row[column], refers_to: refersTo, by: "purge", ...more };
      if (remove) entry.remove = [...new Set([...((unlink.get(k) || {}).remove || []), remove])];
      unlink.set(k, entry);
    },
  };
  return h;
}

/** Steps 1 and 2: the record asked for, its children (ticked) and its related records (as types.js says). */
async function choose(c, h, { type, t, root, include }) {
  const candidates = [];
  const offered = new Set();
  const offer = (x) => {
    offered.add(x.key);
    candidates.push(x);
  };
  h.addNode(t.table, t.pk, root, { via: "root", phase: "doc", parent: null });
  const children = async (parentType, parentRow, parentKey, depth) => {
    const pt = TYPES[parentType];
    for (const kid of await pt.children(c, parentRow)) {
      const kt = TYPES[kid.type];
      const k = key(kt.table, kid.id);
      if (h.taken(k) || offered.has(k)) continue;
      const row = await rowOf(c, kt, kid.id);
      if (!row) continue;
      const ticked = !h.excluded(k);
      offer({ key: k, type: kid.type, role: "child", ticked, why: `part of ${labels.words(pt.table, 1)}`, parent: parentKey, ...labelFor(kt.table, row) });
      if (!ticked) continue;
      h.addNode(kt.table, kt.pk, row, { via: "child", phase: "doc", parent: parentKey });
      if (depth < 3) await children(kid.type, row, k, depth + 1);
    }
  };
  await children(type, root, key(t.table, root[t.pk]), 0);

  for (const rel of await t.related(c, root)) {
    const rt = TYPES[rel.type];
    const k = key(rt.table, rel.id);
    if (h.taken(k) || offered.has(k)) continue;
    const row = await rowOf(c, rt, rel.id);
    if (!row) continue;
    const ticked = include.has(k) || (rel.ticked && !h.excluded(k));
    offer({ key: k, type: rel.type, role: "related", ticked, why: rel.why, parent: null, ...labelFor(rt.table, row) });
    if (!ticked) continue;
    h.addNode(rt.table, rt.pk, row, { via: "related", phase: "doc", parent: null });
    await children(rel.type, row, k, 1);
  }
  return candidates;
}

/**
 * Step 3, the walk. Every row found is walked in turn, until nothing new turns
 * up: a message under a thread has attachments of its own. (Until PRG-07 the
 * walk went one level below what it was given, which a party's tree is deeper
 * than.)
 */
async function walk(c, h) {
  while (h.walked < h.nodes.size && !h.tooLarge) {
    const list = [...h.nodes.values()].slice(h.walked);
    for (const n of list) {
      h.walked += 1;
      for (const fk of h.cat.referencing(n.table)) await walkLink(c, h, n, fk);
      if (h.nodes.size > MAX_ROWS) {
        h.tooLarge = true;
        h.block("too_large", `This would remove more than ${MAX_ROWS} rows. Purge it in smaller parts.`);
        return;
      }
    }
  }
}

/** The rows of one table that point at one purged row, each decided by its key. */
async function walkLink(c, h, n, fk) {
  const value = n.row[fk.parent_col];
  if (value === null || value === undefined) return;
  const pk = h.cat.pkOf(fk.child_table);
  const name = h.nameOf(n.key);
  const { rows } = await c.query(
    `SELECT * FROM ${catalogue.ident(fk.child_table)} WHERE ${catalogue.ident(fk.child_col)} = $1 LIMIT ${MAX_ROWS + 1}`,
    [value],
  );
  // The database clears these itself; the preview still says so.
  const cleared = fk.on_delete === "n" || fk.on_delete === "d";
  const owned = fk.nullable && h.owned.has(`${fk.child_table}.${fk.child_col}`);
  for (const r of rows) {
    const rk = pk ? key(fk.child_table, catalogue.idOf(pk, r)) : null;
    if (rk && h.taken(rk)) continue;
    const clear = (by) => h.addUnlink(fk.child_table, pk, r, fk.child_col, n.key, { by, fk: true });
    if (PAYMENT_TABLES.has(fk.child_table)) {
      h.block("payment", `${name} has ${PAYMENT_LABEL[fk.child_table]}. Reverse or unallocate the payment in the app first.`, { node: n.key, table: fk.child_table });
      continue;
    }
    if (cleared && !owned) {
      if (rk) clear("database");
      continue;
    }
    // A sealed message's archive row is never removed: the purge detaches it (15170).
    if (fk.child_table === "email_archive") {
      if (fk.nullable && pk) clear("purge");
      else h.block("sealed", `${name} is sealed in the mail archive, and this organisation's database cannot detach it yet.`, { node: n.key });
      continue;
    }
    if (h.cat.isAppendOnly(fk.child_table)) {
      h.block("append_only", `${name} has ${labels.words(fk.child_table)}, which are kept for good and cannot be removed.`, { node: n.key, table: fk.child_table });
      continue;
    }
    const goes = fk.on_delete === "c" || !fk.nullable || owned;
    if (!pk) {
      h.block("no_key", goes
        ? `The ${labels.words(fk.child_table)} of ${name} could not be listed one by one, so they cannot be removed safely.`
        : `The ${labels.words(fk.child_table)} that point at ${name} could not be listed one by one, so their link cannot be cleared safely.`, { node: n.key, table: fk.child_table });
      continue;
    }
    // Unticked, and able to stand without its parent: it stays, whatever the key says.
    if (!goes || (fk.nullable && h.excluded(rk))) {
      clear("purge");
      continue;
    }
    if (owned && (await h.files.keepsMail(fk.child_table, r))) {
      clear("purge");
      continue;
    }
    h.addNode(fk.child_table, pk, r, { via: fk.on_delete === "c" ? "cascade" : "owned", phase: fk.child_table === "document_vault" ? "file" : n.phase, parent: n.key });
  }
}

/** Parties: the rows LOOSE names. The walk then takes what hangs off them. */
async function addLoose(c, h, fresh) {
  for (const n of fresh) {
    for (const l of LOOSE[n.table] || []) {
      const pk = h.cat.pkOf(l.table);
      if (!pk) continue;
      const { rows } = await c.query(`SELECT * FROM ${catalogue.ident(l.table)} WHERE ${l.where}`, [n.id]);
      for (const r of rows) {
        if (l.mail && (await h.files.keepsMail(l.table, r))) h.addUnlink(l.table, pk, r, l.mail, n.key);
        else h.addNode(l.table, pk, r, { via: "owned", phase: l.table === "document_vault" ? "file" : n.phase, parent: n.key });
      }
    }
  }
}

/**
 * Parties: refuse what is not test data (PRG-07, the owner's rule 4): posted
 * accounting, an invoice the client was given, a payment. Plain words, the
 * record named, and what to do.
 */
async function partyChecks(c, h) {
  const tail = "A purge removes test data only: leave this one out, or undo it in the app first.";
  await accounts.refusePosted(c, h, h.unlink, tail);
  for (const n of h.nodes.values()) {
    const r = n.row;
    if (Number(r.amount_paid) > 0) h.block("payment", `${h.nameOf(n.key)} has a payment recorded against it. ${tail}`, { node: n.key });
    if (n.table !== "invoice") continue;
    if (r.type !== "PROFORMA" && !signals.UNISSUED.includes(r.status)) {
      h.block("sent", `${h.nameOf(n.key)} was issued to the client. ${tail}`, { node: n.key });
    } else {
      const sent = await signals.received(c, h, n);
      if (sent.length) h.block("sent", `${sent[0]} ${tail}`, { node: n.key });
    }
  }
}

/**
 * The links to DETACH before the deletes: two rows of the tree that point at
 * each other (a company that is both client and supplier, an operation file and
 * a document of its own) can only go once one of the two links is cleared.
 */
function cycles(h) {
  const byTable = new Map();
  for (const n of h.nodes.values()) {
    if (!byTable.has(n.table)) byTable.set(n.table, []);
    byTable.get(n.table).push(n);
  }
  const detach = new Map();
  for (const p of h.nodes.values()) {
    for (const fk of h.cat.referencing(p.table)) {
      if (!fk.nullable || !["a", "r"].includes(fk.on_delete)) continue;
      const v = p.row[fk.parent_col];
      if (v === null || v === undefined) continue;
      for (const ch of byTable.get(fk.child_table) || []) {
        if (ch.key === p.key || String(ch.row[fk.child_col]) !== String(v)) continue;
        const back = h.cat.referencing(ch.table).some((fk2) =>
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

/** Emails that stay: one more of them linked to the record changes nothing the CEO approved. */
const MAIL_LINKS = new Set(["email_thread", "email_attachment", "email_inbound_legacy"]);

/**
 * What the plan would REMOVE and CHANGE, hashed: what the CEO approves. The
 * rows the app writes by itself in the meantime (links.js, PASSING) are not
 * part of it, or a reminder falling due would send every request back.
 */
function hashOf(plan) {
  const body = {
    nodes: plan.nodes.filter((n) => !links.PASSING.has(n.table)).map((n) => n.key).sort(),
    unlink: plan.unlink.filter((u) => !links.PASSING.has(u.table) && !MAIL_LINKS.has(u.table)).map((u) => `${u.key}|${u.column}`).sort(),
  };
  return crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

module.exports = { labelsFor, build, setNumbers, defaultMail, planNumbers, hashOf, PAYMENT_TABLES, MAX_ROWS, dmy };
