/**
 * Promised against delivered, file by file, and the time each stage really takes
 * (MST-09). Worked out from the stages themselves, so there is nothing to fill in.
 *
 * DELIVERED is the day the stage that carries the promise was completed. A file
 * promised and past its day is late whether or not it has been delivered since: left
 * out until its delivery, the worst file would be the one nobody sees.
 *
 * A date nobody gave the client is not a promise, so it is never on time nor late.
 */
const cal = require("./milestone.calendar");
const { isTerminal } = require("../operations_file/operations_file.rules");

const DAY = 86400000;
/** How many files are read at once: the newest of the period. */
const MOST_FILES = 500;

const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const isSteady = (s) => s.chain_segment === "STEADY" || !!s.cadence;
const average = (list) => list.reduce((sum, n) => sum + n, 0) / list.length;
const tenth = (n) => Math.round(n * 10) / 10;

/** One file's line, or null when there is nothing to say of it yet. */
function delivery(file, stages, { calendar, now, from }) {
  const locks = stages.filter((s) => s.is_target_lock);
  const lock = locks.length === 1 ? locks[0] : null;
  const promised = cal.toIsoDate(file.promised_delivery_date);
  const deliveredOn = lock && lock.status === "DONE" && lock.completed_at ? cal.localDate(calendar, new Date(lock.completed_at)) : null;
  if (deliveredOn) {
    if (from && deliveredOn < from) return null;
  } else {
    // Closed without its delivery stage: nothing says when it was delivered.
    if (!lock || !promised || isTerminal(file.status)) return null;
    if (cal.localDate(calendar, now) <= promised) return null;
  }
  return {
    dossier_id: file.dossier_id,
    ref: file.ref,
    client_name: file.client_name || null,
    service_fr: file.service_fr || null,
    service_en: file.service_en || null,
    promised_on: promised,
    // What was said first, when the promise has moved since.
    first_promised_on: promised && file.moves > 0 ? cal.toIsoDate(file.first_promised) : null,
    delivered_on: deliveredOn,
    days_late: promised ? daysBetween(promised, deliveredOn || cal.localDate(calendar, now)) : null,
  };
}

/**
 * What each stage of one file took, in working hours: from the completion before it,
 * or the opening of the file, to its own. Taken in the order they were completed, so
 * the times add up to the file's and none is counted twice.
 *
 * `planned` is its share of the first plan, for the main part of the work.
 */
function times(file, stages, { calendar, from }) {
  const opened = new Date(file.created_at);
  const main = stages.filter((s) => !isSteady(s) && (s.chain_segment || "MAIN") === "MAIN" && s.baseline_due);
  const shares = main.reduce((sum, s) => sum + (Number(s.weight) || 0), 0);
  const end = main.map((s) => cal.toIsoDate(s.baseline_due)).sort().at(-1);
  const plan = shares && end ? Math.max(0, cal.workingHoursBetween(calendar, opened, cal.dueBy(calendar, end))) : 0;

  let since = opened;
  const out = [];
  const done = stages
    .filter((s) => !isSteady(s) && s.status === "DONE" && s.completed_at)
    .sort((a, b) => new Date(a.completed_at) - new Date(b.completed_at) || a.stage_seq - b.stage_seq);
  for (const s of done) {
    const at = new Date(s.completed_at);
    if (!from || cal.localDate(calendar, at) >= from) {
      out.push({
        stage: s,
        took: Math.max(0, cal.workingHoursBetween(calendar, since, at)),
        planned: plan && main.includes(s) ? (plan * (Number(s.weight) || 0)) / shares : null,
      });
    }
    since = at;
  }
  return out;
}

/**
 * @param {Array} files    newest first (repo.resultFiles)
 * @param {Map}   stagesOf a file's stages, in order
 * @param {Function} calendarOf  the working calendar of a file
 * @returns {{ files: Array, services: Array }}
 */
function results(files, stagesOf, { now = new Date(), from = null, calendarOf }) {
  const lines = [];
  const services = new Map();
  for (const file of files) {
    const stages = stagesOf.get(file.dossier_id) || [];
    const at = { calendar: calendarOf(file), now, from };
    const line = delivery(file, stages, at);
    if (line) lines.push(line);
    for (const { stage, took, planned } of times(file, stages, at)) {
      const service = services.get(file.service_type_id)
        || { service_type_id: file.service_type_id, service_fr: file.service_fr, service_en: file.service_en, stages: new Map() };
      services.set(file.service_type_id, service);
      // The newest file's name for it: the wording may have been corrected since.
      const row = service.stages.get(stage.code) || { code: stage.code, label_fr: stage.label, label_en: stage.label_en || null, places: [], took: [], planned: [] };
      service.stages.set(stage.code, row);
      row.places.push(Number(stage.stage_seq));
      row.took.push(took);
      if (planned !== null) row.planned.push(planned);
    }
  }
  // Still to be delivered first, the longest late on top; then the latest deliveries.
  const day = (l) => (l.delivered_on ? daysBetween("1970-01-01", l.delivered_on) : 1e6 + l.days_late);
  lines.sort((a, b) => day(b) - day(a));
  return {
    files: lines,
    services: [...services.values()].map(({ stages, ...service }) => ({
      ...service,
      stages: [...stages.values()]
        .sort((a, b) => average(a.places) - average(b.places))
        .map(({ places, took, planned, ...stage }) => ({
          ...stage,
          files: places.length,
          took_hours: tenth(average(took)),
          planned_hours: planned.length ? tenth(average(planned)) : null,
        })),
    })),
  };
}

module.exports = { results, MOST_FILES };
