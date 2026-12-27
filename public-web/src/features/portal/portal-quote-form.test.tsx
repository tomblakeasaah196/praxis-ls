/**
 * New Quote in the client portal (POR-01): the website's own form, opened by
 * somebody who has signed in.
 *
 * The REAL portal and the REAL form; only the network is faked. What is pinned:
 * a client never types who they are again, every service the company does can be
 * asked for, a document goes up as it is picked and a failed one is never left
 * behind in silence, and what was sent is in the list at once with its state.
 * Who may send, and for whom, is the server's (tests/unit/portal-quote-form).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import i18n from "@/lib/i18n";
import { BrandingProvider } from "@/app/branding";
import { forgetStarters } from "@/lib/port-search";
import { en as siteEn, fr as siteFr } from "@/lib/i18n-dict";
import { en as steps, fr as stepsFr } from "@/components/quote/quote-steps-copy";
import { DEFAULT_RULES } from "@praxis/shared/rules/quote-engine";
import { PortalApp } from "./portal-app";
import { en, fr } from "./portal-copy";

const q = siteEn.site.quote;
const SLOW = { timeout: 5_000 };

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

const term = (code: string) => ({ code, name_en: `${code} name`, name_fr: `${code} nom`, sea_only: false });
/** One service, as GET /portal/client/quote-form sends it. */
const service = (id: string, name: string, card: string, flow: string, over: Record<string, unknown> = {}) => ({
  service_type_id: id, name_en: name, name_fr: `${name} FR`, mode: card, card, flow, incoterms: ["CIF", "DAP"].map(term), enquiry_shape: "ROUTE",
  quote: { card, asks: true, members: [{ service_type_id: id, name_en: name, name_fr: `${name} FR`, flow, incoterms: ["CIF", "DAP"] }], rules: DEFAULT_RULES },
  ...over,
});
const FORM = {
  requester: { company: "Acme Trading", name: "Marie Nguema", email: "marie@acme.cm", phone: "+237 600 000 001" },
  port_must_pick: false,
  offices: [] as { region: string; name_en: string; name_fr: string }[],
  groups: [
    {
      key: "freight", name_en: "International freight", name_fr: "Fret international", icon: null,
      services: [service("s-sea", "Sea Freight Import", "SEA", "IMPORT"), service("s-air", "Air Freight Import", "AIR", "IMPORT")],
    },
    {
      key: "unlisted-STORAGE", name_en: "Storage", name_fr: "Stockage", icon: null,
      services: [service("s-wh", "Warehousing", "STORAGE", "INLAND", {
        incoterms: [], enquiry_shape: "STORAGE",
        quote: { card: "STORAGE", asks: false, members: [{ service_type_id: "s-wh", name_en: "Warehousing", name_fr: "Entreposage", flow: "INLAND", incoterms: [] }], rules: DEFAULT_RULES },
      })],
    },
    {
      key: "value-added", name_en: "Related services", name_fr: "Services associés", icon: null,
      services: [service("s-rep", "Business Representation", "OTHER", "INLAND", {
        incoterms: [], enquiry_shape: "NONE",
        quote: { card: "OTHER", asks: false, members: [{ service_type_id: "s-rep", name_en: "Business Representation", name_fr: "Représentation", flow: "INLAND", incoterms: [] }], rules: DEFAULT_RULES },
      })],
    },
  ],
};

const port = (id: string, name: string, unlocode: string, country: string) => ({
  geo_place_id: id, name, official_name: null, city: name, country, kind: "SEAPORT", unlocode, iata: null, icao: null, other_names: [], traffic_rank: 90,
});
const SHANGHAI = port("00000000-0000-4000-8000-0000000000a1", "Shanghai", "CNSHA", "CN");
const DOUALA = port("00000000-0000-4000-8000-0000000000a2", "Douala", "CMDLA", "CM");

type Answer = [number, unknown];
let calls: string[] = [];
let sent: { body: Record<string, unknown>; lang: string | null }[] = [];
/** What the next uploads answer: 201 unless a test says otherwise. */
let uploads: number[] = [];
let sendAnswer: Answer = [201, { data: { quote_request_id: "q-9", public_ref: "SQ-2026-0009" } }];
let form: typeof FORM = FORM;

const answer = (path: string, method: string, url: URL, init?: RequestInit): Answer => {
  if (path === "/portal/client/quote-requests" && method === "POST") {
    sent.push({ body: JSON.parse(String(init?.body)), lang: url.searchParams.get("lang") });
    return sendAnswer;
  }
  if (path === "/portal/client/quote-requests") {
    return [200, {
      data: sendAnswer[0] === 201 ? sent.map(({ body }) => ({
        quote_request_id: "q-9", public_ref: "SQ-2026-0009", stage: "NEW", service_category: "Sea Freight Import", service_type: null, service_type_id: "s-sea",
        service: null, hinterland_direction: null, origin_location: body.origin_location ?? null, destination_location: body.destination_location ?? null,
        collection_location: null, delivery_location: null, warehouse_location: null, warehouse_duration: null, incoterm: "CIF",
        estimated_weight: null, cargo_description: null, documents: 0, created_at: new Date().toISOString(),
      })) : [],
    }];
  }
  if (path === "/public/places") {
    const typed = (url.searchParams.get("q") || "").toLowerCase();
    return [200, { data: { status: "OK", results: [SHANGHAI, DOUALA].filter((p) => typed.length > 1 && p.name.toLowerCase().startsWith(typed)) } }];
  }
  const table: Record<string, unknown> = {
    "/branding": { name: "Atlas Freight", primary: null, primaryForeground: null, logoUrl: null },
    "/portal/auth/refresh": { access_token: "tok", refresh_token: null },
    "/portal/me": ME,
    "/portal/client/home": HOME,
    "/portal/client/quote-form": form,
    "/public/places/starter": [SHANGHAI, DOUALA],
  };
  return path in table ? [200, { data: table[path] }] : [404, { error: { code: "NOT_FOUND" } }];
};

/** Uploads are XHR, for their progress. */
class FakeXHR {
  status = 0;
  responseText = "";
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private url = "";
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  abort() {}
  send() {
    calls.push(`UPLOAD ${new URL(this.url, "http://localhost").pathname.replace("/api/tenant", "")}`);
    const status = uploads.shift() ?? 201;
    setTimeout(() => {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 });
      this.status = status;
      this.responseText = JSON.stringify(status === 201 ? { data: { doc_id: "00000000-0000-4000-8000-0000000000d1", name: "invoice.pdf" } } : { error: { code: "INTERNAL" } });
      this.onload?.();
    }, 0);
  }
}

function Loc() {
  const l = useLocation();
  return <span data-testid="loc">{`${l.pathname}${l.search}`}</span>;
}

async function open(at = "/portal/requests?new=1") {
  sessionStorage.setItem("praxis.portal.token", "tok");
  const view = render(
    <BrandingProvider>
      <MemoryRouter initialEntries={[at]}>
        <Loc />
        <Routes>
          <Route path="/portal/*" element={<PortalApp />} />
        </Routes>
      </MemoryRouter>
    </BrandingProvider>,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return view;
}

const rx = (s: string) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
const heading = (name: string) => screen.findByRole("heading", { name: rx(name) }, SLOW);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name: rx(name) }));
const field = (label: string) => screen.getByLabelText(rx(label));
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
/** A finger on a service: the form goes on by itself (POR-07). */
const tapService = async (name: string) => userEvent.click(await screen.findByText(name, undefined, SLOW));
const choose = async (name: string) => fireEvent.click(await screen.findByRole("radio", { name: rx(name) }, SLOW));

/** Sea import on CIF, Shanghai to Douala, up to the documents step. */
async function toDocuments() {
  await tapService("Sea Freight Import");
  await heading(steps.stepTerms);
  await choose("Yes");
  await choose("CIF");
  press(q.next);
  await heading(q.stepRoute);
  await screen.findByLabelText(rx(q.originPort), undefined, SLOW);
  type(q.originPort, "Shanghai");
  type(q.destinationPort, "Douala");
  if (screen.queryByLabelText(rx(q.deliveryAddress))) type(q.deliveryAddress, "Rue 1, Douala");
  press(q.next);
  await heading(q.stepDetails);
  press(q.next);
  await heading(q.stepDocuments);
}
async function toContact() {
  await toDocuments();
  press(q.next);
  await heading(q.stepContact);
}
const addFile = async () =>
  fireEvent.change(await screen.findByLabelText(steps.docsAdd, undefined, SLOW), { target: { files: [new File(["%PDF-1.4"], "invoice.pdf", { type: "application/pdf" })] } });

beforeEach(() => {
  calls = [];
  sent = [];
  uploads = [];
  form = FORM;
  sendAnswer = [201, { data: { quote_request_id: "q-9", public_ref: "SQ-2026-0009" } }];
  sessionStorage.clear();
  localStorage.clear();
  forgetStarters();
  void i18n.changeLanguage("en");
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const path = url.pathname.replace("/api/tenant", "");
      calls.push(`${init?.method || "GET"} ${path}`);
      const [status, body] = answer(path, init?.method || "GET", url, init);
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
  forgetStarters();
});

describe("who is asking", { timeout: 30_000 }, () => {
  it("shows the company, the contact and the email, and asks for none of them", async () => {
    await open();
    await toContact();
    for (const known of ["Acme Trading", "Marie Nguema", "marie@acme.cm"]) expect(within(screen.getByRole("main")).getByText(known)).toBeInTheDocument();
    expect(screen.getByText(en.quote.knownHint)).toBeInTheDocument();
    for (const label of [q.name, q.company, q.email]) expect(screen.queryByLabelText(rx(label))).toBeNull();
    expect(field(q.phone)).toHaveValue("+237 600 000 001");
  });

  it("sends the answers and the phone, and never says who the client is", async () => {
    await open();
    await toContact();
    type(q.phone, "+237 600 000 002");
    press(q.submit);
    await waitFor(() => expect(sent).toHaveLength(1), SLOW);
    expect(sent[0].lang).toBe("en");
    expect(sent[0].body).toMatchObject({
      website_service_id: "s-sea",
      quote_answers: { knows: "YES", incoterm: "CIF" },
      origin_location: "Shanghai",
      destination_location: "Douala",
      requester_phone: "+237 600 000 002",
    });
    for (const never of ["client_id", "requester_name", "requester_company", "requester_email", "service_type_id", "incoterm", "website_url", "form_started_at"]) {
      expect(sent[0].body).not.toHaveProperty(never);
    }
  });
});

describe("what can be asked for", { timeout: 30_000 }, () => {
  it("offers every service under its group, and the steps follow the service", async () => {
    await open();
    for (const name of ["Sea Freight Import", "Air Freight Import", "Warehousing", "Business Representation"]) {
      expect(await screen.findByRole("radio", { name: rx(name) }, SLOW)).toBeInTheDocument();
    }
    // Storage: a place and a duration, no route and no terms.
    await tapService("Warehousing");
    expect(await screen.findByLabelText(rx(q.warehouseLocation), undefined, SLOW)).toBeInTheDocument();
    expect(screen.queryByLabelText(rx(q.originPort))).toBeNull();
    expect(screen.getByText("Where to keep the goods, and for how long.")).toBeInTheDocument();
    expect(screen.queryByText(q.stepHint_route)).toBeNull();
    fireEvent.click(within(document.querySelector("form") as HTMLFormElement).getByRole("button", { name: siteEn.common.back }));
    await heading(q.stepNeed);
    // Work with no journey: straight to what it is about.
    await tapService("Business Representation");
    await heading(q.stepDetails);
  });

  it("moves on when a service is pressed, and stays while the arrow keys move the choice (POR-07)", async () => {
    const user = userEvent.setup();
    await open();
    (await screen.findByRole("radio", { name: rx("Sea Freight Import") }, SLOW)).focus();
    await user.keyboard(" {ArrowDown}");
    expect(screen.getByRole("radio", { name: rx("Air Freight Import") })).toBeChecked();
    expect(screen.getByRole("heading", { name: rx(q.stepNeed) })).toBeInTheDocument();
    await user.click(screen.getByText("Air Freight Import"));
    await heading(steps.stepTerms);
  });

  it("holds a typed port when the company wants one from the list (PRT-05)", async () => {
    form = { ...FORM, port_must_pick: true };
    await open();
    await tapService("Sea Freight Import");
    await heading(steps.stepTerms);
    await choose("Yes");
    await choose("CIF");
    press(q.next);
    await screen.findByLabelText(rx(q.originPort), undefined, SLOW);
    type(q.originPort, "Nowhere");
    type(q.destinationPort, "Douala");
    press(q.next);
    await waitFor(() => expect(field(q.originPort)).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getByRole("heading", { name: rx(q.stepRoute) })).toBeInTheDocument();
  });
});

/** What GET /portal/client/quote-form sends for a company with offices in two regions. */
const TWO_OFFICES = {
  ...FORM,
  offices: [
    { region: "CEMAC", name_en: "CEMAC Office", name_fr: "Bureau CEMAC" },
    { region: "EUROPE", name_en: "European Office", name_fr: "Bureau européen" },
  ],
};

describe("which office answers (27/12/2026)", { timeout: 30_000 }, () => {
  const question = () => screen.queryByRole("group", { name: rx(en.quote.office.title) });
  const sendIt = async () => {
    press(q.submit);
    await waitFor(() => expect(sent).toHaveLength(1), SLOW);
    return sent[0].body;
  };

  it("is not asked of a client whose company is in one region only", async () => {
    await open();
    await toContact();
    expect(question()).toBeNull();
    expect(await sendIt()).not.toHaveProperty("office_region");
  });

  it("is left to the team unless the client says so, and nothing is sent for it", async () => {
    form = TWO_OFFICES;
    await open();
    await toContact();
    const choices = within(question()!).getAllByRole("radio");
    expect(choices).toHaveLength(3);
    expect(choices[0]).toBeChecked();
    expect(within(question()!).getByRole("radio", { name: rx(en.quote.office.team) })).toBe(choices[0]);
    expect(await sendIt()).not.toHaveProperty("office_region");
  });

  it("sends the region chosen, and never which company that is", async () => {
    form = TWO_OFFICES;
    await open();
    await toContact();
    await choose("European Office");
    expect(screen.getByRole("radio", { name: rx("European Office") })).toBeChecked();
    expect(screen.getByRole("radio", { name: rx(en.quote.office.team) })).not.toBeChecked();
    const body = await sendIt();
    expect(body.office_region).toBe("EUROPE");
    expect(body).not.toHaveProperty("entity_id");
  });

  it("can be given back to the team", async () => {
    form = TWO_OFFICES;
    await open();
    await toContact();
    await choose("CEMAC Office");
    await choose(en.quote.office.team);
    expect(await sendIt()).not.toHaveProperty("office_region");
  });

  it("forgets a kept answer that is no longer on offer", async () => {
    form = TWO_OFFICES;
    const first = await open();
    await toContact();
    await choose("European Office");
    first.unmount();
    form = { ...TWO_OFFICES, offices: [TWO_OFFICES.offices[0], { region: "ASIA", name_en: "Asian Office", name_fr: "Bureau asiatique" }] };
    await open();
    if (!screen.queryByRole("heading", { name: rx(q.stepContact) })) await toContact();
    expect(screen.getByRole("radio", { name: rx(en.quote.office.team) })).toBeChecked();
    expect(await sendIt()).not.toHaveProperty("office_region");
  });

  it("says so in the reader's words when the office closed meanwhile, and keeps the form", async () => {
    form = TWO_OFFICES;
    sendAnswer = [422, { error: { code: "OFFICE_NOT_OFFERED", message: "boom" } }];
    await open();
    await toContact();
    await choose("European Office");
    press(q.submit);
    expect(await screen.findByText(en.err.OFFICE_NOT_OFFERED, undefined, SLOW)).toBeInTheDocument();
    expect(question()).toBeInTheDocument();
  });

  it("reads in French", async () => {
    form = TWO_OFFICES;
    await open();
    await toContact();
    await act(async () => {
      await i18n.changeLanguage("fr");
    });
    const asked = within(await screen.findByRole("group", { name: rx(fr.quote.office.title) }, SLOW));
    expect(asked.getByRole("radio", { name: rx("Bureau européen") })).toBeInTheDocument();
    expect(asked.getByRole("radio", { name: rx(fr.quote.office.team) })).toBeChecked();
  });
});

describe("the documents", { timeout: 30_000 }, () => {
  it("go up as they are picked, and the request names them", async () => {
    await open();
    await toDocuments();
    await addFile();
    await screen.findByText(steps.docsComplete, undefined, SLOW);
    expect(calls).toContain("UPLOAD /portal/client/quote-requests/documents");
    press(q.next);
    await heading(q.stepContact);
    press(q.submit);
    await waitFor(() => expect(sent).toHaveLength(1), SLOW);
    expect(sent[0].body.documents).toEqual([{ doc_id: "00000000-0000-4000-8000-0000000000d1", document_kind: "COMMERCIAL_INVOICE" }]);
  });

  it("are not needed to ask for a price, as on the website", async () => {
    await open();
    await toContact();
    press(q.submit);
    await waitFor(() => expect(sent).toHaveLength(1), SLOW);
    expect(sent[0].body).not.toHaveProperty("documents");
  });

  it("never go missing in silence: a failed one holds the step until it is tried again", async () => {
    uploads = [500];
    await open();
    await toDocuments();
    await addFile();
    const again = await screen.findByRole("button", { name: en.common.retry }, SLOW);
    press(q.next);
    expect(await screen.findByText(steps.errDocsFailed)).toBeInTheDocument();
    fireEvent.click(again);
    await screen.findByText(steps.docsComplete, undefined, SLOW);
    press(q.next);
    await heading(q.stepContact);
  });
});

describe("after it is sent", { timeout: 30_000 }, () => {
  it("the request is in the list at once with its state, and the next form opens empty", async () => {
    await open();
    await toContact();
    press(q.submit);
    const row = await screen.findByRole("button", { name: /SQ-2026-0009/ }, SLOW);
    expect(row).toHaveTextContent(en.quote.stage.NEW);
    expect(screen.getByTestId("loc")).toHaveTextContent(/^\/portal\/requests$/);
    expect(screen.getByText(en.quote.sent)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: en.quote.new }));
    const sea = await screen.findByRole("radio", { name: rx("Sea Freight Import") }, SLOW);
    expect(sea).not.toBeChecked();
  });

  it("a refusal keeps every answer on the screen, and says so in the reader's words", async () => {
    sendAnswer = [500, { error: { code: "INTERNAL", message: "boom" } }];
    await open();
    await toContact();
    press(q.submit);
    const alert = await screen.findByRole("alert", undefined, SLOW);
    expect(alert).not.toHaveTextContent("boom");
    expect(field(q.phone)).toHaveValue("+237 600 000 001");
    expect(screen.getByTestId("loc")).toHaveTextContent("new=1");
  });

  it("what was typed is still there after leaving the page, kept apart from the website's own draft", async () => {
    const first = await open();
    await tapService("Sea Freight Import");
    await heading(steps.stepTerms);
    first.unmount();
    expect(sessionStorage.getItem("praxis.quote.draft")).toBeNull();
    await open();
    expect(await screen.findByRole("radio", { name: rx("Sea Freight Import") }, SLOW)).toBeChecked();
  });
});

describe("the way in", { timeout: 30_000 }, () => {
  it("opens from the list and from an old link, and one press goes back", async () => {
    await open("/portal/quotes?new=1");
    await screen.findByRole("radio", { name: rx("Sea Freight Import") }, SLOW);
    expect(screen.getByTestId("loc")).toHaveTextContent("/portal/requests?new=1");
    press(en.nav.requests);
    await waitFor(() => expect(screen.getByTestId("loc")).toHaveTextContent(/^\/portal\/requests$/));
  });

  it("reads in French", async () => {
    await act(async () => {
      await i18n.changeLanguage("fr");
    });
    await open();
    await screen.findByRole("heading", { name: rx(fr.quote.new) }, SLOW);
    await tapService("Sea Freight Import FR");
    await heading(stepsFr.stepTerms);
    expect(screen.getByRole("button", { name: rx(siteFr.site.quote.next) })).toBeInTheDocument();
  });
});
