/**
 * thread.service — the conversation layer. Hermetic: the repo, the access
 * checks and the provider adapter are all mocked, so what is under test is the
 * service's own decisions.
 *
 * Three of those decisions are load-bearing and each has a test that fails loudly
 * if it is reversed:
 *
 *   1. READ STATE IS PER USER. Every call carries an actor. A handler that
 *      forgets one shows Marie's unread count to Paul.
 *   2. THE LOCAL CHANGE STANDS EVEN WHEN THE MAIL SERVER REFUSES. The user
 *      pressed the button; the button has to work.
 *   3. A BULK ACTION REPORTS ITS FAILURES rather than failing whole. Archiving
 *      forty conversations and silently dropping two is worse than saying which.
 */
"use strict";

jest.mock("../../src/modules/mail/mail/thread.repo");
jest.mock("../../src/modules/mail/mail/mail.repo");
jest.mock("../../src/modules/mail/mail/outbox.repo");
jest.mock("../../src/modules/mail/mail/server-draft.repo");
jest.mock("../../src/modules/notification/notification.service", () => ({ markConversationRead: jest.fn(async () => 0) }));
jest.mock("../../src/modules/mail/mail/access", () => ({
  assertCanRead: jest.fn(async () => true),
  roleFor: jest.fn(async () => "AGENT"),
}));
jest.mock("../../src/shared/events/emit", () => ({
  resolveActorId: async (c, id) => id || null,
  emitEvent: jest.fn(async () => ({})),
}));

const repo = require("../../src/modules/mail/mail/thread.repo");
const mailRepo = require("../../src/modules/mail/mail/mail.repo");
const outboxRepo = require("../../src/modules/mail/mail/outbox.repo");
const serverDraftRepo = require("../../src/modules/mail/mail/server-draft.repo");
const notifications = require("../../src/modules/notification/notification.service");
const access = require("../../src/modules/mail/mail/access");
const { emitEvent } = require("../../src/shared/events/emit");
const service = require("../../src/modules/mail/mail/thread.service");

const ME = { user_id: "user-1" };
// Shaped like the REAL `getThread`, which carries neither the server's id nor
// the folder a message came from. This fixture used to hand them over, so it
// proved propagation worked against a read that never supplied them: in the
// product, no move and no mark-read ever reached the mail server.
const THREAD = {
  email_thread_id: "thr-1",
  email_connection_id: "conn-1",
  subject: "Demurrage",
  messages: [
    { email_message_id: "m1" },
    { email_message_id: "m2" },
  ],
};
/** What the server knows them by: `messagesForServer` and `moveThread` RETURNING. */
const ON_SERVER = [
  { email_message_id: "m1", external_message_id: "<a>", provider_folder: "INBOX" },
  { email_message_id: "m2", external_message_id: "<b>", provider_folder: "INBOX" },
];

const mockMarkAsRead = jest.fn(async () => ({}));
const mockMoveMessage = jest.fn(async () => ({}));

beforeEach(() => {
  jest.clearAllMocks();
  repo.getThread.mockResolvedValue(THREAD);
  repo.getThreadById.mockResolvedValue(THREAD);
  repo.setThreadRead.mockResolvedValue(2);
  repo.setThreadStarred.mockResolvedValue(2);
  repo.moveThread.mockResolvedValue(ON_SERVER);
  repo.messagesForServer.mockResolvedValue(ON_SERVER);
  repo.setMessageLocation.mockResolvedValue({});
  repo.updateThread.mockResolvedValue({ email_thread_id: "thr-1", stream: "HUMAN" });
  repo.syncableFolders.mockResolvedValue([{ canonical: "ARCHIVE", provider_path: "Archive" }]);
  repo.ensureCanonicalFolder.mockResolvedValue({ email_folder_id: "fold-ARCHIVE", canonical: "ARCHIVE" });
  repo.listThreads.mockResolvedValue([]);
  repo.listFolders.mockResolvedValue([]);
  repo.streamUnread.mockResolvedValue({ HUMAN: 0, SYSTEM: 0 });
  outboxRepo.countDrafts.mockResolvedValue(0);
  serverDraftRepo.count.mockResolvedValue(0);
  notifications.markConversationRead.mockResolvedValue(0);
  access.assertCanRead.mockResolvedValue(true);
  access.roleFor.mockResolvedValue("AGENT");
  mailRepo.getConnection.mockResolvedValue({ email_connection_id: "conn-1", status: "CONNECTED" });
  // The adapter the service reaches for when it propagates to the mail server.
  //
  // It declares `capabilities()` because a real adapter does, and because the
  // service now ASKS before it calls (§3.5). A fixture that answers only the
  // methods would make every propagation look unsupported — the same
  // mock-shaped-differently-from-the-real-thing problem FN-1 is about. IMAP's
  // real answer is used, since IMAP is the reference implementation and the CI
  // target.
  jest.spyOn(require("../../src/modules/mail/mail/mail.service"), "resolveAdapter")
    .mockResolvedValue({
      capabilities: () => ({
        ...require("../../src/modules/mail/mail/providers/provider.interface").baseCapabilities(),
        appendSent: true, folders: true, folderMove: true, serverFlags: true,
      }),
      markAsRead: mockMarkAsRead,
      moveMessage: mockMoveMessage,
    });
});

/* ── queryFrom: the search box becomes repo filters ───────────────────────── */

describe("queryFrom", () => {
  test("an explicit query parameter beats the same operator typed in the box", () => {
    // The folder rail is a click; the box is a guess. A click wins.
    const q = service.queryFrom({ folder: "sent", q: "in:inbox demurrage" });
    expect(q.folder).toBe("SENT");
  });

  test("operators in the box become structured filters and free text becomes a tsquery", () => {
    const q = service.queryFrom({ q: "from:maersk has:attachment demurrage" });
    expect(q).toMatchObject({ from: ["maersk"], hasAttachment: true, tsquery: "demurrage:*" });
  });

  test("is:read is not the same as no filter at all", () => {
    expect(service.queryFrom({ q: "is:read" }).unread).toBe(false);
    expect(service.queryFrom({}).unread).toBeUndefined();
  });

  test("a string 'false' from the query string is a boolean false, not a truthy string", () => {
    expect(service.queryFrom({ unread: "false" }).unread).toBe(false);
    expect(service.queryFrom({ unread: "true" }).unread).toBe(true);
  });
});

/* ── per-user state ───────────────────────────────────────────────────────── */

describe("read state is per user", () => {
  test("markRead writes against the ACTOR, not the thread", async () => {
    const res = await service.markRead({}, ME, "thr-1", true);
    expect(repo.setThreadRead).toHaveBeenCalledWith({}, "user-1", "thr-1", true);
    expect(res).toMatchObject({ email_thread_id: "thr-1", messages: 2, is_read: true });
  });

  test("the reader's alerts about it leave their bell, and only the ones that say it is unread", async () => {
    notifications.markConversationRead.mockResolvedValue(2);
    const res = await service.markRead({}, ME, "thr-1", true);
    expect(notifications.markConversationRead).toHaveBeenCalledWith({}, {
      userId: "user-1", link: "/comms/mail?thread=thr-1",
      eventTypeKeys: ["email.thread.created", "email.thread.replied", "email.thread.assigned"],
    });
    expect(res.alerts).toBe(2);
  });

  test("marking unread puts nothing back in the bell and takes nothing out of it", async () => {
    expect((await service.markRead({}, ME, "thr-1", false)).alerts).toBe(0);
    expect(notifications.markConversationRead).not.toHaveBeenCalled();
  });

  test("marking read tells the mail server so the user's phone agrees", async () => {
    await service.markRead({}, ME, "thr-1", true);
    await new Promise(setImmediate); // propagation is fire-and-forget
    await new Promise(setImmediate);
    expect(repo.messagesForServer).toHaveBeenCalledWith({}, "thr-1");
    expect(mockMarkAsRead).toHaveBeenCalledWith("<a>");
    expect(mockMarkAsRead).toHaveBeenCalledWith("<b>");
  });

  test("MARKING UNREAD DOES NOT TELL THE SERVER — it is a personal to-do, not a fact about the message", async () => {
    await service.markRead({}, ME, "thr-1", false);
    await new Promise(setImmediate);
    expect(repo.setThreadRead).toHaveBeenCalledWith({}, "user-1", "thr-1", false);
    expect(mockMarkAsRead).not.toHaveBeenCalled();
  });

  test("a provider failure does not undo the local read flip", async () => {
    mockMarkAsRead.mockRejectedValue(new Error("IMAP gone"));
    const res = await service.markRead({}, ME, "thr-1", true);
    expect(res.is_read).toBe(true);
    expect(repo.setThreadRead).toHaveBeenCalled();
  });

  test("a conversation the caller may not see is a 404, not an empty success", async () => {
    repo.getThread.mockResolvedValue(null);
    await expect(service.markRead({}, ME, "thr-x", true)).rejects.toMatchObject({ status: 404 });
    expect(repo.setThreadRead).not.toHaveBeenCalled();
  });

  test("star is per user too", async () => {
    const res = await service.star({}, ME, "thr-1", true);
    expect(repo.setThreadStarred).toHaveBeenCalledWith({}, "user-1", "thr-1", true);
    expect(res).toMatchObject({ is_starred: true, messages: 2 });
  });
});

/* ── moving ───────────────────────────────────────────────────────────────── */

describe("move", () => {
  test("rejects a folder that is not one of the canonical six", async () => {
    await expect(service.move({}, ME, "thr-1", "SOMEWHERE")).rejects.toMatchObject({ status: 422 });
    expect(repo.moveThread).not.toHaveBeenCalled();
  });

  test("moves every message in the conversation and mirrors it on the server", async () => {
    const res = await service.move({}, ME, "thr-1", "archive");
    expect(repo.moveThread).toHaveBeenCalledWith({}, "user-1", "thr-1", "ARCHIVE");
    await new Promise(setImmediate);
    // From the folder each message is LEAVING: IMAP cannot find it otherwise.
    expect(mockMoveMessage).toHaveBeenCalledWith("<a>", "Archive", "INBOX");
    expect(mockMoveMessage).toHaveBeenCalledWith("<b>", "Archive", "INBOX");
    expect(res).toMatchObject({ folder: "ARCHIVE", messages: 2 });
  });

  test("the row then records where the server put it, and a new id if it gave one", async () => {
    mockMoveMessage.mockResolvedValueOnce({ moved: true, externalMessageId: "<a2>" });
    await service.move({}, ME, "thr-1", "archive");
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    expect(repo.setMessageLocation).toHaveBeenCalledWith({}, "m1", { providerPath: "Archive", externalMessageId: "<a2>" });
    expect(repo.setMessageLocation).toHaveBeenCalledWith({}, "m2", { providerPath: "Archive", externalMessageId: null });
  });

  test("a message already in the destination is not moved again", async () => {
    repo.moveThread.mockResolvedValueOnce([{ email_message_id: "m1", external_message_id: "<a>", provider_folder: "Archive" }]);
    await service.move({}, ME, "thr-1", "archive");
    await new Promise(setImmediate);
    expect(mockMoveMessage).not.toHaveBeenCalled();
  });

  test("a mailbox with no such folder still moves locally, and the rail gets a row for it", async () => {
    repo.syncableFolders.mockResolvedValue([]); // server has no Archive
    const res = await service.move({}, ME, "thr-1", "ARCHIVE");
    expect(res.messages).toBe(2);
    expect(mockMoveMessage).not.toHaveBeenCalled();
    // Without this row the messages sit in a folder the rail cannot draw, which
    // to the user is indistinguishable from the mail having been deleted.
    expect(repo.ensureCanonicalFolder).toHaveBeenCalledWith({}, "conn-1", "ARCHIVE");
  });

  test("the destination row is guaranteed BEFORE the messages point at it", async () => {
    const order = [];
    repo.ensureCanonicalFolder.mockImplementation(async () => { order.push("ensure"); return {}; });
    repo.moveThread.mockImplementation(async () => { order.push("move"); return []; });
    await service.move({}, ME, "thr-1", "ARCHIVE");
    expect(order).toEqual(["ensure", "move"]);
  });

  test("checks mailbox access on top of the route's RBAC gate", async () => {
    access.assertCanRead.mockRejectedValue(Object.assign(new Error("no"), { status: 403 }));
    await expect(service.move({}, ME, "thr-1", "ARCHIVE")).rejects.toMatchObject({ status: 403 });
    expect(repo.moveThread).not.toHaveBeenCalled();
  });
});

/* ── bulk ─────────────────────────────────────────────────────────────────── */

describe("bulk", () => {
  test("requires ids", async () => {
    await expect(service.bulk({}, ME, { ids: [], op: "read" })).rejects.toMatchObject({ status: 422 });
  });

  test("caps the batch rather than letting one request move the whole mailbox", async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `t${i}`);
    await expect(service.bulk({}, ME, { ids, op: "read" })).rejects.toMatchObject({ status: 422 });
  });

  test("ONE BAD ID REPORTS ITSELF INSTEAD OF FAILING THE BATCH", async () => {
    repo.getThread.mockImplementation(async (_c, _u, id) => (id === "bad" ? null : { ...THREAD, email_thread_id: id }));
    const res = await service.bulk({}, ME, { ids: ["thr-1", "bad", "thr-2"], op: "read" });
    expect(res).toMatchObject({ op: "read", succeeded: 2 });
    expect(res.failed).toEqual([{ email_thread_id: "bad", error: expect.stringMatching(/no longer here/i) }]);
  });

  test("an unknown op is rejected per id rather than silently doing nothing", async () => {
    const res = await service.bulk({}, ME, { ids: ["thr-1"], op: "incinerate" });
    expect(res.succeeded).toBe(0);
    expect(res.failed[0].error).toMatch(/unknown bulk op/);
  });

  test.each([
    ["read", () => expect(repo.setThreadRead).toHaveBeenCalledWith({}, "user-1", "thr-1", true)],
    ["unread", () => expect(repo.setThreadRead).toHaveBeenCalledWith({}, "user-1", "thr-1", false)],
    ["star", () => expect(repo.setThreadStarred).toHaveBeenCalledWith({}, "user-1", "thr-1", true)],
    ["unstar", () => expect(repo.setThreadStarred).toHaveBeenCalledWith({}, "user-1", "thr-1", false)],
  ])("op %s", async (op, assertion) => {
    await service.bulk({}, ME, { ids: ["thr-1"], op });
    assertion();
  });

  test("label and unlabel are gone with the labels (audit M7)", async () => {
    const res = await service.bulk({}, ME, { ids: ["thr-1"], op: "label" });
    expect(res.succeeded).toBe(0);
  });
});

/* ── stream correction ────────────────────────────────────────────────────── */

describe("setStream", () => {
  test("records the correction as a human decision, with a reason that says so", async () => {
    await service.setStream({}, ME, "thr-1", "SYSTEM");
    expect(repo.updateThread).toHaveBeenCalledWith({}, "thr-1", expect.objectContaining({
      stream: "SYSTEM",
      stream_reason: expect.stringMatching(/by a person/i),
    }));
    expect(emitEvent).toHaveBeenCalledWith({}, expect.objectContaining({ eventTypeKey: "email.stream.corrected" }));
  });

  test("rejects anything that is not one of the two streams", async () => {
    await expect(service.setStream({}, ME, "thr-1", "MAYBE")).rejects.toMatchObject({ status: 422 });
  });

  test("a conversation that does not exist is a 404", async () => {
    repo.getThreadById.mockResolvedValue(null);
    await expect(service.setStream({}, ME, "thr-x", "SYSTEM")).rejects.toMatchObject({ status: 404 });
  });
});

/* ── list / get ───────────────────────────────────────────────────────────── */

describe("list and get", () => {
  test("the list is always scoped to the caller", async () => {
    await service.list({}, ME, { folder: "inbox" });
    expect(repo.listThreads).toHaveBeenCalledWith({}, "user-1", expect.objectContaining({ folder: "INBOX" }));
  });

  test("one conversation can be asked for as its row; what is not an id is no filter at all", async () => {
    const id = "0b9d8f52-6f1c-4d2e-9a57-3a1c2b4d5e6f";
    expect(service.queryFrom({ thread_id: id }).threadId).toBe(id);
    expect(service.queryFrom({ thread_id: "thr-1' OR 1=1" }).threadId).toBeUndefined();
  });

  test("opening a conversation that is not yours is a 404, not a 403", async () => {
    // A 403 confirms the conversation exists. For mail, that is itself a leak.
    repo.getThread.mockResolvedValue(null);
    await expect(service.get({}, ME, "thr-x")).rejects.toMatchObject({ status: 404 });
  });
});

describe("P1A-2: folder rail is mailbox-scoped", () => {
  test("a mailbox the caller cannot open returns an empty rail, not its folders", async () => {
    access.roleFor.mockResolvedValue(null);
    repo.listFolders.mockResolvedValue([{ canonical: "INBOX" }]);
    const out = await service.folders({}, ME, "conn-secret");
    expect(out).toEqual({ folders: [], streams: { HUMAN: 0, SYSTEM: 0 }, drafts: 0, connection_id: null });
    expect(repo.listFolders).not.toHaveBeenCalled();
    expect(serverDraftRepo.count).not.toHaveBeenCalled();
  });

  test("Drafts counts the caller's own drafts and the ones the mailbox holds", async () => {
    outboxRepo.countDrafts.mockResolvedValue(2);
    serverDraftRepo.count.mockResolvedValue(3);
    expect((await service.folders({}, ME, "conn-1")).drafts).toBe(5);
    expect(outboxRepo.countDrafts).toHaveBeenCalledWith({}, "user-1", "conn-1");
    expect(serverDraftRepo.count).toHaveBeenCalledWith({}, "user-1", { connectionId: "conn-1" });
  });

  test("a mailbox the caller can open is listed", async () => {
    access.roleFor.mockResolvedValue("VIEWER");
    repo.listFolders.mockResolvedValue([{ canonical: "INBOX" }]);
    repo.streamUnread.mockResolvedValue({ HUMAN: 2, SYSTEM: 0 });
    const out = await service.folders({}, ME, "conn-1");
    expect(repo.listFolders).toHaveBeenCalledWith({}, "conn-1", "user-1");
    expect(out.folders).toEqual([{ canonical: "INBOX" }]);
    expect(out.streams.HUMAN).toBe(2);
    expect(out.connection_id).toBe("conn-1");
  });

  test("naming no mailbox answers for the caller's default one, not with nothing", async () => {
    // The bug this closes: `listFolders` fails closed on a missing connection
    // id, so an unqualified call returned an empty rail — and the inbox, which
    // had nothing selected until somebody used a picker that only appears for
    // people with two mailboxes or more, drew "No folders yet, sync the
    // mailbox" over a mailbox that had synced fine.
    repo.defaultConnectionFor.mockResolvedValue("conn-primary");
    repo.listFolders.mockResolvedValue([{ canonical: "INBOX" }]);
    repo.streamUnread.mockResolvedValue({ HUMAN: 3, SYSTEM: 1 });
    const out = await service.folders({}, ME, undefined);
    expect(repo.listFolders).toHaveBeenCalledWith({}, "conn-primary", "user-1");
    expect(repo.streamUnread).toHaveBeenCalledWith({}, "user-1", "conn-primary");
    expect(out.folders).toEqual([{ canonical: "INBOX" }]);
    // Said out loud, so the caller can show the choice it did not make.
    expect(out.connection_id).toBe("conn-primary");
    // Not an access check: nobody named a mailbox, so there is nothing to refuse.
    expect(access.roleFor).not.toHaveBeenCalled();
  });

  test("a caller with no mailbox at all still gets a rail rather than a crash", async () => {
    repo.defaultConnectionFor.mockResolvedValue(null);
    repo.listFolders.mockResolvedValue([]);
    repo.streamUnread.mockResolvedValue({ HUMAN: 0, SYSTEM: 0 });
    const out = await service.folders({}, ME, undefined);
    expect(out).toEqual({ folders: [], streams: { HUMAN: 0, SYSTEM: 0 }, drafts: 0, connection_id: null });
  });
});
