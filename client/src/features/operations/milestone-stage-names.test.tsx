/**
 * Stage names on the Milestones screen read in the reader's language (08/12/2026).
 *
 * `milestone_instance.label` is the chain's French name and `label_en` its English
 * one. Three places on /operations/milestones printed the French to everybody: the
 * chain itself (every row, the Reopen dialog, the banners), the Templates register
 * and the Delay Attribution table. An English reader saw "Ordre de transport reçu"
 * beside a column of English everything else. The rule is `stageLabel`: the
 * reader's language first, the other when a stage has one name only.
 */
import type { ReactElement } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen } from "@testing-library/react";
import i18n from "i18next";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import "@/lib/i18n";
import { MilestoneChain } from "./milestone-chain";
import { MilestoneAttribution } from "./milestone-attribution";
import { StageRows } from "./milestone-templates";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

const CHAIN = [
  {
    milestone_instance_id: "m-1",
    code: "ORDER",
    label: "Ordre de transport reçu",
    label_fr: "Ordre de transport reçu",
    label_en: "Transport order received",
    status: "DONE",
    is_client_visible: true,
  },
  {
    milestone_instance_id: "m-2",
    code: "OWN",
    label: "Étape maison",
    label_fr: "Étape maison",
    label_en: null,
    status: "PENDING",
    is_client_visible: true,
  },
];

const COMMITMENT = {
  dossier_id: "d-1",
  ref: "SLAS-2026-0007",
  committed_date: "2026-02-27",
  forecast_date: "2026-02-27",
  is_promised: true,
  original_date: "2026-02-27",
  stage: {
    milestone_instance_id: "m-9",
    code: "DELIVER",
    label_fr: "Livraison au client",
    label_en: "Delivery to client",
    status: "PENDING",
  },
  can_change: true,
  blocked_by: null,
  blocked_message: null,
  opened_on: "2026-02-02",
  client: null,
  history: [],
};

function shell(ui: ReactElement, routes: Record<string, unknown>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-31"], groups: [], byGroup: {}, isCeo: true, version: "v", actions: {} },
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
    { routes },
  );
}

describe("the chain", () => {
  const routes = {
    "/milestones/dossier/d-1": CHAIN,
    "/milestones/dossier/d-1/taken-off": [],
    "/milestones/dossier/d-1/commitment": COMMITMENT,
  };

  it("names each stage in English for an English reader", async () => {
    await i18n.changeLanguage("en");
    shell(<MilestoneChain dossierId="d-1" />, routes);
    expect(await screen.findByText("Transport order received")).toBeInTheDocument();
    expect(screen.queryByText("Ordre de transport reçu")).not.toBeInTheDocument();
    // The SLA stage in the committed-date strip follows the same rule.
    expect(await screen.findByText("Delivery to client")).toBeInTheDocument();
  });

  it("keeps the French name for a French reader", async () => {
    await i18n.changeLanguage("fr");
    shell(<MilestoneChain dossierId="d-1" />, routes);
    expect(await screen.findByText("Ordre de transport reçu")).toBeInTheDocument();
    expect(screen.queryByText("Transport order received")).not.toBeInTheDocument();
    expect(await screen.findByText("Livraison au client")).toBeInTheDocument();
  });

  it("falls back to the name it has when a stage was added with one language only", async () => {
    await i18n.changeLanguage("en");
    shell(<MilestoneChain dossierId="d-1" />, routes);
    expect(await screen.findByText("Étape maison")).toBeInTheDocument();
  });
});

describe("the Templates register", () => {
  const STAGES = [
    { stage_id: "s-1", stage_seq: 1, code: "ORDER", label_fr: "Ordre de transport reçu", label_en: "Transport order received" },
  ];

  it("leads with the English name and shows the French beneath it", async () => {
    await i18n.changeLanguage("en");
    shell(<StageRows stages={STAGES} />, {});
    const lead = await screen.findByText("Transport order received");
    expect(lead.closest("td")).toHaveTextContent(/^Transport order received/);
    expect(screen.getByText("Ordre de transport reçu")).toBeInTheDocument();
  });

  it("leads with the French name for a French reader", async () => {
    await i18n.changeLanguage("fr");
    shell(<StageRows stages={STAGES} />, {});
    const lead = await screen.findByText("Transport order received");
    // The French is first in the cell; the English sits beneath it.
    expect(lead.closest("td")).toHaveTextContent(/^Ordre de transport reçu/);
  });
});

describe("Delay Attribution", () => {
  const ATTRIBUTION = {
    by_tier: [
      { owner_tier: "CARRIER", owner_name: "Carrier", is_internal: false, slips: 2, total_hours: 40, avg_hours: 20, excused: 0, excused_hours: 0 },
    ],
    by_stage: [
      {
        code: "ORDER", label: "Ordre de transport reçu", label_en: "Transport order received",
        owner_tier: "CARRIER", owner_name: "Carrier", slips: 2, avg_hours: 20, total_hours: 40,
      },
    ],
  };

  it("names the slow stage in English for an English reader", async () => {
    await i18n.changeLanguage("en");
    shell(<MilestoneAttribution />, { "/milestones/attribution": ATTRIBUTION });
    expect(await screen.findByText("Transport order received")).toBeInTheDocument();
    expect(screen.queryByText("Ordre de transport reçu")).not.toBeInTheDocument();
  });

  it("names it in French for a French reader", async () => {
    await i18n.changeLanguage("fr");
    shell(<MilestoneAttribution />, { "/milestones/attribution": ATTRIBUTION });
    expect(await screen.findByText("Ordre de transport reçu")).toBeInTheDocument();
    expect(screen.queryByText("Transport order received")).not.toBeInTheDocument();
  });
});
