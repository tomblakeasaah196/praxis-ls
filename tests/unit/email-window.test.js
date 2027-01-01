"use strict";

/**
 * One email window everywhere (owner, 31/12/2026; MAI-40): what the sender chose
 * at the top of a record's window (From, the people in copy, the conversation)
 * is what leaves, for a request to an employee and for a contract to sign.
 */
jest.mock("../../src/modules/mail/mail/record-conversations", () => ({ open: jest.fn(), send: jest.fn(async () => ({ suppressed: false })), suggested: jest.fn(async () => null) }));
jest.mock("../../src/modules/mail/mail/send-from", () => ({ choices: jest.fn(async () => ({ mailboxes: [], company: "hr@company.test", selected: null })) }));

const { emailWindow: shared } = require("@praxis/shared");
const conversations = require("../../src/modules/mail/mail/record-conversations");
const emailWindow = require("../../src/modules/mail/mail/email-window");
const signatures = require("../../src/modules/vault/signature_request/signature_request.mail");
const emailService = require("../../src/services/email.service");

const BOX = "11111111-1111-4111-8111-111111111111";
const TALK = "22222222-2222-4222-8222-222222222222";
const MAIL = { of: "the mailboxes" };
const ctx = { actor: { user_id: "u-hr" }, mail: (fn) => fn(MAIL), env: "live", slug: "acme" };
const letter = { to: "ama@example.test", subject: "Documents requested", html: "<p>x</p>", text: "x" };

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

describe("what was chosen", () => {
  test("nothing: it leaves from the company's address, as before", async () => {
    expect(await emailWindow.chosen({ ctx, choice: null })).toBeNull();
    expect(await emailWindow.chosen({ ctx: null, choice: { cc: ["b@example.test"] } })).toBeNull();
    expect(conversations.open).not.toHaveBeenCalled();
  });

  test("a mailbox or a conversation is asked for again, by whoever sends", async () => {
    conversations.open.mockResolvedValue({ thread: null });
    await emailWindow.chosen({ ctx, choice: { conversation_id: TALK, from_connection_id: BOX } });
    expect(conversations.open).toHaveBeenCalledWith(MAIL, { actor: ctx.actor, conversationId: TALK, connectionId: BOX, alone: false });
    await expect(emailWindow.chosen({ ctx: { ...ctx, mail: null }, choice: { from_connection_id: BOX } })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  test("the shape: ten copies at most, real addresses, and nothing else", () => {
    expect(shared.choice.safeParse({ from_connection_id: BOX, cc: ["a@b.cm"], subject: "" }).data).toEqual({ from_connection_id: BOX, cc: ["a@b.cm"], subject: undefined });
    expect(shared.choice.safeParse({ cc: ["not one"] }).success).toBe(false);
    expect(shared.choice.safeParse({ cc: Array(11).fill("a@b.cm") }).success).toBe(false);
    expect(shared.choice.safeParse({ to: "a@b.cm" }).success).toBe(false);
  });
});

describe("a paper that states somebody's pay (PEO-07)", () => {
  const reader = (...hidden) => {
    jest.spyOn(require("../../src/shared/cache/identity-cache"), "getMaskedFieldKeys").mockResolvedValue(hidden);
    return { user: { user_id: "u-hr" }, identityDb: (fn) => fn({}) };
  };

  test("a contract and a payslip, by their kind or by their record; any other paper is offered everything", async () => {
    for (const paper of [{ docType: "EMPLOYMENT_CONTRACT" }, { entityRef: "employment_contract:c1" }, { docType: "PAYSLIP" }]) {
      expect(await emailWindow.offersFor(reader(), paper)).toBe("ALONE");
      expect(await emailWindow.offersFor(reader("employee.salary"), paper)).toBe("NONE");
    }
    expect(await emailWindow.offersFor(reader("employee.salary"), { docType: "TRANSIT_ORDER", entityRef: "transit_order:t1" })).toBe("ALL");
  });

  test("the subject is theirs to write, whatever their role sees", async () => {
    await expect(emailWindow.chosen({ ctx, choice: { subject: "Your contract", cc: [] }, offers: "NONE" })).resolves.toBeNull();
    await expect(emailWindow.chosen({ ctx, choice: { cc: ["me@company.test"] }, offers: "NONE" })).rejects.toMatchObject({ code: "PAY_HIDDEN", status: 403 });
  });
});

describe("the email", () => {
  test("from the company's address, with the copies and the subject written", async () => {
    const send = jest.fn(async () => ({ sent: true }));
    const out = await emailWindow.post({}, {
      ctx, choice: { cc: ["boss@example.test", "AMA@example.test"], subject: "Your file" }, sendPoint: "employee.documents_requested", entityId: "ent-1",
      email: letter, through: { moduleKey: "MOD-02" },
    }, { email: { send } });
    // Whoever it is written to is not in copy of it as well.
    expect(send).toHaveBeenCalledWith({}, {
      moduleKey: "MOD-02", to: "ama@example.test", cc: ["boss@example.test"], subject: "Your file", html: "<p>x</p>", text: "x",
      sendPoint: "employee.documents_requested", entityId: "ent-1",
    });
    expect(out).toEqual({ suppressed: false, subject: "Your file" });
  });

  test("in a conversation, under its own subject and unsigned; from a mailbox, signed", async () => {
    const send = jest.fn();
    const into = { thread: { email_thread_id: TALK }, subject: "Re: Your start" };
    await emailWindow.post({}, { ctx, choice: { subject: "Mine", bcc: ["x@example.test"] }, into, sendPoint: "p", email: letter }, { email: { send } });
    expect(conversations.send).toHaveBeenCalledWith(MAIL, expect.objectContaining({
      actor: ctx.actor, into, slug: "acme", signed: false,
      message: expect.objectContaining({ to: "ama@example.test", bcc: ["x@example.test"], subject: "Re: Your start" }),
    }));
    await emailWindow.post({}, { ctx, into: { thread: null, connectionId: BOX }, sendPoint: "p", email: letter }, { email: { send } });
    expect(conversations.send).toHaveBeenLastCalledWith(MAIL, expect.objectContaining({ signed: true, message: expect.objectContaining({ subject: "Documents requested" }) }));
    expect(send).not.toHaveBeenCalled();
  });
});

describe("the link to sign", () => {
  const about = { to: "ama@example.test", subject: "Contract // To sign", html: "h", text: "t", entityRef: "employment_contract:c1", sendPoint: "signature.request", entityId: "ent-1" };

  test("goes with the copies chosen in the window, and as before without one", async () => {
    const send = jest.spyOn(emailService, "send").mockResolvedValue({ sent: true });
    await signatures.send({}, { ...about, window: { ctx, choice: { cc: ["boss@example.test"] }, into: null } });
    expect(send).toHaveBeenLastCalledWith({}, expect.objectContaining({
      to: "ama@example.test", cc: ["boss@example.test"], purpose: "DOCUMENTS", moduleKey: "MOD-64", entityRef: "employment_contract:c1", sendPoint: "signature.request", entityId: "ent-1",
    }));
    await signatures.send({}, about);
    expect(send.mock.calls[1][1]).not.toHaveProperty("cc");
  });

  test("its window opens on the subject it leaves under; the assistant chooses none of it", async () => {
    const db = { query: jest.fn(async () => ({ rows: [] })) };
    const open = await signatures.windowFor(db, { ctx, docType: "TRANSIT_ORDER", entityRef: "transit_order:33333333-3333-4333-8333-333333333333" });
    expect(open).toMatchObject({ subject: expect.stringMatching(/Transit Order/i), from: { company: "hr@company.test" } });
    const { schemas } = require("../../src/modules/vault/signature_request/signature_request.validator");
    expect(schemas.dispatch.safeParse({ mail: { from_connection_id: BOX } }).success).toBe(true);
    expect(schemas.aiDispatch.safeParse({ signature_request_id: TALK, mail: {} }).success).toBe(false);
  });

  test("leaves from the mailbox chosen", async () => {
    const send = jest.spyOn(emailService, "send");
    const into = { thread: null, connectionId: BOX };
    await signatures.send({}, { ...about, window: { ctx, choice: { from_connection_id: BOX }, into } });
    expect(conversations.send).toHaveBeenCalledWith(MAIL, expect.objectContaining({ into, sendPoint: "signature.request" }));
    expect(send).not.toHaveBeenCalled();
  });
});
