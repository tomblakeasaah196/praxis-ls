/**
 * A certified conversation on the ERP's own page: what a stranger is told, and
 * whether the PDF in their hand is the one issued. The twin of public-web's
 * conversation-proof.test.tsx.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { Route, Routes } from "react-router-dom";
import { renderScreen } from "@/test/screen-harness";
import type { ConversationAnswer } from "./conversation-proof";
import { VerifyPage } from "./verify-page";

const { tenant } = vi.hoisted(() => ({ tenant: vi.fn() }));
vi.mock("@/lib/api-client", async () => ({ ...(await (await import("@/test/screen-harness")).apiClientMock()), tenant }));
vi.mock("@/app/branding/branding-context", () => ({
  useBranding: () => ({ branding: { name: "Demo Transit" } }),
}));

const PDF = "%PDF-1.7 a certified conversation";
const answer = (over: Partial<ConversationAnswer["certificate"]> = {}): ConversationAnswer => ({
  kind: "CONVERSATION",
  language: "en",
  certificate: {
    number: "CONV-2026-ABC234",
    verify_code: "ABCD-EFGH-JKMN",
    with_client: true,
    participants: [
      { name: "Jean Mballa", side: "STAFF" },
      { name: null, side: "STAFF" },
      { name: "Marie Eyenga", side: "CLIENT" },
    ],
    period_from: "2026-12-22T07:41:12Z",
    period_to: "2026-12-22T17:05:00Z",
    time_zone: "Africa/Douala",
    message_count: 14,
    counts: { edited: 1, deleted: 0, calls: 0 },
    issued_at: "2026-12-24T09:00:00Z",
    file_hash: createHash("sha256").update(PDF).digest("hex"),
    content_hash: "c".repeat(64),
    intact: true,
    ...over,
  },
  issuer: { legal_name: "Demo Transit SARL", rccm: null, niu: null, address: null },
});

/** jsdom's File has no arrayBuffer; the page only asks for the bytes. */
const pdf = (bytes: string) => {
  const file = new File([bytes], "conversation.pdf", { type: "application/pdf" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(bytes) });
  return file;
};

async function open(a = answer(), lang = "en") {
  tenant.mockResolvedValue(a);
  const view = renderScreen(
    <Routes>
      <Route path="/v/:code" element={<VerifyPage />} />
    </Routes>,
    { path: `/v/ABCDEFGHJKMN?lang=${lang}` },
  );
  await screen.findByText("CONV-2026-ABC234");
  return view;
}
const choose = (view: { container: HTMLElement }, file: File) =>
  userEvent.upload(view.container.querySelector('input[type="file"]') as HTMLInputElement, file);

beforeEach(() => tenant.mockReset());

describe("a certified conversation on the ERP's own page", () => {
  it("says who, when and how many, and never offers a signature's words", async () => {
    const { container } = await open();
    expect(screen.getByText("This certificate is genuine")).toBeInTheDocument();
    expect(screen.getByText("Jean Mballa")).toBeInTheDocument();
    expect(screen.getByText("The company’s team")).toBeInTheDocument();
    // The hour the PDF prints, in the company's zone (UTC+1), wherever this runs.
    expect(screen.getByText(/22 December 2026.*08:41/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/signature/i);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("knows the PDF that was issued from one that changed, without sending either", async () => {
    const view = await open();
    await choose(view, pdf(PDF));
    expect(await screen.findByText("This PDF has not changed")).toBeInTheDocument();
    await choose(view, pdf(PDF.replace("7", "8")));
    expect(await screen.findByText("This is not the file the system issued")).toBeInTheDocument();
    expect(tenant).toHaveBeenCalledTimes(1);
  });

  it("warns when the records no longer match, in the reader's language", async () => {
    await open(answer({ intact: false }), "fr");
    expect(screen.getByText("Ce certificat ne correspond plus")).toBeInTheDocument();
  });
});
