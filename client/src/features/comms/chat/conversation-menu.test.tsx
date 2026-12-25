/**
 * The conversation menu (Chat audit K4, 09/12/2026).
 *
 * Anyone in a conversation may open its info, pin it and leave it (a group).
 * Renaming and who is in it moved into Group Info (16/12/2026, group-info.test.tsx),
 * and there is no Mute. Leaving asks first, in our dialog, and names what is lost.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConversationMenu } from "./conversation-menu";
import type { Channel } from "@/lib/smartcomm-api";

const fx = vi.hoisted(() => ({
  grants: new Set<string>(["view", "create", "edit"]),
  toasts: [] as string[],
  errors: [] as string[],
}));

vi.mock("@/lib/route-access", () => ({
  useCan: () => (action: string) => fx.grants.has(action),
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({
    success: (m: string) => fx.toasts.push(m),
    error: (m: string) => fx.errors.push(m),
    info: vi.fn(),
  }),
}));
vi.mock("@/lib/smartcomm-api", () => ({
  pinChannel: vi.fn(async () => ({})),
  leaveChannel: vi.fn(async () => ({ left: true })),
  renameChannel: vi.fn(async () => ({})),
  listMembers: vi.fn(async () => []),
  addMember: vi.fn(async () => ({})),
  removeMember: vi.fn(async () => ({})),
  listColleagues: vi.fn(async () => []),
}));

import * as api from "@/lib/smartcomm-api";
import { ApiError } from "@/lib/api-client";

const group = (over: Partial<Channel> = {}) =>
  ({ group_id: "g1", name: "Douala corridor", kind: "DEPARTMENT", is_pinned: false, can_manage: true, ...over }) as Channel;

async function open(
  channel: Channel,
  handlers: { onChanged?: () => void; onLeft?: () => void; onOpenInfo?: () => void; onCertify?: () => void } = {},
) {
  const user = userEvent.setup();
  render(
    <ConversationMenu
      channel={channel}
      onChanged={handlers.onChanged ?? (() => undefined)}
      onLeft={handlers.onLeft ?? (() => undefined)}
      onOpenInfo={"onOpenInfo" in handlers ? handlers.onOpenInfo : () => undefined}
      onCertify={handlers.onCertify}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Conversation Options" }));
  return user;
}
const items = async () => (await screen.findAllByRole("menuitem")).map((i) => i.textContent);

beforeEach(() => {
  fx.grants = new Set(["view", "create", "edit"]);
  fx.toasts = [];
  fx.errors = [];
  vi.clearAllMocks();
});
afterEach(() => vi.clearAllMocks());

describe("the conversation menu", () => {
  it("offers a group's info, the pin and leaving, in Title Case, and no Mute", async () => {
    await open(group());
    expect(await items()).toEqual(["Group Info", "Pin", "Leave Group"]);
  });

  it("opens Group Info from the menu", async () => {
    const onOpenInfo = vi.fn();
    const user = await open(group(), { onOpenInfo });
    await user.click(screen.getByRole("menuitem", { name: "Group Info" }));
    expect(onOpenInfo).toHaveBeenCalled();
  });

  it("offers an auditor's conversation only the pin: it has no info, cannot be left or shared (SET-19)", async () => {
    await open(group({ kind: "AUDITOR", name: "(Auditor) Awa Fotso", can_manage: true }));
    expect(await items()).toEqual(["Pin"]);
  });

  it("offers someone who cannot change the group the same: changes live in Group Info", async () => {
    await open(group({ can_manage: false }));
    expect(await items()).toEqual(["Group Info", "Pin", "Leave Group"]);
  });

  it("a direct conversation offers Contact Info and the pin, and cannot be left", async () => {
    await open(group({ kind: "DIRECT", can_manage: false }));
    expect(await items()).toEqual(["Contact Info", "Pin"]);
  });

  it("opens Print and Authenticate for anyone in the conversation, whatever their role may change", async () => {
    fx.grants = new Set(["view"]);
    const onCertify = vi.fn();
    const user = await open(group({ kind: "DIRECT", can_manage: false }), { onCertify });
    expect(await items()).toEqual(["Contact Info", "Pin", "Print and Authenticate"]);
    await user.click(screen.getByRole("menuitem", { name: "Print and Authenticate" }));
    expect(onCertify).toHaveBeenCalled();
  });

  it("with nothing to open, there is no info item", async () => {
    await open(group(), { onOpenInfo: undefined });
    expect(await items()).toEqual(["Pin", "Leave Group"]);
  });

  it("says Unpin when it is on, and the mark is a real call", async () => {
    const onChanged = vi.fn();
    const user = await open(group({ is_pinned: true }), { onChanged });
    expect(await items()).toEqual(expect.arrayContaining(["Unpin"]));
    await user.click(screen.getByRole("menuitem", { name: "Unpin" }));
    await waitFor(() => expect(api.pinChannel).toHaveBeenCalledWith("g1", false));
    expect(fx.toasts).toEqual(["Unpinned."]);
    expect(onChanged).toHaveBeenCalled();
  });

  it("leaving asks first, and staying leaves the group alone", async () => {
    const onLeft = vi.fn();
    const user = await open(group(), { onLeft });
    await user.click(screen.getByRole("menuitem", { name: "Leave Group" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Leave this group?");
    expect(dialog).toHaveTextContent("You will no longer see this conversation or its files.");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.leaveChannel).not.toHaveBeenCalled();
    expect(onLeft).not.toHaveBeenCalled();
  });

  it("leaving, once confirmed, leaves and closes the conversation", async () => {
    const onLeft = vi.fn();
    const user = await open(group(), { onLeft });
    await user.click(screen.getByRole("menuitem", { name: "Leave Group" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Leave Group" }));
    await waitFor(() => expect(api.leaveChannel).toHaveBeenCalledWith("g1"));
    expect(onLeft).toHaveBeenCalled();
    expect(fx.toasts).toEqual(["You left the group."]);
  });

  it("a refusal is shown in the server's own words", async () => {
    vi.mocked(api.pinChannel).mockRejectedValueOnce(new ApiError("NOT_A_MEMBER", "You are not in this conversation.", 403));
    const user = await open(group());
    await user.click(screen.getByRole("menuitem", { name: "Pin" }));
    await waitFor(() => expect(fx.errors).toEqual(["You are not in this conversation."]));
  });
});
