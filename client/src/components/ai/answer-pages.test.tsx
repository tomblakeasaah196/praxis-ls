/**
 * The pages under an answer about data: Overview first (figures, charts), Table
 * second (every row, sortable, downloadable), then Open buttons and, on the
 * newest answer only, the follow-up questions.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import * as React from "react";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AnswerPages, visualTablesAsText } from "./answer-pages";
import type { AiVisuals } from "@/lib/ai-api";

vi.mock("@/lib/ai-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai-api")>()),
  downloadAnswerTable: vi.fn(async () => {}),
}));
import { downloadAnswerTable } from "@/lib/ai-api";

const render = (ui: React.ReactElement) =>
  rtlRender(
    <MemoryRouter>
      <TooltipProvider>
        <ToastProvider>{ui}</ToastProvider>
      </TooltipProvider>
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const VISUALS: AiVisuals = {
  version: 1,
  figures: [
    { label: "Employees", value: 137, unit: null },
    { label: "Monthly payroll", value: 41250000, unit: "XAF" },
  ],
  charts: [
    {
      id: "c1",
      kind: "bar",
      title: "Employees by department",
      series: [{ key: "s0", label: "Employees" }],
      points: [
        { x: "Operations", s0: 60 },
        { x: "Finance", s0: 40 },
        { x: "Sales", s0: 37 },
      ],
    },
  ],
  tables: [
    {
      n: 1,
      title: "Employees",
      columns: [
        { key: "full_name", label: "Full name", type: "text" },
        { key: "hire_date", label: "Hire date", type: "date" },
        { key: "base_salary", label: "Base salary", type: "number" },
      ],
      rows: [
        { full_name: "Ada", hire_date: "2026-07-03", base_salary: 300000 },
        { full_name: "Bea", hire_date: "2025-01-10", base_salary: 450000 },
      ],
      total: 137,
      complete: true,
    },
  ],
  links: [{ route: "/hr/employees", label: "Open Employees", title: "Employees" }],
  follow_ups: ["Break this down by job title", "Who joined this year?"],
};

describe("AnswerPages", () => {
  it("opens on the Overview: figures and charts first", () => {
    render(<AnswerPages visuals={VISUALS} messageId="m1" isLast onAsk={() => {}} />);
    expect(screen.getByRole("tab", { name: /Overview/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Employees by department")).toBeInTheDocument();
    expect(screen.getByText("137")).toBeInTheDocument();
    expect(screen.getByText("41.3M XAF")).toBeInTheDocument();
  });

  it("the Table page shows the rows day-first, says how many exist, and downloads them all", async () => {
    const user = userEvent.setup();
    render(<AnswerPages visuals={VISUALS} messageId="m1" isLast onAsk={() => {}} />);
    await user.click(screen.getByRole("tab", { name: /Table/ }));
    await user.keyboard("{Enter}");
    expect(screen.getByText("2 of 137 rows")).toBeInTheDocument();
    expect(screen.getByText("03 Jul 2026")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Download Excel/ }));
    expect(downloadAnswerTable).toHaveBeenCalledWith("m1", 1, "Employees", {});
  });

  it("sorts by a column when its heading is pressed", async () => {
    const user = userEvent.setup();
    render(<AnswerPages visuals={{ ...VISUALS, figures: [], charts: [] }} messageId="m1" />);
    await user.click(screen.getByRole("button", { name: "Base salary" }));
    const rows = screen.getAllByRole("row").slice(1);
    // Numbers sort largest first on the first press.
    expect(within(rows[0]).getByText("Bea")).toBeInTheDocument();
  });

  it("follow-up questions appear on the newest answer only, and ask when pressed", async () => {
    const user = userEvent.setup();
    const onAsk = vi.fn();
    const { rerender } = render(<AnswerPages visuals={VISUALS} messageId="m1" isLast={false} onAsk={onAsk} />);
    expect(screen.queryByRole("list", { name: /Suggested follow-up questions/ })).toBeNull();
    rerender(
      <MemoryRouter>
        <TooltipProvider>
          <ToastProvider>
            <AnswerPages visuals={VISUALS} messageId="m1" isLast onAsk={onAsk} />
          </ToastProvider>
        </TooltipProvider>
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: /Who joined this year\?/ }));
    expect(onAsk).toHaveBeenCalledWith("Who joined this year?");
  });
});

describe("arrange: no chart sits beside an empty half of the page", () => {
  const c = (id: string, kind: AiVisuals["charts"] extends (infer T)[] | undefined ? T extends { kind: infer K } ? K : never : never) =>
    ({ id, kind, title: id, series: [{ key: "s0", label: "n" }], points: [{ x: "a", s0: 1 }] }) as NonNullable<AiVisuals["charts"]>[number];

  it("pairs compact charts even when a wide one comes between them, and widens a lone one", async () => {
    const { arrange } = await import("./answer-pages");
    const placed = arrange([c("h", "horizontal_bar"), c("d", "donut"), c("l", "line"), c("b", "bar"), c("s", "stacked_bar")]);
    expect(placed.map((p) => `${p.chart.id}:${p.span ? "full" : "half"}`)).toEqual(["h:full", "d:half", "b:half", "l:full", "s:full"]);
  });
});

describe("the answer panel reads an answer's Table page", () => {
  it("turns a data table into the panel's rows, cells written as the Table page writes them", () => {
    const [t] = visualTablesAsText([
      {
        n: 1,
        title: "Final Invoices",
        columns: [
          { key: "doc_number", label: "Doc Number", type: "text" },
          { key: "total_ttc", label: "Total TTC", type: "number" },
          { key: "due", label: "Payment Due On", type: "date" },
        ],
        rows: [{ doc_number: "SBX-INV-0001", total_ttc: 21847500, due: "2026-12-03" }],
        total: 1,
        complete: true,
      },
    ]);
    expect(t.title).toBe("Final Invoices");
    expect(t.header).toEqual(["Doc Number", "Total TTC", "Payment Due On"]);
    expect(t.rows[0][0]).toBe("SBX-INV-0001");
    expect(t.rows[0][2]).toBe("03 Dec 2026");
    expect(visualTablesAsText(undefined)).toEqual([]);
  });
});
