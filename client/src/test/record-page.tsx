/**
 * A list and the page of its records, as one reader: what the row opens, what
 * the page offers under each grant, and what is sent when a button is pressed.
 *
 * @example
 * vi.mock("@/lib/api-client", async () => recordingClientMock());
 * vi.mock("@/app/auth/auth-context", async () => authContextMock());
 *
 * showAs({ actions: { "MOD-41": ["edit"] } }, "/fleet/work-orders/wo-1", { "/work-orders/wo-1": ORDER }, ROUTES);
 * expect(await pageOffers("Work order actions")).toEqual(["Start Work", "View"]);
 */
import * as React from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { renderScreen, type ScreenFixtures } from "@/test/screen-harness";
import { Where } from "@/test/where";

/** Where the reader is, after a row or a button took them somewhere. */
export const where = () => screen.getByTestId("where").textContent;

/** The screens at their routes, opened at `path` by somebody holding `access`. */
export function showAs(access: Partial<NavAccess>, path: string, answers: ScreenFixtures["routes"], screens: Record<string, React.ReactElement>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: Object.keys(access.actions || {}), groups: [], byGroup: {}, isCeo: false, version: "v", ...access },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      <Routes>
        {Object.entries(screens).map(([route, element]) => (
          <Route key={route} path={route} element={element} />
        ))}
      </Routes>
      <Where />
    </ShellContext.Provider>,
    { path, routes: answers },
  );
}

/** The words of what the three dots hold; opens them. Empty when there are no dots. */
export async function menuOf(label: string): Promise<string[]> {
  const dots = screen.queryByRole("button", { name: label });
  if (!dots) return [];
  await userEvent.setup({ delay: null }).click(dots);
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent || "");
}
