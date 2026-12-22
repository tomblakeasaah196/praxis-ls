"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler, AppError } = require("../../../utils/errors");
const service = require("./training.service");

const actor = (req) => req.user || { user_id: null };
const base = makeController(service, "Training");

/** The tenant slug the vault keys its object storage on. Same shape every other
 *  vault-writing controller uses. */
const slug = (req) => (req.tenant && req.tenant.slug) || null;

module.exports = {
  ...base,
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Training not found", 404);
    res.json({ data: row });
  }),
  setStatus: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.setStatus(c, {
      id: req.params.id, status: req.body.status, opened_at: req.body.opened_at, closed_at: req.body.closed_at, slug: slug(req), actor: actor(req),
    }));
    if (!row) throw new AppError("NOT_FOUND", "Training not found", 404);
    res.json({ data: row });
  }),

  /** The caller's own sessions, for My HR. */
  mine: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.mine(c, req.user.employee_id)) });
  }),

  /* ── Roster ─────────────────────────────────────────────────────────── */
  listAttendees: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.listAttendees(c, req.params.id)) });
  }),
  addAttendee: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.addAttendee(c, { trainingId: req.params.id, data: req.body, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Training not found", 404);
    res.status(201).json({ data: row });
  }),
  updateAttendee: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.updateAttendee(c, { trainingId: req.params.id, attendeeId: req.params.attendeeId, patch: req.body, actor: actor(req) }),
    );
    if (!row) throw new AppError("NOT_FOUND", "Attendee not found", 404);
    res.json({ data: row });
  }),
  removeAttendee: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.removeAttendee(c, { trainingId: req.params.id, attendeeId: req.params.attendeeId, actor: actor(req) }),
    );
    if (!row) throw new AppError("NOT_FOUND", "Attendee not found", 404);
    res.json({ data: row });
  }),

  /* ── Live session ───────────────────────────────────────────────────── */
  join: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.join(c, { trainingId: req.params.id, employeeId: req.body.employee_id, actor: actor(req) })) });
  }),
  leave: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.leave(c, { trainingId: req.params.id, employeeId: req.body.employee_id, actor: actor(req) })) });
  }),
  addNote: asyncHandler(async (req, res) => {
    res.status(201).json({
      data: await req.tenantDb((c) => service.addNote(c, { trainingId: req.params.id, body: req.body.body, isMinutes: req.body.is_minutes, actor: actor(req) })),
    });
  }),
  /**
   * Live dictation (10708): transcribe one ~30s chunk and append it.
   *
   * Read-check, provider call and write are three steps on purpose: the
   * transcription takes seconds and this deployment runs a 12-connection-per-
   * tenant ceiling, so no pooled connection is held across the model call —
   * same shape as `narrateReview` here and `transcribeAnswer` in the vacancy
   * intake.
   */
  dictate: asyncHandler(async (req, res) => {
    const exists = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!exists) throw new AppError("NOT_FOUND", "Training not found", 404);
    const { text } = await service.dictateAudio(req.body.audio_data_url);
    const row = await req.tenantDb((c) =>
      service.appendDictation(c, { trainingId: req.params.id, text, actor: actor(req) }),
    );
    res.json({
      data: { text, transcript_length: (row && row.transcript ? row.transcript.length : 0) },
    });
  }),
  summarise: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.summarise(c, { id: req.params.id, slug: slug(req), actor: actor(req) })) });
  }),

  /* ── Requirements ───────────────────────────────────────────────────── */
  listRequirements: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.listRequirements(c, req.query)) });
  }),
  createRequirement: asyncHandler(async (req, res) => {
    res.status(201).json({ data: await req.tenantDb((c) => service.createRequirement(c, { data: req.body, actor: actor(req) })) });
  }),
  updateRequirement: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.updateRequirement(c, { id: req.params.requirementId, patch: req.body, actor: actor(req) })) });
  }),
  compliance: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.compliance(c, req.params.requirementId)) });
  }),
  expiringCertificates: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.expiringCertificates(c, { days: req.query.days })) });
  }),
};
