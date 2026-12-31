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
 *
 * And 31/12/2026: a list that is of one record is offered on a card that says
 * which, and asked with it; a record is chosen by its number and its name.
 */
jest.mock("../../src/modules/ai/governance/governance.service", () => ({
  canUseFeature: jest.fn(async () => ({ allowed: true })),
}));
jest.mock("../../src/services/ai/action-authz", () => ({ assertAllowed: jest.fn(async () => {}) }));

const check = require("@praxis/shared/rules/ai-payload-check");
const { buildFieldMeta, choicesFrom, resolveRef, rowsToOptions, optionLabel } = require("../../src/services/ai/action-fields");
const { confirmAction } = require("../../src/services/ai/orchestrator.service");
const { buildCatalogue, zodToJsonSchema } = require("../../src/services/ai/action-registrar");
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

describe("the lists a card chooses from", () => {
  const catalogue = buildCatalogue().filter((t) => t.ai_enabled);
  const schemaOf = (key) => catalogue.find((t) => t.action_key === key).payload_schema;
  const card = (key, reads = choicesFrom(catalogue)) => buildFieldMeta(schemaOf(key), reads);

  test("a list of one record is asked with the field that says which", () => {
    expect(card("set_applicant_status").applicant_id).toMatchObject({ widget: "select", ref: "list_applicants", of: ["vacancy_id"] });
    expect(card("withdraw_tax_code_version").tax_code_id).toMatchObject({ ref: "list_tax_codes", of: ["jurisdiction_id"] });
    expect(card("set_outbound_line_flags").outbound_line_id).toMatchObject({ ref: "list_outbound_lines", of: ["outbound_order_id"] });
  });

  test("a card that does not say which is offered every candidate, not a list that cannot answer", () => {
    for (const key of ["create_talent", "update_talent"]) {
      expect(card(key).applicant_id).toMatchObject({ widget: "select", ref: "list_candidates" });
      expect(card(key).applicant_id).not.toHaveProperty("of");
    }
    expect(resolveRef("applicant_id", new Map([["list_applicants", ["vacancy_id"]]]), { applicant_id: {} })).toBeNull();
  });

  test("on every card, what a list needs is a field beside it", () => {
    const wrong = [];
    const look = (where, fields, meta) => {
      for (const [field, m] of Object.entries(meta)) {
        if (m.item_fields) look(`${where}.${field}`, fields[field].items.properties, m.item_fields);
        if (!m.ref) continue;
        const needs = (schemaOf(m.ref) && schemaOf(m.ref).required) || [];
        if (String(needs) !== String(m.of || [])) wrong.push(`${where}.${field}: ${m.ref} needs ${needs}, told ${m.of}`);
        for (const k of needs) if (!(k in fields)) wrong.push(`${where}.${field}: ${m.ref} needs ${k}, which the card does not have`);
      }
    };
    for (const t of catalogue) if (t.is_write && t.payload_schema) look(t.action_key, t.payload_schema.properties, card(t.action_key));
    expect(wrong).toEqual([]);
  });

  test("a list the person may not open is not offered, but for those every form chooses from", () => {
    const reads = choicesFrom(catalogue.filter((t) => t.action_key === "list_vacancies"), catalogue);
    expect([...reads.keys()].sort()).toEqual([
      "list_accounts", "list_currencies", "list_dictionary_items", "list_entities", "list_rate_providers",
      "list_service_types", "list_tax_codes", "list_tax_jurisdictions", "list_users", "list_vacancies",
    ]);
    expect(card("set_applicant_status", reads)).toMatchObject({ vacancy_id: { ref: "list_vacancies" }, applicant_id: { widget: "text" } });
  });
});

describe("what a choice is called", () => {
  const label = (row, lang) => rowsToOptions([row], 1, { lang })[0].label;

  test("a paper by its number, its title and whose it is, so files of one client read apart", () => {
    expect(label({ dossier_id: "d1", ref: "SLS-2026-0004", title: "Moteurs", client_name: "Example Trading" })).toBe("SLS-2026-0004, Moteurs, Example Trading");
    expect(label({ invoice_id: "i1", doc_number: "FAC-2026-0012", client_name: "Example Trading", status: "POSTED" })).toBe("FAC-2026-0012, Example Trading");
    expect(label({ dossier_id: "d2", ref: "SLS-2026-0005", title: null, client_name: null })).toBe("SLS-2026-0005");
  });

  test("a client, a person or a company by its name, exactly as it is written", () => {
    expect(label({ client_id: "c1", name: "Example Trading", ref: "CLT-0007" })).toBe("Example Trading, CLT-0007");
    expect(label({ rate_provider_id: "p1", name: "DHL", kind: "COURIER" })).toBe("DHL");
    expect(label({ applicant_id: "a1", full_name: "Ama Ngono", vacancy_title: "Driver" })).toBe("Ama Ngono, Driver");
  });

  test("in the reader's language, where it has one", () => {
    const service = { service_type_id: "s1", key: "AIR_EXPORT", name_fr: "Fret Aérien Export", name_en: "Air Freight Export" };
    expect(label(service, "fr")).toBe("Fret Aérien Export");
    expect(label(service, "en")).toBe("Air Freight Export");
    expect(label({ ...service, name_en: null }, "en")).toBe("Fret Aérien Export");
  });

  test("a record with neither name nor number by whose it is and which one, its codes in words and its days day first", () => {
    expect(label({ compliance_id: "k1", registration: "LT 123 AB", kind: "ROAD_TAX" })).toBe("LT 123 AB, Road Tax");
    expect(label({ attendance_id: "t1", employee_name: "Paul Etame", work_date: "2026-12-07" })).toBe("Paul Etame, 07/12/2026");
  });

  test("never an internal code while there is anything else, and the value is the record itself", () => {
    // A deposit invoice's row begins with its client's id: choosing it sent the client.
    expect(rowsToOptions([{ client_id: "c1", client_name: "Example Trading", id: "dep-1", doc_number: "ACP-2026-0003" }])).toEqual([
      { value: "dep-1", label: "ACP-2026-0003, Example Trading" },
    ]);
    expect(rowsToOptions([{ code: "4111", label_fr: "Clients", parent_code: "411", entity_id: "e1" }], 1, { lang: "fr" })).toEqual([{ value: "4111", label: "4111 (Clients)" }]);
    expect(rowsToOptions([{ odd_id: "o1", note: null }])).toEqual([{ value: "o1", label: "o1" }]);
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
