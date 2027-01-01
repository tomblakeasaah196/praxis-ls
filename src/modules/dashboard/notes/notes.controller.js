/**
 * My Notes handlers.
 *
 * ALWAYS req.identityDb, NEVER req.tenantDb: a notebook belongs to the person,
 * not to the LIVE or TEST data on their screen (migration 15820). And always
 * req.user.user_id: nothing here reads a person from the request.
 */
"use strict";
const { asyncHandler } = require("../../../utils/errors");
const { readPermissions } = require("../../../middleware/rbac");
const { sendPdf } = require("../../../shared/http/send-pdf");
const erp = require("../../smartcomm/smartcomm.erp.service");
const service = require("./notes.service");
const assist = require("./notes.assist");

const mine = (req) => ({ userId: req.user.user_id, noteId: req.params.id });
/** For what waits on a model: a connection per step, and the request's own given back in between. */
const steps = (req) => ({ actor: req.user, db: (fn) => req.identityDb(fn), release: () => req.releaseDb && req.releaseDb() });
/**
 * A note is linked to LIVE records and meetings only. The notebook is the same
 * one in TEST, where a file has the same number and is not the same file.
 */
const WORKSPACE = "MOD-00A";
const inTest = (req) => req.env === "sandbox";

module.exports = {
  list: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.list(c, { ...req.query, userId: req.user.user_id }));
    res.json({ data });
  }),

  starredLines: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.starredLines(c, { userId: req.user.user_id }));
    res.json({ data });
  }),

  get: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.get(c, mine(req)));
    res.json({ data });
  }),

  save: asyncHandler(async (req, res) => {
    const { title, doc, links, base_rev: baseRev } = req.body;
    const data = await req.identityDb((c) => service.save(c, { ...mine(req), title, doc, links, baseRev }));
    res.json({ data });
  }),

  star: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.star(c, { ...mine(req), starred: req.body.starred }));
    res.json({ data });
  }),

  remove: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.setDeleted(c, { ...mine(req), deleted: true }));
    res.json({ data });
  }),

  restore: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.setDeleted(c, { ...mine(req), deleted: false }));
    res.json({ data });
  }),

  erase: asyncHandler(async (req, res) => {
    await req.identityDb((c) => service.erase(c, mine(req)));
    res.status(204).end();
  }),

  around: asyncHandler(async (req, res) => {
    if (inTest(req)) return res.json({ data: { record: null, meeting: null } });
    const modules = erp.ALL_MODULES;
    const may = await readPermissions(req, [...modules, WORKSPACE].map((m) => [m, "view"]));
    const data = await req.identityDb((c) => service.around(c, {
      userId: req.user.user_id,
      ref: req.query.ref || null,
      allow: new Set(modules.filter((_, i) => may[i])),
      calendar: may[modules.length],
    }));
    res.json({ data });
  }),

  tasks: asyncHandler(async (req, res) => {
    const [may] = await readPermissions(req, [[WORKSPACE, "view"]]);
    const data = may && !inTest(req) ? await req.identityDb((c) => service.tasks(c, { user: req.user, noteId: req.params.id })) : [];
    res.json({ data });
  }),

  remind: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.remind(c, { ...mine(req), at: req.body.remind_at }));
    res.json({ data });
  }),

  tidy: asyncHandler(async (req, res) => {
    res.json({ data: await assist.tidyUp({ noteId: req.params.id, baseRev: req.body.base_rev, ...steps(req) }) });
  }),

  keepTidy: asyncHandler(async (req, res) => {
    await req.identityDb((c) => assist.keepTidy(c, mine(req)));
    res.status(204).end();
  }),

  putBack: asyncHandler(async (req, res) => {
    res.json({ data: await req.identityDb((c) => assist.putBack(c, mine(req))) });
  }),

  transcribe: asyncHandler(async (req, res) => {
    res.json({ data: await assist.transcribe({ audioDataUrl: req.body.audio_data_url, ...steps(req) }) });
  }),

  pdf: asyncHandler(async (req, res) => {
    const { html, filename } = await req.identityDb(async (c) => {
      const note = await service.get(c, mine(req));
      const author = req.user.full_name || req.user.display_name || req.user.username || "";
      const html_ = await require("../../documents/template/template.service").noteHtml(c, { note: { ...note, author }, lang: req.query.lang });
      return { html: html_, filename: `${note.title || "Note"}.pdf` };
    });
    await sendPdf(req, res, { html, filename, inline: false });
  }),
};
