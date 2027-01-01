import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SignPage } from "@/features/sign/sign-page";
import { en as ownEn, fr as ownFr } from "@/features/sign/sign-copy";
import { en as sharedEn, fr as sharedFr } from "@/components/signing/signing-copy";
import { setLang } from "@/lib/i18n";
import { __resetSiteSwitches, setSiteSwitches } from "@/lib/site-switches";

/** The page's own words, and those the two links share. */
const en = { ...sharedEn, ...ownEn };
const fr = { ...sharedFr, ...ownFr };

const pad = vi.hoisted(() => ({ load: null as null | ((real: () => Promise<unknown>) => Promise<unknown>) }));
vi.mock("@/features/sign/load-pad", async (original) => {
  const all = await original<{ loadPad: () => Promise<unknown> }>();
  return { ...all, loadPad: () => (pad.load ? pad.load(all.loadPad) : all.loadPad()) };
});

/**
 * The signing link `/sign/<token>` on the company's website (SIG-04, SIG-06),
 * against a stubbed `signature_public` API: the paper is read, signed with a
 * code and no login, or declined; only the ways that work are offered.
 */

const BASE = "/api/tenant/public/sign/tok123";
const way = (preset_code: string, label: string, visual_mark: string, assurance_level = "AES_OTP") => ({ preset_code, label, blurb: null, assurance_level, visual_mark });
const STAMP = way("STAMP", "Digital stamp", "STAMP");
const DRAWN = way("DRAWN", "Drawn signature", "DRAWN");
const PAPER = way("PRINT_SIGN", "Print and sign", "INK", "WET");

const READ = (over: Record<string, unknown> = {}) => ({
  language: "en",
  company: "Test Forwarding",
  test_environment: false,
  state: "OPEN",
  signed: null,
  request: { doc_type_label: "Transit Order", doc_number: "TRO-2026-0001", message: "Please sign today.", expires_at: "2099-12-31T00:00:00Z" },
  signer: { full_name: "Marie Test", party_role: "Finance", email_masked: "m••••@client.test" },
  menu: { cards: [STAMP], default: "STAMP" },
  decline_reasons: [{ reason_code: "WRONG_TERMS", label: "The terms are wrong" }],
  otp: null,
  ...over,
});
const SIGNED = READ({ state: "SIGNED", signed: { name: "Marie Test", role: "Finance", signed_at: "2026-12-26T09:00:00Z", verify_code: "A4B7-K92M-XQ1P" } });

type Reply = [number, unknown];
function stub(routes: Record<string, Reply[]>) {
  const calls: { method: string; path: string; query: string; body: unknown }[] = [];
  const served = new Map<string, number>();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://x");
      const key = `${init?.method || "GET"} ${url.pathname}`;
      calls.push({ method: init?.method || "GET", path: url.pathname, query: url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const list = routes[key] || (key === `GET ${BASE}/pages` ? ([[200, { total: 1, pages: [{ width: 10, height: 14, text: "TRO", src: "data:image/webp;base64,AAAA" }] }]] as Reply[]) : [[404, { error: { code: "NOT_FOUND" } }] as Reply]);
      const n = served.get(key) || 0;
      served.set(key, n + 1);
      const [status, data] = list[Math.min(n, list.length - 1)];
      return new Response(JSON.stringify(status < 300 ? { data } : data), { status, headers: { "Content-Type": "application/json" } });
    }),
  );
  return calls;
}

const L = (words: string) => new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\*?$`, "i");
const open = (path = "/sign/tok123") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/sign/:token" element={<SignPage />} />
      </Routes>
    </MemoryRouter>,
  );
const typeCode = (code: string) => fireEvent.change(screen.getByLabelText(L("Digit 1")), { target: { value: code } });
/** Asks for the code and types it: the sixth digit checks it, and the mark comes next. */
const sendAndType = async () => {
  fireEvent.click(await screen.findByRole("button", { name: L(en.sendCode) }));
  await screen.findByText(/We sent a 6-digit code/);
  typeCode("123456");
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLang("auto");
});

describe("signing from the link", () => {
  it("speaks the paper's language on a website held to the other one (LAN-03)", async () => {
    setSiteSwitches({ languages: ["fr"], languages_allowed: ["fr"] });
    stub({ [`GET ${BASE}`]: [[200, READ({ language: "en", language_fixed: true })]] });
    open();
    expect(await screen.findByRole("button", { name: L(en.sendCode) })).toBeTruthy();
    // The website's answer landing later does not take the page with it.
    act(() => setSiteSwitches({ languages: ["fr"], languages_allowed: ["fr"], top_rail: true }));
    expect(await screen.findByRole("button", { name: L(en.sendCode) })).toBeTruthy();
    __resetSiteSwitches();
  });

  it("offers no other language where the company writes this paper in one (LAN-02)", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ({ language: "fr", language_fixed: true })]] });
    open("/sign/tok123?lang=en");
    expect(await screen.findByRole("button", { name: L(fr.sendCode) })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "EN" })).toBeNull();
    expect(screen.queryByRole("button", { name: "FR" })).toBeNull();
  });

  it("shows the paper and who asks, then signs with the emailed code, and no login anywhere", async () => {
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ()], [200, SIGNED]],
      [`POST ${BASE}/otp`]: [[200, {}]],
      [`POST ${BASE}/verify`]: [[200, {}]],
      [`POST ${BASE}/complete`]: [[201, { signed: true }]],
    });
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "Transit Order" })).toBeTruthy();
    expect(screen.getByText("TRO-2026-0001")).toBeTruthy();
    expect(screen.getByText(L("Requested by Test Forwarding"))).toBeTruthy();
    expect(screen.getByText("Please sign today.")).toBeTruthy();
    expect(await screen.findByRole("img", { name: "Document, page 1 of 1" })).toBeTruthy();
    // One way to sign: no question about how, and none greyed out.
    expect(screen.queryByText(L(en.how))).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
    await screen.findByText("We sent a 6-digit code to m••••@client.test.");
    // The sixth digit checks the code by itself.
    typeCode("123456");
    fireEvent.click(await screen.findByRole("button", { name: L(en.sign) }));

    expect(await screen.findByText(en.signed)).toBeTruthy();
    expect(screen.getByText("A4B7-K92M-XQ1P").getAttribute("href")).toBe("/v/A4B7K92MXQ1P");
    const sent = calls.filter((c) => c.method === "POST").map((c) => [c.path.replace(`${BASE}/`, ""), c.body]);
    expect(sent).toEqual([
      ["otp", { full_name: "Marie Test" }],
      ["verify", { code: "123456" }],
      ["complete", { code: "123456", preset_code: "STAMP", full_name: "Marie Test", party_role: "Finance", lang: "en" }],
    ]);
  });

  it("keeps the code it was given: back to the name and on again, it is not asked for twice (SIG-35)", async () => {
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ()], [200, SIGNED]],
      [`POST ${BASE}/otp`]: [[200, {}]],
      [`POST ${BASE}/verify`]: [[200, {}]],
      [`POST ${BASE}/complete`]: [[201, { signed: true }]],
    });
    open();
    await sendAndType();
    await screen.findByRole("button", { name: L(en.sign) });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(await screen.findByRole("button", { name: L(en.next) }));
    fireEvent.click(await screen.findByRole("button", { name: L(en.sign) }));
    expect(await screen.findByText(en.signed)).toBeTruthy();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path.replace(`${BASE}/`, ""))).toEqual(["otp", "verify", "complete"]);
    expect(calls.find((c) => c.path.endsWith("/complete"))?.body).toMatchObject({ code: "123456" });
  });

  it("a code that ran out before they signed is asked for again, in words, and the new one signs (SIG-35)", async () => {
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ()], [200, SIGNED]],
      [`POST ${BASE}/otp`]: [[200, {}]],
      [`POST ${BASE}/verify`]: [[200, {}]],
      [`POST ${BASE}/complete`]: [[410, { error: { code: "OTP_EXPIRED", message: "late" } }], [201, { signed: true }]],
    });
    open();
    await sendAndType();
    fireEvent.click(await screen.findByRole("button", { name: L(en.sign) }));
    expect((await screen.findByRole("alert")).textContent).toBe(en.otp.OTP_EXPIRED);
    fireEvent.click(screen.getByRole("button", { name: L(en.resend) }));
    await screen.findByText(en.resent);
    typeCode("654321");
    fireEvent.click(await screen.findByRole("button", { name: L(en.sign) }));
    expect(await screen.findByText(en.signed)).toBeTruthy();
    expect(calls.filter((c) => c.path.endsWith("/complete")).map((c) => (c.body as { code: string }).code)).toEqual(["123456", "654321"]);
  });

  it("with the name left empty it asks for it, sends no code, and goes to the box", async () => {
    const calls = stub({ [`GET ${BASE}`]: [[200, READ()]] });
    open();
    const box = await screen.findByLabelText(new RegExp(L(en.name)));
    fireEvent.change(box, { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
    expect(screen.getByRole("alert").textContent).toBe(sharedEn.nameFirst);
    expect(document.activeElement).toBe(box);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.change(box, { target: { value: "Marie Test" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  /** SIG-23: only somebody the company named signs, with a code sent to that person. */
  describe("where the company named who may sign", () => {
    const LISTED = { full_name: "Marie Test", party_role: "Finance", email_masked: "m••••@client.test", listed_only: true };
    const refused = { error: { code: "NOT_AUTHORISED_SIGNATORY", message: "Not on the list." } };
    const nameIt = async (name: string) => fireEvent.change(await screen.findByLabelText(new RegExp(L(en.name))), { target: { value: name } });
    const post = (calls: { method: string; path: string; body?: unknown }[], path: string) => calls.filter((c) => c.path === `${BASE}/${path}`).map((c) => c.body);

    it("sends the code to the person typed, and says where; the address the paper went to is not named", async () => {
      const calls = stub({
        [`GET ${BASE}`]: [[200, READ({ signer: LISTED })]],
        [`POST ${BASE}/otp`]: [[200, { sent_to: "p••••@client.test", expires_at: "2099-01-01T00:00:00Z", resends_remaining: 3 }]],
      });
      open();
      expect(await screen.findByText(en.codeGoesListed)).toBeTruthy();
      expect(screen.queryByText(/m••••@client.test/)).toBeNull();
      await nameIt("Paul Director");
      fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
      expect(await screen.findByText("We sent a 6-digit code to p••••@client.test.")).toBeTruthy();
      expect(post(calls, "otp")).toEqual([{ full_name: "Paul Director" }]);
    });

    it("refuses anybody else in plain words, and stays on their name", async () => {
      stub({ [`GET ${BASE}`]: [[200, READ({ signer: LISTED })]], [`POST ${BASE}/otp`]: [[403, refused]] });
      open();
      await nameIt("Somebody Else");
      fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
      expect((await screen.findByRole("alert")).textContent).toBe(sharedEn.notListed);
      expect(screen.getByRole("button", { name: L(en.sendCode) })).toBeTruthy();
    });

    it("asks for another code when the name changes, even after one was accepted", async () => {
      const calls = stub({
        [`GET ${BASE}`]: [[200, READ({ signer: LISTED })]],
        [`POST ${BASE}/otp`]: ["m", "p"].map((who) => [200, { sent_to: `${who}••••@client.test`, expires_at: "2099-01-01T00:00:00Z", resends_remaining: 3 }]),
        [`POST ${BASE}/verify`]: [[200, {}]],
      });
      open();
      await sendAndType();
      await screen.findByRole("button", { name: L(en.sign) });
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("button", { name: L(en.next) })).toBeTruthy();
      await nameIt("Paul Director");
      expect(screen.queryByRole("button", { name: L(en.next) })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
      expect(await screen.findByText("We sent a 6-digit code to p••••@client.test.")).toBeTruthy();
      expect(post(calls, "otp")).toEqual([{ full_name: "Marie Test" }, { full_name: "Paul Director" }]);
    });
  });

  /** DEL-05: the paper has a space for them, so the page has one too. */
  it("takes the comments of a paper that prints them, and asks for none on another", async () => {
    const signing = (over: Record<string, unknown>) => stub({
      [`GET ${BASE}`]: [[200, READ(over)], [200, SIGNED]],
      [`POST ${BASE}/otp`]: [[200, {}]],
      [`POST ${BASE}/verify`]: [[200, {}]],
      [`POST ${BASE}/complete`]: [[201, { signed: true }]],
    });
    const calls = signing({ takes_comments: true });
    open();
    await sendAndType();
    fireEvent.change(await screen.findByLabelText(L(en.comments)), { target: { value: " One carton torn " } });
    fireEvent.click(screen.getByRole("button", { name: L(en.sign) }));
    expect(await screen.findByText(en.signed)).toBeTruthy();
    expect(calls.find((c) => c.path.endsWith("/complete"))?.body).toMatchObject({ comments: "One carton torn" });
    cleanup();
    signing({});
    open();
    await sendAndType();
    await screen.findByRole("button", { name: L(en.sign) });
    expect(screen.queryByLabelText(L(en.comments))).toBeNull();
  });

  it("offers a choice only when there is one, and never a way that is not available", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ({ menu: { cards: [STAMP, DRAWN], default: "DRAWN" } })]] });
    open();
    const ways = await screen.findAllByRole("radio");
    expect(ways.map((w) => (w as HTMLInputElement).value)).toEqual(["STAMP", "DRAWN"]);
    expect((ways[1] as HTMLInputElement).checked).toBe(true);
    expect(ways.every((w) => !(w as HTMLInputElement).disabled)).toBe(true);
  });

  it("asks for a code again when it is wrong, in words that go once one is accepted", async () => {
    stub({
      [`GET ${BASE}`]: [[200, READ()]],
      [`POST ${BASE}/otp`]: [[200, {}]],
      [`POST ${BASE}/verify`]: [[422, { error: { code: "OTP_INVALID", message: "nope" } }], [200, {}]],
    });
    open();
    fireEvent.click(await screen.findByRole("button", { name: L(en.sendCode) }));
    await screen.findByText(/We sent a 6-digit code/);
    typeCode("999999");
    expect((await screen.findByRole("alert")).textContent).toBe(en.otp.OTP_INVALID);
    expect((screen.getByLabelText(L("Digit 1")) as HTMLInputElement).value).toBe("");
    typeCode("123456");
    expect(await screen.findByRole("button", { name: L(en.sign) })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not send a second code to somebody who opens the page again", async () => {
    const calls = stub({ [`GET ${BASE}`]: [[200, READ({ otp: { expires_at: "2099-01-01T00:00:00Z", resends_remaining: 2 } })]] });
    open();
    fireEvent.click(await screen.findByRole("button", { name: L(en.haveCode) }));
    expect(screen.getByLabelText(L("Digit 1"))).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("on paper: gives the copy to print, and never says it is signed", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ({ menu: { cards: [PAPER], default: "PRINT_SIGN" } })]], [`POST ${BASE}/complete`]: [[201, { paper: true }]] });
    open();
    fireEvent.click(await screen.findByRole("button", { name: L(en.paperGet) }));
    const copy = await screen.findByRole("link", { name: L(en.paperOpen) });
    expect(copy.getAttribute("href")).toBe(`${BASE}/print`);
    expect(screen.queryByText(en.signed)).toBeNull();
  });

  it("the link opened again after choosing paper says so, and online is one tap away", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ({ paper: true, menu: { cards: [STAMP, PAPER], default: "STAMP" } })]] });
    open();
    expect(await screen.findByText(en.paperChosen)).toBeTruthy();
    expect(screen.getByRole("link", { name: L(en.paperOpen) }).getAttribute("href")).toBe(`${BASE}/print`);
    fireEvent.click(screen.getByRole("button", { name: L(en.paperOnline) }));
    expect(await screen.findByRole("button", { name: L(en.sendCode) })).toBeTruthy();
  });

  describe("sends the signed copy back from the page (SIG-27)", () => {
    const ON_PAPER = (over = {}) => READ({ paper: true, menu: { cards: [STAMP, PAPER], default: "STAMP" }, ...over });
    /** What each POST answers, in order; the bodies are kept to see what was sent. */
    function uploads(answers: [number, unknown][]) {
      const sent: { url: string; name: string; full_name: unknown; code: unknown }[] = [];
      class FakeXHR {
        status = 0;
        responseText = "";
        upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        url = "";
        open(_m: string, url: string) {
          this.url = url;
        }
        setRequestHeader() {}
        getResponseHeader() {
          return null;
        }
        send(body: FormData) {
          const [status, data] = answers[Math.min(sent.length, answers.length - 1)];
          sent.push({ url: this.url, name: (body.get("file") as File).name, full_name: body.get("full_name"), code: body.get("code") });
          this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 });
          this.status = status;
          this.responseText = JSON.stringify(status < 300 ? { data } : data);
          queueMicrotask(() => this.onload?.());
        }
      }
      vi.stubGlobal("XMLHttpRequest", FakeXHR);
      return sent;
    }
    const pdf = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });
    // The upload is fetched for whoever signs by hand, so it is a moment behind the card.
    const choose = async (...files: File[]) => fireEvent.change(await screen.findByLabelText(L(en.copyChoose)), { target: { files } });

    const CODE = { [`POST ${BASE}/otp`]: [[200, { sent_to: "m••••@client.test" }]] as Reply[] };
    /** Who sends it, and the code we emailed them (SIG-33). */
    async function proves(code = "123456") {
      fireEvent.click(await screen.findByRole("button", { name: L(en.sendCode) }));
      await screen.findByText("We sent a 6-digit code to m••••@client.test.");
      expect((screen.getByRole("button", { name: L(en.copyTitle) }) as HTMLButtonElement).disabled).toBe(true);
      typeCode(code);
      fireEvent.click(screen.getByRole("button", { name: L(en.copyTitle) }));
    }

    it("one file at a time, under a name and the code emailed to it, then says we have it and are checking it", async () => {
      const calls = stub({ ...CODE, [`GET ${BASE}`]: [[200, ON_PAPER()], [200, ON_PAPER({ copy: { state: "RECEIVED", at: "2026-12-31T09:00:00Z" } })]] });
      const sent = uploads([[201, { received: true }]]);
      open("/sign/tok123?e=sandbox");
      await screen.findByRole("heading", { name: L(en.paperTitle) });
      expect(screen.queryByRole("button", { name: L(en.copyTitle) })).toBeNull();
      await choose(pdf("page-1.pdf"), pdf("page-2.pdf"));
      // Chosen, and still not sent: there is a code to ask for first.
      expect(await screen.findByText(en.isYou)).toBeTruthy();
      expect(screen.queryByRole("button", { name: L(en.copyTitle) })).toBeNull();
      await proves();
      await screen.findByText(en.copyReceived);
      const who = { full_name: "Marie Test", code: "123456" };
      expect(calls.filter((c) => c.path.startsWith(`${BASE}/otp`)).map((c) => c.body)).toEqual([{ full_name: "Marie Test", purpose: "copy" }]);
      expect(sent).toEqual([{ url: `${BASE}/scan?e=sandbox`, name: "page-1.pdf", ...who }, { url: `${BASE}/scan?e=sandbox`, name: "page-2.pdf", ...who }]);
      // Nothing is left to do, and nothing says it is signed.
      expect(screen.queryByRole("link", { name: L(en.paperOpen) })).toBeNull();
      expect(screen.queryByText(en.signed)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: L(en.copyMore) }));
      expect(screen.getByLabelText(L(en.copyChoose))).toBeTruthy();
    });

    it("a page that did not go through is the only one sent again", async () => {
      stub({ ...CODE, [`GET ${BASE}`]: [[200, ON_PAPER()], [200, ON_PAPER({ copy: { state: "RECEIVED", at: "2026-12-31T09:00:00Z" } })]] });
      const sent = uploads([[201, { received: true }], [500, { error: { code: "INTERNAL" } }], [201, { received: true }]]);
      open();
      await screen.findByRole("heading", { name: L(en.paperTitle) });
      await choose(pdf("page-1.pdf"), pdf("page-2.pdf"));
      await proves();
      expect((await screen.findByRole("alert")).textContent).toBe(en.failed);
      expect(screen.queryByText("page-1.pdf")).toBeNull();
      // The code is still there: it covers the pages that are left.
      fireEvent.click(screen.getByRole("button", { name: L(en.copyTitle) }));
      await screen.findByText(en.copyReceived);
      expect(sent.map((s) => s.name)).toEqual(["page-1.pdf", "page-2.pdf", "page-2.pdf"]);
    });

    it("a wrong code sends nothing, and is asked for again", async () => {
      stub({ ...CODE, [`GET ${BASE}`]: [[200, ON_PAPER()]] });
      uploads([[422, { error: { code: "OTP_INVALID" } }]]);
      open();
      await screen.findByRole("heading", { name: L(en.paperTitle) });
      await choose(pdf("page-1.pdf"));
      await proves("999999");
      expect((await screen.findByRole("alert")).textContent).toBe(en.otp.OTP_INVALID);
      expect((screen.getByLabelText(L("Digit 1")) as HTMLInputElement).value).toBe("");
      expect(screen.getByText("page-1.pdf")).toBeTruthy();
    });

    it("a copy we could not use says why, and another can be sent", async () => {
      stub({ [`GET ${BASE}`]: [[200, ON_PAPER({ copy: { state: "REFUSED", at: "2026-12-31T09:00:00Z", reason: "The stamp is missing." } })]] });
      open();
      expect(await screen.findByText(en.copyRefused.replace("{{reason}}", "The stamp is missing."))).toBeTruthy();
      expect(screen.getByRole("link", { name: L(en.paperOpen) })).toBeTruthy();
      expect(await screen.findByLabelText(L(en.copyChoose))).toBeTruthy();
    });

    it("refuses a file that is neither a PDF nor a picture before it leaves", async () => {
      stub({ [`GET ${BASE}`]: [[200, ON_PAPER()]] });
      const sent = uploads([[201, {}]]);
      open();
      await screen.findByRole("heading", { name: L(en.paperTitle) });
      await choose(new File(["x"], "copy.docx", { type: "application/msword" }));
      // The rule under the button, and again as what is wrong.
      await waitFor(() => expect(screen.getAllByText(en.copyTypes)).toHaveLength(2));
      expect(screen.queryByRole("button", { name: L(en.copyTitle) })).toBeNull();
      expect(sent).toEqual([]);
    });
  });

  it("only paper is offered: no way to sign online is shown", async () => {
    stub({ [`GET ${BASE}`]: [[200, READ({ paper: true, menu: { cards: [PAPER], default: "PRINT_SIGN" } })]] });
    open();
    expect(await screen.findByText(en.paperChosen)).toBeTruthy();
    expect(screen.queryByRole("button", { name: L(en.paperOnline) })).toBeNull();
  });

  it("declines with a reason, and the code emailed to whoever refuses (SIG-30)", async () => {
    const calls = stub({
      [`GET ${BASE}`]: [[200, READ()], [200, READ({ state: "DECLINED" })]],
      [`POST ${BASE}/otp`]: [[200, { sent_to: "d••••@client.test" }]],
      [`POST ${BASE}/decline`]: [[200, { declined: true }]],
    });
    open();
    fireEvent.click(await screen.findByRole("button", { name: L(en.decline) }));
    expect(screen.queryByRole("button", { name: L(en.declineSend) })).toBeNull();
    expect(screen.getByText(en.isYou)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("The terms are wrong"));
    fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
    await screen.findByText("We sent a 6-digit code to d••••@client.test.");
    // Sent again on a press, and said.
    fireEvent.click(screen.getByRole("button", { name: L(en.resend) }));
    await screen.findByText(en.resent);
    typeCode("123456");
    // Unlike signing, the last digit is not the answer: a refusal is pressed.
    expect(calls.some((c) => c.path.endsWith("/decline"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: L(en.declineSend) }));
    expect(await screen.findByText(en.declined)).toBeTruthy();
    const name = READ().signer.full_name;
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.path.replace(`${BASE}/`, ""), c.body])).toEqual([
      ["otp", { full_name: name, purpose: "decline" }],
      ["otp", { full_name: name, purpose: "decline" }],
      ["decline", { reason_code: "WRONG_TERMS", full_name: name, code: "123456", lang: "en" }],
    ]);
  });
});

describe("the signature area, fetched while the code is typed", () => {
  const routes = {
    [`GET ${BASE}`]: [[200, READ({ menu: { cards: [DRAWN], default: "DRAWN" } })]] as Reply[],
    [`POST ${BASE}/otp`]: [[200, {}]] as Reply[],
    [`POST ${BASE}/verify`]: [[200, {}]] as Reply[],
  };
  afterEach(() => {
    pad.load = null;
  });

  it("is there when the code is accepted", async () => {
    stub(routes);
    open();
    await sendAndType();
    expect(await screen.findByLabelText(L(en.draw))).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("on a slow phone says the code is accepted and that it is opening", async () => {
    let arrive = () => {};
    pad.load = async (real) => {
      await new Promise<void>((done) => (arrive = done));
      return real();
    };
    stub(routes);
    open();
    await sendAndType();
    expect(await screen.findByText(en.padWait)).toBeTruthy();
    arrive();
    expect(await screen.findByLabelText(L(en.draw))).toBeTruthy();
    expect(screen.queryByText(en.padWait)).toBeNull();
  });

  it("when it does not load: says so, keeps the accepted code, and tries again", async () => {
    pad.load = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
    const calls = stub(routes);
    open();
    await sendAndType();
    expect((await screen.findByRole("alert")).textContent).toContain(en.padFailed);
    expect((screen.getByRole("button", { name: L(en.sign) }) as HTMLButtonElement).disabled).toBe(true);
    pad.load = null;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText(L(en.draw))).toBeTruthy();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path.replace(`${BASE}/`, ""))).toEqual(["otp", "verify"]);
  });
});

describe("where the link stands", () => {
  it.each([
    ["AMENDED", en.amended],
    ["CLOSED", en.closed],
    ["DECLINED", en.declined],
  ])("%s: says so, and offers no signature", async (state, words) => {
    stub({ [`GET ${BASE}`]: [[200, READ({ state })]] });
    open();
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByRole("button", { name: L(en.sendCode) })).toBeNull();
  });

  it("an unknown or expired link is one calm page", async () => {
    stub({});
    open();
    expect(await screen.findByText(en.unavailable)).toBeTruthy();
  });

  it("a good link on a server that cannot sign is never called invalid", async () => {
    stub({ [`GET ${BASE}`]: [[503, { error: { code: "SIGNING_UNAVAILABLE" } }]] });
    open();
    expect(await screen.findByText(en.noWay)).toBeTruthy();
    expect(screen.queryByText(en.unavailable)).toBeNull();
  });

  it("a paper made in TEST says so, and every call stays in TEST", async () => {
    const calls = stub({ [`GET ${BASE}`]: [[200, READ({ test_environment: true })]], [`POST ${BASE}/otp`]: [[200, {}]] });
    open("/sign/tok123?e=sandbox");
    expect(await screen.findByText(en.test)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: L(en.sendCode) }));
    await screen.findByText(/We sent a 6-digit code/);
    expect(calls.every((c) => new URLSearchParams(c.query).get("e") === "sandbox")).toBe(true);
  });

  it("speaks the language the server holds for the signer, until they choose", async () => {
    const calls = stub({ [`GET ${BASE}`]: [[200, READ({ language: "fr" })], [200, READ({ language: "en" })]] });
    open();
    expect(await screen.findByRole("button", { name: L(fr.sendCode) })).toBeTruthy();
    expect(calls[0].query).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(await screen.findByRole("button", { name: L(en.sendCode) })).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.path === BASE && c.query === "?lang=en")).toBe(true));
  });
});
