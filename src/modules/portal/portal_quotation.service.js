/**
 * Commercial quotations in the client portal (tenant review, meeting 6, PR 4 —
 * item 4.1; owner decisions G3 and G4).
 *
 * The portal listed Sales PROPOSALS only, so a quotation the team prepared —
 * including the ones priced from an emailed request — never reached the
 * client. This is the client's side of a quotation:
 *
 *   list     a card per offer the client may see (SENT / ACCEPTED / REJECTED /
 *            EXPIRED / CONVERTED — never a DRAFT), waiting-for-you first;
 *   get      the offer page: service, route, Incoterm, validity, payment
 *            terms, the FAMILIES exactly as the PDF prints them, HT / VAT /
 *            TTC, and the ways to answer it;
 *   pdf      the QUOTATION template's PDF, rendered on demand and kept;
 *   sign     accept by e-signature — the signature programme's flow, shared
 *            with proposals (`portal_signing.js`), bound to the quotation's
 *            canonical hash; then the quotation's own `accept` (convert stays
 *            a staff decision);
 *   accept   a confirmed accept, only where the tenant offers no digital card;
 *   decline  with a reason from the DECLINE list (G4: "Decline asks for a
 *            reason").
 *
 * The client comes from the GRANT, never from a parameter (portal.controller).
 */
"use strict";

const repo = require("../commercial/quotation/quotation.repo");
const quotationService = require("../commercial/quotation/quotation.service");
const quotationEvents = require("../commercial/quotation/quotation.events");
const notificationRepo = require("../notification/notification.repo");
const vault = require("../vault/document_vault/document_vault.service");
const { priceRows, totalRows, rateNote } = require("../../services/documents/templates/quotation-document");
const { signingKit, declineReasons, chosenReason, reasonShown, langOf } = require("./portal_signing");
const shipmentStart = require("../sales/quote_request/quote_request.shipment-start");
const { routeFrom, routeTo } = require("../operations/_shared/file-route");
const { audit } = require("../../shared/events/emit");
const { AppError } = require("../../utils/errors");
const { companyToday } = require("../../services/documents/numbering.service");

const DOC_TYPE = "QUOTATION";
/** What a client may see. A DRAFT is the team's until it is sent. */
const VISIBLE = ["SENT", "ACCEPTED", "REJECTED", "EXPIRED", "CONVERTED"];
const entityRef = (id) => `quotation:${id}`;
const isoDay = (d) => (d ? (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10) : null);

/** SENT but past its validity reads as EXPIRED — nothing to answer any more. */
const shownStatus = (row) => (row.status === "SENT" && row.valid_until && isoDay(row.valid_until) < row.today ? "EXPIRED" : row.status);

/** A quotation of THIS client that the client may see. */
async function owned(c, { clientId, quotationId }) {
  const row = await repo.get(c, quotationId);
  if (!row || row.client_id !== clientId || !VISIBLE.includes(row.status)) {
    throw new AppError("NOT_FOUND", "Quotation not found", 404);
  }
  return { ...row, today: await companyToday(c, row.entity_id) };
}

function assertOpen(row) {
  if (row.status !== "SENT") {
    throw new AppError("QUOTATION_ANSWERED", "This quotation has already been answered", 409, { status: row.status });
  }
  if (shownStatus(row) === "EXPIRED") {
    throw new AppError("QUOTATION_EXPIRED", "This quotation is no longer valid. Ask for an updated one.", 409);
  }
}

/**
 * Who stands behind the signing request: whoever sent the quotation, as the
 * ledger remembers it; else the CEO. A signature request is always somebody's
 * (`created_by` is NOT NULL, guide §6.3), and a client cannot be that somebody.
 */
async function sender(c, row) {
  const first = await notificationRepo.requesterFor(c, entityRef(row.quotation_id)).catch(() => null);
  if (first) return first;
  const [ceo] = await notificationRepo.roleCodeRecipients(c, ["CEO"]);
  if (ceo) return ceo;
  throw new AppError("NO_SENDER", "This quotation cannot be signed online. Contact your account manager.", 409);
}


/** The signing emails name the quotation and the company on it (E2E-25). */
async function quotationNames(c, id, lang) {
  const n = await require("../commercial/quotation/quotation.repo").signingNames(c, id);
  const word = String(lang || "").toLowerCase().startsWith("fr") ? "Devis" : "Quotation";
  return { docLabel: n && n.doc_number ? `${word} ${n.doc_number}` : word, company: (n && n.company) || "" };
}

let kitOnce = null;
function kit() {
  if (!kitOnce) kitOnce = signingKit({ docType: DOC_TYPE, refOf: entityRef, senderOf: sender, namesOf: quotationNames });
  return kitOnce;
}

/**
 * The context a card and the page are read with: the request it answers, its
 * service (the request's, else the file's), its route and Incoterm.
 */
const CONTEXT_SELECT = `
  SELECT q.quotation_id, q.doc_number, q.title, q.status, q.currency, q.total_ht, q.total_ttc, q.valid_until,
         q.sent_at, q.created_at, q.updated_at, q.answered_at, q.decline_reason, q.decline_reason_code, q.quote_request_id,
         qr.public_ref AS request_ref,
         COALESCE(qst.name_en, dst.name_en, qst.name_fr, dst.name_fr) AS service_en,
         COALESCE(qst.name_fr, dst.name_fr, qst.name_en, dst.name_en) AS service_fr,
         -- What the client said as they accepted shows at once, before the file opens with it (OPS-13).
         COALESCE(NULLIF(qr.origin_location, ''), ${routeFrom("d")}, NULLIF(qr.shipment_start ->> 'origin_port', '')) AS origin,
         COALESCE(NULLIF(qr.destination_location, ''), ${routeTo("d")}) AS destination,
         CASE WHEN qr.incoterm IS NOT NULL AND qr.incoterm NOT IN ('TBD', 'N/A') THEN qr.incoterm ELSE d.incoterm END AS incoterm,
         d.ref AS dossier_ref, (SELECT company_today())::text AS today
    FROM quotation q
    LEFT JOIN quote_request qr ON qr.quote_request_id = q.quote_request_id
    LEFT JOIN service_type qst ON qst.service_type_id = qr.service_type_id
    LEFT JOIN dossier_visible d ON d.dossier_id = q.dossier_id
    LEFT JOIN service_type dst ON dst.service_type_id = d.service_type_id`;

function cardOf(r, lang) {
  const status = shownStatus(r);
  return {
    quotation_id: r.quotation_id,
    doc_number: r.doc_number || null,
    // What it is for, as its document prints it: three offers for one client
    // read apart by it, where the service alone reads the same three times.
    title: r.title || null,
    status,
    waiting: status === "SENT",
    currency: r.currency || "XAF",
    total_ht: Number(r.total_ht || 0),
    total: Number(r.total_ttc || 0),
    service: (langOf(lang) === "fr" ? r.service_fr : r.service_en) || null,
    route: r.origin || r.destination ? { from: r.origin || null, to: r.destination || null } : null,
    incoterm: r.incoterm || null,
    valid_until: isoDay(r.valid_until),
    sent_on: r.sent_at || r.updated_at || r.created_at,
    request: r.quote_request_id ? { quote_request_id: r.quote_request_id, public_ref: r.request_ref || null } : null,
    dossier_ref: r.dossier_ref || null,
  };
}

/** Every offer the client may see — waiting-for-you first, then newest. */
async function list(c, { clientId, lang = "en" }) {
  const { rows } = await c.query(
    `${CONTEXT_SELECT}
      WHERE q.client_id = $1 AND q.status = ANY($2::text[])
      ORDER BY CASE WHEN q.status = 'SENT' AND (q.valid_until IS NULL OR q.valid_until >= (SELECT company_today())) THEN 0 ELSE 1 END,
               COALESCE(q.sent_at, q.updated_at) DESC
      LIMIT 100`,
    [clientId, VISIBLE],
  );
  return rows.map((r) => cardOf(r, lang));
}

/** How many quotations wait for this client's answer — the menu's count and Home. */
async function pendingCount(c, { clientId }) {
  const { rows } = await c.query(
    `SELECT COUNT(*)::int AS n FROM quotation
      WHERE client_id = $1 AND status = 'SENT' AND (valid_until IS NULL OR valid_until >= (SELECT company_today()))`,
    [clientId],
  );
  return rows[0] ? rows[0].n : 0;
}

/**
 * The prices exactly as the PDF prints them: the QUOTATION template's own
 * record (template.service loadRecord) through the template's own `priceRows`
 * and `totalRows`, the functions the printer calls, so the page and the
 * download cannot disagree. A family set to Show Lines comes as its name
 * (`kind: "family"`, no amount) and then its lines; any other family as one
 * amount. `made_of` is what the total adds up from, and `rate_note` the
 * sentence it prints on the rate of its invoice, in another currency (E2E-74).
 */
async function printedLines(c, quotationId, lang) {
  const template = require("../documents/template/template.service");
  const rec = await template.loadRecord(c, DOC_TYPE, quotationId);
  if (!rec) return { lines: [], made_of: [], rate_note: null, payment_terms_days: null };
  const language = langOf(lang);
  return {
    lines: priceRows(rec.data, { language }).map((r) => ({
      kind: r.kind, label: r.label, qty: r.qty ?? null, unit_price: r.unit ?? null, amount: r.amount ?? null,
      vat_rate: r.tax ?? null, is_disbursement: r.is_disbursement === true,
    })),
    made_of: totalRows(rec.data, { language }).map((r) => ({ label: r.label[language], amount: r.amount })),
    rate_note: rateNote(rec.data, { language }),
    // The quotation's own, which the PDF prints: a client's account may have
    // other terms, or have been given them since.
    payment_terms_days: rec.data.payment_terms_days ?? null,
  };
}

async function get(c, { clientId, quotationId, lang = "en" }) {
  const row = await owned(c, { clientId, quotationId });
  const [ctx, printed] = await Promise.all([
    c.query(`${CONTEXT_SELECT} WHERE q.quotation_id = $1`, [quotationId]),
    printedLines(c, quotationId, lang),
  ]);
  const card = cardOf(ctx.rows[0] || row, lang);
  // "Viewed" is telemetry for sales: the first open only, never a reason to fail the read.
  if (!row.viewed_at) {
    await c.query("UPDATE quotation SET viewed_at = now() WHERE quotation_id = $1 AND viewed_at IS NULL", [quotationId]).catch(() => {
      /* @silent:storage — telemetry, as for proposals */
    });
  }
  const open = row.status === "SENT" && card.status === "SENT";
  const cards = open ? await kit().digitalCards(c, langOf(lang)) : [];
  const settled = ["ACCEPTED", "CONVERTED"].includes(row.status);
  const vat = Math.round((Number(row.total_ttc || 0) - Number(row.total_ht || 0)) * 100) / 100;
  return {
    quotation: {
      ...card,
      payment_terms_days: printed.payment_terms_days,
      totals: { ht: Number(row.total_ht || 0), vat, ttc: Number(row.total_ttc || 0), made_of: printed.made_of, rate_note: printed.rate_note },
      lines: printed.lines,
      decline_reason: row.status === "REJECTED" ? await reasonShown(c, row, lang) : null,
      answered_at: row.answered_at || null,
    },
    signature: settled ? await kit().signatureOf(c, quotationId) : null,
    // Accepted, and nobody knows where the goods leave from: the page asks (OPS-13).
    asks_origin: settled ? await shipmentStart.originAsked(c, { quoteRequestId: row.quote_request_id, lang }) : null,
    signing: { available: cards.length > 0, cards },
    decline_reasons: open ? await declineReasons(c, langOf(lang), "QUOTATION") : [],
  };
}

/**
 * The PDF — the QUOTATION template, rendered on demand and KEPT: the vaulted
 * copy is served again until the quotation changes (a signature, an answer),
 * and then rendered again so it carries the seal it now has.
 */
async function pdf(c, { clientId, quotationId, lang = "en", origin = null, env = "live" }) {
  const row = await owned(c, { clientId, quotationId });
  const signed = await require("../commercial/quotation/quotation.document").signedFile(c, { id: quotationId, origin, env });
  if (signed) return { buffer: signed.buffer, name: `${row.doc_number || "quotation"}.pdf`, type: "application/pdf" };
  if (row.pdf_vault_id) {
    const { rows } = await c.query("SELECT created_at, storage_path FROM document_vault WHERE doc_id = $1", [row.pdf_vault_id]);
    const kept = rows[0];
    if (kept && kept.storage_path && !String(kept.storage_path).startsWith("pending://") && new Date(kept.created_at) >= new Date(row.updated_at)) {
      const out = await vault.fetchBytes(c, row.pdf_vault_id);
      return { buffer: out.buffer, name: `${row.doc_number || "quotation"}.pdf`, type: "application/pdf" };
    }
  }
  const template = require("../documents/template/template.service");
  const made = await template.generate(c, { docType: DOC_TYPE, recordId: quotationId, actor: {}, origin, language: langOf(lang), env });
  // Not through the repo: its update touches updated_at, which would make the
  // copy just kept look stale on the next download.
  await c.query("UPDATE quotation SET pdf_vault_id = $2 WHERE quotation_id = $1", [quotationId, made.doc_id]);
  const out = await vault.fetchBytes(c, made.doc_id);
  return { buffer: out.buffer, name: `${row.doc_number || "quotation"}.pdf`, type: "application/pdf" };
}

/* ── answering ────────────────────────────────────────────────────────────── */

async function startSigning(c, { clientId, quotationId, me, grantId = null, lang = "en", tenantName = "" }) {
  const row = await owned(c, { clientId, quotationId });
  assertOpen(row);
  return kit().start(c, { row, id: quotationId, me, grantId, lang: langOf(lang), tenantName });
}

async function resendCode(c, { clientId, quotationId, me, lang = "en", tenantName = "" }) {
  const row = await owned(c, { clientId, quotationId });
  assertOpen(row);
  return kit().resend(c, { id: quotationId, me, lang: langOf(lang), tenantName });
}

/**
 * Verify the code, sign, accept. The quotation's `accept` runs with who at the
 * client signed it; convert stays a staff decision (`quotation.convert`).
 */
async function completeSigning(c, { clientId, quotationId, me, code, presetCode, fullName = null, partyRole = null, markImageB64 = null, ip = null, userAgent = null, lang = "en", origin = null, slug = null }) {
  const row = await owned(c, { clientId, quotationId });
  assertOpen(row);
  const signed = await kit().sign(c, {
    id: quotationId, me, code, presetCode, fullName, partyRole, markImageB64, ip, userAgent, lang: langOf(lang), origin, slug,
  });
  await quotationService.accept(c, { id: quotationId, convert: false, actor: {}, by: { name: signed.by.name, email: signed.by.email }, via: "PORTAL" });
  await audit(c, {
    actorUserId: null, action: "quotation.accepted_in_portal", moduleKey: quotationEvents.MODULE,
    entityRef: entityRef(quotationId),
    after: { by: signed.by.email, by_name: signed.by.name, signed: true, verify_code: signed.verify_code || null },
    ip,
  });
  return { accepted: true, signature: await kit().signatureOf(c, quotationId) };
}

/** Accept without a signature — only where the tenant offers no digital card. */
async function accept(c, { clientId, quotationId, me, ip = null, lang = "en" }) {
  const row = await owned(c, { clientId, quotationId });
  assertOpen(row);
  if ((await kit().digitalCards(c, langOf(lang))).length) {
    throw new AppError("SIGNATURE_REQUIRED", "This quotation is accepted by signing it", 409);
  }
  const listed = await kit().mustBeListed(c, { row, id: quotationId, me });
  const by = listed ? { name: listed.full_name, email: listed.email } : { name: me.full_name || null, email: me.email || null };
  await quotationService.accept(c, { id: quotationId, convert: false, actor: {}, by, via: "PORTAL" });
  await audit(c, {
    actorUserId: null, action: "quotation.accepted_in_portal", moduleKey: quotationEvents.MODULE,
    entityRef: entityRef(quotationId), after: { by: by.email, by_name: by.name, signed: false }, ip,
  });
  return { accepted: true, signature: null };
}

/** What the client knows of their shipment once they have accepted: the same answers as on the link (OPS-13). */
async function shipment(c, { clientId, quotationId, me, answers, ip = null }) {
  const row = await owned(c, { clientId, quotationId });
  if (!["ACCEPTED", "CONVERTED"].includes(row.status)) {
    throw new AppError("QUOTATION_NOT_ACCEPTED", "Accept the quotation first", 409, { status: row.status });
  }
  if (!row.quote_request_id) return { saved: false };
  const out = await shipmentStart.save(c, { quoteRequestId: row.quote_request_id, answers });
  await audit(c, {
    actorUserId: null, outsider: out.saved, action: "quotation.shipment_answers", moduleKey: quotationEvents.MODULE,
    entityRef: entityRef(quotationId), partOf: `quote_request:${row.quote_request_id}`,
    after: { by: me.email || null, saved: out.saved, on_file: out.on_file }, ip,
  });
  return { saved: out.saved };
}

/**
 * Who refuses, with the address a name that is not on the list answers from:
 * the one the quotation was sent to (SIG-30). A quotation sent before the list
 * is refused from the signed-in person's own, as it is accepted.
 */
async function refuserOf(c, row, me) {
  const to = row.requires_signatory === true ? await require("../commercial/quotation_public/quotation_public.service").recipientOf(c, row) : null;
  return { ...me, email: to || me.email };
}

/** Decline, step 1, where accepting is signing: the code. Asked again, it is sent again. */
async function startDecline(c, { clientId, quotationId, me, grantId = null, lang = "en", tenantName = "" }) {
  const row = await owned(c, { clientId, quotationId });
  assertOpen(row);
  const who = await refuserOf(c, row, me);
  return kit().startDecline(c, {
    row, id: quotationId, me: who, grantId, lang: langOf(lang), tenantName,
    sourceRef: who.email === me.email ? null : `quotation_sent_to:${quotationId}`,
  });
}

/**
 * Decline with a reason from the controlled list, proved as accepting is: the
 * code where accepting is signing, the list alone where it is not. The signing
 * request is declined with it.
 */
async function decline(c, { clientId, quotationId, me, code = null, reasonCode, note = null, ip = null, userAgent = null, lang = "en" }) {
  const row = await owned(c, { clientId, quotationId });
  assertOpen(row);
  const chosen = await chosenReason(c, reasonCode, "QUOTATION");
  const by = await kit().decline(c, { row, id: quotationId, me: await refuserOf(c, row, me), code, reasonCode, note, ip, userAgent, lang: langOf(lang) });
  const reason = `${langOf(lang) === "fr" ? chosen.label_fr : chosen.label_en}${note ? `: ${String(note).slice(0, 400)}` : ""}`;
  await quotationService.decline(c, { id: quotationId, reasonCode, reason, by });
  return { declined: true };
}

/**
 * The client's offers that answer one of their requests — for the request
 * page (PR 2 left the place): newest first.
 */
async function forRequest(c, { clientId, quoteRequestId, lang = "en" }) {
  const { rows } = await c.query(
    `${CONTEXT_SELECT}
      WHERE q.client_id = $1 AND q.quote_request_id = $2 AND q.status = ANY($3::text[])
      ORDER BY COALESCE(q.sent_at, q.updated_at) DESC LIMIT 5`,
    [clientId, quoteRequestId, VISIBLE],
  );
  return rows.map((r) => cardOf(r, lang));
}

module.exports = { list, get, pdf, startSigning, resendCode, completeSigning, accept, startDecline, decline, shipment, pendingCount, forRequest, VISIBLE, shownStatus, sender };
