/**
 * SETTINGS: A ROW'S WRITE BUTTONS FOLLOW THE GRANT THE ROUTE ASKS FOR.
 *
 * One real screen, end to end: Payment Gateways. Configure and Enable/Disable
 * post to `/payment-gateways` routes guarded by `requirePermission("MOD-09",
 * "edit")`; Delete is `requirePermission("MOD-09", "delete")`
 * (treasury_account.routes.js, gatewayRouter). Opening the screen needs `view`.
 * Until 08/12/2026 all three were drawn for a role that could only read, and
 * the person found out on Save.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { PaymentGatewaysPage } from "./payment-gateways";

const GATEWAY = {
  provider: "paydunya",
  role: "primary",
  active: true,
  has_credentials: true,
  updated_at: "2026-12-01T10:00:00Z",
};

function open(access: Partial<NavAccess>, resolved = true) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-09"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          ...access,
        },
        ready: true,
        resolved,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <PaymentGatewaysPage />
    </ShellContext.Provider>,
    { path: "/settings/payment-gateways", routes: { "/payment-gateways": [GATEWAY] } },
  );
}

/** The row has rendered once its provider's name is on screen. */
const row = () => screen.findByText("paydunya");
const button = (name: string) => screen.queryByRole("button", { name });

describe("Payment Gateways: row writes follow MOD-09 edit and delete", () => {
  it("DRAWS NONE of them for a role that can only read the list", async () => {
    open({ actions: {} });
    await row();
    expect(button("Add gateway")).not.toBeInTheDocument();
    expect(button("Configure")).not.toBeInTheDocument();
    expect(button("Disable")).not.toBeInTheDocument();
    expect(button("Delete")).not.toBeInTheDocument();
    // No empty Actions column either.
    expect(screen.queryByRole("columnheader", { name: "Actions" })).not.toBeInTheDocument();
  });

  it("draws Configure and Disable, not Delete, for a role holding edit", async () => {
    open({ actions: { "MOD-09": ["edit"] } });
    await row();
    expect(button("Configure")).toBeInTheDocument();
    expect(button("Disable")).toBeInTheDocument();
    expect(button("Delete")).not.toBeInTheDocument();
  });

  it("draws Delete alone for a role holding delete and not edit", async () => {
    open({ actions: { "MOD-09": ["delete"] } });
    await row();
    expect(button("Delete")).toBeInTheDocument();
    expect(button("Configure")).not.toBeInTheDocument();
    expect(button("Disable")).not.toBeInTheDocument();
  });

  it("is not satisfied by edit on a different module", async () => {
    open({ actions: { "MOD-08": ["edit", "delete"] } });
    await row();
    expect(button("Configure")).not.toBeInTheDocument();
    expect(button("Delete")).not.toBeInTheDocument();
  });

  it("draws all of them for the CEO", async () => {
    open({ isCeo: true, actions: {} });
    await row();
    expect(button("Configure")).toBeInTheDocument();
    expect(button("Disable")).toBeInTheDocument();
    expect(button("Delete")).toBeInTheDocument();
  });

  it("draws all of them while access is still unknown", async () => {
    open({ actions: {} }, false);
    await row();
    expect(button("Configure")).toBeInTheDocument();
    expect(button("Delete")).toBeInTheDocument();
  });
});
