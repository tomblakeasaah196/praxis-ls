"use strict";

/**
 * COMPANY MAIL ADMINISTRATION NEEDS MOD-72 AT APPROVE (owner's decision, 8 Dec 2026).
 *
 * Until then a role with Mail at Work (view + create + update) could open Company
 * Mail and administer every company mailbox: the routes were gated on `edit` or
 * `create`, and `GET /mail/me` reported `can_administer` from `can_update`.
 *
 * This drives the REAL router with the REAL `requirePermission` against stub grants
 * (the controller is a stand-in, so what is asserted is the gate and nothing else):
 *
 *   - a Work-only role is refused (403 PERMISSION_DENIED) on every administration
 *     endpoint, and still succeeds on everything it does with its OWN mail;
 *   - a role holding Approve succeeds on the administration endpoints;
 *   - the CEO passes, as everywhere.
 *
 * The endpoint list is written out on purpose and cross-checked against the mounted
 * router below: a route added later that is not in either list fails the
 * classification test, so "which side is it on?" has to be answered in review.
 */

// Express 4 does not await async middleware (the real `requirePermission` is async);
// the server installs this shim first, so the test does too.
require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");

const mockGrantsByRole = {
  work: [{ can_read: true, can_create: true, can_update: true, can_delete: false, can_approve: false }],
  approve: [{ can_read: true, can_create: true, can_update: true, can_delete: false, can_approve: true }],
  none: [],
};

jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: jest.fn(async (_c, { role_ids }) => mockGrantsByRole[role_ids[0]] || []),
  getUserScopeClosure: jest.fn(async () => []),
}));

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    const who = req.get("x-test-role") || "none";
    req.user = { user_id: `u-${who}`, role_ids: [who], is_ceo: who === "ceo" };
    next();
  },
}));
jest.mock("../../src/middleware/feature-gate", () => ({
  requireFeature: () => (_req, _res, next) => next(),
}));
// The controller is a stand-in: every handler answers 200. Only the gates are real.
jest.mock("../../src/modules/mail/mail/mail.controller", () => new Proxy({}, {
  get: (_t, key) => (key === "__esModule" ? undefined : (_req, res) => res.json({ ok: true, handler: String(key) })),
}));
jest.mock("../../src/modules/mail/mail/mail.validator", () => new Proxy({}, {
  get: (_t, key) => (key === "__esModule" ? undefined : (_req, _res, next) => next()),
}));

const { errorHandler } = require("../../src/middleware/error-handler");
const mailRoutes = require("../../src/modules/mail/mail/mail.routes");

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.identityDb = (fn) => fn({});
  next();
});
app.use(mailRoutes.basePath, mailRoutes.router);
app.use((err, req, res, next) => errorHandler(err, req, res, next));

const ID = "11111111-1111-4111-8111-111111111111";
const UID = "22222222-2222-4222-8222-222222222222";

/** [method, path] — company administration: Approve, nothing less. */
const ADMINISTRATION = [
  // Standing up a team address
  ["post", "/mail/mailboxes/shared"],
  ["get", "/mail/oauth/microsoft/start/shared"],
  ["get", "/mail/oauth/google/start/shared"],
  // Lifecycle of any company mailbox
  ["post", `/mail/mailboxes/${ID}/archive`],
  ["post", `/mail/mailboxes/${ID}/handover`],
  ["patch", `/mail/mailboxes/${ID}/limits`],
  // Shared-mailbox catalogue
  ["get", "/mail/catalogue"],
  ["post", "/mail/catalogue"],
  ["patch", "/mail/catalogue/BILLING"],
  // Who may work a mailbox, and the audit of it
  ["get", `/mail/mailboxes/${ID}/members`],
  ["post", `/mail/mailboxes/${ID}/members`],
  ["delete", `/mail/mailboxes/${ID}/members/${UID}`],
  ["get", "/mail/access-log"],
  // Company-wide send settings
  ["put", "/mail/settings/undo-window"],
  ["get", "/mail/send-points"],
  ["put", "/mail/send-points/INVOICE"],
  ["delete", "/mail/send-points/INVOICE"],
  // System email identities
  ["get", "/mail/senders"],
  ["post", "/mail/senders"],
  ["patch", `/mail/senders/${ID}`],
];

/** [method, path] — a person's OWN mail: Work is enough (ownership is checked again inside). */
const OWN_MAIL = [
  ["get", "/mail/me"],
  ["get", "/mail/mailboxes/mine"],
  // Scoped inside the controller: administrators all, everyone else own + granted.
  ["get", "/mail/mailboxes"],
  ["get", `/mail/mailboxes/${ID}/allowance`],
  ["get", "/mail/connect-methods"],
  ["get", "/mail/connections"],
  ["post", "/mail/connections"],
  ["patch", `/mail/connections/${ID}`],
  ["post", `/mail/connections/${ID}/test`],
  ["post", `/mail/connections/${ID}/sync`],
  // Where that Sync Now stands in the line (sync-now.js): the same gate as the press.
  ["get", `/mail/connections/${ID}/sync`],
  ["post", `/mail/connections/${ID}/default`],
  ["post", `/mail/connections/${ID}/disconnect`],
  ["get", "/mail/oauth/microsoft/start"],
  ["get", "/mail/oauth/google/start"],
  ["get", "/mail/settings/undo-window"],
  ["get", "/mail/threads"],
  ["get", "/mail/drafts"],
  ["post", "/mail/send"],
];

const call = (method, path, role) => request(app)[method](path).set("x-test-role", role).send({});

describe("company mail administration needs Approve", () => {
  describe.each(ADMINISTRATION)("%s %s", (method, path) => {
    test("a Work-only role is refused", async () => {
      const res = await call(method, path, "work");
      expect(res.status).toBe(403);
      expect(res.body.error && res.body.error.code).toBe("PERMISSION_DENIED");
    });
    test("a role with no Mail at all is refused", async () => {
      expect((await call(method, path, "none")).status).toBe(403);
    });
    test("a role holding Approve is let in", async () => {
      expect((await call(method, path, "approve")).status).toBe(200);
    });
    test("the CEO is let in", async () => {
      expect((await call(method, path, "ceo")).status).toBe(200);
    });
  });

  describe.each(OWN_MAIL)("own mail: %s %s", (method, path) => {
    test("a Work-only role still succeeds", async () => {
      expect((await call(method, path, "work")).status).toBe(200);
    });
    test("a role holding Approve succeeds too", async () => {
      expect((await call(method, path, "approve")).status).toBe(200);
    });
  });

  test("every route that touches company mailboxes is classified in one of the two lists", () => {
    const listed = [...ADMINISTRATION, ...OWN_MAIL].map(([m, path]) => [m, path.replace(/^\/mail/, "")]);
    const mounted = [];
    for (const layer of mailRoutes.router.stack) {
      if (!layer.route) continue;
      for (const m of Object.keys(layer.route.methods)) mounted.push([m, layer.route.path]);
    }
    // The part of the surface this decision classifies. Anything new under these
    // prefixes has to be put on a list above, and so argued for in review.
    const scoped = mounted.filter(([, p]) => /^[/](mailboxes|catalogue|access-log|send-points|senders|settings|connections|oauth)([/]|$)/.test(p));
    expect(scoped.length).toBeGreaterThan(20);
    const covers = ([m, pattern]) => {
      const rx = new RegExp("^" + pattern.replace(/:[A-Za-z]+/g, "[^/]+") + "$");
      return listed.some(([lm, lp]) => lm === m && rx.test(lp));
    };
    // Pre-auth provider callbacks and webhooks carry a signed state instead of a
    // user, so they sit on neither list.
    const preAuth = /^\/oauth\/(microsoft|google|microsoft\/admin-consent)\/callback$/;
    // Read-only helpers every connect form needs; they disclose nothing about the company.
    const helpers = /^\/(autodiscover|cpanel-preset|zoho-preset|oauth\/microsoft\/admin-consent)$/;
    const unclassified = scoped
      .filter(([, p]) => !preAuth.test(p) && !helpers.test(p))
      .filter((r) => !covers(r))
      .map(([m, p]) => `${m} ${p}`);
    expect(unclassified).toEqual([]);
  });
});
