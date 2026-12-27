import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/components/Toast";
import { api, platform } from "@/lib/api";
import { NewPurge } from "./NewPurge";
import { choose } from "@/test/choose";

/**
 * Finding a person who never signed in (PRG-06), and what the preview tells
 * the admin about them. Only the network is replaced: the real purge client
 * and the real screens run.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, api: vi.fn(), platform: { ...real.platform, tenants: vi.fn() } };
});
const mockApi = vi.mocked(api);
const mockTenants = vi.mocked(platform.tenants);

const HITS = [
  { id: "emp-1", what: "Person", label: "Zoelle Nosignin", number: null, staff_no: "SM-014", status: "ACTIVE", date: "2026-11-02T08:00:00Z", has_login: false },
  { id: "usr-1", what: "Person", label: "Yvanne Haslogin", number: "yvanne@example.test", staff_no: null, status: "ACTIVE", date: "2026-10-01T08:00:00Z", has_login: true },
];

const base = { root: { type: "person", id: "emp-1", what: "Person", number: "Zoelle Nosignin" }, nodes: [], unlink: [], journal: [], numbers: [], counts: {}, total: 1, warnings: [], blockers: [], hash: "h", dry_run: { ok: true, total: 1 } };
const person = { user_id: null, has_login: false, full_name: "Zoelle Nosignin", email: null, staff_no: "SM-014", status: null, roles: [], employee_status: "ACTIVE" };

const DELETE_PLAN = {
  ...base, kind: "person", person, categories: [], colleagues: [],
  employee: {
    mode: "delete", history: [],
    sentences: ["Zoelle Nosignin never signed in and has no payroll, attendance, leave, signed paper or posted accounting, so the employee record is deleted completely, with the rows that belong to it."],
    attached: [{ table: "hr_contract", what: "contracts", outcome: "goes", count: 1 }, { table: "employee", what: "people who report to them", outcome: "link cleared", count: 2 }],
  },
};
const TERMINATE_PLAN = {
  ...base, kind: "person", person, categories: [], colleagues: [],
  employee: {
    mode: "terminate", history: [{ key: "payroll", label: "Payroll lines", count: 3 }],
    sentences: ["Zoelle Nosignin never signed in, but the record has history (3 payroll lines). Deleting it would erase or orphan that, so the employee record is marked Terminated and keeps their name."],
    attached: [{ table: "payroll_run_item", what: "payroll lines", outcome: "kept", count: 3 }],
  },
};

let preview: unknown = DELETE_PLAN;

beforeEach(() => {
  mockApi.mockReset();
  mockTenants.mockReset();
  preview = DELETE_PLAN;
  mockTenants.mockResolvedValue([{ slug: "acme", display_name: "Acme Freight", status: "LIVE" }] as never);
  mockApi.mockImplementation((async (path: string) => {
    if (path.includes("/search")) return HITS;
    if (path.includes("/preview")) return preview;
    throw new Error(`unexpected call ${path}`);
  }) as never);
});
afterEach(cleanup);

async function findPerson() {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <ToastProvider>
        <NewPurge />
      </ToastProvider>
    </MemoryRouter>,
  );
  choose(await screen.findByRole("combobox", { name: "Organisation" }), "acme");
  choose(screen.getByRole("combobox", { name: "Record Group" }), "People");
  await user.click(screen.getByRole("button", { name: "Person" }));
  await user.type(screen.getByPlaceholderText("Name, email or staff number"), "zoelle");
  await user.click(screen.getByRole("button", { name: "Search" }));
  return user;
}

describe("New Purge: a person", () => {
  it("lists a person with no sign-in, says so, and reads their status in Title Case", async () => {
    await findPerson();
    const row = (await screen.findByText("Zoelle Nosignin")).closest("tr")!;
    expect(within(row).getByText("No Sign-In")).toBeTruthy();
    expect(within(row).getByText("Active")).toBeTruthy();
    expect(within(row).getByText("SM-014")).toBeTruthy();
    expect(within(row).queryByText("ACTIVE")).toBeNull();
    expect(within(row).queryByText("active")).toBeNull();
    // A person with a login carries no such tag.
    const other = screen.getByText("Yvanne Haslogin").closest("tr")!;
    expect(within(other).queryByText("No Sign-In")).toBeNull();
    // The search went to the server with the person type and the words typed.
    expect(mockApi.mock.calls.some(([p]) => String(p).includes("type=person") && String(p).includes("q=zoelle"))).toBe(true);
  });

  it("says a person with no history is deleted completely, and what goes with them", async () => {
    const user = await findPerson();
    const row = (await screen.findByText("Zoelle Nosignin")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Choose" }));
    expect(await screen.findByText("The employee record will be deleted completely.")).toBeTruthy();
    expect(screen.getByText(/so the employee record is deleted completely/)).toBeTruthy();
    expect(screen.getByText("1 contracts")).toBeTruthy();
    expect(screen.getByText("Removed With Them")).toBeTruthy();
    expect(screen.getByText("Link Cleared")).toBeTruthy();
    expect(screen.getByText("None, never signed in")).toBeTruthy();
    // No handover picker: there is no sign-in to hand over.
    expect(screen.queryByText("Handover")).toBeNull();
  });

  it("says a person with history is set to Terminated and why", async () => {
    preview = TERMINATE_PLAN;
    const user = await findPerson();
    const row = (await screen.findByText("Zoelle Nosignin")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Choose" }));
    expect(await screen.findByText("The employee record will be set to Terminated.")).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/history \(3 payroll lines\)/)).toBeTruthy());
    expect(screen.getByText("Kept")).toBeTruthy();
    expect(screen.getByText("3 payroll lines")).toBeTruthy();
  });
});
