/**
 * The auditor's conversation, over HTTP (SET-19). Two audiences:
 *
 *   - the AUDITOR, signed in to the portal (portalAuth("AUDITOR")): the people
 *     they may ask, their conversations, a page of one, a send, a read mark
 *     and a file. Every call is scoped to `req.portal.grant`.
 *   - the CEO and Portal Access managers (MOD-67 edit; the CEO passes every
 *     check): every conversation of one auditor grant, read only, from
 *     Control > Portal Access.
 *
 * See portal_auditor_chat.service.js for the rules.
 */
"use strict";

const { asyncHandler, AppError } = require("../../utils/errors");
const service = require("./portal_auditor_chat.service");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidOf(v, name) {
  if (UUID.test(String(v || ""))) return String(v);
  throw new AppError("VALIDATION_ERROR", `${name} must be an id`, 422);
}
function beforeOf(v) {
  if (!v) return null;
  const d = new Date(String(Array.isArray(v) ? v[0] : v));
  if (Number.isNaN(d.getTime())) throw new AppError("VALIDATION_ERROR", "before must be a date-time", 422);
  return d.toISOString();
}
const grantOf = (req) => req.portal.grant;
const auditorOf = (req) => req.portal.user;

/** A file to the browser: the stored type, never sniffed, shown inline in a sandbox. */
function sendBytes(res, { buffer, contentType, filename }) {
  const safe = String(filename || "file").replace(/[^\w.-]+/g, "_");
  res.setHeader("Content-Type", contentType || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename="${safe}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(buffer);
}

module.exports = {
  // ── the auditor ──
  people: asyncHandler(async (req, res) => {
    const q = String((Array.isArray(req.query.q) ? req.query.q[0] : req.query.q) || "");
    res.json({ data: await req.tenantDb((c) => service.people(c, { q })) });
  }),
  conversations: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.conversations(c, { grant: grantOf(req) })) });
  }),
  start: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) =>
      service.start(c, { grant: grantOf(req), auditor: auditorOf(req), userId: req.body.user_id }));
    res.status(201).json({ data: out });
  }),
  messages: asyncHandler(async (req, res) => {
    res.json({
      data: await req.tenantDb((c) => service.messages(c, {
        grant: grantOf(req), groupId: uuidOf(req.params.groupId, "groupId"), before: beforeOf(req.query.before),
      })),
    });
  }),
  send: asyncHandler(async (req, res) => {
    const b = req.body;
    const out = await req.tenantDb((c) => service.send(c, {
      grant: grantOf(req),
      auditor: auditorOf(req),
      groupId: uuidOf(req.params.groupId, "groupId"),
      body: b.body,
      file: req.file || null,
      isVoiceNote: b.voice === true,
      durationMs: b.duration_ms ?? null,
    }));
    res.status(201).json({ data: out });
  }),
  read: asyncHandler(async (req, res) => {
    res.json({
      data: await req.tenantDb((c) => service.markRead(c, { grant: grantOf(req), groupId: uuidOf(req.params.groupId, "groupId") })),
    });
  }),
  file: asyncHandler(async (req, res) => {
    sendBytes(res, await req.tenantDb((c) => service.file(c, {
      grant: grantOf(req),
      groupId: uuidOf(req.params.groupId, "groupId"),
      attachmentId: uuidOf(req.params.attachmentId, "attachmentId"),
    })));
  }),

  // ── the CEO and Portal Access managers ──
  oversight: asyncHandler(async (req, res) => {
    res.json({
      data: await req.tenantDb((c) => service.oversight(c, { portalAccessId: uuidOf(req.params.id, "id") })),
    });
  }),
  oversightMessages: asyncHandler(async (req, res) => {
    res.json({
      data: await req.tenantDb((c) => service.oversightMessages(c, {
        portalAccessId: uuidOf(req.params.id, "id"),
        groupId: uuidOf(req.params.groupId, "groupId"),
        before: beforeOf(req.query.before),
      })),
    });
  }),
  oversightFile: asyncHandler(async (req, res) => {
    sendBytes(res, await req.tenantDb((c) => service.oversightFile(c, {
      portalAccessId: uuidOf(req.params.id, "id"),
      groupId: uuidOf(req.params.groupId, "groupId"),
      attachmentId: uuidOf(req.params.attachmentId, "attachmentId"),
    })));
  }),
};
