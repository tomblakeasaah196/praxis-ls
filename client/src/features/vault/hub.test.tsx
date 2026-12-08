/**
 * The Vault overview's compliance flags are their own module (MOD-65), not the
 * Vault's documents (MOD-64). Owner decision 08/12/2026: a role without them
 * sees no flag tile, no flags panel and no Review button, and the flags are
 * not fetched.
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
import { VaultHub } from "./hub";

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

describe("Vault overview, by access", () => {
  it("draws the compliance flags for a role that holds them", async () => {
    renderScreen(
      <As modules={["MOD-64", "MOD-65"]}>
        <VaultHub />
      </As>,
      { routes: ROUTES, path: "/vault/overview" },
    );
    expect(await screen.findByText("Open Compliance Flags")).toBeInTheDocument();
    expect(screen.getByText("Open Flags")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeInTheDocument();
  });

  it("draws no flag tile, panel or Review button, and fetches none, without MOD-65", async () => {
    const tenant = vi.spyOn(client, "tenant");
    const paged = vi.spyOn(client, "tenantPaged");
    renderScreen(
      <As modules={["MOD-64"]}>
        <VaultHub />
      </As>,
      { routes: ROUTES, path: "/vault/overview" },
    );
    expect(await screen.findByText("Recent Documents")).toBeInTheDocument();
    expect(screen.queryByText("Open Compliance Flags")).not.toBeInTheDocument();
    expect(screen.queryByText("Open Flags")).not.toBeInTheDocument();
    expect(screen.queryByText("Resolved Flags")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
    const asked = [...tenant.mock.calls, ...paged.mock.calls].map((c) => String(c[0]));
    expect(asked.some((p) => p.startsWith("/documents"))).toBe(true);
    expect(asked.some((p) => p.startsWith("/compliance"))).toBe(false);
  });
});
