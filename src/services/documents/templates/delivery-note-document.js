/**
 * BON DE LIVRAISON: the sheet the client signs at the gate, and the only thing
 * that turns a printout into proof that goods changed hands.
 *
 * ── THE APPROVED DESIGN ────────────────────────────────────────────────────
 *
 * The quotation's and the payslip's look, built from the same parts (sheet.js;
 * owner, 22 Dec 2026: "the current payslip, approved by the MD, is the design
 * every document in the app follows"):
 *
 *   the letterhead, the name and the number
 *   where it goes    the consignee, the address and who to ask for there
 *   the shipment     the voyage they came by (shipment-block.js)
 *   the goods        the cargo, then every container with its seal
 *   the count        what is handed over now, and where that leaves the file
 *   the reservations a space to write in, always
 *   two boxes to sign, ours and the receiver's, the same height before and after
 *
 * ── WHAT IT MUST ALWAYS DO ─────────────────────────────────────────────────
 *
 *  1. ONE PAGE for any real delivery: the driver carries one sheet and one
 *     comes back. Every container prints, whatever the number; a delivery with
 *     more than a page can hold at a readable size takes another. (The first
 *     version stopped at eighteen and silently dropped the rest.)
 *  2. ONE LANGUAGE. Every label is a { fr, en } pair and `cfg.language` picks.
 *  3. THE RESERVATIONS SPACE, filled or blank. "Carton 3 crushed", in the
 *     client's own hand at the moment of acceptance, is the most valuable thing
 *     on the page in a dispute, so the space keeps its height when the type
 *     shrinks.
 *
 * ── WHERE THIS DELIVERY SITS ON THE FILE ───────────────────────────────────
 *
 * Containers do not all clear at once: twelve boxes leave the port over three
 * weeks, each run on its OWN note, because a note is evidence of one handover
 * and a document amended after it is signed stops being evidence. `position` is
 * read from the file's other notes, never stored, so the client's gatekeeper
 * learns that more is coming and nobody reconciles three signed sheets by hand.
 *
 * A file that moves no container prints no container list at all: its packages
 * and their weight are what the consignee checks.
 */
"use strict";

const { deliveryProof } = require("@praxis/shared");
const k = require("./kit");
const s = require("./sheet");
const { shipmentBlock, GOODS, HANDOVER } = require("./shipment-block");
const { CLIENT, shipment } = require("./sample-records");

const { L, has } = s;
const TITLE = L("Bon de livraison", "Delivery Note");
const DRAFT = L("Brouillon", "Draft");
const CANCELLED = L("ANNULÉ", "CANCELLED");
/** Past this many containers the list is set in two halves, side by side. */
const ONE_COLUMN = 14;
/** The space kept for the client's reservations, in millimetres: three written lines. */
const RESERVATIONS_MM = 18;

const pick = (label, cfg) => (cfg.language === "fr" ? label.fr : label.en);
const count = (n, cfg) => k.figure(n, "XAF", cfg);
const kilos = (n, cfg) => (has(n) ? `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 }).format(Number(n)).replace(",", cfg.language === "fr" ? "," : ".")} KG` : "");

/**
 * The shipment it delivers, without what this sheet says better: where the goods
 * are handed over, and how many of them. The file's weight and packages are
 * those of every delivery together, so beside three boxes of twelve they would
 * mislead. What the goods are is said here when the note lists none.
 */
const shipmentOf = (d, cfg) => shipmentBlock(d, cfg, {
  paper: "DELIVERY_NOTE",
  without: [...HANDOVER, ...GOODS.filter((fact) => !["CARGO_DESC", "commodity_desc"].includes(fact) || (d.lines || []).some(Boolean))],
});

/** Where it goes, and what it belongs to. A fact the note does not hold is left out, and so is one the `block` under it says. */
function destination(d, block) {
  const party = d.party || {};
  const [who, client] = [party.name, d.client_name];
  const other = has(client) && client !== who;
  return s.facts([
    [L("Livrer à", "Deliver to"), who, { span: 2, sub: [...new Set((party.lines || []).filter(has))].join("\n") }],
    [L("Date de livraison", "Delivery Date"), k.dateFmt(d.delivery_date)],
    [L("Dossier", "File"), d.dossier_ref, { mono: true }],
    // The consignee is often not the client: a warehouse, a site, their own customer.
    [L("Client", "Client"), other ? client : null, { span: 2 }],
    [L("Date", "Date"), k.dateFmt(d.issued_date || d.date)],
    [d.transport_ref_label || L("Titre de transport", "Transport Document"), block ? null : d.transport_ref, { mono: true }],
  ], block && !other ? { widths: [4, 3, 3, 0, 2] } : {});
}

/** The cargo. Without containers its weight is what the consignee checks, so it is on the sheet. */
function cargo(d, cfg, containerised) {
  const lines = (d.lines || []).filter(Boolean);
  if (!lines.length && containerised) return null;
  const weighed = lines.some((l) => has(l.gross_weight_kg));
  return s.table([
    { key: "label", label: L("Désignation", "Description"), weight: 2.2 },
    { key: "marks", label: L("Marques et numéros", "Marks and Numbers"), weight: 1.2 },
    { key: "qty", label: containerised ? L("Quantité", "Quantity") : L("Colis", "Packages"), num: true, min: 16 },
    weighed ? { key: "weight", label: L("Poids brut", "Gross Weight"), num: true, min: 20 } : null,
  ], lines.map((l) => ({
    label: l.label, marks: l.marks || "", qty: count(l.qty, cfg), weight: kilos(l.gross_weight_kg, cfg),
  })), { grow: !containerised });
}

/**
 * Every container with its seal. A file still at "3 x 40'HC" prints what it
 * states, and the table's spare room is where the numbers are written at the
 * gate. A box going out again says why: the note is the only place anyone will
 * look for it.
 */
function containers(d, cfg) {
  const list = (d.containers || []).filter(Boolean);
  const typed = list.some((c) => has(c.container_no) && has(c.container_type));
  const weighed = list.some((c) => has(c.gross_weight_kg));
  const columns = [
    { key: "n", label: L("N°", "No."), code: true },
    { key: "no", label: L("Conteneur", "Container"), weight: 1.4 },
    typed ? { key: "type", label: L("Type", "Type"), weight: 0.7 } : null,
    { key: "seal", label: L("Plomb", "Seal"), weight: 1 },
    weighed ? { key: "weight", label: L("Poids brut", "Gross Weight"), num: true } : null,
  ];
  const rows = list.map((c, i) => ({
    n: String(i + 1),
    no: has(c.container_no) ? c.container_no : `${c.qty || 1} x ${c.container_type || pick(L("conteneur", "container"), cfg)}`,
    type: has(c.container_no) ? c.container_type || "" : "",
    seal: c.seal_no || "",
    weight: kilos(c.gross_weight_kg, cfg),
    note: has(c.redelivery_reason) ? `${pick(L("Livré à nouveau", "Delivered again"), cfg)}${s.colon(cfg.language)} ${c.redelivery_reason}` : null,
  }));
  const one = (part) => s.table(columns, part, { empty: L("Aucun conteneur", "No containers") });
  if (rows.length <= ONE_COLUMN) return one(rows);
  const half = Math.ceil(rows.length / 2);
  return s.pair([one(rows.slice(0, half)), one(rows.slice(half))]);
}

/**
 * What is handed over now, tinted, and where that leaves the file. A box on
 * another truck is its own figure: read as "still to come" it would send a
 * second truck for it.
 */
function handover(d, cfg, containerised) {
  const lines = (d.lines || []).filter(Boolean);
  const boxes = (d.containers || []).reduce((n, c) => n + (Number(c && c.qty) || 1), 0);
  const packages = lines.reduce((n, l) => n + (Number(l.qty) || 0), 0);
  const p = d.position || null;
  const several = containerised && p && Number(p.total) > 1;
  const weight = lines.length && lines.every((l) => has(l.gross_weight_kg)) ? lines.reduce((n, l) => n + Number(l.gross_weight_kg), 0) : null;
  const inBoxes = containerised && boxes > 0;
  if (!inBoxes && !packages) return null;
  return s.summary([
    several ? [L("Conteneurs livrés", "Containers Delivered"), `${p.delivered} / ${p.total}`] : null,
    several && Number(p.in_transit) ? [L("En cours de livraison", "Out for Delivery"), count(p.in_transit, cfg)] : null,
    several ? [L("Restant à livrer", "Still to Come"), count(p.outstanding || 0, cfg)] : null,
    !several && weight !== null ? [L("Poids brut", "Gross Weight"), kilos(weight, cfg)] : null,
  ], {
    label: inBoxes ? L("Conteneurs sur ce bon", "Containers on This Note") : L("Colis sur ce bon", "Packages on This Note"),
    value: count(inBoxes ? boxes : packages, cfg),
    note: several && has(p.sequence) && Number(p.of_notes) > 1
      ? pick(L(`Livraison ${p.sequence} sur ${p.of_notes}`, `Delivery ${p.sequence} of ${p.of_notes}`), cfg)
      : null,
  });
}

/** Two boxes, ours and the receiver's, the same height signed or not. */
function signatures(d, cfg, entity) {
  const seals = Array.isArray(d.seals) ? d.seals.filter(Boolean) : [];
  const ours = seals.filter((sig) => sig.party === "INTERNAL" || !has(sig.party));
  const theirs = seals.filter((sig) => !ours.includes(sig));
  const who = d.party && d.party.name;
  // Nobody signed: a name in the box where one signs would read as a signature.
  const received = deliveryProof.notSigned(d.proof) ? null : [d.received_by_name, has(d.received_at) ? k.dateFmt(d.received_at) : null].filter(has).join(", ");
  return s.sign([
    {
      title: L(`Livré par ${entity.legal_name || "nous"}`, `Delivered by ${entity.legal_name || "Us"}`),
      seals: ours,
      hint: ours.length ? null : L("Nom, signature, date et cachet", "Name, signature, date and stamp"),
      name: ours.length ? null : d.issued_by_name,
    },
    {
      title: has(who) ? L(`Reçu par ${who}`, `Received by ${who}`) : L("Reçu par", "Received By"),
      seals: theirs,
      hint: theirs.length ? null : L("Marchandise contrôlée et acceptée : nom, signature, date et cachet", "Goods checked and accepted: name, signature, date and stamp"),
      name: theirs.length ? null : received,
    },
  ]);
}

/** Delivered, and the client has not signed: who has the goods, since when, and how we know (BIL-10). */
const unsigned = (d, cfg) => s.facts([
  [L("Statut", "Status"), pick(L("Livré, non signé", "Delivered, not signed"), cfg), {
    sub: d.proof === deliveryProof.MESSAGE ? pick(L("Confirmé par un message du client", "Confirmed by a message from the client"), cfg) : null,
  }],
  [L("Remis à", "Handed To"), d.received_by_name],
  // The day planned is printed below: said here when it was another one.
  [L("Livré le", "Delivered On"), has(d.received_at) && k.dateFmt(d.received_at) !== k.dateFmt(d.delivery_date) ? k.dateFmt(d.received_at) : null],
]);

/**
 * Build the sheet. `data` is delivery_note.document.js: the signed fields
 * (canonical.js) plus what only prints.
 */
function build(data, cfg, entity, verify) {
  const d = data || {};
  // The boxes ON the note are the fact: they print whatever the service type
  // says today, or a signed document would lose lines when it is reconfigured.
  const containerised = d.containerised === true || (d.containers || []).length > 0;
  const cancelled = String(d.status || "").toUpperCase() === "CANCELLED";
  // A seal carries the QR (one per page, §3.12a), so the foot then prints none.
  const signed = Array.isArray(d.seals) && d.seals.length > 0;
  // A cancelled note must never be taken for one: across the page, and in words
  // when the page already carries another mark (TEST).
  const sheet = cancelled && !cfg.watermark ? { ...cfg, watermark: pick(CANCELLED, cfg) } : cfg;
  const block = shipmentOf(d, cfg);
  return s.print({
    title: TITLE,
    number: has(d.number) ? d.number : pick(DRAFT, cfg),
    docTitle: `${pick(TITLE, cfg)} ${has(d.number) ? d.number : ""}`.trim(),
    blocks: [
      cancelled ? s.facts([[L("Statut", "Status"), pick(L("Annulé", "Cancelled"), cfg), { sub: d.cancel_reason }]]) : null,
      deliveryProof.notSigned(d.proof) ? unsigned(d, cfg) : null,
      destination(d, block),
      block,
      cargo(d, cfg, containerised),
      containerised ? containers(d, cfg) : null,
      handover(d, cfg, containerised),
      s.text(L("Observations et réserves du client", "Client's Comments and Reservations"), [{ typed: d.reservations }], { reserve: RESERVATIONS_MM }),
      signatures(d, sheet, entity),
    ],
    foot: { verify, signed },
  }, sheet, entity);
}

const sampleData = {
  number: "DN-2026-0052", date: "2026-07-27", delivery_date: "2026-07-28", dossier_ref: "SFI-2026-0044",
  status: "DELIVERED",
  party: { name: CLIENT.name, lines: ["Entrepôt client, Bonabéri", "Douala", "Mme Ngo Bassa, +237 600 000 001"] },
  client_name: CLIENT.name,
  shipment: shipment({ arrived: "2026-07-22" }),
  containerised: true,
  position: { sequence: 2, of_notes: 3, total: 12, delivered: 5, in_transit: 3, outstanding: 4 },
  lines: [{ label: "Cement bags, 50 kg", marks: "03*40'HC", qty: 1440, gross_weight_kg: 72000 }],
  containers: [
    { container_no: "EXLU1234560", seal_no: "SL889231", container_type: "40'HC", qty: 1 },
    { container_no: "EXLU7654321", seal_no: "SL889232", container_type: "40'HC", qty: 1 },
    { container_no: "EXLU4419087", seal_no: "SL889233", container_type: "40'HC", qty: 1, redelivery_reason: "door damaged on the first run" },
  ],
  reservations: "Container 2: door seal damaged, goods intact.",
  received_by_name: "Jean Mballa", received_at: "2026-07-28",
  issued_by_name: "Paul Fotso",
  seals: [],
  currency: "XAF",
};

module.exports = { build, sampleData, TITLE };
