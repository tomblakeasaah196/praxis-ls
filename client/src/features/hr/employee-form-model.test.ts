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
import {
  draftFrom,
  draftToPatch,
  draftToPayload,
  employmentTypeName,
  EMPLOYMENT_TYPES,
  personStatus,
  showsMobileMoney,
  startNote,
  withCurrent,
} from "./employee-form-model";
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

  it("never clears the entity, and never sends a status: it follows the start date", () => {
    const e = employee();
    const f = { ...draftFrom(e), entity_id: "" };
    expect(draftToPatch(e, f, dept, "e-2").entity_id).toBeUndefined();
    expect(draftToPatch(e, f, dept, "e-2")).not.toHaveProperty("status");
    expect(draftToPayload(f, dept, "")).not.toHaveProperty("status");
  });

  it("says before Save what a start date makes of the record", () => {
    expect(startNote("", "2026-12-22")).toBe("none");
    expect(startNote("2026-12-22", "2026-12-22")).toBe("now");
    expect(startNote("2027-01-04", "2026-12-22")).toBe("later");
  });

  it("is not used by the wizard: a new hire's blanks stay absent", () => {
    const f = { ...draftFrom(employee()), niu: "" };
    expect(draftToPayload(f, dept, "").niu).toBeUndefined();
  });
});

/* Empower QA, 22/12/2026 */
describe("a save changes only what was changed", () => {
  it("keeps working hours written as a sentence when something else is edited (PEO-06)", () => {
    const e = employee({ working_hours: "Monday to Friday, 08:00 to 17:00", work_schedule: null });
    const patch = draftToPatch(e, { ...draftFrom(e), phone_mobile: "6 70 00 00 00" }, dept, "e-2");
    // An empty grid is what made the API erase the sentence.
    expect(patch.work_schedule).toBeUndefined();
    expect(patch.working_hours).toBe("Monday to Friday, 08:00 to 17:00");
    expect(patch.phone_mobile).toBe("6 70 00 00 00");
  });

  it("still clears a grid that HR removed", () => {
    const e = employee({ work_schedule: { days: [{ day: "MON", worked: true, start: "08:00", end: "17:00", mode: "ON_SITE" }] } as never });
    expect(draftToPatch(e, { ...draftFrom(e), work_schedule: null }, dept, "e-2").work_schedule).toBeNull();
  });

  it("leaves a blank contract type, payment method and ID type blank (PEO-29)", () => {
    const e = employee({ employment_type: null, payment_method: null, id_document_type: null });
    const f = draftFrom(e);
    expect([f.employment_type, f.payment_method, f.id_document_type]).toEqual(["", "", ""]);
    const patch = draftToPatch(e, f, dept, "e-2");
    expect([patch.employment_type, patch.payment_method, patch.id_document_type]).toEqual([undefined, undefined, undefined]);
  });

  it("opens a salary without the decimals it does not use (PEO-44)", () => {
    expect(draftFrom(employee({ base_salary: "300000.00" })).base_salary).toBe("300000");
  });

  it("types the work injury rate as a percentage, and hands it back to the company's when emptied (PAY-28)", () => {
    const e = employee({ risk_class_rate: "0.0175" });
    expect(draftFrom(e).risk_class_rate).toBe("1.75");
    expect(draftToPatch(e, { ...draftFrom(e), risk_class_rate: "2,5" }, dept, "e-2").risk_class_rate).toBe(0.025);
    expect(draftToPatch(e, { ...draftFrom(e), risk_class_rate: "" }, dept, "e-2").risk_class_rate).toBeNull();
  });
});

describe("words for codes (PEO-32)", () => {
  it("names a contract type, and shows a value it does not know as it stands", () => {
    expect(employmentTypeName("STAGE")).toBe("Internship");
    expect(employmentTypeName("APPRENTI")).toBe("Apprenti");
    expect(employmentTypeName(null)).toBe("");
    expect(withCurrent(EMPLOYMENT_TYPES, "APPRENTI").map((o) => o.value)).toContain("APPRENTI");
    expect(withCurrent(EMPLOYMENT_TYPES, "CDI")).toBe(EMPLOYMENT_TYPES);
  });
  it("says of somebody who left that they have left", () => {
    expect(personStatus("TERMINATED")).toBe("Has Left");
    expect(personStatus("ACTIVE")).toBe("Active");
  });
});

describe("the mobile money wallet", () => {
  const wallet = {
    bank_name: "Specimen Bank",
    mobile_money_operator: "Orange",
    mobile_money_number: "+237 699 00 00 00",
    mobile_money_name: "Elisha Godwin",
    account_name: "Elisha Godwin",
  };

  it("round-trips from a saved record to the payload, keys exactly as the import writes them", () => {
    const e = employee({ payment_method: "MOBILE_MONEY", bank_block: wallet });
    const f = draftFrom(e);
    expect(f.mobile_money_operator).toBe("Orange");
    expect(f.mobile_money_number).toBe("+237 699 00 00 00");
    expect(f.mobile_money_name).toBe("Elisha Godwin");
    // They have their own inputs now, so they no longer ride in the carry-over.
    expect(f.bank_extra).toEqual({ account_name: "Elisha Godwin" });
    expect(draftToPayload(f, dept, "e-2").bank_block).toEqual(wallet);
  });

  it("saves a wallet typed into the form", () => {
    const e = employee({ payment_method: "MOBILE_MONEY", bank_block: {} });
    const f = {
      ...draftFrom(e),
      mobile_money_operator: " MTN ",
      mobile_money_number: "6 70 00 00 00",
      mobile_money_name: "SPECIMEN Paul",
    };
    expect(draftToPatch(e, f, dept, "e-2").bank_block).toEqual({
      mobile_money_operator: "MTN",
      mobile_money_number: "6 70 00 00 00",
      mobile_money_name: "SPECIMEN Paul",
    });
  });

  it("clears one emptied field and keeps the rest of the block", () => {
    const e = employee({ payment_method: "MOBILE_MONEY", bank_block: wallet });
    const f = { ...draftFrom(e), mobile_money_number: "  " };
    const block = draftToPatch(e, f, dept, "e-2").bank_block as Record<string, string>;
    expect(block.mobile_money_number).toBeUndefined();
    expect(block).toMatchObject({
      bank_name: "Specimen Bank",
      mobile_money_operator: "Orange",
      mobile_money_name: "Elisha Godwin",
      account_name: "Elisha Godwin",
    });
  });

  it("empties the block when the wallet is the only thing in it and is emptied", () => {
    const e = employee({
      payment_method: "MOBILE_MONEY",
      bank_block: { mobile_money_number: "+237 699 00 00 00" },
    });
    const f = { ...draftFrom(e), mobile_money_number: "" };
    expect(draftToPatch(e, f, dept, "e-2").bank_block).toEqual({});
  });

  it("sends nothing about the block when the salary mask hid it, so no wallet is wiped", () => {
    const e = employee({ payment_method: "MOBILE_MONEY", bank_block: null as never });
    const f = draftFrom(e);
    expect(f.mobile_money_number).toBe("");
    expect(draftToPatch(e, f, dept, "e-2").bank_block).toBeUndefined();
  });

  it("is drawn for the mobile money method, or whenever a wallet is held", () => {
    const f = draftFrom(employee({ payment_method: "BANK_TRANSFER" }));
    expect(showsMobileMoney(f)).toBe(false);
    expect(showsMobileMoney({ ...f, payment_method: "MOBILE_MONEY" })).toBe(true);
    expect(showsMobileMoney({ ...f, mobile_money_name: "Elisha" })).toBe(true);
  });
});
