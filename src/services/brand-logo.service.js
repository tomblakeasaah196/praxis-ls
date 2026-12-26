/**
 * BRAND LOGO RESOLUTION — one stored reference → something that renders
 * everywhere.
 *
 * A tenant's logo is persisted as a STORAGE KEY (`tenant_x/branding/logo_ab.png`)
 * or as a `/media/<key>` public URL. Neither of those loads in the two places
 * that matter most: a Puppeteer render has no page origin, so a relative URL
 * resolves to nothing, and an email client will not follow a relative path at
 * all. Inlining the bytes as a base64 data URI is what makes the same logo
 * appear in the on-screen preview, the generated PDF, the signature PNG and the
 * emailed HTML.
 *
 * WHY THIS IS A SERVICE AND NOT A PRIVATE HELPER. It was a private helper in
 * documents/template/template.service.js, which is where it was first needed.
 * The signature card needs exactly the same thing — and had a copy of the
 * problem instead: signature.resolve.js ran the raw reference through an
 * https-only check, so a stored key failed it, `show_logo` computed false, and
 * no signature the product has ever rendered carried a logo. A second copy of
 * this function would have been a second chance to get that wrong, so there is
 * one, here, and both callers use it.
 */
"use strict";

const { printedLogo } = require("@praxis/shared");
const storage = require("./storage.service");

const LOGO_MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  gif: "image/gif",
};

/**
 * @param {string|null} ref  storage key, `/media/<key>`, absolute URL, or data URI
 * @returns {Promise<string|null>} a data URI, an absolute URL, or null
 */
async function resolveLogo(ref) {
  if (!ref) return null;
  if (/^data:/i.test(ref)) return ref;
  if (/^https?:/i.test(ref)) return ref; // remote/CDN URL — used as-is
  const key = String(ref).replace(/^\/media\//, "").replace(/^\/+/, "");
  try {
    const buf = await storage.get(key);
    if (buf && buf.length) {
      const ext = (key.split(".").pop() || "png").toLowerCase();
      return `data:${LOGO_MIME[ext] || "image/png"};base64,${buf.toString("base64")}`;
    }
  } catch { /* @silent:storage — a logo the storage backend cannot hand back must
    not stop a document rendering. Falling through to the raw ref gives the
    renderer a URL to try; a missing letterhead is a cosmetic loss, a failed
    invoice render is not. */ }
  return ref;
}

/** One Appearance value, read from LIVE whatever the connection's environment
 *  (D2, 15/12/2026: one look for TEST and LIVE, audit X-04). */
async function appearanceValue(client, key) {
  try {
    const { rows } = await client.query(
      "SELECT value FROM live.setting WHERE section = 'appearance' AND key = $1 LIMIT 1",
      [key],
    );
    const v = rows[0] && rows[0].value;
    return v ? (typeof v === "string" ? v : String(v)) : null;
  } catch { return null; } // @silent:degraded-optional a document still renders without the brand
}

/**
 * Tenant-wide logo reference (Appearance → logo_url), used when a corporate
 * entity has no per-entity logo of its own. Most tenants set only the branding
 * logo, so without this the documents fall back to the brand NAME.
 */
async function brandingLogoRef(client) {
  return appearanceValue(client, "logo_url");
}

/**
 * The company primary (Appearance → primary_color), six-digit lower-case, or
 * null. Documents fall back to it before the house orange (audit X-05): the
 * accent came from the entity letterhead or the Document Templates studio and
 * otherwise printed #F5821F whatever colour the company had chosen.
 */
async function brandingPrimary(client) {
  const v = await appearanceValue(client, "primary_color");
  if (!v || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim())) return null;
  const t = v.trim().toLowerCase();
  return t.length === 4 ? `#${t.slice(1).split("").map((c) => c + c).join("")}` : t;
}

/**
 * Which logo prints for this company, and where it comes from (LAN-05). The rule
 * itself is `@praxis/shared` printedLogo, so the two screens that explain it
 * (Corporate Entities and Appearance) read the one the papers follow.
 * `main_logo` is Appearance's, whichever of the two prints.
 */
async function whichLogo(client, entity) {
  const main = await brandingLogoRef(client);
  return { ...printedLogo.printedLogo(entity, main), main_logo: main };
}

/** The entity's own logo if it has one, else the tenant's, resolved to bytes. */
async function entityLogo(client, entity) {
  return resolveLogo((await whichLogo(client, entity)).logo);
}

module.exports = { resolveLogo, brandingLogoRef, brandingPrimary, whichLogo, entityLogo, LOGO_MIME };
