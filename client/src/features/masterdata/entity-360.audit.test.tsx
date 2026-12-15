/**
 * Corporate entities 360 · the December 2026 audit rows, one behaviour each.
 *
 *   E-01  every Remove asks first, naming the row; a document with a file
 *         says it goes to the Trash
 *   E-02  the dossier re-reads when the host bumps `version`
 *   E-03  the status dialog offers only the server's moves, marks Archived
 *         Permanent, and says "Sent for Approval" for a pending change
 *   E-04  Public Story is a MOD-01 tab, not only MOD-29's
 *   E-05  the cap table's "As of" is offered only with edit
 *   E-08  a KPI tile opens another module's rows only for a reader who holds it
 *   E-18  Banking is shown without Treasury, and a reason typed for one status
 *         does not travel with another
 *   D3    one header button; the rest behind the ⋮
 */
import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { EntityDossier } from "./entity-360";

type Caps = { view: boolean; edit: boolean; approve: boolean; public_story: boolean };
const VIEW_ONLY: Caps = { view: true, edit: false, approve: false, public_story: false };
const EDITOR: Caps = { view: true, edit: true, approve: false, public_story: true };

const dossier = (capabilities: Caps, entity: Record<string, unknown> = {}) => ({
  entity: {
    entity_id: "e1",
    code: "SBX",
    legal_name: "SmartBox SARL",
    country_code: "CM",
    registration_status: "ACTIVE",
    is_active: true,
    default_currency: "XAF",
    ...entity,
  },
  structure: {
    parent_entity_id: null,
    relationship_type: null,
    ownership_percent: null,
    consolidates: false,
    is_group_parent: true,
    ancestors: [],
    children: [],
  },
  people: [
    { person_id: "p1", role: "SHAREHOLDER", full_name: "Awa Tchoua", is_active: true },
  ],
  contacts: [{ contact_id: "k1", name: "Ebo Manga", is_active: true }],
  addresses: [],
  registrations: [],
  establishments: [],
  documents: [
    {
      document_id: "d1",
      title: "Statutes",
      document_type_name: "Statutes",
      scan_status: "SCANNED",
      verification_status: "PENDING",
      vault_id: "v1",
      is_active: true,
    },
  ],
  tax_registrations: [],
  tax_obligations: [],
  treasury_accounts: [],
  treasury_primary: { state: "unset", account: null },
  treasury_is_read_only: true,
  cap_table: {
    as_of: "2026-09-19",
    holder_count: 1,
    total_percent: 100,
    total_shares: 10,
    issued_capital: 0,
    balanced: true,
    findings: [],
  },
  usage: { journal_entries: 3, employees: 4, treasury_accounts: 0, subsidiaries: 0 },
  readiness: { ready: true, missing: [] },
  expiring_registrations: [],
  can_see_governance: true,
  capabilities,
  letterhead_config: null,
  letterhead_source: {},
  letterhead_preview: {
    language: "fr",
    paper_size: "A4",
    logo_position: "LEFT",
    header: { company_line: "SmartBox SARL, SARL", address_line: "12 Rue Joss, Douala" },
    footer: { identifier_line: "RCCM RC/DLA/2020/B/1" },
    payment_block: { source: "none", accounts: [] },
    identifiers: [],
    empty_blocks: [],
  },
  renewals: { as_of: "2026-09-19", items: [], counts: { expired: 0, due: 0, approaching: 0 } },
});

function shell(ui: React.ReactElement, actions: Record<string, string[]>) {
  return (
    <ShellContext.Provider
      value={{
        access: {
          modules: Object.keys(actions),
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions,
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
  );
}

type Call = { path: string; method: string; body?: unknown };

/** Records every write and answers it; reads go to the fixtures. */
function recordWrites(answer: (c: Call) => unknown = () => ({})) {
  const calls: Call[] = [];
  const readThrough = apiClient.tenant;
  const spy = vi.spyOn(apiClient, "tenant").mockImplementation((async (
    path: string,
    init?: { method?: string; body?: unknown },
  ) => {
    const method = init?.method || "GET";
    if (method !== "GET") {
      const c = { path, method, body: init?.body };
      calls.push(c);
      return answer(c);
    }
    return (readThrough as (p: string, i?: unknown) => Promise<unknown>)(path, init);
  }) as typeof apiClient.tenant);
  return { calls, spy };
}

afterEach(() => vi.restoreAllMocks());

function open(
  tab: string,
  data: object,
  actions: Record<string, string[]>,
  ui: React.ReactElement = <EntityDossier entityId="e1" onEdit={() => {}} />,
) {
  renderScreen(shell(ui, actions), {
    routes: {
      "/entities/e1/360": data,
      "/site-settings/entities/e1/story": {
        entity_id: "e1",
        code: "SBX",
        legal_name: "SmartBox SARL",
        registration_status: "ACTIVE",
        public_enabled: false,
        public_summary_fr: "",
        public_summary_en: "",
        public_coverage: [],
        coverage_flags: [],
        public_focus: [],
        public_cover_vault_id: null,
        cover_attachment: null,
      },
      "/site-settings/service-types": [],
      "/document-types": [],
    },
    path: `/?tab=${encodeURIComponent(tab)}`,
  });
  return screen.findByRole("heading", { name: "SmartBox SARL" });
}

describe("E-01 · every Remove asks first", () => {
  it("names the contact, and Keep It sends nothing", async () => {
    const user = userEvent.setup();
    const { calls } = recordWrites(() => ({ deleted: true }));
    await open("Contacts & addresses", dossier(EDITOR), {
      "MOD-01": ["create", "edit", "delete"],
    });
    await user.click(await screen.findByRole("button", { name: /^remove$/i }));
    expect(await screen.findByText("Remove Ebo Manga?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep It" }));
    expect(calls).toEqual([]);

    await user.click(screen.getByRole("button", { name: /^remove$/i }));
    await screen.findByText("Remove Ebo Manga?");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(calls).toEqual([
        { path: "/entities/e1/contacts/k1", method: "DELETE", body: undefined },
      ]),
    );
  });

  it("a document with its file goes to the Library Trash, and says so", async () => {
    const user = userEvent.setup();
    const { calls } = recordWrites(() => ({ deleted: true, trashed: true }));
    await open("Documents", dossier(EDITOR), { "MOD-01": ["create", "edit", "delete"] });
    await user.click(await screen.findByRole("button", { name: /^remove$/i }));
    expect(await screen.findByText("Remove Statutes?")).toBeInTheDocument();
    expect(screen.getByText(/library trash/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Move to Trash" }));
    await waitFor(() => expect(calls[0]?.method).toBe("DELETE"));
    expect(await screen.findByText("Moved to the Trash.")).toBeInTheDocument();
  });
});

describe("E-02 · the dossier re-reads after the host saves the entity", () => {
  it("refetches /360 when version changes", async () => {
    const user = userEvent.setup();
    const reads: string[] = [];
    const readThrough = apiClient.tenant;
    vi.spyOn(apiClient, "tenant").mockImplementation(((path: string, init?: unknown) => {
      if (path === "/entities/e1/360") reads.push(path);
      return (readThrough as (p: string, i?: unknown) => Promise<unknown>)(path, init);
    }) as typeof apiClient.tenant);
    function Host() {
      const [v, setV] = React.useState(0);
      return (
        <>
          <button type="button" onClick={() => setV((n) => n + 1)}>
            bump
          </button>
          <EntityDossier entityId="e1" onEdit={() => {}} version={v} />
        </>
      );
    }
    await open("Overview", dossier(EDITOR), { "MOD-01": ["edit"] }, <Host />);
    expect(reads).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "bump" }));
    await waitFor(() => expect(reads).toHaveLength(2));
  });
});

async function openStatusDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /entity actions/i }));
  const menu = await screen.findByRole("menu");
  await user.click(within(menu).getByRole("menuitem", { name: /change status/i }));
  return screen.findByRole("dialog", { name: /change entity status/i });
}

describe("E-03 · the status dialog offers only what the server allows", () => {
  it("from Active: Suspended or Deactivated, by label", async () => {
    const user = userEvent.setup();
    await open("Overview", dossier(EDITOR), { "MOD-01": ["edit"] });
    const dialog = await openStatusDialog(user);
    const options = within(dialog)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["Suspended", "Deactivated"]);
  });

  it("marks Archived Permanent and asks once more before sending it", async () => {
    const user = userEvent.setup();
    const { calls } = recordWrites();
    await open("Overview", dossier(EDITOR, { registration_status: "DEACTIVATED" }), {
      "MOD-01": ["edit"],
    });
    const dialog = await openStatusDialog(user);
    await user.selectOptions(within(dialog).getByRole("combobox"), "ARCHIVED");
    expect(within(dialog).getByText("Permanent")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox"), "Merged into SLAS");
    await user.click(within(dialog).getByRole("button", { name: "Update Status" }));
    expect(await screen.findByText("Archive SmartBox SARL?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep It" }));
    expect(calls).toEqual([]);
  });

  it("E-18: a reason typed for Archived does not travel with Active", async () => {
    const user = userEvent.setup();
    const { calls } = recordWrites(() => ({ entity_id: "e1" }));
    await open("Overview", dossier(EDITOR, { registration_status: "DEACTIVATED" }), {
      "MOD-01": ["edit"],
    });
    const dialog = await openStatusDialog(user);
    await user.selectOptions(within(dialog).getByRole("combobox"), "ARCHIVED");
    await user.type(within(dialog).getByRole("textbox"), "Dormant");
    await user.selectOptions(within(dialog).getByRole("combobox"), "ACTIVE");
    await user.click(within(dialog).getByRole("button", { name: "Update Status" }));
    await waitFor(() =>
      expect(calls).toEqual([
        { path: "/entities/e1/status", method: "POST", body: { status: "ACTIVE" } },
      ]),
    );
    expect(await screen.findByText("Status updated.")).toBeInTheDocument();
  });

  it("says Sent for Approval when the change is held for an approver", async () => {
    const user = userEvent.setup();
    recordWrites(() => ({ pending: true, change_request_id: "cr1", change_type: "STATUS" }));
    await open("Overview", dossier(EDITOR), { "MOD-01": ["edit"] });
    const dialog = await openStatusDialog(user);
    await user.type(within(dialog).getByRole("textbox"), "Licence lapsed");
    await user.click(within(dialog).getByRole("button", { name: "Update Status" }));
    expect(await screen.findByText("Sent for Approval")).toBeInTheDocument();
  });
});

describe("E-04, E-18 · every tab is MOD-01's to read", () => {
  it("shows Public Story and Banking & Treasury to a MOD-01 reader without MOD-29 or Treasury", async () => {
    await open("Overview", dossier(VIEW_ONLY), { "MOD-01": [] });
    expect(screen.getByRole("button", { name: /public story/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /banking & treasury/i })).toBeInTheDocument();
  });

  it("Banking offers the way into Treasury only to a reader who may open it", async () => {
    await open("Banking & treasury", dossier(VIEW_ONLY), { "MOD-01": [] });
    expect(await screen.findByText("No primary account selected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /open treasury/i })).toBeNull();
  });
});

describe("E-05 · the cap table's As of follows edit", () => {
  it("is not offered to a reader", async () => {
    await open("People & shareholding", dossier(VIEW_ONLY), { "MOD-01": [] });
    await screen.findAllByText("Awa Tchoua");
    expect(screen.queryByText("As of")).toBeNull();
  });

  it("is offered to an editor", async () => {
    await open("People & shareholding", dossier(EDITOR), { "MOD-01": ["edit"] });
    await screen.findAllByText("Awa Tchoua");
    expect(screen.getByText("As of")).toBeInTheDocument();
  });
});

describe("E-08 · a KPI tile opens another module only for its holder", () => {
  it("leaves Employees and Journal Entries as numbers without HR and Finance", async () => {
    await open("Overview", dossier(VIEW_ONLY), { "MOD-01": [] });
    expect(screen.getByRole("button", { name: "Open Shareholders" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Employees" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Journal Entries" })).toBeNull();
  });
});

describe("E-18 · the Overview letterhead is what the renderer prints", () => {
  it("reads the preview's own lines", async () => {
    await open("Overview", dossier(VIEW_ONLY), { "MOD-01": [] });
    expect(await screen.findByText("SmartBox SARL, SARL")).toBeInTheDocument();
    expect(screen.getByText("12 Rue Joss, Douala")).toBeInTheDocument();
    expect(screen.getByText("RCCM RC/DLA/2020/B/1")).toBeInTheDocument();
  });
});

describe("E-09 · the header pills keep acronyms as written", () => {
  it("reads SARL and OHADA, not Sarl and Ohada", async () => {
    await open(
      "Overview",
      dossier(VIEW_ONLY, { legal_form: "SARL", accounting_framework: "OHADA" }),
      { "MOD-01": [] },
    );
    const header = screen.getByRole("heading", { name: "SmartBox SARL" }).parentElement!;
    expect(within(header).getByText("SARL")).toBeInTheDocument();
    expect(within(header).queryByText("Sarl")).toBeNull();
    expect(within(header).queryByText(/^Ohada$|^Syscohada$/)).toBeNull();
    expect(within(header).getByText("Cameroon")).toBeInTheDocument();
  });
});
