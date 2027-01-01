/**
 * One switch per Smart Comms tab (owner, 08/12/2026): "If I open Joel Efala
 * and take off his permissions to the Smart Comms, he should not even see the
 * module at all." The hub draws only the tabs the reader holds, and a reader
 * standing on a tab they no longer hold is moved to one they do.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => ({ on: () => {}, off: () => {} }),
}));

import { CommsHub } from "./hub";
import { resetCallCapabilities } from "./call/call-capabilities";

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

const as = (modules: string[], path: string) =>
  renderScreen(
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
      <CommsHub />
      <Where />
    </ShellContext.Provider>,
    {
      path,
      pattern: "/comms/:section",
      routes: {
        "/smartcomm/calls/capabilities": { calls: true, can_dial: true, recording: false, settings_admin: false },
      },
    },
  );

describe("the Smart Comms hub, tab by tab", () => {
  beforeEach(() => resetCallCapabilities());

  it("shows someone who holds only Mail nothing but Mail", async () => {
    as(["MOD-00A", "MOD-72"], "/comms/mail");
    expect(await screen.findByRole("link", { name: "Mail" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    for (const name of ["Chat", "Client Inbox", "Calls", "Email Setup"]) {
      expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
    }
  });

  it("says that an address it does not have is no page, rather than opening Chat", async () => {
    as(["MOD-00A", "MOD-72"], "/comms/wrong");
    expect(await screen.findByRole("heading", { name: "Page Not Found" })).toBeInTheDocument();
  });

  it("moves someone off a tab they lost, to one they still hold", async () => {
    as(["MOD-00A", "MOD-72"], "/comms/calls");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/comms/mail"));
  });

  it("shows every tab to someone who holds all five", async () => {
    as(["MOD-64T", "MOD-72", "MOD-64C", "MOD-64V", "MOD-64S"], "/comms/mail");
    for (const name of ["Chat", "Mail", "Client Inbox", "Calls", "Email Setup"]) {
      expect(await screen.findByRole("link", { name })).toBeInTheDocument();
    }
  });
});
