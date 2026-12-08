/**
 * Removing somebody from a team mailbox asks first (audit S18, 09/12/2026). One
 * press took a colleague's access to a team's mail away, with nothing to say
 * whose or what it meant.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

const revoked = vi.hoisted(() => [] as string[]);

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
vi.mock("@/components/employee-picker", () => ({ EmployeePicker: () => null }));
vi.mock("@/lib/mail-api", () => ({
  listMembers: async () => [
    { email_connection_member_id: "m1", user_id: "u-awa", member_role: "AGENT", full_name: "Awa Ndiaye", email: "awa@acme.test" },
  ],
  revokeMember: async (_box: string, userId: string) => {
    revoked.push(userId);
    return {};
  },
  grantMember: async () => ({}),
}));

import { MembersModal } from "./mailboxes";

const BOX = { email_connection_id: "box-1", email_address: "billing@acme.test", kind: "SHARED", status: "CONNECTED" };

beforeEach(() => {
  revoked.length = 0;
});

describe("People: removing a member", () => {
  it("asks first, naming who and which mailbox, and Keep Access removes nobody", async () => {
    const user = userEvent.setup();
    renderScreen(<MembersModal mailbox={BOX as never} onClose={() => {}} />);
    expect(await screen.findByRole("dialog", { name: "People: billing@acme.test" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    const ask = await screen.findByRole("dialog", { name: "Remove Awa Ndiaye from billing@acme.test?" });
    await user.click(within(ask).getByRole("button", { name: "Keep Access" }));
    expect(revoked).toEqual([]);
  });

  it("removes them once confirmed", async () => {
    const user = userEvent.setup();
    renderScreen(<MembersModal mailbox={BOX as never} onClose={() => {}} />);
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await user.click(within(await screen.findByRole("dialog", { name: /^Remove Awa Ndiaye/ })).getByRole("button", { name: "Remove Access" }));
    expect(revoked).toEqual(["u-awa"]);
  });
});
