"use strict";
const service = require("./delivery_note.service");
const sending = require("./delivery_note.send");
const deliverySummary = require("./delivery_summary.document");
const { sendContext } = require("../_shared/paper-request");
const { paperHistory } = require("../_shared/paper-history");
const { withApproval } = require("../../workflow/pending-approval");
const { withTurnToSign } = require("../../vault/signature_request/signature_request.turn");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");

const actor = (req) => req.user || { user_id: null };
const lang = (req) => (req.query && req.query.lang === "fr" ? "fr" : "en");

/** Only the keys the caller actually sent — an absent key must not blank a column. */
const patchOf = (b) => {
  const out = {};
  const keys = [
    "dossier_id", "entity_id", "consignee", "city_zone", "contact_person", "gate_note",
    "address", "phone", "delivery_date", "reservations",
  ];
  for (const k of keys) if (b[k] !== undefined) out[k] = b[k];
  return out;
};

module.exports = {
  // The rows as before; how many match in all rides along as X-Total-Count.
  list: asyncHandler(async (req, res) =>
    sendPaged(res, await req.tenantDb((c) => service.listPaged(c, req.query)))),

  /** KPI tiles, counted in the database rather than over one loaded page. */
  summary: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.summary(c, req.query)) })),

  /** A create body prefilled from the operations file — see the service. */
  prefill: asyncHandler(async (req, res) => {
    const dossierId = String(req.query.dossier_id || "");
    if (!dossierId) throw new AppError("VALIDATION_ERROR", "dossier_id is required", 422, { dossier_id: ["required"] });
    res.json({ data: await req.tenantDb((c) => service.prefill(c, { dossier_id: dossierId })) });
  }),

  /** The file's containers, for the picker that replaced the paste box. */
  availableContainers: asyncHandler(async (req, res) =>
    res.json({
      data: await req.tenantDb((c) => service.availableContainers(c, {
        dossierId: req.query.dossier_id,
        excludeNoteId: req.query.exclude_note_id || null,
      })),
    })),

  /**
   * How much of a file has been delivered — derived from its notes.
   *
   * On the delivery-note router rather than on the dossier's, because the
   * answer is made of delivery notes: MOD-32 view is the grant that should let
   * you read it, and putting it under /operations would mean a file-reader
   * with no delivery-note access could enumerate them.
   */
  progress: asyncHandler(async (req, res) => {
    const dossierId = String(req.query.dossier_id || "");
    if (!dossierId) throw new AppError("VALIDATION_ERROR", "dossier_id is required", 422, { dossier_id: ["required"] });
    res.json({ data: await req.tenantDb((c) => service.progress(c, { dossierId })) });
  }),

  /** The file's Delivery Summary, or null while a container is left (DEL-10). */
  fileSummary: asyncHandler(async (req, res) => {
    const dossierId = String(req.query.dossier_id || "");
    if (!dossierId) throw new AppError("VALIDATION_ERROR", "dossier_id is required", 422, { dossier_id: ["required"] });
    res.json({ data: await req.tenantDb((c) => deliverySummary.forFile(c, dossierId)) });
  }),

  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id, { lang: lang(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Delivery note not found", 404);
    // Whose turn it is while it waits, and whether that is the reader (DEL-01).
    const waiting = row.status === "DRAFT" && row.approval_state === "PENDING";
    const ref = `delivery_note:${req.params.id}`;
    res.json({ data: await withTurnToSign(req, await withApproval(req, row, ref, waiting), ref) });
  }),

  /** Who did what to it, and when. */
  history: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => paperHistory(c, { prefix: "delivery_note", id: req.params.id })) })),

  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.create(c, {
      entityId: b.entity_id, dossierId: b.dossier_id, consignee: b.consignee,
      cityZone: b.city_zone, contactPerson: b.contact_person, gateNote: b.gate_note,
      address: b.address, phone: b.phone, deliveryDate: b.delivery_date,
      lines: b.lines, containers: b.containers, actor: actor(req),
    }));
    res.status(201).json({ data });
  }),

  update: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.update(c, {
      id: req.params.id, patch: patchOf(b),
      lines: b.lines === undefined ? null : b.lines,
      containers: b.containers === undefined ? null : b.containers,
      unlockReason: b.unlock_reason || null,
      actor: actor(req),
    }));
    res.json({ data });
  }),

  unlock: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.unlock(c, { id: req.params.id, reason: req.body.reason, actor: actor(req) })) })),

  letThrough: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.letThrough(c, { id: req.params.id, reason: req.body.reason, actor: actor(req) })) })),

  submitForApproval: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.submitForApproval(c, { id: req.params.id, actor: actor(req) })) })),

  withdrawApproval: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.withdrawApproval(c, { id: req.params.id, actor: actor(req) })) })),

  /** What the Send to Client dialog opens on: who, in which language, saying what. */
  sendDefaults: asyncHandler(async (req, res) => {
    const how = await sendContext(req);
    res.json({ data: await req.tenantDb((c) => sending.defaults(c, { id: req.params.id, ...how })) });
  }),

  /** The conversations of a `mailbox` it can be sent in: the client's latest, or what `q` finds. */
  conversations: asyncHandler(async (req, res) => {
    const how = await sendContext(req);
    res.json({ data: await req.tenantDb((c) => sending.conversations(c, { id: req.params.id, q: req.query.q, mailbox: req.query.mailbox || null, ...how })) });
  }),

  send: asyncHandler(async (req, res) => {
    const how = await sendContext(req);
    res.json({ data: await req.tenantDb((c) => sending.send(c, { id: req.params.id, input: req.body, ...how })) });
  }),

  issue: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.issue(c, { id: req.params.id, actor: actor(req) })) })),

  deliver: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.confirmDelivery(c, {
      id: req.params.id, receivedByName: b.received_by_name, receivedAt: b.received_at,
      reservations: b.reservations, proof: b.proof, signatureVaultId: b.signature_vault_id,
      messageVaultId: b.message_vault_id, reason: b.reason, actor: actor(req),
    }));
    res.json({ data });
  }),

  signedCopy: asyncHandler(async (req, res) => {
    const b = req.body;
    res.json({
      data: await req.tenantDb((c) => service.addSignedCopy(c, {
        id: req.params.id, signatureVaultId: b.signature_vault_id, receivedByName: b.received_by_name, reservations: b.reservations, actor: actor(req),
      })),
    });
  }),

  cancel: asyncHandler(async (req, res) =>
    res.json({
      data: await req.tenantDb((c) => service.cancel(c, {
        id: req.params.id, reason: req.body.reason, actor: actor(req),
      })),
    })),

  /** Correct a signed note: its next version, saved with what is corrected on it. */
  correct: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.correct(c, {
      id: req.params.id, reason: b.reason, patch: patchOf(b), lines: b.lines ?? null, containers: b.containers ?? null, actor: actor(req),
    }));
    res.json({ data });
  }),

  transition: asyncHandler(async (req, res) =>
    res.json({
      data: await req.tenantDb((c) => service.transition(c, {
        id: req.params.id, to: req.body.to, reason: req.body.reason,
        receivedByName: req.body.received_by_name, actor: actor(req),
      })),
    })),
};
