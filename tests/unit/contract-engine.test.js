"use strict";
/**
 * The contracts engine (14830): wording, fields, merge, review, and the page
 * they render on.
 *
 * ── WHAT THESE PROTECT ─────────────────────────────────────────────────────
 *
 *   · Every kind settles what Cameroonian law expects it to settle, in ONE
 *     language, and a statutory clause cannot be switched off or lost by a
 *     tenant who saved a template without it.
 *   · A value comes from the most specific place that has it: typed on the
 *     contract, then the employee file, the company, the settings, a default.
 *     And once issued, from the frozen copy alone.
 *   · A blank is never printed as a blank on an issued contract: the review
 *     refuses to issue it.
 *   · French reads as French: « guillemets », a non-breaking space before
 *     the high punctuation, 1er for the first of the month, dates day first.
 *   · The wording only uses what the clause editor can carry, so opening and
 *     saving a contract never loses a line of it.
 */

const lib = require("../../src/modules/hr/hr_contract/library");
const merge = require("../../src/modules/hr/hr_contract/library/merge");
const fields = require("../../src/modules/hr/hr_contract/library/fields");
const engine = require("../../src/modules/hr/hr_contract/hr_contract.engine");
const template = require("../../src/services/documents/templates/employment-contract");
const kit = require("../../src/services/documents/templates/kit");
const { htmlParts } = require("../../src/services/documents/templates/list-text");
const paper = require("../helpers/printed-paper");

const NBSP = " ";

/** A contract row as the database holds it, seeded from the standard. */
function rowOf(kind, lang, extra = {}) {
  const s = lib.seed(kind, lang, null);
  return {
    hr_contract_id: "c-1",
    kind,
    language: lang,
    status: "DRAFT",
    doc_number: "CTR-2026-0007",
    job_title: "Sales Representative",
    gross_salary: 250000,
    salary_currency: "XAF",
    effective_on: "2025-06-16",
    end_on: null,
    place_of_work: "the Company's main office in Douala",
    professional_category: "Category 8, Grade A",
    probation_days: 90,
    notice_days: 30,
    fields: {
      duties: "- Prospecting clients,\n- Negotiating sales,\n- Reporting to the manager.",
      reports_to: "Sales Manager",
      objectives: "- Learning the import workflow,\n- Assisting customs clearance.",
      scope: "- Auditing the warehouse,\n- Training the team.",
      school_name: "Example Business School",
      supervisor: "the Operations Manager",
      termination_reason: "End of the fixed term.",
    },
    clauses: s.clauses.map(engine.stored),
    acceptance: s.acceptance,
    ...extra,
  };
}

/** What a contract's fields read from, without a database. */
function ctxOf(row, extra = {}) {
  return {
    contract: row,
    employee: {
      full_name: "Ada MBARGA",
      date_of_birth: "1990-03-12",
      place_of_birth: "Edea",
      nationality: "CM",
      residence_address: "Deido",
      residence_city: "Douala",
      id_document_type: "CNI",
      id_document_number: "101417328",
      marital_status: "SINGLE",
      dependent_children: 0,
      gender: "FEMALE",
      phone_mobile: "694 00 00 00",
      email: "ada@example.com",
      cnps_number: "CM-1234567",
      job_title: "Clerk",
    },
    entity: {
      entity_id: "e-1",
      legal_name: "EXEMPLE LOGISTIQUE SARL",
      legal_form: "a private limited company",
      rccm: "RC/DLA/2019/B/1234",
      niu: "M0123456789A",
      address: "12 rue de l'Exemple, Douala",
      // From Registrations (kind CNPS) and the registered office (EMP-03).
      cnps: "123-4567890-A",
      registered_city: "Douala",
    },
    representative: { full_name: "Paul ESSOMBA", title: "Managing Director" },
    config: { collective_agreement: null, weekly_hours: null, leave_days_per_month: null },
    amended: null,
    entityId: "e-1",
    today: "2026-12-03",
    issued_on: null,
    currency: "XAF",
    ...extra,
  };
}

const composeOf = (kind, lang, extra = {}, ctxExtra = {}, mode = "final") => {
  const row = rowOf(kind, lang, extra);
  return engine.compose(ctxOf(row, ctxExtra), row, { mode });
};
const textOf = (composed) => lib.toBodyMd(composed.doc);

describe("the wording each kind starts from", () => {
  it("settles every subject a Cameroonian employment contract has to settle", () => {
    const keys = lib.standard("EMPLOYMENT", "en").clauses.map((c) => c.key);
    for (const k of ["employment", "probation", "functions", "remuneration", "hours", "leave", "notice", "termination", "applicable_law", "disputes", "personal_data"]) {
      expect(keys).toContain(k);
    }
  });

  it("gives every kind the same clauses in both languages, in the same order", () => {
    for (const kind of lib.DRAFTABLE) {
      const en = lib.standard(kind, "en").clauses.map((c) => c.key);
      const fr = lib.standard(kind, "fr").clauses.map((c) => c.key);
      expect(fr).toEqual(en);
    }
  });

  it("governs an employment contract by Cameroonian law, never French law", () => {
    const text = textOf(composeOf("EMPLOYMENT", "en"));
    expect(text).toMatch(/Cameroon/);
    expect(text).not.toMatch(/French law/i);
    const fr = textOf(composeOf("EMPLOYMENT", "fr"));
    expect(fr).not.toMatch(/droit français/i);
  });

  it("sends a dispute to the labour inspector before any court", () => {
    const art = composeOf("EMPLOYMENT", "en").doc.articles.find((a) => a.key === "disputes");
    expect(art.markdown).toMatch(/Labour Inspector/i);
  });

  it("titles an employment contract by its term", () => {
    expect(composeOf("EMPLOYMENT", "en").doc.title).toBe("Permanent Employment Contract");
    expect(composeOf("EMPLOYMENT", "en", { end_on: "2026-06-15" }).doc.title).toBe("Fixed-Term Employment Contract");
    expect(composeOf("EMPLOYMENT", "fr", { end_on: "2026-06-15" }).doc.title).toBe("Contrat de travail à durée déterminée");
  });

  it("prints the fixed-term clause for a fixed term and the indefinite one otherwise", () => {
    const indefinite = composeOf("EMPLOYMENT", "en").doc.articles.map((a) => a.key);
    expect(indefinite).toContain("term");
    expect(indefinite).not.toContain("term_fixed");
    expect(indefinite).toContain("notice");
    const fixed = composeOf("EMPLOYMENT", "en", { end_on: "2026-06-15" }).doc.articles.map((a) => a.key);
    expect(fixed).toContain("term_fixed");
    expect(fixed).not.toContain("term");
    expect(fixed).toContain("early_end");
  });

  it("states a fixed term's length in whole months", () => {
    const art = composeOf("EMPLOYMENT", "en", { end_on: "2026-06-15" }).doc.articles.find((a) => a.key === "term_fixed");
    expect(art.markdown).toMatch(/12\s+months/);
  });

  it("leaves out a clause whose fact is not agreed rather than printing a blank", () => {
    const keys = composeOf("EMPLOYMENT", "en", { probation_days: null, probation_months: null }).doc.articles.map((a) => a.key);
    expect(keys).not.toContain("probation");
  });

  it("numbers the articles in order, with no gaps", () => {
    const arts = composeOf("EMPLOYMENT", "en").doc.articles;
    expect(arts.map((a) => a.number)).toEqual(arts.map((_, i) => i + 1));
  });

  it("writes the salary the way a person reads it", () => {
    const text = textOf(composeOf("EMPLOYMENT", "en"));
    expect(text).toMatch(/250\s000\s+XAF/);
    expect(text).toMatch(/two hundred fifty thousand CFA francs/i);
  });
});

describe("a tenant's own wording", () => {
  it("cannot switch a statutory clause off, or lose it by leaving it out", () => {
    const std = lib.standard("EMPLOYMENT", "en").clauses;
    const tampered = std
      .filter((c) => c.key !== "leave")
      .map((c) => (c.key === "notice" ? { ...c, enabled: false, statutory: false } : c));
    const out = lib.normalise(tampered, "EMPLOYMENT", "en");
    expect(out.map((c) => c.key)).toContain("leave");
    const notice = out.find((c) => c.key === "notice");
    expect(notice.statutory).toBe(true);
    expect(notice.enabled).not.toBe(false);
  });

  it("keeps a tenant's own extra clause, flagged as theirs", () => {
    const std = lib.standard("EMPLOYMENT", "en").clauses;
    const out = lib.normalise([...std, { key: "company_car", title: "Company Car", body: "A car is provided." }], "EMPLOYMENT", "en");
    const car = out.find((c) => c.key === "company_car");
    expect(car).toBeTruthy();
    expect(car.custom).toBe(true);
  });

  it("flags a reworded statutory clause for review", () => {
    const clauses = lib.standard("EMPLOYMENT", "en").clauses.map((c) => (c.key === "leave" ? { ...c, body: "No leave." } : c));
    const composed = composeOf("EMPLOYMENT", "en", { clauses: clauses.map(engine.stored) });
    expect(composed.review.map((r) => r.code)).toContain("statutory_changed");
  });

  it("names a token the catalog does not know", () => {
    const clauses = [...lib.standard("EMPLOYMENT", "en").clauses, { key: "extra", title: "Extra", body: "Paid in {shoe_size}." }];
    const composed = composeOf("EMPLOYMENT", "en", { clauses: clauses.map(engine.stored) });
    const unknown = composed.review.find((r) => r.code === "unknown_field");
    expect(unknown).toBeTruthy();
    expect(unknown.level).toBe("error");
  });
});

describe("where a value comes from", () => {
  it("takes what was typed on the contract over the employee file", () => {
    const row = rowOf("EMPLOYMENT", "en", { fields: { employee_name: "Ada M. MBARGA" } });
    const values = fields.resolve(ctxOf(row), "en");
    expect(values.employee_name.text).toBe("Ada M. MBARGA");
    expect(values.employee_name.source).toBe("contract");
  });

  it("reads the employee file, the company and the settings when nothing was typed", () => {
    const values = fields.resolve(ctxOf(rowOf("EMPLOYMENT", "en")), "en");
    expect(values.employee_name).toMatchObject({ text: "Ada MBARGA", source: "employee" });
    expect(values.company_name).toMatchObject({ text: "EXEMPLE LOGISTIQUE SARL", source: "company" });
    expect(values.company_cnps).toMatchObject({ text: "123-4567890-A", source: "company" });
    expect(values.signing_place).toMatchObject({ text: "Douala", source: "company" });
    expect(values.weekly_hours.source).toBe("default");
  });

  it("prefers the contract's own column to the employee's current job", () => {
    const values = fields.resolve(ctxOf(rowOf("EMPLOYMENT", "en")), "en");
    expect(values.job_title.text).toBe("Sales Representative");
  });

  it("reads only the frozen copy once the contract is issued", () => {
    const row = rowOf("EMPLOYMENT", "en");
    const frozen = { ...row, status: "ISSUED", fields_frozen_at: "2026-11-01T09:00:00Z", fields: { ...row.fields, employee_name: "Ada MBARGA", residence: "Deido, Douala" } };
    const moved = ctxOf(frozen, { employee: { ...ctxOf(row).employee, full_name: "Ada NEWNAME", residence_address: "Bonapriso" } });
    const values = fields.resolve(moved, "en");
    expect(values.employee_name.text).toBe("Ada MBARGA");
    expect(values.residence.text).toBe("Deido, Douala");
  });

  it("prints the country in words, in the contract's language (PEO-42)", () => {
    const office = { address_type: "REGISTERED", is_active: true, line1: "Bali", city: "Douala", region: "Littoral", country_code: "CM" };
    const entity = { ...ctxOf({}).entity, address: "Bali, Douala, Littoral, CM", registered_office: office };
    const printed = (lang) => fields.resolve(ctxOf(rowOf("EMPLOYMENT", lang), { entity }), lang).company_address.text;
    expect(printed("en")).toBe("Bali, Douala, Littoral, Cameroon");
    expect(printed("fr")).toBe("Bali, Douala, Littoral, Cameroun");
  });

  it("numbers an identity document the way each language does (PEO-42)", () => {
    const printed = (lang) => fields.resolve(ctxOf(rowOf("EMPLOYMENT", lang)), lang).id_number.text;
    expect(printed("en")).toBe(`National ID card No.${NBSP}101417328`);
    expect(printed("fr")).toBe(`CNI n°${NBSP}101417328`);
  });

  it("names a paper recorded as Other in words, never by its code", () => {
    const row = rowOf("EMPLOYMENT", "en");
    const ctx = ctxOf(row, { employee: { ...ctxOf(row).employee, id_document_type: "OTHER" } });
    expect(fields.resolve(ctx, "en").id_number.text).toBe(`Identity document No.${NBSP}101417328`);
    expect(fields.resolve(ctx, "fr").id_number.text).toBe(`Pièce d'identité n°${NBSP}101417328`);
  });

  it("has every field's name in the screen's dictionary, so what is missing is said in French too", () => {
    const { readDictionary, frenchOf } = require("../../scripts/french/dictionary");
    const french = frenchOf(readDictionary());
    expect(fields.FIELDS.map((f) => f.label.en).filter((name) => !french.has(name))).toEqual([]);
  });

  it("masks a bank account down to its last digits", () => {
    const row = rowOf("EMPLOYMENT", "en");
    const ctx = ctxOf(row, { employee: { ...ctxOf(row).employee, bank_block: { account_number: "10005000123456789" } } });
    const values = fields.resolve(ctx, "en");
    if (values.bank_account && values.bank_account.text) {
      expect(values.bank_account.text).not.toContain("10005000123456789");
    }
  });
});

describe("French reads as French", () => {
  it("writes the first of the month as 1er, with the day first", () => {
    expect(fields.longDate("2025-06-01", "fr")).toBe(`1er${NBSP}juin${NBSP}2025`);
    expect(fields.longDate("2025-06-16", "en").replace(/\u00a0/g, " ")).toBe("16 June 2025");
  });

  it("groups thousands with a non-breaking space in both languages, like every other paper", () => {
    expect(fields.grouped(250000, "fr")).toBe(`250${NBSP}000`);
    expect(fields.grouped(250000, "en")).toBe(`250${NBSP}000`);
    expect(fields.grouped(1250.5, "fr")).toBe(`1${NBSP}250,50`);
    expect(fields.grouped(1250.5, "en")).toBe(`1${NBSP}250.50`);
  });

  it("puts a non-breaking space before the high punctuation and inside guillemets", () => {
    expect(merge.frenchSpacing("Article : « Salarié »")).toBe(`Article${NBSP}: «${NBSP}Salarié${NBSP}»`);
  });

  it("writes every article of a French contract in French", () => {
    const text = textOf(composeOf("EMPLOYMENT", "fr"));
    expect(text).toMatch(/Salarié/);
    expect(text).not.toMatch(/\bthe Employee\b/);
    expect(text).not.toMatch(/\bshall\b/);
  });

  it("never prints a date month first", () => {
    for (const lang of ["en", "fr"]) {
      const text = textOf(composeOf("EMPLOYMENT", lang, { end_on: "2026-06-15" }));
      expect(text).not.toMatch(/\b0?6\/1[56]\/20\d\d\b/);
      expect(text).not.toMatch(/\bJune 1[56], 20\d\d\b/);
    }
  });
});

describe("the review", () => {
  const codes = (composed) => composed.review.map((r) => r.code);

  it("catches a fixed term over the legal maximum", () => {
    expect(codes(composeOf("EMPLOYMENT", "en", { end_on: "2046-06-15" }))).toContain("fixed_term_too_long");
  });

  it("catches an end before the start", () => {
    expect(codes(composeOf("EMPLOYMENT", "en", { end_on: "2025-01-01" }))).toContain("end_before_start");
  });

  it("catches a probation over the ceiling", () => {
    expect(codes(composeOf("EMPLOYMENT", "en", { probation_days: null, probation_months: 12 }))).toContain("probation_too_long");
  });

  it("refuses to issue a contract with a required field missing", () => {
    const composed = composeOf("EMPLOYMENT", "en", { gross_salary: null });
    const missing = composed.review.find((r) => r.code === "missing_field" && r.field === "gross_salary");
    expect(missing).toBeTruthy();
    expect(lib.blocking(composed.review).length).toBeGreaterThan(0);
  });

  it("warns when a consultancy agreement reads like employment", () => {
    const composed = composeOf("CONSULTANCY", "en", { fields: { scope: "- Work 40 hours a week under the authority of the manager." } });
    expect(codes(composed)).toContain("consultant_like_employee");
  });

  it("has no error for a complete contract", () => {
    expect(lib.blocking(composeOf("EMPLOYMENT", "en").review)).toEqual([]);
  });
});

describe("blanks in the editor's preview", () => {
  it("shows a missing value as the field it waits for, and nothing in the final text", () => {
    const draft = composeOf("EMPLOYMENT", "en", { gross_salary: null }, {}, "draft");
    const html = draft.doc.articles.map((a) => a.html).join("");
    expect(html).toMatch(/class="fill"[^>]*data-field="gross_salary"/);
    const final = composeOf("EMPLOYMENT", "en", { gross_salary: null });
    expect(final.doc.articles.map((a) => a.html).join("")).not.toMatch(/data-field/);
  });

  it("escapes what was typed before it reaches the page", () => {
    const composed = composeOf("EMPLOYMENT", "en", { job_title: "<script>alert(1)</script>" });
    const html = composed.doc.articles.map((a) => a.html).join("");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("the grammar the clause editor has to carry", () => {
  /*
   * Each clause is edited in a rich text editor whose model covers one
   * grammar: paragraph, bullet list, ordered list, bold, italic, a hard break
   * (client/src/lib/contract-md.ts). A construct the library writes and the
   * editor cannot represent is text that vanishes the first time someone
   * opens a clause and saves it.
   */
  const FORBIDDEN = [
    [/^\s{0,3}\|/m, "a table row"],
    [/^\s{0,3}```/m, "a fenced code block"],
    [/^\s{0,3}>/m, "a block quote"],
    [/^\s{0,3}(?:[-*_]\s*){3,}$/m, "a horizontal rule"],
    [/!\[[^\]]*\]\(/, "an image"],
    [/\[[^\]]+\]\([^)]+\)/, "a link"],
    [/^#{1,6}\s/m, "a heading inside a clause"],
    [/~~/, "strikethrough"],
    [/`[^`]+`/, "inline code"],
  ];

  it("emits nothing the editor cannot represent, for any kind or language", () => {
    const offences = [];
    for (const kind of lib.DRAFTABLE) {
      for (const lang of ["en", "fr"]) {
        const std = lib.standard(kind, lang);
        for (const c of std.clauses) {
          for (const [pattern, what] of FORBIDDEN) {
            if (pattern.test(c.body) || pattern.test(c.title)) offences.push(`${kind}/${lang}/${c.key}: ${what}`);
          }
          if (/\n{3,}/.test(c.body) || c.body !== c.body.trim()) offences.push(`${kind}/${lang}/${c.key}: spacing`);
        }
      }
    }
    expect(offences).toEqual([]);
  });

  it("uses only tokens the catalog knows", () => {
    const known = new Set(lib.catalog().map((f) => f.key));
    const unknown = [];
    for (const kind of lib.DRAFTABLE) {
      for (const lang of ["en", "fr"]) {
        const std = lib.standard(kind, lang);
        for (const c of std.clauses) {
          for (const t of [...merge.tokens(c.body), ...merge.tokens(c.title)]) if (!known.has(t)) unknown.push(`${kind}/${lang}/${c.key}: {${t}}`);
        }
      }
    }
    expect(unknown).toEqual([]);
  });

  it("contains no em dash and no double dash, in either language", () => {
    for (const kind of lib.DRAFTABLE) {
      for (const lang of ["en", "fr"]) {
        const std = lib.standard(kind, lang);
        const all = std.clauses.map((c) => `${c.title}\n${c.body}`).join("\n") + (std.acceptance || "");
        expect(all).not.toMatch(/—|–| -- /);
      }
    }
  });
});

describe("freezing at issue", () => {
  const repo = require("../../src/modules/hr/hr_contract/hr_contract.repo");
  afterEach(() => jest.restoreAllMocks());

  /** The settings read is the only SQL left once the repo is faked. */
  const db = {
    query: async () => ({ rows: [
      { key: "employer", value: { cnps_number: "123-4567890-A" } },
      { key: "signing_place", value: "Douala" },
    ] }),
  };

  function stubContext(row) {
    const ctx = ctxOf(row);
    jest.spyOn(repo, "employeeFacts").mockResolvedValue({ ...ctx.employee, entity_id: "e-1" });
    jest.spyOn(repo, "entityFacts").mockResolvedValue(ctx.entity);
    jest.spyOn(repo, "representative").mockResolvedValue(ctx.representative);
  }

  it("snapshots every value and the merged text", async () => {
    const row = rowOf("EMPLOYMENT", "en", { employee_id: "emp-1" });
    stubContext(row);
    const out = await engine.freeze(db, row);
    expect(out.fields.employee_name).toBe("Ada MBARGA");
    expect(out.fields.company_name).toBe("EXEMPLE LOGISTIQUE SARL");
    expect(out.fields.contract_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(out.fields_frozen_at).toBeTruthy();
    expect(out.body_md).toMatch(/^## /m);
    expect(out.body_md).toMatch(/250\s000\s+XAF/);
    expect(out.title).toBe("Permanent Employment Contract");
  });

  /*
   * English contracts grouped their amounts with commas until 26/12/2026, and
   * the wording is merged again at every print and every check of a signature.
   * Read with a space, each one already signed looked altered since.
   */
  describe("a contract issued before its figures were spaced", () => {
    const canonical = require("../../src/services/signatures/canonical");
    const { statusOf } = require("../../src/modules/vault/document_signature/document_signature.service");
    const sha256 = (words) => require("crypto").createHash("sha256").update(words, "utf8").digest("hex");
    const commas = (words) => words.replace(new RegExp(`(\\d)${NBSP}(?=\\d{3})`, "g"), "$1,");

    /** What the record holds, what the page is given, and the page. `then`: as it was issued with commas. */
    async function issued(lang, { then }) {
      const row = rowOf("EMPLOYMENT", lang, { employee_id: "emp-1", gross_salary: 1250000 });
      stubContext(row);
      const frozen = await engine.freeze(db, row);
      const contract = { ...row, ...frozen, status: "ISSUED" };
      if (then) {
        delete contract.fields[fields.SPACED];
        if (lang === "en") contract.body_md = commas(contract.body_md);
      }
      jest.spyOn(repo, "findById").mockResolvedValue(contract);
      const { data, composed } = await engine.documentData(db, contract.hr_contract_id);
      const signedWords = sha256(`${contract.body_md}\n\n${composed.doc.acceptance.replace(/<[^>]+>/g, "")}`);
      const signature = { doc_type: "EMPLOYMENT_CONTRACT", payload_version: 2, content_hash: canonical.hash("EMPLOYMENT_CONTRACT", { ...data, text_sha256: signedWords }, 2) };
      const page = paper.text(template.build(data, { ...kit.defaults(), language: lang }, { legal_name: "EXEMPLE LOGISTIQUE SARL" }, null));
      return { contract, data, signature, page };
    }

    it("keeps its comma on paper, and the signature given on it still verifies", async () => {
      const { contract, data, signature, page } = await issued("en", { then: true });
      expect(contract.body_md).toMatch(/1,250,000/);
      expect(page).toMatch(/1,250,000\s+XAF/);
      expect(page).not.toMatch(/1\s250\s000/);
      expect(statusOf(signature, data)).toBe("VALID");
      // The same check still sees a change: the pay, or one word of the text.
      expect(statusOf(signature, { ...data, text_sha256: sha256("another wording") })).toBe("AMENDED");
    });

    it.each([["en", false], ["fr", false], ["fr", true]])("one in %s reads with a space and verifies (issued before: %s)", async (lang, then) => {
      const { data, signature, page } = await issued(lang, { then });
      expect(page).toMatch(/1\s250\s000/);
      expect(page).not.toMatch(/1,250/);
      expect(statusOf(signature, data)).toBe("VALID");
    });

    it("a draft takes the space, whatever it holds", () => {
      const draft = rowOf("EMPLOYMENT", "en", { gross_salary: 1250000 });
      expect(textOf(engine.compose(ctxOf(draft), draft, { mode: "final" }))).toMatch(/1\s250\s000/);
    });
  });

  it("refuses while the review has an error", async () => {
    const row = rowOf("EMPLOYMENT", "en", { employee_id: "emp-1", gross_salary: null });
    stubContext(row);
    await expect(engine.freeze(db, row)).rejects.toMatchObject({ code: "CONTRACT_INCOMPLETE", status: 422 });
  });
});

describe("the page it prints on", () => {
  const ENDS = { INTERNSHIP: { end_on: "2025-12-15" }, TERMINATION: { end_on: "2025-12-15" } };
  const SIGNED = [
    { reasonCode: "AGREED", party: "INTERNAL", signerName: "Paul ESSOMBA", reason: "Agreed" },
    { reasonCode: "READ_APPROVED", party: "EXTERNAL", signerName: "Ada MBARGA", reason: "Read and approved" },
  ];
  /** A contract as the page is given it, and as it prints. */
  const composed = (kind, lang, mode = "final") => engine.compose(ctxOf(rowOf(kind, lang, ENDS[kind])), rowOf(kind, lang, ENDS[kind]), { mode });
  const build = (kind, lang, { seals = [], mode = "final" } = {}) => {
    const data = { ...engine.templateData(composed(kind, lang, mode), rowOf(kind, lang, ENDS[kind]), mode), seals };
    return template.build(data, { ...kit.defaults(), language: lang }, { legal_name: "EXEMPLE LOGISTIQUE SARL" }, null);
  };
  const pages = (html) => html.split('<div class="sheet"').slice(1);
  const EVERY = lib.DRAFTABLE.flatMap((kind) => ["en", "fr"].map((lang) => [kind, lang]));

  it("prints the parties, every article and both signature boxes", () => {
    const html = build("EMPLOYMENT", "en");
    expect(html).toContain("Permanent Employment Contract");
    expect(paper.box(html, "Employee")).toBe("Ada MBARGA");
    expect(html).toContain("Article 1<");
    expect(paper.signers(html)).toEqual(["For the Company", "The Employee"]);
    expect(html).toContain("Read and approved");
  });

  it.each(EVERY)("%s in %s: not one word of it is lost, and the order is the contract's", (kind, lang) => {
    const { doc } = composed(kind, lang);
    const said = paper.text(build(kind, lang));
    let at = 0;
    for (const words of doc.articles.flatMap((a) => [a.title, ...htmlParts(a.html)]).filter(Boolean).map(paper.text)) {
      const found = said.indexOf(words, at);
      expect([words, found >= 0]).toEqual([words, true]);
      at = found + words.length;
    }
    if (doc.acceptance) expect(said).toContain(paper.text(doc.acceptance));
  });

  it("prints one language only", () => {
    const fr = build("EMPLOYMENT", "fr");
    expect(fr).toContain("Pour la Société");
    expect(fr).not.toContain("For the Company");
  });

  it.each([["en", "Page", "Initials"], ["fr", "Page", "Paraphes"]])("every page of a contract names it, says which page it is and has both parties' initials (%s)", (lang, word, initials) => {
    const sheets = pages(build("EMPLOYMENT", lang));
    expect(sheets.length).toBeGreaterThan(1);
    sheets.forEach((page, i) => {
      const said = paper.text(page);
      expect(said).toContain("CTR-2026-0007");
      expect(said).toContain(`${word} ${i + 1} / ${sheets.length}`);
      expect(said).toContain(initials);
      expect(page.match(/<i><\/i>/g)).toHaveLength(2);
    });
    expect(build("OFFER_LETTER", lang)).not.toContain(initials);
  });

  it.each([
    ["AMENDMENT", 1], ["OFFER_LETTER", 1], ["TERMINATION", 1], ["CONFIRMATION", 1], ["INTERNSHIP", 2], ["CONSULTANCY", 2], ["EMPLOYMENT", 4],
  ])("%s takes %i page(s) at most, signed or not, in both languages", (kind, most) => {
    for (const lang of ["en", "fr"]) {
      for (const seals of [[], SIGNED]) expect([lang, seals.length, pages(build(kind, lang, { seals })).length <= most]).toEqual([lang, seals.length, true]);
    }
  });

  it("an amendment that changes the salary, the job, the grade, the place and the working days is still one page", () => {
    const CHANGES = {
      en: { gross_salary: 320000, job_title: "Senior Sales Representative", place_of_work: "the Company's office in Kribi", professional_category: "Category 9, Grade B", fields: { other_changes: "- **Working days**: Monday to Friday,\n- **Phone allowance**: 15 000 XAF a month" } },
      fr: { gross_salary: 320000, job_title: "Chargée de clientèle principale", place_of_work: "l'agence de la Société à Kribi", professional_category: "Catégorie 9, échelon B", fields: { other_changes: "- **Horaires** : du lundi au vendredi,\n- **Prime de téléphone** : 15 000 XAF par mois" } },
    };
    for (const lang of ["en", "fr"]) {
      const row = rowOf("AMENDMENT", lang, CHANGES[lang]);
      const ctx = { ...ctxOf(row), amended: { doc_number: "CTR-2025-0042", effective_on: "2025-06-16", signed_on: "2025-06-10", job_title: "Clerk", gross_salary: 250000, place_of_work: "Douala", professional_category: "Category 7, Grade B", notice_days: 30, probation_days: null } };
      for (const seals of [[], SIGNED]) {
        const html = template.build({ ...engine.templateData(engine.compose(ctx, row, { mode: "final" }), row, "final"), seals }, { ...kit.defaults(), language: lang }, { legal_name: "EXEMPLE LOGISTIQUE SARL" }, null);
        const page = paper.text(html);
        for (const said of [/320\s000\sXAF/, /250\s000\sXAF/, /15\s000\sXAF/, /Kribi/]) expect(page).toMatch(said);
        expect(html).toMatch(lang === "fr" ? /Salaire mensuel brut<\/\w+>\u00a0: 320/ : /Gross monthly salary<\/\w+>: 320/);
        expect([lang, seals.length, pages(html).length]).toEqual([lang, seals.length, 1]);
      }
    }
  });

  it.each(EVERY)("%s in %s: a signature is never on a page without the words it signs", (kind, lang) => {
    for (const seals of [[], SIGNED]) {
      const last = pages(build(kind, lang, { seals })).pop();
      const boxes = last.indexOf('<div class="strip">');
      const above = last.slice(0, boxes).split('<div class="s-tx"').slice(1).join("");
      expect(boxes).toBeGreaterThan(0);
      expect(above.split('<div class="ln').length - 1).toBeGreaterThanOrEqual(3);
    }
  });

  it("the person's box opens with what they declare, and asks for the handwritten words only until they have signed", () => {
    const person = (html) => paper.text(html.split('<div class="strip">')[1].split("The Employee")[1]);
    expect(person(build("EMPLOYMENT", "en"))).toMatch(/^I, the undersigned Ada MBARGA.*handwritten words “Read and approved”/);
    const signed = person(build("EMPLOYMENT", "en", { seals: SIGNED }));
    expect(signed).toMatch(/^I, the undersigned Ada MBARGA/);
    expect(signed).not.toContain("handwritten");
  });

  it("a value the editor can click on keeps its mark, whatever page it lands on", () => {
    const marks = (html) => new Set([...html.matchAll(/data-field="([^"]+)"/g)].map((m) => m[1]));
    for (const kind of lib.DRAFTABLE) {
      const { doc } = composed(kind, "en", "draft");
      const printed = marks(build(kind, "en", { mode: "draft" }));
      for (const field of marks([...doc.articles.map((a) => a.title + a.html), doc.acceptance].join(""))) expect([kind, field, printed.has(field)]).toEqual([kind, field, true]);
    }
  });

  it("puts the employee's seal in their own box and the Company's in its box", () => {
    expect(template.isPersonSeal({ reasonCode: "READ_APPROVED" })).toBe(true);
    expect(template.isPersonSeal({ reasonCode: "AGREED", party: "INTERNAL" })).toBe(false);
    expect(template.isPersonSeal({ reasonCode: "SIGNED", party: "EXTERNAL" })).toBe(true);
  });

  it.each(EVERY)("%s in %s: contains no em dash anywhere a reader sees", (kind, lang) => {
    expect(paper.text(build(kind, lang))).not.toMatch(/—/);
  });
});

describe("the example a wording is previewed with", () => {
  /** A company with nothing entered yet: every fact printed is the example's own. */
  const nobody = { query: async () => ({ rows: [] }) };
  const said = async (kind, language) => {
    const s = lib.seed(kind, language, null);
    const { data } = await engine.templatePreviewData(nobody, { kind, language, clauses: s.clauses, acceptance: s.acceptance });
    return paper.text(template.build(data, { ...kit.defaults(), language }, { legal_name: "Exemple Logistique SARL" }));
  };

  it.each(lib.DRAFTABLE)("%s: in the language of the wording, never half in the other", async (kind) => {
    expect(await said(kind, "fr")).not.toMatch(/Supervisor|Intern\b|Operations|head office|Category|Grade/);
    expect(await said(kind, "en")).not.toMatch(/Chef de quai|Stagiaire|Responsable|siège|Catégorie|échelon/);
  });
});

describe("company facts per entity (EMP-02, EMP-03)", () => {
  it("names where a missing company fact is entered", () => {
    const row = rowOf("EMPLOYMENT", "en");
    const bare = ctxOf(row, { entity: { entity_id: "e-1", legal_name: "Example SARL", legal_form: "SARL" } });
    const { review } = engine.compose(bare, row);
    const byField = Object.fromEntries(review.filter((r) => r.fix).map((r) => [r.field, r.fix]));
    expect(byField.company_cnps).toEqual({ entity_id: "e-1", tab: "Identity & registrations" });
    expect(review.find((r) => r.code === "no_employer_cnps").message).toMatch(/Registrations/);
    expect(review.find((r) => r.code === "no_employer_cnps").message).not.toMatch(/Configure/);
  });

  it("reads each entity's own collective agreement, else the company-wide one saved before", () => {
    const value = { en: "Old agreement", fr: "Ancienne convention", by_entity: { "e-2": { en: "Commerce agreement", fr: "Convention du commerce" } } };
    expect(engine.agreementFor(value, "e-2")).toEqual({ en: "Commerce agreement", fr: "Convention du commerce" });
    expect(engine.agreementFor(value, "e-1")).toEqual({ en: "Old agreement", fr: "Ancienne convention" });
    expect(engine.agreementFor({ by_entity: {} }, "e-1")).toBeNull();
    expect(engine.agreementFor(null, "e-1")).toBeNull();
    expect(engine.tenantConfig({ collective_agreement: value }, "e-2").collective_agreement.en).toBe("Commerce agreement");
  });
});

