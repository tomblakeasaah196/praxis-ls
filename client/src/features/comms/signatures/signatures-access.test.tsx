/**
 * Company Mail → Signatures follows Settings (MOD-70), the grant every route
 * under `/mail/signature/templates`, `/staff`, `/palette`, `/diagnose` and
 * `/batch` asks for (audit S4, 09/12/2026). Company Mail itself is MOD-72, so a
 * mail administrator without Settings was offered the templates, Generate for
 * Staff, Card Colours and Delivery Check, and refused.
 */
import type * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

vi.mock("./templates-tab", () => ({ TemplatesTab: () => <div>signature templates</div> }));
vi.mock("./batch-tab", () => ({ BatchTab: () => <div>batch</div> }));
vi.mock("./delivery-tab", () => ({ DeliveryTab: () => <div>delivery</div> }));
vi.mock("./accent-roles", () => ({ AccentRoles: () => <div>card colours</div> }));

import { SignaturesSection } from "./index";

function shell(actions: NavAccess["actions"], ui: React.ReactElement) {
  return (
    <ShellContext.Provider
      value={{
        access: { modules: Object.keys(actions || {}), groups: [], byGroup: {}, isCeo: false, version: "v", actions },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>
  );
}

describe("Signatures on Company Mail", () => {
  it("is not drawn for a mail administrator without Settings", () => {
    render(shell({ "MOD-72": ["view", "create", "edit", "approve"] }, <SignaturesSection />));
    expect(screen.queryByText("Signatures")).toBeNull();
    expect(screen.queryByText("signature templates")).toBeNull();
    expect(screen.queryByRole("button", { name: "Generate for Staff" })).toBeNull();
  });

  it("reads, without Generate for Staff, at Settings view", async () => {
    render(shell({ "MOD-70": ["view"] }, <SignaturesSection />));
    expect(screen.getByText("signature templates")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate for Staff" })).toBeNull();
    // The read-only diagnostics stay: they are `view`.
    await userEvent.click(screen.getByRole("button", { name: "Signature actions" }));
    expect(await screen.findByRole("menuitem", { name: "Delivery Check" })).toBeInTheDocument();
  });

  it("offers Generate for Staff at Settings edit, and its dialog carries the same name", async () => {
    render(shell({ "MOD-70": ["view", "edit"] }, <SignaturesSection />));
    await userEvent.click(screen.getByRole("button", { name: "Generate for Staff" }));
    expect(await screen.findByRole("dialog", { name: "Generate for Staff" })).toBeInTheDocument();
  });
});
