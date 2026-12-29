// ai:none: Praxis AI learns these texts in its own update (it finds the page and shows the sentence, never explains the law); until then it is given no way to list or read them.
"use strict";
/**
 * The Learning library over HTTP: a company's readers and those who may add
 * documents (/api/tenant/reference), and our own staff
 * (/api/platform/reference-library). See reference.routes.js for who may call
 * what; every decision about a document is the engine's.
 */
const { asyncHandler } = require("../../../utils/errors");
const { sendPart } = require("../../../shared/http/send-range");
const { contentDisposition } = require("../../../shared/http/content-disposition");
const identityCache = require("../../../shared/cache/identity-cache");
const library = require("../document_vault/document_vault.library");
const vault = require("../document_vault/document_vault.service");
const service = require("./reference.service");
const platform = require("./reference.platform");
const places = require("./reference.reading");

/** "Customs Code, 2019 (FR).pdf": what the file is saved as, in its own language. */
function downloadName({ language, title_en: en, title_fr: fr, label }) {
  const title = (language === "en" ? en || fr : fr || en) || "Document";
  return `${[title, label].filter(Boolean).join(", ")}${language && language !== "both" ? ` (${language.toUpperCase()})` : ""}.pdf`;
}

async function sendFile(req, res, part) {
  res.setHeader("Content-Disposition", contentDisposition(downloadName(part.file), { inline: req.query.as !== "download" }));
  await sendPart(req, res, part);
}

/* ── a company ── */

const ctxOf = (req) => ({ tenant: req.tenant, env: req.env || "live", actor: req.user || {} });

/** May this person add documents (the Library's upload right)? Asked to decide what they are shown, never to refuse a read. */
async function mayAdd(req) {
  if (req.user.is_ceo === true) return true;
  const grants = await req.identityDb((c) => identityCache.getGrants(c, { role_ids: req.user.role_ids || [], module: service.MODULE }));
  return grants.some((g) => g.can_create === true);
}

const list = asyncHandler(async (req, res) => {
  const editor = await mayAdd(req);
  res.json({ data: await req.tenantDb((c) => service.list(c, { editor })) });
});
const get = asyncHandler(async (req, res) => {
  const editor = await mayAdd(req);
  res.json({ data: await req.tenantDb((c) => service.get(c, req.params.scope, req.params.documentId, { editor })) });
});
const file = asyncHandler(async (req, res) => {
  const editor = await mayAdd(req);
  await sendFile(req, res, await req.tenantDb((c) => service.fileOf(c, req.params.scope, req.params.fileId, { editor })));
});

/** What the reader needs before the first page: the table of contents, the page this person stopped at, and what they highlighted. */
const reading = asyncHandler(async (req, res) => {
  const { shelf, itemId } = req.params;
  const editor = shelf === "own" && (await mayAdd(req));
  res.json({ data: await req.tenantDb((c) => places.open(c, { userId: req.user.user_id, shelf, itemId, editor })) });
});
const stoppedAt = asyncHandler(async (req, res) => {
  const { shelf, itemId } = req.params;
  await req.tenantDb((c) => places.stop(c, { userId: req.user.user_id, shelf, itemId, page: req.body.page }));
  res.json({ data: { page: req.body.page } });
});
const addHighlight = asyncHandler(async (req, res) => {
  const { shelf, itemId } = req.params;
  const editor = shelf === "own" && (await mayAdd(req));
  res.status(201).json({ data: await req.tenantDb((c) => places.highlight(c, { userId: req.user.user_id, shelf, itemId, editor, ...req.body })) });
});
const recolour = asyncHandler(async (req, res) => {
  res.json({ data: await req.tenantDb((c) => places.recolour(c, { userId: req.user.user_id, id: req.params.highlightId, colour: req.body.colour })) });
});
const removeHighlight = asyncHandler(async (req, res) => {
  await req.tenantDb((c) => places.unhighlight(c, { userId: req.user.user_id, id: req.params.highlightId }));
  res.json({ data: { removed: true } });
});
const find = asyncHandler(async (req, res) => {
  const { scope, fileId } = req.params;
  const editor = scope === "own" && (await mayAdd(req));
  res.json({ data: { pages: await req.tenantDb((c) => places.find(c, { scope, fileId, q: req.query.q, editor })) } });
});

/** What the reader puts after the file it reads in pieces, to find any page of it at once. 204: it has none. */
const pageMap = asyncHandler(async (req, res) => {
  const { scope, fileId } = req.params;
  const editor = scope === "own" && (await mayAdd(req));
  const map = await req.tenantDb((c) => places.pageMap(c, { scope, fileId, editor }));
  if (!map) return void res.status(204).end();
  // Kept zipped, and sent as it is kept.
  res.set({ "Content-Type": "application/octet-stream", "Content-Encoding": "gzip", "Cache-Control": "private, max-age=3600" }).send(map);
});

const wordsOn = asyncHandler(async (req, res) => {
  const { scope, fileId, page } = req.params;
  const editor = scope === "own" && (await mayAdd(req));
  res.set("Cache-Control", "private, max-age=300").json({ data: { words: await req.tenantDb((c) => places.wordsOn(c, { scope, fileId, page: Number(page), editor })) } });
});

/** One of the company's own documents, changed: `args` picks what the write needs from the request. */
const write = (name, args, status = 200) =>
  asyncHandler(async (req, res) => {
    res.status(status).json({ data: await req.tenantDb((c) => service.writes[name](c, ctxOf(req), ...args(req))) });
  });

const removed = asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.removed(c)) }));
const onTrash = (fn) => asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => fn(c, ctxOf(req), req.params.documentId)) }));

const fromDocument = asyncHandler(async (req, res) => {
  // The grants first, on the identity schema; then the document, on its own (the
  // two share one connection, so never one inside the other).
  const { reach, all } = await req.identityDb(async (c) => ({
    reach: await library.reachFor(c, req.user),
    all: (await library.removableFor(c, req.user, {})).all,
  }));
  const data = await req.tenantDb((c) =>
    service.fromDocument(c, ctxOf(req), req.body.doc_id, { reach, mayRemove: async (id) => all && vault.mayRead(c, reach, id, req.user) }));
  res.status(201).json({ data });
});

/* ── our own staff ── */

const staff = (name, args = () => [], status = 200) =>
  asyncHandler(async (req, res) => {
    res.status(status).json({ data: await platform[name](req.platformUser, ...args(req)) });
  });
const staffList = asyncHandler(async (_req, res) => res.json({ data: await platform.list() }));
const staffGet = asyncHandler(async (req, res) => res.json({ data: await platform.get(req.params.documentId) }));
const staffFile = asyncHandler(async (req, res) => sendFile(req, res, await platform.fileOf(req.params.fileId)));

module.exports = {
  downloadName, list, get, file, reading, stoppedAt, addHighlight, recolour, removeHighlight, find, pageMap, wordsOn, write, removed, fromDocument, staff, staffList, staffGet, staffFile,
  remove: onTrash(service.remove), restore: onTrash(service.restore), destroy: onTrash(service.destroy),
};
