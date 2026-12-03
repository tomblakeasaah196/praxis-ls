"use strict";
/**
 * Drafting one field of a contract with a model (0700, rewritten 14402,
 * narrowed 14830), and editing a contract once it exists.
 *
 * ── WHAT THESE PROTECT ─────────────────────────────────────────────────────
 *
 * The AGREEMENT comes from the wording library and the tenant's templates.
 * A model writes one FIELD: an employee's duties, an intern's objectives, a
 * consultant's scope. So these hold that
 *
 *   · the model is asked for that field only, told not to restate a term,
 *     and (for a consultant) told never to describe an employee;
 *   · a model that fails, or returns one line, falls back to a written list,
 *     and the result says which produced it;
 *   · a consultant's scope has no fallback: nothing generic beats the operator
 *     typing it;
 *   · the answer is in the contract's one language, with no em dash in it.
 */

const drafter = require("../../src/modules/hr/hr_contract/hr_contract.draft");
const llm = require("../../src/services/ai/llm.service");
const { addMonths, probationEnd } = require("../../src/modules/hr/hr_contract/hr_contract.service");

const FULL = {
  kind: "EMPLOYMENT",
  language: "en",
  employee_name: "Ada Mbarga",
  job_title: "Customs Clearance Officer",
  department: "Operations",
  professional_category: "Agent de maîtrise, category 8, step B",
  entity_name: "Praxis Logistics SARL",
  entity_country: "CM",
  gross_salary: 450000,
  salary_currency: "XAF",
  place_of_work: "Douala",
  sop_titles: ["Staff Handbook", "Code of Conduct"],
};

const LIST = "- Clearing import declarations at the Douala customs office,\n- Tracking container releases and reporting delays daily,\n- Keeping the file complete for every consignment.";

describe("tidying what a model returns", () => {
  it("strips a fence, a title and a signature block", () => {
    const raw = "```markdown\n# Duties\n\n- Clearing declarations,\n- Tracking releases.\n\n## Signatures\n\nFor the employer: ____\n```";
    expect(drafter.tidyDuties(raw)).toBe("- Clearing declarations,\n- Tracking releases.");
  });

  it("turns other bullets into the contract's own", () => {
    expect(drafter.tidyDuties("• Clearing declarations,\n* Tracking releases.")).toBe("- Clearing declarations,\n- Tracking releases.");
  });

  it("takes the em dashes out", () => {
    expect(drafter.tidyDuties("- Clearing declarations \u2014 daily,\n- Tracking releases.")).toBe("- Clearing declarations, daily,\n- Tracking releases.");
  });

  it("returns null for nothing", () => {
    expect(drafter.tidyDuties("")).toBeNull();
    expect(drafter.tidyDuties(null)).toBeNull();
  });
});

describe("drafting a field", () => {
  afterEach(() => jest.restoreAllMocks());

  it("uses the model's list and records which model wrote it", async () => {
    jest.spyOn(llm, "chat").mockResolvedValue({ text: LIST, provider: "gemini" });
    const out = await drafter.draft({}, FULL);
    expect(out).toMatchObject({ field: "duties", ai_generated: true, ai_model: "gemini" });
    expect(out.value).toContain("Clearing import declarations");
  });

  it("falls back to the written list when the model fails, and says so", async () => {
    jest.spyOn(llm, "chat").mockRejectedValue(new Error("no vendor configured"));
    const out = await drafter.draft({}, FULL);
    expect(out.ai_generated).toBe(false);
    expect(out.ai_model).toBe("template");
    expect(out.value).toContain("Customs Clearance Officer");
    expect(out.value).toMatch(/^- /);
  });

  it("falls back when the model returns something too short to be a job", async () => {
    jest.spyOn(llm, "chat").mockResolvedValue({ text: "- Various duties.", provider: "gemini" });
    const out = await drafter.draft({}, FULL);
    expect(out.ai_generated).toBe(false);
    expect(out.value).not.toContain("Various duties");
  });

  it("drafts an intern's objectives, not a job", async () => {
    let captured = null;
    jest.spyOn(llm, "chat").mockImplementation(async ({ messages }) => {
      captured = messages;
      return { text: LIST, provider: "gemini" };
    });
    const out = await drafter.draft({}, { ...FULL, kind: "INTERNSHIP" });
    expect(out.field).toBe("objectives");
    expect(captured.find((m) => m.role === "system").content).toMatch(/OBJECTIVES of an internship/);
  });

  it("tells the model a consultant is independent, and leaves the scope blank without one", async () => {
    let captured = null;
    jest.spyOn(llm, "chat").mockImplementation(async ({ messages }) => {
      captured = messages;
      throw new Error("no vendor");
    });
    const out = await drafter.draft({}, { ...FULL, kind: "CONSULTANCY" });
    expect(captured.find((m) => m.role === "system").content).toMatch(/consultant is independent/i);
    expect(out).toMatchObject({ field: "scope", value: null, ai_generated: false });
  });

  it("asks for the field only, and forbids restating a term", async () => {
    let captured = null;
    jest.spyOn(llm, "chat").mockImplementation(async ({ messages }) => {
      captured = messages;
      return { text: LIST, provider: "gemini" };
    });
    await drafter.draft({}, FULL);
    const system = captured.find((m) => m.role === "system").content;
    expect(system).toMatch(/the DUTIES of the role/);
    expect(system).toMatch(/no salary, dates, hours/);
    expect(system).toMatch(/Write in ENGLISH/);
    const user = captured.find((m) => m.role === "user").content;
    expect(user).toContain("Customs Clearance Officer");
    expect(user).toContain("do not restate");
  });

  it("improves what the operator already wrote rather than starting over", async () => {
    let captured = null;
    jest.spyOn(llm, "chat").mockImplementation(async ({ messages }) => {
      captured = messages;
      return { text: LIST, provider: "gemini" };
    });
    await drafter.draft({}, { ...FULL, current: "- Clearing goods." });
    expect(captured.find((m) => m.role === "user").content).toContain("- Clearing goods.");
  });

  it("asks for French when the contract is French, and falls back in French", async () => {
    let captured = null;
    jest.spyOn(llm, "chat").mockImplementation(async ({ messages }) => {
      captured = messages;
      throw new Error("no vendor");
    });
    const out = await drafter.draft({}, { ...FULL, language: "fr" });
    expect(captured.find((m) => m.role === "system").content).toMatch(/Write in FRENCH/);
    expect(out.value).toMatch(/Exercer les fonctions/);
  });

  it("keeps the temperature low: a contract is not a place for invention", async () => {
    let opts = null;
    jest.spyOn(llm, "chat").mockImplementation(async (o) => {
      opts = o;
      return { text: LIST, provider: "gemini" };
    });
    await drafter.draft({}, FULL);
    expect(opts.temperature).toBeLessThanOrEqual(0.3);
  });

  it("does not spend a model call on a document that describes no job", async () => {
    jest.spyOn(llm, "chat").mockResolvedValue({ text: LIST, provider: "gemini" });
    const out = await drafter.draft({}, { ...FULL, kind: "CONFIRMATION" });
    expect(llm.chat).not.toHaveBeenCalled();
    expect(out.value).toBeNull();
  });
});

describe("the SOP articles the PDF still reads", () => {
  const { contractArticles } = require("../../src/modules/documents/template/template.service");

  it("keeps text written above the first heading", () => {
    const arts = contractArticles("This agreement is entered into freely.\n\n## Parties\n\nA and B.");
    expect(arts[0]).toEqual({ title: "", body: "This agreement is entered into freely." });
    expect(arts[1].title).toBe("Parties");
  });

  it("is empty for nothing rather than one blank article", () => {
    expect(contractArticles(null)).toEqual([]);
    expect(contractArticles("   ")).toEqual([]);
  });
});

describe("recording the terms of a contract signed on paper", () => {
  const repo = require("../../src/modules/hr/hr_contract/hr_contract.repo");
  const emit = require("../../src/shared/events/emit");
  const service = require("../../src/modules/hr/hr_contract/hr_contract.service");

  /** `base.update` opens a transaction, so the fake client has to answer BEGIN
   *  and COMMIT. Nothing here exercises SQL — every repo call is faked. */
  const db = { query: async () => ({ rows: [] }) };

  const SIGNED = {
    hr_contract_id: "c1", status: "SIGNED", kind: "EMPLOYMENT",
    effective_on: "2024-03-01", body_md: "## Parties\n\nAs signed on paper.",
    title: "Employment contract", probation_months: null, notice_days: null,
  };

  beforeEach(() => {
    jest.spyOn(emit, "emitEvent").mockResolvedValue(undefined);
    jest.spyOn(emit, "audit").mockResolvedValue(undefined);
    jest.spyOn(emit, "resolveActorId").mockResolvedValue(null);
  });
  afterEach(() => jest.restoreAllMocks());

  it("lets the terms be recorded on a contract that is already signed", async () => {
    // The whole back catalogue was signed on paper. Refusing to record what it
    // says would mean the expiry watcher can never see an existing fixed term
    // and payroll can never know a notice period — for ever.
    jest.spyOn(repo, "findById").mockResolvedValue(SIGNED);
    const patched = [];
    jest.spyOn(repo, "update").mockImplementation(async (_c, id, p) => {
      patched.push(p);
      return { ...SIGNED, ...p };
    });

    await service.update(db, { id: "c1", patch: { notice_days: 30, probation_months: 3 }, actor: {} });

    expect(patched[0]).toMatchObject({ notice_days: 30, probation_months: 3 });
    // …and the watched date is derived, so an old contract becomes visible to
    // the probation warning the moment somebody types the months in.
    expect(patched[0].probation_ends_on).toBe("2024-06-01");
  });

  it("refuses to rewrite the wording of a signed contract", async () => {
    // Changing signed wording is rewriting history: a renewal supersedes it,
    // an amendment varies it.
    jest.spyOn(repo, "findById").mockResolvedValue(SIGNED);
    jest.spyOn(repo, "update").mockResolvedValue(SIGNED);

    await expect(
      service.update(db, { id: "c1", patch: { body_md: "## Parties\n\nSomething else entirely." }, actor: {} }),
    ).rejects.toMatchObject({ code: "CONTRACT_TEXT_FROZEN", status: 422 });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("refuses to change the clauses or the typed values once issued (14830)", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...SIGNED, status: "ISSUED", fields: { duties: "- A." }, clauses: [] });
    jest.spyOn(repo, "update").mockResolvedValue(SIGNED);
    await expect(
      service.update(db, { id: "c1", patch: { fields: { duties: "- B." } }, actor: {} }),
    ).rejects.toMatchObject({ code: "CONTRACT_TEXT_FROZEN" });
    await expect(
      service.update(db, { id: "c1", patch: { clauses: [{ key: "x", title: "X", body: "Y" }] }, actor: {} }),
    ).rejects.toMatchObject({ code: "CONTRACT_TEXT_FROZEN" });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("counts a probation in days, and clears the months when it does", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...SIGNED, probation_months: 3 });
    const patched = [];
    jest.spyOn(repo, "update").mockImplementation(async (_c, id, p) => {
      patched.push(p);
      return SIGNED;
    });
    await service.update(db, { id: "c1", patch: { probation_days: 90 }, actor: {} });
    expect(patched[0]).toMatchObject({ probation_days: 90, probation_months: null, probation_ends_on: "2024-05-30" });
  });

  it("does not refuse a patch that merely resends the same wording", async () => {
    // A form that posts every field it holds must not be rejected for sending
    // back what is already stored.
    jest.spyOn(repo, "findById").mockResolvedValue(SIGNED);
    jest.spyOn(repo, "update").mockResolvedValue(SIGNED);

    await service.update(db, { id: "c1", patch: { body_md: SIGNED.body_md, notice_days: 30 }, actor: {} });
    expect(repo.update).toHaveBeenCalled();
  });

  it("still lets a draft be edited freely", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...SIGNED, status: "DRAFT" });
    jest.spyOn(repo, "update").mockResolvedValue({ ...SIGNED, status: "DRAFT" });

    await service.update(db, { id: "c1", patch: { body_md: "## New wording" }, actor: {} });
    expect(repo.update).toHaveBeenCalled();
  });

  it("clears the probation date when the months are removed", async () => {
    jest.spyOn(repo, "findById").mockResolvedValue({ ...SIGNED, probation_months: 3, probation_ends_on: "2024-06-01" });
    const patched = [];
    jest.spyOn(repo, "update").mockImplementation(async (_c, id, p) => {
      patched.push(p);
      return SIGNED;
    });

    await service.update(db, { id: "c1", patch: { probation_months: null }, actor: {} });
    // Left standing, the watcher would go on warning about a probation nobody
    // is serving.
    expect(patched[0].probation_ends_on).toBeNull();
  });
});

describe("when probation ends", () => {
  it("counts whole months from the start date", () => {
    expect(addMonths("2026-09-01", 3)).toBe("2026-12-01");
    expect(addMonths("2026-08-16", 6)).toBe("2027-02-16");
  });

  it("clamps to the end of a shorter month", () => {
    // 31 January + 1 month is 28 February, not 3 March — which is what a naive
    // date roll produces, and it would put the probation deadline after the
    // date the employer actually had to act by.
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
  });

  it("returns null when there is nothing to count from", () => {
    expect(addMonths(null, 3)).toBeNull();
    expect(addMonths("2026-09-01", 0)).toBeNull();
    expect(addMonths("not-a-date", 3)).toBeNull();
  });

  it("reads days and months the same way: the anniversary of the start", () => {
    expect(probationEnd("2026-08-16", { months: 3 })).toBe("2026-11-16");
    expect(probationEnd("2026-08-16", { days: 92 })).toBe("2026-11-16");
    expect(probationEnd("2026-08-16", {})).toBeNull();
    expect(probationEnd(null, { days: 90 })).toBeNull();
  });
});
