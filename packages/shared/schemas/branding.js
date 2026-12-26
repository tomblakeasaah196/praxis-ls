"use strict";
/**
 * Appearance and Login Screen payloads: one definition of "valid" for the API
 * (branding.validator.js) and the two settings screens.
 *
 * WHY (audit AP-02, 15/12/2026). Neither side checked a colour. A typo such as
 * `#F5821` saved, was written into `--primary`, and every primary button went
 * blank for everyone; documents, exports and portal emails fell back to orange
 * without a word. The form now says so under the field, and the API refuses the
 * same value with the same words.
 *
 * A colour is a hex with its hash, three or six digits (the colour picker and
 * the theme parser both take either). A length is a CSS length the corner radius
 * can carry: a number with px, rem or em, or a bare 0. Empty means "not set" and
 * is stored as null on both sides.
 */
const { z } = require("zod");
const { SUBJECT_STYLES } = require("../rules/paper-subject");

/** The one default primary when a tenant has none (audit X-08). */
const DEFAULT_PRIMARY = "#F5821F";
/** The sign-in page's layout when nothing is saved (audit LS-01). */
const LOGIN_LAYOUT_DEFAULT = "split";

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const LENGTH_RE = /^(?:0|\d{1,3}(?:\.\d{1,3})?(?:px|rem|em))$/;

const COLOUR_MESSAGE = "Use a hex colour with its #, like #F5821F.";
const LENGTH_MESSAGE = "Use a length like 12px or 0.75rem.";

const blankToNull = (v) => (typeof v === "string" && v.trim() === "" ? null : v);
const trimmed = (v) => (typeof v === "string" ? v.trim() : v);

const colour = z.preprocess(
  (v) => trimmed(blankToNull(v)),
  z.string().regex(HEX_RE, COLOUR_MESSAGE).nullable().optional(),
);
const length = z.preprocess(
  (v) => trimmed(blankToNull(v)),
  z.string().regex(LENGTH_RE, LENGTH_MESSAGE).nullable().optional(),
);
const text = (max) => z.preprocess(blankToNull, z.string().max(max).nullable().optional());

/** The colour fields of Appearance, in the order the screen shows them. */
const COLOUR_FIELDS = [
  "primary",
  "primaryForeground",
  "secondary",
  "accent",
  "accentDeep",
  "accentGlow",
  "info",
  "success",
  "warn",
  "danger",
];

/** Anything else a client sends stays a short scalar (the service drops unknown keys). */
const scalar = z.union([z.string().max(2048), z.number(), z.boolean(), z.null()]);

const appearance = z
  .object({
    name: text(120),
    ...Object.fromEntries(COLOUR_FIELDS.map((k) => [k, colour])),
    logoUrl: text(2048),
    logoAltUrl: text(2048),
    faviconUrl: text(2048),
    siteHeroUrl: text(2048),
    fontDisplay: text(300),
    fontBody: text(300),
    fontMono: text(300),
    radius: length,
    theme: z.enum(["dark", "light"]).nullable().optional(),
    // How the subject of every email about a paper reads (LAN-04).
    emailSubjectStyle: z.enum(SUBJECT_STYLES).nullable().optional(),
  })
  .catchall(scalar);

const login = z
  .object({
    backgroundUrl: text(2048),
    headline: text(300),
    subtext: text(500),
    layout: z.enum(["centered", "split"]).nullable().optional(),
    showLogo: z.boolean().nullable().optional(),
    accentOverride: colour,
  })
  .catchall(scalar);

/**
 * An image upload: a base64 data URL, size-capped on the ENCODED string (8 MB of
 * characters is about a 6 MB image). `field` names what is being uploaded, so a
 * favicon that is too large says "Favicon", not "Logo" (audit PW-05).
 */
const UPLOAD_TYPES = ["png", "jpeg", "jpg", "gif", "webp", "svg+xml"];
/** What the pickers offer: exactly what the server stores. */
const UPLOAD_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml,image/gif";
const UPLOAD_FIELDS = ["logo", "logoAlt", "favicon"];
const upload = z
  .object({
    dataUrl: z
      .string()
      .max(8 * 1024 * 1024, "image is too large (8 MB of encoded data)")
      .regex(/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i, "expected a base64 image data URL"),
    field: z.enum(UPLOAD_FIELDS).optional(),
  })
  .strict();

/** The first problem with one colour, or null. For a form field's inline error. */
function colourError(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  return HEX_RE.test(String(value).trim()) ? null : COLOUR_MESSAGE;
}

/** The first problem with one length, or null. */
function lengthError(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  return LENGTH_RE.test(String(value).trim()) ? null : LENGTH_MESSAGE;
}

const isColour = (v) => typeof v === "string" && HEX_RE.test(v.trim());

exports.DEFAULT_PRIMARY = DEFAULT_PRIMARY;
exports.LOGIN_LAYOUT_DEFAULT = LOGIN_LAYOUT_DEFAULT;
exports.COLOUR_FIELDS = COLOUR_FIELDS;
exports.COLOUR_MESSAGE = COLOUR_MESSAGE;
exports.LENGTH_MESSAGE = LENGTH_MESSAGE;
exports.UPLOAD_TYPES = UPLOAD_TYPES;
exports.UPLOAD_ACCEPT = UPLOAD_ACCEPT;
exports.UPLOAD_FIELDS = UPLOAD_FIELDS;
exports.colour = colour;
exports.length = length;
exports.appearance = appearance;
exports.login = login;
exports.upload = upload;
exports.colourError = colourError;
exports.lengthError = lengthError;
exports.isColour = isColour;
