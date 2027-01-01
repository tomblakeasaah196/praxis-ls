/**
 * External portal auth + scoped data (PRD §11.1). basePath /portal (distinct from
 * the staff-facing /portals in the portal module).
 *
 *   PUBLIC                POST /portal/auth/login
 *                         POST /portal/auth/forgot   (always 200)
 *                         POST /portal/auth/accept   (invite/reset token)
 *   PORTAL USER (token)   GET  /portal/me
 *                         GET  /portal/client   (CLIENT grant)
 *                         GET  /portal/client/documents          (CLIENT grant)
 *                         GET  /portal/client/documents/:id/download (CLIENT grant)
 *                         GET  /portal/auditor/audit-log (AUDITOR grant: the full
 *                              Audit Log, read-only; SET-19)
 *                         GET/POST /portal/auditor/conversations[...] (AUDITOR
 *                              grant: their "(Auditor)" conversations with staff)
 *   STAFF (MOD-67)        GET  /portal/users
 *                         POST /portal/users
 *                         POST /portal/users/invite
 *                         POST /portal/users/:id/password
 *                         POST /portal/users/:id/status
 *   STAFF (MOD-29, or MOD-67 edit) GET/POST /portal/clients/:clientId/people (Client 360, Portal Access)
 *                         POST /portal/clients/:clientId/people/:id[/invite|/revoke]
 *                         GET/POST /portal/clients/:clientId/onboarding[/:stepKey]
 *                         GET  /portal/settings  (+ invite-defaults, onboarding-steps)
 *
 * feature: null so the public login isn't feature-gated by the module loader.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../middleware/auth");
const { publicReader } = require("../../middleware/public-reader");
const { requirePermission, requireAnyPermission } = require("../../middleware/rbac");
const { portalAuth, portalScope, portalClientAdmin } = require("./portal_auth.middleware");
const { requireFeature } = require("../../middleware/feature-gate");
const { deprecate } = require("../../middleware/api-version");
const { singleFile } = require("../../shared/http/upload.middleware");
const c = require("./portal_auth.controller");
// Names match what the write-route validator gate recognises (`controller` /
// `validator` / `c` / `v`) — a chain named `controller.` or `validator.` reads as unvalidated.
const controller = require("../portal/portal.controller");
const auditLog = require("../security/audit_ledger/audit_ledger.controller");
const v = require("./portal_auth.validator");
// The staff half's shared forms (14260, D1/D2): the Accept dialog and "Request
// from client" validate with the same schemas the API does.
const { clientPortal, conversationCertificate: CERTIFIED } = require("@praxis/shared");
const { body, query } = require("../../shared/http/validate");
// The client portal redesign (14150): home, shipments, requests, billing,
// proof of payment, the client's own team — and the staff half of each.
const pc = require("../portal/portal_client.controller");
// SEC-C3, 2026-08-04. The portal is the INTERNET-FACING auth tier — external
// clients and auditors — and it was the least protected: no limiter
// on any of the three public routes, and (SEC-H6) an 8-character password
// policy with no complexity or breach check behind them. The password policy is
// a separate fix; this closes the unlimited-guessing half.
const {
  loginLimiter, forgotLimiter, resetLimiter, refreshLimiter, makeLimiter,
  webauthnLimiter, webauthnOptionsLimiter,
} = require("../../shared/http/rate-limit");

// Emailed sign-in codes (14150). Its own bucket rather than `forgot`'s: both are
// mail-sending endpoints a stranger can hit, and sharing one budget would let a
// flood of code requests lock out a real password reset from the same office.
const codeLimiter = makeLimiter({ name: "portal-code", max: 8 });
// Signing a quotation emails a code (the signature programme's OTP, which caps
// its own resends too).
const signLimiter = makeLimiter({ name: "portal-sign", max: 12 });

const router = express.Router();

// Public. `forgot` always answers 200 (no account enumeration); `accept` consumes
// a one-time token from an invite or reset mail and returns a live portal token.
router.post("/auth/login", loginLimiter, publicReader, v.login, c.login);
router.post("/auth/forgot", forgotLimiter, publicReader, v.forgot, c.forgot);
// `accept` is a token-guessing surface, same shape as staff reset-password.
router.post("/auth/accept", resetLimiter, publicReader, v.accept, c.accept);
// Trusted-device sessions ("keep me signed in", 14150). Refresh and logout take
// the refresh token in the body — possession of it IS the credential.
router.post("/auth/refresh", refreshLimiter, publicReader, v.refresh, c.refresh);
router.post("/auth/logout", publicReader, v.logout, c.logout);
// Sign in with a six-digit code by email instead of a password. `code` always
// answers 200, exactly like `forgot`.
router.post("/auth/code", codeLimiter, publicReader, v.codeRequest, c.requestCode);
router.post("/auth/code/verify", loginLimiter, publicReader, v.codeVerify, c.verifyCode);
// Face ID / fingerprint. Options are public and read nothing; verify is the
// sign-in. Registration needs a signed-in portal user with a FRESH token.
router.post("/auth/passkey/login/options", webauthnOptionsLimiter, publicReader, v.passkeyLoginOptions, c.passkeyLoginOptions);
router.post("/auth/passkey/login/verify", webauthnLimiter, publicReader, v.passkeyLoginVerify, c.passkeyLoginVerify);
router.post("/auth/passkey/register/options", portalAuth(), c.passkeyRegisterOptions);
router.post("/auth/passkey/register/verify", webauthnLimiter, portalAuth(), v.passkeyRegisterVerify, c.passkeyRegisterVerify);
router.get("/auth/passkeys", portalAuth(), c.passkeys);
router.delete("/auth/passkeys/:id", portalAuth(), c.deletePasskey);
router.get("/auth/sessions", portalAuth(), c.sessions);
router.post("/auth/sessions/:id/revoke", portalAuth(), c.revokeSession);

// Portal user (external, token-scoped)
router.get("/me", portalAuth(), c.me);
// The person's own name — the one their colleagues and the team see on every
// message and file they send. Self-service: their own login, never another's.
router.post("/me/profile", portalAuth(), v.profile, c.saveProfile);
router.get("/client", portalAuth("CLIENT"), c.client);
/*
 * The client team's access scope (14150) is checked per AREA: OPS routes carry
 * shipments and paperwork, BILL routes carry money. A colleague given only one
 * of the two gets a 403 on the other, and the home summary below is assembled
 * per scope instead of being refused, so nobody opens the portal to an error.
 */
const OPS = portalScope("OPERATIONS");
const BILL = portalScope("BILLING");
router.get("/client/dossier/:dossierId", portalAuth("CLIENT"), OPS, c.clientChain);
// The invoice as the printed copy groups it, plus what is left to pay and the
// account to pay it into (14150) — a superset of what this route returned.
router.get("/client/invoice/:invoiceId", portalAuth("CLIENT"), BILL, pc.invoice);
router.get("/client/invoice/:invoiceId/pdf", portalAuth("CLIENT"), BILL, pc.invoicePdf);
// The invoice's supporting documents, once finance has shared them (14160).
// `zip` is declared before `:docId` so it is never read as a document id.
router.get("/client/invoice/:invoiceId/documents", portalAuth("CLIENT"), BILL, pc.invoiceDocuments);
router.get("/client/invoice/:invoiceId/documents/zip", portalAuth("CLIENT"), BILL, pc.invoiceDocumentsZip);
router.get("/client/invoice/:invoiceId/documents/package", portalAuth("CLIENT"), BILL, pc.invoicePackage);
router.get("/client/invoice/:invoiceId/documents/:docId", portalAuth("CLIENT"), BILL, pc.invoiceDocument);
router.get("/client/home", portalAuth("CLIENT"), pc.home);
router.get("/client/shipments", portalAuth("CLIENT"), OPS, pc.shipments);
router.get("/client/shipments/:id", portalAuth("CLIENT"), OPS, pc.shipment);
router.get("/client/shipments/:id/stages/:stageId/document", portalAuth("CLIENT"), OPS, pc.stageDocument);
// What we are waiting for from the client — documents and answers. Uploads
// are MULTIPART (`singleFile` before the validator: multer fills req.body).
router.get("/client/requests", portalAuth("CLIENT"), OPS, pc.requests);
router.get("/client/document-types", portalAuth("CLIENT"), OPS, pc.documentTypes);
router.post("/client/requests/:id/upload", portalAuth("CLIENT"), OPS, singleFile("file"), v.requestUpload, pc.uploadForRequest);
router.post("/client/requests/:id/answer", portalAuth("CLIENT"), OPS, v.requestAnswer, pc.answerRequest);
router.get("/client/requests/:id/file", portalAuth("CLIENT"), OPS, pc.requestFile);
router.post("/client/documents", portalAuth("CLIENT"), OPS, singleFile("file"), v.shareDocument, pc.shareDocument);
// Billing and "I have paid".
router.get("/client/billing", portalAuth("CLIENT"), BILL, pc.billing);
router.post("/client/payment-proofs", portalAuth("CLIENT"), BILL, singleFile("file"), v.paymentProof, pc.submitProof);
router.get("/client/payment-proofs/:id/file", portalAuth("CLIENT"), BILL, pc.proofFile);
// The client's own team: anyone on it may see it, only its admins change it.
router.get("/client/team", portalAuth("CLIENT"), pc.team);
router.post("/client/team", portalAuth("CLIENT"), portalClientAdmin, v.teamInvite, pc.teamInvite);
router.post("/client/team/:id", portalAuth("CLIENT"), portalClientAdmin, v.teamUpdate, pc.teamUpdate);
router.post("/client/team/:id/remove", portalAuth("CLIENT"), portalClientAdmin, v.empty, pc.teamRemove);
// Document vault — the client's own client-visible documents (PRD §11.1).
// The list is scoped to their dossiers + client filings; the download re-checks
// ownership + visibility in SQL before streaming bytes. Handlers live on the
// portal module controller (they need the grant-scoped clientId helper).
router.get("/client/documents", portalAuth("CLIENT"), OPS, controller.clientDocuments);
router.get("/client/documents/:id/download", portalAuth("CLIENT"), OPS, controller.clientDocumentDownload);
// Q tickets — the client raises a query against a milestone and it stays in
// the system, which is the whole reason this exists rather than an email.
router.get("/client/tickets", portalAuth("CLIENT"), OPS, c.tickets);
router.get("/client/tickets/:id", portalAuth("CLIENT"), OPS, c.ticket);
router.post("/client/tickets", portalAuth("CLIENT"), OPS, v.raiseTicket, c.raiseTicket);
router.post("/client/tickets/:id/replies", portalAuth("CLIENT"), OPS, v.replyTicket, c.replyTicket);
// The auditor's portal (SET-19, owner 10/12/2026): "For now let them see the
// full Audit Log. Full." It is the staff Audit Log's own reader (Control >
// Audit Log), so the two can never disagree: the same search, the same period,
// the same names and labels, the same Load More.
router.get("/auditor/audit-log", portalAuth("AUDITOR"), auditLog.list);
// And their questions to staff, in Smart Comms (owner answer: the data room
// becomes "(Auditor)" conversations). The only thing an auditor writes is a
// message in their own conversation; tests/unit/portal-auditor.test.js reads
// this router and holds the AUDITOR routes to exactly this list.
const auditorChat = require("../portal/portal_auditor.controller");
router.get("/auditor/people", portalAuth("AUDITOR"), auditorChat.people);
router.get("/auditor/conversations", portalAuth("AUDITOR"), auditorChat.conversations);
router.post("/auditor/conversations", portalAuth("AUDITOR"), v.auditorStart, auditorChat.start);
router.get("/auditor/conversations/:groupId/messages", portalAuth("AUDITOR"), auditorChat.messages);
router.post("/auditor/conversations/:groupId/messages", portalAuth("AUDITOR"), singleFile("file"), v.auditorSend, auditorChat.send);
router.post("/auditor/conversations/:groupId/read", portalAuth("AUDITOR"), v.empty, auditorChat.read);
router.get("/auditor/conversations/:groupId/files/:attachmentId", portalAuth("AUDITOR"), auditorChat.file);
// Client portal — onboarding command centre, secure messaging + certified
// PDF export, and self-service quoting (PRD §11.1). All scoped to the grant's
// client_id (controller `clientId(req)`); `export` is a static path so it is
// declared before any :id-shaped route would shadow it.
router.get("/client/onboarding", portalAuth("CLIENT"), controller.clientOnboarding);
router.get("/client/messages", portalAuth("CLIENT"), controller.clientMessages);
router.post("/client/messages", portalAuth("CLIENT"), v.message, controller.sendClientMessage);
router.get("/client/messages/export", portalAuth("CLIENT"), controller.exportClientChat);
// The chat (14170): a General thread and one per shipment, with photos, PDFs,
// voice notes and location pins. Every client may use General; a shipment's
// thread follows the shipment routes' OPERATIONS scope, checked in the service
// per thread rather than here, because the same route serves both. Sends are
// MULTIPART — `singleFile` before the validator, as for every portal upload.
router.get("/client/chat/threads", portalAuth("CLIENT"), pc.chatThreads);
router.get("/client/chat/unread", portalAuth("CLIENT"), pc.chatUnread);
router.get("/client/chat/messages", portalAuth("CLIENT"), pc.chatMessages);
router.post("/client/chat/messages", portalAuth("CLIENT"), singleFile("file"), v.chatSend, pc.chatSend);
router.post("/client/chat/read", portalAuth("CLIENT"), v.chatRead, pc.chatRead);
router.get("/client/chat/attachments/:attachmentId", portalAuth("CLIENT"), pc.chatAttachment);
router.get("/client/quote-requests", portalAuth("CLIENT"), controller.clientQuoteRequests);
router.post("/client/quote-requests", portalAuth("CLIENT"), OPS, v.portalQuote, controller.createClientQuote);
// What New Quote is drawn from (POR-01): the website's services and every other
// active one, and the details the sign-in already gives.
router.get("/client/quote-form", portalAuth("CLIENT"), OPS, controller.clientQuoteForm);
// A document uploaded BEFORE the request is sent. MULTIPART — `singleFile`
// before the validator. Declared before the `:id` routes so "documents" is
// never read as an id.
router.post("/client/quote-requests/documents", portalAuth("CLIENT"), OPS, singleFile("file"), v.quoteDocument, controller.stageQuoteDocument);
// One request as its client reads it, and "Add a document" on it at any time.
router.get("/client/quote-requests/:id", portalAuth("CLIENT"), controller.clientQuoteRequest);
router.post("/client/quote-requests/:id/documents", portalAuth("CLIENT"), singleFile("file"), v.quoteDocument, controller.addQuoteDocument);
router.get("/client/quote-requests/:id/documents/:attachmentId", portalAuth("CLIENT"), controller.quoteDocumentDownload);
// Commercial quotations (meeting 6, PR 4 — G3/G4), every offer the client was
// sent since the lean revamp folded proposals in: on a tenant that offers a
// digital card, accepting IS signing, through the signature programme
// (portal_signing.js).
// The sign routes share the signing OTP's limiter budget.
router.get("/client/quotations", portalAuth("CLIENT"), OPS, pc.quotations);
router.get("/client/quotations/:id", portalAuth("CLIENT"), OPS, pc.quotation);
router.get("/client/quotations/:id/pdf", portalAuth("CLIENT"), OPS, pc.quotationPdf);
router.post("/client/quotations/:id/decline/start", portalAuth("CLIENT"), OPS, signLimiter, v.quotationAccept, pc.quotationDeclineStart);
router.post("/client/quotations/:id/decline", portalAuth("CLIENT"), OPS, signLimiter, v.quotationDecline, pc.quotationDecline);
router.post("/client/quotations/:id/accept", portalAuth("CLIENT"), OPS, signLimiter, v.quotationAccept, pc.quotationAccept);
router.post("/client/quotations/:id/shipment", portalAuth("CLIENT"), OPS, v.quotationShipment, pc.quotationShipment);
router.post("/client/quotations/:id/sign", portalAuth("CLIENT"), OPS, signLimiter, v.quotationAccept, pc.quotationSignStart);
router.post("/client/quotations/:id/sign/resend", portalAuth("CLIENT"), OPS, signLimiter, v.quotationAccept, pc.quotationSignResend);
router.post("/client/quotations/:id/sign/complete", portalAuth("CLIENT"), OPS, signLimiter, v.offerSignComplete, pc.quotationSignComplete);
// Notifications (14180): what this person is told by email and on their phone,
// and the devices they allowed it on. Self-service — a person's own switches
// and their own devices, never a colleague's. The test sends a real push to the
// caller's own devices only, and is limited like the staff one.
const pushTestLimiter = makeLimiter({ name: "portal-push-test", max: 10, windowMs: 10 * 60 * 1000 });
router.get("/client/notifications", portalAuth("CLIENT"), pc.notifySettings);
router.post("/client/notifications", portalAuth("CLIENT"), v.notifySettings, pc.notifySave);
router.post("/client/push/subscribe", portalAuth("CLIENT"), v.pushSubscribe, pc.pushSubscribe);
router.post("/client/push/unsubscribe", portalAuth("CLIENT"), v.pushUnsubscribe, pc.pushUnsubscribe);
router.post("/client/push/test", portalAuth("CLIENT"), pushTestLimiter, v.empty, pc.pushTest);
// Staff management — invite/manage external users. IAM & user access (MOD-67).
const M = "MOD-67";
router.get("/users", authMiddleware, requirePermission(M, "view"), c.listUsers);
router.post("/users", authMiddleware, requirePermission(M, "create"), v.create, c.createUser);
// Invite = create-or-find + email a set-password link. Takes no password: staff
// must never choose an external party's credentials. Doubles as "resend".
router.get("/users/invite-options", authMiddleware, requirePermission(M, "create"), c.inviteOptions);
router.post("/users/invite", authMiddleware, requirePermission(M, "create"), v.invite, c.invite);
router.post("/users/:id/password", authMiddleware, requirePermission(M, "edit"), v.password, c.setPassword);
router.post("/users/:id/status", authMiddleware, requirePermission(M, "edit"), v.status, c.setStatus);

// Staff: client portal support — the account team's side of the thread and the
// onboarding checklist. Same gate (MOD-67).
router.get("/messages", authMiddleware, requirePermission(M, "view"), controller.staffMessages);
router.post("/messages", authMiddleware, requirePermission(M, "edit"), v.staffMessage, controller.staffSendMessage);
// The team's side of the chat (14170): the Client inbox across every client
// (PR 3), a client's threads, one thread, a reply with or without a file, and
// "we have read this" (the client's seen ticks).
//
// Gated on MOD-64C, the Client inbox (seeds 90997/9136) — the people who
// answer clients: operations, sales, management. It was MOD-67, the IAM
// engine, whose grants are an administrator's, so the people a client was
// actually writing to could neither read nor answer.
const INBOX = "MOD-64C";
router.get("/chat/inbox", authMiddleware, requirePermission(INBOX, "view"), pc.staffChatInbox);
router.get("/chat/threads", authMiddleware, requirePermission(INBOX, "view"), pc.staffChatThreads);
router.get("/chat/messages", authMiddleware, requirePermission(INBOX, "view"), pc.staffChatMessages);
router.post("/chat/messages", authMiddleware, requirePermission(INBOX, "edit"), singleFile("file"), v.staffChatSend, pc.staffChatSend);
router.post("/chat/read", authMiddleware, requirePermission(INBOX, "view"), v.staffChatRead, pc.staffChatRead);
// "Send by email" on a team message (tenant review 29 Sep 2026, D8): the
// same grant as replying, because it is the team writing to the client.
router.get("/chat/messages/:messageId/recipients", authMiddleware, requirePermission(INBOX, "edit"), pc.staffChatRecipients);
router.post("/chat/messages/:messageId/email", authMiddleware, requirePermission(INBOX, "edit"), body(clientPortal.messageEmail), pc.staffChatEmail);
// Whoever works the file reads what was sent about its stages (MOD-31, Client Queries);
// the controller keeps every other attachment to the inbox.
router.get("/chat/attachments/:attachmentId", authMiddleware, requireAnyPermission([[INBOX, "view"], ["MOD-31", "view"]]), pc.staffChatAttachment);
// Print and Authenticate (15800): a client's thread certified as evidence. The
// team answers clients together, so whoever may open this inbox is in the
// conversation; the PDF is read back by whoever asked for it.
router.get("/chat/certificate/messages", authMiddleware, requirePermission(INBOX, "view"), query(CERTIFIED.clientThread.and(CERTIFIED.dayQuery)), pc.certificate.messages);
router.get("/chat/certificate/summary", authMiddleware, requirePermission(INBOX, "view"), query(CERTIFIED.clientThread.and(CERTIFIED.ends)), pc.certificate.summary);
router.get("/chat/certificates", authMiddleware, requirePermission(INBOX, "view"), query(CERTIFIED.clientThread), pc.certificate.mine);
router.post("/chat/certificates", authMiddleware, requirePermission(INBOX, "view"), query(CERTIFIED.clientThread), body(CERTIFIED.issue), pc.certificate.issue);
router.get("/chat/certificates/:id/file", authMiddleware, requirePermission(INBOX, "view"), pc.certificate.file);
// The client's questions per stage of one shipment — the operations file's
// milestone timeline (tenant review 29 Sep 2026, item 1.7). Same grant as the inbox.
router.get("/chat/milestones", authMiddleware, requirePermission(INBOX, "view"), pc.staffChatMilestones);

// Staff: what we asked clients for, and what they sent (14150). Operations
// (MOD-29, the client-portal module) asks and reviews; finance (MOD-52,
// receivables) confirms or rejects a payment claim. Confirming drafts a
// receipt, so it needs the same `create` grant a receipt does.
const PORTAL_CLIENT = requireFeature("portal.client");
router.get("/client-requests", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-29", "view"), pc.staffRequests);
// What staff may ask for — the same registry the client picks from.
router.get("/client-requests/document-types", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-29", "view"), pc.documentTypes);
// What its window opens on: who at the client can be written to, and the mailbox.
router.get("/clients/:clientId/ask-options", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-29", "edit"), pc.staffAskOptions);
router.post("/client-requests", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-29", "edit"), body(clientPortal.askClient), pc.staffCreateRequest);
router.post("/client-requests/:id/review", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-29", "edit"), body(clientPortal.reviewRequest), pc.staffReviewRequest);
router.get("/client-requests/:id/file", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-29", "view"), pc.staffRequestFile);
router.get("/payment-proofs", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-52", "view"), pc.staffProofs);
router.post("/payment-proofs/:id/confirm", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-52", "create"), v.staffConfirmProof, pc.staffConfirmProof);
router.post("/payment-proofs/:id/reject", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-52", "edit"), v.staffRejectProof, pc.staffRejectProof);
router.get("/payment-proofs/:id/file", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-52", "view"), pc.staffProofFile);
// Retired with Settings → Client support: the onboarding checklist moved to the
// Client 360 (`/clients/:clientId/onboarding`, MOD-29, below). Kept, deprecated,
// so a tab still running an older bundle keeps working until it reloads;
// removed after the sunset.
const onboardingSunset = deprecate({
  sunset: "2026-12-31",
  replacement: "/api/tenant/portal/clients/:clientId/onboarding",
  reason: "A client's onboarding checklist is managed from the Client 360 since Settings → Client support was retired.",
});
router.get("/onboarding", authMiddleware, requirePermission(M, "view"), onboardingSunset, controller.staffOnboarding);
router.post("/onboarding/:clientId/:stepKey", authMiddleware, requirePermission(M, "edit"), onboardingSunset, v.onboardingToggle, controller.staffToggleOnboarding);

// A client's portal, managed from that client's record (Client 360 → Portal):
// who at the client can sign in, what each of them sees, and their onboarding
// checklist. MOD-29 — the team that runs the client portal decides who at a
// client gets in. Auditor grants stay on MOD-67 (`/portals/access`): they open
// the tenant's own Audit Log, not one client's shipments.
const CP = (action) => requirePermission("MOD-29", action);
// Who signs in for a client is also managed on Control > Portal Access, by
// whoever may edit Portal Access (MOD-67 edit, the Super Admin), owner
// decision D8 of 15/12/2026. Account managers keep doing it from the client.
const CP_OR_ACCESS = (action) => requireAnyPermission([["MOD-29", action], ["MOD-67", "edit"]]);
// What the email window of an invitation opens on, for whoever may give access or change one.
router.get(
  "/clients/:clientId/people/invite-options", authMiddleware, PORTAL_CLIENT,
  requireAnyPermission([["MOD-29", "create"], ["MOD-29", "edit"], ["MOD-67", "edit"]]), pc.staffInviteOptions,
);
router.get("/clients/:clientId/people", authMiddleware, PORTAL_CLIENT, CP_OR_ACCESS("view"), pc.staffPeople);
router.post("/clients/:clientId/people", authMiddleware, PORTAL_CLIENT, CP_OR_ACCESS("create"), v.staffPersonAdd, pc.staffPeopleAdd);
router.post("/clients/:clientId/people/:id", authMiddleware, PORTAL_CLIENT, CP_OR_ACCESS("edit"), v.staffPersonUpdate, pc.staffPeopleUpdate);
router.post("/clients/:clientId/people/:id/invite", authMiddleware, PORTAL_CLIENT, CP_OR_ACCESS("edit"), v.empty, pc.staffPeopleResend);
router.post("/clients/:clientId/people/:id/revoke", authMiddleware, PORTAL_CLIENT, CP_OR_ACCESS("edit"), v.empty, pc.staffPeopleRevoke);
router.get("/clients/:clientId/onboarding", authMiddleware, PORTAL_CLIENT, CP("view"), pc.staffOnboarding);
// Asked in the client's portal ALONE (14260, D2): by somebody with no mailbox,
// and refused when nobody at the client would be told. "Request from Client" on
// Client 360 › Documents sends an email (compliance_flag.routes) and opens
// these requests as well. `document-status` is read by tabs opened before.
router.get("/clients/:clientId/document-status", authMiddleware, PORTAL_CLIENT, CP("view"), pc.staffDocumentStatus);
router.post("/clients/:clientId/document-requests", authMiddleware, PORTAL_CLIENT, CP("edit"), body(clientPortal.documentRequests), pc.staffRequestDocuments);
router.post("/clients/:clientId/onboarding/:stepKey", authMiddleware, PORTAL_CLIENT, CP("edit"), v.empty, pc.staffOnboardingToggle);
// Portal settings that apply to every client — the Clients screen's ⚙: what a
// new invite sees by default, and the onboarding checklist every client starts from.
router.get("/settings", authMiddleware, PORTAL_CLIENT, CP("view"), pc.portalSettings);
router.post("/settings/invite-defaults", authMiddleware, PORTAL_CLIENT, CP("edit"), v.inviteDefaults, pc.saveInviteDefaults);
router.post("/settings/onboarding-steps", authMiddleware, PORTAL_CLIENT, CP("edit"), v.onboardingStepCreate, pc.createOnboardingStep);
router.post("/settings/onboarding-steps/:stepKey", authMiddleware, PORTAL_CLIENT, CP("edit"), v.onboardingStepUpdate, pc.updateOnboardingStep);
router.post("/settings/onboarding-steps/:stepKey/move", authMiddleware, PORTAL_CLIENT, CP("edit"), v.onboardingStepMove, pc.moveOnboardingStep);
// Finance: a final invoice's supporting documents on the client's portal (14160).
// They are shared by sending the package (`/invoice-packages/:id/send`), once it
// is approved: here they are read, and withdrawn. MOD-51 is final invoices.
router.get("/invoice-bundles/:invoiceId", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-51", "view"), pc.staffInvoiceBundle);
// It used to share them at once. A tab still running an older bundle is told
// where to go, never served: nothing reaches a client before it is approved.
const bundleSunset = deprecate({
  sunset: "2027-03-31",
  replacement: "/api/tenant/invoice-packages/:id/send",
  // @french:keep a response header for whoever maintains the app; the refusal below is what a person reads
  reason: "The bills of an invoice are sent as one package, once approved.",
});
router.post("/invoice-bundles/:invoiceId", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-51", "edit"), bundleSunset, v.empty, pc.staffPublishBundle);
router.post("/invoice-bundles/:invoiceId/withdraw", authMiddleware, PORTAL_CLIENT, requirePermission("MOD-51", "edit"), v.empty, pc.staffWithdrawBundle);

module.exports = { basePath: "/portal", feature: null, router };
