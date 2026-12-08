/**
 * Open Work by Milestone names each stage in the reader's language (live QA-3,
 * 08/12/2026).
 *
 * `milestone_instance.label` is the chain's French name and `label_en` its
 * English one. The panel printed `label` alone, so the English app read
 * "Pré-alerte et ordre de travail" on the chart and in its table while the New
 * Task dialog said "Pre-alert & work order". Both the chart's bars and the
 * table are checked, because they are drawn from the same rows by two separate
 * mappings and either could be left behind.
 *
 * The chart's bars are mocked to a plain list of their labels: the real one is
 * a lazily loaded recharts SVG that jsdom cannot lay out, and what is under
 * test is the label the page hands it, not how it is drawn.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

vi.mock("@/components/ui/chart", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/chart")>();
  return {
    ...actual,
    SeriesBars: ({ data }: { data: { label: string }[] }) => (
      <ol data-testid="bars">
        {data.map((p) => (
          <li key={p.label}>{p.label}</li>
        ))}
      </ol>
    ),
  };
});

import { AnalyticsPage } from "./analytics-page";
import { setLang } from "@/lib/i18n";

const ANALYTICS = {
  window: {
    from: "2026-08-19T23:00:00.000Z",
    to: "2026-09-18T23:00:00.000Z",
    timezone: "Africa/Lagos",
    clamped: false,
    max_days: 370,
  },
  audience: "mine",
  audiences: ["mine", "team"],
  filters: { status: null, priority: null, assigned_to: null, scope_id: null, dossier_id: "d-1" },
  summary: { open: 17, overdue: 4, blocked: 2, completed: 23, cancelled: 1, total: 41 },
  throughput: [{ day: "2026-09-17", completed: 5 }],
  overdue_aging: [
    { bucket: "<1", tasks: 1 },
    { bucket: "1-2", tasks: 0 },
    { bucket: "3-7", tasks: 2 },
    { bucket: "8-30", tasks: 1 },
    { bucket: "30+", tasks: 0 },
  ],
  workload: [],
  cycle_time: { buckets: [], median_days: null },
  blocked: [],
  burndown: { open_at_start: 12, days: [{ day: "2026-09-17", created: 0, completed: 5, open: 9 }] },
  composition: [],
  by_file: [],
  by_milestone: [
    {
      milestone_instance_id: "m-1",
      label: "Pré-alerte et ordre de travail",
      label_en: "Pre-alert & work order",
      status: "DONE",
      stage_seq: 1,
      open_tasks: 3,
      overdue_tasks: 1,
      total_tasks: 4,
    },
    {
      milestone_instance_id: "m-7",
      label: "Déclaration en douane déposée",
      label_en: "Customs declaration filed",
      status: "PENDING",
      stage_seq: 7,
      open_tasks: 2,
      overdue_tasks: 0,
      total_tasks: 2,
    },
  ],
};

const show = () =>
  renderScreen(<AnalyticsPage />, {
    path: "/workspace/analytics?dossier_id=d-1",
    routes: { "/workspace/analytics": ANALYTICS },
  });

/**
 * The milestone chart's bars. Every panel draws through `SeriesBars`, so the
 * one wanted is found by the figure it sits in, whose label names the
 * milestones of this file (in either language).
 */
async function milestoneBars(): Promise<HTMLElement> {
  const all = await screen.findAllByTestId("bars");
  const mine = all.filter((b) =>
    /milestones of this file|jalons de ce dossier/.test(b.closest("[aria-label]")?.getAttribute("aria-label") ?? ""),
  );
  expect(mine).toHaveLength(1);
  return mine[0];
}

/** The milestone panel's table, once the page's one switch says Tables. */
async function milestoneTable(groupName: string, tables: string, caption: RegExp) {
  const user = userEvent.setup();
  const group = screen.getByRole("radiogroup", { name: groupName });
  await user.click(within(group).getByRole("radio", { name: tables }));
  const all = await screen.findAllByRole("table");
  return all.find((t) => caption.test(t.textContent ?? "")) as HTMLElement;
}

afterEach(() => {
  setLang("en");
});

describe("Open Work by Milestone, in the reader's language (QA-3)", () => {
  it("names each stage in English on the chart for an English reader", async () => {
    setLang("en");
    show();
    await screen.findByText("17");
    const bars = await milestoneBars();
    expect(within(bars).getByText("Pre-alert & work order")).toBeInTheDocument();
    expect(within(bars).getByText("Customs declaration filed")).toBeInTheDocument();
    expect(within(bars).queryByText(/Pré-alerte/)).toBeNull();
  });

  it("names each stage in English in the table for an English reader", async () => {
    setLang("en");
    show();
    await screen.findByText("17");
    const table = await milestoneTable("How to show the figures", "Tables", /Open work by milestone/i);
    expect(table).toBeDefined();
    expect(within(table).getByText("Pre-alert & work order")).toBeInTheDocument();
    expect(within(table).getByText("Customs declaration filed")).toBeInTheDocument();
    expect(within(table).queryByText(/Déclaration en douane/)).toBeNull();
  });

  it("keeps the French names, chart and table, for a French reader", async () => {
    setLang("fr");
    show();
    await screen.findByText("17");
    const bars = await milestoneBars();
    expect(within(bars).getByText("Pré-alerte et ordre de travail")).toBeInTheDocument();
    expect(within(bars).getByText("Déclaration en douane déposée")).toBeInTheDocument();

    const table = await milestoneTable("Comment afficher les chiffres", "Tableaux", /Travail ouvert par jalon/i);
    expect(table).toBeDefined();
    expect(within(table).getByText("Pré-alerte et ordre de travail")).toBeInTheDocument();
    expect(within(table).queryByText("Pre-alert & work order")).toBeNull();
  });
});
