/**
 * Client and Supplier 360: every write control is drawn only for a role that
 * holds the grant its route asks (FRONTEND_GUIDE 3.19).
 *
 * The header (Edit, Verify, Deactivate / Activate, Discard draft, Block /
 * Unblock, convert), the duplicates panel (Merge), the pending changes card
 * (Approve / Reject), and every tab's own controls (+ Add, Copy from origin,
 * Request from client, Attach scan, Replace, Verify) were all offered to a
 * View-only role, which was then refused on the save.
 *
 * The grants, read off the routes (`client_master.routes.js`,
 * `supplier_master.routes.js`, `master/_shared/nested.js`):
 *   Edit, Activate, Deactivate, Copy from origin  PATCH / POST   `edit`
 *   Verify, Block, Unblock, Merge, Approve, Reject, Verify document  `approve`
 *   Discard draft                                  DELETE         `delete`
 *   + Add on any tab                               POST           `create`
 *   convert                                        `create` on the OTHER register
 *   Attach / Replace a scan                        `edit` here AND vault `create` (MOD-64)
 *   Request from client                            MOD-29 `edit`
 *
 * A role that holds a grant must see exactly what it saw before, so each
 * control is also asserted PRESENT for its holder.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
  type RouteFixture,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => {
  const { vi: v } = await import("vitest");
  const base = await apiClientMock();
  return {
    ...base,
    tenant: v.fn((path: string, _opts?: unknown) => base.tenant(path)),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { tenant } from "@/lib/api-client";
import { PartyDossier } from "./party-360";

const tenantMock = vi.mocked(tenant);

type Kind = "client" | "supplier";
type Grants = Record<string, string[]>;

const dossier = (over: Record<string, unknown> = {}, partyOver = {}) => ({
  party: {
    client_id: "c1",
    supplier_id: "s1",
    name: "Kribi Freight",
    legal_name: "Kribi Freight SARL",
    ref: "CLI-001",
    is_active: true,
    compliance_state: "OK",
    registration_status: "ACTIVE",
    verification_status: "PENDING",
    hard_blocked_at: null,
    ...partyOver,
  },
  kpis: {
    outstanding: 0,
    overdue: 0,
    credit_available: 0,
    ytd_revenue: 0,
    dossiers_in_progress: 0,
    payables: 0,
    overdue_payables: 0,
    ytd_spend: 0,
    open_purchase_orders: 0,
    aging: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
  },
  // `can_verify` is the server's own answer to "is the paper in order"; the
  // button still asks for the grant on top of it.
  compliance: { compliance_state: "OK", can_verify: true, flags: [] },
  gl_parity: { flagged: false, mismatch: 0, docTotal: 0, gl: 0 },
  contacts: [
    {
      contact_id: "k1",
      name: "Awa Tchoua",
      email: "awa@kribi.test",
      is_primary: false,
    },
  ],
  addresses: [
    { address_id: "a1", line1: "12 Rue Joss", city: "Douala", is_primary: false },
  ],
  banks: [
    {
      bank_account_id: "b1",
      beneficiary_name: "Kribi Freight SARL",
      bank_name: "Afriland",
      account_number: "••••4321",
      is_primary: false,
      is_verified: true,
      masked: true,
    },
  ],
  documents: [
    {
      document_id: "dd1",
      document_type_name: "Tax Clearance",
      scan_status: "SCANNED",
      verification_status: "PENDING",
      vault_id: "v1",
    },
    {
      document_id: "dd2",
      document_type_name: "Trade Licence",
      scan_status: "PENDING",
      verification_status: "PENDING",
      vault_id: null,
    },
  ],
  registrations: [{ registration_id: "r1", kind: "NIU", number: "P0123" }],
  beneficial_owners: [{ owner_id: "o1", full_name: "Ngu Fon" }],
  dossiers: [],
  invoices: [],
  receipts: [],
  advances: [],
  supplier_invoices: [],
  purchase_orders: [],
  aliases: [],
  duplicate_candidates: [
    {
      id: "d1",
      name: "Kribi Freight Ltd",
      ref: "CLI-002",
      score: 92,
      reasons: ["same NIU"],
    },
  ],
  pending_changes: [
    {
      change_request_id: "cr1",
      change_type: "BANK_CHANGE",
      status: "PENDING",
      reason: "New account",
    },
  ],
  ...over,
});

function mount(
  tab: string,
  {
    kind = "client",
    grants,
    party = {},
    data = {},
    routes = {},
    modules,
  }: {
    kind?: Kind;
    /** What the role may do beyond reading, per module. */
    grants: Grants;
    party?: Record<string, unknown>;
    data?: Record<string, unknown>;
    routes?: Record<string, RouteFixture>;
    modules?: string[];
  },
) {
  const id = kind === "client" ? "c1" : "s1";
  const base = kind === "client" ? "/clients" : "/suppliers";
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: modules ?? Object.keys(grants),
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: grants,
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <PartyDossier kind={kind} partyId={id} onEdit={() => {}} />
    </ShellContext.Provider>,
    {
      routes: {
        [`${base}/${id}/360`]: dossier(data, party),
        "/party-document-types": [],
        ...routes,
      },
      path: `/?tab=${tab}`,
    },
  );
}

const names = (re: RegExp) => screen.queryAllByRole("button", { name: re });
const gone = (...labels: (string | RegExp)[]) => {
  for (const l of labels) expect(names(l as RegExp), String(l)).toHaveLength(0);
};
const there = (...labels: (string | RegExp)[]) => {
  for (const l of labels)
    expect(names(l as RegExp).length, String(l)).toBeGreaterThan(0);
};
/** The party's module, every action except `view` (which is not an action). */
const ALL = ["create", "edit", "delete", "approve"];
const VIEW_ONLY: Grants = { "MOD-03": [] };

beforeEach(() => {
  tenantMock.mockClear();
});

describe("the header and panels of a client's 360", () => {
  it("a View-only role is offered no write button at all", async () => {
    mount("Overview", { grants: VIEW_ONLY });
    expect(await screen.findByRole("heading", { name: "Kribi Freight SARL" })).toBeInTheDocument();
    // The panels still SAY what is going on...
    expect(screen.getByText("Possible duplicates")).toBeInTheDocument();
    expect(screen.getByText(/Sensitive changes/)).toBeInTheDocument();
    // ...and offer nothing to do about it.
    gone(
      /^Edit$/,
      /^Verify$/,
      /^Deactivate$/,
      /^Activate$/,
      /^Block$/,
      /^Unblock$/,
      /^Merge/,
      /^Approve$/,
      /^Reject$/,
      /→ Supplier/,
    );
    expect(screen.queryByText(/Maker-checker/)).toBeNull();
  });

  it("a View-only role gets no empty wrapper where the buttons were", async () => {
    const { container } = mount("Overview", { grants: VIEW_ONLY });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    // Every flex row left in the header must hold something.
    const header = container.querySelector(".rounded-xl.border.bg-card.p-5")!;
    for (const row of header.querySelectorAll(".flex.flex-wrap.items-center.gap-2")) {
      expect(row.childElementCount, row.outerHTML).toBeGreaterThan(0);
    }
  });

  it("the holder of every grant sees what it always saw", async () => {
    mount("Overview", {
      grants: { "MOD-03": ALL, "MOD-04": ["create"] },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    there(
      /^Edit$/,
      /^Verify$/,
      /^Deactivate$/,
      /^Block$/,
      /^Merge/,
      /^Approve$/,
      /^Reject$/,
      /→ Supplier/,
    );
    expect(screen.getByText(/Maker-checker/)).toBeInTheDocument();
  });

  it("edit alone: Edit and Deactivate, but not what is `approve`", async () => {
    mount("Overview", { grants: { "MOD-03": ["edit"] } });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    there(/^Edit$/, /^Deactivate$/);
    gone(/^Verify$/, /^Block$/, /^Merge/, /^Approve$/, /^Reject$/);
  });

  it("approve alone: Verify, Block, Merge, Approve, Reject, but no Edit or Deactivate", async () => {
    mount("Overview", { grants: { "MOD-03": ["approve"] } });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    there(/^Verify$/, /^Block$/, /^Merge/, /^Approve$/, /^Reject$/);
    gone(/^Edit$/, /^Deactivate$/, /^Activate$/);
  });

  it("a blocked or inactive party offers the matching reverse action to its holder only", async () => {
    mount("Overview", {
      grants: { "MOD-03": ["edit", "approve"] },
      party: { registration_status: "DEACTIVATED", hard_blocked_at: "2026-01-01" },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    there(/^Activate$/, /^Unblock$/);
    gone(/^Deactivate$/, /^Block$/);
  });

  it("a blocked party shows a View-only role no Unblock", async () => {
    mount("Overview", {
      grants: VIEW_ONLY,
      party: { registration_status: "DEACTIVATED", hard_blocked_at: "2026-01-01" },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    gone(/^Activate$/, /^Unblock$/);
  });

  it("converting asks the OTHER register's create", async () => {
    // A supplier 360: "→ Client" is a POST to /clients/convert-from-supplier.
    mount("Overview", {
      kind: "supplier",
      grants: { "MOD-04": ALL, "MOD-03": ["edit"] },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    gone(/→ Client/);
    expect(screen.getByRole("button", { name: /^Edit$/ })).toBeInTheDocument();
  });

  it("converting is offered to a holder of the other register's create", async () => {
    mount("Overview", {
      kind: "supplier",
      grants: { "MOD-04": [], "MOD-03": ["create"] },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    there(/→ Client/);
    gone(/^Edit$/);
  });

  it("Discard draft is drawn for `delete`, and the check is not even asked otherwise", async () => {
    const draft = { registration_status: "DRAFT" };
    const routes = {
      "/clients/c1/discard-check": {
        client_id: "c1",
        registration_status: "DRAFT",
        can_discard: true,
        reason: null,
        history: [],
      },
    };
    const first = mount("Overview", {
      grants: { "MOD-03": ["edit"] },
      party: draft,
      routes,
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    gone(/Discard draft/);
    expect(
      tenantMock.mock.calls.some(([p]) => String(p).includes("discard-check")),
    ).toBe(false);
    first.unmount();

    mount("Overview", {
      grants: { "MOD-03": ["delete"] },
      party: draft,
      routes,
    });
    expect(await screen.findByRole("button", { name: "Discard draft" })).toBeInTheDocument();
  });

  it("'Deactivate instead' (a PATCH) needs edit, not delete", async () => {
    const routes = {
      "/clients/c1/discard-check": {
        client_id: "c1",
        registration_status: "DRAFT",
        can_discard: false,
        reason: "HAS_HISTORY",
        history: [{ key: "invoices", count: 2, label: "invoices" }],
      },
    };
    const first = mount("Overview", {
      grants: { "MOD-03": ["delete"] },
      party: { registration_status: "DRAFT" },
      routes,
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    await vi.waitFor(() =>
      expect(
        tenantMock.mock.calls.some(([p]) => String(p).includes("discard-check")),
      ).toBe(true),
    );
    gone(/Deactivate instead/);
    first.unmount();

    mount("Overview", {
      grants: { "MOD-03": ["edit", "delete"] },
      party: { registration_status: "DRAFT" },
      routes,
    });
    expect(
      await screen.findByRole("button", { name: "Deactivate instead" }),
    ).toBeInTheDocument();
  });
});

describe("the tabs", () => {
  const tabs: [string, string[]][] = [
    ["Contacts", ["Contact Actions"]],
    ["Addresses", ["Address Actions"]],
    ["Banks", ["Bank Account Actions"]],
    ["Registrations", []],
    ["Owners", []],
  ];

  it.each(tabs)("%s: a View-only role gets no + Add, no Copy, no row menu", async (tab, menus) => {
    mount(tab, {
      grants: VIEW_ONLY,
      party: { linked_supplier_id: "s9" },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    gone(/^\+ Add$/, /Copy from origin/, ...menus);
  });

  it.each(tabs)("%s: the holder sees + Add, Copy from origin and the row menu", async (tab, menus) => {
    mount(tab, {
      grants: { "MOD-03": ALL },
      party: { linked_supplier_id: "s9" },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    there(/^\+ Add$/);
    if (["Contacts", "Addresses", "Banks"].includes(tab)) there(/Copy from origin/);
    else gone(/Copy from origin/);
    there(...menus);
  });

  it("Copy from origin is `edit` (copy-from-origin), + Add is `create`", async () => {
    mount("Contacts", {
      grants: { "MOD-03": ["create"] },
      party: { linked_supplier_id: "s9" },
    });
    await screen.findByText("Awa Tchoua");
    there(/^\+ Add$/);
    gone(/Copy from origin/);
  });

  it("the bank table draws no actions column for a View-only role", async () => {
    mount("Banks", { grants: VIEW_ONLY });
    await screen.findByText("Afriland");
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
  });
});

describe("Documents", () => {
  it("a View-only role can View a scan and nothing else", async () => {
    mount("Documents", {
      grants: { "MOD-03": [], "MOD-29": [], "MOD-64": [] },
      party: { linked_supplier_id: "s9" },
    });
    await screen.findByText("Tax Clearance");
    gone(
      /^\+ Add$/,
      /Copy from origin/,
      /Request from client/,
      /Attach scan/,
      /^Replace$/,
      /^Verify$/,
    );
    // the one row with a file can still be opened
    expect(names(/^View$/).length).toBeGreaterThan(0);
  });

  it("a role with no scans to view gets no File column either", async () => {
    mount("Documents", {
      grants: VIEW_ONLY,
      data: {
        documents: [
          {
            document_id: "dd2",
            document_type_name: "Trade Licence",
            scan_status: "PENDING",
            verification_status: "PENDING",
            vault_id: null,
          },
        ],
      },
    });
    await screen.findByText("Trade Licence");
    expect(screen.queryByRole("columnheader", { name: "File" })).toBeNull();
  });

  it("the holder sees + Add, Request from client, Attach scan, Replace and Verify", async () => {
    mount("Documents", {
      grants: { "MOD-03": ALL, "MOD-29": ["edit"], "MOD-64": ["create"] },
    });
    await screen.findByText("Tax Clearance");
    there(
      /^\+ Add$/,
      /Request from client/,
      /Attach scan/,
      /^Replace$/,
      /^Verify$/,
    );
  });

  it("verifying a document is `approve`: edit alone attaches but cannot verify", async () => {
    mount("Documents", {
      grants: { "MOD-03": ["edit"], "MOD-64": ["create"] },
    });
    await screen.findByText("Tax Clearance");
    there(/Attach scan/, /^Replace$/);
    gone(/^Verify$/);
  });

  it("attaching needs the vault's create as well as edit", async () => {
    mount("Documents", {
      grants: { "MOD-03": ["edit", "approve"], "MOD-64": [] },
    });
    await screen.findByText("Tax Clearance");
    gone(/Attach scan/, /^Replace$/);
    there(/^View$/, /^Verify$/);
  });

  it("Request from client is MOD-29 `edit`, not the party's", async () => {
    mount("Documents", {
      grants: { "MOD-03": ALL, "MOD-29": [], "MOD-64": ["create"] },
    });
    await screen.findByText("Tax Clearance");
    gone(/Request from client/);
    there(/^\+ Add$/);
  });

  it("the Add Document form carries no file box without the right to attach", async () => {
    const { default: userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();
    mount("Documents", { grants: { "MOD-03": ["create"] } });
    await screen.findByText("Tax Clearance");
    await user.click(screen.getByRole("button", { name: "+ Add" }));
    const dialog = await screen.findByRole("dialog", { name: /Add Document/ });
    expect(within(dialog).queryByText("Document File")).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Add document" }),
    ).toBeInTheDocument();
  });

  it("the Add Document form keeps its file box for a holder", async () => {
    const { default: userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();
    mount("Documents", {
      grants: { "MOD-03": ["create", "edit"], "MOD-64": ["create"] },
    });
    await screen.findByText("Tax Clearance");
    await user.click(screen.getByRole("button", { name: "+ Add" }));
    const dialog = await screen.findByRole("dialog", { name: /Add Document/ });
    expect(within(dialog).getByText("Document File")).toBeInTheDocument();
  });
});

describe("a supplier's 360 asks MOD-04, not MOD-03", () => {
  it("MOD-03 grants do nothing for a supplier", async () => {
    mount("Overview", {
      kind: "supplier",
      grants: { "MOD-03": ALL, "MOD-04": [] },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    gone(/^Edit$/, /^Verify$/, /^Block$/, /^Merge/, /^Approve$/);
  });

  it("MOD-04 grants draw them", async () => {
    mount("Overview", {
      kind: "supplier",
      grants: { "MOD-04": ALL },
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    there(/^Edit$/, /^Verify$/, /^Block$/, /^Merge/, /^Approve$/);
  });
});
