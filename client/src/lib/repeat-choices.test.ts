/**
 * The AI card's repeat choices store exactly what the screens' picker stores
 * (lib/repeat-choices.ts says why it is a separate file).
 */
import { describe, expect, it } from "vitest";
import { EVENT_TYPES } from "@praxis/shared/rules/calendar-event-types";
import {
  buildRule,
  repeatStateFromDue,
  REPEAT_KINDS,
} from "@/features/workspace/repeat";
import { EVENT_TYPE_OPTIONS } from "@/features/workspace/labels";
import { dateFmt } from "@/lib/format";
import {
  REPEAT_CHOICES,
  choiceOf,
  choiceRule,
  ruleWords,
} from "./repeat-choices";

describe("repeat choices", () => {
  it("offer the screens' five, worded the same", () => {
    expect(REPEAT_CHOICES).toEqual(REPEAT_KINDS);
  });

  it.each(["2026-12-14T09:00", "2026-03-31T09:00", "2027-01-03"])(
    "store the screens' rule for each choice, from %s",
    (anchor) => {
      for (const { value } of REPEAT_CHOICES) {
        expect(choiceRule(value, anchor)).toBe(
          buildRule({ ...repeatStateFromDue(anchor), kind: value }) ?? "",
        );
        expect(choiceOf(choiceRule(value, anchor))).toBe(value);
      }
    },
  );

  it("read a custom rule as words, never as FREQ", () => {
    expect(choiceOf("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO")).toBe("custom");
    expect(ruleWords("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;UNTIL=20270914")).toBe(
      `Every 2 weeks on Monday, until ${dateFmt("2027-09-14")}`,
    );
  });
});

describe("event types", () => {
  it("the calendar screen offers the list Praxis AI is held to", () => {
    expect([...EVENT_TYPE_OPTIONS]).toEqual([...EVENT_TYPES]);
  });
});
