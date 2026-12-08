/**
 * A GRN ON QA HOLD OFFERS PASS AND REJECT ONLY TO A ROLE THAT MAY EDIT IT.
 *
 * Both decisions are `POST /inbound/:id/qa`, guarded by
 * `requirePermission("MOD-33", "edit")`. Until 08/12/2026 the row's
 * `<TransitionButtons>` were drawn for every role that could open the
 * register, so a read-only role was offered Pass QA and refused on it.
 *
 * Outbound (the shared transition map) and the cycle count sheet (`create`)
 * follow the same predicate.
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

import { InboundPage } from "./inbound";

const HELD = {
  grn_inbound_id: "grn-00000001",
  qa_status: "HOLD",
  putaway_location: null,
  created_at: "2026-12-01T09:00:00Z",
};

function open(access: Partial<NavAccess>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-33"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          ...access,
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <InboundPage />
    </ShellContext.Provider>,
    { path: "/wms/inbound", routes: { "/inbound": [HELD], "/locations": [] } },
  );
}

// The row's document button is drawn for everyone, so it marks the row as rendered.
const row = () => screen.findAllByRole("button", { name: /View/ });
const btn = (name: string) => screen.queryAllByRole("button", { name })[0] ?? null;

describe("Inbound: QA decisions follow the edit grant", () => {
  it("draws neither decision for a role that can only read the register", async () => {
    open({ actions: {} });
    await row();
    expect(btn("Pass QA")).not.toBeInTheDocument();
    expect(btn("Reject")).not.toBeInTheDocument();
  });

  it("draws both for a role that may edit a GRN", async () => {
    open({ actions: { "MOD-33": ["edit"] } });
    await row();
    expect(btn("Pass QA")).toBeInTheDocument();
    expect(btn("Reject")).toBeInTheDocument();
  });

  it("is not satisfied by `create`, which receives goods and decides nothing", async () => {
    open({ actions: { "MOD-33": ["create"] } });
    await row();
    expect(btn("Pass QA")).not.toBeInTheDocument();
  });

  it("is not satisfied by `edit` on another warehouse module", async () => {
    open({ actions: { "MOD-36": ["edit"] } });
    await row();
    expect(btn("Reject")).not.toBeInTheDocument();
  });

  it("draws them for the CEO, who holds everything", async () => {
    open({ isCeo: true, actions: {} });
    await row();
    expect(btn("Pass QA")).toBeInTheDocument();
  });
});
