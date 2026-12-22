/**
 * What the AI score of a candidate is allowed to claim (Empower review, HIR-02,
 * HIR-05, HIR-28, HIR-29).
 *
 * WHAT BROKE. The careers form takes a Word file. The reader asked the vault row
 * for its type, the vault has no such column, and every file was sent to the
 * vision model labelled as a PDF: a Word CV was refused, the candidate got a
 * FINAL score without it, and the recruiter was told the file could not be read.
 * The same words were shown when the AI itself was out of credit.
 */
"use strict";

const JSZip = require("jszip");
const scoring = require("../../src/modules/hr/vacancy/vacancy.scoring");
const service = require("../../src/modules/hr/vacancy/vacancy.service");
const questions = require("../../src/modules/hr/vacancy/vacancy.questions");
const repo = require("../../src/modules/hr/vacancy/vacancy.repo");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const vision = require("../../src/services/ai/vision.service");
const soffice = require("../../src/services/office-preview/soffice");
const llm = require("../../src/services/ai/llm.service");
const emit = require("../../src/shared/events/emit");

/** The smallest file Word would open. */
async function docx(text) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer" });
}

const stored = (storagePath, buffer = Buffer.from("%PDF-1.4")) =>
  jest.spyOn(vault, "fetchBytes").mockResolvedValue({ doc: { doc_id: "d1", storage_path: storagePath }, buffer });

beforeEach(() => {
  jest.spyOn(llm, "resolveVendor").mockResolvedValue({ api_key: "k" });
});
afterEach(() => jest.restoreAllMocks());

describe("reading the CV", () => {
  it("reads a Word file's own words, without the vision model", async () => {
    stored("tenant_t/vault/doc_1.docx", await docx("Five years as a customs clerk"));
    const extract = jest.spyOn(vision, "extract");
    const out = await scoring.readCv({}, "cv1");
    expect(out.reason).toBeNull();
    expect(out.text).toContain("Five years as a customs clerk");
    expect(extract).not.toHaveBeenCalled();
  });

  it("sends a photograph as the picture it is, not as a PDF", async () => {
    stored("tenant_t/vault/doc_1.jpg");
    const extract = jest.spyOn(vision, "extract").mockResolvedValue({ raw: "Ada" });
    await scoring.readCv({}, "cv1");
    expect(extract.mock.calls[0][0].mimeType).toBe("image/jpeg");
  });

  it("turns an old .doc into a PDF first", async () => {
    stored("tenant_t/vault/doc_1.doc");
    jest.spyOn(soffice, "convertToPdf").mockResolvedValue(Buffer.from("%PDF-converted"));
    const extract = jest.spyOn(vision, "extract").mockResolvedValue({ raw: "Ada" });
    await scoring.readCv({}, "cv1");
    expect(extract.mock.calls[0][0]).toMatchObject({ mimeType: "application/pdf", image: Buffer.from("%PDF-converted") });
  });

  it.each([
    ["out of credit", Object.assign(new Error("Payment required"), { status: 402 })],
    ["rate limited", new Error("[429 Too Many Requests] quota")],
    ["down", new Error("fetch failed")],
    ["refusing our key", new Error("[400 Bad Request] API key not valid")],
  ])("says the AI was unavailable when it is %s", async (_label, err) => {
    stored("tenant_t/vault/doc_1.pdf");
    jest.spyOn(vision, "extract").mockRejectedValue(err);
    expect(await scoring.readCv({}, "cv1")).toEqual({ text: null, reason: "ai_unavailable" });
  });
});

describe("the assessment", () => {
  const vacancy = { vacancy_id: "v1", title: "Clerk", salary_min: null, salary_max: null };
  const applicant = { applicant_id: "a1", full_name: "Ada", cv_vault_id: "cv1", expected_salary: 100 };
  const reply = (o) => jest.spyOn(llm, "chat").mockResolvedValue({ text: JSON.stringify(o), provider: "anthropic" });
  const good = { skills: 80, experience: 60, salary_fit: 90, portfolio: 40, overall: 70, criteria: [], summary: "ok" };

  it("stays an estimate when the CV was not read for a reason that passes", async () => {
    stored("tenant_t/vault/doc_1.pdf");
    jest.spyOn(vision, "extract").mockRejectedValue(new Error("[503 Service Unavailable]"));
    reply(good);
    const out = await scoring.assess({}, { vacancy, applicant });
    expect(out.ai_provisional).toBe(true);
    expect(out.ai_breakdown).toMatchObject({ cv_read: false, cv_unread_reason: "ai_unavailable" });
  });

  it("is final when the CV was read", async () => {
    stored("tenant_t/vault/doc_1.pdf");
    jest.spyOn(vision, "extract").mockResolvedValue({ raw: "Ada" });
    reply(good);
    expect((await scoring.assess({}, { vacancy, applicant })).ai_provisional).toBe(false);
  });

  it("gives no salary mark on a role with no band, whatever the model says", async () => {
    stored("tenant_t/vault/doc_1.pdf");
    jest.spyOn(vision, "extract").mockResolvedValue({ raw: "Ada" });
    reply(good);
    const out = await scoring.assess({}, { vacancy, applicant });
    expect(out.ai_breakdown.salary_fit).toBeNull();
    expect(out.ai_score).toBe(60); // the mean of 80, 60 and 40
  });

  it("is refused when it holds no usable number, so the old score survives", async () => {
    stored("tenant_t/vault/doc_1.pdf");
    jest.spyOn(vision, "extract").mockResolvedValue({ raw: "Ada" });
    reply({ skills: null, experience: null, salary_fit: null, portfolio: null, criteria: [], summary: "I cannot tell." });
    expect(await scoring.assess({}, { vacancy, applicant })).toBeNull();
  });

  it("passes on that Praxis AI is paused", async () => {
    stored("tenant_t/vault/doc_1.pdf");
    jest.spyOn(vision, "extract").mockResolvedValue({ raw: "Ada" });
    jest.spyOn(llm, "chat").mockResolvedValue({ text: llm.PAUSED_TEXT, paused: "ai" });
    await expect(scoring.assess({}, { vacancy, applicant })).rejects.toMatchObject({ code: "SERVICE_PAUSED" });
    await expect(questions.generate({}, { vacancy })).rejects.toMatchObject({ code: "SERVICE_PAUSED" });
  });

  it("writes an estimate without a long dash", () => {
    expect(scoring.estimate({}, {}).ai_summary).not.toMatch(/\u2014|--/);
  });
});

describe("redrafting the interview questions", () => {
  it("never deletes a question somebody has been rated on", async () => {
    const seen = [];
    await repo.clearGeneratedQuestions({ query: async (sql) => { seen.push(String(sql)); return { rows: [] }; } }, "v1");
    expect(seen[0]).toMatch(/ai_generated = true[\s\S]*NOT EXISTS[\s\S]*applicant_answer/);
  });

  it("recounts the average of everybody whose rating went with a removed question", async () => {
    jest.spyOn(repo, "ratedApplicantIds").mockResolvedValue(["a1", "a2"]);
    jest.spyOn(repo, "deleteQuestion").mockResolvedValue({ vacancy_question_id: "q1" });
    const recount = jest.spyOn(repo, "recomputeRating").mockResolvedValue(null);
    const client = { query: async () => ({ rows: [{ ledger_id: "l1" }] }) };
    await service.removeQuestion(client, { vacancyId: "v1", questionId: "q1", actor: {} });
    expect(recount.mock.calls.map((c) => c[1])).toEqual(["a1", "a2"]);
  });
});

/**
 * Re-score All, as a run the worker does (15660).
 *
 * It used to read up to a hundred CVs one after another inside one request:
 * minutes with nothing moving on screen, and a proxy free to cut it off.
 */
describe("re-scoring a whole role", () => {
  const RUN = { vacancy_score_run_id: "r1", vacancy_id: "v1", status: "RUNNING", total: 3, scored: 0, failed: 0, started_at: new Date("2026-12-22T09:00:00Z"), updated_at: new Date() };
  const PEOPLE = [{ applicant_id: "a1" }, { applicant_id: "a2" }, { applicant_id: "a3" }];
  const client = { query: async () => ({ rows: [{ ledger_id: "l1" }] }) };
  const withClient = (fn) => fn(client);
  let progress;

  beforeEach(() => {
    progress = [];
    jest.spyOn(repo, "findById").mockResolvedValue({ vacancy_id: "v1", title: "Clerk" });
    jest.spyOn(repo, "listCriteria").mockResolvedValue([]);
    jest.spyOn(repo, "applicantsToScore").mockResolvedValue(PEOPLE);
    jest.spyOn(repo, "getScoreRun").mockResolvedValue(RUN);
    jest.spyOn(repo, "updateApplicant").mockResolvedValue({});
    jest.spyOn(repo, "updateScoreRun").mockImplementation(async (_c, _id, patch) => {
      progress.push(patch);
      return { ...RUN, ...patch };
    });
  });

  it("records the run and answers at once", async () => {
    jest.spyOn(repo, "latestScoreRun").mockResolvedValue(null);
    jest.spyOn(emit, "resolveActorId").mockResolvedValue(null);
    const insert = jest.spyOn(repo, "insertScoreRun").mockResolvedValue(RUN);
    const assess = jest.spyOn(scoring, "assess");
    const out = await service.startScoreAll(client, { vacancyId: "v1" });
    expect(out).toMatchObject({ started: true, run: { vacancy_score_run_id: "r1" } });
    expect(insert.mock.calls[0][1]).toMatchObject({ vacancyId: "v1", total: 3 });
    expect(assess).not.toHaveBeenCalled();
  });

  it("joins the run already going instead of paying for a second one", async () => {
    jest.spyOn(repo, "latestScoreRun").mockResolvedValue(RUN);
    const insert = jest.spyOn(repo, "insertScoreRun");
    expect(await service.startScoreAll(client, { vacancyId: "v1" })).toMatchObject({ started: false });
    expect(insert).not.toHaveBeenCalled();
  });

  it("is a 404, not an empty result, when the vacancy does not exist", async () => {
    repo.findById.mockResolvedValue(null);
    expect(await service.startScoreAll(client, { vacancyId: "nope" })).toBeNull();
  });

  it("calls a run nothing has touched for half an hour interrupted", async () => {
    jest.spyOn(repo, "latestScoreRun").mockResolvedValue({ ...RUN, updated_at: new Date(Date.now() - 31 * 60_000) });
    expect(await service.scoreRun(client, "v1")).toMatchObject({ status: "STOPPED", stopReason: "interrupted" });
  });

  it("keeps going when one candidate fails, counts it, and shows it moving", async () => {
    jest.spyOn(scoring, "assess")
      .mockResolvedValueOnce({ ai_score: 70 })
      .mockRejectedValueOnce(new Error("unreadable CV"))
      // A null assessment is a failure too: the model answered, unusably.
      .mockResolvedValueOnce(null);
    const done = await service.runScoreAll(withClient, { runId: "r1" });
    expect(done).toMatchObject({ status: "DONE", scored: 1, failed: 2 });
    expect(repo.updateApplicant).toHaveBeenCalledTimes(1);
    expect(progress.map((p) => p.scored + p.failed)).toEqual([1, 2, 3, 3]);
  });

  it("stops, and says why, when Praxis AI is paused", async () => {
    jest.spyOn(scoring, "assess")
      .mockResolvedValueOnce({ ai_score: 70 })
      .mockRejectedValueOnce(Object.assign(new Error("paused"), { code: "SERVICE_PAUSED" }));
    const out = await service.runScoreAll(withClient, { runId: "r1" });
    expect(out).toMatchObject({ status: "STOPPED", stopReason: "ai_paused", scored: 1, failed: 0 });
    expect(scoring.assess).toHaveBeenCalledTimes(2);
  });

  it("does not read again what a lost worker had already read", async () => {
    repo.applicantsToScore.mockResolvedValue([{ applicant_id: "a1", ai_scored_at: new Date("2026-12-22T09:05:00Z") }, PEOPLE[1]]);
    const assess = jest.spyOn(scoring, "assess").mockResolvedValue({ ai_score: 70 });
    expect(await service.runScoreAll(withClient, { runId: "r1" })).toMatchObject({ scored: 2 });
    expect(assess).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a run that is already over", async () => {
    repo.getScoreRun.mockResolvedValue({ ...RUN, status: "DONE" });
    expect(await service.runScoreAll(withClient, { runId: "r1" })).toBeNull();
  });
});
