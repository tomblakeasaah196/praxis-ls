/**
 * A new invoice starts with what the client accepted (INV-63).
 *
 * Whoever keeps the invoices chose the file and was left with an empty form:
 * the filled one was behind the quotation's own menu, which they may not use.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import type { StoredInvoiceLine, ToBill } from "@/lib/finance-api";
import { AcceptedCharges } from "./accepted-charges";
import type { InvoiceLine } from "./invoice-lines";
import { blankInvLine } from "./shared";

const h = vi.hoisted(() => ({ offers: {} as Record<string, unknown>, asked: vi.fn() }));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/lib/finance-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  linesToBill: async (file: string, invoice?: string | null) => {
    h.asked(file, invoice);
    return h.offers[file];
  },
}));

const kept = (label: string, over: Partial<StoredInvoiceLine> = {}): StoredInvoiceLine => ({
  dictionary_item_id: `id-${label}`, label, qty: "2.000", unit_price: "1000.00", line_ht: "2000.00", is_disbursement: false, tax_code_id: "vat", ...over,
});
const offer = (lines: StoredInvoiceLine[], over: Partial<ToBill> = {}): ToBill => ({ quotation: { quotation_id: "q", doc_number: "QT-0042" }, lines, left_out: 0, ...over });
const typed: InvoiceLine = { ...blankInvLine(), dictionary_item_id: "mine", label: "Weekend release", amount: "35000" };

let now: InvoiceLine[];
let choose: (file: string) => void;
let change: (lines: InvoiceLine[]) => void;
function Form({ file, start, invoiceId }: { file: string; start: InvoiceLine[]; invoiceId?: string }) {
  const [dossierId, setDossierId] = React.useState(file);
  const [lines, setLines] = React.useState(start);
  now = lines;
  choose = setDossierId;
  change = setLines;
  return <AcceptedCharges dossierId={dossierId} invoiceId={invoiceId} lines={lines} setLines={setLines} />;
}
const show = (file: string, start: InvoiceLine[] = [blankInvLine()], invoiceId?: string) => renderScreen(<Form file={file} start={start} invoiceId={invoiceId} />);
const labels = () => now.map((l) => l.label);

beforeEach(() => {
  vi.clearAllMocks();
  h.offers = { one: offer([kept("Clearance"), kept("Port dues", { is_disbursement: true, supplier_vat_amount: "385" })]), two: offer([kept("Handling")]), none: offer([], { quotation: null }) };
});

describe("the lines a new invoice starts with", () => {
  it("are the ones the client accepted, once the file is chosen", async () => {
    show("");
    expect(h.asked).not.toHaveBeenCalled();
    act(() => choose("one"));
    expect(await screen.findByText("Filled with what the client accepted on QT-0042.")).toBeInTheDocument();
    expect(now).toEqual([
      expect.objectContaining({ dictionary_item_id: "id-Clearance", label: "Clearance", qty: "2", amount: "1000", tax_code_id: "vat" }),
      expect.objectContaining({ label: "Port dues", is_disbursement: true }),
    ]);
  });

  it("follow the file: another brings its own, and none leaves an empty form", async () => {
    show("one");
    await waitFor(() => expect(labels()).toEqual(["Clearance", "Port dues"]));
    act(() => choose("two"));
    await waitFor(() => expect(labels()).toEqual(["Handling"]));
    act(() => choose("none"));
    expect(await screen.findByText("The client has accepted no quotation on this file. Pick the charges below.")).toBeInTheDocument();
    expect(labels()).toEqual([""]);
    act(() => choose("one"));
    await waitFor(() => expect(labels()).toEqual(["Clearance", "Port dues"]));
    act(() => choose(""));
    await waitFor(() => expect(labels()).toEqual([""]));
  });

  it("never replace what somebody typed: they are asked, and theirs stays first", async () => {
    const user = userEvent.setup();
    show("one", [typed, blankInvLine()]);
    const add = await screen.findByRole("button", { name: "Add the Accepted Charges" });
    expect(labels()).toEqual(["Weekend release", ""]);
    await user.click(add);
    expect(labels()).toEqual(["Weekend release", "Clearance", "Port dues"]);
    expect(screen.queryByRole("button", { name: "Add the Accepted Charges" })).toBeNull();
  });

  it("stay as they were changed when the file changes", async () => {
    show("one");
    await waitFor(() => expect(labels()).toEqual(["Clearance", "Port dues"]));
    act(() => change([now[0]]));
    act(() => choose("two"));
    await waitFor(() => expect(h.asked).toHaveBeenCalledWith("two", null));
    await act(async () => {});
    expect(labels()).toEqual(["Clearance"]);
  });

  it("say what is billed already, and that nothing is left", async () => {
    h.offers.one = offer([kept("Clearance")], { left_out: 1 });
    h.offers.two = offer([], { left_out: 2 });
    show("one");
    expect(await screen.findByText(/Billed already and left out: 1\./)).toBeInTheDocument();
    act(() => choose("two"));
    expect(await screen.findByText("Everything the client accepted on QT-0042 is billed already.")).toBeInTheDocument();
    expect(labels()).toEqual([""]);
  });

  it("fill an empty draft being edited, and leave one with lines as it is", async () => {
    const empty = show("one", [blankInvLine()], "inv-1");
    await waitFor(() => expect(labels()).toEqual(["Clearance", "Port dues"]));
    expect(h.asked).toHaveBeenCalledWith("one", "inv-1");
    empty.unmount();
    show("one", [typed], "inv-1");
    await waitFor(() => expect(h.asked).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(labels()).toEqual(["Weekend release"]);
    expect(screen.queryByRole("button", { name: "Add the Accepted Charges" })).toBeNull();
  });
});
