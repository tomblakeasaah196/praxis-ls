"use strict";
/**
 * THE REPORT OF A FILE (OPS-3): what the file was, every milestone with the date
 * planned and the real one, what was noted, and what the client asked.
 *
 * Two readers, chosen by whoever downloads it. For us it holds everything, with
 * what the client does not see marked Internal. For the client it holds what
 * their portal shows and nothing else: the milestones come from the portal's own
 * reading of the file, so a stage or a note kept from them cannot slip in here.
 * Neither says a cost, a price or a margin.
 */

const { AppError } = require("../../../utils/errors");
const { audit } = require("../../../shared/events/emit");
const kit = require("../../../services/documents/templates/kit");
const { stamp, messageText } = require("../../../services/documents/templates/conversation-copy");
const paper = require("../../../services/documents/templates/file-report-document");
const shipmentDetails = require("../shipment_details/shipment_details.service");
const milestones = require("../milestone/milestone.service");
const events = require("./operations_file.events");
const repo = require("./operations_file.report.repo");

const FOR_CLIENT = "client";
const DAY = 86400000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The day a moment or a date stands for in the company's own time zone, as a count of days. */
const dayNumber = (value, zone) => {
  const [d, m, y] = kit.dateFmt(value, zone).split("/").map(Number);
  return Date.UTC(y, m - 1, d) / DAY;
};
const daysBetween = (from, to, zone) => (from && to ? dayNumber(to, zone) - dayNumber(from, zone) : null);

/** A stage as we see it: its own plan, its real day, and every note on it. */
function ourStage(s, { file, zone, pick, fr }) {
  const colon = fr ? " : " : ": ";
  const planned = (s.is_promised && file.promised_delivery_date) || (s.way_back ? s.way_back.last_free_day : s.planned_due) || null;
  const note = (text, internal = true) => (text ? [{ text, internal }] : []);
  return {
    name: pick(s.label, s.label_en), status: s.status, internal: s.is_client_visible === false,
    planned, done: s.completed_at, days_late: s.status === "DONE" ? daysBetween(planned, s.completed_at, zone) : null,
    notes: [
      ...note(s.public_progress_note, false),
      ...note(s.team_note),
      ...note(s.evidence_missing_reason && `${fr ? "Terminé sans son document" : "Completed without its document"}${colon}${s.evidence_missing_reason}`),
      ...note(s.reopen_reason && `${fr ? "Rouvert" : "Reopened"}${colon}${s.reopen_reason}`),
    ],
  };
}

/** The same stage as the client's portal shows it. How late we were is not on it, so not here either. */
const theirStage = (s, { pick }) => ({
  name: pick(s.label, s.label_en), status: s.status, internal: false,
  planned: s.promised_on || s.estimated_on || null, done: s.completed_at, days_late: null,
  notes: s.progress_note ? [{ text: s.progress_note, internal: false }] : [],
});

/** Every question and every answer, the oldest first; a query keeps its answers under it. */
function conversation({ queries, messages }, { forClient, pick, fr, zone }) {
  const us = fr ? "Notre équipe" : "Our team";
  const them = fr ? "Le client" : "The client";
  // A milestone the client does not see is not named to them.
  const stage = (r) => (forClient && r.stage_shown !== true ? null : pick(r.stage_fr, r.stage_en));
  const line = (at, author, rest) => ({ at, when: stamp(at, zone), author, stage: null, subject: null, internal: false, ...rest });
  const threads = queries.map((t) => [
    line(t.created_at, t.raised_by || them, { stage: stage(t), subject: t.subject, text: t.body }),
    ...t.replies.filter((r) => !(forClient && r.is_internal)).map((r) => line(
      r.created_at,
      r.is_from_client ? r.author_label || them : (!forClient && r.author_name) || us,
      { stage: stage(t), text: r.body, internal: r.is_internal === true },
    )),
  ]);
  const said = messages.map((m) => [line(
    m.created_at,
    m.direction === "STAFF" ? m.author_name || us : m.client_author || them,
    { stage: stage(m), text: messageText(m, m.files, fr) },
  )]);
  return [...threads, ...said].sort((a, b) => new Date(a[0].at) - new Date(b[0].at)).flat().map(({ at: _at, ...r }) => r);
}

/** Every fact of the shipment, in the order the papers keep; a door the order does not name comes last. */
const factsOf = ({ facets, facet_order: order }) => [...order, ...Object.keys(facets).filter((role) => !order.includes(role))].map((role) => facets[role]);

/** One line per container, or per kind of container where none is numbered yet. */
const boxes = (containers, pick) => (containers && containers.enabled ? containers.lines || [] : []).flatMap((l) => {
  const type = pick(l.container_type_fr, l.container_type_en) || l.container_type_code || null;
  if (!Array.isArray(l.units) || !l.units.length) return [{ type: [l.qty, type].filter(Boolean).join(" x ") }];
  return l.units.map((u) => ({ type, container_no: u.container_no, seal_no: u.seal_no, out_of_port_on: u.out_of_port_on, returned_on: u.returned_on }));
});

/** What the file holds for this reader, and the settings of the paper it goes on. */
async function gather(client, { id, forClient, lang, whole }) {
  const file = await repo.head(client, id);
  if (!file) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  if (forClient && !file.client_id) {
    throw new AppError("NO_CLIENT", "This file has no client yet. Give it one, or download the report for us.", 422);
  }
  // One language: the client's own when the paper is theirs, else the one the person downloading reads.
  const { cfg, entity } = await require("../../documents/template/template.service")
    .resolveCfg(client, forClient ? "FILE_REPORT" : "FILE_REPORT_INTERNAL", file.entity_id, null, { language: (forClient && file.preferred_language) || lang || null });
  cfg.watermark = kit.watermarkFor(client, "");
  const fr = cfg.language === "fr";
  const pick = (french, english) => (fr ? french || english : english || french) || null;
  const zone = cfg.time_zone;
  const shipment = await shipmentDetails.forDossier(client, id, { lang: cfg.language, clientVisibleOnly: forClient });
  const stages = forClient
    ? (await require("../../portal/portal.service").clientChain(client, { clientId: file.client_id, dossierId: id })).milestones.map((s) => theirStage(s, { pick }))
    : (await milestones.chain(client, id)).map((s) => ourStage(s, { file, zone, pick, fr }));
  const off = forClient ? [] : await milestones.takenOff(client, id);
  const asked = {
    queries: await repo.queries(client, id),
    messages: file.client_id ? await repo.messages(client, { dossierId: id, clientId: file.client_id, whole }) : [],
  };
  const data = {
    ref: file.ref, status: file.status, for_client: forClient,
    client: file.client_name, service: pick(file.service_fr, file.service_en), title: file.title,
    opened: file.created_at, closed: file.closed_at, promised: file.promised_delivery_date,
    in_charge: forClient ? null : file.in_charge, closing_reason: forClient ? null : file.closing_reason,
    shipment: factsOf(shipment).map((f) => ({ label: f.label, value: f.value, date: ISO_DAY.test(String(f.value)) })),
    containers: boxes(shipment.containers, pick),
    milestones: stages,
    taken_off: off.map((s) => ({ name: pick(s.label_fr, s.label_en), reason: s.reason })),
    questions: conversation(asked, { forClient, pick, fr, zone }),
  };
  return { data, cfg, entity };
}

/**
 * The report, ready to print. Printing itself is the caller's, so that no
 * database connection waits for it. Audited: it says who took the file's story out.
 */
async function compose(client, { id, reader, lang = null, whole = false, actor = {} }) {
  const forClient = reader === FOR_CLIENT;
  const { data, cfg, entity } = await gather(client, { id, forClient, lang, whole });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.REPORT, moduleKey: events.MODULE, entityRef: `dossier:${id}`,
    after: { for: forClient ? "client" : "us", language: cfg.language },
  });
  // Ours says so in its name too: it must not leave by mistake.
  const [report, internal] = cfg.language === "fr" ? ["rapport", "-interne"] : ["report", "-internal"];
  return { html: paper.build(data, cfg, entity), filename: `${data.ref}-${report}${forClient ? "" : internal}.pdf` };
}

module.exports = { compose };
