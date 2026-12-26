/**
 * Portals: the external-facing, scoped read surfaces (Client and Auditor) plus
 * the portal_access grant management. There are exactly two portals since
 * SET-19 (owner, 10/12/2026): the Investor portal was removed, and the auditor
 * portal shows the full Audit Log, read-only (portal_auth.routes.js).
 *
 * Grants are email-scoped. An AUDITOR grant always ends: `expiresAt` is
 * required and must be in the future (the owner's decision; the form proposes
 * 90 days). The `portal` value used to be a CHECK on portal_access; 15230
 * dropped that CHECK (no constraint may be added to an existing table above
 * 13791), so PORTALS below is the rule. SQL is in the repo.
 */
"use strict";

const repo = require("./portal.repo");
const events = require("./portal.events");
const { isGrantUsable, INVITE_DEFAULTS_KEY, normalizeInviteDefaults, resolveClientAdmin } = require("./portal.rules");
const vault = require("../vault/document_vault/document_vault.service");
const pdf = require("../../services/pdf.service");
const kit = require("../../services/documents/templates/kit");
const { zoneWords } = require("../../shared/date/zone-words");
const conversationCopy = require("../../services/documents/templates/conversation-copy");
const quoteRequest = require("../sales/quote_request/quote_request.service");
const quoteRequestRepo = require("../sales/quote_request/quote_request.repo");
const requestPorts = require("../sales/quote_request/quote_request.ports");
const { serviceScope, incoterms, quotePorts, lineMoney } = require("@praxis/shared");
const portalPlaces = require("./portal_places.service");
const geoPlaceRepo = require("../operations/geo_place/geo_place.repo");
const receivables = require("../finance/smart_receivables/smart_receivables.service");
const milestone = require("../operations/milestone/milestone.service");
const qTicket = require("../operations/q_ticket/q_ticket.service");
const { emitEvent, audit } = require("../../shared/events/emit");
const { AppError } = require("../../utils/errors");

// ── Access grants ──
/** The two portals (SET-19). The database no longer checks this: see the header. */
const PORTALS = Object.freeze(["CLIENT", "AUDITOR"]);

/** An auditor's login must end, and not in the past. */
function auditorEnd(expiresAt) {
  if (!expiresAt) throw new AppError("END_DATE_REQUIRED", "An auditor's access needs an end date.", 422);
  const end = new Date(expiresAt);
  if (Number.isNaN(end.getTime())) throw new AppError("END_DATE_REQUIRED", "An auditor's access needs an end date.", 422);
  if (end.getTime() <= Date.now()) throw new AppError("END_DATE_PAST", "The end date has already passed. Choose a later one.", 422);
  return expiresAt;
}

async function grantAccess(client, { portal, subjectEmail, clientId = null, expiresAt = null, accessScope = "ALL", isClientAdmin = null, actor = {} }) {
  if (!PORTALS.includes(portal)) throw new AppError("BAD_PORTAL", "portal must be CLIENT or AUDITOR", 422);
  if (portal === "CLIENT" && !clientId) throw new AppError("CLIENT_REQUIRED", "a CLIENT portal grant needs a client_id scope", 422);
  if (portal === "AUDITOR") {
    auditorEnd(expiresAt);
    clientId = null;
  }
  // The first person a client is given access through becomes that client's
  // portal admin unless staff say otherwise (14150): somebody on the client's
  // side has to be able to add their colleagues, and the contact staff chose
  // first is the one they already trust with the account. Both that and the
  // default scope are the tenant's to change (⚙ Settings on the Clients screen).
  const defaults = portal === "CLIENT" ? normalizeInviteDefaults(await repo.portalSetting(client, INVITE_DEFAULTS_KEY)) : null;
  const admin = portal === "CLIENT"
    ? resolveClientAdmin({
      explicit: isClientAdmin === null || isClientAdmin === undefined ? null : isClientAdmin === true,
      existingGrants: await repo.countClientGrants(client, clientId),
      defaults,
    })
    : false;
  const row = await repo.insertAccess(client, {
    portal, subject_email: String(subjectEmail).toLowerCase(), client_id: clientId, expires_at: expiresAt,
    ...(portal === "CLIENT" ? { access_scope: accessScope || defaults.access_scope, is_client_admin: admin } : {}),
  });
  await emitEvent(client, { eventTypeKey: events.ACCESS_GRANTED, moduleKey: events.MODULE, entityRef: "portal_access:" + row.portal_access_id, actorUserId: actor.user_id || null, priority: "HIGH" });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ACCESS_GRANTED, moduleKey: events.MODULE, entityRef: "portal_access:" + row.portal_access_id, after: row });
  return row;
}
async function revokeAccess(client, { id, actor = {} }) {
  const row = await repo.revoke(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Active grant not found", 404);
  await emitEvent(client, { eventTypeKey: events.ACCESS_REVOKED, moduleKey: events.MODULE, entityRef: "portal_access:" + id, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ACCESS_REVOKED, moduleKey: events.MODULE, entityRef: "portal_access:" + id, after: row });
  return { revoked: true };
}
const listAccess = (client, q) => repo.listAccess(client, q);

/**
 * Staff correct an auditor's address or last day (POR-04). A new address moves
 * the access, as it does for a client's person: the old one is out at once.
 */
async function updateAuditor(client, { id, email = null, expiresAt = null, actor = {} }) {
  const before = await repo.auditorGrant(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Active grant not found", 404);
  const from = String(before.subject_email).toLowerCase();
  const to = String(email || "").trim().toLowerCase();
  const moves = Boolean(to) && to !== from;
  if (moves && await repo.activeFor(client, to, "AUDITOR")) {
    throw new AppError("ALREADY_HAS_ACCESS", "This person is already an auditor. Edit their own row.", 409);
  }
  const row = await repo.updateAuditorGrant(client, id, { email: moves ? to : null, expiresAt: expiresAt ? auditorEnd(expiresAt) : null });
  if (!row) throw new AppError("NOT_FOUND", "Active grant not found", 404);
  await audit(client, { actorUserId: actor.user_id || null, action: "portal.auditor_changed", moduleKey: events.MODULE, entityRef: "portal_access:" + id, before, after: row });
  return { ...row, moved_from: moves ? from : null };
}

/** Staff adjust what a client-team member may see, or whether they are its admin. */
async function setTeamRole(client, { id, accessScope, isClientAdmin, actor = {} }) {
  const row = await repo.setTeamRole(client, id, { accessScope, isClientAdmin });
  if (!row) throw new AppError("NOT_FOUND", "Active client grant not found", 404);
  await audit(client, { actorUserId: actor.user_id || null, action: "portal.team_role_changed", moduleKey: events.MODULE, entityRef: "portal_access:" + id, after: row });
  return row;
}
/**
 * Which portals this company has switched on. The client portal is a feature
 * (portal.client, off until the platform turns it on); the auditor portal is
 * always there. A missing row reads as off, as the feature gate reads it.
 */
async function portalsOn(client) {
  const { rows } = await client.query("SELECT state FROM feature_state WHERE feature_key = 'portal.client'");
  return { client: !!(rows[0] && rows[0].state === "on"), auditor: true };
}

async function checkAccess(client, { email, portal }) {
  const grant = await repo.activeFor(client, String(email || "").toLowerCase(), portal);
  return { allowed: isGrantUsable(grant), grant: grant || null };
}

/** The client's own documents (PRD §11.1 "document vault — own docs"). */
async function clientDocuments(client, { clientId }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  return repo.clientDocuments(client, clientId);
}

/**
 * A client-visible document's bytes. The ownership + visibility check happens
 * in SQL (repo.clientDocument), so a client can only ever download their own
 * client-visible files — the same scoping as the rest of the portal.
 */
async function clientDocumentDownload(client, { clientId, docId }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  const doc = await repo.clientDocument(client, clientId, docId);
  if (!doc) throw new AppError("NOT_FOUND", "No such document for this client", 404);
  const buffer = await vault.fetchBytes(client, doc.doc_id);
  return { doc, buffer };
}

// ── Client onboarding command centre (PRD §11.1) ─────────────────────────────

/**
 * A client's onboarding checklist. The steps come from the tenant's template
 * (14240, edited from the Clients screen's ⚙ Settings) and are brought in line
 * with it on every read — see repo.syncOnboarding for what follows and what
 * does not.
 */
async function clientOnboarding(client, { clientId }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  await repo.syncOnboarding(client, clientId);
  const steps = await repo.onboardingSteps(client, clientId);
  const done = steps.filter((s) => s.done).length;
  return { client_id: clientId, steps, progress: steps.length ? Math.round((done / steps.length) * 100) : 0 };
}

/** Staff toggle a step (done ↔ undone) and record who did it. */
async function toggleOnboardingStep(client, { clientId, stepKey, actor }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  const row = await repo.markOnboardingStep(client, clientId, stepKey, actor.user_id || null);
  if (!row) throw new AppError("NOT_FOUND", "No such onboarding step for this client", 404);
  await audit(client, {
    actorUserId: actor.user_id || null, action: row.done ? "portal.onboarding_step_done" : "portal.onboarding_step_undone",
    moduleKey: events.MODULE, entityRef: "client_onboarding:" + clientId, after: { step_key: stepKey, done: row.done },
  });
  return row;
}

// ── Client portal secure messaging (PRD §11.1) ───────────────────────────────

const clientMessages = (client, { clientId, dossierId }) =>
  repo.clientMessages(client, clientId, { dossierId });

/**
 * A message may only name a shipment of the client it is filed under. The
 * first version took `dossier_id` on trust, so a client could file a message
 * against another company's shipment and the team would read it there.
 */
async function assertOwnDossier(client, { clientId, dossierId }) {
  if (!dossierId) return;
  const { rows } = await client.query(
    "SELECT 1 FROM dossier_visible WHERE dossier_id = $1 AND client_id = $2",
    [dossierId, clientId],
  );
  if (!rows.length) throw new AppError("NOT_FOUND", "No such shipment for this client", 404);
}

/** A message from the client's side of the thread. */
async function sendClientMessage(client, { clientId, body, dossierId, authorEmail }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  await assertOwnDossier(client, { clientId, dossierId });
  const row = await repo.insertClientMessage(client, {
    clientId, dossierId: dossierId || null, direction: "CLIENT", body, authorEmail,
  });
  await emitEvent(client, { eventTypeKey: "portal.client_message", moduleKey: events.MODULE, entityRef: "client_message:" + row.message_id, actorUserId: null });
  return row;
}

/** A reply from the account team. */
async function staffSendMessage(client, { clientId, body, dossierId, actor }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  await assertOwnDossier(client, { clientId, dossierId });
  const row = await repo.insertClientMessage(client, {
    clientId, dossierId: dossierId || null, direction: "STAFF", body, authorUserId: actor.user_id || null,
  });
  await emitEvent(client, { eventTypeKey: "portal.client_message", moduleKey: events.MODULE, entityRef: "client_message:" + row.message_id, actorUserId: actor.user_id || null });
  return row;
}

const staffMessages = (client, { clientId, dossierId }) =>
  repo.clientMessages(client, clientId, { dossierId });

/**
 * The client's copy of its conversation (PRD §11.1), on the company's
 * letterhead and in the reader's language. It is kept in the vault like any
 * other document, and the bytes are streamed back.
 */
async function exportClientChat(client, { clientId, language = null }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  const messages = await repo.clientMessages(client, clientId, { limit: 500 });
  // Since 14170 a message can be a photo, a voice note or a pin with no words;
  // the certified copy says what was sent rather than printing an empty box.
  const { rows: files } = messages.length
    ? await client.query(
      "SELECT message_id, kind, file_name, duration_ms FROM client_message_attachment WHERE message_id = ANY($1::uuid[]) ORDER BY position",
      [messages.map((m) => m.message_id)],
    )
    : { rows: [] };
  const filesOf = new Map();
  for (const f of files) filesOf.set(f.message_id, [...(filesOf.get(f.message_id) || []), f]);
  const { rows: [who] } = await client.query("SELECT name, timezone FROM client_master WHERE client_id = $1", [clientId]);
  const { cfg, entity } = await require("../documents/template/template.service").resolveCfg(client, "COMMS_CERTIFIED_EXPORT", null, null, { language });
  cfg.watermark = kit.watermarkFor(client, "");
  const zone = (who && who.timezone) || cfg.time_zone;
  const fr = cfg.language === "fr";
  const html = conversationCopy.build({
    client: who && who.name,
    zone: zoneWords(zone, cfg.language),
    taken: fr ? `Copie prise dans l'espace client le ${stamp(new Date(), zone)}` : `Taken from the client portal on ${stamp(new Date(), zone)}`,
    none: fr ? "Aucun message." : "No messages.",
    messages: messages.map((m) => ({
      when: stamp(m.created_at, zone),
      author: m.direction === "STAFF" ? (m.author_name || (fr ? "Notre équipe" : "Our team")) : (m.author_email || "Client"),
      about: m.dossier_ref || null,
      text: [
        ...(filesOf.get(m.message_id) || []).map((f) => attachmentLine(f, fr)),
        m.location_lat !== null && m.location_lat !== undefined
          ? `[${fr ? "Position : " : "Location: "}${m.location_label ? `${m.location_label}, ` : ""}${Number(m.location_lat).toFixed(5)}, ${Number(m.location_lng).toFixed(5)}]`
          : null,
        m.body || null,
      ].filter(Boolean).join("\n"),
    })),
  }, cfg, entity);
  const entityRef = `client_chat:${clientId}:${Date.now()}`;
  const key = `documents/client-chat/${clientId}-${Date.now()}.pdf`;
  // docType null: no registry type fits a chat export, and capture allows a
  // null type for exactly this case (placeholder/uncategorised captures).
  const out = await pdf.renderAndStore(client, { html, key, entityRef, docType: null });
  const { buffer } = await vault.fetchBytes(client, out.doc_id);
  return { buffer, doc_id: out.doc_id, count: messages.length };
}

/** "[Photo: seal.jpg]", "[Voice note, 0:14]", "[File: delivery-order.pdf]". */
function attachmentLine(f, fr) {
  if (f.kind === "VOICE") {
    const secs = Math.round((f.duration_ms || 0) / 1000);
    return `[${fr ? "Note vocale" : "Voice note"}${secs ? `, ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : ""}]`;
  }
  const kind = f.kind === "IMAGE" ? "Photo" : fr ? "Fichier" : "File";
  return `[${kind}${f.file_name ? `${fr ? " : " : ": "}${f.file_name}` : ""}]`;
}

/**
 * When a message was sent, as the client reads a date: dd/mm/yyyy HH:mm, in
 * their own timezone (UTC when none is on file). This used to print
 * `String(date).slice(0, 16)` — "Mon Sep 28 2026", since pg hands back a Date.
 */
function stamp(at, tz) {
  const opts = { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: tz || "UTC" }).format(d).replace(",", "");
  } catch {
    // An unknown zone name on the client record: UTC, and say so.
    return `${new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(d).replace(",", "")} UTC`;
  }
}

// ── Self-service quoting (PRD §11.1) ─────────────────────────────────────────

/**
 * The client's quote requests, each end carrying the place behind it.
 *
 * The place ids are swapped for the places themselves (one lookup for the
 * whole list), so "Same as last time" can put back what they PICKED — kind,
 * code and all — rather than only the words, and re-send it as a pick the
 * server will accept as theirs (portal_places.resolvePick).
 */
async function clientQuoteRequests(client, { clientId }) {
  const rows = await repo.clientQuoteRequests(client, clientId);
  const ends = ["origin", "destination", "collection", "delivery"];
  const ids = [...new Set(rows.flatMap((r) => ends.map((e) => r[`${e}_place_id`])).filter(Boolean))];
  const found = ids.length ? await geoPlaceRepo.findByIds(client, ids) : [];
  const byId = new Map(found.map((p) => [p.geo_place_id, portalPlaces.toPlace(p)]));
  return rows.map((r) => {
    const out = { ...r };
    for (const e of ends) {
      out[`${e}_place`] = byId.get(r[`${e}_place_id`]) || null;
      delete out[`${e}_place_id`];
    }
    // The service the request named, the way the wizard draws it — the list
    // shows its icon and name from this, never by parsing words (meeting 6,
    // item 2.1: it used to regex "Sea freight · Import" back into a mode).
    out.service = r.service_type_id
      ? {
        service_type_id: r.service_type_id,
        name_en: r.service_name_en || r.service_name_fr,
        name_fr: r.service_name_fr || r.service_name_en,
        card: serviceScope.modeOf({ transport_mode: r.service_mode, key: r.service_key }),
        flow: serviceScope.flowOf(r.service_territory),
      }
      : null;
    for (const k of ["service_name_en", "service_name_fr", "service_mode", "service_key", "service_territory"]) delete out[k];
    return out;
  });
}

/**
 * A signed-in client asks for a price (meeting 6, PR 2). The request is filed
 * against their client record with intake_channel PORTAL, in the same intake
 * queue as the website's and the desk's, and it now says:
 *
 *   · WHICH service — the service type the wizard's card and flow led to,
 *     resolved to an ACTIVE one (the portal offers every active service, not
 *     only the published ones: an existing client may need one the tenant does
 *     not market);
 *   · WHO asked — the signed-in person, by name and address, with the client's
 *     name as the company (it used to copy the COMPANY's record into both, and
 *     the desk's list read "—");
 *   · WITH WHAT — at least one document the client uploaded first (staged),
 *     linked in the creating transaction once each is checked to be theirs.
 *
 * The client's account manager becomes the owner (quoteRequest.create's
 * client link). Up to four places come with a route service — each one PICKED
 * is resolved to a verified place before the transaction opens (a worldwide
 * pick is a provider call); each one TYPED travels as text.
 */
async function createClientQuote(client, { clientId, data, user = {} }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  const st = await quoteRequest.resolveService(client, data.service_type_id);
  const shape = st.enquiry_shape || "ROUTE";
  const missing = {};
  if (shape === "ROUTE") {
    if (!String(data.origin_location || "").trim() && !data.origin_place) missing.origin_location = ["where it starts"];
    if (!String(data.destination_location || "").trim() && !data.destination_place) missing.destination_location = ["where it goes"];
  }
  if (shape === "STORAGE" && !String(data.warehouse_location || "").trim()) missing.warehouse_location = ["where it is stored"];
  if (Object.keys(missing).length) throw new AppError("VALIDATION_ERROR", "Say where the goods go", 422, missing);

  if (shape === "ROUTE") await requestPorts.assertPicked(client, { kind: quotePorts.kindOfCard(st.transport_mode), data });
  const places = shape === "ROUTE" ? await portalPlaces.resolveQuotePlaces(client, { clientId, data }) : {};
  const row = await quoteRequest.create(client, {
    data: {
      ...data,
      ...places,
      // The picks are not columns; resolveQuotePlaces has turned them into the
      // place ids above, and a stray object must not reach the row builder.
      origin_place: undefined,
      destination_place: undefined,
      collection_place: undefined,
      delivery_place: undefined,
      documents: undefined,
      // `quote_request.incoterm` is NOT NULL (0683). "Not sure" is an answer
      // for sales to follow up (TBD); a service with no route has none (N/A).
      incoterm: shape === "ROUTE" ? data.incoterm || incoterms.NOT_SURE : incoterms.NOT_APPLICABLE,
      client_id: clientId,
      intake_channel: "PORTAL",
      requester_name: user.full_name || user.email || null,
      requester_email: user.email || null,
    },
    actor: {},
    options: {
      requireDirection: true,
      documents: { docs: data.documents, fromRef: quoteRequestRepo.STAGED_REF, clientId },
    },
  });
  return row;
}

/** The services the portal's quote wizard offers: every ACTIVE one, with its card, flow and Incoterms. */
const clientQuoteServices = (client) => quoteRequest.quoteServices(client, { publishedOnly: false });

/**
 * One request as its client reads it: scope, documents, where it stands (its
 * STAGE and the stages it reached, lean revamp §4.2) and the quotation that
 * answered it. The request view owns the shape; the portal never reads the
 * retiring `status`.
 */
const clientQuoteRequest = (client, { clientId, id }) => quoteRequest.clientView(client, { clientId, id });

// ── Portal data views (scoped, delegated) ──
async function clientView(client, { clientId }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  const [dossiers, invoices, ageing] = await Promise.all([
    repo.clientDossiers(client, clientId),
    repo.clientInvoices(client, clientId),
    receivables.ageing(client, { clientId }),
  ]);
  return { portal: "CLIENT", client_id: clientId, dossiers, invoices, receivables_ageing: ageing };
}

/**
 * One dossier's chain as the CLIENT sees it.
 *
 * Scoped twice: the file must belong to this client, and only stages flagged
 * `is_client_visible` are returned — our invoicing and internal handling stages
 * are not a client's business, and that flag is set per stage in the template
 * editor rather than guessed at here.
 *
 * The three-date model collapses to ONE date for a client: the COMMITMENT they
 * were given. Our internal forecast is shown only if the tenant has explicitly
 * turned that on (`showForecastToClient`), because a forecast that moves twice
 * a week reads as a schedule nobody is in control of — a tenant should choose
 * that deliberately.
 *
 * The published assumptions come back alongside, so the dates and the
 * conditions they rest on are read together. That is the whole point of
 * publishing the register.
 */
/**
 * One invoice as its client reads it (meeting 5 — the portal showed a number
 * and a total and nothing about what was billed). The lines come back GROUPED
 * one to a family, the same way the printed invoice groups them
 * (templates/client-headings.groupLines), with what the total adds up from in
 * the paper's own words (templates/client-totals), so the portal and the PDF
 * can never show the client two different breakdowns of one invoice. The
 * costing detail stays ours.
 */
async function clientInvoice(client, { clientId, invoiceId, lang = "fr" }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  const out = await repo.clientInvoiceWithLines(client, { clientId, invoiceId });
  if (!out) throw new AppError("NOT_FOUND", "No such invoice for this client", 404);
  const { groupLines } = require("../../services/documents/templates/client-headings");
  const { withVat } = require("../../services/documents/templates/vat-amounts");
  const { partsOf, rowsReaching } = require("../../services/documents/templates/printed-amounts");
  const { madeOf } = require("../../services/documents/templates/client-totals");
  const { decimalsOf } = require("../../services/documents/templates/kit");
  const language = lang === "en" ? "en" : "fr";
  const lines = out.lines.map((l) => ({
    label: l.label,
    qty: Number(l.qty),
    unit: lineMoney.unitBilled(l, l.line_ht),
    amount: Number(l.line_ht),
    tax: l.is_disbursement || l.tax_rate_percent === null || l.tax_rate_percent === undefined ? null : Number(l.tax_rate_percent),
    is_disbursement: l.is_disbursement === true,
    client_heading: l.client_heading || null,
    client_heading_code: l.client_heading_code || null,
    client_heading_fr: l.client_heading_fr || null,
    client_heading_en: l.client_heading_en || null,
    client_heading_sort: l.client_heading_sort ?? null,
  }));
  const i = out.invoice;
  const decimals = decimalsOf(i.currency);
  const p = partsOf(lines, { services: i.service_ht, passedOn: i.disbursement_total, vat: i.vat_total, total: i.total_ttc }, decimals);
  const made = madeOf({
    lines: withVat(lines, { total: p.vat, decimals }) || lines,
    services: p.services, passedOn: p.passedOn, vatTotal: p.vat, decimals,
  });
  return {
    invoice: {
      invoice_id: i.invoice_id, doc_number: i.doc_number, issued_on: i.issued_on,
      payment_due_on: i.payment_due_on, status: i.status, currency: i.currency,
      service_ht: Number(i.service_ht), disbursement_total: Number(i.disbursement_total),
      vat_total: Number(i.vat_total), total_ttc: Number(i.total_ttc),
    },
    lines: rowsReaching(groupLines(lines, language, out.registry), p.ht, decimals).map((g) => ({
      label: g.label, amount: g.amount, tax: g.tax, is_disbursement: g.is_disbursement,
    })),
    made_of: made.map((r) => ({ label: r.label[language], amount: r.amount })),
  };
}

async function clientChain(client, { clientId, dossierId }) {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
  const policy = await milestone.resolvePolicy(client);
  const out = await repo.clientDossierChain(client, {
    clientId,
    dossierId,
    showForecast: policy.showForecastToClient === true,
  });
  if (!out) throw new AppError("NOT_FOUND", "No such file for this client", 404);
  return out;
}
/**
 * Q tickets from the client's side. Every call carries the clientId from the
 * PORTAL SESSION and the service re-checks the dossier belongs to them, so a
 * client cannot raise a query against — or read — someone else's file.
 */
const clientTickets = (client, { clientId }) => qTicket.listForClient(client, clientId);
const clientRaiseTicket = (client, { clientId, dossierId, milestoneInstanceId, subject, body, raisedBy }) =>
  qTicket.raise(client, { clientId, dossierId, milestoneInstanceId, subject, body, raisedBy, raisedByEmail: raisedBy });
const clientTicketDetail = (client, { clientId, ticketId }) =>
  qTicket.detail(client, { ticketId, clientId, forClient: true });
const clientReplyTicket = (client, { clientId, ticketId, body }) =>
  qTicket.reply(client, { ticketId, body, fromClient: true, clientId });

module.exports = {
  PORTALS, grantAccess, revokeAccess, updateAuditor, listAccess, checkAccess, portalsOn, setTeamRole,
  clientView, clientChain, clientInvoice,
  clientTickets, clientRaiseTicket, clientTicketDetail, clientReplyTicket,
  clientDocuments, clientDocumentDownload,
  clientOnboarding, toggleOnboardingStep,
  clientMessages, sendClientMessage, staffSendMessage, staffMessages, exportClientChat,
  clientQuoteRequests, createClientQuote, clientQuoteServices, clientQuoteRequest,
};
