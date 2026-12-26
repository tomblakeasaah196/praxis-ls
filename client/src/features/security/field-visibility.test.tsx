/**
 * Hidden Fields on a role's page (Control audit R-03, 15/12/2026): a field is
 * named, never shown as its key, and only the fields the server masks are
 * offered. Two keys nothing masks were offered as free text before.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { RoleHiddenFields } from "./field-visibility";
import { FIELD_LABEL } from "@/lib/rbac";

const ROLE = { role_id: "r-ops", code: "OPERATIONS", name: "Operations" };
const ROUTES = {
  "/field-visibility": [
    { field_visibility_id: "fv1", role_id: "r-ops", field_key: "dossier.margin", visibility: "masked" },
  ],
};

describe("Hidden Fields", () => {
  it("names a hidden field rather than showing its key", async () => {
    renderScreen(<RoleHiddenFields role={ROLE} />, { path: "/control/roles", routes: ROUTES });
    expect((await screen.findAllByText("Operations File Margin")).length).toBeGreaterThan(0);
    expect(screen.queryByText("dossier.margin")).not.toBeInTheDocument();
  });

  it("offers to show it again, in words: never the name of a label", async () => {
    const user = userEvent.setup();
    renderScreen(<RoleHiddenFields role={ROLE} />, { path: "/control/roles", routes: ROUTES });
    await screen.findAllByText("Operations File Margin");
    for (const b of screen.getAllByRole("button")) expect(b).not.toHaveTextContent("_");
    await user.click(screen.getAllByRole("button", { name: "Show Again" })[0]);
    expect(await screen.findByRole("dialog", { name: "Show This Field Again" })).toBeInTheDocument();
  });

  it("offers only the fields the server masks", async () => {
    const user = userEvent.setup();
    renderScreen(<RoleHiddenFields role={ROLE} />, { path: "/control/roles", routes: ROUTES });
    await user.click(await screen.findByRole("button", { name: "Hide a Field" }));
    const dialog = await screen.findByRole("dialog");
    const options = within(dialog).getAllByRole("combobox").flatMap(optionsOf);
    expect(options).toEqual(expect.arrayContaining(Object.values(FIELD_LABEL)));
    expect(options.join(" ")).not.toMatch(/cost_price|quotation/);
  });

  it("offers one word that hides, and one that shows (PEO-60)", async () => {
    const user = userEvent.setup();
    renderScreen(<RoleHiddenFields role={ROLE} />, { path: "/control/roles", routes: ROUTES });
    await user.click(await screen.findByRole("button", { name: "Hide a Field" }));
    const list = within(await screen.findByRole("dialog")).getByLabelText(/Visibility/);
    expect(optionsOf(list)).toEqual(["Masked", "Visible"]);
  });

  it("keeps the older word on a rule that has it, until somebody changes it", async () => {
    const user = userEvent.setup();
    renderScreen(<RoleHiddenFields role={ROLE} />, {
      path: "/control/roles",
      routes: { "/field-visibility": [{ field_visibility_id: "fv2", role_id: "r-ops", field_key: "employee.salary", visibility: "hidden" }] },
    });
    await user.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const list = within(await screen.findByRole("dialog")).getByLabelText(/Visibility/);
    expect(list).toHaveTextContent("Hidden");
    expect(optionsOf(list)).toEqual(["Masked", "Visible", "Hidden"]);
  });
});
