/**
 * HR can CLEAR a field on an employee, not only replace it.
 *
 * The edit form sends `null` for a field the operator emptied. The update
 * schema used to refuse null for the CNPS number, the job title and a few
 * others, so the only way the form could save at all was to leave the key out,
 * and a deleted NIU or CNPS number came back on the next open.
 */
"use strict";

const { schemas } = require("../../src/modules/master/employees/employees.validator");
const { blankToNull } = require("../../src/modules/master/employees/employees.rules");

const CLEARABLE = [
  "cnps_number", "niu", "job_title", "department", "email", "employment_type",
  "base_salary", "reports_to", "scope_id", "phone_mobile", "place_of_work",
  "probation_months", "hired_on", "id_document_number",
];

describe("the update schema accepts null for a field HR emptied", () => {
  test.each(CLEARABLE)("%s: null", (field) => {
    const p = schemas.update.safeParse({ [field]: null });
    expect(p.success).toBe(true);
    expect(p.data[field]).toBeNull();
  });

  test("a blank CNPS number reaches the column as null, not an empty string", () => {
    const p = schemas.update.safeParse({ cnps_number: "   ", niu: "" });
    expect(p.success).toBe(true);
    expect(blankToNull(p.data)).toMatchObject({ cnps_number: null, niu: null });
  });

  test("the name still cannot be cleared", () => {
    expect(schemas.update.safeParse({ full_name: null }).success).toBe(false);
  });
});
