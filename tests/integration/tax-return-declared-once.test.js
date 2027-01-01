"use strict";

/**
 * A tax is declared once and paid once for a period (lead, 01/01/2027).
 *
 * The VAT of one month existed twice in a tenant: a return for every company,
 * filed, and one for a single company whose payment was asked for, with the same
 * figures. Nothing said so, and the month could be declared and paid twice. A
 * return for every company and a company's own now refuse each other, and the
 * refusal names the other one. Two that were both made before go on until one of
 * them is filed or its payment asked for. Against REAL Postgres, in one
 * transaction that is rolled back.
 * Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("one tax, one period, one return (real Postgres)", () => {
  const taxes = require("../../src/modules/finance/tax_declaration/tax_declaration.service");
  const taxRows = require("../../src/modules/finance/tax_declaration/tax_declaration.repo");
  const requests = require("../../src/modules/costing/cash_request/cash_request.service");
  const bench = clientPapers();
  const { isolated, one, actor, ENTITY, tag } = bench;
  const ALL = null;
  const PERIOD = "2031-07";
  const TAX = `TVA ${PERIOD}`;
  let c;
  let other;
  let name;

  beforeAll(async () => {
    ({ c } = await bench.open());
    ({ entity_id: other } = await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ($1, $2, 'TD') RETURNING entity_id", [`T${tag}`, `Second Company ${tag}`]));
    ({ name } = await one("SELECT COALESCE(trading_name, legal_name) AS name FROM corporate_entity WHERE entity_id = $1", [ENTITY]));
  }, 60000);
  afterAll(bench.close);

  const workOut = (entityId, over = {}) => taxes.fileDeclaration(c, { entityId, kind: "TVA", periodCode: PERIOD, from: `${PERIOD}-01`, to: `${PERIOD}-31`, actor, ...over });
  const file = (id) => taxes.submitDeclaration(c, { id, filedRef: "REF-1", actor });
  const askPayment = (id) => requests.requestPayment(c, { sourceKind: "TAX", sourceId: id, actor });
  const statusOf = async (id) => (await one("SELECT status FROM tax_declaration WHERE tax_declaration_id = $1", [id])).status;
  const made = async () => Number((await one("SELECT count(*) AS n FROM tax_declaration WHERE kind = 'TVA' AND period_code = $1", [PERIOD])).n);
  /** One as it stands today, whoever else covers the month. */
  const standing = async (entityId, status, { kind = "TVA", period = PERIOD } = {}) => (await one(
    `INSERT INTO tax_declaration (entity_id, kind, period_code, status, amount_due, filed_on, paid_on, updated_at)
     VALUES ($1, $2, $3, $4, 500000, CASE WHEN $4 IN ('FILED', 'PAID') THEN DATE '2031-08-12' END, CASE WHEN $4 = 'PAID' THEN DATE '2031-08-14' END, '2031-08-10T12:00:00Z') RETURNING tax_declaration_id`,
    [entityId, kind, period, status],
  )).tax_declaration_id;
  /** Its payment asked for, before anything refused it. */
  const asked = async (id, status = "SUBMITTED") => (await one(
    "INSERT INTO cash_request (category, status, amount, source_kind, source_id) VALUES ('OVH', $1, 500000, 'TAX', $2) RETURNING cash_request_id", [status, id],
  )).cash_request_id;
  const refused = (id, company, how) => ({
    code: "TAX_IN_ANOTHER_RETURN", status: 409, message: `${TAX} is already in another return (${company}), ${how}.`,
    details: { tax_declaration_id: id, kind: "TVA", period_code: PERIOD },
  });
  const STATES = [["COMPUTED", "worked out on 10/08/2031"], ["APPROVED", "approved on 10/08/2031"], ["FILED", "filed on 12/08/2031"], ["PAID", "paid on 14/08/2031"]];

  describe("a new one is refused, and the other one named", () => {
    test.each(STATES)("a company's own, while the one for every company is %s", (status, how) => isolated(async () => {
      const all = await standing(ALL, status);
      await expect(workOut(ENTITY)).rejects.toMatchObject(refused(all, "All Companies", how));
      // Not even by somebody who would let an approval go.
      await expect(workOut(ENTITY, { loseApproval: true })).rejects.toMatchObject({ code: "TAX_IN_ANOTHER_RETURN" });
      expect([await made(), await statusOf(all)]).toEqual([1, status]);
    })());


    test("and nobody makes the two at the same moment", isolated(async () => {
      const { Client } = require("pg");
      const somebody = new Client({ connectionString: process.env.DATABASE_URL });
      await somebody.connect();
      try {
        await somebody.query("BEGIN");
        await taxRows.holdReturn(somebody, { entity_id: null, kind: "TVA", period_code: PERIOD });
        await c.query("SET LOCAL lock_timeout = '200ms'");
        await expect(workOut(ENTITY)).rejects.toMatchObject({ code: "55P03" });
      } finally {
        await somebody.query("ROLLBACK");
        await somebody.end();
      }
    }));
  });

  /** A return goes to one tax office, and each company has its own (lead, 01/01/2027). */
  describe("a new one is for one company", () => {
    const CHOOSE = "Choose the company this return is for.";
    const onlyOne = () => c.query("UPDATE corporate_entity SET is_active = false WHERE entity_id <> $1", [ENTITY]);

    test("with several companies, it is asked for", isolated(async () => {
      await expect(workOut(ALL)).rejects.toMatchObject({ code: "ENTITY_REQUIRED", status: 422, message: CHOOSE, details: { entity_id: [CHOOSE] } });
      await standing(ENTITY, "FILED");
      await expect(workOut(ALL)).rejects.toMatchObject({ code: "ENTITY_REQUIRED" });
      expect(await made()).toBe(1);
    }));

    test("with one, it is that one's, the first time and the next", isolated(async () => {
      await onlyOne();
      const first = await workOut(ALL);
      expect(first.entity_id).toBe(ENTITY);
      expect((await workOut(ALL)).tax_declaration_id).toBe(first.tax_declaration_id);
      expect((await workOut(ENTITY)).tax_declaration_id).toBe(first.tax_declaration_id);
      expect(await made()).toBe(1);
    }));

    test.each([["several companies", false], ["one company", true]])("one made for every company before that is still worked out again, with %s", (_, alone) => isolated(async () => {
      const all = await standing(ALL, "COMPUTED");
      if (alone) await onlyOne();
      expect(await workOut(ALL)).toMatchObject({ tax_declaration_id: all, entity_id: null });
      expect(await made()).toBe(1);
    })());
  });

  describe("what is another tax stays allowed", () => {
    test("two companies, side by side, to the end", isolated(async () => {
      for (const company of [ENTITY, other]) {
        const { tax_declaration_id: id } = await workOut(company);
        await taxes.approveDeclaration(c, { id, actor });
        await c.query("UPDATE tax_declaration SET amount_due = 500000 WHERE tax_declaration_id = $1", [id]);
        await file(id);
        await askPayment(id);
      }
      expect(await made()).toBe(2);
    }));

    test("another period, and another tax of the same period", isolated(async () => {
      await standing(ALL, "FILED", { period: "2031-06" });
      await standing(ALL, "FILED", { kind: "WHT" });
      await workOut(ENTITY);
      expect(await made()).toBe(1);
    }));
  });

  describe("two that were both made before", () => {
    test("once one is filed, the other is not worked out again, filed or asked for", isolated(async () => {
      const all = await standing(ALL, "FILED");
      const own = await standing(ENTITY, "APPROVED");
      const no = refused(all, "All Companies", "filed on 12/08/2031");
      await expect(workOut(ENTITY, { loseApproval: true })).rejects.toMatchObject(no);
      await expect(file(own)).rejects.toMatchObject(no);
      await expect(askPayment(own)).rejects.toMatchObject(no);
      expect(await statusOf(own)).toBe("APPROVED");
      // The one that was filed is the one that is paid.
      expect((await askPayment(all)).status).toBe("SUBMITTED");
    }));

    test.each(STATES.slice(2))("the one for every company is not filed once a company's own is %s, and the one that went furthest is named", (status, how) => isolated(async () => {
      const all = await standing(ALL, "APPROVED");
      await standing(other, "APPROVED");
      const own = await standing(ENTITY, status);
      const no = refused(own, name, how);
      await expect(file(all)).rejects.toMatchObject(no);
      await expect(askPayment(all)).rejects.toMatchObject(no);
      await expect(workOut(ALL, { loseApproval: true })).rejects.toMatchObject(no);
      expect(await statusOf(all)).toBe("APPROVED");
    })());

    test("once the payment of one is asked for, that of the other is not, until the first is refused", isolated(async () => {
      const all = await standing(ALL, "FILED");
      const own = await standing(ENTITY, "APPROVED");
      const request = await asked(own);
      await expect(askPayment(all)).rejects.toMatchObject(refused(own, name, "approved on 10/08/2031, and its payment is asked for"));
      await expect(file(own)).rejects.toMatchObject(refused(all, "All Companies", "filed on 12/08/2031"));
      await c.query("UPDATE cash_request SET status = 'REJECTED' WHERE cash_request_id = $1", [request]);
      expect((await askPayment(all)).status).toBe("SUBMITTED");
    }));

    test("once one is paid, nothing more is asked for the other, filed or not", isolated(async () => {
      const own = await standing(ENTITY, "PAID");
      const all = await standing(ALL, "FILED");
      await expect(askPayment(all)).rejects.toMatchObject(refused(own, name, "paid on 14/08/2031"));
    }));

    test("as long as neither is, either can be worked out again and filed: the month is never stuck", isolated(async () => {
      const all = await standing(ALL, "APPROVED");
      const own = await standing(ENTITY, "APPROVED");
      expect((await workOut(ENTITY, { loseApproval: true })).tax_declaration_id).toBe(own);
      await file(all);
      await taxes.approveDeclaration(c, { id: own, actor });
      await expect(file(own)).rejects.toMatchObject({ code: "TAX_IN_ANOTHER_RETURN", details: { tax_declaration_id: all, status: "FILED" } });
    }));
  });

  describe("a payment request that was refused is opened again", () => {
    const reopen = (id) => requests.transition(c, { id, to: "DRAFT", actor });
    async function refusedRequest(source) {
      const { cash_request_id: id } = await askPayment(source);
      await requests.transition(c, { id, to: "REJECTED", reason: "Not this one", actor });
      return id;
    }

    test("while its return still owes that money", isolated(async () => {
      const id = await refusedRequest(await standing(ENTITY, "APPROVED"));
      expect((await reopen(id)).status).toBe("DRAFT");
    }));

    test("and not once the other return asks for the same money", isolated(async () => {
      const own = await standing(ENTITY, "FILED");
      const id = await refusedRequest(own);
      const all = await standing(ALL, "FILED");
      await asked(all);
      await expect(reopen(id)).rejects.toMatchObject(refused(all, "All Companies", "filed on 12/08/2031, and its payment is asked for"));
    }));

    test("nor for the amount its return had before it was worked out again", isolated(async () => {
      const own = await standing(ENTITY, "APPROVED");
      const id = await refusedRequest(own);
      await c.query("UPDATE tax_declaration SET status = 'COMPUTED', amount_due = 300000 WHERE tax_declaration_id = $1", [own]);
      await expect(reopen(id)).rejects.toMatchObject({ code: "NOTHING_LEFT_TO_REQUEST" });
      await c.query("UPDATE tax_declaration SET status = 'APPROVED' WHERE tax_declaration_id = $1", [own]);
      await expect(reopen(id)).rejects.toMatchObject({ code: "NOTHING_LEFT_TO_REQUEST" });
    }));

    test("a tax with no amount of its own keeps the one that was typed", isolated(async () => {
      const own = await standing(ENTITY, "APPROVED", { kind: "PATENTE" });
      await c.query("UPDATE tax_declaration SET amount_due = NULL WHERE tax_declaration_id = $1", [own]);
      const { cash_request_id: id } = await requests.requestPayment(c, { sourceKind: "TAX", sourceId: own, amount: 75000, actor });
      await requests.transition(c, { id, to: "REJECTED", reason: "Not this one", actor });
      expect((await reopen(id)).status).toBe("DRAFT");
    }));
  });

  test("the list says of both that the other one covers the same month, and finds them by tax and period", isolated(async () => {
    const all = await standing(ALL, "FILED");
    const own = await standing(ENTITY, "APPROVED");
    await standing(other, "FILED", { kind: "WHT" });
    const rows = new Map((await taxes.listDeclarations(c, { q: TAX.toLowerCase() })).map((r) => [r.tax_declaration_id, r.also_in]));
    expect([...rows.keys()].sort()).toEqual([all, own].sort());
    expect(rows.get(own)).toEqual({ tax_declaration_id: all, status: "FILED", entity_id: null, company_name: null });
    expect(rows.get(all)).toEqual({ tax_declaration_id: own, status: "APPROVED", entity_id: ENTITY, company_name: name });
    const [alone] = await taxes.listDeclarations(c, { q: `WHT ${PERIOD}` });
    expect(alone.also_in).toBeNull();
  }));
});
