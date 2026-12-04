/**
 * Signed URLs for the attendance map's street tiles (owner decision, 4 Dec
 * 2026). The route that serves them is routes/map-tiles.js, which explains why
 * a signature and not the login. This half is what the map payload calls to
 * hand the browser a URL template.
 */
"use strict";

const crypto = require("crypto");
const { config } = require("../config/env");
const geoapify = require("./geoapify.service");

const DAY_MS = 86400000;
function secret() {
  return crypto.createHash("sha256").update(`map-tiles:${config.JWT_ACCESS_SECRET || ""}`).digest();
}

/** A signature valid until the end of tomorrow (UTC), bucketed to the day. */
function sign(now = Date.now()) {
  const exp = (Math.floor(now / DAY_MS) + 2) * DAY_MS;
  const mac = crypto.createHmac("sha256", secret()).update(String(exp)).digest("base64url").slice(0, 32);
  return `${exp}.${mac}`;
}

function verify(token, now = Date.now()) {
  const m = /^(\d{10,16})\.([A-Za-z0-9_-]{32})$/.exec(String(token || ""));
  if (!m) return false;
  const exp = Number(m[1]);
  if (!Number.isFinite(exp) || exp < now) return false;
  const want = crypto.createHmac("sha256", secret()).update(String(exp)).digest("base64url").slice(0, 32);
  const a = Buffer.from(want);
  const b = Buffer.from(m[2]);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** The URL template the map is handed, for a caller that already knows a
 *  provider key is configured. `{r}` is Leaflet's "@2x on a sharp screen". */
function template(now = Date.now()) {
  return `/api/map-tiles/{z}/{x}/{y}{r}.png?t=${sign(now)}`;
}

/** The URL template, or null with no provider key. */
async function tileTemplate() {
  return (await geoapify.hasKey()) ? template() : null;
}

module.exports = { sign, verify, template, tileTemplate };
