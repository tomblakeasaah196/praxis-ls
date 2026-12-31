/**
 * The send queue. Hermetic — the repo, the mailbox limits, the access checks and
 * the provider adapter are all mocked, so what is under test is the state
 * machine's own decisions.
 *
 * Four of those decisions carry the design and each has a test that fails loudly
 * if it is reversed:
 *
 *   1. SENDING NEVER TALKS TO SMTP INLINE. `send()` writes a row and returns.
 *   2. THE PAYLOAD IS FROZEN AT ENQUEUE. What leaves is what the sender read and
 *      approved, not what the draft said a few seconds later.
 *   3. UNDO IS DECIDED BY THE DATABASE. A cancel that loses the race gets a 409,
 *      not a false confirmation.
 *   4. A PERMANENT FAILURE IS NOT RETRIED. Trying a rejected sender three times
 *      only delays telling someone something they have to fix.
 */
"use strict";

jest.mock("../../src/modules/mail/mail/outbox.repo");
jest.mock("../../src/modules/mail/mail/mail.repo");
jest.mock("../../src/modules/mail/mail/thread.repo");
// No draft here was begun outside Praxis; one that was is in
// tests/integration/mail-server-drafts.test.js.
jest.mock("../../src/modules/mail/mail/server-draft.repo", () => ({
  continuations: jest.fn(async () => []), forSend: jest.fn(async () => null),
}));
jest.mock("../../src/modules/mail/mail/mailbox.service", () => ({
  checkSendAllowance: jest.fn(async () => ({ allowed: true })),
  recordSent: jest.fn(async () => ({})),
}));
jest.mock("../../src/modules/mail/mail/access", () => ({
  assertCanSend: jest.fn(async () => true),
  recordSentAs: jest.fn(async () => ({})),
}));
jest.mock("../../src/shared/config/settings", () => ({
  getSetting: jest.fn(async () => ({})),
  putSetting: jest.fn(async () => ({})),
}));
jest.mock("../../src/shared/events/emit", () => ({
  resolveActorId: async (c, id) => id || null,
  emitEvent: jest.fn(async () => ({})),
}));
jest.mock("sanitize-html", () => {
  const fn = (h) => String(h);
  fn.defaults = { allowedTags: [], allowedAttributes: {} };
  return fn;
});

const repo = require("../../src/modules/mail/mail/outbox.repo");
const mailRepo = require("../../src/modules/mail/mail/mail.repo");
const threadRepo = require("../../src/modules/mail/mail/thread.repo");
const mailbox = require("../../src/modules/mail/mail/mailbox.service");
const access = require("../../src/modules/mail/mail/access");
const { getSetting, putSetting } = require("../../src/shared/config/settings");
const { emitEvent } = require("../../src/shared/events/emit");
const outbox = require("../../src/modules/mail/mail/outbox.service");

const ME = { user_id: "user-1" };
const CONN = {
  email_connection_id: "conn-1",
  email_address: "billing@co.cm",
  kind: "SHARED",
  status: "CONNECTED",
};
const DOC = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "hello" }] }] };
const BASE = { connectionId: "conn-1", to: ["client@acme.cm"], subject: "Hi", body_json: DOC };

const mockSendEmail = jest.fn(async () => ({ externalMessageId: "<sent-1>" }));
const deps = () => ({
  resolveAdapter: jest.fn(async () => ({ sendEmail: mockSendEmail })),
  recordOutbound: jest.fn(async () => ({ email_message_id: "msg-1" })),
  explainSendError: (e) => e,
});

const queued = (over = {}) => ({
  email_send_queue_id: "q-1",
  email_connection_id: "conn-1",
  user_id: "user-1",
  email_draft_id: null,
  attempts: 1,
  payload: { to: ["client@acme.cm"], subject: "Hi", html: "<p>hello</p>", text: "hello", messageId: "<mid>", headers: {} },
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mailRepo.getConnection.mockResolvedValue(CONN);
  mailbox.checkSendAllowance.mockResolvedValue({ allowed: true });
  access.assertCanSend.mockResolvedValue(true);
  getSetting.mockResolvedValue({});
  repo.enqueue.mockImplementation(async (_c, q) => ({
    email_send_queue_id: "q-1", status: "HELD", release_at: q.release_at, ...q,
  }));
  repo.listDraftAttachments.mockResolvedValue([]);
  repo.draftAttachmentBytes.mockResolvedValue(0);
  repo.requeueStalled.mockResolvedValue([]);
  repo.claimDue.mockResolvedValue([]);
  repo.markSent.mockResolvedValue({});
  repo.markAttemptFailed.mockResolvedValue({});
  repo.attachToMessage.mockResolvedValue(1);
  repo.deleteDraft.mockResolvedValue({});
  mockSendEmail.mockResolvedValue({ externalMessageId: "<sent-1>" });
});

/* ── Enqueue ──────────────────────────────────────────────────────────────── */

describe("send() queues rather than sending", () => {
  test("NO SMTP CONNECTION IS OPENED — the request returns before anything leaves", async () => {
    const res = await outbox.send({}, ME, BASE);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(repo.enqueue).toHaveBeenCalled();
    expect(res).toMatchObject({ email_send_queue_id: "q-1", status: "HELD", undo_seconds: 5 });
  });

  test("sandbox schedules freeze a test-sink marker and label the response", async () => {
    const res = await outbox.send({}, ME, { ...BASE, environment: "sandbox", send_at: new Date(Date.now() + 60000).toISOString() });
    expect(repo.enqueue.mock.calls[0][1].payload.testMode).toBe(true);
    expect(res).toMatchObject({ test_mode: true });
    expect(res.test_note).toMatch(/not delivered to anyone on it/i);
  });

  test("the response says when the message will actually go", async () => {
    const before = Date.now();
    const res = await outbox.send({}, ME, BASE);
    const delta = new Date(res.release_at).getTime() - before;
    expect(delta).toBeGreaterThan(4000);
    expect(delta).toBeLessThan(6000);
  });

  test("THE PAYLOAD IS FROZEN AT ENQUEUE", async () => {
    // Re-deriving from the draft at flush time would mean an edit in another
    // tab, or a signature that changed in between, silently alters a message
    // somebody already read and approved.
    await outbox.send({}, ME, BASE);
    const p = repo.enqueue.mock.calls[0][1].payload;
    expect(p).toMatchObject({ to: ["client@acme.cm"], subject: "Hi" });
    expect(p.html).toMatch(/hello/);
    expect(p.text).toBe("hello");
    expect(p.messageId).toMatch(/^<.+>$/);   // our own Message-ID, stamped now
    expect(p.headers).toEqual(expect.objectContaining({}));
  });

  describe("the signature is chosen per message (sign_as)", () => {
    const signatures = require("../../src/modules/mail/signature/signature.service");
    const on = { query: jest.fn(async (sql) => (/feature_state/.test(sql) ? { rows: [{ state: "on" }] } : { rows: [] })) };
    let spy;
    beforeEach(() => {
      spy = jest.spyOn(signatures, "resolveFor").mockResolvedValue({ html: "<p>SIG</p>", text: "SIG" });
    });
    afterEach(() => spy.mockRestore());

    test("the composer's choice reaches the signature resolver", async () => {
      await outbox.send(on, ME, { ...BASE, sign_as: "TEAM_AND_ME" });
      expect(spy).toHaveBeenCalledWith(on, expect.objectContaining({
        userId: "user-1", connectionId: "conn-1", signAs: "TEAM_AND_ME",
      }));
      expect(repo.enqueue.mock.calls[0][1].payload.text).toContain("SIG");
    });

    test("ON A REPLY THE SIGNATURE SITS UNDER THE NEW TEXT, ABOVE THE QUOTED HISTORY", async () => {
      // 27 Nov 2026: it was appended to the finished document, so a reply to a
      // long rate offer carried its signature below the other party's whole
      // vessel list.
      await outbox.send(on, ME, {
        ...BASE, quoted_html: "<p>QUOTED OFFER</p>", quoted_text: "QUOTED OFFER",
      });
      const p = repo.enqueue.mock.calls[0][1].payload;
      expect(p.html.indexOf("hello")).toBeLessThan(p.html.indexOf("SIG"));
      expect(p.html.indexOf("SIG")).toBeLessThan(p.html.indexOf("QUOTED OFFER"));
      expect(p.text.indexOf("hello")).toBeLessThan(p.text.indexOf("-- \nSIG"));
      expect(p.text.indexOf("SIG")).toBeLessThan(p.text.indexOf("> QUOTED OFFER"));
    });

    test("a signature is not a body: an empty reply with no quote is still refused", async () => {
      const EMPTY_DOC = { type: "doc", content: [{ type: "paragraph" }] };
      await expect(outbox.send(on, ME, { ...BASE, body_json: EMPTY_DOC }))
        .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    });

    test("no choice means the team AND the person (owner, 22/12/2026)", async () => {
      await outbox.send(on, ME, BASE);
      expect(spy).toHaveBeenCalledWith(on, expect.objectContaining({ signAs: "TEAM_AND_ME" }));
    });
  });

  test("the body is serialized by the SERVER, not taken from the caller", async () => {
    await outbox.send({}, ME, { ...BASE, html: "<p>caller's version</p>" });
    // The document wins: a caller-supplied HTML string has not been through the
    // serializer, and the serializer is what makes mail survive Outlook.
    expect(repo.enqueue.mock.calls[0][1].payload.html).not.toMatch(/caller's version/);
    expect(repo.enqueue.mock.calls[0][1].payload.html).toMatch(/hello/);
  });

  test("a caller with no document may still supply parts directly", async () => {
    await outbox.send({}, ME, { connectionId: "conn-1", to: ["x@y.cm"], text: "plain" });
    expect(repo.enqueue.mock.calls[0][1].payload.text).toBe("plain");
  });

  test.each([
    [{ to: [] }, /recipient/i],
    [{ connectionId: undefined }, /mailbox/i],
    [{ body_json: undefined, html: undefined, text: undefined }, /write something/i],
  ])("refuses an incomplete message: %p", async (patch, message) => {
    await expect(outbox.send({}, ME, { ...BASE, ...patch }))
      .rejects.toMatchObject({ status: 422, message: expect.stringMatching(message) });
    expect(repo.enqueue).not.toHaveBeenCalled();
  });

  describe("the body must be real content, not a wrapper", () => {
    const EMPTY_DOC = { type: "doc", content: [{ type: "paragraph" }] };

    test("an EMPTY document is refused — the serialized shell is not a body", async () => {
      // serialize() wraps ANY document in a full HTML shell, so `html` is
      // truthy with nothing visible in it. The old truthiness check enqueued
      // that shell, the provider dropped the empty text part, and the
      // recipient got a subject with nothing under it — "sent, subject and
      // all, but no content" (2026-08-25, cPanel mailbox, new inbox
      // composer: canSend checked sender + recipient but not the body).
      await expect(outbox.send({}, ME, { ...BASE, body_json: EMPTY_DOC }))
        .rejects.toMatchObject({ status: 422, message: expect.stringMatching(/write something/i) });
      expect(repo.enqueue).not.toHaveBeenCalled();
    });

    test("whitespace-only text is refused the same way", async () => {
      await expect(outbox.send({}, ME, {
        connectionId: "conn-1", to: ["x@y.cm"], text: "   \n\t  ",
      })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/write something/i) });
      expect(repo.enqueue).not.toHaveBeenCalled();
    });

    test("a reply that only carries the quote still says something", async () => {
      // The quoted history is content the recipient will read — a reply that
      // adds no new words must not be refused just because the editor is
      // empty.
      await outbox.send({}, ME, {
        ...BASE, body_json: EMPTY_DOC,
        quoted_html: "<p>the original</p>", quoted_text: "the original",
      });
      const p = repo.enqueue.mock.calls[0][1].payload;
      expect(p.text).toMatch(/the original/);
    });

    test("a body of ONLY a style block is refused — CSS is not content", async () => {
      await expect(outbox.send({}, ME, {
        connectionId: "conn-1", to: ["x@y.cm"], html: "<style>body{margin:0}</style>",
      })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/write something/i) });
      expect(repo.enqueue).not.toHaveBeenCalled();
    });

    test("a style block next to real text does not count as the content", async () => {
      await outbox.send({}, ME, {
        connectionId: "conn-1", to: ["x@y.cm"],
        html: "<style>p{color:red}</style><p>real words</p>",
      });
      const p = repo.enqueue.mock.calls[0][1].payload;
      expect(p.html).toMatch(/real words/);
    });

    test("an image-only body is not empty", async () => {
      const IMG_DOC = {
        type: "doc",
        content: [
          { type: "paragraph" },
          { type: "image", attrs: { src: "cid:att-1", alt: "invoice" } },
        ],
      };
      await outbox.send({}, ME, { ...BASE, body_json: IMG_DOC });
      const p = repo.enqueue.mock.calls[0][1].payload;
      expect(p.html).toMatch(/<img/);
      expect(p.text).toMatch(/\[image: invoice\]/);
    });
  });


  test("an archived mailbox cannot send", async () => {
    mailRepo.getConnection.mockResolvedValue({ ...CONN, status: "ARCHIVED" });
    await expect(outbox.send({}, ME, BASE)).rejects.toMatchObject({ code: "MAILBOX_ARCHIVED" });
  });

  test("access to the shared mailbox is checked before anything is written", async () => {
    access.assertCanSend.mockRejectedValue(Object.assign(new Error("no"), { status: 403 }));
    await expect(outbox.send({}, ME, BASE)).rejects.toMatchObject({ status: 403 });
    expect(repo.enqueue).not.toHaveBeenCalled();
  });

  test("THE THROTTLE IS REPORTED AT ENQUEUE, not discovered twenty minutes later", async () => {
    mailbox.checkSendAllowance.mockResolvedValue({
      allowed: false, reason: "HOURLY_LIMIT", limit: 50, retryAt: new Date(Date.now() + 3600000).toISOString(),
    });
    await expect(outbox.send({}, ME, BASE)).rejects.toMatchObject({ code: "SEND_RATE_LIMIT", status: 429 });
    expect(repo.enqueue).not.toHaveBeenCalled();
  });

  test("the serializer's warnings reach the caller", async () => {
    const huge = { type: "doc", content: Array.from({ length: 900 }, () => ({
      type: "paragraph", content: [{ type: "text", text: "x".repeat(120) }],
    })) };
    const res = await outbox.send({}, ME, { ...BASE, body_json: huge });
    expect(res.warnings.join(" ")).toMatch(/clips/i);
  });

  test("an idempotency key rides along so an offline replay enqueues once", async () => {
    await outbox.send({}, ME, { ...BASE, idempotency_key: "abc-123" });
    expect(repo.enqueue.mock.calls[0][1].idempotency_key).toBe("abc-123");
  });
});

/* ── Style stripping (the visible-content check's front end) ─────────────── */

describe("stripStyleBlocks", () => {
  test("removes whole style blocks, case-insensitively, and keeps the rest", () => {
    expect(outbox.stripStyleBlocks("a <style>x</style> b <STYLE>y</STYLE> c"))
      .toBe("a   b   c");
    expect(outbox.stripStyleBlocks("plain text")).toBe("plain text");
    expect(outbox.stripStyleBlocks("")).toBe("");
  });

  test("a block ends at the FIRST closing tag — later content survives", () => {
    // The old regex's leftmost-match order: `<style<styleB</style>tail` is one
    // block (first open, first close), so `tail` is what the visibility check
    // still sees.
    expect(outbox.stripStyleBlocks("<styleA<styleB</style>tail")).toBe(" tail");
  });

  test("an unclosed <style matches nothing and is kept as-is", () => {
    // Same as the old regex: with no `</style>` after it there is no match at
    // all, so the fragment stays in the text the rest of the pipeline sees.
    expect(outbox.stripStyleBlocks("hi<style")).toBe("hi<style");
    expect(outbox.stripStyleBlocks("<styleA<styleB")).toBe("<styleA<styleB");
  });

  test("runs in linear time on an adversarial run of unclosed <style tokens", () => {
    // The pattern this used to be — `/<style[\s\S]*?<\/style>/gi` — rescanned
    // the whole tail for every unmatched token (quadratic). A body of this
    // shape is ordinary user input, and it used to hang the send path for
    // minutes (CodeQL: ReDoS, high). 1.8 MB must return in milliseconds.
    const evil = "<style".repeat(300000);
    const t0 = process.hrtime.bigint();
    const out = outbox.stripStyleBlocks(evil);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    expect(out).toBe(evil);
    expect(ms).toBeLessThan(2000);
  });
});

describe("stripTags", () => {
  test("replaces tags with spaces and keeps the text between them", () => {
    expect(outbox.stripTags("a <b> c <i>x</i> d")).toBe("a   c  x  d");
    expect(outbox.stripTags("plain text")).toBe("plain text");
    expect(outbox.stripTags("")).toBe("");
  });

  test("a tag needs at least one character between the brackets", () => {
    // `<>` is not a tag to the old regex either — `[^>]+` cannot match empty.
    expect(outbox.stripTags("a<>b")).toBe("a<>b");
  });

  test("a second < before the first > is content of the FIRST tag", () => {
    // Leftmost-match order: `<<>>` is `<<>` (one tag, replaced) plus a
    // leftover `>`.
    expect(outbox.stripTags("<<>>")).toBe(" >");
  });

  test("a < with no closing > is plain text, not a tag", () => {
    expect(outbox.stripTags("a<b")).toBe("a<b");
    expect(outbox.stripTags("<unclosed>mid<another")).toBe(" mid<another");
  });

  test("runs in linear time on an adversarial run of bare <", () => {
    // The next alert after the style one: `/<[^>]+>/g` rescanned the whole
    // tail for every unclosed < — 39 KB already took 1.4 s, and a 2.5 MB body
    // would have taken minutes (CodeQL: ReDoS, high). 1.6 MB must return in
    // milliseconds.
    const evil = "<".repeat(400000);
    const t0 = process.hrtime.bigint();
    const out = outbox.stripTags(evil);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    expect(out).toBe(evil);
    expect(ms).toBeLessThan(2000);
  });
});

/* ── The undo window ──────────────────────────────────────────────────────── */

describe("the undo window", () => {
  test("THE DEFAULT IS FIVE SECONDS: twenty read as sending having hung", async () => {
    getSetting.mockResolvedValue({});
    expect(await outbox.undoSeconds({})).toBe(5);
  });

  test.each([0, 5, 10, 20, 30])("%ss is offered", async (n) => {
    getSetting.mockResolvedValue({ undo_send_seconds: n });
    expect(await outbox.undoSeconds({})).toBe(n);
  });

  test("ZERO IS A REAL ANSWER — someone who never wants it should not wait every time", async () => {
    getSetting.mockResolvedValue({ undo_send_seconds: 0 });
    const res = await outbox.send({}, ME, BASE);
    expect(res.undo_seconds).toBe(0);
    expect(new Date(res.release_at).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  test.each([200, -5, "soon", 15])("%p is refused and falls back, rather than being clamped", async (bad) => {
    // A typo that produced a 200-second hold would look exactly like sending
    // being broken, and the user would have no way to tell the difference.
    getSetting.mockResolvedValue({ undo_send_seconds: bad });
    expect(await outbox.undoSeconds({})).toBe(5);
  });

  test("a per-send override is honoured only for an offered value", async () => {
    expect((await outbox.send({}, ME, { ...BASE, undo_seconds: 10 })).undo_seconds).toBe(10);
    expect((await outbox.send({}, ME, { ...BASE, undo_seconds: 999 })).undo_seconds).toBe(5);
  });

  test("setting it keeps the other limits in the same row", async () => {
    getSetting.mockResolvedValue({ send_limit_daily: 500, undo_send_seconds: 20 });
    await outbox.setUndoWindow({}, 10, { user_id: "u-admin" });
    expect(putSetting).toHaveBeenCalledWith({}, {
      section: "mail", key: "limits",
      value: { send_limit_daily: 500, undo_send_seconds: 10 },
      actor: { user_id: "u-admin" },
    });
  });

  test("a value that is not offered is refused, not stored", async () => {
    putSetting.mockClear();
    await expect(outbox.setUndoWindow({}, 15)).rejects.toMatchObject({ status: 422 });
    expect(putSetting).not.toHaveBeenCalled();
  });

  test("the wire schema offers exactly the service's choices", () => {
    const v = require("../../src/modules/mail/mail/mail.validator");
    expect(v.UNDO_CHOICES).toEqual(outbox.UNDO_CHOICES);
  });
});

/* ── Cancel: the race ─────────────────────────────────────────────────────── */

describe("cancel", () => {
  test("succeeds while the row is still HELD", async () => {
    repo.cancel.mockResolvedValue(queued({ status: "CANCELLED" }));
    expect(await outbox.cancel({}, ME, "q-1")).toMatchObject({ status: "CANCELLED" });
    expect(emitEvent).toHaveBeenCalledWith({}, expect.objectContaining({ eventTypeKey: "email.send.cancelled" }));
  });

  test("THE DATABASE DECIDES THE RACE — a cancel that loses is told the truth", async () => {
    // The UPDATE matched nothing because the flusher already flipped the row to
    // SENDING. There is no window in which both sides believe they won.
    repo.cancel.mockResolvedValue(null);
    repo.getQueued.mockResolvedValue(queued({ status: "SENT" }));
    await expect(outbox.cancel({}, ME, "q-1")).rejects.toMatchObject({
      code: "ALREADY_SENT", status: 409, message: expect.stringMatching(/already left/),
    });
  });

  test("cancelling twice says so rather than pretending it worked", async () => {
    repo.cancel.mockResolvedValue(null);
    repo.getQueued.mockResolvedValue(queued({ status: "CANCELLED" }));
    await expect(outbox.cancel({}, ME, "q-1")).rejects.toMatchObject({
      message: expect.stringMatching(/already cancelled/),
    });
  });

  test("an id that is not the caller's is a 404, not someone else's message", async () => {
    repo.cancel.mockResolvedValue(null);
    repo.getQueued.mockResolvedValue(null);
    await expect(outbox.cancel({}, ME, "q-x")).rejects.toMatchObject({ status: 404 });
  });

  test("the cancel query is scoped to the caller", async () => {
    repo.cancel.mockResolvedValue(queued({ status: "CANCELLED" }));
    await outbox.cancel({}, ME, "q-1");
    expect(repo.cancel).toHaveBeenCalledWith({}, "user-1", "q-1");
  });
});

describe("retry — the verb a failed row was missing", () => {
  const failed = (over = {}) => queued({
    status: "FAILED", attempts: 3,
    last_error: "550 Sender verify failed", error_code: "SENDER_NOT_AUTHORIZED",
    ...over,
  });

  test("requeues the row, with the same payload and the same id", async () => {
    // Not a new message: same queue id, same frozen payload, same Message-ID.
    // Composing a second one would double-send anything that half-worked.
    repo.getQueued.mockResolvedValue(failed());
    repo.retry.mockResolvedValue(queued({ status: "QUEUED", attempts: 0 }));

    const res = await outbox.retry({}, ME, "q-1");
    expect(res).toMatchObject({ email_send_queue_id: "q-1", status: "QUEUED", attempts: 0 });
    expect(repo.enqueue).not.toHaveBeenCalled();
    expect(repo.retry).toHaveBeenCalledWith({}, "user-1", "q-1");
  });

  test("A PERMANENT REFUSAL IS STILL RETRYABLE BY A PERSON", async () => {
    // `PERMANENT_CODES` decides whether the QUEUE tries again on its own, and
    // must not decide whether a human may: every code on it is a failure only a
    // person can clear, so refusing them here would refuse the only case the
    // button exists for.
    for (const code of outbox.PERMANENT_CODES) {
      repo.getQueued.mockResolvedValue(failed({ error_code: code }));
      repo.retry.mockResolvedValue(queued({ status: "QUEUED", attempts: 0 }));
      await expect(outbox.retry({}, ME, "q-1")).resolves.toMatchObject({ status: "QUEUED" });
    }
  });

  test("the ledger keeps what it failed with, because the row stops saying", async () => {
    repo.getQueued.mockResolvedValue(failed());
    repo.retry.mockResolvedValue(queued({ status: "QUEUED", attempts: 0 }));
    await outbox.retry({}, ME, "q-1");
    expect(emitEvent).toHaveBeenCalledWith({}, expect.objectContaining({
      eventTypeKey: "email.send.retried",
      payload: expect.objectContaining({
        previous_error: "550 Sender verify failed",
        previous_error_code: "SENDER_NOT_AUTHORIZED",
        previous_attempts: 3,
      }),
    }));
  });

  test("only a FAILED row — anything else is a 409, not a second send", async () => {
    for (const status of ["HELD", "QUEUED", "SENDING", "SENT", "CANCELLED"]) {
      repo.getQueued.mockResolvedValue(queued({ status }));
      await expect(outbox.retry({}, ME, "q-1")).rejects.toMatchObject({
        code: "BAD_STATE", status: 409,
      });
      expect(repo.retry).not.toHaveBeenCalled();
    }
  });

  test("THE DATABASE DECIDES THE RACE HERE TOO", async () => {
    // Two tabs, or the flusher picking the row up after `requeueStalled`. The
    // UPDATE matched nothing, and the honest answer is that it is already going.
    repo.getQueued.mockResolvedValue(failed());
    repo.retry.mockResolvedValue(null);
    await expect(outbox.retry({}, ME, "q-1")).rejects.toMatchObject({
      code: "BAD_STATE", status: 409, message: expect.stringMatching(/already on its way/),
    });
  });

  test("a mailbox retired since the failure refuses rather than queueing", async () => {
    repo.getQueued.mockResolvedValue(failed());
    mailRepo.getConnection.mockResolvedValue({ ...CONN, status: "ARCHIVED" });
    await expect(outbox.retry({}, ME, "q-1")).rejects.toMatchObject({
      code: "MAILBOX_ARCHIVED", status: 422,
    });
    expect(repo.retry).not.toHaveBeenCalled();
  });

  test("a grant revoked since the send still refuses — the check is re-run", async () => {
    repo.getQueued.mockResolvedValue(failed());
    access.assertCanSend.mockRejectedValue(Object.assign(new Error("nope"), { status: 403 }));
    await expect(outbox.retry({}, ME, "q-1")).rejects.toMatchObject({ status: 403 });
    expect(repo.retry).not.toHaveBeenCalled();
  });

  test("an id that is not the caller's is a 404, not someone else's message", async () => {
    repo.getQueued.mockResolvedValue(null);
    await expect(outbox.retry({}, ME, "q-x")).rejects.toMatchObject({ status: 404 });
  });
});

/* ── The Outbox list ─────────────────────────────────────────────────────── */

describe("one email leaves once, whichever way it is sent again (MAI-30)", () => {
  const FROM_DRAFT = { ...BASE, email_draft_id: "d-1", idempotency_key: "k-2" };
  beforeEach(() => {
    jest.clearAllMocks();
    repo.waitingForDraft.mockResolvedValue(null);
    repo.listDraftAttachments.mockResolvedValue([]);
    repo.enqueue.mockImplementation(async (_c, q) => ({ email_send_queue_id: "q-2", status: "HELD", release_at: q.release_at }));
    mailRepo.getConnection.mockResolvedValue(CONN);
  });

  test("failed, repaired, sent: Retry on the failed one is refused, and says why", async () => {
    await expect(outbox.send({}, ME, FROM_DRAFT)).resolves.toMatchObject({ email_send_queue_id: "q-2" });
    repo.getQueued.mockResolvedValue(queued({ status: "CANCELLED", error_code: repo.SUPERSEDED, email_draft_id: "d-1" }));
    await expect(outbox.retry({}, ME, "q-1")).rejects.toMatchObject({
      status: 409, message: "You sent this message again from its draft, so this older copy is closed.",
    });
    expect(repo.retry).not.toHaveBeenCalled();
  });

  test("Retry first, then Send on the draft: the second is refused, and nothing is queued", async () => {
    repo.waitingForDraft.mockResolvedValue({ email_send_queue_id: "q-1", status: "QUEUED" });
    await expect(outbox.send({}, ME, FROM_DRAFT)).rejects.toMatchObject({ code: "BAD_STATE", status: 409 });
    expect(repo.waitingForDraft).toHaveBeenCalledWith({}, "d-1", "k-2");
    expect(repo.enqueue).not.toHaveBeenCalled();
  });

  test("an email with no draft never asks", async () => {
    await outbox.send({}, ME, BASE);
    expect(repo.waitingForDraft).not.toHaveBeenCalled();
  });

  test("the failed copy is closed in the statement that queues the new one", async () => {
    const real = jest.requireActual("../../src/modules/mail/mail/outbox.repo");
    const query = jest.fn(async () => ({ rows: [{ email_send_queue_id: "q-2" }] }));
    await real.enqueue({ query }, { email_connection_id: "c", user_id: "u", email_draft_id: "d", payload: {}, release_at: new Date(), idempotency_key: "k" });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatch(/UPDATE email_send_queue SET status = 'CANCELLED'[\s\S]*status = 'FAILED'[\s\S]*INSERT INTO email_send_queue/);
  });
});

describe("each mailbox's Outbox lists its own (MBX-06)", () => {
  test("the mailbox asked for is passed down", async () => {
    repo.listQueued.mockResolvedValueOnce([]);
    await outbox.listQueued({}, { user_id: "u1" }, { connection_id: "0f8fad5b-d9cb-469f-a165-70867728950e" });
    expect(repo.listQueued).toHaveBeenCalledWith({}, "u1", expect.objectContaining({ connectionId: "0f8fad5b-d9cb-469f-a165-70867728950e" }));
  });

  test("an id that is not a mailbox id is refused, not sent to the database", () => {
    expect(() => outbox.listQueued({}, { user_id: "u1" }, { connection_id: "nope" })).toThrow(/mailbox id/);
  });
});

/* ── The flusher ──────────────────────────────────────────────────────────── */

describe("answering from another mailbox (MAI-14)", () => {
  const MSG = "5b0f4a52-0c1d-4a55-9a53-1f2c1c5b7f10";
  const PARENT = { message_id_header: "<ask-1@client.test>", references_header: null, subject: "Hi", thread_index: null };
  const db = { query: jest.fn(async () => ({ rows: [] })) };
  const answer = () => outbox.send(db, ME, { ...BASE, reply_to_message_id: MSG, email_thread_id: "thr-info" });
  const frozen = () => repo.enqueue.mock.calls[0][1];
  afterEach(() => {
    for (const fn of ["replyParent", "messageIfVisible", "headIfVisible", "threadInConnection"]) threadRepo[fn].mockReset();
  });

  test("the answer still names the email it answers, looked up where it arrived", async () => {
    threadRepo.replyParent.mockImplementation(async (_c, conn) => (conn === "conn-info" ? PARENT : null));
    threadRepo.messageIfVisible.mockResolvedValue({ email_message_id: MSG, email_connection_id: "conn-info" });
    threadRepo.headIfVisible.mockResolvedValue({ email_thread_id: "thr-info" });
    await answer();
    expect(threadRepo.messageIfVisible).toHaveBeenCalledWith(db, "user-1", MSG);
    expect(frozen().payload.inReplyTo).toBe("<ask-1@client.test>");
    expect(frozen().email_thread_id).toBe("thr-info");
  });

  test("a conversation the sender cannot open is neither named nor written into", async () => {
    threadRepo.replyParent.mockImplementation(async (_c, conn) => (conn === "conn-info" ? PARENT : null));
    threadRepo.messageIfVisible.mockResolvedValue(null);
    threadRepo.headIfVisible.mockResolvedValue(null);
    await answer();
    expect(frozen().payload.inReplyTo || null).toBeNull();
    expect(frozen().email_thread_id).toBeNull();
  });

  /** MAIL-1: a new email attached to a conversation has no message it replies to, and must still land in it for the client. */
  test("a new email attached to a conversation answers its newest message", async () => {
    threadRepo.headIfVisible.mockResolvedValue({ email_thread_id: "thr-info", email_connection_id: "conn-1" });
    threadRepo.newestToAnswer.mockResolvedValueOnce({ email_message_id: MSG });
    threadRepo.replyParent.mockResolvedValue(PARENT);
    await outbox.send(db, ME, { ...BASE, email_thread_id: "thr-info" });
    expect(threadRepo.replyParent).toHaveBeenCalledWith(db, "conn-1", MSG);
    expect(frozen().payload.inReplyTo).toBe("<ask-1@client.test>");
    expect(frozen().email_thread_id).toBe("thr-info");
  });

  test("a reply from the mailbox itself asks nothing more", async () => {
    threadRepo.replyParent.mockResolvedValue(PARENT);
    await answer();
    expect(threadRepo.messageIfVisible).not.toHaveBeenCalled();
    expect(frozen().email_thread_id).toBe("thr-info");
  });
});

describe("flushing", () => {
  test("sends a claimed row and records the outbound message", async () => {
    const d = deps();
    const res = await outbox.flushOne({}, queued(), d);
    expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: ["client@acme.cm"], subject: "Hi" }));
    expect(d.recordOutbound).toHaveBeenCalled();
    expect(repo.markSent).toHaveBeenCalledWith({}, "q-1", "msg-1");
    expect(res).toMatchObject({ status: "SENT", message_id: "msg-1" });
  });

  test("the Message-ID the provider sent under is the one recorded (MBX-05)", async () => {
    mockSendEmail.mockResolvedValueOnce({ externalMessageId: "g-1", messageIdHeader: "<CAgmail-1@mail.gmail.test>" });
    const d = deps();
    await outbox.flushOne({}, queued(), d);
    expect(d.recordOutbound).toHaveBeenCalledWith({}, expect.anything(), expect.objectContaining({
      messageIdHeader: "<CAgmail-1@mail.gmail.test>",
    }));
  });

  test("the record it was written from goes with the message, frozen at enqueue (LED-01)", async () => {
    const lead = "lead:5b0f4a52-0c1d-4a55-9a53-1f2c1c5b7f10";
    await outbox.send({ query: jest.fn(async () => ({ rows: [] })) }, ME, { ...BASE, entity_ref: lead });
    expect(repo.enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      payload: expect.objectContaining({ entityRef: lead }),
    }));
    const d = deps();
    await outbox.flushOne({}, queued({ payload: { ...queued().payload, entityRef: lead } }), d);
    expect(d.recordOutbound).toHaveBeenCalledWith({}, expect.anything(), expect.objectContaining({ entityRef: lead }));
  });

  test("the wire accepts the record on a send and on a draft, whatever its kind", () => {
    const { schemas } = require("../../src/modules/mail/mail/mail.validator");
    const send = { connectionId: "5b0f4a52-0c1d-4a55-9a53-1f2c1c5b7f10", to: ["a@b.cm"] };
    // A form code with digits is not a kind that gets linked, and still sends.
    for (const ref of ["lead:5b0f4a52-0c1d-4a55-9a53-1f2c1c5b7f10", "fiscal_form_2:x", null]) {
      expect(schemas.send.safeParse({ ...send, entity_ref: ref }).success).toBe(true);
      expect(schemas.draft.safeParse({ entity_ref: ref }).success).toBe(true);
    }
  });

  test("sandbox rows use the sink without resolving or touching a live transport", async () => {
    const d = deps();
    const res = await outbox.flushOne({}, queued({ payload: { ...queued().payload, testMode: true } }), d);
    expect(d.resolveAdapter).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mailbox.checkSendAllowance).not.toHaveBeenCalled();
    expect(mailbox.recordSent).not.toHaveBeenCalled();
    expect(d.recordOutbound).toHaveBeenCalledWith({}, expect.anything(), expect.objectContaining({
      externalMessageId: "sandbox-sink:q-1",
      subject: expect.stringMatching(/^\[TEST: NOT DELIVERED\]/),
    }));
    expect(res).toMatchObject({ status: "SENT", test_mode: true });
  });

  test("the send counter and the shared-mailbox audit both run", async () => {
    await outbox.flushOne({}, queued(), deps());
    expect(mailbox.recordSent).toHaveBeenCalledWith({}, "conn-1", 1);
    expect(access.recordSentAs).toHaveBeenCalled(); // CONN.kind is SHARED
  });

  test("a personal mailbox writes no sent-as row", async () => {
    mailRepo.getConnection.mockResolvedValue({ ...CONN, kind: "PERSONAL" });
    await outbox.flushOne({}, queued(), deps());
    expect(access.recordSentAs).not.toHaveBeenCalled();
  });

  test("THE THROTTLE IS RE-CHECKED AT FLUSH", async () => {
    // A burst can be individually under the cap and collectively over it, and
    // only the flusher can see that. Held for later rather than failed.
    mailbox.checkSendAllowance.mockResolvedValue({
      allowed: false, reason: "HOURLY_LIMIT", limit: 50, retryAt: new Date(Date.now() + 600000).toISOString(),
    });
    const res = await outbox.flushOne({}, queued(), deps());
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(res).toMatchObject({ status: "QUEUED", throttled: true });
    expect(repo.markAttemptFailed).toHaveBeenCalledWith({}, "q-1", expect.objectContaining({
      code: "SEND_RATE_LIMIT", retryAt: expect.any(Date),
    }));
  });

  test("attachments move to the message BEFORE the draft is discarded", async () => {
    // A discarded draft cascades its attachments away, so the other order would
    // take the files with it.
    const order = [];
    repo.attachToMessage.mockImplementation(async () => { order.push("attach"); return 1; });
    repo.deleteDraft.mockImplementation(async () => { order.push("delete"); return {}; });
    await outbox.flushOne({}, queued({ email_draft_id: "d-1" }), deps());
    expect(order).toEqual(["attach", "delete"]);
  });

  test("answered from another mailbox: the conversation keeps a copy, files included (MAI-14)", async () => {
    const order = [];
    repo.attachToMessage.mockImplementation(async () => { order.push("attach"); return 1; });
    const keepInConversation = jest.fn(async () => { order.push("copy"); return {}; });
    const d = { ...deps(), keepInConversation, recordOutbound: jest.fn(async () => ({ email_message_id: "msg-1", email_thread_id: "thr-hr" })) };
    const row = queued({ email_draft_id: "d-1", email_thread_id: "thr-info" });
    const res = await outbox.flushOne({}, { ...row, payload: { ...row.payload, cc: ["boss@acme.cm"] } }, d);
    expect(d.recordOutbound).toHaveBeenCalledWith({}, expect.anything(), expect.objectContaining({ cc: ["boss@acme.cm"] }));
    expect(keepInConversation).toHaveBeenCalledWith({}, CONN, { threadId: "thr-info", messageId: "msg-1", subject: "Hi" });
    expect(order).toEqual(["attach", "copy"]);
    expect(res).toMatchObject({ status: "SENT" });
  });

  test("a reply from the mailbox that received the email makes no copy", async () => {
    const keepInConversation = jest.fn();
    const d = { ...deps(), keepInConversation, recordOutbound: jest.fn(async () => ({ email_message_id: "msg-1", email_thread_id: "thr-info" })) };
    await outbox.flushOne({}, queued({ email_thread_id: "thr-info" }), d);
    expect(keepInConversation).not.toHaveBeenCalled();
  });

  test("one bad message never stops the rest", async () => {
    repo.claimDue.mockResolvedValue([queued({ email_send_queue_id: "q-1" }), queued({ email_send_queue_id: "q-2" })]);
    mockSendEmail.mockRejectedValueOnce(new Error("greylisted"));
    const res = await outbox.flush({}, deps());
    expect(res.claimed).toBe(2);
    expect(res.results.map((r) => r.status)).toEqual(["QUEUED", "SENT"]);
  });

  test("stalled rows are requeued before anything is claimed", async () => {
    // A worker killed between claiming a row and recording its outcome leaves it
    // in SENDING forever: nothing else will claim it.
    await outbox.flush({}, deps());
    expect(repo.requeueStalled).toHaveBeenCalled();
    expect(repo.requeueStalled.mock.invocationCallOrder[0])
      .toBeLessThan(repo.claimDue.mock.invocationCallOrder[0]);
  });
});

/* ── Retry policy ─────────────────────────────────────────────────────────── */

describe("sending one now (TRO-07)", () => {
  const db = { query: jest.fn(async () => ({ rows: [] })) };
  const row = () => ({
    email_send_queue_id: "q-1", email_connection_id: "conn-1", user_id: "user-1", email_draft_id: null, email_thread_id: null, attempts: 1,
    payload: { to: ["client@acme.cm"], cc: [], bcc: [], subject: "Hi", html: "<p>hi</p>", text: "hi", attachmentIds: [] },
  });

  test("answers only once it has left", async () => {
    repo.claimOne.mockResolvedValueOnce(row());
    await expect(outbox.sendNow(db, ME, BASE, deps())).resolves.toMatchObject({ status: "SENT" });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  test("a failure is thrown and never tried again", async () => {
    repo.claimOne.mockResolvedValueOnce(row());
    mockSendEmail.mockRejectedValueOnce(Object.assign(new Error("connection reset"), { code: "ECONNRESET" }));
    await expect(outbox.sendNow(db, ME, BASE, deps())).rejects.toThrow("connection reset");
    expect(repo.abandon).toHaveBeenCalledWith(db, "q-1", expect.objectContaining({ message: "connection reset" }));
    expect(repo.markAttemptFailed).not.toHaveBeenCalled();
  });

  test("one that left is never called undelivered, even when its copy could not be kept", async () => {
    repo.claimOne.mockResolvedValueOnce(row());
    const d = deps();
    d.recordOutbound.mockRejectedValueOnce(new Error("the copy failed"));
    // No message of ours to name: whoever wrote the draft clears it on this.
    await expect(outbox.sendNow(db, ME, BASE, d)).resolves.toMatchObject({ status: "SENT", message_id: null });
    expect(repo.markSent).toHaveBeenCalledWith(db, "q-1", null);
    expect(repo.abandon).not.toHaveBeenCalled();
  });

  test("one the worker already holds is not sent twice", async () => {
    repo.claimOne.mockResolvedValueOnce(null);
    await expect(outbox.sendNow(db, ME, BASE, deps())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

describe("what is retried and what is not", () => {
  test("a transient failure backs off and comes back", () => {
    expect(outbox.retryPlan(new Error("greylisted"), 1).retryAt).toBeInstanceOf(Date);
  });

  test("the backoff lengthens rather than hammering the mail host", () => {
    const at = (n) => outbox.retryPlan(new Error("x"), n).retryAt.getTime() - Date.now();
    expect(at(0)).toBeLessThan(at(1));
    expect(at(1)).toBeLessThan(at(2));
  });

  /*
   * `AUTH_FAILED` used to be one of these rows, with a made-up 401.
   *
   * Nothing has ever thrown it — `mail.service.explainSendError` emits
   * `MAILBOX_AUTH_FAILED` — so the row asserted that a string in a list matched
   * the same string in another list. It passed for as long as both were wrong
   * together, which is exactly what made the dead name look covered. FN-1
   * spotted it in the source; this test was the reason nobody spotted it here.
   *
   * The codes below are now the ones the send path actually produces, and
   * `mail-send-classifier.test.js` reaches each of them from a real SMTP
   * rejection rather than by writing the code on an Error by hand.
   */
  test.each([
    ["SENDER_NOT_AUTHORIZED", 422],
    ["RECIPIENT_REJECTED", 422],
    ["MAILBOX_AUTH_FAILED", 422],
    ["MAILBOX_ARCHIVED", 422],
    // The one that changed behaviour: a hard 5xx refusal carries a 502, so
    // before it was named here the status check let it through and it was
    // retried three times.
    ["SMTP_SEND_REJECTED", 502],
  ])("A PERMANENT REFUSAL (%s) IS NOT RETRIED", (code, status) => {
    // Trying a rejected sender three times does not make it work; it delays
    // telling the person something only they can fix, and burns three more
    // entries in the mail host's abuse log.
    expect(outbox.retryPlan(Object.assign(new Error("no"), { code, status }), 0).retryAt).toBeNull();
  });

  test("A TRANSIENT DEFERRAL IS STILL RETRIED — the case that must not be lost", () => {
    // Same 502 as the row above, opposite meaning. Making the hard refusal
    // permanent must not sweep greylisting in with it.
    const grey = Object.assign(new Error("451 greylisted"), {
      code: "SMTP_SEND_FAILED", status: 502,
    });
    expect(outbox.retryPlan(grey, 0).retryAt).toBeInstanceOf(Date);
  });

  test("retries stop after the third attempt", () => {
    expect(outbox.retryPlan(new Error("x"), outbox.MAX_ATTEMPTS).retryAt).toBeNull();
  });

  test("A FINAL FAILURE REACHES THE SENDER — by then nobody is watching the composer", async () => {
    const d = deps();
    mockSendEmail.mockRejectedValue(Object.assign(new Error("550 Sender verify failed"), {
      code: "SENDER_NOT_AUTHORIZED", status: 422,
    }));
    const res = await outbox.flushOne({}, queued(), d);
    expect(res.status).toBe("FAILED");
    expect(emitEvent).toHaveBeenCalledWith({}, expect.objectContaining({
      eventTypeKey: "email.send.failed",
      payload: expect.objectContaining({ error: expect.stringMatching(/Sender verify failed/) }),
    }));
  });

  test("a retryable failure does NOT notify — it has not failed yet", async () => {
    mockSendEmail.mockRejectedValue(new Error("451 temporary"));
    await outbox.flushOne({}, queued({ attempts: 1 }), deps());
    const kinds = emitEvent.mock.calls.map((c) => c[1].eventTypeKey);
    expect(kinds).not.toContain("email.send.failed");
  });
});

/* ── Drafts ───────────────────────────────────────────────────────────────── */

describe("drafts", () => {
  beforeEach(() => {
    repo.upsertDraft.mockResolvedValue({ email_draft_id: "d-1", user_id: "user-1" });
  });

  test("autosave serializes, so the stored HTML can never lag the JSON", async () => {
    await outbox.saveDraft({}, ME, { body_json: DOC });
    const saved = repo.upsertDraft.mock.calls[0][2];
    expect(saved.body_html).toMatch(/hello/);
    expect(saved.body_text).toBe("hello");
  });

  test("warnings come back while there is still time to act on them", async () => {
    const res = await outbox.saveDraft({}, ME, {
      body_json: { type: "doc", content: [{ type: "image", attrs: { src: "cid:a" } }] },
    });
    expect(res.warnings.join(" ")).toMatch(/no description/i);
  });

  test("A PARTIAL AUTOSAVE PASSES ONLY WHAT CHANGED — the repo must not fill in the rest", async () => {
    // The composer autosaves the field that changed. An UPDATE that wrote every
    // column would clear the recipients each time someone edited the subject,
    // and the failure is invisible until a message is addressed to nobody. The
    // repo builds its SET clause from the keys present, so the service must not
    // helpfully default the absent ones back in.
    await outbox.saveDraft({}, ME, { email_draft_id: "d-1", subject: "Only this" });
    const saved = repo.upsertDraft.mock.calls[0][2];
    expect(saved.subject).toBe("Only this");
    expect(saved.to_address).toBeUndefined();
    expect(saved.email_connection_id).toBeUndefined();
  });

  test("a body-less save leaves body_html alone rather than nulling it", async () => {
    // Same rule: `null` would be read as "clear it", and a keystroke on the
    // subject line would erase the message underneath.
    await outbox.saveDraft({}, ME, { email_draft_id: "d-1", subject: "s" });
    expect(repo.upsertDraft.mock.calls[0][2].body_html).toBeUndefined();
  });

  test("but an explicit null body IS passed through — the composer may clear it", async () => {
    await outbox.saveDraft({}, ME, { email_draft_id: "d-1", body_json: null });
    expect(repo.upsertDraft.mock.calls[0][2]).toHaveProperty("body_html", null);
  });

  test("a draft with no body saves anyway — a subject line typed first is a draft", async () => {
    const res = await outbox.saveDraft({}, ME, { subject: "Just the subject" });
    expect(repo.upsertDraft).toHaveBeenCalledWith({}, "user-1", expect.objectContaining({ subject: "Just the subject" }));
    expect(res).toMatchObject({ email_draft_id: "d-1" });
  });

  test("an anonymous caller cannot own a draft", async () => {
    await expect(outbox.saveDraft({}, {}, { subject: "x" })).rejects.toMatchObject({ status: 422 });
  });

  test.each(["getDraft", "listDrafts", "discardDraft"])("%s is scoped to the caller", async (fn) => {
    repo.getDraft.mockResolvedValue({ email_draft_id: "d-1" });
    repo.listDrafts.mockResolvedValue([]);
    repo.deleteDraft.mockResolvedValue({ email_draft_id: "d-1" });
    await outbox[fn]({}, ME, "d-1");
    const spy = { getDraft: repo.getDraft, listDrafts: repo.listDrafts, discardDraft: repo.deleteDraft }[fn];
    expect(spy).toHaveBeenCalledWith({}, "user-1", expect.anything());
  });

  test("discarding a draft that is not yours is a 404", async () => {
    repo.deleteDraft.mockResolvedValue(null);
    await expect(outbox.discardDraft({}, ME, "d-x")).rejects.toMatchObject({ status: 404 });
  });
});

/* ── Attachment size ──────────────────────────────────────────────────────── */

describe("the 25 MB rule", () => {
  test("is on the SUM, not per file — five 6 MB files each pass a per-file check", async () => {
    repo.draftAttachmentBytes.mockResolvedValue(24 * 1024 * 1024);
    await expect(outbox.assertRoomFor({}, "d-1", 2 * 1024 * 1024))
      .rejects.toMatchObject({ code: "ATTACHMENT_TOO_LARGE", status: 413 });
  });

  test("the refusal says how much is already attached", async () => {
    repo.draftAttachmentBytes.mockResolvedValue(24 * 1024 * 1024);
    await expect(outbox.assertRoomFor({}, "d-1", 5 * 1024 * 1024))
      .rejects.toMatchObject({ message: expect.stringMatching(/24\.0 MB is already attached/) });
  });

  test("past 10 MB the secure link is offered instead", async () => {
    repo.draftAttachmentBytes.mockResolvedValue(9 * 1024 * 1024);
    const r = await outbox.assertRoomFor({}, "d-1", 2 * 1024 * 1024);
    expect(r.offer_secure_link).toBe(true);
  });

  test("a small attachment passes and offers nothing", async () => {
    const r = await outbox.assertRoomFor({}, "d-1", 1024);
    expect(r.offer_secure_link).toBe(false);
  });
});

/* ── Sending somebody ELSE's signature ────────────────────────────────────── */

describe("no_signature", () => {
  const signatures = require("../../src/modules/mail/signature/signature.service");
  const featureOn = { query: async () => ({ rows: [{ state: "on" }] }) };
  afterEach(() => jest.restoreAllMocks());

  test("the sender's own signature is baked in by default", async () => {
    const resolve = jest.spyOn(signatures, "resolveFor").mockResolvedValue({ html: "<p>MY SIG</p>", text: "MY SIG" });
    await outbox.send(featureOn, ME, BASE);
    expect(resolve).toHaveBeenCalled();
  });

  test("IS LEFT OFF when the message carries a colleague's signature already", async () => {
    const resolve = jest.spyOn(signatures, "resolveFor").mockResolvedValue({ html: "<p>MY SIG</p>", text: "MY SIG" });
    await outbox.send(featureOn, ME, { ...BASE, no_signature: true });
    expect(resolve).not.toHaveBeenCalled();
    const enqueued = repo.enqueue.mock.calls.at(-1)[1];
    expect(JSON.stringify(enqueued)).not.toContain("MY SIG");
  });
});

/* ── What the law makes a German company print (MAI-38) ───────────────────── */

describe("the company's legal line does not depend on the signature", () => {
  const signatures = require("../../src/modules/mail/signature/signature.service");
  const serverDrafts = require("../../src/modules/mail/mail/server-draft.service");
  const db = (state) => ({ query: async () => ({ rows: state ? [{ state }] : [] }) });
  const FACTS = { name: "Muster UG (haftungsbeschränkt)", seat: "Musterstadt", court: "Amtsgericht Musterstadt", number: "HRB 123456", directors: [{ name: "Anna Muster" }] };
  const PRINTED = "Muster UG (haftungsbeschränkt), Musterstadt, Amtsgericht Musterstadt, HRB 123456, Anna Muster";
  let resolve;
  beforeEach(() => { resolve = jest.spyOn(signatures, "resolveFor").mockResolvedValue({ html: "<p>LAW</p>", text: "LAW", legal_facts: FACTS }); });
  afterEach(() => jest.restoreAllMocks());
  const sent = () => repo.enqueue.mock.calls.at(-1)[1].payload;

  test("signatures switched off for the workspace: the line alone is asked for", async () => {
    await outbox.send(db("off"), ME, BASE);
    expect(resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ legalOnly: true }));
    expect(sent().text).toContain("LAW");
  });

  test("switched on: the whole signature, told what the message says so the line can speak its language", async () => {
    await outbox.send(db("on"), ME, BASE);
    expect(resolve.mock.calls[0][1]).not.toHaveProperty("legalOnly");
    expect(resolve.mock.calls[0][1].writtenText).toContain("hello");
  });

  test("a paper that signs itself carries the line of the company whose paper it is", async () => {
    await outbox.send(db("on"), ME, { ...BASE, no_signature: true, letter_entity_id: "de-1" });
    expect(resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ legalOnly: true, identity: { document: true, entity_id: "de-1" } }));
    expect(sent().text).toContain("LAW");
  });

  test.each([["without it: added", "hello", true], ["with it already: not printed twice", PRINTED, false]])("a draft that ends with Outlook's own signature, %s", async (_n, words, added) => {
    jest.spyOn(serverDrafts, "claim").mockResolvedValue({ hasOwnSignature: true });
    repo.waitingForDraft = jest.fn(async () => null);
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: words }] }] };
    await outbox.send(db("on"), ME, { ...BASE, body_json: doc, email_draft_id: "d-1" });
    expect(resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ legalOnly: true }));
    expect(sent().text.includes("LAW")).toBe(added);
  });

  test("the wire cannot name the company", () => {
    const { send } = require("../../src/modules/mail/mail/mail.validator").schemas;
    const refused = (body) => (send.safeParse(body).error?.issues || []).flatMap((i) => i.keys || []);
    expect(refused({ sign_as: "TEAM" })).not.toContain("sign_as");
    expect(refused({ letter_entity_id: "de-1", no_signature: true })).toEqual(expect.arrayContaining(["letter_entity_id", "no_signature"]));
  });
});
