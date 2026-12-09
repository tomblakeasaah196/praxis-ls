/**
 * A date the validator spells as a regex is still a date (Praxis AI audit A29): a task's
 * `due_at` reached the confirm card as a plain text box showing "2026-12-11T10:00".
 */
const fields = require("../../src/services/ai/action-fields");
const registrar = require("../../src/services/ai/action-registrar");
const tasks = require("../../src/modules/dashboard/workspace/tasks.validator");

const D = "\\d";
const day = `^${D}{4}-${D}{2}-${D}{2}`;

describe("date fields in the confirm card", () => {
  it("reads a day-only pattern as a date, one with a time as a date-time, anything else as neither", () => {
    expect(fields.datePattern(`${day}$`)).toBe("date");
    expect(fields.datePattern(`${day}(?:[T ]${D}{2}:${D}{2})?$`)).toBe("datetime");
    expect(fields.datePattern("^[A-Z]{3}$")).toBeNull();
    expect(fields.datePattern(undefined)).toBeNull();
  });

  it("draws a task's due date as a date-time field", () => {
    const schema = tasks.schemas.taskCreate;
    const json = registrar.zodToJsonSchema(schema.shape && schema.shape.body ? schema.shape.body : schema);
    const meta = fields.buildFieldMeta(json, new Set());
    expect(meta.due_at.widget).toBe("datetime");
    expect(meta.title.widget).toBe("text");
  });

  it("offers a choice in words, as the screens say it, with the code kept as its value", () => {
    const schema = tasks.schemas.taskCreate;
    const json = registrar.zodToJsonSchema(schema.shape && schema.shape.body ? schema.shape.body : schema);
    const meta = fields.buildFieldMeta(json, new Set());
    expect(meta.priority.options).toContainEqual({ value: "HIGH", label: "High" });
    expect(meta.status.options).toContainEqual({ value: "IN_PROGRESS", label: "In Progress" });
    expect(fields.optionLabel("Douala")).toBe("Douala");
  });
});
