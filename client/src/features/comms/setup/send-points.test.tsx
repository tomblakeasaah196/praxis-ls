/**
 * Sending Addresses: Change opens on what the line is set to NOW (audit S2,
 * 09/12/2026). It always opened on "Default address", so Save pressed without
 * touching anything unset the address the section was sending from.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { renderScreen } from "@/test/screen-harness";

const bound = vi.hoisted(() => [] as { key: string; body: unknown }[]);
const unbound = vi.hoisted(() => [] as string[]);
const points = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
vi.mock("@/lib/mail-api", () => ({
  listSendPoints: async () => points.rows,
  listSenders: async () => [{ email_identity_id: "id-1", from_address: "noreply@acme.test", is_active: true }],
  allMailboxes: async () => [
    { email_connection_id: "box-1", email_address: "billing@acme.test", status: "CONNECTED", catalogue_label: "Billing" },
  ],
  bindSendPoint: async (key: string, body: unknown) => {
    bound.push({ key, body });
    return {};
  },
  unbindSendPoint: async (key: string) => {
    unbound.push(key);
    return {};
  },
}));

import { SendPointsSection } from "./send-points";

const line = (key: string, label: string, binding: Record<string, unknown> | null) => ({
  send_point_key: key,
  group_key: "FINANCE",
  label_en: label,
  label_fr: label,
  is_wired: true,
  sort_order: 1,
  bindings: binding ? [{ mail_send_point_binding_id: `b-${key}`, entity_id: null, ...binding }] : [],
  resolved: {
    source: binding ? "TENANT_BINDING" : "FALLBACK",
    why: "",
    from_address: binding ? "billing@acme.test" : "noreply@acme.test",
  },
});

beforeEach(() => {
  bound.length = 0;
  unbound.length = 0;
});

describe("Sending Addresses: Change", () => {
  it("opens on the address the section sends from, and Save keeps it", async () => {
    points.rows = [
      line("invoice", "Invoices", { email_connection_id: "box-1", connection_address: "billing@acme.test" }),
      line("statement", "Statements", { email_connection_id: "box-1", connection_address: "billing@acme.test" }),
    ];
    const user = userEvent.setup();
    renderScreen(<SendPointsSection />);
    await user.click(await screen.findByRole("button", { name: /^Change Finance/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox")).toHaveValue("mailbox:box-1");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(unbound).toEqual([]);
    expect(bound.map((b) => b.key)).toEqual(["invoice", "statement"]);
    expect(bound[0].body).toEqual({ email_identity_id: null, email_connection_id: "box-1" });
  });

  it("waits for a choice when the section's lines send from different addresses", async () => {
    points.rows = [
      line("invoice", "Invoices", { email_connection_id: "box-1", connection_address: "billing@acme.test" }),
      line("statement", "Statements", null),
    ];
    const user = userEvent.setup();
    renderScreen(<SendPointsSection />);
    await user.click(await screen.findByRole("button", { name: /^Change Finance/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    choose(within(dialog).getByRole("combobox"), "Default address");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(unbound).toEqual(["invoice", "statement"]);
  });
});
