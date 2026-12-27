"use strict";
/**
 * Interviews that leave the calendar when they are called off, contact details
 * anybody can correct, and the one email that sends itself (Empower QA HIR-10,
 * 16, 17, 20, 43, 46).
 */
const mockNotify = jest.fn();
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: (...a) => mockNotify(...a) }));
const mockSend = jest.fn();
jest.mock("../../src/services/email.service", () => ({ send: (...a) => mockSend(...a) }));
const mockEnqueue = jest.fn();
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: (...a) => mockEnqueue(...a) }));

const mockReceiptJob = jest.fn();
jest.mock("../../src/jobs/handlers/application-receipt", () => (...a) => mockReceiptJob(...a));

const service = require("../../src/modules/hr/candidate/candidate.service");
const repo = require("../../src/modules/hr/candidate/candidate.repo");
const receipt = require("../../src/modules/hr/candidate/candidate.receipt");
const templates = require("../../src/modules/hr/candidate/candidate.templates");
const validator = require("../../src/modules/hr/candidate/candidate.validator");
const vacancyRepo = require("../../src/modules/hr/vacancy/vacancy.repo");
const careers = require("../../src/modules/hr/careers/careers.service");
const careersValidator = require("../../src/modules/hr/careers/careers.validator");
const talent = require("../../src/modules/hr/talent_pool/talent_pool.service");
const talentRepo = require("../../src/modules/hr/talent_pool/talent_pool.repo");
const talentValidator = require("../../src/modules/hr/talent_pool/talent_pool.validator");
const { NOTIFIABLE, describeEvent } = require("../../src/shared/notifications/notify-events");

const A = "33333333-3333-4333-8333-333333333333";
const I = "44444444-4444-4444-8444-444444444444";
const EV = "55555555-5555-4555-8555-555555555555";
const ME = "11111111-1111-4111-8111-111111111111";
const PANEL = "22222222-2222-4222-8222-222222222222";
const TOMORROW = new Date(Date.now() + 86400000);
const actor = { user_id: ME, display_name: "Recruiter" };

/** A connection that records what it is asked, outside a transaction. */
function recorder({ rows = () => [] } = {}) {
  const log = [];
  return {
    log,
    sql: (re) => log.filter((q) => re.test(q.sql)),
    async query(sql, params = []) {
      if (/^SAVEPOINT/.test(sql)) { const e = new Error("not in a transaction"); e.code = "25P01"; throw e; }
      log.push({ sql, params });
      return { rows: rows(sql, params) || [], rowCount: 1 };
    },
  };
}

const applicant = (over = {}) => ({ applicant_id: A, vacancy_id: "v", full_name: "Ngo Bassa", status: "SHORTLISTED", ...over });
const interview = (over = {}) => ({
  candidate_interview_id: I, applicant_id: A, title: "Interview: Ngo Bassa", status: "SCHEDULED", format: "IN_PERSON",
  location: "Room 2", meeting_url: null, starts_at: TOMORROW, ends_at: new Date(TOMORROW.getTime() + 45 * 60000),
  calendar_event_id: EV, panel_user_ids: [ME, PANEL], invite_sent: true, ...over,
});

let current;
beforeEach(() => {
  jest.restoreAllMocks();
  for (const m of [mockNotify, mockSend, mockEnqueue, mockReceiptJob]) m.mockReset();
  mockNotify.mockResolvedValue({ notification_id: "n" });
  current = interview();
  jest.spyOn(repo, "get").mockResolvedValue(applicant());
  jest.spyOn(repo, "getInterview").mockImplementation(async () => current);
  jest.spyOn(repo, "updateInterview").mockImplementation(async (_c, _id, out) => ({ ...current, ...out, updated_at: new Date() }));
});

describe("the calendar follows the interview (HIR-17)", () => {
  it("cancelling takes the entry out of every diary and tells the panel, not the person who did it", async () => {
    const c = recorder();
    await service.updateInterview(c, { id: A, interviewId: I, patch: { status: "CANCELLED" }, actor });
    const gone = c.sql(/UPDATE calendar_event SET is_deleted = true/);
    expect(gone).toHaveLength(1);
    expect(gone[0].params).toEqual([EV]);
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockNotify.mock.calls[0][1]).toMatchObject({ userId: PANEL, title: "An interview was cancelled", url: `/hr/candidates/${A}` });
  });

  it("reinstating puts it back, with the reminder armed again", async () => {
    current = interview({ status: "CANCELLED" });
    const c = recorder({
      rows: (sql) => {
        if (/is_deleted = false, updated_at/.test(sql)) return [{ start_at: TOMORROW }];
        if (/SELECT workspace_reminder_id, reminder_minutes/.test(sql)) return [{ workspace_reminder_id: "wr", reminder_minutes: 60, remind_at: null }];
        if (/SELECT start_at AS at/.test(sql)) return [{ at: TOMORROW, all_day: false }];
        return [];
      },
    });
    await service.updateInterview(c, { id: A, interviewId: I, patch: { status: "SCHEDULED" }, actor });
    expect(c.sql(/SET is_deleted = false/)).toHaveLength(1);
    const armed = c.sql(/UPDATE workspace_reminder/);
    expect(armed).toHaveLength(1);
    expect(armed[0].params).toEqual(["wr", new Date(TOMORROW.getTime() - 60 * 60000).toISOString()]);
  });

  it("rescheduling moves the entry, keeps its length, re-arms the reminder and unsends the invitation", async () => {
    const c = recorder({ rows: (sql) => (/calendar_event e|UPDATE calendar_event SET/.test(sql) ? [{ calendar_event_id: EV, start_at: TOMORROW }] : []) });
    const next = new Date(Date.now() + 3 * 86400000);
    const row = await service.updateInterview(c, { id: A, interviewId: I, patch: { starts_at: next.toISOString() }, actor });
    expect(new Date(row.ends_at).getTime() - new Date(row.starts_at).getTime()).toBe(45 * 60000);
    expect(row.invite_sent).toBe(false);
    expect(c.sql(/UPDATE calendar_event SET title|UPDATE calendar_event SET location/)[0].params).toContain(next.toISOString());
    const reminder = c.sql(/UPDATE workspace_reminder/);
    expect(reminder).toHaveLength(1);
    expect(reminder[0].params).toEqual([EV, next, TOMORROW]);
    expect(mockNotify.mock.calls[0][1]).toMatchObject({ userId: PANEL, title: "An interview was rescheduled" });
  });

  it("refuses to move an interview that is held or cancelled, and a video call with no link", async () => {
    current = interview({ status: "DONE" });
    const starts = TOMORROW.toISOString();
    await expect(service.updateInterview(recorder(), { id: A, interviewId: I, patch: { starts_at: starts }, actor }))
      .rejects.toMatchObject({ code: "INTERVIEW_CLOSED" });
    current = interview({ status: "CANCELLED" });
    await expect(service.updateInterview(recorder(), { id: A, interviewId: I, patch: { starts_at: starts }, actor }))
      .rejects.toMatchObject({ code: "INTERVIEW_CLOSED" });
    current = interview();
    await expect(service.updateInterview(recorder(), { id: A, interviewId: I, patch: { format: "VIDEO" }, actor }))
      .rejects.toMatchObject({ status: 422 });
  });

  it("a calendar that refuses never undoes the cancellation", async () => {
    const c = recorder();
    const query = c.query;
    c.query = async (sql, params) => { if (/calendar_event/.test(sql)) throw new Error("no such table"); return query(sql, params); };
    const row = await service.updateInterview(c, { id: A, interviewId: I, patch: { status: "CANCELLED" }, actor });
    expect(row.status).toBe("CANCELLED");
  });

  it("today's screen, which sends a status alone, is still understood", () => {
    expect(validator.schemas.interviewPatch.safeParse({ status: "DONE" }).success).toBe(true);
    expect(validator.schemas.interviewPatch.safeParse({ invite_sent: true }).success).toBe(true);
  });
});

describe("a phrase goes with its empty field (HIR-16)", () => {
  const render = (key, lang, ctx) => {
    const t = templates.withoutGaps(templates.resolve([], key, lang), ctx);
    const values = templates.fieldValues({ applicant: ctx.applicant, company: "Acme", sender: "Awa", interview: null, request: ctx.request || null, lang });
    return { subject: templates.fill(t.subject, values, { plain: true }), body: templates.fill(t.body_html, values) };
  };
  const role = applicant({ vacancy_title: "Accountant" });
  const request = { items: [{ label: "ID card" }], upload_url: "https://x.test/u" };

  it("no due date, no dangling 'before'", () => {
    expect(render("document_request", "en", { applicant: role, request }).body).toContain("securely here: <a");
    expect(render("document_request", "fr", { applicant: role, request }).body).toContain("sécurité ici : <a");
    expect(render("document_request", "en", { applicant: role, request: { ...request, due_on: "2027-01-12" } }).body)
      .toContain("here, before 12/01/2027: <a");
  });

  it("the tenant's own wording is mended the same way", () => {
    const own = [{ template_key: "document_request", language: "en", subject: "Papers", body_html: "<p>Send them by {{due_date}} please: {{upload_link}}</p>" }];
    const t = templates.withoutGaps(templates.resolve(own, "document_request", "en"), { applicant: role, request });
    expect(t.body_html).toBe("<p>Send them please: {{upload_link}}</p>");
  });

  it("an open application names no role, in either language", () => {
    const open = applicant({ vacancy_id: null, vacancy_title: null });
    for (const lang of ["en", "fr"]) {
      for (const key of templates.KEYS) {
        const { subject, body } = render(key, lang, { applicant: open });
        expect(`${subject} ${body}`).not.toMatch(/open application position|candidature spontanée|undefined|\{\{/);
        expect(subject.trim()).not.toBe("");
      }
    }
    expect(render("acknowledgement", "en", { applicant: open }).subject).toBe("We received your application");
    expect(render("acknowledgement", "fr", { applicant: open }).subject).toBe("Nous avons bien reçu votre candidature");
    expect(render("rejection", "fr", { applicant: open }).body).toContain("l'intérêt que vous portez à Acme");
  });
});

describe("a candidate's contact details can be corrected (HIR-20)", () => {
  it("saves what changed and nothing else", async () => {
    const save = jest.spyOn(vacancyRepo, "updateApplicant").mockResolvedValue({});
    jest.spyOn(vacancyRepo, "applicantOnVacancy").mockResolvedValue(null);
    jest.spyOn(repo, "others").mockResolvedValue([]);
    await service.updateDetails(recorder(), { id: A, patch: { email: "ngo@example.test", full_name: "Ngo Bassa" }, actor });
    expect(save).toHaveBeenCalledWith(expect.anything(), A, { email: "ngo@example.test" });
  });

  it("refuses an address another candidate on the role already has", async () => {
    jest.spyOn(vacancyRepo, "applicantOnVacancy").mockResolvedValue({ applicant_id: "other", full_name: "Awa" });
    await expect(service.updateDetails(recorder(), { id: A, patch: { email: "a@example.test" }, actor }))
      .rejects.toMatchObject({ code: "ALREADY_ON_VACANCY" });
  });

  it("the hand-kept list takes an email, a phone and a job title, and a removed entry leaves it", async () => {
    expect(talentValidator.schemas.create.safeParse({ full_name: "Awa", email: "awa@example.test", phone: "+237 6", job_title: "Declarant" }).data)
      .toMatchObject({ email: "awa@example.test", phone: "+237 6", job_title: "Declarant" });
    const c = recorder({ rows: (sql) => (/talent_pool/.test(sql) ? [{ talent_pool_id: A, full_name: "Awa" }] : []) });
    await talent.archive(c, { id: A, actor });
    const hidden = c.sql(/UPDATE talent_pool SET/);
    expect(hidden).toHaveLength(1);
    expect(hidden[0].params).toContain(false);
    await talentRepo.list(c, {});
    expect(c.sql(/SELECT \*, .* FROM talent_pool WHERE is_active/)).toHaveLength(1);
  });
});

describe("the automatic receipt (HIR-43)", () => {
  const fromSite = (over = {}) => applicant({
    source: "careers", email: "ngo@example.test", applied_language: "fr", acknowledged_at: null, vacancy_title: "Comptable", ...over,
  });
  beforeEach(() => {
    jest.spyOn(repo, "listTemplates").mockResolvedValue([]);
    jest.spyOn(repo, "companyName").mockResolvedValue("Acme");
    mockSend.mockResolvedValue({ messageId: "m" });
  });

  it("goes out in the language of the form, signed by the company, and is stamped", async () => {
    repo.get.mockResolvedValue(fromSite());
    const c = recorder();
    expect(await receipt.deliver(c, { applicantId: A })).toEqual({ sent: true, language: "fr" });
    const mail = mockSend.mock.calls[0][1];
    expect(mail).toMatchObject({ to: "ngo@example.test", language: "fr", signature: "none", sendPoint: "recruitment.received" });
    expect(mail.subject).toBe("Nous avons bien reçu votre candidature au poste de Comptable");
    expect(mail.text).toMatch(/Bonjour Ngo,[\s\S]*Cordialement,\nAcme$/);
    // The tenant's own words, inside the letterhead every email wears.
    expect(mail.html).toMatch(/<h1[^>]*>Nous avons bien reçu votre candidature/);
    expect(mail.html).toContain("Bonjour Ngo,");
    expect(c.sql(/SET acknowledged_at = now\(\)/)).toHaveLength(1);
  });

  it("a website allowed one language answers in it, whatever the form was read in (LAN-03)", async () => {
    repo.get.mockResolvedValue(fromSite());
    const c = recorder({ rows: (sql) => (/site_switches/.test(sql) ? [{ allowed_languages: ["en"] }] : []) });
    expect(await receipt.deliver(c, { applicantId: A })).toEqual({ sent: true, language: "en" });
  });

  it("never twice, never from TEST, never to somebody a colleague added", async () => {
    repo.get.mockResolvedValue(fromSite({ acknowledged_at: new Date() }));
    expect(await receipt.deliver(recorder(), { applicantId: A })).toEqual({ skipped: "already_sent" });
    repo.get.mockResolvedValue(fromSite({ source: "referral" }));
    expect(await receipt.deliver(recorder(), { applicantId: A })).toEqual({ skipped: "not_from_the_careers_page" });
    repo.get.mockResolvedValue(fromSite());
    const test = recorder();
    test[Symbol.for("praxis.conn.env")] = "sandbox";
    expect(await receipt.deliver(test, { applicantId: A })).toEqual({ skipped: "test" });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("a refused email is not stamped, so the retry sends it", async () => {
    repo.get.mockResolvedValue(fromSite());
    mockSend.mockRejectedValue(new Error("mail server down"));
    const c = recorder();
    await expect(receipt.deliver(c, { applicantId: A })).rejects.toThrow("mail server down");
    expect(c.sql(/acknowledged_at/)).toHaveLength(0);
  });

  const apply = (env, data = {}) => {
    const role = { vacancy_id: "v", title: "Accountant", public_token: "tok" };
    jest.spyOn(vacancyRepo, "publishedByToken").mockImplementation(async (c) => (c.env === env ? role : null));
    const add = jest.spyOn(require("../../src/modules/hr/vacancy/vacancy.service"), "addApplicant").mockResolvedValue({ applicant_id: A });
    const req = {
      tenant: { slug: "t", sandbox_schema: "s" }, get: () => "fr-CM,fr;q=0.9",
      tenantDbIn: (wanted, fn) => fn({ env: wanted }),
    };
    return careers.applyToToken(req, { token: "tok", data: { full_name: "Ngo", email: "n@example.test", ...data }, slug: "t" })
      .then((out) => ({ out, saved: add.mock.calls[0][1].data }));
  };

  it("the careers page queues it for a live role, and never for a TEST one", async () => {
    const { out, saved } = await apply("live", { language: "en" });
    expect(out.received).toBe(true);
    expect(saved.applied_language).toBe("en");
    expect(mockEnqueue).toHaveBeenCalledWith("application-receipt", "deliver", expect.objectContaining({ applicantId: A }), expect.anything());
    mockEnqueue.mockClear();
    await apply("sandbox", { language: "en" });
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("when the queue is down it is sent from here, and a failure there stops nothing", async () => {
    mockEnqueue.mockRejectedValue(new Error("Redis is down"));
    // Thrown straight away, not a rejected promise: out of setImmediate that
    // used to take the whole server with it.
    mockReceiptJob.mockImplementation(() => { throw new Error("no mail server"); });
    const { out } = await apply("live", { language: "fr" });
    expect(out.received).toBe(true);
    await new Promise((done) => { setImmediate(() => setImmediate(done)); });
    expect(mockReceiptJob).toHaveBeenCalledWith({ data: expect.objectContaining({ applicantId: A }) });
  });

  it("an older page sends no language, and the browser's decides", async () => {
    expect(careersValidator.schemas.apply.safeParse({ full_name: "Ngo", email: "n@example.test" }).success).toBe(true);
    const { saved } = await apply("live");
    expect(saved.applied_language).toBe("fr");
  });
});

describe("a new application reaches the recruiters (HIR-10)", () => {
  const cfg = NOTIFIABLE["vacancy.applicant_added"];
  it("names the person and the role, and opens the candidate", () => {
    const payload = { applicant_id: A, applicant_name: "Ngo Bassa", vacancy_title: "Accountant", source: "careers" };
    expect(describeEvent(cfg, { payload })).toEqual({ title: "New application", body: "Ngo Bassa applied for Accountant." });
    expect(cfg.link({ payload })).toBe(`/hr/candidates/${A}`);
    expect(describeEvent(cfg, { payload: { ...payload, vacancy_title: null, source: "careers_open" } }).body).toBe("Ngo Bassa sent an open application.");
    expect(describeEvent(cfg, { payload: { ...payload, source: "referral" } })).toEqual({ title: "New candidate", body: "Ngo Bassa was added to Accountant." });
  });
});
