/**
 * API F-15 and audit AP-02. The four branding write routes, checked at the edge.
 *
 * The shapes live in `@praxis/shared` (schemas/branding.js) because the
 * Appearance and Login Screen forms must refuse exactly what these routes
 * refuse: a colour that is not a hex, a radius that is not a length. Before
 * 15/12/2026 this file accepted any short scalar for every field, so `#F5821`
 * saved and blanked every primary button for everyone.
 *
 * The uploads are bounded on the ENCODED string (8 MB of base64 is roughly a
 * 6 MB image) and must be a real image data URL, so a stray string is a 422
 * rather than a decode error deep in the service.
 *
 * Appearance and login stay open to keys they do not name (each extra value is
 * a short scalar): the service picks the keys it knows, and a second list of
 * them here would be the one that drifts and rejects a legitimate field.
 */
"use strict";

const { body } = require("../../shared/http/validate");
const { branding } = require("@praxis/shared");

module.exports = {
  put: body(branding.appearance),
  putLogin: body(branding.login),
  upload: body(branding.upload),
  schemas: { appearance: branding.appearance, login: branding.login, upload: branding.upload },
};
