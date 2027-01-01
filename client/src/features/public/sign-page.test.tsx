/**
 * THE PUBLIC SIGNING PAGE after SET-02 (Configure review, 10/12/2026).
 *
 * Certified signing went, and the counterparty keeps three ways to sign: draw,
 * upload a picture of their signature, or print and sign. The picture is the
 * DRAWN card's mark by another route, so it is offered under that card and
 * nowhere else, and it reaches the API in the drawn mark's exact contract.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { renderScreen } from "@/test/screen-harness";
import { choose } from "@/test/choose";
import { SignPage } from "./sign-page";
import { markFromPicture, MARK_MAX_CHARS } from "./mark-picture";
import { findSheet } from "@/test/pdf-pages";

const asked: string[] = [];
const sent: { path: string; body: unknown }[] = [];
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const api = await apiClientMock();
  return {
    ...api,
    tenant: (p: string, o?: { body?: unknown }) => {
      asked.push(p);
      if (o?.body) sent.push({ path: p, body: o.body });
      return api.tenant(p);
    },
  };
});
vi.mock("@/lib/pdfjs", async () => (await import("@/test/pdf-pages")).pdfjsMock(2));
vi.mock("@/app/branding/branding-context", () => ({
  useBranding: () => ({ branding: { name: "Test Company" } }),
}));

const card = (preset_code: string, visual_mark: string, assurance_level = "AES_OTP") => ({
  preset_code, label: preset_code, blurb: null, tier: null, assurance_level, assurance_words: "", visual_mark,
});

const payload = (lang: "fr" | "en", preferred = "DRAWN") => ({
  language: lang,
  status: "SENT",
  request: { doc_type: "FINAL_INVOICE", doc_type_label: "Invoice", message: null, expires_at: null, sequence_no: 1, party_count: 1 },
  signer: { full_name: "Test Signer", party_role: null, email_masked: "t••••@example.test", party_kind: "CLIENT" },
  as_requested: null,
  menu: {
    cards: [card("STAMP", "STAMP"), card("DRAWN", "DRAWN"), card("PRINT_SIGN", "INK", "WET")],
    default: preferred,
  },
  decline_reasons: [],
  otp: null,
});

const render = (p: ReturnType<typeof payload>) =>
  renderScreen(<SignPage />, {
    path: "/sign/tok",
    pattern: "/sign/:token",
    routes: { "/public/sign/tok": p as never },
  });

beforeEach(() => { vi.clearAllMocks(); asked.length = 0; sent.length = 0; });

describe("what is being signed", () => {
  it("shows the document's own pages, named in the reader's language", async () => {
    render({ ...payload("fr"), as_requested: { fields: [{ key: "total", label: "Total", value: "1 000 XAF" }] } } as never);
    expect(await findSheet({ name: "Invoice, Page 2 sur 2" })).toBeInTheDocument();
  });
});

describe("the name before the code", () => {
  it.each([
    ["en", "Send me a code", "Your name, as it will appear on the document", "Enter your full name first."],
    ["fr", "Recevoir mon code", "Votre nom, tel qu'il figurera sur le document", "Saisissez d'abord votre nom complet."],
  ] as const)("asks for it, sends nothing, and goes to the box (%s)", async (lang, send, label, words) => {
    render(payload(lang));
    const box = await screen.findByLabelText(new RegExp(`^${label}`));
    fireEvent.change(box, { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: send }));
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(document.activeElement).toBe(box);
    expect(sent).toEqual([]);
    fireEvent.change(box, { target: { value: "Test Signer" } });
    expect(screen.queryByText(words)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: send }));
    await waitFor(() => expect(sent).toEqual([{ path: "/public/sign/tok/otp", body: { lang, full_name: "Test Signer" } }]));
  });
});

/* Anybody in copy of the email holds the link: refusing takes the name and the
   emailed code, as signing does (SIG-30). */
describe("refusing is proved like a signature", () => {
  it.each([
    ["en", "Decline to sign", "Reason", "To refuse, we check it is you, as for a signature.", "Send me a code", "Six-digit code", "Confirm decline"],
    ["fr", "Refuser de signer", "Motif du refus", "Pour refuser, nous vérifions que c'est bien vous, comme pour une signature.", "Recevoir mon code", "Code à six chiffres", "Confirmer le refus"],
  ] as const)("sends nothing but a code until the code is typed (%s)", async (lang, open, reason, check, send, codeLabel, confirm) => {
    renderScreen(<SignPage />, {
      path: "/sign/tok",
      pattern: "/sign/:token",
      routes: {
        "/public/sign/tok": { ...payload(lang), decline_reasons: [{ reason_code: "WRONG_TERMS", label: "The terms" }] } as never,
        "/public/sign/tok/otp": { sent_to: "t••••@example.test" } as never,
        "/public/sign/tok/decline": { declined: true } as never,
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: open }));
    const form = within(screen.getByText(check).closest("section") as HTMLElement);
    expect(form.queryByRole("button", { name: confirm })).toBeNull();
    choose(form.getByRole("combobox", { name: new RegExp(`^${reason}`) }), "The terms");
    fireEvent.click(form.getByRole("button", { name: send }));
    await form.findByText("t••••@example.test");
    const refuse = form.getByRole("button", { name: confirm });
    expect(refuse).toBeDisabled();
    fireEvent.paste(form.getByLabelText(new RegExp(`^${codeLabel}`)), { clipboardData: { getData: () => "123456" } });
    fireEvent.click(refuse);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toEqual([
      { path: "/public/sign/tok/otp", body: { lang, full_name: "Test Signer", purpose: "decline" } },
      { path: "/public/sign/tok/decline", body: { reason_code: "WRONG_TERMS", note: undefined, full_name: "Test Signer", code: "123456", lang } },
    ]);
  });
});

describe("the language of the page (LAN-02)", () => {
  it("offers the other one", async () => {
    render(payload("en"));
    expect(await screen.findByRole("button", { name: "Français" })).toBeInTheDocument();
  });

  it("offers none when the company's paper is in one language", async () => {
    render({ ...payload("en"), language_fixed: true } as never);
    expect(await screen.findByText("Sign inside the box below.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Français" })).toBeNull();
  });
});

describe("three ways to sign", () => {
  it("offers an uploaded picture under the drawn card, in the reader's language", async () => {
    render(payload("en"));
    expect(await screen.findByText("Upload a picture of my signature")).toBeInTheDocument();
    expect(screen.getByText("Sign inside the box below.")).toBeInTheDocument();
  });

  it("says it in French by default", async () => {
    render(payload("fr"));
    expect(await screen.findByText("Importer une image de ma signature")).toBeInTheDocument();
  });

  it("offers no picture for the stamp, which carries no mark", async () => {
    render(payload("en", "STAMP"));
    await screen.findByText("Sign the document");
    expect(screen.queryByText("Upload a picture of my signature")).not.toBeInTheDocument();
  });

  it("has no certified outcome or provider wording left", async () => {
    render(payload("en"));
    await screen.findByText("Sign the document");
    expect(screen.queryByText(/certif/i)).not.toBeInTheDocument();
  });
});

describe("the picture meets the drawn mark's contract", () => {
  it("keeps a small PNG exactly as it is, as a data URL the API accepts", async () => {
    const file = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "sig.png", { type: "image/png" });
    const progress: number[] = [];
    const out = await markFromPicture(file, (p) => progress.push(p));
    expect(out.startsWith("data:image/png;base64,")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(MARK_MAX_CHARS);
    expect(progress.length).toBeGreaterThan(0);
  });
});

/* Seen on 22/12/2026: the page stopped at the fold (the shell owns scrolling and
   this page renders outside it), named no company, always asked for French, and
   offered the contract as "PDF". */
describe("a signer can read it, reach the button and recognise who is asking", () => {
  const contract = () => ({
    ...payload("en", "STAMP"),
    company: "Test Company SARL",
    as_requested: { title: "Employment Contract", fields: [{ key: "start_date", label: "Start date", value: "04/01/2027" }], detail: null },
  });

  it("scrolls inside its own area", async () => {
    render(contract() as never);
    const button = await screen.findByText("Sign the document");
    const area = screen.getByTestId("public-scroll");
    expect(area).toContainElement(button);
    expect(area.className).toContain("overflow-y-auto");
  });

  it("names the company on the document and says what the link opens", async () => {
    render(contract() as never);
    expect(await screen.findByText("Test Company SARL")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read the full document (PDF)" })).toHaveAttribute("href", expect.stringContaining("/document"));
    expect(screen.queryByText("PDF")).not.toBeInTheDocument();
  });

  it("asks for no language until the reader picks one, so the document's own is used", async () => {
    render(contract() as never);
    await screen.findByText("Sign the document");
    expect(asked[0]).toBe("/public/sign/tok");
  });

  it("does not show the sender's tier marks", async () => {
    const p = contract();
    p.menu.cards = p.menu.cards.map((k) => ({ ...k, tier: "1" })) as never;
    render(p as never);
    await screen.findByText("Sign the document");
    expect(screen.queryByText(/Tier/)).not.toBeInTheDocument();
  });
});

it("says by when it must be signed, day first", async () => {
  const p = payload("en", "STAMP");
  Object.assign(p.request, { expires_at: "2026-12-30T10:00:00.000Z" });
  render(p as never);
  expect(await screen.findByText(/Please sign before 30\/12\/2026/)).toBeInTheDocument();
});

it("checks all six digits as the last one is typed", async () => {
  // It read the code before the last digit was in it, so every client who typed
  // one was first told that a signing code is six digits.
  render({ ...payload("en"), otp: { expires_at: "2099-01-01T00:00:00Z", attempts_remaining: 5 } } as never);
  const boxes = (await screen.findByRole("group", { name: "One-time code" })).querySelectorAll("input");
  [..."482913"].forEach((digit, i) => fireEvent.change(boxes[i], { target: { value: digit } }));
  await waitFor(() => expect(sent.filter((x) => x.path.endsWith("/verify"))).toEqual([{ path: "/public/sign/tok/verify", body: { code: "482913" } }]));
});

it("signs with the code it was given, and opened again asks for one (SIG-35)", async () => {
  const live = { sent_to: "t••••@example.test", expires_at: "2099-01-01T00:00:00Z", attempts_remaining: 5 };
  const { unmount } = render({ ...payload("en", "STAMP"), otp: live } as never);
  const boxes = (await screen.findByRole("group", { name: "One-time code" })).querySelectorAll("input");
  const sign = () => screen.getByRole("button", { name: "Sign the document" });
  expect(sign()).toBeDisabled();
  [..."482913"].forEach((digit, i) => fireEvent.change(boxes[i], { target: { value: digit } }));
  await waitFor(() => expect(sign()).toBeEnabled());
  fireEvent.click(sign());
  await waitFor(() => expect(sent.find((x) => x.path.endsWith("/complete"))?.body).toMatchObject({ code: "482913", preset_code: "STAMP" }));
  unmount();

  render(payload("en", "STAMP"));
  expect(await screen.findByRole("button", { name: "Send me a code" })).toBeInTheDocument();
  expect(sign()).toBeDisabled();
});

/* SIG-04: links sent before 26/12/2026 carry this address. */
describe("a link already sent, opened here", () => {
  it("waiting: the person can sign", async () => {
    render({ ...payload("en"), state: "OPEN" } as never);
    expect(await screen.findByText("Sign the document")).toBeInTheDocument();
  });

  it("signed: it says so, with no form to fill in again", async () => {
    render({ ...payload("en"), state: "SIGNED", status: "SIGNED", menu: { cards: [], default: null, blocked: [] } } as never);
    expect(await screen.findByText("Signed. Thank you.")).toBeInTheDocument();
    expect(screen.queryByText("Sign the document")).not.toBeInTheDocument();
  });

  it("expired or closed: it says who to ask", async () => {
    render({ ...payload("en"), state: "CLOSED", menu: { cards: [], default: null, blocked: [] } } as never);
    expect(await screen.findByText("This signing link is not valid")).toBeInTheDocument();
    expect(screen.queryByText("Sign the document")).not.toBeInTheDocument();
  });
});
