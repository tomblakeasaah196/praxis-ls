/**
 * Task Settings (LED-09): an approver chooses whose name automatic tasks carry,
 * one person or several, and is told who it is while nobody is chosen; and for
 * each automatic task whether it is given, to whom, and how urgent it starts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const state = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body: unknown }[],
  settings: {} as unknown,
}));

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const answer = (path: string) => {
    const bare = path.split("?")[0];
    if (bare === "/workspace/task-settings") return state.settings;
    if (bare === "/workspace/tasks/board") {
      return { board: { TO_DO: [], IN_PROGRESS: [], IN_REVIEW: [], DONE: [] }, audience: "mine", audiences: ["mine"] };
    }
    if (bare === "/workspace/context") return { timeZone: "Africa/Douala" };
    if (bare === "/workspace/tasks/assignees") {
      return [{ user_id: "11111111-1111-4111-8111-111111111111", full_name: "First Chief" }, { user_id: "22222222-2222-4222-8222-222222222222", full_name: "Second Chief" }];
    }
    return [];
  };
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    state.calls.push({ path, method: o.method || "GET", body: o.body });
    return answer(path);
  };
  const paged = async (p: string) => ({ data: await tenant(p), total: 0, limit: null, offset: null, hasMore: false, meta: null });
  return { ...actual, tenant, api: tenant, tenantPaged: paged, apiPaged: paged };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { TasksPage } from "./tasks-page";

const CHIEF = { user_id: "11111111-1111-4111-8111-111111111111", name: "First Chief", active: true };
const SECOND = { user_id: "22222222-2222-4222-8222-222222222222", name: "Second Chief", active: true };
const kind = (over: Record<string, unknown> = {}) => ({ on: true, receivers: "TEAM", people: [], priority: "NORMAL", ...over });
const KINDS = { LEAD_NEW: kind({ priority: "HIGH" }), ENQUIRY: kind(), QUOTATION_ACCEPTED: kind(), PAYMENT_PROOF: kind({ priority: "HIGH" }), CLIENT_DOCUMENT: kind() };
/** What is sent for them when nothing was touched. */
const SENT = Object.fromEntries(Object.entries(KINDS).map(([k, { people: _, ...rest }]) => [k, { ...rest, user_ids: [] }]));
const saved = () => state.calls.filter((c) => c.method === "PUT");

function page(actions: string[], path = "/workspace/tasks") {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-00A"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-00A": actions } as never },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <TasksPage />
    </ShellContext.Provider>,
    { path },
  );
}

beforeEach(() => {
  state.calls.length = 0;
  state.settings = { senders: [], default_senders: [CHIEF, SECOND], kinds: KINDS };
});

describe("Task Settings", () => {
  it("draws no settings button for somebody who cannot approve, whatever the address says", async () => {
    page(["view", "create", "edit"], "/workspace/tasks?settings=open");
    expect(await screen.findByRole("heading", { name: "Tasks" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Task Settings" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says who automatic tasks come from while nobody is chosen", async () => {
    const user = userEvent.setup();
    page(["view", "create", "edit", "approve"]);
    await user.click(await screen.findByRole("button", { name: "Task Settings" }));
    expect(await screen.findByText("Nobody chosen: they come from First Chief, Second Chief.")).toBeInTheDocument();
  });

  it("warns a company with nobody in the CEO role", async () => {
    state.settings = { senders: [], default_senders: [], kinds: KINDS };
    page(["view", "approve"], "/workspace/tasks?settings=open");
    expect(await screen.findByText(/Nobody here has the CEO role/)).toBeInTheDocument();
  });

  it("saves the people chosen, in order", async () => {
    const user = userEvent.setup();
    page(["view", "approve"], "/workspace/tasks?settings=open");
    const dialog = await screen.findByRole("dialog", { name: "Task Settings" });
    for (const name of ["Second Chief", "First Chief"]) {
      await user.click(await within(dialog).findByRole("button", { name: "Automatic Tasks Come From" }));
      await user.type(within(dialog).getByPlaceholderText(/Search/), "Chief");
      await user.click(await screen.findByRole("option", { name: new RegExp(name) }));
    }
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved()).toEqual([
      { path: "/workspace/task-settings", method: "PUT", body: { senders: [SECOND.user_id, CHIEF.user_id], kinds: SENT } },
    ]));
  });

  it("says when somebody chosen can no longer sign in, and lets them be removed", async () => {
    const user = userEvent.setup();
    state.settings = { senders: [{ ...CHIEF, active: false }], default_senders: [SECOND], kinds: KINDS };
    page(["view", "approve"], "/workspace/tasks?settings=open");
    expect(await screen.findByText(/First Chief can no longer sign in/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove First Chief" }));
    expect(await screen.findByText("Nobody chosen: they come from Second Chief.")).toBeInTheDocument();
  });

  const card = async (name: string) => within(await screen.findByRole("listitem", { name }));
  const choose = async (user: ReturnType<typeof userEvent.setup>, box: HTMLElement, option: string) => {
    await user.click(box);
    await user.click(await screen.findByRole("option", { name: option }));
  };

  it("one line per automatic task; a new lead starts on High and cannot be switched off", async () => {
    page(["view", "approve"], "/workspace/tasks?settings=open");
    const lead = await card("New Lead");
    expect(lead.getByRole("combobox", { name: "Priority" })).toHaveTextContent("High");
    expect(lead.queryByRole("switch")).not.toBeInTheDocument();
    expect(lead.getByText("Always on")).toBeInTheDocument();
    for (const name of ["Website Message", "Accepted Quotation", "Client Payment", "Client Document"]) {
      expect((await card(name)).getByRole("switch", { name })).toBeChecked();
    }
  });

  it("switches one off, sends another to people by name, and saves both with the rest as they were", async () => {
    const user = userEvent.setup();
    page(["view", "approve"], "/workspace/tasks?settings=open");
    const message = await card("Website Message");
    await user.click(message.getByRole("switch", { name: "Website Message" }));
    expect(message.queryByRole("combobox")).not.toBeInTheDocument();

    const lead = await card("New Lead");
    await choose(user, lead.getByRole("combobox", { name: "Who Receives It" }), "Only the people chosen here");
    expect(lead.getByText("Choose at least one person.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(lead.getByRole("button", { name: "People Who Receive It" }));
    await user.type(lead.getByPlaceholderText(/Search/), "Second");
    await user.click(await screen.findByRole("option", { name: /Second Chief/ }));
    await choose(user, lead.getByRole("combobox", { name: "Priority" }), "Urgent");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0].body).toEqual({
      senders: [],
      kinds: {
        ...SENT,
        ENQUIRY: { ...SENT.ENQUIRY, on: false },
        LEAD_NEW: { on: true, receivers: "PEOPLE", user_ids: [SECOND.user_id], priority: "URGENT" },
      },
    });
  });

  it("says when somebody a task goes to can no longer sign in", async () => {
    state.settings = { senders: [], default_senders: [CHIEF], kinds: { ...KINDS, ENQUIRY: kind({ receivers: "PEOPLE", people: [{ ...SECOND, active: false }] }) } };
    page(["view", "approve"], "/workspace/tasks?settings=open");
    expect((await card("Website Message")).getByText(/Second Chief can no longer sign in, so the task does not go there/)).toBeInTheDocument();
  });
});
