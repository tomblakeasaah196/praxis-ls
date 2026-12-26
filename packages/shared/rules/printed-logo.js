"use strict";
/**
 * WHICH LOGO PRINTS on a company's papers and email signatures (LAN-05).
 *
 * One rule, in this order:
 *   1. the logo on the company's own record (Corporate Entities), when it has one;
 *   2. the main logo (Settings, Appearance);
 *   3. neither: the company's name is printed in its place.
 *
 * It lives here because two screens have to say the same thing the printer does.
 * They used not to say it at all: a tenant replaced the logo in Appearance,
 * the papers went on printing the older one from the company record, and nothing
 * on either screen explained why.
 *
 * Only the logo for a LIGHT background is ever printed. `logo_dark_ref` is kept
 * on the record, but paper is white.
 */

/** Where the printed logo comes from. */
const SOURCE = Object.freeze({ OWN: "own", MAIN: "main", NONE: "none" });

/** The logo held on the company's own record, or null. */
function ownLogo(entity) {
  return (entity && (entity.logo_url || entity.logo_light_ref)) || null;
}

/**
 * @param {object|null} entity    the corporate_entity row (or the part of it holding the logo)
 * @param {string|null} mainLogo  Appearance's logo
 * @returns {{ source: "own"|"main"|"none", logo: string|null }}
 */
function printedLogo(entity, mainLogo) {
  const own = ownLogo(entity);
  if (own) return { source: SOURCE.OWN, logo: own };
  if (mainLogo) return { source: SOURCE.MAIN, logo: mainLogo };
  return { source: SOURCE.NONE, logo: null };
}

module.exports = { SOURCE, ownLogo, printedLogo };
