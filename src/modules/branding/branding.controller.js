// ai:none — white-label appearance. A tenant's colours, logo and fonts are theirs to choose in the appearance screen; nothing is gained by asking a model to repaint the product.
// search:none — one row of tenant branding, edited on Appearance; there is nothing to look up by name.
/**
 * ONE LOOK FOR TEST AND LIVE (owner decision D2, 15/12/2026).
 *
 * Appearance and the Login Screen were stored twice, once per schema, with TEST
 * overlaying LIVE. A name, colour or logo changed in LIVE then never showed in
 * TEST again once TEST had a copy, and a Login Screen saved in TEST could never
 * reach the sign-in page, which is read signed out from LIVE (audit X-02, X-03,
 * X-09). They now behave as App & PWA always has: read and written in LIVE from
 * either environment, and both screens say "Same in Test and Live". The repo
 * qualifies the table (`live.setting`), so every reader agrees; migration 15300
 * removed the TEST copies.
 *
 * NOTE the uploads below key off `req.tenant.slug` and write to storage, never
 * to a schema, so they were never environment-scoped.
 */
"use strict";
const { asyncHandler } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const service = require("./branding.service");

/** The live binding (auth, sessions and RBAC use it too). The repo pins the table to live either way. */
const liveDb = (req) => req.identityDb || req.tenantDb;

/**
 * The public site's server-rendered head (name, favicons, share card) is
 * memoised for five minutes per process. Drop this tenant's hosts so the next
 * visit is rendered from what was just saved (audit X-06). Best effort: a failed
 * lookup only means the old head lives out its five minutes.
 */
async function dropHeadCache(req) {
  try {
    const publicHead = require("../../shared/http/public-head");
    const hosts = new Set([req.hostname].filter(Boolean));
    if (req.tenant && req.tenant.tenant_id) {
      const registry = require("../../services/tenant/registry.service");
      for (const h of await registry.publicHosts(req.tenant.tenant_id)) hosts.add(h);
    }
    for (const h of hosts) publicHead.invalidateHost(String(h).toLowerCase());
  } catch (err) {
    logger.warn({ err }, "[branding] could not clear the public head cache"); // taxonomy: degraded-optional
  }
}

module.exports = {
  // Public — no auth. Falls the display name back to the tenant slug so the
  // login always has *something* to show even before appearance is configured.
  //
  // `nameIsSet` says whether `name` is the tenant's own or that fallback, so the
  // Appearance form leaves the field empty instead of saving the slug back as
  // the Display Name (audit AP-11).
  get: asyncHandler(async (req, res) => {
    // Bounded: a slow database answers an error in seconds rather than holding
    // a connection for minutes (fault c49b6351, see getBrandingWithin).
    const b = await liveDb(req)((c) => service.getBrandingWithin(c));
    res.json({ data: { ...b, name: b.name || req.tenant.slug, nameIsSet: Boolean(b.name) } });
  }),

  // Gated (see routes) — upserts only the provided appearance fields. The
  // service picks the known token fields out of the body (unknown keys are
  // ignored), so the full appearance token set flows through here.
  //
  // Writes LIVE from either environment (D2).
  put: asyncHandler(async (req, res) => {
    const data = await liveDb(req)((c) =>
      service.setBranding(c, { ...(req.body || {}), actorId: req.user.user_id }),
    );
    await dropHeadCache(req);
    res.json({ data: { ...data, name: data.name || req.tenant.slug, nameIsSet: Boolean(data.name) } });
  }),

  // Gated — stores an uploaded logo (base64 data URL) via the file storage
  // service and returns its /media URL. Client then sets it and saves.
  uploadLogo: asyncHandler(async (req, res) => {
    const data = await service.uploadLogo({ dataUrl: req.body.dataUrl, slug: req.tenant.slug, field: req.body.field });
    res.json({ data });
  }),

  // Login screen editor (3.2). GET is PUBLIC (the login page reads it pre-auth);
  // PUT + background upload are gated (see routes). LIVE both ways (D2): the
  // sign-in page is read signed out, from LIVE, so a TEST copy never reached it.
  getLogin: asyncHandler(async (req, res) => {
    res.json({ data: await liveDb(req)((c) => service.getLogin(c)) });
  }),
  putLogin: asyncHandler(async (req, res) => {
    const data = await liveDb(req)((c) => service.setLogin(c, { ...(req.body || {}), actorId: req.user.user_id }));
    res.json({ data });
  }),
  uploadSiteHero: asyncHandler(async (req, res) => {
    const data = await service.uploadSiteHero({ dataUrl: req.body.dataUrl, slug: req.tenant.slug });
    res.json({ data });
  }),

  uploadLoginBackground: asyncHandler(async (req, res) => {
    const data = await service.uploadLoginBackground({ dataUrl: req.body.dataUrl, slug: req.tenant.slug });
    res.json({ data });
  }),

  /**
   * Installed-app (PWA) design. GET is PUBLIC for the same reason branding is:
   * the boot splash renders BEFORE anyone signs in, so it needs the tenant's
   * splash preset and colours pre-auth.
   *
   * ENVIRONMENT-INDEPENDENT — LIVE ALWAYS, READ AND WRITE. Appearance and the
   * Login Screen followed this model on 15/12/2026 (D2). Why it was first right
   * here:
   *
   *   - There is exactly ONE installed app per tenant origin. You cannot
   *     install a sandbox copy of it; the manifest is per-origin, and a device
   *     fetching one sends no `X-Praxis-Env` header to select with.
   *   - `src/routes/pwa.js` therefore reads `live` unconditionally, which it
   *     must: an installed app's identity should not be changeable from a
   *     disposable experiment.
   *   - So a sandbox-scoped write here produced a configuration that could
   *     NEVER take effect — and the editor, overlaying sandbox on top of live,
   *     showed it back as if it had saved. Someone could upload an icon in
   *     TEST, watch the preview render it, save, and reasonably conclude the
   *     feature was broken when no device ever showed it. It was stored exactly
   *     as asked, somewhere nothing reads, and then destroyed by the next
   *     sandbox wipe.
   *
   * The screen says so at the top, so "I am in TEST" never implies "this is
   * not real".
   *
   * `identityDb` is the same live binding auth/sessions/RBAC already use — the
   * existing precedent for "this is the same in both environments".
   */
  getPwa: asyncHandler(async (req, res) => {
    res.json({ data: await (req.identityDb || req.tenantDb)((c) => service.getPwa(c)) });
  }),
  putPwa: asyncHandler(async (req, res) => {
    const data = await (req.identityDb || req.tenantDb)((c) =>
      service.setPwa(c, { ...(req.body || {}), actorId: req.user.user_id }),
    );
    res.json({ data });
  }),
  uploadTitlebarImage: asyncHandler(async (req, res) => {
    const data = await service.uploadTitlebarImage({ dataUrl: req.body.dataUrl, slug: req.tenant.slug });
    res.json({ data });
  }),
  uploadAppIcon: asyncHandler(async (req, res) => {
    const data = await service.uploadAppIcon({ dataUrl: req.body.dataUrl, slug: req.tenant.slug });
    res.json({ data });
  }),
};
