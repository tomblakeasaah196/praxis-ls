import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/components/Toast";
import { api, platform } from "@/lib/api";
import { TYPE_GROUPS, TYPE_LABEL } from "@/lib/purge";
import { NewPurge } from "./NewPurge";
import { choose } from "@/test/choose";

/**
 * Every numbered paper (the owner's brief of 26/12/2026, part B): the kinds in
 * groups, and one list that holds several kinds for one approval. Only the
 * network is replaced.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, api: vi.fn(), platform: { ...real.platform, tenants: vi.fn() } };
});
const mockApi = vi.mocked(api);
const mockTenants = vi.mocked(platform.tenants);

const HITS: Record<string, { id: string; number: string; title?: string; party?: string; status: string; created_at: string }> = {
  treasury_transfer: { id: "00000000-0000-4000-8000-000000000011", number: "TRF-2026-0004", title: "Top up", party: "Main Bank to Till", status: "RECEIVED", created_at: "2026-12-01T08:00:00Z" },
  hr_contract: { id: "00000000-0000-4000-8000-000000000012", number: "CTR-2026-0009", title: "Clerk", party: "Zoelle Testperson", status: "SIGNED", created_at: "2026-12-02T08:00:00Z" },
  comms_group: { id: "00000000-0000-4000-8000-000000000014", number: "Launch rehearsal", title: "12 messages", status: "ACTIVE", created_at: "2026-12-04T08:00:00Z" },
  client: { id: "00000000-0000-4000-8000-000000000013", number: "Testing Freight SARL", title: "CL-001", status: "ACTIVE", created_at: "2026-12-03T08:00:00Z" },
};

type Body = { type?: string; id?: string; mail?: string; items?: { type: string; id: string }[]; exclude?: string[] };
const bodies = (part: string) => mockApi.mock.calls.filter(([p]) => String(p).includes(part)).map(([, o]) => (o as { body: Body }).body);

const rest = { unlink: [], journal: [], files: [], numbers: [], counts: {}, blockers: [], hash: "h", dry_run: { ok: true, total: 1 } };
const counted = { code: "counted", message: "Test Till was checked and approved with this money in it: Cash Count CC-1 of 05/12/2026. It stays as it is and will no longer agree with the accounts." };
function planFor(b: Body) {
  const mail = { choice: b.mail, threads: 1, messages: 1, attachments: 0 };
  if (b.items) {
    return {
      ...rest, kind: "batch", root: { type: "batch", id: b.items[0].id, what: `${b.items.length} records`, number: null }, mail, nodes: [], total: b.items.length, warnings: [],
      items: b.items.map((it) => ({ key: `${it.type}:${it.id}`, type: it.type, id: it.id, label: HITS[it.type].number, covered_by: null, plan: { ...rest, root: { type: it.type, id: it.id, what: "x", number: null }, nodes: [], warnings: [], total: 1, candidates: [] } })),
    };
  }
  const h = HITS[b.type!];
  return { ...rest, root: { type: b.type, id: b.id, what: TYPE_LABEL[b.type as "hr_contract"], number: h.number }, mail, candidates: [], total: 1, warnings: b.type === "treasury_transfer" ? [counted] : [],
    notes: b.type === "comms_group" ? [{ code: "note", message: "Chat Group Launch rehearsal disappears from the app. The sealed copy of what was written in it stays, like the audit trail." }] : [],
    nodes: [{ key: `${b.type}:${b.id}`, table: b.type, id: b.id, via: "root", phase: "doc", parent: null, what: TYPE_LABEL[b.type as "hr_contract"], number: h.number, status: h.status }] };
}

beforeEach(() => {
  mockApi.mockReset();
  mockTenants.mockReset();
  mockTenants.mockResolvedValue([{ slug: "acme", display_name: "Acme Freight", status: "LIVE" }] as never);
  mockApi.mockImplementation((async (path: string, o?: { body?: Body }) => {
    if (path.includes("/search")) return [HITS[new URLSearchParams(path.split("?")[1]).get("type")!]].filter(Boolean);
    if (path.includes("/preview")) return planFor(o!.body!);
    if (path === "/purge/requests") return { purge_id: "p-1" };
    throw new Error(`unexpected call ${path}`);
  }) as never);
});
afterEach(cleanup);

async function open() {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <ToastProvider>
        <NewPurge />
      </ToastProvider>
    </MemoryRouter>,
  );
  choose(await screen.findByRole("combobox", { name: "Organisation" }), "acme");
  return user;
}
async function add(user: ReturnType<typeof userEvent.setup>, group: string, type: string) {
  choose(screen.getByRole("combobox", { name: "Record Group" }), group);
  const already = screen.queryByRole("group", { name: "Record Type" })!;
  await user.click(within(already).getByRole("button", { name: type }));
  await user.click(screen.getByRole("button", { name: "Search" }));
  await user.click(await screen.findByRole("button", { name: "Add" }));
}

describe("New Purge: any kind of record", () => {
  it("lists every kind once, in its group, under its own name", async () => {
    await open();
    const seen: string[] = [];
    for (const g of TYPE_GROUPS) {
      choose(screen.getByRole("combobox", { name: "Record Group" }), g.label);
      seen.push(...within(screen.getByRole("group", { name: "Record Type" })).getAllByRole("button").map((b) => b.textContent!));
    }
    expect([...seen].sort()).toEqual(Object.values(TYPE_LABEL).sort());
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("shows one paper in full, then a second kind beside it in the same request", async () => {
    const user = await open();
    await add(user, "Money", "Treasury Transfer");
    expect(await screen.findByText("Chosen (1)")).toBeTruthy();
    // One alone is sent as itself, its emails kept, and what an approved count already holds is said.
    await waitFor(() => expect(bodies("/preview").at(-1)).toMatchObject({ type: "treasury_transfer", id: HITS.treasury_transfer.id, mail: "unlink" }));
    expect(await screen.findByText("An approved check already counted some of this money.")).toBeTruthy();
    expect(screen.queryByText("Somebody outside already has some of this.")).toBeNull();

    await add(user, "People", "HR Contract");
    expect(await screen.findByText("Chosen (2)")).toBeTruthy();
    await waitFor(() => expect(bodies("/preview").at(-1)?.items?.map((i) => i.type)).toEqual(["treasury_transfer", "hr_contract"]));
    expect(bodies("/preview").at(-1)!.mail).toBe("unlink");
    // A client beside papers: the emails are still kept unless asked.
    await add(user, "Clients and Suppliers", "Client");
    await waitFor(() => expect(bodies("/preview").at(-1)?.items).toHaveLength(3));
    expect(bodies("/preview").at(-1)!.mail).toBe("unlink");

    await user.type(screen.getByLabelText("Reason"), "Papers made during the training week.");
    const button = screen.getByRole("button", { name: "Send to the CEO" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(bodies("/purge/requests")[0]?.items).toHaveLength(3));
  });

  it("says what stays of a chat, as something to know and not as a warning", async () => {
    const user = await open();
    await add(user, "Library and Chat", "Chat Group");
    expect(await screen.findByText(/sealed copy of what was written in it stays/)).toBeTruthy();
    expect(screen.getByText("Good to know.")).toBeTruthy();
    expect(screen.queryByText("Somebody outside already has some of this.")).toBeNull();
    // A name, not a number: the list and the button that takes it out both say it.
    expect(screen.getByRole("button", { name: "Remove Launch rehearsal" })).toBeTruthy();
  });

  it("starts the next request with its own choice for the emails", async () => {
    const user = await open();
    await add(user, "People", "HR Contract");
    await user.click(await screen.findByRole("button", { name: "Delete Their Emails Too" }));
    await waitFor(() => expect(bodies("/preview").at(-1)!.mail).toBe("delete"));
    await user.click(screen.getByRole("button", { name: "Remove CTR-2026-0009" }));
    expect(screen.queryByText(/^Chosen/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(bodies("/preview").at(-1)!.mail).toBe("unlink"));
  });
});
