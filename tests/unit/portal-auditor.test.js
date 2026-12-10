"use strict";
/**
 * What an auditor's login opens (SET-19, owner decision of 10/12/2026):
 * "For now let them see the full Audit Log. Full."
 *
 * Three properties, each read off the mounted router rather than off a list
 * that could drift from it:
 *
 *   1. An AUDITOR grant opens the Audit Log, read with the staff Audit Log's
 *      own reader, and their "(Auditor)" conversations with staff in Smart
 *      Comms (owner answer, same day: the data room becomes a conversation).
 *      Nothing else: no statements, no trial balance, no client data.
 *   2. The only thing an auditor writes is a message in their own
 *      conversation (and opening one, and a read mark). The list is pinned by
 *      name, and so are the routes open to ANY portal login (their own
 *      account: who they are, their name, devices, notifications), so a new
 *      one is a decision someone makes here, not an accident.
 *   3. The investor portal is gone: no route asks for an INVESTOR grant.
 *
 * Why the router and not a request: portalAuth decides by grant, and a CLIENT
 * route already refuses a login with no CLIENT grant (portal-auth.test.js,
 * "refuses a valid token that has no grant for the portal it asked for"). The
 * remaining risk is a route that asks for the wrong grant, or none, and only
 * the router can show that.
 */
const { router } = require("../../src/modules/portal_auth/portal_auth.routes");
const auditLog = require("../../src/modules/security/audit_ledger/audit_ledger.controller");

/** Every route with the grant its portal gate asks for (`undefined`: no portal gate). */
const routes = router.stack
  .filter((l) => l.route)
  .map((l) => {
    const gate = l.route.stack.find((s) => s.handle && s.handle.name === "portalAuthCheck");
    return {
      method: Object.keys(l.route.methods)[0].toUpperCase(),
      path: l.route.path,
      grant: gate ? gate.handle.portal : undefined,
      handlers: l.route.stack.map((s) => s.handle),
    };
  });
const sig = (r) => `${r.method} ${r.path}`;

describe("an auditor's login", () => {
  const auditor = routes.filter((r) => r.grant === "AUDITOR");

  it("opens the full Audit Log and their own conversations, nothing else", () => {
    expect(auditor.map(sig).sort()).toEqual([
      "GET /auditor/audit-log",
      "GET /auditor/conversations",
      "GET /auditor/conversations/:groupId/files/:attachmentId",
      "GET /auditor/conversations/:groupId/messages",
      "GET /auditor/people",
      "POST /auditor/conversations",
      "POST /auditor/conversations/:groupId/messages",
      "POST /auditor/conversations/:groupId/read",
    ]);
  });

  it("reads the Audit Log with the staff Audit Log's own reader, so the two never disagree", () => {
    const route = auditor.find((r) => r.path === "/auditor/audit-log");
    expect(route.handlers[route.handlers.length - 1]).toBe(auditLog.list);
  });

  it("writes only into their own conversations", () => {
    for (const r of auditor.filter((x) => x.method !== "GET")) {
      expect(r.path.startsWith("/auditor/conversations")).toBe(true);
    }
  });

  it("reaches no client route", () => {
    // "/client" and "/client/…": the client contact's portal ("/clients/…" is staff's).
    for (const r of routes.filter((x) => x.path === "/client" || x.path.startsWith("/client/"))) {
      expect(r.grant).toBe("CLIENT");
    }
  });

  it("opens only its own account on the routes any portal login may use", () => {
    // portalAuth() with no grant: open to a client contact and an auditor alike.
    // Each is the signed-in person's own account, never the tenant's data.
    const any = routes.filter((r) => r.grant === null).map(sig).sort();
    expect(any).toEqual([
      "DELETE /auth/passkeys/:id",
      "GET /auth/passkeys",
      "GET /auth/sessions",
      "GET /me",
      "POST /auth/passkey/register/options",
      "POST /auth/passkey/register/verify",
      "POST /auth/sessions/:id/revoke",
      "POST /me/profile",
    ]);
  });
});

describe("the investor portal", () => {
  it("is gone: no route asks for an INVESTOR grant", () => {
    expect(routes.filter((r) => r.grant === "INVESTOR")).toEqual([]);
    expect(routes.map((r) => r.path)).not.toContain("/investor");
  });
});
