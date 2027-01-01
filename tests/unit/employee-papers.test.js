/**
 * Employee papers (15280): the must-have list, where each paper stands, asking
 * a person for them, and checking what they send.
 *
 * Owner decisions of 15/12/2026, pinned here:
 *   1. One list, each paper asked of everyone, drivers only or foreign staff only.
 *   2. The person is sent a secure link; HR gets the same link to send by chat.
 *   3. What they send is filed at once as awaiting HR's check.
 *   4. A status per person, reminders, and nothing blocked.
 */
"use strict";

jest.mock("../../src/modules/master/employees/employees.papers.repo");
jest.mock("../../src/modules/hr/careers/careers.link", () => ({
  careersBase: jest.fn(async () => "https://smartls.cm"),
}));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  createDocument: jest.fn(async () => ({ doc_id: "vault-1" })),
}));

const rules = require("../../src/modules/master/employees/employees.papers.rules");
const repo = require("../../src/modules/master/employees/employees.papers.repo");
const service = require("../../src/modules/master/employees/employees.papers.service");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");

const TODAY = "2026-12-15";
const ID_CARD = { document_type_id: "t-id", code: "EMP_ID_CARD", name: "National ID card (CNI) / Passport", is_active: true, is_required: true, employee_scope: "ALL", requires_expiry: true };
const LICENCE = { document_type_id: "t-dl", code: "EMP_DRIVING_LICENCE", name: "Driving licence", is_active: true, is_required: true, employee_scope: "DRIVERS", requires_expiry: true };
const PERMIT = { document_type_id: "t-wp", code: "EMP_WORK_PERMIT", name: "Work / residence permit", is_active: true, is_required: true, employee_scope: "FOREIGN", requires_expiry: true };
const CV = { document_type_id: "t-cv", code: "EMP_CV", name: "Curriculum vitae", is_active: true, is_required: false, employee_scope: "ALL", requires_expiry: false };
const TYPES = [ID_CARD, LICENCE, PERMIT, CV];

const doc = (over) => ({ document_id: "d-1", document_type_id: "t-id", is_active: true, verification_status: "VERIFIED", source: "HR", created_at: "2026-01-01T00:00:00Z", expires_on: "2030-01-01", ...over });

describe("who a must-have paper is asked of", () => {
  test("a driving licence is asked of drivers only", () => {
    expect(rules.requiredFor(TYPES, { is_driver: true }).map((t) => t.code)).toContain("EMP_DRIVING_LICENCE");
    expect(rules.requiredFor(TYPES, { is_driver: false }).map((t) => t.code)).not.toContain("EMP_DRIVING_LICENCE");
  });

  test("a work permit is asked of a person whose nationality differs from the employer's country", () => {
    expect(rules.isForeign({ nationality: "NG", employer_country: "CM" })).toBe(true);
    expect(rules.isForeign({ nationality: "cm", employer_country: "CM" })).toBe(false);
  });

  test("an unknown nationality or employer country is never foreign", () => {
    expect(rules.isForeign({ nationality: null, employer_country: "CM" })).toBe(false);
    expect(rules.isForeign({ nationality: "NG", employer_country: null })).toBe(false);
  });

  test("a paper that is not required is never on the list", () => {
    expect(rules.requiredFor(TYPES, {}).map((t) => t.code)).toEqual(["EMP_ID_CARD"]);
  });
});

describe("where each paper stands, and the person's state", () => {
  const evaluate = (over) => rules.evaluate({ employee: {}, types: TYPES, documents: [], requests: [], today: TODAY, ...over });

  test("nothing on file and nobody asked is MISSING", () => {
    const r = evaluate();
    expect(r.items[0].status).toBe("MISSING");
    expect(r.state).toBe("MISSING");
  });

  test("an open request reads REQUESTED, and the person is still missing it", () => {
    const r = evaluate({ requests: [{ request_id: "r-1", document_type_id: "t-id", status: "OPEN", created_at: "2026-12-01" }] });
    expect(r.items[0].status).toBe("REQUESTED");
    expect(r.state).toBe("MISSING");
  });

  test("a paper the person sent waits for HR as TO_CHECK", () => {
    const r = evaluate({ documents: [doc({ source: "EMPLOYEE", verification_status: "PENDING" })] });
    expect(r.items[0].status).toBe("TO_CHECK");
    expect(r.state).toBe("TO_CHECK");
    expect(r.to_check).toHaveLength(1);
  });

  test("a paper HR filed counts as checked, whatever its verification column says", () => {
    expect(evaluate({ documents: [doc({ verification_status: "PENDING" })] }).state).toBe("COMPLETE");
  });

  test("a paper lapsing within 30 days is EXPIRING, one already past is EXPIRED", () => {
    expect(evaluate({ documents: [doc({ expires_on: "2027-01-05" })] }).state).toBe("EXPIRING");
    const past = evaluate({ documents: [doc({ expires_on: "2026-12-01" })] });
    expect(past.items[0].status).toBe("EXPIRED");
    expect(past.state).toBe("MISSING");
  });

  test("a rejected file does not count as the paper, and the request reads REJECTED with its reason", () => {
    const r = evaluate({
      documents: [doc({ verification_status: "REJECTED" })],
      requests: [{ request_id: "r-1", document_type_id: "t-id", status: "REJECTED", review_note: "Too blurry", created_at: "2026-12-01" }],
    });
    expect(r.items[0].status).toBe("REJECTED");
    expect(r.items[0].review_note).toBe("Too blurry");
  });

  test("the newest file counts: a renewal replaces the lapsed card", () => {
    const r = evaluate({ documents: [doc({ document_id: "old", expires_on: "2026-01-01" }), doc({ document_id: "new", created_at: "2026-12-10T00:00:00Z", expires_on: "2036-01-01" })] });
    expect(r.items[0].document_id).toBe("new");
    expect(r.state).toBe("COMPLETE");
  });

  test("a file sent for a paper outside the list still asks for HR's check", () => {
    const r = evaluate({ documents: [doc(), doc({ document_id: "cv", document_type_id: "t-cv", source: "EMPLOYEE", verification_status: "PENDING", expires_on: null })] });
    expect(r.state).toBe("TO_CHECK");
    expect(r.to_check.map((d) => d.name)).toEqual(["Curriculum vitae"]);
  });

  test("a person who has left is not tracked", () => {
    expect(evaluate({ employee: { status: "TERMINATED" } }).state).toBeNull();
  });

  test("a company with no must-haves reads COMPLETE", () => {
    expect(rules.evaluate({ employee: {}, types: [CV], today: TODAY }).state).toBe("COMPLETE");
  });
});

describe("saving the must-have list", () => {
  const known = new Set(TYPES.map((t) => t.document_type_id));

  test("a type outside the staff registry is refused", () => {
    expect(rules.normaliseSettings([{ document_type_id: "client-type", is_required: true, employee_scope: "ALL" }], known).error).toBeTruthy();
  });

  test("an unknown scope is refused", () => {
    expect(rules.normaliseSettings([{ document_type_id: "t-id", is_required: true, employee_scope: "MANAGERS" }], known).error).toBeTruthy();
  });

  test("a good row comes back normalised", () => {
    expect(rules.normaliseSettings([{ document_type_id: "t-dl", is_required: true, employee_scope: "drivers" }], known).rows)
      .toEqual([{ document_type_id: "t-dl", is_required: true, employee_scope: "DRIVERS" }]);
  });
});

describe("the email", () => {
  const base = { name: "Line Audrey HAPPY", employer: "Smart Logistics", names: ["Driving licence"], note: null, dueOn: "2026-12-31", link: "https://smartls.cm/careers/staff/abc", kind: "ask" };

  test("French by default: first name, the paper by name, the date day-first, one button", () => {
    const { subject, html, text } = service.compose({ ...base, lang: "fr" });
    expect(subject).toBe("Des documents vous sont demandés");
    expect(html).toContain("Bonjour Line,");
    expect(html).toContain("Driving licence");
    expect(html).toContain("31 décembre 2026");
    expect(html).toContain("https://smartls.cm/careers/staff/abc");
    // The same words for a reader whose mail app shows plain text.
    expect(text).toContain("- Driving licence");
    expect(text).toContain("Envoyer mes documents\u00a0: https://smartls.cm/careers/staff/abc");
  });

  test("a rejection says why", () => {
    const { subject, html } = service.compose({ ...base, lang: "en", kind: "rejected", note: "The photo is blurred" });
    expect(html).toContain("Reason: The photo is blurred");
    // One paper refused: the subject names it, so it reads without opening.
    expect(subject).toBe("Please send again: Driving licence");
  });

  test("no dash a person reads, in any variant", () => {
    for (const kind of ["ask", "reminder", "rejected"]) {
      for (const lang of ["fr", "en"]) {
        const { subject, html, text } = service.compose({ ...base, lang, kind, note: "x" });
        expect(subject + text + html.replace(/<!--[\s\S]*?-->/g, "")).not.toMatch(/—|–|--/);
      }
    }
  });

  test("names are escaped", () => {
    expect(service.compose({ ...base, lang: "en", name: "<b>Eve</b>" }).html).not.toContain("<b>Eve");
  });
});

describe("asking a person for papers", () => {
  const client = { query: jest.fn(async () => ({ rows: [{ document_id: "doc-new" }] })) };
  const person = { employee_id: "emp-1", full_name: "Line Audrey HAPPY", status: "ACTIVE", email: "line@example.test", employer_name: "Smart Logistics", default_language: "fr", entity_id: "ent-1" };

  beforeEach(() => {
    jest.clearAllMocks();
    repo.person.mockResolvedValue(person);
    repo.employeeTypes.mockResolvedValue(TYPES);
    repo.requests.mockResolvedValue([]);
    repo.documents.mockResolvedValue([]);
    repo.insertRequest.mockResolvedValue({ request_id: "r-1" });
    repo.insertLink.mockResolvedValue({ link_id: "l-1" });
    repo.latestLink.mockResolvedValue(null);
  });

  test("one request per paper, a link minted, and the person emailed it", async () => {
    const email = { send: jest.fn(async () => ({ sent: true })) };
    const out = await service.requestDocuments(client, { employeeId: "emp-1", documentTypeIds: ["t-id", "t-cv"], actor: { user_id: "u-1" } }, { email });
    expect(repo.insertRequest).toHaveBeenCalledTimes(2);
    expect(out.link_url).toMatch(/^https:\/\/smartls\.cm\/careers\/staff\/[A-Za-z0-9_-]{40,}$/);
    expect(out.emailed_to).toBe("line@example.test");
    expect(email.send).toHaveBeenCalledWith(client, expect.objectContaining({ to: "line@example.test", sendPoint: "employee.documents_requested" }));
  });

  test("only the token's hash is stored, never the token in the URL", async () => {
    const out = await service.requestDocuments(client, { employeeId: "emp-1", documentTypeIds: ["t-id"] }, { email: { send: jest.fn(async () => ({})) } });
    const token = decodeURIComponent(out.link_url.split("/").pop());
    const stored = repo.insertLink.mock.calls[0][1].tokenHash;
    expect(stored).not.toBe(token);
    expect(stored).toBe(service.hashToken(token));
  });

  test("with no email on file the link still comes back for HR to send", async () => {
    repo.person.mockResolvedValue({ ...person, email: null });
    const email = { send: jest.fn() };
    const out = await service.requestDocuments(client, { employeeId: "emp-1", documentTypeIds: ["t-id"] }, { email });
    expect(email.send).not.toHaveBeenCalled();
    expect(out.emailed_to).toBeNull();
    expect(out.link_url).toBeTruthy();
  });

  test("goes where the window says, with its copies; a mailbox no longer theirs asks for nothing", async () => {
    const email = { send: jest.fn(async () => ({ sent: true })) };
    const ask = { employeeId: "emp-1", documentTypeIds: ["t-id"], to: "own@example.test", ctx: { mail: null, actor: { user_id: "u-1" } } };
    const out = await service.requestDocuments(client, { ...ask, choice: { cc: ["boss@example.test"], subject: "Your file" } }, { email });
    expect(email.send).toHaveBeenCalledWith(client, expect.objectContaining({ to: "own@example.test", cc: ["boss@example.test"], subject: "Your file" }));
    expect(out.emailed_to).toBe("own@example.test");
    repo.insertRequest.mockClear();
    await expect(service.requestDocuments(client, { ...ask, choice: { from_connection_id: "c-1" } }, { email })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  test("a failing mail server does not fail the request", async () => {
    const email = { send: jest.fn(async () => { throw new Error("SMTP down"); }) };
    const out = await service.requestDocuments(client, { employeeId: "emp-1", documentTypeIds: ["t-id"] }, { email });
    expect(out.emailed_to).toBeNull();
    expect(out.link_url).toBeTruthy();
  });

  test("a paper already asked for is refused rather than asked twice", async () => {
    repo.requests.mockResolvedValue([{ request_id: "r-0", document_type_id: "t-id", status: "OPEN" }]);
    await expect(service.requestDocuments(client, { employeeId: "emp-1", documentTypeIds: ["t-id"] })).rejects.toMatchObject({ code: "ALREADY_REQUESTED" });
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  test("a document type outside the staff registry is refused", async () => {
    await expect(service.requestDocuments(client, { employeeId: "emp-1", documentTypeIds: ["client-kyc"] })).rejects.toMatchObject({ code: "BAD_DOC_TYPE" });
  });

  test("a person who has left is not asked", async () => {
    repo.person.mockResolvedValue({ ...person, status: "TERMINATED" });
    await expect(service.requestDocuments(client, { employeeId: "emp-1", documentTypeIds: ["t-id"] })).rejects.toMatchObject({ code: "EMPLOYEE_TERMINATED" });
  });
});

describe("checking what they sent", () => {
  const client = { query: jest.fn(async () => ({ rows: [] })) };
  const sent = { document_id: "d-9", employee_id: "emp-1", document_type_id: "t-id", document_type_name: "National ID card (CNI) / Passport", requires_expiry: true, source: "EMPLOYEE", verification_status: "PENDING", is_active: true, vault_id: "v-9", expires_on: null };

  beforeEach(() => {
    jest.clearAllMocks();
    repo.document.mockResolvedValue(sent);
    repo.requestForDocument.mockResolvedValue({ request_id: "r-1", due_on: null });
    repo.person.mockResolvedValue({ employee_id: "emp-1", full_name: "Line", status: "ACTIVE", email: "line@example.test" });
    repo.employeeTypes.mockResolvedValue(TYPES);
    repo.requests.mockResolvedValue([]);
    repo.documents.mockResolvedValue([]);
    repo.insertLink.mockResolvedValue({ link_id: "l-2" });
    repo.latestLink.mockResolvedValue(null);
  });

  test("a rejection needs a reason", async () => {
    await expect(service.reviewDocument(client, { employeeId: "emp-1", documentId: "d-9", decision: "REJECT", note: "  " })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    expect(repo.setDocument).not.toHaveBeenCalled();
  });

  test("a rejection takes the file off the record, asks again and emails the reason", async () => {
    const email = { send: jest.fn(async () => ({})) };
    await service.reviewDocument(client, { employeeId: "emp-1", documentId: "d-9", decision: "REJECT", note: "Too blurry" }, { email });
    expect(repo.setDocument).toHaveBeenCalledWith(client, "d-9", expect.objectContaining({ verification_status: "REJECTED", is_active: false }));
    expect(repo.setRequest).toHaveBeenCalledWith(client, "r-1", expect.objectContaining({ status: "REJECTED", review_note: "Too blurry" }));
    expect(email.send.mock.calls[0][1].html).toContain("Too blurry");
  });

  test("a paper that expires cannot be accepted without its expiry date", async () => {
    await expect(service.reviewDocument(client, { employeeId: "emp-1", documentId: "d-9", decision: "ACCEPT" })).rejects.toMatchObject({ code: "ACCEPT_FIELDS_REQUIRED" });
  });

  test("accepting records the expiry and marks the file checked", async () => {
    await service.reviewDocument(client, { employeeId: "emp-1", documentId: "d-9", decision: "ACCEPT", fields: { expires_on: "2031-05-01" } });
    expect(repo.setDocument).toHaveBeenCalledWith(client, "d-9", expect.objectContaining({ verification_status: "VERIFIED", expires_on: "2031-05-01" }));
    expect(repo.setRequest).toHaveBeenCalledWith(client, "r-1", expect.objectContaining({ status: "ACCEPTED" }));
  });

  test("a file HR filed is not reviewable here", async () => {
    repo.document.mockResolvedValue({ ...sent, source: "HR" });
    await expect(service.reviewDocument(client, { employeeId: "emp-1", documentId: "d-9", decision: "ACCEPT" })).rejects.toMatchObject({ code: "NOTHING_TO_REVIEW" });
  });

  test("another person's document is not found", async () => {
    await expect(service.reviewDocument(client, { employeeId: "emp-2", documentId: "d-9", decision: "ACCEPT" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

/* Owner's test, 31/12/2026: an accepted scan made a second line of a paper HR had already recorded. */
describe("a scan completes the paper that waits for its file", () => {
  const client = { query: jest.fn(async () => ({ rows: [] })) };
  const recorded = doc({ document_id: "d-1", vault_id: null, document_number: "CNI-118", issued_on: "2021-05-02", expires_on: "2031-05-01" });
  const sent = doc({ document_id: "d-9", employee_id: "emp-1", document_type_name: ID_CARD.name, requires_expiry: true, source: "EMPLOYEE", verification_status: "PENDING", vault_id: "v-9", expires_on: null, created_at: "2026-12-20T00:00:00Z" });
  const withFile = (over) => ({ ...sent, source: "EMPLOYEE", verification_status: "VERIFIED", ...over });
  const rows = { "d-1": recorded, "d-9": sent };
  const accept = (fields = {}) => service.reviewDocument(client, { employeeId: "emp-1", documentId: "d-9", decision: "ACCEPT", fields });
  const written = (id) => repo.setDocument.mock.calls.find((c) => c[1] === id)?.[2];

  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(rows, { "d-1": recorded, "d-9": sent });
    repo.document.mockImplementation(async (_c, id) => rows[id] || null);
    repo.documents.mockImplementation(async () => Object.values(rows));
    repo.requestForDocument.mockResolvedValue({ request_id: "r-1", due_on: null });
    repo.person.mockResolvedValue({ employee_id: "emp-1", full_name: "Line", status: "ACTIVE" });
    repo.employeeTypes.mockResolvedValue(TYPES);
    repo.requests.mockResolvedValue([]);
    repo.latestLink.mockResolvedValue(null);
  });

  test("one line, with the number and the dates that were there, and no expiry to type again", async () => {
    await accept();
    expect(written("d-9")).toEqual(expect.objectContaining({ document_number: "CNI-118", issued_on: "2021-05-02", expires_on: "2031-05-01", verification_status: "VERIFIED" }));
    expect(written("d-1")).toEqual(expect.objectContaining({ is_active: false }));
  });

  test("what HR types when accepting wins, and an issue date after the new expiry is not kept", async () => {
    await accept({ document_number: "CNI-119", expires_on: "2020-01-01" });
    expect(written("d-9")).toEqual(expect.objectContaining({ document_number: "CNI-119", expires_on: "2020-01-01" }));
    expect(written("d-9")).not.toHaveProperty("issued_on");
  });

  test("a paper that already has its file is left alone: the scan is its renewal", async () => {
    rows["d-1"] = { ...recorded, vault_id: "v-1" };
    await accept({ expires_on: "2036-01-01" });
    expect(written("d-1")).toBeUndefined();
    expect(written("d-9")).not.toHaveProperty("document_number");
  });

  test("the checklist tells Accept what it will complete", async () => {
    const { to_check: [paper] } = await service.papers(client, "emp-1");
    expect(paper).toEqual(expect.objectContaining({ document_id: "d-9", completes: true, requires_expiry: true, document_number: "CNI-118", expires_on: "2031-05-01" }));
  });

  test("a paper already listed twice becomes one line; a card and its renewal stay two", async () => {
    rows["d-9"] = withFile({ expires_on: "2031-05-01" });
    expect((await service.papers(client, "emp-1")).doubles).toEqual([expect.objectContaining({ document_type_id: "t-id", name: ID_CARD.name })]);
    await service.mergeDoubles(client, { employeeId: "emp-1" });
    expect(written("d-9")).toEqual(expect.objectContaining({ document_number: "CNI-118", issued_on: "2021-05-02", expires_on: "2031-05-01" }));
    expect(written("d-9")).not.toHaveProperty("verification_status");
    expect(written("d-1")).toEqual(expect.objectContaining({ is_active: false }));

    rows["d-9"] = withFile({ expires_on: "2041-05-01" });
    expect((await service.papers(client, "emp-1")).doubles).toEqual([]);
    await expect(service.mergeDoubles(client, { employeeId: "emp-1" })).rejects.toMatchObject({ code: "NOTHING_TO_MERGE" });
  });

  test("two papers filed as Other are never one paper", () => {
    const other = { document_type_id: "t-o", code: "EMP_OTHER", name: "Other" };
    const pair = [doc({ document_type_id: "t-o", vault_id: null }), doc({ document_id: "d-2", document_type_id: "t-o", vault_id: "v" })];
    expect(rules.doublesOf(pair, [other])).toEqual([]);
    expect(rules.paperWaitingFor(pair, { ...pair[1], source: "EMPLOYEE" }, "EMP_OTHER")).toBeNull();
  });
});

describe("the link page", () => {
  const client = { query: jest.fn(async () => ({ rows: [{ document_id: "doc-new" }] })) };

  beforeEach(() => {
    jest.clearAllMocks();
    repo.employeeTypes.mockResolvedValue(TYPES);
    repo.documents.mockResolvedValue([]);
  });

  test("an unknown or expired token shows nothing", async () => {
    repo.linkByHash.mockResolvedValue(null);
    expect(await service.publicView(client, "made-up")).toBeNull();
  });

  test("the page shows the person's name, employer and papers, and nothing else of the record", async () => {
    repo.linkByHash.mockResolvedValue({ link_id: "l-1", employee_id: "emp-1" });
    repo.person.mockResolvedValue({ employee_id: "emp-1", full_name: "Line", employer_name: "Smart Logistics", default_language: "fr", email: "secret@example.test", status: "ACTIVE" });
    repo.requests.mockResolvedValue([{ request_id: "r-1", document_type_name: "Driving licence", status: "OPEN", requires_expiry: true }]);
    const { view } = await service.publicView(client, "tok");
    expect(Object.keys(view).sort()).toEqual(["employer", "full_name", "items", "language"]);
    expect(view.items[0]).toMatchObject({ id: "r-1", name: "Driving licence", asks_expiry: true });
    expect(JSON.stringify(view)).not.toContain("secret@example.test");
  });

  test("a sent file is filed at once as the employee's, awaiting HR, and whoever asked is told", async () => {
    repo.linkByHash.mockResolvedValue({ link_id: "l-1", employee_id: "emp-1" });
    repo.person.mockResolvedValue({ employee_id: "emp-1", full_name: "Line", status: "ACTIVE" });
    repo.requests.mockResolvedValue([{ request_id: "r-1", document_type_name: "Driving licence", status: "OPEN" }]);
    repo.request.mockResolvedValue({ request_id: "r-1", employee_id: "emp-1", document_type_id: "t-dl", document_type_code: "EMP_DRIVING_LICENCE", document_type_name: "Driving licence", status: "OPEN", created_by: "u-hr" });
    const notify = jest.fn(async () => {});
    const out = await service.publicUpload(client, { token: "tok", requestId: "r-1", dataUrl: "data:application/pdf;base64,AA==", slug: "smartls", notify });
    expect(out.received).toBe(true);
    expect(vault.createDocument).toHaveBeenCalledWith(client, expect.objectContaining({ status: "PENDING", sniff: true }));
    const insert = client.query.mock.calls.find(([sql]) => /INSERT INTO employee_document/.test(sql));
    expect(insert[0]).toMatch(/'SCANNED', 'PENDING', 'EMPLOYEE'/);
    expect(repo.setRequest).toHaveBeenCalledWith(client, "r-1", expect.objectContaining({ status: "SUBMITTED" }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-hr", url: expect.stringContaining("tab=Documents") }));
  });

  test("a request belonging to someone else is refused like a bad token", async () => {
    repo.linkByHash.mockResolvedValue({ link_id: "l-1", employee_id: "emp-1" });
    repo.person.mockResolvedValue({ employee_id: "emp-1", full_name: "Line", status: "ACTIVE" });
    repo.requests.mockResolvedValue([]);
    repo.request.mockResolvedValue({ request_id: "r-x", employee_id: "emp-2", status: "OPEN" });
    expect(await service.publicUpload(client, { token: "tok", requestId: "r-x", dataUrl: "data:,", slug: "s" })).toBeNull();
    expect(vault.createDocument).not.toHaveBeenCalled();
  });
});

describe("the routes", () => {
  const router = require("../../src/modules/master/employees/employees.routes").router;
  const routes = router.stack.filter((l) => l.route).map((l) => ({ path: l.route.path, method: Object.keys(l.route.methods)[0], names: l.route.stack.map((s) => s.name) }));

  test("the papers routes come before /:id so their words are never read as an id", () => {
    const idx = (p) => routes.findIndex((r) => r.path === p);
    expect(idx("/papers/settings")).toBeGreaterThan(-1);
    expect(idx("/papers/settings")).toBeLessThan(idx("/:id"));
    expect(idx("/papers/counts")).toBeLessThan(idx("/:id"));
  });

  test("every papers write is gated", () => {
    for (const p of ["/papers/settings", "/:id/papers/requests", "/:id/papers/link", "/:id/documents/:documentId/review"]) {
      const r = routes.find((x) => x.path === p && x.method !== "get");
      expect(r).toBeTruthy();
      expect(r.names.length).toBeGreaterThan(1);
    }
  });
});
