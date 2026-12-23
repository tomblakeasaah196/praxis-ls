/**
 * An employee sending the papers HR asked for, from the link in their email
 * (15280). Mounted on the careers router, the tenant's one public surface,
 * exactly like a candidate's documents link (candidate.public.js, 14760), and
 * held to the same discipline:
 *
 *   * LOOKUP IS BY TOKEN HASH ONLY. 32 CSPRNG bytes, shown once; the table
 *     holds the SHA-256.
 *   * EVERY REFUSAL IS THE SAME 404. Expired, made up, a person who has left,
 *     or a request already closed: nothing can be enumerated.
 *   * THE RESPONSE IS AN ALLOW-LIST (employees.papers.service.publicView).
 *   * THE TOKEN CHOOSES THE ENVIRONMENT, never a header the visitor sends: a
 *     link minted in TEST is looked up in the sandbox schema after LIVE.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const service = require("./employees.papers.service");
const notifications = require("../../notification/notification.service");
const { logger } = require("../../../config/logger");
const { categoryFor } = require("../../../shared/notifications/categories");

const GONE = () => new AppError("NOT_FOUND", "This link is no longer active. Please ask HR for a new one.", 404);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function locate(req, token) {
  if (!token || String(token).length > 200) return null;
  const live = await req.tenantDbIn("live", (c) => service.publicView(c, token));
  if (live) return { env: "live", found: live };
  if (!req.tenant || !req.tenant.sandbox_schema) return null;
  const sandbox = await req.tenantDbIn("sandbox", (c) => service.publicView(c, token));
  return sandbox ? { env: "sandbox", found: sandbox } : null;
}

async function view(req, token) {
  const hit = await locate(req, token);
  if (!hit) throw GONE();
  return { ...hit.found.view, environment: hit.env };
}

async function upload(req, { token, requestId, dataUrl, filename, expiresOn, documentNumber }) {
  if (!UUID.test(String(requestId || ""))) throw GONE();
  const hit = await locate(req, token);
  if (!hit) throw GONE();
  const out = await req.tenantDbIn(hit.env, (c) => service.publicUpload(c, {
    token, requestId, dataUrl, filename, expiresOn, documentNumber, slug: req.tenant && req.tenant.slug,
    notify: async ({ userId, title, body, url, dedupeKey, about = null }) => {
      try {
        await notifications.notify(c, {
          userId, title, body, url, dedupeKey, about, entityRef: null,
          eventTypeKey: "employee.document_received", category: categoryFor("employee.document_received"),
        });
      } catch (err) {
        logger.warn({ err, userId }, "[employees] document received notice not delivered");
      }
    },
  }));
  if (!out) throw GONE();
  return out;
}

module.exports = { view, upload };
