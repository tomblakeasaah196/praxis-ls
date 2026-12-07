// ai:none — search is how a PERSON navigates; the assistant already reads every module through that module's own manifest, so a second door to the same rows would only duplicate them.
// search:none — this is the search itself; it owns no records of its own.
"use strict";
const service = require("../../services/search/search.service");
const registry = require("../../services/search/registry");
const { asyncHandler } = require("../../utils/errors");

module.exports = {
  search: asyncHandler(async (req, res) => {
    const { q, types, limit } = req.searchQuery;
    // Self-gated providers (module: null) answer through their own gate in
    // contextsFor; only module-gated ones are asked about here.
    const modules = registry.providers().map((p) => p.module).filter(Boolean);
    // Grants are identity data — env-independent — so they resolve on the
    // identity schema; the rows come from the request's LIVE or TEST schema.
    const { allowed, contexts } = await req.identityDb(async (client) => {
      const may = await service.allowedModules(client, req.user, modules);
      return { allowed: may, contexts: await service.contextsFor(client, req.user, may) };
    });
    const data = await req.tenantDb((c) =>
      service.search(c, { q, types: types ? types.split(",") : null, limit, allowed, contexts }),
    );
    res.json({ data });
  }),
};
