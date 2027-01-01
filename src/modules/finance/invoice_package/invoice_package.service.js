/**
 * The supporting bills of a final invoice (BIL-05, owner decisions, 28/12/2026).
 *
 * ── WHERE THE BILLS COME FROM ───────────────────────────────────────────────
 *
 * The file's reconciliation. Somebody was given money, paid, and brought back
 * the carrier's invoice: it is on the line it justifies, and the invoice bills
 * that line. So nothing is copied: the list is read from the sheet each time,
 * under what Finance decided here (`invoice_bill`: a tick, an amount, a note),
 * until the invoice is sent for approval. From then on every tick is written
 * down, so that a paper Operations adds afterwards joins nothing by itself.
 *
 * A bill the sheet does not have is brought in here, on its line, and is put on
 * the sheet too, for Operations to see.
 *
 * ── WHAT IS CHECKED, AND WHEN ───────────────────────────────────────────────
 *
 * An invoice is not sent for approval while something it asks the client to pay
 * back is not proved: its bills come to what is billed, to the franc, or it has
 * none and somebody wrote why. Each ticked bill is opened too: a scan that does
 * not open is found out here, never by the client.
 *
 * ── ONE APPROVAL, AND ONE MORE WHEN SOMETHING CHANGES ───────────────────────
 *
 * Whoever approves the invoice approves its bills: they are on the same page.
 * What was approved is kept as a fingerprint (rules.printOf). A tick, an amount
 * or a note changed on an issued invoice gives another one, and the package
 * goes back to its own chain (16041, the CEO) before the client can have it.
 *
 * ── ONLY THIS FILE, ONLY THIS CLIENT ────────────────────────────────────────
 *
 * Every document is looked up through the invoice's own file and client
 * (repo.documentFor), whatever a request names. Papers this app writes for
 * ourselves are listed when they stand on the sheet and can never be ticked.
 */
"use strict";

const repo = require("./invoice_package.repo");
const rules = require("./invoice_package.rules");
const files = require("./invoice_package.files");
const events = require("./invoice_package.events");
const { atomically } = require("../../../shared/db/tx");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { isDocType, COST_PROOF_TYPES, COST_PROOF_MAX_BYTES } = require("../../vault/document_vault/document_vault.types");
const { PERSONAL_TYPES } = require("../../vault/document_vault/document_vault.library");
const { contentTypeForPath } = require("../../vault/document_vault/document_vault.mime");
const { sniffContentType } = require("../../vault/document_vault/document_vault.service");
const pdfWork = require("../../../services/pdf-work");
const onApproved = require("../../../services/workflow/on-approved");
const { refusalOf } = require("../../../services/workflow/refusal");
const { AppError } = require("../../../utils/errors");

// Read when used: the reconciliation, the vault and the approval engine reach back into the modules.
const reconciliation = () => require("../../costing/dossier_reconciliation/dossier_reconciliation.service");
const vault = () => require("../../vault/document_vault/document_vault.service");
const executor = () => require("../../../services/workflow/executor");
const bundles = () => require("../../portal/invoice_bundle.service");

const ref = (id) => `${events.PREFIX}:${id}`;
const notFound = () => new AppError("NOT_FOUND", "Final invoice not found", 404);
const conflict = (code, message, details) => new AppError(code, message, 409, details);

/** A paper this app wrote, or somebody's own: never sent to a client as a bill. */
const isOurs = (d) => {
  const type = d.doc_type;
  if (!type || type === "COST_PROOF") return false;
  return isDocType(type) || PERSONAL_TYPES.includes(type) || type.startsWith("EMP_");
};

/* ── reading ────────────────────────────────────────────────────────────── */

/** The documents the file offers, and what the sheet says each is worth. */
async function offeredBy(client, dossierId) {
  if (!dossierId) return { status: null, offered: [] };
  // One after the other: they share one connection.
  const sheet = await reconciliation().sheetFor(client, { dossierId });
  const onSheet = await repo.sheetDocuments(client, dossierId);
  const onCosts = await repo.costDocuments(client, dossierId);
  // What a line really cost is worked out by the sheet when nobody typed it.
  const cost = new Map(sheet.lines.map((l) => [l.costing_line_id, l.actual_ttc]));
  const rows = onSheet.map((r) => ({ ...r, actual_ttc: cost.has(r.costing_line_id) ? cost.get(r.costing_line_id) : r.actual_ttc }));
  return {
    status: sheet.status,
    offered: [
      ...rules.fromSheet(rows, { rate: rows.length ? rows[0].exchange_rate_to_xaf : 1 }),
      ...onCosts.map((r) => ({ ...r, amount: Math.round(Number(r.amount)), source: "COST" })),
    ],
  };
}

/** Everything about one invoice's bills, as the database has it now. */
async function read(client, invoiceId, { lock = false } = {}) {
  const inv = await repo.invoice(client, invoiceId, { lock });
  if (!inv) throw notFound();
  const [lines, stored, reasons, pkg, headings, file] = [
    await repo.lines(client, invoiceId), await repo.stored(client, invoiceId), await repo.reasons(client, invoiceId),
    await repo.standing(client, invoiceId, { lock }), await repo.headings(client), await offeredBy(client, inv.dossier_id),
  ];
  const used = new Map((inv.dossier_id ? await repo.usedElsewhere(client, { invoiceId, dossierId: inv.dossier_id }) : [])
    .map((r) => [rules.keyOf(r.dictionary_item_id, r.doc_id), Number(r.amount) || 0]));
  const checked = Boolean(pkg && pkg.checked_at);
  const issued = rules.isIssued(inv.status);
  const back = rules.tickBack({
    lines, headings, order: Array.isArray(inv.family_order) ? inv.family_order : null,
    offered: file.offered, stored, reasons, used, ours: isOurs,
    untouched: !issued || !(checked || (pkg && pkg.submitted_at)),
    forgiving: issued && !checked,
  });
  const print = rules.printOf(back);
  return { inv, pkg, back, print, stage: rules.stageOf(inv.status, pkg, print), sheetStatus: file.status, forgiving: issued && !checked };
}

/** The documents behind the ticks, each once, with where its file is. */
function tickedDocs(back) {
  const seen = new Set();
  return rules.ticked(back).filter((b) => !seen.has(b.doc_id) && seen.add(b.doc_id));
}
const onFile = (docs) => docs.filter((d) => d.state === "ON_FILE");

/** A bill as a screen shows it: never where its file is kept. */
function billView({ storage_path: path, content_hash: _hash, ...b }) {
  return { ...b, content_type: path ? contentTypeForPath(path) : null };
}

function sendView(s) {
  return {
    send_id: s.invoice_package_send_id, sent_at: s.sent_at, sent_by_name: s.sent_by_name || null, to: s.sent_to, cc: s.sent_cc || [],
    subject: s.sent_subject, language: s.language, carried_by: s.carried_by, on_portal: s.on_portal, withheld: s.withheld,
    documents: s.documents, has_file: Boolean(s.package_doc_id),
  };
}

/** What the Supporting Bills page reads. `files` is what opening the ticked ones found (`check`). */
async function view(client, { invoiceId }) {
  const at = await read(client, invoiceId);
  const { inv, pkg, back, stage } = at;
  const [sends, shared] = [await repo.sends(client, invoiceId), await bundles().published(client, { invoiceId })];
  return {
    invoice: {
      invoice_id: inv.invoice_id, doc_number: inv.doc_number, status: inv.status, issued: rules.isIssued(inv.status), currency: inv.currency,
      total_ttc: Number(inv.total_ttc), client_id: inv.client_id, client_name: inv.client_name || null,
      dossier_id: inv.dossier_id, dossier_ref: inv.dossier_ref || null,
    },
    sheet_status: at.sheetStatus,
    stage,
    editable: rules.isOpen(stage),
    may_explain_difference: at.forgiving,
    approval_note: stage === "REJECTED" && pkg ? pkg.approval_note : null,
    // Who sent the bills back, when, and why.
    refusal: stage === "REJECTED" ? await refusalOf(client, ref(invoiceId)) : null,
    submitted_at: pkg ? pkg.submitted_at : null,
    charges: back.charges.map((c) => ({ ...c, bills: c.bills.map(billView) })),
    others: back.others.map(billView),
    blockers: rules.blockersOf(back),
    totals: {
      billed: rules.sum(back.charges.filter((c) => c.repaid).map((c) => c.billed)),
      covered: rules.sum(back.charges.filter((c) => c.repaid).map((c) => c.covered)),
      documents: tickedDocs(back).length,
    },
    sends: sends.map(sendView),
    portal: shared,
  };
}

/** Opens each ticked document and says what was found. Its own request: twenty scans take a moment. */
async function check(client, { invoiceId, slug = null }) {
  const { back } = await read(client, invoiceId);
  const found = await files.check(onFile(tickedDocs(back)), { slug });
  return {
    files: [...found].map(([doc_id, f]) => ({ doc_id, ...f })),
    blockers: rules.blockersOf(back, stateMap(found)),
  };
}
const stateMap = (found) => new Map([...found].map(([id, f]) => [id, f.state]));

/** What the file has that could be put on a line, for "Choose From the File". */
async function documents(client, { invoiceId }) {
  const inv = await repo.invoice(client, invoiceId);
  if (!inv) throw notFound();
  return (await repo.documentsOfFile(client, { invoiceId, dossierId: inv.dossier_id, clientId: inv.client_id }))
    .filter((d) => !isOurs(d))
    .map((d) => ({
      doc_id: d.doc_id, file_name: d.name || d.original_name || null, kind_en: d.kind_en || null, kind_fr: d.kind_fr || null,
      uploaded_at: d.uploaded_at, uploaded_by_name: d.uploaded_by_name || null, content_type: contentTypeForPath(d.storage_path),
    }));
}

/**
 * The documents of an invoice for whoever shares them (portal/invoice_bundle):
 * the same list, in the order the client reads it. One on two charges is there
 * once, under the first.
 */
async function documentsOf(client, invoiceId) {
  const { back } = await read(client, invoiceId);
  const seen = new Set();
  return [...back.charges.flatMap((c) => c.bills), ...back.others]
    .sort((a, b) => Number(b.included) - Number(a.included))
    .filter((b) => b.state === "ON_FILE" && !seen.has(b.doc_id) && seen.add(b.doc_id))
    .map((b) => ({
      doc_id: b.doc_id, note: b.note, original_name: b.file_name, storage_path: b.storage_path, uploaded_at: b.uploaded_at,
      line_label: b.charge.label, justification_required: b.included,
    }));
}

/* ── changing ───────────────────────────────────────────────────────────── */

const LOCKED = {
  WITH_INVOICE: "This invoice is waiting for approval. Its bills can be changed once it comes back.",
  PENDING: "These supporting bills are waiting for approval. Take them back to change them.",
  CLOSED: "This invoice was cancelled, so its supporting bills can no longer be changed.",
};
function assertOpen(stage) {
  if (!rules.isOpen(stage)) throw conflict("PACKAGE_LOCKED", LOCKED[stage] || LOCKED.CLOSED, { stage });
}

/** One change, on an invoice held until it is saved: nobody submits or sends it meanwhile. */
async function changing(client, invoiceId, work) {
  await atomically(client, async () => {
    const at = await read(client, invoiceId, { lock: true });
    assertOpen(at.stage);
    await work(at);
  });
  return view(client, { invoiceId });
}

const allBills = (back) => [...back.charges.flatMap((c) => c.bills), ...back.others];
const billOf = (back, itemId, docId) => allBills(back).find((b) => b.dictionary_item_id === itemId && b.doc_id === docId) || null;
const chargeOf = (back, itemId) => back.charges.find((c) => c.dictionary_item_id === itemId) || null;
const record = (client, { invoiceId, actor, action, before, after, ip = null }) =>
  audit(client, { actorUserId: actor.user_id || null, action, moduleKey: events.MODULE, entityRef: ref(invoiceId), before, after, ip });

function assertCharge(back, itemId) {
  if (!chargeOf(back, itemId)) throw conflict("NOT_ON_THIS_INVOICE", "That charge is no longer on this invoice. Open its supporting bills again.");
}
const notOfThisFile = () => conflict("NOT_ON_THIS_FILE", "That document does not belong to this invoice's file and client.");
const oursOnly = () => conflict("INTERNAL_DOCUMENT", "That document is an internal paper. It cannot be sent to a client.");

/** A document of the file, put on a charge of the invoice. */
async function addBill(client, { invoiceId, itemId, docId, amount = null, note = null, actor = {}, ip = null }) {
  return changing(client, invoiceId, async ({ inv, back }) => {
    assertCharge(back, itemId);
    const doc = await repo.documentFor(client, { invoiceId, dossierId: inv.dossier_id, clientId: inv.client_id, docId });
    if (!doc) throw notOfThisFile();
    if (isOurs(doc)) throw oursOnly();
    if (rules.standingOf(doc) !== "ON_FILE") throw conflict("DOCUMENT_REMOVED", "That document is no longer in the library.");
    await repo.putBill(client, { invoiceId, itemId, docId, amount, note, included: true, source: "FILE", by: await resolveActorId(client, actor.user_id) });
    await record(client, { invoiceId, actor, ip, action: events.BILL_ADDED, after: { charge: itemId, doc_id: docId, amount } });
  });
}

/** Read as what it is, before it is kept: a bill nobody can open proves nothing. */
async function assertReadable(file) {
  const type = sniffContentType(file.buffer, String(file.mimetype || "").toLowerCase()) || "";
  const kind = type === "application/pdf" ? "pdf" : type.startsWith("image/") ? "image" : null;
  if (!kind) return;
  try {
    await pdfWork.pagesIn(file.buffer, kind);
  } catch (err) {
    if (err.code === "PROTECTED") throw new AppError("BAD_FILE", "This PDF is protected by a password. Save it without the password, then upload it again.", 422);
    if (err.code === "UNREADABLE") throw new AppError("BAD_FILE", "This file is damaged and cannot be opened. Scan it again, or ask for another copy.", 422);
    throw err;
  }
}

/** A bill the file did not have, brought in on the line it proves, and put on the sheet for Operations. */
async function uploadBill(client, { invoiceId, itemId, amount = null, note = null, file, slug = null, actor = {}, ip = null }) {
  const before = await read(client, invoiceId);
  assertOpen(before.stage);
  assertCharge(before.back, itemId);
  await assertReadable(file);
  const { inv } = before;
  const doc = await vault().createDocument(client, {
    file, originalName: file.originalname || null, docType: "COST_PROOF", entityRef: ref(invoiceId), dossierId: inv.dossier_id, clientId: inv.client_id,
    maxBytes: COST_PROOF_MAX_BYTES, allowedTypes: COST_PROOF_TYPES, sniff: true, slug, actor,
  });
  return changing(client, invoiceId, async ({ back }) => {
    assertCharge(back, itemId);
    if (inv.dossier_id) await reconciliation().fileEvidence(client, { dossierId: inv.dossier_id, itemId, docId: doc.doc_id, note, amount, actor, ip });
    await repo.putBill(client, { invoiceId, itemId, docId: doc.doc_id, amount, note, included: true, source: "UPLOAD", by: await resolveActorId(client, actor.user_id) });
    await record(client, { invoiceId, actor, ip, action: events.BILL_ADDED, after: { charge: itemId, doc_id: doc.doc_id, amount, uploaded: true } });
  });
}

/** A tick, an amount or a note. What is not said stays as it is. */
async function changeBill(client, { invoiceId, itemId, docId, patch, actor = {}, ip = null }) {
  return changing(client, invoiceId, async ({ back }) => {
    const bill = billOf(back, itemId, docId);
    if (!bill) throw notOfThisFile();
    const next = {
      included: patch.included === undefined ? bill.included : patch.included,
      amount: patch.amount === undefined ? bill.amount : patch.amount,
      note: patch.note === undefined ? bill.note : patch.note || null,
    };
    if (next.included && bill.state === "OURS") throw oursOnly();
    if (patch.included && bill.state !== "ON_FILE") throw conflict("DOCUMENT_REMOVED", "That document is no longer in the library.");
    await repo.putBill(client, { invoiceId, itemId, docId, ...next, source: bill.source, by: await resolveActorId(client, actor.user_id) });
    await record(client, {
      invoiceId, actor, ip, action: events.BILL_CHANGED,
      before: { charge: itemId, doc_id: docId, included: bill.included, amount: bill.amount, note: bill.note }, after: next,
    });
  });
}

/** One that was added on this invoice, taken off again. One the file offers is unticked instead. */
async function removeBill(client, { invoiceId, itemId, docId, actor = {}, ip = null }) {
  return changing(client, invoiceId, async ({ inv, back }) => {
    const bill = billOf(back, itemId, docId);
    if (!bill || !bill.removable) throw conflict("PACKAGE_BILL_KEPT", "This document comes from the file's reconciliation. Untick it to leave it out.");
    await repo.dropBill(client, { invoiceId, itemId, docId });
    if (bill.uploaded_here && inv.dossier_id) await reconciliation().dropEvidence(client, { dossierId: inv.dossier_id, docId, actor, ip });
    await record(client, { invoiceId, actor, ip, action: events.BILL_REMOVED, before: { charge: itemId, doc_id: docId, amount: bill.amount } });
  });
}

/** Why a charge has no bill. Empty takes the reason back. */
async function giveReason(client, { invoiceId, itemId, reason, actor = {}, ip = null }) {
  return changing(client, invoiceId, async ({ back }) => {
    assertCharge(back, itemId);
    const was = chargeOf(back, itemId).reason;
    await repo.putReason(client, { invoiceId, itemId, reason: reason || null, by: await resolveActorId(client, actor.user_id) });
    await record(client, { invoiceId, actor, ip, action: events.REASON_GIVEN, before: { charge: itemId, reason: was }, after: { reason: reason || null } });
  });
}

/* ── the check before anybody approves ──────────────────────────────────── */

const francs = (n) => `${new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(Number(n || 0))} XAF`;
/** One blocker in a sentence a person can act on. */
const SAID = {
  MISMATCH: (b) => `${b.label}: its bills come to ${francs(b.covered)} and the invoice says ${francs(b.billed)}`,
  AMOUNT_MISSING: (b) => `${b.label}: a bill has no amount`,
  NO_BILL: (b) => `${b.label}: no bill and no reason`,
  FILE_MISSING: (b) => `${b.file_name || "A document"}: its file is missing`,
  FILE_REMOVED: (b) => `${b.file_name || "A document"}: it was removed from the library`,
  FILE_UNREADABLE: (b) => `${b.file_name || "A document"}: it is damaged and cannot be opened`,
  FILE_PROTECTED: (b) => `${b.file_name || "A document"}: it is protected by a password`,
  FILE_UNSUPPORTED: (b) => `${b.file_name || "A document"}: this kind of file has no pages to join`,
};
function assertComplete(blockers) {
  if (!blockers.length) return;
  const said = blockers.slice(0, 6).map((b) => SAID[b.code](b));
  const more = blockers.length - said.length;
  throw new AppError(
    "SUPPORTING_BILLS_INCOMPLETE",
    `The supporting bills are not complete. ${said.join("; ")}${more > 0 ? `; and ${more} more` : ""}. Open Supporting Bills on this invoice to complete them.`,
    422,
    { blockers },
  );
}

/** Every ticked bill opened, before a transaction is held: the answers are kept for the check inside it. */
async function assertReady(client, { invoiceId, slug = null }) {
  const at = await read(client, invoiceId);
  assertComplete(rules.blockersOf(at.back, stateMap(await files.check(onFile(tickedDocs(at.back)), { slug }))));
  return at;
}

/** Every tick written down as it stands, so nothing joins or leaves it by itself. */
async function writeDown(client, { invoiceId, back, actor }) {
  const by = await resolveActorId(client, actor.user_id);
  for (const b of allBills(back)) {
    if (!b.dictionary_item_id) continue;
    await repo.putBill(client, { invoiceId, itemId: b.dictionary_item_id, docId: b.doc_id, amount: b.amount, note: b.note, included: b.included, source: b.source, by });
  }
}

/**
 * The invoice is being sent for approval, in its own transaction and after its
 * lines were written: its bills go with it (final_invoice.service.submit).
 */
async function submitWithInvoice(client, { invoiceId, actor = {} }) {
  const { back, print } = await read(client, invoiceId);
  assertComplete(rules.blockersOf(back));
  await writeDown(client, { invoiceId, back, actor });
  await repo.setStanding(client, invoiceId, {
    approval_state: "WITH_INVOICE", checked_at: new Date(), submitted_print: print, submitted_by: await resolveActorId(client, actor.user_id),
    submitted_at: new Date(), approved_print: null, decided_at: null, approval_note: null,
  });
}

/* ── its own chain, once the invoice is issued ──────────────────────────── */

async function submit(client, { invoiceId, slug = null, actor = {}, ip = null }) {
  await assertReady(client, { invoiceId, slug });
  await atomically(client, async () => {
    const { inv, pkg, back, print, stage } = await read(client, invoiceId, { lock: true });
    if (stage === "APPROVED") throw conflict("PACKAGE_APPROVED", "These supporting bills are already approved. They can be sent to the client.");
    if (stage === "DRAFT") throw conflict("PACKAGE_DRAFT", "The supporting bills are approved with the invoice. Send the invoice for approval.");
    if (stage !== "TO_APPROVE" && stage !== "REJECTED") assertOpen(stage);
    assertComplete(rules.blockersOf(back));
    await writeDown(client, { invoiceId, back, actor });
    await repo.setStanding(client, invoiceId, {
      approval_state: "PENDING", submitted_print: print, submitted_at: new Date(), submitted_by: await resolveActorId(client, actor.user_id),
      // What was approved with the invoice stays the version to come back to.
      approved_print: pkg ? rules.approvedPrint(pkg) : null, approval_note: null, decided_at: null,
    });
    const started = await executor().start(client, {
      eventTypeKey: events.SUBMITTED, entityRef: ref(invoiceId), amountXaf: Number(inv.total_ttc) || null, actorUserId: actor.user_id || null,
    });
    // No chain applies: approved as it stands, as everywhere else in the product.
    const asItStands = Boolean(started && started.autoApproved && !started.alreadyPending);
    if (asItStands) await repo.setStanding(client, invoiceId, { approval_state: "APPROVED", approved_print: print, decided_at: new Date() });
    await record(client, { invoiceId, actor, ip, action: events.SUBMITTED, after: { approval_state: asItStands ? "APPROVED" : "PENDING", documents: tickedDocs(back).length } });
  });
  return view(client, { invoiceId });
}

async function withdraw(client, { invoiceId, actor = {}, ip = null }) {
  await atomically(client, async () => {
    const { stage } = await read(client, invoiceId, { lock: true });
    if (stage !== "PENDING") throw conflict("PACKAGE_NOT_PENDING", "These supporting bills are not waiting for approval.");
    await executor().closeForEntity(client, ref(invoiceId), { note: "Withdrawn by Finance to change the supporting bills." });
    await repo.setStanding(client, invoiceId, { approval_state: null });
    await record(client, { invoiceId, actor, ip, action: events.WITHDRAWN, after: { approval_state: null } });
  });
  return view(client, { invoiceId });
}

/** The chain's answer. A package that is no longer waiting is left as it is. */
async function decided(client, { id, actor = {}, approved }) {
  const pkg = await repo.standing(client, id, { lock: true });
  if (!pkg || pkg.approval_state !== "PENDING") return null;
  const note = approved ? null : await repo.refusalNote(client, ref(id));
  await repo.setStanding(client, id, {
    approval_state: approved ? "APPROVED" : "REJECTED", decided_at: new Date(), approval_note: note,
    ...(approved ? { approved_print: pkg.submitted_print } : {}),
  });
  await record(client, { invoiceId: id, actor, action: approved ? events.APPROVED : events.REJECTED, after: { approval_state: approved ? "APPROVED" : "REJECTED", ...(note ? { note } : {}) } });
  return repo.standing(client, id);
}
onApproved.register(events.PREFIX, (client, { id, actor }) => decided(client, { id, actor: actor || {}, approved: true }), { atomic: true });
onApproved.registerReject(events.PREFIX, (client, { id, actor }) => decided(client, { id, actor: actor || {}, approved: false }));

/** Whether a file can be invoiced yet: once its reconciliation is settled, and never before. */
const fileReady = (client, { dossierId }) => reconciliation().invoiceStanding(client, { dossierId });

module.exports = {
  fileReady, read, view, check, documents, documentsOf, tickedDocs, ref,
  addBill, uploadBill, changeBill, removeBill, giveReason,
  assertReady, assertComplete, submitWithInvoice, submit, withdraw,
};
