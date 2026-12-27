/**
 * White-label branding — reads/writes the tenant's `appearance` settings
 * (`setting` table, section='appearance', UNIQUE(section,key)). Kept as its own
 * tiny service (not generic setting CRUD) so the frontend can GET a clean
 * {name, primary, logoUrl} shape without juggling per-row setting_ids, and so
 * the GET can be exposed publicly (pre-login) while the write stays gated.
 */
"use strict";

const crypto = require("crypto");
const { audit } = require("../../shared/events/emit");
const { AppError } = require("../../utils/errors");
const storage = require("../../services/storage.service");
const imagePipeline = require("../../services/image-pipeline.service");
const repo = require("./branding.repo");
const { atomically } = require("../../shared/db/tx");
const { readOrganisationLanguage } = require("../../shared/notifications/mail/language");
const { branding: brandingSchemas } = require("@praxis/shared");

const LOGO_EXT = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/gif": "gif",
};
const MAX_LOGO_BYTES = 512 * 1024;

// Full appearance token set (3.1). One tenant = one theme, so Pixie's
// Layer-A/Layer-B split collapses into this single map. Each entry maps the
// API field (camelCase) → the `setting` (section='appearance') key it persists
// under. Adding fields here is backward-compatible: the public GET stays a
// superset, so existing consumers reading name/primary/logoUrl keep working.
const KEYS = {
  // identity
  name: "display_name",
  // core colours
  primary: "primary_color",
  primaryForeground: "primary_foreground",
  secondary: "secondary_color",
  accent: "accent",
  accentDeep: "accent_deep",
  accentGlow: "accent_glow",
  // status colours
  info: "info",
  success: "success",
  warn: "warn",
  danger: "danger",
  // assets
  logoUrl: "logo_url",
  logoAltUrl: "logo_alt_url",
  faviconUrl: "favicon_url",
  // The marketing hero on /public. Separate from the login background, which it
  // used to borrow: one uploaded file was doing two unrelated jobs, and it lived
  // under Settings → Login, which is not where anyone looks for the photograph on
  // their public website.
  siteHeroUrl: "site_hero_url",
  // typography + shape
  fontDisplay: "font_display",
  fontBody: "font_body",
  fontMono: "font_mono",
  radius: "radius",
  // theme mode
  theme: "brand_theme",
  // the style of email subjects (LAN-04), one of @praxis/shared paperSubjects
  emailSubjectStyle: "email_subject_style",
};

async function getBranding(client) {
  const rows = await repo.getAppearance(client);
  const map = {};
  for (const r of rows) map[r.key] = r.value; // jsonb → already parsed (string/obj)

  const out = {};
  for (const [field, key] of Object.entries(KEYS)) {
    out[field] = map[key] ?? null;
  }
  return out;
}

/**
 * How long the PUBLIC read may wait for the database. The sign-in page and
 * every boot ask for the look, and the screen already paints from the copy it
 * saved last time when this fails (client lib/appearance-cache.ts), so giving
 * up costs the person nothing they can see.
 *
 * Fault c49b6351 (14/12/2026): this read held one of the company's ten
 * connections for over two minutes. It is one small query, so that was the
 * query waiting, behind a lock or on a stalled database, with no limit at all.
 * Owner's decision 16/12/2026: give up after 5 seconds, and record it.
 */
const PUBLIC_READ_TIMEOUT_MS = 5_000;

/**
 * `getBranding` with the time limit above, for the public GET. Transaction-
 * local (`set_config(..., true)`), so the limit ends with this read and never
 * reaches whatever uses the connection next.
 */
async function getBrandingWithin(client, ms = PUBLIC_READ_TIMEOUT_MS) {
  try {
    return await atomically(client, async () => {
      await client.query("SELECT set_config('statement_timeout', $1, true)", [String(ms)]);
      // The sign-in page is in the company's language until EN or FR is pressed on it.
      const look = await getBranding(client);
      const defaultLanguage = await readOrganisationLanguage(client);
      return defaultLanguage ? { ...look, defaultLanguage } : look;
    });
  } catch (err) {
    // 57014: Postgres cancelled the statement at the limit.
    if (err && err.code === "57014") {
      throw new AppError(
        "BRANDING_READ_SLOW",
        `The company's look could not be read within ${Math.round(ms / 1000)} seconds: the database was busy. Try again in a moment.`,
        500,
      );
    }
    throw err;
  }
}

/**
 * The colour and length rules are `@praxis/shared`'s (audit AP-02), checked
 * here as well as at the route so a caller that is not the HTTP route (a seed,
 * a script) cannot write a colour the app cannot paint.
 */
function checkShape(schema, changes, code) {
  const parsed = schema.safeParse(changes);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = issue && issue.path && issue.path[0];
  throw new AppError(code, `${field ? `${field}: ` : ""}${issue ? issue.message : "invalid value"}`, 422);
}

/** Only what actually changed, old and new, for the audit trail (audit AP-06). */
function diff(before, changes) {
  const out = { before: {}, after: {} };
  for (const [k, v] of Object.entries(changes)) {
    const was = before[k] === undefined ? null : before[k];
    if (JSON.stringify(was) === JSON.stringify(v)) continue;
    out.before[k] = was;
    out.after[k] = v;
  }
  return out;
}

async function setBranding(client, { actorId, ...fields }) {
  let changes = {};
  for (const field of Object.keys(KEYS)) {
    if (fields[field] !== undefined) changes[field] = fields[field]; // only touch provided fields
  }
  // Enforced contract: theme mode is a closed enum (the frontend switches the
  // whole token layer on it).
  if (changes.theme !== undefined && changes.theme !== null && !["dark", "light"].includes(changes.theme)) {
    throw new AppError("BAD_THEME", "brand_theme must be 'dark' or 'light'", 422);
  }
  changes = checkShape(brandingSchemas.appearance, changes, "BAD_APPEARANCE");
  const before = await getBranding(client);
  for (const [field, val] of Object.entries(changes)) {
    if (!KEYS[field]) continue;
    await repo.upsertAppearance(client, KEYS[field], val, actorId);
  }
  const d = diff(before, changes);
  await audit(client, {
    actorUserId: actorId,
    action: "appearance.updated",
    moduleKey: "MOD-70",
    entityRef: "setting:appearance",
    before: d.before,
    after: d.after,
  });
  return getBranding(client);
}

/**
 * Store an uploaded logo (a base64 data URL from the browser) through the file
 * storage service and return its public /media URL. Keys are namespaced per
 * tenant (`tenant_<slug>/branding/…`) so tenants can't collide on shared local
 * disk. Does NOT persist logo_url itself — the caller sets it via setBranding()
 * on Save, so upload + the rest of the appearance form commit together.
 */
/** What an upload is called in its error, so a favicon says "Favicon" (audit PW-05). */
const UPLOAD_LABEL = { logo: "Logo", logoAlt: "Alt logo", favicon: "Favicon" };

async function uploadLogo({ dataUrl, slug, field = "logo" }) {
  const label = UPLOAD_LABEL[field] || UPLOAD_LABEL.logo;
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) throw new AppError("BAD_IMAGE", "Expected a base64 image data URL", 400);
  const contentType = m[1].toLowerCase();
  const ext = LOGO_EXT[contentType];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", `${label}: use a PNG, JPEG, WebP, SVG or GIF image`, 400);

  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length > MAX_LOGO_BYTES) {
    throw new AppError("IMAGE_TOO_LARGE", `${label} must be 512 KB or smaller`, 413);
  }

  const key = `tenant_${slug}/branding/logo_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  // 'brand' profile: downscale and re-encode, but never touch the colours — a
  // tenant's logo green must come back the same green. See image-pipeline.
  const stored = await imagePipeline.storeImage(
    { buffer, mimetype: contentType, originalname: `logo.${ext}` },
    { key, profile: "brand" },
  );
  return { logoUrl: stored.public_url };
}

// ── Login screen editor (3.2) ──
const LOGIN_KEYS = {
  backgroundUrl: "background_url",
  headline: "headline",
  subtext: "subtext",
  layout: "layout",             // 'centered' | 'split'
  showLogo: "show_logo",         // boolean
  accentOverride: "accent_override",
};

async function getLogin(client) {
  const rows = await repo.getLogin(client);
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  const out = {};
  for (const [field, key] of Object.entries(LOGIN_KEYS)) out[field] = map[key] ?? null;
  return out;
}

async function setLogin(client, { actorId, ...fields }) {
  let changes = {};
  for (const field of Object.keys(LOGIN_KEYS)) {
    if (fields[field] !== undefined) changes[field] = fields[field];
  }
  if (changes.layout !== undefined && changes.layout !== null && !["centered", "split"].includes(changes.layout)) {
    throw new AppError("BAD_LAYOUT", "login.layout must be 'centered' or 'split'", 422);
  }
  changes = checkShape(brandingSchemas.login, changes, "BAD_LOGIN");
  const before = await getLogin(client);
  for (const [field, val] of Object.entries(changes)) {
    if (!LOGIN_KEYS[field]) continue;
    await repo.upsertLogin(client, LOGIN_KEYS[field], val, actorId);
  }
  const d = diff(before, changes);
  await audit(client, { actorUserId: actorId, action: "login.updated", moduleKey: "MOD-70", entityRef: "setting:login", before: d.before, after: d.after });
  return getLogin(client);
}

/** Store an uploaded login background (base64 data URL), namespaced per tenant.
 *  Does NOT persist background_url — the caller sets it via setLogin() on Save. */
/**
 * The marketing hero for /public.
 *
 * Same shape as `uploadLoginBackground` below — deliberately, because a second
 * way of accepting an image is a second way of getting it wrong — with two
 * differences.
 *
 * A LARGER CAP, because 512 KB is a login backdrop and this is the first thing a
 * visitor sees. Not much larger: the ceiling is the API's 2 MB JSON body limit
 * and base64 inflates by a third, so anything over ~1.4 MB could not arrive at
 * all. 1 MB is also the right answer on its own terms — a hero is the heaviest
 * thing on the page, and this app's whole payload budget is 128 KB for a reason.
 *
 * ITS OWN STORAGE SEGMENT, `site/`, added to the public allow-list in
 * shared/http/media-guard.js. Under `login/` it would have been served, but the
 * two would have been indistinguishable in the bucket a year from now.
 */
const MAX_HERO_BYTES = 1024 * 1024;

async function uploadSiteHero({ dataUrl, slug }) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) throw new AppError("BAD_IMAGE", "Expected a base64 image data URL", 400);
  const contentType = m[1].toLowerCase();
  const ext = LOGO_EXT[contentType];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", `Unsupported image type: ${contentType}`, 400);
  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length > MAX_HERO_BYTES) {
    throw new AppError("IMAGE_TOO_LARGE", "The hero image must be 1 MB or smaller", 413);
  }
  const key = `tenant_${slug}/site/hero_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  // 'photo': a hero IS photography, so auto-level and white balance are wanted
  // here — unlike the logo two functions up.
  const stored = await imagePipeline.storeImage(
    { buffer, mimetype: contentType, originalname: `hero.${ext}` },
    { key, profile: "photo" },
  );
  return { siteHeroUrl: stored.public_url };
}

async function uploadLoginBackground({ dataUrl, slug }) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) throw new AppError("BAD_IMAGE", "Expected a base64 image data URL", 400);
  const contentType = m[1].toLowerCase();
  const ext = LOGO_EXT[contentType];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", `Unsupported image type: ${contentType}`, 400);
  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length > MAX_LOGO_BYTES) {
    throw new AppError("IMAGE_TOO_LARGE", "Background must be 512 KB or smaller", 413);
  }
  const key = `tenant_${slug}/login/bg_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  const stored = await imagePipeline.storeImage(
    { buffer, mimetype: contentType, originalname: `bg.${ext}` },
    { key, profile: "photo" },
  );
  return { backgroundUrl: stored.public_url };
}

// ── Installed-app (PWA) design ──
//
// The tenant's *installed* identity: what the manifest advertises, what the
// home-screen icon looks like after the OS masks it, what the boot splash does,
// and the copy on the install / offline / update prompts. Same field→setting-key
// shape as KEYS above, same "only touch what was provided" write semantics.
//
// EVERY FIELD IS NULLABLE ON PURPOSE. null means "inherit", not "empty": an
// unset appName falls back to the brand name, an unset themeColor to the brand
// primary, an unset iconUrl to the brand logo. That is what lets a tenant
// configure Appearance once and get a coherent installed app for free, while
// still being able to override any single piece — a wide wordmark that works in
// the sidebar is usually the wrong home-screen icon, and this is where they
// part ways.
const PWA_KEYS = {
  // manifest identity
  appName: "app_name",
  shortName: "short_name",
  description: "description",
  display: "display",
  orientation: "orientation",
  themeColor: "theme_color",
  backgroundColor: "background_color",
  // icon source + transform (applied server-side by src/routes/pwa.js)
  iconUrl: "icon_url",
  iconBackground: "icon_background",
  iconPadding: "icon_padding",
  iconZoom: "icon_zoom",
  iconOffsetX: "icon_offset_x",
  iconOffsetY: "icon_offset_y",
  iconRadius: "icon_radius",
  maskableBackground: "maskable_background",
  maskablePadding: "maskable_padding",
  // boot splash
  splashEnabled: "splash_enabled",
  splashPreset: "splash_preset",
  splashDuration: "splash_duration",
  splashBackground: "splash_background",
  splashTagline: "splash_tagline",
  splashShowProgress: "splash_show_progress",
  // install prompt
  installEnabled: "install_enabled",
  installTitle: "install_title",
  installBody: "install_body",
  installIosBody: "install_ios_body",
  installButton: "install_button",
  // installed window title bar (window-controls-overlay)
  titlebarMode: "titlebar_mode",
  titlebarLight: "titlebar_light",
  titlebarDark: "titlebar_dark",
  titlebarImageUrl: "titlebar_image_url",
  titlebarImageOpacity: "titlebar_image_opacity",
  titlebarBlur: "titlebar_blur",
  // offline + update
  offlineText: "offline_text",
  offlineReadyText: "offline_ready_text",
  updateTitle: "update_title",
  updateBody: "update_body",
  updateButton: "update_button",
};

// The enums, ranges, caps, defaults and the fallback resolution itself live in
// @praxis/shared (pwa-design.js) because the CLIENT renders a preview of exactly
// what this module's values produce — see the note there.
const {
  PWA_ENUMS,
  PWA_RANGES,
  PWA_BOOLS,
  PWA_TEXT_MAX,
  PWA_TEXT_DEFAULT_MAX,
  PWA_DEFAULTS,
  effectivePwa,
  resolveTitlebar,
  clamp,
} = require("@praxis/shared").pwaDesign;

async function getPwa(client) {
  const rows = await repo.getPwa(client);
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  const out = {};
  for (const [field, key] of Object.entries(PWA_KEYS)) out[field] = map[key] ?? null;
  return out;
}

/**
 * Normalise one submitted PWA field. Returns the value to store, or throws for
 * the two things that are genuinely wrong rather than merely out of taste — an
 * unknown enum member (the frontend would have to switch on it) and a
 * non-numeric number.
 */
function normalisePwaField(field, val) {
  if (val === null || val === undefined || val === "") return null; // explicit "inherit"

  if (PWA_ENUMS[field]) {
    if (!PWA_ENUMS[field].includes(val)) {
      throw new AppError("BAD_PWA_VALUE", `${field} must be one of: ${PWA_ENUMS[field].join(", ")}`, 422);
    }
    return val;
  }
  if (PWA_RANGES[field]) {
    const n = Number(val);
    if (!Number.isFinite(n)) throw new AppError("BAD_PWA_VALUE", `${field} must be a number`, 422);
    return clamp(n, PWA_RANGES[field]);
  }
  if (PWA_BOOLS.includes(field)) return Boolean(val);

  // Free text (names, copy, colours, the icon URL). Trimmed and length-capped so
  // a paste accident can't put 4 KB into the manifest.
  const max = PWA_TEXT_MAX[field] ?? PWA_TEXT_DEFAULT_MAX;
  const s = String(val).trim().slice(0, max);
  return s || null;
}

async function setPwa(client, { actorId, ...fields }) {
  const changes = {};
  for (const field of Object.keys(PWA_KEYS)) {
    if (fields[field] !== undefined) changes[field] = normalisePwaField(field, fields[field]);
  }
  for (const [field, val] of Object.entries(changes)) {
    await repo.upsertPwa(client, PWA_KEYS[field], val, actorId);
  }
  await audit(client, {
    actorUserId: actorId,
    action: "pwa.updated",
    moduleKey: "MOD-70",
    entityRef: "setting:pwa",
    after: changes,
  });
  return getPwa(client);
}

/**
 * Store an uploaded app icon (base64 data URL). Written under the tenant's
 * existing PUBLIC `branding/` segment (media-guard.js) so it loads pre-auth like
 * the logo, and namespaced `tenant_<slug>/` so two tenants can never collide on
 * shared storage. Larger cap than the logo: the source wants to be ≥512px square
 * to survive being rendered at 512 for the splash.
 */
const MAX_ICON_BYTES = 2 * 1024 * 1024;

async function uploadAppIcon({ dataUrl, slug }) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) throw new AppError("BAD_IMAGE", "Expected a base64 image data URL", 400);
  const contentType = m[1].toLowerCase();
  const ext = LOGO_EXT[contentType];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", `Unsupported image type: ${contentType}`, 400);
  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length > MAX_ICON_BYTES) {
    throw new AppError("IMAGE_TOO_LARGE", "App icon must be 2 MB or smaller", 413);
  }
  const key = `tenant_${slug}/branding/appicon_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  // 'brand', for the same reason as the logo: the icon pipeline derives every
  // PWA/apple-touch PNG from this master, so a colour shift here propagates to
  // every installed home-screen icon.
  const stored = await imagePipeline.storeImage(
    { buffer, mimetype: contentType, originalname: `appicon.${ext}` },
    { key, profile: "brand" },
  );
  return { iconUrl: stored.public_url };
}

/**
 * Title-bar artwork (audit PW-04). It used to go through the app-icon upload,
 * whose 'brand' profile caps the longest edge at 1024 px, so a strip meant to be
 * about 1600 px wide came back shrunk and soft. Its own key prefix and the
 * 'photo' profile (2400 px): it is texture behind the bar, not a brand mark.
 */
async function uploadTitlebarImage({ dataUrl, slug }) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) throw new AppError("BAD_IMAGE", "Expected a base64 image data URL", 400);
  const contentType = m[1].toLowerCase();
  const ext = LOGO_EXT[contentType];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", "Title bar image: use a PNG, JPEG, WebP, SVG or GIF image", 400);
  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length > MAX_ICON_BYTES) {
    throw new AppError("IMAGE_TOO_LARGE", "Title bar image must be 2 MB or smaller", 413);
  }
  const key = `tenant_${slug}/branding/titlebar_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  const stored = await imagePipeline.storeImage(
    { buffer, mimetype: contentType, originalname: `titlebar.${ext}` },
    { key, profile: "photo" },
  );
  return { titlebarImageUrl: stored.public_url };
}

module.exports = {
  uploadTitlebarImage,
  getBranding,
  getBrandingWithin,
  PUBLIC_READ_TIMEOUT_MS,
  setBranding,
  uploadLogo,
  getLogin,
  setLogin,
  uploadLoginBackground,
  uploadSiteHero,
  getPwa,
  setPwa,
  uploadAppIcon,
  effectivePwa,
  resolveTitlebar,
  PWA_KEYS,
  PWA_ENUMS,
  PWA_RANGES,
  PWA_DEFAULTS,
};
