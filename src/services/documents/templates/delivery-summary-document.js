/**
 * RÉCAPITULATIF DES LIVRAISONS: one page for a file whose every container has
 * been signed for (DEL-10, owner, 26 Dec 2026).
 *
 * Containers leave the port over several weeks, each run on its own note. This
 * says in one list which note each one left on, when it was received and by
 * whom, with what the client wrote as they signed. On the approved design, from
 * the same parts as the delivery note (sheet.js).
 *
 * It carries NO signature and no box to sign: the signed notes are the proof,
 * and a second paper to sign would be a second version of the same fact.
 */
"use strict";

const { deliveryProof } = require("@praxis/shared");
const k = require("./kit");
const s = require("./sheet");
const { CLIENT, shipment } = require("./sample-records");
const { shipmentBlock, HANDOVER } = require("./shipment-block");
const p = require("./priced-document");

const { L, has } = s;
const TITLE = L("Récapitulatif des livraisons", "Delivery Summary");
const count = (n, cfg) => k.figure(n, "XAF", cfg);

/** A box by its number, a grouped line by its count and size, packages by what they are. */
const boxName = (c, cfg) => (has(c.container_no) ? c.container_no : `${c.qty || 1} x ${c.container_type || p.pick(L("conteneur", "container"), cfg)}`);

/** Who received it, and that they have not signed when they have not (BIL-10). */
const receivedBy = (n, cfg) => [n.received_by_name, deliveryProof.notSigned(n.proof) ? p.pick(L("(non signé)", "(not signed)"), cfg) : null].filter(has).join(" ");

/** One row per container, its note's facts beside it. A note of packages gives its cargo. */
function rowsOf(d, cfg) {
  const rows = [];
  for (const n of d.notes || []) {
    const shared = { note_no: n.number || "", on: k.dateFmt(n.received_at) || "", by: receivedBy(n, cfg) };
    for (const c of n.containers || []) {
      rows.push({
        ...shared,
        no: boxName(c, cfg),
        type: has(c.container_no) ? c.container_type || "" : "",
        seal: c.seal_no || "",
        note: has(c.redelivery_reason) ? `${p.pick(L("Livré à nouveau", "Delivered again"), cfg)}${s.colon(cfg.language)} ${c.redelivery_reason}` : null,
      });
    }
    if (!(n.containers || []).length) {
      for (const l of n.lines || []) rows.push({ ...shared, no: `${count(l.qty, cfg)} x ${l.label}`, type: "", seal: "" });
    }
  }
  return rows.map((r, i) => ({ n: String(i + 1), ...r }));
}

/** "3", or "2 / 3" while one of them waits for its signature. */
function signedOf(notes, cfg) {
  const signed = notes.filter((n) => !deliveryProof.notSigned(n.proof)).length;
  return signed === notes.length ? count(signed, cfg) : `${count(signed, cfg)} / ${count(notes.length, cfg)}`;
}

const build = p.paper(TITLE, (d, cfg) => {
  const notes = d.notes || [];
  // The whole file is delivered, so its weight and its packages are this page's.
  const block = shipmentBlock(d, cfg, { paper: "DELIVERY_NOTE", without: HANDOVER });
  const said = notes.filter((n) => has(n.reservations));
  return [
    s.facts([
      [L("Client", "Client"), d.party && d.party.name, { span: 2 }],
      [L("Première livraison", "First Delivery"), k.dateFmt(d.first_on)],
      [L("Dernière livraison", "Last Delivery"), k.dateFmt(d.last_on)],
      [d.transport_ref_label || L("Titre de transport", "Transport Document"), block ? null : d.transport_ref, { mono: true, span: 2 }],
    ]),
    block,
    s.table([
      { key: "n", label: L("N°", "No."), code: true },
      { key: "no", label: L("Conteneur", "Container"), weight: 1.3 },
      { key: "type", label: L("Type", "Type"), weight: 0.6 },
      { key: "seal", label: L("Plomb", "Seal"), weight: 0.9 },
      { key: "note_no", label: L("Bon de livraison", "Delivery Note"), weight: 1.2 },
      { key: "on", label: L("Reçu le", "Received On"), weight: 0.9 },
      { key: "by", label: L("Reçu et signé par", "Received and Signed By"), weight: 1.3 },
    ], rowsOf(d, cfg)),
    s.summary([[L("Bons de livraison signés", "Signed Delivery Notes"), signedOf(notes, cfg)]], {
      label: L("Conteneurs livrés", "Containers Delivered"), value: `${d.delivered} / ${d.total}`,
    }),
    s.text(L("Observations et réserves du client", "Client's Comments and Reservations"),
      said.map((n) => ({ typed: `${n.number}${s.colon(cfg.language)} ${n.reservations}` }))),
    s.text(null, [{ text: p.pick(L(
      "Ce récapitulatif ne porte pas de signature : les bons de livraison signés font foi.",
      "This summary carries no signature: the signed delivery notes are the proof of delivery.",
    ), cfg) }]),
  ];
});

const sampleData = {
  number: "SFI-2026-0044",
  party: { name: CLIENT.name },
  shipment: shipment({ arrived: "2026-07-20" }),
  first_on: "2026-07-21", last_on: "2026-07-28", total: 3, delivered: 3,
  notes: [
    {
      number: "DN-2026-0049", received_at: "2026-07-21", received_by_name: "Jean Mballa",
      containers: [{ container_no: "EXLU1234560", seal_no: "SL889231", container_type: "40'HC", qty: 1 }],
    },
    {
      number: "DN-2026-0052", received_at: "2026-07-28", received_by_name: "Jean Mballa", reservations: "Container 2: door seal damaged, goods intact.",
      containers: [
        { container_no: "EXLU7654321", seal_no: "SL889232", container_type: "40'HC", qty: 1 },
        { container_no: "EXLU4419087", seal_no: "SL889233", container_type: "40'HC", qty: 1 },
      ],
    },
  ],
  currency: "XAF",
};

module.exports = { build, sampleData, TITLE };
