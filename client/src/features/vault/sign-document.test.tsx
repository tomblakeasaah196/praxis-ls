/**
 * Signing a record in the app: the ways to sign are worded in the language of
 * the screen, and a request sent to several people reads as where it has got to.
 *
 * The server words these answers and speaks French when nobody asks. Nothing
 * here asked, so an English window offered "Cachet numérique".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import i18n from "@/lib/i18n";

const h = vi.hoisted(() => ({ read: [] as string[], sent: [] as string[], bodies: {} as Record<string, unknown> }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  const note = (path: string, method?: string) => (method ? h.sent : h.read).push(path);
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      note(path, opts?.method);
      if (opts?.method) h.bodies[path] = opts.body;
      return mock.tenant(path);
    },
    tenantPaged: (path: string) => (note(path), mock.tenantPaged(path)),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SendForSignatureModal, SignatureChainOnRecord, SignDocumentModal, SignaturesOnRecord } from "./sign-document";
import { ReturnedCopyOnRecord } from "./returned-copy";

const REF = "transit_order:to-1";

function show(ui: React.ReactElement, actions = ["read", "create", "approve", "delete"], chain: Record<string, unknown>[] = [], extra: Record<string, unknown> = {}) {
  const access = { modules: ["MOD-64"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-64": actions } } as unknown as NavAccess;
  renderScreen(
    <ShellContext.Provider
      value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}
    >
      {ui}
    </ShellContext.Provider>,
    {
      routes: {
        "/signatures/menu": {
          cards: [{ preset_code: "STAMP", label: "Digital stamp", blurb: "Your name and the date.", tier: "1", assurance_level: "AES_OTP", assurance_words: "Confirmed by a code", visual_mark: "NAME" }],
          default: "STAMP",
          blocked: [],
        },
        "/signature-requests": chain,
        "/signature-requests/email-window": { subject: "To sign", conversation: null, from: { mailboxes: [], company: "documents@forwarder.test", selected: null } },
        ...(extra as Record<string, never>),
        "/my-signature": { ready: false, has_drawn: false, has_name_stamp: false, seals: [], defaults: { name_stamp: false, company_seal: false, require_seal: false } },
      },
    },
  );
}

beforeEach(() => {
  h.read.length = 0;
  h.sent.length = 0;
});
afterEach(() => i18n.changeLanguage("en"));

describe("the language of the signing window", () => {
  for (const lang of ["en", "fr"]) {
    it(`asks for the ways to sign in the screen's language (${lang})`, async () => {
      await i18n.changeLanguage(lang);
      show(<SignDocumentModal open entityRef={REF} docType="TRANSIT_ORDER" onClose={() => {}} onSaved={() => {}} />);
      expect(await screen.findByText("Digital stamp")).toBeInTheDocument();
      expect(h.read).toContain(`/signatures/menu?doc_type=TRANSIT_ORDER&lang=${lang}`);
      expect(screen.getByText(lang === "fr" ? "Niveau 1" : "Tier 1")).toBeInTheDocument();
    });

    it(`and for the signatures already on it (${lang})`, async () => {
      await i18n.changeLanguage(lang);
      show(<SignaturesOnRecord entityRef={REF} />);
      await waitFor(() => expect(h.read).toContain(`/signatures?entity_ref=${encodeURIComponent(REF)}&lang=${lang}`));
    });
  }
});

describe("a request sent to several people", () => {
  const CHAIN = [{ request_id: "r-1", status: "PARTIALLY_SIGNED", signed_count: 1, party_count: 3, expires_at: "2027-01-06" }];

  it("says where it has got to, in words", async () => {
    show(<SignatureChainOnRecord entityRef={REF} />, undefined, CHAIN);
    expect(await screen.findByText("Partly Signed")).toBeInTheDocument();
    expect(screen.getByText("Signed: 1 of 3")).toBeInTheDocument();
    expect(screen.queryByText("PARTIALLY_SIGNED")).toBeNull();
  });

  // Send Next Link is there only when a link can leave: no link goes to a
  // colleague, and one already sent is not sent again.
  it.each([
    ["a colleague", { full_name: "Test Colleague", party_kind: "ISSUER", status: "PENDING" }, 0, "Test Colleague signs next, on the document itself.", false],
    ["a client with no link yet", { full_name: "Peter Example", party_kind: "COUNTERPARTY", status: "PENDING" }, 1, "Peter Example signs next. Their link has not been sent yet.", true],
    ["the last one, who has their link", { full_name: "Peter Example", party_kind: "COUNTERPARTY", status: "SENT" }, 1, "Waiting for Peter Example to sign.", false],
  ])("says whose turn it is: %s", async (_who, waiting_for, signed_count, line, canSend) => {
    show(<SignatureChainOnRecord entityRef={REF} />, undefined, [{ request_id: "r-1", status: "PARTIALLY_SIGNED", signed_count, party_count: 2, expires_at: null, waiting_for }]);
    expect(await screen.findByText(line as string)).toBeInTheDocument();
    expect(Boolean(screen.queryByRole("button", { name: "Send Next Link" }))).toBe(canSend);
  });

  describe("the signed copy a client sent back (SIG-27)", () => {
    const back = (over = {}) => [{
      request_id: "r-1", status: "SENT", signed_count: 0, party_count: 1, expires_at: null,
      waiting_for: { full_name: "Peter Example", party_kind: "COUNTERPARTY", status: "VIEWED" },
      returned_copy: { ingest_id: "in-1", name: "Peter Example", files: [{ doc_id: "d-1", name: "page-1.pdf", at: "2026-12-31T09:00:00Z" }, { doc_id: "d-2", name: null, at: "2026-12-31T09:00:00Z" }] },
      ...over,
    }];

    it("is opened, then confirmed after the question", async () => {
      const user = userEvent.setup();
      const onChanged = vi.fn();
      show(<SignatureChainOnRecord entityRef={REF} onChanged={onChanged} />, undefined, back());
      expect(await screen.findByText("Peter Example sent back the signed copy.")).toBeInTheDocument();
      // It is our turn: nothing says we wait for them.
      expect(screen.queryByText("Waiting for Peter Example to sign.")).toBeNull();
      expect(screen.getByRole("button", { name: "View page-1.pdf" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "View Page 2" })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Confirm the Signed Copy" }));
      expect(h.sent).toEqual([]);
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Confirm the Signed Copy" }));
      await waitFor(() => expect(h.sent).toEqual(["/signatures/copies/in-1/confirm"]));
      expect(h.bodies["/signatures/copies/in-1/confirm"]).toEqual({});
      await waitFor(() => expect(onChanged).toHaveBeenCalled());
    });

    it("a delivery note takes what they wrote on it", async () => {
      const user = userEvent.setup();
      show(<ReturnedCopyOnRecord entityRef="delivery_note:dn-1" asked onChanged={() => {}} />, undefined, back());
      await user.click(await screen.findByRole("button", { name: "Confirm the Signed Copy" }));
      const asked = await screen.findByRole("dialog");
      await user.type(within(asked).getByLabelText(/Comments Written on It/), "Two boxes wet.");
      await user.click(within(asked).getByRole("button", { name: "Confirm the Signed Copy" }));
      await waitFor(() => expect(h.bodies["/signatures/copies/in-1/confirm"]).toEqual({ comments: "Two boxes wet." }));
    });

    it("is refused only with a reason, which the client reads", async () => {
      const user = userEvent.setup();
      show(<ReturnedCopyOnRecord entityRef={REF} asked onChanged={() => {}} />, undefined, back());
      await user.click(await screen.findByRole("button", { name: "Refuse the Copy" }));
      const asked = await screen.findByRole("dialog");
      await user.click(within(asked).getByRole("button", { name: "Refuse the Copy" }));
      expect(h.sent).toEqual([]);
      await user.type(within(asked).getByLabelText(/What Is Wrong With It/), "The stamp is missing.");
      await user.click(within(asked).getByRole("button", { name: "Refuse the Copy" }));
      await waitFor(() => expect(h.bodies["/signatures/copies/in-1/refuse"]).toEqual({ reason: "The stamp is missing." }));
    });

    it("is read, and not answered, by whoever may not send for signature", async () => {
      show(<ReturnedCopyOnRecord entityRef={REF} asked onChanged={() => {}} />, ["read"], back());
      await screen.findByText("Peter Example sent back the signed copy.");
      expect(screen.queryByRole("button", { name: "Confirm the Signed Copy" })).toBeNull();
      expect(screen.getByRole("button", { name: "View page-1.pdf" })).toBeInTheDocument();
    });
  });

  it("is cancelled only after the question", async () => {
    const user = userEvent.setup();
    show(<SignatureChainOnRecord entityRef={REF} />, undefined, CHAIN);
    await user.click(await screen.findByRole("button", { name: "Cancel the Request" }));
    const asked = await screen.findByRole("dialog", { name: "Cancel this signing request?" });
    await user.click(within(asked).getByRole("button", { name: "Keep It" }));
    expect(h.sent).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Cancel the Request" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel the Request" }));
    await waitFor(() => expect(h.sent).toEqual(["/signature-requests/r-1/void"]));
  });

  it("offers a reader nothing to press on one that is under way", async () => {
    show(<SignatureChainOnRecord entityRef={REF} />, ["read"], CHAIN);
    await screen.findByText("Partly Signed");
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});

/*
 * SIG-09. A colleague who is first to sign gets no link: they sign on the
 * document. Send used to ask for a link anyway, was refused, and left the
 * window open on an error with a second request one press away.
 */
/** SIGN-1 and SIGN-2, meeting of 26/12/2026. */
describe("the window opens ready to send", () => {
  const TEXT = "Please read and sign this document from Example Co: Transit order TRO-1.";
  const people = (over = {}) => ({
    counterparty: { party_id: "c", party_name: "Client Example", party_language: "en", signatories: [{ source: "ON_FILE", source_ref: "client_contact:1", full_name: "Peter Example", party_role: null, email: "peter@example.test", language: "en", is_primary: true }] },
    internal: [], signed_by_us: true, message: { language: "en", text: TEXT }, can_override: true, max_overrides: 1, ...over,
  });
  const open = (over = {}) =>
    show(<SendForSignatureModal open entityRef={REF} docType="TRANSIT_ORDER" onClose={() => {}} onSent={() => {}} />, undefined, [], { "/signature-requests/candidates": people(over) });

  it("does not ask for our signature on a paper that carries it, and does where it is missing", async () => {
    open();
    expect(await screen.findByDisplayValue(TEXT)).toBeInTheDocument();
    expect(screen.queryByText("Countersign from Your Side")).toBeNull();
  });

  it("asks for it where it is missing", async () => {
    open({ signed_by_us: false });
    expect(await screen.findByText("Countersign from Your Side")).toBeInTheDocument();
  });

  it("starts with the message written, and Send waits for nothing", async () => {
    open();
    expect(await screen.findByRole("textbox", { name: /Message to the Signatories/ })).toHaveValue(TEXT);
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    // Praxis AI is not on for this company: nothing says it is missing.
    expect(screen.queryByRole("button", { name: "Write With AI" })).toBeNull();
  });
});

/** SIG-24, meeting of 31/12/2026: nobody had chosen a language, and an English client was written to in French. */
describe("the language each person is asked in", () => {
  const texts = { en: "Please read and sign this document.", fr: "Merci de lire et de signer ce document." };
  const person = (n: number, name: string, asked_in: string, is_primary = false) => ({ source: "ON_FILE", source_ref: `client_contact:${n}`, full_name: name, party_role: null, email: `p${n}@example.test`, language: null, asked_in, is_primary });
  const open = () =>
    show(<SendForSignatureModal open entityRef={REF} docType="TRANSIT_ORDER" onClose={() => {}} onSent={() => {}} />, undefined, { request_id: "r-1", parties: [] } as never, {
      "/signature-requests/candidates": {
        counterparty: { party_id: "c", party_name: "Client Example", party_language: null, signatories: [person(1, "Peter Example", "en", true), person(2, "Paule Exemple", "fr")] },
        internal: [], signed_by_us: true, message: { language: "en", text: texts.en, texts }, can_override: true, max_overrides: 1,
      },
    });
  const message = () => screen.findByRole("textbox", { name: /Message to the Signatories/ });
  const pick = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => user.click(await screen.findByRole("checkbox", { name }));

  it("is shown before it leaves, and is the one sent", async () => {
    const user = userEvent.setup();
    open();
    expect(await message()).toHaveValue(texts.en);
    expect(within(screen.getByRole("list")).getByText("English")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(h.bodies["/signature-requests"]).toMatchObject({ parties: [{ full_name: "Peter Example", language: "en" }] }));
  });

  /** SIG-23: a paper nobody could sign does not leave; the window asks for the person first. */
  const listed = (people: object[] = [], needed = !people.length) => ({ needed, company: "Client Example", people });
  const offer = (over: object, more: Record<string, unknown> = {}) =>
    show(<SendForSignatureModal open entityRef={REF} docType="OTHER_PAPER" onClose={() => {}} onSent={() => {}} />, undefined, { request_id: "r-1", parties: [] } as never, {
      "/signature-requests/candidates": {
        counterparty: { party_id: "c", party_name: "Client Example", party_language: null, signatories: [person(1, "Peter Example", "en", true)] },
        internal: [], signed_by_us: true, message: null, can_override: true, max_overrides: 1, ...over,
      },
      ...more,
    });
  const AWA = { signatory_id: "s-1", full_name: "Awa Example", role: null, email: "awa@example.test" };

  it("asks who may sign when it goes to the company's mailbox and nobody is listed, and the request names them", async () => {
    const user = userEvent.setup();
    offer({
      counterparty: { party_id: "c", party_name: "Client Example", party_language: null, signatories: [{ ...person(1, "Client Example", "en", true), source_ref: "client_master:c" }] },
      signatories: listed(),
    });
    const ask = await screen.findByRole("region", { name: "Who May Sign" });
    const name = within(ask).getByRole("textbox", { name: /Full Name/ });
    expect(name).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(ask).toHaveTextContent("Their full name is required.");
    expect(h.sent).toEqual([]);
    await user.type(name, "Awa Example");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(h.bodies["/signature-requests"]).toMatchObject({ signatory: { full_name: "Awa Example", role: null, email: "p1@example.test" } }));
  });

  it("somebody who may not sign is said to be so before it leaves, and one button lists them", async () => {
    const user = userEvent.setup();
    offer({ signatories: listed() }, { "/signature-requests/signatories": listed([{ ...AWA, full_name: "Peter Example" }]) });
    expect(await screen.findByText("Not on the List of Who May Sign")).toBeInTheDocument();
    expect(screen.getByText(/This cannot be sent yet: Peter Example may not sign it/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Add to Who May Sign" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    expect(h.bodies["/signature-requests/signatories"]).toEqual({ entity_ref: REF, doc_type: "OTHER_PAPER", signatory: { full_name: "Peter Example", role: null, email: "p1@example.test" } });
    expect(screen.queryByText("Not on the List of Who May Sign")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(h.bodies["/signature-requests"]).toMatchObject({ parties: [{ full_name: "Peter Example" }] }));
  });

  it("the person who may sign is the one chosen, and a second one who may not stops it again", async () => {
    const user = userEvent.setup();
    offer({
      counterparty: { party_id: "c", party_name: "Client Example", party_language: null, signatories: [person(1, "Peter Example", "en", true), { ...person(2, "Awa Example", "en"), source_ref: "party_signatory:s-1" }] },
      signatories: listed([{ ...AWA, full_name: "EXAMPLE Awa" }]),
    });
    const order = await screen.findByRole("list", { name: "Signing Order" });
    expect(order).toHaveTextContent("Awa Example");
    expect(order).not.toHaveTextContent("Peter Example");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    await pick(user, /Peter Example/);
    expect(within(order).getByText("Not on the List of Who May Sign")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("the message we wrote follows the person it goes to", async () => {
    const user = userEvent.setup();
    open();
    await message();
    await pick(user, /Peter Example/);
    await pick(user, /Paule Exemple/);
    expect(await message()).toHaveValue(texts.fr);
  });

  it("the message somebody typed is left as typed", async () => {
    const user = userEvent.setup();
    open();
    await user.type(await message(), " Thank you.");
    await pick(user, /Peter Example/);
    await pick(user, /Paule Exemple/);
    expect(await message()).toHaveValue(`${texts.en} Thank you.`);
  });
});

/** MAI-40, meeting of 31/12/2026: the same email window everywhere. */
describe("the email the first link leaves in", () => {
  const BOX = "11111111-1111-4111-8111-111111111111";
  const peter = { source: "ON_FILE", source_ref: "client_contact:1", full_name: "Peter Example", party_role: null, email: "peter@example.test", language: "en", is_primary: true };
  const open = (party_kind: string) =>
    show(<SendForSignatureModal open entityRef={REF} docType="TRANSIT_ORDER" onClose={() => {}} onSent={() => {}} />, undefined,
      { request_id: "r-3", parties: [{ party_kind, status: "PENDING", full_name: "Peter Example" }] } as never, {
        "/signature-requests/candidates": {
          counterparty: { party_id: "c", party_name: "Client Example", party_language: "en", signatories: [peter] }, signed_by_us: false, message: null, can_override: true, max_overrides: 1,
          internal: [{ source: "ON_FILE", source_ref: "app_user:u-1", full_name: "Test Colleague", party_role: null, email: "colleague@example.test", language: null, is_primary: false }],
        },
        "/signature-requests/email-window": {
          subject: "Transit order TRO-1 to sign", conversation: { suggested: null }, from: { mailboxes: [{ id: BOX, address: "me@forwarder.test" }], company: "documents@forwarder.test", selected: BOX },
        },
      });

  it("leaves from the mailbox chosen, with the people in copy", async () => {
    const user = userEvent.setup();
    open("COUNTERPARTY");
    expect(await screen.findByRole("combobox", { name: "From" })).toHaveTextContent("me@forwarder.test");
    expect(screen.getByRole("textbox", { name: "Subject" })).toHaveValue("Transit order TRO-1 to sign");
    await user.type(screen.getByRole("combobox", { name: /^Cc/ }), "boss@example.test,");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(h.bodies["/signature-requests/r-3/dispatch"]).toEqual({ mail: { from_connection_id: BOX, cc: ["boss@example.test"] } }));
  });

  it("is not asked for while one of ours signs first: nothing is emailed yet", async () => {
    const user = userEvent.setup();
    open("ISSUER");
    await screen.findByRole("combobox", { name: "From" });
    await user.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(await screen.findByRole("option", { name: "Test Colleague" }));
    expect(screen.queryByRole("combobox", { name: "From" })).toBeNull();
  });
});

describe("a request where one of ours signs first", () => {
  const people = {
    counterparty: null,
    internal: [{ source: "ON_FILE", source_ref: "app_user:u-1", full_name: "Test Colleague", party_role: "Operations Manager", email: "colleague@example.test", language: null, is_primary: false }],
    can_override: true,
    max_overrides: 1,
  };
  const ask = async (status: string) => {
    const user = userEvent.setup();
    const onSent = vi.fn();
    show(<SendForSignatureModal open entityRef={REF} docType="TRANSIT_ORDER" onClose={() => {}} onSent={onSent} />, undefined,
      { request_id: "r-9", parties: [{ party_kind: "ISSUER", status, full_name: "Test Colleague" }] } as never,
      { "/signature-requests/candidates": people });
    await user.click(await screen.findByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Test Colleague · Operations Manager" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
  };

  it("is saved, and the sender reads who is awaited", async () => {
    await ask("PENDING");
    expect(h.sent).toEqual(["/signature-requests"]);
    expect(await screen.findByText("Saved. Test Colleague signs first, on the document itself. Then use Send Next Link.")).toBeInTheDocument();
  });

  it("sends the next link at once when they have signed already", async () => {
    await ask("SIGNED");
    expect(h.sent).toEqual(["/signature-requests", "/signature-requests/r-9/dispatch"]);
  });
});
