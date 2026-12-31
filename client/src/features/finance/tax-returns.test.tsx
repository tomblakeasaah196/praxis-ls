/**
 * THE TAX CENTER'S RETURNS ACT ON THE RETURN THEY ARE BESIDE.
 *
 * The API names a return by `tax_declaration_id` and what is due by
 * `amount_due`. The screen read `declaration_id` and `amount`, which nothing
 * sends: its Amount column was empty, and Approve, Submit and Request Payment
 * all asked for a return called "undefined" (found 30 December 2026, while the
 * list was given its pages).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const posts: { path: string; body?: unknown }[] = [];

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) posts.push({ path, body: init.body });
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { TaxCenterPage } from "./tax-center";

const RETURNS = [
  { tax_declaration_id: "t-dec", kind: "TVA", period_code: "2026-12", status: "COMPUTED", amount_due: "1250000", due_on: "2027-01-15" },
  { tax_declaration_id: "t-nov", kind: "TVA", period_code: "2026-11", status: "APPROVED", amount_due: "980000", due_on: "2026-12-15" },
];

const open = async () => {
  renderScreen(<TaxCenterPage />, { path: "/accounting/tax", routes: { "/tax/declarations": RETURNS } });
  const user = userEvent.setup({ delay: null });
  await user.click(await screen.findByRole("button", { name: "Declarations / Filing" }));
  // The table, and not the cards a phone reads instead, which are drawn too.
  const table = within(await screen.findByRole("table"));
  return { user, row: async (period: string) => within((await table.findByText(period)).closest("tr") as HTMLElement) };
};

beforeEach(() => {
  posts.length = 0;
});

describe("the returns filed", () => {
  it("say what is due", async () => {
    const { row } = await open();
    expect((await row("2026-12")).getByText(/1,250,000/)).toBeInTheDocument();
  });

  it("are approved one at a time, each by its own id", async () => {
    const { user, row } = await open();
    await user.click((await row("2026-12")).getByRole("button", { name: "Approve" }));
    expect(posts).toEqual([{ path: "/tax/declarations/t-dec/approve", body: {} }]);
  });

  it("are marked filed with their own id", async () => {
    const { user, row } = await open();
    await user.click((await row("2026-11")).getByRole("button", { name: "Submit" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Mark filed" }));
    expect(posts.map((p) => p.path)).toEqual(["/tax/declarations/t-nov/submit"]);
  });
});
