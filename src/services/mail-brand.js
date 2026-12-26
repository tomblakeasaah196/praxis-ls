/**
 * The company's look for a staff system email (owner decision D7, 15/12/2026).
 *
 * Password reset, invitation and notification emails printed "Praxis LS" in the
 * Praxis orange with no logo, while portal emails to clients already wore the
 * tenant's name, logo and colour (portal_notify.service.js `context`). Same
 * reading here, so a member of staff gets mail from their company, not from us
 * (audit X-01).
 *
 * Read from LIVE through branding.service (the repo pins `live.setting`), so a
 * mail sent from TEST looks the same. Never throws: an unreadable brand sends
 * with the product's defaults rather than not sending.
 *
 * A logo only goes in when it resolves to an absolute https URL: an email client
 * will not follow a relative `/media/...` path, and a broken image at the top of
 * a password reset reads as phishing.
 */
"use strict";

const { paperSubjects: { subjectStyle, DEFAULT_SUBJECT_STYLE } } = require("@praxis/shared");
const { config } = require("../config/env");
const { logger } = require("../config/logger");
const requestContext = require("../config/request-context");

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
const PRODUCT = { name: "Praxis LS", primary: null, onPrimary: null, logo: null, subjectStyle: DEFAULT_SUBJECT_STYLE };

/** The workspace origin of the tenant this request or job runs for, or null. */
async function contextOrigin() {
  const slug = requestContext.getTenant && requestContext.getTenant();
  if (!slug) return null;
  try {
    const registry = require("./tenant/registry.service");
    const meta = await registry.resolveBySlug(slug);
    if (meta && meta.tenant_id) {
      const ws = await registry.workspaceOrigin(meta.tenant_id);
      if (ws && ws.origin) return ws.origin;
    }
  } catch (err) {
    logger.warn({ err }, "[mail-brand] workspace host lookup failed"); // taxonomy: degraded-optional
  }
  return config.APP_BASE_DOMAIN ? `https://${slug}.${config.APP_BASE_DOMAIN}` : null;
}

/**
 * @param {object} client  any tenant connection (the read is pinned to live)
 * @param {object} [o]
 * @param {string} [o.origin]  where the reader opens the app, when the caller knows it
 * @returns {Promise<{name:string, primary:string|null, onPrimary:string|null, logo:string|null, subjectStyle:string}>}
 *   `subjectStyle`: how the subject of an email about a paper is written (LAN-04)
 */
async function mailBrand(client, { origin = null } = {}) {
  let b = {};
  try {
    b = (await require("../modules/branding/branding.service").getBranding(client)) || {};
  } catch (err) {
    logger.warn({ err }, "[mail-brand] branding unreadable, sending with the defaults"); // taxonomy: degraded-optional
    return { ...PRODUCT };
  }
  let logo = b.logoUrl ? String(b.logoUrl) : null;
  if (logo && logo.startsWith("/")) {
    const base = origin || (await contextOrigin());
    logo = base ? `${String(base).replace(/\/+$/, "")}${logo}` : null;
  }
  return {
    name: (b.name && String(b.name).trim()) || PRODUCT.name,
    primary: HEX.test(String(b.primary || "")) ? b.primary : null,
    onPrimary: HEX.test(String(b.primaryForeground || "")) ? b.primaryForeground : null,
    logo: logo && /^https:\/\//.test(logo) ? logo : null,
    subjectStyle: subjectStyle(b.emailSubjectStyle),
  };
}

module.exports = { mailBrand, contextOrigin, PRODUCT };
