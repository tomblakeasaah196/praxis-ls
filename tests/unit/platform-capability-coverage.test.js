"use strict";

/**
 * Structural guard for the platform (Praxis-staff) API surface.
 *
 * Audit SEC-H2 / API F-20 (2026-08-04): eight routes under /api/platform —
 * the `/settings/*` and `/ai-vendors/*` credential store — carried
 * `platformAuth` but no `requireCap`. Any authenticated platform user of any
 * role could therefore read and rotate the deployment's S3, Geoapify, VAPID and
 * AI-vendor credentials. The other 35 routes in the same file were gated
 * correctly, which is precisely why it went unnoticed: nothing checked the set.
 *
 * This test asserts the property rather than the fix. Adding an ungated route
 * to platform.routes.js fails here, whether or not anyone remembers this
 * finding — which is the whole point. A control nobody tests is how the last
 * one stopped working.
 *
 * Deliberately introspects the real Express router stack instead of grepping
 * the source, because a `requireCap(...)` sitting in the file but never applied
 * to a route would pass a grep and fail a request.
 */

const router = require("../../src/modules/platform/platform.routes");
const { CAP_CATALOGUE } = require("../../src/middleware/platform-auth");

/**
 * The only routes allowed to carry no capability check: obtaining a token in
 * the first place. Both are mounted BEFORE `router.use(platformAuth)`, so they
 * are also the only two that are genuinely anonymous.
 *
 * Adding to this list should be hard. Each entry is an unauthenticated,
 * unauthorised entry point into the Praxis-staff API.
 */
const PUBLIC = new Set([
  "post /auth/login",
  "post /auth/refresh",
  // Quick PIN sign-in (0132): the email and four digits instead of the
  // password. Rate limited with the password's own limiter, and its answer is
  // identical for an unknown email (platform-quick-pin.test.js).
  "post /auth/pin/login",
  // The CEO's purge approval (0142, PRG-04). The caller is the tenant's CEO,
  // who has no console account: the credential is the 256-bit token in the
  // emailed link, stored only as its sha256, single use and valid 72 hours.
  // Rate limited with the login limiter. The view shows what would be deleted
  // and nothing else; approving moves the request to "approved", which still
  // needs a Root Admin's password AND emailed code to run. Single use and the
  // refusal of an unknown token are tested in tests/integration/purge-console.test.js.
  "get /purge-approval/:token",
  "post /purge-approval/:token",
]);

/**
 * Authenticated routes whose authorisation is per-ROW rather than per-ROLE.
 *
 * This list is NOT an exemption from authorisation — it is a different axis of
 * it, and the distinction is the whole reason it exists separately from PUBLIC.
 * Every other route on this router acts on a SHARED resource (a tenant, a plan,
 * a credential, another user), where "which role are you" is the right question.
 * These four act on rows that belong to the caller, where it is not: the query
 * itself carries `to_user_id = <caller>`, so the check is made once per row and
 * cannot be widened by a role grant.
 *
 * WHY NOT JUST ADD A CAPABILITY. Two bad options and no good one:
 *   - Gate on `errors.read` — then a PLATFORM_SUPPORT user who is SENT a
 *     notification (the Share modal lists every platform user) cannot open it.
 *     The message is delivered, badged, and unreadable, with no error anywhere.
 *   - Invent `notifications.read` and grant it to all three built-in roles —
 *     a gate that denies nobody. This repo has a name for those: "a control
 *     that is counted but does not bite."
 *
 * THE COST, STATED PLAINLY: a structural test cannot see a WHERE clause, so
 * these four routes are the only ones on this router whose protection is not
 * proven here. That protection is asserted behaviourally instead, in
 * tests/unit/platform-notifications-health.test.js — "scopes markRead by
 * recipient, so a guessed uuid is a 404" and its siblings. If you add a route
 * to this list, add the matching row-scoping test in the same commit, or the
 * guarantee moves from "tested elsewhere" to "asserted in a comment".
 */
const SELF_SCOPED = new Set([
  "get /notifications",
  "get /notifications/unread-count",
  "post /notifications/read-all",
  "post /notifications/:id/read",
  // Alerts on this device (0120): the signed-in user's own browsers. Subscribe
  // writes the row against the caller, unsubscribe deletes only the caller's
  // row, and the key is the deploy's PUBLIC half. Row scoping is tested in
  // platform-push-devices.test.js.
  "get /push/key",
  "post /push/subscribe",
  "post /push/unsubscribe",
  // Who am I (PR 3): the caller's own user and capabilities, taken from the
  // verified token (req.platformUser), with no parameter that could name
  // anyone else. Gating it on a capability would lock a person out of
  // learning their own permissions. Scoping is tested in
  // platform-refresh-grace.test.js ("answers for the caller only").
  "get /me",
  // Staff profiles (0131): the caller's own profile and photo. Every handler
  // passes the CALLER's id to the service and takes no id from the path or
  // body, and the body validator is strict (no role, no is_active). Scoping is
  // tested in platform-user-profile.test.js, "the /me routes act on the caller".
  "get /me/profile",
  "patch /me/profile",
  "get /me/avatar",
  "post /me/avatar",
  "delete /me/avatar",
  // Quick PIN (0132): the caller's own PIN. Every handler passes the CALLER's
  // id and takes none from the path or body, and the set validator is strict.
  // Scoping is tested in platform-quick-pin.test.js, "the /me/pin handlers act
  // on the caller".
  "get /me/pin",
  "put /me/pin",
  "delete /me/pin",
]);

/** Flatten an Express router into [{ method, path, handlerNames }]. */
function routesOf(r, prefix = "") {
  const out = [];
  for (const layer of r.stack || []) {
    if (layer.route) {
      const path = prefix + layer.route.path;
      const names = (layer.route.stack || []).map((h) => h.name);
      for (const method of Object.keys(layer.route.methods)) {
        out.push({ method, path, key: `${method} ${path}`, names });
      }
    } else if (layer.handle && layer.handle.stack) {
      out.push(...routesOf(layer.handle, prefix));
    }
  }
  return out;
}

/**
 * The ops server's backup channel (doc/OPS_PLATFORM_PLAN.md decision 5). The
 * caller is a SERVER, so no console capability applies; each route must carry
 * `backupAgentCheck` instead, which accepts only the token derived from the
 * backup key. Asserted below, so an ungated route added here still fails.
 */
const AGENT = new Set(["get /catalogue", "get /file", "post /report", "get /host-settings"]);

const routes = routesOf(router);
const gated = routes.filter(
  (r) => !PUBLIC.has(r.key) && !SELF_SCOPED.has(r.key) && !AGENT.has(r.key),
);

describe("the ops server's backup channel", () => {
  it.each([...AGENT].map((k) => [k]))("%s carries the agent check", (key) => {
    const route = routes.find((r) => r.key === key);
    expect(route).toBeDefined();
    expect(route.names).toContain("backupAgentCheck");
  });
});

describe("platform API — every authenticated route carries a capability gate", () => {
  it("introspects a non-trivial route table", () => {
    // Guards against the test silently passing because routesOf() returned [].
    expect(routes.length).toBeGreaterThan(40);
    expect(gated.length).toBeGreaterThan(40);
  });

  it("mounts platformAuth for the whole router", () => {
    const names = (router.stack || []).map(
      (l) => l.name || (l.handle && l.handle.name),
    );
    expect(names).toContain("platformAuth");
  });

  /**
   * The names an authorisation gate can have on this router.
   *
   * BOTH were called `check` until API-F23. `requireCap` and `requirePlatformRole`
   * each returned `function check(...)`, which is generic enough that nothing
   * reading the mounted routers could tell an authorisation step from any other
   * middleware — so the contract snapshot classified every platform route,
   * including `DELETE /tenants/:slug`, as "authenticated with no permission
   * check". They are now `platformCapCheck` and `platformRoleCheck`.
   *
   * THIS TEST BREAKING IS THE POINT, AND ALSO THE WARNING. Renaming a function
   * turned 53 assertions red, which is precisely the fragility TC-Q6 describes:
   * a guard that identifies middleware BY NAME stops guarding the moment someone
   * renames or wraps it, and here it failed loudly only because the rename was
   * deliberate. A wrapper — `asyncHandler(requireCap('x'))` — would have made it
   * fail silently instead, reporting every route ungated.
   *
   * Kept name-based rather than converted to identity matching because these are
   * FACTORY-produced closures: `requireCap('a')` and `requireCap('b')` are
   * different function objects, so there is no single reference to compare
   * against. The honest fix is a tag on the returned function (as
   * `makeLimiter` does with `praxisRateLimit`), which is a small change worth
   * making next time this file is touched.
   */
  const GATE_NAMES = ["platformCapCheck", "platformRoleCheck"];
  const isGated = (names) => names.some((n) => GATE_NAMES.includes(n));

  it.each(gated.map((r) => [r.key, r]))("%s is gated", (_key, route) => {
    // Either gate is an authorisation decision — an ungated route has neither.
    expect(isGated(route.names)).toBe(true);
  });

  describe("the credential store specifically (SEC-H2 / API F-20)", () => {
    // Named individually so a regression names the finding, not just a path.
    const CREDENTIAL_ROUTES = [
      "get /settings",
      "post /settings/push/vapid/generate",
      "get /settings/:section/:key",
      "put /settings/:section/:key",
      "post /settings/:section/:key/test",
      "get /ai-vendors",
      "put /ai-vendors/:vendor",
      "post /ai-vendors/:vendor/test",
    ];

    it.each(CREDENTIAL_ROUTES)("%s exists and is gated", (key) => {
      const route = routes.find((r) => r.key === key);
      expect(route).toBeDefined();
      expect(isGated(route.names)).toBe(true);
    });
  });

  it("settings.read / settings.write are in the capability catalogue", () => {
    // The console renders the permission matrix from this list. A gate on a
    // capability the catalogue does not expose is a capability no one can grant,
    // which locks out every non-root role permanently rather than gating them.
    expect(CAP_CATALOGUE).toContain("settings.read");
    expect(CAP_CATALOGUE).toContain("settings.write");
  });

  it("the public allow-list has not grown", () => {
    // A deliberate tripwire. Widening the anonymous surface should require
    // editing a test that says, in words, what you are widening it to.
    // Widened on purpose by the CEO's purge approval link (0142): a token in
    // an email, single use, 72 hours, and approving alone deletes nothing.
    expect([...PUBLIC].sort()).toEqual([
      "get /purge-approval/:token",
      "post /auth/login",
      "post /auth/pin/login",
      "post /auth/refresh",
      "post /purge-approval/:token",
    ]);
  });

  describe("self-scoped routes", () => {
    it("the self-scoped allow-list has not grown", () => {
      // Same tripwire as PUBLIC, for the same reason. Every entry here is a
      // route this file cannot prove is protected.
      expect([...SELF_SCOPED].sort()).toEqual([
        "delete /me/avatar",
        "delete /me/pin",
        "get /me",
        "get /me/avatar",
        "get /me/pin",
        "get /me/profile",
        "get /notifications",
        "get /notifications/unread-count",
        "get /push/key",
        "patch /me/profile",
        "post /me/avatar",
        "post /notifications/:id/read",
        "post /notifications/read-all",
        "post /push/subscribe",
        "post /push/unsubscribe",
        "put /me/pin",
      ]);
    });

    it("every self-scoped entry is a real mounted route", () => {
      // Stops the list rotting into a way to silence the gate: a typo'd or
      // deleted path would otherwise sit here exempting nothing while looking
      // like it exempts something.
      for (const key of SELF_SCOPED) {
        expect(routes.find((r) => r.key === key)).toBeDefined();
      }
    });

    it("SENDING a notification is still capability-gated", () => {
      // The asymmetry is the point. Reading your own mail needs no role;
      // putting something in someone else's does — you may only forward an
      // error you are allowed to see.
      const send = routes.find((r) => r.key === "post /notifications");
      expect(send).toBeDefined();
      expect(isGated(send.names)).toBe(true);
    });
  });
});
