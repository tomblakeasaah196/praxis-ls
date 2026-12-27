/**
 * THE REPORT OF A FILE (OPS-3), on the approved design: the shipment's facts,
 * every milestone with the date planned and the real one, what was noted on it,
 * and what the client asked with what we answered.
 *
 * One paper for two readers. For us it says everything, and what the client does
 * not see is marked Internal. For the client the loader hands over only what
 * their portal shows. Neither carries a cost, a price or a margin: the file's
 * money has its own papers.
 *
 * Not in the registry: it is made on demand from a file, and never filed.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;

const STATUS = {
  OPEN: L("Ouvert", "Open"), IN_PROGRESS: L("En cours", "In Progress"),
  COMPLETED: L("Terminé", "Completed"), CANCELLED: L("Annulé", "Cancelled"),
};
/** Where a real date would stand, for a milestone that has none. */
const NOT_DONE = L("Non effectué", "Not done");
const STAGE = { IN_PROGRESS: L("En cours", "In progress"), BLOCKED: L("Bloqué", "Blocked"), PENDING: L("À venir", "To come") };
const INTERNAL = L("Interne", "Internal");

/** "2 days late", counted in calendar days: a client counts those. */
const against = (n, fr) => {
  if (n === null || n === undefined) return null;
  if (n === 0) return fr ? "À la date prévue" : "On time";
  const days = `${Math.abs(n)} ${fr ? "jour" : "day"}${Math.abs(n) > 1 ? "s" : ""}`;
  if (fr) return n > 0 ? `${days} de retard` : `${days} d'avance`;
  return `${days} ${n > 0 ? "late" : "early"}`;
};

/** What stands under a milestone's name, a line each. */
const notesOf = (m, cfg) => (m.notes || [])
  .map((n) => (n.internal ? `${p.pick(INTERNAL, cfg)}${cfg.language === "fr" ? " : " : ": "}${n.text}` : n.text)).join("\n") || null;

const build = p.paper(L("Rapport du dossier", "File Report"), (d, cfg) => {
  const fr = cfg.language === "fr";
  const day = (v) => (has(v) ? k.dateFmt(v) : null);
  const over = ["COMPLETED", "CANCELLED"].includes(d.status);
  const planned = d.milestones.some((m) => has(m.planned));
  const compared = d.milestones.some((m) => m.days_late !== null && m.days_late !== undefined);
  const real = (m) => day(m.done) || { words: p.pick(over ? NOT_DONE : STAGE[m.status] || STAGE.PENDING, cfg) };
  return [
    s.facts([
      [L("Client", "Client"), d.client, { span: 2 }],
      [L("Service", "Service"), d.service],
      [L("Statut", "Status"), STATUS[d.status] ? p.pick(STATUS[d.status], cfg) : null],
      [L("Objet", "Subject"), d.title, { span: 2 }],
      [L("Ouvert le", "Opened"), day(d.opened)],
      [d.status === "CANCELLED" ? L("Annulé le", "Cancelled") : L("Terminé le", "Completed"), day(d.closed)],
      [L("Livraison promise", "Promised Delivery"), day(d.promised)],
      [L("Responsable", "Person in Charge"), d.in_charge],
      [L("Motif de la clôture", "Reason for Closing"), d.closing_reason, { span: 4, plain: true }],
    ]),
    s.facts(d.shipment.map((f) => [L(f.label, f.label), f.date ? day(f.value) : f.value, { span: String(f.value).length > 34 ? 2 : 1 }]),
      { label: L("Expédition", "Shipment") }),
    d.containers.length ? s.table([
      { key: "no", label: L("Conteneur", "Container"), code: true },
      { key: "type", label: L("Type", "Type"), weight: 1.4 },
      { key: "seal", label: L("Scellé", "Seal") },
      { key: "out", label: L("Sorti du port", "Left the Port") },
      { key: "back", label: L("Rendu vide", "Returned Empty") },
    ], d.containers.map((c) => ({ no: c.container_no, type: c.type, seal: c.seal_no, out: day(c.out_of_port_on), back: day(c.returned_on) })), { grow: false }) : null,
    s.table([
      { key: "name", label: L("Jalon", "Milestone"), weight: 3.4 },
      planned ? { key: "planned", label: L("Prévu", "Planned") } : null,
      { key: "done", label: L("Réel", "Actual") },
      compared ? { key: "gap", label: L("Écart", "Against the Plan"), weight: 1.2 } : null,
    ], [
      ...d.milestones.map((m) => ({
        name: m.name, tag: m.internal ? p.pick(INTERNAL, cfg) : null, note: notesOf(m, cfg),
        planned: day(m.planned), done: real(m), gap: against(m.days_late, fr),
      })),
      ...(d.taken_off.length ? [
        { kind: "group", name: p.pick(L("Retirés de ce dossier", "Taken Off This File"), cfg) },
        ...d.taken_off.map((m) => ({ name: m.name, note: m.reason, muted: true })),
      ] : []),
    ], { empty: L("Aucun jalon", "No milestones") }),
    d.questions.length ? s.text(L("Questions du client et réponses", "Client's Questions and Answers"), d.questions.map((q) => ({
      label: [q.when, q.author, q.stage, q.internal ? p.pick(INTERNAL, cfg) : null].filter(Boolean).join(" · "),
      typed: [q.subject, q.text].filter(has).join("\n"), apart: true,
    })), { again: false }) : null,
  ];
}, {
  number: (d) => d.ref,
  provenance: (d, cfg) => (d.for_client ? null : p.pick(L("Document interne, à ne pas transmettre au client", "Internal document, not for the client"), cfg)),
  // Read, not signed: a long file takes more pages, its type hardly smaller.
  floor: 0.85, style: ".s-tx .k { text-transform: none; letter-spacing: 0; font-weight: 600; }",
});

const sampleData = {
  ref: "OPS-2026-0001", status: "COMPLETED", for_client: false,
  client: samples.CLIENT.name, service: "Sea Import", title: null,
  opened: "2026-11-02", closed: "2026-12-18", promised: "2026-12-15", in_charge: samples.PERSON, closing_reason: null,
  shipment: [{ label: "BL No", value: "MSKU7781204" }, { label: "ETA", value: "2026-12-05", date: true }],
  containers: [{ container_no: "MSKU1234567", type: "40' High Cube", seal_no: "SL-4411", out_of_port_on: "2026-12-14", returned_on: "2026-12-17" }],
  milestones: [
    { name: "Vessel Arrived", status: "DONE", planned: "2026-12-05", done: "2026-12-07", days_late: 2, internal: false, notes: [{ text: "Call added at Kribi.", internal: false }] },
    { name: "Delivery", status: "DONE", planned: "2026-12-15", done: "2026-12-15", days_late: 0, internal: false, notes: [] },
  ],
  taken_off: [],
  questions: [{ when: "08/12/2026 09:12", author: samples.PERSON, stage: "Vessel Arrived", text: "When can we collect?", internal: false }],
};

module.exports = { build, sampleData };
