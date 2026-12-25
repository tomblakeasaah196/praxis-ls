/**
 * Client and supplier bulk import (D7, 14/12/2026): the template, the
 * preview's decisions and the commit.
 *
 * What these pin, in the owner's words when the four questions were answered:
 * a row that is already a client is MATCHED with the forms' own duplicate
 * check, not duplicated; a strong match (same tax ID, identical name) is
 * automatic and a weak one waits for a person; a matched record is filled
 * "only if empty"; suppliers carry documents and one bank account, clients
 * documents only; and a second upload of the same file changes nothing.
 *
 * No DB. buildPlan is pure; the commit runs against a fake connection with the
 * registers' services stubbed, so it pins WHAT is handed to them.
 */
"use strict";

const ExcelJS = require("exceljs");

jest.mock("../../src/modules/master/client_master/client_master.service", () => ({ create: jest.fn(), update: jest.fn() }));
jest.mock("../../src/modules/master/supplier_master/supplier_master.service", () => ({ create: jest.fn(), update: jest.fn() }));
const mockCollectionCreate = jest.fn();
jest.mock("../../src/modules/master/_shared/nested", () => ({
  partyResource: (kind, seg) => ({ create: (c, args) => mockCollectionCreate(kind, seg, args) }),
}));

const importer = require("../../src/modules/master/_shared/party.import");
const { buildPlan, normaliseCell, columnMap } = require("../../src/modules/master/_shared/party.import.rules");
const { columnsFor, rulesFor } = require("../../src/modules/master/_shared/party.import.columns");
const service = require("../../src/modules/master/_shared/party.import.service");
const clientService = require("../../src/modules/master/client_master/client_master.service");
const supplierService = require("../../src/modules/master/supplier_master/supplier_master.service");
const { neutralContext } = require("../../src/services/spreadsheet");

const SLAS = { entity_id: "11111111-1111-4111-8111-111111111111", code: "SLAS", legal_name: "SMART LOGISTICS AND SERVICES LTD", country_code: "CM" };
const OTHER = { entity_id: "11111111-1111-4111-8111-111111111112", code: "SLAG", legal_name: "SMART LOGISTICS GABON", country_code: "GA" };
const SHIPPER = { client_type_id: "33333333-3333-4333-8333-333333333333", code: "SHIPPER", name: "Shipper" };
const AGENT = { supplier_type_id: "33333333-3333-4333-8333-333333333334", code: "AGENT", name: "Agent" };
const LICENCE = { document_type_id: "44444444-4444-4444-8444-444444444441", code: "BUSINESS_LICENSE", name: "Business licence", requires_expiry: false };
const ACF = { document_type_id: "44444444-4444-4444-8444-444444444442", code: "FISCAL_COMPLIANCE", name: "Attestation of Fiscal Compliance", requires_expiry: true };
const COUNTRIES = [{ code: "CM", name: "Cameroon" }, { code: "GA", name: "Gabon" }, { code: "FR", name: "France" }];
// Phone is required by default (13900); these tests set the policy explicitly.
const NO_POLICY = [{ field_key: "name", is_required: true, is_visible: true }];
const LOOKUPS = { entities: [SLAS], categories: [SHIPPER], countries: COUNTRIES, docTypes: [LICENCE, ACF], config: NO_POLICY };
const SUPPLIER_LOOKUPS = { ...LOOKUPS, categories: [AGENT] };

/** A client on file, in the shape loadExisting returns. */
const acme = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  client_id: "aaaaaaaa-0000-4000-8000-000000000001",
  name: "ACME SHIPPING SARL",
  legal_name: "ACME SHIPPING SARL",
  name_norm: "acme shipping sarl",
  ref: "SLAS-CL-0001",
  registration_status: "ACTIVE",
  entity_id: SLAS.entity_id,
  country_code: "CM",
  niu: "M012345678901A",
  email: "accounts@acme.example",
  phone: null,
  website: null,
  payment_terms_days: 30,
  credit_limit: null,
  is_withholding_agent: false,
  registrations: [{ kind: "NIU", number: "M012345678901A" }],
  has_contact: true,
  has_address: false,
  has_bank: false,
  doc_type_ids: [],
  pending: [],
};
const bolo = { ...acme, id: "aaaaaaaa-0000-4000-8000-000000000002", client_id: "aaaaaaaa-0000-4000-8000-000000000002", name: "BOLO TRANSIT CAMEROUN SARL", legal_name: "BOLO TRANSIT CAMEROUN SARL", name_norm: "bolo transit cameroun sarl", ref: "SLAS-CL-0002", niu: null, registrations: [], email: "hello@bolo.example" };
const EXISTING = [acme, bolo];

const rowsOf = (rows) => rows.map((r, i) => ({ __row: i + 2, ...r }));
const plan = (rows, { kind = "client", existing = EXISTING, lookups = LOOKUPS, decisions } = {}) =>
  buildPlan({ kind, rows: rowsOf(rows), existing, lookups, decisions });
const only = (rows, opts) => plan(rows, opts).rows[0];

/* ── Template ──────────────────────────────────────────────────────────── */

describe("template", () => {
  it.each(["client", "supplier"])("%s: Rules first, the data sheet second, the company's lists last", async (kind) => {
    const buf = await importer.buildTemplate(kind, {
      context: neutralContext(), entities: [SLAS], categories: [kind === "client" ? SHIPPER : AGENT], countries: COUNTRIES, docTypes: [LICENCE],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Rules", kind === "client" ? "Clients" : "Suppliers", "Reference"]);
    const ref = [];
    wb.getWorksheet("Reference").eachRow((row) => row.eachCell((c) => ref.push(String(c.value))));
    for (const v of ["SLAS", kind === "client" ? "SHIPPER" : "AGENT", "Cameroon", "BUSINESS_LICENSE"]) expect(ref).toContain(v);
  });

  it.each(["client", "supplier"])("%s: lists every column in the Rules dictionary", async (kind) => {
    const buf = await importer.buildTemplate(kind, {});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const text = [];
    wb.getWorksheet("Rules").eachRow((row) => row.eachCell((c) => text.push(String(c.value))));
    for (const c of columnsFor(kind)) expect(text).toContain(c.header);
  });

  it("carries bank columns for suppliers only, and No NIU and credit for clients only", () => {
    const keys = (k) => columnsFor(k).map((c) => c.key);
    expect(keys("supplier")).toEqual(expect.arrayContaining(["bank_account", "bank_iban", "payment_methods", "momo_number", "doc1_type"]));
    expect(keys("client")).not.toEqual(expect.arrayContaining(["bank_account"]));
    expect(keys("client")).toEqual(expect.arrayContaining(["no_niu", "credit_limit", "phone", "doc2_type"]));
    expect(keys("supplier")).not.toContain("no_niu");
  });

  it("round-trips, and its sample row is recognised and never loaded", async () => {
    const buf = await importer.buildTemplate("client", {});
    const { rows, unknownHeaders } = await importer.parseUploaded("client", buf);
    expect(unknownHeaders).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0].legal_name).toBe(columnMap("client").get("legal_name").example);
    expect(rows[0].payment_terms_days).toBe(30);
    expect(buildPlan({ kind: "client", rows, existing: [], lookups: LOOKUPS }).rows[0].action).toBe("skip");
  });

  it("reads a header with or without its star, in any case", async () => {
    const csv = "LEGAL NAME,country *,niu\nNew Co SARL,CM,M099999999999Z\n";
    const { rows, unknownHeaders } = await importer.parseUploaded("client", Buffer.from(csv));
    expect(unknownHeaders).toEqual([]);
    expect(rows[0]).toMatchObject({ legal_name: "New Co SARL", country: "CM", niu: "M099999999999Z" });
  });

  it("carries no em dash or double dash in what the company reads", () => {
    for (const kind of ["client", "supplier"]) {
      const copy = JSON.stringify([rulesFor(kind), columnsFor(kind).map((c) => [c.header, c.help, c.example])]);
      expect(copy).not.toMatch(/—|--/);
    }
  });
});

/* ── Cells ─────────────────────────────────────────────────────────────── */

describe("cells", () => {
  const S = columnMap("supplier");
  const C = columnMap("client");
  it("reads Yes and No in English and French", () => {
    expect(normaliseCell(C.get("is_withholding_agent"), "Oui")).toEqual({ value: true });
    expect(normaliseCell(C.get("is_withholding_agent"), "non")).toEqual({ value: false });
    expect(normaliseCell(C.get("is_withholding_agent"), "maybe").error).toMatch(/YES or NO/);
  });
  it("reads several payment methods, legacy spellings included", () => {
    expect(normaliseCell(S.get("payment_methods"), "Bank transfer, momo, BANK")).toEqual({ value: ["BANK", "MOBILE_MONEY"] });
    expect(normaliseCell(S.get("payment_methods"), "barter").error).toMatch(/not one of/);
  });
  it("reads dates day first", () => {
    expect(normaliseCell(S.get("doc1_expires_on"), "03/07/2027")).toEqual({ value: "2027-07-03" });
    expect(normaliseCell(S.get("doc1_expires_on"), "03/07/27").error).toMatch(/dd\/mm\/yyyy/);
  });
  it("never erases: #CLEAR is refused", () => {
    expect(normaliseCell(C.get("email"), "#CLEAR").error).toMatch(/never erases/);
  });
});

/* ── Who is who ────────────────────────────────────────────────────────── */

describe("who is who: the forms' duplicate check", () => {
  it("matches the same NIU automatically, whatever the name", () => {
    const r = only([{ legal_name: "Acme (old name)", niu: "M012345678901A" }]);
    expect(r.party_id).toBe(acme.id);
    expect(r.action).not.toBe("create");
  });

  it("matches an identical name automatically, capitals and spacing ignored", () => {
    const r = only([{ legal_name: "  acme   shipping SARL " }]);
    expect(r.party_id).toBe(acme.id);
  });

  it("holds a weaker likeness for the reviewer instead of guessing", () => {
    // A similar name plus the same email: past the form's threshold, not strong.
    const r = only([{ legal_name: "Bolo Transit Cameroun", email: "hello@bolo.example", country: "CM" }]);
    expect(r.action).toBe("review");
    expect(r.candidates[0]).toMatchObject({ id: bolo.id, name: "BOLO TRANSIT CAMEROUN SARL" });
    expect(r.candidates[0].reasons).toEqual(expect.arrayContaining(["Same email"]));
    expect(r.candidates[0]).not.toHaveProperty("regNumbers");
  });

  it("holds an identical name that carries a different NIU", () => {
    const r = only([{ legal_name: "ACME SHIPPING SARL", niu: "M999999999999Z" }]);
    expect(r.action).toBe("review");
    expect(r.warnings[0]).toMatch(/different NIU/);
    expect(r.warnings[0]).not.toMatch(/M012345678901A/);
  });

  it("never guesses between two strong candidates", () => {
    const twin = { ...bolo, id: "aaaaaaaa-0000-4000-8000-000000000003", name: "ACME SHIPPING SARL", name_norm: "acme shipping sarl" };
    const r = only([{ legal_name: "ACME SHIPPING SARL" }], { existing: [acme, twin] });
    expect(r.action).toBe("review");
    expect(r.candidates.map((c) => c.id).sort()).toEqual([acme.id, twin.id].sort());
  });

  it("creates a row that resembles nobody", () => {
    expect(only([{ legal_name: "Nouvelle Societe SA", country: "CM" }]).action).toBe("create");
  });

  it("applies the reviewer's pick: a record, new, or skip", () => {
    const rows = [{ legal_name: "Bolo Transit Cameroun", email: "hello@bolo.example", website: "bolo.example", country: "CM" }];
    expect(only(rows, { decisions: { 2: bolo.id } })).toMatchObject({ action: "fill", party_id: bolo.id });
    expect(only(rows, { decisions: { 2: "new" } }).action).toBe("create");
    expect(only(rows, { decisions: { 2: "skip" } }).action).toBe("skip");
    expect(only(rows, { decisions: { 2: "aaaaaaaa-0000-4000-8000-00000000dead" } }).errors[0]).toMatch(/no longer exists/);
  });

  it("flags the same company twice in one file, by name or by tax number", () => {
    const p = plan([
      { legal_name: "Nouvelle Societe SA", country: "CM" },
      { legal_name: "NOUVELLE SOCIETE SA", country: "CM" },
      { legal_name: "Other One", niu: "M055555555555B", country: "CM" },
      { legal_name: "Other Two", niu: "m055555555555b", country: "CM" },
    ]);
    expect(p.rows.map((r) => r.action)).toEqual(["blocked", "blocked", "blocked", "blocked"]);
    expect(p.rows[0].errors[0]).toMatch(/rows 2, 3/);
    expect(p.rows[2].errors[0]).toMatch(/rows 4, 5/);
  });
});

/* ── A record on file: only if empty ───────────────────────────────────── */

describe("a record on file is filled only where it is empty", () => {
  it("fills an empty field and keeps a recorded one, reporting the difference", () => {
    const r = only([{ legal_name: "ACME SHIPPING SARL", phone: "+237 677 00 00 00", email: "new@acme.example", payment_terms_days: "60" }]);
    expect(r.action).toBe("fill");
    expect(r.changes.map((c) => c.key)).toEqual(["phone"]);
    expect(r.fill.master).toEqual({ phone: "+237 677 00 00 00" });
    expect(r.kept).toEqual(expect.arrayContaining([
      { key: "email", column: "Email", recorded: "accounts@acme.example", file: "new@acme.example" },
      { key: "payment_terms_days", column: "Payment terms (days)", recorded: 30, file: 60 },
    ]));
  });

  it("treats a recorded No as an answer, not as empty", () => {
    const r = only([{ legal_name: "ACME SHIPPING SARL", is_withholding_agent: "YES" }]);
    expect(r.action).toBe("unchanged");
    expect(r.kept[0]).toMatchObject({ column: "Withholding agent", file: "Yes" });
  });

  it("adds a contact, an address or a document only when the record has none of that kind", () => {
    const r = only([{
      legal_name: "ACME SHIPPING SARL", contact_name: "Someone New", address: "Rue Joss", city: "Douala",
      doc1_type: "BUSINESS_LICENSE", doc1_reference: "RC/DLA/2020/B/1234",
    }], { existing: [{ ...acme, doc_type_ids: [] }] });
    // The record has a contact already: the file's is not added beside it.
    expect(r.fill.contact).toBeNull();
    expect(r.changes.map((c) => c.key)).not.toContain("contact_name");
    expect(r.fill.address).toMatchObject({ line1: "Rue Joss", city: "Douala", type: "REGISTERED", country_code: "CM" });
    expect(r.fill.masterAddress).toEqual({ address: "Rue Joss", city: "Douala" });
    expect(r.fill.documents).toEqual([expect.objectContaining({ document_type_id: LICENCE.document_type_id, physical_ref: "RC/DLA/2020/B/1234" })]);

    const again = only([{ legal_name: "ACME SHIPPING SARL", doc1_type: "BUSINESS_LICENSE" }], { existing: [{ ...acme, doc_type_ids: [LICENCE.document_type_id] }] });
    expect(again.action).toBe("unchanged");
  });

  it("adds an RCCM the record lacks, checked against the country's format", () => {
    expect(only([{ legal_name: "ACME SHIPPING SARL", rccm: "RC/DLA/2019/B/0042" }]).fill.registrations)
      .toEqual([{ country_code: "CM", kind: "RCCM", number: "RC/DLA/2019/B/0042" }]);
    expect(only([{ legal_name: "ACME SHIPPING SARL", rccm: "no" }]).errors[0]).toMatch(/not in the format CM uses/);
  });

  it("leaves to the approval what is already waiting for it", () => {
    const r = only([{ legal_name: "BOLO TRANSIT CAMEROUN SARL", niu: "M077777777777C" }], { existing: [{ ...bolo, pending: ["TAX_REGISTRATION:NIU"] }] });
    expect(r.action).toBe("unchanged");
    expect(r.warnings[0]).toMatch(/waiting for approval/);
  });

  it("does nothing on a second upload of what the first one loaded", () => {
    const row = { legal_name: "Nouvelle Societe SA", country: "CM", phone: "+237 699 11 22 33", contact_name: "MBARGA Paul", doc1_type: "FISCAL_COMPLIANCE", doc1_expires_on: "31/12/2027" };
    expect(only([row]).action).toBe("create");
    // The record the first upload created, as loadExisting reads it back.
    const created = {
      id: "bbbbbbbb-0000-4000-8000-000000000001", name: "Nouvelle Societe SA", legal_name: "Nouvelle Societe SA",
      name_norm: "nouvelle societe sa", country_code: "CM", entity_id: SLAS.entity_id, phone: "+237 699 11 22 33",
      registrations: [], has_contact: true, has_address: false, has_bank: false, doc_type_ids: [ACF.document_type_id], pending: [],
    };
    const second = only([row], { existing: [...EXISTING, created] });
    expect(second).toMatchObject({ action: "unchanged", party_id: created.id });
    expect(second.kept).toEqual([]);
  });
});

/* ── A new record ─────────────────────────────────────────────────────── */

describe("a new record", () => {
  it("takes the only corporate entity, and its country when the row has none", () => {
    const r = only([{ legal_name: "Nouvelle Societe SA" }]);
    expect(r.action).toBe("create");
    expect(r.refs.entity.entity_id).toBe(SLAS.entity_id);
    expect(r.refs.country).toBe("CM");
  });

  it("asks for a country when it cannot tell which", () => {
    const r = only([{ legal_name: "Nouvelle Societe SA" }], { lookups: { ...LOOKUPS, entities: [SLAS, OTHER] } });
    expect(r.errors).toEqual(expect.arrayContaining([expect.stringMatching(/Country is needed/)]));
  });

  it("says so before Load when the company's settings require what the row lacks", () => {
    const r = only([{ legal_name: "Nouvelle Societe SA", country: "CM" }], {
      lookups: { ...LOOKUPS, config: [...NO_POLICY, { field_key: "phone", is_required: true, is_visible: true }] },
    });
    expect(r.action).toBe("blocked");
    expect(r.errors[0]).toMatch(/settings require Phone/);
  });

  it("refuses an unknown reference and a malformed tax number, naming the column", () => {
    const r = only([{ legal_name: "X SA", country: "Atlantis", category: "Nope", niu: "?" }]);
    expect(r.errors).toEqual(expect.arrayContaining([
      expect.stringMatching(/Country "Atlantis"/),
      expect.stringMatching(/Category "Nope"/),
    ]));
    const bad = only([{ legal_name: "X SA", country: "CM", niu: "12" }]);
    expect(bad.errors[0]).toMatch(/NIU "12" is not in the format CM uses/);
  });

  it("names the file's own column when the register refuses the contact's address", () => {
    const r = only([{ legal_name: "Kamga Logistics", country: "CM", contact_name: "Awa Kamga", contact_email: "nom.@kamga.example" }]);
    expect(r.action).toBe("blocked");
    expect(r.errors).toEqual(["Contact email: Enter a valid email address."]);
  });

  it("warns when a tax number the country expects is missing, unless No NIU says there is none", () => {
    expect(only([{ legal_name: "X SA", country: "CM" }]).warnings.join(" ")).toMatch(/No NIU or RCCM/);
    expect(only([{ legal_name: "X SA", country: "CM", no_niu: "YES" }]).warnings.join(" ")).toMatch(/No RCCM/);
    expect(only([{ legal_name: "X SA", country: "CM", no_niu: "YES", niu: "M012345678999A" }]).errors.join(" ")).toMatch(/Keep one/);
  });

  it("needs a type for a document, and an account number or IBAN for a supplier's bank", () => {
    expect(only([{ legal_name: "X SA", country: "CM", doc1_reference: "123" }]).errors).toContain("Document 1 needs a type");
    const s = only([{ legal_name: "X SA", country: "CM", bank_name: "Afriland" }], { kind: "supplier", existing: [], lookups: SUPPLIER_LOOKUPS });
    expect(s.errors).toContain("The bank account needs an Account number (RIB) or an IBAN");
  });
});

/* ── The commit ───────────────────────────────────────────────────────── */

/** A fake tenant connection that answers loadExisting / loadLookups. */
function fakeClient({ kind = "client", parties = [], entities = [SLAS], types = [SHIPPER], docTypes = [LICENCE, ACF], config = NO_POLICY } = {}) {
  return {
    query: jest.fn(async (sql) => {
      const s = String(sql);
      if (s.includes("FROM corporate_entity")) return { rows: entities };
      if (s.includes(`FROM ${kind}_type`)) return { rows: types };
      if (s.includes("FROM country_profile")) return { rows: COUNTRIES };
      if (s.includes("FROM party_document_type")) return { rows: docTypes };
      if (s.includes("FROM party_field_config")) return { rows: config };
      if (s.includes(`FROM ${kind}_master`)) return { rows: parties };
      return { rows: [] };
    }),
  };
}
const csv = (lines) => Buffer.from(lines.join("\n") + "\n");

describe("commit", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCollectionCreate.mockImplementation(async (kind, seg) => ({ [`${seg}_id`]: "child" }));
  });

  it("creates through the register's own service with the form's payload, then adds the documents", async () => {
    clientService.create.mockResolvedValue({ client_id: "new-1", name: "Nouvelle Societe SA", ref: "SLAS-CL-0009" });
    const out = await service.commit(fakeClient(), "client", {
      buffer: csv([
        "Legal name,NIU,RCCM,Contact name,Contact phone,Address,City,Document 1 type,Document 1 reference",
        "Nouvelle Societe SA,M012345678999A,RC/DLA/2021/B/7777,MBARGA Paul,699112233,Rue Joss,Douala,BUSINESS_LICENSE,RC-7777",
      ]),
      actor: { user_id: "u-1" },
      env: "test",
    });
    expect(out.summary).toMatchObject({ created: 1, failed: 0 });
    const { data } = clientService.create.mock.calls[0][1];
    expect(data).toMatchObject({
      name: "Nouvelle Societe SA",
      legal_name: "Nouvelle Societe SA",
      entity_id: SLAS.entity_id,
      country_code: "CM",
      address: "Rue Joss",
      city: "Douala",
      registrations: [
        { country_code: "CM", kind: "NIU", number: "M012345678999A" },
        { country_code: "CM", kind: "RCCM", number: "RC/DLA/2021/B/7777" },
      ],
      primary_contact: { name: "MBARGA Paul", phone: "699112233", role_tags: ["BILLING"] },
      primary_address: { line1: "Rue Joss", city: "Douala", country_code: "CM", type: "REGISTERED" },
    });
    // The status is the service's to set (a Draft), never the import's.
    expect(data).not.toHaveProperty("registration_status");
    expect(mockCollectionCreate).toHaveBeenCalledWith("client", "documents", expect.objectContaining({
      parentId: "new-1", data: expect.objectContaining({ document_type_id: LICENCE.document_type_id, physical_ref: "RC-7777" }), env: "test",
    }));
    expect(out.results[0]).toMatchObject({ status: "created", party_id: "new-1", ref: "SLAS-CL-0009" });
  });

  it("adds a supplier's bank account through the 360's own service, which governs it in LIVE", async () => {
    supplierService.create.mockResolvedValue({ supplier_id: "s-1", name: "Freight Co" });
    mockCollectionCreate.mockImplementation(async (kind, seg) => (seg === "banks" ? { change_request_id: "cr-1", pending: true } : {}));
    const out = await service.commit(fakeClient({ kind: "supplier", types: [AGENT] }), "supplier", {
      buffer: csv(["Legal name,Country,Payment methods,Bank,Account number (RIB)", "Freight Co,CM,BANK,Afriland,10005 00001 01234567890 12"]),
      actor: { user_id: "u-1" },
      env: "live",
    });
    expect(supplierService.create.mock.calls[0][1].data).toMatchObject({ payment_methods: ["BANK"] });
    expect(mockCollectionCreate).toHaveBeenCalledWith("supplier", "banks", expect.objectContaining({
      parentId: "s-1", env: "live", data: expect.objectContaining({ bank_name: "Afriland", account_number: "10005 00001 01234567890 12", is_primary: true }),
    }));
    expect(out.summary).toMatchObject({ created: 1, pending: 1 });
  });

  it("fills a record on file with only its empty fields, through update", async () => {
    clientService.update.mockResolvedValue({ client_id: acme.id });
    const parties = [{ ...acme, has_contact: true }];
    const out = await service.commit(fakeClient({ parties }), "client", {
      buffer: csv(["Legal name,Phone,Email,Website", "ACME SHIPPING SARL,677000000,other@acme.example,acme.example"]),
      actor: { user_id: "u-1" },
      env: "test",
    });
    expect(clientService.create).not.toHaveBeenCalled();
    expect(clientService.update).toHaveBeenCalledWith(expect.anything(), {
      id: acme.id, patch: { phone: "677000000", website: "acme.example" }, actor: { user_id: "u-1" }, env: "test",
    });
    expect(out.results[0]).toMatchObject({ status: "filled", fields: 2 });
  });

  it("writes an RCCM row first, then mirrors it in TEST; in LIVE it only opens the request", async () => {
    clientService.update.mockResolvedValue({});
    const buffer = csv(["Legal name,RCCM", "BOLO TRANSIT CAMEROUN SARL,RC/DLA/2019/B/0042"]);
    await service.commit(fakeClient({ parties: [bolo] }), "client", { buffer, actor: {}, env: "test" });
    expect(mockCollectionCreate).toHaveBeenCalledWith("client", "registrations", expect.objectContaining({ parentId: bolo.id }));
    expect(clientService.update.mock.calls[0][1].patch).toEqual({ registrations: [{ country_code: "CM", kind: "RCCM", number: "RC/DLA/2019/B/0042" }] });

    jest.clearAllMocks();
    mockCollectionCreate.mockResolvedValue({ change_request_id: "cr-9", pending: true });
    const out = await service.commit(fakeClient({ parties: [bolo] }), "client", { buffer, actor: {}, env: "live" });
    expect(clientService.update).not.toHaveBeenCalled();
    expect(out.results[0]).toMatchObject({ status: "filled", pending: 1 });
  });

  it("re-plans from the file: a row the reviewer did not settle is not loaded, and one failure leaves the rest", async () => {
    clientService.create.mockRejectedValueOnce(new Error("Missing required field(s): phone")).mockResolvedValueOnce({ client_id: "n-2", name: "Second SA" });
    const out = await service.commit(fakeClient({ parties: [bolo] }), "client", {
      buffer: csv([
        "Legal name,Country,Email",
        "First SA,CM,",
        "Second SA,CM,",
        "Bolo Transit Cameroun,CM,hello@bolo.example",
      ]),
      actor: {},
      env: "test",
    });
    expect(out.results.map((r) => r.status)).toEqual(["failed", "created", "not_loaded"]);
    expect(out.results[0].message).toMatch(/phone/);
    expect(out.summary).toMatchObject({ created: 1, failed: 1, not_loaded: 1 });
  });

  it("refuses an empty file", async () => {
    await expect(service.commit(fakeClient(), "client", { buffer: csv(["Legal name"]), actor: {} })).rejects.toMatchObject({ code: "IMPORT_EMPTY" });
  });
});
