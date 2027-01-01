/**
 * What a printed code opens on a WORKSPACE host, for a company with no website
 * of its own. This page is the second copy of public-web's, and it was the one
 * forgotten when a certified conversation got a code: it read that answer as a
 * signed document and crashed. So every kind of answer is a case here, and so is
 * a kind nobody has written yet.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { apiError, renderScreen } from "@/test/screen-harness";
import { WORDS, type ConversationAnswer } from "./conversation-proof";
import { VerifyPage } from "./verify-page";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/branding/branding-context", () => ({ useBranding: () => ({ branding: { name: "Demo Transit SARL" } }) }));

const CODE = "ABCDEFGHJKMN";
const PDF = "%PDF-1.7 a certified conversation";

const conversation = (over: Partial<ConversationAnswer["certificate"]> = {}, rest: Partial<ConversationAnswer> = {}): ConversationAnswer => ({
  kind: "CONVERSATION",
  certificate: {
    number: "CONV-2026-ABC234",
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
  ...rest,
});

const signed = {
  status: "VALID",
  language: "en",
  verdicts: [{ key: "content", state: "PASS", label: "Contents", message: "Nothing has changed since it was signed." }],
  signature: {
    verify_code: "ABCD-EFGH-JKMN", doc_type: "INVOICE", content_hash_short: "a1b2c3d4", revoked_at: null, revoke_reason: null, card: null,
    signed: {
      name: "Awa Ndongo", role: "Director", party: "INTERNAL", identity_source: "ACCOUNT", identity_words: "Confirmed by an account.",
      method: "Electronic signature", reason: null, signed_at: "2026-12-20T09:00:00Z", ip: "10.0.x.x", device: "Chrome",
    },
  },
  as_signed: { doc_type: "INVOICE", title: "Invoice INV-2026-0311", fields: [{ key: "total", label: "Total", value: "750 000 XAF" }], detail: null },
  changes: [{ field: "total", label: "Total changed", before: "1", after: "2" }],
  issuer: null,
};

const open = (answer: unknown, lang: "en" | "fr" = "en") =>
  renderScreen(<VerifyPage />, { path: `/v/${CODE}?lang=${lang}`, pattern: "/v/:code", routes: { [`/v/${CODE}`]: answer } });

/** jsdom's File has no arrayBuffer; the page only asks for the bytes. */
const pdf = (bytes: string, read: () => Promise<Uint8Array> = async () => new TextEncoder().encode(bytes)) => {
  const file = new File([bytes], "conversation.pdf", { type: "application/pdf" });
  Object.defineProperty(file, "arrayBuffer", { value: read });
  return file;
};
const choose = (view: ReturnType<typeof open>, file: File) =>
  userEvent.upload(view.container.querySelector("input[type=file]") as HTMLInputElement, file);

const sent = vi.fn();
beforeEach(() => {
  sent.mockReset();
  vi.stubGlobal("fetch", sent);
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(sent);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a certified conversation", () => {
  it.each(["en", "fr"] as const)("shows who, when and how many, in %s and in the time zone it was printed in", async (lang) => {
    const w = WORDS[lang];
    const view = open(conversation(), lang);
    expect(await screen.findByText(new RegExp(w.convValidTitle))).toBeInTheDocument();
    const page = view.container.textContent || "";
    for (const said of ["CONV-2026-ABC234", "Jean Mballa", "Marie Eyenga", "Demo Transit SARL", "14", "08:41", "18:05", w.convTeam, w.convBySystem, w.convNoMessages]) {
      expect(page).toContain(said);
    }
    expect(await axe(view.container)).toHaveNoViolations();
  });

  it("says nothing of signatures or of a log, because it has neither", async () => {
    open(conversation());
    await screen.findByText(WORDS.en.convDetails);
    expect(screen.queryByText("How is this verified?")).toBeNull();
    expect(screen.queryByText(/are logged/)).toBeNull();
  });

  it("shows only the proof, even if a message were ever sent with it", async () => {
    const view = open({ ...conversation(), messages: [{ body: "SECRET WORDS" }] });
    await screen.findByText(WORDS.en.convDetails);
    expect(view.container.textContent).not.toContain("SECRET WORDS");
  });

  it("says so when the locked history no longer holds, and when it came from the test environment", async () => {
    open(conversation({ intact: false }, { test_environment: true }), "fr");
    expect(await screen.findByText(new RegExp(WORDS.fr.convBrokenTitle))).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(WORDS.fr.convValidTitle))).toBeNull();
    expect(screen.getByText(/environnement de test$/)).toBeInTheDocument();
  });

  it("accepts the very PDF the system issued, without sending it", async () => {
    const view = open(conversation());
    await screen.findByText(WORDS.en.convFileTitle);
    await choose(view, pdf(PDF));
    expect(await screen.findByText(new RegExp(WORDS.en.convFileSameTitle))).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
  });

  it("refuses a PDF with one byte changed", async () => {
    const view = open(conversation());
    await screen.findByText(WORDS.en.convFileTitle);
    await choose(view, pdf(PDF.replace("7", "8")));
    expect(await screen.findByText(new RegExp(WORDS.en.convFileOtherTitle))).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(WORDS.en.convFileSameTitle))).toBeNull();
  });

  it("does not call a PDF changed when the browser could not read it", async () => {
    const view = open(conversation());
    await screen.findByText(WORDS.en.convFileTitle);
    await choose(view, pdf(PDF, () => Promise.reject(new Error("unreadable"))));
    expect(await screen.findByText(new RegExp(WORDS.en.convFileFailedTitle))).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(WORDS.en.convFileOtherTitle))).toBeNull();
  });
});

describe("every other answer", () => {
  it.each([
    ["en", "This document cannot be shown"],
    ["fr", "Ce document ne peut pas être affiché"],
  ] as const)("says plainly, in %s, that it does not know a kind it has never heard of", async (lang, words) => {
    open({ kind: "SOMETHING_NEW", anything: 1 }, lang);
    expect(await screen.findByText(new RegExp(words))).toBeInTheDocument();
  });

  it("shows a signed document as it always did, with the explainer and the line about the log", async () => {
    open(signed);
    expect(await screen.findByText(/Signature verified/)).toBeInTheDocument();
    for (const said of ["Invoice INV-2026-0311", "750 000 XAF", "Total changed", "Nothing has changed since it was signed."]) {
      expect(screen.getByText(said)).toBeInTheDocument();
    }
    expect(screen.getByText("How is this verified?")).toBeInTheDocument();
    expect(screen.getByText(/are logged/)).toBeInTheDocument();
    expect(screen.queryByText(WORDS.en.convFileTitle)).toBeNull();
  });

  it("shows a certified copy of emails, whose checks ARE logged and which has no signature to explain", async () => {
    const words = { title: "Certified Copy", issuedTitle: "This code is genuine", issuedBody: "Check the file.", fileTitle: "Check the File", filePick: "Choose the PDF" };
    open({ kind: "mail_copy", status: "ISSUED", words, lines: [], extent: "1 of 3 emails", emails: [], issuer: null });
    expect(await screen.findByText(/This code is genuine/)).toBeInTheDocument();
    expect(screen.getByText(/are logged/)).toBeInTheDocument();
    expect(screen.queryByText("How is this verified?")).toBeNull();
    expect(screen.queryByText(WORDS.en.convFileTitle)).toBeNull();
  });

  it("offers the code again when nothing matches it", async () => {
    open(apiError(404, "Not found"));
    await waitFor(() => expect(screen.getByLabelText("Verification code")).toBeInTheDocument());
    expect(screen.getByText("How is this verified?")).toBeInTheDocument();
  });
});

/*
 * Two pages answer the same paper, and a company that opens a website moves
 * from one to the other. The client image is built without public-web beside
 * it, so this only asks when both are there, as in the repository and in CI.
 */
const WEBSITE = resolve(__dirname, "../../../../public-web/src/features/verify/verify-copy.ts");
it.runIf(existsSync(WEBSITE))("says word for word what the company's website would say", () => {
  const [en, fr] = readFileSync(WEBSITE, "utf8").replace(/:\s+"/g, ': "').split("export const fr");
  for (const [theirs, ours] of [[en, WORDS.en], [fr, WORDS.fr]] as const) {
    expect(theirs.match(/\bconv\w+(?=: ")/g)).toEqual(Object.keys(ours));
    for (const [key, words] of Object.entries(ours)) expect(theirs).toContain(`${key}: ${JSON.stringify(words)},`);
  }
});

describe("the languages the admin console allows the website (LAN-03)", () => {
  const allowed = (languages_allowed: string[]) => ({ "/public/site/theme": { switches: { languages_allowed } }, [`/v/${CODE}`]: signed });
  const visit = (languages: string[], lang: string) =>
    renderScreen(<VerifyPage />, { path: `/v/${CODE}?lang=${lang}`, pattern: "/v/:code", routes: allowed(languages) });

  it("one language: the page is in it whatever the link says, with no button for the other", async () => {
    visit(["en"], "fr");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Document verification");
    expect(screen.queryByRole("button", { name: "Français" })).toBeNull();
    expect(screen.queryByRole("button", { name: "English" })).toBeNull();
  });

  it("both, and a code that says neither: the paper's own language, and a button for the other (SIG-24)", async () => {
    visit(["en", "fr"], "");
    expect(await screen.findByText("Invoice INV-2026-0311")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Document verification");
    expect(screen.getByRole("button", { name: "Français" })).toBeInTheDocument();
  });

  it("a paper in French opens the page in French", async () => {
    renderScreen(<VerifyPage />, { path: `/v/${CODE}`, pattern: "/v/:code", routes: { ...allowed(["en", "fr"]), [`/v/${CODE}`]: { ...signed, language: "fr" } } });
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Vérification de document"));
    expect(screen.getByRole("button", { name: "English" })).toBeInTheDocument();
  });
});

describe("a signed paper that was corrected (SIG-01)", () => {
  const replaced = { ...signed, status: "REPLACED", replaced: { at: "2026-12-26T09:30:00Z", by_version: 2 }, verdicts: [], changes: [] };

  it.each([
    ["en", "This document has been replaced", /26 December 2026/, "Replaced by", "Signature verified"],
    ["fr", "Ce document a été remplacé", /26 décembre 2026/, "Remplacé par", "Signature vérifiée"],
  ] as const)("says it was replaced, by which version and when (%s)", async (lang, title, date, by, valid) => {
    open(replaced, lang);
    expect(await screen.findByText(new RegExp(title))).toBeInTheDocument();
    expect(screen.getByText(date)).toBeInTheDocument();
    expect(screen.getByText(by).parentElement).toHaveTextContent("Version 2");
    // Genuinely signed, and no longer in force: never the green answer.
    expect(screen.queryByText(new RegExp(valid))).toBeNull();
  });
});
