/**
 * Corporate entities 360 · E-17: on a phone the dossier's tables are cards.
 *
 * Seven columns of a registration scrolled sideways on a 390px screen, with
 * Edit and Remove at the far edge where nobody looks. The cards carry the same
 * facts and put the row's actions behind one ⋮, Remove last and apart.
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
vi.mock("@/lib/use-media-query", async () => {
  const actual = await vi.importActual<typeof import("@/lib/use-media-query")>(
    "@/lib/use-media-query",
  );
  return { ...actual, useIsCompact: () => true, useIsDesktop: () => false };
});

import * as apiClient from "@/lib/api-client";
import { EntityDossier } from "./entity-360";

type Caps = { view: boolean; edit: boolean; approve: boolean; public_story: boolean };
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


describe("E-17 · phone cards", () => {
  it("draws registrations as cards, with the row's actions behind a ⋮ and Remove confirmed", async () => {
    const user = userEvent.setup();
    const { calls } = recordWrites(() => ({ deleted: true }));
    const data = {
      ...dossier(EDITOR),
      registrations: [
        {
          registration_id: "r1",
          kind: "RCCM",
          number: "RC/DLA/2020/B/1",
          country_code: "CM",
          issuing_authority: "TPI Douala",
          verified: false,
        },
      ],
    };
    await open("Identity & registrations", data, { "MOD-01": ["create", "edit", "delete"] });
    // No table on a phone. The card names the country in words (E-09), as
    // the header pill does: two of them.
    expect(await screen.findByText("TPI Douala")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByText("Cameroon")).toHaveLength(2);
    expect(screen.getByText("TPI Douala")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Registration actions" }));
    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem").map((m) => m.textContent);
    expect(items).toEqual(["Edit", "Remove"]);
    await user.click(within(menu).getByRole("menuitem", { name: "Remove" }));
    expect(await screen.findByText("Remove RCCM RC/DLA/2020/B/1?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(calls[0]).toMatchObject({ path: "/entities/e1/registrations/r1", method: "DELETE" }),
    );
  });

  it("draws contacts as cards too", async () => {
    await open("Contacts & addresses", dossier(EDITOR), { "MOD-01": ["edit"] });
    expect(await screen.findByText("Ebo Manga")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Contact actions" })).toBeInTheDocument();
  });
});
