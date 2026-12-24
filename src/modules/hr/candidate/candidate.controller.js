"use strict";
/**
 * The candidate page's handlers.
 *
 * Identity reads (who a colleague is, whether they hold the recruitment
 * grant) run on `req.identityDb`, and ALWAYS before `req.tenantDb` opens: the
 * two share one pinned connection, and resolving identity inside a tenant
 * callback leaves the connection pointed at LIVE for the rest of it, which
 * under TEST writes candidate rows into the wrong schema (see `withPinned` in
 * middleware/tenant-context and the note in vacancy.controller).
 */
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendListOrPage } = require("../../../shared/http/paged");
const service = require("./candidate.service");
const activity = require("./candidate.activity");
const vaultController = require("../../vault/document_vault/document_vault.controller");
const notifications = require("../../notification/notification.service");
const workspace = require("../../dashboard/workspace/tasks.service");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const ownTitles = require("../../dashboard/workspace/own-titles");
const { logger } = require("../../../config/logger");

const actor = (req) => req.user || { user_id: null };
const scope = (req) => ({ scopeIds: req.candidateViaGrant ? null : req.scope_ids || null, viaGrant: Boolean(req.candidateViaGrant) });
/** The workspace's own request context, so calendar and task writes follow
 *  the workspace's visibility rules rather than a copy of them. */
const ctxOf = (req) => ({
  user: req.user,
  permission_scope: req.permission_scope || "all",
  scope_ids: req.scope_ids || null,
  audience: "mine",
  requestId: req.request_id,
});

/**
 * Every active colleague, and whether they already hold the recruitment grant.
 * The @ picker offers everybody (the owner chose both "people with access" and
 * "anyone, with a view grant"); the flag decides which happens.
 */
const PEOPLE_SQL = `
  SELECT u.user_id, u.full_name, u.email,
         (COALESCE(bool_or(r.code = 'CEO'), false) OR COALESCE(bool_or(p.can_read), false)) AS has_access
    FROM app_user u
    LEFT JOIN user_role ur ON ur.user_id = u.user_id
    LEFT JOIN role r ON r.role_id = ur.role_id
    LEFT JOIN permission p ON p.role_id = ur.role_id AND p.module_key = 'MOD-11'
   WHERE u.status = 'ACTIVE' %WHERE%
   GROUP BY u.user_id, u.full_name, u.email
   ORDER BY u.full_name`;

async function people(req, ids = null) {
  return req.identityDb(async (c) => {
    const sql = PEOPLE_SQL.replace("%WHERE%", ids ? "AND u.user_id = ANY($1::uuid[])" : "");
    const { rows } = await c.query(sql, ids ? [ids] : []);
    return rows;
  });
}

/** Send one in-app notification (and push, and email where the person asked
 *  for it) on the request's tenant connection, which is where the bell reads. */
const notifierFor = (c) => async ({ userId, title, body, url, dedupeKey, about = null }) => {
  try {
    await notifications.notify(c, {
      userId, title, body, url, dedupeKey, about,
      entityRef: url && url.startsWith("/hr/candidates/") ? `applicant:${url.split("/")[3].split("?")[0]}` : null,
      eventTypeKey: "candidate.mentioned",
      category: "comms",
      urgency: "high",
      // A colleague typed this person's name on purpose; the owner asked for
      // an email as well as the bell.
      forceEmail: true,
    });
  } catch (err) {
    logger.warn({ err, userId }, "[candidate] notification not delivered");
  }
};

/** Stream stored bytes back with the vault's own type and filename. */
function sendBytes(res, found, { inline = true } = {}) {
  const meta = vaultController.fileMeta(found.doc);
  res.setHeader("Content-Type", meta.contentType);
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${meta.filename}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(found.buffer);
}

module.exports = {
  // `limit` asks for a page and its true count (X-Total-Count); without it the
  // answer is the list as it always was (up to 500, newest first).
  list: asyncHandler((req, res) => {
    const args = { query: req.validatedQuery || {}, scopeIds: req.scope_ids || null };
    return sendListOrPage(req, res, {
      whole: () => req.tenantDb((c) => service.list(c, args)),
      page: () => req.tenantDb((c) => service.listPage(c, args)),
    });
  }),
  stageCounts: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.stageCounts(c, { query: req.validatedQuery || {}, scopeIds: req.scope_ids || null })) });
  }),
  people: asyncHandler(async (req, res) => {
    res.json({ data: await people(req) });
  }),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, { id: req.params.id, ...scope(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Candidate not found", 404);
    res.json({ data: { ...row, granted_until: req.candidateGrant ? req.candidateGrant.expires_at : null } });
  }),
  cv: asyncHandler(async (req, res) => {
    const found = await req.tenantDb((c) => service.cvBytes(c, { id: req.params.id, ...scope(req) }));
    if (!found) throw new AppError("NOT_FOUND", "No CV on this application", 404);
    sendBytes(res, found);
  }),
  cvPreview: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.cvPreview(c, { id: req.params.id, ...scope(req) }));
    if (!out) throw new AppError("NOT_FOUND", "No CV on this application", 404);
    res.json({ data: out });
  }),
  setStatus: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.setStatus(c, {
      id: req.params.id, status: req.body.status, startsOn: req.body.starts_on || null, entityId: req.body.entity_id || null,
      jobTitle: req.body.job_title || null, employmentType: req.body.employment_type || null,
      actor: actor(req), scopeIds: req.scope_ids || null,
    }));
    if (!row) throw new AppError("NOT_FOUND", "Candidate not found", 404);
    res.json({ data: row });
  }),
  bulkStatus: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.bulkStatus(c, {
      ids: req.body.applicant_ids, status: req.body.status, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),

  /* ── notes ── */
  listNotes: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.listNotes(c, { id: req.params.id })) });
  }),
  addNote: asyncHandler(async (req, res) => {
    const ids = [...new Set(req.body.mention_user_ids || [])];
    const mentions = ids.length ? await people(req, ids) : [];
    if (mentions.length !== ids.length) {
      throw new AppError("NO_USER_ACCOUNT", "One of the people mentioned has no active account, so they cannot be reached.", 422);
    }
    const row = await req.tenantDb((c) => service.addNote(c, {
      id: req.params.id, bodyHtml: req.body.body_html, pinned: req.body.pinned, mentions,
      actor: actor(req), scopeIds: req.scope_ids || null, notify: notifierFor(c),
    }));
    res.status(201).json({ data: row });
  }),
  updateNote: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.updateNote(c, {
      id: req.params.id, noteId: req.params.noteId, patch: req.body, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),
  deleteNote: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.deleteNote(c, {
      id: req.params.id, noteId: req.params.noteId, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),
  listGrants: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.listGrants(c, { id: req.params.id })) });
  }),
  revokeGrant: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.revokeGrant(c, {
      id: req.params.id, grantId: req.params.grantId, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),

  updateDetails: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.updateDetails(c, {
      id: req.params.id, patch: req.body, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),

  /* ── interviews ── */
  listInterviews: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.listInterviews(c, { id: req.params.id })) });
  }),
  scheduleInterview: asyncHandler(async (req, res) => {
    const ids = [...new Set(req.body.panel_user_ids || [])];
    const panel = ids.length ? await people(req, ids) : [];
    const ctx = ctxOf(req);
    const row = await req.tenantDb((c) => service.scheduleInterview(c, {
      id: req.params.id, input: req.body, panel, actor: actor(req), scopeIds: req.scope_ids || null,
      createEvent: (input) => workspace.createEvent(c, ctx, input),
    }));
    res.status(201).json({ data: row });
  }),
  updateInterview: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.updateInterview(c, {
      id: req.params.id, interviewId: req.params.interviewId, patch: req.body, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),
  saveFeedback: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.saveFeedback(c, {
      id: req.params.id, interviewId: req.params.interviewId, input: req.body, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),

  /* ── documents ── */
  listDocuments: asyncHandler(async (req, res) => {
    const [documents, requests] = await req.tenantDb((c) => Promise.all([
      service.listDocuments(c, { id: req.params.id }),
      service.listRequests(c, { id: req.params.id }),
    ]));
    res.json({ data: { documents, requests } });
  }),
  addDocument: asyncHandler(async (req, res) => {
    res.status(201).json({ data: await req.tenantDb((c) => service.addDocument(c, {
      id: req.params.id, input: req.body, actor: actor(req), scopeIds: req.scope_ids || null, slug: req.tenant && req.tenant.slug,
    })) });
  }),
  removeDocument: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.removeDocument(c, {
      id: req.params.id, documentId: req.params.documentId, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),
  documentFile: asyncHandler(async (req, res) => {
    const found = await req.tenantDb((c) => service.documentBytes(c, { id: req.params.id, documentId: req.params.documentId, ...scope(req) }));
    if (!found) throw new AppError("NOT_FOUND", "Document not found", 404);
    sendBytes(res, found, { inline: req.query.download !== "1" });
  }),
  documentPreview: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.documentPreview(c, { id: req.params.id, documentId: req.params.documentId, ...scope(req) }));
    if (!out) throw new AppError("NOT_FOUND", "Document not found", 404);
    res.json({ data: out });
  }),
  createRequest: asyncHandler(async (req, res) => {
    res.status(201).json({ data: await req.tenantDb((c) => service.createRequest(c, {
      id: req.params.id, input: req.body, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),
  cancelRequest: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.cancelRequest(c, {
      id: req.params.id, requestId: req.params.requestId, actor: actor(req), scopeIds: req.scope_ids || null,
    })) });
  }),

  /* ── timeline and follow-ups ── */
  timeline: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.timeline(c, { id: req.params.id, ...scope(req) })) });
  }),
  /**
   * A follow-up is a personal task on My Workspace, linked to the candidate,
   * with a reminder at 09:00 on the day. It is the caller's own, so the list
   * reads the caller's tasks only.
   */
  listFollowups: asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const out = await req.tenantDb((c) => workspace.listTasks(c, ctx, {
      audience: "mine", entity_type: "applicant", entity_id: req.params.id, limit: 50,
    }));
    res.json({ data: out.rows || [] });
  }),
  addFollowup: asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const row = await req.tenantDb(async (c) => {
      const applicant = await service.must(c, req.params.id, { scopeIds: req.scope_ids || null });
      const task = await workspace.createTask(c, ctx, {
        title: ownTitles.write("FOLLOW_UP", { person: applicant.full_name }),
        description: req.body.note,
        due_at: req.body.due_on,
        entity_type: "applicant",
        entity_id: req.params.id,
        is_personal: true,
        assigned_to: req.user.user_id,
        reminders: [{ remind_at: req.body.due_on, email: true }],
      });
      await activity.log(c, req.params.id, {
        kind: "followup", summary: `Follow-up set: ${req.body.note}`, detail: { task_id: task && task.task_id }, actor: actor(req),
      });
      return task;
    });
    res.status(201).json({ data: row });
  }),
  completeFollowup: asyncHandler(async (req, res) => {
    const ctx = ctxOf(req);
    const row = await req.tenantDb((c) => workspace.changeStatus(c, ctx, req.params.taskId, "DONE", "mine"));
    res.json({ data: row });
  }),

  /* ── email templates ── */
  listTemplates: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.listTemplates(c)) });
  }),
  saveTemplate: asyncHandler(async (req, res) => {
    const lang = req.params.language;
    if (lang !== "en" && lang !== "fr") throw new AppError("NOT_FOUND", "No such language", 404);
    res.json({ data: await req.tenantDb((c) => service.saveTemplate(c, {
      key: req.params.key, language: lang, subject: req.body.subject, bodyHtml: req.body.body_html, actor: actor(req),
    })) });
  }),
  resetTemplate: asyncHandler(async (req, res) => {
    const lang = req.params.language;
    if (lang !== "en" && lang !== "fr") throw new AppError("NOT_FOUND", "No such language", 404);
    res.json({ data: await req.tenantDb((c) => service.resetTemplate(c, { key: req.params.key, language: lang, actor: actor(req) })) });
  }),
  /**
   * Fill a template for this candidate. A document request is minted in the
   * SAME call when the template is `document_request` and the body carries a
   * checklist, because the upload link exists only in the response that
   * creates it and must go straight into the email.
   */
  renderTemplate: asyncHandler(async (req, res) => {
    const out = await req.tenantDb(async (c) => {
      const timeZone = await timezoneOf(c);
      return service.renderTemplate(c, {
        id: req.params.id, key: req.body.key, language: req.body.language || "en",
        interviewId: req.body.interview_id || null, actor: actor(req), scopeIds: req.scope_ids || null, timeZone,
      });
    });
    res.json({ data: out });
  }),
  requestAndRender: asyncHandler(async (req, res) => {
    const out = await req.tenantDb(async (c) => {
      const request = await service.createRequest(c, { id: req.params.id, input: req.body, actor: actor(req), scopeIds: req.scope_ids || null });
      const timeZone = await timezoneOf(c);
      const email = await service.renderTemplate(c, {
        id: req.params.id, key: "document_request", language: req.body.language || "en",
        request, actor: actor(req), scopeIds: req.scope_ids || null, timeZone,
      });
      return { request, email };
    });
    res.status(201).json({ data: out });
  }),
};
