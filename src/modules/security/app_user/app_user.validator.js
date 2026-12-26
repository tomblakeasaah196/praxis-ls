/**
 * Zod validators for app_user: real user-admin schemas (create/update/password/
 * status) + the auth-flow validators (login/refresh/2FA). All security-sensitive
 * input is validated before the controller runs (CONVENTIONS.md).
 */
"use strict";

const { z } = require("zod");
const { passthrough, body: validateBody } = require("../../../shared/http/validate");

/**
 * API F-2. This used to answer `VALIDATION_FAILED` + `details` and bypass the
 * error handler entirely — so these responses also had no `request_id`, which
 * is F-3. Every auth endpoint in the product went through it, meaning the FIRST
 * endpoints any integrator touches taught them the wrong contract.
 *
 * Delegating to the shared kit fixes both: `VALIDATION_ERROR` + `fields` (with
 * `details` still emitted as a deprecated alias by the error handler), and a
 * `request_id` on the response because it now travels through `next(err)`.
 */
const zValidate = (schema) => validateBody(schema);

// `keep_signed_in` is still ACCEPTED so a client built before the session
// rule keeps working, and is read by nothing: every session follows
// session-policy.js whatever the checkbox said.
const login = zValidate(z.object({ email: z.string().trim().email(), password: z.string().min(1), keep_signed_in: z.boolean().optional() }));
// `idle_seconds`: how long ago the person last did something in any tab, by
// the browser's count (session-policy.js). Optional: a client built before it
// sends none and is judged by its last refresh, as before. Capped at a week so
// a nonsense number is refused rather than stored.
const refresh = zValidate(z.object({
  refresh_token: z.string().min(1),
  idle_seconds: z.number().int().min(0).max(7 * 24 * 3600).optional(),
}));
/* 2FA.
 *
 * `code` is a 6-digit TOTP OR one of the ten recovery codes (14401), which is
 * ten characters plus a cosmetic dash and may arrive pasted with spaces. The
 * service normalises before comparing, so the shape check only has to be wide
 * enough to let a real recovery code through and narrow enough to keep a
 * payload from being a denial-of-service: 24 is both. */
const MFA_FREQUENCY = z.enum(["always", "daily", "monthly"]);
const verifyTotp = zValidate(z.object({ pending_token: z.string().min(1), code: z.string().min(6).max(24), keep_signed_in: z.boolean().optional() }));
const totpCode = zValidate(z.object({ code: z.string().min(6).max(8), frequency: MFA_FREQUENCY.optional() }));
/* Starting enrolment and ending it are both credential changes on a session
 * that may be hours old, so each carries the optional `current_password` that
 * answers REAUTH_REQUIRED — the same shape the Quick PIN and passkey routes
 * use. No minimum beyond 1: the shape check must not hint at a password's
 * length, and a wrong one fails the Argon2id compare in the service. */
const reauth = zValidate(z.object({ current_password: z.string().min(1).max(512).optional().nullable() }));
const mfaFrequency = zValidate(z.object({ frequency: MFA_FREQUENCY }));

const schemas = {
  // `password` is optional ONLY because `invite` is the alternative — the
  // service refuses a create that carries neither, with a message that names
  // both. Keeping the either/or in the service rather than as a Zod refinement
  // is deliberate: the password itself is then checked by the full policy
  // (length, complexity, HIBP) in one place, instead of a min(8) here and the
  // real rules somewhere else disagreeing about what is acceptable.
  create: z.object({
    email: z.string().trim().email(),
    full_name: z.string().min(1),
    // min(1), not min(8). The length that matters is the POLICY's twelve, and
    // it is applied in the service (assertStrongPassword) — a second, shorter
    // minimum here only decides which of two errors a weak password gets: a
    // seven-character one used to come back as a bare VALIDATION_ERROR while an
    // eight-character one came back naming the five rules it missed. One rule,
    // one message, whatever the length.
    password: z.string().min(1).optional(),
    invite: z.boolean().optional(),
    username: z.string().optional().nullable(),
    employee_id: z.string().guid().optional().nullable(),
    status: z.enum(["ACTIVE", "SUSPENDED", "LOCKED"]).optional(),
    role_ids: z.array(z.string().guid()).optional(),
  }),
  update: z.object({
    full_name: z.string().optional(),
    username: z.string().optional().nullable(),
    email: z.string().trim().email().optional(),
    employee_id: z.string().guid().optional().nullable(),
    whatsapp_number: z.string().min(6).max(20).optional().nullable(),
    role_ids: z.array(z.string().guid()).optional(),
  }),
  // The administrator's answer to a changed work email (PPL-02), with the address they read.
  workEmail: z.object({ email: z.string().trim().email(), use: z.boolean() }),
  // Same reasoning as `create.password`: the policy owns the length.
  password: z.object({ new_password: z.string().min(1) }),
  status: z.object({ status: z.enum(["ACTIVE", "SUSPENDED", "LOCKED"]) }),
  // AI-facing: user_id in the payload → list_users picker.
  aiUpdate: z.object({ user_id: z.string().guid(), full_name: z.string().optional(), username: z.string().optional().nullable(), email: z.string().trim().email().optional(), employee_id: z.string().guid().optional().nullable(), whatsapp_number: z.string().min(6).max(20).optional().nullable(), role_ids: z.array(z.string().guid()).optional() }),
  aiStatus: z.object({ user_id: z.string().guid(), status: z.enum(["ACTIVE", "SUSPENDED", "LOCKED"]) }),
  // D6 (Control audit 15/12/2026): Remove and Restore, by id.
  aiUserId: z.object({ user_id: z.string().guid() }),
};

// Self-service reset. Full strength policy (length/complexity + HIBP) is enforced
// in the service so it can return rich messages and a fail-open breach check; the
// validator only guards the request shape.
// A profile picture of up to 5 MB decoded (app_user.service MAX_AVATAR_BYTES),
// as a base64 data URL: 4 characters per 3 bytes plus the `data:…;base64,`
// prefix. Was 3_000_000, which with the 1 MB cap was never the binding limit.
const AVATAR_DATA_URL_MAX = Math.ceil((5 * 1024 * 1024) / 3) * 4 + 100;
const avatar = zValidate(z.object({ data_url: z.string().min(1).max(AVATAR_DATA_URL_MAX) }));
const forgotPassword = zValidate(z.object({ email: z.string().trim().email() }));
const resetPassword = zValidate(z.object({ token: z.string().min(16), new_password: z.string().min(1) }));
// Signed-in change. `current_password` has no min beyond 1 on purpose: the shape
// check must not hint at the current password's length, and a wrong one fails
// the Argon2id compare in the service either way.
const changePassword = zValidate(z.object({ current_password: z.string().min(1), new_password: z.string().min(1) }));

const signature = zValidate(z.object({ html: z.string().max(20000) }));
// The weak-PIN rules (1234, 1111, 1212…) are NOT here: they live in the shared
// package's quickPin rule, which the service applies and the My security screen
// shows as the user types. This file only guards the shape; importing the shared
// package here would mark it a migrated adapter (check:schemas).
const pinSet = zValidate(z.object({
  pin: z.string().regex(/^\d{4}$/),
  current_password: z.string().min(1).max(512).optional().nullable(),
}));
// `device_id` is accepted and ignored: a client from before 14230 (the PIN was
// per device then) still sends one, and must still sign in.
const pinLogin = zValidate(z.object({ email: z.string().trim().email(), pin: z.string().regex(/^\d{4}$/), device_id: z.string().optional() }));

/*
 * WebAuthn. The attestation and assertion are verified CRYPTOGRAPHICALLY by
 * SimpleWebAuthn, so these schemas are not the security boundary — but they
 * used to be `next()` with no schema at all, and the controllers then guessed
 * among four historical body shapes. One shape each, declared here, is what the
 * client sends; the members SimpleWebAuthn reads are required, and anything the
 * browser adds beyond them is kept (`passthrough`) so a new WebAuthn field does
 * not break sign-in.
 */
const b64url = z.string().min(1).max(16384).regex(/^[A-Za-z0-9_-]+={0,2}$/);
const credentialId = z.string().min(1).max(1024).regex(/^[A-Za-z0-9_-]+$/);
const challengeToken = z.string().min(20).max(4096);
const credentialEnvelope = {
  id: credentialId,
  rawId: credentialId,
  type: z.literal("public-key"),
  clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
  authenticatorAttachment: z.string().max(40).optional().nullable(),
};
const passkeyRegisterOptions = zValidate(z.object({
  label: z.string().max(80).optional().nullable(),
  current_password: z.string().min(1).max(512).optional().nullable(),
  // Meeting 6, F6: set the passkey up on the PHONE (QR) — for signing on a
  // computer without fingerprint or face.
  from_phone: z.boolean().optional(),
}));
const passkeyRegisterVerify = zValidate(z.object({
  attestation: z.object({
    ...credentialEnvelope,
    response: z.object({
      clientDataJSON: b64url,
      attestationObject: b64url,
      transports: z.array(z.string().max(40)).max(10).optional(),
    }).passthrough(),
  }).passthrough(),
  challengeToken,
  label: z.string().max(80).optional().nullable(),
}));
const passkeyLoginOptions = zValidate(z.object({
  email: z.string().trim().email().optional().nullable(),
  // The passkeys THIS device registered, so the ceremony goes straight to this
  // device's Face ID / Touch ID / Windows Hello instead of listing every
  // passkey the account has or offering a phone's QR code.
  credential_ids: z.array(credentialId).max(10).optional(),
}));
const passkeyLoginVerify = zValidate(z.object({
  assertion: z.object({
    ...credentialEnvelope,
    response: z.object({
      clientDataJSON: b64url,
      authenticatorData: b64url,
      signature: b64url,
      userHandle: z.string().max(1024).optional().nullable(),
    }).passthrough(),
  }).passthrough(),
  challengeToken,
  email: z.string().trim().email().optional().nullable(),
}));

module.exports = {
  ...passthrough,
  login, refresh, verifyTotp, totpCode, reauth, mfaFrequency, signature, pinSet, pinLogin,
  passkeyRegisterOptions, passkeyRegisterVerify, passkeyLoginOptions, passkeyLoginVerify,
  avatar, forgotPassword, resetPassword, changePassword,
  create: zValidate(schemas.create),
  update: zValidate(schemas.update),
  workEmail: zValidate(schemas.workEmail),
  password: zValidate(schemas.password),
  status: zValidate(schemas.status),
  schemas,
};
