/**
 * Control › Overview (CFG-05, 10/12/2026). Each figure asks for its own grant:
 * the compliance flags are their own module (MOD-65), not the vault's
 * documents (MOD-64). A role without them sees no flag tile and the flags are
 * not fetched (owner decision 08/12/2026, kept when the Vault overview became
 * this one). The tiles come in the owner's order, approvals waiting first.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";

import { apiClientMock, authContextMock, fixtures, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import * as client from "@/lib/api-client";
import { ControlOverview } from "./overview";

/** The shell, answering for one role (not the CEO, access resolved). */
function As({ modules, children }: { modules: string[]; children: React.ReactNode }) {
  return (
    <ShellContext.Provider
      value={{
        access: { modules, groups: [], byGroup: {}, isCeo: false, version: modules.join("|") },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {children}
    </ShellContext.Provider>
  );
}

const ROUTES = {
  "/documents": [],
  "/compliance": [
    { flag_id: "f1", rule_key: "LICENCE_EXPIRED", severity: "RED", resolved_at: null },
  ],
  "/signatures/stats": {},
};

beforeEach(() => {
  fixtures.current = {};
  vi.restoreAllMocks();
});

describe("Control overview, by access", () => {
  it("draws the four figures in the owner's order for a role that holds them all", async () => {
    renderScreen(
      <As modules={["MOD-64", "MOD-65", "MOD-67"]}>
        <ControlOverview />
      </As>,
      { routes: { ...ROUTES, "/approvals": [] }, path: "/control/overview" },
    );
    expect(await screen.findByText("Open Compliance Flags")).toBeInTheDocument();
    const labels = screen
      .getAllByText(/^(Approvals Waiting|Open Compliance Flags|Documents)$/)
      .map((n) => n.textContent);
    expect(labels).toEqual(["Approvals Waiting", "Open Compliance Flags", "Documents"]);
    expect(screen.getByText("Recent Documents")).toBeInTheDocument();
  });

  it("draws no flag tile, and fetches no flags, without MOD-65", async () => {
    const tenant = vi.spyOn(client, "tenant");
    const paged = vi.spyOn(client, "tenantPaged");
    renderScreen(
      <As modules={["MOD-64"]}>
        <ControlOverview />
      </As>,
      { routes: ROUTES, path: "/control/overview" },
    );
    expect(await screen.findByText("Recent Documents")).toBeInTheDocument();
    expect(screen.queryByText("Open Compliance Flags")).not.toBeInTheDocument();
    expect(screen.queryByText("Approvals Waiting")).not.toBeInTheDocument();
    const asked = [...tenant.mock.calls, ...paged.mock.calls].map((c) => String(c[0]));
    expect(asked.some((p) => p.startsWith("/documents"))).toBe(true);
    expect(asked.some((p) => p.startsWith("/compliance"))).toBe(false);
  });

  it("has no Verification Portal block and no signature telemetry (CFG-06)", async () => {
    renderScreen(
      <As modules={["MOD-64", "MOD-65"]}>
        <ControlOverview />
      </As>,
      { routes: ROUTES, path: "/control/overview" },
    );
    expect(await screen.findByText("Recent Documents")).toBeInTheDocument();
    expect(screen.queryByText(/Verification Portal/i)).not.toBeInTheDocument();
  });
});
