/** Milestone engine rules (MOD-31) — pure. */
"use strict";

/** due date = base date + offset days (ISO YYYY-MM-DD). */
function computeDue(baseISO, offsetDays = 0) {
  const d = new Date(String(baseISO).slice(0, 10) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + Number(offsetDays || 0));
  return d.toISOString().slice(0, 10);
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

module.exports = { computeDue, canAdvance, ALLOWED, CLOSES_WITH_FILE, leftToDo, allotDocuments };
