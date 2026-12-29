/**
 * The emails about what is purged: one choice per request.
 *
 *   delete  the conversations go, with their messages, attachments and files. A
 *           message sealed in the mail archive is detached from its archive
 *           row, which keeps its hashes so the chain still verifies (15170).
 *   unlink  they stay in the mailbox; their link to what goes is cleared, and
 *           so is the Library filing of their attachments.
 *
 * WHICH CONVERSATIONS. Those bound to anything in the tree
 * (`email_thread.entity_ref`, or converted into one of its records). For a
 * client, supplier or lead (PRG-07), also those whose attachments the Library
 * filed under them. For a paper or an operation file, only the bound ones: a
 * paper attached to a conversation with the client does not make the whole
 * conversation about that paper.
 */
"use strict";

const { REF_ID } = require("./traces");
const links = require("./links");

/** Log lines and old inbound copies: a text reference, and nothing else. */
const LINES = ["email_send_log", "email_inbound_legacy"];

async function planMail(c, h, choice, { party }) {
  const out = { choice, threads: 0, messages: 0, attachments: 0 };
  if (!h.cat.pkOf("email_thread")) return out;
  const ids = h.ids();
  if (!ids.length) return out;
  const of = (table) => [...h.nodes.values()].filter((n) => n.table === table).map((n) => n.id);
  const clients = of("client_master");
  const suppliers = of("supplier_master");
  const root = [...h.nodes.values()][0].key;
  const { rows: found } = await c.query(
    `SELECT t.*, t.participants::text[] AS participants FROM email_thread t
      WHERE ${REF_ID("t.entity_ref")} = ANY($1::text[]) OR ${REF_ID("t.converted_entity_ref")} = ANY($1::text[])
         OR ($4 AND t.email_thread_id IN (
              SELECT m.email_thread_id FROM email_message m
                JOIN email_attachment a ON a.email_message_id = m.email_message_id
                JOIN document_vault v ON v.doc_id = a.vault_id
               WHERE v.client_id = ANY($2::uuid[]) OR v.supplier_id = ANY($3::uuid[]) OR ${REF_ID("v.entity_ref")} = ANY($5::text[])))
      ORDER BY t.created_at`,
    [ids, clients, suppliers, !!party, partyIds(h)],
  );
  // A thread an earlier item of the same request already removes is counted there.
  const threads = found.filter((t) => !h.taken(h.key("email_thread", t.email_thread_id)));
  if (threads.length) {
    const threadIds = threads.map((t) => t.email_thread_id);
    const { rows: [n] } = await c.query(
      `SELECT (SELECT count(*) FROM email_message WHERE email_thread_id = ANY($1::uuid[]))::int AS messages,
              (SELECT count(*) FROM email_attachment a JOIN email_message m ON m.email_message_id = a.email_message_id
                WHERE m.email_thread_id = ANY($1::uuid[]))::int AS attachments`,
      [threadIds],
    );
    Object.assign(out, { threads: threads.length, messages: n.messages, attachments: n.attachments });
    if (choice === "delete") await deleteThreads(c, h, threads, root);
    else await unlinkThreads(c, h, threads, { root, suppliers });
  }
  for (const table of LINES) {
    const pk = h.cat.pkOf(table);
    if (!pk) continue;
    const { rows } = await c.query(`SELECT * FROM ${table} WHERE ${REF_ID("entity_ref")} = ANY($1::text[])`, [ids]);
    for (const r of rows) {
      if (choice === "delete") h.addNode(table, pk, r, { via: "mail", phase: "doc", parent: root });
      else h.addUnlink(table, pk, r, "entity_ref", h.ownerOf(links.idIn(r.entity_ref)));
    }
  }
  return out;
}

/** The clients, suppliers and leads of the tree: the only references that bring a conversation by its attachments. */
function partyIds(h) {
  return [...h.nodes.values()].filter((n) => ["client_master", "supplier_master", "lead"].includes(n.table)).map((n) => n.id);
}

/** What a conversation held and no longer shows (16420): old draft versions, and second copies of its emails. */
const SET_ASIDE = `(m.set_aside_thread_id = ANY($1::uuid[])
  OR m.duplicate_of IN (SELECT k.email_message_id FROM email_message k WHERE k.email_thread_id = ANY($1::uuid[])))`;

async function deleteThreads(c, h, threads, root) {
  const ids = threads.map((t) => t.email_thread_id);
  // A file another conversation also carries (a logo in everyone's signature is
  // stored once), or one filed under a record that stays, is left where it is.
  const { rows: files } = await c.query(
    `SELECT DISTINCT v.* FROM document_vault v
       JOIN email_attachment a ON a.vault_id = v.doc_id
       JOIN email_message m ON m.email_message_id = a.email_message_id
      WHERE (m.email_thread_id = ANY($1::uuid[]) OR ${SET_ASIDE})
        AND NOT EXISTS (SELECT 1 FROM email_attachment a2 JOIN email_message m2 ON m2.email_message_id = a2.email_message_id
                         WHERE a2.vault_id = v.doc_id AND NOT COALESCE(m2.email_thread_id, m2.set_aside_thread_id) = ANY($1::uuid[]))`,
    [ids],
  );
  for (const t of threads) h.addNode("email_thread", "email_thread_id", t, { via: "mail", phase: "doc", parent: root });
  // Neither goes with the conversation by itself: these rows are in none, and
  // the key of a draft written outside Praxis only clears itself.
  const { rows: aside } = await c.query(
    `SELECT m.*, m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address, m.bcc_address::text[] AS bcc_address
       FROM email_message m WHERE m.email_thread_id IS NULL AND ${SET_ASIDE}`,
    [ids],
  );
  for (const m of aside) h.addNode("email_message", "email_message_id", m, { via: "mail", phase: "doc", parent: root });
  if (h.cat.pkOf("email_server_draft")) {
    const { rows: drafts } = await c.query("SELECT * FROM email_server_draft WHERE email_thread_id = ANY($1::uuid[])", [ids]);
    for (const d of drafts) h.addNode("email_server_draft", "email_server_draft_id", d, { via: "mail", phase: "doc", parent: root });
  }
  for (const f of files) {
    if ((await h.files.filedElsewhere(f.entity_ref)) === true && !String(f.entity_ref).startsWith("email_")) continue;
    h.addNode("document_vault", "doc_id", f, { via: "mail", phase: "file", parent: root });
  }
  // A certified copy (15785) IS those emails, on paper. Its key only clears
  // itself when a conversation goes, so a purge has to take it by name.
  if (!h.cat.pkOf("email_certified_copy")) return;
  const { rows: copies } = await c.query("SELECT * FROM email_certified_copy WHERE email_thread_id = ANY($1::uuid[])", [ids]);
  const { rows: pdfs } = await c.query("SELECT * FROM document_vault WHERE doc_id = ANY($1::uuid[])", [copies.map((x) => x.document_vault_id).filter(Boolean)]);
  for (const x of copies) h.addNode("email_certified_copy", "email_certified_copy_id", x, { via: "mail", phase: "doc", parent: root });
  for (const f of pdfs) h.addNode("document_vault", "doc_id", f, { via: "mail", phase: "file", parent: root });
}

async function unlinkThreads(c, h, threads, { root, suppliers }) {
  for (const t of threads) {
    for (const col of ["entity_ref", "converted_entity_ref"]) {
      const id = links.idIn(t[col]);
      if (id && h.gone(id)) h.addUnlink("email_thread", "email_thread_id", t, col, h.ownerOf(id));
    }
  }
  if (!suppliers.length) return;
  const { rows: files } = await c.query(
    `SELECT DISTINCT v.* FROM document_vault v
       JOIN email_attachment a ON a.vault_id = v.doc_id
       JOIN email_message m ON m.email_message_id = a.email_message_id
      WHERE m.email_thread_id = ANY($1::uuid[]) AND v.supplier_id = ANY($2::uuid[])`,
    [threads.map((t) => t.email_thread_id), suppliers],
  );
  for (const f of files) h.addUnlink("document_vault", "doc_id", f, "supplier_id", root);
}

module.exports = { planMail };
