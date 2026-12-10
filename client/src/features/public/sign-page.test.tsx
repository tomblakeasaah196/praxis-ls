/**
 * THE PUBLIC SIGNING PAGE after SET-02 (Configure review, 10/12/2026).
 *
 * Certified signing went, and the counterparty keeps three ways to sign: draw,
 * upload a picture of their signature, or print and sign. The picture is the
 * DRAWN card's mark by another route, so it is offered under that card and
 * nowhere else, and it reaches the API in the drawn mark's exact contract.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import { renderScreen } from "@/test/screen-harness";
import { SignPage } from "./sign-page";
import { markFromPicture, MARK_MAX_CHARS } from "./mark-picture";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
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
    blocked: [],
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

beforeEach(() => vi.clearAllMocks());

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
