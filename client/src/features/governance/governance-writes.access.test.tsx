/**
 * GOVERNANCE: AN APPROVAL ROW'S BUTTONS FOLLOW THE TASK'S OWN MODULE.
 *
 * One real screen, end to end: Approvals. Seeing the queue is `view` on MOD-67,
 * but acting on a task is `approve` on the module that OWNS the record, read
 * off the task (`requireApprovalPermission`, approval-permission.js), for
 * Validate as well as Approve and Reject; a task with no module falls back to
 * MOD-67. Until 08/12/2026 Validate, Approve and Reject were drawn for every
 * reader of the queue, and the wrong role was refused on the press.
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

import { ApprovalsPage } from "./approvals";

const TASK = {
  approval_task_id: "t-1",
  entity_ref: "leave_allowance:abc",
  status: "PENDING",
  step_kind: "VALIDATE",
  step_seq: 1,
  module_key: "MOD-30",
  workflow_name: "Leave",
  leave_kind: "leave",
  leave_employee: "Awa Ndiaye",
  created_at: "2026-12-01T10:00:00Z",
};

function open(access: Partial<NavAccess>, task: Record<string, unknown> = TASK, resolved = true) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-67", "MOD-30"],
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
      <ApprovalsPage />
    </ShellContext.Provider>,
    { path: "/governance/approvals", routes: { "/approvals": [task] } },
  );
}

const row = async () => (await screen.findAllByText(/Awa Ndiaye/))[0];
const has = (name: string) => screen.queryAllByRole("button", { name }).length > 0;
const ACTS = ["Validate", "Approve", "Reject"];

describe("Approvals: acting follows approve on the task's module", () => {
  it("DRAWS NONE of them for a role that can only read the queue", async () => {
    open({ actions: {} });
    await row();
    for (const a of ACTS) expect(has(a), a).toBe(false);
  });

  it("draws them for a role holding approve on the task's module", async () => {
    open({ actions: { "MOD-30": ["approve"] } });
    await row();
    for (const a of ACTS) expect(has(a), a).toBe(true);
  });

  it("is not satisfied by approve on MOD-67 when the task belongs elsewhere", async () => {
    open({ actions: { "MOD-67": ["approve"] } });
    await row();
    for (const a of ACTS) expect(has(a), a).toBe(false);
  });

  it("is not satisfied by edit on the task's module", async () => {
    open({ actions: { "MOD-30": ["edit", "create"] } });
    await row();
    for (const a of ACTS) expect(has(a), a).toBe(false);
  });

  it("falls back to MOD-67 for a task with no module, as the server does", async () => {
    open({ actions: { "MOD-67": ["approve"] } }, { ...TASK, module_key: null });
    await row();
    for (const a of ACTS) expect(has(a), a).toBe(true);
  });

  it("draws them for the CEO", async () => {
    open({ isCeo: true, actions: {} });
    await row();
    for (const a of ACTS) expect(has(a), a).toBe(true);
  });

  it("draws them while access is still unknown", async () => {
    open({ actions: {} }, TASK, false);
    await row();
    for (const a of ACTS) expect(has(a), a).toBe(true);
  });
});
