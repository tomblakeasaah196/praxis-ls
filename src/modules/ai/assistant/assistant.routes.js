/** AI assistant surface (/api/tenant/ai). Auth + ai.assistant.backend feature;
 *  governance.canUseFeature is re-checked inside the orchestrator.
 *
 *  WHO MAY USE IT is the Praxis AI line in role permissions, MOD-78 (owner
 *  decision, 3 Dec 2026; there is no per-person AI grant any more):
 *    view            every route here: ask, read your own threads, export a table
 *    create or edit  also CONFIRM a change the assistant prepared; the
 *                    controller tells the orchestrator the same thing up front
 *                    (`allowWrites`) so it does not prepare one for a reader
 *  The target module's own grant is still checked on every confirm by
 *  `actionAuthz`: MOD-78 decides whether a person may talk to the assistant,
 *  never what it may see or change on their behalf. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const { makeLimiter } = require("../../../shared/http/rate-limit");
const c = require("./assistant.controller");
const { validate } = require("./assistant.validator");

/**
 * Rate limiter for AI ask endpoints (audit 3.2).
 *
 * 20 requests per minute per user. Each ask can trigger 2–4 LLM API calls
 * (embedding + chat + read narration + anti-stall nudge), so this is the
 * cost-control layer below the governance budget cap. A user who hits this
 * limit is either scripting against the endpoint or stuck in a retry loop —
 * neither should burn the tenant's budget.
 *
 * Keyed by user_id rather than IP: the same office behind NAT is many users,
 * and the same user on mobile + desktop is one budget. The budget period's
 * hard cap is the last line of defense; this is the first.
 */
const aiAskLimiter = makeLimiter({
  name: "ai-ask",
  max: 20,
  windowMs: 60 * 1000,
  keyGenerator: (req) => `ai:${req.user && req.user.user_id ? req.user.user_id : req.ip}`,
});

/** Praxis AI (platform 0134). Exported for the controller and the tests. */
const MODULE = "MOD-78";
/** Confirming a prepared change: create or edit on MOD-78, either will do. */
const WRITE_GRANTS = [[MODULE, "create"], [MODULE, "edit"]];

const router = express.Router();
router.use(authMiddleware);
// Every route below is part of using the assistant, so one gate covers them;
// mounted before the routes so none can be added without it.
router.use(requirePermission(MODULE, "view"));
router.post("/ask", aiAskLimiter, validate("ask"), c.ask);
// Streaming variant — SSE (text/event-stream). Same body schema as /ask.
// Mounted BEFORE the catch-all because express matches in order; /ask/stream
// must not be consumed by a wildcard /ask/:id route.
router.post("/ask/stream", aiAskLimiter, validate("ask"), c.askStream);
// Conversation history — always the CALLER's own thread (scoped to req.user in
// the service), so no RBAC beyond auth: there is no path to read anyone else's.
router.get("/conversations", c.conversations);
// Pin / rename / archive (audit J2, J3, J1). PATCH because these are partial
// updates to one row the caller already owns; `:id` is scoped to req.user in
// the SQL, so a thread that is not theirs matches nothing and answers 404.
router.patch("/conversations/:id", validate("conversationPatch"), c.updateConversation);
// Delete. Soft by default; `?purge=true` is the irreversible half and is what
// the confirm dialog's second checkbox sends.
router.delete("/conversations/:id", c.removeConversation);
router.get("/options", c.options);
router.get("/history", c.history);
router.post("/history/clear", c.clearHistory);
router.post("/actions/:id/confirm", requireAnyPermission(WRITE_GRANTS), validate("confirm"), c.confirm);
router.post("/batches/:batchId/confirm", requireAnyPermission(WRITE_GRANTS), c.confirmBatch);
// User feedback on AI answers (thumbs up/down). Drives the self-improvement
// loop — bad answers with comments are injected into the system prompt as
// "PATTERNS USERS DISLIKED" so the model avoids repeating known mistakes.
router.post("/feedback", validate("feedback"), c.feedback);
// Excel export of an answer's tables. POST because the tables ARE the payload —
// they were never persisted, so there is no id to GET them by. Reads nothing,
// so auth + the feature gate on this router are the whole access story.
router.post("/export/tables", validate("exportTables"), c.exportTables);
// Excel download of ONE table of a stored answer, every row (up to 25,000),
// read again with the caller's rights and masks as they stand now
// (answer-replay.js). POST because it builds a file; the answer must be in one
// of the caller's own conversations.
router.post("/answers/:id/tables/:n/export", validate("exportAnswerTable"), c.exportAnswerTable);
// Word or PDF download of a Canvas draft, as a report in the company's
// document look (AI-06). POST because the draft IS the payload. When it names
// the answer it came from (message_id), that answer must be one of the
// caller's own, and its tables are read again with the caller's rights, like
// the Excel download above; otherwise it reads only the company's branding.
router.post("/export/document", validate("exportDocument"), c.exportDocument);

module.exports = { basePath: "/ai", feature: "ai.assistant.backend", router, MODULE, WRITE_GRANTS };
