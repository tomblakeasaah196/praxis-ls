/**
 * Auto-generate a document PDF on a lifecycle event (doc/DOCUMENT_TEMPLATES_PLAN.md
 * §6). Fire-and-forget: enqueues a `pdf`/`document` job (built + rendered + vaulted
 * in the worker via templates/registry) and never throws, so a rendering hiccup or
 * an absent queue can't break the issuing action.
 *
 * `enqueueDocument` is called from a controller (which has `req.tenant` =
 * tenantMeta and `req.env`) right after the doc is issued. A document that can be
 * issued by more than one door (a button, its last approval, the assistant) asks
 * in its service instead, with `documentSoon`: no route runs for the other doors.
 */
"use strict";
const { enqueue } = require("../../jobs/queue-producer");
const { logger } = require("../../config/logger");
const { afterCommit } = require("../../shared/db/tx");

function enqueueDocument({ tenantMeta, env = "live", docType, recordId, entityId = null }) {
  if (!tenantMeta || !docType || !recordId) return;
  Promise.resolve()
    .then(() => enqueue("pdf", "document", { tenantMeta, env, docType, recordId, entityId }))
    .catch((err) => logger.warn({ err: err && err.message, docType, recordId }, "document render enqueue failed"));
}

/** The same, from the connection that issues it, once what it is writing is saved. */
function documentSoon(client, { docType, recordId }) {
  const registry = require("../tenant/registry.service");
  const tenantId = registry.tenantIdOf(client);
  // A connection that names no company has nobody's paper to print on.
  if (!tenantId) return Promise.resolve();
  // Read off the connection NOW: it may serve another company by the time this runs.
  const env = client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live";
  return afterCommit(client, async () => enqueueDocument({ tenantMeta: await registry.resolveById(tenantId), env, docType, recordId }));
}

module.exports = { enqueueDocument, documentSoon };
