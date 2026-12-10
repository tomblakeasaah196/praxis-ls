"use strict";
/**
 * The auditor's conversation in Smart Comms (SET-19, owner answers 10/12/2026):
 *
 *   - the auditor asks any active member of staff by name, and the conversation
 *     exists only once they ask;
 *   - staff answer with words, files and voice notes, and nothing else;
 *   - when the auditor's access ends, nobody can write in it any more;
 *   - one auditor can never reach another auditor's conversation or file.
 */

jest.mock("../../src/modules/portal/portal_auditor_chat.repo", () => ({
  people: jest.fn(async () => []),
  activeStaff: jest.fn(),
  findThread: jest.fn(),
  threadFor: jest.fn(),
  threadByGroup: jest.fn(),
  insertThread: jest.fn(),
  listThreads: jest.fn(async () => []),
  listThreadsForGrant: jest.fn(async () => []),
  messagesPage: jest.fn(async () => []),
  attachmentsFor: jest.fn(async () => []),
  attachmentIn: jest.fn(),
  markRead: jest.fn(),
}));
jest.mock("../../src/modules/smartcomm/smartcomm.repo", () => ({
  getChannel: jest.fn(),
  insertMessage: jest.fn(async (_c, row) => ({ message_id: "m1", created_at: "2026-12-10T10:00:00.000Z", ...row })),
  addAttachment: jest.fn(),
  updateChannel: jest.fn(),
}));
jest.mock("../../src/modules/smartcomm/smartcomm.media.service", () => ({ store: jest.fn() }));
jest.mock("../../src/modules/smartcomm/smartcomm.service", () => ({ announceMessage: jest.fn() }));
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), resolveActorId: jest.fn() }));
jest.mock("../../src/shared/db/tx", () => ({ atomically: (_c, fn) => fn() }));

const repo = require("../../src/modules/portal/portal_auditor_chat.repo");
const smartRepo = require("../../src/modules/smartcomm/smartcomm.repo");
const media = require("../../src/modules/smartcomm/smartcomm.media.service");
const smart = require("../../src/modules/smartcomm/smartcomm.service");
const service = require("../../src/modules/portal/portal_auditor_chat.service");

const GRANT = { portal_access_id: "11111111-1111-4111-8111-111111111111" };
const GROUP = "22222222-2222-4222-8222-222222222222";
const STAFF = "33333333-3333-4333-8333-333333333333";
const client = { query: jest.fn(async () => ({ rows: [{ group_id: GROUP }] })) };
const future = () => new Date(Date.now() + 86400000).toISOString();
const past = () => new Date(Date.now() - 86400000).toISOString();

beforeEach(() => jest.clearAllMocks());

describe("staff writing in an auditor conversation", () => {
  it("leaves every other conversation alone", async () => {
    smartRepo.getChannel.mockResolvedValue({ group_id: GROUP, kind: "DIRECT" });
    await expect(service.assertStaffMayWrite(client, GROUP, [{ attachment_kind: "ERP" }])).resolves.toBeUndefined();
    expect(repo.threadByGroup).not.toHaveBeenCalled();
  });

  it("takes words, files and voice notes", async () => {
    smartRepo.getChannel.mockResolvedValue({ group_id: GROUP, kind: "AUDITOR" });
    repo.threadByGroup.mockResolvedValue({ is_active: true, expires_at: future() });
    await expect(service.assertStaffMayWrite(client, GROUP, [])).resolves.toBeUndefined();
    await expect(service.assertStaffMayWrite(client, GROUP, [{ attachment_kind: "VAULT" }, { attachment_kind: "MEDIA" }])).resolves.toBeUndefined();
  });

  it("refuses a record card or a call card", async () => {
    smartRepo.getChannel.mockResolvedValue({ group_id: GROUP, kind: "AUDITOR" });
    repo.threadByGroup.mockResolvedValue({ is_active: true, expires_at: future() });
    await expect(service.assertStaffMayWrite(client, GROUP, [{ attachment_kind: "ERP" }])).rejects.toMatchObject({ code: "AUDITOR_CHAT_LIMITED", status: 422 });
    await expect(service.assertStaffMayWrite(client, GROUP, [{ attachment_kind: "CALL" }])).rejects.toMatchObject({ code: "AUDITOR_CHAT_LIMITED" });
  });

  it("refuses anything once the access has ended or been removed", async () => {
    smartRepo.getChannel.mockResolvedValue({ group_id: GROUP, kind: "AUDITOR" });
    repo.threadByGroup.mockResolvedValue({ is_active: true, expires_at: past() });
    await expect(service.assertStaffMayWrite(client, GROUP, [])).rejects.toMatchObject({ code: "AUDITOR_ACCESS_ENDED", status: 409 });
    repo.threadByGroup.mockResolvedValue({ is_active: false, expires_at: future() });
    await expect(service.assertStaffMayWrite(client, GROUP, [])).rejects.toMatchObject({ code: "AUDITOR_ACCESS_ENDED" });
  });
});

describe("the auditor's side", () => {
  it("cannot reach a conversation of another grant", async () => {
    repo.threadFor.mockResolvedValue(null);
    await expect(service.messages(client, { grant: GRANT, groupId: GROUP })).rejects.toMatchObject({ status: 404 });
    await expect(service.file(client, { grant: GRANT, groupId: GROUP, attachmentId: GROUP })).rejects.toMatchObject({ status: 404 });
    await expect(service.send(client, { grant: GRANT, auditor: {}, groupId: GROUP, body: "Hello" })).rejects.toMatchObject({ status: 404 });
    expect(repo.threadFor).toHaveBeenCalledWith(client, GRANT.portal_access_id, GROUP);
  });

  it("asks only someone on the staff, and reuses the conversation already opened", async () => {
    repo.activeStaff.mockResolvedValue(null);
    await expect(service.start(client, { grant: GRANT, auditor: {}, userId: STAFF })).rejects.toMatchObject({ status: 404 });

    repo.activeStaff.mockResolvedValue({ user_id: STAFF, full_name: "Grace Mbah" });
    repo.findThread.mockResolvedValue({ group_id: GROUP });
    const out = await service.start(client, { grant: GRANT, auditor: { full_name: "Ada Nkem" }, userId: STAFF });
    expect(out).toEqual({ group_id: GROUP, staff: { user_id: STAFF, name: "Grace Mbah" } });
    expect(client.query).not.toHaveBeenCalled();
  });

  it("opens a conversation named for staff as (Auditor) and the auditor's name, with the person asked as its only member", async () => {
    repo.activeStaff.mockResolvedValue({ user_id: STAFF, full_name: "Grace Mbah" });
    repo.findThread.mockResolvedValue(null);
    repo.insertThread.mockResolvedValue({ group_id: GROUP });
    await service.start(client, { grant: GRANT, auditor: { full_name: "Ada Nkem" }, userId: STAFF });
    const [insertGroup, insertMember] = client.query.mock.calls;
    expect(insertGroup[0]).toMatch(/INSERT INTO comms_group .*'AUDITOR'/);
    expect(insertGroup[1]).toEqual(["(Auditor) Ada Nkem"]);
    expect(insertMember[0]).toMatch(/INSERT INTO comms_member .*'MEMBER'/);
    expect(insertMember[1]).toEqual([GROUP, STAFF]);
  });

  it("sends words with the grant as the sender, and tells the person asked", async () => {
    repo.threadFor.mockResolvedValue({ group_id: GROUP, auditor_name: "Ada Nkem" });
    await service.send(client, { grant: GRANT, auditor: {}, groupId: GROUP, body: "  Please send the bank statement for March.  " });
    expect(smartRepo.insertMessage).toHaveBeenCalledWith(client, expect.objectContaining({
      group_id: GROUP, sender_user_id: null, sender_portal_access_id: GRANT.portal_access_id, body: "Please send the bank statement for March.",
    }));
    expect(smart.announceMessage).toHaveBeenCalledWith(client, expect.objectContaining({
      groupId: GROUP, actor: { user_id: null, display_name: "(Auditor) Ada Nkem" },
    }));
  });

  it("sends a PDF, a photo or a voice note, and refuses anything else or nothing", async () => {
    repo.threadFor.mockResolvedValue({ group_id: GROUP, auditor_name: "Ada Nkem" });
    await expect(service.send(client, { grant: GRANT, auditor: {}, groupId: GROUP, body: "  " })).rejects.toMatchObject({ code: "EMPTY_MESSAGE" });
    const video = { mimetype: "video/mp4", buffer: Buffer.from("x"), originalname: "v.mp4" };
    await expect(service.send(client, { grant: GRANT, auditor: {}, groupId: GROUP, file: video })).rejects.toMatchObject({ status: 415 });

    media.store.mockResolvedValue({ attachment_kind: "MEDIA", media_id: "media-1", filename: "note.webm", content_type: "audio/webm", size_bytes: 9 });
    const voice = { mimetype: "audio/webm;codecs=opus", buffer: Buffer.from("x"), originalname: "note.webm" };
    await service.send(client, { grant: GRANT, auditor: {}, groupId: GROUP, file: voice, isVoiceNote: true, durationMs: 4000 });
    expect(media.store).toHaveBeenCalledWith(client, expect.objectContaining({ groupId: GROUP, isVoiceNote: true, durationMs: 4000 }));
    expect(smartRepo.addAttachment).toHaveBeenCalledWith(client, expect.objectContaining({ attachment_kind: "MEDIA", media_id: "media-1" }));
  });

  it("is never shown a record card or a call card, and sees who wrote each message", async () => {
    repo.threadFor.mockResolvedValue({ group_id: GROUP });
    repo.messagesPage.mockResolvedValue([
      { message_id: "a", body: "Here it is", sender_user_id: STAFF, sender_portal_access_id: null, sender_name: "Grace Mbah", created_at: "t1" },
      { message_id: "b", body: "Thanks", sender_user_id: null, sender_portal_access_id: GRANT.portal_access_id, created_at: "t2" },
    ]);
    repo.attachmentsFor.mockResolvedValue([
      { attachment_id: "f1", message_id: "a", attachment_kind: "VAULT", filename: "march.pdf", content_type: "application/pdf", size_bytes: "120" },
      { attachment_id: "e1", message_id: "a", attachment_kind: "ERP" },
    ]);
    const out = await service.messages(client, { grant: GRANT, groupId: GROUP });
    expect(out.messages[0]).toEqual(expect.objectContaining({ mine: false, from_auditor: false, sender_name: "Grace Mbah" }));
    expect(out.messages[0].attachments).toEqual([expect.objectContaining({ attachment_id: "f1", kind: "FILE", byte_size: 120 })]);
    expect(out.messages[1]).toEqual(expect.objectContaining({ mine: true, from_auditor: true, sender_name: null }));
  });
});

describe("hasEnded", () => {
  it("is ended when removed, or past its last day", () => {
    expect(service.hasEnded({ is_active: true, expires_at: future() })).toBe(false);
    expect(service.hasEnded({ is_active: true, expires_at: past() })).toBe(true);
    expect(service.hasEnded({ is_active: false, expires_at: future() })).toBe(true);
    expect(service.hasEnded(null)).toBe(true);
  });
});
