/**
 * One module, two sub-routers, so the historically documented external URLs
 * don't move: generic CRUD stays at /api/tenant/users/*, auth actions stay
 * at /api/tenant/auth/* (see doc/RBAC_SECURITY_KICKOFF.md's smoke test).
 * basePath must be an explicit "/" — module-loader defaults an omitted
 * basePath to `/${moduleName}` (i.e. "/app_user"), which we don't want.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { publicReader } = require("../../../middleware/public-reader");
const { requirePermission } = require("../../../middleware/rbac");
const { pickList } = require("../../../middleware/pick-list");
const controller = require("./app_user.controller");
const validator = require("./app_user.validator");
const accessValidator = require("./app_user-access.validator");
const { deprecate } = require("../../../middleware/api-version");
// Abuse guards. Moved to shared/http/rate-limit.js on 2026-08-04 (audit SEC-C3
// + SEC-H5): the limiters that existed here were in-memory (so a two-container
// deploy allowed 2x the configured max) and covered only the recovery
// endpoints, leaving login, refresh, 2FA verify and PIN login unthrottled.
const {
  loginLimiter,
  refreshLimiter,
  totpLimiter,
  pinLimiter,
  forgotLimiter,
  resetLimiter,
  changePasswordLimiter,
  webauthnLimiter,
  webauthnOptionsLimiter,
  deviceLimiter,
} = require("../../../shared/http/rate-limit");

// Generic user CRUD (list/get/create/update/soft-delete) — NOW GATED (was the
// one deliberately-ungated security module, see doc/WORK_TO_BE_DONE.md Phase 0).
// User administration is IAM & user access → MOD-67, same grant the rest of the
// IAM screen group (iam_role/capability/scope/permission/field_visibility) uses.
// Built explicitly (not makeRouter) so each verb carries its own action check,
// mirroring capability.routes.js. Bootstrap still works: the first admin is
// created by scripts/tenant/create-admin.js (direct DB write), not this API.
const MODULE = "MOD-67";
const usersRouter = express.Router();
usersRouter.use(authMiddleware);
// A lead's owner, a meeting's attendees, a cash custodian: forms all over pick a
// colleague from this list. Anyone signed in gets active logins with name and
// address only; see middleware/pick-list.js. Everything else here stays MOD-67.
usersRouter.get("/", pickList("users"), controller.list);
// Live-schema employees for the user↔employee link picker (before /:id so
// "employees" isn't captured as an :id). app_user + its FK live in the live
// schema, so the picker must not offer sandbox employees.
usersRouter.get("/employees", requirePermission(MODULE, "view"), controller.linkableEmployees);
usersRouter.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
usersRouter.get("/:id", requirePermission(MODULE, "view"), controller.get);
usersRouter.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
// One person's access on one page (4 Dec 2026, tracker I-01). Reading it is
// `view`, like the user list. Extras and "copy access from" write
// `permission` rows, so they take the matrix's `approve`, and refuse your
// own (app_user.access.js).
usersRouter.get("/:id/access", requirePermission(MODULE, "view"), controller.getAccess);
usersRouter.put("/:id/extras", requirePermission(MODULE, "approve"), accessValidator.extras, controller.setExtras);
usersRouter.post("/:id/copy-access", requirePermission(MODULE, "approve"), accessValidator.copy, controller.copyAccess);
// A work email HR changed becomes the sign-in email here, and only here (PPL-02).
usersRouter.post("/:id/work-email", requirePermission(MODULE, "edit"), validator.workEmail, controller.decideWorkEmail);
usersRouter.post("/:id/password", requirePermission(MODULE, "edit"), validator.password, controller.setPassword);
usersRouter.post("/:id/status", requirePermission(MODULE, "edit"), validator.status, controller.setStatus);
// D6 (owner, 15/12/2026): Remove is `delete`; Restore is `edit`, like reactivating.
usersRouter.delete("/:id", requirePermission(MODULE, "delete"), controller.remove);
usersRouter.post("/:id/restore", requirePermission(MODULE, "edit"), controller.restore);
// Clear somebody else's authenticator — a lost phone with no recovery code
// left (14401). `edit`, like setting a password directly: the same authority,
// and like that route it hands the administrator no working credential. The
// owner re-enrols from their own My Security card.
usersRouter.post("/:id/2fa/reset", requirePermission(MODULE, "edit"), controller.resetMfa);
// Re-send an activation link. `edit`, like setting a password directly — it is
// the same authority, exercised in the safer direction (the administrator never
// learns the credential).
usersRouter.post("/:id/invite", requirePermission(MODULE, "edit"), forgotLimiter, controller.resendInvite);
// Per-user email signature (2.1)
usersRouter.get("/:id/email-signature", requirePermission(MODULE, "view"), controller.getSignature);
usersRouter.put("/:id/email-signature", requirePermission(MODULE, "edit"), validator.signature, controller.setSignature);

// Auth actions — login/refresh/2fa-verify are public (this is how a token
// is obtained in the first place, and the 2FA challenge token replaces the
// need for a session on the /2fa/verify leg); logout and the 2FA
// enroll/enable/disable lifecycle require a valid access token.
const authRouter = express.Router();
// SEC-C3: every one of the four public token-obtaining routes below was
// unthrottled until 2026-08-04. The limiter goes BEFORE the validator so a
// malformed flood is cheap to reject.
authRouter.post("/login", loginLimiter, publicReader, validator.login, controller.login);
authRouter.post("/refresh", refreshLimiter, publicReader, validator.refresh, controller.refresh);
// Self-service password recovery (public: this is how a locked-out user gets
// back in). forgot-password always returns { ok: true } (no user enumeration).
authRouter.post("/forgot-password", forgotLimiter, publicReader, validator.forgotPassword, controller.forgotPassword);
authRouter.post("/reset-password", resetLimiter, publicReader, validator.resetPassword, controller.resetPassword);
// Signed-in self-service change (current password → new one). Needs NO grant:
// every user must be able to rotate their own credential, and /users/:id/password
// above is behind MOD-67 edit, so before this route the only way for an ordinary
// user to change a password they already knew was to mail themselves a recovery
// link. authMiddleware runs BEFORE the limiter here (the reverse of the public
// routes): it is itself the cheap rejection for an unauthenticated flood, and the
// limiter keys on the identity it establishes — see changePasswordLimiter.
authRouter.post("/change-password", authMiddleware, changePasswordLimiter, validator.changePassword, controller.changePassword);
authRouter.get("/me", authMiddleware, controller.me);
authRouter.post("/logout", authMiddleware, controller.logout);
// Self-service profile picture upload (base64 data URL → /media, sets avatar_ref).
authRouter.post("/avatar", authMiddleware, validator.avatar, controller.setAvatar);
// Remove it: they fall back to the HR photo on their staff record.
authRouter.delete("/avatar", authMiddleware, controller.removeAvatar);
// A 6-digit TOTP is a 10^6 space on a ~30s window — the tightest limiter here.
// A recovery code (14401) rides the SAME route under the SAME limiter, so the
// way back in is never a quieter door than the one it backs up.
authRouter.post("/2fa/verify", totpLimiter, publicReader, validator.verifyTotp, controller.verifyTotp);
// What the My Security card reads: on/off, how often it asks, how many
// recovery codes are left. No secret, no code.
authRouter.get("/2fa", authMiddleware, controller.mfaStatus);
// Minting a second factor, and removing one, are both credential changes: each
// carries changePasswordLimiter (keyed on the identity authMiddleware just
// established) and each may answer REAUTH_REQUIRED on a stale session.
authRouter.post("/2fa/setup", authMiddleware, changePasswordLimiter, validator.reauth, controller.setupTotp);
authRouter.post("/2fa/enable", authMiddleware, validator.totpCode, controller.enableTotp);
// No code required to turn it off (14401): a lost phone cannot produce one, and
// the bar is the same assertFreshAuth every other credential change here uses.
authRouter.post("/2fa/disable", authMiddleware, changePasswordLimiter, validator.reauth, controller.disableTotp);
// How often it asks. Changing it drops every device's trust window.
authRouter.put("/2fa/frequency", authMiddleware, validator.mfaFrequency, controller.setMfaFrequency);

// Quick PIN — ONE per person, valid on any device (14230). /pin/login is public
// (it is a way to obtain a token). Setting it compares the current password on
// a stale session, so it carries the per-user change-password limiter: a stolen
// access token must not be a licence to guess the password here either.
authRouter.post("/pin/login", pinLimiter, publicReader, validator.pinLogin, controller.pinLogin);
authRouter.get("/pin", authMiddleware, controller.pinStatus);
authRouter.put("/pin", authMiddleware, changePasswordLimiter, validator.pinSet, controller.pinSet);
authRouter.delete("/pin", authMiddleware, controller.pinRemove);

// Retired with 14230 — the per-device PIN routes. Kept, deprecated, so a tab
// still running an older bundle can set, list and turn off the (now account-
// wide) PIN until it reloads; removed after the sunset.
const pinDeviceRoutesSunset = deprecate({
  sunset: "2026-11-30",
  replacement: "/api/tenant/auth/pin",
  reason: "The Quick PIN is one per person, valid on any device, since 14230.",
});
authRouter.post("/pin/register", authMiddleware, changePasswordLimiter, pinDeviceRoutesSunset, validator.pinSet, controller.pinRegisterLegacy);
authRouter.get("/pin/devices", authMiddleware, pinDeviceRoutesSunset, controller.pinDevicesLegacy);
authRouter.delete("/pin/devices/:deviceId", authMiddleware, pinDeviceRoutesSunset, controller.pinRevokeLegacy);

// The device, as the SERVER remembers it (known-device.js): who signs in here
// and which passkeys live here, from an HttpOnly cookie that survives the
// browser clearing its own storage. Public — the sign-in screen reads it before
// anyone has a token — and grants nothing.
authRouter.get("/device", deviceLimiter, publicReader, controller.device);

// WebAuthn passkey — passwordless, device-bound (Face ID / Touch ID / Windows Hello / Android screen lock).
// Registration requires a live AND fresh session (or the current password — session-policy.assertFreshAuth), so a
// stolen access token cannot become a permanent key; authentication is public (it's how you obtain a token). The
// session a passkey opens obeys the same two-hour ceiling and idle rule as every other.
const webauthnController = require("./webauthn.controller");
authRouter.post("/passkey/register/options", authMiddleware, webauthnLimiter, validator.passkeyRegisterOptions, webauthnController.registerOptions);
authRouter.post("/passkey/register/verify", authMiddleware, webauthnLimiter, validator.passkeyRegisterVerify, webauthnController.registerVerify);
authRouter.get("/passkey/credentials", authMiddleware, webauthnController.list);
authRouter.delete("/passkey/credentials/:credentialId", authMiddleware, webauthnController.remove);
authRouter.post("/passkey/login/options", webauthnOptionsLimiter, publicReader, validator.passkeyLoginOptions, webauthnController.loginOptions);
authRouter.post("/passkey/login/verify", webauthnLimiter, publicReader, validator.passkeyLoginVerify, webauthnController.loginVerify);

const router = express.Router();
router.use("/users", usersRouter);
router.use("/auth", authRouter);

module.exports = { basePath: "/", feature: null, router };
