// ai:none — per-user UI preferences (theme, density, fonts). A private, per-caller display setting with no business meaning to reason over.
// search:none — per-person display preferences have no business meaning to look up.
/**
 * Per-user preference handlers.
 *
 * ALWAYS req.identityDb, NEVER req.tenantDb. Preferences live in the live
 * (identity) schema alongside app_user — see 0496. Using the env-scoped handle
 * would store a user's fonts twice, once per environment, and the sandbox copy
 * would be destroyed on every `DROP SCHEMA sandbox CASCADE` wipe. Branding gets
 * a live-base/sandbox-override overlay because trying a palette against test
 * data is a real use case; a personal font is the same person's preference in
 * both environments, so there is nothing to overlay.
 */
"use strict";
const { asyncHandler } = require("../../utils/errors");
const service = require("./preference.service");

module.exports = {
  getAppearance: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.getAppearance(c, req.user.user_id));
    res.json({ data });
  }),

  putAppearance: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) =>
      service.setAppearance(c, { userId: req.user.user_id, ...req.body }),
    );
    res.json({ data });
  }),

  resetAppearance: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.resetAppearance(c, req.user.user_id));
    res.json({ data });
  }),

  getShell: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.getShell(c, req.user.user_id));
    res.json({ data });
  }),

  putShell: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.setShell(c, { userId: req.user.user_id, ...req.body }));
    res.json({ data });
  }),

  // The call preferences (PR-3). Same shape as the two sections above, and the
  // same reason for living in the identity schema: which mic filter this person
  // wants is a property of the person, not of the environment they are testing
  // in — and a preference stored per-environment would get wiped with the
  // sandbox on the next DROP SCHEMA.
  getCalls: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.getCalls(c, req.user.user_id));
    res.json({ data });
  }),

  putCalls: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.setCalls(c, { userId: req.user.user_id, ...req.body }));
    res.json({ data });
  }),

  // Identity schema for the same reason again: an alert email written from TEST
  // or from LIVE reaches one person, who reads one language.
  getLanguage: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.getLanguage(c, req.user.user_id));
    res.json({ data });
  }),

  putLanguage: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.setLanguage(c, { userId: req.user.user_id, ...req.body }));
    res.json({ data });
  }),

  getMail: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.getMail(c, req.user.user_id));
    res.json({ data });
  }),

  putMail: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.setMail(c, { userId: req.user.user_id, arrange: req.body.arrange, folded: req.body.folded }));
    res.json({ data });
  }),
};
