import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

/**
 * D13: on a phone the website's sections are ONE Section picker under the hub
 * strip; on a desktop a side list. Every screen says Same in Test and Live (D9).
 */

vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCanOpenRoute: () => (path: string) => path !== "/settings/website/documents" };
});

import { WebsiteFrame, WebsiteNav } from "./website-nav";

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

const mount = (at: string) =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route
          path="*"
          element={
            <WebsiteFrame>
              <WebsiteNav />
              <Where />
            </WebsiteFrame>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

describe("the website's navigation", () => {
  it("is one Section picker on a phone, showing where you are", () => {
    mount("/settings/website/pages/home");
    const picker = screen.getByLabelText("Section") as HTMLSelectElement;
    expect(picker.value).toBe("/settings/website");
    expect(picker.closest(".md\\:hidden")).not.toBeNull();
    // Seven, not eight: a section the reader cannot open is not offered.
    expect(Array.from(picker.options).map((o) => o.textContent)).toEqual([
      "Pages", "About", "Proof", "Insights", "Social", "Theme", "Wording",
    ]);
  });

  it("goes to the section picked", async () => {
    mount("/settings/website");
    await userEvent.selectOptions(screen.getByLabelText("Section"), "/settings/website/theme");
    expect(screen.getByTestId("where").textContent).toBe("/settings/website/theme");
  });

  it("is a side list from md up, with the current section marked", () => {
    mount("/settings/website/articles/a1");
    const side = screen.getByRole("navigation", { name: "Website Sections" });
    expect(side.className).toContain("md:block");
    expect(screen.getByRole("link", { name: "Insights" })).toHaveAttribute("aria-current", "page");
  });

  it("says the website is the same in Test and Live", () => {
    mount("/settings/website/social");
    expect(screen.getByText("Same in Test and Live.")).toBeInTheDocument();
  });
});
