/**
 * Old Portal Access links still land (SET-19, 10/12/2026).
 *
 * Portal Access moved from Settings to a Control tab. Bookmarks, emails sent
 * before that day and the old Auditor Data Room link all point at
 * `/settings/...`, and Settings is a tabbed hub whose `/settings/:section`
 * would otherwise quietly open its first tab. So each old address has its own
 * redirect in app.tsx, read here rather than from a list kept beside it, and
 * its own entry in the registry's `redirects[]`.
 *
 * Getting Started builds its link in code on every read
 * (dashboard.service.js GETTING_STARTED), so no stored value needs moving.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Navigate, Routes, Route, useLocation } from "react-router-dom";
import registry from "@/app/screen-registry.json";

const here = path.dirname(fileURLToPath(import.meta.url));
const appSource = fs.readFileSync(path.join(here, "../../app/app.tsx"), "utf8").replace(/\s+/g, " ");

const OLD = ["settings/portal-access", "settings/audit-room"];
const TO = "/control/portal-access";

function Where() {
  const { pathname } = useLocation();
  return <div data-testid="where">{pathname}</div>;
}

describe("the old Portal Access addresses", () => {
  it.each(OLD)("app.tsx redirects /%s to Control > Portal Access", (from) => {
    expect(appSource).toContain(`path="${from}" element={<Navigate to="${TO}" replace />}`);
  });

  it.each(OLD)("/%s is a registered redirect, with its reason", (from) => {
    const entry = registry.redirects.find((r) => r.route === `/${from}`);
    expect(entry?.to).toBe(TO);
    expect(String((entry as { why?: string } | undefined)?.why || "").length).toBeGreaterThan(10);
  });

  it("wins over the Settings hub's own /settings/:section", () => {
    render(
      <MemoryRouter initialEntries={["/settings/portal-access"]}>
        <Routes>
          <Route path="/settings/:section" element={<div data-testid="where">the Settings hub</div>} />
          <Route path="/settings/portal-access" element={<Navigate to={TO} replace />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("where").textContent).toBe(TO);
  });
});
