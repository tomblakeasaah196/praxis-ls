"use strict";

/**
 * `GET /api/tenant/public/places` — the quote wizard's place picker.
 *
 * ── PINNED TO LIVE ONLY WHEN IT READS THE CATALOGUE ───────────────────────
 *
 * An airport or seaport field (`kind`, E2E-19) reads the port and airport
 * library, through `req.tenantDbIn("live", …)` like every public read, and
 * only its public ports: confirmed AIRPORT or SEAPORT rows. It never falls back
 * to the provider (PRT-03). A field without a kind is an address, and that is
 * the provider, as below.
 *
 * ── OTHERWISE IT READS NO TENANT DATA ─────────────────────────────────────
 *
 * Every other public module in this codebase carries the `req.tenantDbIn("live",
 * …)` note, because `req.tenantDb` takes the environment from a header an
 * anonymous caller controls. This route never opens a database connection at
 * all: the answer comes from Geoapify and is public geography. There is no
 * schema for a visitor to select, which is a stronger version of the same
 * guarantee rather than an exception to it.
 *
 * ── THE RATE LIMIT IS THE WHOLE SECURITY MODEL ────────────────────────────
 *
 * A key we pay for sits behind this. 60 per 15 minutes per connection is
 * generous for a person typing two place names into a wizard — autocomplete
 * fires on a debounce, not per keystroke — and small enough that the free
 * tier's 3,000/day survives somebody pointing a script at it. The provider's
 * own quota is the backstop: when it is gone, `search` answers UNAVAILABLE and
 * the wizard falls back to plain text, so an exhausted quota costs a nicety and
 * never a submission.
 *
 * The library costs us nothing to search, so a port field has its own, larger
 * allowance: a slow typist correcting two ports must never meet a limit that
 * was set to protect somebody else's quota.
 *
 * `feature: null`: the quote form works for a tenant whose `website` package is
 * off, because `public_intake` does, and a picker that 403s beside a form that
 * posts would be the odd one out.
 */

const express = require("express");
const { makeLimiter } = require("../../../shared/http/rate-limit");
const { publicReader } = require("../../../middleware/public-reader");
const { asyncHandler } = require("../../../utils/errors");
const service = require("./geo_place_public.service");
const validator = require("./geo_place_public.validator");

const router = express.Router();
// Nobody is signed in here: the company wall is told so (ACC-09).
router.use(publicReader);
/** A port or airport field names its kind; an address search names none. */
const readsLibrary = (req) => Boolean(req.query.kind);

const starterLimit = makeLimiter({
  name: "places-starter-public",
  max: 120,
  windowMs: 15 * 60 * 1000,
});
// Both sit on the search route and each counts only its own kind of request.
const addressLimit = makeLimiter({
  name: "places-public",
  max: 60,
  windowMs: 15 * 60 * 1000,
  skip: readsLibrary,
});
const libraryLimit = makeLimiter({
  name: "places-library-public",
  max: 600,
  windowMs: 15 * 60 * 1000,
  skip: (req) => !readsLibrary(req),
});

router.get(
  "/starter",
  starterLimit,
  validator.starter,
  asyncHandler(async (req, res) => {
    const data = await req.tenantDbIn("live", (c) => service.starter(c, { kind: req.validatedQuery.kind }));
    // Ports do not move: the browser may keep the list for the visit.
    res.set("Cache-Control", "public, max-age=3600");
    res.json({ data });
  }),
);

router.get(
  "/",
  addressLimit,
  libraryLimit,
  validator.search,
  asyncHandler(async (req, res) => {
    const { q, country, limit: max, kind } = req.validatedQuery;
    if (kind) {
      // Ports and airports with their codes (PVG, DLA): public geography, never
      // a customer's door. Live, as every public read.
      return res.json({ data: await req.tenantDbIn("live", (c) => service.searchCatalogue(c, q, { kind, country: country || null, limit: max })) });
    }
    res.json({ data: await service.search(q, { country: country || null, limit: max }) });
  }),
);

module.exports = { basePath: "/public/places", feature: null, router };
