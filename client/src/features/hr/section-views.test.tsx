/** The views of one Empower tab share an address, and each is a list of its own. */
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock } from "@/test/screen-harness";
import { showAs, where } from "@/test/record-page";
import { TrainingViews } from "./section-view-switch";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

describe("changing the view", () => {
  it("leaves the search, the filters and the page of the other list behind", async () => {
    showAs({ modules: ["MOD-18", "MOD-16"] }, "/hr/training?view=procedures&q=crane&state=ARCHIVED&list_page=2", {}, { "/hr/training": <TrainingViews /> });
    await userEvent.click(await screen.findByText("House Rules"));
    expect(where()).toBe("/hr/training?view=rules");
    await userEvent.click(screen.getByText("Trainings"));
    expect(where()).toBe("/hr/training");
  });
});
