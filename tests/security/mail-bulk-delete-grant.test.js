/**
 * A bulk delete for ever asks for the `delete` grant.
 *
 * `POST /mail/threads/bulk` is one path over eight verbs and was mounted on
 * `edit` alone. `op: "delete"` removes correspondence permanently, so a role that
 * could star a conversation could also delete five hundred of them in one
 * request, without the `delete` grant that `DELETE /mail/threads/:id` and
 * `POST /mail/folders/empty` both ask for. The inbox had been hiding the button
 * from such a role (08/12/2026), but the server is the boundary and it accepted
 * the request anyway.
 *
 * These tests drive the REAL mounted route, its middleware stack in order, with
 * only the grant lookup, the feature flag and the service behind the controller
 * replaced. A test of the helper alone would still pass if somebody moved the
 * helper off the route, which is the failure that matters.
 */
"use strict";

jest.mock("../../src/middleware/feature-gate", () => ({
  ...jest.requireActual("../../src/middleware/feature-gate"),
  // The flag is somebody else's gate (mail-feature-gating.test.js pins that the
  // route carries it); here it only has to let the request through.
  requireFeature: () => (_req, _res, next) => next(),
}));

const fs = require("fs");
const path = require("path");

const identityCache = require("../../src/shared/cache/identity-cache");
const threadService = require("../../src/modules/mail/mail/thread.service");
const { router } = require("../../src/modules/mail/mail/mail.routes");
const { BULK_OP_ACTION, FALLBACK, bulkOpAction } = require("../../src/modules/mail/mail/bulk-permission");
const { ACTION_COLUMN } = require("../../src/middleware/rbac");

const THREAD = "11111111-1111-4111-8111-111111111111";
const LABEL = "22222222-2222-4222-8222-222222222222";

/** A `permission` row for MOD-72 with exactly these columns on. */
const grant = (cols) => ({
  can_create: false, can_read: true, can_update: false, can_delete: false, can_approve: false, ...cols,
});

const EDIT_ONLY = grant({ can_update: true });
const EDIT_AND_DELETE = grant({ can_update: true, can_delete: true });
const DELETE_ONLY = grant({ can_delete: true });
const READ_ONLY = grant({});

/** The body each op needs to get past the validator. */
const body = (op) => ({
  ids: [THREAD],
  op,
  ...(op === "move" ? { folder: "ARCHIVE" } : {}),
  ...(op === "label" || op === "unlabel" ? { label_id: LABEL } : {}),
});

const route = router.stack.find((l) => l.route && l.route.path === "/threads/bulk" && l.route.methods.post).route;

/**
 * Walk the route's own stack the way Express would: each handler may call next,
 * pass an error, or answer. A rejected promise is a refusal, as it is under the
 * Layer patch in shared/http/async-safe.js.
 */
async function call({ grants, ceo = false, payload }) {
  identityCache.getGrants.mockResolvedValue(grants ? [grants] : []);
  const req = {
    user: { user_id: "user-1", role_ids: ["role-1"], is_ceo: ceo },
    body: payload,
    identityDb: (fn) => fn({}),
  };
  const res = { body: undefined, json(b) { this.body = b; return this; } };

  for (const layer of route.stack) {
    let error = null;
    let passed = false;
    await new Promise((resolve) => {
      const next = (err) => { error = err || null; passed = true; resolve(); };
      Promise.resolve()
        .then(() => layer.handle(req, res, next))
        .then(() => setImmediate(resolve), (err) => { error = err; resolve(); });
    });
    if (error) return { refused: error, res };
    if (!passed) break;
  }
  return { refused: null, res };
}

beforeEach(() => {
  jest.spyOn(identityCache, "getGrants");
  jest.spyOn(identityCache, "getUserScopeClosure").mockResolvedValue([]);
  jest.spyOn(threadService, "bulk").mockImplementation(async (_c, _actor, { op, ids }) => ({
    op, succeeded: ids.length, failed: [],
  }));
});

afterEach(() => jest.restoreAllMocks());

const ORGANISING_OPS = ["read", "unread", "star", "unstar", "move", "label", "unlabel"];

describe("a role with edit and no delete", () => {
  it("is refused a bulk delete for ever", async () => {
    const r = await call({ grants: EDIT_ONLY, payload: body("delete") });
    expect(r.refused).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
    expect(r.refused.message).toBe("No permission for MOD-72.delete");
    // Refused before the service, not undone after it.
    expect(threadService.bulk).not.toHaveBeenCalled();
  });

  it("is still allowed a bulk move", async () => {
    const r = await call({ grants: EDIT_ONLY, payload: body("move") });
    expect(r.refused).toBeNull();
    expect(threadService.bulk).toHaveBeenCalledTimes(1);
    expect(threadService.bulk.mock.calls[0][2]).toMatchObject({ op: "move", folder: "ARCHIVE", ids: [THREAD] });
    expect(r.res.body).toEqual({ data: { op: "move", succeeded: 1, failed: [] } });
  });

  it.each(ORGANISING_OPS)("is still allowed bulk %s", async (op) => {
    const r = await call({ grants: EDIT_ONLY, payload: body(op) });
    expect(r.refused).toBeNull();
    expect(threadService.bulk).toHaveBeenCalledTimes(1);
    expect(threadService.bulk.mock.calls[0][2].op).toBe(op);
  });
});

describe("a role with delete", () => {
  it("is allowed a bulk delete for ever", async () => {
    const r = await call({ grants: EDIT_AND_DELETE, payload: body("delete") });
    expect(r.refused).toBeNull();
    expect(threadService.bulk).toHaveBeenCalledTimes(1);
    expect(threadService.bulk.mock.calls[0][2]).toMatchObject({ op: "delete", ids: [THREAD] });
    expect(r.res.body).toEqual({ data: { op: "delete", succeeded: 1, failed: [] } });
  });

  it("is allowed a bulk move as well", async () => {
    const r = await call({ grants: EDIT_AND_DELETE, payload: body("move") });
    expect(r.refused).toBeNull();
    expect(threadService.bulk).toHaveBeenCalledTimes(1);
  });
});

describe("nobody gains access", () => {
  it("a role with delete but not edit is refused, as it was before", async () => {
    // The route's own `edit` floor stands. Replacing it with `delete` for this
    // op would hand a delete-only role a route it could not reach yesterday, and
    // this change is meant to tighten one operation and loosen nothing.
    for (const op of ["delete", "move"]) {
      const r = await call({ grants: DELETE_ONLY, payload: body(op) });
      expect(r.refused).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
      expect(r.refused.message).toBe("No permission for MOD-72.edit");
    }
    expect(threadService.bulk).not.toHaveBeenCalled();
  });

  it("a role that can only read is refused every op", async () => {
    for (const op of [...ORGANISING_OPS, "delete"]) {
      const r = await call({ grants: READ_ONLY, payload: body(op) });
      expect(r.refused).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
    }
    expect(threadService.bulk).not.toHaveBeenCalled();
  });

  it("a role with no MOD-72 grant at all is refused every op", async () => {
    for (const op of [...ORGANISING_OPS, "delete"]) {
      const r = await call({ grants: null, payload: body(op) });
      expect(r.refused).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
    }
    expect(threadService.bulk).not.toHaveBeenCalled();
  });

  it("the CEO is unchanged: allowed every op, as everywhere", async () => {
    for (const op of [...ORGANISING_OPS, "delete"]) {
      const r = await call({ grants: null, ceo: true, payload: body(op) });
      expect(r.refused).toBeNull();
    }
    expect(threadService.bulk).toHaveBeenCalledTimes(ORGANISING_OPS.length + 1);
  });

  it("an op the validator does not know is a 422 before any grant is asked about it", async () => {
    // The body is shape-checked before it is allowed to choose its own gate.
    const r = await call({ grants: EDIT_ONLY, payload: { ids: [THREAD], op: "purge" } });
    expect(r.refused).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
    expect(threadService.bulk).not.toHaveBeenCalled();
  });
});

describe("the op-to-grant map", () => {
  const validatorSrc = fs.readFileSync(
    path.resolve(__dirname, "../../src/modules/mail/mail/mail.validator.js"), "utf8",
  );
  const enumSrc = (validatorSrc.match(/threadBulk: z\.object\(\{[\s\S]*?op: z\.enum\(\[([^\]]+)\]\)/) || [])[1] || "";
  const VALIDATOR_OPS = [...enumSrc.matchAll(/"(\w+)"/g)].map((m) => m[1]);

  it("reads the verbs the validator accepts, or this suite proves nothing", () => {
    expect(VALIDATOR_OPS).toContain("delete");
    expect(VALIDATOR_OPS.length).toBeGreaterThanOrEqual(8);
  });

  it("classifies every verb the validator accepts, so none reaches the fallback unseen", () => {
    expect(Object.keys(BULK_OP_ACTION).sort()).toEqual([...VALIDATOR_OPS].sort());
  });

  it("asks for delete for `delete` and edit for everything else", () => {
    expect(BULK_OP_ACTION.delete).toBe("delete");
    for (const op of ORGANISING_OPS) expect(BULK_OP_ACTION[op]).toBe("edit");
  });

  it("names only actions rbac.js knows", () => {
    for (const action of [...Object.values(BULK_OP_ACTION), FALLBACK])
      expect(Object.keys(ACTION_COLUMN)).toContain(action);
  });

  it("falls back to delete, the strict end, for a verb nobody classified", () => {
    expect(FALLBACK).toBe("delete");
    expect(bulkOpAction("a_verb_added_later")).toBe("delete");
    expect(bulkOpAction(undefined)).toBe("delete");
    // `constructor` is a key every object has, and a truthy one.
    expect(bulkOpAction("constructor")).toBe("delete");
    expect(bulkOpAction("toString")).toBe("delete");
  });

  it("cannot be edited by whoever imports it", () => {
    expect(Object.isFrozen(BULK_OP_ACTION)).toBe(true);
  });
});
