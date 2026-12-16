import { describe, expect, it } from "vitest";
import { placeLine } from "./attendance-place";

describe("placeLine (ATT-04)", () => {
  it("keeps a street and city as they are", () => {
    expect(placeLine("Rue des Palmiers, Douala")).toBe("Rue des Palmiers, Douala");
  });
  it("drops the business in front and the country behind", () => {
    expect(placeLine("Chez Ami, Rue des Palmiers, Douala, Cameroon")).toBe("Rue des Palmiers, Douala");
  });
  it("drops the postcode from the town", () => {
    expect(placeLine("Hafenstraße 1, 68159 Mannheim, Germany")).toBe("Hafenstraße 1, Mannheim");
  });
  it("is empty for nothing", () => {
    expect(placeLine(null)).toBe("");
    expect(placeLine("")).toBe("");
  });
});
