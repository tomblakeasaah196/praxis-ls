/**
 * The link a person signs from: where it opens, and what it carries.
 *
 * It opens on the company's own PUBLIC WEBSITE, as the check page does
 * (verify-link.js). The person who signs is a client or a supplier with no
 * account: on the staff address, a browser that had ever held the staff app
 * could cover the page with its sign-in screen, which is what a client met on
 * 25/12/2026 (SIG-04).
 *
 * A company with no website of its own uses the address the platform gives it,
 * where the website app answers `/sign/` too (shared/http/public-web-paths.js).
 * Links already sent keep working: the server sends them on to the website.
 *
 * ONE place builds it. Four did, each with the staff address, and a fifth
 * would have copied them.
 */
"use strict";

const { baseUrl, publicSiteOrigin, normaliseBase } = require("./verify-link");

/** The address the platform gives this company, for a caller that has no request to read it from. */
async function workspaceAddress(client) {
  const registry = require("../tenant/registry.service");
  const tenantId = registry.tenantIdOf(client);
  if (!tenantId) return "";
  const found = await registry.workspaceOrigin(tenantId);
  return found ? normaliseBase(found.origin) : "";
}

/** A link made in TEST opens the TEST copy of the paper: the page has no session to say so. */
function isTest(client, env) {
  if (env) return env === "sandbox";
  const { ENV } = require("../tenant/registry.service");
  return Boolean(client && client[ENV] === "sandbox");
}

/**
 * @param {object} client the company's connection
 * @param {string} token  the signer's credential, which goes into this one link and nowhere else
 * @param {{ origin?: string|null, env?: string|null }} [from] what the caller knows: the address the
 *   company is reached on, and LIVE or TEST. Both are read from the connection when left out.
 */
async function signUrl(client, token, { origin = null, env = null } = {}) {
  const base = (await publicSiteOrigin(client))
    || normaliseBase(origin)
    || (await workspaceAddress(client))
    || (await baseUrl(client));
  return `${base}/sign/${encodeURIComponent(token)}${isTest(client, env) ? "?e=sandbox" : ""}`;
}

module.exports = { signUrl };
