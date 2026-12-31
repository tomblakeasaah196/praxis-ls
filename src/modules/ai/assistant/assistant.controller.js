// ai:none — the assistant itself. Exposing the copilot's own endpoints as copilot tools lets a turn re-enter the orchestrator, and the transcript is already the caller's.
// search:none — the assistant's own conversations; a transcript is the caller's, read in Praxis AI, not a record others look up.
"use strict";
const service = require("./assistant.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { buildTablesWorkbook } = require("./assistant.export");
const { WORDS } = require("./answer-workbook.words");
const { inWords } = require("./answer-in-words");
const { resolveContext, exportFilename } = require("../../../services/spreadsheet");
const { readPermissions } = require("../../../middleware/rbac");
const { logger } = require("../../../config/logger");
const { capture } = require("../../../shared/observability/capture");
const { contentDisposition } = require("../../../shared/http/content-disposition");
const user = (req) => req.user || { user_id: null };

/**
 * May the assistant PREPARE changes for this person? Create or edit on MOD-78
 * (Praxis AI) says yes; view alone means answers, charts and tables only.
 * The confirm routes check the same pair, so a reader is never offered a card
 * they could not confirm. `readPermissions` never throws and answers false
 * when it cannot tell, which is the safe direction here.
 */
const allowWrites = async (req) =>
  (await readPermissions(req, [["MOD-78", "create"], ["MOD-78", "edit"]])).some(Boolean);

/**
 * Answer tables to one designed .xlsx: a sheet per table, typed cells, live
 * totals and an About This File sheet (assistant.export / answer-workbook).
 *
 * The ANSWER's rows arrive in the body because they were already rendered to
 * this caller, under their own permissions: the endpoint still runs no query
 * for them. The one read it makes is the tenant's branding/currency context,
 * so the workbook this returns is branded like every other export (tenant
 * colours, logo, Test stamp) rather than a neutral orphan: configuration
 * only, never user data, so the no-widening property is unchanged.
 */
const exportTables = asyncHandler(async (req, res) => {
  const lang = req.body.language || "en";
  const buf = await req.tenantDb(async (client) => {
    const context = await resolveContext(client, {
      title: req.body.title || WORDS[lang].answer,
      actor: user(req),
    });
    return buildTablesWorkbook(req.body.tables, context, {
      title: req.body.title,
      question: req.body.question,
      askedBy: req.user && (req.user.full_name || req.user.username),
      env: req.env,
      lang,
    });
  });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${exportFilename({ base: "praxis-ai", env: req.env, extension: "xlsx" })}"`);
  res.setHeader("Content-Length", buf.length);
  res.send(buf);
});

/**
 * A Canvas draft as a report, Word or PDF (AI-06). The service builds it from
 * the draft and the answer behind it; the name of the file is the report's
 * own title, accents and all (fault d8e69a56).
 */
const exportDocument = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) => service.exportReport(client, { user: user(req), body: req.body }));
  res.setHeader("Content-Type", out.format === "pdf"
    ? "application/pdf"
    : "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  res.setHeader("Content-Disposition", contentDisposition(exportFilename({ base: out.title || "praxis-ai-report", env: req.env, extension: out.format })));
  res.setHeader("Content-Length", out.buffer.length);
  res.send(out.buffer);
});

/**
 * One table of a stored answer → .xlsx, EVERY row (up to 25,000), read again
 * with the caller's current rights and masks (`service.answerTable`).
 *
 * The workbook is drawn by `buildAnswerWorkbook` when the designed builder is
 * present, and by the plain table builder otherwise, so the download works in
 * either order of deployment.
 *
 * The rows are read again here, but their WORDS are the screen's: in French the
 * page sends its own headings and the French of its statuses, so the file says
 * what the person was reading. A word it did not send stays as the list has it.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exportAnswerTable = asyncHandler(async (req, res) => {
  const n = Number(req.params.n);
  if (!UUID_RE.test(String(req.params.id || "")) || !Number.isInteger(n) || n < 1 || n > 10) {
    throw new AppError("VALIDATION_ERROR", "That is not an answer table.", 422);
  }
  const buf = await req.tenantDb(async (client) => {
    const table = inWords(await service.answerTable(client, { user: user(req), messageId: req.params.id, n }), req.body);
    const context = await resolveContext(client, {
      title: table.title || "Praxis AI",
      actor: user(req),
    });
    const exporter = require("./assistant.export");
    if (typeof exporter.buildAnswerWorkbook === "function") {
      return exporter.buildAnswerWorkbook({
        lang: req.body.language,
        title: table.title,
        question: table.question,
        askedBy: (req.user && (req.user.display_name || req.user.full_name)) || null,
        askedAt: table.answered_at,
        env: req.env,
        figures: (table.figures || []).map((f) => ({ label: f.label, value: f.value, unit: f.unit })),
        tables: [{
          title: table.title,
          columns: table.columns,
          rows: table.rows,
          total: table.total,
          complete: !table.truncated,
          source: table.source,
          masked: table.hidden,
        }],
      }, context);
    }
    return buildTablesWorkbook([{
      title: table.title,
      header: table.columns.map((c) => c.label),
      rows: table.rows.map((r) => table.columns.map((c) => (r[c.key] === null || r[c.key] === undefined ? "" : String(r[c.key])))),
    }], context);
  });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${exportFilename({ base: "praxis-ai", env: req.env, extension: "xlsx" })}"`);
  res.setHeader("Content-Length", buf.length);
  res.send(buf);
});

const ask = asyncHandler(async (req, res) => {
  const writes = await allowWrites(req);
  const out = await req.tenantDb((client) =>
    service.ask(client, {
      user: user(req),
      message: req.body.message,
      conversationId: req.body.conversation_id,
      allowed: req.aiAllowed || ["normal"],
      mode: req.body.mode,
      scope: req.body.scope,
      screen: req.body.screen,
      allowWrites: writes,
    }),
  );
  res.json({ data: out });
});

/**
 * SSE streaming ask — the answer renders word-by-word in the client instead of
 * waiting 5–15 seconds for the full completion. This is the single biggest UX
 * improvement: first-token latency drops from seconds to ~500ms.
 *
 * Protocol: `text/event-stream`, one `data: {json}\n\n` per event. Event types:
 *   delta, status, reset, answer, actions, sources, trace, done, error.
 * `status` and `reset` carry the assistant's working-out rather than its reply:
 * status is an ephemeral "what I am doing now" line, and reset tells the client
 * that what it has rendered so far was narration and should be taken back.
 * The client's `askPraxisStream` in `ai-api.ts` consumes this and updates the
 * thread incrementally.
 *
 * WHY SSE AND NOT WEBSOCKETS. The existing realtime layer uses Socket.IO for
 * push notifications, but streaming an answer is a request-response pattern —
 * the client asks, the server answers. SSE is simpler (no upgrade, no bidi),
 * works over HTTP/2, and auto-reconnects in browsers. Socket.IO would mean
 * multiplexing chat over the same socket as notifications, which is a coupling
 * the product does not need.
 *
 * WHY `req.tenantDb` WRAPS THE WHOLE GENERATOR. Each event needs the tenant
 * client for reads/writes during tool execution. Rather than acquiring/releasing
 * per event (which would drop the connection between events), we hold it for the
 * full stream and release when the generator completes or the client disconnects.
 */
const askStream = async (req, res) => {
  // SSE headers — must be set before any data is written.
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no"); // nginx: don't buffer SSE
  res.flushHeaders();

  // Heartbeat every 15s to prevent proxy/CDN idle timeouts.
  const heartbeat = setInterval(() => {
    try { res.write(": heartbeat\n\n"); } catch { /* @silent:teardown — client disconnected mid-stream; the heartbeat write is best-effort and the next `close` clears the interval. */ }
  }, 15000);

  // Detect client disconnect (browser tab closed, navigation).
  let aborted = false;
  req.on("close", () => { aborted = true; clearInterval(heartbeat); });

  const sendEvent = (event) => {
    if (aborted) return;
    try {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      aborted = true;
    }
  };

  try {
    const writes = await allowWrites(req);
    // `req.tenantDb` acquires the tenant connection for the generator's lifetime.
    // The generator itself is consumed inside the callback so the connection is
    // held until all events are emitted or the client disconnects.
    await req.tenantDb(async (client) => {
      const stream = service.askStream(client, {
        user: user(req),
        message: req.body.message,
        conversationId: req.body.conversation_id,
        allowed: req.aiAllowed || ["normal"],
        mode: req.body.mode,
        scope: req.body.scope,
        screen: req.body.screen,
        allowWrites: writes,
      });
      for await (const event of stream) {
        if (aborted) break;
        sendEvent(event);
      }
    });
  } catch (err) {
    // Audit 08/12: any exception here became an SSE error event carrying the
    // raw message, on an HTTP 200, with no log and no report, so a broken
    // assistant left no trace. A refusal (an AppError 4xx, a paused service)
    // keeps its own words; anything else is a fault, recorded, and the person
    // reads a plain sentence with a reference instead of an internal message.
    const refusal = err && err.name === "AppError" && ((err.status || 500) < 500 || err.code === "SERVICE_PAUSED");
    if (!refusal) {
      logger.error({ err, request_id: req.request_id }, "ai assistant stream failed");
      capture(err, { route: `${req.method} ${req.baseUrl}${req.route ? req.route.path : ""}`, request_id: req.request_id });
    }
    sendEvent({
      type: "error",
      code: (err && err.code) || "INTERNAL_ERROR",
      message: refusal ? err.message : "Something went wrong on our side. Please try again.",
      reference: req.request_id,
    });
  } finally {
    clearInterval(heartbeat);
    if (!aborted) {
      try { res.end(); } catch { /* @silent:teardown — the response was already closed by a client disconnect; ending it again is a no-op. */ }
    }
  }
};
const confirm = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) =>
    service.confirm(client, {
      user: user(req),
      actionRunId: req.params.id,
      payload: req.body && req.body.payload,
      // Carry the caller's confidentiality tags into the post-confirm
      // auto-continue (audit E2), same as ask()/askStream().
      allowed: req.aiAllowed || ["normal"],
    }),
  );
  res.json({ data: out });
});
const options = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) =>
    service.options(client, {
      user: user(req), ref: req.query.ref, q: req.query.q, limit: Number(req.query.limit) || 100, offset: Number(req.query.offset) || 0,
      // What the card says of the record its list is of; the service takes only what that list needs.
      of: req.query,
    }),
  );
  res.json({ data: out });
});
const confirmBatch = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) =>
    service.confirmBatch(client, {
      user: user(req),
      batchId: req.params.batchId,
      allowed: req.aiAllowed || ["normal"],
    }),
  );
  res.json({ data: out });
});
const history = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) =>
    service.history(client, {
      user: user(req),
      conversationId: req.query.conversation_id || null,
      limit: Math.min(Number(req.query.limit) || 200, 500),
    }),
  );
  res.json({ data: out });
});
const conversations = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) =>
    service.conversations(client, {
      user: user(req),
      limit: Math.min(Number(req.query.limit) || 50, 200),
      // Archived threads are a second, explicit read — the rail asks for them
      // when the user opens that section, not on every load (audit J1).
      includeArchived: req.query.include_archived === "true",
    }),
  );
  res.json({ data: out });
});

/** Pin / rename / archive one thread. Only the keys sent are touched. */
const updateConversation = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) =>
    service.updateConversation(client, {
      user: user(req),
      conversationId: req.params.id,
      patch: req.body,
    }),
  );
  res.json({ data: out });
});

/**
 * Remove one thread. `?purge=true` is the irreversible half.
 *
 * The flag is a QUERY parameter rather than a body because a DELETE body is the
 * one place in HTTP where intermediaries are entitled to drop what you sent,
 * and the field it would be dropping is the one that decides between "hidden"
 * and "erased". A lost `purge` must fail closed, and reading it from the URL is
 * how it cannot be lost at all.
 */
const removeConversation = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) =>
    service.removeConversation(client, {
      user: user(req),
      conversationId: req.params.id,
      purge: req.query.purge === "true",
    }),
  );
  res.json({ data: out });
});
const clearHistory = asyncHandler(async (req, res) => {
  const out = await req.tenantDb((client) => service.clearHistory(client, { user: user(req) }));
  res.json({ data: out });
});

/**
 * Record user feedback on an AI answer (thumbs up/down).
 *
 * This is the self-improvement loop: bad answers are stored with the question,
 * the answer, and any comment. Periodically reviewed to tune the system prompt.
 * Good answers are also stored — they reinforce what works and provide positive
 * examples for future prompt tuning.
 *
 * The feedback is also injected into the system prompt as "PATTERNS USERS
 * DISLIKED" when there are recent down-votes with comments — so the model
 * actively avoids repeating known mistakes.
 */
const feedback = asyncHandler(async (req, res) => {
  const { conversation_id, message_id, question, answer, vote, comment, action_keys } = req.body;
  const userId = (req.user && req.user.user_id) || null;
  await req.tenantDb(async (client) => {
    await client.query(
      `INSERT INTO ai_answer_feedback
         (conversation_id, message_id, user_id, question_text, answer_text, vote, comment, action_keys)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [conversation_id || null, message_id || null, userId, question || null, answer || null, vote, comment || null, action_keys || null],
    );
  });
  res.json({ data: { ok: true } });
});

module.exports = {
  ask,
  askStream,
  confirm,
  confirmBatch,
  history,
  conversations,
  updateConversation,
  removeConversation,
  clearHistory,
  options,
  exportTables,
  exportDocument,
  exportAnswerTable,
  feedback,
};
