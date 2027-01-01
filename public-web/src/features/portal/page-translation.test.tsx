/**
 * The client portal keeps working after a client's browser has translated it,
 * which the owner decided clients may do (22/12/2026).
 *
 * The REAL portal, inside the boundary the app draws it in; only the network is
 * faked. Each test translates the page, does what a client does, and proves the
 * screen is still there. Why a translated page crashed: `lib/text-runs.tsx`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import i18n from "@/lib/i18n";
import { AppErrorBoundary } from "@/app/error-boundary";
import { BrandingProvider } from "@/app/branding";
import { en as steps } from "@/components/quote/quote-steps-copy";
import { en as site } from "@/lib/i18n-dict";
import { describeTranslated, translatePage } from "@/test/page-translator";
import { PortalApp } from "./portal-app";
import { en } from "./portal-copy";
import { DEFAULT_RULES } from "@praxis/shared/rules/quote-engine";

type Answer = unknown | Promise<never>;
/** A request that never answers: the button stays busy, which is the state that crashed. */
const HELD = new Promise<never>(() => {});
const SLOW = { timeout: 10_000 };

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

let calls: string[] = [];

/** `answers` by path; a function is asked each time, so an answer can change. */
async function openPortal(at: string, answers: Record<string, Answer | ((url: URL) => Answer)>, signedIn = true) {
  const table: typeof answers = {
    "/branding": { name: "Atlas Freight", primary: null, primaryForeground: null, logoUrl: null },
    "/portal/me": ME,
    "/portal/client/home": HOME,
    ...(signedIn ? { "/portal/auth/refresh": { access_token: "tok", refresh_token: null } } : {}),
    ...answers,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const path = url.pathname.replace("/api/tenant", "");
      calls.push(`${init?.method || "GET"} ${path}`);
      const hit = table[path];
      const answer = await (typeof hit === "function" ? (hit as (u: URL) => Answer)(url) : hit);
      const body = answer === undefined ? { error: { code: path.includes("/auth/") ? "AUTH_REQUIRED" : "NOT_FOUND" } } : { data: answer, ...(Array.isArray(answer) ? { meta: { has_more: true, limit: 50 } } : {}) };
      return new Response(JSON.stringify(body), { status: answer === undefined ? (path.includes("/auth/") ? 401 : 404) : 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  if (signedIn) sessionStorage.setItem("praxis.portal.token", "tok");
  render(
    <AppErrorBoundary>
      <BrandingProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path="/portal/*" element={<PortalApp />} />
          </Routes>
        </MemoryRouter>
      </BrandingProvider>
    </AppErrorBoundary>,
  );
  await settle();
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const starts = (s: string) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
const button = (name: string) => screen.findByRole("button", { name: starts(name) }, SLOW);

/** The browser translates what is on the page, then the client presses. */
async function press(name: string) {
  const it = await button(name);
  expect(translatePage()).toBeGreaterThan(0);
  fireEvent.click(it);
  await settle();
}
const expectScreenStillUp = () => expect(screen.queryByText(site.site.crash.title)).not.toBeInTheDocument();

beforeEach(() => {
  calls = [];
  sessionStorage.clear();
  localStorage.clear();
  void i18n.changeLanguage("en");
});
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

describeTranslated("signing in on a translated page", () => {
  it("asks for the emailed code", async () => {
    await openPortal("/portal/login?email=marie%40acme.cm", { "/portal/auth/code": HELD }, false);
    await press(en.signin.continue);
    expect(calls).toContain("POST /portal/auth/code");
    expectScreenStillUp();
    expect(await button(en.signin.continue)).toBeDisabled();
  });

  it("signs in with a password", async () => {
    await openPortal("/portal/login?email=marie%40acme.cm", { "/portal/auth/login": HELD }, false);
    await press(en.signin.usePassword);
    fireEvent.change(screen.getByLabelText(en.signin.password), { target: { value: "a-test-password" } });
    await press(en.signin.signIn);
    expect(calls).toContain("POST /portal/auth/login");
    expectScreenStillUp();
    expect(await button(en.signin.signIn)).toBeDisabled();
  });
});

/* What the browser reads to offer a translation, and a screen reader to pick its voice. */
it("says which language the page is in, and follows the switch", async () => {
  document.documentElement.lang = "en";
  await openPortal("/portal/login", {}, false);
  expect(document.documentElement.lang).toBe("en");
  await act(async () => { await i18n.changeLanguage("fr"); });
  expect(document.documentElement.lang).toBe("fr");
});

describeTranslated("a quotation on a translated page", () => {
  const Q = "88888888-8888-4888-8888-888888888888";
  const at = `/portal/client/quotations/${Q}`;
  const detail = (status: string) => ({
    quotation: {
      quotation_id: Q, doc_number: "QUO-2026-0007", title: null, status, waiting: status === "SENT", currency: "XAF", total_ht: 1000000,
      total: 1100000, service: "Sea Freight Import", route: { from: "Shanghai", to: "Douala" }, incoterm: "FOB",
      valid_until: "2099-12-31", sent_on: "2026-09-25T09:00:00Z", request: null, dossier_ref: null, payment_terms_days: 30,
      totals: { ht: 1000000, vat: 100000, ttc: 1100000, made_of: [{ label: "Subtotal", amount: 1000000 }, { label: "VAT 19.25%", amount: 100000 }] },
      lines: [{ kind: "group", label: "Port charges", qty: null, unit_price: null, amount: 400000, vat_rate: null, is_disbursement: true }],
      decline_reason: null, answered_at: null,
    },
    signature: null,
    signing: { available: true, cards: [{ preset_code: "STAMP", label: "Stamp", blurb: null }] },
    decline_reasons: [],
  });
  const START = {
    signer: { full_name: "Marie Nguema", email_masked: "m***@acme.cm" },
    cards: [{ preset_code: "STAMP", label: "Stamp", blurb: null }],
    otp: { sent_to: "m***@acme.cm", expires_at: "2099-01-01T00:00:00Z", attempts_remaining: 5, resends_remaining: 3, cooldown_until: null, verified_at: null },
  };

  it("downloads the PDF", async () => {
    await openPortal(`/portal/quotations/${Q}`, { [at]: detail("SENT"), [`${at}/pdf`]: HELD });
    await press(en.offer.download);
    expect(calls).toContain(`GET ${at}/pdf`);
    expectScreenStillUp();
    expect(await button(en.offer.download)).toBeDisabled();
  });

  it("is accepted and signed, and the page then shows it as accepted", async () => {
    let status = "SENT";
    await openPortal(`/portal/quotations/${Q}`, {
      [at]: () => detail(status),
      [`${at}/sign`]: START,
      [`${at}/sign/complete`]: () => {
        status = "ACCEPTED";
        return { accepted: true, signature: null };
      },
    });
    await press(en.answer.acceptSign);
    await press(en.answer.sign.sendCode);
    fireEvent.change(await screen.findByLabelText(en.signin.digit.replace("{{n}}", "1"), undefined, SLOW), { target: { value: "123456" } });
    await press(en.common.next);
    expectScreenStillUp();
    // The button that said "Next" is the one that signs: it must say so.
    await press(en.answer.sign.submit);
    expect(calls).toContain(`POST ${at}/sign/complete`);
    // "Accept and sign" gives way to "Ask about this quotation".
    await screen.findByText(en.offer.status.ACCEPTED, undefined, SLOW);
    expectScreenStillUp();
    expect(await button(en.offer.ask)).toBeEnabled();
  }, 20_000);
});

describeTranslated("the other lists and searches of a translated portal", () => {
  it("loads more of the audit log", async () => {
    const row = (id: number) => ({
      ledger_id: String(id), action: "invoice.posted", entity_ref: `invoice:${id}`, entity_label: `INV-${id}`,
      entity_noun: "Invoice", actor_name: "Paul Mbarga", created_at: "2026-12-01T09:30:00Z",
    });
    await openPortal("/portal", {
      "/portal/me": {
        portal_user: { portal_user_id: "a1", email: "audit@firm.cm", full_name: "Awa Fotso" },
        grants: { CLIENT: { allowed: false, client_id: null, expires_at: null }, AUDITOR: { allowed: true, client_id: null, expires_at: "2027-03-10T23:59:59.999Z" } },
        company: null,
      },
      "/portal/auditor/audit-log": (url: URL) => (url.searchParams.get("before") ? HELD : [row(3), row(2)]),
    });
    await press(en.audit.loadMore);
    expectScreenStillUp();
    expect(screen.getByText("INV-3", { exact: false })).toBeInTheDocument();
  });

  it("keeps the requests list when a due date goes away", async () => {
    const request = (over: Record<string, unknown>) => ({
      client_request_id: "r1", dossier_id: "d1", dossier_ref: "PRX-1", source: "RULE", kind: "INFO", doc_type_code: null,
      doc_type_en: null, doc_type_fr: null, title: "Consignee tax number", note: null, due_on: "2099-01-10", status: "OPEN",
      answer_text: null, answer_doc_id: null, answer_doc_name: null, answered_at: null, review_note: null,
      created_at: "2026-09-01T10:00:00Z", ...over,
    });
    const other = { client_request_id: "r2", dossier_ref: "PRX-2", title: "Packing details" };
    let list = [request({}), request(other)];
    await openPortal("/portal/documents", {
      "/portal/client/requests": () => list,
      "/portal/client/documents": [],
      "/portal/client/requests/r1/answer": () => {
        // Meanwhile the team took the date off the second request.
        list = [request({ status: "SUBMITTED" }), request({ ...other, due_on: null })];
        return request({ status: "SUBMITTED" });
      },
    });
    fireEvent.click(await screen.findByText("Consignee tax number", undefined, SLOW));
    fireEvent.change(await screen.findByLabelText(en.req.yourAnswer), { target: { value: "M012345" } });
    await press(en.req.sendAnswer);
    await waitFor(() => expect(calls.filter((c) => c === "GET /portal/client/requests")).toHaveLength(2), SLOW);
    await settle();
    expectScreenStillUp();
    expect(screen.getByText("PRX-2")).toBeInTheDocument();
  }, 20_000);

  it("asks for a quote: the terms, then an airport searched for as the client types", async () => {
    const CAN = {
      geo_place_id: "00000000-0000-4000-8000-000000000002", name: "Guangzhou Baiyun", official_name: null, city: "Guangzhou", country: "CN", kind: "AIRPORT",
      unlocode: "CNCAN", iata: "CAN", icao: null, other_names: [], traffic_rank: 90,
    };
    const AIR = { service_type_id: "s-air", name_en: "Air Freight Import", name_fr: "Fret Aérien Import" };
    await openPortal("/portal/requests?new=1", {
      "/portal/client/quote-requests": [],
      "/portal/client/quote-form": {
        requester: { company: "Acme Trading", name: "Marie Nguema", email: "marie@acme.cm", phone: null },
        port_must_pick: false,
        offices: [],
        groups: [{
          key: "freight", name_en: "International freight", name_fr: "Fret international", icon: null,
          services: [{ ...AIR, mode: "AIR", card: "AIR", flow: "IMPORT", incoterms: [], enquiry_shape: "ROUTE", quote: { card: "AIR", asks: true, members: [{ ...AIR, flow: "IMPORT", incoterms: ["CPT", "DAP"] }], rules: DEFAULT_RULES } }],
        }],
      },
      "/public/places/starter": [CAN],
      "/public/places": (url: URL) => ({ status: "OK", results: (url.searchParams.get("q") || "").startsWith("guang") ? [CAN] : [] }),
    });
    await userEvent.click(await screen.findByText("Air Freight Import", undefined, SLOW));
    await screen.findByRole("heading", { name: steps.stepTerms }, SLOW);
    translatePage();
    fireEvent.click(await screen.findByRole("radio", { name: /^Yes/ }, SLOW));
    fireEvent.click(await screen.findByRole("radio", { name: /^CPT/ }, SLOW));
    await press(site.site.quote.next);
    const search = await screen.findByLabelText(new RegExp(`^${site.site.quote.originAirport}`), undefined, SLOW);
    act(() => search.focus());
    fireEvent.change(search, { target: { value: "guang" } });
    await screen.findByRole("option", { name: /Guangzhou Baiyun/ }, SLOW);
    translatePage();
    fireEvent.change(search, { target: { value: "guangzhou" } });
    fireEvent.pointerDown(await screen.findByRole("option", { name: /Guangzhou Baiyun/ }, SLOW));
    await waitFor(() => expect(search).toHaveValue("Guangzhou Baiyun"), SLOW);
    expectScreenStillUp();
  }, 20_000);
});
