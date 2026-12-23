/**
 * The website's forms keep working after a visitor's browser has translated the
 * page, which the owner decided visitors may do (22/12/2026).
 *
 * The REAL quote wizard and message button, inside the boundary the app draws
 * them in; only the network is faked. Each test translates the page before every
 * press, as a browser does while a page changes, and proves the screen is still
 * there. Why a translated page crashed: `lib/text-runs.tsx`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@/lib/i18n";
import { AppErrorBoundary } from "@/app/error-boundary";
import { BrandingProvider } from "@/app/branding";
import { MessageButton } from "@/components/site/message-button";
import { QuoteWizard } from "@/components/site/quote-wizard";
import { en } from "@/lib/i18n-dict";
import type { ServiceCard } from "@/lib/services-api";
import { describeTranslated, translatePage } from "@/test/page-translator";

const quote = en.site.quote;
const message = en.site.message;

const service = (id: string, name: string, card: string, shape: string) =>
  ({
    service_type_id: id, slug_en: id, slug_fr: id, name_en: name, name_fr: name, mode: card, card, flow: "INLAND",
    incoterms: [], enquiry_shape: shape, short_description_en: null, short_description_fr: null, claim_en: null,
    claim_fr: null, accent: "PRIMARY", cover_url: null, icon_url: null, has_video: false, sort_order: null,
    published_month: null,
  }) as unknown as ServiceCard;
const SERVICES = [service("s-rail", "Rail Transportation", "RAIL", "ROUTE"), service("s-wh", "Warehousing", "STORAGE", "STORAGE")];

let posts: string[] = [];
/** A POST that never answers: the button stays busy, which is the state that crashed. */
let held = false;

beforeEach(() => {
  posts = [];
  held = false;
  sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (init?.method === "POST" && String(url).includes("/public/intake/")) {
        posts.push(String(url));
        if (held) return new Promise<Response>(() => {});
        return json(201, { data: { received: true, reference: "MSG-7Z3K9QW2", attachments: 0 } });
      }
      if (String(url).includes("/public/intake/config")) return json(200, { data: { turnstile_site_key: null } });
      return json(404, { error: { code: "NOT_FOUND", message: "no" } });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const starts = (s: string) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
/** A field's label may carry a required marker after the words. */
const field = (s: string) => new RegExp(`${starts(s).source}\\s*\\*?$`, "i");
const button = (name: string) => screen.getByRole("button", { name: starts(name) });

/** The browser translates what is on the page, then the visitor presses. */
async function press(name: string) {
  translatePage();
  fireEvent.click(button(name));
  await settle();
}
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(field(label)), { target: { value } });

const expectScreenStillUp = () => expect(screen.queryByText(en.site.crash.title)).not.toBeInTheDocument();

describeTranslated("a quote request on a translated page", () => {
  it("goes from the first step to Submit, and is sent once", async () => {
    render(
      <AppErrorBoundary>
        <BrandingProvider>
          <QuoteWizard services={SERVICES} />
        </BrandingProvider>
      </AppErrorBoundary>,
    );
    await settle();
    fireEvent.click(await screen.findByRole("radio", { name: starts(quote.modeSTORAGE) }, { timeout: 10_000 }));
    await press(quote.next);
    type(quote.warehouseLocation, "Douala");
    await press(quote.next);
    await press(quote.next);
    await screen.findByRole("heading", { name: quote.stepDocuments });
    // "Continue" and its arrow become "Submit" on the last step.
    await press(quote.next);
    expectScreenStillUp();
    type(quote.name, "Ada Mballa");
    type(quote.email, "ada@example.cm");

    held = true;
    await press(quote.submit);
    await waitFor(() => expect(posts).toHaveLength(1));
    expectScreenStillUp();
    // The words on the button are the new ones, not what the browser had put there.
    expect(button(quote.sending)).toBeDisabled();
  }, 20_000);
});

describeTranslated("a message on a translated page", () => {
  async function write() {
    sessionStorage.setItem("praxis.site.message.email", "amina@example.org");
    render(
      <AppErrorBoundary>
        <MessageButton />
      </AppErrorBoundary>,
    );
    await press(message.open);
    const body = await screen.findByLabelText(field(message.body));
    // The timing trap refuses a send under 1.5 s after the form opened.
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 5000);
    fireEvent.change(body, { target: { value: "Two 40 ft containers for Bangui." } });
    await settle();
  }

  it("shows it is sending, and sends once", async () => {
    await write();
    held = true;
    await press(message.send);
    await waitFor(() => expect(posts).toHaveLength(1));
    expectScreenStillUp();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("copies the reference, and says so", async () => {
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: async () => {} } }));
    await write();
    await press(message.send);
    await screen.findByText("MSG-7Z3K9QW2");
    expectScreenStillUp();
    await press(message.copy);
    expectScreenStillUp();
    expect(button(message.copied)).toBeInTheDocument();
  });
});
