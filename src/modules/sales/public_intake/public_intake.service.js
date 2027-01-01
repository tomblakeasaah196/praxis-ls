"use strict";

const quote = require("../quote_request/quote_request.service");
const enquiry = require("../inbound_intake/inbound_intake.service");
const enquiryRepo = require("../inbound_intake/inbound_intake.repo");
const reference = require("../inbound_intake/inbound_intake.reference");
const attachments = require("./attachments");
const geoPlace = require("../../operations/geo_place/geo_place.service");
const entities = require("../../master/corporate_entity/corporate_entity.repo");
const vault = require("../../vault/document_vault/document_vault.service");
const websiteService = require("../../operations/service_type_web/website-service");
const { quoteRequest, quotePorts } = require("@praxis/shared");
const ports = require("../quote_request/quote_request.ports");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/**
 * The same ceilings the careers page applies to a CV, for the same reason.
 *
 * This is the second upload path an unauthenticated stranger can reach, so the
 * bytes are sniffed rather than believed: a .exe that declares itself a PDF is
 * refused on what it contains. PDF and images only — a quote attachment is a
 * packing list, a commercial invoice or a photograph of the cargo, and those
 * are the three formats `sniffContentType` can actually verify. Accepting a
 * .docx here would mean accepting it unsniffed.
 */
const ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
const ATTACHMENT_TYPES = ["application/pdf", "image/png", "image/jpeg"];

const receipt = (row) => ({
  received: true,
  reference: row.public_ref || row.quote_request_id || row.contact_enquiry_id,
});

/** The catalogue kinds a website visitor may pick by id: public ports only. */
const CATALOGUE_KINDS = ["AIRPORT", "SEAPORT"];

/**
 * Resolve one place the requester picked, or null.
 *
 * NEVER throws. A prospect who has typed a route and attached an invoice must
 * not lose the enquiry because Geoapify timed out — the text they typed is
 * already in `origin_location`, which is what the desk reads, and the pin is
 * enrichment. `confirmSuggestion` re-queries the provider and takes ITS
 * coordinate, so what is stored is provider-vouched however it was requested;
 * the only thing a failure costs is the pin.
 *
 * `confirmedBy: "the requester"` because that is the truth. The operator
 * picker's provenance string says "confirmed by an operator" and a row written
 * from an anonymous form must not claim that — somebody reading the catalogue
 * later has to be able to tell which places a colleague vouched for.
 */
async function resolvePlace(client, pick, label, kind = null) {
  // A port from the catalogue (E2E-19): taken by its id, and only when it is
  // an active, confirmed airport or seaport. Anything else is no pin.
  if (pick && pick.geo_place_id) {
    try {
      const { rows } = await client.query(
        `SELECT geo_place_id FROM geo_place
          WHERE geo_place_id = $1 AND is_active AND kind = ANY($2::text[])
            AND verified_at IS NOT NULL AND NOT is_reference_point`,
        [pick.geo_place_id, kind ? [kind] : CATALOGUE_KINDS],
      );
      return rows[0] ? rows[0].geo_place_id : null;
    } catch (err) {
      logger.warn({ err: { message: err && err.message }, label }, "[public_intake] could not check the picked port; filing the request without a pin");
      return null;
    }
  }
  if (!pick || !pick.provider_place_id) return null;
  try {
    const row = await geoPlace.confirmSuggestion(client, {
      query: pick.query,
      providerPlaceId: pick.provider_place_id,
      country: pick.country || null,
      confirmedBy: "the requester",
      // Without a kind the field asked for a door, and a port is not one.
      door: !kind,
      actor: {},
    });
    return row ? row.geo_place_id : null;
  } catch (err) {
    logger.warn(
      { err: { message: err && err.message, code: err && err.code }, label },
      "[public_intake] could not resolve the picked place — filing the request without a pin",
    );
    return null;
  }
}

/**
 * Store the one optional attachment, or explain why it was refused.
 *
 * The asymmetry is deliberate and is the lesson careers.service records in its
 * own comment: a REJECTED file is the requester's problem and they must be told
 * — silently dropping a 20 MB invoice and confirming the request leaves them
 * believing the desk has a file nobody received. A STORAGE failure is ours, and
 * the enquiry is worth more than the attachment, so it is logged and the quote
 * is filed without it.
 *
 * `status < 500` is the line between the two, and it is spelled that way rather
 * than `httpStatus` because AppError has never had the latter — reading the
 * wrong property made every rejection look like our outage.
 */
async function storeAttachment(client, data) {
  if (!data.attachment_data_url) return null;
  return storeOne(client, { data_url: data.attachment_data_url, filename: data.attachment_filename });
}

/**
 * One website document into the vault, or null when OUR storage failed — the
 * asymmetry above, per file. Filed under `quote_request:intake` until the
 * request exists; `quote.create` links it and re-files it under the request's
 * own reference in the same transaction (meeting 6, item 2.7: it used to stay
 * under `:intake` forever, in a column no staff screen read).
 */
async function storeOne(client, { data_url: dataUrl, filename = null }) {
  try {
    const doc = await vault.createDocument(client, {
      dataUrl,
      docType: "QUOTE_ATTACHMENT",
      entityRef: INTAKE_REF,
      originalName: filename || null,
      maxBytes: ATTACHMENT_MAX_BYTES,
      allowedTypes: ATTACHMENT_TYPES,
      sniff: true,
      actor: {},
    });
    return doc.doc_id;
  } catch (err) {
    if (err instanceof AppError && err.status < 500) throw err;
    logger.error({ err }, "[public_intake] attachment upload failed — filing the request without it");
    return null;
  }
}

/** Where a website document waits between its upload and its request's insert. */
const INTAKE_REF = "quote_request:intake";

/** Decoded bytes a base64 data URL carries, without decoding it. */
const decodedBytes = (dataUrl) => {
  const comma = String(dataUrl || "").indexOf(",");
  return comma < 0 ? 0 : Math.floor(((String(dataUrl).length - comma - 1) * 3) / 4);
};

/**
 * Every document the visitor attached — `documents[]` (meeting 6, PR 2: up to
 * three, each with what it is) and the single field the form sent before it —
 * stored one by one, refused as a whole when together they exceed what the
 * form promises. Encouraged, never required: a stranger may not have a
 * commercial invoice yet and must not be turned away (owner decision Q6).
 */
async function storeDocuments(client, data) {
  const offered = [
    ...(Array.isArray(data.documents) ? data.documents : []),
    ...(data.attachment_data_url ? [{ data_url: data.attachment_data_url, filename: data.attachment_filename }] : []),
  ].slice(0, quoteRequest.PUBLIC_DOCUMENTS_MAX + 1);
  if (offered.length > quoteRequest.PUBLIC_DOCUMENTS_MAX) {
    throw new AppError("TOO_MANY_FILES", `At most ${quoteRequest.PUBLIC_DOCUMENTS_MAX} documents`, 422, {
      documents: [`at most ${quoteRequest.PUBLIC_DOCUMENTS_MAX}`],
    });
  }
  const total = offered.reduce((n, d) => n + decodedBytes(d.data_url), 0);
  if (total > quoteRequest.PUBLIC_DOCUMENTS_TOTAL_BYTES) {
    throw new AppError("FILES_TOO_LARGE", "The documents together are too large", 413, {
      documents: [`${Math.round(quoteRequest.PUBLIC_DOCUMENTS_TOTAL_BYTES / (1024 * 1024))} MB in all`],
    });
  }
  const out = [];
  for (const d of offered) {
    const docId = await storeOne(client, d);
    if (docId) out.push({ doc_id: docId, document_kind: d.document_kind || null });
  }
  return out;
}

/**
 * A website quote: ONE request, on the company's ONE row (lean revamp §3.8).
 *
 * The row is found, not made, when the company is already on file: by the
 * requester's email, then phone, then the folded company name. A company that
 * sends three requests is one row with three requests, where it used to be
 * three leads (gap 4). A new company gets a new prospect row. Either way the
 * request arrives at New and is due an answer within four working hours: whoever
 * looks after the company is asked, else everybody who may work on leads, for
 * the first of them to take (LED-09). All of that is `quote.create`'s, in this transaction.
 */
/**
 * A request through a WEBSITE SERVICE (14640): the quote engine, run here on
 * the visitor's answers against the tenant's own members and routing rules.
 * The browser ran the same engine to draw the questions; nothing it says about
 * the outcome is read. Returns the fields the request is stored with (`fields`).
 *
 * An answer outside the choices offered, or a question left unanswered, is a
 * 422 naming it: a stale tab or a hand-made body, never something to guess at.
 * "Desk review" is not an error: it is a request with no service type yet,
 * filed under the website service's name with the reason recorded.
 *
 * The client portal sends the same form through here (POR-01); `everyActive`
 * lets a signed-in client ask for an active service the website does not offer.
 * `asked` is what the form asked by (the service's card and its enquiry shape),
 * so the portal checks the same fields.
 */
async function routeQuote(client, data, { everyActive = false } = {}) {
  const found = await websiteService.evaluateFor(client, data.website_service_id, data.quote_answers || {}, { everyActive });
  if (!found) {
    throw new AppError("SERVICE_TYPE_INVALID", "Choose one of the services on offer", 422, {
      website_service_id: ["not a service on offer"],
    });
  }
  const r = found.result;
  if (r.issues.length) {
    throw new AppError("QUOTE_ANSWERS_INVALID", "An answer is not one of the choices offered", 422,
      Object.fromEntries(r.issues.map((i) => [`quote_answers.${i.field}`, [i.message]])));
  }
  if (!r.complete) {
    throw new AppError("QUOTE_ANSWERS_INCOMPLETE", "Answer the questions about the service first", 422, {
      [`quote_answers.${r.next}`]: ["required"],
    });
  }
  const fields = {
    service_type_id: r.service_type_id || undefined,
    hinterland_direction: r.hinterland_direction || undefined,
    incoterm: r.incoterm,
    // The display copy the desk reads while no type is chosen yet.
    service_category: r.service_type_id ? undefined : found.name,
    website_service_id: found.listed ? found.service.id : null,
    trade_direction: r.direction,
    incoterm_source: r.incoterm_source,
    service_scope: r.scope,
    quote_routing: {
      engine: 1,
      // A service the website does not offer came through no website service.
      website_service_name: found.listed ? found.name : null,
      website_service_name_fr: found.listed ? found.name_fr : null,
      // Which card it came through, for a request the desk gives a type later:
      // it says whether its two ends are seaports or airports (rules/quote-ports.js).
      card: found.service.card || null,
      outcome: r.outcome,
      reason: r.reason,
      span: r.span,
      party: r.party,
      explanation: r.explanation,
      answers: r.answers,
    },
  };
  return { fields, asked: { card: found.service.card || null, enquiry_shape: found.enquiry_shape } };
}

/**
 * The corporate entity a WEBSITE quote is filed under.
 *
 * A visitor cannot say which of the tenant's companies they are writing to,
 * so the desk's rule (name one, or have only one) cannot apply here: the
 * moment a tenant added its second company, every quote from the website was
 * refused with ENTITY_REQUIRED, and the visitor saw a generic error. The
 * website therefore falls back, in order, to the entity marked as the group
 * parent, then to the oldest active entity: the company the tenant started
 * with, which is the one its website was built for. A body that names an
 * entity, or a single-entity tenant, is unaffected.
 */
async function websiteEntityId(client, data) {
  try {
    return await quote.resolveEntityId(client, { data });
  } catch (e) {
    if (!(e instanceof AppError) || e.code !== "ENTITY_REQUIRED") throw e;
    const [preferred] = await entities.activeInOrder(client);
    if (!preferred) throw e;
    return preferred.entity_id;
  }
}

/** The language the form was read in (EN or FR), kept on the request so what is written back is in it (E2E-16). */
async function keepLanguage(client, quoteRequestId, language) {
  const lang = String(language || "").toUpperCase().slice(0, 2);
  if (lang !== "EN" && lang !== "FR") return;
  await client.query("UPDATE quote_request SET requester_language = $2 WHERE quote_request_id = $1", [quoteRequestId, lang]);
}

async function submitQuote(client, data, { language = null } = {}) {
  // 14640: a website service names no type; the engine chooses it.
  const routed = data.website_service_id ? (await routeQuote(client, data)).fields : null;
  if (routed) data = { ...data, ...routed, quote_answers: undefined };
  const entityId = await websiteEntityId(client, data);

  // Both of these run BEFORE the transaction opens, and that ordering is load
  // bearing: each makes an HTTP call to Geoapify or writes an 8 MB object, and
  // holding a database connection open across either is how a slow provider
  // becomes a pool exhaustion. It is the same rule geoapify.service states for
  // its own callers.
  // The service first: a stale tab naming a service the tenant has since
  // unpublished is told so before any file is stored for it.
  // A routed type is a MEMBER of a published website service and need not be
  // published itself; a type named directly (the older form) must be.
  const st = data.service_type_id
    ? await quote.resolveService(client, data.service_type_id, { publishedOnly: !routed })
    : null;
  if (st) quote.assertIncotermOffered(st, data.incoterm);
  const portKind = st ? quotePorts.kindOfCard(st.transport_mode) : quotePorts.kindOf(data);
  await ports.assertPicked(client, { kind: portKind, data });
  const documents = await storeDocuments(client, data);
  const originPlaceId = await resolvePlace(client, data.origin_place, "origin", portKind);
  const destinationPlaceId = await resolvePlace(client, data.destination_place, "destination", portKind);
  const deliveryPlaceId = data.delivery_location ? await resolvePlace(client, data.delivery_place, "delivery") : null;

  return atomically(client, async () => {
    const request = await quote.create(client, {
      data: {
        ...data,
        entity_id: entityId,
        intake_channel: "WEBSITE",
        origin_place_id: originPlaceId,
        destination_place_id: destinationPlaceId,
        delivery_place_id: deliveryPlaceId,
        // The first document stays in the column 12756 gave it, so the record
        // of what the form sent reads the same as before; every document is a
        // quote_request_attachment row as well (below), which is what staff see.
        attachment_doc_id: documents.length ? documents[0].doc_id : null,
        // The picks themselves are not columns; dropping them keeps the
        // spread above from carrying two objects into a row builder that would
        // ignore them silently.
        origin_place: undefined,
        destination_place: undefined,
        delivery_place: undefined,
        attachment_data_url: undefined,
        attachment_filename: undefined,
        documents: undefined,
      },
      actor: {},
      options: {
        publishedOnly: !routed,
        // The engine states the hinterland direction whenever it knows it; a
        // visitor who was not sure is a desk question, not a refusal.
        requireDirection: !routed,
        documents: { docs: documents, fromRef: INTAKE_REF },
      },
    });
    await keepLanguage(client, request.quote_request_id, language);
    return receipt(request);
  });
}

/**
 * A website message: the contact form, or the floating message button
 * (SmartLS website v2, PR 2). Both land in General Enquiries exactly as the
 * contact form always has, and now also carry a reference the visitor can
 * quote, the files they attached, and the page they were on.
 *
 * Order, and why:
 *   1. The files are decoded, counted and typed from their bytes. Pure; a bad
 *      file is refused before anything is written.
 *   2. They are stored in the vault under a staging reference, OUTSIDE the
 *      transaction (megabytes of writes must not hold a connection).
 *   3. One transaction: the message with its reference, its attachment rows,
 *      and the vault rows re-filed under the message.
 *   4. After commit, the emails are handed to the worker (`afterCommit`), so a
 *      slow mail server never makes the visitor wait and a mail failure never
 *      costs the message.
 */
async function submitContact(client, data, { source = "WEBSITE", afterCommit = null } = {}) {
  const prepared = attachments.prepare(data.documents);
  const stored = await attachments.store(client, prepared);
  const row = await atomically(client, async () => {
    const created = await reference.withReference(client, (ref) =>
      enquiry.submitEnquiry(client, {
        data: { ...data, documents: undefined, public_ref: ref, source },
        actor: {},
      }));
    if (stored.length) {
      await enquiryRepo.insertAttachments(client, created.contact_enquiry_id, stored);
      await enquiryRepo.refileVault(client, {
        docIds: stored.map((d) => d.doc_id),
        from: attachments.STAGING_REF,
        to: "contact_enquiry:" + created.contact_enquiry_id,
      });
    }
    return created;
  });
  if (afterCommit) await afterCommit(row);
  return { ...receipt(row), attachments: stored.length };
}

/** The floating message button: a message with an email, always. */
const submitMessage = (client, data, opts = {}) => submitContact(client, data, { ...opts, source: "WEBSITE_MESSAGE" });

module.exports = {
  websiteEntityId, routeQuote, keepLanguage,
  submitQuote, submitContact, submitMessage, receipt,
  // Exported for the tests, which assert the two failure asymmetries directly:
  // a place that cannot be resolved must not cost the enquiry, and a file the
  // requester can fix must reach them rather than being swallowed.
  resolvePlace, storeAttachment, storeDocuments,
  ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, INTAKE_REF,
};
