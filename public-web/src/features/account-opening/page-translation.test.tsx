/**
 * The account opening form keeps working after the applicant's browser has
 * translated it, which the owner decided visitors may do (22/12/2026).
 *
 * The REAL page an applicant returns to, inside the boundary the app draws it
 * in; only the network is faked. Why a translated page crashed:
 * `lib/text-runs.tsx`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/lib/i18n";
import { AppErrorBoundary } from "@/app/error-boundary";
import { BrandingProvider } from "@/app/branding";
import { en as site } from "@/lib/i18n-dict";
import { __resetServiceCache } from "@/lib/use-services";
import { countryRules } from "@/test/account-opening-form";
import { describeTranslated, translatePage } from "@/test/page-translator";
import { en } from "./wizard-copy";
import { ApplicationStatusPage } from "./account-opening-page";

const TOKEN = "follow-1";
const BASE = `/public/account-opening/a/${TOKEN}`;
const text = { en: "Words", fr: "Mots", de: "Worte" };
const person = { name: "Ada Mballa", email: "ada@example.cm", phone: "" };

const APPLICATION = {
  reference: "AO-2026-0001", status: "AWAITING_SIGNATURE", language: "en", revision: 1, company_name: "Acme Trading",
  supplier_name: "Atlas Freight", signatory_email: "ada@example.cm", returned_reason: null,
  created_at: "2026-12-20T09:00:00Z", signed_at: null, submitted_at: null, returned_at: null, decided_at: null,
  can_edit: true, can_download: false,
  documents: [
    { id: "d1", kind: "REGISTER_EXTRACT", name: "register.pdf", size: 1000 },
    { id: "d2", kind: "REPRESENTATIVE_ID", name: "id.pdf", size: 1000 },
    { id: "d3", kind: "TAX_COMPLIANCE", name: "acf.pdf", size: 1000 },
  ],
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
const SERVICE = { service_type_id: "s1", slug_en: "sea", slug_fr: "mer", name_en: "Sea Freight", name_fr: "Fret Maritime", mode: "SEA" };

let calls: string[] = [];

beforeEach(() => {
  calls = [];
  sessionStorage.clear();
  __resetServiceCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input), "http://localhost").pathname.replace("/api/tenant", "");
      calls.push(`${init?.method || "GET"} ${path}`);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (path === BASE) {
        // Saving never answers: the button stays busy, which is the state that crashed.
        return init?.method && init.method !== "GET" ? new Promise<Response>(() => {}) : json(200, { data: APPLICATION });
      }
      if (path === `${BASE}/countries/CM`) return json(200, { data: countryRules() });
      if (path === "/public/services") return json(200, { data: [SERVICE] });
      return json(404, { error: { code: "NOT_FOUND", message: "no" } });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  __resetServiceCache();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const expectScreenStillUp = () => expect(screen.queryByText(site.site.crash.title)).not.toBeInTheDocument();

/** The browser translates what is new on the page, then the applicant presses. */
async function press(name: string) {
  const button = await screen.findByRole("button", { name: new RegExp(name) });
  const translated = translatePage();
  fireEvent.click(button);
  await settle();
  return translated;
}

describeTranslated("the account opening form on a translated page", () => {
  it("ticks a service, then asks for the signing code", async () => {
    render(
      <AppErrorBoundary>
        <BrandingProvider>
          <MemoryRouter initialEntries={[`/open-account/status/${TOKEN}`]}>
            <Routes>
              <Route path="/open-account/status/:token" element={<ApplicationStatusPage />} />
            </Routes>
          </MemoryRouter>
        </BrandingProvider>
      </AppErrorBoundary>,
    );
    await settle();
    expect(await press(en.steps.contacts)).toBeGreaterThan(20);
    await press("Sea Freight");
    expectScreenStillUp();
    expect(screen.getByRole("button", { name: "Sea Freight" })).toHaveAttribute("aria-pressed", "true");

    await press(en.steps.review);
    await press(en.review.send);
    expect(calls.filter((c) => c.endsWith(BASE) && !c.startsWith("GET"))).toHaveLength(1);
    expectScreenStillUp();
    expect(screen.getByRole("button", { name: en.review.send })).toBeDisabled();
  }, 20_000);
});
