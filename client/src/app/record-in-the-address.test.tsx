/**
 * The open record is in the address, on the three pages that kept it to
 * themselves (owner, 31/12/2026, PPL-28).
 *
 * Corporate Entities, Treasury and Expense Rates held the open record in the
 * page, so a sign-in, a reload or the back arrow landed on the first of the
 * list. Each one now does what Clients does: `?focus=<id>` opens it, on the page
 * of the list or not, and pressing another writes it.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/features/masterdata/entity-360", () => ({ EntityDossier: ({ entityId }: { entityId: string }) => <p>dossier {entityId}</p> }));
vi.mock("@/features/master/treasury/dossier", () => ({ TreasuryDossier: ({ id }: { id: string }) => <p>dossier {id}</p> }));

import { CorporateEntitiesPage } from "@/features/masterdata/corporate-entities";
import { TreasuryMasterPage } from "@/features/master/treasury/index";
import { ExpenseRatesPage } from "@/features/masterdata/expense-rates";

const entity = (n: number) => ({ entity_id: `e${n}`, code: `E${n}`, legal_name: `Example Company ${n}`, registration_status: "ACTIVE", is_active: true });
const account = (n: number) => ({ treasury_account_id: `t${n}`, label: `Example Account ${n}`, currency: "XAF", coa_code: `52110${n}`, is_active: true });
const line = (n: number) => ({ dictionary_item_id: `d${n}`, code: `#E00${n}`, label_en: `Example Fees ${n}`, label_fr: `Example Fees ${n}`, direction: "EXPENSE", is_active: true, currency: "XAF", varies_by_equipment: false, pricing_mode: "FLAT" });

const history = (n: number) => ({ item: { dictionary_item_id: `d${n}`, code: `#E00${n}`, currency: "XAF" }, series: [] });

const PAGES = [
  {
    name: "Corporate Entities", page: <CorporateEntitiesPage />, title: "Example Company", ids: ["e1", "e2", "e3"],
    routes: { "/entities": [entity(1), entity(2)], "/entities/e3": entity(3) },
  },
  {
    name: "Treasury", page: <TreasuryMasterPage />, title: "Example Account", ids: ["t1", "t2", "t3"],
    routes: { "/treasury-accounts": [account(1), account(2)], "/treasury-accounts/t3": account(3), "/treasury-accounts/summary": { by_category: {} }, "/treasury-categories": [] },
  },
  {
    name: "Expense Rates", page: <ExpenseRatesPage />, title: "Example Fees", ids: ["d1", "d2", "d3"],
    routes: {
      "/financial-dictionary": [line(1), line(2)], "/financial-dictionary/d3": line(3),
      "/financial-dictionary/d1/rate-history": history(1), "/financial-dictionary/d2/rate-history": history(2), "/financial-dictionary/d3/rate-history": history(3),
    },
  },
];

let address = "";
function Address() {
  address = useLocation().search;
  return null;
}

/** What the page beside the list is about: its dossier, or the line's own heading. */
const opened = (title: string, id: string) =>
  waitFor(() => {
    const beside = screen.queryByText(`dossier ${id}`) ?? screen.queryByRole("heading", { name: new RegExp(`${title} ${id.slice(1)}`) });
    expect(beside).toBeInTheDocument();
  });

describe.each(PAGES)("$name", ({ page, title, ids, routes }) => {
  const mount = (path: string) => renderScreen(<><Address />{page}</>, { path, routes: routes as never });

  it("opens the record the address names, not the first of the list", async () => {
    mount(`/?focus=${ids[1]}`);
    await opened(title, ids[1]);
    expect(address).toBe(`?focus=${ids[1]}`);
  });

  it("opens one that is not on this page of the list", async () => {
    mount(`/?focus=${ids[2]}`);
    await opened(title, ids[2]);
  });

  it("opens the first of the list on a computer, and writes the one pressed", async () => {
    const user = userEvent.setup();
    mount("/");
    await opened(title, ids[0]);
    expect(address).toBe(`?focus=${ids[0]}`);
    await user.click(await screen.findByRole("button", { name: new RegExp(`${title} 2`) }));
    await opened(title, ids[1]);
    expect(address).toBe(`?focus=${ids[1]}`);
  });
});

it("Treasury still follows an older ?open= link", async () => {
  renderScreen(<><Address /><TreasuryMasterPage /></>, { path: "/?open=t3", routes: PAGES[1].routes as never });
  await opened("Example Account", "t3");
  expect(address).toBe("?focus=t3");
});
