/** What a stage says: its lateness in the reader's words, and the code it is given. */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "i18next";
import "@/lib/i18n";
import { advanceLabel, dayGap, dueLine, forecastLine, healthLabel, stageCode, workingTime } from "./milestone-words";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("dates", () => {
  it("counts whole days, whatever the clock says", () => {
    expect(dayGap("2026-02-27", "2026-03-02T23:59:00Z")).toBe(3);
    expect(dayGap("2026-03-02", "2026-02-27")).toBe(-3);
    expect(dayGap(null, "2026-02-27")).toBe(0);
  });

  it("says the date now expected and how far it is from the promise", () => {
    expect(forecastLine("2026-03-02", 3)).toBe("Forecast 02 Mar 2026, 3 days later");
    expect(forecastLine("2026-03-02", 1)).toBe("Forecast 02 Mar 2026, 1 day later");
    expect(forecastLine("2026-03-02", -1)).toBe("Forecast 02 Mar 2026, 1 day earlier");
    expect(forecastLine("2026-03-02", -4)).toBe("Forecast 02 Mar 2026, 4 days earlier");
    // Once it is done, its date is a fact.
    expect(forecastLine("2026-03-02", 3, true)).toBe("Done 02 Mar 2026, 3 days late");
    expect(forecastLine("2026-03-02", 1, true)).toBe("Done 02 Mar 2026, 1 day late");
    expect(forecastLine("2026-03-02", -1, true)).toBe("Done 02 Mar 2026, 1 day early");
    expect(forecastLine("2026-03-02", -4, true)).toBe("Done 02 Mar 2026, 4 days early");
  });
});

describe("when a stage is due", () => {
  it("is its day, or the day it was done when it never had one", () => {
    expect(dueLine({ planned_due: "2027-01-10", completed_at: "2027-01-08T10:00:00Z" })).toBe("10 Jan 2027");
    expect(dueLine({ planned_due: null, completed_at: "2027-01-08T10:00:00Z" })).toBe("08 Jan 2027");
  });

  it("is how often it comes back, or that nobody can date it yet", async () => {
    expect(dueLine({ planned_due: null, cadence: "MONTHLY" })).toBe("Monthly");
    expect(dueLine({ planned_due: null })).toBe("No date yet");
    await i18n.changeLanguage("fr");
    expect(dueLine({ planned_due: null, cadence: "MONTHLY" })).toBe("Mensuel");
    expect(dueLine({ planned_due: null })).toBe("Pas encore de date");
  });
});

describe("working time", () => {
  it("reads in hours up to a working day, in days past it", () => {
    expect(workingTime(4.4)).toBe("4h");
    expect(workingTime(9.5)).toBe("1 day");
    expect(workingTime(40)).toBe("4.2 days");
    expect(workingTime(null)).toBe("0h");
  });

  it("uses the reader's decimal mark", async () => {
    await i18n.changeLanguage("fr");
    expect(workingTime(40)).toBe("4,2 jours");
  });
});

describe("what the button and the pill say", () => {
  it("starts a stage, then completes it", () => {
    expect(advanceLabel("PENDING")).toBe("Start");
    expect(advanceLabel("BLOCKED")).toBe("Start");
    expect(advanceLabel("IN_PROGRESS")).toBe("Complete");
  });

  it("starts in French with a verb, not the noun for a beginning", async () => {
    await i18n.changeLanguage("fr");
    expect(advanceLabel("PENDING")).toBe("Démarrer");
  });

  it("reads the health first, then the status", () => {
    expect(healthLabel({ health: "BREACH_FORECAST", status: "PENDING" })).toBe("Promised Date Missed");
    expect(healthLabel({ health: null, status: "DONE" })).toBe("Done");
  });
});

describe("the code of a stage added by hand", () => {
  it("is made from its name, accents and all", () => {
    expect(stageCode("Réserve douanière à lever", [])).toBe("RESERVE_DOUANIERE_A_LEVER");
    expect(stageCode("  Customs query, 2nd time ", [])).toBe("CUSTOMS_QUERY_2ND_TIME");
  });

  it("is never one the chain already has", () => {
    expect(stageCode("Customs", ["CUSTOMS", undefined, "CUSTOMS_2"])).toBe("CUSTOMS_3");
  });

  it("is still a code when the name has no letter it can use", () => {
    expect(stageCode("!!!", [])).toBe("STAGE");
    expect(stageCode("x".repeat(200), []).length).toBeLessThanOrEqual(64);
  });
});
