/** Milestone engine rules (MOD-31) — pure. */
"use strict";

/** due date = base date + offset days (ISO YYYY-MM-DD). */
function computeDue(baseISO, offsetDays = 0) {
  const d = new Date(String(baseISO).slice(0, 10) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + Number(offsetDays || 0));
  return d.toISOString().slice(0, 10);
}

const partOf = (s) => s.chain_segment || "MAIN";

/** Monday to Friday, in the month a month usually is. */
const WORKING_DAYS_A_MONTH = 21;

/**
 * The day each stage of a chain falls on, counted from where its part begins: its
 * share of the part so far, rounded up, so none falls on the day the file opens.
 * Worked out at every publish, because a new weight moves every day after it, and
 * again when the service takes longer or shorter than it did.
 *
 * Each part takes what the service usually does, as the schedule plans it. Except
 * an agreement (several parts, counted in months): the months are how long it
 * RUNS, so a part of it keeps the days it had.
 *
 * @param {Array}  stages  the chain being published
 * @param {Array}  before  the chain it replaces
 * @param {Object} [usual] { count, basis }: how long the service usually takes
 */
function stageDays(stages, before, usual) {
  const had = {};
  for (const s of before) had[partOf(s)] = Math.max(had[partOf(s)] || 0, Number(s.default_offset_days || 0));
  const { count = 0, basis } = usual || {};
  const agreement = basis === "MONTHS" && new Set(stages.map(partOf)).size > 1;
  const service = agreement ? 0 : basis === "MONTHS" ? count * WORKING_DAYS_A_MONTH : count;
  const soFar = {};
  return stages.map((s) => {
    const part = partOf(s);
    const weight = Number(s.weight || 0);
    if (part === "STEADY" || !weight) return 0;
    soFar[part] = (soFar[part] || 0) + weight;
    return Math.ceil((soFar[part] * (service || had[part] || 0)) / 100);
  });
}

/**
 * Whole shares that total exactly `points`, in the proportions of `weights`.
 *
 * What a stage added to a file needs, the others give up in proportion, and the
 * total stays 100. Rounded one by one they made 99 or 101, so what the rounding
 * leaves goes to the largest remainders. A stage that had a share keeps at least
 * one point: at none it would be due the minute the stage before it was done.
 *
 * `points` is never less than the number of stages that have a share.
 */
function shareOut(weights, points) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.slice();
  const exact = weights.map((w) => (w * points) / sum);
  const out = exact.map((x, i) => (weights[i] > 0 ? Math.max(1, Math.floor(x)) : 0));
  const held = out.map((_, i) => i).filter((i) => weights[i] > 0);
  for (let left = points - out.reduce((a, b) => a + b, 0); left !== 0; left -= Math.sign(left)) {
    const step = Math.sign(left);
    const pick = held
      .filter((i) => step > 0 || out[i] > 1)
      .reduce((best, i) => ((exact[i] - out[i]) * step > (exact[best] - out[best]) * step ? i : best));
    out[pick] += step;
  }
  return out;
}

const ALLOWED = {
  PENDING: ["IN_PROGRESS", "BLOCKED"],
  IN_PROGRESS: ["DONE", "BLOCKED"],
  BLOCKED: ["IN_PROGRESS", "PENDING"],
  DONE: [],
};
const canAdvance = (from, to) => Array.isArray(ALLOWED[from]) && ALLOWED[from].includes(to);

/**
 * The event a chain's last milestone waits for when only closing the file can
 * complete it (15758). It is never "still to do": nobody can do it but by closing.
 */
const CLOSES_WITH_FILE = "dossier.completed";

/**
 * What is still to do on a file's chain. An optional milestone is not, and
 * neither is the one closing completes. `milestone_left` in
 * operations_file.repo says the same in SQL: change both.
 */
const leftToDo = (stages) =>
  stages.filter((s) => s.status !== "DONE" && !s.is_optional && s.auto_advance_on_event !== CLOSES_WITH_FILE);

const typeCode = (code) => String(code || "").trim().toUpperCase() || null;

/**
 * Which document of the file answers which milestone (15758).
 *
 * A document somebody attached to a milestone is that milestone's, and may serve
 * two: one declaration can prove its lodging and its handover. A document that
 * was only filed on the file answers the first milestone asking for its type
 * that has none, once: the second bond of a chain is another paper, and saying
 * the first one covers it would hide the gap.
 *
 * @param {Array} stages     the chain, in order
 * @param {Array} documents  the file's documents that count, oldest first
 * @returns {Map<string, object>} milestone_instance_id -> document, with `linked`
 */
function allotDocuments(stages, documents) {
  const onFile = new Map(documents.map((d) => [d.doc_id, d]));
  const taken = new Set(stages.map((s) => s.evidence_vault_id).filter((id) => onFile.has(id)));
  const out = new Map();
  for (const s of stages) {
    if (onFile.has(s.evidence_vault_id)) {
      out.set(s.milestone_instance_id, { ...onFile.get(s.evidence_vault_id), linked: true });
      continue;
    }
    const wanted = typeCode(s.required_evidence_doc_type);
    if (!wanted) continue;
    const fits = documents.find((d) => !taken.has(d.doc_id) && typeCode(d.type_code) === wanted);
    if (!fits) continue;
    taken.add(fits.doc_id);
    out.set(s.milestone_instance_id, { ...fits, linked: false });
  }
  return out;
}

module.exports = { computeDue, stageDays, shareOut, canAdvance, ALLOWED, CLOSES_WITH_FILE, leftToDo, allotDocuments };
