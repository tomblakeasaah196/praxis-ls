/**
 * Deposits asked for and received (BIL-01): Billing › Proformas & Deposits, the
 * papers it opens and what is done on them (APP-51), and what a client says they
 * paid on their portal.
 *
 * What each test guards: Finance and Sales both ask for a deposit, Finance alone
 * records the money; what is already known is never asked again; and the money
 * always names the deposit invoice it pays.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import * as React from "react";
import { DocumentPage } from "@/components/document-view";
import { rowOffers } from "@/test/register-row";
import { choose, optionsOf, untilOffered, valuesOf } from "@/test/choose";
import { apiError, fixtures, pageOf, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { ApiError } from "@/lib/api-client";
import type { NavAccess } from "@/lib/nav-access";
import type { DepositRow, DepositStanding } from "@/lib/deposit-invoice-api";
import { ProformasPage } from "./proformas";
import { PaymentProofQueue } from "@/features/portal/client-portal-staff";

const id = (n: string) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`;
const ENTITY = id("a");
const CLIENT = id("b");
const FILE = id("c");
const QUOTE = id("d");
const DI = id("e");
const OLD = id("9");
const PAID_ON = id("8");
const BANK = id("f");
const MOMO = id("7");
const PROOF = id("6");

const h = vi.hoisted(() => ({ issue: vi.fn(), cancel: vi.fn(), pay: vi.fn(), refund: vi.fn(), go: vi.fn() }));

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/deposit-invoice-api", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  issueDepositInvoice: h.issue,
  cancelDepositInvoice: h.cancel,
}));
vi.mock("@/lib/finance-api", async (original) => ({ ...(await original<Record<string, unknown>>()), payAdvance: h.pay }));
vi.mock("@/lib/costing-api", async (original) => ({ ...(await original<Record<string, unknown>>()), requestPayment: h.refund }));
vi.mock("react-router-dom", async (original) => ({ ...(await original<Record<string, unknown>>()), useNavigate: () => h.go }));

const row = (over: Partial<DepositRow>): DepositRow => ({
  kind: "DEPOSIT_INVOICE", id: DI, doc_number: "DEMO-DI-2026-001", client_id: CLIENT, client_name: "Example Trading", dossier_id: FILE,
  dossier_ref: "DEMO-SFI-2026-0007", quotation_id: QUOTE, amount: 5000000, received: 0, applied: 0, refunded: 0, left_to_deduct: 0, kept_for_refund: 0, refundable: [], vat_amount: 0, issued_on: "2026-12-20",
  received_on: null, advance_ids: [], status: "UNPAID", cancel_reason: null, ...over,
});
const older = row({ kind: "ADVANCE", id: OLD, doc_number: "DEMO-PRO-2026-00004", amount: 300000, received: 300000, applied: 100000, left_to_deduct: 200000, status: "PAID", advance_ids: [OLD], issued_on: "2026-11-02" });

const file = { dossier_id: FILE, ref: "DEMO-SFI-2026-0007", client_id: CLIENT, client_name: "Example Trading", entity_id: ENTITY };
const invoice = {
  deposit_invoice_id: DI, doc_number: "DEMO-DI-2026-001", entity_id: ENTITY, client_id: CLIENT, client_name: "Example Trading",
  dossier_id: FILE, dossier_ref: "DEMO-SFI-2026-0007", amount: 5000000, received: 0, status: "UNPAID", payments: [],
};
const ROUTES: Record<string, RouteFixture> = {
  "/entities": [{ entity_id: ENTITY, legal_name: "Demo Freight SARL", code: "DEMO" }],
  "/clients": [{ client_id: CLIENT, name: "Example Trading", code: "EX" }],
  "/treasury-accounts": [
    { treasury_account_id: BANK, entity_id: ENTITY, label: "Main bank", kind: "BANK", currency: "XAF", coa_code: "5211", is_primary: true, is_active: true },
    { treasury_account_id: MOMO, entity_id: ENTITY, label: "Mobile money", kind: "MOMO", currency: "XAF", coa_code: "5521", is_primary: false, is_active: true },
  ],
  "/operations": [file],
  [`/operations/${FILE}`]: file,
  "/deposit-invoices": [row({}), older],
  "/deposit-invoices/totals": { unpaid_count: 1, unpaid_amount: 5000000, held_amount: 200000, kept_amount: 0 },
  "/deposit-invoices/covers": { counted: false, disbursement: 4000000, service: 1000000, vat: 0, beyond: 0 },
  [`/deposit-invoices/${DI}`]: invoice,
  "/proformas/deposit-cover": { counted: false },
  "/quotations/pro-formas": [
    {
      quotation_id: QUOTE, doc_number: "DEMO-QT-2026-0031", client_name: "Example Trading", dossier_id: FILE, dossier_ref: "DEMO-SFI-2026-0007", currency: "XAF",
      total_ttc: 10385000, answered_at: "2026-12-18T09:00:00Z", deposit_asked: { basis: "PERCENT", percent: 50, amount: 5192500 }, deposit_invoices: [],
    },
    {
      quotation_id: id("5"), doc_number: "DEMO-QT-2026-0032", client_name: "Example Trading", dossier_id: null, dossier_ref: null, currency: "XAF",
      total_ttc: 200000, answered_at: "2026-12-19T09:00:00Z", deposit_asked: { basis: "TBD", percent: null, amount: null }, deposit_invoices: [],
    },
  ],
  "/portal/payment-proofs": [
    {
      payment_proof_id: PROOF, client_id: CLIENT, client_name: "Example Trading", dossier_id: FILE, amount: 5000000, currency: "XAF", method: "MOBILE_MONEY",
      provider: "MTN", paid_on: "2026-12-22", reference: "MM-4471", note: null, review_note: null, status: "SUBMITTED", has_file: false, allocations: [],
      submitted_by_name: null, submitted_by_email: null,
    },
  ],
};

const allowed = (modules: Record<string, string[]>) =>
  ({ modules: Object.keys(modules), groups: [], byGroup: {}, isCeo: false, version: "v", actions: modules }) as unknown as NavAccess;
const ALL = ["view", "create", "edit", "approve"];
const FINANCE = allowed({ "MOD-50": ALL, "MOD-52": ALL, "MOD-88": ALL });
const SALES = allowed({ "MOD-27": ALL });

const show = (ui: React.ReactElement, access: NavAccess, routes = ROUTES, path = "/billing/proformas") =>
  renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      {ui}
    </ShellContext.Provider>,
    { routes, path },
  );
/** The page of a deposit invoice, or of the receipt of a deposit: its paper. */
const paper = (access: NavAccess, over: Partial<DepositStanding> = {}, { type = "DEPOSIT_INVOICE", of = DI, routes = {} as Record<string, RouteFixture>, history = [] as object[] } = {}) =>
  renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      <DocumentPage />
    </ShellContext.Provider>,
    {
      path: `/documents/${type}/${of}`, pattern: "/documents/:docType/:id",
      routes: {
        ...ROUTES,
        [`/document-templates/${type}/${of}/view`]: {
          doc_type: type, record_id: of, ref: `${type.toLowerCase()}:${of}`, record: null, title: { en: type === "DEPOSIT_INVOICE" ? "Deposit invoice" : "Advance receipt", fr: "" }, number: "DEMO-DI-2026-001",
          status: over.status ?? "UNPAID", language: "en", language_fixed: false, party: "Example Trading", facts: [], filename: "x.pdf", signed_copy_id: null, module_key: "MOD-50", also_module_keys: type === "DEPOSIT_INVOICE" ? ["MOD-27"] : [], signing: null, history,
        },
        [`/deposit-invoices/${DI}/standing`]: { ...row({}), payments: [], ...over },
        [`/deposit-invoices/${of}/standing`]: { ...row({}), payments: [], ...over },
        ...routes,
      },
    },
  );
/** The page of the pro forma of a quotation on a file. */
const proForma = (access: NavAccess, routes: Record<string, RouteFixture> = {}) =>
  paper(access, {}, {
    type: "PRO_FORMA", of: QUOTE,
    routes: {
      [`/quotations/${QUOTE}`]: { quotation_id: QUOTE, status: "ACCEPTED", currency: "XAF", total_ttc: 10385000, lines: [], dossier_id: FILE, deposit_asked: { basis: "PERCENT", percent: 50, amount: 5192500 } },
      ...routes,
    },
  });
const press = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(await screen.findByRole("button", { name }));
const dots = async (user: ReturnType<typeof userEvent.setup>) => {
  await press(user, "Document actions");
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
};
const pick = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await dots(user);
  await user.click(screen.getByRole("menuitem", { name }));
};
const dialog = () => screen.findByRole("dialog");
/** The list is drawn as a table and as phone cards; a test reads the table. */
const rowOf = async (words: string) => (await within(await screen.findByRole("table")).findByText(words)).closest("tr") as HTMLElement;

// A paper's page loads the steps of its kind when it opens. Loaded here, so no
// test waits on the machine to compile them.
beforeAll(async () => {
  await Promise.all([import("./deposit-steps"), import("./deposit-standing"), import("@/features/commercial/pro-forma-steps")]);
}, 60_000);

beforeEach(() => {
  vi.clearAllMocks();
  fixtures.current = { routes: ROUTES };
  h.issue.mockResolvedValue({ deposit_invoice_id: DI, doc_number: "DEMO-DI-2026-001" });
  h.cancel.mockResolvedValue({});
  h.pay.mockResolvedValue({});
});

describe("the register of deposits", () => {
  it("lists what was asked for and what was received before there were deposit invoices, with what is still held", async () => {
    const { container } = show(<ProformasPage />, FINANCE);
    const asked = await rowOf("DEMO-DI-2026-001");
    expect(asked).toHaveTextContent("Unpaid");
    const before = await rowOf("DEMO-PRO-2026-00004");
    expect(before).toHaveTextContent("Paid");
    expect(before).toHaveTextContent(/200[,\s]000/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("offers Finance the money, and Sales the asking only", async () => {
    const finance = show(<ProformasPage />, FINANCE);
    await rowOf("DEMO-DI-2026-001");
    expect(screen.getByRole("button", { name: "Record a Deposit Received" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Proformas and deposits view" })).toBeNull();
    finance.unmount();

    show(<ProformasPage />, SALES);
    await rowOf("DEMO-DI-2026-001");
    expect(screen.getByRole("button", { name: "Ask for a Deposit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record a Deposit Received" })).toBeNull();
    expect(screen.getByText("Pro Formas")).toBeInTheDocument();
  });

  it("a row carries no button, and opens the paper: the deposit invoice, or the receipt of an older one", async () => {
    const user = userEvent.setup();
    show(<ProformasPage />, FINANCE);
    const asked = await rowOffers("DEMO-DI-2026-001");
    const before = await rowOffers("DEMO-PRO-2026-00004");
    expect([asked.buttons, before.buttons]).toEqual([[], []]);
    await user.click(asked.open);
    expect(h.go).toHaveBeenLastCalledWith(`/documents/DEPOSIT_INVOICE/${DI}`);
    await user.click(before.open);
    expect(h.go).toHaveBeenLastCalledWith(`/documents/PROFORMA_ADVANCE/${OLD}`);
  });

  it("sends its filter and the row a link names to the server", async () => {
    const list = vi.fn((_path: string) => [row({})]);
    show(<ProformasPage />, FINANCE, { ...ROUTES, "/deposit-invoices": list }, `/billing/proformas?focus=${DI}`);
    await rowOf("DEMO-DI-2026-001");
    expect(list.mock.calls.some(([p]) => p.includes(`focus=${DI}`))).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: /^Unpaid: / }));
    await waitFor(() => expect(list.mock.calls.some(([p]) => p.includes("status=UNPAID"))).toBe(true));
  });

  it("counts every status over all the pages", async () => {
    show(<ProformasPage />, FINANCE, { ...ROUTES, "/deposit-invoices": pageOf([row({})], { all: 41, unpaid: 12, part_paid: 3, paid: 25, cancelled: 1 }) });
    await rowOf("DEMO-DI-2026-001");
    for (const name of ["All Deposits: 41", "Unpaid: 12", "Part paid: 3", "Paid: 25", "Cancelled: 1"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
  });
});

describe("the pro formas", () => {
  it("lists every accepted quotation with what it asks for, and a row opens its pro forma", async () => {
    const { container } = show(<ProformasPage />, SALES, ROUTES, "/billing/proformas?view=pro-formas");
    const one = await rowOf("DEMO-QT-2026-0031");
    expect(one).toHaveTextContent(/5[,\s]192[,\s]500/);
    const two = await rowOf("DEMO-QT-2026-0032");
    expect(two).toHaveTextContent("To be discussed");
    expect(two).toHaveTextContent("No file yet");
    expect((await rowOffers("DEMO-QT-2026-0032")).buttons).toEqual([]);
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.setup().click((await rowOffers("DEMO-QT-2026-0031")).open);
    expect(h.go).toHaveBeenCalledWith(`/documents/PRO_FORMA/${QUOTE}`);
  });

  it("says where each deposit stands, and a total shows only those", async () => {
    const row = (n: string, state: string) => ({
      quotation_id: id(n), doc_number: `DEMO-QT-2026-004${n}`, client_name: "Example Trading", dossier_id: null, dossier_ref: null, currency: "XAF",
      total_ttc: 200000, answered_at: "2026-12-19T09:00:00Z", deposit_asked: { basis: "TBD", percent: null, amount: null }, deposit_state: state, deposit_invoices: [],
    });
    const asked: string[] = [];
    const list = (path: string) => {
      asked.push(path);
      return pageOf([row("1", "TO_ASK"), row("2", "WAITING"), row("3", "PAID")], { all: 9, to_ask: 4, waiting: 3, paid: 2 });
    };
    show(<ProformasPage />, SALES, { ...ROUTES, "/quotations/pro-formas": list }, "/billing/proformas?view=pro-formas");
    expect(await rowOf("DEMO-QT-2026-0041")).toHaveTextContent("No Deposit Asked");
    expect(await rowOf("DEMO-QT-2026-0042")).toHaveTextContent("Waiting for Payment");
    expect(await rowOf("DEMO-QT-2026-0043")).toHaveTextContent("Deposit Paid");
    for (const name of ["All Pro Formas: 9", "No Deposit Asked: 4", "Deposit Paid: 2"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Waiting for Payment: 3" }));
    await waitFor(() => expect(asked.some((p) => p.includes("status=WAITING"))).toBe(true));
    expect(screen.getByRole("button", { name: "Waiting for Payment: 3" })).toHaveAttribute("aria-pressed", "true");
  });

  it("starts the window with the file and the figure the pro forma asks for", async () => {
    const user = userEvent.setup();
    proForma(SALES, { "/deposit-invoices": [] });
    await press(user, "Ask for a Deposit");
    const box = await dialog();
    expect(within(box).getByLabelText(/^Amount \(XAF\)/)).toHaveValue("5,192,500");
    expect(await within(box).findByText("Services (TTC)")).toBeInTheDocument();

    await user.click(within(box).getByRole("button", { name: "Make the Deposit Invoice" }));
    await waitFor(() => expect(h.issue).toHaveBeenCalledTimes(1));
    expect(h.issue.mock.calls[0][0]).toMatchObject({ dossier_id: FILE, quotation_id: QUOTE, entity_id: null, amount: 5192500 });
    // It opens the paper, where it is read and sent.
    expect(h.go).toHaveBeenCalledWith(`/documents/DEPOSIT_INVOICE/${DI}`);
  });
});

describe("asking for a deposit", () => {
  it("says what is missing instead of sending it", async () => {
    const user = userEvent.setup();
    show(<ProformasPage />, SALES);
    await rowOf("DEMO-DI-2026-001");
    await user.click(screen.getByRole("button", { name: "Ask for a Deposit" }));
    const box = await dialog();
    await user.click(within(box).getByRole("button", { name: "Make the Deposit Invoice" }));
    expect(await within(box).findByText("Enter the amount to ask for.")).toBeInTheDocument();
    expect(h.issue).not.toHaveBeenCalled();
  });

  it("says a deposit of the file is not paid yet, before a second is asked for", async () => {
    const user = userEvent.setup();
    proForma(SALES);
    // Asked once already: a second one is behind the dots.
    await pick(user, "Ask for a Deposit");
    const box = await dialog();
    expect(await within(box).findByText("This file has a deposit that is not paid yet")).toBeInTheDocument();
    expect(within(box).getByText("DEMO-DI-2026-001")).toBeInTheDocument();
  });

  it("asks for the company only when the file names none", async () => {
    const user = userEvent.setup();
    const nameless = { ...file, entity_id: null };
    const routes = {
      "/deposit-invoices": [], "/operations": [nameless], [`/operations/${FILE}`]: nameless,
      "/entities": [{ entity_id: ENTITY, legal_name: "Demo Freight SARL", code: "DEMO" }, { entity_id: id("4"), legal_name: "Demo Transit SARL", code: "DEMT" }],
    };
    proForma(SALES, routes);
    await press(user, "Ask for a Deposit");
    const box = await dialog();
    const company = await within(box).findByRole("combobox", { name: /^Entity/ });
    await user.click(within(box).getByRole("button", { name: "Make the Deposit Invoice" }));
    expect(await within(box).findByText("Choose the company.")).toBeInTheDocument();
    expect(h.issue).not.toHaveBeenCalled();
    await untilOffered(company, ENTITY);
    choose(company, ENTITY);
    await user.click(within(box).getByRole("button", { name: "Make the Deposit Invoice" }));
    await waitFor(() => expect(h.issue).toHaveBeenCalledTimes(1));
    expect(h.issue.mock.calls[0][0]).toMatchObject({ entity_id: ENTITY });
  });
});

describe("a file with no accepted quotation, for a company that counts VAT on its deposits (INV-44)", () => {
  /** As the server answers: refused until somebody says what pays disbursements. */
  const reading = vi.fn((path: string) => {
    const said = new URLSearchParams(path.split("?")[1]).get("disbursement_part");
    if (said === null) throw new ApiError("QUOTATION_REQUIRED", "This file has no accepted quotation to read the VAT of this deposit on.", 422);
    return { counted: true, disbursement: Number(said), service: 1292500 - Number(said), vat: 192500, beyond: 0 };
  });
  const PART = /^Part for Disbursements \(XAF\)/;
  beforeEach(() => {
    reading.mockClear();
  });

  it("asks what part pays disbursements before the deposit invoice is made", async () => {
    const user = userEvent.setup();
    proForma(SALES, { "/deposit-invoices": [], "/deposit-invoices/covers": reading });
    await press(user, "Ask for a Deposit");
    const box = await dialog();
    const part = await within(box).findByLabelText(PART);
    await user.click(within(box).getByRole("button", { name: "Make the Deposit Invoice" }));
    expect(await within(box).findByText("Say how much of it pays disbursements, or 0.")).toBeInTheDocument();
    expect(h.issue).not.toHaveBeenCalled();
    await user.type(part, "100000");
    expect((await within(box).findByText("Disbursements")).nextElementSibling).toHaveTextContent(/100[,\s]000/);
    expect(await axe(box)).toHaveNoViolations();
    await user.click(within(box).getByRole("button", { name: "Make the Deposit Invoice" }));
    await waitFor(() => expect(h.issue).toHaveBeenCalledTimes(1));
    expect(h.issue.mock.calls[0][0]).toMatchObject({ dossier_id: FILE, disbursement_part: 100000 });
    // The quotation it is asked on is read first, not the file's last one.
    expect(reading.mock.calls.every(([path]) => path.includes(`quotation_id=${QUOTE}`))).toBe(true);
  });

  it("asks it when the money is recorded, and 0 is an answer", async () => {
    const user = userEvent.setup();
    paper(FINANCE, {}, { routes: { "/proformas/deposit-cover": reading } });
    await press(user, "Record Money");
    const box = await dialog();
    const part = await within(box).findByLabelText(PART);
    await user.type(within(box).getByLabelText(/^Source Document Ref/), "VIR-0095");
    const save = within(box).getByRole("button", { name: "Record a Deposit Received" });
    expect(save).toBeDisabled();
    await user.type(part, "0");
    expect((await within(box).findByText("VAT")).nextElementSibling).toHaveTextContent(/192[,\s]500/);
    await user.click(save);
    await waitFor(() => expect(h.pay).toHaveBeenCalledTimes(1));
    expect(h.pay.mock.calls[0][0]).toMatchObject({ deposit_invoice_id: DI, disbursement_part: 0 });
    // The paper the money comes on is read: its own part is paid first.
    expect(reading.mock.calls.every(([path]) => path.includes(`deposit_invoice_id=${DI}`))).toBe(true);
  });
});

describe("the money", () => {
  it("opened from a deposit invoice, it knows the file, the client, the company and what is left", async () => {
    const user = userEvent.setup();
    const part = row({ received: 2000000, status: "PART_PAID" });
    paper(FINANCE, part, { routes: { "/deposit-invoices": [part], [`/deposit-invoices/${DI}`]: { ...invoice, received: 2000000, status: "PART_PAID" } } });
    await press(user, "Record Money");
    const box = await dialog();
    await waitFor(() => expect(within(box).getByLabelText(/^Amount/)).toHaveValue("3,000,000"));
    expect(within(box).getByText(/3[,\s]000[,\s]000.* is left to receive on it\./)).toBeInTheDocument();
    await user.type(within(box).getByLabelText(/^Source Document Ref/), "VIR-0092");
    await user.click(within(box).getByRole("button", { name: "Record a Deposit Received" }));
    await waitFor(() => expect(h.pay).toHaveBeenCalledTimes(1));
    expect(h.pay.mock.calls[0][0]).toMatchObject({
      entity_id: ENTITY, client_id: CLIENT, dossier_id: FILE, deposit_invoice_id: DI, amount: 3000000, treasury_coa: "5211", source_doc_ref: "VIR-0092",
    });
    expect(h.pay.mock.calls[0][0]).not.toHaveProperty("payment_proof_id");
  });

  it("may be for a new deposit invoice, made for what came", async () => {
    const user = userEvent.setup();
    paper(FINANCE);
    await press(user, "Record Money");
    const box = await dialog();
    const which = await within(box).findByRole("combobox", { name: /^Deposit Invoice/ });
    await untilOffered(which, DI);
    expect(valuesOf(which)).toEqual(["", DI]);
    expect(optionsOf(which)[0]).toBe("A new one, made now");
    choose(which, "");
    await waitFor(() => expect(within(box).getByLabelText(/^Amount/)).toHaveValue(""));
    await user.type(within(box).getByLabelText(/^Amount/), "750000");
    await user.type(within(box).getByLabelText(/^Source Document Ref/), "VIR-0093");
    await user.click(within(box).getByRole("button", { name: "Record a Deposit Received" }));
    await waitFor(() => expect(h.pay).toHaveBeenCalledTimes(1));
    expect(h.pay.mock.calls[0][0]).toMatchObject({ amount: 750000 });
    expect(h.pay.mock.calls[0][0]).not.toHaveProperty("deposit_invoice_id");
  });
});

describe("more than the deposit invoice asks for (INV-36)", () => {
  const over = () => new ApiError("DEPOSIT_ABOVE_ASKED", "refused", 409, { doc_number: "DEMO-DI-2026-001", asked: 5000000, left: 5000000, amount: 10385000, over: 5385000 } as never);
  const recording = async (user: ReturnType<typeof userEvent.setup>) => {
    paper(FINANCE);
    await press(user, "Record Money");
    const box = await dialog();
    await waitFor(() => expect(within(box).getByLabelText(/^Amount/)).toHaveValue("5,000,000"));
    await user.clear(within(box).getByLabelText(/^Amount/));
    await user.type(within(box).getByLabelText(/^Amount/), "10385000");
    await user.type(within(box).getByLabelText(/^Source Document Ref/), "VIR-0094");
    await user.click(within(box).getByRole("button", { name: "Record a Deposit Received" }));
  };

  it("says how much is over and asks, and records it once somebody says yes", async () => {
    const user = userEvent.setup();
    h.pay.mockRejectedValueOnce(over());
    await recording(user);
    expect(await screen.findByText(/^Record 5[,\s]385[,\s]000 .*more than it asks for\?$/)).toBeInTheDocument();
    expect(h.pay).toHaveBeenCalledTimes(1);
    expect(h.pay.mock.calls[0][0]).not.toHaveProperty("accept_over");
    await user.click(screen.getByRole("button", { name: "Record It All" }));
    await waitFor(() => expect(h.pay).toHaveBeenCalledTimes(2));
    expect(h.pay.mock.calls[1][0]).toMatchObject({ amount: 10385000, accept_over: true });
  });

  it("records nothing when the amount was wrong, and keeps the window open", async () => {
    const user = userEvent.setup();
    h.pay.mockRejectedValueOnce(over());
    await recording(user);
    await user.click(await screen.findByRole("button", { name: "Change the Amount" }));
    expect(h.pay).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/^Amount/)).toHaveValue("10,385,000");
    expect(screen.getByRole("button", { name: "Record a Deposit Received" })).toBeEnabled();
  });

  it("says which invoice took it off when it came after the invoice (INV-31)", async () => {
    const user = userEvent.setup();
    h.pay.mockResolvedValue({ used: [{ invoice_id: id("4"), doc_number: "DEMO-INV-2026-0007", amount: 9000000 }] });
    await recording(user);
    expect(await screen.findByText(/^9[,\s]000[,\s]000 .*was taken off invoice DEMO-INV-2026-0007\.$/)).toBeInTheDocument();
  });
});

describe("a refund asked for, and not paid yet (INV-56)", () => {
  // 2,000,000 held, 1,500,000 of it kept for the refund: the screen said all of it could still be deducted.
  it("is no longer said to be left to deduct, on its line and in the total", async () => {
    const kept = row({ received: 2000000, amount: 2000000, status: "PAID", advance_ids: [PAID_ON], left_to_deduct: 500000, kept_for_refund: 1500000 });
    show(<ProformasPage />, FINANCE, { ...ROUTES, "/deposit-invoices": [kept], "/deposit-invoices/totals": { unpaid_count: 0, unpaid_amount: 0, held_amount: 500000, kept_amount: 1500000 } });
    const line = await rowOf("DEMO-DI-2026-001");
    expect(within(line).getByText("500,000 XAF")).toBeInTheDocument();
    expect(within(line).getByText("1,500,000 XAF kept for a refund")).toBeInTheDocument();
    expect(screen.getAllByText("Left to Deduct").length).toBeGreaterThan(1);
    // The line on the table, the same on its phone card, and the total above.
    await waitFor(() => expect(screen.getAllByText("1,500,000 XAF kept for a refund")).toHaveLength(3));
  });
});

describe("a deposit given back (INV-29)", () => {
  const unused = row({ received: 5000000, applied: 3000000, status: "PAID", advance_ids: [PAID_ON], refundable: [{ advance_id: PAID_ON, number: "DEMO-PRO-2026-00009", left: 2000000 }] });

  it("asks Finance for what no invoice used, and never for more", async () => {
    const user = userEvent.setup();
    h.refund.mockResolvedValue({ doc_number: "DEMO-PR-2026-0003" });
    paper(FINANCE, unused);
    await pick(user, "Give a Deposit Back");
    const box = await dialog();
    const amount = within(box).getByLabelText(/^Amount/);
    expect(amount).toHaveValue("2,000,000");
    expect(await axe(box)).toHaveNoViolations();
    await user.clear(amount);
    await user.type(amount, "2500000");
    await user.click(within(box).getByRole("button", { name: "Request Refund" }));
    expect(await within(box).findByText(/^Only 2[,\s]000[,\s]000.* is left of this deposit\.$/)).toBeInTheDocument();
    expect(h.refund).not.toHaveBeenCalled();
    await user.clear(amount);
    await user.type(amount, "2000000");
    await user.click(within(box).getByRole("button", { name: "Request Refund" }));
    await waitFor(() => expect(h.refund).toHaveBeenCalledWith({ source_kind: "DEPOSIT_REFUND", source_id: PAID_ON, amount: 2000000 }));
  });

  it("is offered to Finance only, and only where something is left", async () => {
    const user = userEvent.setup();
    const sales = paper(SALES, unused);
    expect(await screen.findByText("Where It Stands")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Document actions" })).toBeNull();
    sales.unmount();
    paper(FINANCE);
    expect(await dots(user)).toEqual(["Cancel the Deposit Invoice"]);
  });

  it("the receipt of a payment gives back its own money alone, and leads to its deposit invoice", async () => {
    const user = userEvent.setup();
    const both = { ...unused, advance_ids: [PAID_ON, OLD], refundable: [{ advance_id: OLD, number: "DEMO-PRO-2026-00008", left: 900000 }, ...unused.refundable] };
    paper(FINANCE, both, { type: "PROFORMA_ADVANCE", of: PAID_ON });
    expect(await screen.findByRole("link", { name: "DEMO-DI-2026-001" })).toHaveAttribute("href", `/documents/DEPOSIT_INVOICE/${DI}`);
    // The money and the cancelling belong to the deposit invoice.
    expect(await dots(user)).toEqual(["Give a Deposit Back"]);
    await user.click(screen.getByRole("menuitem", { name: "Give a Deposit Back" }));
    const box = await dialog();
    expect(within(box).queryByLabelText("Payment to Give Back")).toBeNull();
    expect(within(box).getByLabelText(/^Amount/)).toHaveValue("2,000,000");
  });
});

describe("on the deposit invoice's own page", () => {
  it("cancels one nobody paid, with a reason, and is read again", async () => {
    const user = userEvent.setup();
    const reads = vi.fn();
    paper(FINANCE, {}, { routes: { [`/deposit-invoices/${DI}/standing`]: () => (reads(), { ...row({}), payments: [] }) } });
    expect(await screen.findByRole("button", { name: "Record Money" })).toBeInTheDocument();
    await pick(user, "Cancel the Deposit Invoice");
    const box = await dialog();
    expect(within(box).getByRole("button", { name: "Cancel the Deposit Invoice" })).toBeDisabled();
    await user.type(within(box).getByRole("textbox"), "The client chose another date.");
    const before = reads.mock.calls.length;
    await user.click(within(box).getByRole("button", { name: "Cancel the Deposit Invoice" }));
    await waitFor(() => expect(h.cancel).toHaveBeenCalledWith(DI, "The client chose another date."));
    await waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(before));
  });

  it("is sent first, by whoever may write, and its money is recorded after", async () => {
    const user = userEvent.setup();
    const mailer = allowed({ "MOD-50": ALL, "MOD-72": ALL });
    const first = paper(mailer);
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(await dots(user)).toEqual(["Record Money", "Cancel the Deposit Invoice"]);
    first.unmount();
    paper(mailer, {}, { history: [{ at: "2026-12-21T09:00:00Z", kind: "emailed", who: "client@example.com", status: "SENT" }] });
    expect(await screen.findByRole("button", { name: "Record Money" })).toBeInTheDocument();
    expect(await dots(user)).toEqual(["Send Again", "Cancel the Deposit Invoice"]);
  });

  it("paid, it offers neither, says what is left of it and links its receipt", async () => {
    const { container } = paper(FINANCE, {
      received: 5000000, applied: 3000000, left_to_deduct: 2000000, status: "PAID",
      payments: [{ advance_id: PAID_ON, number: "DEMO-PRO-2026-00009", received_on: "2026-12-22", amount: 5000000 }],
    });
    expect(await screen.findByRole("link", { name: "Receipt DEMO-PRO-2026-00009" })).toHaveAttribute("href", `/documents/PROFORMA_ADVANCE/${PAID_ON}`);
    expect(screen.getByText("Left to Deduct").nextElementSibling).toHaveTextContent(/2[,\s]000[,\s]000/);
    expect(screen.queryByRole("button", { name: "Record Money" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Document actions" })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("when what its kind adds cannot be read", () => {
  const down = apiError(503, "The deposits are being updated.");
  const mailer = allowed({ "MOD-27": ALL, "MOD-50": ALL, "MOD-72": ALL });

  it("a deposit invoice keeps the buttons of every paper, says so, and is read again on request", async () => {
    const user = userEvent.setup();
    let broken = true;
    const standing = () => (broken ? down : { ...row({}), payments: [] });
    const { container } = paper(mailer, {}, { routes: { [`/deposit-invoices/${DI}/standing`]: standing as RouteFixture } });
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.getByText("Some Buttons Are Missing").closest("[role=status]")).toHaveTextContent("The deposits are being updated.");
    expect(screen.queryByRole("button", { name: "Document actions" })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
    broken = false;
    await press(user, "Try Again");
    expect(await dots(user)).toEqual(["Record Money", "Cancel the Deposit Invoice"]);
    expect(screen.queryByText("Some Buttons Are Missing")).toBeNull();
  });

  it.each([
    ["the quotation", `/quotations/${QUOTE}`],
    ["its deposits", "/deposit-invoices"],
  ])("a pro forma does too, when %s fails", async (_what, path) => {
    proForma(mailer, { [path]: down });
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.getByText("Some Buttons Are Missing").closest("[role=status]")).toHaveTextContent("The deposits are being updated.");
  });
});

describe("what a client says they paid", () => {
  it("opens the window filled with it, and recording it confirms it", async () => {
    const user = userEvent.setup();
    show(<PaymentProofQueue />, allowed({ "MOD-50": ALL, "MOD-52": ALL, "MOD-88": ALL, "MOD-81": ALL }));
    await user.click(await screen.findByRole("button", { name: "Record as a Deposit" }));
    const box = await dialog();
    expect(await within(box).findByText("What the client says they paid")).toBeInTheDocument();
    await waitFor(() => expect(within(box).getByLabelText(/^Amount/)).toHaveValue("5,000,000"));
    expect(within(box).getByLabelText(/^Source Document Ref/)).toHaveValue("MM-4471");
    // The account is one of the kind they paid with, not the company's main bank.
    await waitFor(() => expect(within(box).getByRole("combobox", { name: /^Treasury Account/ })).toHaveTextContent("Mobile money"));
    await waitFor(() => expect(within(box).getByRole("combobox", { name: /^Deposit Invoice/ })).toHaveTextContent("DEMO-DI-2026-001"));
    await user.click(within(box).getByRole("button", { name: "Record a Deposit Received" }));
    await waitFor(() => expect(h.pay).toHaveBeenCalledTimes(1));
    expect(h.pay.mock.calls[0][0]).toMatchObject({
      payment_proof_id: PROOF, deposit_invoice_id: DI, client_id: CLIENT, dossier_id: FILE, amount: 5000000, treasury_coa: "5521", entry_date: "2026-12-22", source_doc_ref: "MM-4471",
    });
  });
});
