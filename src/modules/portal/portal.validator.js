"use strict";
const { z } = require("zod");
const { AppError } = require("../../utils/errors");
const schemas = {
  grant: z.object({
    portal: z.enum(["CLIENT", "AUDITOR"]),
    subject_email: z.string().email(),
    client_id: z.string().guid().optional().nullable(),
    expires_at: z.string().optional().nullable(),
    // Client team (14150): what this person may see, and whether they may
    // invite colleagues. Omitted = everything, and admin only if they are the
    // client's first portal user.
    access_scope: z.enum(["ALL", "OPERATIONS", "BILLING"]).optional(),
    is_client_admin: z.boolean().optional().nullable(),
  }),
  // An auditor's own row on Portal Access: their name, address and last day.
  auditor: z.object({
    subject_email: z.string().trim().email().max(254).optional(),
    full_name: z.string().trim().min(1).max(120).optional(),
    expires_at: z.string().optional(),
  }).strict(),
  team: z.object({
    access_scope: z.enum(["ALL", "OPERATIONS", "BILLING"]).optional(),
    is_client_admin: z.boolean().optional(),
  }),
  // Praxis AI's shapes for the client-portal staff actions (portal.ai.js). The
  // HTTP routes validate the same fields in portal_auth.validator.js; these add
  // the id the route takes from its path.
  // aiReviewRequest is clientPortal.reviewRequest (packages/shared) + the id
  // (portal.ai.js, 14260), so the Accept fields cannot drift from the route's.
  aiConfirmProof: z.object({
    payment_proof_id: z.string().guid(),
    treasury_account_id: z.string().guid().optional().nullable(),
  }),
  aiPublishBundle: z.object({
    invoice_id: z.string().guid(),
    doc_ids: z.array(z.string().guid()).max(200),
  }),
  aiWithdrawBundle: z.object({ invoice_id: z.string().guid() }),
  // A reply to a client in their portal chat (14170): General, or one shipment's thread.
  aiChatReply: z.object({
    client_id: z.string().guid(),
    thread: z.union([z.literal("general"), z.string().guid()]).optional(),
    body: z.string().trim().min(1).max(4000),
  }),
  // A client's portal, managed from the Client 360 (MOD-29).
  aiClientPersonUpdate: z.object({
    client_id: z.string().guid(),
    portal_access_id: z.string().guid(),
    access_scope: z.enum(["ALL", "OPERATIONS", "BILLING"]).optional(),
    is_client_admin: z.boolean().optional(),
    // The last day they may sign in (YYYY-MM-DD); null removes the end date.
    expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).transform((d) => `${d}T23:59:59.999Z`).nullable().optional(),
  }),
  aiClientPersonRevoke: z.object({ client_id: z.string().guid(), portal_access_id: z.string().guid() }),
  aiOnboardingToggle: z.object({ client_id: z.string().guid(), step_key: z.string().trim().min(1).max(60) }),
  aiInviteDefaults: z.object({ access_scope: z.enum(["ALL", "OPERATIONS", "BILLING"]), first_is_admin: z.boolean() }),
  aiRejectProof: z.object({
    payment_proof_id: z.string().guid(),
    note: z.string().trim().min(1).max(1000),
  }),
};
const mw = (k) => (req, _res, next) => { const p = schemas[k].safeParse(req.body); if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors)); req.body = p.data; return next(); };
module.exports = { grant: mw("grant"), team: mw("team"), auditor: mw("auditor"), schemas };
