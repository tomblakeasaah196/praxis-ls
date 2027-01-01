"use strict";

/**
 * The Account Opening Form, edited (15750), against a real schema.
 *
 *   - a company publishes its own form; the website is given it at once, by the
 *     client's country, and a stale editor is refused;
 *   - an application is checked against it, keeps it, and files its papers under
 *     the entries of the document list the company chose;
 *   - THE FORM DECIDES: approving opens the account although the activation list
 *     asks for a paper the form did not, and that paper stays listed;
 *   - the colleagues named on the form are told, once, and never the person who
 *     did it; an application left unsigned or undecided is followed up once.
 *
 * Everything runs in one transaction that is rolled back. Runs only with
 * DATABASE_URL pointing at a provisioned tenant (search_path = the tenant
 * schema); self-skips otherwise, like every suite in this directory.
 */

process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "test-access-secret-0123456789";

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("the Account Opening Form a company edited", () => {
  let pool;
  let c;
  let entityId;
  let acf;
  const service = require("../../src/modules/master/client_application/client_application.service");
  const alerts = require("../../src/modules/master/client_application/client_application.alerts");
  const repo = require("../../src/modules/master/client_application/client_application.repo");
  const { clientApplication: shared } = require("@praxis/shared");
  const person = {};
  const stamp = String(Date.now()).slice(-7);

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const refused = async (fn) => {
    await c.query("SAVEPOINT refusal");
    try { await fn(); } catch (err) { await c.query("ROLLBACK TO SAVEPOINT refusal"); return err; }
    return null;
  };
  const told = async (id, key) => (await c.query(
    "SELECT user_id FROM notification WHERE entity_ref = $1 AND event_type_key = $2 ORDER BY user_id", [`client_application:${id}`, key],
  )).rows.map((r) => Object.keys(person).find((p) => person[p] === r.user_id) || r.user_id).sort();

  function answers(n, overrides = {}) {
    return shared.answers.parse({
      language: "fr",
      company: {
        legal_name: `Acme ${stamp} ${n} SARL`, legal_form: "SARL", country_code: "CM",
        registered_address: { line1: "Rue Joss", postal_code: "1234", city: "Douala", country_code: "CM" },
        register: { number: `RC/DLA/2021/B/${stamp}${n}`, authority: "Tribunal de Douala" }, tax: { number: `M0${stamp}${n}123A`.slice(0, 14) },
        legal_representative: { first_name: "Awa", last_name: "Mbarga", role: "Gérante" },
      },
      billing: { same_as_registered: true }, delivery: { same_as_registered: true },
      invoice_email: `factures${n}@acme.example`,
      contacts: { accounting: { name: "Paul", email: "paul@acme.example" }, operations: { name: "Lina", email: "lina@acme.example" } },
      payment: { method: "TRANSFER" },
      signatory: { full_name: "Awa Mbarga", role: "Gérante", email: `awa${stamp}${n}@acme.example`, is_legal_representative: true },
      place: "Douala", consents: { accuracy: true, terms: true, privacy: true }, extra: { q_volume: 40 },
      ...overrides,
    });
  }
  async function attach(id, kind) {
    const doc = await one(
      `INSERT INTO document_vault (doc_type, entity_ref, storage_path, content_hash, status) VALUES ('ACCOUNT_OPENING_DOCUMENT', $1, $2, $3, 'PENDING') RETURNING doc_id`,
      [`client_application:${id}`, `test/${id}/${kind}.pdf`, "a".repeat(64)],
    );
    await repo.addDocument(c, { applicationId: id, kind, docId: doc.doc_id, originalName: `${kind}.pdf`, contentType: "application/pdf", byteSize: 10 });
  }
  async function apply(n, token, overrides) {
    const out = await service.create(c, { token, answers: answers(n, overrides) });
    const row = await one("SELECT * FROM client_application WHERE ref = $1", [out.reference]);
    return { id: row.client_application_id, follow: out.follow_token, row };
  }

  let layout;
  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("BEGIN");
    // Its own Document Prefix, as the product requires of a second company: left out, the column
    // gives it the first company's, and its first client takes a number that company already used.
    entityId = (await one("INSERT INTO corporate_entity (code, legal_name, country_code, doc_prefix) VALUES ($1, 'Smart Test SARL', 'CM', $2) RETURNING entity_id", [`AO${stamp}`, `AO${stamp}`])).entity_id;
    const role = await one("INSERT INTO role (code, name) VALUES ($1, 'Account opening test') RETURNING role_id", [`AO_${stamp}`]);
    await c.query("INSERT INTO permission (role_id, module_key, can_read, can_update) VALUES ($1, 'MOD-03', true, true)", [role.role_id]);
    for (const who of ["sales", "ops", "outsider"]) {
      person[who] = (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${who}${stamp}@smart.example`, who])).user_id;
      if (who !== "outsider") await c.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [person[who], role.role_id]);
    }
    acf = (await one("SELECT document_type_id FROM party_document_type WHERE code = 'FISCAL_COMPLIANCE'")).document_type_id;
    layout = {
      fields: { "payment.iban": { off: true }, "payment.bic": { off: true }, "payment.bank_name": { off: true } },
      documents: [
        { key: "REGISTER_EXTRACT" },
        { key: "REPRESENTATIVE_ID", off: true },
        { key: "D_LICENCE", label: { en: "Customs Licence", fr: "Agrément en Douane" }, countries: ["CM"] },
      ],
      questions: [{ id: "q_volume", step: "company", type: "NUMBER", required: true, label: { en: "Containers a month", fr: "Conteneurs par mois" } }],
    };
  });

  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });

  let token;
  test("starts on the standard form, and publishes its own", async () => {
    const before = await service.formEditor(c, { entityId, actor: { user_id: person.sales } });
    expect(before).toMatchObject({ layout: {}, version: 1 });
    expect(before.document_types.map((t) => t.code)).toContain("FISCAL_COMPLIANCE");

    const after = await service.publishForm(c, { entityId, layout: shared.formLayout.parse(layout), version: 1, actor: { user_id: person.sales } });
    expect(after).toMatchObject({ version: 2, updated_by: "sales" });
    expect((await refused(() => service.publishForm(c, { entityId, layout: {}, version: 1 }))).code).toBe("FORM_CHANGED");

    await service.updateForm(c, { entityId, data: { notify_user_ids: [person.sales, person.ops, person.outsider] }, actor: { user_id: person.sales } });
    const mine = (await service.companies(c)).find((x) => x.entity_id === entityId);
    expect(mine.customised).toBe(true);
    expect(mine.notify_people.map((p) => p.name).sort()).toEqual(["ops", "outsider", "sales"]);
    token = mine.link_token;
  });

  test("the website is given the form by country", async () => {
    const cm = await service.countryRules(c, { token, country: "CM" });
    expect(cm.form_version).toBe(2);
    expect(cm.form.fields["payment.iban"].on).toBe(false);
    expect(cm.form.documents.map((x) => x.key)).toEqual(["REGISTER_EXTRACT", "D_LICENCE", "TAX_COMPLIANCE", "POWER_OF_ATTORNEY", "OTHER"]);
    const de = (await service.countryRules(c, { token, country: "DE" })).form.documents.map((x) => x.key);
    expect(de).not.toContain("D_LICENCE");
    expect(de).not.toContain("TAX_COMPLIANCE");
  });

  let app;
  test("an application is checked against it and keeps it", async () => {
    const missing = await refused(() => service.create(c, { token, answers: answers(0, { extra: undefined }) }));
    expect(missing.code).toBe("VALIDATION_ERROR");
    app = await apply(1, token);
    expect(app.row.form_snapshot).toMatchObject({ version: 2, extras: [{ id: "q_volume", value: 40 }] });
    expect(service.missingPapers(app.row, [])).toEqual(["REGISTER_EXTRACT", "D_LICENCE", "TAX_COMPLIANCE"]);
  });

  test("left unsigned for a day, it is followed up once", async () => {
    await c.query("UPDATE client_application SET created_at = now() - interval '25 hours', updated_at = now() - interval '25 hours' WHERE client_application_id = $1", [app.id]);
    await alerts.sweep(c);
    // Everybody named who can open Clients; not the one who cannot.
    expect(await told(app.id, "client.application_unsigned")).toEqual(["ops", "sales"]);
    await alerts.sweep(c);
    expect(await told(app.id, "client.application_unsigned")).toHaveLength(2);
  });

  test("signed, it makes the client, files the papers where the company said, and tells the colleagues", async () => {
    // Tie the licence to an entry of the document list, as the editor does.
    const other = await one("SELECT document_type_id FROM party_document_type WHERE code = 'INSURANCE'");
    await c.query("UPDATE client_application SET form_snapshot = jsonb_set(form_snapshot, '{form,documents,1,type_id}', to_jsonb($2::text)) WHERE client_application_id = $1", [app.id, other.document_type_id]);
    await attach(app.id, "REGISTER_EXTRACT");
    await attach(app.id, "D_LICENCE");
    const signed = await service.afterSigned(c, { applicationId: app.id });
    expect(signed.status).toBe("SUBMITTED");
    app.clientId = signed.client_id;
    const { rows: filed } = await c.query("SELECT t.code FROM client_document cd JOIN party_document_type t USING (document_type_id) WHERE cd.client_id = $1 ORDER BY 1", [app.clientId]);
    expect(filed.map((r) => r.code)).toEqual(["BUSINESS_LICENSE", "INSURANCE"]);
    const client = await one("SELECT notes, email FROM client_master WHERE client_id = $1", [app.clientId]);
    expect(client.notes).toContain("Containers a month: 40");
    expect(await told(app.id, "client.application_submitted")).toEqual(["ops", "sales"]);
  });

  test("the tax compliance certificate it asks for is the one the client is checked for, counted once", async () => {
    // Left off by the company, the client's file still says it is to collect.
    const without = await service.get(c, { id: app.id });
    expect(without.still_to_collect.filter((x) => x.document_type_id === acf)).toHaveLength(1);

    const six = await apply(6, token);
    for (const kind of ["REGISTER_EXTRACT", "D_LICENCE", "TAX_COMPLIANCE"]) await attach(six.id, kind);
    expect(service.missingPapers(await repo.get(c, six.id), await repo.documents(c, six.id))).toEqual([]);
    const signed = await service.afterSigned(c, { applicationId: six.id });
    const { rows: filed } = await c.query("SELECT document_type_id FROM client_document WHERE client_id = $1", [signed.client_id]);
    expect(filed.filter((r) => r.document_type_id === acf)).toHaveLength(1);
    expect((await service.get(c, { id: six.id })).still_to_collect.map((x) => x.document_type_id)).not.toContain(acf);
  });

  test("a company that keeps it under a name of its own has it filed there, and nobody can add it twice", async () => {
    const types = require("../../src/modules/master/party_document_type/party_document_type.repo");
    const add = (name, applies_to = "CLIENT") => refused(() => types.service.create(c, { data: { code: `ACF_${stamp}`, name, applies_to } }));
    expect(await add("Attestation de Conformité Fiscale")).toMatchObject({ code: "SAME_PAPER", status: 409 });

    await c.query("SAVEPOINT own_paper");
    await c.query("UPDATE party_document_type SET is_active = false WHERE document_type_id = $1", [acf]);
    const own = await one("INSERT INTO party_document_type (code, name, applies_to) VALUES ($1, 'Attestation de conformité fiscale (ACF)', 'CLIENT') RETURNING document_type_id", [`ACF_${stamp}`]);
    expect(await repo.documentTypeId(c, "FISCAL_COMPLIANCE")).toBe(own.document_type_id);
    const back = await refused(() => types.service.update(c, { id: acf, patch: { is_active: true } }));
    expect(back).toMatchObject({ code: "SAME_PAPER" });
    await c.query("ROLLBACK TO SAVEPOINT own_paper");
  });

  test("undecided for two days, the colleagues hear once more", async () => {
    await c.query("UPDATE client_application SET submitted_at = now() - interval '49 hours' WHERE client_application_id = $1", [app.id]);
    await alerts.sweep(c);
    await alerts.sweep(c);
    expect((await told(app.id, "client.application_undecided")).filter((x) => ["ops", "sales"].includes(x))).toEqual(["ops", "sales"]);
  });

  test("the reviewer sees what is still to collect, and approving opens the account all the same", async () => {
    const seen = await service.get(c, { id: app.id });
    expect(seen.still_to_collect.map((x) => x.document_type_id)).toContain(acf);
    expect(seen.extras[0].shown.en).toBe("40");
    expect(seen.form.fields["payment.iban"].on).toBe(false);

    const row = await service.approve(c, { id: app.id, actor: { user_id: person.ops } });
    expect(row.status).toBe("APPROVED");
    const client = await one("SELECT registration_status FROM client_master WHERE client_id = $1", [app.clientId]);
    expect(client.registration_status).toBe("ACTIVE");
    // Still listed on the client, and written in the record of the decision.
    const flags = await c.query("SELECT 1 FROM compliance_flag WHERE entity_ref = $1 AND document_type_id = $2 AND resolved_at IS NULL", [`client:${app.clientId}`, acf]);
    expect(flags.rows).toHaveLength(1);
    // Whoever decided is not told what they did.
    expect(await told(app.id, "client.application_approved")).toEqual(["sales"]);
  });

  test("sent back, declined, and a paper the form does not ask for", async () => {
    const two = await apply(2, token);
    const wrong = await refused(() => service.addDocument(c, { token: two.follow, kind: "REPRESENTATIVE_ID", filename: "id.pdf", dataUrl: "data:application/pdf;base64,AA==" }));
    expect(wrong.code).toBe("VALIDATION_ERROR");
    await service.afterSigned(c, { applicationId: two.id });
    await service.returnForCorrections(c, { id: two.id, reason: "The licence is out of date.", actor: { user_id: person.sales } });
    expect(await told(two.id, "client.application_returned")).toEqual(["ops"]);
    const back = await one("SELECT unsigned_reminded_at, revision FROM client_application WHERE client_application_id = $1", [two.id]);
    expect(back).toMatchObject({ unsigned_reminded_at: null, revision: 2 });
    await service.updateAnswers(c, { token: two.follow, answers: answers(2) });
    await service.afterSigned(c, { applicationId: two.id });
    await service.reject(c, { id: two.id, actor: { user_id: person.sales }, note: "Not our trade." });
    expect(await told(two.id, "client.application_rejected")).toEqual(["ops"]);
  });

  test("an application from before the form could be edited still opens, on the standard form", async () => {
    const three = await apply(3, token);
    await c.query("UPDATE client_application SET form_snapshot = NULL WHERE client_application_id = $1", [three.id]);
    const old = await service.get(c, { id: three.id });
    expect(old.form.fields["payment.iban"].on).toBe(true);
    expect(old.extras).toEqual([]);
    expect(service.missingPapers(await repo.get(c, three.id), [])).toEqual(["REGISTER_EXTRACT", "REPRESENTATIVE_ID"]);
  });

  test("its code comes with the signature: a wrong one counts, and five end it (SIG-35)", async () => {
    process.env.SIGNATURE_TOKEN_PEPPER = process.env.SIGNATURE_TOKEN_PEPPER || "p".repeat(40);
    await c.query("INSERT INTO feature_state (feature_key, state, source) VALUES ('signatures.external', 'on', 'default') ON CONFLICT (feature_key) DO UPDATE SET state = 'on'");
    let code = null;
    const mail = jest.spyOn(require("../../src/modules/vault/signature_request/signature_request.mail"), "send")
      .mockImplementation(async (_c, m) => { code = (String(m.text).match(/^\d{6}$/m) || [])[0]; });
    const six = await apply(6, token);
    for (const kind of service.missingPapers(six.row, [])) await attach(six.id, kind);
    const own = nested(c, { alone: true });
    await service.signStart(own, { token: six.follow });
    mail.mockRestore();
    const sign = (typed) => service.signComplete(own, { token: six.follow, code: typed, presetCode: "STAMP" }).then(() => "WENT THROUGH", (e) => e.code);
    for (let n = 0; n < 5; n += 1) expect(await sign(code === "000000" ? "111111" : "000000")).toBe("OTP_INVALID");
    expect(await sign(code)).toBe("OTP_EXHAUSTED");
    expect((await repo.get(c, six.id)).status).toBe("AWAITING_SIGNATURE");
  });

  test("somebody who finished on another application is not chased about the first", async () => {
    const who = { signatory: { full_name: "Awa Mbarga", role: "Gérante", email: `twice${stamp}@acme.example`, is_legal_representative: true } };
    const first = await apply(4, token, who);
    const second = await apply(5, token, who);
    await c.query("UPDATE client_application SET created_at = created_at - interval '30 hours', updated_at = now() - interval '30 hours' WHERE client_application_id = $1", [first.id]);
    await service.afterSigned(c, { applicationId: second.id });
    await alerts.sweep(c);
    expect(await told(first.id, "client.application_unsigned")).toEqual([]);
  });

  test("the printed blank is the company's form", async () => {
    const templates = require("../../src/modules/documents/template/template.service");
    const pdfService = require("../../src/services/pdf.service");
    let html = "";
    jest.spyOn(pdfService, "renderHtml").mockImplementation(async (h) => { html = h; return Buffer.from("%PDF"); });
    await service.blankPdf(c, { entityId, language: "fr", link: "https://x.example/open-account/a" });
    expect(templates).toBeTruthy();
    expect(html).toContain("Agrément en Douane (Cameroun)");
    expect(html).toContain("Conteneurs par mois");
    expect(html).not.toContain("IBAN (si");
  });
});
