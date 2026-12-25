"use strict";

/**
 * @mentions in a Smart Comms group (owner decisions, 16 Dec 2026).
 *
 *   · a person named one by one is told EVEN IF THEY mockMuted the conversation;
 *   · `@all`, which any member may write, names everyone but does NOT pierce
 *     a mute (else any member could undo everybody's mute);
 *   · one logical event, one notification: a person told "X mentioned you"
 *     is not also told "new message";
 *   · an edit that adds a name tells that person, and only them.
 *
 * Drives the real `postMessage` and `editMessage` against an in-memory repo,
 * so a producer that stops writing the rows or stops passing the mention
 * through is caught here, not on a phone that never rang.
 */

const mockMentions = new Map(); // message_id → rows
const mockMembers = [
  { user_id: "u-tim", name: "Timothee Massomba" }, // the writer
  { user_id: "u-anne", name: "Anne" }, // once muted the group: there is no Mute now (16/12/2026)
  { user_id: "u-am", name: "Anne Marie" },
  { user_id: "u-joel", name: "Joel Efala" },
];

jest.mock("../../src/modules/smartcomm/smartcomm.repo", () => ({
  findMember: jest.fn(async () => ({ user_id: "u-tim", group_id: "g-1" })),
  insertMessage: jest.fn(async (_c, row) => ({ message_id: "m-1", ...row })),
  getMessage: jest.fn(async () => ({ message_id: "m-1", group_id: "g-1", sender_user_id: "u-tim", body: "hello" })),
  editMessage: jest.fn(async (_c, id, body) => ({ message_id: id, group_id: "g-1", sender_user_id: "u-tim", body })),
  softDeleteMessage: jest.fn(async () => ({ message_id: "m-1" })),
  getChannel: jest.fn(async () => ({ group_id: "g-1", kind: "PROJECT", name: "HQ - Cameroon" })),
  addAttachment: jest.fn(async () => ({})),
  updateChannel: jest.fn(async () => ({})),
  memberUserIds: jest.fn(async (_c, _g, exclude) => mockMembers.map((m) => m.user_id).filter((u) => u !== exclude)),
  mentionPeople: jest.fn(async () => mockMembers),
  replaceMentions: jest.fn(async (_c, { messageId, rows }) => { mockMentions.set(messageId, rows); }),
  listMentions: jest.fn(async (_c, messageId) => mockMentions.get(messageId) || []),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => ({})),
  audit: jest.fn(async () => ({})),
  resolveActorId: jest.fn(async () => "u-tim"),
}));
jest.mock("../../src/realtime", () => ({ publish: jest.fn() }));
jest.mock("../../src/modules/notification/notification.service", () => ({
  notifyMany: jest.fn(async () => 1),
  rewordMessageAlerts: jest.fn(async () => 1),
}));

const service = require("../../src/modules/smartcomm/smartcomm.service");
const repo = require("../../src/modules/smartcomm/smartcomm.repo");
const notify = require("../../src/modules/notification/notification.service");

const client = { query: jest.fn(async () => ({ rows: [] })) };
const actor = { user_id: "u-tim", display_name: "Timothee Massomba" };
const post = (body) => service.postMessage(client, { groupId: "g-1", body, actor });

/** `notifyMany` calls as { users, title, key, tag }. */
const calls = () =>
  notify.notifyMany.mock.calls.map(([, users, opts]) => ({
    users: [...users].sort(),
    title: opts.title,
    key: opts.eventTypeKey,
    tag: opts.pushTag,
  }));

beforeEach(() => {
  jest.clearAllMocks();
  mockMentions.clear();
});

describe("posting a message that names someone", () => {
  it("records the person named, and not the writer", async () => {
    await post("@Anne and @Timothee Massomba, can you check the BL?");
    expect(mockMentions.get("m-1")).toEqual([{ user_id: "u-anne", via_all: false }]);
  });

  it("tells the person named by name, and tells the rest the usual way", async () => {
    await post("@Anne can you check the BL?");
    expect(calls()).toEqual([
      { users: ["u-anne"], title: "Timothee Massomba mentioned you in HQ - Cameroon", key: "comms.mentioned", tag: "comms-mention:g-1" },
      { users: ["u-am", "u-joel"], title: "Timothee Massomba", key: "comms.message_posted", tag: "comms:g-1" },
    ]);
    // A mention interrupts: it is addressed to the person by name.
    expect(notify.notifyMany.mock.calls[0][2]).toMatchObject({ priority: "HIGH", category: "comms" });
  });

  it("resolves the longest name: @Anne Marie is not Anne", async () => {
    await post("@Anne Marie please");
    expect(mockMentions.get("m-1")).toEqual([{ user_id: "u-am", via_all: false }]);
    expect(calls()[0]).toMatchObject({ users: ["u-am"], key: "comms.mentioned" });
  });

  it("@all names everyone, and tells everyone (there is no Mute)", async () => {
    await post("@all the vessel is in");
    expect(mockMentions.get("m-1")).toEqual([
      { user_id: "u-anne", via_all: true },
      { user_id: "u-am", via_all: true },
      { user_id: "u-joel", via_all: true },
    ]);
    expect(calls()).toEqual([
      { users: ["u-am", "u-anne", "u-joel"], title: "Timothee Massomba mentioned everyone in HQ - Cameroon", key: "comms.mentioned", tag: "comms-mention:g-1" },
    ]);
  });

  it("a name AND @all: the person named is told by name, once", async () => {
    await post("@Anne @all");
    const named = calls().find((c) => c.title.includes("mentioned you"));
    expect(named.users).toEqual(["u-anne"]);
    const everyone = calls().find((c) => c.title.includes("mentioned everyone"));
    expect(everyone.users).toEqual(["u-am", "u-joel"]);
  });

  it("a message with no @ costs no mention query at all", async () => {
    await post("Confirm reception of the BL");
    expect(repo.mentionPeople).not.toHaveBeenCalled();
    expect(repo.replaceMentions).not.toHaveBeenCalled();
    expect(calls()).toEqual([
      { users: ["u-am", "u-anne", "u-joel"], title: "Timothee Massomba", key: "comms.message_posted", tag: "comms:g-1" },
    ]);
  });

  it("an email address in a message names nobody", async () => {
    await post("write to anne@praxis.cm");
    expect(mockMentions.get("m-1")).toBeUndefined();
    expect(calls().every((c) => c.key === "comms.message_posted")).toBe(true);
  });
});

describe("editing a message", () => {
  it("tells a person the edit adds, and nobody already named", async () => {
    mockMentions.set("m-1", [{ user_id: "u-am", via_all: false }]);
    await service.editMessage(client, { messageId: "m-1", body: "@Anne Marie and @Joel Efala", actor });
    expect(mockMentions.get("m-1")).toEqual([
      { user_id: "u-am", via_all: false },
      { user_id: "u-joel", via_all: false },
    ]);
    expect(calls()).toEqual([
      { users: ["u-joel"], title: "Timothee Massomba mentioned you in HQ - Cameroon", key: "comms.mentioned", tag: "comms-mention:g-1" },
    ]);
  });

  it("an edit that removes every name clears them, and tells nobody", async () => {
    mockMentions.set("m-1", [{ user_id: "u-am", via_all: false }]);
    await service.editMessage(client, { messageId: "m-1", body: "never mind", actor });
    expect(repo.replaceMentions).toHaveBeenCalledWith(client, expect.objectContaining({ messageId: "m-1", rows: [] }));
    expect(notify.notifyMany).not.toHaveBeenCalled();
  });

  it("the alerts it already raised say the new words", async () => {
    await service.editMessage(client, { messageId: "m-1", body: "never mind", actor });
    expect(notify.rewordMessageAlerts).toHaveBeenCalledWith(client, { messageId: "m-1", body: "never mind", bodyFr: "never mind" });
  });
});

describe("deleting a message", () => {
  const steps = () => client.query.mock.calls.map(([sql]) => sql).filter((sql) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql));

  it("takes its text out of the alerts too, in the same transaction", async () => {
    expect(await service.deleteMessage(client, { messageId: "m-1", actor })).toEqual({ deleted: true });
    expect(notify.rewordMessageAlerts).toHaveBeenCalledWith(client, {
      messageId: "m-1", body: "This message was deleted", bodyFr: "Ce message a été supprimé",
    });
    expect(steps()).toEqual(["BEGIN", "COMMIT"]);
  });

  it("is refused whole when the alerts cannot be reworded", async () => {
    notify.rewordMessageAlerts.mockRejectedValueOnce(new Error("lock timeout"));
    await expect(service.deleteMessage(client, { messageId: "m-1", actor })).rejects.toThrow("lock timeout");
    expect(steps()).toEqual(["BEGIN", "ROLLBACK"]);
  });

  it("a second delete changes nothing", async () => {
    repo.softDeleteMessage.mockResolvedValueOnce(null);
    expect(await service.deleteMessage(client, { messageId: "m-1", actor })).toEqual({ deleted: false });
    expect(notify.rewordMessageAlerts).not.toHaveBeenCalled();
  });
});
