/**
 * AN OPERATIONS FILE OFFERS ONLY THE CHANGES THE ROLE MAY MAKE.
 *
 * Two real surfaces of the file 360, end to end:
 *
 *   The milestone chain. Start, Complete, Reopen, Re-forecast, Public details
 *   and inserting a stage are all MOD-31 `edit` on /milestones. A role that
 *   could read the chain was offered every one of them until 08/12/2026.
 *
 *   Client queries. "Log a Query" is `POST /q-tickets`, MOD-31 `create`.
 *
 * And the stages of a service (Milestones · Every Service): MOD-31, on LIVE only.
 *
 * The rest of the operations sweep (containers, itinerary, signatures, the new
 * file wizard, documents, templates) uses the same `useCan` predicate.
 */
import type { ReactElement } from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { tokenStore } from "@/lib/token-store";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screens are imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { MilestoneChain } from "./milestone-chain";
import { QTickets } from "./q-tickets";
import { MilestonesPage } from "./milestones";

const CHAIN = [
  {
    milestone_instance_id: "m-1",
    code: "ARRIVAL",
    label: "Vessel arrival",
    status: "DONE",
    is_client_visible: true,
  },
  {
    milestone_instance_id: "m-2",
    code: "CUSTOMS",
    label: "Customs release",
    status: "IN_PROGRESS",
    is_client_visible: true,
  },
];

const COMMITMENT = {
  dossier_id: "d-1",
  ref: "SLAS-2026-0007",
  committed_date: "2026-02-27",
  forecast_date: "2026-02-27",
  original_date: "2026-02-27",
  stage: {
    milestone_instance_id: "m-2",
    code: "CUSTOMS",
    label_fr: "Mainlevée douane",
    label_en: "Customs release",
    status: "IN_PROGRESS",
  },
  can_change: true,
  blocked_by: null,
  blocked_message: null,
  opened_on: "2026-02-02",
  client: null,
  history: [],
};

const TICKETS = [
  {
    q_ticket_id: "q-1",
    subject: "When does the container leave the port?",
    status: "OPEN",
    created_at: "2026-12-01T09:00:00Z",
  },
];

const ASKED = {
  q_ticket_id: null, dossier_id: "d-2", milestone_instance_id: "m-2", milestone_label_en: "Customs release",
  subject: "Is customs done?", status: "OPEN", created_at: "2026-12-26T09:00:00Z",
  message: {
    message_id: "x1", direction: "CLIENT", body: "Is customs done?", created_at: "2026-12-26T09:00:00Z",
    author: { name: "Ada Buyer", email: "buyer@example.test" }, seen: false, milestone: null, location: null, attachments: [],
  },
};

const SERVICE = {
  service_type_id: "s-1", key: "SEA", name_en: "Sea freight", name_fr: "Fret maritime",
  default_duration_days: 20, duration_basis: "WORKING_DAYS", is_active: true, has_active_template: true,
};
const SERVICE_STAGES = [
  {
    milestone_template_id: "t-1",
    service_type_id: "s-1",
    stages: [
      { stage_id: "g-1", code: "ARRIVED", label_en: "Vessel arrived", label_fr: "Navire arrivé", weight: 40, owner_tier: "INTERNAL", chain_segment: "MAIN" },
      { stage_id: "g-2", code: "DELIVERY", label_en: "Delivery", label_fr: "Livraison", weight: 60, owner_tier: "INTERNAL", chain_segment: "MAIN", is_target_lock: true },
    ],
  },
];

function shell(access: Partial<NavAccess>, ui: ReactElement) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-29", "MOD-31"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          ...access,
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
    </ShellContext.Provider>,
    {
      path: "/operations/files/d-1",
      routes: {
        "/milestones/dossier/d-1": CHAIN,
        "/milestones/dossier/d-1/taken-off": [],
        "/milestones/dossier/d-1/commitment": COMMITMENT,
        "/q-tickets/stages/d-2/m-2": { ...ASKED, messages: [ASKED.message], answered_elsewhere: false },
        "/q-tickets": [...TICKETS, ASKED],
        "/milestones/templates": SERVICE_STAGES,
        "/milestones/system-default/s-1": [],
        "/service-types": [SERVICE],
      },
    },
  );
}

const btn = (name: string) => screen.queryAllByRole("button", { name })[0] ?? null;

describe("Milestone chain: every change follows the edit grant", () => {
  const chain = () => screen.findAllByText("Vessel arrival");

  it("draws no change for a role that can only read the chain", async () => {
    shell({ actions: {} }, <MilestoneChain dossierId="d-1" />);
    await chain();
    for (const name of ["All the Stages", "Complete", "Note"]) expect(btn(name)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^More for / })).toBeNull();
  });

  it("draws them for a role that may edit milestones", async () => {
    shell({ actions: { "MOD-31": ["edit"] } }, <MilestoneChain dossierId="d-1" />);
    await chain();
    for (const name of ["All the Stages", "Complete", "Note"]) expect(btn(name)).toBeInTheDocument();
  });

  it("is not satisfied by `edit` on the operations file itself", async () => {
    // MOD-29 edits the file; the chain is MOD-31 and asks for its own grant.
    shell({ actions: { "MOD-29": ["edit"] } }, <MilestoneChain dossierId="d-1" />);
    await chain();
    expect(btn("Note")).not.toBeInTheDocument();
  });

  it("draws them for the CEO, who holds everything", async () => {
    shell({ isCeo: true, actions: {} }, <MilestoneChain dossierId="d-1" />);
    await chain();
    expect(btn("Note")).toBeInTheDocument();
  });
});

describe("Delivery date: Change Date follows the edit grant", () => {
  const strip = () => screen.findByRole("region", { name: "Delivery date" });

  it("shows the date to a role that can only read, with no way to change it", async () => {
    shell({ actions: {} }, <MilestoneChain dossierId="d-1" />);
    await strip();
    expect(screen.getByText("27 Feb 2026")).toBeInTheDocument();
    expect(btn("Change Date")).not.toBeInTheDocument();
  });

  it("offers it to a role that may edit milestones", async () => {
    shell({ actions: { "MOD-31": ["edit"] } }, <MilestoneChain dossierId="d-1" />);
    await strip();
    expect(btn("Change Date")).toBeInTheDocument();
  });

  it("is not satisfied by `edit` on the operations file itself", async () => {
    shell({ actions: { "MOD-29": ["edit"] } }, <MilestoneChain dossierId="d-1" />);
    await strip();
    expect(btn("Change Date")).not.toBeInTheDocument();
  });

  it("is offered to the CEO, who holds everything", async () => {
    shell({ isCeo: true, actions: {} }, <MilestoneChain dossierId="d-1" />);
    await strip();
    expect(btn("Change Date")).toBeInTheDocument();
  });

  it("is not on the compact chain used inside other screens", async () => {
    shell({ actions: { "MOD-31": ["edit"] } }, <MilestoneChain dossierId="d-1" compact />);
    await screen.findAllByText("Vessel arrival");
    expect(screen.queryByRole("region", { name: "Delivery date" })).toBeNull();
  });
});

describe("Client queries: Log a Query follows the create grant", () => {
  const list = () => screen.findAllByText("When does the container leave the port?");

  it("is not drawn for a role that can only read the queries", async () => {
    shell({ actions: {} }, <QTickets dossierId="d-1" />);
    await list();
    expect(btn("Log a Query")).not.toBeInTheDocument();
  });

  it("is not satisfied by `edit`, which answers a query and raises none", async () => {
    shell({ actions: { "MOD-31": ["edit"] } }, <QTickets dossierId="d-1" />);
    await list();
    expect(btn("Log a Query")).not.toBeInTheDocument();
  });

  it("is drawn for a role that may create", async () => {
    shell({ actions: { "MOD-31": ["create"] } }, <QTickets dossierId="d-1" />);
    await list();
    expect(btn("Log a Query")).toBeInTheDocument();
  });
});

/** MIL-3: what a client asked about a stage from the portal is answered by whoever answers queries or the inbox. */
describe("A client's question on a stage: Send Reply follows the grant", () => {
  const open = async (actions: NavAccess["actions"]) => {
    shell({ actions }, <QTickets dossierId="d-1" />);
    await userEvent.click(await screen.findByRole("button", { name: /Is customs done\?/ }));
    await screen.findByRole("list", { name: /Client questions on/ });
  };

  it("is not drawn for a role that can only read", async () => {
    await open({});
    expect(btn("Send Reply")).not.toBeInTheDocument();
  });

  it.each(["MOD-31", "MOD-64C"])("is drawn for %s edit", async (module) => {
    await open({ [module]: ["edit"] });
    expect(btn("Send Reply")).toBeInTheDocument();
  });
});

/** OPS-01: TEST takes its chains from LIVE, and the server refuses a change made there. */
describe("The stages of a service: changed on LIVE only", () => {
  const FULL = { actions: { "MOD-31": ["view", "create", "edit", "approve"] } } as Partial<NavAccess>;
  const services = async (access = FULL) => {
    shell(access, <MilestonesPage />);
    await userEvent.click(await screen.findByRole("tab", { name: "Every Service" }));
    await screen.findByText("Vessel arrived");
  };
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("offers Edit and More on each stage in LIVE, for a role that may", async () => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("live");
    await services();
    expect(btn("Edit Vessel arrived")).toBeInTheDocument();
    expect(btn("More for Vessel arrived")).toBeInTheDocument();
    expect(screen.queryByText(/are changed in Live/i)).not.toBeInTheDocument();
  });

  it("offers neither to a role that may only edit a file's stages", async () => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("live");
    await services({ actions: { "MOD-31": ["view", "edit"] } });
    expect(btn("Edit Vessel arrived")).not.toBeInTheDocument();
    expect(btn("More for Vessel arrived")).not.toBeInTheDocument();
  });

  it("offers neither in TEST, and says where they are changed", async () => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("sandbox");
    await services();
    expect(btn("Edit Vessel arrived")).not.toBeInTheDocument();
    expect(btn("More for Vessel arrived")).not.toBeInTheDocument();
    expect(screen.getByText(/are changed in Live\. Switch to Live/i)).toBeInTheDocument();
    // Reading the stages stays.
    expect(screen.getByText("Delivery")).toBeInTheDocument();
  });
});
