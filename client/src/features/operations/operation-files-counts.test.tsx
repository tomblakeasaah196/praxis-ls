/**
 * The totals above the Files list count the server's truth after a write, and
 * what the list is narrowed to stays in the address (the list rule, 31/12/2026).
 *
 * Live QA, 08/12/2026 (OUT-2): after a file was created or moved, the numbers
 * on All / Open / In Progress / Completed kept the previous state until the
 * next filter change. Each chip is its own one-row request, and a write only
 * reloaded the table's request, so the four counts were served from cache
 * until something else changed their key.
 *
 * The fake server here answers each count from a mutable table, so a test can
 * move a file and assert that every chip follows.
 */
import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { useLocation } from "react-router-dom";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { authContextMock, renderScreen } from "@/test/screen-harness";

const server = vi.hoisted(() => ({
  files: [] as { dossier_id: string; ref: string; status: string; owner_ops_id?: string; in_charge_name?: string; late?: boolean; client_name?: string; service_key?: string; bl_mawb?: string }[],
}));

vi.mock("@/lib/api-client", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/api-client")>(
      "@/lib/api-client",
    );
  const page = (path: string) => {
    const [bare, qs] = path.split("?");
    const params = new URLSearchParams(qs || "");
    if (bare !== "/operations") return { data: [], total: 0 };
    const status = params.get("status");
    const rows = server.files.filter(
      (f) =>
        (!status || f.status === status) &&
        (!params.get("q") || f.ref.includes(params.get("q")!)) &&
        (!params.get("in_charge") || f.owner_ops_id === params.get("in_charge")) &&
        (params.get("late") !== "true" || f.late),
    );
    return { data: rows, total: rows.length };
  };
  return {
    ...actual,
    tenant: async (path: string, init?: { method?: string; body?: { to?: string } }) => {
      const move = path.match(/^\/operations\/([^/]+)\/transition$/);
      if (move && init?.method === "POST") {
        const f = server.files.find((x) => x.dossier_id === move[1]);
        if (f && init.body?.to) f.status = init.body.to;
        return f;
      }
      const seen = server.files.find((x) => path === `/operations/${x.dossier_id}/360`);
      if (seen)
        return {
          dossier: seen, readiness: null, costing: { count: 0 }, costs: { gl_entries: 0 }, invoicing: { count: 0 }, milestones: {},
          procurement: { po_count: 0 }, documents: { transit_orders: 0, delivery_notes: 0 },
        };
      return [];
    },
    tenantPaged: async (path: string) => {
      const { data, total } = page(path);
      return { data, total, limit: null, offset: null, hasMore: false, meta: null };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// The wizard has its own tests: here, only what the list does with the file it made.
vi.mock("./dossier-wizard", () => ({
  DossierWizard: ({ onCreated }: { onCreated: (file: { dossier_id: string }) => void }) => (
    <button type="button" onClick={() => onCreated({ dossier_id: "d-new" })}>Finish the wizard</button>
  ),
}));

import { OperationsFilesPage } from "./operation-files";

// With a sheet open the list behind it is hidden from a screen reader, not from the test.
const chip = (name: RegExp) => screen.getByRole("button", { name, hidden: true });

describe("Operations Files status chips", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    server.files = [
      { dossier_id: "d-1", ref: "SBX-2026-0001", status: "OPEN" },
      { dossier_id: "d-2", ref: "SBX-2026-0002", status: "IN_PROGRESS" },
    ];
  });

  it("moves the counts when a file is started from its sheet, over the list", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
    const user = userEvent.setup();
    renderScreen(<OperationsFilesPage />, { path: "/operations/files?focus=d-1&tab=itinerary" });

    await waitFor(() => expect(within(chip(/^Open/)).getByText("1")).toBeTruthy());
    expect(within(chip(/^In progress/i)).getByText("1")).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Start the File" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Start this file?" })).getByRole("button", { name: "Start the File" }));

    // The table reloads, and so must every chip: the file left Open.
    await waitFor(() => expect(within(chip(/^Open/)).getByText("0")).toBeTruthy());
    expect(within(chip(/^In progress/i)).getByText("2")).toBeTruthy();
    expect(within(chip(/^All/)).getByText("2")).toBeTruthy();
  });

  it("has no button on its rows: the row opens the file, and everything is done there", async () => {
    renderScreen(<OperationsFilesPage />, { path: "/operations/files" });
    const row = await screen.findByRole("row", { name: /SBX-2026-0001/ });
    // The one left is the row itself, for whoever has no mouse.
    expect(within(row).getAllByRole("button").map((b) => b.textContent)).toEqual([expect.stringContaining("SBX-2026-0001")]);
  });
});

/** The list rule (31/12/2026): Back finds the list as it was left, and New opens the new record. */
describe("Operations Files: its address", () => {
  beforeEach(() => {
    server.files = [
      { dossier_id: "d-1", ref: "SBX-2026-0001", status: "OPEN" },
      { dossier_id: "d-2", ref: "SBX-2026-0002", status: "IN_PROGRESS" },
      { dossier_id: "d-3", ref: "SBX-2026-0003", status: "IN_PROGRESS" },
    ];
  });
  const Address = () => {
    const { pathname, search } = useLocation();
    return <output data-testid="address">{pathname + search}</output>;
  };
  const show = (path: string) => renderScreen(<><OperationsFilesPage /><Address /></>, { path });
  const address = () => screen.getByTestId("address").textContent;
  const refs = (...want: string[]) =>
    waitFor(() => expect([...new Set(screen.queryAllByText(/^SBX-/).map((e) => e.textContent))].sort()).toEqual(want));

  it("keeps the total pressed and the words searched for, and Clear Filters takes both off", async () => {
    const user = userEvent.setup();
    show("/operations/files");
    await waitFor(() => expect(chip(/^In Progress: 2/i)).toBeInTheDocument());
    await user.click(chip(/^In Progress: 2/i));
    await refs("SBX-2026-0002", "SBX-2026-0003");
    expect(address()).toBe("/operations/files?status=IN_PROGRESS");
    await user.type(screen.getByRole("searchbox", { name: "Search operations files" }), "nothing");
    await user.click(await screen.findByRole("button", { name: "Clear Filters" }));
    await refs("SBX-2026-0001", "SBX-2026-0002", "SBX-2026-0003");
    expect(address()).toBe("/operations/files");
  });

  it("opens as an address says it was left", async () => {
    show("/operations/files?q=0003&status=IN_PROGRESS");
    await refs("SBX-2026-0003");
    expect(screen.getByRole("searchbox", { name: "Search operations files" })).toHaveValue("0003");
    expect(chip(/^In Progress/i)).toHaveAttribute("aria-pressed", "true");
  });

  it("puts the reference of an older link in the search box, where it can be cleared", async () => {
    show("/operations/files?ref=SBX-2026-0002");
    await refs("SBX-2026-0002");
    expect(screen.getByRole("searchbox", { name: "Search operations files" })).toHaveValue("SBX-2026-0002");
    expect(address()).toBe("/operations/files?q=SBX-2026-0002");
  });

  it("still opens the file itself when that link names it", async () => {
    show("/operations/files?ref=SBX-2026-0002&focus=d-2&tab=milestones");
    await waitFor(() => expect(address()).toBe("/operations/files/d-2?tab=milestones"));
  });

  it("opens the file that was just created", async () => {
    const user = userEvent.setup();
    show("/operations/files");
    await user.click(await screen.findByRole("button", { name: "New File" }));
    await user.click(screen.getByRole("button", { name: "Finish the wizard" }));
    await waitFor(() => expect(address()).toBe("/operations/files/d-new"));
  });
});

/** Owner, 24/12/2026: my files and the late ones, each beside the status. */
describe("Operations Files: Mine and Late", () => {
  beforeEach(() => {
    server.files = [
      { dossier_id: "d-1", ref: "SBX-2026-0001", status: "OPEN", owner_ops_id: "u-test", in_charge_name: "Ama Koffi", late: true },
      { dossier_id: "d-2", ref: "SBX-2026-0002", status: "IN_PROGRESS", owner_ops_id: "u-test", in_charge_name: "Ama Koffi" },
      { dossier_id: "d-3", ref: "SBX-2026-0003", status: "IN_PROGRESS", owner_ops_id: "u-9", in_charge_name: "Brice Mbarga", late: true },
    ];
  });
  const refs = async (...want: string[]) =>
    waitFor(() => expect([...new Set(screen.queryAllByText(/^SBX-/).map((e) => e.textContent))].sort()).toEqual(want));

  it("narrows to either or both, and each says how many it would leave", async () => {
    const user = userEvent.setup();
    renderScreen(<OperationsFilesPage />, { path: "/operations/files" });
    await refs("SBX-2026-0001", "SBX-2026-0002", "SBX-2026-0003");
    expect(screen.getAllByText("Brice Mbarga").length).toBeGreaterThan(0);
    await waitFor(() => expect(within(chip(/^Mine/)).getByText("2")).toBeTruthy());
    expect(within(chip(/^Late/)).getByText("2")).toBeTruthy();

    await user.click(chip(/^Mine/));
    await refs("SBX-2026-0001", "SBX-2026-0002");
    await waitFor(() => expect(within(chip(/^Late/)).getByText("1")).toBeTruthy());
    await user.click(chip(/^Late/));
    await refs("SBX-2026-0001");
    expect(chip(/^Mine/)).toHaveAttribute("aria-pressed", "true");
  });

  it("opens on what the link asks for", async () => {
    renderScreen(<OperationsFilesPage />, { path: "/operations/files?mine=1&late=1" });
    await refs("SBX-2026-0001");
  });
});

/** Meeting of 26/12/2026 (OPS-1): the carrier's number, under the client. */
describe("Operations Files: the bill of lading or air waybill", () => {
  it("is under the client's name, called what it is, and is not there when the file has none", async () => {
    server.files = [
      { dossier_id: "d-1", ref: "SBX-2026-0001", status: "OPEN", client_name: "Sahel Traders", service_key: "SEA_IMPORT", bl_mawb: "MSKU7781204" },
      { dossier_id: "d-2", ref: "SBX-2026-0002", status: "OPEN", client_name: "Kribi Foods", service_key: "AIR_IMPORT", bl_mawb: "057-11223344" },
      { dossier_id: "d-3", ref: "SBX-2026-0003", status: "OPEN", client_name: "Benue Mills", service_key: "SEA_IMPORT", bl_mawb: " " },
    ];
    renderScreen(<OperationsFilesPage />, { path: "/operations/files" });
    const cell = async (client: string) => (await screen.findAllByText(client))[0].closest("td, dd, div") as HTMLElement;
    expect(await cell("Sahel Traders")).toHaveTextContent("Sahel TradersBL MSKU7781204");
    expect(await cell("Kribi Foods")).toHaveTextContent("Kribi FoodsAWB 057-11223344");
    expect((await cell("Benue Mills")).textContent).toBe("Benue Mills");
  });
});
