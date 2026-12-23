import { describe, expect, it } from "vitest";
import type { DetailFieldDef, DetailForm } from "@/lib/operations-api";
import { answerProblems, answersFor, refusedFields } from "./detail-answers";

const field = (key: string, over: Partial<DetailFieldDef> = {}) =>
  ({ key, label: key, data_type: "TEXT", is_required: false, is_readonly: false, options: null, validation: null, ...over }) as DetailFieldDef;
const form = (...fields: DetailFieldDef[]) => ({ field_set: null, groups: [{ code: "G", label: "", seq: 1, fields }] }) as unknown as DetailForm;

describe("what is still wrong with the answers", () => {
  it("names each question left empty, and each number that is not one", () => {
    const f = form(
      field("bl_number", { is_required: true }),
      field("volume", { data_type: "NUMBER", validation: { min: 0 } }),
      field("packages", { data_type: "INTEGER", is_required: true }),
      field("free_days", { data_type: "INTEGER", validation: { min: 0, max: 3650 } }),
      field("note"),
    );
    expect(answerProblems(f, { volume: "two", packages: "2.5", free_days: "4000" })).toEqual({
      bl_number: ["Fill this in."],
      volume: ["Enter a number."],
      packages: ["Enter a whole number."],
      free_days: ["This number is too high."],
    });
    expect(answerProblems(f, { bl_number: "X", volume: "-1", packages: "0" })).toEqual({ volume: ["Enter zero or more."] });
    expect(answerProblems(f, { bl_number: "X", volume: "", packages: 3 })).toEqual({});
    expect(answerProblems(null, {})).toEqual({});
  });
});

describe("which answers are sent", () => {
  it("only what this service asks, never what the file fills in by itself", () => {
    const f = form(
      field("bl_number"),
      field("marks_numbers", { is_readonly: true }),
      field("mode", { data_type: "SELECT", options: [{ value: "FCL", label_en: "FCL", label_fr: "FCL" }] }),
    );
    expect(answersFor(f, { bl_number: "X", marks_numbers: "02*40'HC", vessel_name: "Ever Given", mode: "FCL" })).toEqual({ bl_number: "X", mode: "FCL" });
    // A choice the new service does not offer is asked again; a blank one is a blank.
    expect(answersFor(f, { mode: "RORO" })).toEqual({});
    expect(answersFor(f, { mode: "", bl_number: null })).toEqual({ mode: "", bl_number: null });
    expect(answersFor(null, { bl_number: "X" })).toEqual({});
  });
});

describe("what the server refused", () => {
  const f = form(field("bl_number"));
  it("goes beside its question, in either shape, and nowhere when there is none", () => {
    expect(refusedFields({ fields: { bl_number: ["Fill this in."], other: ["x"] } }, f)).toEqual({ bl_number: ["Fill this in."] });
    expect(refusedFields({ details: { bl_number: ["Fill this in."] } }, f)).toEqual({ bl_number: ["Fill this in."] });
    expect(refusedFields({ details: { existing: { ref: "OT-1" } } }, f)).toEqual({});
    expect(refusedFields(new Error("offline"), f)).toEqual({});
    expect(refusedFields(null, null)).toEqual({});
  });
});
