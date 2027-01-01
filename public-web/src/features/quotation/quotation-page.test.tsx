import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QuotationPage } from "@/features/quotation/quotation-page";
import { en as ownEn, fr as ownFr } from "@/features/quotation/quotation-copy";
import { en as sharedEn, fr as sharedFr } from "@/components/signing/signing-copy";
import { en as port } from "@/components/ui/port-copy";
import { setLang } from "@/lib/i18n";

/** The page's own words, and those the two links share. */
const en = { ...sharedEn, ...ownEn };
const fr = { ...sharedFr, ...ownFr };

/**
 * The public quotation link `/q/<token>` (Sales lean revamp PR 6, guide §3.4
 * "The link"), against a stubbed `quotation_public` API: it shows the PDF's own
 * pages, answers with a signed accept, a named confirm or a decline, then reads
 * as answered; and any 404 is the one calm page.
 */

const PAGE = { width: 1588, height: 2246, text: "QT-2026-0004\nSea freight, Shanghai to Douala", src: "data:image/webp;base64,AAAA" };
const pageAlt = (n: number, total: number, words: { pages: { page: string } } = en) =>
  words.pages.page.replace("{{n}}", String(n)).replace("{{total}}", String(total));

const READ = (over: Record<string, unknown> = {}, quotation: Record<string, unknown> = {}) => ({
  quotation: {
    doc_number: "QT-2026-0004",
    title: "Tiles, Shanghai to Douala",
    status: "SENT",
    output: "FULL",
    version: 1,
    currency: "XAF",
    valid_until: "2099-12-31",
    sent_at: "2026-11-10T09:00:00Z",
    answered_at: null,
    decline_reason: null,
    totals: { ht: 1000000, vat: 192500, ttc: 1192500 },
    party: { name: "Acme Trading" },
    contact: { name: "Paul Ekambi", email: "paul@carrier.test", phone: "+237 233 00 00 12" },
    ...quotation,
  },
  language: "EN",
  languages: ["EN", "FR"],
  signature: null,
  open: true,
  signing: {
    available: true,
    cards: [
      { preset_code: "STAMP", label: "Stamp", blurb: null },
      { preset_code: "DRAWN", label: "Drawn", blurb: null },
    ],
  },
  decline_reasons: [
    { reason_code: "PRICE", label: "The price" },
    { reason_code: "TIMING", label: "The timing" },
  ],
  ...over,
});

const ANSWERED = READ(
  {
    open: false,
    signing: { available: false, cards: [] },
    decline_reasons: [],
    signature: { signer_name: "Marie Nguema", signer_role: "Finance", signed_at: "2026-11-18T09:00:00Z", mark: "STAMP", assurance: "OTP", verify_code: "ABCD-EFGH-JKMN" },
  },
  { status: "ACCEPTED", answered_at: "2026-11-18T09:00:00Z" },
);

type Reply = [number, unknown];
type Handler = (body: unknown) => Reply;

/** Route by method and path; a GET handler may be a list, served in order. */
function stub(routes: Record<string, Handler | Reply[]>) {
  const calls: { method: string; path: string; query: string; body: unknown }[] = [];
  const served = new Map<string, number>();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x");
    const method = init?.method || "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url.pathname, query: url.search, body });
    const key = `${method} ${url.pathname}`;
    const route = routes[key] || (key === `GET ${BASE}/pages` ? ONE_PAGE : undefined);
    let reply: Reply = [404, { error: { code: "NOT_FOUND" } }];
    if (Array.isArray(route)) {
      const n = served.get(key) || 0;
      served.set(key, n + 1);
      reply = route[Math.min(n, route.length - 1)];
    } else if (route) reply = route(body);
    const [status, data] = await reply;
    return new Response(JSON.stringify(status < 300 ? { data } : data), { status, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetch);
  return calls;
}

const BASE = "/api/tenant/public/quotations/tok123";
const ONE_PAGE: Reply[] = [[200, { total: 1, pages: [PAGE] }]];

/** A LABEL renders in Title Case (owner decision D5, lib/label-case.ts), and a
 *  required field carries its asterisk: match the words, not their casing. */
const L = (words: string) => new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\*?$`, "i");

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/public/q/:token" element={<QuotationPage />} />
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLang("auto");
});

describe("the public quotation page", () => {
  it("shows the pages the PDF prints, with their words for a screen reader, the languages offered and Download PDF", async () => {
    const calls = stub({ [`GET ${BASE}`]: [[200, READ()]] });
    renderAt("/public/q/tok123?lang=EN");
    expect(await screen.findByRole("heading", { level: 1, name: "Tiles, Shanghai to Douala" })).toBeTruthy();
    const page = (await screen.findByRole("img", { name: pageAlt(1, 1) })) as HTMLImageElement;
    expect(page.getAttribute("src")).toBe(PAGE.src);
    // Its size is known before it is drawn: nothing below it moves.
    expect([page.getAttribute("width"), page.getAttribute("height")]).toEqual(["1588", "2246"]);
    screen.getByText(/Sea freight, Shanghai to Douala/);
    expect(new URLSearchParams(calls[0].query).get("lang")).toBe("EN");
    // The page prints nothing itself, so it does not ask for the document's HTML.
    expect(new URLSearchParams(calls[0].query).get("html")).toBe("0");
    expect(calls.find((c) => c.path === `${BASE}/pages`)?.query).toBe("?lang=EN");
    const group = screen.getByRole("group", { name: L(en.langSwitch) });
    expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["EN", "FR"]);
    const pdf = screen.getAllByRole("link").find((a) => a.getAttribute("href")?.includes("/pdf"));
    expect(pdf?.getAttribute("href")).toBe(`${BASE}/pdf?lang=EN`);
    expect(screen.getByRole("button", { name: L(en.accept) })).toBeTruthy();
    expect(screen.getByRole("button", { name: L(en.decline) })).toBeTruthy();
  });

  it("speaks the language the quotation is in, whatever the link or the website says", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ({ languages: ["FR"], language: "FR" })]] });
    renderAt("/public/q/tok123");
    await screen.findByRole("img", { name: pageAlt(1, 1, fr) });
    expect(screen.queryByRole("group", { name: L(fr.langSwitch) })).toBeNull();
    const pdf = screen.getAllByRole("link").find((a) => a.getAttribute("href")?.includes("/pdf"));
    expect(pdf?.getAttribute("href")).toBe(`${BASE}/pdf?lang=FR`);
    screen.getByText(L(fr.status.SENT));
    expect(screen.getByRole("button", { name: L(fr.accept) })).toBeTruthy();
    expect(screen.queryByText(L(en.status.SENT))).toBeNull();
  });

  it("says the total beside the title, and who to ask, one tap away", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ()]] });
    renderAt("/public/q/tok123");
    await screen.findByText(L(en.total));
    // XAF has no cents, and none are shown.
    expect(screen.getByText(/^1,192,500\sXAF$/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "+237 233 00 00 12" }).getAttribute("href")).toBe("tel:+237233000012");
    expect(screen.getByRole("link", { name: "paul@carrier.test" }).getAttribute("href")).toBe("mailto:paul@carrier.test");
  });

  it("says when the pages cannot be shown, tries again, and points to the PDF", async () => {
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ()]],
      [`GET ${BASE}/pages`]: [[503, { error: { code: "PDF_TIMEOUT", message: "This document took too long to print." } }], [200, { total: 14, pages: [PAGE] }]],
    });
    renderAt("/public/q/tok123");
    const said = await screen.findByRole("alert");
    expect(said.textContent).toContain(en.pages.failed);
    expect([...said.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([`${BASE}/pdf?lang=EN`]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("img", { name: pageAlt(1, 14) });
    // A document longer than what is drawn says where the rest is.
    screen.getByText(en.pages.more);
    expect(calls.filter((c) => c.path === `${BASE}/pages`)).toHaveLength(2);
  });

  it("somebody the company did not name is told so, and how to be added", async () => {
    stub({
      [`GET ${BASE}`]: [[200, READ()]],
      [`POST ${BASE}/accept/start`]: () => [403, { error: { code: "NOT_AUTHORISED_SIGNATORY", message: "Not on the list." } }],
    });
    renderAt("/public/q/tok123");
    fireEvent.click(await screen.findByRole("button", { name: L(en.accept) }));
    fireEvent.change(screen.getByLabelText(L(en.name)), { target: { value: "Somebody Else" } });
    fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
    expect((await screen.findByRole("alert")).textContent).toBe(sharedEn.notListed);
    expect(screen.getByLabelText(L(en.name))).toBeTruthy();
  });

  it("on a phone one tap leads from the top to what is asked: the answer, then the shipment (31/12/2026)", async () => {
    const shown: Element[] = [];
    Element.prototype.scrollIntoView = function () { shown.push(this); };
    stub({ [`GET ${BASE}`]: () => [200, READ()] });
    const first = renderAt("/public/q/tok123");
    fireEvent.click(await screen.findByRole("button", { name: L(en.goToAnswer) }));
    expect(shown).toHaveLength(1);
    expect(shown[0].contains(screen.getByRole("button", { name: L(en.accept) }))).toBe(true);
    first.unmount();

    // Answered, and nothing else is asked: nothing to go to.
    stub({ [`GET ${BASE}`]: () => [200, ANSWERED] });
    renderAt("/public/q/tok123");
    await screen.findByText(L(en.status.ACCEPTED));
    expect(screen.queryByRole("button", { name: L(en.goToAnswer) })).toBeNull();
  });

  it("accepts by signing: name and role, the emailed code (resent once), then the stamp; and reads as accepted at once", async () => {
    // The page asks again after an answer; that reading is slower than the answer.
    let release: (v: Reply) => void = () => {};
    const later = new Promise<Reply>((resolve) => { release = resolve; });
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ()], later as unknown as Reply],
      [`POST ${BASE}/accept/start`]: () => [200, { signer: { full_name: "Marie Nguema", email_masked: "m***@acme.cm" }, cards: READ().signing.cards, otp: null }],
      [`POST ${BASE}/accept/resend`]: () => [200, { otp: null }],
      [`POST ${BASE}/accept/complete`]: () => [200, { accepted: true, signature: ANSWERED.signature }],
      [`POST ${BASE}/shipment`]: () => [200, { saved: true }],
    });
    renderAt("/public/q/tok123");
    fireEvent.click(await screen.findByRole("button", { name: L(en.accept) }));
    const send = screen.getByRole("button", { name: L(en.sendCode) });
    // Pressed with no name: it asks for one, goes to the box, and sends nothing.
    fireEvent.click(send);
    expect(screen.getByRole("alert").textContent).toBe(sharedEn.nameFirst);
    expect(document.activeElement).toBe(screen.getByLabelText(new RegExp(L(en.name))));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.change(screen.getByLabelText(L(en.name)), { target: { value: "Marie Nguema" } });
    fireEvent.change(screen.getByLabelText(L(en.role)), { target: { value: "Finance" } });
    fireEvent.click(send);
    await screen.findByText(en.codeSent.replace("{{email}}", "m***@acme.cm"));
    expect(calls.find((c) => c.path.endsWith("/accept/start"))?.body).toEqual({ full_name: "Marie Nguema", role: "Finance" });

    fireEvent.click(screen.getByRole("button", { name: L(en.resend) }));
    await screen.findByText(en.resent);
    expect(calls.find((c) => c.method === "POST" && c.path.endsWith("/accept/resend"))?.body).toEqual({ full_name: "Marie Nguema" });

    fireEvent.change(screen.getByLabelText(L(en.digit.replace("{{n}}", "1"))), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: L(en.next) }));
    // Two cards offered: the signer picks; the stamp is the default.
    expect(screen.getByRole("button", { name: L(en.card.STAMP) }).getAttribute("aria-pressed")).toBe("true");
    screen.getByText(en.agree);
    fireEvent.click(screen.getByRole("button", { name: L(en.sign) }));

    // Green, not a tint of the company's colour, which reads as an error on a red or an orange brand.
    expect((await screen.findByText(en.accepted)).className).toContain("st-ok");
    // E2E-54: the badge and the seal's card, before the page has read itself again.
    screen.getByText(L(en.status.ACCEPTED));
    expect(screen.queryByText(L(en.status.SENT))).toBeNull();
    screen.getByText(L(en.signedBy.replace("{{name}}", "Marie Nguema")));
    expect(screen.queryByRole("button", { name: L(en.accept) })).toBeNull();
    release([200, ANSWERED]);
    // The document is drawn again: it carries the seal now.
    await waitFor(() => expect(calls.filter((c) => c.path === `${BASE}/pages`)).toHaveLength(2));
    expect(calls.find((c) => c.path.endsWith("/accept/complete"))?.body).toEqual({
      code: "123456",
      preset_code: "STAMP",
      full_name: "Marie Nguema",
      role: "Finance",
    });
    // E2E-37: the optional shipment questions; the client answers one contact.
    const ship = (await screen.findByRole("button", { name: L(en.ship.send) })) as HTMLButtonElement;
    expect(ship.disabled).toBe(true);
    fireEvent.change(screen.getAllByLabelText(L(en.ship.name))[0], { target: { value: "Paul Ewane" } });
    fireEvent.change(screen.getAllByLabelText(L(en.ship.phone))[0], { target: { value: "+237 699 00 11 22" } });
    fireEvent.click(ship);
    await screen.findByText(en.ship.sent);
    expect(calls.find((c) => c.path.endsWith("/shipment"))?.body).toEqual({
      pickup_contact_name: "Paul Ewane",
      pickup_contact_phone: "+237 699 00 11 22",
    });
    expect(screen.getByText("ABCD-EFGH-JKMN")).toBeTruthy();
    expect(screen.getAllByText(L(en.status.ACCEPTED)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: L(en.accept) })).toBeNull();
    expect(screen.queryByRole("button", { name: L(en.decline) })).toBeNull();
  });

  describe("where the goods leave from, when nobody knows it (OPS-13)", () => {
    const SHANGHAI = {
      geo_place_id: "p1", name: "Shanghai", official_name: null, city: "Shanghai", country: "CN", kind: "SEAPORT",
      unlocode: "CNSHA", iata: null, icao: null, other_names: [], traffic_rank: 1,
    };
    const PLACES = "/api/tenant/public/places";
    const ASKING = { ...ANSWERED, asks_origin: { label: "Port of Loading (POL)", kind: "SEAPORT" } };
    const ask = (over = {}) => {
      const calls = stub({
        [`GET ${BASE}`]: [[200, { ...ASKING, ...over }], [200, { ...ANSWERED, asks_origin: null }]],
        [`GET ${PLACES}/starter`]: () => [200, [SHANGHAI]],
        [`GET ${PLACES}`]: () => [200, { status: "OK", results: [SHANGHAI] }],
        [`POST ${BASE}/shipment`]: () => [200, { saved: true }],
      });
      renderAt("/public/q/tok123");
      return calls;
    };
    const sent = (calls: { path: string; body: unknown }[]) => calls.filter((c) => c.path.endsWith("/shipment")).map((c) => c.body);

    it("asks on a later visit too, wants an answer, and sends the port picked", async () => {
      const calls = ask();
      const box = await screen.findByLabelText(L("Port of Loading (POL)"));
      screen.getByText(en.ship.bodyAsked);
      // No way round it: "I do not know it yet" is the answer of whoever does not.
      expect(screen.queryByRole("button", { name: L(en.ship.skip) })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: L(en.ship.send) }));
      await screen.findByText(port.unanswered);
      expect(sent(calls)).toEqual([]);

      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: "shang" } });
      fireEvent.pointerDown(await screen.findByRole("option", { name: /Shanghai/ }));
      fireEvent.click(screen.getByRole("button", { name: L(en.ship.send) }));
      await screen.findByText(en.ship.sent);
      expect(sent(calls)).toEqual([{ origin_port: "Shanghai", origin_place_id: "p1" }]);
      await waitFor(() => expect(screen.queryByLabelText(L("Port of Loading (POL)"))).toBeNull());
    });

    it("takes I do not know it yet, which empties the field, and typing unticks it", async () => {
      const calls = ask({ asks_origin: { label: "Origin Rail Station", kind: null } });
      const box = (await screen.findByLabelText(L("Origin Rail Station"))) as HTMLInputElement;
      const unknown = screen.getByLabelText(port.unknown) as HTMLInputElement;
      fireEvent.change(box, { target: { value: "Belabo" } });
      fireEvent.click(unknown);
      expect([box.value, unknown.checked]).toEqual(["", true]);
      fireEvent.change(box, { target: { value: "Bel" } });
      expect(unknown.checked).toBe(false);
      fireEvent.click(unknown);
      fireEvent.click(screen.getByRole("button", { name: L(en.ship.send) }));
      await screen.findByText(en.ship.sent);
      expect(sent(calls)).toEqual([{ origin_unknown: true }]);
    });
  });

  it("sends a wrong code back to the code step with the reason, which goes with the next code", async () => {
    stub({
      [`GET ${BASE}`]: [[200, READ()]],
      [`POST ${BASE}/accept/start`]: () => [200, { signer: { full_name: "M", email_masked: "m***@acme.cm" }, cards: [], otp: null }],
      [`POST ${BASE}/accept/complete`]: () => [422, { error: { code: "OTP_INVALID", message: "Invalid code" } }],
    });
    renderAt("/public/q/tok123");
    fireEvent.click(await screen.findByRole("button", { name: L(en.accept) }));
    fireEvent.change(screen.getByLabelText(L(en.name)), { target: { value: "Marie Nguema" } });
    fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
    fireEvent.change(await screen.findByLabelText(L(en.digit.replace("{{n}}", "1"))), { target: { value: "999999" } });
    fireEvent.click(screen.getByRole("button", { name: L(en.next) }));
    fireEvent.click(screen.getByRole("button", { name: L(en.sign) }));
    expect((await screen.findByRole("alert")).textContent).toBe(en.otp.OTP_INVALID);
    fireEvent.change(screen.getByLabelText(L(en.digit.replace("{{n}}", "1"))), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: L(en.next) }));
    expect(await screen.findByRole("button", { name: L(en.sign) })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says plainly when online signing is down, and offers no answer that would fail (E2E-04)", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ({ signing: { available: false, unavailable: true, cards: [] } })]] });
    renderAt("/public/q/tok123");
    await screen.findByText(en.signingUnavailable);
    expect(screen.queryByRole("button", { name: L(en.accept) })).toBeNull();
    // Refusing takes an emailed code too (SIG-30).
    expect(screen.queryByRole("button", { name: L(en.decline) })).toBeNull();
  });

  it("accepts by name where the tenant offers no e-signature: the confirm, never called a signature", async () => {
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ({ signing: { available: false, cards: [] } })], [200, READ({ open: false, signing: { available: false, cards: [] } }, { status: "ACCEPTED" })]],
      [`POST ${BASE}/accept`]: () => [200, { accepted: true, signature: null }],
    });
    renderAt("/public/q/tok123");
    fireEvent.click(await screen.findByRole("button", { name: L(en.accept) }));
    screen.getByText(en.confirmBody);
    expect(screen.queryByRole("button", { name: L(en.sendCode) })).toBeNull();
    fireEvent.change(screen.getByLabelText(L(en.name)), { target: { value: "Marie Nguema" } });
    fireEvent.click(screen.getByRole("button", { name: L(en.confirm) }));
    await screen.findByText(en.accepted);
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ path: `${BASE}/accept`, body: { full_name: "Marie Nguema", role: null } });
    expect(calls.some((c) => c.path.endsWith("/accept/start"))).toBe(false);
    await waitFor(() => expect(screen.queryByRole("button", { name: L(en.accept) })).toBeNull());
  });

  it("declines by name where the tenant offers no e-signature, as it accepts there", async () => {
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ({ signing: { available: false, cards: [] } })], [200, READ({ open: false }, { status: "REJECTED" })]],
      [`POST ${BASE}/decline`]: () => [200, { declined: true }],
    });
    renderAt("/public/q/tok123");
    fireEvent.click(await screen.findByRole("button", { name: L(en.decline) }));
    fireEvent.click(screen.getByLabelText("The price"));
    fireEvent.change(screen.getByLabelText(L(en.name)), { target: { value: "Marie Nguema" } });
    fireEvent.click(screen.getByRole("button", { name: L(en.declineSend) }));
    await screen.findByText(en.declined);
    expect(calls.filter((c) => c.method === "POST")).toMatchObject([{ path: `${BASE}/decline`, body: { reason_code: "PRICE", full_name: "Marie Nguema" } }]);
  });

  it("declines with a reason from the list and a line, proved by a name and the code emailed to them (SIG-30)", async () => {
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ()], [200, READ({ open: false, decline_reasons: [] }, { status: "REJECTED", decline_reason: "The price: Too high for Q4" })]],
      [`POST ${BASE}/decline/start`]: () => [200, { sent_to: "m••••@client.test" }],
      [`POST ${BASE}/decline`]: (body) => ((body as { code?: string }).code === "123456" ? [200, { declined: true }] : [422, { error: { code: "OTP_INVALID", message: "no" } }]),
    });
    renderAt("/public/q/tok123");
    fireEvent.click(await screen.findByRole("button", { name: L(en.decline) }));
    // Nothing refuses from here: a reason and a name first, then the code.
    expect(screen.queryByRole("button", { name: L(en.declineSend) })).toBeNull();
    screen.getByText(en.isYou);
    const ask = screen.getByRole("button", { name: L(en.sendCode) }) as HTMLButtonElement;
    expect(ask.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("The price"));
    fireEvent.change(screen.getByLabelText(L(en.declineNote)), { target: { value: "Too high for Q4" } });
    fireEvent.click(ask);
    await screen.findByText(en.nameFirst);
    fireEvent.change(screen.getByLabelText(L(en.name)), { target: { value: "Marie Nguema" } });
    fireEvent.click(ask);
    await screen.findByText("We sent a 6-digit code to m••••@client.test.");
    const send = screen.getByRole("button", { name: L(en.declineSend) }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const type = (code: string) => fireEvent.change(screen.getByLabelText(L(en.digit.replace("{{n}}", "1"))), { target: { value: code } });
    type("999999");
    fireEvent.click(send);
    await screen.findByText(en.otp.OTP_INVALID);
    type("123456");
    fireEvent.click(send);
    await screen.findByText(en.declined);
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.path.replace(BASE, ""), c.body])).toEqual([
      ["/decline/start", { full_name: "Marie Nguema" }],
      ["/decline", { reason_code: "PRICE", note: "Too high for Q4", full_name: "Marie Nguema", code: "999999" }],
      ["/decline", { reason_code: "PRICE", note: "Too high for Q4", full_name: "Marie Nguema", code: "123456" }],
    ]);
    await screen.findByText("The price: Too high for Q4");
    expect(screen.getAllByText(L(en.status.REJECTED)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: L(en.decline) })).toBeNull();
  });

  it("reads an already answered or expired quotation as such, with no answer buttons", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ({ open: false, signing: { available: false, cards: [] }, decline_reasons: [] }, { status: "EXPIRED" })]] });
    renderAt("/public/q/tok123");
    await screen.findByRole("img", { name: pageAlt(1, 1) });
    expect(screen.getAllByText(L(en.status.EXPIRED)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: L(en.accept) })).toBeNull();
    expect(screen.queryByRole("button", { name: L(en.decline) })).toBeNull();
  });

  it("shows one calm page for an expired, revoked or unknown link, and offers no sign-in", async () => {
    stub({});
    renderAt("/public/q/expired");
    expect(await screen.findByText(en.unavailable)).toBeTruthy();
    screen.getByText(en.unavailableHint);
    expect(screen.queryByText(/sign in/i)).toBeNull();
    expect(screen.queryByRole("button", { name: L(en.accept) })).toBeNull();
  });
});
