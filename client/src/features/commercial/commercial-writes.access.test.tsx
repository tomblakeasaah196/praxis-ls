/**
 * A MARGIN SIMULATION OFFERS EACH STEP ONLY TO THE ROLE THAT HOLDS ITS GRANT.
 *
 * The routes (MOD-27) are explicit: editing and submitting are `edit`,
 * approving and rejecting are `approve`, turning an approved simulation into a
 * quotation is `create`. The detail drew every one of them for anybody who
 * could open the list (access sweep, 08/12/2026), so a reader was shown
 * Approve and an author was shown Approve on their own work.
 *
 * "New simulation" stays for everyone on purpose: the simulator previews with
 * `view` alone. What it asks for is the Save inside it.
 */
import type * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { MarginSimulationsPage } from "./margin-simulations";

type Who = string[] | "ceo" | "unknown";

const sim = (status: string) => ({
  margin_simulation_id: "ms-1",
  dossier_id: null,
  status,
  currency: "XAF",
  margin_percent: 20,
  total_price: 1200,
  total_cost: 1000,
  created_at: "2026-12-01T09:00:00.000Z",
  quotation_id: null,
  lines: [],
  totals: null,
});

function shell(ui: React.ReactElement, actions: Who) {
  return (
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-27"],
          groups: [],
          byGroup: {},
          isCeo: actions === "ceo",
          version: "v",
          ...(Array.isArray(actions) ? { actions: { "MOD-27": actions } } : {}),
        },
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

/** Open the list, click the one simulation, and read the detail's buttons. */
async function detailButtons(status: string, actions: Who) {
  const user = userEvent.setup();
  const { unmount } = renderScreen(shell(<MarginSimulationsPage />, actions), {
    path: "/commercial/margin-simulations",
    routes: {
      "/margin-simulations": [sim(status)],
      "/margin-simulations/ms-1": sim(status),
    },
  });
  await user.click((await screen.findAllByText("Ad-hoc"))[0]);
  const dialog = await screen.findByRole("dialog");
  // The detail has loaded once its (empty) lines table is drawn: it is not
  // rendered at all until the record has arrived.
  await within(dialog).findByText("No lines");
  const names = Array.from(dialog.querySelectorAll("button")).map((b) => b.textContent?.trim() || "");
  unmount();
  return names;
}

describe("Margin simulation detail: each step asks for its MOD-27 grant", () => {
  it("the author (`edit`) edits and submits, and is not shown Approve", async () => {
    const draft = await detailButtons("DRAFT", ["edit"]);
    expect(draft).toEqual(expect.arrayContaining(["Edit", "Submit"]));
    expect(await detailButtons("SUBMITTED", ["edit"])).not.toEqual(expect.arrayContaining(["Approve"]));
  });

  it("an approver (`approve`) approves and rejects, and is not shown Edit", async () => {
    expect(await detailButtons("SUBMITTED", ["approve"])).toEqual(expect.arrayContaining(["Approve", "Reject"]));
    expect(await detailButtons("DRAFT", ["approve"])).not.toEqual(expect.arrayContaining(["Edit"]));
  });

  it("A ROLE THAT CAN ONLY READ IS OFFERED NO STEP AT ALL", async () => {
    for (const st of ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"]) {
      const names = await detailButtons(st, []);
      for (const write of ["Edit", "Submit", "Approve", "Reject", "Create quotation"])
        expect(names).not.toContain(write);
    }
  });

  it("a quotation is `create`", async () => {
    expect(await detailButtons("APPROVED", ["create"])).toEqual(expect.arrayContaining(["Create quotation"]));
    expect(await detailButtons("APPROVED", ["approve"])).not.toContain("Create quotation");
  });

  it("the CEO, and an answer with no `actions`, are offered every step", async () => {
    for (const who of ["ceo", "unknown"] as const) {
      expect(await detailButtons("DRAFT", who)).toEqual(expect.arrayContaining(["Edit", "Submit"]));
      expect(await detailButtons("SUBMITTED", who)).toEqual(expect.arrayContaining(["Approve", "Reject"]));
    }
  });
});
