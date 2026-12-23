/**
 * Succession plans can be corrected and removed, and never go on naming a
 * successor who has left (PAY-24, PAY-47, 22 Dec 2026).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => () => true, useCanUseModule: () => true };
});
const paged = vi.fn<(path: string) => Promise<unknown>>();
const writes = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return {
    ...m,
    tenantPaged: (p: string) => paged(p),
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method) {
        writes(opts.method, path, opts.body);
        return Promise.resolve({});
      }
      return m.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SuccessionPanel } from "./succession";

const PLAN = {
  succession_plan_id: "s1",
  role_title: "Head of Operations",
  incumbent_id: "e1",
  incumbent_name: "Ada Mbarga",
  successor_id: "e2",
  successor_name: "Paul Eto",
  successor_left: true,
  incumbent_left: false,
  readiness: "ready_now",
  notes: null,
};

beforeEach(() => {
  writes.mockReset();
  paged.mockReset().mockResolvedValue({ data: [PLAN], total: 1, limit: 25, offset: 0, hasMore: false, meta: null });
});

async function show() {
  renderScreen(<SuccessionPanel />, {});
  await screen.findByText("Head of Operations");
  return userEvent.setup();
}
const menu = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Actions for Head of Operations" }));

describe("a succession plan", () => {
  it("marks a successor who has left, and only them", async () => {
    await show();
    expect(screen.getAllByText("Left")).toHaveLength(1);
    expect(screen.getByText("Left").parentElement).toHaveTextContent("Paul Eto");
  });

  it("is edited with the people already chosen shown in their boxes", async () => {
    const user = await show();
    await menu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("group", { name: "Successor" })).toHaveTextContent("Paul Eto");
    // The successor is taken off: the box is a search again, and the save says so.
    await user.click(within(within(dialog).getByRole("group", { name: "Successor" })).getByRole("button", { name: "Change" }));
    expect(within(dialog).getByRole("combobox", { name: "Successor" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save Plan" }));
    await waitFor(() =>
      expect(writes).toHaveBeenCalledWith("PATCH", "/succession/s1", {
        role_title: "Head of Operations",
        incumbent_id: "e1",
        successor_id: null,
        readiness: "ready_now",
        notes: null,
      }),
    );
  });

  it("is removed after a question", async () => {
    const user = await show();
    await menu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Remove Plan" }));
    expect(await screen.findByText("Remove the plan for Head of Operations?")).toBeInTheDocument();
    expect(writes).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove Plan" }));
    await waitFor(() => expect(writes).toHaveBeenCalledWith("DELETE", "/succession/s1", undefined));
  });
});
