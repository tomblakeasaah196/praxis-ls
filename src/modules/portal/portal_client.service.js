/**
 * Client portal (redesign, PR 1) — what the new client screens read and do.
 *
 * The first portal answered "does a shipment exist" and "is there an invoice".
 * A client could not send the document we were waiting for, could not tell us
 * they had paid, could not see where a shipment had got to without opening it,
 * and could not add a colleague. This service is those four things, plus the
 * staff half of each (review an upload, confirm a payment claim, ask for a
 * document), because a portal where the client can act and nobody on our side
 * can answer is worse than one where nobody can act.
 *
 * ── RULES THAT HOLD EVERYWHERE BELOW ───────────────────────────────────────
 *
 *   · `clientId` comes from the portal GRANT (controller), never the request.
 *     Everything is re-scoped to it in SQL (portal_client.repo), and a row that
 *     is not this client's is reported as NOT_FOUND, never as FORBIDDEN.
 *   · A client can PROPOSE and never POST. An upload is a PENDING vault row
 *     until staff accept it; a payment claim is a `payment_proof` until finance
 *     confirms it, and confirming only DRAFTS a receipt through the receivables
 *     service, whose posting keeps its own approval.
 *   · Every staff decision is audited, and every client submission raises an
 *     event the notification layer routes to the people who work it.
 */
"use strict";

const crypto = require("crypto");
const repo = require("./portal_client.repo");
const tasks = require("./portal_client.tasks");
const bundles = require("./invoice_bundle.service");
const chat = require("./portal_chat.service");
const quotations = require("./portal_quotation.service");
const portal = require("./portal.service");
const vault = require("../vault/document_vault/document_vault.service");
const { contentTypeForPath } = require("../vault/document_vault/document_vault.mime");
const shipmentDetails = require("../operations/shipment_details/shipment_details.service");
const letterhead = require("../master/entity-letterhead.service");
const receivables = require("../finance/smart_receivables/smart_receivables.service");
const compliance = require("../master/compliance/compliance.service");
const nested = require("../master/_shared/nested");
const { clientPortal: rules } = require("@praxis/shared");
const { atomically } = require("../../shared/db/tx");
const { emitEvent, audit, resolveActorId } = require("../../shared/events/emit");
const { logger } = require("../../config/logger");
const { AppError } = require("../../utils/errors");

const MODULE_OPS = "MOD-29";
const MODULE_FINANCE = "MOD-52";
const decisions = require("../../services/workflow/decisions");
const { companyToday } = require("../../services/documents/numbering.service");
// Read when used: the sender reaches email, push and branding.
const notify = () => require("./portal_notify.service");

/**
 * What a client sent now waits on staff: on the Approvals list and in Awaiting
 * Me for whoever may review it (owner, 10/12/2026). Staff hear about it from
 * notify-events in that event's own words, so this tells nobody twice.
 */
async function waitForReview(c, { entityRef, clientId, kind }) {
  const proof = kind === "proof";
  await decisions.open(c, {
    entityRef,
    moduleKey: proof ? MODULE_FINANCE : MODULE_OPS,
    // The grant each review route asks for (portal_auth.routes.js).
    action: proof ? "create" : "edit",
    label: proof ? "Client payment proof" : "Client document or answer",
    url: proof ? "/billing/invoices?view=ageing" : `/master/clients?focus=${clientId}`,
    notify: false,
  });
}

/** What a client may send: a scan, a phone photo, or a PDF. Checked on the
 *  DECODED, sniffed bytes by the vault — a renamed .exe is refused on content. */
const UPLOAD_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

const notFound = (what = "That item") => new AppError("NOT_FOUND", `${what} was not found`, 404);
const n = (v) => (v === null || v === undefined || v === "" ? 0 : Number(v));
const round2 = (v) => Math.round(n(v) * 100) / 100;

/* ── shaping ────────────────────────────────────────────────────────────── */

/**
 * The transport mode a card's icon shows, from the service type key the
 * tenant chose (`SEA_FREIGHT_IMPORT`, `AIR_EXPORT`, `HINTERLAND_TRANSIT` …).
 * A best reading of a free-text key, and only ever decorative: nothing
 * downstream branches on it.
 */
function modeOf(serviceKey) {
  const k = String(serviceKey || "").toUpperCase();
  if (/AIR/.test(k)) return "AIR";
  if (/SEA|OCEAN|MARITIME|FCL|LCL/.test(k)) return "SEA";
  if (/RAIL/.test(k)) return "RAIL";
  if (/WAREHOUS|STORAGE|BONDED|ENTREPOT/.test(k)) return "STORAGE";
  if (/ROAD|TRUCK|HAULAGE|HINTERLAND|INLAND|DELIVERY|TRANSPORT/.test(k)) return "ROAD";
  if (/CUSTOMS|CLEARANCE|DOUANE|TRANSIT/.test(k)) return "CUSTOMS";
  return "OTHER";
}

const pick = (lang, en, fr) => (lang === "fr" ? fr || en : en || fr) || null;

function shipmentCard(row, lang, openRequests = 0) {
  const total = n(row.stages_total);
  const done = n(row.stages_done);
  return {
    dossier_id: row.dossier_id,
    ref: row.ref,
    title: row.title || null,
    status: row.status,
    mode: modeOf(row.service_key),
    service: pick(lang, row.service_en, row.service_fr),
    origin: row.origin || null,
    destination: row.destination || null,
    // The actual arrival supersedes the estimate once recorded — the same rule
    // shipment_details applies to ETA/ATA (LAST wins).
    arrival: row.ata || row.eta || null,
    arrived: !!row.ata,
    transport_ref: row.bl_mawb || null,
    conveyance: row.vessel_flight || null,
    progress: { done, total, percent: total ? Math.round((done / total) * 100) : 0 },
    current_step: done >= total && total > 0 ? null : pick(lang, row.current_label_en, row.current_label),
    current_status: row.current_status || null,
    next_due: row.next_due || null,
    last_update: row.last_done_at || null,
    created_at: row.created_at,
    open_requests: openRequests,
  };
}

function requestView(row) {
  return {
    client_request_id: row.client_request_id,
    dossier_id: row.dossier_id,
    dossier_ref: row.dossier_ref || null,
    source: row.source,
    kind: row.kind,
    doc_type_code: row.doc_type_code,
    party_document_type_id: row.party_document_type_id || null,
    doc_type_en: row.doc_type_en || null,
    doc_type_fr: row.doc_type_fr || null,
    title: row.title,
    note: row.note,
    due_on: row.due_on,
    status: row.status,
    answer_text: row.answer_text,
    answer_doc_id: row.answer_doc_id,
    answer_doc_name: row.answer_doc_name || null,
    answered_at: row.answered_at,
    review_note: row.review_note,
    created_at: row.created_at,
  };
}

/** The client's reading of an invoice: what is left, and what state that is. */
function invoiceView(row, asOf) {
  const total = round2(row.total_ttc);
  const paid = round2(row.allocated);
  // A credit note takes off what is left to pay, and is never called a payment.
  const credited = round2(row.credited || 0);
  const inReview = round2(row.in_review);
  const outstanding = Math.max(0, round2(total - paid - credited));
  let state;
  if (["CANCELLED", "REVERSED"].includes(row.status)) state = "CANCELLED";
  // Credited in full with nothing paid: the invoice was cancelled, not settled.
  else if (outstanding <= 0.005) state = credited > 0 && paid <= 0 ? "CANCELLED" : "PAID";
  else if (inReview > 0 && inReview >= outstanding - 0.005) state = "IN_REVIEW";
  else if (row.payment_due_on && row.payment_due_on < asOf) state = "OVERDUE";
  else if (paid > 0) state = "PART_PAID";
  else state = "DUE";
  const days = row.payment_due_on
    ? Math.round((Date.parse(row.payment_due_on) - Date.parse(asOf)) / 86400000)
    : null;
  return {
    invoice_id: row.invoice_id,
    doc_number: row.doc_number,
    issued_on: row.issued_on,
    payment_due_on: row.payment_due_on,
    days_to_due: days,
    currency: row.currency || "XAF",
    // The one of our companies that issued it, and that is paid for it (POR-18).
    entity_id: row.entity_id || null,
    entity_name: row.entity_name || null,
    total,
    paid,
    credited,
    in_review: inReview,
    outstanding: state === "CANCELLED" ? 0 : outstanding,
    state,
    dossier_id: row.dossier_id,
    dossier_ref: row.dossier_ref || null,
    // Supporting documents finance shared with it (14160) — the paperclip count.
    documents_count: Number(row.documents_count || 0),
  };
}

/** Balance due and overdue, per currency — a client billed in XAF and EUR
 *  must never see the two added together. */
function totalsByCurrency(invoices) {
  const byCcy = new Map();
  for (const i of invoices) {
    if (["PAID", "CANCELLED"].includes(i.state)) continue;
    const t = byCcy.get(i.currency) || { currency: i.currency, due: 0, overdue: 0, count: 0 };
    t.due = round2(t.due + i.outstanding);
    if (i.state === "OVERDUE") t.overdue = round2(t.overdue + i.outstanding);
    t.count += 1;
    byCcy.set(i.currency, t);
  }
  return [...byCcy.values()].sort((a, b) => b.due - a.due);
}

/* ── what the client is asked for (14260) ──────────────────────────────── */

/**
 * Materialise what this client owes: the compliance engine names the
 * client's activation document types (exemptions applied), and the repo adds
 * the active requirement rules and de-duplicates both through the one link
 * between the two registries (portal_client.repo syncRuleRequests).
 */
async function syncRequests(c, clientId) {
  const activation = await compliance.activationDocTypes(c, { kind: "client", partyId: clientId });
  await repo.syncRuleRequests(c, clientId, { activationTypeIds: activation.map((t) => t.document_type_id) });
}

/* ── identity + home ────────────────────────────────────────────────────── */

async function clientIdentity(c, { clientId }) {
  const row = await repo.clientIdentity(c, clientId);
  if (!row) return null;
  return { client_id: row.client_id, name: row.name, legal_name: row.legal_name || null, language: row.preferred_language || null };
}

const canOps = (scope) => scope === "ALL" || scope === "OPERATIONS";
const canBilling = (scope) => scope === "ALL" || scope === "BILLING";

/**
 * Everything the Home screen shows, in one read, shaped by the person's scope:
 * a finance colleague sees what is due and nothing about shipments; an
 * operations colleague sees shipments and paperwork and no amounts.
 */
async function home(c, { clientId, scope = "ALL", lang = "en", me = null, since = null }) {
  const company = await clientIdentity(c, { clientId });
  const out = { company, scope, shipments: null, requests: null, billing: null, chat: null, quotations: null };
  // The badge on the chat button (14170): what the team wrote since I last looked.
  if (me) out.chat = { unread: await chat.unread(c, { clientId, me, scope, since }) };

  if (canOps(scope)) {
    await syncRequests(c, clientId);
    const asks = (await repo.clientRequests(c, clientId)).map(requestView);
    const openByFile = countOpenByFile(asks);
    const active = await repo.shipments(c, clientId, { state: "active", limit: 50 });
    out.shipments = {
      active_count: active.length,
      items: active.slice(0, 8).map((r) => shipmentCard(r, lang, openByFile.get(r.dossier_id) || 0)),
    };
    const needed = asks.filter((r) => r.status === "OPEN" || r.status === "REJECTED");
    out.requests = {
      open_count: needed.length,
      in_review_count: asks.filter((r) => r.status === "SUBMITTED").length,
      items: needed.slice(0, 4),
    };
    // A quotation waiting for the client's answer is something they owe us
    // too: the portal's Quotations line counts it.
    out.quotations = { pending_count: await quotations.pendingCount(c, { clientId }) };
  }

  if (canBilling(scope)) {
    const asOf = await companyToday(c);
    const invoices = (await repo.billingInvoices(c, clientId)).map((r) => invoiceView(r, asOf));
    const open = invoices.filter((i) => ["DUE", "OVERDUE", "PART_PAID"].includes(i.state));
    const nextDue = open
      .filter((i) => i.payment_due_on)
      .sort((a, b) => (a.payment_due_on < b.payment_due_on ? -1 : 1))[0] || null;
    out.billing = {
      totals: totalsByCurrency(invoices),
      due_count: open.length,
      overdue_count: invoices.filter((i) => i.state === "OVERDUE").length,
      in_review_count: invoices.filter((i) => i.state === "IN_REVIEW").length,
      next_due: nextDue,
    };
  }
  return out;
}

function countOpenByFile(asks) {
  const m = new Map();
  for (const r of asks) {
    if (!r.dossier_id || !(r.status === "OPEN" || r.status === "REJECTED")) continue;
    m.set(r.dossier_id, (m.get(r.dossier_id) || 0) + 1);
  }
  return m;
}

/* ── shipments ──────────────────────────────────────────────────────────── */

async function shipments(c, { clientId, state = "active", lang = "en" }) {
  await syncRequests(c, clientId);
  const openByFile = countOpenByFile((await repo.clientRequests(c, clientId)).map(requestView));
  const rows = await repo.shipments(c, clientId, { state: ["active", "done", "all"].includes(state) ? state : "active" });
  return rows.map((r) => shipmentCard(r, lang, openByFile.get(r.dossier_id) || 0));
}

/** The facts strip a client may see — only fields the service-type owner marked
 *  client-visible, composed by the shared projection every document uses. */
async function clientFacts(c, dossierId, lang) {
  try {
    const d = await shipmentDetails.forDossier(c, dossierId, { lang, clientVisibleOnly: true });
    return {
      facets: d.facets,
      facet_order: d.facet_order,
      route_label: d.route_label,
      containers: d.containers && d.containers.enabled
        ? {
          summary: d.containers.summary,
          units: (d.containers.lines || []).flatMap((l) =>
            (Array.isArray(l.units) && l.units.length ? l.units : [{}]).map((u) => ({
              type: pick(lang, l.container_type_en, l.container_type_fr) || l.container_type_code || null,
              container_no: u.container_no || null,
              seal_no: u.seal_no || null,
              discharged_on: u.discharged_on || null,
              out_of_port_on: u.out_of_port_on || null,
              returned_on: u.returned_on || null,
            }))),
        }
        : null,
    };
  } catch (err) {
    // taxonomy: degraded-optional — the facts strip is decoration on a page whose
    // job is the progress chain; a service type with a broken field set must not
    // take the whole shipment page down with it.
    logger.warn({ err, dossier_id: dossierId }, "[portal] shipment facts unavailable");
    return null;
  }
}

/**
 * One shipment, everything the client may know about it on one screen: where it
 * is (the chain), what it is (the facts), what we need from them for it, the
 * documents filed against it and — when their scope includes money — its invoices.
 */
async function shipment(c, { clientId, dossierId, scope = "ALL", lang = "en" }) {
  const card = await repo.shipmentCard(c, clientId, dossierId);
  if (!card) throw notFound("That shipment");
  const chain = await portal.clientChain(c, { clientId, dossierId });
  const ids = await repo.stageIds(c, dossierId);
  const stageOf = new Map(ids.map((s) => [`${s.code}|${Number(s.stage_seq)}`, s]));
  const milestones = chain.milestones.map((m) => {
    const stage = stageOf.get(`${m.code}|${Number(m.stage_seq)}`) || {};
    return {
      ...m,
      label: pick(lang, m.label_en, m.label),
      milestone_instance_id: stage.milestone_instance_id || null,
      document: stage.document || null,
    };
  });

  await syncRequests(c, clientId);
  const asks = (await repo.clientRequests(c, clientId)).map(requestView).filter((r) => r.dossier_id === dossierId);
  const openCount = asks.filter((r) => r.status === "OPEN" || r.status === "REJECTED").length;
  const documents = (await portal.clientDocuments(c, { clientId })).filter((d) => d.dossier_id === dossierId);
  const today = await companyToday(c);
  const invoices = scope === "ALL"
    ? (await repo.billingInvoices(c, clientId)).filter((i) => i.dossier_id === dossierId).map((r) => invoiceView(r, today))
    : [];

  return {
    shipment: shipmentCard(card, lang, openCount),
    milestones,
    assumptions: chain.assumptions,
    facts: await clientFacts(c, dossierId, lang),
    requests: asks,
    documents,
    invoices,
  };
}

/** The document of a stage, for the client it was shown to. Any other stage, file or
 *  client gets the same answer as a document that does not exist. */
async function stageDocument(c, { clientId, dossierId, stageId }) {
  const shown = await repo.stageDocument(c, { clientId, dossierId, stageId });
  if (!shown) throw notFound("That file");
  const { doc, buffer } = await vault.fetchBytes(c, shown.doc_id);
  return { buffer, name: shown.original_name || "document", type: contentTypeForPath(doc.storage_path) };
}

/* ── requests: what we are waiting for ─────────────────────────────────── */

async function requests(c, { clientId }) {
  await syncRequests(c, clientId);
  return (await repo.clientRequests(c, clientId)).map(requestView);
}

/** The vault row for a file a client sent, PENDING until someone looks at it. */
async function storeClientFile(c, { clientId, dossierId = null, docTypeCode = null, file, entityRef, slug }) {
  if (!file) throw new AppError("FILE_REQUIRED", "Choose a file to send", 422);
  const type = docTypeCode ? await repo.documentType(c, docTypeCode) : null;
  return vault.createDocument(c, {
    entityRef,
    docType: type ? type.code : docTypeCode,
    file,
    clientId,
    dossierId,
    docTypeRefId: type ? type.ref_id : null,
    originalName: file.originalname || null,
    maxBytes: UPLOAD_MAX_BYTES,
    allowedTypes: UPLOAD_TYPES,
    sniff: true,
    status: "PENDING",
    slug,
    actor: {},
    outsider: true,
    partOf: [`client:${clientId}`, dossierId && `dossier:${dossierId}`],
  });
}

/** `BL_AWB` is one requirement and two registry types: an air file gets the
 *  air waybill, anything else the bill of lading. */
async function concreteType(c, clientId, request) {
  // A request keyed to a client document type with no dictionary twin
  // (14260 — a tenant's own "Attestation de Conformité Fiscale") files the
  // upload under the type's code; the vault takes free-text types.
  if (!request.doc_type_code) return request.files_as_code || null;
  if (request.doc_type_code !== "BL_AWB") return request.doc_type_code;
  const file = request.dossier_id ? await repo.ownsDossier(c, clientId, request.dossier_id) : null;
  return file && /AIR/i.test(file.service_key || "") ? "MAWB" : "BL";
}

/** Who at the client did it, for the team's notification: `{ name, email }`. */
const byOf = (email, name) => ({ name: name || null, email: email || null });

async function uploadForRequest(c, { clientId, requestId, file, email, name = null, slug }) {
  const request = await repo.clientRequest(c, clientId, requestId);
  if (!request) throw notFound("That request");
  if (!["OPEN", "REJECTED", "SUBMITTED"].includes(request.status)) {
    throw new AppError("REQUEST_CLOSED", "This request is already closed", 409);
  }
  const code = await concreteType(c, clientId, request);
  const doc = await storeClientFile(c, {
    clientId, dossierId: request.dossier_id, docTypeCode: code, file, entityRef: `client_request:${requestId}`, slug,
  });
  // A second file sent before anyone reviewed the first REPLACES it — the
  // reviewer must not have to guess which of two scans the client meant.
  if (request.status === "SUBMITTED" && request.answer_doc_id) await repo.archiveVaultDoc(c, request.answer_doc_id);
  await repo.submitRequest(c, { requestId, clientId, docId: doc.doc_id, email });
  await tasks.documentSent(c, { requestId, clientId, by: byOf(email, name) });
  await emitEvent(c, {
    eventTypeKey: "client_request.submitted",
    moduleKey: MODULE_OPS,
    entityRef: `client_request:${requestId}`,
    payload: { client_id: clientId, dossier_id: request.dossier_id, doc_type_code: code, kind: "DOCUMENT", by: byOf(email, name) },
  });
  await waitForReview(c, { entityRef: `client_request:${requestId}`, clientId, kind: "request" });
  return requestView(await repo.clientRequest(c, clientId, requestId));
}

async function answerRequest(c, { clientId, requestId, text, email, name = null }) {
  const request = await repo.clientRequest(c, clientId, requestId);
  if (!request) throw notFound("That request");
  if (!["OPEN", "REJECTED", "SUBMITTED"].includes(request.status)) {
    throw new AppError("REQUEST_CLOSED", "This request is already closed", 409);
  }
  await repo.submitRequest(c, { requestId, clientId, text: String(text).trim(), email });
  await tasks.documentSent(c, { requestId, clientId, by: byOf(email, name) });
  await emitEvent(c, {
    eventTypeKey: "client_request.submitted",
    moduleKey: MODULE_OPS,
    entityRef: `client_request:${requestId}`,
    payload: { client_id: clientId, dossier_id: request.dossier_id, kind: "INFO", by: byOf(email, name) },
  });
  await waitForReview(c, { entityRef: `client_request:${requestId}`, clientId, kind: "request" });
  return requestView(await repo.clientRequest(c, clientId, requestId));
}

/** "Share a document" — something nobody asked for, reviewed like everything else. */
async function shareDocument(c, { clientId, dossierId = null, docTypeCode = null, note = null, file, email, name = null, slug }) {
  if (dossierId && !(await repo.ownsDossier(c, clientId, dossierId))) throw notFound("That shipment");
  if (docTypeCode && !(await repo.documentType(c, docTypeCode))) {
    throw new AppError("BAD_DOC_TYPE", "Choose one of the listed document types", 422);
  }
  const id = crypto.randomUUID();
  const doc = await storeClientFile(c, { clientId, dossierId, docTypeCode, file, entityRef: `client_request:${id}`, slug });
  const row = await repo.insertRequest(c, {
    client_id: clientId, dossier_id: dossierId, source: "CLIENT", kind: "DOCUMENT", doc_type_code: docTypeCode,
    note, status: "SUBMITTED", answer_doc_id: doc.doc_id, answered_by_email: email, answered_at: new Date(),
  });
  await tasks.documentSent(c, { requestId: row.client_request_id, clientId, by: byOf(email, name) });
  await emitEvent(c, {
    eventTypeKey: "client_request.submitted",
    moduleKey: MODULE_OPS,
    entityRef: `client_request:${row.client_request_id}`,
    payload: { client_id: clientId, dossier_id: dossierId, doc_type_code: docTypeCode, kind: "DOCUMENT", unsolicited: true, by: byOf(email, name) },
  });
  await waitForReview(c, { entityRef: `client_request:${row.client_request_id}`, clientId, kind: "request" });
  return requestView(await repo.clientRequest(c, clientId, row.client_request_id));
}

/** A file the client sent, streamed back to them. */
async function requestFile(c, { clientId, requestId }) {
  const request = await repo.clientRequest(c, clientId, requestId);
  if (!request || !request.answer_doc_id) throw notFound("That file");
  const { doc, buffer } = await vault.fetchBytes(c, request.answer_doc_id);
  return { buffer, name: doc.original_name || "document" };
}

const documentTypes = (c) => repo.documentTypes(c);

/* ── billing ────────────────────────────────────────────────────────────── */

/** An account as the portal shows it: what a transfer needs, and nothing else of it. */
const payTo = (a) => (a
  ? {
    label: a.label || null,
    bank_name: a.bank_name || null,
    branch: a.branch || null,
    account_number: a.account_number || null,
    iban: a.iban || null,
    swift_bic: a.swift_bic || null,
    currency: a.currency || null,
    holder_name: a.holder_name || null,
  }
  : null);

/**
 * How to pay one of our companies: the account for each currency it is owed in
 * (entity-letterhead.accountToPay), the ones that share an account together.
 * `account` is null where the company has none to pay into.
 */
async function companyToPay(c, entityId, currencies) {
  const { entity, accounts } = await repo.entityForPayment(c, entityId);
  const out = [];
  for (const currency of new Set(currencies)) {
    const account = letterhead.accountToPay(entity, accounts, currency);
    const id = account ? account.treasury_account_id || null : null;
    const same = out.find((x) => Boolean(x.account) === Boolean(account) && x.id === id);
    if (same) same.currencies.push(currency);
    else out.push({ id, currencies: [currency], account });
  }
  return {
    entity_id: entityId,
    name: entity ? entity.legal_name : null,
    accounts: out.map((x) => ({ currencies: x.currencies, account: payTo(x.account) })),
  };
}

/** What a client still has to pay, and has not told us they paid. */
const OWED = ["DUE", "OVERDUE", "PART_PAID"];

/**
 * Who a client pays (POR-18): every company with an invoice still open, each
 * with its own account, the newest invoice first. A client of two companies was
 * shown the account of one of them for the invoices of both.
 *
 * With nothing open there is nobody to pay, and the page still says how to pay a
 * company the client only has one of. With several it names none: it could not
 * say which.
 */
async function companiesToPay(c, { invoices, clientEntityId }) {
  const owed = new Map();
  for (const i of invoices) {
    if (!OWED.includes(i.state) || !i.entity_id) continue;
    owed.set(i.entity_id, [...(owed.get(i.entity_id) || []), i.currency]);
  }
  if (!owed.size) {
    const known = new Set([...invoices.map((i) => i.entity_id), clientEntityId].filter(Boolean));
    if (known.size !== 1) return [];
    const only = await companyToPay(c, [...known][0], [invoices[0] ? invoices[0].currency : null]);
    return only.accounts[0].account ? [only] : [];
  }
  const out = [];
  for (const [entityId, currencies] of owed) out.push(await companyToPay(c, entityId, currencies));
  return out;
}

async function billing(c, { clientId }) {
  const asOf = await companyToday(c);
  const invoices = (await repo.billingInvoices(c, clientId)).map((r) => invoiceView(r, asOf));
  const proofs = await repo.clientProofs(c, clientId);
  const company = await repo.clientIdentity(c, clientId);
  return {
    totals: totalsByCurrency(invoices),
    invoices,
    proofs: proofs.map(proofView),
    pay_to: await companiesToPay(c, { invoices, clientEntityId: company && company.entity_id }),
  };
}

async function invoice(c, { clientId, invoiceId, lang }) {
  const detail = await portal.clientInvoice(c, { clientId, invoiceId, lang });
  const row = (await repo.billingInvoices(c, clientId)).find((r) => r.invoice_id === invoiceId);
  const entity = await repo.invoiceEntity(c, clientId, invoiceId);
  return {
    ...detail,
    summary: row ? invoiceView(row, await companyToday(c, entity && entity.entity_id)) : null,
    how_to_pay: entity && entity.entity_id ? (await companyToPay(c, entity.entity_id, [entity.currency])).accounts[0].account : null,
    // The supporting documents finance has shared with this invoice (14160).
    documents: await bundles.clientView(c, { clientId, invoiceId }),
  };
}

/**
 * The invoice as a PDF — the vaulted document of record when one exists, and
 * rendered once (then vaulted) when it does not. Serving the existing artifact
 * rather than re-rendering keeps what the client downloads identical to what
 * was issued, hash and all.
 */
async function invoicePdf(c, { clientId, invoiceId, lang, origin = null, env = "live" }) {
  const inv = await repo.invoiceEntity(c, clientId, invoiceId);
  if (!inv) throw notFound("That invoice");
  const signed = await require("../vault/document_signature/signed_paper.service").filed(c, { docType: "FINAL_INVOICE", recordId: invoiceId, origin, env });
  if (signed) return { buffer: signed.buffer, name: `${inv.doc_number || "invoice"}.pdf` };
  let doc = await repo.vaultByRef(c, `final_invoice:${invoiceId}`);
  if (!doc || !vault.hasBytes(doc.storage_path)) {
    const templates = require("../documents/template/template.service");
    const out = await templates.generate(c, {
      docType: "FINAL_INVOICE", recordId: invoiceId, actor: {}, origin, language: lang === "fr" ? "fr" : "en", env,
    });
    doc = { doc_id: out.doc_id };
  }
  const { buffer } = await vault.fetchBytes(c, doc.doc_id);
  return { buffer, name: `${inv.doc_number || "invoice"}.pdf` };
}

/* ── proof of payment ──────────────────────────────────────────────────── */

const METHODS = ["BANK", "MOBILE_MONEY", "CASH", "CHEQUE"];

function proofView(p) {
  return {
    payment_proof_id: p.payment_proof_id,
    amount: round2(p.amount),
    currency: p.currency,
    method: p.method,
    provider: p.provider,
    paid_on: p.paid_on,
    reference: p.reference,
    note: p.note,
    dossier_id: p.dossier_id,
    dossier_ref: p.dossier_ref || null,
    status: p.status,
    review_note: p.review_note,
    reviewed_at: p.reviewed_at,
    submitted_by_email: p.submitted_by_email,
    created_at: p.created_at,
    has_file: !!p.doc_id,
    allocations: (p.allocations || []).map((a) => ({ invoice_id: a.invoice_id, doc_number: a.doc_number, amount: round2(a.amount) })),
  };
}

/**
 * "I have paid." Checked the way a finance clerk would: every invoice named is
 * this client's and issued, no invoice is named twice, they were all issued by
 * one of our companies (POR-18: one transfer reaches one bank account), and the
 * amounts spread across invoices do not exceed what was paid. What is NOT
 * checked is whether the money arrived — that is the whole reason this is a
 * claim for finance to confirm rather than a receipt.
 */
async function submitProof(c, { clientId, email, name = null, amount, currency, method, provider, paidOn, reference, note, dossierId, allocations = [], file, slug }) {
  if (!file) throw new AppError("FILE_REQUIRED", "Add a photo or PDF of your receipt", 422);
  if (!METHODS.includes(method)) throw new AppError("BAD_METHOD", "Choose how you paid", 422);
  const total = round2(amount);
  if (!(total > 0)) throw new AppError("BAD_AMOUNT", "Enter the amount you paid", 422);
  if (paidOn > (await companyToday(c))) throw new AppError("BAD_DATE", "The payment date cannot be in the future", 422);

  const seen = new Set();
  const allocs = [];
  for (const a of allocations || []) {
    if (!a || !a.invoice_id || seen.has(a.invoice_id)) continue;
    seen.add(a.invoice_id);
    const amt = round2(a.amount);
    if (amt > 0) allocs.push({ invoice_id: a.invoice_id, amount: amt });
  }
  if (allocs.length) {
    const found = await repo.payableInvoices(c, clientId, allocs.map((a) => a.invoice_id));
    if (found.length !== allocs.length) throw notFound("One of those invoices");
    if (new Set(found.map((i) => i.entity_id)).size > 1) {
      throw new AppError("ONE_COMPANY", "One payment goes to one company. Send a separate proof for each company.", 422);
    }
    const spread = round2(allocs.reduce((s, a) => s + a.amount, 0));
    if (spread > total + 0.01) {
      throw new AppError("ALLOCATION_EXCEEDS", "The invoices add up to more than the amount paid", 422);
    }
  }
  if (dossierId && !(await repo.ownsDossier(c, clientId, dossierId))) throw notFound("That shipment");

  const id = crypto.randomUUID();
  const doc = await storeClientFile(c, { clientId, dossierId, docTypeCode: "PAYMENT_PROOF", file, entityRef: `payment_proof:${id}`, slug });

  await c.query("BEGIN");
  let row;
  try {
    row = await repo.insertProof(c, {
      payment_proof_id: id,
      client_id: clientId, amount: total, currency: String(currency || "XAF").toUpperCase().slice(0, 3),
      method, provider, paid_on: paidOn, reference, note, dossier_id: dossierId, doc_id: doc.doc_id,
      submitted_by_email: email,
    });
    await repo.insertProofAllocations(c, row.payment_proof_id, allocs);
    await c.query("COMMIT");
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  }
  await tasks.paymentSaid(c, { proofId: row.payment_proof_id, by: byOf(email, name) });
  await emitEvent(c, {
    eventTypeKey: "payment_proof.submitted",
    moduleKey: MODULE_FINANCE,
    entityRef: `payment_proof:${row.payment_proof_id}`,
    priority: "HIGH",
    payload: { client_id: clientId, amount: total, currency, invoices: allocs.length, by: byOf(email, name) },
  });
  await waitForReview(c, { entityRef: `payment_proof:${row.payment_proof_id}`, clientId, kind: "proof" });
  return proofView(await repo.proofById(c, row.payment_proof_id));
}

/* ── the client's team ─────────────────────────────────────────────────── */

const SCOPES = ["ALL", "OPERATIONS", "BILLING"];

const team = (c, { clientId }) => repo.teamGrants(c, clientId);

/**
 * A client admin adds a colleague. The grant is written here (tenant); the
 * login and the set-password email are the identity half, which the controller
 * does next through the same `inviteUser` staff invites use.
 *
 * A person already holding CLIENT access for ANOTHER company is refused: the
 * portal resolves one company per login (the newest grant wins), so silently
 * adding a second would move their whole portal to this company.
 */
async function addTeamMember(c, { clientId, email, scope = "ALL", isAdmin = false, invitedBy }) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!SCOPES.includes(scope)) throw new AppError("BAD_SCOPE", "Choose what they can see", 422);
  const existing = await repo.activeClientGrantFor(c, normalized);
  if (existing && existing.client_id === clientId) {
    throw new AppError("ALREADY_IN_TEAM", "This person is already in your team", 409);
  }
  if (existing) {
    throw new AppError("OTHER_COMPANY", "This person already has portal access for another company. Ask us to add them.", 409);
  }
  return repo.insertTeamGrant(c, { clientId, email: normalized, scope, isAdmin, invitedBy });
}

async function updateTeamMember(c, { clientId, grantId, scope, isAdmin, selfGrantId }) {
  if (scope && !SCOPES.includes(scope)) throw new AppError("BAD_SCOPE", "Choose what they can see", 422);
  if (isAdmin === false && (await repo.countAdmins(c, clientId)) <= 1) {
    const current = (await repo.teamGrants(c, clientId)).find((g) => g.portal_access_id === grantId);
    if (current && current.is_client_admin) {
      throw new AppError("LAST_ADMIN", "Your team needs at least one admin", 409);
    }
  }
  if (grantId === selfGrantId && scope && scope !== "ALL") {
    throw new AppError("SELF_SCOPE", "You cannot narrow your own access", 409);
  }
  const row = await repo.updateTeamGrant(c, { clientId, grantId, scope, isAdmin });
  if (!row) throw notFound("That team member");
  return row;
}

async function removeTeamMember(c, { clientId, grantId, selfGrantId }) {
  if (grantId === selfGrantId) throw new AppError("SELF_REMOVE", "You cannot remove yourself", 409);
  const row = await repo.removeTeamGrant(c, { clientId, grantId });
  if (!row) throw notFound("That team member");
  return row;
}

/* ── staff: requests to clients ────────────────────────────────────────── */

/**
 * What an accepted CLIENT-LEVEL document files as on the Client 360 (14260):
 * the request's own client document type, else the one its dictionary code is
 * linked to, else OTHER — so every file a client sent and staff accepted is
 * on the 360, whatever it was sent as. Null for a shipment's paperwork and for
 * an answer with no file: those keep today's behaviour.
 */
function filesAs(row) {
  if (row.dossier_id || row.kind !== "DOCUMENT") return null;
  if (!row.files_as_type_id) {
    return { document_type_id: null, code: "OTHER", name: null, requires_expiry: false, requires_issuing_authority: false };
  }
  return {
    document_type_id: row.files_as_type_id,
    code: row.files_as_code,
    name: row.files_as_name,
    requires_expiry: row.files_as_requires_expiry === true,
    requires_issuing_authority: row.files_as_requires_authority === true,
  };
}

const staffRequests = async (c, { clientId = null, status = null }) =>
  (await repo.staffRequests(c, { clientId, status })).map((r) => ({
    ...requestView(r), client_id: r.client_id, client_name: r.client_name,
    // Who at the client sent it — the controller adds their name.
    answered_by_email: r.answered_by_email || null,
    // What Accept files it as on the 360, and the fields that type requires.
    files_as: filesAs(r),
    accept_fields: rules.acceptFieldsFor(filesAs(r)),
    client_document_id: r.client_document_id || null,
  }));

/** Nobody would be told: refused before anything is written, so that no screen says "sent" of it. */
async function assertToldSomebody(c, clientId) {
  if ((await notify().toldOf(c, { clientId, topic: "REQUESTS" })).length) return;
  throw new AppError("NOBODY_TO_TELL", "Nobody at this client would be told: nobody there receives news from the client portal yet. Nothing was requested. Ask by email instead.", 409);
}

/** Staff ask a client for a document or a piece of information. `mustReach` as `requestDocuments` has it. */
async function createRequest(c, { clientId, dossierId = null, kind, docTypeCode = null, title = null, note = null, dueOn = null, mustReach = false, actor = {} }) {
  const company = await repo.clientIdentity(c, clientId);
  if (!company) throw notFound("That client");
  if (dossierId && !(await repo.ownsDossier(c, clientId, dossierId))) throw notFound("That file for this client");
  if (kind === "DOCUMENT" && !docTypeCode && !title) {
    throw new AppError("VALIDATION_ERROR", "Name the document you need", 422);
  }
  if (kind === "INFO" && !title) throw new AppError("VALIDATION_ERROR", "Write the question", 422);
  if (docTypeCode && !(await repo.documentType(c, docTypeCode))) {
    throw new AppError("BAD_DOC_TYPE", "Choose a document type from the list", 422);
  }
  if (mustReach) await assertToldSomebody(c, clientId);
  const row = await repo.insertRequest(c, {
    client_id: clientId, dossier_id: dossierId, source: "STAFF", kind, doc_type_code: docTypeCode,
    title, note, due_on: dueOn, status: "OPEN", created_by: await resolveActorId(c, actor.user_id),
  });
  await audit(c, {
    actorUserId: actor.user_id || null, action: "client_request.created", moduleKey: MODULE_OPS,
    entityRef: `client_request:${row.client_request_id}`, after: { client_id: clientId, dossier_id: dossierId, kind, doc_type_code: docTypeCode, title },
  });
  // The client is told — by email and on their phone (notify-portal, 14180).
  await emitEvent(c, {
    eventTypeKey: "client_request.created", moduleKey: MODULE_OPS, entityRef: `client_request:${row.client_request_id}`,
    actorUserId: actor.user_id || null, payload: { client_id: clientId, dossier_id: dossierId, kind },
  });
  return requestView(await repo.requestById(c, row.client_request_id));
}

/**
 * Where each client document type stands for this client — the "Request from
 * client" picker's second column. The LIST of types is the Documents tab's own
 * (`GET /party-document-types?applies_to=CLIENT`); this only says, per type id,
 * whether one is on file (and until when), whether it is already requested,
 * and whether the client needs it to be activated (the compliance engine's
 * answer, exemptions applied).
 */
async function documentStatus(c, { clientId }) {
  const company = await repo.clientIdentity(c, clientId);
  if (!company) throw notFound("That client");
  const activation = await compliance.activationDocTypes(c, { kind: "client", partyId: clientId });
  return {
    activation_type_ids: activation.map((t) => t.document_type_id),
    on_file: await repo.documentsOnFile(c, clientId),
    requested: await repo.openRequestsByType(c, clientId),
  };
}

/**
 * "Request from client" — Client 360 › Documents (14260, owner decision D2).
 *
 * One portal request per picked type, from the SAME registry "Add document"
 * offers (party_document_type, CLIENT or BOTH, active). A type the client
 * already has an open request for is refused rather than asked twice; "Other —
 * describe it" is a request with the description as its title, which files
 * under OTHER when accepted and may be asked as often as needed. The client is
 * told exactly as for any request: one `client_request.created` per request,
 * which the portal sender batches into one email (notify-portal).
 *
 * The Documents tab asks by EMAIL since 31/12/2026 (compliance_request.service),
 * and opens these as well. `mustReach` is for whoever asks through the portal
 * ALONE (somebody with no mailbox, the assistant): when nobody at the client
 * would be told, it is refused and nothing is written.
 */
async function requestDocuments(c, { clientId, items = [], note = null, dueOn = null, mustReach = false, actor = {} }) {
  const company = await repo.clientIdentity(c, clientId);
  if (!company) throw notFound("That client");
  if (!items.length) throw new AppError("VALIDATION_ERROR", "Pick at least one document", 422);
  if (mustReach) await assertToldSomebody(c, clientId);
  const open = await repo.openRequestTypes(c, clientId);
  const other = await repo.clientDocumentTypeByCode(c, "OTHER");
  const seen = new Set();
  const planned = [];
  for (const item of items) {
    if (item.other) {
      planned.push({ type: other, title: String(item.other).trim() });
      continue;
    }
    const type = await repo.clientDocumentType(c, item.document_type_id);
    if (!type) throw new AppError("BAD_DOC_TYPE", "Choose a client document type from the list", 422);
    if (seen.has(type.document_type_id)) continue;
    seen.add(type.document_type_id);
    if (open.has(type.document_type_id)) {
      throw new AppError("ALREADY_REQUESTED", `${type.name} has already been requested from this client`, 409, {
        document_type_id: [type.document_type_id],
      });
    }
    planned.push({ type, title: null });
  }
  const createdBy = await resolveActorId(c, actor.user_id);
  const ids = await atomically(c, async () => {
    const out = [];
    for (const p of planned) {
      const row = await repo.insertRequest(c, {
        client_id: clientId, dossier_id: null, source: "STAFF", kind: "DOCUMENT",
        doc_type_code: p.type ? p.type.portal_doc_code || null : null,
        party_document_type_id: p.type ? p.type.document_type_id : null,
        title: p.title, note, due_on: dueOn, status: "OPEN", created_by: createdBy,
      });
      await audit(c, {
        actorUserId: actor.user_id || null, action: "client_request.created", moduleKey: MODULE_OPS,
        entityRef: `client_request:${row.client_request_id}`,
        after: { client_id: clientId, kind: "DOCUMENT", party_document_type_id: p.type ? p.type.document_type_id : null, title: p.title },
      });
      await emitEvent(c, {
        eventTypeKey: "client_request.created", moduleKey: MODULE_OPS, entityRef: `client_request:${row.client_request_id}`,
        actorUserId: actor.user_id || null, payload: { client_id: clientId, dossier_id: null, kind: "DOCUMENT" },
      });
      out.push(row.client_request_id);
    }
    return out;
  });
  const rows = [];
  for (const id of ids) rows.push(requestView(await repo.requestById(c, id)));
  return rows;
}

/**
 * Accept, reject (with the reason the client will read) or cancel. Accepting
 * or rejecting needs something to judge, so both require a SUBMITTED answer;
 * cancelling is for a request that should never have been asked — including a
 * rule-driven one this client is exempt from, which then stays cancelled.
 *
 * ACCEPTING A CLIENT'S KYC UPLOAD FILES IT (14260, owner decision D1). In one
 * transaction: the request closes, the vault copy turns VERIFIED, and the file
 * becomes the client's `client_document` of the type it was asked for —
 * created, or superseding the one on file — VERIFIED by the reviewer, through
 * the Documents tab's own path (nested.fileVerifiedDocument). The compliance
 * engine then runs at once, so "Required to activate" loses the line in the
 * same request. Expiry and issuing authority are required only when the type
 * requires them (`clientPortal.acceptFieldsFor`). A shipment's paperwork keeps
 * today's behaviour: it is accepted on the file and goes no further.
 */
async function reviewRequest(c, { requestId, decision, note = null, document = null, actor = {} }) {
  const current = await repo.requestById(c, requestId);
  if (!current) throw notFound("That request");
  const next = { ACCEPT: "ACCEPTED", REJECT: "REJECTED", CANCEL: "CANCELLED" }[decision];
  if (!next) throw new AppError("BAD_DECISION", "decision must be ACCEPT, REJECT or CANCEL", 422);
  if ((decision === "ACCEPT" || decision === "REJECT") && current.status !== "SUBMITTED") {
    throw new AppError("NOTHING_TO_REVIEW", "The client has not sent anything for this request yet", 409);
  }
  if (decision === "REJECT" && !String(note || "").trim()) {
    throw new AppError("REASON_REQUIRED", "Tell the client what is wrong so they can fix it", 422);
  }
  if (decision === "CANCEL" && ["ACCEPTED", "CANCELLED"].includes(current.status)) {
    throw new AppError("REQUEST_CLOSED", "This request is already closed", 409);
  }
  const filing = decision === "ACCEPT" && current.answer_doc_id ? filesAs(current) : null;
  let fileAs = null;
  if (filing) {
    // The type it files under, re-read: deactivated since it was asked → OTHER.
    fileAs = (filing.document_type_id && (await repo.clientDocumentType(c, filing.document_type_id)))
      || (await repo.clientDocumentTypeByCode(c, "OTHER"));
    const missing = rules.missingAcceptFields(fileAs, document);
    if (missing.length) {
      throw new AppError(
        "ACCEPT_FIELDS_REQUIRED",
        `${(fileAs && fileAs.name) || "This document"} is filed with its ${missing.map((k) => FIELD_WORDS[k]).join(" and ")}. Add ${missing.length > 1 ? "them" : "it"} to accept`,
        422,
        Object.fromEntries(missing.map((k) => [`document.${k}`, ["Required for this document type"]])),
      );
    }
  }
  const reviewer = await resolveActorId(c, actor.user_id);
  let filed = null;
  const row = await atomically(c, async () => {
    const reviewed = await repo.reviewRequest(c, { requestId, status: next, note: note ? String(note).trim() : null, reviewedBy: reviewer });
    // Off the Approvals list. The client hears through the portal (notify-portal).
    if (decision === "CANCEL") await decisions.cancel(c, `client_request:${requestId}`, "Closed because the request was cancelled.");
    else await decisions.settle(c, `client_request:${requestId}`, { approved: decision === "ACCEPT", actor, note, notifyRequester: false });
    if (current.answer_doc_id && decision !== "CANCEL") {
      await repo.setVaultReview(c, { docId: current.answer_doc_id, status: decision === "ACCEPT" ? "VERIFIED" : "REJECTED", verifiedBy: reviewer });
    }
    if (fileAs) {
      filed = await nested.fileVerifiedDocument(c, {
        kind: "client",
        parentId: current.client_id,
        documentTypeId: fileAs.document_type_id,
        vaultId: current.answer_doc_id,
        fields: rules.acceptFieldsFor(fileAs).asks ? document || {} : {},
        actor: { ...actor, user_id: reviewer },
      });
      await repo.linkClientDocument(c, { requestId, documentId: filed.document_id, documentTypeId: fileAs.document_type_id });
      // "Required to activate" and the flags move in this same request.
      await compliance.sync(c, { kind: "client", partyId: current.client_id });
    }
    await audit(c, {
      actorUserId: actor.user_id || null, action: `client_request.${next.toLowerCase()}`, moduleKey: MODULE_OPS,
      entityRef: `client_request:${requestId}`, before: { status: current.status },
      partOf: [`client:${current.client_id}`, current.dossier_id && `dossier:${current.dossier_id}`],
      after: { status: next, note, client_document_id: filed ? filed.document_id : null },
    });
    return reviewed;
  });
  await tasks.documentReviewed(c, { requestId, decision, actor });
  await emitEvent(c, {
    eventTypeKey: "client_request.reviewed", moduleKey: MODULE_OPS, entityRef: `client_request:${requestId}`,
    actorUserId: actor.user_id || null, payload: { client_id: row.client_id, status: next },
  });
  return requestView(await repo.requestById(c, requestId));
}

/** How an accept field is named to the reviewer. */
const FIELD_WORDS = { expires_on: "expiry date", issuing_authority: "issuing authority" };

async function staffRequestFile(c, { requestId }) {
  const request = await repo.requestById(c, requestId);
  if (!request || !request.answer_doc_id) throw notFound("That file");
  const { doc, buffer } = await vault.fetchBytes(c, request.answer_doc_id);
  return { buffer, name: doc.original_name || "document" };
}

/* ── staff: payment claims ─────────────────────────────────────────────── */

const staffProofs = async (c, { status = null, clientId = null }) =>
  (await repo.staffProofs(c, { status, clientId })).map((p) => ({ ...proofView(p), client_id: p.client_id, client_name: p.client_name }));

/**
 * Finance confirms the money arrived. The claim flips to CONFIRMED first — the
 * status guard is what stops two people confirming one proof twice — and then,
 * when it names invoices, a DRAFT receipt is created through the receivables
 * service for finance to post the usual way. A proof with no invoice is a
 * deposit: recording it confirms the proof (`proofRecorded`). Confirmed here, it
 * leaves no receipt, for money Finance had recorded before the proof came.
 */
async function confirmProof(c, { proofId, treasuryAccountId = null, actor = {} }) {
  const proof = await repo.proofById(c, proofId);
  if (!proof) throw notFound("That payment");
  if (proof.status !== "SUBMITTED") throw new AppError("ALREADY_REVIEWED", "This payment was already reviewed", 409);
  const reviewer = await resolveActorId(c, actor.user_id);
  const flipped = await repo.reviewProof(c, { proofId, status: "CONFIRMED", reviewedBy: reviewer });
  if (flipped) await decisions.settle(c, `payment_proof:${proofId}`, { approved: true, actor, notifyRequester: false });
  if (!flipped) throw new AppError("ALREADY_REVIEWED", "This payment was already reviewed", 409);

  let receiptId = null;
  if ((proof.allocations || []).length) {
    try {
      const receipt = await receivables.createDraft(c, {
        clientId: proof.client_id, method: proof.method, treasuryAccountId, amount: Number(proof.amount),
        receivedOn: proof.paid_on, actor,
      });
      receiptId = receipt && receipt.receipt_id;
      if (receiptId) await repo.setProofReceipt(c, proofId, receiptId);
    } catch (err) {
      // Put the claim back so it can be confirmed again: a confirmed proof with
      // no receipt behind it would read as "done" and never be posted.
      await repo.reopenProof(c, proofId);
      throw err;
    }
  }
  if (proof.doc_id) await repo.setVaultReview(c, { docId: proof.doc_id, status: "VERIFIED", verifiedBy: reviewer });
  await audit(c, {
    actorUserId: actor.user_id || null, action: "payment_proof.confirmed", moduleKey: MODULE_FINANCE,
    entityRef: `payment_proof:${proofId}`, after: { receipt_id: receiptId, amount: proof.amount, currency: proof.currency },
  });
  await tasks.paymentReviewed(c, { proofId, confirmed: true, actor });
  await emitEvent(c, {
    eventTypeKey: "payment_proof.confirmed", moduleKey: MODULE_FINANCE, entityRef: `payment_proof:${proofId}`,
    actorUserId: actor.user_id || null, payload: { client_id: proof.client_id, amount: Number(proof.amount), receipt_id: receiptId },
  });
  return { ...proofView(await repo.proofById(c, proofId)), receipt_id: receiptId };
}

/**
 * A payment the client said they made, confirmed by the deposit recorded from it
 * (BIL-01). Called inside the transaction that books the money, so the two are
 * true together or not at all.
 */
async function proofRecorded(c, { proofId, clientId, advanceId, actor = {} }) {
  const reviewer = await resolveActorId(c, actor.user_id);
  const proof = await repo.confirmProofWithDeposit(c, { proofId, clientId, advanceId, reviewedBy: reviewer });
  if (!proof) throw new AppError("ALREADY_REVIEWED", "This payment was already reviewed, or belongs to another client.", 409);
  await decisions.settle(c, `payment_proof:${proofId}`, { approved: true, actor, notifyRequester: false });
  if (proof.doc_id) await repo.setVaultReview(c, { docId: proof.doc_id, status: "VERIFIED", verifiedBy: reviewer });
  await audit(c, {
    actorUserId: actor.user_id || null, action: "payment_proof.confirmed", moduleKey: MODULE_FINANCE,
    entityRef: `payment_proof:${proofId}`, after: { advance_id: advanceId, amount: proof.amount, currency: proof.currency },
  });
  await tasks.paymentReviewed(c, { proofId, confirmed: true, actor });
  await emitEvent(c, {
    eventTypeKey: "payment_proof.confirmed", moduleKey: MODULE_FINANCE, entityRef: `payment_proof:${proofId}`,
    actorUserId: actor.user_id || null, payload: { client_id: proof.client_id, amount: Number(proof.amount), receipt_id: null },
  });
}

async function rejectProof(c, { proofId, note, actor = {} }) {
  if (!String(note || "").trim()) throw new AppError("REASON_REQUIRED", "Tell the client why", 422);
  const reviewer = await resolveActorId(c, actor.user_id);
  const row = await repo.reviewProof(c, { proofId, status: "REJECTED", note: String(note).trim(), reviewedBy: reviewer });
  if (row) await decisions.settle(c, `payment_proof:${proofId}`, { approved: false, actor, note, notifyRequester: false });
  if (!row) {
    if (!(await repo.proofById(c, proofId))) throw notFound("That payment");
    throw new AppError("ALREADY_REVIEWED", "This payment was already reviewed", 409);
  }
  if (row.doc_id) await repo.setVaultReview(c, { docId: row.doc_id, status: "REJECTED", verifiedBy: reviewer });
  await audit(c, {
    actorUserId: actor.user_id || null, action: "payment_proof.rejected", moduleKey: MODULE_FINANCE,
    entityRef: `payment_proof:${proofId}`, after: { note },
  });
  await tasks.paymentReviewed(c, { proofId, confirmed: false, actor });
  await emitEvent(c, {
    eventTypeKey: "payment_proof.rejected", moduleKey: MODULE_FINANCE, entityRef: `payment_proof:${proofId}`,
    actorUserId: actor.user_id || null, payload: { client_id: row.client_id },
  });
  return proofView(await repo.proofById(c, proofId));
}

async function proofFile(c, { proofId, clientId = null }) {
  const proof = await repo.proofById(c, proofId);
  if (!proof || !proof.doc_id || (clientId && proof.client_id !== clientId)) throw notFound("That file");
  const { doc, buffer } = await vault.fetchBytes(c, proof.doc_id);
  return { buffer, name: doc.original_name || "receipt" };
}

module.exports = {
  modeOf, invoiceView, totalsByCurrency, shipmentCard,
  clientIdentity, home, shipments, shipment, stageDocument,
  requests, uploadForRequest, answerRequest, shareDocument, requestFile, documentTypes,
  billing, invoice, invoicePdf, submitProof, proofFile,
  team, addTeamMember, updateTeamMember, removeTeamMember,
  staffRequests, createRequest, documentStatus, requestDocuments, reviewRequest, staffRequestFile, syncRequests, filesAs,
  staffProofs, confirmProof, proofRecorded, rejectProof,
  UPLOAD_MAX_BYTES,
};
