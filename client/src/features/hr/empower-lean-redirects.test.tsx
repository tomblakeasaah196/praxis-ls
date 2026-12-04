/**
 * Nothing lost: every Empower address the lean round of 4 Dec 2026 retired
 * still lands somewhere, and on the right view.
 *
 * Five tabs folded into others: Vacancies became Recruitment, Talent Pool a
 * view of it, Contracts a view of Employees, and SOPs and Trainings one tab.
 * An unknown `/hr/<x>` does NOT 404: the hub quietly renders its first tab, so
 * a stale bookmark to Talent Pool would open the staff list and nobody would
 * be told. That is why each old path has its own redirect, and why this test
 * reads them out of app.tsx rather than trusting a list kept beside it.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { KeepQueryRedirect } from "@/app/keep-query-redirect";
import { AREAS } from "@/app/layout/areas";
import { PEOPLE_VIEW_TABS, TRAINING_VIEW_TABS } from "./section-views";
import registry from "@/app/screen-registry.json";

const here = path.dirname(fileURLToPath(import.meta.url));
const appSource = fs.readFileSync(path.join(here, "../../app/app.tsx"), "utf8").replace(/\s+/g, " ");

const MOVED: [from: string, to: string][] = [
  ["hr/vacancies", "/hr/recruitment"],
  ["hr/talent-pool", "/hr/recruitment?view=pool"],
  ["hr/contracts", "/hr/employees?view=contracts"],
  ["hr/trainings", "/hr/training"],
  ["hr/sops", "/hr/training?view=procedures"],
];

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{pathname + search}</div>;
}

function follow(from: string, to: string, entry: string) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path={from} element={<KeepQueryRedirect to={to} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByTestId("where").textContent;
}

describe("Empower lean round: the old addresses", () => {
  it.each(MOVED)("app.tsx redirects /%s to %s", (from, to) => {
    expect(appSource).toContain(`path="${from}" element={<KeepQueryRedirect to="${to}" />}`);
  });

  it.each(MOVED)("each old address is a registered redirect (/%s)", (from) => {
    expect(registry.redirects.map((r) => r.route)).toContain(`/${from}`);
  });

  it("lands every target on a tab the hub still has", () => {
    const hr = AREAS.find((a) => a.key === "hr")!;
    const keys = hr.sections.map((s) => s.key);
    for (const [, to] of MOVED) expect(keys).toContain(to.split("?")[0].split("/")[2]);
    // No retired key survives as a tab.
    for (const gone of ["vacancies", "talent-pool", "contracts", "trainings", "sops"]) {
      expect(keys).not.toContain(gone);
    }
  });

  it("lands every ?view= on a view that exists", () => {
    expect(PEOPLE_VIEW_TABS).toContain("contracts");
    expect(TRAINING_VIEW_TABS).toContain("procedures");
    const vacancy = fs.readFileSync(path.join(here, "vacancy.tsx"), "utf8");
    expect(vacancy).toMatch(/const VIEW_TABS = \["board", "list", "pool"\]/);
  });

  it("keeps the old link's query, so ?view=list still opens the candidates", () => {
    expect(follow("/hr/vacancies", "/hr/recruitment", "/hr/vacancies?view=list")).toBe(
      "/hr/recruitment?view=list",
    );
  });

  it("lets the target's own view win and carries the rest", () => {
    expect(
      follow("/hr/talent-pool", "/hr/recruitment?view=pool", "/hr/talent-pool?view=board&q=customs"),
    ).toBe("/hr/recruitment?view=pool&q=customs");
  });

  it("opens the old SOPs address on Procedures", () => {
    expect(follow("/hr/sops", "/hr/training?view=procedures", "/hr/sops")).toBe(
      "/hr/training?view=procedures",
    );
  });

  it("leaves a plain target's query untouched, as before", () => {
    expect(follow("/my-hr", "/workspace/my-hr", "/my-hr?tab=pay")).toBe("/workspace/my-hr?tab=pay");
  });
});
