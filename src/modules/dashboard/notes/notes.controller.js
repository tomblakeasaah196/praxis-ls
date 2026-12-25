// ai:none My Notes is private to its writer; the assistant may read them only when that person asks it to, which arrives with its own manifest.
/**
 * My Notes handlers.
 *
 * ALWAYS req.identityDb, NEVER req.tenantDb: a notebook belongs to the person,
 * not to the LIVE or TEST data on their screen (migration 15820). And always
 * req.user.user_id: nothing here reads a person from the request.
 */
"use strict";
const { asyncHandler } = require("../../../utils/errors");
const service = require("./notes.service");

const mine = (req) => ({ userId: req.user.user_id, noteId: req.params.id });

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
    const { title, doc, base_rev: baseRev } = req.body;
    const data = await req.identityDb((c) => service.save(c, { ...mine(req), title, doc, baseRev }));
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
};
