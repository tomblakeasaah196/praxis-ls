import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/Toast";
import { api } from "@/lib/api";
import { isTenantCaused, type TellDraft } from "@/lib/errors-api";
import { TellTenantModal } from "./TellTenantModal";

/**
 * Tell the Tenant (owner's decision 4). Nothing goes to a tenant by itself:
 * the dialog shows the draft, ticks the suggested people, and sends only what
 * the owner chose, through the real lib/errors-api to a mocked `api`.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, api: vi.fn() };
});
const mockApi = vi.mocked(api);

const DRAFT: TellDraft = {
  tenant: { slug: "acme", name: "Acme Freight" },
  subject: "Praxis LS cannot sign in to sales@acme.test",
  body: "Hello,\n\nPlease re-enter the password.",
  users: [
    { user_id: "u-admin", full_name: "Ada Admin", email: "ada@example.test", is_admin: true, suggested: true },
    { user_id: "u-owner", full_name: "Owen Owner", email: "owen@example.test", is_admin: false, suggested: true },
    { user_id: "u-other", full_name: "Olga Other", email: "olga@example.test", is_admin: false, suggested: false },
  ],
};

beforeEach(() => {
  mockApi.mockReset();
});
afterEach(cleanup);

describe("Tell the Tenant", () => {
  it("is offered only for a fault the tenant's own settings caused", () => {
    expect(isTenantCaused({ tenant_slug: "acme", context: { cause: "tenant" } })).toBe(true);
    expect(isTenantCaused({ tenant_slug: "acme", context: { request_id: "r1" } })).toBe(false);
    expect(isTenantCaused({ tenant_slug: null, context: { cause: "tenant" } })).toBe(false);
  });

  it("ticks the suggested people and sends only who the owner chose, with his words", async () => {
    const sent: Array<{ path: string; body: unknown }> = [];
    mockApi.mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (!opts?.method) return DRAFT;
      sent.push({ path, body: opts.body });
      return { sent: ["u-admin", "u-other"], failed: [] };
    });
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <TellTenantModal errorId="e1" onClose={onClose} />
      </ToastProvider>,
    );

    expect(await screen.findByText("Tell Acme Freight")).toBeTruthy();
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, true, false]);
    expect(screen.getByRole("button", { name: "Send to 2 People" })).toBeTruthy();

    const user = userEvent.setup();
    await user.click(boxes[1]);
    await user.click(boxes[2]);
    const subject = screen.getByDisplayValue(DRAFT.subject);
    await user.clear(subject);
    await user.type(subject, "Your mailbox needs its password");
    await user.click(screen.getByRole("button", { name: "Send to 2 People" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([
      {
        path: "/errors/e1/tell-tenant",
        body: { user_ids: ["u-admin", "u-other"], subject: "Your mailbox needs its password", body: DRAFT.body },
      },
    ]);
  });

  it("sends nothing when nobody is ticked", async () => {
    mockApi.mockResolvedValue({ ...DRAFT, users: DRAFT.users.map((u) => ({ ...u, suggested: false })) });
    render(
      <ToastProvider>
        <TellTenantModal errorId="e1" onClose={() => {}} />
      </ToastProvider>,
    );
    const button = await screen.findByRole("button", { name: "Send to 0 People" });
    expect(button).toHaveProperty("disabled", true);
    expect(mockApi).toHaveBeenCalledTimes(1);
  });
});
