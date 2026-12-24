/**
 * Corporate Entities list · "New entity" and the links that open a form follow
 * the grants their routes ask for.
 *
 * `POST /entities` is MOD-01 `create` and `PATCH /entities/:id` is MOD-01
 * `edit`. The page already hid the header button from a role without `create`;
 * what it did not do was refuse the same thing arriving as a link
 * (`?edit=new`, `?edit=<id>`, the dossier's own "Edit details"). The dialog
 * opened for a View-only reader and was refused on Save.
 *
 * What these pin: a View-only role is offered no New button, no Edit details,
 * and is not handed a form by a link; a role holding the grants is offered all
 * three exactly as before.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CorporateEntitiesPage } from "./corporate-entities";

const ROW = {
  entity_id: "e1",
  code: "SBX",
  legal_name: "SmartBox SARL",
  country_code: "CM",
  registration_status: "ACTIVE",
  is_active: true,
  default_currency: "XAF",
};

const dossier = (edit: boolean) => ({
  entity: ROW,
  structure: {
    parent_entity_id: null,
    relationship_type: null,
    ownership_percent: null,
    consolidates: false,
    is_group_parent: true,
    ancestors: [],
    children: [],
  },
  people: [],
  contacts: [],
  addresses: [],
  registrations: [],
  establishments: [],
  documents: [],
  tax_registrations: [],
  tax_obligations: [],
  treasury_accounts: [],
  treasury_primary: { state: "unset", account: null },
  treasury_is_read_only: true,
  cap_table: {
    as_of: "2026-09-19",
    holder_count: 0,
    total_percent: 0,
    total_shares: 0,
    issued_capital: 0,
    balanced: true,
    findings: [],
  },
  usage: { journal_entries: 0, employees: 0, treasury_accounts: 0, subsidiaries: 0 },
  readiness: { ready: true, missing: [] },
  expiring_registrations: [],
  can_see_governance: true,
  capabilities: { view: true, edit, approve: false, public_story: false },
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

function mount(actions: string[], path = "/") {
  const edit = actions.includes("edit");
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-01"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions: { "MOD-01": actions },
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <CorporateEntitiesPage />
    </ShellContext.Provider>,
    {
      routes: {
        "/entities": [ROW],
        "/entities/e1": ROW,
        "/entities/e1/360": dossier(edit),
      },
      path,
    },
  );
}

/** The list has painted when the entity's own dossier heading is up. */
const painted = () => screen.findByRole("heading", { name: "SmartBox SARL" });

describe("Corporate entities · a View-only role", () => {
  it("is offered no New entity and no Edit details", async () => {
    mount([]);
    await painted();
    expect(screen.queryByRole("button", { name: /new entity/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /edit details/i })).toBeNull();
  });

  it("is not handed the create form by ?edit=new", async () => {
    mount([], "/?edit=new");
    await painted();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog", { name: /new corporate entity/i })).toBeNull();
  });

  it("is not handed the edit form by ?edit=<id>", async () => {
    mount([], "/?edit=e1");
    await painted();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog", { name: /edit corporate entity/i })).toBeNull();
  });

  it("holding create alone is offered New entity but not the edit form", async () => {
    mount(["create"], "/?edit=e1");
    await painted();
    expect(screen.getByRole("button", { name: /new entity/i })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog", { name: /edit corporate entity/i })).toBeNull();
  });
});

describe("Corporate entities · a role that holds create and edit sees what it saw before", () => {
  it("is offered New entity and Edit details", async () => {
    mount(["create", "edit"]);
    await painted();
    expect(screen.getByRole("button", { name: /new entity/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /edit details/i })).toBeInTheDocument();
  });

  it("?edit=new opens the create form", async () => {
    mount(["create", "edit"], "/?edit=new");
    expect(
      await screen.findByRole("dialog", { name: /new corporate entity/i }),
    ).toBeInTheDocument();
  });

  it("?edit=<id> opens the edit form", async () => {
    mount(["create", "edit"], "/?edit=e1");
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: /edit corporate entity/i })).toBeInTheDocument(),
    );
  });

  // The record is a sheet of its own there, and the sheet that opens last covers the other.
  // On a real phone a frame can come before React has drawn the record: here it always does.
  it.each([["a frame at its usual time", null], ["a frame before anything is drawn", (run: FrameRequestCallback) => (run(0), 0)]])("on a phone, ?edit=<id> opens the form over the record, not under it: %s", async (_when, frame) => {
    const media = vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    const frames = frame && vi.spyOn(window, "requestAnimationFrame").mockImplementation(frame);
    mount(["create", "edit"], "/?edit=e1");
    await screen.findByRole("dialog", { name: /edit corporate entity/i });
    const open = [...document.querySelectorAll("[role=dialog]")].map((d) => document.getElementById(d.getAttribute("aria-labelledby") ?? "")?.textContent);
    expect(open).toHaveLength(2);
    expect(open[1]).toMatch(/edit corporate entity/i);
    media.mockRestore();
    frames?.mockRestore();
  });
});
