// search:none — a signature request is reached from the document it signs, which ⌘K finds.
"use strict";

const service = require("./signature_request.service");
const candidates = require("./signature_request.candidates");
const mail = require("./signature_request.mail");
const signatories = require("../../master/party_signatory/party_signatory.service");
const { asyncHandler } = require("../../../utils/errors");
const { told } = require("../../../shared/db/wall-words");
const { originForSlug } = require("../../../services/signatures/verify-link");
const { signUrl } = require("../../../services/signatures/sign-link");
const { sendContext } = require("../../operations/_shared/paper-request");
const { windowOf } = require("../../mail/mail/email-window.http");
const { offersFor } = require("../../mail/mail/email-window");

/** The words of our own screen. Who is asked to sign is written to in theirs (signature_request.language.js). */
const lang = (req) => (req.validatedQuery && req.validatedQuery.lang) || (req.body && req.body.lang) || "en";

/**
 * The address the platform gives this company, for one with no public website
 * (services/signatures/sign-link.js, verify-link.js). `req.tenant` is
 * preferred over the Host header where present, because the tenant's slug is
 * what the host resolver actually matched.
 */
const origin = (req) =>
  (req.tenant && req.tenant.slug ? originForSlug(req.tenant.slug) : `${req.protocol}://${req.get("host")}`);

/**
 * The mailer handed to `dispatch`, closing over the request so the service
 * stays free of HTTP. Injected rather than imported inside the service for the
 * same reason `pdf.renderAndStore` takes a `render`: a chain test must be able
 * to advance without a transport.
 *
 * `window` is what the sender chose at the top of the email window: the
 * mailbox, the people in copy, the conversation (mail/email-window.js).
 */
const dispatcher = (req, client, window = null) => async ({ party, request, token, language }) => {
  const url = await signUrl(client, token, { origin: origin(req), env: req.env || "live" });
  const from = await mail.senderOf(client, request.entity_ref, (req.tenant && req.tenant.name) || "");
  const { subject, html, text } = mail.signingLinkEmail({
    party, request, url, tenantName: from.company, language, brand: from.brand, docNumber: from.number, theirs: from.theirs,
  });
  await mail.send(client, {
    to: party.email, subject, html, text,
    entityRef: request.entity_ref, sendPoint: "signature.request",
    env: req.env || "live", entityId: from.entityId, window,
  });
};

module.exports = {
  /** Also used by a contract sending itself to sign (hr_contract.controller). */
  dispatcher,

  list: asyncHandler(async (req, res) => {
    const { entity_ref: entityRef, status } = req.validatedQuery;
    res.json({ data: await req.tenantDb(async (c) => told(c, await service.list(c, { entityRef, status }))) });
  }),

  /**
   * Who may be asked to sign this document.
   *
   * `view`-gated on the route: it lists addresses the tenant already holds, to
   * the same people who can already read the record. It is what keeps the
   * sending screen from having to type one (§6.3, and the note in
   * signature_request.candidates.js).
   */
  candidates: asyncHandler(async (req, res) => {
    const { entity_ref: entityRef, doc_type: docType } = req.validatedQuery;
    res.json({ data: await req.tenantDb((c) => candidates.list(c, { docType, entityRef, tenantName: (req.tenant && req.tenant.name) || "" })) });
  }),

  emailWindow: asyncHandler(async (req, res) => {
    const { entity_ref: entityRef, doc_type: docType } = req.validatedQuery;
    const ctx = await sendContext(req);
    // A contract states the pay: what its window offers is decided there (PEO-07).
    const offers = await offersFor(req, { docType, entityRef });
    res.json({ data: await req.tenantDb((c) => mail.windowFor(c, { ctx, docType, entityRef, offers })) });
  }),

  get: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb(async (c) => told(c, await service.get(c, req.params.id, { language: lang(req) }))) });
  }),

  create: asyncHandler(async (req, res) => {
    const b = req.body;
    // The addresses come with the request, so whoever may not read a contract's
    // pay makes none for it here: the contract's own Send writes to the person.
    if ((await offersFor(req, { docType: b.doc_type, entityRef: b.entity_ref })) === "NONE") throw require("../../hr/hr_contract/hr_contract.pay").refusal();
    const data = await req.tenantDb((c) => service.create(c, {
      entityRef: b.entity_ref,
      docType: b.doc_type,
      parties: b.parties,
      message: b.message || null,
      allowPaper: b.allow_paper !== false,
      expiresInDays: b.expires_in_days,
      signatory: b.signatory || null,
      actor: req.user || {},
      language: lang(req),
    }));
    res.status(201).json({ data });
  }),

  /** Lists this person as somebody who may sign this kind of paper, and answers who may now. */
  addSignatory: asyncHandler(async (req, res) => {
    const { entity_ref: entityRef, doc_type: docType, signatory } = req.body;
    const data = await req.tenantDb((c) => signatories.name(c, { docType, entityRef, person: signatory, actor: req.user || {} }));
    res.status(201).json({ data });
  }),

  dispatch: asyncHandler(async (req, res) => {
    // Theirs alone is this link: the ones after it leave when this one is signed, from the company's address.
    const asked = req.body && req.body.mail ? await req.tenantDb((c) => service.get(c, req.params.id)) : null;
    const window = await windowOf(req, asked && { docType: asked.doc_type, entityRef: asked.entity_ref });
    const data = await req.tenantDb(async (c) => {
      // Keep token/status/event writes atomic with dispatch. Previously an SMTP
      // error happened after party.status='SENT'; the UI truthfully showed the
      // error, but retry was impossible because the unsent party no longer
      // looked pending. The transaction also makes lockRequest's row lock real.
      await c.query("BEGIN");
      try {
        const out = await service.dispatch(c, {
          id: req.params.id, actor: req.user || {}, language: lang(req),
          sendEmail: dispatcher(req, c, window),
        });
        await c.query("COMMIT");
        // The plaintext token is NOT returned to the caller. It went into the
        // email and nowhere else — a sender who could read it back could sign as
        // the counterparty, which is the whole thing the peppered store prevents.
        return { party: out.party };
      } catch (err) {
        await c.query("ROLLBACK");
        throw err;
      }
    });
    res.json({ data });
  }),

  /**
   * The Certificate of Completion for a finished chain.
   *
   * Generates it if the completion path could not — that path is best-effort
   * against the SIGNATURE (a renderer hiccup must not lose an act that has
   * legally happened), so this is where a missing certificate is recovered.
   * Idempotent on request_id, so pressing it twice returns the same doc_id and
   * the same bytes. In the language it was signed in, not that of whoever
   * presses the button.
   */
  certificate: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.generateCertificate(c, {
      id: req.params.id, origin: origin(req),
    }));
    res.json({ data });
  }),

  void: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.voidRequest(c, {
      id: req.params.id, reason: req.body.reason || null, actor: req.user || {},
    }));
    res.json({ data });
  }),
};
