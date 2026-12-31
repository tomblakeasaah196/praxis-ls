"use strict";

/**
 * Everyone concerned is told, with the papers and the right details (CST-02,
 * CST-04, CST-05, LED-07).
 *
 * A colleague picked under Also Tell heard nothing until the costing was
 * priced, and nobody heard anything in chat. Operations saw the client's first
 * weight and route rather than the ones Sales chose, and none of the papers.
 */

const mockRepo = {
  requestFor: jest.fn(), liveForRequest: jest.fn(), forCosting: jest.fn(), insert: jest.fn(), update: jest.fn(), lock: jest.fn(), get: jest.fn(),
  setFileDetails: jest.fn(), costingLineCount: jest.fn(async () => 3), costingStatus: jest.fn(async () => "APPROVED_LOCKED"),
  insertNotices: jest.fn(), markNotice: jest.fn(), noticesFor: jest.fn(async () => []), lastReminder: jest.fn(async () => null),
  documentsOf: jest.fn(async () => []), hasDocument: jest.fn(async () => false),
};
const mockNotify = jest.fn(async () => ({ notification_id: "n" }));
// Refuses what the database refuses: `comms_group.name` may not be empty.
const mockOpenChat = async (_c, { data }) => {
  if (!data.name) throw new Error('null value in column "name" of relation "comms_group"');
  return { group_id: "dm-" + data.member_ids[0] };
};
const mockChannel = jest.fn(mockOpenChat);
const mockPost = jest.fn(async () => ({ message_id: "m" }));
const mockLog = { error: jest.fn(), warn: jest.fn(), info: jest.fn() };
const mockTeam = jest.fn(() => ["ops1", "ops2"]);
const mockFields = jest.fn(async () => []);

jest.mock("../../src/modules/costing/costing_request/costing_request.repo", () => mockRepo);
jest.mock("../../src/modules/notification/notification.repo", () => ({
  recipientsWithPermission: jest.fn(async (_c, module, action) => {
    if (module === "MOD-46") return action === "create" ? mockTeam() : ["ops1", "ops2", "both"];
    return module === "MOD-20" ? ["sales", "owner", "both"] : [];
  }),
  roleCodeRecipients: jest.fn(async () => ["ceo"]),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: (...a) => mockNotify(...a) }));
jest.mock("../../src/modules/smartcomm/smartcomm.service", () => ({
  createChannel: (...a) => mockChannel(...a), postMessage: (...a) => mockPost(...a),
}));
jest.mock("../../src/config/logger", () => ({ logger: mockLog }));
jest.mock("../../src/shared/db/identity-schema", () => ({ identityPrefix: async () => "live." }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/shared/db/tx", () => ({ atomically: (_c, fn) => fn() }));
jest.mock("../../src/modules/sales/lead/lead.next-step", () => ({ close: jest.fn() }));
const mockKeep = jest.fn();
jest.mock("../../src/modules/sales/quote_request/quote_request.service", () => ({ moveStage: jest.fn(), keepAnswers: (...a) => mockKeep(...a) }));
jest.mock("../../src/modules/sales/lead/lead.service", () => ({ advanceStep: jest.fn() }));
jest.mock("../../src/modules/dashboard/workspace/tasks.repo", () => ({ insertTask: jest.fn(async () => ({ task_id: "t1" })) }));
jest.mock("../../src/modules/dashboard/workspace/tasks.service", () => ({ writeReminders: jest.fn() }));
jest.mock("../../src/modules/dashboard/workspace/workspace.events", () => ({ TASK_CREATED: "task.created", MODULE: "MOD-01" }));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({
  timezoneOf: jest.fn(async () => "Africa/Douala"), zonedWallClockToUtc: jest.fn(),
  toInstant: jest.fn(() => new Date("2027-01-05T16:00:00Z")),
}));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.repo", () => ({
  activeFieldSet: jest.fn(async () => ({ service_type_field_set_id: "fs1" })), fieldsOf: (...a) => mockFields(...a),
}));

const service = require("../../src/modules/costing/costing_request/costing_request.service");
const { linkDetect } = require("@praxis/shared");

const REQUEST = {
  quote_request_id: "11111111-1111-4111-8111-111111111111", lead_id: "22222222-2222-4222-8222-222222222222",
  stage: "NEW", public_ref: "SQ-1", company_name: "Acme", service_type_id: "s1", owner_user_id: "owner",
};
const CR = "33333333-3333-4333-8333-333333333333";
const INACTIVE = new Set(["left"]);
const client = {
  query: jest.fn(async (sql, params) => ({
    rows: /app_user/.test(sql) ? params[0].filter((id) => !INACTIVE.has(id)).map((id) => ({ user_id: id, name: "Name of " + id })) : [],
  })),
};
const TEST_ENV = Symbol.for("praxis.conn.env");

const told = () => mockNotify.mock.calls.map(([, n]) => n.userId);
const written = () => mockChannel.mock.calls.map(([, { data }]) => data.member_ids[0]);
const messageTo = (user) => mockPost.mock.calls.map(([, m]) => m).find((m) => m.groupId === "dm-" + user);
const ask = (over = {}, actor = "sales") => service.create(client, {
  data: { quote_request_id: REQUEST.quote_request_id, due_at: "2027-01-05T17:00", ...over }, actor: { user_id: actor },
});

beforeEach(() => {
  jest.clearAllMocks();
  delete client[TEST_ENV];
  mockTeam.mockReturnValue(["ops1", "ops2"]);
  mockFields.mockResolvedValue([]);
  mockNotify.mockResolvedValue({ notification_id: "n" });
  mockChannel.mockImplementation(mockOpenChat);
  mockRepo.requestFor.mockResolvedValue(REQUEST);
  mockRepo.liveForRequest.mockResolvedValue(null);
  mockRepo.lastReminder.mockResolvedValue(null);
  mockRepo.noticesFor.mockResolvedValue([]);
  // The row as the database holds it: an update answers the whole of it.
  let row = null;
  mockRepo.insert.mockImplementation(async (_c, r) => (row = { costing_request_id: CR, status: "OPEN", ...r }));
  mockRepo.lock.mockReset();
  mockRepo.update.mockImplementation(async (_c, _id, patch) => ({ ...(row || (await mockRepo.lock())), ...patch }));
  mockRepo.get.mockImplementation(async (_c, id) => ({ costing_request_id: id }));
  mockRepo.insertNotices.mockImplementation(async (_c, { userIds }) =>
    userIds.map((u) => ({ costing_request_notice_id: "row-" + u, user_id: u, created_at: new Date() })));
});

describe("when a costing is asked", () => {
  it("the team and every colleague under Also Tell get the bell and a message from the person asking", async () => {
    await ask({ watcher_ids: ["both", "nogrant"], note: "Client is in a hurry" });
    expect(told()).toEqual(["ops1", "ops2", "both", "nogrant"]);
    expect(written()).toEqual(["ops1", "ops2", "both", "nogrant"]);
    for (const [, { actor }] of mockChannel.mock.calls) expect(actor).toEqual({ user_id: "sales" });
    const m = messageTo("ops1");
    expect(m.actor).toEqual({ user_id: "sales" });
    // One bell, not two for the same sentence.
    expect(m.notifyMembers).toBe(false);
    // A first conversation carries the colleague's name, as one opened from the app does.
    expect(mockChannel.mock.calls[0][1].data).toEqual({ kind: "DIRECT", name: "Name of ops1", member_ids: ["ops1"] });
    expect(m.body).toBe([
      "Costing requested: SQ-1 · Acme", "Needed by 05/01/2027 17:00", "Note: Client is in a hurry", `/costing/requests?focus=${CR}`,
    ].join("\n"));
  });

  it("is sent without where the goods start, and still refuses what Operations need (owner, 31/12/2026)", async () => {
    const field = (key, facet_role, column_name) => ({ key, label_en: key, facet_role, column_name, is_required: true, is_active: true });
    mockFields.mockResolvedValue([
      field("origin_airport", "ORIGIN", "pol"), field("place_receipt", "COLLECTION", "place_receipt"), field("commodity", "CARGO_DESC", "commodity"),
    ]);
    await expect(ask({ file_details: {} })).rejects.toMatchObject({
      code: "MISSING_REQUIRED_FIELDS", message: "Operations need these to price it: commodity.",
    });
    expect(mockRepo.insert).not.toHaveBeenCalled();
    await ask({ file_details: { commodity: "Cement" } });
    expect(mockRepo.insert).toHaveBeenCalledTimes(1);
  });

  it("the request keeps what Sales answered, by the column each answer fills (CST-05)", async () => {
    mockFields.mockResolvedValue([
      { key: "port_of_loading", column_name: "pol", is_active: true }, { key: "incoterm", column_name: "incoterm", is_active: true },
      { key: "extra", column_name: null, is_active: true }, { key: "pod", column_name: "pod", is_active: true },
    ]);
    await ask({ file_details: { port_of_loading: "Antwerp", incoterm: "CIF", extra: "yes" } });
    expect(mockKeep).toHaveBeenCalledTimes(1);
    expect(mockKeep).toHaveBeenCalledWith(client, {
      id: REQUEST.quote_request_id, actor: { user_id: "sales" }, answers: { pol: "Antwerp", incoterm: "CIF" },
    });
  });

  it("a service with no file form writes nothing on the request", async () => {
    await ask();
    expect(mockKeep).not.toHaveBeenCalled();
  });

  it("only the named officer is told, not the whole team", async () => {
    await ask({ assigned_to: "ops2", watcher_ids: ["both"] });
    expect(told()).toEqual(["ops2", "both"]);
  });

  it("nobody is told twice, of their own act, or after they have left", async () => {
    await ask({ watcher_ids: ["ops1", "sales", "left"] });
    expect(told()).toEqual(["ops1", "ops2"]);
    expect(written()).toEqual(["ops1", "ops2"]);
  });

  it("each reader gets the link they can open, and none when there is none", async () => {
    await ask({ watcher_ids: ["owner", "nogrant", "ceo"] });
    const url = (user) => mockNotify.mock.calls.map(([, n]) => n).find((n) => n.userId === user).url;
    expect(url("ops1")).toBe(`/costing/requests?focus=${CR}`);
    expect(url("owner")).toBe(`/sales/leads/${REQUEST.lead_id}?request=${REQUEST.quote_request_id}`);
    expect(url("ceo")).toBe(`/costing/requests?focus=${CR}`);
    expect(url("nogrant")).toBeUndefined();
    expect(messageTo("nogrant").body).not.toContain("/costing");
    // Both links are ones the chat opens, named rather than shown as an address.
    expect(linkDetect.extractLinks(messageTo("ops1").body)[0]).toMatchObject({ kind: "app", label: "Costing request" });
    expect(linkDetect.extractLinks(messageTo("owner").body)[0]).toMatchObject({ kind: "app", label: "Lead" });
  });

  it("a chat failure never blocks the request: it is logged, and the bell still counts", async () => {
    mockChannel.mockRejectedValue(new Error("chat is down"));
    await expect(ask({ assigned_to: "ops1" })).resolves.toMatchObject({ costing_request_id: CR });
    expect(mockLog.error).toHaveBeenCalledWith(expect.objectContaining({ user_id: "ops1" }), expect.stringContaining("chat message not sent"));
    expect(mockRepo.markNotice).toHaveBeenCalledWith(client, "row-ops1", { bell: true, chat: false });
  });

  it("in TEST the bell rings and no chat message is posted", async () => {
    client[TEST_ENV] = "sandbox";
    await ask({ assigned_to: "ops1" });
    expect(told()).toEqual(["ops1"]);
    expect(mockChannel).not.toHaveBeenCalled();
    expect(mockLog.error).not.toHaveBeenCalled();
  });
});

describe("when the costing comes back", () => {
  const live = {
    costing_request_id: CR, status: "IN_PROGRESS", costing_id: "c1", quote_request_id: REQUEST.quote_request_id, due_at: "2027-01-05T16:00:00Z",
    requested_by: "sales", assigned_to: "ops1", watcher_ids: ["both", "sales"], note: null,
  };

  it("whoever asked, the owner, the officer and the watchers are told, once each", async () => {
    mockRepo.lock.mockResolvedValue(live);
    await service.markPriced(client, { id: CR, actor: { user_id: "ops2" } });
    expect(told()).toEqual(["sales", "owner", "ops1", "both"]);
    expect(messageTo("sales").body).toBe([
      "Costing ready: SQ-1 · Acme", "Was needed by 05/01/2027 17:00", "Create the quotation from the request.",
      `/sales/leads/${REQUEST.lead_id}?request=${REQUEST.quote_request_id}`,
    ].join("\n"));
    // An officer has no quotation to make.
    expect(messageTo("ops1").body).not.toContain("Create the quotation");
  });

  it("the officer who priced it is not told of their own act", async () => {
    mockRepo.lock.mockResolvedValue(live);
    await service.markPriced(client, { id: CR, actor: { user_id: "ops1" } });
    expect(told()).toEqual(["sales", "owner", "both"]);
  });

  it("sending it back twice tells nobody again", async () => {
    mockRepo.lock.mockResolvedValue({ ...live, status: "PRICED" });
    await service.markPriced(client, { id: CR, actor: { user_id: "ops1" } });
    expect(mockNotify).not.toHaveBeenCalled();
  });
});

describe("when the costing is approved (COST-5)", () => {
  const live = {
    costing_request_id: CR, status: "IN_PROGRESS", costing_id: "c1", quote_request_id: REQUEST.quote_request_id, due_at: "2027-01-05T16:00:00Z",
    requested_by: "sales", assigned_to: "ops1", watcher_ids: [], note: null,
  };
  const approved = (row, actor = "ceo") => {
    mockRepo.forCosting.mockResolvedValue(row);
    mockRepo.lock.mockResolvedValue(row);
    return service.costingApproved(client, { costingId: "c1", actor: { user_id: actor } });
  };

  it("Sales have it at once: the request is priced, by the officer who had it, and everyone is told", async () => {
    await approved(live);
    expect(mockRepo.update).toHaveBeenCalledWith(client, CR, expect.objectContaining({ status: "PRICED", priced_by: "ops1" }));
    expect(told()).toEqual(["sales", "owner", "ops1"]);
    expect(messageTo("sales").body).toContain("Create the quotation from the request.");
  });

  it("approved again after it was reopened, they are told it changed, by a bell of its own", async () => {
    await approved({ ...live, status: "PRICED", priced_at: "2027-01-03T10:00:00Z" });
    expect(told()).toEqual(["sales", "owner", "ops1"]);
    expect(messageTo("sales").body).toContain("The costing changed and was approved again. Check the quotation made from it.");
    expect(messageTo("sales").body).not.toContain("Create the quotation");
    expect(mockNotify.mock.calls[0][1].dedupeKey).toContain("row-sales");
    expect(mockNotify.mock.calls[0][1].about.variant).toBe("again");
  });

  it("with no salesperson left on the request, everyone who works on Sales requests is told", async () => {
    mockRepo.requestFor.mockResolvedValue({ ...REQUEST, owner_user_id: null });
    await approved({ ...live, requested_by: "ops2" });
    expect(told()).toEqual(["ops2", "sales", "owner", "both", "ops1"]);
  });

  it("concerns nobody in Sales when no request asked for it, when it was withdrawn, or once the request is settled", async () => {
    await expect(approved(null)).resolves.toBeNull();
    await expect(approved({ ...live, status: "CANCELLED" })).resolves.toBeNull();
    mockRepo.requestFor.mockResolvedValue({ ...REQUEST, stage: "WON" });
    await expect(approved({ ...live, status: "PRICED" })).resolves.toBeNull();
    expect(mockNotify).not.toHaveBeenCalled();
    expect(mockRepo.update).not.toHaveBeenCalled();
  });
});

describe("the email somebody may ask for on top", () => {
  const { compose } = require("../../src/shared/notifications/mail/compose");
  const mail = (user, lang = "en") => {
    const n = mockNotify.mock.calls.map(([, x]) => x).find((x) => x.userId === user);
    const { actorUserId, ...about } = n.about;
    return compose({
      alert: { ...n, linkUrl: n.url, about: { ...about, actor: actorUserId && "Ama", client: "Acme" }, record: null }, lang, origin: "https://app.example.test",
    });
  };

  it("asks the team to take it, and only informs a colleague", async () => {
    await ask({ watcher_ids: ["both", "ops1"] });
    expect(mail("ops1").heading).toBe("Sales needs a costing for Acme");
    expect(mail("ops1").lead[0]).toContain("Take it");
    expect(mail("both").heading).toBe("A costing was asked for Acme");
    expect(mail("both").lead[0]).not.toContain("Take it");
    expect(mail("both", "fr").heading).toBe("Un chiffrage est demandé pour Acme");
  });

  it("offers the quotation only to a reader who can make it", async () => {
    mockRepo.lock.mockResolvedValue({
      costing_request_id: CR, status: "IN_PROGRESS", costing_id: "c1", quote_request_id: REQUEST.quote_request_id, due_at: "2027-01-05T16:00:00Z",
      requested_by: "sales", assigned_to: "ops1", watcher_ids: [], note: null,
    });
    await service.markPriced(client, { id: CR, actor: { user_id: "ops2" } });
    expect(mail("sales").action.label).toBe("Create the Quotation");
    expect(mail("ops1").action.label).toBe("Open the Request");
    expect(mail("ops1").lead[0]).toBe("Ama approved it. Sales can now send the quotation.");
  });

  it("a reminder names who is waiting", async () => {
    mockRepo.lock.mockResolvedValue({
      costing_request_id: CR, status: "OPEN", quote_request_id: REQUEST.quote_request_id, due_at: "2027-01-05T16:00:00Z",
      requested_by: "sales", assigned_to: "ops1", watcher_ids: [], note: null,
    });
    await service.remind(client, { id: CR, actor: { user_id: "sales" } });
    expect(mail("ops1").heading).toBe("Ama is waiting for the costing for Acme");
  });
});

describe("withdrawing", () => {
  it("tells everyone who was told, by the bell alone", async () => {
    mockRepo.lock.mockResolvedValue({ costing_request_id: CR, status: "OPEN", quote_request_id: REQUEST.quote_request_id, assigned_to: null });
    mockRepo.noticesFor.mockResolvedValue([{ user_id: "ops1" }, { user_id: "ops2" }, { user_id: "ops1" }]);
    await service.cancel(client, { id: CR, actor: { user_id: "sales" } });
    expect(told()).toEqual(["ops1", "ops2"]);
    expect(mockPost).not.toHaveBeenCalled();
  });
});

describe("Remind", () => {
  const row = { costing_request_id: CR, status: "OPEN", quote_request_id: REQUEST.quote_request_id, assigned_to: "ops1", due_at: "2027-01-05T16:00:00Z" };
  const remind = (actor = "sales") => service.remind(client, { id: CR, actor: { user_id: actor } });

  it("rings and writes to whoever has it to price", async () => {
    mockRepo.lock.mockResolvedValue(row);
    await expect(remind()).resolves.toMatchObject({ reminded: 1 });
    expect(told()).toEqual(["ops1"]);
    expect(messageTo("ops1").body).toContain("Reminder: costing to price: SQ-1 · Acme");
    // A reminder is a telling of its own: the first bell's key would silence it.
    expect(mockNotify.mock.calls[0][1].dedupeKey).toContain("row-ops1");
  });

  it("goes to the whole team when nobody holds it", async () => {
    mockRepo.lock.mockResolvedValue({ ...row, assigned_to: null });
    await remind();
    expect(told()).toEqual(["ops1", "ops2"]);
  });

  it("says who was reminded, and tells whoever pressed that they are one of them (REQ-2)", async () => {
    mockRepo.lock.mockResolvedValue({ ...row, assigned_to: null });
    await expect(remind("ops1")).resolves.toMatchObject({ reminded_names: ["Name of ops2"], you: true });
    expect(told()).toEqual(["ops2"]);
    await expect(remind("sales")).resolves.toMatchObject({ reminded_names: ["Name of ops1", "Name of ops2"], you: false });
  });

  it("a reminder that could only go to yourself says so, held by you or by a team of one (REQ-2)", async () => {
    mockTeam.mockReturnValue(["sales"]);
    mockRepo.lock.mockResolvedValue({ ...row, assigned_to: null });
    await expect(remind()).rejects.toMatchObject({ code: "NOBODY_TO_REMIND", message: expect.stringContaining("You are the one pricing") });
  });

  it("waits four hours between two, and says when the next one can go", async () => {
    mockRepo.lock.mockResolvedValue(row);
    mockRepo.lastReminder.mockResolvedValue(new Date(Date.now() - 3 * 3600000));
    await expect(remind()).rejects.toMatchObject({ code: "REMINDED_RECENTLY", status: 409, message: expect.stringMatching(/sent on \d\d\/\d\d\/\d{4} \d\d:\d\d\. You can send another from \d\d\/\d\d\/\d{4} \d\d:\d\d\./) });
    expect(mockNotify).not.toHaveBeenCalled();
    mockRepo.lastReminder.mockResolvedValue(new Date(Date.now() - 5 * 3600000));
    await expect(remind()).resolves.toMatchObject({ reminded: 1 });
  });

  it("is refused when there is nobody to remind, and on a settled request", async () => {
    mockRepo.lock.mockResolvedValue({ ...row, assigned_to: "sales" });
    await expect(remind()).rejects.toMatchObject({ code: "NOBODY_TO_REMIND", message: expect.stringContaining("You are the one pricing") });
    mockTeam.mockReturnValue([]);
    mockRepo.lock.mockResolvedValue({ ...row, assigned_to: null });
    await expect(remind()).rejects.toMatchObject({ code: "NOBODY_TO_REMIND" });
    mockRepo.lock.mockResolvedValue({ ...row, status: "PRICED" });
    await expect(remind()).rejects.toMatchObject({ code: "LOCKED" });
  });
});

describe("who was told, as the lead shows it", () => {
  it("names the people reached, the people nobody could reach, and the last reminder", async () => {
    const at = (h) => new Date(Date.now() - h * 3600000);
    const n = (kind, user_name, over = {}) => ({ costing_request_id: CR, kind, user_name, sent_by_name: "Ama", bell: true, chat: true, created_at: at(9), ...over });
    mockRepo.noticesFor.mockResolvedValue([
      n("REQUESTED", "Ben"), n("REQUESTED", "Carl", { bell: false, chat: false }), n("ASSIGNED", "Didi", { created_at: at(8) }),
      n("REMINDER", "Ben", { created_at: at(6) }), n("REMINDER", "Ben", { created_at: at(1) }), n("PRICED", "Ama", { created_at: at(0) }),
    ]);
    const t = (await service.tellings(client, [CR])).get(CR);
    expect(t.asked).toMatchObject({ told: ["Ben", "Didi"], missed: ["Carl"] });
    expect(t.priced).toMatchObject({ told: ["Ama"], missed: [] });
    expect(t.reminded_by).toBe("Ama");
    expect(t.remind_from.getTime()).toBeGreaterThan(Date.now());
  });
});

describe("what Operations see", () => {
  const field = (key, over = {}) => ({ key, label_en: key, label_fr: key, data_type: "TEXT", is_active: true, ...over });
  const FIELDS = [
    field("pol", { label_en: "Port of loading", column_name: "pol", facet_role: "ORIGIN", data_type: "GEO_PLACE" }),
    field("gross_weight", { label_en: "Gross weight", label_fr: "Poids brut", column_name: "gross_weight", facet_role: "CARGO_WEIGHT", data_type: "NUMBER" }),
    field("weight_unit", { label_en: "Unit", column_name: "weight_unit" }),
    field("customs_regime", { label_en: "Regime", label_fr: "Régime", data_type: "SELECT", options_json: [{ value: "IM4", label_en: "IM4 — Home use", label_fr: "IM4 — Mise à la consommation" }] }),
    field("volume", { column_name: "volume_cbm", facet_role: "CARGO_VOLUME", data_type: "NUMBER" }),
  ];

  it("the details Sales chose replace the request's own, under the form's labels", async () => {
    mockFields.mockResolvedValue(FIELDS);
    mockRepo.get.mockResolvedValue({
      costing_request_id: CR, service_type_id: "s1", estimated_weight: 900,
      file_details: { pol: "Shanghai", gross_weight: 12500, weight_unit: "KG", customs_regime: "IM4", volume: "" },
    });
    const { file } = await service.detail(client, CR, { lang: "en" });
    expect(file.facts.map((f) => [f.label, f.value])).toEqual([
      ["Port of loading", "Shanghai"], ["Gross weight", "12,500 kg"], ["Regime", "IM4 (Home use)"],
    ]);
    // The empty box replaces nothing: the request's own volume still shows.
    expect(file.covers.sort()).toEqual(["origin", "weight"]);
    const fr = await service.detail(client, CR, { lang: "fr" });
    expect(fr.file.facts.map((f) => f.label)).toContain("Poids brut");
    expect(fr.file.facts.find((f) => f.key === "customs_regime").value).toBe("IM4 (Mise à la consommation)");
  });

  it("only a document filed on this request can be opened from the queue", async () => {
    const docId = "44444444-4444-4444-8444-444444444444";
    await expect(service.assertDocument(client, { id: CR, docId })).rejects.toMatchObject({ status: 404 });
    mockRepo.hasDocument.mockResolvedValue(true);
    await expect(service.assertDocument(client, { id: CR, docId })).resolves.toBeUndefined();
    // An id that is not one never reaches the database.
    mockRepo.hasDocument.mockClear();
    await expect(service.assertDocument(client, { id: CR, docId: "x' OR 1=1" })).rejects.toMatchObject({ status: 404 });
    expect(mockRepo.hasDocument).not.toHaveBeenCalled();
  });
});
