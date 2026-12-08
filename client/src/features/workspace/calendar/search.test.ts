/**
 * The Calendar's filter finds a deadline by either name of its stage (QA-3).
 *
 * The English app now shows a stage's English name, so a person types the
 * English; the French name still finds it for a French reader.
 */
import { describe, it, expect } from "vitest";

import type { Deadline } from "../api";
import { matchesDeadline } from "./search";

const DEADLINE = {
  kind: "task",
  task_id: "t-1",
  subtask_id: null,
  title: "Chase the broker",
  task_title: null,
  at: "2026-12-09T09:00:00.000Z",
  milestone_labels: ["Déclaration en douane déposée"],
  milestone_labels_en: ["Customs declaration filed"],
} as unknown as Deadline;

describe("matchesDeadline, by stage (QA-3)", () => {
  it("finds a deadline by the English name of its stage", () => {
    expect(matchesDeadline(DEADLINE, "customs declaration")).toBe(true);
  });

  it("still finds it by the French name", () => {
    expect(matchesDeadline(DEADLINE, "douane")).toBe(true);
  });

  it("does not match a stage the deadline is not on", () => {
    expect(matchesDeadline(DEADLINE, "pre-alert")).toBe(false);
  });
});
