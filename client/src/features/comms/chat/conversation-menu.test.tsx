/**
 * The conversation menu (Chat audit K4, 09/12/2026).
 *
 * Anyone in a conversation may pin, mute and leave it; only the person who
 * made a group, holding Chat `edit`, is offered Rename, Add People and Remove
 * People. The server checks the creator too: this is about not offering what
 * will be refused. Leaving asks first, in our dialog, and names what is lost.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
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
  muteChannel: vi.fn(async () => ({})),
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
  ({ group_id: "g1", name: "Douala corridor", kind: "DEPARTMENT", is_pinned: false, is_muted: false, can_manage: true, ...over }) as Channel;

async function open(channel: Channel, handlers: { onChanged?: () => void; onLeft?: () => void } = {}) {
  const user = userEvent.setup();
  render(
    <ConversationMenu
      channel={channel}
      meId="me"
      onChanged={handlers.onChanged ?? (() => undefined)}
      onLeft={handlers.onLeft ?? (() => undefined)}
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
  it("offers the creator everything, in Title Case", async () => {
    await open(group());
    expect(await items()).toEqual(["Pin", "Mute", "Rename Group", "Add People", "Remove People", "Leave Group"]);
  });

  it("offers an auditor's conversation only pin and mute: it cannot be left or shared (SET-19)", async () => {
    await open(group({ kind: "AUDITOR", name: "(Auditor) Awa Fotso", can_manage: true }));
    expect(await items()).toEqual(["Pin", "Mute"]);
  });

  it("offers someone else in the group only their own marks and leaving", async () => {
    await open(group({ can_manage: false }));
    expect(await items()).toEqual(["Pin", "Mute", "Leave Group"]);
  });

  it("offers the creator no changes without Chat edit", async () => {
    fx.grants = new Set(["view", "create"]);
    await open(group());
    expect(await items()).toEqual(["Pin", "Mute", "Leave Group"]);
  });

  it("a direct conversation cannot be renamed, managed or left", async () => {
    await open(group({ kind: "DIRECT", can_manage: false }));
    expect(await items()).toEqual(["Pin", "Mute"]);
  });

  it("says Unpin and Unmute when they are on, and the marks are real calls", async () => {
    const onChanged = vi.fn();
    const user = await open(group({ is_pinned: true, is_muted: true }), { onChanged });
    expect(await items()).toEqual(expect.arrayContaining(["Unpin", "Unmute"]));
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
    vi.mocked(api.renameChannel).mockRejectedValueOnce(new ApiError("NOT_GROUP_OWNER", "Only the person who made this group can change it.", 403));
    const user = await open(group());
    await user.click(screen.getByRole("menuitem", { name: "Rename Group" }));
    const field = within(await screen.findByRole("dialog")).getByRole("textbox");
    await user.clear(field);
    await user.type(field, "Douala ops");
    await user.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "Rename" })[0]);
    await waitFor(() => expect(api.renameChannel).toHaveBeenCalledWith("g1", "Douala ops"));
    expect(fx.errors).toEqual(["Only the person who made this group can change it."]);
  });
});
