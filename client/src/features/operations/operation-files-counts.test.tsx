/**
 * The status chips on the Files list count the server's truth after a write.
 *
 * Live QA, 08/12/2026 (OUT-2): after a file was created or moved, the numbers
 * on All / Open / In Progress / Completed kept the previous state until the
 * next filter change. Each chip is its own one-row request, and a write only
 * reloaded the table's request, so the four counts were served from cache
 * until something else changed their key.
 *
 * The fake server here answers each count from a mutable table, so a test can
 * move a file and assert that every chip follows.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { authContextMock, renderScreen } from "@/test/screen-harness";

const server = vi.hoisted(() => ({
  files: [] as { dossier_id: string; ref: string; status: string }[],
}));

vi.mock("@/lib/api-client", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/api-client")>(
      "@/lib/api-client",
    );
  const page = (path: string) => {
    const [bare, qs] = path.split("?");
    const params = new URLSearchParams(qs || "");
    if (bare !== "/operations") return { data: [], total: 0 };
    const status = params.get("status");
    const rows = server.files.filter((f) => !status || f.status === status);
    return { data: rows, total: rows.length };
  };
  return {
    ...actual,
    tenant: async (path: string, init?: { method?: string; body?: { to?: string } }) => {
      const move = path.match(/^\/operations\/([^/]+)\/transition$/);
      if (move && init?.method === "POST") {
        const f = server.files.find((x) => x.dossier_id === move[1]);
        if (f && init.body?.to) f.status = init.body.to;
        return f;
      }
      return [];
    },
    tenantPaged: async (path: string) => {
      const { data, total } = page(path);
      return { data, total, limit: null, offset: null, hasMore: false, meta: null };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { OperationsFilesPage } from "./operation-files";

const chip = (name: RegExp) => screen.getByRole("button", { name });

describe("Operations Files status chips", () => {
  beforeEach(() => {
    server.files = [
      { dossier_id: "d-1", ref: "SBX-2026-0001", status: "OPEN" },
      { dossier_id: "d-2", ref: "SBX-2026-0002", status: "IN_PROGRESS" },
    ];
  });

  it("moves the counts when a file is started from the list", async () => {
    const user = userEvent.setup();
    renderScreen(<OperationsFilesPage />, { path: "/operations/files" });

    await waitFor(() => expect(within(chip(/^Open/)).getByText("1")).toBeTruthy());
    expect(within(chip(/^In progress/i)).getByText("1")).toBeTruthy();

    await user.click((await screen.findAllByRole("button", { name: "Start" }))[0]);

    // The table reloads, and so must every chip: the file left Open.
    await waitFor(() => expect(within(chip(/^Open/)).getByText("0")).toBeTruthy());
    expect(within(chip(/^In progress/i)).getByText("2")).toBeTruthy();
    expect(within(chip(/^All/)).getByText("2")).toBeTruthy();
  });
});
