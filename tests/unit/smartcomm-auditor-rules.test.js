"use strict";

/**
 * Smart Comms asks the auditor rules (SET-19) before every staff write, and a
 * refusal stops the write before anything is stored. An ordinary conversation
 * has no auditor thread, so the rules let it through (the portal side of that
 * is pinned in portal-auditor-chat.test.js).
 */

jest.mock("../../src/modules/smartcomm/smartcomm.repo", () => ({
  findMember: jest.fn(),
  insertMessage: jest.fn(async () => ({ message_id: "m-1", group_id: "g-1" })),
  addAttachment: jest.fn(async () => ({})),
  updateChannel: jest.fn(async () => ({})),
  getMessage: jest.fn(),
  editMessage: jest.fn(async () => ({ message_id: "m-1" })),
  softDeleteMessage: jest.fn(async () => true),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => ({})),
  audit: jest.fn(async () => ({})),
  resolveActorId: jest.fn(async () => "u-1"),
}));
jest.mock("../../src/realtime", () => ({ publish: jest.fn() }));
jest.mock("../../src/modules/portal/portal_auditor_chat.service", () => ({
  assertStaffMayWrite: jest.fn(async () => undefined),
}));

const repo = require("../../src/modules/smartcomm/smartcomm.repo");
const auditor = require("../../src/modules/portal/portal_auditor_chat.service");
const service = require("../../src/modules/smartcomm/smartcomm.service");

const client = { query: jest.fn(async () => ({ rows: [] })) };
const actor = { user_id: "u-1", display_name: "Grace Mbah" };
const write = (attachments = []) =>
  service.writeMessage(client, { groupId: "g-1", body: "Here it is", attachments, actor });

beforeEach(() => jest.clearAllMocks());

describe("the auditor rules in Smart Comms", () => {
  it("let an ordinary conversation through, with its attachments", async () => {
    repo.findMember.mockResolvedValue({ user_id: "u-1" });
    await write([{ attachment_kind: "ERP" }]);
    expect(auditor.assertStaffMayWrite).toHaveBeenCalledWith(client, "g-1", [{ attachment_kind: "ERP" }]);
    expect(repo.insertMessage).toHaveBeenCalled();
  });

  it("stop a refused write before anything is stored", async () => {
    repo.findMember.mockResolvedValue({ user_id: "u-1" });
    auditor.assertStaffMayWrite.mockRejectedValueOnce(Object.assign(new Error("ended"), { code: "AUDITOR_ACCESS_ENDED" }));
    await expect(write([{ attachment_kind: "VAULT" }])).rejects.toMatchObject({ code: "AUDITOR_ACCESS_ENDED" });
    expect(repo.insertMessage).not.toHaveBeenCalled();
  });

  it("hold for an edit and a delete too", async () => {
    repo.findMember.mockResolvedValue({ user_id: "u-1" });
    repo.getMessage.mockResolvedValue({ message_id: "m-1", group_id: "g-1", sender_user_id: "u-1", deleted_at: null });
    auditor.assertStaffMayWrite.mockRejectedValue(Object.assign(new Error("ended"), { code: "AUDITOR_ACCESS_ENDED" }));
    await expect(service.editMessage(client, { messageId: "m-1", body: "Changed", actor })).rejects.toMatchObject({ code: "AUDITOR_ACCESS_ENDED" });
    await expect(service.deleteMessage(client, { messageId: "m-1", actor })).rejects.toMatchObject({ code: "AUDITOR_ACCESS_ENDED" });
    expect(repo.editMessage).not.toHaveBeenCalled();
    expect(repo.softDeleteMessage).not.toHaveBeenCalled();
  });
});
