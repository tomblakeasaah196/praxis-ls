/**
 * Zod validators for the platform (company dashboard) API.
 */
"use strict";

const { z } = require("zod");
const { paperLanguages } = require("@praxis/shared");
const { AppError } = require("../../utils/errors");

const slug = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,40}$/, "lowercase [a-z0-9_], starts with a letter");
const onoff = z.enum(["on", "off"]);
/** English, French or both: a company with no language at all prints nothing, and has no website. */
const languages = z.array(z.enum(paperLanguages.PAPER_LANGUAGES)).min(1, "Choose at least one language").max(2);

/**
 * A staff profile: what a person does and how to reach them (0131).
 *
 * Every field may be cleared, and a blank one IS a clear: the form sends what
 * is in the box, and "" stored as a job title would print an empty line under
 * the person's name. The limits are the migration's CHECK, and the console's
 * copy of them (platform-console/src/lib/profile.ts PROFILE_LIMITS) is held to
 * these by tests/unit/platform-user-profile.test.js.
 */
const PROFILE_LIMITS = Object.freeze({
  JOB_TITLE_MAX: 80,
  PHONE_MAX: 32,
  ADDRESS_MAX: 300,
  TIME_ZONE_MAX: 64,
});
const blankToNull = (v) => (typeof v === "string" && v.trim() === "" ? null : v);
const profileText = (max) => z.preprocess(blankToNull, z.string().trim().max(max).nullable()).optional();
// Digits with the separators people actually type: +237 6 99 00 00 00, (0)20 ...
const PHONE = /^\+?[0-9(][0-9 ().-]{4,30}$/;
const phoneNumber = z
  .preprocess(
    blankToNull,
    z.string().trim().max(PROFILE_LIMITS.PHONE_MAX)
      .regex(PHONE, "use digits, spaces and an optional leading +")
      .nullable(),
  )
  .optional();
/** An IANA zone the runtime knows ("Africa/Douala"), so it can format a time in it. */
function isTimeZone(v) {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}
const timeZone = z
  .preprocess(
    blankToNull,
    z.string().trim().max(PROFILE_LIMITS.TIME_ZONE_MAX)
      .refine(isTimeZone, "choose a time zone from the list")
      .nullable(),
  )
  .optional();
const profileFields = {
  job_title: profileText(PROFILE_LIMITS.JOB_TITLE_MAX),
  phone: phoneNumber,
  whatsapp: phoneNumber,
  address: profileText(PROFILE_LIMITS.ADDRESS_MAX),
  time_zone: timeZone,
};

/**
 * SEC H6. Platform users and tenant admins were validated as
 * `z.string().min(8)` — no complexity, no breach check — while staff app_user
 * paths have always gone through the real policy.
 *
 * The weakness was inverted relative to privilege: a platform user administers
 * EVERY tenant on the deployment, and a tenant admin created through
 * `POST /tenants/:slug/admin` typically receives the CEO role. Both could hold
 * "password" or "12345678". Combined with the absence of platform-tier 2FA,
 * guessing one was a matter of throughput.
 *
 * This mirrors the SYNCHRONOUS half of shared/security/password-policy so the
 * caller gets an immediate, specific error. The asynchronous half — the HIBP
 * breach check and the email-local-part rule — cannot live in a zod schema and
 * is applied in the services (users.service, provisioning.service). Both halves
 * are needed: this one alone would let a breached-but-complex password through.
 */
// The length comes from the policy itself. It was a literal 12 here, so when
// the policy moved to 8 (3 Dec 2026, #672) the console's New User and Set
// Password forms accepted an 8-character password and this refused it:
// "VALIDATION_ERROR: password" in Faults, twice the same evening.
const { MIN_LENGTH: PASSWORD_MIN } = require("../../shared/security/password-policy");
const strongPassword = z
  .string()
  .min(PASSWORD_MIN, `at least ${PASSWORD_MIN} characters`)
  .regex(/[a-z]/, "a lowercase letter")
  .regex(/[A-Z]/, "an uppercase letter")
  .regex(/[0-9]/, "a number")
  .regex(/[^A-Za-z0-9]/, "a symbol");

/**
 * A Quick PIN: exactly four digits, the tenant app's length (owner, 3 Dec 2026).
 * WHICH four digits are refused (1234, 1111 ...) is the shared rule in
 * packages/shared/rules/quick-pin.js, applied by quick-pin.service, and the
 * console's copy of it is held to that file by
 * platform-console/src/lib/quick-pin.test.ts.
 */
const QUICK_PIN = /^\d{4}$/;
const quickPinValue = z.string().regex(QUICK_PIN, "exactly 4 digits");

const schemas = {
  login: z.object({
    email: z.string().trim().email(),
    password: z.string().min(1),
  }),
  pinLogin: z.object({
    email: z.string().trim().email(),
    pin: quickPinValue,
  }),
  // Setting or changing a PIN always asks for the current password.
  pinSet: z.object({
    pin: quickPinValue,
    current_password: z.string().min(1).max(512),
  }).strict(),
  refresh: z.object({ refresh_token: z.string().min(1) }),
  provision: z.object({
    slug,
    name: z.string().min(2),
    plan: z.string().default("full"),
    subdomain: z.string().optional(),
  }),
  plan: z.object({ plan: z.string().min(1) }),
  admin: z.object({
    email: z.string().trim().email(),
    name: z.string().optional(),
    password: strongPassword,
    role: z.string().optional(),
  }),
  feature: z.object({ state: onoff }),
  capacity: z.object({ tier: z.enum(["S", "M", "L", "XL"]) }),
  // 0 = never auto-wipe (0102). `.positive()` here was the last thing keeping
  // the scheduler's own documented opt-out unreachable.
  sandbox: z.object({ days: z.number().int().min(0).max(365) }),
  // LAN-01, LAN-03: what is sent is what changed; the rest is left.
  languages: z.object({
    papers: z.object(Object.fromEntries(paperLanguages.PAPER_FAMILIES.map((f) => [f, languages.optional()]))).strict().default({}),
    website: languages.optional(),
  }).strict().refine((v) => v.website || Object.values(v.papers).some(Boolean), { message: "Name a family of papers, or the website", path: ["papers"] }),
  // A tenant's additional hosts. `surface` says what the host serves — 'public'
  // is a domain their own clients visit, and must never answer with the staff
  // workspace. The hostname itself is validated in tenants.service, which is
  // also where the platform hosts are refused; doing it there keeps one answer
  // for both the add and the update path.
  domainAdd: z.object({
    host: z.string().trim().min(3).max(253),
    surface: z.enum(["erp", "public"]).default("public"),
  }),
  domainRemove: z.object({
    host: z.string().trim().min(3).max(253),
  }),
  domainSurface: z.object({
    host: z.string().trim().min(3).max(253),
    surface: z.enum(["erp", "public"]),
  }),
  // Shape only. WHICH prefixes are refused lives in shared/http/public-web-paths.js,
  // beside the route table it has to agree with — duplicating that list here
  // would produce the copy that never gets updated.
  domainBase: z.object({
    host: z.string().trim().min(3).max(253),
    base: z.string().trim().min(1).max(32),
  }),
  ticketStatus: z.object({
    status: z.enum(["NEW", "TRIAGED", "IN_PROGRESS", "SHIPPED", "DECLINED"]),
  }),
  // A Praxis reply to a tenant ticket (0105). `internal` marks the
  // never-shown-to-tenant note; the tenant API has no such flag at all.
  ticketReply: z.object({
    body: z.string().trim().min(1).max(5000),
    internal: z.boolean().optional().default(false),
    attachment_ids: z.array(z.string().guid()).max(5).optional().default([]),
  }),
  // Platform users
  userCreate: z.object({
    email: z.string().trim().email(),
    full_name: z.string().optional(),
    password: strongPassword,
    role: z.string().optional(),
  }),
  userUpdate: z.object({
    full_name: z.string().optional(),
    role: z.string().optional(),
    is_active: z.boolean().optional(),
    ...profileFields,
  }),
  // A person's own profile. No role, no is_active: what they may change about
  // themselves is what they do and how to reach them, never what they can do.
  myProfile: z.object({
    full_name: z.string().trim().min(1).max(120).optional(),
    ...profileFields,
  }).strict(),
  userPassword: z.object({ password: strongPassword }),
  // Plans
  planCreate: z.object({
    code: z.string().min(2),
    name: z.string().min(2),
    price_setup_xaf: z.number().nonnegative().optional(),
    price_yearly_xaf: z.number().nonnegative().optional(),
  }),
  planUpdate: z.object({
    name: z.string().min(2).optional(),
    price_setup_xaf: z.number().nonnegative().optional(),
    price_yearly_xaf: z.number().nonnegative().optional(),
  }),
  planFeatures: z.object({
    features: z.array(z.object({ feature_key: z.string().min(1), included: z.boolean() })),
  }),
  planDelete: z.object({ replacement: z.string().optional() }),
  // RBAC roles
  roleCreate: z.object({
    code: z.string().min(2),
    name: z.string().min(2),
    capabilities: z.array(z.string()).optional(),
  }),
  rolePerms: z.object({ capabilities: z.array(z.string()) }),
  platformSetting: z.object({
    value: z.record(z.string(), z.any()).optional(),
    secret: z.string().min(1).max(4000).optional(),
  }),
  vapidGenerate: z.object({ subject: z.string().min(3).optional() }),
  // `null` CLEARS a column (all four are nullable on ai_vendor_credential):
  // an emptied model falls back to `default_model`, an emptied endpoint to the
  // deploy's env config. Absent leaves the column alone, so without null the
  // console could not clear either one: a blank was sent as absent and the old
  // value came back on the next open.
  aiVendorSet: z.object({
    api_key: z.string().min(1).optional(),
    display_name: z.string().nullable().optional(),
    endpoint_url: z.string().nullable().optional(),
    default_model: z.string().nullable().optional(),
    current_model: z.string().nullable().optional(),
    is_active: z.boolean().optional(),
  }),
};

/**
 * API F-15/F-16. `POST /settings/:section/:key/test` and
 * `POST /ai-vendors/:vendor/test` take their entire input from PATH parameters
 * and validated none of it. Both are `settings.write`-tier actions that send a
 * stored credential to a live third-party provider, so the segment decides
 * which secret leaves the building.
 *
 * The id guard the module loader installs does not help here: these are not
 * `:id`, and they are legitimately text. They need a shape of their own.
 */
const PARAM_SCHEMAS = {
  settingTest: z.object({
    section: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/i, "invalid settings section"),
    key: z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/i, "invalid settings key"),
  }),
  aiVendorTest: z.object({
    vendor: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/i, "invalid vendor"),
  }),
  // `PUT /ai-vendors/:vendor/chat-primary` — same segment, same shape. Which
  // vendors may actually BE primary is the service's rule (CHAT_VENDORS), not
  // a path regex; this only keeps the segment a plausible vendor id.
  aiVendorChatPrimary: z.object({
    vendor: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/i, "invalid vendor"),
  }),
};

const validateParams = (schemaKey) => (req, _res, next) => {
  const parsed = PARAM_SCHEMAS[schemaKey].safeParse(req.params);
  if (!parsed.success) {
    return next(
      new AppError("VALIDATION_ERROR", "Invalid path parameters", 422, parsed.error.flatten().fieldErrors),
    );
  }
  return next();
};

const validate = (schemaKey) => (req, _res, next) => {
  const parsed = schemas[schemaKey].safeParse(req.body);
  if (!parsed.success) {
    return next(
      new AppError(
        "VALIDATION_ERROR",
        "Invalid request body",
        422,
        parsed.error.flatten().fieldErrors,
      ),
    );
  }
  req.body = parsed.data;
  return next();
};

module.exports = { validate, validateParams, schemas, PROFILE_LIMITS, QUICK_PIN };
