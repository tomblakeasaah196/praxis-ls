"use strict";
/**
 * ONE answer to "may this reader open that screen?" for the whole Help Center:
 * the guide's sections and links, the videos' gate, the moments in search, the
 * panel, ⌘K and Praxis AI (doc/HELP_CENTER.md §5.3, §7.4, decision 19).
 *
 * It is PR 1's server twin of the client's `canOpenRoute`
 * (`packages/shared/guide/access.js`, held to `client/src/lib/route-access.ts`
 * by `route-access-twin.test.ts`), read over the screen registry and the areas
 * of `areas.ts`, both shipped with the release. PR 2 gated videos with a narrow
 * reading of the registry of its own (`help-video.access.js`), which answered a
 * hub and an own-account page differently from the shell; PR 3 removed it, so a
 * video is offered exactly when the ribbon would offer one of its screens.
 *
 * The model is built once, at first use. A release is a restart.
 */
const fs = require("node:fs");
const path = require("node:path");
const { routeAccess } = require("@praxis/shared");
const identityCache = require("../../shared/cache/identity-cache");
const permission = require("../security/permission/permission.service");

const ROOT = path.resolve(__dirname, "../../..");
const REGISTRY = path.join(ROOT, "client", "src", "app", "screen-registry.json");
const AREAS = path.join(ROOT, "client", "src", "app", "layout", "areas.ts");

let model = null;

function routeModel() {
  if (!model) {
    model = routeAccess.buildRouteModel({
      registry: JSON.parse(fs.readFileSync(REGISTRY, "utf8")),
      areas: fs.readFileSync(AREAS, "utf8"),
    });
  }
  return model;
}

/**
 * @param {{modules: string[], actions?: object, isCeo?: boolean}} access  navAccess()
 */
const canOpen = (access, route) => routeAccess.canOpenRoute(access, route, routeModel());

/**
 * This person's navigation access, with the figures Field Visibility hides from
 * their role, so the guide leaves out a page that is only such a figure
 * (Sales & CRM, Margins) exactly as the shell does. `client` is the identity
 * connection: grants and masks are both LIVE data.
 */
async function accessOf(client, user) {
  const access = await permission.navAccess(client, user);
  if (user.is_ceo || !user.user_id) return access;
  return { ...access, hiddenFields: await identityCache.getMaskedFieldKeys(client, user.user_id) };
}

const canDo = (access, module, action) => routeAccess.canDo(access, module, action);

/** May this reader see this manifest's video, on its routes (§7.4)? Published is asked elsewhere. */
const mayWatch = (access, manifest) => manifest.audience === "all" || (manifest.routes || []).some((r) => canOpen(access, r));

module.exports = { routeModel, accessOf, canOpen, canDo, mayWatch };
