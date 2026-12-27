"use strict";
/**
 * What the Transit Orders chapter is pictured on (doc/manual/operations-transit-orders.md): one order at each place
 * where somebody has something to do. Waiting for the approver, approved and ready to send, refused by the client,
 * and signed on paper. In TEST, on the sample files of scripts/tenant/seed-sandbox.sql.
 *
 * The rows are written once, under fixed ids, because a picture opens an order by its address. What happens to them
 * goes through the product's own services: the approval, the number, the approver's signature with their password, the
 * client's refusal and the signed copy. A sample can then never show a state the product cannot reach. Nothing is
 * emailed: `silently` keeps the mail in, and "sent" is written on the order as the sending would write it.
 *
 * Prepared only when this chapter is pictured (scripts/guide/shoot.js): an order that waits for approval is a line in
 * Control's Approvals, and that chapter has its own.
 */
const ground = require("./ground");
const { silently, colleague } = require("./people-ground");
const { emailOf } = require("./cast");

/** The day before the pictures' own (1 December 2026, 10:00). */
const DAY = "2026-11-30";
const at = (time) => `${DAY}T${time}:00+01:00`;

const ORDERS = Object.freeze({
  waiting: {
    id: "5e0a11ed-7e1e-4c00-8a11-0000000d0001", file: "SBX-2026-0004", regime: "IM4", value: 18400000, made: "09:10",
    docs: [{ code: "INVOICE" }, { code: "PACKING" }],
    cargo: [["Laboratory equipment", "LAB 1/6", 6, "840 KG", 18400000]],
  },
  ready: {
    id: "5e0a11ed-7e1e-4c00-8a11-0000000d0002", file: "SBX-2026-0001", regime: "IM4", value: 62500000, made: "10:25",
    docs: [{ code: "BL" }, { code: "INVOICE" }, { code: "OTHER", note: "Fumigation certificate" }],
    cargo: [["Malted barley in bags", "BDC 1/1200", 1200, "60 000 KG", 48000000], ["Bottle caps", "BDC 1201/1450", 250, "5 000 KG", 14500000]],
  },
  refused: {
    id: "5e0a11ed-7e1e-4c00-8a11-0000000d0003", file: "SBX-2026-0005", regime: "EX1", direction: "EXPORT", value: 9750000, made: "11:40",
    docs: [{ code: "INVOICE" }],
    cargo: [["Empty kegs returned", "EK 1/300", 300, "4 200 KG", 9750000]],
  },
  signed: {
    id: "5e0a11ed-7e1e-4c00-8a11-0000000d0004", file: "SBX-2026-0003", regime: "IM8", value: 27300000, made: "08:20",
    docs: [{ code: "BL" }, { code: "INVOICE" }],
    cargo: [["Lubricants in drums", "TR 1/160", 160, "32 000 KG", 27300000]],
  },
});

/** A file has one transit order, so the one of the standard sample data (nobody wrote it) makes room for ours. */
async function makeRoom(client, o) {
  const { rows } = await client.query(
    `SELECT t.transit_order_id AS id FROM transit_order t JOIN dossier d ON d.dossier_id = t.dossier_id
      WHERE d.ref = $1 AND t.created_by IS NULL AND t.transit_order_id <> $2`,
    [o.file, o.id],
  );
  const ids = rows.map((r) => r.id);
  await client.query("DELETE FROM transit_order_line WHERE transit_order_id = ANY($1)", [ids]);
  await client.query("DELETE FROM transit_order WHERE transit_order_id = ANY($1)", [ids]);
}

/** The draft, as the form would save it. Returns false when it is there already. */
async function draft(client, o, by) {
  await makeRoom(client, o);
  const made = await client.query(
    `INSERT INTO transit_order (transit_order_id, dossier_id, entity_id, customs_regime, service_direction, declared_value, submitted_docs, created_by, created_at)
     SELECT $1, d.dossier_id, d.entity_id, $3, $4, $5, $6::jsonb, $7, $8 FROM dossier d WHERE d.ref = $2
     ON CONFLICT (transit_order_id) DO NOTHING`,
    [o.id, o.file, o.regime, o.direction || "IMPORT", o.value, JSON.stringify(o.docs), by.user_id, at(o.made)],
  );
  if (!made.rowCount) return false;
  for (const [i, [label, marks, packages, weight, amount]] of o.cargo.entries()) {
    await client.query(
      `INSERT INTO transit_order_line (transit_order_id, line_no, label, marks, packages, weight, value_amount) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [o.id, i + 1, label, marks, packages, weight, amount],
    );
  }
  return true;
}

/** The approver reads it, approves it and types their password, as on the screen. */
async function approve(client, identity, o, boss) {
  const workflow = require("../../src/modules/workflow/workflow.service");
  const proofs = require("../../src/modules/vault/document_signature/signing-proof.service");
  const { rows } = await client.query("SELECT approval_task_id FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [`transit_order:${o.id}`]);
  if (!rows[0]) return;
  const proof = await proofs.fromRequest({ body: { proof: { password: ground.PASSWORD } }, user: { user_id: boss.user_id }, identityDb: (fn) => fn(identity) });
  await workflow.actApproval(client, { approvalTaskId: rows[0].approval_task_id, action: "approve", actor: { user_id: boss.user_id, is_ceo: true, role_ids: [] }, proof });
}

/** Asked to sign, and said no, as the signing page writes it. */
async function refuse(client, o, by) {
  const requests = require("../../src/modules/vault/signature_request/signature_request.service");
  const one = async (sql, params) => (await client.query(sql, params)).rows[0];
  const request = await one(
    `INSERT INTO signature_request (entity_ref, doc_type, status, content_hash, allowed_presets, created_by)
     VALUES ($1, 'TRANSIT_ORDER', 'SENT', 'sample', ARRAY['TYPED'], $2) RETURNING *`,
    [`transit_order:${o.id}`, by.user_id],
  );
  const party = await one(
    `INSERT INTO signature_party (request_id, sequence_no, party_kind, source, full_name, email, allowed_presets, status)
     VALUES ($1, 1, 'COUNTERPARTY', 'ON_FILE', 'Awa Ndiaye', 'awa.ndiaye@client.example', ARRAY['TYPED'], 'SENT') RETURNING *`,
    [request.request_id],
  );
  await requests.decline(client, { request, party, reason: "The number of kegs is not right" });
}

/** The paper the client signed and stamped, scanned and filed. */
async function signOnPaper(client, o, by) {
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const orders = require("../../src/modules/operations/transit_order/transit_order.service");
  const file = { buffer: await ground.samplePdf("Transit order, signed copy"), mimetype: "application/pdf", originalname: "signed-copy.pdf" };
  const doc = await vault.createDocument(client, { file, originalName: file.originalname, title: "Signed copy", slug: ground.SLUG, actor: { user_id: by.user_id } });
  await orders.sign(client, { id: o.id, signatureVaultId: doc.doc_id, signedByName: "Paul Etoa", signedAt: DAY, actor: { user_id: by.user_id } });
}

/** The four orders, each brought to its place once. */
async function ensureTransitOrders(log = console.warn) {
  ground.guard();
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  const identity = await ground.tenantClient(ground.SLUG, "live");
  const orders = require("../../src/modules/operations/transit_order/transit_order.service");
  try {
    await ground.ready([emailOf("patrick")]);
    const [ops, boss] = [await colleague(client, "brice"), await colleague(client, "patrick")];
    const sent = (o, to, time) => client.query("UPDATE transit_order SET sent_at = $2, sent_to = $3, sent_by = $4 WHERE transit_order_id = $1", [o.id, at(time), to, ops.user_id]);
    await silently(async () => {
      for (const [place, o] of Object.entries(ORDERS)) {
        if (!(await draft(client, o, ops))) continue;
        log(`TEST data: a transit order, ${place}`);
        await orders.submitForApproval(client, { id: o.id, actor: { user_id: ops.user_id } });
        if (place === "waiting") continue;
        await approve(client, identity, o, boss);
        // On the pictures' own days, not on the day this ran. Issued first: the client's refusal, or the day they
        // signed, comes after it.
        await client.query("UPDATE transit_order SET issued_at = $2, approval_requested_at = $2, approval_decided_at = $2 WHERE transit_order_id = $1", [o.id, at("11:55")]);
        await client.query("UPDATE document_signature SET signed_at = $2 WHERE entity_ref = $1", [`transit_order:${o.id}`, at("11:55")]);
        if (place === "refused") {
          await sent(o, "awa.ndiaye@client.example", "12:30");
          await refuse(client, o, ops);
        }
        if (place === "signed") {
          await sent(o, "paul.etoa@client.example", "11:58");
          await signOnPaper(client, o, ops);
        }
        await client.query("UPDATE signature_request SET created_at = $2 WHERE entity_ref = $1", [`transit_order:${o.id}`, at("12:30")]);
        await client.query("UPDATE signature_party p SET settled_at = $2 FROM signature_request r WHERE r.request_id = p.request_id AND r.entity_ref = $1 AND p.settled_at IS NOT NULL", [`transit_order:${o.id}`, at("15:20")]);
      }
    });
  } finally {
    await client.end();
    await identity.end();
  }
}

module.exports = { ensureTransitOrders, ORDERS };
