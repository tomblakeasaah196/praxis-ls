/**
 * Billing for a client of several of our companies (POR-18): each invoice is
 * paid to the company that issued it.
 *
 * The REAL portal; only the network is faked. What is pinned: a block per
 * company in "How to pay", the account of the invoices picked in "I've paid", a
 * company with no account saying so instead of showing another's, one proof for
 * one company, and nothing of this on the screen of a client with one company.
 * Which account a company is paid into is the server's
 * (tests/unit/entity-primary-account).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import i18n from "@/lib/i18n";
import { BrandingProvider } from "@/app/branding";
import type { InvoiceSummary, PayTo, PayToCompany } from "@/lib/portal-api";
import { PortalApp } from "./portal-app";
import { en, fr } from "./portal-copy";

const ME = {
  portal_user: { portal_user_id: "u1", email: "marie@acme.cm", full_name: "Marie Nguema" },
  grants: {
    CLIENT: { allowed: true, client_id: "c1", expires_at: null, access_scope: "ALL", is_client_admin: true },
    AUDITOR: { allowed: false, client_id: null, expires_at: null },
  },
  company: { client_id: "c1", name: "Acme Trading", legal_name: null, language: "en" },
};
const HOME = {
  company: ME.company,
  scope: "ALL",
  shipments: { active_count: 0, items: [] },
  requests: { open_count: 0, in_review_count: 0, items: [] },
  billing: { totals: [], due_count: 0, overdue_count: 0, in_review_count: 0, next_due: null },
};

const invoice = (id: string, entity: string, currency: string, due: string): InvoiceSummary => ({
  invoice_id: id, doc_number: `FAC-${id}`, issued_on: "2026-12-01", payment_due_on: due, days_to_due: 20, currency,
  entity_id: entity, entity_name: `Company ${entity}`, total: 1000, paid: 0, in_review: 0, outstanding: 1000, state: "DUE",
  dossier_id: null, dossier_ref: null,
});
const account = (number: string, currency: string): PayTo => ({
  label: "Main", bank_name: `Bank of ${number}`, branch: null, account_number: number, iban: null, swift_bic: null, currency, holder_name: null,
});
const company = (entity: string, ...accounts: [string[], PayTo | null][]): PayToCompany => ({
  entity_id: entity, name: `Company ${entity}`, accounts: accounts.map(([currencies, a]) => ({ currencies, account: a })),
});
const NORTH = invoice("N1", "North", "EUR", "2027-01-20");
const NORTH2 = invoice("N2", "North", "EUR", "2027-01-25");
const SOUTH = invoice("S1", "South", "XAF", "2027-01-10");
const BOTH = [company("North", [["EUR"], account("NORTH-EUR", "EUR")]), company("South", [["XAF"], account("SOUTH-XAF", "XAF")])];

let page: { totals: []; proofs: []; invoices: InvoiceSummary[]; pay_to: PayToCompany[] };

async function mount(invoices: InvoiceSummary[], pay_to: PayToCompany[]) {
  page = { totals: [], proofs: [], invoices, pay_to };
  render(
    <BrandingProvider>
      <MemoryRouter initialEntries={["/portal/billing"]}>
        <Routes>
          <Route path="/portal/*" element={<PortalApp />} />
        </Routes>
      </MemoryRouter>
    </BrandingProvider>,
  );
  await waitFor(() => expect(screen.getByText(`FAC-${invoices[0].invoice_id}`)).toBeTruthy());
}
/** A label may be read in Title Case: compared without its capitals. */
const button = (name: string, within_ = within(document.body)) => within_.getByRole("button", { name: (n) => n.toLowerCase() === name.toLowerCase() });
const sheet = () => within(screen.getAllByRole("dialog").at(-1) as HTMLElement);
const tick = (id: string) => sheet().getByRole("button", { name: new RegExp(`FAC-${id}`) });
const pressed = (id: string) => tick(id).getAttribute("aria-pressed");
const howToPay = async () => {
  fireEvent.click(button(i18n.t("portal.bill.howToPay")));
  await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
};
const pay = async () => {
  fireEvent.click(button(i18n.t("portal.bill.ivePaid")));
  await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
};
const byBank = () => {
  fireEvent.click(button(i18n.t("portal.common.next"), sheet()));
  fireEvent.click(button(i18n.t("portal.pay.method.BANK"), sheet()));
};

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem("praxis.portal.token", "tok");
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname.replace("/api/tenant", "");
    const data = {
      "/branding": { name: "Atlas Freight", primary: null, primaryForeground: null, logoUrl: null },
      "/portal/auth/refresh": { access_token: "tok", refresh_token: null },
      "/portal/me": ME,
      "/portal/client/home": HOME,
      "/portal/client/billing": page,
    }[path];
    return new Response(JSON.stringify(data ? { data } : { error: { code: "NOT_FOUND" } }), { status: data ? 200 : 404, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});

describe("a client of two companies", () => {
  it("sees whose each invoice is, and a named block per company in How to Pay", async () => {
    await mount([NORTH, SOUTH], BOTH);
    expect(screen.getByText("Company North")).toBeTruthy();
    await howToPay();
    const north = within(sheet().getByRole("region", { name: "Company North" }));
    expect(north.getByRole("heading", { name: "Company North" })).toBeTruthy();
    expect(north.getByText("NORTH-EUR")).toBeTruthy();
    expect(north.queryByText("SOUTH-XAF")).toBeNull();
    expect(within(sheet().getByRole("region", { name: "Company South" })).getByText("SOUTH-XAF")).toBeTruthy();
  });

  it("pays one company at a time, and is shown the account of the invoices picked", async () => {
    await mount([NORTH, NORTH2, SOUTH], BOTH);
    await pay();
    expect(sheet().getByText(en.err.ONE_COMPANY)).toBeTruthy();
    // The company whose invoice falls due first, and only its invoices.
    expect([pressed("S1"), pressed("N1"), pressed("N2")]).toEqual(["true", "false", "false"]);
    byBank();
    expect(sheet().getByText("SOUTH-XAF")).toBeTruthy();
    expect(sheet().queryByText("NORTH-EUR")).toBeNull();

    // Another company's invoice starts over; a second one of the same company joins it.
    fireEvent.click(button(en.common.back, sheet()));
    fireEvent.click(tick("N1"));
    fireEvent.click(tick("N2"));
    expect([pressed("S1"), pressed("N1"), pressed("N2")]).toEqual(["false", "true", "true"]);
    byBank();
    expect(sheet().getByText("NORTH-EUR")).toBeTruthy();
    expect(sheet().queryByText("SOUTH-XAF")).toBeNull();
  });

  it("is asked to contact the team where a company has no account, never shown the other's", async () => {
    await i18n.changeLanguage("fr");
    await mount([NORTH, SOUTH], [BOTH[0], company("South", [["XAF"], null])]);
    const said = fr.bill.noAccount.replace("{{company}}", "Company South");
    await howToPay();
    expect(within(sheet().getByRole("region", { name: "Company South" })).getByText(said)).toBeTruthy();
    fireEvent.keyDown(document.activeElement || document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await pay();
    expect(sheet().getByText(fr.err.ONE_COMPANY)).toBeTruthy();
    byBank();
    expect(sheet().getByText(said)).toBeTruthy();
    expect(sheet().queryByText("NORTH-EUR")).toBeNull();
  });
});

describe("a client of one company", () => {
  it("sees no company name, and picks all its invoices as before", async () => {
    await mount([NORTH, NORTH2], [BOTH[0]]);
    expect(screen.queryByText("Company North")).toBeNull();
    await pay();
    expect(sheet().queryByText(en.err.ONE_COMPANY)).toBeNull();
    expect([pressed("N1"), pressed("N2")]).toEqual(["true", "true"]);
    byBank();
    expect(sheet().getByText("NORTH-EUR")).toBeTruthy();
    expect(sheet().queryByText("Company North")).toBeNull();
  });

  it("owed in two currencies, is shown the account of each", async () => {
    const euro = invoice("S2", "South", "EUR", "2027-01-05");
    await mount([SOUTH, euro], [company("South", [["XAF"], account("SOUTH-XAF", "XAF")], [["EUR"], account("SOUTH-EUR", "EUR")])]);
    await howToPay();
    expect(sheet().queryByRole("heading", { name: "Company South" })).toBeNull();
    expect(sheet().getByText("EUR")).toBeTruthy();
    expect(sheet().getByText("SOUTH-XAF")).toBeTruthy();
    expect(sheet().getByText("SOUTH-EUR")).toBeTruthy();
    fireEvent.keyDown(document.activeElement || document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await pay();
    fireEvent.click(tick("S1"));
    byBank();
    expect(sheet().getByText("SOUTH-EUR")).toBeTruthy();
    expect(sheet().queryByText("SOUTH-XAF")).toBeNull();
  });
});
