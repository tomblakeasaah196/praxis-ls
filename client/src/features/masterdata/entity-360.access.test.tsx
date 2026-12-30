/**
 * Corporate Entities 360 · a write control is drawn only for a role that holds
 * the grant its route asks for (guide 3.19, "A write button asks for its
 * grant too").
 *
 * THE DEFECT. A role with Corporate Entities read-only (MOD-01 `view`) was shown
 * Add, Edit, Remove, Verify and the file controls on every tab, filled a form
 * in, and was refused on Save. The dossier already asked the server's own
 * `capabilities` for edit and approve, but the nested collections do not ask
 * for edit alone: a new row is `create`, a removal is `delete`
 * (`mountEntityNested`), and a scan is an upload to the vault (MOD-64
 * `create`).
 *
 * What these pin, against the real screen with only the socket faked:
 *   - a View-only role sees NO write control on any tab, and no empty wrapper;
 *   - a role that holds `create` and `edit` still sees Add and Edit, exactly as
 *     before, and NOT Remove until it also holds `delete`;
 *   - Verify follows `approve`, and a scan upload follows the vault grant.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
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

import { EntityDossier } from "./entity-360";

type Caps = {
  view: boolean;
  edit: boolean;
  approve: boolean;
  public_story: boolean;
};

const VIEW_ONLY: Caps = { view: true, edit: false, approve: false, public_story: false };
const EDITOR: Caps = { view: true, edit: true, approve: false, public_story: true };
const APPROVER: Caps = { view: true, edit: true, approve: true, public_story: true };

const dossier = (capabilities: Caps) => ({
  entity: {
    entity_id: "e1",
    code: "SBX",
    legal_name: "SmartBox SARL",
    country_code: "CM",
    registration_status: "ACTIVE",
    is_active: true,
    default_currency: "XAF",
    ops_reference_prefix: "SB",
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
    {
      person_id: "p1",
      role: "SHAREHOLDER",
      role_tags: ["DIRECTOR"],
      full_name: "Awa Tchoua",
      is_active: true,
    },
  ],
  contacts: [{ contact_id: "k1", name: "Ebo Manga", is_active: true }],
  addresses: [
    {
      address_id: "a1",
      type: "REGISTERED",
      line1: "12 Rue Joss",
      city: "Douala",
      country_code: "CM",
      is_primary: true,
    },
  ],
  registrations: [
    {
      registration_id: "r1",
      kind: "RCCM",
      number: "RC/DLA/2020/B/1",
      country_code: "CM",
      verified: false,
    },
  ],
  establishments: [
    { establishment_id: "s1", name: "Douala Depot", kind: "WAREHOUSE", country_code: "CM" },
  ],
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
    {
      document_id: "d2",
      title: "Tax clearance",
      document_type_name: "Tax clearance",
      scan_status: "PENDING",
      verification_status: "PENDING",
      vault_id: null,
      is_active: true,
    },
  ],
  tax_registrations: [
    { tax_registration_id: "t1", country_code: "CM", tax_kind: "VAT", is_active: true },
  ],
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
  usage: { journal_entries: 0, employees: 0, treasury_accounts: 0, subsidiaries: 0 },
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
    header: {},
    footer: {},
    payment_block: { source: "none", accounts: [] },
    identifiers: [],
    empty_blocks: [],
  },
  renewals: {
    as_of: "2026-09-19",
    items: [],
    counts: { expired: 0, due: 0, approaching: 0 },
  },
});

/** The shell answers with exactly these grants: MOD-01 and, optionally, the vault. */
function shell(
  ui: React.ReactElement,
  actions: Record<string, string[]>,
): React.ReactElement {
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

async function openTab(
  tab: string,
  caps: Caps,
  actions: Record<string, string[]>,
  link = "",
) {
  renderScreen(
    shell(<EntityDossier entityId="e1" onEdit={() => {}} />, actions),
    {
      routes: {
        "/entities/e1/360": dossier(caps),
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
          public_focus: [{ label_fr: "Fret", label_en: "Freight", service_type_key: null }],
          public_cover_vault_id: null,
          cover_attachment: null,
        },
        "/site-settings/service-types": [],
        "/document-types": [],
      },
      path: `/?tab=${encodeURIComponent(tab)}${link}`,
    },
  );
  // The header card is on every tab; the tab's own content is the second wait.
  await screen.findByRole("heading", { name: "SmartBox SARL" });
  const anchor = ANCHOR[tab];
  if (anchor) expect((await screen.findAllByText(anchor)).length).toBeGreaterThan(0);
}

/** Every label a write control on this screen carries. */
/** Something a tab draws once its data is in, so "no write control" is never a screen that has not painted. */
const ANCHOR: Record<string, RegExp> = {
  Overview: /incorporation/i,
  "Identity & registrations": /RCCM/,
  Documents: /statutes/i,
  "Tax & jurisdiction": /^VAT$/,
  "People & shareholding": /awa tchoua/i,
  "Contacts & addresses": /ebo manga/i,
  Structure: /douala depot/i,
  "Public story": /show this company on the public website/i,
};

const WRITE =
  /^(add|edit|remove|delete|verify|unverify|change|attach|upload|replace|save|set |new )/i;

const writeButtons = () =>
  screen.queryAllByRole("button").filter((b) => WRITE.test((b.textContent || "").trim()) || WRITE.test(b.getAttribute("aria-label") || ""));

const names = (els: HTMLElement[]) => els.map((b) => (b.textContent || b.getAttribute("aria-label") || "").trim());

const TABS_WITH_WRITES = [
  "Overview",
  "Identity & registrations",
  "Documents",
  "Tax & jurisdiction",
  "People & shareholding",
  "Contacts & addresses",
  "Structure",
  "Public story",
];

// MOD-29 is held read-only too: the Public story tab belongs to the website's module.
const VIEW_GRANTS = { "MOD-01": [] as string[], "MOD-29": [] as string[] };
const WITH_STORY = { "MOD-29": [] as string[] };

describe("Corporate entities 360 · a View-only role is offered no write control", () => {
  it("draws no header button", async () => {
    await openTab("Overview", VIEW_ONLY, VIEW_GRANTS);
    expect(screen.queryByRole("button", { name: /change status/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /edit details/i })).toBeNull();
    // D3: nor the ⋮ that holds Change Status and the other occasional moves.
    expect(screen.queryByRole("button", { name: /entity actions/i })).toBeNull();
    // The inline "Change" beside the operation reference prefix goes too.
    expect(screen.queryByRole("button", { name: /^change$/i })).toBeNull();
  });

  for (const tab of TABS_WITH_WRITES) {
    it(`${tab}: nothing to add, edit, remove, verify or upload`, async () => {
      await openTab(tab, VIEW_ONLY, VIEW_GRANTS);
      expect(names(writeButtons())).toEqual([]);
    });
  }

  it("Documents: no kebab or scan control either, and nothing to tick for a write", async () => {
    await openTab("Documents", VIEW_ONLY, VIEW_GRANTS);
    expect(screen.queryByRole("button", { name: /document actions/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /attach scan/i })).toBeNull();
  });

  it("Public story: the cover offers no upload, replace or remove", async () => {
    await openTab("Public story", VIEW_ONLY, VIEW_GRANTS);
    expect(screen.queryByText(/^upload$/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /add a place|add a service line|save places|save service focus/i })).toBeNull();
  });
});

describe("Corporate entities 360 · a role that holds create and edit sees what it saw before", () => {
  const GRANTS = { "MOD-01": ["create", "edit"], ...WITH_STORY };

  it("header: Edit Details in view, Change Status behind the ⋮ (D3)", async () => {
    const user = userEvent.setup();
    await openTab("Overview", EDITOR, GRANTS);
    expect(screen.getByRole("button", { name: /edit details/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /change status/i })).toBeNull();
    expect(screen.getByRole("button", { name: /^change$/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /entity actions/i }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /change status/i })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /edit group structure/i })).toBeInTheDocument();
  });

  it("registrations: Add and Edit, but no Remove without the delete grant, and no Verify without approve", async () => {
    await openTab("Identity & registrations", EDITOR, GRANTS);
    expect(screen.getByRole("button", { name: /add registration/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^remove$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^verify$/i })).toBeNull();
  });

  it("holding delete as well brings Remove back on every collection", async () => {
    const withDelete = { "MOD-01": ["create", "edit", "delete"] };
    await openTab("Contacts & addresses", EDITOR, withDelete);
    // One address, one contact: a Remove on each.
    expect(screen.getAllByRole("button", { name: /^remove$/i })).toHaveLength(2);
    expect(screen.getByRole("button", { name: /add address/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add contact/i })).toBeInTheDocument();
  });

  it("without create the Add buttons go but Edit stays", async () => {
    await openTab("Contacts & addresses", EDITOR, { "MOD-01": ["edit", "delete"] });
    expect(screen.queryByRole("button", { name: /add address/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /add contact/i })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^edit$/i })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /^remove$/i })).toHaveLength(2);
  });

  it("people: Add shareholder, Add person, Add role and Edit", async () => {
    await openTab("People & shareholding", EDITOR, GRANTS);
    expect(screen.getByRole("button", { name: /add shareholder/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add person/i })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /add role/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^remove$/i })).toBeNull();
  });

  it("structure and tax: the edit buttons are there", async () => {
    await openTab("Structure", EDITOR, GRANTS);
    expect(screen.getByRole("button", { name: /edit structure/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add establishment/i })).toBeInTheDocument();
  });

  it("tax registrations: Add and Edit", async () => {
    await openTab("Tax & jurisdiction", EDITOR, GRANTS);
    expect(screen.getByRole("button", { name: /add tax registration/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeInTheDocument();
  });

  it("public story: the place and service lines can be added and saved", async () => {
    await openTab("Public story", EDITOR, GRANTS);
    expect(screen.getByRole("button", { name: /add a place/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save service focus/i })).toBeInTheDocument();
    expect(screen.getByText(/^upload$/i)).toBeInTheDocument();
  });
});

describe("Corporate entities 360 · documents follow create, delete, approve and the vault", () => {
  it("edit and create, but no vault grant: Add Document and Edit, and no scan upload", async () => {
    await openTab("Documents", EDITOR, { "MOD-01": ["create", "edit"] });
    expect(screen.getByRole("button", { name: /add document/i })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^edit$/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /attach scan/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^remove$/i })).toBeNull();
  });

  it("with the vault grant the scan controls come back", async () => {
    await openTab("Documents", EDITOR, {
      "MOD-01": ["create", "edit"],
      "MOD-64": ["create"],
    });
    expect(screen.getByRole("button", { name: /attach scan/i })).toBeInTheDocument();
  });

  it("delete brings Remove, approve brings Verify", async () => {
    await openTab("Documents", APPROVER, {
      "MOD-01": ["create", "edit", "delete", "approve"],
      "MOD-64": ["create"],
    });
    expect(screen.getAllByRole("button", { name: /^remove$/i })).toHaveLength(2);
    // Only the scanned, unverified document can be verified.
    expect(screen.getAllByRole("button", { name: /^verify$/i })).toHaveLength(1);
  });

  it("a role that may only verify sees Verify and nothing else on the row", async () => {
    const user = userEvent.setup();
    void user;
    await openTab("Documents", { ...VIEW_ONLY, approve: true }, { "MOD-01": ["approve"] });
    expect(screen.getAllByRole("button", { name: /^verify$/i })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^(edit|remove)$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /add document/i })).toBeNull();
  });
});

/** A new row is a live one. The box opened unticked wherever the form was not told so. */
describe("Corporate entities 360 · a new address starts as Active", () => {
  const active = async () => within(await screen.findByRole("dialog")).findByRole("checkbox", { name: "Active" });
  const EDITS = { "MOD-01": ["create", "edit"], ...WITH_STORY };

  it("from the Add Address button", async () => {
    await openTab("Contacts & addresses", EDITOR, EDITS);
    await userEvent.setup().click((await screen.findAllByRole("button", { name: /add address/i }))[0]);
    expect(await active()).toBeChecked();
  });

  it("from the signature check's link to a missing street address", async () => {
    await openTab("Contacts & addresses", EDITOR, EDITS, "&edit=addresses&row=new&field=line1");
    expect(await active()).toBeChecked();
  });
});

/** The signature's missing details lead here: what a German company prints on every email. */
describe("Corporate entities 360 · a link to the commercial register or a managing director", () => {
  const EDITS = { "MOD-01": ["create", "edit"], ...WITH_STORY };

  it("opens a new register entry", async () => {
    await openTab("Identity & registrations", EDITOR, EDITS, "&edit=registrations&row=new&field=number");
    expect(await screen.findByRole("dialog", { name: "Add Registration" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("HRB")).toBeInTheDocument();
  });

  it("opens the very person", async () => {
    await openTab("People & shareholding", EDITOR, EDITS, "&edit=people&row=p1&field=full_name");
    expect(await screen.findByRole("dialog", { name: "Edit Person" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Awa Tchoua")).toBeInTheDocument();
  });

  it("opens nothing for a role that may only read", async () => {
    await openTab("People & shareholding", VIEW_ONLY, WITH_STORY, "&edit=people&row=p1&field=full_name");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
