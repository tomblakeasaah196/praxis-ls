/**
 * Clearing a field on the Edit Employee form actually clears it.
 *
 * The bug this pins: an operator emptied the NIU and the CNPS number, saved,
 * reopened the record and found both still there. `draftToPayload` turns a
 * blank into "absent", and an absent key is "leave it alone" to the PATCH, so
 * the old value survived every save. `draftToPatch` sends `null` for a field
 * the operator emptied, and only for one the record actually held.
 */
import { describe, it, expect } from "vitest";
import { draftFrom, draftToPatch, draftToPayload } from "./employee-form-model";
import type * as api from "@/lib/hr-api";

const employee = (over: Partial<api.Employee> = {}) =>
  ({
    employee_id: "e-1",
    full_name: "SPECIMEN Paul",
    entity_id: "ent-1",
    status: "ACTIVE",
    job_title: "Managing Director",
    cnps_number: "CN-000000000",
    niu: "P000000000000X",
    reports_to: "e-2",
    base_salary: 500000,
    bank_block: { bank_name: "Specimen Bank", account_number: "000123" },
    ...over,
  }) as api.Employee;

const dept = { scope_id: null, department: null };

describe("draftToPatch", () => {
  it("saves the signatory name, and clears it back to the full name when emptied", () => {
    const e = employee({ signatory_name: "Paul SPECIMEN" } as Partial<api.Employee>);
    expect(draftFrom(e).signatory_name).toBe("Paul SPECIMEN");
    const typed = draftToPatch(employee(), { ...draftFrom(employee()), signatory_name: " Paul SPECIMEN " }, dept, "e-2");
    expect(typed.signatory_name).toBe("Paul SPECIMEN");
    const cleared = draftToPatch(e, { ...draftFrom(e), signatory_name: "" }, dept, "e-2");
    expect(cleared.signatory_name).toBeNull();
  });

  it("sends null for the NIU and CNPS number once they are emptied", () => {
    const e = employee();
    const f = { ...draftFrom(e), niu: "", cnps_number: "  " };
    const patch = draftToPatch(e, f, dept, e.reports_to || "");
    expect(patch.niu).toBeNull();
    expect(patch.cnps_number).toBeNull();
    // Untouched fields are unchanged.
    expect(patch.job_title).toBe("Managing Director");
  });

  it("clears the line manager when set back to nobody", () => {
    const e = employee();
    expect(draftToPatch(e, draftFrom(e), dept, "").reports_to).toBeNull();
  });

  it("leaves absent a field the record never held", () => {
    const e = employee({ niu: null });
    const patch = draftToPatch(e, { ...draftFrom(e), niu: "" }, dept, "e-2");
    expect("niu" in patch && patch.niu !== undefined).toBe(false);
  });

  it("does not wipe a salary the caller cannot see", () => {
    // Redacted for the role, so the record arrives without it.
    const e = employee({ base_salary: undefined, bank_block: undefined });
    const patch = draftToPatch(e, draftFrom(e), dept, "e-2");
    expect(patch.base_salary).toBeUndefined();
    expect(patch.bank_block).toBeUndefined();
  });

  it("empties the bank block when every bank field is emptied", () => {
    const e = employee();
    const f = { ...draftFrom(e), bank_name: "", bank_account_number: "" };
    expect(draftToPatch(e, f, dept, "e-2").bank_block).toEqual({});
  });

  it("never clears the entity or the status", () => {
    const e = employee();
    const f = { ...draftFrom(e), entity_id: "", status: "" };
    const patch = draftToPatch(e, f, dept, "e-2");
    expect(patch.entity_id).toBeUndefined();
    expect(patch.status).toBeUndefined();
  });

  it("is not used by the wizard: a new hire's blanks stay absent", () => {
    const f = { ...draftFrom(employee()), niu: "" };
    expect(draftToPayload(f, dept, "").niu).toBeUndefined();
  });
});
