/**
 * The CEO, a finance manager and an operations lead open their home page and
 * have a ribbon (08/12/2026).
 *
 * On a filming copy of #769 all three were told "My Workspace is not part of
 * your access" on `/`, with the ribbon gone. The answers below are the server's
 * own (`seed-access.fixture.json`, GET /permissions/mine for those three seeded
 * roles), so this pins the client half: given what the server says, the gate
 * opens the Control Tower and the ribbon draws. The server half, that the answer
 * holds every module the database grants for every seeded role, is
 * tests/integration/nav-access-seed.test.js.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { ShellContext } from "./shell-context";
import { RouteAccessGate } from "./route-access-gate";
import { buildRibbon } from "./ribbon-model";
import seed from "./seed-access.fixture.json";

type Seeded = { modules: string[]; groups: string[]; byGroup: Record<string, string[]>; isCeo: boolean };
const answer = (code: "CEO" | "FINANCE" | "OPERATIONS"): NavAccess => {
  const s = (seed as unknown as Record<string, Seeded>)[code];
  return { ...s, version: code };
};

function Home({ access }: { access: NavAccess }) {
  return (
    <MemoryRouter initialEntries={["/"]}>
      <ShellContext.Provider
        value={{
          access,
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <RouteAccessGate pathname="/">
          <p>Control Tower</p>
        </RouteAccessGate>
      </ShellContext.Provider>
    </MemoryRouter>
  );
}

describe.each(["CEO", "FINANCE", "OPERATIONS"] as const)("%s, as the seed grants it", (code) => {
  it("holds My Workspace (MOD-00A)", () => {
    expect(answer(code).modules).toContain("MOD-00A");
  });

  it("opens / (the Control Tower), not the refusal page", () => {
    render(<Home access={answer(code)} />);
    expect(screen.getByText("Control Tower")).toBeInTheDocument();
    expect(screen.queryByText(/is not part of your access/)).toBeNull();
  });

  it("has a ribbon, with the Control Tower under Monitor", () => {
    const ribbon = buildRibbon(answer(code));
    expect(ribbon.length).toBeGreaterThan(1);
    const monitor = ribbon.find((f) => f.key === "monitor");
    expect(monitor?.areas.map((a) => a.area.label)).toContain("Control Tower");
  });
});
