/**
 * The candidate's own upload page, as the API sees it.
 *
 * Mounted on the careers router (careers.routes), the tenant's one public,
 * unauthenticated surface, because a candidate has no account and the link in
 * their email is the whole credential. The same discipline as the careers
 * page applies:
 *
 *   * LOOKUP IS BY TOKEN HASH ONLY. The token is 32 CSPRNG bytes, shown once
 *     in the email the recruiter sent; the table holds its SHA-256.
 *   * EVERY REFUSAL IS THE SAME 404. An expired link, a cancelled request and a
 *     made-up token are indistinguishable, so nothing can be enumerated.
 *   * THE RESPONSE IS AN ALLOW-LIST. The candidate's own name and the role
 *     they applied for, the checklist, the due date. Never an id, a score or
 *     anything a recruiter wrote about them.
 *   * THE TOKEN CHOOSES THE ENVIRONMENT, never a header the visitor sends: a
 *     request minted in TEST lives in the sandbox schema, so its link is
 *     looked up there after LIVE, exactly as careers.findByToken does.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const service = require("./candidate.service");
const notifications = require("../../notification/notification.service");
const { logger } = require("../../../config/logger");

const GONE = () => new AppError("NOT_FOUND", "This link is no longer active. Please contact the recruiter who sent it.", 404);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function locate(req, token) {
  if (!token || String(token).length > 200) return null;
  const live = await req.tenantDbIn("live", (c) => service.publicRequest(c, token));
  if (live) return { env: "live", found: live };
  if (!req.tenant || !req.tenant.sandbox_schema) return null;
  const sandbox = await req.tenantDbIn("sandbox", (c) => service.publicRequest(c, token));
  return sandbox ? { env: "sandbox", found: sandbox } : null;
}

async function view(req, token) {
  const hit = await locate(req, token);
  if (!hit) throw GONE();
  return { ...hit.found.view, environment: hit.env };
}

async function upload(req, { token, itemId, dataUrl, filename }) {
  if (!UUID.test(String(itemId || ""))) throw GONE();
  const hit = await locate(req, token);
  if (!hit) throw GONE();
  const out = await req.tenantDbIn(hit.env, (c) => service.receiveUpload(c, {
    token, itemId, dataUrl, filename, slug: req.tenant && req.tenant.slug,
    notify: async ({ userId, title, body, url, dedupeKey, about = null }) => {
      try {
        await notifications.notify(c, {
          userId, title, body, url, dedupeKey, about,
          entityRef: null, eventTypeKey: "candidate.documents_received", category: "comms",
        });
      } catch (err) {
        logger.warn({ err, userId }, "[candidate] completion notice not delivered");
      }
    },
  }));
  if (!out) throw GONE();
  return out;
}

module.exports = { view, upload };
