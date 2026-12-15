/**
 * The page a person meets on a screen they may not open names the right thing
 * (Control audit X-01, 15/12/2026). Finance, Operations and Sales can open
 * Control's Overview, so "Control is not part of your access" on the Audit Log
 * was untrue; AI Control read "Settings & Admin".
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: vi.fn() };
});

import { NoAccessPage } from "./no-access-page";

const heading = (moduleKey: string, pathname: string) => {
  render(
    <MemoryRouter>
      <NoAccessPage moduleKey={moduleKey} pathname={pathname} />
    </MemoryRouter>,
  );
  return screen.getByRole("heading", { level: 1 }).textContent;
};

describe("the no-access page", () => {
  it("names the Audit Log, not the Control area the reader can partly open", () => {
    expect(heading("MOD-69", "/control/audit")).toMatch(/^Audit Log is not part of your access/);
  });

  it("names AI Control, not Settings & Admin, where most of its module lives", () => {
    expect(heading("MOD-70", "/control/ai")).toMatch(/^AI Control is not part of your access/);
  });

  it("still names the area for a module that gates most of it", () => {
    expect(heading("MOD-51", "/finance/invoices")).toMatch(/^Finance is not part of your access/);
  });

  it("carries no em dash", () => {
    render(
      <MemoryRouter>
        <NoAccessPage moduleKey="MOD-69" pathname="/control/audit" />
      </MemoryRouter>,
    );
    expect(document.body.textContent).not.toContain("—");
  });
});
