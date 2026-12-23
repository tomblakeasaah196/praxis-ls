/**
 * What the Account Opening Form marks, and when the mark goes (QA 18/12/2026):
 * "Required" goes the moment the answer is given or the paper picked, not at
 * the next Continue, and the first step offers no way back.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/lib/i18n";
import { BrandingProvider } from "@/app/branding";
import { __resetServiceCache } from "@/lib/use-services";
import { en } from "./account-opening-copy";
import { ApplicationStatusPage } from "./account-opening-page";

const TOKEN = "follow-1";
const text = { en: "Words", fr: "Mots", de: "Worte" };
const person = { name: "Ada Mballa", email: "ada@example.cm", phone: "" };
const APPLICATION = {
  reference: "AO-2026-0001", status: "AWAITING_SIGNATURE", language: "en", revision: 1, company_name: "Acme Trading",
  supplier_name: "Atlas Freight", signatory_email: "ada@example.cm", returned_reason: null,
  created_at: "2026-12-18T09:00:00Z", signed_at: null, submitted_at: null, returned_at: null, decided_at: null,
  can_edit: true, can_download: false,
  documents: [{ id: "d2", kind: "REPRESENTATIVE_ID", name: "id.pdf", size: 1000 }],
  answers: {
    language: "en",
    company: {
      legal_name: "Acme Trading", trade_name: "", legal_form: "SARL", legal_form_key: "", country_code: "CM",
      registered_address: { line1: "1 Rue Joss", line2: "", postal_code: "237", city: "Douala", country_code: "CM" },
      register: { number: "RC/DLA/2020/B/1", authority: "" }, tax: { number: "M012345" }, website: "", phone: "", email: "",
      legal_representative: { first_name: "Ada", last_name: "Mballa", role: "Director" },
    },
    billing: { same_as_registered: true }, delivery: { same_as_registered: true }, invoice_email: "ada@example.cm",
    contacts: { accounting: person, operations: person }, services: [], notes: "",
    payment: { method: "TRANSFER", method_other: "", iban: "", bic: "", bank_name: "" },
    signatory: { full_name: "Ada Mballa", role: "Director", email: "ada@example.cm", phone: "", is_legal_representative: true },
    place: "Douala", consents: { accuracy: true, terms: true, privacy: true },
  },
  config: {
    company: { name: "Atlas Freight", legal_name: "Atlas Freight SA", country_code: "CM", default_language: "en" },
    languages: ["en", "fr", "de"], payment_methods: ["TRANSFER"], max_terms_days: 60, payment_note: text,
    declaration: { eu: text, other: text }, sepa: null, terms_doc_key: null, countries: [{ code: "CM", phone: "237", eu: false }],
    documents: { max_bytes: 8_000_000, types: ["application/pdf"], stamp_max_bytes: 1_000_000 },
  },
};

beforeEach(async () => {
  sessionStorage.clear();
  __resetServiceCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const mine = String(input).endsWith(`/public/account-opening/a/${TOKEN}`);
      return new Response(JSON.stringify(mine ? { data: APPLICATION } : { error: { code: "NOT_FOUND", message: "no" } }), {
        status: mine ? 200 : 404,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  render(
    <BrandingProvider>
      <MemoryRouter initialEntries={[`/open-account/status/${TOKEN}`]}>
        <Routes>
          <Route path="/open-account/status/:token" element={<ApplicationStatusPage />} />
        </Routes>
      </MemoryRouter>
    </BrandingProvider>,
  );
  await screen.findByLabelText(new RegExp(en.company.legalName));
});
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  __resetServiceCache();
});

const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name: new RegExp(name) })); });

it("clears a mark as soon as its answer is given, and leaves the others", async () => {
  const name = screen.getByLabelText(new RegExp(en.company.legalName));
  const city = screen.getByLabelText(new RegExp(en.company.city));
  fireEvent.change(name, { target: { value: "" } });
  fireEvent.change(city, { target: { value: "" } });
  await press(en.next);
  expect(screen.getAllByText(en.required)).toHaveLength(2);

  fireEvent.change(name, { target: { value: "Acme Trading SARL" } });
  await waitFor(() => expect(screen.getAllByText(en.required)).toHaveLength(1));
  expect(screen.getByText(en.fixErrors)).toBeInTheDocument();

  fireEvent.change(city, { target: { value: "Douala" } });
  await waitFor(() => expect(screen.queryByText(en.required)).not.toBeInTheDocument());
  expect(screen.queryByText(en.fixErrors)).not.toBeInTheDocument();
});

it("clears a paper's mark as soon as the paper is picked", async () => {
  await press(en.steps.documents);
  // Each needed paper says "Required" beside its name; a missing one is marked too.
  const labels = screen.getAllByText(en.required).length;
  await press(en.next);
  expect(screen.getAllByText(en.required)).toHaveLength(labels + 1);
  expect(screen.getByText(en.fixErrors)).toBeInTheDocument();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(["%PDF-1.4"], "register.pdf", { type: "application/pdf" })] } });
  });
  await waitFor(() => expect(screen.queryByText(en.fixErrors)).not.toBeInTheDocument());
  expect(screen.getAllByText(en.required).length).toBeLessThanOrEqual(labels);
});

it("offers Back from the second step, not on the first", async () => {
  expect(screen.queryByRole("button", { name: en.back })).not.toBeInTheDocument();
  await press(en.next);
  expect(screen.getByRole("button", { name: en.back })).toBeInTheDocument();
});
