/**
 * Payment Requests and Cash Advances, as lists (31/12/2026).
 *
 * A row opens its own page and carries no button: what moves the money is on
 * the page. The totals narrow the list and are in the address, so a link from
 * Outflows opens the requests that wait to be paid. A word is looked for in the
 * whole list, not in the page on the screen. And on a phone every figure of a
 * request's line is in view.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { pageOf, renderScreen } from "@/test/screen-harness";
import { rowOffers } from "@/test/register-row";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { CashLineGrid } from "./cash-request-lines";
import { CashRequestsPage, RegiePage } from "./pages";

function Where() {
  const at = useLocation();
  return <output aria-label="where">{at.pathname + at.search}</output>;
}
const where = () => screen.getByLabelText("where").textContent;

const REQUEST = { cash_request_id: "cr-1", doc_number: "CSH-2027-0001", status: "APPROVED", category: "OPS", currency: "XAF", amount: 50000, beneficiary: "A. Holder", dossier_ref: "SEA-2027-0001" };
const ADVANCE = { regie_advance_id: "r-1", doc_number: "AV-2027-0001", holder_name: "A. Holder", request_number: "CSH-2027-0001", dossier_ref: "SEA-2027-0001", currency: "XAF", amount: 50000, open_balance: 20000, state: "OPEN", days_to_window: 3, issued_on: "2027-01-05" };

/** What the list asked the server for. */
let asked: string[] = [];
const asks = (word: string) => waitFor(() => expect(asked[asked.length - 1]).toContain(word));
beforeEach(() => { asked = []; });

const LISTS = [
  {
    name: "payment requests", page: <CashRequestsPage />, path: "/payments/requests", opens: "/payments/requests/cr-1", row: "CSH-2027-0001", search: "Search payment requests",
    tile: /^To Disburse: 3/, stage: "to-disburse",
    routes: {
      "/cash-requests/kpis": { total: 9, draft: 0, to_validate: 1, to_approve: 1, to_disburse: 2, partially_disbursed: 1, disbursed: 0, justified: 0, rejected: 0, advances: 2, to_check: 1 },
      "/cash-requests": (p: string) => { asked.push(p); return pageOf([REQUEST]); },
    },
  },
  {
    name: "cash advances", page: <RegiePage />, path: "/payments/advances", opens: "/payments/advances/r-1", row: "AV-2027-0001", search: "Search cash advances",
    tile: /^Overdue: 1/, stage: "overdue",
    routes: {
      "/regie/kpis": { total: 4, held: 70000, held_count: 2, overdue: 20000, overdue_count: 1, due_this_week: 0, due_this_week_count: 0, to_check_count: 0 },
      "/regie/mine": [],
      "/regie": (p: string) => { asked.push(p); return pageOf([ADVANCE]); },
    },
  },
];

describe.each(LISTS)("the list of $name", ({ page, path, opens, row, search, tile, stage, routes }) => {
  const show = (at = path) => renderScreen(<>{page}<Where /></>, { path: at, routes });

  it("opens a row on its own page, and the row has no button of its own", async () => {
    show();
    const offered = await rowOffers(row);
    expect(offered.buttons).toEqual([]);
    await userEvent.click(offered.open);
    expect(where()).toBe(opens);
  });

  it("narrows on a total, keeps it in the address, and shows everything on a second press", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: tile }));
    await asks(`stage=${stage}`);
    expect(where()).toContain(`stage=${stage}`);
    await userEvent.click(screen.getByRole("button", { name: tile }));
    await waitFor(() => expect(where()).toBe(path));
  });

  it("opens already narrowed from a link", async () => {
    show(`${path}?stage=${stage}`);
    await rowOffers(row);
    expect(asked.every((p) => p.includes(`stage=${stage}`))).toBe(true);
  });

  it("looks for a word in the whole list", async () => {
    show();
    await userEvent.type(await screen.findByRole("searchbox", { name: search }), "holder");
    await asks("q=holder");
  });
});

describe("the reader's own advances, above the list", () => {
  it("each opens its page, like a row below it", async () => {
    renderScreen(<><RegiePage /><Where /></>, { path: "/payments/advances", routes: { ...LISTS[1].routes, "/regie/mine": [{ ...ADVANCE, regie_advance_id: "r-9", doc_number: "AV-2027-0009" }] } });
    await userEvent.click(await screen.findByRole("button", { name: /AV-2027-0009/ }));
    expect(where()).toBe("/payments/advances/r-9");
  });
});

describe("the lines of a request on a computer", () => {
  it("names the budget under what is left of it, so that the receipt tick is not pushed off the screen", () => {
    const line = { costing_line_id: "l-1", label: "Terminal handling", qty: 2, unit_cost: 15000, vat_percent: 0, is_disbursement: false, justification_required: true, picked: true, budget: 60000, remaining: 40000 };
    renderScreen(<CashLineGrid lines={[line] as never} currency="XAF" readOnly={false} onChange={() => {}} />);
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent).filter(Boolean)).toEqual(["Charge", "Qty", "Unit cost (TTC)", "Available", "This request", "Remaining", "Receipt"]);
    expect(screen.getByText(/^of 60,000/).closest("td")).toHaveTextContent(/40,000/);
  });
});

describe("the lines of a request on a phone", () => {
  const line = { costing_line_id: "l-1", label: "Terminal handling", qty: 2, unit_cost: 15000, vat_percent: 0, is_disbursement: false, justification_required: true, picked: true, budget: 60000, remaining: 40000 };
  const show = (readOnly: boolean, onChange = () => {}) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    return renderScreen(<CashLineGrid lines={[line] as never} currency="XAF" readOnly={readOnly} onChange={onChange} />);
  };

  it("is a card: no table to push sideways, every box, amount and tick in view", async () => {
    try {
      const change = vi.fn();
      show(false, change);
      const card = within(screen.getByRole("listitem"));
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(card.getByRole("spinbutton", { name: /Quantity/ })).toHaveValue(2);
      expect(card.getByRole("spinbutton", { name: /Unit cost/ })).toHaveValue(15000);
      const facts = card.getAllByRole("term").map((t) => `${t.textContent}: ${t.nextElementSibling?.textContent?.replace(/\s/g, " ")}`);
      expect(facts).toEqual(["Budget: 60,000 XAF", "Available: 40,000 XAF", "This request: 30,000 XAF", "Remaining: 10,000 XAF"]);
      await userEvent.click(card.getByRole("checkbox", { name: "A receipt must come back for this line" }));
      expect(change).toHaveBeenCalledWith([expect.objectContaining({ justification_required: false })]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("locked, it shows the quantity and the price among its figures", () => {
    try {
      show(true);
      expect(screen.getAllByRole("term").map((t) => t.textContent)).toEqual(["Qty", "Unit cost (TTC)", "Budget", "Available", "This request", "Remaining"]);
      expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
