/**
 * Deleting mail: which mailbox, and what is reported (Smart Comms audit M1, M8).
 *
 * M1. **Empty Trash** and **Empty Spam** emptied the folder in EVERY mailbox the
 *     person could open, shared ones too, while the screen showed one. The
 *     mailbox is now required and checked, and the read is scoped to it.
 * M8. Kept (sealed) messages were promised by the bulk confirm and never
 *     reported, and the counts mixed messages and conversations. Each count is
 *     now named for what it counts.
 *
 * Hermetic: the repo, the access check and the ledger are mocked.
 */
"use strict";

jest.mock("../../src/modules/mail/mail/thread.repo");
jest.mock("../../src/modules/mail/mail/mail.repo");
jest.mock("../../src/modules/mail/mail/access", () => ({
  assertCanRead: jest.fn(async () => true),
  roleFor: jest.fn(async () => "AGENT"),
}));
jest.mock("../../src/shared/events/emit", () => ({
  resolveActorId: async (c, id) => id || null,
  emitEvent: jest.fn(async () => ({})),
  audit: jest.fn(async () => ({})),
}));

const repo = require("../../src/modules/mail/mail/thread.repo");
const mailRepo = require("../../src/modules/mail/mail/mail.repo");
const access = require("../../src/modules/mail/mail/access");
const service = require("../../src/modules/mail/mail/thread.service");

const ME = { user_id: "user-1" };
// The thread-row DELETE answers "gone" unless a test says otherwise.
const client = { query: jest.fn(async () => ({ rows: [{ email_thread_id: "x" }] })) };

/** Two messages per conversation; `sealed` names the ones in the archive. */
function plan(sealed = {}) {
  repo.headIfVisible.mockImplementation(async (_c, _u, id) => ({ email_thread_id: id, subject: "s" }));
  repo.getThread.mockImplementation(async (_c, _u, id) => ({
    email_thread_id: id,
    email_connection_id: "conn-1",
    messages: [{ email_message_id: `${id}-a` }, { email_message_id: `${id}-b` }],
  }));
  repo.archivedMessageIds.mockImplementation(async (_c, ids) => ids.filter((m) => sealed[m]));
  repo.secondCopiesOf.mockResolvedValue([]);
  repo.deleteThreadMessages.mockImplementation(async (_c, _u, id, { skipIds }) =>
    [`${id}-a`, `${id}-b`].filter((m) => !skipIds.includes(m)).map((m) => ({ email_message_id: m })));
}

beforeEach(() => {
  jest.clearAllMocks();
  mailRepo.getConnection.mockResolvedValue(null); // nothing to tell a provider
  access.assertCanRead.mockResolvedValue(true);
  plan();
});

describe("emptyFolder (M1)", () => {
  test("reads the folder of the ONE mailbox named, and checks the caller may open it", async () => {
    repo.messagesInFolder.mockResolvedValue([]);
    await service.emptyFolder(client, ME, "TRASH", "conn-2");
    expect(access.assertCanRead).toHaveBeenCalledWith(client, "conn-2", "user-1");
    expect(repo.messagesInFolder).toHaveBeenCalledWith(client, "user-1", "TRASH", "conn-2");
  });

  test("no mailbox named is refused, not read across every mailbox", async () => {
    await expect(service.emptyFolder(client, ME, "TRASH")).rejects.toMatchObject({ status: 422 });
    expect(repo.messagesInFolder).not.toHaveBeenCalled();
  });

  test("a mailbox the caller cannot open is refused before anything is read", async () => {
    access.assertCanRead.mockRejectedValue(Object.assign(new Error("no"), { status: 403 }));
    await expect(service.emptyFolder(client, ME, "SPAM", "someone-elses")).rejects.toMatchObject({ status: 403 });
    expect(repo.messagesInFolder).not.toHaveBeenCalled();
  });

  test("says how many conversations went and how many MESSAGES were kept (M8)", async () => {
    plan({ "t2-a": true, "t3-a": true, "t3-b": true });
    repo.messagesInFolder.mockResolvedValue([
      { email_thread_id: "t1" }, { email_thread_id: "t2" }, { email_thread_id: "t3" },
    ]);
    const out = await service.emptyFolder(client, ME, "TRASH", "conn-1");
    // t1 whole; t2 one of two messages (the thread stays); t3 nothing, both sealed.
    expect(out).toMatchObject({ connection_id: "conn-1", threads: 3, threads_deleted: 1, deleted: 3, retained_archived: 3 });
    expect(out.failed).toEqual([]);
  });
});

describe("bulk delete reports what was kept (M8)", () => {
  test("a fully sealed conversation is kept, counted, and not called a failure", async () => {
    plan({ "t2-a": true, "t2-b": true, "t3-a": true });
    const out = await service.bulk(client, ME, { ids: ["t1", "t2", "t3"], op: "delete" });
    expect(out).toMatchObject({ op: "delete", succeeded: 2, deleted_messages: 3, retained_archived: 3 });
    expect(out.failed).toEqual([]);
  });

  test("other verbs carry no deletion counts", async () => {
    repo.getThread.mockResolvedValue({ email_thread_id: "t1", messages: [] });
    repo.setThreadRead.mockResolvedValue(0);
    const out = await service.bulk(client, ME, { ids: ["t1"], op: "read" });
    expect(out).not.toHaveProperty("retained_archived");
  });
});

describe("the second copy a mail program filed (MAI-35)", () => {
  test("goes with its email, and is not counted", async () => {
    repo.secondCopiesOf.mockResolvedValue(["t1-a2"]);
    repo.deleteSecondCopies.mockResolvedValue([{ email_message_id: "t1-a2" }]);
    const out = await service.remove(client, ME, "t1");
    expect(repo.secondCopiesOf).toHaveBeenCalledWith(client, ["t1-a", "t1-b"]);
    expect(repo.deleteSecondCopies).toHaveBeenCalledWith(client, ["t1-a2"]);
    expect(repo.untieSecondCopies).toHaveBeenCalledWith(client, ["t1-a", "t1-b"]);
    expect(out).toMatchObject({ deleted: 2 });
  });

  test("all of it is one change: cut short, nothing is deleted, here or on the server", async () => {
    repo.untieSecondCopies.mockRejectedValueOnce(new Error("connection lost"));
    const sql = [];
    // Outside a transaction, as a request is: a savepoint is refused there.
    const own = { query: jest.fn(async (q) => {
      sql.push(String(q).trim().split(/\s+/)[0]);
      if (/^SAVEPOINT/.test(q)) throw new Error("SAVEPOINT can only be used in transaction blocks");
      return { rows: [] };
    }) };
    await expect(service.remove(own, ME, "t1")).rejects.toThrow("connection lost");
    expect(sql).toEqual(["SAVEPOINT", "BEGIN", "ROLLBACK"]);
  });

  test("a conversation cannot be moved to Drafts", async () => {
    await expect(service.move(client, ME, "t1", "DRAFTS")).rejects.toMatchObject({ status: 422 });
    expect(repo.moveThread).not.toHaveBeenCalled();
  });
});

describe("messages a person reads are plain words (M11)", () => {
  test("a conversation that has gone says so without developer words", async () => {
    repo.getThread.mockResolvedValue(null);
    const out = await service.bulk(client, ME, { ids: ["gone"], op: "read" });
    expect(out.failed[0].error).toBe("This conversation is no longer here.");
  });
});
