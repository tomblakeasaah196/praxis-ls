/**
 * The public Account Opening Form B2B (15620): `/api/tenant/public/account-opening/*`.
 *
 * No `authMiddleware` and no `requirePermission`, deliberately: the caller is
 * a company applying to become a client, holding a link. What keeps it safe:
 *
 *   * TWO TOKENS, NEVER CONFUSED. A company's general link (`/:token`, one
 *     segment) opens the blank form and creates applications. An applicant's
 *     follow-up link (`/a/:token`, under its own prefix) opens one
 *     application. Each lookup takes only its own kind, and every refusal is
 *     the same 404.
 *   * LIVE ONLY, in the controller (`req.tenantDbIn("live", …)`).
 *   * RATE LIMITED per address for the writes, and per follow token for the
 *     signing code, so an office behind one address is not throttled by a
 *     colleague's application (signature_public's reasoning).
 *   * THE BOT CHECK on the one anonymous write that creates something: the
 *     honeypot and timing trap in the validator, Cloudflare Turnstile when the
 *     tenant has entered its keys.
 *
 * `feature: null`: a link already printed on a QR keeps answering; a company
 * that turns its form off gets the 404 instead (the form's `is_enabled`).
 */
"use strict";
const express = require("express");
const { makeLimiter } = require("../../../shared/http/rate-limit");
const { publicReader } = require("../../../middleware/public-reader");
const { requireHuman } = require("../../../shared/http/human-check");
const controller = require("./client_application_public.controller");
const v = require("./client_application_public.validator");

const router = express.Router();
// Nobody is signed in here: the company wall is told so (ACC-09).
router.use(publicReader);

const read = makeLimiter({ name: "account-opening-read", max: 240, windowMs: 15 * 60 * 1000 });
const pdfLimit = makeLimiter({ name: "account-opening-pdf", max: 20, windowMs: 15 * 60 * 1000 });
// Ten applications an hour from one address: an agency opening accounts for
// several companies is plausible, a flood is not.
const create = makeLimiter({ name: "account-opening-create", max: 10, windowMs: 60 * 60 * 1000 });
/** Keyed on the follow token (read off the path: `req.params` is not set yet when a limiter runs). */
const byFollow = (req) => {
  const parts = String(req.path || "").split("/");
  return parts[1] === "a" && parts[2] ? `t:${parts[2]}` : `ip:${req.ip}`;
};
const write = makeLimiter({ name: "account-opening-write", max: 120, windowMs: 15 * 60 * 1000, keyGenerator: byFollow });
const otp = makeLimiter({ name: "account-opening-otp", max: 10, windowMs: 15 * 60 * 1000, keyGenerator: byFollow });

/* ── An applicant's own application: /a/:token ──────────────────────────────
 * Declared before `/:token`, though nothing collides: these are two segments
 * and more, under the literal `a`, and a company token is one segment. */
// The companies whose form is open, for the website's "Open an Account".
// Declared first: "companies" is one segment and would otherwise be read as a token.
router.get("/companies", read, controller.companies);

router.get("/a/:token", read, controller.view);
router.get("/a/:token/countries/:country", read, controller.followCountry);
router.put("/a/:token", write, v.submit, controller.update);
router.post("/a/:token/documents", write, v.documentUpload, controller.addDocument);
router.delete("/a/:token/documents/:documentId", write, controller.removeDocument);
router.post("/a/:token/sign/start", otp, v.signStart, controller.signStart);
router.post("/a/:token/sign/resend", otp, v.signStart, controller.signResend);
router.post("/a/:token/sign/complete", otp, v.signComplete, controller.signComplete);
router.get("/a/:token/pdf", pdfLimit, controller.pdf);

/* ── A company's form: /:token ────────────────────────────────────────────── */
router.get("/:token", read, controller.config);
router.get("/:token/countries/:country", read, controller.country);
router.get("/:token/blank.pdf", pdfLimit, controller.blank);
router.post("/:token/applications", create, v.submit, requireHuman("account-opening"), controller.create);

// `text`: the tokens are base64url strings, not uuids.
module.exports = { basePath: "/public/account-opening", feature: null, idParam: "text", router };
