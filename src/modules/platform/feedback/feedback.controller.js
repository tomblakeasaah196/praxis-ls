// ai:none — Feature Feedback is Praxis staff asking every organisation about the product, across tenants. A tenant's copilot never leaves its own tenant, and the answers are Praxis's to read.
// search:none — platform console only; a questionnaire is not a record a tenant's user looks up in ⌘K (they open it from their Support & Feedback page or its link).
/**
 * Feature Feedback, the console's controller: thin. Everything is in
 * services/platform/feature-feedback.service.js.
 */
"use strict";

const service = require("../../../services/platform/feature-feedback.service");
const { asyncHandler } = require("../../../utils/errors");

const actor = (req) => req.platformUser || null;

module.exports = {
  features: asyncHandler(async (_req, res) => res.json({ data: service.features() })),
  draft: asyncHandler(async (req, res) => res.json({ data: await service.draft(req.body) })),
  list: asyncHandler(async (_req, res) => res.json({ data: await service.list() })),
  get: asyncHandler(async (req, res) => res.json({ data: await service.get(req.params.id) })),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await service.create(req.body, actor(req)) })),
  update: asyncHandler(async (req, res) => res.json({ data: await service.update(req.params.id, req.body, actor(req)) })),
  remove: asyncHandler(async (req, res) => res.json({ data: await service.remove(req.params.id, actor(req)) })),
  copy: asyncHandler(async (req, res) => res.status(201).json({ data: await service.copy(req.params.id, actor(req)) })),
  send: asyncHandler(async (req, res) => res.json({ data: await service.send(req.params.id, req.body, actor(req)) })),
  setLanguage: asyncHandler(async (req, res) => res.json({ data: await service.setLanguage(req.params.id, req.body, actor(req)) })),
  remind: asyncHandler(async (req, res) => res.json({ data: await service.remind(req.params.id, actor(req)) })),
  summarise: asyncHandler(async (req, res) => res.json({ data: await service.summarise(req.params.id, actor(req)) })),
  people: asyncHandler(async (req, res) => res.json({ data: await service.people(req.params.slug) })),
};
