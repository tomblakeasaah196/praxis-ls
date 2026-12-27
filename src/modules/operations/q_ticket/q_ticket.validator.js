"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const { params } = require("../../../shared/http/validate");

const raise = z.object({
  dossier_id: z.string().guid(),
  milestone_instance_id: z.string().guid().optional(),
  subject: z.string().min(1).max(200),
  body: z.string().max(4000).optional(),
  raised_by: z.string().max(160).optional(),
});
const reply = z.object({
  body: z.string().min(1).max(4000),
  // Staff-only: a client reply is flagged by the portal route, never the body.
  internal: z.boolean().optional(),
  evidence_vault_id: z.string().guid().optional(),
});
const stageReply = z.object({ body: z.string().trim().min(1).max(4000) });
const resolve = z.object({}).passthrough();

// AI-facing: the ticket is in the URL for the HTTP routes, but a copilot call
// has no URL — it passes one flat object, so the id must be IN the schema.
const aiReply = reply.extend({ q_ticket_id: z.string().guid() });
const stage = z.object({ dossierId: z.string().guid(), milestoneId: z.string().guid() });
const aiStage = z.object({ dossier_id: z.string().guid(), milestone_instance_id: z.string().guid() });
const aiStageReply = aiStage.extend({ body: stageReply.shape.body });
const aiResolve = z.object({ q_ticket_id: z.string().guid() });

const schemas = { raise, reply, stageReply, resolve, aiReply, aiResolve, aiStage, aiStageReply };
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data; return next();
};
module.exports = { raise: mw("raise"), reply: mw("reply"), stageReply: mw("stageReply"), resolve: mw("resolve"), stage: params(stage), schemas };
