"use strict";
/**
 * Praxis AI action cards, 10/12/2026.
 *
 *   · one payload check, shared by the server and the card
 *     (packages/shared/rules/ai-payload-check.js);
 *   · a card whose draft failed that check can be confirmed once fixed, and a
 *     confirm-time problem is a 422 naming the field;
 *   · a person is picked from find_assignees when Security's user list is not
 *     held, `force` is never drawn, and a repeat rule is a Repeats widget;
 *   · the AI's event Type is the calendar screen's own list.
 */
jest.mock("../../src/modules/ai/governance/governance.service", () => ({
  canUseFeature: jest.fn(async () => ({ allowed: true })),
}));
jest.mock("../../src/services/ai/action-authz", () => ({ assertAllowed: jest.fn(async () => {}) }));

const check = require("@praxis/shared/rules/ai-payload-check");
const { buildFieldMeta, resolveRef, optionLabel } = require("../../src/services/ai/action-fields");
const { confirmAction } = require("../../src/services/ai/orchestrator.service");
const { zodToJsonSchema } = require("../../src/services/ai/action-registrar");
const { EVENT_TYPES } = require("@praxis/shared/rules/calendar-event-types");

const schema = {
  type: "object",
  properties: {
    title: { type: "string", maxLength: 20 },
    owner_id: { type: "string", format: "uuid" },
    due_at: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2})?$" },
  },
  required: ["title"],
};

describe("the shared payload check", () => {
  test("keeps the sentences the run stores, and adds a note for under the field", () => {
    const out = check.payloadProblems(schema, { owner_id: "Brice", due_at: "2026-02-31" });
    expect(out).toEqual([
      { field: "title", message: "missing 'title'", note: "Required" },
      { field: "owner_id", message: "'owner_id' must be a uuid", note: "Pick one from the list" },
      { field: "due_at", message: "'due_at' is not a real date", note: "Not a real date" },
    ]);
    expect(check.validatePayload(schema, { owner_id: "Brice" })).toEqual(["missing 'title'", "'owner_id' must be a uuid"]);
  });

  test("never echoes the value", () => {
    const out = check.validatePayload(schema, { title: "x", owner_id: "brice@example.com" });
    expect(out.join(" ")).not.toMatch(/brice/);
  });

  test("checks one field the way the whole payload is checked", () => {
    expect(check.fieldProblem("title", schema.properties.title, "", true).note).toBe("Required");
    expect(check.fieldProblem("title", schema.properties.title, "", false)).toBeNull();
    expect(check.fieldProblem("title", schema.properties.title, "a".repeat(21), true).note).toBe("At most 20 characters");
  });

  test("reads stored sentences back into notes for a card restored from history", () => {
    expect(check.notesFromMessages(["missing 'title'", "'owner_id' must be a uuid", "'n' must be at least 3"])).toEqual({
      title: "Required",
      owner_id: "Pick one from the list",
      n: "At least 3",
    });
  });
});

describe("the card's fields", () => {
  test("a person is picked from find_assignees when Security's user list is not held", () => {
    expect(resolveRef("assigned_to", new Set(["find_assignees"]))).toBe("find_assignees");
    expect(resolveRef("user_id", new Set(["list_users", "find_assignees"]))).toBe("list_users");
    expect(resolveRef("owner_id", new Set())).toBeNull();
  });

  test("force is never drawn, and a repeat rule is a Repeats widget", () => {
    const meta = buildFieldMeta({ properties: { force: { type: "boolean" }, recurrence_rule: { type: "string" } } }, new Set());
    expect(meta.force).toBeUndefined();
    expect(meta.recurrence_rule).toEqual({ label: "Repeats", required: false, widget: "recurrence" });
  });

  test("a currency is picked from the tenant's list, an incoterm from the eleven", () => {
    const meta = buildFieldMeta(
      { properties: { currency: { type: "string" }, salary_currency: { type: "string" }, incoterm: { type: "string" } } },
      new Set(["list_currencies"]),
    );
    expect(meta.currency).toMatchObject({ widget: "select", ref: "list_currencies" });
    expect(meta.salary_currency).toMatchObject({ widget: "select", ref: "list_currencies" });
    expect(meta.incoterm.options).toHaveLength(11);
    expect(meta.incoterm.options[0]).toEqual({ value: "EXW", label: "EXW (Ex Works)" });
    // Without the read, a short box rather than a picker that cannot load.
    expect(buildFieldMeta({ properties: { currency: { type: "string" } } }, new Set()).currency).toMatchObject({ widget: "text", maxLength: 3 });
  });

  test("a row keyed by a code is valued by its code", () => {
    const { rowsToOptions } = require("../../src/services/ai/action-fields");
    expect(rowsToOptions([{ code: "XAF", name: "CFA franc", is_base: true }])).toEqual([{ value: "XAF", label: "XAF (CFA franc)" }]);
  });

  test("a lower-case code reads Title Case, a sentence is left alone", () => {
    expect(optionLabel("meeting")).toBe("Meeting");
    expect(optionLabel("IN_PROGRESS")).toBe("In Progress");
    expect(optionLabel("Book a room")).toBe("Book a room");
  });

  test("the AI's event Type is the calendar screen's list, for create and update", () => {
    const manifest = require("../../src/modules/dashboard/workspace/workspace.ai");
    for (const key of ["create_calendar_event", "update_calendar_event"]) {
      const w = manifest.writes.find((x) => x.key === key);
      expect(zodToJsonSchema(w.schema).properties.event_type.enum).toEqual([...EVENT_TYPES]);
    }
  });
});

describe("confirming a card", () => {
  function fakeClient(run) {
    const calls = [];
    return {
      calls,
      query: jest.fn(async (sql, params) => {
        calls.push({ sql, params });
        if (/FROM ai_action_run WHERE action_run_id/.test(sql)) return { rows: [run] };
        if (/SELECT payload_schema FROM ai_action_catalogue/.test(sql)) return { rows: [{ payload_schema: schema }] };
        if (/SELECT action_key, required_permission/.test(sql)) return { rows: [{ action_key: run.action_key, required_permission: "MOD-00A:create", is_write: true }] };
        return { rows: [] };
      }),
    };
  }
  const user = { user_id: "u1", role_ids: [] };
  const base = { action_run_id: "r1", action_key: "create_task", conversation_id: null, proposed_payload: { owner_id: "Brice" } };

  test("a draft that failed the check runs once the person has fixed it", async () => {
    const run = { ...base, status: "VALIDATION_FAILED" };
    const client = fakeClient(run);
    const exec = jest.fn(async () => ({ entity_ref: "task:1" }));
    const out = await confirmAction({ client, user, actionRunId: "r1", registry: { create_task: exec }, payload: { title: "Call" } });
    expect(out.ok).toBe(true);
    expect(exec).toHaveBeenCalledWith(expect.objectContaining({ payload: { title: "Call" } }));
    expect(client.calls.some((c) => /status='AWAITING_CONFIRM', validation_error=NULL/.test(c.sql))).toBe(true);
  });

  test("it is still refused with nothing fixed", async () => {
    const client = fakeClient({ ...base, status: "VALIDATION_FAILED" });
    await expect(confirmAction({ client, user, actionRunId: "r1", registry: { create_task: jest.fn() } })).rejects.toThrow(
      "cannot confirm in state VALIDATION_FAILED",
    );
  });

  test("a problem at confirm is a 422 naming the field", async () => {
    const client = fakeClient({ ...base, status: "AWAITING_CONFIRM" });
    const exec = jest.fn();
    await expect(
      confirmAction({ client, user, actionRunId: "r1", registry: { create_task: exec }, payload: { title: "Call", owner_id: "Brice" } }),
    ).rejects.toMatchObject({ status: 422, code: "VALIDATION_ERROR", details: { owner_id: ["Pick one from the list"] } });
    expect(exec).not.toHaveBeenCalled();
  });
});
