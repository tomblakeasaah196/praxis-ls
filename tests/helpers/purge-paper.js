"use strict";
/**
 * A paper as people really leave it, for the purge tests on a real database
 * (the owner's brief of 26/12/2026, sections 3 and 10): approved, signed by us
 * in a five minute window, signed by the client with a one-time code, printed
 * and scanned back, sent, with its bells, reminders, a task, an unsent email,
 * a secure link and an older PDF.
 *
 * Everything is inserted by hand, as the app would store it, so a test says
 * what the purge must find and not what another module happens to write.
 */
const crypto = require("crypto");

const uniq = () => crypto.randomBytes(5).toString("hex");
const HASH = "a".repeat(64);

async function one(c, sql, params) {
  return (await c.query(sql, params)).rows[0];
}

/** Insert a row from an object: keys are columns of our own test, never input. */
async function insert(c, table, row) {
  const cols = Object.keys(row);
  const values = cols.map((k) => (row[k] && typeof row[k] === "object" && !Array.isArray(row[k]) && !(row[k] instanceof Date) ? JSON.stringify(row[k]) : row[k]));
  return one(c, `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`, values);
}

async function staff(c) {
  return insert(c, "app_user", { email: `staff-${uniq()}@example.test`, full_name: "Desk Testperson", password_hash: "x", status: "ACTIVE" });
}

async function mailbox(c) {
  return insert(c, "email_connection", { email_address: `desk-${uniq()}@example.test`, kind: "SHARED", provider: "imap_smtp", status: "CONNECTED" });
}

const printCode = () => Array.from({ length: 18 }, () => "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[crypto.randomInt(32)]).join("");

/**
 * Everything a finished paper leaves around it.
 *
 * @param ref   its reference as the app writes it, "transit_order:<uuid>"
 * @returns     the ids the tests look at
 */
async function leaveTraces(c, { ref, dossierId = null, user, connection, docType = "TRANSIT_ORDER" }) {
  const u = uniq();
  const soon = new Date(Date.now() + 300000);
  // Its PDF, printed twice: the first version's path is only in the audit trail.
  const pdf = await insert(c, "document_vault", {
    storage_path: `pending://purge-paper/${u}/v2.pdf`, original_name: "paper.pdf", doc_type: docType, entity_ref: ref, dossier_id: dossierId,
  });
  const oldPath = `tenant_test/vault/doc_${u}_v1.pdf`;
  await insert(c, "immutable_ledger", { action: "vault.version_replaced", entity_ref: `document_vault:${pdf.doc_id}`, before_json: { storage_path: oldPath } });

  const task = await insert(c, "approval_task", { entity_ref: ref, status: "APPROVED", assigned_user_id: user.user_id });
  await insert(c, "approval_token", { token_hash: `t-${u}`, expires_at: soon, approval_task_id: task.approval_task_id });

  // Signed by us: a code opens a window, the window signs.
  const ourCode = await insert(c, "signature_otp", { entity_ref: ref, content_hash: HASH, sent_to: user.email, code_hash: "x", expires_at: soon, user_id: user.user_id });
  const window = await insert(c, "signing_window", {
    user_id: user.user_id, session_id: crypto.randomUUID(), proof_method: "OTP", otp_challenge_id: ourCode.otp_id, opened_for_entity_ref: ref, expires_at: soon,
  });
  const base = { entity_ref: ref, document_vault_id: pdf.doc_id, content_hash: HASH, doc_type: docType, content_payload: {}, visual_mark: "STAMP" };
  const ours = await insert(c, "document_signature", {
    ...base, signer_user_id: user.user_id, signer_name: user.full_name, assurance_level: "SES", party: "INTERNAL", identity_source: "SESSION",
    verify_code: `V${u}A`, otp_challenge_id: ourCode.otp_id, signing_window_id: window.window_id,
  });
  await insert(c, "signature_scan", { signature_id: ours.signature_id, via: "QR" });

  // Signed by the client, from a request sent by email, with a certificate.
  const certificate = await insert(c, "document_vault", {
    storage_path: `pending://purge-paper/${u}/certificate.pdf`, original_name: "certificate.pdf", entity_ref: `signature_certificate:C${u}`,
  });
  const request = await insert(c, "signature_request", {
    entity_ref: ref, doc_type: docType, document_vault_id: pdf.doc_id, content_hash: HASH, allowed_presets: ["APPROVED"], created_by: user.user_id,
    status: "COMPLETED", completed_at: new Date(), certificate_doc_id: certificate.doc_id,
  });
  const party = await insert(c, "signature_party", {
    request_id: request.request_id, sequence_no: 1, party_kind: "COUNTERPARTY", source: "ON_FILE", full_name: "Ada Testperson",
    email: `ada-${u}@example.test`, allowed_presets: ["APPROVED"], status: "SIGNED",
  });
  const theirCode = await insert(c, "signature_otp", { entity_ref: ref, content_hash: HASH, sent_to: `ada-${u}@example.test`, code_hash: "x", expires_at: soon, party_id: party.party_id });
  const theirs = await insert(c, "document_signature", {
    ...base, signer_name: "Ada Testperson", assurance_level: "AES", party: "EXTERNAL", identity_source: "DECLARED", verify_code: `V${u}B`,
    otp_challenge_id: theirCode.otp_id, signature_request_id: request.request_id, signed_at: "2026-12-20T10:00:00Z",
  });

  // Printed, signed by hand, scanned back.
  const scan = await insert(c, "document_vault", { storage_path: `pending://purge-paper/${u}/scan.pdf`, original_name: "scan.pdf", entity_ref: ref });
  const print = await insert(c, "signature_print_job", {
    entity_ref: ref, doc_type: docType, document_vault_id: pdf.doc_id, content_hash: HASH, print_code: printCode(), request_id: request.request_id,
    party_id: party.party_id, scan_vault_id: scan.doc_id,
  });
  await insert(c, "signature_ingest", { source: "UPLOAD", document_vault_id: scan.doc_id, print_job_id: print.print_job_id });

  // Everyday work around it.
  const bell = await insert(c, "notification", { title: "Signed", entity_ref: ref, user_id: user.user_id });
  await insert(c, "reminder", { rule_key: `sign-${u}`, entity_ref: ref });
  const todo = await insert(c, "task", { title: "Chase the signature", created_by: user.user_id, entity_type: ref.split(":")[0], entity_id: ref.split(":")[1] });
  await insert(c, "workspace_reminder", { owner_type: "task", owner_id: todo.task_id, ordinal: 1 });
  await insert(c, "calendar_event", { title: "Go through the paper", start_at: soon, end_at: soon, entity_type: ref.split(":")[0], entity_id: ref.split(":")[1] });
  const link = await insert(c, "secure_link", { token_hash: `s-${u}`, target_kind: "VAULT_DOC", target_ref: `document_vault:${pdf.doc_id}`, entity_ref: ref, created_by: user.user_id, expires_at: soon });
  await insert(c, "secure_link_view", { secure_link_id: link.secure_link_id });
  const card = await insert(c, "ai_document", { source_kind: ref.split(":")[0], source_ref: ref });
  await insert(c, "ai_chunk", { ai_document_id: card.ai_document_id, chunk_no: 1, content: "A paper" });

  // An email written and never sent, and one conversation about it.
  const draft = await insert(c, "email_draft", { user_id: user.user_id, email_connection_id: connection.email_connection_id, entity_ref: ref, subject: "Your paper" });
  const queued = await insert(c, "email_send_queue", { email_connection_id: connection.email_connection_id, payload: { entity_ref: ref }, email_draft_id: draft.email_draft_id, status: "HELD", release_at: soon });
  const thread = await insert(c, "email_thread", { email_connection_id: connection.email_connection_id, thread_key: `thread-${u}`, subject: "About your paper", entity_ref: ref });
  const received = await insert(c, "email_message", { email_thread_id: thread.email_thread_id, email_connection_id: connection.email_connection_id, direction: "IN", from_address: `ada-${u}@example.test`, subject: "About your paper" });
  const sent = await insert(c, "email_message", { email_thread_id: thread.email_thread_id, email_connection_id: connection.email_connection_id, direction: "OUT", from_address: connection.email_address, subject: "About your paper" });
  // What the client sent us, which the Library filed under the paper.
  const theirFile = await insert(c, "document_vault", { storage_path: `pending://purge-paper/${u}/packing-list.pdf`, original_name: "packing-list.pdf", entity_ref: ref });
  const incoming = await insert(c, "email_attachment", { email_message_id: received.email_message_id, vault_id: theirFile.doc_id, direction: "IN", filename: "packing-list.pdf" });
  const outgoing = await insert(c, "email_attachment", { email_message_id: sent.email_message_id, vault_id: pdf.doc_id, direction: "OUT", filename: "paper.pdf" });
  const line = await insert(c, "email_send_log", { to_address: `ada-${u}@example.test`, entity_ref: ref, document_vault_id: pdf.doc_id, status: "SENT", sent_at: "2026-12-18T09:00:00Z" });

  return {
    pdf, oldPath, certificate, scan, task, window, ours, theirs, request, party, ourCode, theirCode, print, bell, todo, link, card, draft, queued,
    thread, received, sent, theirFile, incoming, outgoing, line,
  };
}

/** Tables that refuse deletion by design: what they hold about a purged record stays for good. */
async function keptForGood(c) {
  const { rows } = await c.query(
    `SELECT DISTINCT t.relname AS table_name FROM pg_trigger tg JOIN pg_class t ON t.oid = tg.tgrelid JOIN pg_proc p ON p.oid = tg.tgfoid
      WHERE p.proname = 'forbid_mutation' AND t.relnamespace = to_regnamespace(current_schema())`,
  );
  return new Set(rows.map((r) => r.table_name));
}

/** Every table of the schema where this text still appears, whatever the column. */
async function tablesHolding(c, text) {
  const { rows: tables } = await c.query(
    "SELECT relname FROM pg_class WHERE relkind IN ('r', 'p') AND NOT relispartition AND relnamespace = to_regnamespace(current_schema()) ORDER BY 1",
  );
  const sql = tables.map((t) => `SELECT '${t.relname}' AS t WHERE EXISTS (SELECT 1 FROM "${t.relname}" x WHERE strpos(x::text, $1) > 0)`).join(" UNION ALL ");
  const { rows } = await c.query(sql, [text]);
  return rows.map((r) => r.t);
}

module.exports = { uniq, one, insert, staff, mailbox, leaveTraces, keptForGood, tablesHolding };
