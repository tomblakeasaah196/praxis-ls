import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/components/Toast";
import { api, platform } from "@/lib/api";
import { NewPurge } from "./NewPurge";
import { choose } from "@/test/choose";

/**
 * Test clients, suppliers and leads (PRG-07): ticked several at a time across
 * the three types into one request, one choice for their emails, and a record
 * the server refuses named so it can be unticked. Only the network is
 * replaced: the real purge client and the real screens run.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, api: vi.fn(), platform: { ...real.platform, tenants: vi.fn() } };
});
const mockApi = vi.mocked(api);
const mockTenants = vi.mocked(platform.tenants);

const CLIENTS = [
  { id: "11111111-1111-4111-8111-111111111111", what: "Client", number: "Testing Freight SARL", title: "CL-001", status: "ACTIVE", created_at: "2026-11-02T08:00:00Z", also_supplier: true },
  { id: "22222222-2222-4222-8222-222222222222", what: "Client", number: "Billed Testing SARL", title: "CL-002", status: "ACTIVE", created_at: "2026-11-03T08:00:00Z", also_supplier: false },
];
const SUPPLIERS = [
  { id: "33333333-3333-4333-8333-333333333333", what: "Supplier", number: "Testing Freight SARL", title: "SU-001", status: "ACTIVE", created_at: "2026-11-02T08:00:00Z", also_client: true },
];

type Item = { type: string; id: string };
const empty = { nodes: [], unlink: [], journal: [], numbers: [], counts: {}, warnings: [], hash: "h", candidates: [] };
function itemPlan(it: Item, blocked: boolean) {
  const label = it.id === CLIENTS[1].id ? "Client Billed Testing SARL" : it.type === "supplier" ? "Supplier Testing Freight SARL" : "Client Testing Freight SARL";
  const blockers = blocked ? [{ code: "sent", message: `Invoice FAC-9 was issued to the client. A purge removes test data only.`, item: `${it.type}:${it.id}`, item_label: label }] : [];
  // The first client is also a supplier: its preview offers that side.
  const candidates = it.id === CLIENTS[0].id
    ? [{ key: `supplier_master:${SUPPLIERS[0].id}`, type: "supplier", role: "related", ticked: false, why: "the same company, as a supplier", parent: null, what: "Supplier", number: "Testing Freight SARL", status: null }]
    : [];
  return {
    key: `${it.type}:${it.id}`, type: it.type, id: it.id, label, covered_by: null,
    plan: { ...empty, root: { type: it.type, id: it.id, what: it.type, number: label }, total: 4, blockers, candidates,
      nodes: [
        { key: `client_master:${it.id}`, table: "client_master", id: it.id, via: "root", phase: "doc", parent: null, what: "Client", number: label, status: null },
        { key: `client_message_cursor:${it.id}|u|general`, table: "client_message_cursor", id: [it.id, "u", "general"], via: "cascade", phase: "doc", parent: null, what: "Portal chat read marker", number: null, status: null },
        { key: `client_message_cursor:${it.id}|v|general`, table: "client_message_cursor", id: [it.id, "v", "general"], via: "cascade", phase: "doc", parent: null, what: "Portal chat read marker", number: null, status: null },
      ],
    },
  };
}
function batchPlan(items: Item[], mail: string) {
  const planned = items.map((it) => itemPlan(it, it.id === CLIENTS[1].id));
  const blockers = planned.flatMap((p) => p.plan.blockers.map((b) => ({ ...b, message: `${p.label}: ${b.message}` })));
  return {
    ...empty, kind: "batch", root: { type: "batch", id: items[0].id, what: `${items.length} records`, number: null },
    items: planned, mail: { choice: mail, threads: 2, messages: 5, attachments: 1 },
    labels: { client_master: ["client", "clients"], client_message_cursor: ["portal chat read marker", "portal chat read markers"] },
    total: planned.length * 4, blockers,
    dry_run: blockers.length ? { ok: false, skipped: true, items: [] } : { ok: true, items: planned.map((p) => ({ key: p.key, ok: true })) },
  };
}

const previews: { items: Item[]; mail: string }[] = [];
const requests: Record<string, unknown>[] = [];

beforeEach(() => {
  mockApi.mockReset();
  mockTenants.mockReset();
  previews.length = 0;
  requests.length = 0;
  mockTenants.mockResolvedValue([{ slug: "acme", display_name: "Acme Freight", status: "LIVE" }] as never);
  mockApi.mockImplementation((async (path: string, opts?: { body?: Record<string, unknown> }) => {
    if (path.includes("/search")) return path.includes("type=supplier") ? SUPPLIERS : path.includes("type=client") ? CLIENTS : [];
    if (path.includes("/preview")) {
      const body = opts!.body as { items: Item[]; mail: string };
      previews.push(body);
      return batchPlan(body.items, body.mail);
    }
    if (path === "/purge/requests") {
      requests.push(opts!.body!);
      return { purge_id: "p-1" };
    }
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

async function search(user: ReturnType<typeof userEvent.setup>, type: "Client" | "Supplier") {
  choose(screen.getByRole("combobox", { name: "Record Group" }), "Clients and Suppliers");
  await user.click(screen.getByRole("button", { name: type }));
  await user.click(screen.getByRole("button", { name: "Search" }));
}

describe("New Purge: test clients, suppliers and leads", () => {
  it("ticks a client and a supplier across types into one request, emails deleted by default", async () => {
    const user = await open();
    await search(user, "Client");
    const row = (await screen.findByText("CL-001")).closest("tr")!;
    expect(within(row).getByText("Also a Supplier")).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "Add" }));
    expect(within(row).getByRole("button", { name: "Added" })).toBeTruthy();

    // Switching to Supplier keeps the client ticked.
    await search(user, "Supplier");
    const sRow = (await screen.findByText("SU-001")).closest("tr")!;
    expect(within(sRow).getByText("Also a Client")).toBeTruthy();
    await user.click(within(sRow).getByRole("button", { name: "Add" }));

    expect(await screen.findByText("Chosen (2)")).toBeTruthy();
    await waitFor(() => expect(previews.at(-1)?.items).toHaveLength(2));
    expect(previews.at(-1)!.mail).toBe("delete");
    expect(previews.at(-1)!.items.map((i) => i.type)).toEqual(["client", "supplier"]);
    expect(await screen.findByText(/2 email conversations \(5 emails, 1 attachment\): deleted with them/)).toBeTruthy();
    // One section per record.
    expect(screen.getByText("Supplier Testing Freight SARL (4)")).toBeTruthy();

    // The other choice asks the server again.
    await user.click(screen.getByRole("button", { name: "Keep the Emails, Unlink Them" }));
    await waitFor(() => expect(previews.at(-1)!.mail).toBe("unlink"));
    expect(await screen.findByText(/kept in the mailbox, unlinked/)).toBeTruthy();

    await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Test data entered before go live.");
    const sendButton = screen.getByRole("button", { name: "Send to the CEO" }) as HTMLButtonElement;
    await waitFor(() => expect(sendButton.disabled).toBe(false));
    await user.click(sendButton);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({ slug: "acme", mail: "unlink", reason: "Test data entered before go live." });
    expect((requests[0].items as Item[]).map((i) => i.id)).toEqual([CLIENTS[0].id, SUPPLIERS[0].id]);
    expect(requests[0].type).toBeUndefined();
  });

  it("adds the supplier side of a client in one click, and names what goes in plain words", async () => {
    const user = await open();
    await search(user, "Client");
    await user.click(within((await screen.findByText("CL-001")).closest("tr")!).getByRole("button", { name: "Add" }));
    expect((await screen.findAllByText(/2 portal chat read markers/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Client Message Cursor/)).toBeNull();

    await user.click(await screen.findByRole("button", { name: "Add Its Supplier Side Too" }));
    await waitFor(() => expect(previews.at(-1)?.items).toHaveLength(2));
    expect(previews.at(-1)!.items[1]).toMatchObject({ type: "supplier", id: SUPPLIERS[0].id });
    expect(await screen.findByText("Chosen (2)")).toBeTruthy();
    expect(await screen.findByText(/Its supplier side is in this request too/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Its Supplier Side Too" })).toBeNull();
  });

  it("names a blocked record, refuses to send until it is unticked, then sends the rest", async () => {
    const user = await open();
    await search(user, "Client");
    await user.click(within((await screen.findByText("CL-001")).closest("tr")!).getByRole("button", { name: "Add" }));
    await user.click(within(screen.getByText("CL-002").closest("tr")!).getByRole("button", { name: "Add" }));

    expect(await screen.findByText("One record cannot be purged.")).toBeTruthy();
    expect(screen.getByText(/Untick it to send the rest: Client Billed Testing SARL\./)).toBeTruthy();
    expect(screen.getByText("This one cannot be purged.")).toBeTruthy();
    expect(screen.getByText(/was issued to the client/)).toBeTruthy();

    await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Test data entered before go live.");
    const sendButton = screen.getByRole("button", { name: "Send to the CEO" }) as HTMLButtonElement;
    expect(sendButton.disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Remove Billed Testing SARL" }));
    await waitFor(() => expect(screen.queryByText("One record cannot be purged.")).toBeNull());
    await waitFor(() => expect(sendButton.disabled).toBe(false));
    await user.click(sendButton);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect((requests[0].items as Item[]).map((i) => i.id)).toEqual([CLIENTS[0].id]);
    expect(requests[0].mail).toBe("delete");
  });
});
