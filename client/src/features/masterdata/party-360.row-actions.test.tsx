/**
 * Party 360 · Edit, Set as Primary and Remove on contacts, addresses and banks.
 *
 * THE GAP. The three sections offered "+ Add" and nothing else: an address
 * typed wrong stayed wrong, a contact who left stayed on the record, and the
 * primary flag could only be set on the row being created. The server had
 * PATCH and DELETE for every one of them all along (`mountNested`).
 *
 * What these tests pin, against the real screen with only the socket faked:
 *   - Edit opens the Add form PREFILLED and PATCHes only what changed, with
 *     `null` for a field the operator emptied (clear-on-edit);
 *   - a MASKED bank number is never prefilled and never sent back as a number;
 *   - Remove asks through the branded confirm and DELETEs only on "yes";
 *   - Set as Primary is one PATCH of `is_primary: true`, offered only on a row
 *     that is not already primary (the server demotes the old one);
 *   - a LIVE bank change answered as a pending change request says so;
 *   - every item follows the grant its route checks (MOD-03 for a client,
 *     MOD-04 for a supplier).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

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
  // The harness ignores method and body; this records them so the assertions
  // are about the request the screen actually sent.
  return {
    ...base,
    tenant: v.fn((path: string, _opts?: unknown) => base.tenant(path)),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { tenant } from "@/lib/api-client";
import { PartyDossier } from "./party-360";

const tenantMock = vi.mocked(tenant);

const party360 = (over: Record<string, unknown> = {}) => ({
  party: {
    client_id: "c1",
    supplier_id: "s1",
    name: "Kribi Freight",
    legal_name: "Kribi Freight SARL",
    ref: "CLI-001",
    is_active: true,
    compliance_state: "OK",
    registration_status: "ACTIVE",
    verification_status: "VERIFIED",
    hard_blocked_at: null,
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
  compliance: { compliance_state: "OK", can_verify: false, flags: [] },
  contacts: [
    {
      contact_id: "k1",
      name: "Awa Tchoua",
      title: "Finance Director",
      email: "awa@kribi.test",
      phone: "+237690000001",
      is_primary: true,
    },
    {
      contact_id: "k2",
      name: "Ebo Manga",
      title: "Clerk",
      email: "ebo@kribi.test",
      is_primary: false,
    },
  ],
  addresses: [
    {
      address_id: "a1",
      line1: "12 Rue Joss",
      city: "Douala",
      region: "Littoral",
      country_code: "CM",
      type: "BILLING",
      is_primary: true,
    },
    {
      address_id: "a2",
      line1: "Zone portuaire",
      city: "Kribi",
      country_code: "CM",
      is_primary: false,
    },
  ],
  banks: [
    {
      bank_account_id: "b1",
      beneficiary_name: "Kribi Freight SARL",
      bank_name: "Afriland",
      account_number: "••••4321",
      iban: "••••9876",
      swift_bic: null,
      currency: "XAF",
      is_primary: false,
      is_verified: true,
      masked: true,
    },
  ],
  documents: [],
  registrations: [],
  beneficial_owners: [],
  dossiers: [],
  invoices: [],
  receipts: [],
  advances: [],
  supplier_invoices: [],
  purchase_orders: [],
  aliases: [],
  duplicate_candidates: [],
  pending_changes: [],
  ...over,
});

function mount(
  tab: "Contacts" | "Addresses" | "Banks",
  {
    kind = "client",
    actions,
    routes = {},
  }: {
    kind?: "client" | "supplier";
    /** Grants on the party's module; absent = the shell has not answered. */
    actions?: string[];
    routes?: Record<string, RouteFixture>;
  } = {},
) {
  const id = kind === "client" ? "c1" : "s1";
  const base = kind === "client" ? "/clients" : "/suppliers";
  const mod = kind === "client" ? "MOD-03" : "MOD-04";
  const ui = <PartyDossier kind={kind} partyId={id} onEdit={() => {}} />;
  return renderScreen(
    actions ? (
      <ShellContext.Provider
        value={{
          access: {
            modules: [mod],
            groups: [],
            byGroup: {},
            isCeo: false,
            version: "v",
            actions: { [mod]: actions },
          },
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        {ui}
      </ShellContext.Provider>
    ) : (
      ui
    ),
    {
      routes: {
        [`${base}/${id}/360`]: party360(),
        "/party-document-types": [],
        ...routes,
      },
      path: `/?tab=${tab}`,
    },
  );
}

/** The writes the screen sent, as `[METHOD, path, body]`. */
const writes = () =>
  tenantMock.mock.calls
    .map(([path, opts]) => {
      const o = (opts || {}) as { method?: string; body?: unknown };
      return [o.method || "GET", path, o.body] as const;
    })
    .filter(([m]) => m !== "GET");

async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string, index = 0) {
  const triggers = await screen.findAllByRole("button", { name });
  await user.click(triggers[index]);
  return screen.findByRole("menu");
}

beforeEach(() => {
  tenantMock.mockClear();
});

describe("Edit", () => {
  it("opens the Add form prefilled, and PATCHes only what changed with null for an emptied field", async () => {
    const user = userEvent.setup();
    mount("Contacts");
    // Second contact: Ebo Manga, not primary.
    const menu = await openMenu(user, "Contact Actions", 1);
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));

    const dialog = await screen.findByRole("dialog", { name: /Edit Contact/ });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    const title = within(dialog).getByRole("textbox", { name: "Title" });
    expect(name).toHaveValue("Ebo Manga");
    expect(title).toHaveValue("Clerk");
    expect(within(dialog).getByRole("textbox", { name: "Email" })).toHaveValue(
      "ebo@kribi.test",
    );

    await user.clear(title);
    await user.clear(name);
    await user.type(name, "Ebo Manga Jr");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "PATCH",
      "/clients/c1/contacts/k2",
      // Email was untouched: not sent. Title was emptied: sent as null.
      { name: "Ebo Manga Jr", title: null },
    ]);
  });

  it("a contact has a language of their own, or the company's (SIG-24)", async () => {
    const user = userEvent.setup();
    mount("Contacts");
    const menu = await openMenu(user, "Contact Actions", 1);
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Contact/ });
    const box = within(dialog).getByRole("combobox", { name: /Language/ });
    expect(box).toHaveTextContent("Same as the Company");
    await user.click(box);
    await user.click(await screen.findByRole("option", { name: "English" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes()).toEqual([["PATCH", "/clients/c1/contacts/k2", { language: "en" }]]));
  });

  it("an address edit on a supplier goes to the supplier's route", async () => {
    const user = userEvent.setup();
    mount("Addresses", { kind: "supplier" });
    const menu = await openMenu(user, "Address Actions", 0);
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Address/ });
    const region = within(dialog).getByRole("textbox", { name: "Region" });
    expect(region).toHaveValue("Littoral");
    await user.clear(region);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "PATCH",
      "/suppliers/s1/addresses/a1",
      { region: null },
    ]);
  });

  it("never prefills a MASKED bank number, and never sends it back", async () => {
    const user = userEvent.setup();
    mount("Banks");
    const menu = await openMenu(user, "Bank Account Actions");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Bank Account/ });

    const account = within(dialog).getByRole("textbox", { name: "Account Number" });
    const iban = within(dialog).getByRole("textbox", { name: "IBAN" });
    // Blank, with the mask only as a placeholder.
    expect(account).toHaveValue("");
    expect(account).toHaveAttribute("placeholder", "••••4321");
    expect(iban).toHaveValue("");
    expect(within(dialog).getByRole("textbox", { name: "Bank" })).toHaveValue("Afriland");

    // Change only the bank name: the blank number boxes are "keep", not "clear".
    const bank = within(dialog).getByRole("textbox", { name: "Bank" });
    await user.clear(bank);
    await user.type(bank, "Afriland First Bank");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "PATCH",
      "/clients/c1/banks/b1",
      { bank_name: "Afriland First Bank" },
    ]);
  });

  it("sends a new bank number only when the operator types one", async () => {
    const user = userEvent.setup();
    mount("Banks");
    const menu = await openMenu(user, "Bank Account Actions");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Bank Account/ });
    await user.type(
      within(dialog).getByRole("textbox", { name: "Account Number" }),
      "10005000123",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "PATCH",
      "/clients/c1/banks/b1",
      { account_number: "10005000123" },
    ]);
  });

  it("a LIVE bank edit answered as a change request says it is waiting for approval", async () => {
    const user = userEvent.setup();
    mount("Banks", {
      routes: {
        "/clients/c1/banks/b1": { change_request_id: "cr1", pending: true },
      },
    });
    const menu = await openMenu(user, "Bank Account Actions");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Bank Account/ });
    await user.type(within(dialog).getByRole("textbox", { name: "Currency" }), "{backspace}{backspace}{backspace}EUR");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(/Sent for approval: a second person must approve a bank change/),
    ).toBeInTheDocument();
    expect(writes()[0]).toEqual(["PATCH", "/clients/c1/banks/b1", { currency: "EUR" }]);
  });
});

describe("Remove", () => {
  it("asks through the branded confirm and DELETEs nothing on Cancel", async () => {
    const user = userEvent.setup();
    mount("Addresses");
    const menu = await openMenu(user, "Address Actions", 0);
    await user.click(within(menu).getByRole("menuitem", { name: "Remove" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Remove this address?")).toBeInTheDocument();
    // What is lost, including that the primary is not replaced.
    expect(
      within(dialog).getByText(/12 Rue Joss, Douala is deleted from this record\. This cannot be undone\. It is the primary address/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(writes()).toEqual([]);
  });

  it("DELETEs once the operator confirms", async () => {
    const user = userEvent.setup();
    mount("Contacts");
    const menu = await openMenu(user, "Contact Actions", 1);
    await user.click(within(menu).getByRole("menuitem", { name: "Remove" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Ebo Manga is deleted from this record/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Remove Contact" }));
    await waitFor(() =>
      expect(writes()).toEqual([["DELETE", "/clients/c1/contacts/k2", undefined]]),
    );
  });
});

describe("Set as Primary", () => {
  it("is one PATCH of is_primary, and only on a row that is not already primary", async () => {
    const user = userEvent.setup();
    mount("Contacts");
    // Awa is primary: no Set as Primary on her row.
    let menu = await openMenu(user, "Contact Actions", 0);
    expect(within(menu).queryByRole("menuitem", { name: "Set as Primary" })).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    menu = await openMenu(user, "Contact Actions", 1);
    await user.click(within(menu).getByRole("menuitem", { name: "Set as Primary" }));
    await waitFor(() =>
      expect(writes()).toEqual([
        ["PATCH", "/clients/c1/contacts/k2", { is_primary: true }],
      ]),
    );
  });

  it("works on a bank account too", async () => {
    const user = userEvent.setup();
    mount("Banks", { kind: "supplier" });
    const menu = await openMenu(user, "Bank Account Actions");
    await user.click(within(menu).getByRole("menuitem", { name: "Set as Primary" }));
    await waitFor(() =>
      expect(writes()).toEqual([
        ["PATCH", "/suppliers/s1/banks/b1", { is_primary: true }],
      ]),
    );
  });
});

describe("each action follows its grant", () => {
  it("a read-only role is offered no menu and no Add", async () => {
    mount("Contacts", { actions: ["view"] });
    expect(await screen.findByText("Ebo Manga")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Contact Actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "+ Add" })).toBeNull();
  });

  it("edit without delete: Edit and Set as Primary, no Remove", async () => {
    const user = userEvent.setup();
    mount("Addresses", { kind: "supplier", actions: ["view", "edit"] });
    const menu = await openMenu(user, "Address Actions", 1);
    const items = within(menu).getAllByRole("menuitem").map((m) => m.textContent);
    expect(items).toEqual(["Edit", "Set as Primary"]);
  });

  it("delete without edit: Remove only", async () => {
    const user = userEvent.setup();
    mount("Banks", { actions: ["view", "delete"] });
    const menu = await openMenu(user, "Bank Account Actions");
    const items = within(menu).getAllByRole("menuitem").map((m) => m.textContent);
    expect(items).toEqual(["Remove"]);
  });

  it("asks the module the route checks: a MOD-03 grant does nothing for a supplier", async () => {
    // Grants are on MOD-04 in `mount` for a supplier; give MOD-03 instead.
    renderWrongModule();
    expect(await screen.findByText("Ebo Manga")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Contact Actions" })).toBeNull();
  });
});

function renderWrongModule() {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-03", "MOD-04"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: { "MOD-03": ["view", "edit", "delete"], "MOD-04": ["view"] },
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <PartyDossier kind="supplier" partyId="s1" onEdit={() => {}} />
    </ShellContext.Provider>,
    {
      routes: { "/suppliers/s1/360": party360(), "/party-document-types": [] },
      path: "/?tab=Contacts",
    },
  );
}
