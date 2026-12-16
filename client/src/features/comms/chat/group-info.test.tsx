/**
 * Group Info (owner request, 16 Dec 2026): the window offers each reader only
 * what the server will let them do. The owner and the admins change the group
 * and who is in it; only the owner makes admins; nobody removes the owner, and
 * an admin removes no admin. Everyone can message or view anyone, and leave.
 * The server rules are pinned in tests/unit/smartcomm-chat-manage.test.js.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GroupInfoDialog } from "./group-info";
import type { Channel, ChannelMember } from "@/lib/smartcomm-api";

const fx = vi.hoisted(() => ({
  grants: new Set<string>(["view", "create", "edit"]),
  members: [] as ChannelMember[],
  toasts: [] as string[],
  errors: [] as string[],
  navigated: [] as string[],
}));

vi.mock("@/lib/route-access", () => ({
  useCan: () => (action: string) => fx.grants.has(action),
  useCanOpenRoute: () => () => true,
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({
    success: (m: string) => fx.toasts.push(m),
    error: (m: string) => fx.errors.push(m),
    info: vi.fn(),
  }),
}));
vi.mock("react-router-dom", async (orig) => ({
  ...(await orig<typeof import("react-router-dom")>()),
  useNavigate: () => (to: string) => fx.navigated.push(to),
}));
vi.mock("../call/call-capabilities", () => ({ useCallCapabilities: () => ({ can_dial: true }) }));
vi.mock("../call/call-session", () => ({ dial: vi.fn(async () => undefined) }));
vi.mock("../person-card", () => ({ PersonCardDialog: () => null }));
vi.mock("@/lib/smartcomm-api", () => ({
  listMembers: vi.fn(async () => fx.members),
  listShared: vi.fn(async () => ({ group_id: "g1", kind: "PHOTOS", items: [], has_more: false, counts: { photos: 0, files: 0 } })),
  setMemberRole: vi.fn(async () => ({})),
  removeMember: vi.fn(async () => ({ removed: true })),
  leaveChannel: vi.fn(async () => ({ left: true })),
  updateGroupInfo: vi.fn(async () => ({})),
  createChannel: vi.fn(async () => ({ group_id: "dm-1" })),
  addMember: vi.fn(async () => ({})),
  listColleagues: vi.fn(async () => []),
  setGroupPhoto: vi.fn(),
  removeGroupPhoto: vi.fn(async () => ({})),
  mediaObjectUrl: vi.fn(async () => "blob:x"),
}));

import * as api from "@/lib/smartcomm-api";

const OWNER: ChannelMember = { user_id: "owner", full_name: "JBS Praxis", member_role: "OWNER", is_creator: true };
const ADMIN: ChannelMember = { user_id: "admin", full_name: "Timothee Massomba", member_role: "ADMIN" };
const MEMBER: ChannelMember = { user_id: "member", full_name: "Joel Efala", member_role: "MEMBER" };

const group = (over: Partial<Channel> = {}) =>
  ({
    group_id: "g1",
    name: "HQ - Cameroon",
    kind: "PROJECT",
    member_count: 3,
    created_at: "2026-11-02T08:00:00Z",
    created_by_name: "JBS Praxis",
    topic: "Head office team",
    can_manage: false,
    can_manage_admins: false,
    ...over,
  }) as Channel;

function show(channel: Channel, meId: string, handlers: { onLeft?: () => void; onChanged?: () => void } = {}) {
  const user = userEvent.setup();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
    <MemoryRouter>
      <GroupInfoDialog
        channel={channel}
        meId={meId}
        open
        onClose={() => undefined}
        onChanged={handlers.onChanged ?? (() => undefined)}
        onLeft={handlers.onLeft ?? (() => undefined)}
      />
    </MemoryRouter>
    </QueryClientProvider>,
  );
  return user;
}
const rowOf = async (name: string) => (await screen.findByRole("button", { name: `Options for ${name}` }));
async function menuFor(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await rowOf(name));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
}

beforeEach(() => {
  fx.grants = new Set(["view", "create", "edit"]);
  fx.members = [OWNER, ADMIN, MEMBER];
  fx.toasts = [];
  fx.errors = [];
  fx.navigated = [];
  vi.clearAllMocks();
});

describe("Group Info", () => {
  it("shows the group, its description, who made it and when, day first, and its people with their roles", async () => {
    show(group(), "member");
    const info = await screen.findByTestId("group-info");
    expect(info).toHaveTextContent("HQ - Cameroon");
    expect(info).toHaveTextContent("Group · 3 members");
    expect(info).toHaveTextContent("Head office team");
    expect(info).toHaveTextContent("Created by JBS Praxis on 02/11/2026");
    expect(await screen.findByText("Joel Efala (You)")).toBeInTheDocument();
    expect(within(await rowOf("JBS Praxis")).getByText("Owner")).toBeInTheDocument();
    expect(within(await rowOf("Timothee Massomba")).getByText("Admin")).toBeInTheDocument();
  });

  it("a member may message, call and view anyone, and change nothing", async () => {
    const user = show(group(), "member");
    expect(await menuFor(user, "Timothee Massomba")).toEqual(["Message Timothee", "Call Timothee", "View Profile"]);
    expect(screen.queryByRole("button", { name: "Add People" })).not.toBeInTheDocument();
    expect(screen.queryByText("Change Photo")).not.toBeInTheDocument();
    expect(screen.queryByText("Add Photo")).not.toBeInTheDocument();
  });

  it("Message opens a direct conversation with that person", async () => {
    const user = show(group(), "member");
    await menuFor(user, "Timothee Massomba");
    await user.click(screen.getByRole("menuitem", { name: "Message Timothee" }));
    await waitFor(() => expect(api.createChannel).toHaveBeenCalledWith({ name: "Timothee Massomba", kind: "DIRECT", member_ids: ["admin"] }));
    expect(fx.navigated).toEqual(["/comms?channel=dm-1"]);
  });

  it("an admin adds and removes members, but makes no admins and removes no admin or owner", async () => {
    const user = show(group({ can_manage: true }), "admin");
    expect(await screen.findByRole("button", { name: /Add People/ })).toBeInTheDocument();
    expect(await menuFor(user, "Joel Efala")).toEqual(["Message Joel", "Call Joel", "View Profile", "Remove from Group"]);
    await user.keyboard("{Escape}");
    expect(await menuFor(user, "JBS Praxis")).toEqual(["Message JBS", "Call JBS", "View Profile"]);
  });

  it("the owner makes and dismisses admins, and removes an admin", async () => {
    const user = show(group({ can_manage: true, can_manage_admins: true }), "owner");
    expect(await menuFor(user, "Joel Efala")).toEqual(["Message Joel", "Call Joel", "View Profile", "Make Group Admin", "Remove from Group"]);
    await user.click(screen.getByRole("menuitem", { name: "Make Group Admin" }));
    await waitFor(() => expect(api.setMemberRole).toHaveBeenCalledWith("g1", "member", "ADMIN"));
    expect(fx.toasts).toEqual(["Joel Efala is now an admin."]);
    expect(await menuFor(user, "Timothee Massomba")).toEqual(
      expect.arrayContaining(["Dismiss as Admin", "Remove from Group"]),
    );
  });

  it("removing asks first, by name", async () => {
    const user = show(group({ can_manage: true, can_manage_admins: true }), "owner");
    await menuFor(user, "Joel Efala");
    await user.click(screen.getByRole("menuitem", { name: "Remove from Group" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove Joel Efala?" });
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.removeMember).toHaveBeenCalledWith("g1", "member"));
  });

  it("without Chat edit, nothing is offered to change, whatever the role", async () => {
    fx.grants = new Set(["view", "create"]);
    const user = show(group({ can_manage: true, can_manage_admins: true }), "owner");
    expect(await menuFor(user, "Joel Efala")).toEqual(["Message Joel", "Call Joel", "View Profile"]);
  });

  it("an admin writes the description in place", async () => {
    const onChanged = vi.fn();
    const user = show(group({ can_manage: true, topic: null }), "admin", { onChanged });
    await user.click(await screen.findByRole("button", { name: "Add Group Description" }));
    await user.type(screen.getByRole("textbox", { name: "Group Description" }), "Daily ops");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateGroupInfo).toHaveBeenCalledWith("g1", { description: "Daily ops" }));
    expect(onChanged).toHaveBeenCalled();
  });

  it("a big group can be searched", async () => {
    fx.members = [OWNER, ADMIN, MEMBER, ...["Awa", "Bea", "Cyr", "Dan"].map((n, i) => ({ user_id: `u${i}`, full_name: `${n} Fotso`, member_role: "MEMBER" as const }))];
    const user = show(group({ member_count: 7 }), "member");
    await user.type(await screen.findByRole("textbox", { name: "Search Members" }), "timo");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Options for Awa Fotso" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Options for Timothee Massomba" })).toBeInTheDocument();
  });

  it("anyone may leave, after a confirmation", async () => {
    const onLeft = vi.fn();
    const user = show(group(), "member", { onLeft });
    await user.click(await screen.findByRole("button", { name: "Leave Group" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave this group?" });
    await user.click(within(dialog).getByRole("button", { name: "Leave Group" }));
    await waitFor(() => expect(api.leaveChannel).toHaveBeenCalledWith("g1"));
    expect(onLeft).toHaveBeenCalled();
  });

  it("has no Mute anywhere", async () => {
    show(group({ can_manage: true, can_manage_admins: true }), "owner");
    await screen.findByTestId("group-info");
    expect(screen.queryByText(/mute/i)).not.toBeInTheDocument();
  });
});
