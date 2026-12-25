/**
 * What a stranger is told about a certified conversation, and about the PDF in
 * their hand. The answer has to be right both ways, a single changed byte has to
 * show, and the file must never be sent anywhere.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConversationProof, type ConversationAnswer } from "./conversation-proof";
import { en, fr } from "./verify-copy";

const PDF = "%PDF-1.7 a certified conversation";
const words = (dict: Record<string, string>) => (key: string) => dict[key] ?? key;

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
const pdf = (bytes: string, read = async () => new TextEncoder().encode(bytes)) => {
  const file = new File([bytes], "conversation.pdf", { type: "application/pdf" });
  Object.defineProperty(file, "arrayBuffer", { value: read });
  return file;
};

const show = (a = answer(), dict: Record<string, string> = en) =>
  render(<ConversationProof c={words(dict)} lang={dict === en ? "en" : "fr"} answer={a} />);
const choose = async (view: ReturnType<typeof show>, file: File) =>
  userEvent.upload(view.container.querySelector('input[type="file"]') as HTMLInputElement, file);

describe("the public answer to a certified conversation", () => {
  const sent = vi.fn();
  beforeEach(() => vi.stubGlobal("fetch", sent));
  afterEach(() => {
    vi.unstubAllGlobals();
    sent.mockClear();
  });

  it("says the very file the system issued has not changed, without sending it", async () => {
    const view = show();
    await choose(view, pdf(PDF));
    expect(await screen.findByText(en.convFileSameTitle)).toBeTruthy();
    expect(sent).not.toHaveBeenCalled();
  });

  it("says one changed byte is not the file the system issued", async () => {
    const view = show();
    await choose(view, pdf(PDF.replace("7", "8")));
    expect(await screen.findByText(en.convFileOtherTitle)).toBeTruthy();
    expect(screen.queryByText(en.convFileSameTitle)).toBeNull();
  });

  it("does not call a file changed when the browser could not read it", async () => {
    const view = show();
    await choose(view, pdf(PDF, () => Promise.reject(new Error("unreadable"))));
    expect(await screen.findByText(en.convFileFailedTitle)).toBeTruthy();
    expect(screen.queryByText(en.convFileOtherTitle)).toBeNull();
  });

  it("shows who, when and how many, in the time zone it was printed in", () => {
    const view = show();
    const page = view.container.textContent || "";
    for (const said of ["CONV-2026-ABC234", "Jean Mballa", "Marie Eyenga", "Demo Transit SARL", "14", "08:41", "18:05"]) {
      expect(page).toContain(said);
    }
    expect(page).toContain(en.convValidTitle);
    expect(page).toContain(en.convBySystem);
  });

  it("says so when the history behind it no longer holds, in French too", () => {
    show(answer({ intact: false }), fr);
    expect(screen.getByText(fr.convBrokenTitle)).toBeTruthy();
    expect(screen.queryByText(fr.convValidTitle)).toBeNull();
  });
});
