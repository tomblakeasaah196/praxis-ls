import { describe, expect, it } from "vitest";
import { AREAS, locate } from "@/components/nav";

/** Where the top bar says you are: Organisations > Purge > New Purge. */
describe("the crumb names a page below Purge", () => {
  it("adds New Purge and Purge Request, and nothing on Purge itself", () => {
    expect(locate(AREAS, "/purge")).toMatchObject({ area: { label: "Organisations" }, page: { label: "Purge" }, leaf: null });
    expect(locate(AREAS, "/purge/new")).toMatchObject({ area: { label: "Organisations" }, page: { label: "Purge" }, leaf: "New Purge" });
    expect(locate(AREAS, "/purge/requests/0b3f")).toMatchObject({ page: { label: "Purge" }, leaf: "Purge Request" });
  });

  it("leaves every other page without one", () => {
    expect(locate(AREAS, "/tenants/acme").leaf).toBeNull();
    expect(locate(AREAS, "/nowhere")).toEqual({ area: null, page: null, leaf: null });
  });
});
