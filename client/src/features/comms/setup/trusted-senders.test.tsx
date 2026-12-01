/**
 * Trusted Senders starts closed. The list only grows, and open it pushed My
 * Signature a full phone screen down (tenant, 1 Dec 2026).
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import { MyMailboxTab } from "./my-mailbox";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

const trusted = ["gls.facturation@glssarl.com", "lydia@bdm-jctrans.com", "fred@fireflies.ai"].map((a, i) => ({
  email_image_trust_id: `t${i}`,
  sender_address: a,
  created_at: "2026-11-27T10:00:00Z",
}));

const mine = [{
  email_connection_id: "c1",
  kind: "PERSONAL",
  email_address: "jbs@smartlsgroup.com",
  display_name: "JBS Praxis",
  status: "ACTIVE",
  health: "HEALTHY",
}];

const routes = { routes: { "/mail/mailboxes/mine": mine, "/mail/image-trust": trusted } };

describe("Trusted Senders", () => {
  it("IS COLLAPSED BY DEFAULT, with the count on its heading", async () => {
    renderScreen(<MyMailboxTab />, routes);
    const toggle = await screen.findByRole("button", { name: /Trusted Senders/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("(3)");
    expect(screen.queryByText("lydia@bdm-jctrans.com")).toBeNull();
  });

  it("opens on a tap, and the ⓘ stays outside the heading's name", async () => {
    renderScreen(<MyMailboxTab />, routes);
    const toggle = await screen.findByRole("button", { name: /Trusted Senders/ });
    expect(toggle).not.toHaveAccessibleName(/About/);
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByText("lydia@bdm-jctrans.com")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(3);
  });
});
