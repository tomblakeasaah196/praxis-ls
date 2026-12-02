/**
 * Configure a payment gateway: an emptied Role CLEARS the stored role.
 *
 * The form is an upsert (POST /payment-gateways), and to the server an absent
 * `role` means "keep the stored one". The form used to send a blank as absent,
 * so a role deleted on an edit came back on the next open. A blank is sent as
 * `null` only when the gateway HELD a role.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

const calls: { path: string; opts?: { method?: string; body?: Record<string, unknown> } }[] = [];
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      calls.push({ path, opts });
      return {};
    },
  };
});

import { GatewayForm } from "./payment-gateways";

beforeEach(() => {
  calls.length = 0;
});

async function configure(editing: Record<string, unknown>) {
  const user = userEvent.setup();
  renderScreen(<GatewayForm open onClose={() => {}} onSaved={() => {}} editing={editing} />);
  await screen.findByDisplayValue("paydunya");
  return user;
}
const posted = () => calls.find((c) => c.opts?.method === "POST")?.opts?.body;

describe("Configure gateway", () => {
  it("sends null for a role the operator emptied", async () => {
    const user = await configure({ provider: "paydunya", role: "primary", active: true });
    await user.clear(screen.getByDisplayValue("primary"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted()).toBeDefined());
    expect(posted()).toMatchObject({ provider: "paydunya", role: null });
  });

  it("leaves the role out for a gateway that never had one", async () => {
    const user = await configure({ provider: "paydunya", role: null, active: true });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted()).toBeDefined());
    expect(posted()!.role).toBeUndefined();
  });
});
