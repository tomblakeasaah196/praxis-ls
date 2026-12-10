import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ToastProvider } from "@/components/Toast";
import { api } from "@/lib/api";
import { PurgeRequest } from "./PurgeRequest";

/**
 * The run window of an approved purge: Code, then Your Password. Typing a long
 * password must not throw the cursor back to the Code box.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, api: vi.fn(), can: () => true };
});
const mockApi = vi.mocked(api);

const REQUEST = {
  purge_id: "p-1", ref: "PG-261210-ABC123", status: "approved", kind: "record", root_type: "costing", root_label: "Costing CST-0001",
  reason: "Entered on the wrong file.", requested_by_name: "Ada Admin", ceo_name: "Kofi Ceo", ceo_email: "kofi@example.test",
  created_at: "2026-12-10T09:00:00Z", tenant_name: "Acme Freight", tenant_slug: "acme", approved_via: "link", approved_by_name: "Kofi Ceo", approved_at: "2026-12-10T10:00:00Z",
  plan: { root: { type: "costing", id: "c-1", what: "Costing", number: "CST-0001" }, nodes: [], unlink: [], journal: [], numbers: [], counts: { costing: 1 }, total: 1, warnings: [], blockers: [], hash: "h", dry_run: { ok: true, total: 1 } },
};

beforeEach(() => {
  mockApi.mockReset();
  mockApi.mockImplementation((async (path: string) => {
    if (path.endsWith("/code")) return { sent_to: "ad••••@example.test", expires_in_minutes: 10 };
    return REQUEST;
  }) as never);
});
afterEach(cleanup);

describe("the run window", () => {
  it("keeps focus in Your Password while it is typed, and says where the code went", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/purge/p-1"]}>
        <ToastProvider>
          <Routes>
            <Route path="/purge/:id" element={<PurgeRequest />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole("button", { name: "Run Purge" }));
    await user.click(await screen.findByRole("button", { name: "Email Me a Code" }));
    expect(await screen.findByText(/A 6-digit code was sent to your address, ad••••@example.test/)).toBeTruthy();

    const code = screen.getByLabelText("Code") as HTMLInputElement;
    const password = screen.getByLabelText("Your Password") as HTMLInputElement;
    await user.type(code, "123456");
    await user.type(password, "correct horse battery");

    expect(document.activeElement).toBe(password);
    expect(password.value).toBe("correct horse battery");
    expect(code.value).toBe("123456");
  });
});
