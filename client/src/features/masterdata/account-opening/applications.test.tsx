/**
 * One account opening application, opened by its link (`?application=<id>`,
 * the one the approval inbox and the team's email carry): every section of
 * the form is shown, a likely duplicate is named before anyone approves, and
 * the decision asks first.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("../party-360", () => ({ PartyDossier: () => <p /> }));

import { ClientsPage } from "../client-360";

const APP = {
  client_application_id: "a1",
  ref: "AO-2026-0001",
  status: "SUBMITTED",
  language: "de",
  company_name: "Rhein Spedition GmbH",
  country_code: "DE",
  signatory_name: "Anna Weber",
  signatory_email: "anna@example.com",
  entity_id: "e1",
  entity_name: "Smart Logistics & Services UG",
  client_id: "c9",
  revision: 1,
  possible_matches: [{ id: "c1", name: "Rhein Spedition", ref: "CL-0042", status: "ACTIVE", score: 0.9, reasons: ["name"] }],
  signed_at: "2026-12-18T09:00:00Z",
  submitted_at: "2026-12-18T09:00:00Z",
  returned_at: null,
  decided_at: null,
  created_at: "2026-12-18T08:50:00Z",
  supplier_name: "Smart Logistics & Services UG",
  declaration_text: "…",
  payment_note_text: null,
  returned_reason: null,
  decided_note: null,
  answers: {
    language: "de",
    company: {
      legal_name: "Rhein Spedition GmbH",
      legal_form: "GmbH",
      country_code: "DE",
      registered_address: { line1: "Rheingoldstrasse 1", postal_code: "68199", city: "Mannheim", country_code: "DE" },
      register: { number: "HRB 123456", authority: "Registergericht Mannheim" },
      tax: { number: "DE123456789" },
      legal_representative: { first_name: "Anna", last_name: "Weber", role: "Geschäftsführerin" },
    },
    billing: { same_as_registered: true },
    delivery: { same_as_registered: true },
    invoice_email: "rechnung@example.com",
    contacts: {
      accounting: { name: "Jan Koch", email: "jan@example.com" },
      operations: { name: "Lea Roth", email: "lea@example.com" },
    },
    services: [],
    payment: { method: "TRANSFER", terms_days: 30, iban: "DE89 **** **** **** **30 00" },
    signatory: { full_name: "Anna Weber", role: "Geschäftsführerin", email: "anna@example.com", is_legal_representative: true },
    place: "Mannheim",
  },
  documents: [{ id: "d1", kind: "REGISTER_EXTRACT", doc_id: "v1", name: "hrb.pdf", size: 1000, content_type: "application/pdf" }],
  pending_task: { approval_task_id: "t1", on_chain: true, created_at: "2026-12-18T09:00:00Z" },
  labels: { register: "Handelsregisternummer", register_authority: "Registergericht", tax: "USt-IdNr." },
};

const routes = {
  "/clients": [],
  "/client-applications/count": { open: 1 },
  "/client-applications/a1": APP,
};

describe("Account opening application", () => {
  it("opens from its link with every section, the duplicate and the papers", async () => {
    renderScreen(<ClientsPage />, { routes, path: "/master/clients?application=a1" });
    const dialog = await screen.findByRole("dialog", { name: "Rhein Spedition GmbH" });
    const d = within(dialog);
    expect(d.getByText("May already be a client")).toBeInTheDocument();
    expect(d.getByText("Rhein Spedition")).toBeInTheDocument();
    expect(d.getByText("Handelsregisternummer")).toBeInTheDocument();
    expect(d.getByText("HRB 123456 · Registergericht Mannheim")).toBeInTheDocument();
    expect(d.getByText("30 days, a request, not agreed")).toBeInTheDocument();
    expect(d.getByText("Register extract")).toBeInTheDocument();
    expect(d.getByText("Jan Koch · jan@example.com")).toBeInTheDocument();
    for (const name of ["Approve", "Decline", "Send Back", "Open Signed Copy"]) {
      expect(d.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("says when its emails did not leave, and sends them again (POR-13)", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientsPage />, {
      routes: { ...routes, "/client-applications/a1/emails": { queued: true }, "/client-applications/a1": { ...APP, mail_error: "queue: Connection is closed." } },
      path: "/master/clients?application=a1",
    });
    const d = within(await screen.findByRole("dialog", { name: "Rhein Spedition GmbH" }));
    expect(d.getByText("Emails not sent")).toBeInTheDocument();
    expect(d.getByText("queue: Connection is closed.")).toBeInTheDocument();
    await user.click(d.getByRole("button", { name: "Send Again" }));
    expect(await screen.findByText("The emails are on their way.")).toBeInTheDocument();
  });

  it("says so with no reason kept, as for the client approved on 25 December", async () => {
    renderScreen(<ClientsPage />, {
      routes: { ...routes, "/client-applications/a1": { ...APP, status: "APPROVED", pending_task: null, mail_error: null, emails_owed: true } },
      path: "/master/clients?application=a1",
    });
    const d = within(await screen.findByRole("dialog", { name: "Rhein Spedition GmbH" }));
    expect(d.getByText("Emails not sent")).toBeInTheDocument();
    expect(d.getByRole("button", { name: "Send Again" })).toBeInTheDocument();
  });

  it("says nothing about its emails when they left", async () => {
    renderScreen(<ClientsPage />, { routes, path: "/master/clients?application=a1" });
    const d = within(await screen.findByRole("dialog", { name: "Rhein Spedition GmbH" }));
    expect(d.queryByText("Emails not sent")).toBeNull();
  });

  it("asks before approving, and says what approval does", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientsPage />, { routes, path: "/master/clients?application=a1" });
    const dialog = await screen.findByRole("dialog", { name: "Rhein Spedition GmbH" });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    const ask = await screen.findByRole("dialog", { name: /approve rhein spedition gmbh/i });
    expect(within(ask).getByText(/invited to the client portal/i)).toBeInTheDocument();
  });

  it("offers no decision once the application is decided", async () => {
    renderScreen(<ClientsPage />, {
      routes: { ...routes, "/client-applications/a1": { ...APP, status: "APPROVED", pending_task: null } },
      path: "/master/clients?application=a1",
    });
    const dialog = await screen.findByRole("dialog", { name: "Rhein Spedition GmbH" });
    expect(within(dialog).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(dialog).getByRole("link", { name: "Open Client" })).toBeInTheDocument();
  });

  it("shows a shorter form as it was asked: its names, its own questions, its own papers", async () => {
    const { billing: _b, delivery: _d, contacts: _c, invoice_email: _i, payment: _p, services: _s, place: _pl, ...rest } = APP.answers;
    const { legal_representative: _r, legal_form: _f, ...company } = rest.company;
    const short = {
      ...APP,
      answers: { ...rest, company: { ...company, trade_name: "Rhein" } },
      form: { fields: { "company.trade_name": { on: true, required: false, label: { en: "Shop Name" } } }, documents: [{ key: "D_ABCDEF", label: { en: "Tax Compliance Certificate" } }], questions: [], payment_methods: [] },
      extras: [{ id: "q_abcdef", label: { en: "Number of trucks" }, shown: { en: "12" } }],
      documents: [{ id: "d1", kind: "D_ABCDEF", doc_id: "v1", name: "acf.pdf", size: 1000, content_type: "application/pdf" }],
      still_to_collect: [{ document_type_id: "t9", name: "Insurance Certificate" }],
    };
    renderScreen(<ClientsPage />, { routes: { ...routes, "/client-applications/a1": short }, path: "/master/clients?application=a1" });
    const d = within(await screen.findByRole("dialog", { name: "Rhein Spedition GmbH" }));
    expect(d.getByText("Shop Name")).toBeInTheDocument();
    expect(d.getByText("Number of trucks")).toBeInTheDocument();
    expect(d.getByText("12")).toBeInTheDocument();
    expect(d.getByText("Tax Compliance Certificate")).toBeInTheDocument();
    expect(d.getByText(/Insurance Certificate/)).toBeInTheDocument();
    expect(d.queryByText("Payment")).toBeNull();
    expect(d.queryByText("Addresses and Contacts")).toBeNull();
    expect(d.getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });
});
