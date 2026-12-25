"use strict";
/**
 * Who hears of a note, and whose name an @ may offer (owner, 25/12/2026), where
 * no database is needed: the route's guard, and that telling people can never
 * break the save. Who is told, record by record, is proved on a real database in
 * tests/integration/notes-tell-people.test.js.
 */
const mockReadPermissions = jest.fn();
jest.mock("../../src/middleware/rbac", () => ({ ...jest.requireActual("../../src/middleware/rbac"), readPermissions: mockReadPermissions }));
const mockNotifyMany = jest.fn();
jest.mock("../../src/modules/notification/notification.service", () => ({ notifyMany: mockNotifyMany }));

const controller = require("../../src/modules/notification/notification.controller");
const validator = require("../../src/modules/notification/notification.validator");
const { NOTE_MODULES } = require("../../src/shared/people/readers");
const { tellNote } = require("../../src/shared/notifications/notify-note");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  mockReadPermissions.mockReset();
  mockNotifyMany.mockReset().mockResolvedValue([]);
});

describe("GET /notifications/note-people", () => {
  const call = async (on, rows = []) => {
    const req = { query: { on }, identityDb: (fn) => fn({ query: async (sql) => ({ rows: /app_user/.test(sql) ? rows : [] }) }) };
    let refused = null;
    validator.notePeople(req, null, (err) => { refused = err || null; });
    if (refused) return { refused };
    return new Promise((resolve) => {
      controller.notePeople(req, { json: (body) => resolve({ body }) }, (err) => resolve({ refused: err }));
    });
  };

  it.each(Object.entries(NOTE_MODULES))("a note on a %s asks for the right to see %s", async (on, modules) => {
    mockReadPermissions.mockResolvedValue(modules.map(() => true));
    const { body } = await call(on, [{ user_id: A, name: "Aline Mbarga", avatar_ref: null }, { user_id: B, name: null, avatar_ref: null }]);
    expect(mockReadPermissions).toHaveBeenCalledWith(expect.anything(), modules.map((m) => [m, "view"]));
    // Nobody can type a person who has no name on file.
    expect(body.data.map((p) => p.user_id)).toEqual([A]);
  });

  it("refuses somebody who could not open that kind of record", async () => {
    mockReadPermissions.mockResolvedValue([false]);
    expect((await call("lead")).refused).toMatchObject({ code: "PERMISSION_DENIED", status: 403 });
    // A query is read on its file: the right to one without the other opens nothing.
    mockReadPermissions.mockResolvedValue([true, false]);
    expect((await call("q_ticket")).refused).toMatchObject({ code: "PERMISSION_DENIED", status: 403 });
  });

  it.each([undefined, "invoice"])("refuses what has no notes: %s", async (on) => {
    expect((await call(on)).refused).toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    expect(mockReadPermissions).not.toHaveBeenCalled();
  });
});

describe("tellNote never breaks the save", () => {
  const note = { moduleKey: "MOD-20", entityRef: `lead:${A}`, title: "Acme", text: "They called", actorId: A, on: [B] };

  it("a lookup that fails tells nobody and throws nothing", async () => {
    const broken = { query: jest.fn(async (sql) => { if (/app_user/.test(sql)) throw new Error("boom"); return { rows: [] }; }) };
    await expect(tellNote(broken, note)).resolves.toEqual({ named: [], told: [] });
    // The save's transaction is taken back to before the lookup, not left aborted.
    expect(broken.query.mock.calls.map((c) => c[0]).filter((s) => /SAVEPOINT/.test(s)).pop()).toMatch(/^ROLLBACK TO/);
  });

  it("a delivery that fails does not either", async () => {
    mockNotifyMany.mockRejectedValue(new Error("no relay"));
    const client = { query: async (sql) => ({ rows: /user_role/.test(sql) ? [{ user_id: B, name: "Bruno", avatar_ref: null }] : [] }) };
    await expect(tellNote(client, note)).resolves.toEqual({ named: [], told: [] });
    expect(mockNotifyMany).toHaveBeenCalledTimes(1);
  });
});
