import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/components/Toast";
import { api, platform } from "@/lib/api";
import { NewPurge } from "./NewPurge";
import { choose } from "@/test/choose";

/**
 * One operation file with the papers made for it (the owner's answers of
 * 26/12/2026): each paper is ticked and can be kept, the emails are kept unless
 * the admin says otherwise, and the preview says which numbers are free again.
 */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, api: vi.fn(), platform: { ...real.platform, tenants: vi.fn() } };
});
const mockApi = vi.mocked(api);
const mockTenants = vi.mocked(platform.tenants);

const FILE = "00000000-0000-4000-8000-000000000001";
const ORDER = "transit_order:00000000-0000-4000-8000-000000000002";

const plan = (mail: string) => ({
  root: { type: "dossier", id: FILE, what: "Operation File", number: "FILE-1" },
  candidates: [{ key: ORDER, type: "transit_order", role: "child", ticked: true, why: "part of operation file", parent: null, what: "Transit Order", number: "TRO-2026-0007", status: "SIGNED" }],
  nodes: [{ key: `dossier:${FILE}`, table: "dossier", id: FILE, via: "root", phase: "doc", parent: null, what: "Operation File", number: "FILE-1", status: "OPEN" }],
  mail: { choice: mail, threads: 1, messages: 2, attachments: 1 },
  files: [{ key: "document_vault:a", doc_id: "b", name: "order.pdf (earlier version 1)", pending: false, version_of: "a" }],
  unlink: [], journal: [], counts: { dossier: 1 }, total: 1, blockers: [], hash: "h", dry_run: { ok: true, total: 1 },
  numbers: [{ key: ORDER, what: "Transit Order", number: "TRO-2026-0007", outcome: "freed", reason: "The last number issued in its series: the next document reuses it." }],
  warnings: [{ code: "sent", message: "Transit Order TRO-2026-0007 was signed by Ada Testperson on 20/12/2026." }],
});

type Body = { mail?: string; exclude?: string[] };
const bodies = (part: string) => mockApi.mock.calls.filter(([p]) => String(p).includes(part)).map(([, o]) => (o as { body: Body }).body);

beforeEach(() => {
  mockApi.mockReset();
  mockTenants.mockReset();
  mockTenants.mockResolvedValue([{ slug: "acme", display_name: "Acme Freight", status: "LIVE" }] as never);
  mockApi.mockImplementation((async (path: string, o?: { body?: Body }) => {
    if (path.includes("/search")) return [{ id: FILE, number: "FILE-1", status: "OPEN", created_at: "2026-12-01T08:00:00Z" }];
    if (path.includes("/preview")) return plan(o?.body?.mail || "?");
    if (path === "/purge/requests") return { purge_id: "p-1" };
    throw new Error(`unexpected call ${path}`);
  }) as never);
});
afterEach(cleanup);

async function pickFile() {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <ToastProvider>
        <NewPurge />
      </ToastProvider>
    </MemoryRouter>,
  );
  choose(await screen.findByRole("combobox", { name: "Organisation" }), "acme");
  choose(screen.getByRole("combobox", { name: "Record Group" }), "Operations");
  await user.click(screen.getByRole("button", { name: "Search" }));
  await user.click(await screen.findByRole("button", { name: "Add" }));
  await screen.findByRole("group", { name: "The Emails" });
  return user;
}

describe("New Purge: an operation file and its papers", () => {
  it("keeps the emails unless asked, and sends the choice with the request", async () => {
    const user = await pickFile();
    expect(bodies("/preview")[0].mail).toBe("unlink");
    const emails = screen.getByRole("group", { name: "The Emails" });
    expect(within(emails).getByRole("button", { name: "Keep the Emails, Unlink Them" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("1 email conversation (2 emails, 1 attachment)")).toBeTruthy();

    await user.click(within(emails).getByRole("button", { name: "Delete Their Emails Too" }));
    await waitFor(() => expect(bodies("/preview").at(-1)?.mail).toBe("delete"));
    await user.type(screen.getByLabelText("Reason"), "A test file made during the training week.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send to the CEO" }).hasAttribute("disabled")).toBe(false));
    await user.click(screen.getByRole("button", { name: "Send to the CEO" }));
    await waitFor(() => expect(bodies("/purge/requests")[0]).toMatchObject({ type: "dossier", id: FILE, mail: "delete" }));
  });

  it("lists each paper ticked, and unticking it asks again without it", async () => {
    const user = await pickFile();
    const tick = screen.getByRole("checkbox", { name: /Transit Order TRO-2026-0007/ });
    expect((tick as HTMLInputElement).checked).toBe(true);
    await user.click(tick);
    await waitFor(() => expect(bodies("/preview").at(-1)?.exclude).toEqual([ORDER]));
  });

  it("says who signed it, which number is free again, and that earlier versions go too", async () => {
    await pickFile();
    expect(screen.getByText("Somebody outside already has some of this.")).toBeTruthy();
    expect(screen.getByText(/was signed by Ada Testperson on 20\/12\/2026/)).toBeTruthy();
    expect(screen.getByText("Freed")).toBeTruthy();
    expect(screen.getByText("And 1 earlier version of these files.")).toBeTruthy();
  });
});
