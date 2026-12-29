/**
 * Platform (company dashboard) HTTP controller — thin: delegate to the services.
 */
"use strict";

const tenants = require("../../services/platform/tenants.service");
const provisioning = require("../../services/platform/provisioning.service");
const tenantLanguages = require("../../services/platform/tenant-languages.service");
const companyWallSwitch = require("../../services/platform/company-wall-switch.service");
const platformAuthService = require("../../services/platform/auth.service");
const quickPin = require("../../services/platform/quick-pin.service");
const support = require("../../services/platform/support.service");
const users = require("../../services/platform/users.service");
const plans = require("../../services/platform/plans.service");
const roles = require("../../services/platform/roles.service");
const { CAP_CATALOGUE } = require("../../middleware/platform-auth");
const platformSettings = require("../../services/platform/settings.service");
const aiVendors = require("../../services/platform/ai-vendor.service");
const storage = require("../../services/storage.service");
const geoapify = require("../../services/geoapify.service");
const { asyncHandler } = require("../../utils/errors");

const actor = (req) =>
  req.platformUser ? req.platformUser.platform_user_id : null;

const login = asyncHandler(async (req, res) => {
  const result = await platformAuthService.login({
    email: req.body.email,
    password: req.body.password,
  });
  res.json({ data: result });
});

const refresh = asyncHandler(async (req, res) => {
  const result = await platformAuthService.refresh({
    refreshToken: req.body.refresh_token,
  });
  res.json({ data: result });
});

// ── Quick PIN (0132): sign in with the email and four digits, from any device ──
const pinLogin = asyncHandler(async (req, res) => {
  const result = await quickPin.pinLogin({
    email: req.body.email,
    pin: req.body.pin,
    ip: req.ip || null,
    userAgent: req.get("user-agent") || null,
  });
  res.json({ data: result });
});
// Your own PIN only: every handler reads the caller's id, never one from the
// request (SELF_SCOPED in tests/unit/platform-capability-coverage.test.js).
const myPinStatus = asyncHandler(async (req, res) =>
  res.json({ data: await quickPin.getStatus(actor(req)) }),
);
const myPinSet = asyncHandler(async (req, res) =>
  res.json({
    data: await quickPin.setPin(actor(req), {
      pin: req.body.pin,
      currentPassword: req.body.current_password,
      ip: req.ip || null,
    }),
  }),
);
const myPinRemove = asyncHandler(async (req, res) =>
  res.json({ data: await quickPin.removePin(actor(req), { ip: req.ip || null }) }),
);

// Who is signed in: the console restores its user from here when a window has a
// token but lost the person beside it (platformAuthService.whoAmI).
const me = asyncHandler(async (req, res) => {
  res.json({ data: await platformAuthService.whoAmI(req.platformUser) });
});

const listModules = asyncHandler(async (_req, res) =>
  res.json({ data: await tenants.listModules() }),
);
const listFeatures = asyncHandler(async (_req, res) =>
  res.json({ data: await tenants.listFeatures() }),
);
const listPlans = asyncHandler(async (_req, res) =>
  res.json({ data: await plans.list() }),
);

// ── Capability catalogue + RBAC roles (permission matrix) ──
const capsCatalogue = asyncHandler(async (_req, res) => res.json({ data: CAP_CATALOGUE }));
const rolesList = asyncHandler(async (_req, res) => res.json({ data: await roles.list() }));
const roleCreate = asyncHandler(async (req, res) =>
  res.status(201).json({ data: await roles.create({ code: req.body.code, name: req.body.name, capabilities: req.body.capabilities }) }),
);
const roleSetPermissions = asyncHandler(async (req, res) =>
  res.json({ data: await roles.setPermissions(req.params.id, req.body.capabilities) }),
);
const roleDelete = asyncHandler(async (req, res) =>
  res.json({ data: await roles.remove(req.params.id) }),
);

// ── Platform users ──
const usersList = asyncHandler(async (_req, res) => res.json({ data: await users.list() }));
const userCreate = asyncHandler(async (req, res) =>
  res.status(201).json({ data: await users.create({ email: req.body.email, fullName: req.body.full_name, password: req.body.password, role: req.body.role }) }),
);
const userUpdate = asyncHandler(async (req, res) =>
  res.json({
    data: await users.update(req.params.id, {
      fullName: req.body.full_name,
      role: req.body.role,
      isActive: req.body.is_active,
      profile: users.pickProfile(req.body),
      actorId: actor(req),
    }),
  }),
);

// ── Staff profiles (0131): photo, job title and contact details ──
// Your own profile needs no capability: anyone signed in may say what they do
// and how to reach them. Someone else's goes through /users/:id (users.write).
const myProfile = asyncHandler(async (req, res) =>
  res.json({ data: await users.get(actor(req)) }),
);
const myProfileUpdate = asyncHandler(async (req, res) =>
  res.json({ data: await users.updateProfile(actor(req), req.body) }),
);
const myAvatarSet = asyncHandler(async (req, res) =>
  res.json({ data: await users.setAvatar(actor(req), req.file, actor(req)) }),
);
const myAvatarClear = asyncHandler(async (req, res) =>
  res.json({ data: await users.clearAvatar(actor(req), actor(req)) }),
);
const userAvatarSet = asyncHandler(async (req, res) =>
  res.json({ data: await users.setAvatar(req.params.id, req.file, actor(req)) }),
);
const userAvatarClear = asyncHandler(async (req, res) =>
  res.json({ data: await users.clearAvatar(req.params.id, actor(req)) }),
);
/** One person's photo bytes. */
async function sendAvatar(res, id) {
  const { buffer, mime } = await users.avatarBytes(id);
  res.set("Content-Type", mime);
  // The URL carries ?v=<avatar_updated_at>, so a new photo is a new URL and
  // the old one may be kept for a day.
  res.set("Cache-Control", "private, max-age=86400");
  res.set("X-Content-Type-Options", "nosniff");
  res.send(buffer);
}
const userAvatarBytes = asyncHandler(async (req, res) => sendAvatar(res, req.params.id));
const myAvatarBytes = asyncHandler(async (req, res) => sendAvatar(res, actor(req)));
const userSetPassword = asyncHandler(async (req, res) =>
  res.json({ data: await users.setPassword(req.params.id, req.body.password) }),
);
const userDelete = asyncHandler(async (req, res) =>
  res.json({ data: await users.remove(req.params.id, actor(req)) }),
);

// ── Plans (write + feature matrix) ──
const planCreate = asyncHandler(async (req, res) =>
  res.status(201).json({ data: await plans.create({ code: req.body.code, name: req.body.name, priceSetupXaf: req.body.price_setup_xaf, priceYearlyXaf: req.body.price_yearly_xaf }, actor(req)) }),
);
const planUpdate = asyncHandler(async (req, res) =>
  res.json({ data: await plans.update(req.params.id, { name: req.body.name, priceSetupXaf: req.body.price_setup_xaf, priceYearlyXaf: req.body.price_yearly_xaf }, actor(req)) }),
);
const planFeatures = asyncHandler(async (req, res) => res.json({ data: await plans.features(req.params.id) }));
const planSetFeatures = asyncHandler(async (req, res) =>
  res.json({ data: await plans.setFeatures(req.params.id, req.body.features, actor(req)) }),
);
const planDelete = asyncHandler(async (req, res) =>
  res.json({ data: await plans.remove(req.params.id, req.body.replacement, actor(req)) }),
);

const list = asyncHandler(async (_req, res) =>
  res.json({ data: await tenants.list() }),
);
const audit = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.recentAudit({ slug: req.query.tenant, limit: req.query.limit }),
  }),
);
const get = asyncHandler(async (req, res) =>
  res.json({ data: await tenants.get(req.params.slug) }),
);
const provision = asyncHandler(async (req, res) =>
  res.status(201).json({
    data: await provisioning.provisionTenant({
      ...req.body,
      actorId: actor(req),
    }),
  }),
);

const createAdmin = asyncHandler(async (req, res) =>
  res.status(201).json({
    data: await provisioning.createAdmin({
      slug: req.params.slug,
      email: req.body.email,
      name: req.body.name,
      password: req.body.password,
      role: req.body.role,
      actorId: actor(req),
    }),
  }),
);

const suspend = asyncHandler(async (req, res) =>
  res.json({ data: await tenants.suspend(req.params.slug, actor(req)) }),
);
const resume = asyncHandler(async (req, res) =>
  res.json({ data: await tenants.resume(req.params.slug, actor(req)) }),
);
const goLive = asyncHandler(async (req, res) =>
  res.json({ data: await tenants.goLive(req.params.slug, actor(req)) }),
);
const setPlan = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.setPlan(req.params.slug, req.body.plan, actor(req)),
  }),
);
const setCapacity = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.setCapacity(req.params.slug, req.body.tier, actor(req)),
  }),
);
const languages = asyncHandler(async (req, res) =>
  res.json({ data: await tenantLanguages.get(req.params.slug) }),
);
const setLanguages = asyncHandler(async (req, res) =>
  res.json({
    data: await tenantLanguages.set(req.params.slug, req.body, actor(req)),
  }),
);
const addDomain = asyncHandler(async (req, res) =>
  res.status(201).json({
    data: await tenants.addDomain(req.params.slug, req.body, actor(req)),
  }),
);

const removeDomain = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.removeDomain(req.params.slug, req.body, actor(req)),
  }),
);

const setDomainSurface = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.setDomainSurface(req.params.slug, req.body, actor(req)),
  }),
);

const setDomainBase = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.setDomainBase(req.params.slug, req.body, actor(req)),
  }),
);

/**
 * Read-only: is each registered host actually pointing at us?
 *
 * A GET because it changes nothing — the console calls it on open and behind a
 * Check button, and a re-check must be as cheap and as safe to repeat as a
 * refresh.
 */
const domainDns = asyncHandler(async (req, res) =>
  res.json({ data: await tenants.checkDomainDns(req.params.slug) }),
);

const setSandbox = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.setSandboxInterval(
      req.params.slug,
      req.body.days,
      actor(req),
    ),
  }),
);

// The actor and the IP are passed so the `sandbox.wiped` audit row can name a
// person. A console wipe is the one path where "who" is knowable, and it is the
// path an operator will be asked about after a tenant loses sandbox data.
const wipeSandbox = asyncHandler(async (req, res) =>
  res.json({
    data: await provisioning.wipeSandbox({
      slug: req.params.slug,
      actorId: actor(req),
      source: "console",
      ip: req.ip || null,
    }),
  }),
);
const seedSandboxDemo = asyncHandler(async (req, res) =>
  res.json({ data: await provisioning.seedSandboxDemo({ slug: req.params.slug }) }),
);
const migrate = asyncHandler(async (req, res) =>
  res.json({ data: await provisioning.migrateTenant(req.params.slug) }),
);

const features = asyncHandler(async (req, res) =>
  res.json({ data: await tenants.resolvedFeatures(req.params.slug) }),
);
const companyWall = asyncHandler(async (req, res) =>
  res.json({ data: await companyWallSwitch.preview(req.params.slug) }),
);
const setFeature = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.setFeature(
      req.params.slug,
      req.params.featureKey,
      req.body.state,
      actor(req),
    ),
  }),
);
const clearFeature = asyncHandler(async (req, res) =>
  res.json({
    data: await tenants.clearFeatureOverride(
      req.params.slug,
      req.params.featureKey,
      actor(req),
    ),
  }),
);

const supportList = asyncHandler(async (req, res) =>
  res.json({
    data: await support.list({
      status: req.query.status,
      kind: req.query.kind,
      tenant: req.query.tenant,
      limit: req.query.limit,
    }),
  }),
);
const supportGet = asyncHandler(async (req, res) =>
  res.json({ data: await support.get(req.params.id) }),
);
const supportSetStatus = asyncHandler(async (req, res) =>
  res.json({ data: await support.setStatus(req.params.id, req.body.status, actor(req)) }),
);
// The console ANSWERS (0105): a reply in the thread, an internal-only note, or
// a screenshot attached to the ticket for the tenant to see. A public reply
// also notifies the raiser — in-app, email, push — from the service.
//
// THE FLAG IS RENAMED HERE, DELIBERATELY AND EXPLICITLY. The wire (and the Zod
// schema) says `internal` and `attachment_ids`; the service reads `isInternal`
// and `attachmentIds`. Spreading `req.body` looks like it carries them and does
// not: Zod strips unknown keys, so the service fell back to its
// `isInternal = false` default on EVERY reply. An operator ticking "internal
// note" — "broker says red channel, don't tell the tenant yet" — wrote a PUBLIC
// row and then notified the tenant by in-app, email and push, while the console
// said "Internal note added". Never re-spread `req.body` into this call.
const supportReply = asyncHandler(async (req, res) =>
  res.status(201).json({
    data: await support.reply(
      req.params.id,
      {
        body: req.body.body,
        isInternal: req.body.internal === true,
        attachmentIds: req.body.attachment_ids || [],
        authorLabel: req.platformUser ? req.platformUser.full_name || req.platformUser.email : null,
      },
      actor(req),
    ),
  }),
);
const supportUploadAttachment = asyncHandler(async (req, res) =>
  res.status(201).json({
    data: await support.uploadAttachment(
      req.params.id,
      req.file,
      req.platformUser ? req.platformUser.email : null,
    ),
  }),
);
const supportAttachmentBytes = asyncHandler(async (req, res) => {
  const { buffer, mime, name } = await support.attachmentBytes(req.params.id);
  res.set("Content-Type", mime);
  res.set("Content-Disposition", `inline; filename="${String(name).replace(/"/g, "")}"`);
  res.set("Cache-Control", "private, max-age=3600");
  res.send(buffer);
});

// ── Deploy-wide integration settings (S3 / Geoapify / VAPID) ──
const settingsList = asyncHandler(async (_req, res) =>
  res.json({ data: await platformSettings.list() }),
);
const settingGet = asyncHandler(async (req, res) =>
  res.json({ data: await platformSettings.get(req.params.section, req.params.key) }),
);
const settingPut = asyncHandler(async (req, res) => {
  const data = await platformSettings.put({
    section: req.params.section,
    key: req.params.key,
    value: req.body.value || {},
    secret: req.body.secret,
    actor: actor(req),
  });
  // Deploy-wide creds are cached in their service singletons — drop the cache so
  // a newly saved key takes effect without an API restart.
  //
  // Geoapify was MISSING here (fixed 2026-08-01) while storage was handled. Its
  // service memoises the resolved key in a module-level `_key`, and caches the
  // *absence* of one as null — so on a deploy that had never had a key, saving
  // one in the console appeared to do nothing until someone restarted the API.
  if (req.params.section === "storage" && typeof storage.resetCache === "function") storage.resetCache();
  if (req.params.section === "geocoding" && typeof geoapify.resetCache === "function") geoapify.resetCache();
  res.json({ data });
});
const settingTest = asyncHandler(async (req, res) =>
  res.json({ data: await platformSettings.test(req.params.section, req.params.key) }),
);
/**
 * The relay as it actually stands: what the API advertises, and what coturn
 * was started with.
 *
 * Both halves in one response on purpose. The console's job here is not only
 * to edit the settable half — it is to show an operator the whole relay
 * WITHOUT an SSH session, including the parts they cannot change from there.
 * Splitting it would leave the read-only half invisible, which is how a
 * deployment ends up advertising a TLS port nothing is listening on.
 *
 * No secret, in either half: `secret_set` says whether the host has one.
 */
const turnEffective = asyncHandler(async (_req, res) => {
  const runtime = require("../../services/platform/runtime-config.service");
  const relay = await runtime.turn();
  res.json({
    data: {
      // Settable here — the API is their only reader.
      editable: {
        host: relay.host,
        port_tcp: relay.portTcp,
        transports: relay.transports,
        stun_urls: relay.stunUrls,
      },
      // Read-only: coturn reads these from the host at start, so a value set
      // here would report success and change nothing.
      host_owned: runtime.turnHostOwned(),
      configured: relay.configured,
      source: relay.source,
      // Where the shared secret comes from, and whether a rotation's overlap
      // is still open. Never the secret itself.
      secret: await require("../../modules/smartcomm/smartcomm.turn.secret.service").status(),
    },
  });
});

/**
 * Rotate the relay's shared secret.
 *
 * The old secret stays valid for one call's length, so nothing in progress
 * loses its relay — see smartcomm.turn.secret.service.js for why the Redis
 * write happens before the vault write. Refused with 409 unless the
 * deployment has opted in, because in `env` mode coturn holds a static
 * secret this cannot reach and rotating would break every call.
 */
const turnRotate = asyncHandler(async (req, res) => {
  const secrets = require("../../modules/smartcomm/smartcomm.turn.secret.service");
  res.json({ data: await secrets.rotate({ actor: actor(req) }) });
});

const vapidGenerate = asyncHandler(async (req, res) =>
  res.json({ data: await platformSettings.generateVapid({ subject: req.body.subject, actor: actor(req) }) }),
);

// ── Deploy-wide AI vendor keys (shared across all tenants) ──
const aiVendorsList = asyncHandler(async (_req, res) => res.json({ data: await aiVendors.list() }));
const aiVendorSet = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const patch = {};
  for (const k of ["display_name", "endpoint_url", "default_model", "current_model", "is_active"]) if (b[k] !== undefined) patch[k] = b[k];
  const data = await aiVendors.set({ vendor: req.params.vendor, apiKey: b.api_key || null, patch, actorId: actor(req) });
  res.json({ data });
});
const aiVendorTest = asyncHandler(async (req, res) => res.json({ data: await aiVendors.test(req.params.vendor) }));
// Takes effect on the next chat turn on every API instance: the runtime reads
// the flag per call (`llm.service.resolveChain`), so there is no cache to
// reset here — unlike the storage/geocoding settings above.
const aiVendorSetChatPrimary = asyncHandler(async (req, res) => {
  const data = await aiVendors.setChatPrimary({ vendor: req.params.vendor, actorId: actor(req) });
  res.json({ data });
});

// Calls audit N3: does the configured Gemini model still exist at Google?
const aiGeminiModelCheck = asyncHandler(async (req, res) => res.json({
  data: await require("../../services/ai/gemini-model-check.service").checkGeminiModel({ force: req.query.refresh === "1" }),
}));
// Meeting 6, F7: the model the AI-suggested dictionary posting chose for
// itself — read-only; nothing here sets it.
const aiDictionaryPostingModel = asyncHandler(async (req, res) => res.json({
  data: await require("../../services/ai/dictionary-posting/model.service").postingModel({ force: req.query.refresh === "1" }),
}));

module.exports = {
  login,
  refresh,
  pinLogin,
  myPinStatus,
  myPinSet,
  myPinRemove,
  me,
  listModules,
  listFeatures,
  domainDns,
  listPlans,
  list,
  audit,
  get,
  provision,
  createAdmin,
  suspend,
  resume,
  goLive,
  setPlan,
  setCapacity,
  languages,
  setLanguages,
  addDomain,
  removeDomain,
  setDomainSurface,
  setDomainBase,
  setSandbox,
  wipeSandbox,
  seedSandboxDemo,
  migrate,
  features,
  companyWall,
  setFeature,
  clearFeature,
  supportList,
  supportGet,
  supportSetStatus,
  supportReply,
  supportUploadAttachment,
  supportAttachmentBytes,
  capsCatalogue,
  rolesList,
  roleCreate,
  roleSetPermissions,
  roleDelete,
  usersList,
  userCreate,
  userUpdate,
  myProfile,
  myProfileUpdate,
  myAvatarSet,
  myAvatarBytes,
  myAvatarClear,
  userAvatarSet,
  userAvatarClear,
  userAvatarBytes,
  userSetPassword,
  userDelete,
  planCreate,
  planUpdate,
  planFeatures,
  planSetFeatures,
  planDelete,
  settingsList,
  settingGet,
  settingPut,
  settingTest,
  turnEffective,
  turnRotate,
  vapidGenerate,
  aiVendorsList,
  aiVendorSet,
  aiVendorTest,
  aiVendorSetChatPrimary,
  aiGeminiModelCheck,
  aiDictionaryPostingModel,
};
