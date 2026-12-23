/**
 * Starting, completing and cancelling a file: who is offered it, what is asked
 * first, and that a refusal is read rather than lost.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, apiError, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const h = vi.hoisted(() => ({ moves: [] as { path: string; body: unknown }[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method) h.moves.push({ path, body: opts.body });
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { isClosed, nextMove, useFileMoves } from "./use-file-moves";

const FILE = { dossier_id: "d-1", ref: "F-1", status: "IN_PROGRESS", milestone_total: 14, milestone_done: 5 };
const onMoved = vi.fn();

function Moves({ file }: { file: typeof FILE }) {
  const { mayMove, move, error, dialog } = useFileMoves(onMoved);
  return (
    <>
      {mayMove("IN_PROGRESS") ? <button onClick={() => void move(file, "IN_PROGRESS")}>Start</button> : null}
      {mayMove("COMPLETED") ? <button onClick={() => void move(file, "COMPLETED")}>Complete</button> : null}
      {mayMove("CANCELLED") ? <button onClick={() => void move(file, "CANCELLED")}>Cancel</button> : null}
      <p>{error}</p>
      {dialog}
    </>
  );
}

function show(actions: string[], file = FILE, routes: Record<string, RouteFixture> = {}) {
  const access = { modules: ["MOD-29"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-29": actions } } as unknown as NavAccess;
  renderScreen(
    <ShellContext.Provider
      value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}
    >
      <Moves file={file} />
    </ShellContext.Provider>,
    { routes },
  );
}

beforeEach(() => {
  h.moves.length = 0;
  onMoved.mockClear();
});

describe("the step that comes next", () => {
  it("starts an open file, completes a started one, and offers nothing on a finished one", () => {
    expect(nextMove("OPEN")).toBe("IN_PROGRESS");
    expect(nextMove("IN_PROGRESS")).toBe("COMPLETED");
    for (const done of ["COMPLETED", "CANCELLED"]) {
      expect(nextMove(done)).toBeNull();
      expect(isClosed(done)).toBe(true);
    }
    expect(isClosed("IN_PROGRESS")).toBe(false);
  });
});

describe("moving a file", () => {
  it("offers the end of a file only to whoever may approve it", () => {
    show(["read", "create", "edit"]);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Start"]);
  });

  it("starts it at once", async () => {
    show(["read", "edit"], { ...FILE, status: "OPEN" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(h.moves).toEqual([{ path: "/operations/d-1/transition", body: { to: "IN_PROGRESS" } }]);
  });

  it("says what is still open before it completes one, and does nothing on Not Yet", async () => {
    const user = userEvent.setup();
    show(["read", "edit", "approve"]);
    await user.click(screen.getByRole("button", { name: "Complete" }));
    const asked = await screen.findByRole("dialog", { name: "Complete file F-1?" });
    expect(asked).toHaveTextContent("9 of its 14 milestones are not done yet.");
    await user.click(within(asked).getByRole("button", { name: "Not Yet" }));
    expect(h.moves).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Complete" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Complete the File" }));
    await waitFor(() => expect(h.moves).toEqual([{ path: "/operations/d-1/transition", body: { to: "COMPLETED" } }]));
  });

  it("shows why a step was refused", async () => {
    const user = userEvent.setup();
    show(["read", "edit", "approve"], FILE, { "/operations/d-1/transition": apiError(409, "This file was already cancelled.") });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel the File" }));
    expect(await screen.findByText("This file was already cancelled.")).toBeInTheDocument();
    expect(onMoved).not.toHaveBeenCalled();
  });
});
