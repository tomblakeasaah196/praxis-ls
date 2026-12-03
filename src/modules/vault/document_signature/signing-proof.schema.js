/**
 * The `proof` a signing request carries (signing-proof.service). One shape,
 * required by every route that signs, so a passkey or a code is accepted in
 * exactly one form everywhere.
 *
 *   { passkey: { assertion, challenge_token } }   fingerprint / face
 *   { otp_code: "123456" }                        emailed code (fallback)
 *   { password: "…" }                             the login password
 *   { window: true }                              this session's 5-minute
 *                                                 signing window (meeting 6, F6)
 */
"use strict";
const { z } = require("zod");

const signingProofSchema = z.union([
  z.object({
    passkey: z.object({
      // The browser's PublicKeyCredential, serialised (lib/webauthn.ts
      // fromCredential). Verified field by field by SimpleWebAuthn.
      assertion: z.record(z.string(), z.unknown()),
      challenge_token: z.string().min(10).max(4000),
    }).strict(),
  }).strict(),
  z.object({ otp_code: z.string().regex(/^\d{6}$/) }).strict(),
  // The login password (14800), ranked below a passkey and a code. Verified on
  // the identity connection by signing-proof.fromRequest, and counted: repeated
  // wrong ones pause signing for the person.
  z.object({ password: z.string().min(1).max(256) }).strict(),
  // Honoured only for the signed-in session that opened the window
  // (signing-proof.service settle); anything else is asked for a proof.
  z.object({ window: z.literal(true) }).strict(),
]);

module.exports = { signingProofSchema };
