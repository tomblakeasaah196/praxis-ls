import { expect, it } from "vitest";
import { choices } from "./remind-times";

const days = (iso: string) => choices(new Date(iso)).slice(1).map((c) => c.at);

it("offers tomorrow and Monday at eight, and says Monday once when that is tomorrow", () => {
  expect(days("2026-12-25T10:00:00")).toEqual(["2026-12-26T08:00", "2026-12-28T08:00"]);
  expect(days("2026-12-27T10:00:00")).toEqual(["2026-12-28T08:00"]);
  expect(days("2026-12-28T10:00:00")).toEqual(["2026-12-29T08:00", "2027-01-04T08:00"]);
});
it("counts an hour from now, whatever the clock on the wall", () => {
  const now = new Date("2026-12-25T10:00:00Z");
  expect(choices(now)[0].at).toBe("2026-12-25T11:00:00.000Z");
});
