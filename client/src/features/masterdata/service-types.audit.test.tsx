/**
 * Service Types · the master-data audit of 15 Dec 2026 (ST-01 to ST-19, and the
 * Service Types part of X-02, X-03 and X-06).
 *
 * Each case names its row. The screen is the real one with only the socket
 * faked, and every write is read off a spy wrapped round the faked client, so a
 * case asserts the request a press sends, not just what the screen draws.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const calls = vi.hoisted(
  () => [] as { path: string; method: string; body: unknown }[],
);

vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return {
    ...m,
    tenant: (p: string, init?: { method?: string; body?: unknown }) => {
      calls.push({ path: p, method: init?.method ?? "GET", body: init?.body });
      return m.tenant(p);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ServiceTypeDossier } from "./service-type-dossier";
import { ServiceTypesPage } from "./service-types";

const ST_ID = "st-audit-1";
const ST_B = "st-audit-2";

const READER: Record<string, string[]> = {
  "MOD-79": ["view"],
  "MOD-29": ["view"],
  "MOD-80": ["view"],
  "MOD-31": ["view"],
  "MOD-70": ["view"],
  "MOD-09": ["view"],
};
const EDITOR: Record<string, string[]> = {
  "MOD-79": ["view", "create", "edit", "delete"],
  "MOD-29": ["view", "create", "edit", "delete"],
  "MOD-80": ["view", "create", "edit", "delete"],
  "MOD-31": ["view", "create", "edit"],
  "MOD-70": ["view", "edit"],
  "MOD-09": ["view"],
};

function shell(actions: Record<string, string[]>, ui: React.ReactElement) {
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

const svc = (id: string, over: Record<string, unknown> = {}) => ({
  service_type_id: id,
  key: id === ST_ID ? "SEA_FREIGHT_IMPORT" : "AIR_FREIGHT_IMPORT",
  name_fr: id === ST_ID ? "Fret maritime" : "Fret aérien",
  name_en: id === ST_ID ? "Sea freight" : "Air freight",
  territory: "PORT_AIRPORT_ZONE",
  is_active: true,
  is_system: false,
  has_active_template: true,
  ...over,
});

const dossier360 = (id: string, over: Record<string, unknown> = {}) => ({
  service_type: svc(id),
  stats: {
    dossiers_total: 2,
    dossiers_open: 1,
    dossiers_in_progress: 1,
    dossiers_completed: 0,
    dossiers_cancelled: 0,
    template_versions: 1,
    active_template_version: 1,
    dictionary_items: 1,
    files_without_chain: 0,
  },
  readiness: {
    has_active_template: true,
    active_template_version: 1,
    has_dictionary_line: true,
    has_active_field_set: true,
    active_field_set_version: 1,
    ever_used: true,
    ever_billed: null,
  },
  templates: [
    {
      milestone_template_id: "tpl-1",
      version: 1,
      is_active: true,
      created_at: "2026-01-05T00:00:00Z",
      stages: [
        {
          stage_id: "stg-1",
          stage_seq: 1,
          code: "BOOKING",
          label_fr: "Réservation du navire",
          label_en: "Vessel booking",
          weight: 100,
          owner_tier: "INTERNAL",
          default_offset_days: 0,
          chain_segment: "MAIN",
        },
      ],
    },
  ],
  dictionary_items: [
    {
      dictionary_item_id: "di-1",
      code: "THC",
      label_en: "Terminal handling",
      label_fr: "Manutention",
      category: "DISBURSEMENT",
      tier: "BASIC",
      is_active: true,
      default_price: 1000,
      currency: "XAF",
    },
  ],
  dictionary_items_generic: [],
  dossiers: [
    {
      dossier_id: "d-1",
      ref: "OF-2026-0001-SM",
      status: "IN_PROGRESS",
      client_name: "Invented Client",
      created_at: "2026-11-02T00:00:00Z",
      current_stage: null,
      billed_ttc: 1500,
      billed_currency: "XAF",
      billed_mixed: false,
    },
  ],
  dossiers_more: 4,
  money: { planned: [], billed: [], actual_total: 0, masked: false },
  containers: { captures_containers: true },
  ...over,
});

function routes(over: Record<string, unknown> = {}) {
  return {
    "/milestones/templates": dossier360(ST_ID).templates.map((t) => ({ ...t, service_type_id: ST_ID })),
    "/milestones/system-default": [],
    "/service-types": [svc(ST_ID), svc(ST_B)],
    [`/service-types/${ST_ID}/360`]: dossier360(ST_ID),
    [`/service-types/${ST_B}/360`]: dossier360(ST_B),
    "/public/services": [],
    "/currencies": [{ code: "XAF", is_base: true }],
    [`/service-types/${ST_ID}/field-sets`]: [
      { service_type_field_set_id: "fs-1", version: 2, is_active: false, field_count: 1 },
    ],
    [`/service-types/${ST_ID}/field-sets/fs-1`]: {
      service_type_field_set_id: "fs-1",
      version: 2,
      is_active: false,
      fields: [
        {
          service_type_field_id: "f-1",
          key: "BL_NO",
          label_en: "Bill of lading number",
          label_fr: "Numéro de connaissement",
          data_type: "GEO_PLACE",
          is_required: false,
          is_client_visible: false,
          is_active: true,
          is_system: false,
        },
      ],
    },
    ...over,
  };
}

function mountDossier(
  actions: Record<string, string[]>,
  tab: string,
  over: Record<string, unknown> = {},
  onChanged?: () => void,
) {
  return renderScreen(
    shell(
      actions,
      <ServiceTypeDossier
        serviceTypeId={ST_ID}
        onEdit={() => {}}
        onEditPolicy={() => {}}
        onChanged={onChanged}
      />,
    ),
    { routes: routes(over), path: `/?tab=${tab}` },
  );
}

const writes = () => calls.filter((c) => c.method !== "GET");

beforeEach(() => {
  fixtures.current = {};
  calls.length = 0;
});

describe("Equipment on the File", () => {
  it("asks whether the service moves containers, and offers no way to hide their numbers", async () => {
    mountDossier(EDITOR, "Details");
    expect(await screen.findByRole("checkbox", { name: "This service moves containers" })).toBeChecked();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByText("How much detail per container?")).toBeNull();
  });

  it("saves the one switch", async () => {
    const user = userEvent.setup();
    mountDossier(EDITOR, "Details");
    await user.click(await screen.findByRole("checkbox", { name: "This service moves containers" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({
      path: `/service-types/${ST_ID}/containers`, method: "PUT", body: { captures_containers: false },
    });
  });
});

describe("ST-02 · Archive asks first", () => {
  it("names the consequence, sends nothing until confirmed, then archives and refreshes", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    mountDossier(EDITOR, "Overview", {}, onChanged);
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive Sea freight?" });
    expect(within(dialog).getByText(/hidden from the pickers/i)).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Archive Service Type" }));
    await waitFor(() =>
      expect(writes()).toContainEqual(
        expect.objectContaining({ path: `/service-types/${ST_ID}`, method: "DELETE" }),
      ),
    );
    // X-03: the page beside it hears about it.
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});

describe("ST-03 · an archived service can be restored", () => {
  const archived = { [`/service-types/${ST_ID}/360`]: dossier360(ST_ID, { service_type: svc(ST_ID, { is_active: false }) }) };

  it("offers Restore to a role that may edit, and it sends is_active true", async () => {
    const user = userEvent.setup();
    mountDossier(EDITOR, "Overview", archived);
    await user.click(await screen.findByRole("button", { name: "Restore" }));
    await waitFor(() =>
      expect(writes()).toContainEqual({
        path: `/service-types/${ST_ID}`,
        method: "PATCH",
        body: { is_active: true },
      }),
    );
  });

  it("is not drawn for a reader", async () => {
    mountDossier(READER, "Overview", archived);
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(screen.queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
  });
});

describe("ST-04 · a field's label is typed locally and saved once", () => {
  it("sends nothing while typing, and one PATCH on Enter", async () => {
    const user = userEvent.setup();
    mountDossier(EDITOR, "Details");
    const input = await screen.findByLabelText("English label for BL_NO");
    await user.clear(input);
    await user.type(input, "BL number");
    expect(input).toHaveValue("BL number");
    expect(writes()).toHaveLength(0);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({ method: "PATCH", body: { label_en: "BL number" } });
  });

  it("puts the label back rather than send an empty required French label", async () => {
    const user = userEvent.setup();
    mountDossier(EDITOR, "Details");
    const input = await screen.findByLabelText("French label for BL_NO");
    await user.clear(input);
    await user.tab();
    expect(input).toHaveValue("Numéro de connaissement");
    expect(writes()).toHaveLength(0);
  });
});

describe("ST-05 · D6 · give the stages to open files without any", () => {
  const waiting = {
    [`/service-types/${ST_ID}/360`]: dossier360(ST_ID, {
      stats: { ...dossier360(ST_ID).stats, files_without_chain: 3 },
    }),
    "/milestones/apply-to-open-files": { applied: 3, failed: [], version: 1 },
  };

  it("offers the server's count to a role that may change them, and posts the service on confirm", async () => {
    const user = userEvent.setup();
    mountDossier(EDITOR, "Overview", waiting);
    expect(await screen.findByText("3 open files of this service have no milestones.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Give the Milestones" }));
    const dialog = await screen.findByRole("dialog", { name: "Give the milestones to 3 open files?" });
    expect(writes()).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Give the Milestones" }));
    await waitFor(() =>
      expect(writes()).toContainEqual({
        path: "/milestones/apply-to-open-files",
        method: "POST",
        body: { service_type_id: ST_ID },
      }),
    );
  });

  it("is not offered to a reader, nor when no file is waiting", async () => {
    const { unmount } = mountDossier(READER, "Overview", waiting);
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(screen.queryByRole("button", { name: "Give the Milestones" })).not.toBeInTheDocument();
    unmount();
    mountDossier(EDITOR, "Overview");
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(screen.queryByRole("button", { name: "Give the Milestones" })).not.toBeInTheDocument();
  });
});

describe("ST-06 · Billed TTC follows finance visibility", () => {
  it("drops the column when the money is masked", async () => {
    mountDossier(READER, "Files", {
      [`/service-types/${ST_ID}/360`]: dossier360(ST_ID, {
        money: { planned: [], billed: [], actual_total: 0, masked: true },
        dossiers: [{ ...dossier360(ST_ID).dossiers[0], billed_ttc: null, billed_currency: null }],
      }),
    });
    await screen.findByText("OF-2026-0001-SM");
    expect(screen.queryByRole("columnheader", { name: "Billed TTC" })).not.toBeInTheDocument();
  });

  it("shows it otherwise, and says Several currencies rather than adding them", async () => {
    mountDossier(EDITOR, "Files", {
      [`/service-types/${ST_ID}/360`]: dossier360(ST_ID, {
        dossiers: [
          { ...dossier360(ST_ID).dossiers[0], billed_ttc: null, billed_currency: null, billed_mixed: true },
        ],
      }),
    });
    await screen.findByText("OF-2026-0001-SM");
    expect(screen.getByRole("columnheader", { name: "Billed TTC" })).toBeInTheDocument();
    expect(screen.getByText("Several currencies")).toBeInTheDocument();
  });

  it("reads 0 on a file credited in full, and a dash on one that was never billed (30/12/2026)", async () => {
    const [row] = dossier360(ST_ID).dossiers;
    mountDossier(EDITOR, "Files", {
      [`/service-types/${ST_ID}/360`]: dossier360(ST_ID, {
        dossiers: [
          { ...row, billed_ttc: 0, billed_currency: "XAF", billed_mixed: false },
          { ...row, dossier_id: "never", ref: "OF-2026-0002-SM", billed_ttc: null, billed_currency: null, billed_mixed: false },
        ],
      }),
    });
    const billed = async (code: string) => {
      const table = await screen.findByRole("table");
      const at = within(table).getAllByRole("columnheader").findIndex((h) => h.textContent === "Billed TTC");
      return within((await within(table).findByText(code)).closest("tr")!).getAllByRole("cell")[at];
    };
    expect(await billed("OF-2026-0001-SM")).toHaveTextContent(/^\D*0\D*$/);
    expect(await billed("OF-2026-0002-SM")).toHaveTextContent(/^—$/);
  });
});

describe("ST-07 · tabs are offered on their own grant", () => {
  it("hides Assumptions without Milestones view and Website without its view", async () => {
    mountDossier({ "MOD-79": ["view"] }, "Overview");
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(screen.queryByRole("button", { name: /^Assumptions$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Website$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Overview$/ })).toBeInTheDocument();
  });

  it("offers both with the grants", async () => {
    mountDossier(READER, "Overview");
    expect(await screen.findByRole("button", { name: /^Assumptions$/ })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /^Website$/ })).toBeInTheDocument();
  });

  it("Files (MOD-29) is not the website: the Website tab asks MOD-80 (D1)", async () => {
    mountDossier({ "MOD-79": ["view"], "MOD-29": ["view", "create", "edit", "delete"] }, "Overview");
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(screen.queryByRole("button", { name: /^Website$/ })).not.toBeInTheDocument();
  });

  it("a deep link to a tab the role cannot open lands on Overview", async () => {
    mountDossier({ "MOD-79": ["view"] }, "Assumptions");
    await screen.findByRole("heading", { name: "Sea freight" });
    await waitFor(() => expect(screen.getByText("At a Glance")).toBeInTheDocument());
  });
});

describe("ST-08 · links into other areas ask first, and the files link is this service's", () => {
  it("links to Operations Files filtered on the service", async () => {
    mountDossier(READER, "Files");
    const link = await screen.findByRole("link", { name: /See all in Operations/ });
    expect(link.getAttribute("href")).toContain(`service_type_id=${ST_ID}`);
  });

  it("draws neither link for a role without the area", async () => {
    mountDossier({ "MOD-79": ["view"] }, "Files");
    await screen.findByText("OF-2026-0001-SM");
    expect(screen.queryByRole("link", { name: /See all in Operations/ })).not.toBeInTheDocument();
  });
});

describe("ST-23 · a dictionary line opens on the Financial Dictionary", () => {
  it("goes by the line's id, which is what ?focus reads", async () => {
    const user = userEvent.setup();
    const Where = () => <output data-testid="where">{useLocation().pathname + useLocation().search}</output>;
    renderScreen(
      shell(
        { ...READER, "MOD-05": ["view"] },
        <>
          <ServiceTypeDossier
            serviceTypeId={ST_ID}
            onEdit={() => {}}
            onEditPolicy={() => {}}
          />
          <Where />
        </>,
      ),
      { routes: routes(), path: "/?tab=Dictionary" },
    );
    await user.click(await screen.findByRole("button", { name: "THC" }));
    // The code ("THC", "#D081") was sent before: the dictionary looked it up
    // as an id, found no line and opened nothing.
    expect(screen.getByTestId("where")).toHaveTextContent("/master/financial-dictionary?focus=di-1");
  });
});

describe("ST-26 · a line's State says whether it is in use", () => {
  it("reads Active or Inactive, never the category", async () => {
    mountDossier(READER, "Dictionary");
    const row = (await screen.findAllByText("THC"))[0].closest("tr")!;
    const cells = row.querySelectorAll("td");
    expect(cells[cells.length - 1].textContent).toMatch(/^(Active|Inactive)$/);
  });
});

describe("ST-09 · the Automation tab", () => {
  it("names no AI tool, says nothing about operations files managing service types, and prints no dash", async () => {
    mountDossier(READER, "Automation");
    const panel = (await screen.findByText("New Files")).closest("dl")!;
    const text = panel.textContent || "";
    expect(text).not.toMatch(/[a-z]+_[a-z]+_[a-z]+/);
    expect(text).not.toMatch(/manage operations files/i);
    expect(text).not.toMatch(/[–—]/);
  });
});

describe("ST-11 · a new field asks for both labels", () => {
  it("sends the French and the English as typed", async () => {
    const user = userEvent.setup();
    mountDossier(EDITOR, "Details");
    await screen.findByText("BL_NO");
    await user.type(screen.getByLabelText(/^Key/), "SEAL_NO");
    await user.type(screen.getByLabelText(/^Label \(EN\)/), "Seal number");
    await user.type(screen.getByLabelText(/^Label \(FR\)/), "Numéro de scellé");
    await user.click(screen.getByRole("button", { name: "Add Field" }));
    await waitFor(() =>
      expect(writes()).toContainEqual(
        expect.objectContaining({
          method: "POST",
          body: expect.objectContaining({
            key: expect.stringMatching(/^seal_no$/i),
            label_en: "Seal number",
            label_fr: "Numéro de scellé",
          }),
        }),
      ),
    );
  });
});

describe("ST-13 · labels, never raw codes", () => {
  it("shows the territory, the file status, the category and the field type by name", async () => {
    const { unmount } = mountDossier(READER, "Overview");
    expect((await screen.findAllByText("Port and Airport Zone")).length).toBeGreaterThan(0);
    expect(screen.queryByText(/port airport zone/)).not.toBeInTheDocument();
    unmount();
    const files = mountDossier(READER, "Files");
    expect((await screen.findAllByText("In Progress")).length).toBeGreaterThan(0);
    expect(screen.queryByText("IN_PROGRESS")).not.toBeInTheDocument();
    files.unmount();
    const dict = mountDossier(READER, "Dictionary");
    expect(await screen.findByText("Disbursement")).toBeInTheDocument();
    dict.unmount();
    mountDossier(READER, "Details");
    expect(await screen.findByText("Place")).toBeInTheDocument();
    expect(screen.queryByText("GEO_PLACE")).not.toBeInTheDocument();
  });
});

describe("ST-14 · Remove and Delete ask first", () => {
  it("Remove a dictionary line from the service names what it does", async () => {
    const user = userEvent.setup();
    mountDossier(EDITOR, "Dictionary");
    await user.click(await screen.findByRole("button", { name: /Remove THC/i }));
    const dialog = await screen.findByRole("dialog", { name: "Remove THC from this service?" });
    expect(writes()).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(writes()).toHaveLength(0);
  });

  it("Delete a field asks first", async () => {
    const user = userEvent.setup();
    mountDossier(EDITOR, "Details");
    await user.click(await screen.findByRole("button", { name: /^Delete$/ }));
    expect(await screen.findByRole("dialog", { name: /Delete .*\?/ })).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });
});

describe("ST-16 · ST-18 · wording on the list", () => {
  it("says Archived in the list, and tells a reader to pick, not to create", async () => {
    renderScreen(shell(READER, <ServiceTypesPage />), {
      routes: routes({ "/service-types": [svc(ST_B, { is_active: false })] }),
      path: "/",
    });
    expect(await screen.findAllByText("Archived")).not.toHaveLength(0);
    expect(screen.queryByText(/^Off$/)).not.toBeInTheDocument();
  });

  it("the create hint follows the create grant", async () => {
    const empty = routes({ "/service-types": [] });
    const { unmount } = renderScreen(shell(READER, <ServiceTypesPage />), { routes: empty, path: "/" });
    expect(await screen.findByText("Pick one. A file needs one to carry milestones.")).toBeInTheDocument();
    unmount();
    renderScreen(shell(EDITOR, <ServiceTypesPage />), { routes: empty, path: "/" });
    expect(
      await screen.findByText("Pick one, or create a new one. A file needs one to carry milestones."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New Service Type" })).toBeInTheDocument();
  });

  it("the Files footer speaks of files, not dossiers", async () => {
    mountDossier(READER, "Files");
    expect(
      await screen.findByText("The 25 most recent files are listed. 4 older files are not."),
    ).toBeInTheDocument();
  });
});

describe("ST-19 · cards on a phone", () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it.each(["Files", "Dictionary", "Milestones", "Details"])("%s renders no table", async (tab) => {
    mountDossier(EDITOR, tab);
    await screen.findByText(
      { Files: "OF-2026-0001-SM", Dictionary: "THC", Milestones: "Vessel booking", Details: "BL_NO" }[tab]!,
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    if (tab === "Dictionary") expect(screen.getByRole("button", { name: /Remove THC/i })).toBeInTheDocument();
  });
});

describe("OPS-19 · a link to an archived service opens that service", () => {
  const ST_OLD = "33333333-aaaa-4aaa-8aaa-333333333333";
  const old = { is_active: false, key: "RAIL_OLD", name_en: "Rail freight", name_fr: "Fret ferroviaire" };
  const all = {
    "/service-types": (path: string) => [svc(ST_ID), svc(ST_B), ...(path.includes("includeInactive=1") ? [svc(ST_OLD, old)] : [])],
    [`/service-types/${ST_OLD}/360`]: dossier360(ST_OLD, { service_type: svc(ST_OLD, old) }),
  };
  const box = () => screen.getByRole("checkbox", { name: "Show archived" });

  it("shows the archived ones to find it, and lets them be hidden again", async () => {
    const user = userEvent.setup();
    renderScreen(shell(READER, <ServiceTypesPage />), { routes: routes(all), path: `/?focus=${ST_OLD}` });
    expect(await screen.findByRole("heading", { name: "Rail freight" })).toBeInTheDocument();
    expect(box()).toBeChecked();
    expect(screen.queryByRole("heading", { name: "Sea freight" })).toBeNull();

    await user.click(box());
    expect(await screen.findByRole("heading", { name: "Sea freight" })).toBeInTheDocument();
    expect(box()).not.toBeChecked();
  });

  it("looks no further for one that is not archived, nor for one that is gone", async () => {
    const { unmount } = renderScreen(shell(READER, <ServiceTypesPage />), { routes: routes(all), path: `/?focus=${ST_B}` });
    expect(await screen.findByRole("heading", { name: "Air freight" })).toBeInTheDocument();
    expect(box()).not.toBeChecked();
    unmount();
    renderScreen(shell(READER, <ServiceTypesPage />), { routes: routes(all), path: "/?focus=44444444-aaaa-4aaa-8aaa-444444444444" });
    expect(await screen.findByRole("heading", { name: "Sea freight" })).toBeInTheDocument();
  });
});

describe("X-02 · a search moves the pane to its first result", () => {
  it("opens the first result when the picked service leaves the results", async () => {
    const user = userEvent.setup();
    renderScreen(shell(READER, <ServiceTypesPage />), {
      routes: routes(),
      path: `/?focus=${ST_ID}`,
    });
    await screen.findByRole("heading", { name: "Sea freight" });
    await user.type(screen.getByPlaceholderText("Search service…"), "air");
    expect(await screen.findByRole("heading", { name: "Air freight" })).toBeInTheDocument();
    expect(screen.queryByText("No service type selected")).not.toBeInTheDocument();
  });
});

describe("X-06 · the Billed KPI reads the company's base currency", () => {
  it("labels and reads XOF for a company on XOF", async () => {
    mountDossier(EDITOR, "Overview", {
      "/currencies": [
        { code: "XAF", is_base: false },
        { code: "XOF", is_base: true },
      ],
      [`/service-types/${ST_ID}/360`]: dossier360(ST_ID, {
        money: {
          planned: [],
          billed: [
            { currency: "XAF", billed_ttc: 999 },
            { currency: "XOF", billed_ttc: 5000 },
          ],
          actual_total: 0,
          masked: false,
        },
      }),
    });
    expect(await screen.findByText("Billed (XOF)")).toBeInTheDocument();
  });
});
