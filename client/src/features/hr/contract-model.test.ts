/**
 * The editor's state back to the server's shape (14830).
 *
 * The risk is quiet: a value typed into a column-backed field (the salary, the
 * probation) that lands in `fields` instead is saved, previews correctly and
 * prints, while payroll and the expiry watcher, which read the column, never
 * see it.
 */
import { describe, it, expect } from "vitest";
import type { ContractClauseState, ContractFieldDef } from "@/lib/hr-api";
import { storedClauses, toPayload, typedFrom } from "./contract-model";

const L = (en: string) => ({ en, fr: en });
const catalog: ContractFieldDef[] = [
  { key: "job_title", group: "position", type: "text", label: L("Job Title"), column: "job_title", computed: false },
  { key: "duties", group: "position", type: "markdown", label: L("Duties"), column: null, computed: false },
  { key: "effective_on", group: "term", type: "date", label: L("Start"), column: "effective_on", computed: false },
  { key: "probation", group: "term", type: "probation", label: L("Probation"), column: "probation", computed: false },
  { key: "notice", group: "term", type: "days", label: L("Notice"), column: "notice_days", computed: false },
  { key: "gross_salary", group: "pay", type: "money", label: L("Salary"), column: "gross_salary", computed: false },
  { key: "term_length", group: "term", type: "text", label: L("Length"), column: null, computed: true },
];

describe("toPayload", () => {
  it("puts column-backed values in their columns and the rest in fields", () => {
    const out = toPayload(
      {
        job_title: "Driver",
        duties: "- Drive",
        notice: 30,
        gross_salary: "250000",
        probation: { amount: 3, unit: "months" },
        term_length: "12 months",
      },
      catalog,
    );
    expect(out.fields).toEqual({ duties: "- Drive" });
    expect(out.columns).toEqual({
      job_title: "Driver",
      notice_days: 30,
      gross_salary: 250000,
      probation_months: 3,
      probation_days: null,
    });
  });

  it("clears a column the operator emptied, and drops an emptied field", () => {
    const out = toPayload({ job_title: "", duties: "  ", effective_on: "" }, catalog);
    expect(out.fields).toEqual({});
    expect(out.columns).toEqual({ job_title: null, effective_on: null });
  });

  it("counts a probation in days OR months, never both", () => {
    const out = toPayload({ probation: { amount: 15, unit: "days" } }, catalog);
    expect(out.columns).toEqual({ probation_days: 15, probation_months: null });
  });
});

describe("typedFrom", () => {
  it("reads typed fields and set columns, and nothing computed", () => {
    const typed = typedFrom(
      {
        job_title: "Driver",
        effective_on: "2026-07-01T00:00:00.000Z",
        probation_days: 15,
        probation_months: null,
        notice_days: null,
        fields: { duties: "- Drive", term_length: "frozen" },
      },
      catalog,
    );
    expect(typed).toEqual({
      job_title: "Driver",
      effective_on: "2026-07-01",
      probation: { amount: 15, unit: "days" },
      duties: "- Drive",
    });
  });
});

describe("storedClauses", () => {
  it("sends the editable parts only, and a term only on a custom clause", () => {
    const base = { statutory: false, changed: false, standard: null };
    const list: ContractClauseState[] = [
      { ...base, key: "pay", title: "Pay", body: "x", enabled: true, custom: false, term: "fixed", statutory: true },
      { ...base, key: "custom_a", title: "Car", body: "y", enabled: false, custom: true, term: "fixed" },
    ];
    expect(storedClauses(list)).toEqual([
      { key: "pay", title: "Pay", body: "x", enabled: true },
      { key: "custom_a", title: "Car", body: "y", enabled: false, term: "fixed" },
    ]);
  });
});
