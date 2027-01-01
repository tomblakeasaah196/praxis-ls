"use strict";
/**
 * What the Milestones chapter is pictured on (doc/manual/operations-milestones.md). The sample files of
 * scripts/tenant/seed-sandbox.sql have five stages of before 2026, with no share, no delivery stage and no empty
 * container, so on them nobody can promise a date. Three files more, in TEST, for one invented client:
 *
 *   - one under way: in the delivery, its date moved once, its container out of the port and no days typed yet;
 *   - one delivered a day early and one two days late, so Every File has something to compare.
 *
 * The client and the files are written once, under fixed ids. What happens to them goes through the product's own
 * services, on the day it happened (`on`): the stages of the service, the promises, each stage completed with its
 * document or the reason why there is none, and the file closed. A sample can then never show a state the product
 * cannot reach. Nothing is emailed.
 *
 * Opened weeks before the other sample files, so they come last in a list of the newest first. Nobody is in charge
 * of them, so they are on no one's Today. Prepared only when this chapter is pictured (scripts/guide/shoot.js).
 * A second run finds everything in place and adds nothing.
 */
const ground = require("./ground");
const { silently, colleague } = require("./people-ground");

const CLIENT = { id: "5e0a11ed-7e1e-4c00-8a11-0000000e0001", ref: "SBX-CL-0008", name: "Nyanga Home Goods SARL", made: "2026-10-01T09:00:00+01:00" };

const NO_PAPER = "Kept in the paper file at the office";
/** The documents the service's stages ask for, as they are filed on the file under way. */
const PAPERS = {
  DOCS_VERIFIED: ["BL", "Bill of lading", "bill-of-lading.pdf"],
  DECLARATION_LODGED: ["CUSTOMS_DECLARATION", "Customs declaration", "customs-declaration.pdf"],
  DUTIES_PAID: ["PAYMENT_PROOF", "Customs receipt", "customs-receipt.pdf"],
  CUSTOMS_RELEASED: ["RELEASE_ORDER", "Release order", "release-order.pdf"],
};

/** Each stage and the day it was completed. The first one not named is the one under way. */
const FILES = Object.freeze([
  {
    id: "5e0a11ed-7e1e-4c00-8a11-0000000e0011", ref: "SBX-2026-0011", opened: "2026-11-09", vessel: "NYONG STAR", arrived: "2026-11-18", bl: "NHG-26-1107",
    promises: [["2026-11-10", "2026-11-30"], ["2026-11-25", "2026-12-04", "The client asked for the delivery after their stock count"]],
    papers: true,
    done: {
      PRE_ALERT: "2026-11-10", DOCS_VERIFIED: "2026-11-11", ARRIVAL_NOTICE: "2026-11-13", VESSEL_ARRIVED: "2026-11-18", DISCHARGE: "2026-11-20",
      DECLARATION_LODGED: "2026-11-23", INSPECTION: "2026-11-24", DUTIES_PAID: "2026-11-25", CUSTOMS_RELEASED: "2026-11-26",
      CARRIER_RELEASE: "2026-11-27", TERMINAL_EXIT: "2026-11-30",
    },
    note: ["DELIVERY", "The truck is booked for Friday morning."],
  },
  {
    id: "5e0a11ed-7e1e-4c00-8a11-0000000e0012", ref: "SBX-2026-0010", opened: "2026-10-12", vessel: "NYONG STAR", arrived: "2026-10-22", bl: "NHG-26-1009",
    promises: [["2026-10-13", "2026-11-06"], ["2026-11-02", "2026-11-10", "The inspection took longer than planned"]],
    done: {
      PRE_ALERT: "2026-10-13", DOCS_VERIFIED: "2026-10-15", ARRIVAL_NOTICE: "2026-10-19", VESSEL_ARRIVED: "2026-10-22", DISCHARGE: "2026-10-26",
      DECLARATION_LODGED: "2026-10-28", INSPECTION: "2026-11-03", DUTIES_PAID: "2026-11-04", CUSTOMS_RELEASED: "2026-11-06",
      CARRIER_RELEASE: "2026-11-09", TERMINAL_EXIT: "2026-11-11", DELIVERY: "2026-11-12", EMPTY_RETURN: "2026-11-13",
    },
    closed: "2026-11-16",
  },
  {
    id: "5e0a11ed-7e1e-4c00-8a11-0000000e0013", ref: "SBX-2026-0009", opened: "2026-10-05", vessel: "SANAGA WIND", arrived: "2026-10-14", bl: "NHG-26-1001",
    promises: [["2026-10-06", "2026-10-30"]],
    done: {
      PRE_ALERT: "2026-10-06", DOCS_VERIFIED: "2026-10-07", ARRIVAL_NOTICE: "2026-10-09", VESSEL_ARRIVED: "2026-10-14", DISCHARGE: "2026-10-16",
      DECLARATION_LODGED: "2026-10-19", INSPECTION: "2026-10-20", DUTIES_PAID: "2026-10-21", CUSTOMS_RELEASED: "2026-10-23",
      CARRIER_RELEASE: "2026-10-26", TERMINAL_EXIT: "2026-10-28", DELIVERY: "2026-10-29", EMPTY_RETURN: "2026-10-30",
    },
    closed: "2026-11-02",
  },
]);

/** Runs `fn` with the app's clock on that day: a stage is completed, and counted late or not, on its own day. */
async function on(day, fn) {
  const Real = global.Date;
  const gap = Real.parse(`${day}T14:00:00+01:00`) - Real.now();
  class Then extends Real {
    constructor(...args) {
      if (args.length) super(...args);
      else super(Real.now() + gap);
    }
    static now() {
      return Real.now() + gap;
    }
    static [Symbol.hasInstance](x) {
      return x instanceof Real;
    }
  }
  global.Date = Then;
  try {
    return await fn();
  } finally {
    global.Date = Real;
  }
}

/** The client and the file, as their forms would save them. False when the file is there already. */
async function opened(client, f) {
  await client.query(
    `INSERT INTO client_master (client_id, ref, entity_id, name, niu, payment_terms_days, credit_limit, registration_status, country_code, city, email, default_currency, created_at)
     SELECT $1, $2, e.entity_id, $3, 'M0823NHG0008', 30, 5000000, 'ACTIVE', 'CM', 'Douala', 'orders@nyanga-home.example', 'XAF', $4
       FROM corporate_entity e WHERE e.code = 'SBX'
     ON CONFLICT (client_id) DO NOTHING`,
    [CLIENT.id, CLIENT.ref, CLIENT.name, CLIENT.made],
  );
  const { rowCount } = await client.query(
    `INSERT INTO dossier (dossier_id, ref, entity_id, client_id, service_type_id, status, incoterm, bl_mawb, vessel_flight,
                          pol, pol_place_id, pod, pod_place_id, customs_regime, eta, ata, commodity, created_at)
     SELECT $1, $2, e.entity_id, $3, s.service_type_id, 'OPEN', 'CIF', $4, $5,
            'Antwerp', (SELECT geo_place_id FROM geo_place WHERE unlocode = 'BEANR' AND kind = 'SEAPORT' LIMIT 1),
            'Douala', (SELECT geo_place_id FROM geo_place WHERE unlocode = 'CMDLA' AND kind = 'SEAPORT' LIMIT 1),
            'IM4', $6, $6, 'Furniture and household goods', $7
       FROM corporate_entity e, service_type s WHERE e.code = 'SBX' AND s.key = 'SEA_FREIGHT_IMPORT'
     ON CONFLICT (dossier_id) DO NOTHING`,
    [f.id, f.ref, CLIENT.id, f.bl, f.vessel, f.arrived, `${f.opened}T08:30:00+01:00`],
  );
  return rowCount > 0;
}

/** The document a stage asks for, filed on the file the day it is completed. */
async function file(client, f, code, day) {
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const [type, title, name] = PAPERS[code];
  const { rows } = await client.query("SELECT ref_id FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE' AND code = $1", [type]);
  const doc = await vault.createDocument(client, {
    file: { buffer: await ground.samplePdf(title), mimetype: "application/pdf", originalname: name },
    entityRef: `dossier:${f.id}`, docType: type, docTypeRefId: rows[0] && rows[0].ref_id, dossierId: f.id, clientId: CLIENT.id,
    originalName: name, title, slug: ground.SLUG, actor: {},
  });
  await client.query("UPDATE document_vault SET created_at = $2 WHERE doc_id = $1", [doc.doc_id, `${day}T11:00:00+01:00`]);
  return doc.doc_id;
}

/** From its opening to where it is today, a day at a time. */
async function live(client, f, actor) {
  const milestones = require("../../src/modules/operations/milestone/milestone.service");
  const files = require("../../src/modules/operations/operations_file/operations_file.service");
  const { rows } = await client.query("SELECT service_type_id FROM dossier WHERE dossier_id = $1", [f.id]);
  await on(f.opened, () => milestones.instantiate(client, { dossierId: f.id, serviceTypeId: rows[0].service_type_id, actor }));

  const days = [
    ...f.promises.map(([day, date, reason]) => [day, () => milestones.changeCommittedDate(client, { dossierId: f.id, date, reason, actor })]),
    ...Object.entries(f.done).map(([code, day]) => [day, async () => {
      const stages = await milestones.listByDossier(client, f.id);
      const at = stages.findIndex((s) => s.code === code);
      const [stage, next] = [stages[at], stages[at + 1]];
      const paper = f.papers && PAPERS[code] ? await file(client, f, code, day) : null;
      await milestones.advance(client, {
        instanceId: stage.milestone_instance_id, to: "DONE", evidenceVaultId: paper, missingReason: paper ? null : NO_PAPER,
        showToClient: code === "DOCS_VERIFIED", startNextId: next && next.code !== "FILE_CLOSED" ? next.milestone_instance_id : null, actor,
      });
    }]),
  ].sort(([a], [b]) => a.localeCompare(b));
  for (const [day, step] of days) await on(day, step);
  for (const [n, [day]] of f.promises.entries()) {
    await client.query(
      `UPDATE milestone_commitment_change SET occurred_at = $3
        WHERE ctid = (SELECT ctid FROM milestone_commitment_change WHERE dossier_id = $1 ORDER BY occurred_at OFFSET $2 LIMIT 1)`,
      [f.id, n, `${day}T14:00:00+01:00`],
    );
  }

  if (f.note) {
    const stage = (await milestones.listByDossier(client, f.id)).find((s) => s.code === f.note[0]);
    await milestones.saveNote(client, { instanceId: stage.milestone_instance_id, note: f.note[1], actor });
  }
  if (f.closed) await on(f.closed, () => files.transition(client, { id: f.id, to: "COMPLETED", reason: "Invoiced and paid, nothing is left to do", mayApprove: true, actor }));
}

async function ensureMilestones(log = console.warn) {
  ground.guard();
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  try {
    const ops = await colleague(client, "brice");
    const actor = { user_id: ops.user_id, display_name: ops.full_name };
    await silently(async () => {
      for (const f of FILES) {
        if (!(await opened(client, f))) continue;
        log(`TEST data: a file with its milestones, ${f.ref}`);
        await live(client, f, actor);
      }
    });
  } finally {
    await client.end();
  }
}

module.exports = { ensureMilestones, FILES };

if (require.main === module) ensureMilestones().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
