/**
 * Platform (company dashboard) routes — mounted at /api/platform.
 * Praxis-only: platformAuth authenticates, then each route is gated on a
 * capability from the RBAC permission matrix (requireCap). Root Admin bypasses
 * the checks. This is where the dashboard "toggles the controls" wired to the
 * DB provisioning services.
 */
"use strict";

const express = require("express");
const c = require("./platform.controller");
const { validate, validateParams } = require("./platform.validator");
const { platformAuth, requireCap } = require("../../middleware/platform-auth");
const { singleFile } = require("../../shared/http/upload.middleware");
// SEC-C3, 2026-08-04. The platform tier is the highest-privilege login in the
// product — it reaches tenant provisioning, the credential store and God Mode —
// and it had no rate limiting at all. It also has no session store, no
// revocation and no 2FA (SEC-M6), so guessing here is the whole attack.
const { loginLimiter, refreshLimiter, changePasswordLimiter } = require("../../shared/http/rate-limit");

const router = express.Router();

// Public — this is how a platform token is obtained in the first place.
router.post("/auth/login", loginLimiter, validate("login"), c.login);
router.post("/auth/refresh", refreshLimiter, validate("refresh"), c.refresh);
// Quick PIN sign-in (0132): the email and four digits instead of the password.
// The SAME limiter instance as /auth/login, so a password guess and a PIN guess
// from one address spend one budget of failures between them.
router.post("/auth/pin/login", loginLimiter, validate("pinLogin"), c.pinLogin);

// The ops server's backup channel (doc/OPS_PLATFORM_PLAN.md decision 5). A
// server, not a console user, so it sits before platformAuth and checks its
// own token (derived from the backup key) on every route.
router.use("/backup-agent", require("./ops/backup-agent.routes"));

// The tenant CEO's answer to a purge request (PRG-04). Public: the CEO has no
// console account, and the 72-hour single-use token in the emailed link is the
// credential. Before platformAuth for the same reason as the backup agent.
router.use("/", require("./purge/purge.routes").publicRouter);

router.use(platformAuth);

// Error Command Center (doc/PROMPT_ErrorMonitor_Module.md). Its own router
// because the feature owns 18 routes across three capability tiers, and folding
// them into this file would double its length. Mounted after platformAuth, so
// every route inside already has req.platformUser + req.platformCaps.
router.use("/", require("./errors/errors.routes"));

// Kaizen ops (doc/INFRASTRUCTURE_PLAN.md §3) — fleet health, backup freshness
// and the run log, restore drills, uptime, maintenance windows. Its own router
// for the same reason as the Error Command Center: 23 routes across three
// capability tiers, and the jobs that write these tables all shipped before
// anything could read them.
router.use("/", require("./ops/ops.routes"));

// Monitoring (doc/OPS_PLATFORM_PLAN.md PR 2): Status, Performance, targets,
// the brief and a test alert. Its own router beside ops, under the same caps.
router.use("/", require("./monitoring/monitoring.routes"));

// Email Deliverability (SET-04, 10/12/2026): every tenant's sending domains,
// their history and Check Now. Moved here from the tenant's Settings; the
// tenant has no deliverability screen, API or notification any more.
router.use("/", require("./deliverability/deliverability.routes"));

// The Help Center's video library (doc/HELP_CENTER.md §7): upload in pieces,
// publish, unpublish, remove, preview. Its routes live with the help module,
// each behind help.read or help.write (migration 0135).
router.use("/help-videos", require("../help/help-video.routes").platformRouter);

// The Learning library's shared texts (0153, doc/DOCUMENT_LIBRARY.md §12): laws
// and codes every company reads. Its routes live with the tenant's own half,
// each behind reference.read or reference.write.
router.use("/reference-library", require("../vault/reference/reference.routes").platformRouter);

// Feature Feedback (0149, 21/12/2026): short questionnaires about one feature,
// drafted with AI, sent to organisations and people, answered on their Support
// & Feedback page. Under support.read and support.write.
router.use("/feedback", require("./feedback/feedback.routes"));

// The purge console (PRG-01 to PRG-04, doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md
// §3.5): Praxis deletes a tenant's LIVE records on the tenant CEO's written yes.
// Its own router: fourteen routes under purge.read and purge.run.
router.use("/", require("./purge/purge.routes").router);

// Any signed-in platform user may ask who they are; it needs no capability.
router.get("/me", c.me);

router.get("/catalogue/modules", requireCap("catalogue.read"), c.listModules);
router.get("/catalogue/features", requireCap("catalogue.read"), c.listFeatures);
router.get("/catalogue/capabilities", requireCap("roles.read"), c.capsCatalogue);

router.get("/audit", requireCap("audit.read"), c.audit);

// Plans (billing) + per-plan feature matrix
router.get("/plans", requireCap("plans.read"), c.listPlans);
router.post("/plans", requireCap("plans.write"), validate("planCreate"), c.planCreate);
router.get("/plans/:id/features", requireCap("plans.read"), c.planFeatures);
router.put("/plans/:id/features", requireCap("plans.write"), validate("planFeatures"), c.planSetFeatures);
router.patch("/plans/:id", requireCap("plans.write"), validate("planUpdate"), c.planUpdate);
router.delete("/plans/:id", requireCap("plans.write"), validate("planDelete"), c.planDelete);

// RBAC roles + permission matrix
router.get("/roles", requireCap("roles.read"), c.rolesList);
router.post("/roles", requireCap("roles.write"), validate("roleCreate"), c.roleCreate);
router.put("/roles/:id/permissions", requireCap("roles.write"), validate("rolePerms"), c.roleSetPermissions);
router.delete("/roles/:id", requireCap("roles.write"), c.roleDelete);

// Platform users
router.get("/users", requireCap("users.read"), c.usersList);
router.post("/users", requireCap("users.write"), validate("userCreate"), c.userCreate);
router.patch("/users/:id", requireCap("users.write"), validate("userUpdate"), c.userUpdate);
router.post("/users/:id/password", requireCap("users.write"), validate("userPassword"), c.userSetPassword);
router.delete("/users/:id", requireCap("users.write"), c.userDelete);
// Staff profiles (0131). Your own is self-scoped (the handlers read the
// caller's id, never a path id): see SELF_SCOPED in
// tests/unit/platform-capability-coverage.test.js. Anyone else's photo is read
// with users.read, as the Users list is, and changed with users.write.
router.get("/me/profile", c.myProfile);
router.patch("/me/profile", validate("myProfile"), c.myProfileUpdate);
router.get("/me/avatar", c.myAvatarBytes);
router.post("/me/avatar", singleFile("file"), c.myAvatarSet);
router.delete("/me/avatar", c.myAvatarClear);
// Your own Quick PIN (0132), self-scoped like the profile. Setting one compares
// the current password, so it is limited like a password change, per person.
router.get("/me/pin", c.myPinStatus);
router.put("/me/pin", changePasswordLimiter, validate("pinSet"), c.myPinSet);
router.delete("/me/pin", c.myPinRemove);
router.get("/users/:id/avatar", requireCap("users.read"), c.userAvatarBytes);
router.post("/users/:id/avatar", requireCap("users.write"), singleFile("file"), c.userAvatarSet);
router.delete("/users/:id/avatar", requireCap("users.write"), c.userAvatarClear);

// Tenants + lifecycle
router.get("/tenants", requireCap("tenants.read"), c.list);
router.post("/tenants", requireCap("tenants.write"), validate("provision"), c.provision);
router.get("/tenants/:slug", requireCap("tenants.read"), c.get);
router.post("/tenants/:slug/admin", requireCap("tenants.write"), validate("admin"), c.createAdmin);
router.post("/tenants/:slug/suspend", requireCap("tenants.write"), c.suspend);
router.post("/tenants/:slug/resume", requireCap("tenants.write"), c.resume);
router.post("/tenants/:slug/go-live", requireCap("tenants.write"), c.goLive);
router.patch("/tenants/:slug/plan", requireCap("tenants.write"), validate("plan"), c.setPlan);
router.patch("/tenants/:slug/capacity", requireCap("tenants.write"), validate("capacity"), c.setCapacity);
router.patch("/tenants/:slug/sandbox", requireCap("tenants.write"), validate("sandbox"), c.setSandbox);
// The languages the company's papers may be in, per family of papers (LAN-01).
router.get("/tenants/:slug/languages", requireCap("tenants.read"), c.languages);
router.put("/tenants/:slug/languages", requireCap("tenants.write"), validate("languages"), c.setLanguages);
// Additional hosts for a tenant. The host travels in the BODY on both routes,
// not the path: a hostname is full of dots and would have to be encoded into a
// path parameter, and a half-encoded one is a 404 nobody can read.
router.post("/tenants/:slug/domains", requireCap("tenants.write"), validate("domainAdd"), c.addDomain);
router.patch("/tenants/:slug/domains", requireCap("tenants.write"), validate("domainSurface"), c.setDomainSurface);
router.patch("/tenants/:slug/domains/base", requireCap("tenants.write"), validate("domainBase"), c.setDomainBase);
// Refuses the primary (sign-in) host and a tenant's last host; see removeDomain.
router.delete("/tenants/:slug/domains", requireCap("tenants.write"), validate("domainRemove"), c.removeDomain);
// Read-only DNS verdict per registered host. `tenants.read`, not
// `tenants.write`: it resolves names and writes nothing, so anyone who can see
// the tenant can see whether its domains point here.
router.get("/tenants/:slug/domains/dns", requireCap("tenants.read"), c.domainDns);
router.post("/tenants/:slug/sandbox/wipe", requireCap("tenants.write"), c.wipeSandbox);
router.post("/tenants/:slug/sandbox/seed", requireCap("tenants.write"), c.seedSandboxDemo);
router.post("/tenants/:slug/migrate", requireCap("tenants.write"), c.migrate);

router.get("/tenants/:slug/features", requireCap("tenants.read"), c.features);
// Who would be on each side of the company wall, and what stands in its way (ACC-09).
// It names people, so it is for whoever may turn the switch, not for every reader.
router.get("/tenants/:slug/company-wall", requireCap("features.write"), c.companyWall);
router.patch("/tenants/:slug/features/:featureKey", requireCap("features.write"), validate("feature"), c.setFeature);
router.delete("/tenants/:slug/features/:featureKey", requireCap("features.write"), c.clearFeature);

// Support & Feedback triage — aggregate across all tenants (PRD §11.2).
router.get("/support/tickets", requireCap("support.read"), c.supportList);
router.get("/support/tickets/:id", requireCap("support.read"), c.supportGet);
router.patch("/support/tickets/:id", requireCap("support.write"), validate("ticketStatus"), c.supportSetStatus);
// The conversation (0105): answers, internal notes, screenshots — all writes,
// all support.write, since every one of them changes what a tenant sees.
router.post("/support/tickets/:id/replies", requireCap("support.write"), validate("ticketReply"), c.supportReply);
router.post("/support/tickets/:id/attachments", requireCap("support.write"), singleFile("file"), c.supportUploadAttachment);
router.get("/support/attachments/:id", requireCap("support.read"), c.supportAttachmentBytes);

// Deploy-wide integrations (S3 / Geoapify / VAPID) — set + live test. Secrets
// are encrypted at rest; reads return presence + last4 only.
//
// GATED 2026-08-04 (audit SEC-H2 / API F-20). These eight routes carried
// platformAuth but no requireCap, so ANY authenticated platform user of ANY
// role passed — including PLATFORM_SUPPORT, whose entire matrix is
// support.read/write + a few reads. That user could rotate the deployment's S3
// credentials and the AI vendor keys every tenant's runtime uses, and read back
// presence + last4 of every secret. The other 35 routes in this file were gated
// correctly; these were missed, which is why two separate audits found it.
//
// `settings.*` are NEW capabilities (migration 0032). No built-in role except
// Root Admin is granted them, and Root bypasses requireCap anyway — so this is
// a real behaviour change for any non-root role that was relying on the gap.
// That is the point of the fix, not a side effect of it.
router.get("/settings", requireCap("settings.read"), c.settingsList);
router.post("/settings/push/vapid/generate", requireCap("settings.write"), validate("vapidGenerate"), c.vapidGenerate);
// Three segments, so it cannot be shadowed by `/settings/:section/:key`.
router.get("/settings/network/turn/effective", requireCap("settings.read"), c.turnEffective);
router.post("/settings/network/turn/rotate", requireCap("settings.write"), c.turnRotate);
router.get("/settings/:section/:key", requireCap("settings.read"), c.settingGet);
router.put("/settings/:section/:key", requireCap("settings.write"), validate("platformSetting"), c.settingPut);
// `test` sends the stored credential to the live provider, so it is a write-tier
// action even though it mutates nothing locally.
router.post("/settings/:section/:key/test", requireCap("settings.write"), validateParams("settingTest"), c.settingTest);

// Deploy-wide AI vendor keys — one shared set every tenant's AI runtime uses.
router.get("/ai-vendors", requireCap("settings.read"), c.aiVendorsList);
router.get("/ai-vendors/gemini/model-check", requireCap("settings.read"), c.aiGeminiModelCheck);
router.get("/ai-vendors/gemini/dictionary-posting-model", requireCap("settings.read"), c.aiDictionaryPostingModel);
router.put("/ai-vendors/:vendor", requireCap("settings.write"), validate("aiVendorSet"), c.aiVendorSet);
router.post("/ai-vendors/:vendor/test", requireCap("settings.write"), validateParams("aiVendorTest"), c.aiVendorTest);
// Which chat vendor every tenant's AI tries FIRST. A PUT with no body: the
// resource is "the primary", the segment is its new value, and it is
// idempotent — choosing the current primary again changes nothing.
router.put("/ai-vendors/:vendor/chat-primary", requireCap("settings.write"), validateParams("aiVendorChatPrimary"), c.aiVendorSetChatPrimary);

module.exports = router;
