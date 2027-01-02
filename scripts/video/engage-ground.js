"use strict";
/**
 * What General Enquiries, Success Stories and Procurement stand on (doc/manual/sales-website.md, procurement.md):
 * messages from the website at each place on their road, a story still a draft and one signed off, and purchases
 * that wait for somebody: a request to approve, one to order, an order to approve, one half arrived, one whose
 * unlocking was asked.
 *
 * TEST only, made once, through the product's own services, so a sample never shows a state the product cannot
 * reach. Every person, company and figure is invented, and nothing is emailed. The one thing written straight to
 * its table is the supplier, already verified and approved, as ground.js writes its own.
 *
 * It runs after people-ground.js, and needs the cast (the buyer is Gaston).
 */
const ground = require("./ground");
const { emailOf } = require("./cast");
const { silently, colleague } = require("./people-ground");

const SUPPLIER = "Papeterie du Wouri SARL";

/** Newest last. `then` is what the team did with it. */
const MESSAGES = Object.freeze([
  {
    at: "2026-11-23T09:12:00+01:00", then: "closed",
    data: { name: "Irène Mballa", email: "irene.mballa@example.com", phone: "+237 699 18 42 07", subject: "Internship in January", enquiry_type: "CAREERS", origin_page: "/careers", message: "Hello, I am finishing a diploma in transport and logistics in Douala. Do you take interns in January?" },
  },
  {
    at: "2026-11-27T15:40:00+01:00", then: "read",
    data: { name: "Olivier Tamo", company_name: "Agence Rivage", email: "olivier.tamo@rivage.example", subject: "Partnership for deliveries in Garoua", enquiry_type: "PARTNERSHIP", origin_page: "/contact", message: "We run six trucks out of Garoua and would like to carry your northern deliveries. Whom should we speak to?" },
  },
  {
    at: "2026-11-30T17:25:00+01:00", then: "new",
    data: { name: "Sandrine Beyala", company_name: "Savonnerie du Mungo", email: "sandrine.beyala@savonnerie-mungo.example", phone: "+237 677 90 31 15", subject: "Two containers of palm oil soap base", enquiry_type: "GENERAL_ENQUIRY", origin_page: "/services/sea-freight", message: "Good afternoon. We expect two 20 foot containers from Abidjan in January. Can you clear them at Douala and bring them to Nkongsamba? What do you need from us to give a price?" },
  },
  {
    at: "2026-12-01T08:05:00+01:00", then: "new",
    data: { name: "Martial Ewane", phone: "+237 655 08 77 20", subject: "Opening hours", enquiry_type: "GENERAL_ENQUIRY", origin_page: "/contact", message: "Is your Douala office open on Saturday morning? Please call me, I have no email." },
  },
]);

/** Without figures: a story whose KPIs are filled in cannot be saved today (doc/GUIDE_CHECK_ENGAGE.md). */
const STORIES = Object.freeze([
  {
    title: "Cement Equipment Cleared in Four Days", signed: false,
    data: {
      service_category: "Sea freight import", headline: "A kiln part that could not wait",
      executive_summary: "The plant was stopped. The part left the port four days after the ship berthed.",
      operations_execution: "The papers were checked before the ship arrived, and the truck was waiting at the gate.",
    },
  },
  {
    title: "A Season of Deliveries to the North", signed: true,
    data: {
      service_category: "Hinterland transport", headline: "Eighteen trips without a late arrival",
      executive_summary: "Eighteen truckloads reached Garoua on the day that was promised.",
      operations_execution: "Two drivers took each load, with a fixed stop in Ngaoundéré.",
    },
  },
]);

const once = async (client, sql, params) => (await client.query(sql, params)).rows[0];

async function messages(client, { arlette, log }) {
  const intake = require("../../src/modules/sales/public_intake/public_intake.service");
  const enquiries = require("../../src/modules/sales/inbound_intake/inbound_intake.service");
  for (const m of MESSAGES) {
    if (await once(client, "SELECT 1 FROM contact_enquiry WHERE subject = $1", [m.data.subject])) continue;
    log(`TEST data: a website message, ${m.data.subject}`);
    await intake.submitContact(client, { ...m.data });
    const { contact_enquiry_id: id } = await once(client, "SELECT contact_enquiry_id FROM contact_enquiry WHERE subject = $1", [m.data.subject]);
    await client.query("UPDATE contact_enquiry SET created_at = $2 WHERE contact_enquiry_id = $1", [id, m.at]);
    if (m.then !== "new") await enquiries.markRead(client, { id, actor: arlette });
    if (m.then === "closed") await enquiries.triageEnquiry(client, { id, close: true, actor: arlette });
  }
}

async function stories(client, { arlette, nadege, log }) {
  const service = require("../../src/modules/sales/success_story/success_story.service");
  const file = await once(client, "SELECT dossier_id, client_id FROM dossier WHERE status IN ('COMPLETED', 'FINANCIALLY_PENDING', 'CLOSED') ORDER BY ref LIMIT 1");
  if (!file) return;
  for (const s of STORIES) {
    if (await once(client, "SELECT 1 FROM success_story WHERE title = $1", [s.title])) continue;
    log(`TEST data: a success story, ${s.title}`);
    const made = await service.create(client, { data: { title: s.title, client_id: file.client_id, dossier_ids: [file.dossier_id], ...s.data }, actor: arlette });
    if (s.signed) await service.signOff(client, { id: made.success_story_id, actor: nadege });
  }
}

/** The approver of the chain decides it and types their password, as on the screen. */
async function decide(client, identity, entityRef, boss) {
  const workflow = require("../../src/modules/workflow/workflow.service");
  const proofs = require("../../src/modules/vault/document_signature/signing-proof.service");
  const task = await once(client, "SELECT approval_task_id FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [entityRef]);
  if (!task) throw new Error(`Nothing waits for approval on ${entityRef}.`);
  const proof = await proofs.fromRequest({ body: { proof: { password: ground.PASSWORD } }, user: boss, identityDb: (fn) => fn(identity) });
  await workflow.actApproval(client, { approvalTaskId: task.approval_task_id, action: "approve", actor: { ...boss, is_ceo: true, role_ids: [] }, proof });
}

async function purchases(client, identity, { gaston, brice, patrick, entityId, log }) {
  if (await once(client, "SELECT 1 FROM supplier_master WHERE name = $1", [SUPPLIER])) return;
  const requests = require("../../src/modules/procurement/purchase_request/purchase_request.service");
  const orders = require("../../src/modules/procurement/purchase_order/purchase_order.service");
  const receipts = require("../../src/modules/procurement/goods_received/goods_received.service");
  const { supplier_id: supplierId } = await once(client,
    `INSERT INTO supplier_master (ref, name, legal_name, niu, rccm, email, address, city, country_code, default_currency,
                                  registration_status, verification_status, avl_status, compliance_state, is_active)
     VALUES ('SBX-SUP-0101', $1, $1, 'M0715SBX0101', 'RC/DLA/2015/B/0731', 'commandes@papeterie-wouri.example', 'Rue Joffre, Akwa', 'Douala', 'CM', 'XAF',
             'ACTIVE', 'VERIFIED', 'APPROVED', 'OK', true) RETURNING supplier_id`, [SUPPLIER]);
  const line = async (label, qty, price) => {
    const item = await once(client, "SELECT dictionary_item_id FROM dictionary_item WHERE label_en = $1", [label]);
    return { dictionary_item_id: item.dictionary_item_id, label, qty, unit_price: price };
  };
  const ask = async (justification, lines, who, then) => {
    log(`TEST data: a purchase request, ${justification}`);
    const pr = await requests.createDraft(client, { requestedBy: who.user_id, justification, lines, actor: who });
    if (then === "draft") return pr;
    await requests.transition(client, { id: pr.pr_id, to: "SUBMITTED", entityId, actor: who });
    if (then === "approved") await decide(client, identity, `purchase_request:${pr.pr_id}`, patrick);
    return pr;
  };
  const order = async (pr, items, then) => {
    const po = await orders.createDraft(client, { prId: pr.pr_id, supplierId, items, actor: gaston, currency: "XAF", delivery_on: "2026-12-10", pay_days: 30 });
    await orders.transition(client, { poId: po.po_id, to: "ISSUED_LOCKED", entityId, actor: gaston });
    if (then === "waiting") return po;
    await decide(client, identity, `purchase_order:${po.po_id}`, patrick);
    return po;
  };
  const paper = await line("Paper", 40, 3500);
  const ink = await line("Ink", 6, 45000);
  const chairs = await line("Office Supplies & Furniture", 8, 65000);
  const printers = await line("Printers", 2, 185000);
  await ask("Two printers for the Douala Port office", [printers], brice, "submitted");
  await ask("Paper and ink for the first quarter", [paper, ink], brice, "approved");
  await order(await ask("Chairs for the meeting room", [chairs], gaston, "approved"), [chairs], "waiting");
  const half = await order(await ask("Paper for the operations desk", [paper], brice, "approved"), [paper], "approved");
  await receipts.record(client, { poId: half.po_id, lines: [{ dictionary_item_id: paper.dictionary_item_id, label: paper.label, received: 25 }], actor: gaston });
  const unlock = await order(await ask("Ink for the accounts office", [ink], gaston, "approved"), [ink], "approved");
  await orders.unlockTransition(client, { poId: unlock.po_id, action: "REQUEST_UNLOCK", reason: "The supplier now sells this ink in boxes of four, not six", actor: gaston });
}

/**
 * The shipped Procurement role does not see the suppliers, so a buyer cannot choose one (doc/GUIDE_CHECK_ENGAGE.md).
 * Gaston has it as his own extra access, as the chapter tells an administrator to give it.
 */
async function buyerSeesSuppliers(client, schema, gaston) {
  await client.query(`SET search_path = ${schema}, public`);
  let role = await once(client, "SELECT role_id FROM role WHERE personal_user_id = $1", [gaston.user_id]);
  if (!role) {
    role = await once(client,
      `INSERT INTO role (code, name, description, is_system, personal_user_id) VALUES ($1, $2, $3, false, $4) RETURNING role_id`,
      [`PERSONAL_${gaston.user_id.replace(/-/g, "").slice(0, 16).toUpperCase()}`, `Own access: ${gaston.full_name}`, "Access given to this one person on top of their roles.", gaston.user_id]);
  }
  await client.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [gaston.user_id, role.role_id]);
  await client.query("INSERT INTO permission (role_id, module_key, can_read) VALUES ($1, 'MOD-04', true) ON CONFLICT (role_id, module_key) DO UPDATE SET can_read = true", [role.role_id]);
}

/** All of it, once. */
async function ensureEngageData(log = console.warn) {
  ground.guard();
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  const identity = await ground.tenantClient(ground.SLUG, "live");
  try {
    await ground.ready(["patrick", "gaston", "nadege"].map(emailOf));
    const people = {};
    for (const key of ["arlette", "nadege", "gaston", "brice", "patrick"]) people[key] = { user_id: (await colleague(client, key)).user_id };
    const { entity_id: entityId } = await once(client, "SELECT entity_id FROM dossier WHERE entity_id IS NOT NULL ORDER BY ref LIMIT 1");
    await buyerSeesSuppliers(identity, "live", await colleague(identity, "gaston"));
    await buyerSeesSuppliers(client, "sandbox", await colleague(client, "gaston"));
    await silently(async () => {
      await messages(client, { ...people, log });
      await stories(client, { ...people, log });
      await purchases(client, identity, { ...people, entityId, log });
    });
  } finally {
    await client.end();
    await identity.end();
  }
}

module.exports = { ensureEngageData };
