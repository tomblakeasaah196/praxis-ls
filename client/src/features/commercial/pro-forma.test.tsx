/**
 * The pro forma of an accepted quotation, on screen (BIL-01): the button the
 * quotation gets once the client has said yes, the deposit it asks for, and the
 * paper it opens, where the deposit is changed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { depositAsked } from "@shared";
import { choose, optionsOf } from "@/test/choose";
import { apiClientMock, authContextMock, fixtures, renderScreen } from "@/test/screen-harness";
import type { Quotation } from "@/lib/quotation-api";

const { askDeposit, getQuotation } = vi.hoisted(() => ({ askDeposit: vi.fn(), getQuotation: vi.fn() }));
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/quotation-api", async (actual) => ({ ...(await actual<typeof import("@/lib/quotation-api")>()), askDeposit, getQuotation }));

import { ProFormaDialog } from "./pro-forma-dialog";
import ProFormaSteps from "./pro-forma-steps";

const LINES = [
  { quotation_line_id: "l1", label: "Customs duties", qty: 1, unit_price: 8_000_000, is_disbursement: true, supplier_vat_amount: null },
  { quotation_line_id: "l2", label: "Clearance", qty: 1, unit_price: 2_000_000, is_disbursement: false, supplier_vat_amount: null },
];
const TOTAL = 10_385_000;
const quotation = (basis: "PERCENT" | "DISBURSEMENTS" | null = null, value: number | null = null, over: object = {}) =>
  ({
    quotation_id: "q1", status: "ACCEPTED", currency: "XAF", total_ttc: TOTAL, lines: LINES,
    deposit_asked: depositAsked.askedOn({ basis, value, total: TOTAL, lines: LINES }, 0), ...over,
  }) as unknown as Quotation;

/** The figures as they are read: grouped, whatever the space between the groups. */
const figure = (label: string) => screen.getByText(label).nextElementSibling?.textContent?.replace(/[^\dA-Za-z ]/g, "");

beforeEach(() => {
  fixtures.current = {};
  askDeposit.mockReset().mockImplementation(async () => quotation("PERCENT", 50));
  getQuotation.mockReset();
});

describe("the deposit to ask", () => {
  const onSaved = vi.fn();
  const open = (q = quotation()) => renderScreen(<ProFormaDialog open onClose={() => {}} q={q} opens onSaved={onSaved} />);
  const save = () => userEvent.click(screen.getByRole("button", { name: "Save and Open the Pro Forma" }));
  beforeEach(() => onSaved.mockReset());

  it("starts on To Be Discussed: no figure is asked that nobody picked", async () => {
    open();
    expect(figure("To Pay Now")).toBe("To be discussed");
    await save();
    expect(askDeposit).toHaveBeenCalledWith("q1", { basis: "TO_DISCUSS", value: null });
    expect(onSaved).toHaveBeenCalled();
  });

  it("shows what a percentage comes to, and what it leaves, while it is typed", async () => {
    open();
    choose(screen.getByLabelText("The Client Pays Now"), "PERCENT");
    await userEvent.type(screen.getByLabelText(/^Percentage/), "50");
    expect(figure("To Pay Now")).toBe("5192500 XAF");
    expect(figure("Left for the Final Invoice")).toBe("5192500 XAF");
    await save();
    expect(askDeposit).toHaveBeenCalledWith("q1", { basis: "PERCENT", value: 50 });
  });

  it("refuses beside the field, before anything is sent", async () => {
    open();
    choose(screen.getByLabelText("The Client Pays Now"), "PERCENT");
    await save();
    expect(screen.getByText("Enter a percentage from 1 to 100.")).toBeInTheDocument();
    choose(screen.getByLabelText("The Client Pays Now"), "AMOUNT");
    await userEvent.type(screen.getByLabelText(/^Amount/), "10385001");
    await save();
    expect(screen.getByText("The deposit cannot be more than the total of the quotation.")).toBeInTheDocument();
    expect(askDeposit).not.toHaveBeenCalled();
  });

  it("offers the disbursements only where there are some", () => {
    const { unmount } = open();
    choose(screen.getByLabelText("The Client Pays Now"), "DISBURSEMENTS");
    expect(figure("To Pay Now")).toBe("8000000 XAF");
    unmount();
    open(quotation(null, null, { lines: [LINES[1]] }));
    expect(optionsOf(screen.getByLabelText("The Client Pays Now"))).toEqual(["A Percentage of the Total", "An Amount", "The Full Total", "To Be Discussed"]);
  });
});

describe("beside the paper", () => {
  it("changes what is asked, and has the paper drawn again", async () => {
    getQuotation.mockResolvedValue(quotation("DISBURSEMENTS"));
    const onChanged = vi.fn();
    renderScreen(
      <ProFormaSteps id="q1" version={0} onChanged={onChanged}>
        {(own) => (
          <>
            {(own?.more || []).map((a) => a && <button key={a.label} onClick={a.onSelect}>{a.label}</button>)}
            {own?.windows}
          </>
        )}
      </ProFormaSteps>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Change the Deposit" }));
    const dialog = screen.getByRole("dialog", { name: "Deposit to Ask" });
    choose(within(dialog).getByLabelText("The Client Pays Now"), "TOTAL");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(askDeposit).toHaveBeenCalledWith("q1", { basis: "TOTAL", value: null });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});
