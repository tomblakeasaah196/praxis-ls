/**
 * Service Types · a write control is drawn only for a role that holds the grant
 * its route checks (rule seven, FRONTEND_GUIDE 3.19).
 *
 * THE GAP. A role that could read service types was shown New service type, Edit,
 * Archive, Publish a template, Scheduling policy, the Core ticks, Remove, the
 * detail-form buttons, Publish register and the website tab's Save, and was
 * refused only when it pressed one.
 *
 * Each button follows the route behind it, and they are not all one key:
 *   service types, dictionary lines, field sets            MOD-79  create/edit/delete
 *   the Website tab (the website's own permission)         MOD-80  edit
 *   milestone templates, stage rename, assumptions         MOD-31  create/edit
 *   the scheduling policy (a Settings value)               MOD-70  edit
 *
 * A reader still sees every value; only the way to change it is not drawn, and
 * nothing is left behind (no empty button row, no empty Actions column).
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { tokenStore } from "@/lib/token-store";
import i18n from "@/lib/i18n";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ServiceTypeDossier } from "./service-type-dossier";
import { ServiceTypesPage } from "./service-types";

const ST_ID = "st-access-1";

const READER: Record<string, string[]> = {
  "MOD-79": ["view"],
  "MOD-80": ["view"],
  "MOD-31": ["view"],
  "MOD-70": ["view"],
};
const EDITOR: Record<string, string[]> = {
  "MOD-79": ["view", "create", "edit", "delete"],
  "MOD-80": ["view", "create", "edit", "delete"],
  "MOD-31": ["view", "create", "edit"],
  "MOD-70": ["view", "edit"],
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

const DOSSIER_360 = {
  service_type: {
    service_type_id: ST_ID,
    key: "SEA_FREIGHT_IMPORT",
    name_fr: "Fret maritime",
    name_en: "Sea freight",
    is_active: true,
    is_system: false,
  },
  stats: {
    dossiers_total: 0,
    dossiers_open: 0,
    dossiers_in_progress: 0,
    dossiers_completed: 0,
    dossiers_cancelled: 0,
    template_versions: 1,
    active_template_version: 1,
    dictionary_items: 1,
  },
  readiness: {
    has_active_template: true,
    active_template_version: 1,
    has_dictionary_line: true,
    has_active_field_set: true,
    active_field_set_version: 1,
    ever_used: false,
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
          label_fr: "Réservation",
          label_en: "Booking",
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
      category: "PORT",
      tier: "BASIC",
      is_active: true,
      default_price: 1000,
      currency: "XAF",
    },
  ],
  dictionary_items_generic: [],
  dossiers: [],
  dossiers_more: 0,
  money: { planned: [], billed: [], actual_total: 0, masked: true },
  containers: {
    captures_containers: true,
    container_detail_mode: "GROUPED" as const,
  },
};

const ROUTES = {
  "/service-types": [DOSSIER_360.service_type],
  [`/service-types/${ST_ID}/360`]: DOSSIER_360,
  // A failure here would hide the Website tab; the tab is not opened.
  "/public/services": [],
  [`/service-types/${ST_ID}/field-sets`]: [
    {
      service_type_field_set_id: "fs-1",
      version: 2,
      is_active: false,
      field_count: 1,
    },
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
        data_type: "TEXT",
        is_required: false,
        is_client_visible: false,
        is_active: true,
        is_system: false,
      },
    ],
  },
  [`/milestones/assumptions/${ST_ID}`]: [
    { code: "CUSTOMS_HOURS", text_fr: "Douane 07h30", text_en: "Customs 07:30" },
  ],
};

function mountDossier(actions: Record<string, string[]>, tab: string) {
  return renderScreen(
    shell(
      actions,
      <ServiceTypeDossier
        serviceTypeId={ST_ID}
        onEdit={() => {}}
        onPublishTemplate={() => {}}
        onEditPolicy={() => {}}
      />,
    ),
    { routes: ROUTES, path: `/?tab=${tab}` },
  );
}

const button = (name: RegExp | string) =>
  screen.queryByRole("button", { name });

beforeEach(() => {
  fixtures.current = {};
});

describe("Service Types list · New service type", () => {
  it("is not drawn for a role that can only read", async () => {
    renderScreen(shell(READER, <ServiceTypesPage />), {
      routes: ROUTES,
      path: `/?focus=${ST_ID}`,
    });
    await screen.findByRole("heading", { name: /Service Types/i });
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(button(/New service type/i)).not.toBeInTheDocument();
    // The dossier beside it carries no Edit or Archive either.
    expect(button(/^Edit$/)).not.toBeInTheDocument();
    expect(button(/^Archive$/)).not.toBeInTheDocument();
  });

  // USR-02 (10/12/2026): an operations role with every right on FILES (MOD-29)
  // no longer creates or changes service types; that is MOD-79.
  it("is not drawn for an operations role holding everything on files but only View on Service Types", async () => {
    renderScreen(
      shell({ ...READER, "MOD-29": ["view", "create", "edit", "delete"] }, <ServiceTypesPage />),
      { routes: ROUTES, path: `/?focus=${ST_ID}` },
    );
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(button(/New service type/i)).not.toBeInTheDocument();
    expect(button(/^Edit$/)).not.toBeInTheDocument();
    expect(button(/^Archive$/)).not.toBeInTheDocument();
  });

  it("is still drawn for a role that holds create, with Edit and Archive on the dossier", async () => {
    renderScreen(shell(EDITOR, <ServiceTypesPage />), {
      routes: ROUTES,
      path: `/?focus=${ST_ID}`,
    });
    expect(await screen.findByRole("button", { name: /New service type/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /^Edit$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Archive$/ })).toBeInTheDocument();
  });

  it("splits Edit (edit) from Archive (delete)", async () => {
    renderScreen(
      shell({ ...EDITOR, "MOD-79": ["view", "edit"] }, <ServiceTypesPage />),
      { routes: ROUTES, path: `/?focus=${ST_ID}` },
    );
    expect(await screen.findByRole("button", { name: /^Edit$/ })).toBeInTheDocument();
    expect(button(/^Archive$/)).not.toBeInTheDocument();
    expect(button(/New service type/i)).not.toBeInTheDocument();
  });
});

// The company's own policy had no way in: only a service's could be opened, so
// nobody could say who is told that work is late (owner, 24/12/2026).
describe("Service Types · the policy every service follows", () => {
  const page = (actions: Record<string, string[]>) =>
    renderScreen(shell(actions, <ServiceTypesPage />), {
      routes: { ...ROUTES, "/settings/operations/milestone_policy": { value: {} }, "/milestones/alert-roles": [{ code: "SALES", name: "Sales", people: 2 }] },
      path: `/?focus=${ST_ID}`,
    });

  it("opens from the top of the page, for every service, with who else is told", async () => {
    page(EDITOR);
    await screen.findByRole("heading", { name: "Sea freight" });
    await userEvent.click(button("Scheduling Policy")!);
    expect(await screen.findByRole("dialog", { name: "Scheduling Policy: Every Service" })).toBeInTheDocument();
    expect(await screen.findByRole("checkbox", { name: /^Sales/ })).toBeChecked();
  });

  it("is a setting: not drawn for a role that keeps the services and not the settings", async () => {
    page({ ...EDITOR, "MOD-70": ["view"] });
    await screen.findByRole("button", { name: /New service type/i });
    expect(button("Scheduling Policy")).not.toBeInTheDocument();
  });
});

describe("Service Types · in French", () => {
  afterEach(() => act(async () => void (await i18n.changeLanguage("en"))));

  it("calls a service by its French name, in the list and on its page", async () => {
    await act(async () => void (await i18n.changeLanguage("fr")));
    renderScreen(shell(EDITOR, <ServiceTypesPage />), { routes: ROUTES, path: `/?focus=${ST_ID}` });
    expect(await screen.findByRole("heading", { name: "Fret maritime" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sea freight" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Fret maritime").length).toBeGreaterThan(1);
    expect(screen.getByRole("button", { name: "Politique de planification" })).toBeInTheDocument();
  });
});

describe("Service type dossier · Overview", () => {
  it("shows the name as text and the quote card as text for a reader", async () => {
    mountDossier(READER, "Overview");
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(button(/Service name/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Quote form card/i })).not.toBeInTheDocument();
    expect(screen.getAllByText("Sea freight").length).toBeGreaterThan(1);
  });

  it("keeps the inline name and the quote card for an editor", async () => {
    mountDossier(EDITOR, "Overview");
    expect(await screen.findByRole("button", { name: /Service name/i })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Quote form card/i })).toBeInTheDocument();
  });
});

describe("Service type dossier · Milestones", () => {
  it("draws no Publish, no Scheduling policy and no stage rename for a reader", async () => {
    mountDossier(READER, "Milestones");
    await screen.findByText(/Version 1/);
    expect(button(/Publish new version/i)).not.toBeInTheDocument();
    expect(button(/Scheduling policy/i)).not.toBeInTheDocument();
    expect(button(/BOOKING French label/i)).not.toBeInTheDocument();
    expect(button(/BOOKING English label/i)).not.toBeInTheDocument();
    // The stage itself is still on the page.
    expect(screen.getByText("Réservation")).toBeInTheDocument();
  });

  it("draws all three for a role holding MOD-31 create and edit and MOD-70 edit", async () => {
    mountDossier(EDITOR, "Milestones");
    expect(await screen.findByRole("button", { name: /Publish new version/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Scheduling policy/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /BOOKING French label/i })).toBeInTheDocument();
  });

  it("asks MOD-70 for the policy and MOD-31 for the template, not MOD-79", async () => {
    mountDossier(
      { ...READER, "MOD-79": ["view", "create", "edit", "delete"], "MOD-70": ["view", "edit"] },
      "Milestones",
    );
    await screen.findByText(/Version 1/);
    expect(screen.getByRole("button", { name: /Scheduling policy/i })).toBeInTheDocument();
    expect(button(/Publish new version/i)).not.toBeInTheDocument();
  });

  it("offers Publish first template on the banner only to a role that can create a template", async () => {
    const noTemplate = {
      ...DOSSIER_360,
      readiness: { ...DOSSIER_360.readiness, has_active_template: false },
      templates: [],
    };
    const routes = { ...ROUTES, [`/service-types/${ST_ID}/360`]: noTemplate };
    const { unmount } = renderScreen(
      shell(
        READER,
        <ServiceTypeDossier
          serviceTypeId={ST_ID}
          onEdit={() => {}}
          onPublishTemplate={() => {}}
          onEditPolicy={() => {}}
        />,
      ),
      { routes, path: "/?tab=Overview" },
    );
    await screen.findByText(/No milestone template/i);
    expect(button(/Publish first template/i)).not.toBeInTheDocument();
    unmount();
    renderScreen(
      shell(
        EDITOR,
        <ServiceTypeDossier
          serviceTypeId={ST_ID}
          onEdit={() => {}}
          onPublishTemplate={() => {}}
          onEditPolicy={() => {}}
        />,
      ),
      { routes, path: "/?tab=Overview" },
    );
    expect(await screen.findByRole("button", { name: /Publish first template/i })).toBeInTheDocument();
  });
});

describe("Service type dossier · Dictionary", () => {
  it("shows the tier as a label and draws no Core tick, Remove or finder for a reader", async () => {
    mountDossier(READER, "Dictionary");
    await screen.findByText("THC");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(button(/Remove THC/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Add a line to this service/i)).not.toBeInTheDocument();
  });

  it("says a default price in its own currency, once", async () => {
    const [thc] = DOSSIER_360.dictionary_items;
    const euros = { ...DOSSIER_360, dictionary_items: [thc, { ...thc, dictionary_item_id: "di-2", code: "AIR", default_price: 86.2, currency: "EUR" }] };
    renderScreen(
      shell(READER, <ServiceTypeDossier serviceTypeId={ST_ID} onEdit={() => {}} onPublishTemplate={() => {}} onEditPolicy={() => {}} />),
      { routes: { ...ROUTES, [`/service-types/${ST_ID}/360`]: euros }, path: "/?tab=Dictionary" },
    );
    const cells = async (code: string) => within((await screen.findByText(code)).closest("tr") as HTMLElement).getAllByRole("cell").map((c) => c.textContent);
    expect((await cells("THC")).slice(-3, -1)).toEqual(["1,000", "XAF"]);
    expect((await cells("AIR")).slice(-3, -1)).toEqual(["86.20", "EUR"]);
  });

  it("keeps all three for an editor", async () => {
    mountDossier(EDITOR, "Dictionary");
    await screen.findByText("THC");
    expect(screen.getByRole("checkbox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Remove THC/i })).toBeInTheDocument();
    expect(screen.getByText(/Add a line to this service/i)).toBeInTheDocument();
  });
});

describe("Service type dossier · Details (the form)", () => {
  it("draws no version, publish, retire or add buttons for a reader, and no Actions column", async () => {
    mountDossier(READER, "Details");
    await screen.findByText("BL_NO");
    expect(button(/New version from live|Create first version/i)).not.toBeInTheDocument();
    expect(button(/^Publish v/i)).not.toBeInTheDocument();
    expect(button(/^Delete$|^Retire$/)).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Actions/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Label for BL_NO/i)).not.toBeInTheDocument();
    // The container switches show the setting and cannot change it.
    expect(screen.getByRole("checkbox", { name: /moves containers/i })).toBeDisabled();
  });

  it("draws them for an editor", async () => {
    mountDossier(EDITOR, "Details");
    await screen.findByText("BL_NO");
    expect(screen.getByRole("button", { name: /New version from live|Create first version/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Publish v2/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Delete$/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Actions/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /moves containers/i })).toBeEnabled();
  });
});

describe("Service type dossier · Assumptions", () => {
  it("draws no Add, Remove or Publish register for a reader, and the text cannot be typed into", async () => {
    mountDossier(READER, "Assumptions");
    await screen.findByDisplayValue("CUSTOMS_HOURS");
    expect(button(/Add an assumption/i)).not.toBeInTheDocument();
    expect(button(/Publish register/i)).not.toBeInTheDocument();
    expect(button(/^Remove /i)).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("CUSTOMS_HOURS")).toBeDisabled();
  });

  it("draws them for a role holding MOD-31 edit", async () => {
    mountDossier(EDITOR, "Assumptions");
    await screen.findByDisplayValue("CUSTOMS_HOURS");
    expect(screen.getByRole("button", { name: /Add an assumption/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Publish register/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Remove /i })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByDisplayValue("CUSTOMS_HOURS")).toBeEnabled());
  });

  it("is MOD-31 that decides, not MOD-79", async () => {
    mountDossier({ ...READER, "MOD-79": ["view", "create", "edit", "delete"] }, "Assumptions");
    await screen.findByDisplayValue("CUSTOMS_HOURS");
    expect(button(/Publish register/i)).not.toBeInTheDocument();
  });
});

describe("Service type dossier · Website", () => {
  const WEB = {
    profile: {
      service_type_id: ST_ID,
      short_description_fr: "Court",
      short_description_en: "Short",
      long_description_fr: "Long",
      long_description_en: "Long",
      highlights_fr: ["a"],
      highlights_en: ["a"],
      slug_fr: "fret",
      slug_en: "freight",
      cover_vault_id: null,
      gallery_vault_ids: [],
      is_published: false,
      cover_allowed: false,
    },
    faq: [],
    related: [],
    readiness: {
      name_en_present: true,
      short_fr: true,
      short_en: true,
      long_fr: true,
      long_en: true,
      slug_fr: true,
      slug_en: true,
      cover: { present: false, allowed: false },
      publishable: false,
      missing: ["cover_image"],
    },
    service_type: { is_active: true, name_fr: "Fret maritime", name_en: "Sea freight" },
  };
  const routes = {
    ...ROUTES,
    [`/service-types/${ST_ID}/web`]: WEB,
    "/service-types/web/groups": [],
    "/service-types/web/routing": [],
  };

  it("draws no Save, Publish, Add highlight or upload for a reader", async () => {
    renderScreen(
      shell(
        READER,
        <ServiceTypeDossier
          serviceTypeId={ST_ID}
          onEdit={() => {}}
          onPublishTemplate={() => {}}
          onEditPolicy={() => {}}
        />,
      ),
      { routes, path: "/?tab=Website" },
    );
    await screen.findByTestId("web-profile-editor");
    expect(button(/^Save$/)).not.toBeInTheDocument();
    expect(button(/^Publish$/)).not.toBeInTheDocument();
    expect(button(/Draft with AI/i)).not.toBeInTheDocument();
    expect(button(/Add highlight/i)).not.toBeInTheDocument();
    expect(button(/^Manage$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Add gallery image/i)).not.toBeInTheDocument();
  });

  it("is not drawn for an operations role holding everything on files (D1: the website is MOD-80)", async () => {
    renderScreen(
      shell(
        { ...READER, "MOD-29": ["view", "create", "edit", "delete"] },
        <ServiceTypeDossier
          serviceTypeId={ST_ID}
          onEdit={() => {}}
          onPublishTemplate={() => {}}
          onEditPolicy={() => {}}
        />,
      ),
      { routes, path: "/?tab=Website" },
    );
    await screen.findByTestId("web-profile-editor");
    expect(button(/^Save$/)).not.toBeInTheDocument();
    expect(button(/^Publish$/)).not.toBeInTheDocument();
  });

  it("offers no Website tab to a role holding Files but not the website (ST-07 asks MOD-80, not MOD-29)", async () => {
    const { "MOD-80": _website, ...noWebsite } = READER;
    renderScreen(
      shell(
        { ...noWebsite, "MOD-29": ["view", "create", "edit", "delete"] },
        <ServiceTypeDossier
          serviceTypeId={ST_ID}
          onEdit={() => {}}
          onPublishTemplate={() => {}}
          onEditPolicy={() => {}}
        />,
      ),
      { routes, path: "/?tab=Overview" },
    );
    await screen.findByRole("heading", { name: "Sea freight" });
    // SectionTabs draws real buttons (section-tabs.tsx), not role="tab".
    expect(button(/^Overview$/)).toBeInTheDocument();
    expect(button(/^Website$/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("web-profile-editor")).not.toBeInTheDocument();
  });

  it("draws them for an editor", async () => {
    renderScreen(
      shell(
        EDITOR,
        <ServiceTypeDossier
          serviceTypeId={ST_ID}
          onEdit={() => {}}
          onPublishTemplate={() => {}}
          onEditPolicy={() => {}}
        />,
      ),
      { routes, path: "/?tab=Website" },
    );
    await screen.findByTestId("web-profile-editor");
    expect(await screen.findByRole("button", { name: /^Save$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Draft with AI/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add highlight/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Manage$/ })).toBeInTheDocument();
    expect(screen.getByText(/Add gallery image/i)).toBeInTheDocument();
  });
});

/**
 * OPS-01: TEST takes its service types from LIVE and the server refuses a change
 * made there, so not even a role holding every grant is offered one. What is
 * TEST's own (the costing lines, the website page, the policy) keeps its buttons.
 */
describe("In TEST · service types are changed on LIVE only", () => {
  beforeEach(() => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("sandbox");
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says so on the list, and offers no New, Edit or Archive to a full editor", async () => {
    renderScreen(shell(EDITOR, <ServiceTypesPage />), { routes: ROUTES, path: `/?focus=${ST_ID}` });
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(screen.getByText(/are changed in Live\. Switch to Live/i)).toBeInTheDocument();
    expect(button(/New service type/i)).not.toBeInTheDocument();
    expect(button(/^Edit$/)).not.toBeInTheDocument();
    expect(button(/^Archive$/)).not.toBeInTheDocument();
  });

  it("says nothing of the sort in LIVE", async () => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("live");
    renderScreen(shell(EDITOR, <ServiceTypesPage />), { routes: ROUTES, path: `/?focus=${ST_ID}` });
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(screen.queryByText(/are changed in Live/i)).not.toBeInTheDocument();
  });

  it("shows the name, the form, the containers, the chain and the register, and none can be changed", async () => {
    mountDossier(EDITOR, "Overview");
    await screen.findByRole("heading", { name: "Sea freight" });
    expect(button(/Service name/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Quote form card/i })).not.toBeInTheDocument();
    cleanup();

    mountDossier(EDITOR, "Details");
    await screen.findByText("BL_NO");
    expect(button(/New version from live|Create first version/i)).not.toBeInTheDocument();
    expect(button(/^Publish v/i)).not.toBeInTheDocument();
    expect(button(/^Delete$|^Retire$/)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /moves containers/i })).toBeDisabled();
    cleanup();

    mountDossier(EDITOR, "Milestones");
    await screen.findByText("Réservation");
    expect(button(/Publish new version/i)).not.toBeInTheDocument();
    expect(button(/BOOKING French label/i)).not.toBeInTheDocument();
    cleanup();

    mountDossier(EDITOR, "Assumptions");
    expect(await screen.findByDisplayValue("CUSTOMS_HOURS")).toBeDisabled();
    expect(button(/Publish register/i)).not.toBeInTheDocument();
  });

  it("keeps what is TEST's own: the costing lines and the scheduling policy", async () => {
    mountDossier(EDITOR, "Dictionary");
    await screen.findByText("THC");
    expect(screen.getByRole("button", { name: /Remove THC/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeInTheDocument();
    cleanup();

    mountDossier(EDITOR, "Milestones");
    expect(await screen.findByRole("button", { name: /Scheduling policy/i })).toBeInTheDocument();
  });
});
