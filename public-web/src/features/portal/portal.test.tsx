import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import i18n from "@/lib/i18n";
import { BrandingProvider } from "@/app/branding";
import { PortalError } from "@/lib/portal-api";
import { PortalApp } from "./portal-app";
import { parseAmount } from "./lib/numbers";
import { errorText } from "./ui/kit";
import { en, fr } from "./portal-copy";
import { en as steps } from "@/components/quote/quote-steps-copy";
import { en as port } from "@/components/ui/port-copy";

import { PLATE_GROUND_FLOOR, SCRIM_DOOR_VEIL, SCRIM_DOOR_WASH, SCRIM_FLOOR } from "@/components/site/hero-scrim";

/**
 * The client portal, rendered for real against a stubbed API.
 *
 * What is pinned here is what the redesign PROMISED, not how it is built:
 * sign-in starts from an email (a code, a password or Face ID come after it);
 * Home puts what we are waiting for first, each with its own verb; a colleague
 * given only Billing never reaches a shipment, even by typing the URL; and an
 * error reads in the client's language from its code, never as the server's
 * English message.
 */

type Json = Record<string, unknown> | unknown[];

const ME = (scope: "ALL" | "OPERATIONS" | "BILLING" = "ALL") => ({
  portal_user: { portal_user_id: "u1", email: "marie@acme.cm", full_name: "Marie Nguema" },
  grants: {
    CLIENT: { allowed: true, client_id: "c1", expires_at: null, access_scope: scope, is_client_admin: true },
    AUDITOR: { allowed: false, client_id: null, expires_at: null },
  },
  company: { client_id: "c1", name: "Acme Trading", legal_name: null, language: "en" },
});

const REQUEST = (over: Record<string, unknown> = {}) => ({
  client_request_id: "r1",
  dossier_id: "d1",
  dossier_ref: "PRX-1",
  source: "RULE",
  kind: "DOCUMENT",
  doc_type_code: "PACKING_LIST",
  doc_type_en: "Packing list",
  doc_type_fr: "Liste de colisage",
  title: null,
  note: null,
  due_on: null,
  status: "OPEN",
  answer_text: null,
  answer_doc_id: null,
  answer_doc_name: null,
  answered_at: null,
  review_note: null,
  created_at: "2026-09-01T10:00:00Z",
  ...over,
});

const HOME = {
  company: ME().company,
  scope: "ALL",
  shipments: { active_count: 0, items: [] },
  requests: {
    open_count: 2,
    in_review_count: 0,
    items: [REQUEST(), REQUEST({ client_request_id: "r2", kind: "INFO", doc_type_code: null, doc_type_en: null, title: "Consignee tax number" })],
  },
  billing: { totals: [], due_count: 0, overdue_count: 0, in_review_count: 0, next_due: null },
};

let routes: Record<string, (init?: RequestInit, url?: URL) => [number, Json]> = {};
const calls: string[] = [];

function stubApi(signedIn: boolean, extra: typeof routes = {}) {
  routes = {
    "/branding": () => [200, { data: { name: "Atlas Freight", primary: null, primaryForeground: null, logoUrl: null } }],
    "/portal/auth/refresh": () => (signedIn ? [200, { data: { access_token: "tok", refresh_token: null } }] : [401, { error: { code: "AUTH_REQUIRED" } }]),
    "/portal/me": () => [200, { data: ME() }],
    "/portal/client/home": () => [200, { data: HOME }],
    ...extra,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const path = url.pathname.replace("/api/tenant", "");
      calls.push(`${init?.method || "GET"} ${path}`);
      const hit = routes[path];
      const [status, body] = hit ? hit(init, url) : [404, { error: { code: "NOT_FOUND" } }];
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }),
  );
}

/** The upload path is XHR (for its progress events); route it through the same table. */
class FakeXHR {
  status = 0;
  responseText = "";
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private method = "GET";
  private url = "";
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader() {}
  send(body: FormData) {
    const path = new URL(this.url, "http://localhost").pathname.replace("/api/tenant", "");
    calls.push(`${this.method} ${path}`);
    const hit = routes[path];
    const [status, json] = hit ? hit({ method: this.method, body } as RequestInit) : [404, { error: { code: "NOT_FOUND" } }];
    setTimeout(() => {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 });
      this.status = status;
      this.responseText = JSON.stringify(json);
      this.onload?.();
    }, 0);
  }
}


function Loc() {
  const l = useLocation();
  return <span data-testid="loc">{`${l.pathname}${l.search}`}</span>;
}

async function mount(at: string) {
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

beforeEach(() => {
  calls.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  void i18n.changeLanguage("en");
});

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

describe("amounts, the way people type them", () => {
  it.each([
    ["3270500", 3270500],
    ["3,270,500", 3270500],
    ["3 270 500", 3270500],
    ["3.270.500", 3270500],
    ["1850,50", 1850.5],
    ["1850.50", 1850.5],
    ["1.850,50", 1850.5],
    ["1,850.50", 1850.5],
    ["18,000", 18000],
  ])("%s → %s", (raw, want) => {
    expect(parseAmount(raw)).toBe(want);
  });

  it("refuses what is not an amount", () => {
    expect(parseAmount("")).toBeNaN();
    expect(parseAmount("abc")).toBeNaN();
  });
});

describe("errors read in the client's language", () => {
  it("maps a server code to its sentence, never the server's words", async () => {
    await i18n.changeLanguage("fr");
    await import("./portal-i18n");
    const text = errorText(new PortalError("LAST_ADMIN", "Server English message", 409));
    expect(text).not.toContain("Server English");
    expect(text).toMatch(/administrateur/);
  });

  it("falls back to the generic line for a code it does not know", async () => {
    await import("./portal-i18n");
    expect(errorText(new PortalError("SOMETHING_NEW", "x", 500))).toBe(en.err.generic);
  });
});

describe("signing in", () => {
  it("starts from the email, and a valid one asks for a code", async () => {
    stubApi(false, { "/portal/auth/code": () => [200, { data: { ok: true } }] });
    const { container, findByText } = await mount("/portal/login");
    const email = await waitFor(() => {
      const el = container.querySelector<HTMLInputElement>('input[type="email"]');
      expect(el).toBeTruthy();
      return el!;
    });
    const go = await findByText(en.signin.continue);
    expect(go.closest("button")?.disabled).toBe(true);
    fireEvent.change(email, { target: { value: "marie@acme.cm" } });
    expect(go.closest("button")?.disabled).toBe(false);
    fireEvent.click(go);
    await findByText(en.signin.checkEmail);
    expect(calls).toContain("POST /portal/auth/code");
    // Six boxes, one code.
    expect(container.querySelectorAll(".pt-otp input")).toHaveLength(6);
  });

  it("greets a returning person by name on a device that remembers them", async () => {
    stubApi(false);
    localStorage.setItem("praxis.portal.known", JSON.stringify({ email: "marie@acme.cm", firstName: "Marie", company: "Acme Trading", passkeys: [] }));
    const { findByText } = await mount("/portal/login");
    await findByText(en.signin.welcomeBackNamed.replace("{{name}}", "Marie"));
    await findByText("Acme Trading");
  });

  it("fills in the email a shared sign-in link carries — and only an email", async () => {
    // "Send on WhatsApp" / "Copy link" (tenant review 29 Sep 2026, D4): the
    // link is /portal/login?email=…, never a set-password token.
    stubApi(false);
    const { container } = await mount("/portal/login?email=elisha%40goum.cm");
    const email = await waitFor(() => {
      const el = container.querySelector<HTMLInputElement>('input[type="email"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(email.value).toBe("elisha@goum.cm");
  });

  it("keeps the language of the link, so the portal is still in it without the link (POR-19)", async () => {
    stubApi(false);
    await mount("/portal/login?email=elisha%40goum.cm&lang=fr");
    await waitFor(() => expect(localStorage.getItem("praxis.lang")).toBe("fr"));
    expect(i18n.language).toBe("fr");
    await i18n.changeLanguage("en");
    localStorage.removeItem("praxis.lang");
  });

  it("opened inside WhatsApp's browser, says so and offers Chrome before the form", async () => {
    stubApi(false);
    const ua = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36 WhatsApp/2.24");
    try {
      const { findByTestId, findByText } = await mount("/portal/login");
      await findByTestId("portal-in-app-notice");
      await findByText(en.install.inAppChrome, { selector: "button" });
    } finally {
      ua.mockRestore();
    }
  });
});

describe("the door is the homepage's hero", () => {
  it("puts the form on dark glass that carries the dark theme with it", async () => {
    // The plate is dark glass in BOTH portal themes. `data-theme="dark"` is
    // what makes every field, switch and error inside paint from dark-theme
    // pairs; without it, a light-theme portal draws dark ink on dark glass.
    stubApi(false);
    const { container } = await mount("/portal/login");
    const plate = await waitFor(() => {
      const el = container.querySelector<HTMLElement>("main.pt-signin-plate");
      expect(el).toBeTruthy();
      return el!;
    });
    expect(plate.dataset.theme).toBe("dark");
    expect(plate.querySelector('input[type="email"]')).toBeTruthy();
    // The hero's own pass runs across this band too.
    expect(container.querySelector(".pt-signin .hero-beam-track .hero-beam")).toBeTruthy();
  });

  it("mounts the pass under the scrims and night under the copy", () => {
    // Paint order is the safety argument, as on the hero: the scrims render
    // after the beam, so on a photograph the measured wash caps it; night
    // renders after the scrims and before the plate, so it only ever darkens
    // what the copy stands on. A tidy-up that reorders these re-derives
    // contrast nobody measured.
    const source = readFileSync(join(__dirname, "auth/sign-in.tsx"), "utf8");
    const beam = source.indexOf('className="hero-beam-track"');
    const wash = source.indexOf("HERO_SCRIMS.css(SCRIM_DOOR_WASH)");
    const split = source.indexOf("HERO_SCRIMS.css(HERO_SCRIMS.split)");
    const night = source.indexOf('className="pt-signin-night"');
    const veil = source.indexOf("HERO_SCRIMS.css(SCRIM_DOOR_VEIL)");
    const copy = source.indexOf('className="pt-signin-copy"');
    const plate = source.indexOf('className="pt-signin-plate tilt-plate"');
    expect(beam).toBeGreaterThan(0);
    expect(beam).toBeLessThan(wash);
    expect(beam).toBeLessThan(split);
    expect(Math.max(wash, split)).toBeLessThan(night);
    expect(night).toBeLessThan(veil);
    expect(veil).toBeLessThan(copy);
    expect(copy).toBeLessThan(plate);
  });

  it("holds the hero's floor under the copy and the plate's floor everywhere else", () => {
    // Below `lg` the door's scrim is two layers: a veil that rides with the
    // copy and a wash over the band. The veil is held to the hero's own floor
    // wherever copy sits; the wash is under nothing but the plate, and is held
    // to the lightest ground the hero ever floats its plate over.
    for (const stop of SCRIM_DOOR_VEIL.stops) {
      if (stop.over) expect(stop.alpha).toBeGreaterThanOrEqual(SCRIM_FLOOR);
    }
    for (const stop of SCRIM_DOOR_WASH.stops) {
      expect(stop.over).toBe(false);
      expect(stop.alpha).toBeGreaterThanOrEqual(PLATE_GROUND_FLOOR);
      // …and it is still a wash, not the black rectangle it replaced.
      expect(stop.alpha).toBeLessThan(0.7);
    }
  });

  it("tells someone with only a tracking number that they need no account", async () => {
    stubApi(false);
    const { findByText } = await mount("/portal/login");
    const link = (await findByText(en.signin.trackLink)).closest("a");
    expect(link?.getAttribute("href")).toBe("/public/track");
  });

  it("switches the portal between light and dark from the door", async () => {
    stubApi(false);
    const { findByRole } = await mount("/portal/login");
    const toDark = await findByRole("button", { name: en.signin.themeDark });
    fireEvent.click(toDark);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("praxis.portal.theme")).toBe("dark");
    // The label names what the next press will do.
    fireEvent.click(await findByRole("button", { name: en.signin.themeLight }));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("praxis.portal.theme")).toBe("light");
  });
});

describe("home", () => {
  it("puts what we are waiting for first, each with its own verb", async () => {
    stubApi(true);
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, getByText } = await mount("/portal");
    await findByText(en.home.needsYou);
    getByText("Packing list");
    getByText("Consignee tax number");
    getByText(en.req.upload);
    getByText(en.req.answer);
  });
});

describe("the dates of a shipment (owner, 26/12/2026: no date until somebody enters one)", () => {
  const CARD = {
    dossier_id: "d1", ref: "ATL-1", title: null, status: "IN_PROGRESS", mode: "SEA", service: "Sea import", origin: null, destination: null, arrival: null, arrived: false,
    transport_ref: null, conveyance: null, progress: { done: 1, total: 3, percent: 33 }, current_step: "Discharged", current_status: "IN_PROGRESS", next_due: null, last_update: null, created_at: "2026-09-01T10:00:00Z", open_requests: 0,
  };
  const step = (code: string, over = {}) => ({ code, label: code, status: "PENDING", milestone_instance_id: code, ...over });
  const lines = async (discharged = {}, delivery = {}) => {
    const milestones = [step("Arrived", { status: "DONE", completed_at: "2027-01-05T10:00:00Z" }), step("Discharged", discharged), step("Delivery", { is_delivery: true, ...delivery })];
    stubApi(true, {
      "/portal/client/shipments/d1": () => [200, { data: { shipment: CARD, milestones, assumptions: [], facts: null, requests: [], documents: [], invoices: [] } }],
      "/portal/client/tickets": () => [200, { data: [] }],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, container } = await mount("/portal/shipments/d1");
    await findByText("Delivery");
    return [...container.querySelectorAll(".pt-step")].map((li) => [...li.querySelectorAll("p")].slice(1).map((p) => p.textContent).join(" "));
  };

  it("the delivery is to be confirmed, then promised; the other steps promise nothing", async () => {
    expect(await lines()).toEqual(["05 Jan 2027", "", en.ship.dateToConfirm]);
  });

  it("is promised once somebody has entered the date", async () => {
    expect(await lines({}, { promised_on: "2027-01-15" })).toEqual(["05 Jan 2027", "", "Promised for 15 Jan 2027"]);
  });

  it("a company that shows its estimates has them marked so, and a step on hold says both", async () => {
    expect(await lines({ status: "BLOCKED", estimated_on: "2027-01-07" }, { estimated_on: "2027-01-15" }))
      .toEqual(["05 Jan 2027", `${en.ship.onHold} Estimated 07 Jan 2027`, "Estimated 15 Jan 2027"]);
  });
});

describe("a shipment whose file is closed", () => {
  const CARD = {
    dossier_id: "d1", ref: "ATL-1", title: null, status: "COMPLETED", mode: "SEA", service: "Sea import", origin: null, destination: null, arrival: null, arrived: false,
    transport_ref: null, conveyance: null, progress: { done: 1, total: 4, percent: 25 }, current_step: null, current_status: null, next_due: null, last_update: null, created_at: "2026-09-01T10:00:00Z", open_requests: 0,
  };
  const STEPS = ["DONE", "PENDING", "PENDING", "PENDING"].map((status, i) => ({ code: `S${i}`, label: `Step ${i}`, status, milestone_instance_id: `m${i}` }));

  it("says finished, cancelled or all steps done, whichever is true", async () => {
    stubApi(true, {
      "/portal/client/shipments": () => [200, { data: [CARD, { ...CARD, dossier_id: "d2", ref: "ATL-2", status: "CANCELLED" }, { ...CARD, dossier_id: "d3", ref: "ATL-3", progress: { done: 4, total: 4, percent: 100 } }] }],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, queryByText } = await mount("/portal/shipments");
    const card = async (ref: string) => (await findByText(ref)).closest("a") as HTMLElement;
    expect(await card("ATL-1")).toHaveTextContent(en.ship.closedLine);
    expect(await card("ATL-1")).not.toHaveTextContent(en.ship.allDone);
    expect(await card("ATL-2")).toHaveTextContent(en.ship.cancelledLine);
    expect(await card("ATL-3")).toHaveTextContent(en.ship.allDone);
    // None of them is waiting to start.
    expect(queryByText(en.ship.settingUp)).toBeNull();
  });

  it("shows no step as the current one on its page", async () => {
    stubApi(true, {
      "/portal/client/shipments/d1": () => [200, { data: { shipment: { ...CARD, status: "CANCELLED" }, milestones: STEPS, assumptions: [], facts: null, requests: [], documents: [], invoices: [] } }],
      "/portal/client/tickets": () => [200, { data: [] }],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, container } = await mount("/portal/shipments/d1");
    expect(await findByText(en.ship.cancelledLine)).toBeInTheDocument();
    expect(container.querySelector('[data-state="current"]')).toBeNull();
    expect(container.querySelectorAll('[data-state="done"]')).toHaveLength(1);
  });

  it("prints the team's note under its stage, as it was typed", async () => {
    const note = "Terminal closed until Monday.\nWe go back on Tuesday.";
    stubApi(true, {
      "/portal/client/shipments/d1": () => [200, { data: { shipment: { ...CARD, status: "OPEN" }, milestones: STEPS.map((s, i) => ({ ...s, progress_note: i === 1 ? note : null })), assumptions: [], facts: null, requests: [], documents: [], invoices: [] } }],
      "/portal/client/tickets": () => [200, { data: [] }],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, container } = await mount("/portal/shipments/d1");
    const line = await findByText(/^Terminal closed until Monday\./);
    expect(line.textContent).toBe(note);
    expect(line).toHaveClass("whitespace-pre-line");
    expect(line.closest("li")).toHaveTextContent("Step 1");
    expect(container.querySelectorAll(".whitespace-pre-line")).toHaveLength(1);
  });

  it("opens and saves the document shown on a step, and offers none on the others", async () => {
    const shown = { original_name: "declaration.pdf", name_en: "Customs Declaration", name_fr: "Déclaration en douane" };
    stubApi(true, {
      "/portal/client/shipments/d1": () => [200, { data: { shipment: { ...CARD, status: "OPEN" }, milestones: STEPS.map((s, i) => ({ ...s, document: i === 0 ? shown : null })), assumptions: [], facts: null, requests: [], documents: [], invoices: [] } }],
      "/portal/client/tickets": () => [200, { data: [] }],
      "/portal/client/shipments/d1/stages/m0/document": () => [200, {}],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const saved = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    URL.createObjectURL = vi.fn(() => "blob:file");
    URL.revokeObjectURL = vi.fn();
    const { findByRole, getAllByRole, getByRole } = await mount("/portal/shipments/d1");
    const name = await findByRole("button", { name: "Open Customs Declaration" });
    expect(name.closest("li")).toHaveTextContent("Step 0");
    expect(getAllByRole("button", { name: /^Open Customs/ })).toHaveLength(1);
    // A tab is asked for before the wait; refused one, the file is saved instead.
    fireEvent.click(name);
    expect(opened).toHaveBeenCalledWith("", "_blank");
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    fireEvent.click(getByRole("button", { name: "Download Customs Declaration" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c === "GET /portal/client/shipments/d1/stages/m0/document")).toHaveLength(2);
    saved.mockRestore();
    opened.mockRestore();
  });
});

describe("a colleague given only Billing", () => {
  it("never reaches a shipment, even by typing the address", async () => {
    stubApi(true, { "/portal/me": () => [200, { data: ME("BILLING") }] });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { getByTestId, container } = await mount("/portal/shipments");
    await waitFor(() => expect(getByTestId("loc").textContent).toBe("/portal"));
    // …and the tab bar does not offer it either.
    const labels = [...container.querySelectorAll(".pt-tab")].map((n) => n.textContent);
    expect(labels).not.toContain(en.nav.shipments);
    expect(calls).not.toContain("GET /portal/client/shipments");
  });
});

describe("an auditor", () => {
  const AUDITOR_ME = {
    portal_user: { portal_user_id: "a1", email: "audit@firm.cm", full_name: "Awa Fotso" },
    grants: {
      CLIENT: { allowed: false, client_id: null, expires_at: null },
      AUDITOR: { allowed: true, client_id: null, expires_at: "2027-03-10T23:59:59.999Z" },
    },
    company: null,
  };
  const ROW = (id: number, over: Record<string, unknown> = {}) => ({
    ledger_id: String(id),
    action: "invoice.posted",
    entity_ref: `invoice:${id}`,
    entity_label: `INV-${id}`,
    entity_noun: "Invoice",
    actor_name: "Paul Mbarga",
    created_at: "2026-12-01T09:30:00Z",
    ...over,
  });

  it("opens on the full Audit Log, read-only, and Load More asks for the rows before the last", async () => {
    const asked: string[] = [];
    stubApi(true, {
      "/portal/me": () => [200, { data: AUDITOR_ME }],
      "/portal/auditor/audit-log": (_init, url) => {
        asked.push(url?.search ?? "");
        const before = url?.searchParams.get("before");
        return before
          ? [200, { data: [ROW(1, { actor_name: null, action: "settings.changed" })], meta: { has_more: false, limit: 50 } }]
          : [200, { data: [ROW(3), ROW(2)], meta: { has_more: true, limit: 50 } }];
      },
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const view = await mount("/portal");
    await waitFor(() => expect(view.getByText("INV-3", { exact: false })).toBeTruthy());
    expect(view.getByText(en.audit.readOnly, { exact: false })).toBeTruthy();
    // Nothing on the screen writes: no upload, no request form, no send.
    expect(view.container.querySelector("textarea")).toBeNull();
    expect(view.queryByText(/request a document/i)).toBeNull();

    fireEvent.click(view.getByRole("button", { name: new RegExp(en.audit.loadMore, "i") }));
    await waitFor(() => expect(view.getByText(en.audit.system, { exact: false })).toBeTruthy());
    expect(asked.some((q) => q.includes("before=2"))).toBe(true);
    expect(view.queryByRole("button", { name: new RegExp(en.audit.loadMore, "i") })).toBeNull();
    // The Audit Log only ever reads.
    expect(calls.filter((c) => c.includes("/portal/auditor") && !c.startsWith("GET "))).toEqual([]);
  });

  const CONVO = {
    group_id: "g1",
    staff: { user_id: "u1", name: "Grace Mbah" },
    last: { body: "Here is the March statement.", at: "2026-12-09T10:00:00Z", mine: false, attachments: 1 },
    unread: 1,
  };
  const MESSAGES = [
    { message_id: "m1", body: "Could I have the March bank statement?", created_at: "2026-12-09T09:00:00Z", from_auditor: true, mine: true, sender_name: null, attachments: [] },
    {
      message_id: "m2",
      body: "Here is the March statement.",
      created_at: "2026-12-09T10:00:00Z",
      from_auditor: false,
      mine: false,
      sender_name: "Grace Mbah",
      attachments: [{ attachment_id: "f1", kind: "FILE", file_name: "march.pdf", mime_type: "application/pdf", byte_size: 1200, width: null, height: null, duration_ms: null }],
    },
  ];

  it("asks a member of staff by name, and the conversation opens", async () => {
    let started: unknown = null;
    stubApi(true, {
      "/portal/me": () => [200, { data: AUDITOR_ME }],
      "/portal/auditor/conversations": (init) => {
        if (init?.method === "POST") {
          started = JSON.parse(String(init.body));
          return [201, { data: { group_id: "g1", staff: { user_id: "u1", name: "Grace Mbah" } } }];
        }
        return [200, { data: started ? [CONVO] : [] }];
      },
      "/portal/auditor/people": () => [200, { data: [{ user_id: "u1", full_name: "Grace Mbah" }] }],
      "/portal/auditor/conversations/g1/messages": () => [200, { data: { group_id: "g1", messages: [] } }],
      "/portal/auditor/conversations/g1/read": () => [200, { data: { ok: true } }],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const view = await mount("/portal/messages");
    await waitFor(() => expect(view.getByText(en.auditorChat.none)).toBeTruthy());

    fireEvent.click(view.getByRole("button", { name: new RegExp(en.auditorChat.ask, "i") }));
    const person = await waitFor(() => view.getByRole("button", { name: /Grace Mbah/ }));
    fireEvent.click(person);
    await waitFor(() => expect(started).toEqual({ user_id: "u1" }));
    await waitFor(() => expect(view.getByText(en.auditorChat.emptyTitle)).toBeTruthy());
  });

  it("reads a conversation, opens staff's file from its own route, and offers no location", async () => {
    stubApi(true, {
      "/portal/me": () => [200, { data: AUDITOR_ME }],
      "/portal/auditor/conversations": () => [200, { data: [CONVO] }],
      "/portal/auditor/conversations/g1/messages": () => [200, { data: { group_id: "g1", messages: MESSAGES } }],
      "/portal/auditor/conversations/g1/read": () => [200, { data: { ok: true } }],
      "/portal/auditor/conversations/g1/messages#send": () => [201, { data: { message_id: "m3", created_at: "2026-12-10T10:00:00Z" } }],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const view = await mount("/portal/messages/g1");
    await waitFor(() => expect(view.getByText("Could I have the March bank statement?")).toBeTruthy());
    expect(view.getAllByText("Here is the March statement.").length).toBeGreaterThan(0);
    expect(view.getByText("march.pdf")).toBeTruthy();
    // Opened: the read mark is set.
    await waitFor(() => expect(calls).toContain("POST /portal/auditor/conversations/g1/read"));

    fireEvent.click(view.getByRole("button", { name: new RegExp(en.chat.attach, "i") }));
    await waitFor(() => expect(view.getByText(en.chat.photosFiles)).toBeTruthy());
    expect(view.queryByText(en.chat.location)).toBeNull();
  });
});

describe("an invoice's supporting documents", () => {
  const INVOICE = {
    invoice_id: "i1",
    doc_number: "FAC-2026-1182",
    issued_on: "2026-09-20",
    payment_due_on: "2026-10-20",
    days_to_due: 22,
    currency: "XAF",
    total: 1850000,
    paid: 0,
    in_review: 0,
    outstanding: 1850000,
    state: "DUE",
    dossier_id: "d1",
    dossier_ref: "PRX-1",
    documents_count: 2,
  };
  const DETAIL = {
    invoice: {
      invoice_id: "i1",
      doc_number: "FAC-2026-1182",
      issued_on: "2026-09-20",
      payment_due_on: "2026-10-20",
      status: "ISSUED_LOCKED",
      currency: "XAF",
      service_ht: 350000,
      disbursement_total: 1400000,
      vat_total: 100000,
      total_ttc: 1850000,
    },
    lines: [
      { label: "Port charges (PAD)", amount: 900000, tax: null, is_disbursement: true },
      { label: "Customs formalities", amount: 850000, tax: null, is_disbursement: false },
    ],
    made_of: [
      { label: "Services, taxed", amount: 350000 },
      { label: "VAT 19.25%", amount: 100000 },
      { label: "Disbursement", amount: 1400000 },
    ],
    summary: INVOICE,
    how_to_pay: null,
    documents: {
      published_at: "2026-09-27T10:00:00Z",
      items: [
        { doc_id: "v1", position: 1, label: "Port charges (PAD)", name: "pad-receipt", ext: "pdf" },
        { doc_id: "v2", position: 2, label: "Demurrage", name: "Maersk demurrage", ext: "pdf" },
      ],
    },
  };
  const billing = (zip: [number, Json]) => ({
    "/portal/client/billing": () => [200, { data: { totals: [], invoices: [INVOICE], proofs: [], pay_to: [] } }] as [number, Json],
    "/portal/client/invoice/i1": () => [200, { data: DETAIL }] as [number, Json],
    "/portal/client/invoice/i1/documents/zip": () => zip,
  });

  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:zip"), revokeObjectURL: vi.fn() }));
    // The Save-As anchor: jsdom would try to navigate to the blob.
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the paperclip on the row, and one tap downloads the invoice and every document as a ZIP", async () => {
    stubApi(true, billing([200, { ok: true }]));
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, getByText, getByRole } = await mount("/portal/billing");
    // The row says how many documents come with the invoice, in words for a screen reader.
    getByText("Supporting documents: 2", { selector: ".sr-only" });
    fireEvent.click(getByText("FAC-2026-1182"));
    await findByText(en.bill.docs.title);
    fireEvent.click(getByRole("button", { name: en.bill.docs.all }));
    await waitFor(() => expect(calls).toContain("GET /portal/client/invoice/i1/documents/zip"));
    // The single files wait behind a tap.
    expect(document.body.textContent).not.toContain("Maersk demurrage");
    fireEvent.click(getByRole("button", { name: en.bill.docs.show }));
    getByText("Maersk demurrage");
  });

  it("offers the one PDF they were emailed, when that is how it was sent", async () => {
    const routes = billing([200, { ok: true }]);
    const sent = { ...DETAIL, documents: { ...DETAIL.documents, has_package: true } };
    stubApi(true, {
      ...routes,
      "/portal/client/invoice/i1": () => [200, { data: sent }] as [number, Json],
      "/portal/client/invoice/i1/documents/package": () => [200, { ok: true }] as [number, Json],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, getByText, getByRole } = await mount("/portal/billing");
    fireEvent.click(getByText("FAC-2026-1182"));
    await findByText(en.bill.docs.title);
    fireEvent.click(getByRole("button", { name: en.bill.docs.onePdf }));
    await waitFor(() => expect(calls).toContain("GET /portal/client/invoice/i1/documents/package"));
    // The separate files stay one tap away.
    getByRole("button", { name: en.bill.docs.all });
  });

  it("reads as the printed invoice does: one row to a family, and what the total is made of", async () => {
    stubApi(true, billing([200, { ok: true }]));
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, getByText } = await mount("/portal/billing");
    fireEvent.click(getByText("FAC-2026-1182"));
    const said = (el: Element | null | undefined) => el?.textContent?.replace(/\u00a0/g, " ");
    expect(said((await findByText("Customs formalities")).closest("li"))).toBe("Customs formalities850,000 XAF");
    const total = (label: string) => said(getByText(label).parentElement);
    expect(total("Services, taxed")).toBe("Services, taxed350,000 XAF");
    expect(total("VAT 19.25%")).toBe("VAT 19.25%100,000 XAF");
    expect(total("Disbursement")).toBe("Disbursement1,400,000 XAF");
  });

  it("says so when the documents are too large to download together", async () => {
    stubApi(true, billing([413, { error: { code: "BUNDLE_TOO_LARGE", message: "server words" } }]));
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, getByText, getByRole } = await mount("/portal/billing");
    fireEvent.click(getByText("FAC-2026-1182"));
    await findByText(en.bill.docs.title);
    fireEvent.click(getByRole("button", { name: en.bill.docs.all }));
    await findByText(en.err.BUNDLE_TOO_LARGE);
  });
});

describe("the chat", () => {
  const THREADS = [
    { thread: "general", dossier_id: null, dossier_ref: null, dossier_status: null, unread: 1, last: { direction: "STAFF", mine: false, preview: "Your statement is ready.", kind: "TEXT", at: "2026-09-28T08:00:00Z" } },
    { thread: "11111111-1111-4111-8111-111111111111", dossier_id: "11111111-1111-4111-8111-111111111111", dossier_ref: "PRX-9", dossier_status: "IN_PROGRESS", unread: 2, last: { direction: "STAFF", mine: false, preview: null, kind: "IMAGE", at: "2026-09-28T09:00:00Z" } },
  ];
  const PAGE = {
    thread: "general",
    dossier_ref: null,
    has_more: false,
    messages: [
      {
        message_id: "m1", dossier_id: null, dossier_ref: null, direction: "STAFF", body: "Your statement is ready.", created_at: "2026-09-28T08:00:00Z",
        author: { name: "Paul Ekambi", email: null }, mine: false, seen: null, milestone: null, location: null, attachments: [],
      },
    ],
  };
  const chatRoutes = (sent: RequestInit[] = []) => ({
    "/portal/client/home": () => [200, { data: { ...HOME, chat: { unread: 3 } } }] as [number, Json],
    "/portal/client/chat/threads": () => [200, { data: THREADS }] as [number, Json],
    "/portal/client/chat/unread": () => [200, { data: { unread: 0 } }] as [number, Json],
    "/portal/client/chat/messages": (init?: RequestInit) => {
      if (init?.method === "POST") {
        sent.push(init);
        return [201, { data: { ...PAGE.messages[0], message_id: "m2", direction: "CLIENT", body: "Thank you!", mine: true, seen: false, author: { name: null, email: "marie@acme.cm" } } }] as [number, Json];
      }
      return [200, { data: PAGE }] as [number, Json];
    },
    "/portal/client/chat/read": () => [200, { data: { thread: "general" } }] as [number, Json],
  });

  it("puts the unread count on the chat button and lists General before the shipments", async () => {
    stubApi(true, chatRoutes());
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { container, findByText, getByText } = await mount("/portal");
    const fab = container.querySelector(".pt-fab") as HTMLButtonElement;
    await waitFor(() => expect(fab.textContent).toContain("3"));
    fireEvent.click(fab);
    await findByText(en.chat.general);
    const rows = [...document.querySelectorAll(".pt-chat-thread")].map((n) => n.textContent || "");
    expect(rows[0]).toContain(en.chat.general);
    expect(rows[1]).toContain("PRX-9");
    // A photo with no words reads as what it is.
    expect(rows[1]).toContain(en.chat.kind.IMAGE);
    getByText(en.chat.newAbout);
  });

  it("opens a conversation, marks it read, and sends as a multipart message", async () => {
    const sent: RequestInit[] = [];
    stubApi(true, chatRoutes(sent));
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { container, findByText, getByLabelText, getByRole } = await mount("/portal");
    fireEvent.click(container.querySelector(".pt-fab") as HTMLButtonElement);
    fireEvent.click(await findByText(en.chat.general));
    await findByText("Your statement is ready.", { selector: ".pt-chat-text" });
    await waitFor(() => expect(calls).toContain("POST /portal/client/chat/read"));
    const box = getByLabelText(en.chat.placeholder);
    fireEvent.change(box, { target: { value: "Thank you!" } });
    fireEvent.click(getByRole("button", { name: en.chat.send }));
    await findByText("Thank you!", { selector: ".pt-chat-text" });
    await waitFor(() => expect(sent).toHaveLength(1));
    const form = sent[0].body as FormData;
    expect(form.get("thread")).toBe("general");
    expect(form.get("body")).toBe("Thank you!");
    // The new thread API, never the first portal's flat endpoint.
    expect(calls).not.toContain("POST /portal/client/messages");
  });

  it("opens straight into a conversation from a notification's link, then drops the parameter", async () => {
    stubApi(true, chatRoutes());
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, getByTestId } = await mount("/portal?chat=general");
    // General, opened — its message on screen without touching the list.
    await findByText("Your statement is ready.", { selector: ".pt-chat-text" });
    await waitFor(() => expect(getByTestId("loc").textContent).toBe("/portal"));
  });

  it("gives a Billing-only colleague no way to start a shipment conversation", async () => {
    stubApi(true, { ...chatRoutes(), "/portal/me": () => [200, { data: ME("BILLING") }] });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { container, findByText, queryByText } = await mount("/portal");
    fireEvent.click(container.querySelector(".pt-fab") as HTMLButtonElement);
    await findByText(en.chat.general);
    expect(queryByText(en.chat.newAbout)).toBeNull();
  });
});

describe("notifications", () => {
  const SETTINGS = {
    language: null,
    topics: [
      { topic: "MESSAGES", email: true, push: true },
      { topic: "REQUESTS", email: true, push: true },
      { topic: "BILLING", email: true, push: true },
      { topic: "PROPOSALS", email: true, push: true },
      { topic: "SHIPMENTS", email: false, push: true },
    ],
    push: { configured: true, public_key: "BPUBLIC", devices: 0 },
  };

  it("lists each topic with its two switches, and saves a change at once", async () => {
    const saved: unknown[] = [];
    stubApi(true, {
      "/portal/client/team": () => [200, { data: { can_manage: false, members: [] } }],
      "/portal/auth/passkeys": () => [200, { data: [] }],
      "/portal/auth/sessions": () => [200, { data: [] }],
      "/portal/client/notifications": (init?: RequestInit) => {
        if (init?.method === "POST") {
          const body = JSON.parse(String(init.body));
          saved.push(body);
          return [200, { data: { language: null, topics: body.topics } }];
        }
        return [200, { data: SETTINGS }];
      },
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByRole, getByRole } = await mount("/portal/account");
    const shipments = await findByRole("group", { name: en.notify.topic.SHIPMENTS });
    const email = shipments.querySelector("button") as HTMLButtonElement;
    expect(email.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(email);
    await waitFor(() => expect(saved).toHaveLength(1));
    const body = saved[0] as { topics: { topic: string; email: boolean }[] };
    expect(body.topics.find((x) => x.topic === "SHIPMENTS")?.email).toBe(true);
    await waitFor(() => expect(email.getAttribute("aria-pressed")).toBe("true"));
    // jsdom has no service worker: this device says so instead of offering a switch.
    expect(getByRole("group", { name: en.notify.topic.MESSAGES })).toBeTruthy();
  });
});

describe("a request, opened (meeting 6, item 2.9)", { timeout: 20000 }, () => {
  const DETAIL = {
    quote_request_id: "q-1",
    public_ref: "SQ-2026-0003",
    stage: "MEETING",
    created_at: "2026-09-29T08:00:00Z",
    service: { service_type_id: "s-sea-imp", name_en: "Sea Freight Import", name_fr: "Fret Maritime Import", card: "SEA", flow: "IMPORT", enquiry_shape: "ROUTE", incoterms: [] },
    service_category: "Sea Freight Import",
    hinterland_direction: null,
    origin_location: "Shanghai",
    destination_location: "Douala",
    collection_location: null,
    delivery_location: null,
    warehouse_location: null,
    warehouse_duration: null,
    incoterm: "TBD",
    estimated_weight: 25000,
    cargo_description: "Ceramic tiles",
    requester_name: "Elisha Godwin",
    documents: [{ id: "att-1", name: "invoice.pdf", document_kind: "COMMERCIAL_INVOICE", kind: "PRIMARY", created_at: "2026-09-29T08:00:00Z" }],
    // CONTACTED then MEETING both read "Under review": drawn once.
    timeline: [
      { stage: "NEW", at: "2026-09-29T08:00:00Z" },
      { stage: "CONTACTED", at: "2026-09-29T09:00:00Z" },
      { stage: "MEETING", at: "2026-09-30T09:00:00Z" },
    ],
    quotation: { quotation_id: "88888888-8888-4888-8888-888888888888", doc_number: "QUO-2026-0007", status: "SENT", currency: "XAF", total: 1100000, created_at: "2026-09-30T09:00:00Z" },
  };

  it("shows the scope, the documents, the stage as a timeline and the quotation that answered it", async () => {
    stubApi(true, {
      "/portal/client/quote-requests": () => [200, { data: [] }],
      "/portal/client/quote-requests/q-1": () => [200, { data: DETAIL }],
    });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, getByText, getAllByText, container } = await mount("/portal/quotes?request=q-1");
    await findByText("Sea Freight Import");
    getByText("Shanghai");
    getByText("invoice.pdf");
    getByText(en.quote.detail.toBeDetermined);
    // The pill and the timeline's last step: Under review, never a status word.
    expect(getAllByText(en.quote.stage.MEETING).length).toBeGreaterThan(0);
    const steps_ = [...container.querySelectorAll("ol li")].map((li) => li.textContent || "");
    expect(steps_).toHaveLength(2);
    expect(steps_[0]).toContain(en.quote.stage.NEW);
    expect(steps_[1]).toContain(en.quote.stage.CONTACTED);
    getByText(/QUO-2026-0007/);
    getByText(steps.docsAdd);
  });
});

describe("a request's stage, in the client's words (lean revamp PR 6)", { timeout: 20000 }, () => {
  it("maps each stage to its words, in English and French", () => {
    expect(en.quote.stage).toEqual({
      NEW: "Received",
      CONTACTED: "Under review",
      MEETING: "Under review",
      QUOTED: "Quoted",
      WON: "Accepted",
      LOST: "Closed",
    });
    expect(fr.quote.stage).toEqual({
      NEW: "Reçue",
      CONTACTED: "En cours d’étude",
      MEETING: "En cours d’étude",
      QUOTED: "Chiffrée",
      WON: "Acceptée",
      LOST: "Clôturée",
    });
  });

  it("lists each request under its stage, never its status", async () => {
    const ROW = (stage: string, ref: string) => ({
      quote_request_id: `q-${ref}`, public_ref: ref, stage, service_category: "Sea Freight Import", service_type: null, service_type_id: null,
      service: null, hinterland_direction: null, origin_location: "Shanghai", destination_location: "Douala", collection_location: null,
      delivery_location: null,
      warehouse_location: null, warehouse_duration: null, incoterm: "FOB", estimated_weight: null, cargo_description: null,
      documents: 0, created_at: "2026-09-29T08:00:00Z",
    });
    const stages = ["NEW", "CONTACTED", "MEETING", "QUOTED", "WON", "LOST"] as const;
    stubApi(true, { "/portal/client/quote-requests": () => [200, { data: stages.map((x, i) => ROW(x, `SQ-${i}`)) }] });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, container } = await mount("/portal/requests");
    await findByText("SQ-0");
    const rows = [...container.querySelectorAll("main .pt-row")].map((n) => n.textContent || "");
    stages.forEach((stage, i) => {
      const row = rows.find((r) => r.includes(`SQ-${i}`)) || "";
      expect(row).toContain(en.quote.stage[stage]);
    });
  });
});



describe("quotations (meeting 6, PR 4)", { timeout: 20000 }, () => {
  const Q = "88888888-8888-4888-8888-888888888888";
  const P = "77777777-7777-4777-8777-777777777777";
  const CARD = {
    quotation_id: Q, doc_number: "QUO-2026-0007", title: "Two containers of tiles", status: "SENT", waiting: true, currency: "XAF", total_ht: 1000000, total: 1100000,
    service: "Sea Freight Import", route: { from: "Shanghai", to: "Douala" }, incoterm: "FOB", valid_until: "2099-12-31",
    sent_on: "2026-09-25T09:00:00Z", request: { quote_request_id: "q-1", public_ref: "SQ-2026-0003" }, dossier_ref: null,
  };
  const OLD = { ...CARD, quotation_id: "99999999-9999-4999-8999-999999999999", doc_number: "QUO-2026-0001", title: null, status: "ACCEPTED", waiting: false, sent_on: "2026-09-27T09:00:00Z", request: null };
  const DETAIL = {
    quotation: {
      ...CARD,
      payment_terms_days: 30,
      // What the total adds up from, in the PDF's own words.
      totals: {
        ht: 1000000, vat: 100000, ttc: 1100000,
        made_of: [
          { label: "Services, taxed", amount: 600000 },
          { label: "VAT 19.25%", amount: 100000 },
          { label: "Disbursement", amount: 400000 },
        ],
        rate_note: null,
      },
      // The price table's rows exactly as the PDF prints them.
      lines: [
        { kind: "group", label: "Port charges", qty: null, unit_price: null, amount: 400000, vat_rate: null, is_disbursement: true },
        { kind: "family", label: "Our services", qty: null, unit_price: null, amount: null, vat_rate: null, is_disbursement: false },
        { kind: "line", label: "Customs file", qty: 1, unit_price: 250000, amount: 250000, vat_rate: 19.25, is_disbursement: false },
        { kind: "line", label: "Truck to the warehouse", qty: 2.5, unit_price: 140000, amount: 350000, vat_rate: 19.25, is_disbursement: false },
      ],
      decline_reason: null,
      answered_at: null,
    },
    signature: null,
    signing: { available: true, cards: [{ preset_code: "STAMP", label: "Stamp", blurb: null }] },
    decline_reasons: [{ reason_code: "PRICE", label: "The price" }],
  };
  const SIGN_START = {
    signer: { full_name: "Marie Nguema", email_masked: "m***@acme.cm" },
    cards: [{ preset_code: "STAMP", label: "Stamp", blurb: null }],
    otp: { sent_to: "m***@acme.cm", expires_at: "2099-01-01T00:00:00Z", attempts_remaining: 5, resends_remaining: 3, cooldown_until: null, verified_at: null },
  };
  const offerRoutes = (extra: typeof routes = {}) => ({
    "/portal/client/home": () => [200, { data: { ...HOME, quotations: { pending_count: 1 } } }] as [number, Json],
    "/portal/client/quotations": () => [200, { data: [OLD, CARD] }] as [number, Json],
    [`/portal/client/quotations/${Q}`]: () => [200, { data: DETAIL }] as [number, Json],
    ...extra,
  });

  it("has a line each for requests and quotations on a desk, and the quotations line counts what waits", async () => {
    stubApi(true, offerRoutes());
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { container } = await mount("/portal");
    const side = container.querySelector(".pt-sidebar") as HTMLElement;
    await waitFor(() => expect(within(side).getByRole("link", { name: new RegExp(en.nav.quotations) }).textContent).toContain("1"));
    within(side).getByRole("link", { name: en.nav.requests });
    // The phone keeps five slots: one Quotes slot for both pages.
    const bar = container.querySelector(".pt-tabbar") as HTMLElement;
    expect(within(bar).getAllByRole("link")).toHaveLength(5);
    within(bar).getByRole("link", { name: new RegExp(en.nav.quotes) });
  });

  it("lists quotations only, as cards, waiting first, and asks for no proposals", async () => {
    stubApi(true, offerRoutes());
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, container, queryByRole } = await mount("/portal/quotations");
    await findByText("QUO-2026-0007");
    await findByText("QUO-2026-0001");
    const cards = [...container.querySelectorAll("main .pt-card-press")].map((n) => n.textContent || "");
    expect(cards).toHaveLength(2);
    // The one waiting for an answer comes first, even though it is older.
    expect(cards[0]).toContain("QUO-2026-0007");
    expect(cards[0]).toContain("SQ-2026-0003");
    expect(cards[0]).toContain(en.offer.status.SENT);
    // Each says what it is for, so two offers for one service read apart; one
    // that carries no subject says its service.
    expect(cards[0]).toContain("Two containers of tiles");
    expect(cards[1]).toContain("Sea Freight Import");
    // No tabs any more: there is one kind of offer.
    expect(queryByRole("group", { name: en.nav.quotations })).toBeNull();
    expect(calls.some((c) => c.includes("/proposals"))).toBe(false);
  });

  it("keeps /portal/quotes working: a proposal link lands on Quotations, anything else on Requests", async () => {
    stubApi(true, { ...offerRoutes(), "/portal/client/quote-requests": () => [200, { data: [] }] });
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { getByTestId } = await mount("/portal/quotes");
    await waitFor(() => expect(getByTestId("loc").textContent).toBe("/portal/requests"));
  });

  it("lands an old proposal link on Quotations, the parameter dropped", async () => {
    stubApi(true, offerRoutes());
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { getByTestId, findByText } = await mount(`/portal/quotes?proposal=${P}`);
    await findByText("QUO-2026-0007");
    await waitFor(() => expect(getByTestId("loc").textContent).toBe("/portal/quotations"));
    expect(calls.some((c) => c.includes("/proposals"))).toBe(false);
  });

  it("keeps the phone's Quotes switch, counting what waits", async () => {
    stubApi(true, offerRoutes());
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByRole, getByTestId } = await mount("/portal/quotations");
    const toRequests = await findByRole("button", { name: en.offer.switchRequests });
    await waitFor(async () => expect((await findByRole("button", { name: new RegExp(`^${en.offer.switchQuotations}`) })).textContent).toContain("1"));
    fireEvent.click(toRequests);
    await waitFor(() => expect(getByTestId("loc").textContent).toBe("/portal/requests"));
  });

  it("opens a card to the whole offer (details, the families and the totals as printed) and back", async () => {
    stubApi(true, offerRoutes());
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, getByText, getByTestId, getAllByText } = await mount("/portal/quotations");
    fireEvent.click(await findByText("QUO-2026-0007"));
    await waitFor(() => expect(getByTestId("loc").textContent).toBe(`/portal/quotations/${Q}`));
    // A family as one amount; a family set to Show Lines as its name and then
    // its lines, with the quantity only where there is more than one.
    const row = (text: string) => getByText(text).closest("li")?.textContent?.replace(/\u00a0/g, " ");
    await findByText("Port charges");
    expect(row("Port charges")).toBe("Port charges400,000 XAF");
    expect(row("Our services")).toBe("Our services");
    expect(row("Customs file")).toBe("Customs file250,000 XAF");
    expect(row("Truck to the warehouse")).toBe("Truck to the warehouse2.5 × 140,000 XAF350,000 XAF");
    getByText("FOB");
    getByText(en.offer.daysAfterInvoice.replace("{{days}}", "30"));
    // And what the total is made of: the two kinds of charge, each with its amount.
    const made = (label: string) => getByText(label).parentElement?.textContent?.replace(/\u00a0/g, " ");
    expect(made("Services, taxed")).toBe("Services, taxed600,000 XAF");
    expect(made("VAT 19.25%")).toBe("VAT 19.25%100,000 XAF");
    expect(made("Disbursement")).toBe("Disbursement400,000 XAF");
    expect(getAllByText(en.offer.ttc).length).toBeGreaterThan(0);
    fireEvent.click(getByText(en.offer.back));
    await waitFor(() => expect(getByTestId("loc").textContent).toBe("/portal/quotations"));
  });

  it("in another currency, says under the total at which rate the invoice will be made", async () => {
    const note = "1 EUR = 655.957 XAF. Your invoice will be in XAF, at this rate.";
    const euros = { ...DETAIL.quotation, currency: "EUR", totals: { ...DETAIL.quotation.totals, rate_note: note } };
    stubApi(true, offerRoutes({ [`/portal/client/quotations/${Q}`]: () => [200, { data: { ...DETAIL, quotation: euros } }] }));
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText } = await mount(`/portal/quotations/${Q}`);
    await findByText(note);
  });

  it("accepts by signing — who, the code, then the stamp — against the quotation's own endpoints", async () => {
    const completed: unknown[] = [];
    const started: unknown[] = [];
    stubApi(
      true,
      offerRoutes({
        [`/portal/client/quotations/${Q}/sign`]: (init?: RequestInit) => {
          started.push(JSON.parse(String(init?.body)));
          return started.length === 1 ? [403, { error: { code: "NOT_AUTHORISED_SIGNATORY", message: "x" } }] : [200, { data: SIGN_START }];
        },
        [`/portal/client/quotations/${Q}/sign/complete`]: (init?: RequestInit) => {
          completed.push(JSON.parse(String(init?.body)));
          return completed.length === 1 ? [422, { error: { code: "OTP_INVALID", message: "x" } }] : [200, { data: { accepted: true, signature: null } }];
        },
      }),
    );
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, findByRole, findByLabelText, getByRole, getByLabelText, queryByText } = await mount(`/portal/quotations/${Q}`);
    await findByText("Port charges");
    fireEvent.click(getByRole("button", { name: en.answer.acceptSign }));
    // Only somebody their company named signs (SIG-23): refused, the sheet stays on the name.
    fireEvent.change(await findByLabelText(en.answer.sign.name), { target: { value: "Somebody Else" } });
    fireEvent.click(getByRole("button", { name: en.answer.sign.sendCode }));
    await findByText(en.err.NOT_AUTHORISED_SIGNATORY);
    fireEvent.change(getByLabelText(en.answer.sign.name), { target: { value: "Marie Nguema" } });
    fireEvent.click(getByRole("button", { name: en.answer.sign.sendCode }));
    await findByText(en.answer.sign.sentTo.replace("{{email}}", "m***@acme.cm"));
    expect(started).toEqual([{ full_name: "Somebody Else" }, { full_name: "Marie Nguema" }]);
    const type = (code: string) => {
      fireEvent.change(getByLabelText(en.signin.digit.replace("{{n}}", "1")), { target: { value: code } });
      fireEvent.click(getByRole("button", { name: en.common.next }));
    };
    type("999999");
    fireEvent.click(await findByRole("button", { name: en.answer.sign.submit }));
    // A wrong code comes back to its step with the reason, which goes with the next one.
    await findByText(en.err.OTP_INVALID);
    type("123456");
    // Signing a quotation says it accepts THIS quotation.
    await findByText(en.offer.signAgree);
    expect(queryByText(en.err.OTP_INVALID)).toBeNull();
    fireEvent.click(await findByRole("button", { name: en.answer.sign.submit }));
    await waitFor(() => expect(completed).toHaveLength(2));
    expect(completed[1]).toMatchObject({ code: "123456", preset_code: "STAMP", full_name: "Marie Nguema" });
  });

  it("declines with the name and the code, as it accepts (SIG-30); by the reason alone where accepting is not signing", async () => {
    const sent: unknown[] = [];
    const keep = (data: unknown) => (init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return [200, { data }] as [number, Json];
    };
    let signing: { available: boolean; cards: unknown[] } = DETAIL.signing;
    let answeredAlready = false;
    stubApi(
      true,
      offerRoutes({
        [`/portal/client/quotations/${Q}`]: () => [200, { data: { ...DETAIL, signing } }],
        [`/portal/client/quotations/${Q}/decline/start`]: (init?: RequestInit) =>
          answeredAlready ? [409, { error: { code: "QUOTATION_ANSWERED", message: "x" } }] : keep({ sent_to: "m***@acme.cm" })(init),
        [`/portal/client/quotations/${Q}/decline`]: keep({ declined: true }),
      }),
    );
    sessionStorage.setItem("praxis.portal.token", "tok");
    const first = await mount(`/portal/quotations/${Q}`);
    await first.findByText("Port charges");
    fireEvent.click(first.getByRole("button", { name: en.answer.decline }));
    fireEvent.click(await first.findByRole("button", { name: "The price" }));
    first.getByText(en.answer.declineCheck);
    expect(first.queryByRole("button", { name: en.offer.declineSend })).toBeNull();
    fireEvent.change(first.getByLabelText(en.answer.sign.name), { target: { value: "Marie Nguema" } });
    fireEvent.click(first.getByRole("button", { name: en.answer.sign.sendCode }));
    await first.findByText(en.answer.sign.sentTo.replace("{{email}}", "m***@acme.cm"));
    const refuse = () => first.getByRole("button", { name: en.offer.declineSend }) as HTMLButtonElement;
    expect(refuse().disabled).toBe(true);
    fireEvent.change(first.getByLabelText(en.signin.digit.replace("{{n}}", "1")), { target: { value: "123456" } });
    fireEvent.click(refuse());
    await waitFor(() => expect(sent).toEqual([{ full_name: "Marie Nguema" }, { reason_code: "PRICE", full_name: "Marie Nguema", code: "123456" }]));
    cleanup();

    // Answered elsewhere meanwhile: said as it is, not "Something went wrong".
    answeredAlready = true;
    const late = await mount(`/portal/quotations/${Q}`);
    await late.findByText("Port charges");
    fireEvent.click(late.getByRole("button", { name: en.answer.decline }));
    fireEvent.click(await late.findByRole("button", { name: "The price" }));
    fireEvent.click(late.getByRole("button", { name: en.answer.sign.sendCode }));
    await late.findByText("This quotation has already been answered.");
    cleanup();

    signing = { available: false, cards: [] };
    const plain = await mount(`/portal/quotations/${Q}`);
    await plain.findByText("Port charges");
    fireEvent.click(plain.getByRole("button", { name: en.answer.decline }));
    fireEvent.click(await plain.findByRole("button", { name: "The price" }));
    expect(plain.queryByText(en.answer.declineCheck)).toBeNull();
    fireEvent.click(plain.getByRole("button", { name: en.offer.declineSend }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ reason_code: "PRICE" }));
  });

  it("once accepted, asks where the goods leave from while nobody knows it, and takes not known yet (OPS-13)", async () => {
    const answers: unknown[] = [];
    const quotation = { ...DETAIL.quotation, status: "ACCEPTED" };
    stubApi(
      true,
      offerRoutes({
        [`/portal/client/quotations/${Q}`]: () => [200, {
          data: { ...DETAIL, quotation, asks_origin: answers.length ? null : { label: "Origin Rail Station", kind: null } },
        }],
        [`/portal/client/quotations/${Q}/shipment`]: (init?: RequestInit) => {
          answers.push(JSON.parse(String(init?.body)));
          return [200, { data: { saved: true } }];
        },
      }),
    );
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, findByLabelText, getByRole, queryByText } = await mount(`/portal/quotations/${Q}`);
    await findByText(en.offer.originTitle);
    fireEvent.click(getByRole("button", { name: en.offer.originSend }));
    await findByText(port.unanswered);
    expect(answers).toEqual([]);
    fireEvent.click(await findByLabelText(port.unknown));
    fireEvent.click(getByRole("button", { name: en.offer.originSend }));
    await waitFor(() => expect(queryByText(en.offer.originTitle)).toBeNull());
    expect(answers).toEqual([{ origin_unknown: true }]);
  });

  it("asks about the quotation in the chat, with the quotation as a chip on the first message only", async () => {
    const sent: FormData[] = [];
    stubApi(
      true,
      offerRoutes({
        "/portal/client/chat/threads": () => [200, { data: [] }],
        "/portal/client/chat/unread": () => [200, { data: { unread: 0 } }],
        "/portal/client/chat/read": () => [200, { data: { thread: "general" } }],
        "/portal/client/chat/messages": (init?: RequestInit) => {
          if (init?.method === "POST") {
            const form = init.body as FormData;
            sent.push(form);
            return [201, {
              data: {
                message_id: `m${sent.length}`, dossier_id: null, dossier_ref: null, direction: "CLIENT", body: String(form.get("body")),
                created_at: "2026-10-01T08:00:00Z", author: { name: null, email: "marie@acme.cm" }, mine: true, seen: false,
                milestone: null, location: null, attachments: [],
                reference: form.get("about") ? { kind: "quotation", id: Q, label: "QUO-2026-0007" } : null,
              },
            }];
          }
          return [200, { data: { thread: "general", dossier_ref: null, has_more: false, messages: [] } }];
        },
      }),
    );
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    sessionStorage.setItem("praxis.portal.token", "tok");
    const { findByText, findAllByText, getByRole, getByLabelText, queryByRole } = await mount(`/portal/quotations/${Q}`);
    await findByText("Port charges");
    fireEvent.click(getByRole("button", { name: en.offer.ask }));
    const chip = en.chat.aboutQuotation.replace("{{ref}}", "QUO-2026-0007");
    await findByText(chip);
    fireEvent.change(getByLabelText(en.chat.placeholder), { target: { value: "Can you hold the price a week?" } });
    fireEvent.click(getByRole("button", { name: en.chat.send }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].get("thread")).toBe("general");
    expect(sent[0].get("about")).toBe(`quotation:${Q}`);
    // The bubble keeps the chip; the composer lets it go.
    expect((await findAllByText(chip)).length).toBe(1);
    expect(queryByRole("button", { name: en.chat.removeAbout })).toBeNull();
    fireEvent.change(getByLabelText(en.chat.placeholder), { target: { value: "Thanks" } });
    fireEvent.click(getByRole("button", { name: en.chat.send }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].get("about")).toBeNull();
  });
});
