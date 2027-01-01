"use strict";

/**
 * Every email that leaves for a client, a supplier or a candidate, and the
 * language it is in (decision D13; the portal invitation of 01/01/2027), on
 * real Postgres. The company itself works in French in all of it.
 *
 *   their own, else their company's, else English. Never the forwarder's.
 *
 * `WRITTEN` asks each email itself. Every other registered send point is below
 * it with the reason it is not asked, and a new one that is in neither list
 * fails here.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips otherwise.
 */
jest.mock("sanitize-html", () => Object.assign((h) => String(h), { defaults: { allowedTags: [], allowedAttributes: {} } }));

const crypto = require("crypto");

const d = process.env.DATABASE_URL ? describe : describe.skip;

/** In the language of what it answers or carries, which is settled before the email is written. */
const SETTLED = {
  "quotation.sent": "the quotation's own language, which a person picks",
  "quotation.accepted": "the quotation's own language",
  "compliance.chase": "the language of the request it chases",
  "compliance.send_back": "the language of the request it answers",
  "client.application.signed": "the language they filled the form in",
  "client.application.unsigned": "the language they filled the form in",
  "client.application.decided": "the language they filled the form in",
  "site.quote.ack": "the language they used the website in, else English",
  "document.share": "the language of the paper that is sent",
  "intake.reply": "typed by a person",
  "recruitment.reply": "the language picked in the window, which opens on the one they applied in",
};

/** Read by our own people: they work in the company's language, or their own. */
const STAFF = new Set([
  "auth.password_reset", "auth.email_changed", "client.application.notify", "employee.documents_requested", "notification.alert",
  "notification.security", "payslip.sent", "site.enquiry.notify", "system.test",
]);

d("the language of every email to somebody outside", () => {
  let pool;
  let c;
  const left = [];
  const tag = crypto.randomBytes(3).toString("hex");
  const AMA = `ama.${tag}@client.test`;
  const SAM = `sam.${tag}@supplier.test`;
  const ids = {};
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  /** The language of the one email this sends. */
  const sent = async (send) => {
    const before = left.length;
    await send();
    expect(left.length).toBe(before + 1);
    return left[before].language;
  };
  const TENANT = { tenant_id: crypto.randomUUID(), slug: "trial" };
  const window = { ctx: { actor: { user_id: null }, mail: null, env: "live", slug: null }, choice: {}, into: null };

  const auth = require("../../src/modules/portal_auth/portal_auth.service");
  const admin = require("../../src/modules/portal/portal_admin.service");
  const notify = require("../../src/modules/portal/portal_notify.service");
  const papers = require("../../src/modules/vault/compliance_flag/compliance_request.service");
  const signing = require("../../src/modules/vault/signature_request/signature_request.language");
  const enquiry = require("../../src/modules/sales/public_intake/enquiry-mail.service");
  const receipt = require("../../src/modules/hr/candidate/candidate.receipt");
  const candidates = require("../../src/modules/hr/candidate/candidate.service");

  const invited = (q) => auth.inviteUser(c, { email: AMA, fullName: "Ama Trial", origin: "https://portal.test", tenantName: "Forwarder", window, ...q });
  const signs = (docType, id) => signing.languageFor(c, { docType, entityRef: `${docType.toLowerCase()}:${id}`, party: { source_ref: `client_contact:${ids.contact}` } });

  /** Each email as it leaves: [send point, what it is, who reads it, the language it came out in]. */
  const WRITTEN = [
    ["portal.invite", "the invitation from the client's page", "client", async () => {
      const languageOf = await admin.languages(c, { clientId: ids.client, emails: [AMA] });
      return sent(() => invited({ language: languageOf(AMA) }));
    }],
    ["portal.invite", "the invitation from Users & Access", "client", () => sent(() => invited({}))],
    ["portal.invite", "the sign-in code of the portal", "client", async () => {
      await c.query("DELETE FROM portal_login_code WHERE portal_user_id = $1", [ids.user]);
      return sent(() => auth.requestCode(c, { email: AMA, tenantName: "Forwarder" }));
    }],
    ["portal.invite", "the new password of the portal", "client", () =>
      sent(() => auth.requestReset(c, { email: AMA, origin: "https://portal.test", tenantName: "Forwarder" }))],
    ["portal.notify", "what the portal tells them", "client", async () => {
      await c.query("DELETE FROM portal_notify_sent WHERE client_id = $1", [ids.client]);
      await c.query("DELETE FROM portal_notify_outbox WHERE client_id = $1", [ids.client]);
      await c.query("INSERT INTO portal_notify_outbox (client_id, topic, event_key, item_ref) VALUES ($1, 'REQUESTS', 'portal.request_created', $2)", [ids.client, `client_request:${ids.request}`]);
      return sent(() => notify.deliver(c, { tenant: TENANT, clientId: ids.client, topic: "REQUESTS", stage: "email" }));
    }],
    ["portal.notify", "Ask the Client", "client", async () => (await notify.askEmail(c, { clientId: ids.client, requestId: ids.request, to: AMA, tenant: TENANT })).language],
    ["compliance.request", "the papers asked of a client", "client", async () => (await papers.options(c, { kind: "client", partyId: ids.client })).language],
    ["compliance.request", "the papers asked of a supplier", "supplier", async () => (await papers.options(c, { kind: "supplier", partyId: ids.supplier })).language],
    ["signature.request", "the link to sign a delivery note", "client", () => signs("DELIVERY_NOTE", ids.note)],
    ["transit_order.sent", "a transit order", "client", () => signs("TRANSIT_ORDER", ids.order)],
    ["delivery_note.sent", "a delivery note", "client", () => signs("DELIVERY_NOTE", ids.note)],
    ["invoice.issued", "an invoice and its papers", "client", () => signs("FINAL_INVOICE", ids.invoice)],
    ["site.enquiry.ack", "the answer to a message on the website", "stranger", async (theirs) => {
      await c.query("UPDATE contact_enquiry SET visitor_acked_at = NULL, inbox_notified_at = now() WHERE contact_enquiry_id = $1", [ids.enquiry]);
      const out = await enquiry.deliverEnquiry(c, { enquiryId: ids.enquiry, tenantName: "Forwarder", siteOrigin: "https://site.test", language: theirs });
      expect(out.ack).toBe("sent");
      return /Nous avons|Merci|Bonjour|Madame/.test(left[left.length - 1].text) ? "fr" : "en";
    }],
    ["recruitment.received", "the receipt of an application", "candidate", async () => {
      await c.query("UPDATE job_applicant SET acknowledged_at = NULL WHERE applicant_id = $1", [ids.applicant]);
      return sent(() => receipt.deliver(c, { applicantId: ids.applicant, tenantName: "Forwarder" }));
    }],
    ["recruitment.reply", "an email to a candidate nobody picked a language for", "candidate", async () =>
      (await candidates.renderTemplate(c, { id: ids.applicant, key: "rejection" })).language],
  ];

  /** What each reader has said, and what their company's file says. */
  const says = async (theirs, company) => {
    await c.query("UPDATE client_contact SET language = $2 WHERE contact_id = $1", [ids.contact, theirs]);
    await c.query("UPDATE client_master SET preferred_language = $2 WHERE client_id = $1", [ids.client, company]);
    await c.query("UPDATE supplier_contact SET language = $2 WHERE supplier_id = $1", [ids.supplier, theirs]);
    await c.query("UPDATE supplier_master SET preferred_language = $2 WHERE supplier_id = $1", [ids.supplier, company]);
    await c.query("UPDATE job_applicant SET applied_language = $2 WHERE applicant_id = $1", [ids.applicant, theirs]);
  };
  const all = async (theirs, company) => {
    await says(theirs, company);
    const out = {};
    for (const [point, what, reader, written] of WRITTEN) {
      // Somebody who applied or wrote on the website has no company with us.
      const wanted = theirs || (["client", "supplier"].includes(reader) && company) || "en";
      out[`${point}: ${what}`] = { came: await written(theirs), wanted };
    }
    return out;
  };
  const wrong = (found) => Object.entries(found).filter(([, v]) => v.came !== v.wanted);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("BEGIN");
    jest.spyOn(require("../../src/services/email.service"), "send").mockImplementation(async (_c, m) => { left.push(m); return { sent: true }; });
    jest.spyOn(require("../../src/services/tenant/registry.service"), "publicSurfaceOrigin").mockResolvedValue("https://portal.test");
    await c.query("UPDATE corporate_entity SET default_language = 'fr'");
    await c.query("DELETE FROM paper_language");
    const { entity_id: entity } = await one("INSERT INTO corporate_entity (code, legal_name, country_code, default_language) VALUES ($1, 'French Company', 'CM', 'fr') RETURNING entity_id", [`O${tag}`]);
    const put = async (key, sql, params) => { ids[key] = Object.values(await one(sql, params))[0]; };
    await put("client", "INSERT INTO client_master (name, entity_id) VALUES ('Trial Client', $1) RETURNING client_id", [entity]);
    await put("contact", "INSERT INTO client_contact (client_id, name, email, is_primary) VALUES ($1, 'Ama Trial', $2, true) RETURNING contact_id", [ids.client, AMA]);
    await put("supplier", "INSERT INTO supplier_master (name) VALUES ('Trial Supplier') RETURNING supplier_id", []);
    await put("supplierContact", "INSERT INTO supplier_contact (supplier_id, name, email, is_primary) VALUES ($1, 'Sam Trial', $2, true) RETURNING contact_id", [ids.supplier, SAM]);
    await put("dossier", "INSERT INTO dossier (entity_id, client_id, ref) VALUES ($1, $2, $3) RETURNING dossier_id", [entity, ids.client, `F-${tag}`]);
    await put("order", "INSERT INTO transit_order (entity_id, dossier_id) VALUES ($1, $2) RETURNING transit_order_id", [entity, ids.dossier]);
    await put("note", "INSERT INTO delivery_note (entity_id, dossier_id) VALUES ($1, $2) RETURNING delivery_note_id", [entity, ids.dossier]);
    await put("invoice", "INSERT INTO invoice (entity_id, client_id, dossier_id, type) VALUES ($1, $2, $3, 'FINAL') RETURNING invoice_id", [entity, ids.client, ids.dossier]);
    await put("access", "INSERT INTO portal_access (portal, subject_email, client_id) VALUES ('CLIENT', $1, $2) RETURNING portal_access_id", [AMA, ids.client]);
    await put("user", "INSERT INTO portal_user (email, full_name, password_hash, last_login_at) VALUES ($1, 'Ama Trial', 'x', now()) RETURNING portal_user_id", [AMA]);
    await put("request", "INSERT INTO client_request (client_id, title) VALUES ($1, 'Packing list') RETURNING client_request_id", [ids.client]);
    await put("enquiry", "INSERT INTO contact_enquiry (name, email, message) VALUES ('Vera Trial', 'vera@site.test', 'Hello') RETURNING contact_enquiry_id", []);
    await put("vacancy", "INSERT INTO vacancy (title, entity_id) VALUES ('Trial Officer', $1) RETURNING vacancy_id", [entity]);
    await put("applicant", "INSERT INTO job_applicant (vacancy_id, full_name, email, source) VALUES ($1, 'Theo Trial', 'theo@home.test', 'careers') RETURNING applicant_id", [ids.vacancy]);
  });
  afterAll(async () => {
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  test("nothing chosen anywhere: English, though the company works in French", async () => {
    expect(wrong(await all(null, null))).toEqual([]);
  });

  test("their company's file says so", async () => {
    expect(wrong(await all(null, "fr"))).toEqual([]);
    expect(wrong(await all(null, "en"))).toEqual([]);
  });

  test("their own comes before their company's", async () => {
    expect(wrong(await all("en", "fr"))).toEqual([]);
    expect(wrong(await all("fr", "en"))).toEqual([]);
  });

  test("what they chose in the portal comes before what we wrote down", async () => {
    await says("fr", "fr");
    await c.query("INSERT INTO portal_notify_setting (client_id, subject_email, language, email_off, push_off) VALUES ($1, $2, 'en', '{}', '{}')", [ids.client, AMA]);
    const portal = WRITTEN.filter(([point]) => point.startsWith("portal."));
    for (const [, what, , written] of portal) expect([what, await written()]).toEqual([what, "en"]);
    await c.query("DELETE FROM portal_notify_setting WHERE client_id = $1", [ids.client]);
  });

  test("every kind of email we send is in one of the lists", async () => {
    const { rows } = await c.query("SELECT send_point_key AS key FROM mail_send_point WHERE is_wired ORDER BY 1");
    const known = new Set([...WRITTEN.map(([point]) => point), ...Object.keys(SETTLED), ...STAFF]);
    expect(rows.map((r) => r.key).filter((key) => !known.has(key))).toEqual([]);
  });
});
