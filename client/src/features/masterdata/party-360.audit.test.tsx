/**
 * Client and Supplier 360 rows of the parties audit (14/12/2026).
 *
 *   P-02  a masked bank row offers no Reveal: it is masked exactly when the
 *         reader may not reveal it, so the button only ever failed.
 *   P-04  a KPI drill row links only into a screen the reader may open.
 *   P-05  a failed upload after Add Document turns the dialog into that
 *         row's Edit: the second Save does not create a second document.
 *   P-06  registrations and owners have Edit and Remove; Kind is a list.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const calls = vi.hoisted(() => ({
  writes: [] as { method: string; path: string; body?: unknown }[],
  uploadsFail: 0,
}));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method && opts.method !== "GET") {
        calls.writes.push({ method: opts.method, path, body: opts.body });
        if (opts.method === "POST" && path === "/clients/c1/documents") return { document_id: "d1" };
        return {};
      }
      return base.tenant(path);
    },
    tenantWithProgress: async (path: string) => {
      calls.writes.push({ method: "UPLOAD", path });
      if (calls.uploadsFail > 0) {
        calls.uploadsFail -= 1;
        throw new Error("The upload was interrupted.");
      }
      return { doc_id: "v1" };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { PartyDossier } from "./party-360";
import { KpiDetailsModal } from "@/components/kpi-details-modal";

const CLIENT_360 = {
  party: {
    client_id: "c1",
    name: "Kribi Freight",
    legal_name: "Kribi Freight SARL",
    ref: "CLI-001",
    is_active: true,
    country_code: "CM",
    compliance_state: "OK",
    registration_status: "ACTIVE",
    verification_status: "VERIFIED",
    hard_blocked_at: null,
  },
  kpis: {
    outstanding: 0, overdue: 0, oldest_due_date: null, credit_limit: 0,
    credit_available: 0, ytd_revenue: 0, dossiers_in_progress: 0,
    aging: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
  },
  compliance: { compliance_state: "OK", can_verify: false, flags: [] },
  gl_parity: { ok: true, ledger: 0, subledger: 0, delta: 0 },
  contacts: [],
  addresses: [],
  banks: [
    {
      bank_account_id: "b1",
      beneficiary_name: "Kribi Freight SARL",
      bank_name: "Afriland",
      account_number: "••••1234",
      masked: true,
    },
  ],
  documents: [],
  registrations: [
    { registration_id: "r1", kind: "NIU", number: "M0123", country_code: "CM" },
  ],
  beneficial_owners: [
    { owner_id: "o1", full_name: "Awa Mbarga", nationality: "CM", ownership_percent: 60 },
  ],
  dossiers: [], invoices: [], receipts: [], advances: [],
  aliases: [], duplicate_candidates: [], pending_changes: [],
};

function mount(tab: string, grants: Record<string, string[]> = { "MOD-03": ["create", "edit", "delete"] }) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: Object.keys(grants), groups: [], byGroup: {}, isCeo: false, version: "v", actions: grants },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <PartyDossier kind="client" partyId="c1" onEdit={() => {}} />
    </ShellContext.Provider>,
    {
      routes: {
        "/clients/c1/360": CLIENT_360,
        "/party-document-types": [{ document_type_id: "dt1", code: "NIU", name: "Tax ID (NIU)" }],
      },
      path: `/?tab=${tab}`,
    },
  );
}

beforeEach(() => {
  calls.writes.length = 0;
  calls.uploadsFail = 0;
  fixtures.current = {};
});

describe("P-02 masked bank rows", () => {
  it("shows the masked number and no Reveal", async () => {
    mount("Banks");
    expect(await screen.findByText("••••1234")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reveal/ })).toBeNull();
  });
});

describe("P-06 registrations and owners", () => {
  it("a registration has Edit and Remove, Remove is confirmed, Kind is a list", async () => {
    const user = userEvent.setup();
    mount("Registrations");
    await user.click(await screen.findByRole("button", { name: "Registration Actions" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Remove" }));
    expect(await screen.findByText("Remove this registration?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Registration" }));
    await waitFor(() =>
      expect(calls.writes).toContainEqual(
        expect.objectContaining({ method: "DELETE", path: "/clients/c1/registrations/r1" }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "+ Add" }));
    const kind = await screen.findByRole("combobox", { name: "Kind" });
    expect(within(kind).getByRole("option", { name: "RCCM" })).toBeInTheDocument();
  });

  it("an owner has Edit, which sends only what changed", async () => {
    const user = userEvent.setup();
    mount("Owners");
    expect(await screen.findByText("Cameroon")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Owner Actions" }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Owner/ });
    const pct = within(dialog).getByDisplayValue("60");
    await user.clear(pct);
    await user.type(pct, "55");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.writes).toContainEqual(
        expect.objectContaining({ method: "PATCH", path: "/clients/c1/beneficial-owners/o1" }),
      ),
    );
    const patch = calls.writes.find((w) => w.method === "PATCH")!.body as Record<string, unknown>;
    expect(Object.keys(patch)).toEqual(["ownership_percent"]);
  });

  it("a View-only role gets no row menu", async () => {
    mount("Registrations", { "MOD-03": [] });
    await screen.findByText("M0123");
    expect(screen.queryByRole("button", { name: "Registration Actions" })).toBeNull();
  });
});

describe("P-05 Add Document after a failed upload", () => {
  it("the second Save updates the row it created and retries the file", async () => {
    calls.uploadsFail = 1;
    const user = userEvent.setup();
    mount("Documents", { "MOD-03": ["create", "edit"], "MOD-64": ["create"] });
    await user.click(await screen.findByRole("button", { name: "+ Add" }));
    const dialog = await screen.findByRole("dialog", { name: /Add Document/ });
    await user.upload(
      within(dialog).getByLabelText("Document File"),
      new File([new Uint8Array(1024)], "niu.pdf", { type: "application/pdf" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Add Document" }));
    await waitFor(() => expect(calls.writes.some((w) => w.method === "UPLOAD")).toBe(true));
    // The dialog is now the created row's Edit.
    const again = await screen.findByRole("dialog", { name: /Edit Document/ });
    expect(within(again).queryByRole("button", { name: /Save & Add Another/ })).toBeNull();
    await user.click(within(again).getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(calls.writes.filter((w) => w.method === "UPLOAD")).toHaveLength(2),
    );
    expect(calls.writes.filter((w) => w.method === "POST" && w.path === "/clients/c1/documents")).toHaveLength(1);
  });
});

describe("P-04 KPI drill rows", () => {
  it("a row links only into a screen the reader may open", async () => {
    const user = userEvent.setup();
    renderScreen(
      <ShellContext.Provider
        value={{
          access: { modules: ["MOD-03"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-03": [] } },
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <KpiDetailsModal
          open
          onClose={() => {}}
          title="Outstanding"
          headers={[{ label: "Invoice" }]}
          rows={[{ id: "i1", cells: ["INV-1"], href: "/finance/invoices?focus=i1" }]}
          emptyLabel="None"
          viewAll={{ label: "Open Invoices", href: "/finance/invoices" }}
        />
      </ShellContext.Provider>,
    );
    expect(await screen.findByText("INV-1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /INV-1/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /INV-1/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Invoices" })).toBeNull();
    void user;
  });
});
