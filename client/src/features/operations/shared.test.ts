/**
 * Where a file goes, on the list, in its header and on a delivery note.
 *
 * It was read from the two ports alone, so a road file, which has none, showed
 * nothing, and a transit to N'Djamena stopped at Douala (23/12/2026).
 */
import { describe, expect, it } from "vitest";
import { routeLabel } from "./shared";

describe("a file's route", () => {
  it.each([
    ["by sea or air", { pol: "Shanghai", pod: "Douala" }, "Shanghai → Douala"],
    ["on to the consignee's door", { pol: "Shanghai", pod: "Douala", place_delivery: "Yaoundé" }, "Shanghai → Douala → Yaoundé"],
    ["by road", { place_receipt: "Douala", place_delivery: "Yaoundé" }, "Douala → Yaoundé"],
    ["within one town", { place_receipt: "Douala", place_delivery: "Douala" }, "Douala → Douala"],
    ["in transit", { pol: "Shanghai", pod: "Douala", place_delivery: "N'Djamena" }, "Shanghai → Douala → N'Djamena"],
    ["door to door, port to door", { place_receipt: "Suzhou", pol: "Shanghai", pod: "Douala", place_delivery: "Bangui" }, "Suzhou → Shanghai → Douala → Bangui"],
    ["collected at the port itself", { place_receipt: "Shanghai", pol: "Shanghai", pod: "Douala" }, "Shanghai → Douala"],
    ["delivered at the port", { pol: "Shanghai", pod: "Douala", place_delivery: "Douala" }, "Shanghai → Douala"],
    ["with no start yet", { place_delivery: "N'Djamena" }, "? → N'Djamena"],
    ["with no end yet", { pol: "Shanghai" }, "Shanghai → ?"],
    ["for a service that moves nothing", {}, ""],
  ])("%s", (_, places, said) => {
    expect(routeLabel(places)).toBe(said);
  });
});
