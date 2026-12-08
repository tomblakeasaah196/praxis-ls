/**
 * The task dialog, My Workspace audit of 08/12/2026:
 *
 *   44. the assignee picker searches the assignee lookup, never `/employees`
 *       (the employee master, which answered 403 to Operations), and posts the
 *       LOGIN picked as `assigned_to`;
 *   18. the due time is the TENANT's wall time: it is shown and posted on the
 *       workplace clock whatever zone the laptop is set to. It used to be read
 *       in the browser's zone and posted as tenant wall time, so every save
 *       from a laptop in another zone moved the deadline by the difference.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const { vi: v } = await import("vitest");
  const m = await apiClientMock();
  return { ...m, tenant: v.fn(m.tenant), api: v.fn(m.api), tenantPaged: v.fn(m.tenantPaged) };
});

import { tenant, api, tenantPaged } from "@/lib/api-client";
import { TaskDialog } from "./task-dialog";
import type { Task } from "../api";
import { ASSIGNEES_PATH } from "../assignees";

const ZONE = "Africa/Douala"; // UTC+1, no daylight saving

const ROUTES = {
  "/workspace/context": { timeZone: ZONE },
  [ASSIGNEES_PATH]: [{ user_id: "u-7", full_name: "Awa Ndiaye" }],
  "/workspace/tasks": { task_id: "t-new" },
};

/** A stored task due at 16:00 UTC, which is 17:00 on the tenant's clock. */
const TASK = {
  task_id: "t-1",
  title: "Chase the BL",
  description: null,
  status: "TO_DO",
  priority: "NORMAL",
  due_at: "2026-12-10T16:00:00.000Z",
  reminders: [],
  reminder_minutes: null,
  remind_at: null,
  is_personal: false,
  recurrence_rule: null,
  recurrence_series_id: null,
  assigned_to: null,
  assigned_to_name: null,
  dossier_id: null,
  milestone_instance_id: null,
  milestone_instance_ids: [],
  created_by: "u-1",
} as unknown as Task;

function open(task?: Task) {
  return renderScreen(<TaskDialog open onClose={() => {}} task={task ?? null} />, { routes: ROUTES });
}

/** Every path the dialog asked the API for. */
function asked(): string[] {
  return [
    ...vi.mocked(tenant).mock.calls,
    ...vi.mocked(api).mock.calls,
    ...vi.mocked(tenantPaged).mock.calls,
  ].map((c) => String(c[0]));
}

/** The body of the one write the dialog sent. */
function sent(method: "POST" | "PATCH"): Record<string, unknown> {
  const call = vi.mocked(tenant).mock.calls.find(
    (c) => (c[1] as { method?: string } | undefined)?.method === method,
  );
  expect(call, `a ${method} was sent`).toBeDefined();
  return (call?.[1] as { body: Record<string, unknown> }).body;
}

const withTz = (tz: string) => {
  process.env.TZ = tz;
};

beforeEach(() => {
  vi.mocked(tenant).mockClear();
  vi.mocked(api).mockClear();
  vi.mocked(tenantPaged).mockClear();
});

afterEach(() => {
  process.env.TZ = "UTC";
});

describe("item 44: the assignee picker", () => {
  it("searches the assignee lookup, never /employees, and posts the login picked", async () => {
    const user = userEvent.setup();
    open();
    const title = await screen.findByLabelText(/^Title/);
    await user.type(title, "Chase the BL");

    await user.click(screen.getByRole("button", { name: "Assigned To" }));
    await user.type(screen.getByRole("combobox", { name: "Assigned To" }), "awa");
    fireEvent.mouseDown(await screen.findByRole("option", { name: "Awa Ndiaye" }));

    // Who it is on, with a way to change it.
    expect(await screen.findByText("Awa Ndiaye")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add Task" }));
    await waitFor(() => expect(sent("POST").assigned_to).toBe("u-7"));

    expect(asked().some((p) => p.startsWith(`${ASSIGNEES_PATH}?`))).toBe(true);
    expect(asked().filter((p) => p.startsWith("/employees"))).toEqual([]);
  });
});

describe("item 18: the due time is the tenant's wall time, whatever the laptop's zone", () => {
  it.each(["America/New_York", "Asia/Tokyo", "UTC"])(
    "a stored deadline opens and saves as 17:00 Douala on a laptop set to %s",
    async (tz) => {
      withTz(tz);
      const user = userEvent.setup();
      open(TASK);
      const due = (await screen.findByLabelText("Due")) as HTMLInputElement;
      await waitFor(() => expect(due.value).toBe("10/12/2026 17:00"));

      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      // Saved untouched, it is posted as the same wall time it was shown as:
      // the deadline does not move by the laptop's offset on every save.
      await waitFor(() => expect(sent("PATCH").due_at).toBe("2026-12-10T17:00"));
    },
  );

  it.each(["America/New_York", "Asia/Tokyo"])(
    "a due time typed on a laptop set to %s is posted as that wall time, for the server to read on the tenant's clock",
    async (tz) => {
      withTz(tz);
      const user = userEvent.setup();
      open();
      await user.type(await screen.findByLabelText(/^Title/), "Renew the licence");
      const due = screen.getByLabelText("Due");
      await user.type(due, "110920261400");
      await user.click(screen.getByRole("button", { name: "Add Task" }));
      await waitFor(() => expect(sent("POST").due_at).toBe("2026-09-11T14:00"));
    },
  );
});
