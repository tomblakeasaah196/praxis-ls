/** What a stage says: its lateness in the reader's words, and the code it is given. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "i18next";
import "@/lib/i18n";
import type { MilestoneInstance } from "@/lib/operations-api";
import { advanceLabel, dayGap, forecastLine, neighbours, plusDays, proofName, shareBeside, stageCode, wayBackLine, whenLine, workingTime } from "./milestone-words";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("a document the company's own list does not name", () => {
  it("keeps the capitals of a short name", () => {
    expect(["MAWB", "HAWB", "BAE", "EUR1", "NIU", "SIGNED_CMR"].map(proofName)).toEqual(["MAWB", "HAWB", "BAE", "EUR1", "NIU", "Signed CMR"]);
    expect(["POD", "AWB", "IMPORT_PERMIT"].map(proofName)).toEqual(["Proof of Delivery", "Air Waybill", "Import Permit"]);
    expect(proofName(null)).toBe("");
  });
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

describe("the one date of a stage", () => {
  const at = (more: Partial<MilestoneInstance>, closed = false) =>
    whenLine({ milestone_instance_id: "m", dossier_id: "d", status: "PENDING", health: "OK", planned_due: "2027-01-10", forecast_due: "2027-01-10", ...more }, { closed });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-12T10:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  it("says which kind of date it is", () => {
    expect(at({ status: "DONE", completed_at: "2027-01-08T10:00:00Z" }).text).toBe("Done 08 Jan 2027");
    expect(at({ forecast_due: "2027-01-20" }).text).toBe("Estimated 20 Jan 2027");
    expect(at({ forecast_due: "2027-01-20", is_target_lock: true, is_promised: true }).text).toBe("Promised 20 Jan 2027");
    // Waiting behind a late one is not being late.
    expect(at({ forecast_due: "2027-01-20", health: "AT_RISK" })).toEqual({ text: "Estimated 20 Jan 2027", late: false });
  });

  it("says by how much it is late", () => {
    expect(at({ health: "DELAYED" })).toEqual({ text: "Late by 2 days", late: true });
    expect(at({ health: "BREACH_FORECAST", planned_due: "2027-01-11" })).toEqual({ text: "Late by 1 day", late: true });
    expect(at({ status: "BLOCKED", health: "BLOCKED" })).toEqual({ text: "Blocked", late: true });
  });

  it("says how often it comes back, or that nobody can date it yet", async () => {
    const none = { planned_due: null, forecast_due: null };
    expect(at({ ...none, cadence: "MONTHLY" }).text).toBe("Monthly");
    expect(at(none).text).toBe("No date yet");
    await i18n.changeLanguage("fr");
    expect(at({ ...none, cadence: "MONTHLY" }).text).toBe("Mensuel");
    expect(at(none).text).toBe("Pas encore de date");
  });

  it("claims nothing about work a closed file never did", () => {
    expect(at({ health: "DELAYED" }, true)).toEqual({ text: "Not Done", late: false });
  });
});

describe("an empty container on its way back", () => {
  const back = (way_back: MilestoneInstance["way_back"], more: Partial<MilestoneInstance> = {}) =>
    ({ milestone_instance_id: "m", dossier_id: "d", status: "PENDING", health: "OK", planned_due: "2027-01-13", forecast_due: "2027-01-13", way_back, ...more }) as MilestoneInstance;
  const typed = { days: 10, left_on: "2027-01-03", abroad: true, last_free_day: "2027-01-13" };

  it("shows the shipping line's own last day, not an estimate", () => {
    expect(whenLine(back(typed)).text).toBe("Last free day 13 Jan 2027");
    expect(whenLine(back({ ...typed, left_on: null, last_free_day: null })).text).toBe("Estimated 13 Jan 2027");
    expect(whenLine(back({ days: null, left_on: null, abroad: true, last_free_day: null }, { planned_due: null, forecast_due: null })).text).toBe("No date yet");
  });

  it("says what the days count from, or that there is no deadline", () => {
    expect(wayBackLine(back(typed))).toBe("10 days free since it left the port on 03 Jan 2027");
    expect(wayBackLine(back({ ...typed, days: 1, left_on: null }))).toBe("1 day free from the day it leaves the port");
    expect(wayBackLine(back({ ...typed, days: null }))).toMatch(/^No deadline until/);
    expect(wayBackLine(back({ ...typed, days: null, abroad: false }))).toMatch(/^Expected right after the delivery/);
    expect(wayBackLine(back(null))).toBeNull();
  });

  it("counts the days of the calendar", () => {
    expect(plusDays("2027-01-30", 3)).toBe("2027-02-02");
    expect(plusDays("2027-01-03T00:00:00.000Z", 0)).toBe("2027-01-03");
  });
});

describe("where a stage can go", () => {
  const chain = (["a", "b", "c", "x", "y"] as const).map((id) => ({ milestone_instance_id: id, chain_segment: id < "x" ? "INBOUND" : "OUTBOUND", weight: 50 }) as MilestoneInstance);

  it("is after the one before the last, or after the next, and never into another part", () => {
    expect(neighbours(chain, chain[0])).toEqual({ down: "b" });
    expect(neighbours(chain, chain[1])).toEqual({ up: null, down: "c" });
    expect(neighbours(chain, chain[2])).toEqual({ up: "a" });
    expect(neighbours(chain, chain[3])).toEqual({ down: "y" });
  });

  it("shares the time with its own part only", () => {
    expect(shareBeside(chain, chain[0])).toEqual({ others: 3, even: 25 });
    expect(shareBeside(chain, chain[4])).toEqual({ others: 2, even: 33 });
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

describe("what the button says", () => {
  it("starts a stage, then completes it", () => {
    expect(advanceLabel("PENDING")).toBe("Start");
    expect(advanceLabel("BLOCKED")).toBe("Start");
    expect(advanceLabel("IN_PROGRESS")).toBe("Complete");
  });

  it("starts in French with a verb, not the noun for a beginning", async () => {
    await i18n.changeLanguage("fr");
    expect(advanceLabel("PENDING")).toBe("Démarrer");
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
