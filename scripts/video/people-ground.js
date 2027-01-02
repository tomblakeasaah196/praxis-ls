"use strict";
/**
 * What the People & HR chapters are pictured on (doc/manual/hr.md and its chapters): departments with their
 * heads, and four invented people who exist in TEST only, so their records are free to show anything HR meets:
 * a hire who has not started, a driver whose papers want checking, a fixed term that ends soon, and one who is
 * leaving with a contract already past its end.
 *
 * The cast (cast.js) are copied from LIVE, and TEST says so on their records; these four are not, so their pages
 * carry no such note. Everything is written through the product's own services, in TEST, and is made once: a
 * second run changes nothing. Dates that must still be ahead (a first day, a last day, an end of contract) are
 * counted from the day the ground runs, because the server decides Pending, Expiring and Past Its End on its own
 * clock, not on the pictures'.
 *
 * Every person, number and document here is invented.
 */
const ground = require("./ground");
const { CAST, emailOf } = require("./cast");

const iso = (d) => d.toISOString().slice(0, 10);
/** `n` days from today, as YYYY-MM-DD. */
const ahead = (n, from = new Date()) => iso(new Date(from.getTime() + n * 86400000));
/** The first Monday at least `n` days from today: a day somebody would start. */
function mondayAfter(n, from = new Date()) {
  const d = new Date(from.getTime() + n * 86400000);
  while (d.getUTCDay() !== 1) d.setTime(d.getTime() + 86400000);
  return iso(d);
}

/** [code, name, the department it sits under, its head (a cast key)] */
const DEPARTMENTS = Object.freeze([
  ["MGT", "Management", null, "patrick"],
  ["OPS", "Operations", "MGT", "nadege"],
  ["OPS-IMP", "Import", "OPS", "brice"],
  ["OPS-EXP", "Export", "OPS", "carine"],
  ["OPS-FLT", "Fleet", "OPS", null],
  ["OPS-WHS", "Warehouse", "OPS", null],
  ["FIN", "Finance", "MGT", "serge"],
  ["SAL", "Sales", "MGT", "arlette"],
  ["ADM", "Administration", "MGT", "josiane"],
  ["HR", "Human Resources", "MGT", "clarisse"],
]);

/** Where each colleague sits. The sample companies' own people are placed by the department on their record. */
const SEATS = Object.freeze({
  patrick: "MGT", nadege: "OPS", brice: "OPS-IMP", carine: "OPS-EXP", serge: "FIN", lydie: "FIN",
  arlette: "SAL", josiane: "ADM", clarisse: "HR", gaston: "ADM",
});
const SEAT_BY_TEXT = Object.freeze({
  Management: "MGT", Operations: "OPS", Finance: "FIN", Sales: "SAL", Fleet: "OPS-FLT", Warehouse: "OPS-WHS", HR: "HR",
});

const WEEK = { days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((day, i) => ({ day, worked: i < 5, start: "08:00", end: "17:00", mode: "ON_SITE" })) };

/** The four people of TEST only. Every one of them is invented. */
function staff(today = new Date()) {
  return [
    {
      key: "estelle", seat: "OPS-IMP", manager: "brice",
      data: {
        full_name: "Estelle Manga", civility: "MRS", gender: "FEMALE", date_of_birth: "1994-05-17", place_of_birth: "Kribi",
        father_name: "Joseph Manga", mother_name: "Thérèse Ngono", nationality: "CM", marital_status: "MARRIED", dependent_children: 2,
        id_document_type: "CNI", id_document_number: "110 482 7735", id_document_issued_on: "2023-02-08", id_document_issued_at: "Douala",
        id_document_expires_on: "2033-02-07", residence_address: "Bonamoussadi, Rue 5.112", residence_city: "Douala",
        phone_mobile: "+237 699 71 40 26", phone_whatsapp: "+237 699 71 40 26", personal_email: "estelle.manga@example.com",
        emergency_contact_name: "Paul Manga", emergency_contact_relationship: "Husband", emergency_contact_phone: "+237 677 40 19 83",
        job_title: "Customs Declarant", employment_type: "CDI", hired_on: mondayAfter(10, today), probation_months: 3, place_of_work: "Douala Port",
        cnps_number: "094-1177325-8", niu: "P059412877310K", work_schedule: WEEK, base_salary: 380000, salary_currency: "XAF",
        payment_method: "BANK_TRANSFER", bank_block: { bank_name: "Sample Bank Cameroon", branch: "Douala Akwa", account_name: "Estelle Manga", account_number: "00417 88213 01" },
        email: "estelle.manga@smartls.test",
      },
      allowances: [
        { label: "Transport", kind: "ALLOWANCE", amount: 45000, is_taxable: true, in_cnps_base: true },
        { label: "Housing", kind: "ALLOWANCE", amount: 60000, is_taxable: true, in_cnps_base: true },
      ],
      papers: [["EMP_ID_CARD", "110 482 7735", "2023-02-08", "2033-02-07"], ["EMP_CV", null, null, null]],
    },
    {
      key: "rodrigue", seat: "OPS-FLT", manager: "nadege",
      data: {
        full_name: "Rodrigue Talla", civility: "MR", gender: "MALE", nationality: "CM", job_title: "Heavy Goods Driver", employment_type: "CDI",
        hired_on: "2024-03-04", place_of_work: "Douala Port", base_salary: 260000, salary_currency: "XAF", payment_method: "MOBILE_MONEY",
        bank_block: { mobile_money_operator: "MTN", mobile_money_number: "+237 675 20 11 48", mobile_money_name: "Rodrigue Talla" },
        phone_mobile: "+237 675 20 11 48", personal_email: "rodrigue.talla@example.com", cnps_number: "087-2210964-3", is_driver: true, work_schedule: WEEK,
      },
      // His licence runs out in three weeks, so his file reads Expiring.
      papers: [["EMP_DRIVING_LICENCE", "LT-2021-448120", "2022-01-12", ahead(21, today)]],
    },
    {
      key: "mireille", seat: "FIN", manager: "serge",
      data: {
        full_name: "Mireille Atangana", civility: "MS", gender: "FEMALE", nationality: "CM", job_title: "Accounts Assistant", employment_type: "CDD",
        hired_on: "2026-02-02", place_of_work: "Douala, Akwa", base_salary: 240000, salary_currency: "XAF", payment_method: "BANK_TRANSFER",
        phone_mobile: "+237 690 15 62 07", personal_email: "mireille.atangana@example.com", cnps_number: "096-3301872-5", work_schedule: WEEK,
      },
      papers: [["EMP_ID_CARD", "112 730 4419", "2024-06-03", "2034-06-02"]],
      contract: { effective_on: "2026-02-02", end_on: ahead(38, today), gross_salary: 240000, job_title: "Accounts Assistant" },
    },
    {
      key: "yannick", seat: "OPS-EXP", manager: "carine",
      data: {
        full_name: "Yannick Essomba", civility: "MR", gender: "MALE", nationality: "CM", job_title: "Customs Runner", employment_type: "CDD",
        hired_on: "2025-12-01", place_of_work: "Douala Port", base_salary: 180000, salary_currency: "XAF", payment_method: "CASH",
        phone_mobile: "+237 678 93 24 60", personal_email: "yannick.essomba@example.com", work_schedule: WEEK,
      },
      papers: [["EMP_ID_CARD", "109 665 2087", "2019-09-16", "2029-09-15"]],
      contract: { effective_on: "2025-12-01", end_on: "2026-11-30", gross_salary: 180000, job_title: "Customs Runner" },
      leaving: { last_day: ahead(9, today), reason: "END_OF_CONTRACT", note: "The export season is over; he starts elsewhere in the new year." },
    },
  ];
}

/** The two contracts the pictures open by their own address: Estelle's, issued, and Rodrigue's, still a draft. */
const CONTRACTS = Object.freeze({ estelle: "5e0a11ed-7e1e-4c00-8a11-0000000c0001", rodrigue: "5e0a11ed-7e1e-4c00-8a11-0000000c0002" });

/** `fn` with every email of the product held back: nothing may leave this machine. */
async function silently(fn) {
  const email = require("../../src/services/email.service");
  const send = email.send;
  email.send = async () => ({ suppressed: true });
  try {
    return await fn();
  } finally {
    email.send = send;
  }
}

/** The TEST record of a colleague: { user_id, employee_id, entity_id, full_name }. */
async function colleague(client, key) {
  const { rows } = await client.query(
    `SELECT u.user_id, e.employee_id, e.entity_id, e.full_name
       FROM employee e LEFT JOIN app_user u ON u.employee_id = e.employee_id
      WHERE lower(e.email::text) = lower($1)`,
    [emailOf(key)],
  );
  if (!rows[0]) throw new Error(`${CAST[key].full_name} is not in TEST: run ensureCast first.`);
  return rows[0];
}

/** The departments, their heads, and who sits in each. TEST only: access and approvals read LIVE's. */
async function ensureDepartments(client, { actor, log }) {
  const scope = require("../../src/modules/security/scope/scope.service");
  const ids = Object.fromEntries((await client.query("SELECT code, scope_id FROM scope")).rows.map((r) => [r.code, r.scope_id]));
  for (const [code, name, under, head] of DEPARTMENTS) {
    if (!ids[code]) {
      const row = await scope.create(client, { data: { code, name, parent_scope_id: under ? ids[under] : null }, actor });
      ids[code] = row.scope_id;
      log(`TEST data: department ${name}`);
    }
    if (head) {
      const { employee_id: headId } = await colleague(client, head);
      const now = (await client.query("SELECT head_employee_id FROM scope WHERE scope_id = $1", [ids[code]])).rows[0].head_employee_id;
      if (now !== headId) await scope.setHead(client, { id: ids[code], employeeId: headId, actor });
    }
  }
  // The seat itself: a copy from LIVE clears it (LIVE has no departments), so it is set again on every run.
  for (const [key, code] of Object.entries(SEATS)) {
    await client.query("UPDATE employee SET scope_id = $2 WHERE lower(email::text) = lower($1) AND scope_id IS DISTINCT FROM $2", [emailOf(key), ids[code]]);
  }
  for (const [text, code] of Object.entries(SEAT_BY_TEXT)) {
    await client.query("UPDATE employee SET scope_id = $2 WHERE department = $1 AND scope_id IS NULL", [text, ids[code]]);
  }
  return ids;
}

/** The four people of TEST only, with their papers, contracts and departures. */
async function ensureStaff(client, { actor, departments, log }) {
  const employees = require("../../src/modules/master/employees/employees.service");
  const papers = require("../../src/modules/master/employees/employees.papers.service");
  const lifecycle = require("../../src/modules/master/employees/employees.lifecycle");
  const contracts = require("../../src/modules/hr/hr_contract/hr_contract.service");
  const { entity_id: entityId, full_name: md } = await colleague(client, "patrick");
  const company = { representative_name: md, representative_title: CAST.patrick.job_title };
  const made = {};
  for (const p of staff()) {
    const known = (await client.query("SELECT employee_id FROM employee WHERE full_name = $1", [p.data.full_name])).rows[0];
    if (known) { made[p.key] = known.employee_id; continue; }
    log(`TEST data: ${p.data.full_name}, ${p.data.job_title}`);
    const documents = [];
    for (const [code, number, issued, expires] of p.papers || []) {
      const pdf = await ground.samplePdf(`${code === "EMP_CV" ? "Curriculum vitae" : code === "EMP_ID_CARD" ? "National ID card" : "Driving licence"}: ${p.data.full_name}`);
      documents.push({
        document_type_code: code, document_number: number, issued_on: issued, expires_on: expires,
        file_data_url: `data:application/pdf;base64,${pdf.toString("base64")}`, file_name: `${code.slice(4).toLowerCase().replace(/_/g, "-")}.pdf`,
      });
    }
    const { employee_id: manager } = await colleague(client, p.manager);
    const row = await employees.create(client, {
      slug: ground.SLUG, actor,
      data: { ...p.data, entity_id: entityId, scope_id: departments[p.seat], department: DEPARTMENTS.find(([code]) => code === p.seat)[1], reports_to: manager, documents, allowances: p.allowances || [] },
    });
    made[p.key] = row.employee_id;
    if (p.contract) {
      const c = await contracts.create(client, {
        data: {
          employee_id: row.employee_id, kind: "EMPLOYMENT", language: "en", place_of_work: p.data.place_of_work,
          professional_category: "Category 6, Echelon A", ...p.contract, fields: { ...company, duties: "As set out in the job description." },
        },
        actor,
      });
      for (const status of ["ISSUED", "SIGNED"]) await contracts.setStatus(client, { id: c.hr_contract_id, status, actor });
      await client.query("UPDATE hr_contract SET signed_on = $2, signed_by_name = $3, countersigned_by_name = $4 WHERE hr_contract_id = $1",
        [c.hr_contract_id, p.contract.effective_on, p.data.full_name, md]);
    }
    if (p.leaving) await lifecycle.endEmployment(client, { id: row.employee_id, actor, data: { ...p.leaving, close_login: true, end_contract: true } });
  }

  // Given its fixed address while it is still new, before anything can point at it.
  const at = async (row, id) => { await client.query("UPDATE hr_contract SET hr_contract_id = $2 WHERE hr_contract_id = $1", [row.hr_contract_id, id]); return id; };

  // Estelle's contract, prepared before her first day and issued: it waits for the company's signature, then hers.
  const own = await client.query("SELECT 1 FROM hr_contract WHERE employee_id = $1 LIMIT 1", [made.estelle]);
  if (!own.rows[0]) {
    const c = await contracts.create(client, {
      data: {
        employee_id: made.estelle, kind: "EMPLOYMENT", language: "en", job_title: "Customs Declarant", gross_salary: 485000, place_of_work: "Douala Port",
        professional_category: "Category 8, Echelon A", probation_months: 3, notice_days: 30,
        fields: { ...company, duties: "Prepare and lodge customs declarations, follow each one to release, and keep the file's customs papers complete." },
      },
      actor,
    });
    await contracts.setStatus(client, { id: await at(c, CONTRACTS.estelle), status: "ISSUED", actor });
  }
  // A second hire's draft, still to complete, so the contract page has something left to write.
  const drafted = await client.query("SELECT 1 FROM hr_contract WHERE employee_id = $1 LIMIT 1", [made.rodrigue]);
  if (!drafted.rows[0]) {
    const c = await contracts.create(client, { data: { employee_id: made.rodrigue, kind: "EMPLOYMENT", language: "en", job_title: "Heavy Goods Driver", effective_on: "2024-03-04" }, actor });
    await at(c, CONTRACTS.rodrigue);
  }

  // Rodrigue was asked for his ID card and his medical certificate; he sent the card, which waits to be checked.
  const asked = await client.query("SELECT 1 FROM employee_document_request WHERE employee_id = $1 LIMIT 1", [made.rodrigue]);
  if (!asked.rows[0]) {
    const typeId = async (code) => (await client.query("SELECT document_type_id FROM party_document_type WHERE code = $1 AND applies_to = 'EMPLOYEE'", [code])).rows[0].document_type_id;
    await papers.requestDocuments(client, {
      employeeId: made.rodrigue, documentTypeIds: [await typeId("EMP_ID_CARD"), await typeId("EMP_MEDICAL")],
      note: "Your new ID card, and the medical certificate of fitness the port asks for.", dueOn: ahead(10), actor,
    });
    const card = await ground.samplePdf("National ID card: Rodrigue Talla");
    const cardAsked = (await client.query("SELECT request_id FROM employee_document_request WHERE employee_id = $1 AND document_type_id = $2", [made.rodrigue, await typeId("EMP_ID_CARD")])).rows[0];
    await require("../../src/modules/master/employees/employees.papers.self").send(client, {
      employeeId: made.rodrigue, slug: ground.SLUG, actor: { user_id: null },
      body: { request_id: cardAsked.request_id, expires_on: "2035-11-18" },
      file: { buffer: card, mimetype: "application/pdf", originalname: "id-card.pdf" },
    });
  }
  return made;
}

/** Your People: departments, the four people of TEST only, and signing by emailed link switched on. */
async function ensurePeopleData(log = console.warn) {
  await require("../../src/services/platform/tenants.service").setFeature(ground.SLUG, "signatures.external", "on", null);
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  try {
    return await silently(async () => {
      const { user_id: userId } = await colleague(client, "clarisse");
      const actor = { user_id: userId };
      const departments = await ensureDepartments(client, { actor, log });
      return ensureStaff(client, { actor, departments, log });
    });
  } finally {
    await client.end();
  }
}

module.exports = { ensurePeopleData, CONTRACTS, DEPARTMENTS, SEATS, staff, silently, colleague, ahead, mondayAfter };
