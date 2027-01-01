"use strict";

/**
 * A record's details, from a REAL database (owner, 30/12/2026): who created it and
 * when, the last change a person made to it, who approved or posted it, and for a
 * client or a supplier the day of their last activity.
 *
 * Every act is done by the service the screen calls. Who may ask at all is the
 * subject of tests/unit/record-details.test.js.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID; skipped
 * otherwise.
 */

const { randomUUID } = require("crypto");
const { clientPapers } = require("./helpers/client-papers");
const { ownerFile } = require("./helpers/owner-file");
const wall = require("./helpers/company-wall");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a record's details (real Postgres)", () => {
  const bench = clientPapers();
  const owner = ownerFile(bench);
  const { isolated, one, receive, quote, tag, today, ENTITY } = bench;
  const { acceptedFile, bill, credit, TOTAL } = owner;
  const at = (p) => require(`../../src/modules/${p}`);
  const { details } = at("record_details/record_details.service");
  const { KINDS } = require("../../src/shared/records/kinds");
  const CEO = { user_id: randomUUID(), is_ceo: true };
  let c;
  let svc;
  let bank;
  const person = {};
  const actor = {};

  beforeAll(async () => {
    const on = await bench.open();
    ({ c, svc, bank } = on);
    await owner.open(on);
    // Approving a costing is signing it: tests/unit/signing-proof.test.js pins that.
    jest.spyOn(at("vault/document_signature/signing-proof.service"), "settle").mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    for (const name of ["Aicha", "Boris", "Carine"]) {
      person[name] = `${name} ${tag}`;
      actor[name] = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${name}.${tag}@example.test`, person[name]]);
    }
  }, 60000);
  afterAll(bench.close);
  afterEach(() => { bench.actor.user_id = null; });

  const ask = (kind, id, { user = CEO, db = (fn) => fn(c), ...more } = {}) => details({ kind, id, user, tenantDb: db, identityDb: (fn) => fn(c), ...more });
  /** From here on, this person does it. */
  const now = (name) => { bench.actor.user_id = actor[name].user_id; };
  const sameMoment = async (moment) => expect(new Date(moment).getTime()).toBe(new Date((await one("SELECT now() AS at")).at).getTime());
  const daysAgo = (days) => new Date(Date.now() - days * 86400000);
  const day = (days) => daysAgo(days).toISOString().slice(0, 10);

  describe("who created it, and who changed it last", () => {
    test("a client one person entered and another added a contact to", isolated(async () => {
      const { client_id: id } = await at("master/client_master/client_master.service").create(c, {
        data: { name: `Example Imports ${tag}`, legal_name: `Example Imports ${tag}` }, actor: actor.Aicha, enforceRequired: false,
      });
      const fresh = await ask("client", id);
      expect(fresh).toMatchObject({ created: { by: person.Aicha }, changed: { by: person.Aicha, outside: false }, decided: null });
      await sameMoment(fresh.created.at);
      expect(fresh.changed.at).toEqual(fresh.created.at);

      await at("master/_shared/nested").partyResource("client", "contacts").create(c, { parentId: id, data: { name: "Aline Mbarga" }, actor: actor.Boris });
      expect(await ask("client", id)).toMatchObject({ created: { by: person.Aicha }, changed: { by: person.Boris, outside: false } });
      // Whatever letters the address of the page is written in.
      expect(await ask("client", id.toUpperCase())).toEqual(await ask("client", id));
    }));

    test("one that came with an import: nobody is named for it, and an edit days later is not its creation", isolated(async () => {
      const id = await bench.client();
      await c.query("UPDATE client_master SET created_at = now() - interval '3 days' WHERE client_id = $1", [id]);
      const untouched = await ask("client", id);
      expect(untouched.created.by).toBeNull();
      expect(untouched.changed).toEqual({ ...untouched.created, outside: false });

      await at("master/client_master/client_master.service").update(c, { id, patch: { website: "https://client.example" }, actor: actor.Boris });
      const edited = await ask("client", id);
      expect(edited.created).toEqual(untouched.created);
      expect(edited.changed.by).toBe(person.Boris);
      await sameMoment(edited.changed.at);
    }));

    test("one the app made by itself: the system, and an import is not said to be its work", isolated(async () => {
      const id = await bench.client();
      expect((await ask("client", id)).created).toMatchObject({ by: null, system: false });
      await require("../../src/shared/events/emit").audit(c, { actorUserId: null, action: "client.created", moduleKey: "MOD-03", entityRef: `client:${id}` });
      const made = await ask("client", id);
      expect(made.created).toMatchObject({ by: null, system: true });
      expect(made.changed).toEqual({ ...made.created, outside: false });
    }));

    test("one older than the trail, whose table remembers who entered it", isolated(async () => {
      await c.query("UPDATE treasury_account SET created_at = now() - interval '400 days', created_by = $2 WHERE treasury_account_id = $1", [bank.treasury_account_id, actor.Carine.user_id]);
      expect((await ask("treasury_account", bank.treasury_account_id)).created.by).toBe(person.Carine);
    }));

    test("a quotation the client accepted from its link: somebody without an account here", isolated(async () => {
      now("Aicha");
      const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
      const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId });
      await bench.send(id);
      expect(await ask("quotation", id)).toMatchObject({ created: { by: person.Aicha }, changed: { by: person.Aicha, outside: false } });
      await c.query("DELETE FROM record_change");
      await svc.quotations.accept(c, { id, actor: {}, by: { name: "Client Buyer", email: "buyer@client.test" }, via: "LINK" });
      expect(await ask("quotation", id)).toMatchObject({ created: { by: person.Aicha }, changed: { by: null, outside: true } });
    }));

    test("a record that is not there, or was removed", isolated(async () => {
      await expect(ask("client", randomUUID())).rejects.toMatchObject({ status: 404 });
    }));
  });

  describe("who approved it, or posted it", () => {
    test("an invoice, and the note that credits it", isolated(async () => {
      now("Aicha");
      const file = await acceptedFile();
      const id = await owner.draft(file);
      expect((await ask("invoice", id)).decided).toBeNull();
      now("Boris");
      await svc.invoices.submit(c, { invoiceId: await require("./helpers/settled-file").explained(c, id), entryDate: today, actor: bench.actor });
      const posted = await ask("invoice", id);
      expect(posted).toMatchObject({ created: { by: person.Aicha }, decided: { says: "POSTED", by: person.Boris } });
      await sameMoment(posted.decided.at);

      now("Carine");
      const note = await credit(id);
      expect((await ask("invoice", note)).decided).toMatchObject({ says: "POSTED", by: person.Carine });
    }));

    test("a quotation, until its price changes; then whoever approves it again", isolated(async () => {
      now("Aicha");
      const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
      const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId });
      expect((await ask("quotation", id)).decided).toBeNull();
      await svc.quotations.approvedByChain(c, { id, actor: actor.Boris });
      expect((await ask("quotation", id)).decided).toMatchObject({ says: "APPROVED", by: person.Boris });

      await svc.quotations.updateDraft(c, { id, patch: { notes: "Two containers, not one" }, actor: actor.Aicha });
      expect((await ask("quotation", id)).decided).toBeNull();
      await svc.quotations.approvedByChain(c, { id, actor: actor.Carine });
      expect((await ask("quotation", id)).decided).toMatchObject({ says: "APPROVED", by: person.Carine });
    }));

    test("a paper no rule asks anybody to approve: nobody approved it, so nobody is named", isolated(async () => {
      now("Aicha");
      const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
      const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId });
      await svc.quotations.submitForApproval(c, { id, actor: bench.actor });
      expect((await one("SELECT approval_state FROM quotation WHERE quotation_id = $1", [id])).approval_state).toBe("APPROVED");
      expect((await ask("quotation", id)).decided).toBeNull();
    }));

    test("a costing, until it is opened again to be corrected", isolated(async () => {
      const { dossierId } = await bench.newFile("SEA_FREIGHT_IMPORT", {});
      const made = await svc.costings.createDraft(c, {
        data: { dossier_id: dossierId, lines: [{ dictionary_item_id: (await one("SELECT dictionary_item_id AS id FROM dictionary_item WHERE code = $1", [`#D${tag}`])).id, label: "Customs duties", qty: 1, unit_cost: 50000, is_disbursement: true }] },
        actor: actor.Aicha,
      });
      const id = made.costing_id;
      await svc.costings.setStatus(c, { id, to: "SUBMIT_APPROVAL", actor: actor.Aicha });
      expect((await ask("costing", id)).decided).toBeNull();
      await svc.costings.setStatus(c, { id, to: "APPROVE", actor: actor.Boris });
      expect(await ask("costing", id)).toMatchObject({ created: { by: person.Aicha }, decided: { says: "APPROVED", by: person.Boris } });
      // Asked to be opened: it is approved until somebody opens it.
      await svc.costings.unlockTransition(c, { id, action: "REQUEST_UNLOCK", reason: "The carrier changed its rate", actor: actor.Aicha });
      expect((await ask("costing", id)).decided).toMatchObject({ by: person.Boris });
      await svc.costings.unlockTransition(c, { id, action: "UNLOCK", actor: actor.Carine });
      expect((await ask("costing", id)).decided).toBeNull();
    }));

    test("a transit order, until it is unlocked", isolated(async () => {
      const { dossierId } = await bench.newFile("SEA_FREIGHT_IMPORT", {});
      const orders = at("operations/transit_order/transit_order.service");
      const { transit_order_id: id } = await orders.create(c, {
        dossierId, customsRegime: "IM4", serviceDirection: "IMPORT", declaredValue: 1000, lines: [{ label: "Crates", packages: 2 }], actor: actor.Aicha,
      });
      // What the approval chain does once its last step is answered.
      await require("../../src/services/workflow/on-approved").dispatch(c, `transit_order:${id}`, actor.Boris);
      expect((await ask("transit_order", id)).decided).toMatchObject({ says: "APPROVED", by: person.Boris });
      await orders.unlock(c, { id, reason: "The weight was wrong", actor: actor.Aicha });
      expect((await ask("transit_order", id)).decided).toBeNull();
    }));

    test("a receipt, until it is taken back", isolated(async () => {
      now("Carine");
      const file = await acceptedFile();
      await bill(file);
      const id = await receive(file.clientId, TOTAL);
      expect((await ask("payment_receipt", id)).decided).toMatchObject({ says: "POSTED", by: person.Carine });
      const { entry_id: entryId } = await one("SELECT entry_id FROM payment_receipt WHERE receipt_id = $1", [id]);
      expect((await ask("journal_entry", entryId)).decided).toMatchObject({ says: "POSTED", by: person.Carine });
      await at("master/treasury_account/treasury_account.service").reverseEntry(c, { accountId: bank.treasury_account_id, entryId, reason: "Returned unpaid", actor: bench.actor });
      expect((await ask("payment_receipt", id)).decided).toBeNull();
    }));

    test("where one line of the trail records every change of status, only the approval counts", isolated(async () => {
      const { audit } = require("../../src/shared/events/emit");
      const { payroll_run_id: id } = await one("INSERT INTO payroll_run (period_code, entity_id, status) VALUES ('2031-01', $1, 'SUBMITTED') RETURNING payroll_run_id", [ENTITY]);
      const moved = async (status, who) => {
        await c.query("UPDATE payroll_run SET status = $2 WHERE payroll_run_id = $1", [id, status]);
        await audit(c, { actorUserId: who.user_id, action: "payroll.status_changed", moduleKey: "MOD-17", entityRef: `payroll_run:${id}`, after: { status } });
        return (await ask("payroll_run", id)).decided;
      };
      expect(await moved("SUBMITTED", actor.Aicha)).toBeNull();
      expect(await moved("APPROVED", actor.Boris)).toMatchObject({ says: "APPROVED", by: person.Boris });
      expect(await moved("DISBURSED", actor.Carine)).toMatchObject({ says: "APPROVED", by: person.Boris });
      expect(await moved("REJECTED", actor.Carine)).toBeNull();
    }));

    /** A status misspelt would leave every record of its kind approved by nobody, and nothing would say so. */
    test("every status an approval stands on is one its table takes", async () => {
      const DECISIONS = at("record_details/record_details.decisions");
      for (const [kind, { stands, to }] of Object.entries(DECISIONS)) {
        const [, column, few, single] = /(\w+) (?:IN \(([^)]+)\)|= ('[^']+'))/.exec(stands);
        const { rows } = await c.query(
          `SELECT pg_get_constraintdef(k.oid) AS def FROM pg_constraint k
            WHERE k.conrelid = $1::regclass AND k.contype = 'c' AND pg_get_constraintdef(k.oid) ~ ('CHECK \\(+' || $2 || ' = ANY')`,
          [KINDS[kind].table, column]);
        const taken = rows.flatMap((r) => [...r.def.matchAll(/'([^']+)'/g)].map((m) => m[1]));
        const named = [...(few || single).matchAll(/'([^']+)'/g)].map((m) => m[1]).concat(to || []);
        // One whose list the table does not keep is named, so a new one is looked at.
        if (!taken.length) expect(["debt_engagement", "hr_sanction", "quotation", "transit_order", "delivery_note"]).toContain(kind);
        else expect([kind, named.filter((s) => !taken.includes(s))]).toEqual([kind, []]);
      }
    });
  });

  test("every kind of record answers, in LIVE and in TEST", isolated(async () => {
    const { hasDetails } = at("record_details/record_details.service");
    for (const schema of ["live", "sandbox"]) {
      await c.query(`SET LOCAL search_path TO ${schema}, public`);
      for (const kind of Object.keys(KINDS).filter(hasDetails)) {
        const { table, pk } = KINDS[kind];
        const row = await one(`SELECT ${pk} AS id FROM ${table} LIMIT 1`);
        const asked = ask(kind, row ? String(row.id) : pk === "code" ? "NONE" : randomUUID());
        if (row) expect(Object.keys(await asked)).toEqual(expect.arrayContaining(["created", "changed", "decided"]));
        else await expect(asked).rejects.toMatchObject({ status: 404 });
      }
    }
  }));

  test("a company TEST shows a copy of: who entered it and changed it, in LIVE", isolated(async () => {
    const { audit } = require("../../src/shared/events/emit");
    const { entity_id: id } = await one("INSERT INTO live.corporate_entity (code, legal_name) VALUES ($1, 'Copied Company') RETURNING entity_id", [`CP${tag}`]);
    const said = (who, action) => audit(c, { actorUserId: actor[who].user_id, action, moduleKey: "MOD-01", entityRef: `corporate_entity:${id}` });
    await said("Aicha", "corporate_entity.created");
    await said("Boris", "corporate_entity.updated");
    await c.query("SET LOCAL search_path TO sandbox, public");
    expect(await ask("corporate_entity", id)).toMatchObject({ created: { by: person.Aicha }, changed: { by: person.Boris } });
  }));

  describe("a client's last activity", () => {
    /** Somebody who approves clients, and may open these other modules. */
    async function approver(...modules) {
      const { role_id: roleId } = await one("INSERT INTO role (code, name) VALUES ($1, 'Client desk') RETURNING role_id", [`DESK_${tag}_${modules.join("_")}`]);
      for (const key of ["MOD-03", "MOD-04", ...modules]) {
        await c.query("INSERT INTO permission (role_id, module_key, can_read, can_approve) VALUES ($1, $2, true, $3)", [roleId, key, key === "MOD-03" || key === "MOD-04"]);
      }
      return { user_id: actor.Aicha.user_id, role_ids: [roleId], is_ceo: false };
    }
    const lastOf = async (id, user, kind = "client") => {
      const { last_activity: last } = await ask(kind, id, { user });
      return last && { what: last.what, day: new Date(last.at).toISOString().slice(0, 10) };
    };
    /** An email of theirs, in a mailbox only this person opens. */
    async function email(ref, days, { of = "Aicha", folder = "INBOX" } = {}) {
      const { email_connection_id: box } = await one(
        "INSERT INTO email_connection (email_address, owner_user_id, kind) VALUES ($1, $2, 'PERSONAL') RETURNING email_connection_id", [`${randomUUID()}@example.test`, actor[of].user_id]);
      const { email_thread_id: thread } = await one(
        "INSERT INTO email_thread (email_connection_id, thread_key, subject, entity_ref) VALUES ($1, $2, 'Rates for June', $3) RETURNING email_thread_id", [box, randomUUID(), ref]);
      await c.query(
        `INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, subject, received_at)
         VALUES ($1, $2, 'IN', $3, 'buyer@client.test', 'Rates for June', $4)`, [thread, box, folder, daysAgo(days)]);
    }

    test("is the latest of what the reader may open, each paper by its own date", isolated(async () => {
      const id = await bench.client();
      expect(await lastOf(id, await approver("MOD-29", "MOD-27", "MOD-51", "MOD-52", "MOD-50", "MOD-64C", "MOD-72"))).toBeNull();

      const { dossierId } = await bench.newFile("SEA_FREIGHT_IMPORT", {}, id);
      await c.query("UPDATE dossier SET created_at = $2 WHERE dossier_id = $1", [dossierId, daysAgo(60)]);
      // Brought in today with last month's date: it is last month's activity.
      await c.query("INSERT INTO invoice (entity_id, client_id, type, issued_on) VALUES ($1, $2, 'FINAL', $3)", [ENTITY, id, day(30)]);
      await c.query("INSERT INTO payment_receipt (client_id, method, amount, received_on) VALUES ($1, 'BANK', 1000, $2)", [id, day(20)]);

      // Nothing is said to somebody who may open none of it, and "none" would be wrong.
      expect(await lastOf(id, await approver())).toBeUndefined();
      expect(await lastOf(id, await approver("MOD-29"))).toEqual({ what: "FILE", day: day(60) });
      expect(await lastOf(id, await approver("MOD-29", "MOD-51"))).toEqual({ what: "INVOICE", day: day(30) });
      expect(await lastOf(id, await approver("MOD-52", "MOD-29"))).toEqual({ what: "PAYMENT", day: day(20) });
      expect(await lastOf(id, CEO)).toEqual({ what: "PAYMENT", day: day(20) });
    }));

    test("counts an email only for whoever may open it, and not one thrown away", isolated(async () => {
      const id = await bench.client();
      const ref = `client:${id}`;
      const desk = await approver("MOD-72");
      await email(ref, 9);
      await email(ref, 4, { of: "Boris" });
      await email(ref, 2, { folder: "TRASH" });
      expect(await lastOf(id, desk)).toEqual({ what: "MESSAGE", day: day(9) });
      expect(await lastOf(id, { ...desk, user_id: actor.Boris.user_id })).toEqual({ what: "MESSAGE", day: day(4) });
      expect(await lastOf(id, await approver("MOD-29"))).toBeUndefined();
    }));

    test("a paper dated ahead of today is not activity to come", isolated(async () => {
      const id = await bench.client();
      await c.query("INSERT INTO payment_receipt (client_id, method, amount, received_on, created_at) VALUES ($1, 'CHEQUE', 1000, $2, $3)", [id, day(-15), daysAgo(3)]);
      expect(await lastOf(id, CEO)).toEqual({ what: "PAYMENT", day: day(3) });
    }));

    test("a supplier's: our orders, their bills, and what we paid", isolated(async () => {
      const { supplier_id: id } = await one("INSERT INTO supplier_master (name) VALUES ($1) RETURNING supplier_id", [`Example Supplies ${tag}`]);
      await c.query("INSERT INTO purchase_order (supplier_id, created_at) VALUES ($1, $2)", [id, daysAgo(50)]);
      expect(await lastOf(id, await approver("MOD-60"), "supplier")).toEqual({ what: "ORDER", day: day(50) });
      const { supplier_invoice_id: bill1 } = await one(
        "INSERT INTO supplier_invoice (entity_id, supplier_id, invoice_date, no_po_reason) VALUES ($1, $2, $3, 'URGENT') RETURNING supplier_invoice_id", [ENTITY, id, day(12)]);
      expect(bill1).toBeTruthy();
      expect(await lastOf(id, await approver("MOD-60", "MOD-61"), "supplier")).toEqual({ what: "INVOICE", day: day(12) });
      expect(await lastOf(id, await approver("MOD-60", "MOD-72"), "supplier")).toEqual({ what: "ORDER", day: day(50) });
    }));
  });

  /** doc/COMPANY_WALL.md: two companies in one workspace, whose people do not see each other. */
  describe("behind the company wall", () => {
    let w;
    let live;
    const through = (viewer) => (fn) => live.as(viewer, () => fn(c));

    beforeAll(async () => {
      await wall.ensureRole(c);
      await c.query("SAVEPOINT the_wall");
      w = await wall.world(c, `D${tag}`);
      live = wall.reader(c);
      await wall.turn(c, true, { inTransaction: true });
    }, 60000);
    afterAll(() => c.query("ROLLBACK TO SAVEPOINT the_wall"));

    test("a record of the other company's people is not there", async () => {
      expect(await ask("employee", w.abe.staff, { db: through(w.ann) })).toMatchObject({ created: { by: null } });
      await expect(ask("employee", w.sue.staff, { db: through(w.ann) })).rejects.toMatchObject({ status: 404 });
    });

    test("a colleague of the other company is named as their company, whoever they are to the record", isolated(async () => {
      const clients = at("master/client_master/client_master.service");
      const { client_id: id } = await clients.create(c, { data: { name: `Shared Client ${tag}`, legal_name: `Shared Client ${tag}` }, actor: { user_id: w.sue.user }, enforceRequired: false });
      await clients.update(c, { id, patch: { website: "https://shared.example" }, actor: { user_id: w.sam.user } });
      expect(await ask("client", id, { db: through(w.ann) })).toMatchObject({ created: { by: w.south.name }, changed: { by: w.south.name, outside: false } });
      expect(await ask("client", id, { db: through(w.sue) })).toMatchObject({ created: { by: w.sue.name }, changed: { by: w.sam.name } });
      expect(await ask("client", id, { db: through(w.ceo) })).toMatchObject({ created: { by: w.sue.name }, changed: { by: w.sam.name } });
    }));
  });
});
