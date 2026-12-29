"use strict";
/**
 * The Learning library over HTTP: a company's readers and those who may add
 * documents (/api/tenant/reference), and our own staff
 * (/api/platform/reference-library). See reference.routes.js for who may call
 * what; every decision about a document is the engine's.
 */
const { AppError, asyncHandler } = require("../../../utils/errors");
const { sendPart } = require("../../../shared/http/send-range");
const { contentDisposition } = require("../../../shared/http/content-disposition");
const identityCache = require("../../../shared/cache/identity-cache");
const library = require("../document_vault/document_vault.library");
const vault = require("../document_vault/document_vault.service");
const service = require("./reference.service");
const platform = require("./reference.platform");
const places = require("./reference.reading");
const { findPages } = require("./reference.find");
const toAsk = require("./reference.asks");
const governance = require("../../ai/governance/governance.service");
const { appLanguage } = require("../../../shared/notifications/mail/language");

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

/** Whether one of their roles gives `right` on a module. */
async function holds(req, module, right) {
  if (req.user.is_ceo === true) return true;
  const grants = await req.identityDb((c) => identityCache.getGrants(c, { role_ids: req.user.role_ids || [], module }));
  return grants.some((g) => g[right] === true);
}
/** May this person add documents (the Library's upload right)? Asked to decide what they are shown, never to refuse a read. */
const mayAdd = (req) => holds(req, service.MODULE, "can_create");
/**
 * What they may change: a document they added themselves, and anybody's for whoever
 * approves in the Library. Every role may add (DOC-06), and one person's text is
 * read by the whole company: a colleague does not take it away.
 */
async function changer(req) {
  const anybodys = await holds(req, service.MODULE, "can_approve");
  return (addedBy) => anybodys || (Boolean(addedBy) && addedBy === req.user.user_id);
}
const editing = async (req) => ({ editor: await mayAdd(req), mayChange: await changer(req) });
/** On every write to a document that is there: refused for somebody else's. One that is not there is the engine's to say. */
const onlyTheirs = asyncHandler(async (req, _res, next) => {
  const mayChange = await changer(req);
  const addedBy = await req.tenantDb((c) => service.own.repo.addedBy(c, req.params));
  if (addedBy !== undefined && !mayChange(addedBy)) {
    throw new AppError("FORBIDDEN", "Only the person who added this document, or someone who approves in the Library, can change or remove it.", 403);
  }
  next();
});

const list = asyncHandler(async (req, res) => {
  const rights = await editing(req);
  const who = await asker(req);
  res.json({ data: await req.tenantDb(async (c) => ({ ...(await service.list(c, rights)), may_ask: await toAsk.mayAsk(c, who) })) });
});
const get = asyncHandler(async (req, res) => {
  const rights = await editing(req);
  res.json({ data: await req.tenantDb((c) => service.get(c, req.params.scope, req.params.documentId, rights)) });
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

/** Praxis AI finds the page, for somebody who asked in a note. In the assistant it is `find_in_learning` (reference.ai.js). */
const ask = asyncHandler(async (req, res) => {
  const lang = await req.tenantDb(async (c) => {
    const gate = await governance.canUseFeature(c, { featureKey: "learning.ask" });
    if (gate.budget_used_up) throw new AppError("AI_BUDGET_USED_UP", "This month's AI budget is used up. You can still search the text yourself.", 403);
    if (!gate.allowed) throw new AppError("AI_UNAVAILABLE", "Praxis AI is not switched on for your company. You can still search the text yourself.", 403);
    return appLanguage(c, req.user.user_id);
  });
  res.json({ data: { pages: await findPages((fn) => req.tenantDb(fn), { ...req.body, lang }) } });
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

/* ── Ask to Read ── */

/** Who is asking: `all` for whoever runs Training (MOD-18), who may ask anybody. */
const asker = async (req) => ({ ...req.user, all: await holds(req, "MOD-18", "can_create") });
/** One of reference.asks.js's answers to this person. */
const asking = (fn, status = 200) =>
  asyncHandler(async (req, res) => {
    const who = await asker(req);
    res.status(status).json({ data: await req.tenantDb((c) => fn(c, who, req)) });
  });
const asks = {
  people: asking((c, who) => toAsk.people(c, who)),
  toRead: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => toAsk.toRead(c, req.user.user_id)) })),
  asked: asking((c, who, req) => toAsk.asked(c, who, req.query)),
  ask: asking(async (c, who, req) => toAsk.ask(c, who, await service.get(c, req.body.scope, req.body.document_id, { editor: false }), req.body), 201),
  open: asking((c, who, req) => toAsk.open(c, who, req.params.requestId)),
  read: asking((c, who, req) => toAsk.read(c, who, req.params.requestId)),
  stop: asking((c, who, req) => toAsk.stop(c, who, req.params.requestId)),
  count: asyncHandler(async (req, res) => res.json({ data: { people: await req.tenantDb((c) => toAsk.askedCount(c, "own", req.params.documentId)) } })),
};

const removed = asyncHandler(async (req, res) => {
  const mayChange = await changer(req);
  res.json({ data: await req.tenantDb((c) => service.removed(c, { mayChange })) });
});
const onTrash = (fn) => asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => fn(c, ctxOf(req), req.params.documentId)) }));

const fromDocument = asyncHandler(async (req, res) => {
  // The grants first, on the identity schema; then the document, on its own (the
  // two share one connection, so never one inside the other).
  const { reach, all } = await req.identityDb(async (c) => ({
    reach: await library.reachFor(c, req.user),
    all: (await library.removableFor(c, req.user, {})).all,
  }));
  const mayChange = await changer(req);
  const data = await req.tenantDb((c) =>
    service.fromDocument(c, ctxOf(req), req.body.doc_id, { reach, mayChange, mayRemove: async (id) => all && vault.mayRead(c, reach, id, req.user) }));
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
  onlyTheirs, downloadName, list, get, file, reading, stoppedAt, addHighlight, recolour, removeHighlight, find, ask, asks, pageMap, wordsOn, write, removed, fromDocument, staff, staffList, staffGet, staffFile,
  remove: onTrash(service.remove), restore: onTrash(service.restore), destroy: onTrash(service.destroy),
};
