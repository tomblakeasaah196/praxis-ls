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
 * And the chains themselves (Milestones · Templates): MOD-31, on LIVE only.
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

const TEMPLATES = [
  { milestone_template_id: "t-2", service_type_id: "s-1", service_type_name: "Sea freight", version: 2, is_active: true, stage_count: 3 },
  { milestone_template_id: "t-1", service_type_id: "s-1", service_type_name: "Sea freight", version: 1, is_active: false, stage_count: 3 },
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
        "/milestones/dossier/d-1/commitment": COMMITMENT,
        "/q-tickets": TICKETS,
        "/milestones/templates": TEMPLATES,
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
    expect(btn("Re-forecast")).not.toBeInTheDocument();
    expect(btn("Reopen")).not.toBeInTheDocument();
    expect(btn("Complete")).not.toBeInTheDocument();
    expect(btn("Public details")).not.toBeInTheDocument();
  });

  it("draws them for a role that may edit milestones", async () => {
    shell({ actions: { "MOD-31": ["edit"] } }, <MilestoneChain dossierId="d-1" />);
    await chain();
    expect(btn("Re-forecast")).toBeInTheDocument();
    expect(btn("Reopen")).toBeInTheDocument();
    expect(btn("Complete")).toBeInTheDocument();
  });

  it("is not satisfied by `edit` on the operations file itself", async () => {
    // MOD-29 edits the file; the chain is MOD-31 and asks for its own grant.
    shell({ actions: { "MOD-29": ["edit"] } }, <MilestoneChain dossierId="d-1" />);
    await chain();
    expect(btn("Reopen")).not.toBeInTheDocument();
  });

  it("draws them for the CEO, who holds everything", async () => {
    shell({ isCeo: true, actions: {} }, <MilestoneChain dossierId="d-1" />);
    await chain();
    expect(btn("Reopen")).toBeInTheDocument();
  });
});

describe("Committed delivery date: Change Date follows the edit grant", () => {
  const strip = () => screen.findByText("Committed Delivery");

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
    expect(screen.queryByText("Committed Delivery")).not.toBeInTheDocument();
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

/** OPS-01: TEST takes its chains from LIVE, and the server refuses a change made there. */
describe("Milestone templates: changed on LIVE only", () => {
  const FULL = { actions: { "MOD-31": ["view", "create", "edit", "approve"] } } as Partial<NavAccess>;
  const templates = async () => {
    shell(FULL, <MilestonesPage />);
    await userEvent.click(await screen.findByRole("tab", { name: /Templates/i }));
    await screen.findAllByText("Sea freight");
  };
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("draws New Template and Use This Version in LIVE, for a role that may", async () => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("live");
    await templates();
    expect(btn("New Template")).toBeInTheDocument();
    expect(btn("Use This Version")).toBeInTheDocument();
    expect(screen.queryByText(/are changed in Live/i)).not.toBeInTheDocument();
  });

  it("draws neither in TEST, and says where they are changed", async () => {
    vi.spyOn(tokenStore, "getEnv").mockReturnValue("sandbox");
    await templates();
    expect(btn("New Template")).not.toBeInTheDocument();
    expect(btn("Use This Version")).not.toBeInTheDocument();
    expect(screen.getByText(/are changed in Live\. Switch to Live/i)).toBeInTheDocument();
    // Reading a chain stays.
    expect(btn("Read Stages")).toBeInTheDocument();
  });
});
