/**
 * "Complete the new file X for Y" (LED-09, owner decision 23/12/2026): a won
 * deal opens its file with whatever is known (E2E-42), and what is missing is a
 * task for Operations, for the first of them to take. It names each place to
 * pin and each answer to give, and closes by itself once the file has them all,
 * or is completed or cancelled (dashboard/workspace/team-task.service.js).
 *
 * A file that opens with nothing missing gives no task: its opening is said by
 * the "New operations file" alert as always.
 */
"use strict";

const teamTasks = require("../../dashboard/workspace/team-task.service");
const ownTitles = require("../../dashboard/workspace/own-titles");
const details = require("../shipment_details/shipment_details.service");
const { isTerminal } = require("./operations_file.rules");
const { logger } = require("../../../config/logger");

const TASK = { kind: "QUOTATION_ACCEPTED", entityType: "dossier" };
const ref = (id) => `dossier:${id}`;

async function clientName(client, clientId) {
  if (!clientId) return null;
  const { rows } = await client.query("SELECT COALESCE(name, legal_name) AS name FROM client_master WHERE client_id = $1", [clientId]);
  return rows[0] ? rows[0].name : null;
}

/** The client was asked where the goods leave from as they accepted, and did not know yet (OPS-13). */
async function clientDoesNotKnow(client, dossierId) {
  const { rows } = await client.query(
    "SELECT 1 FROM quote_request WHERE dossier_id = $1 AND (shipment_start ->> 'origin_unknown')::boolean LIMIT 1", [dossierId],
  );
  return rows.length > 0;
}

/** One line per thing missing, in both languages. `unknown`: the client has said they do not know the port of departure yet. */
const missing = (left, { unknown = false } = {}) => [
  ...left.to_pin.map((f) => ({
    en: ["Pin on the map", `${f.label_en} (${f.value})`],
    fr: ["Placer sur la carte", `${f.label_fr || f.label_en} (${f.value})`],
  })),
  ...left.to_fill.map((f) => (f.is_origin && unknown
    ? {
      en: ["Fill in", `${f.label_en} (the client does not know it yet)`],
      fr: ["Renseigner", `${f.label_fr || f.label_en} (le client ne le sait pas encore)`],
    }
    : { en: ["Fill in", f.label_en], fr: ["Renseigner", f.label_fr || f.label_en] })),
];

/** The file has just been opened by a win: ask for what is missing on it. */
async function ask(client, { file, left }) {
  const lines = missing(left);
  if (!lines.length) return null;
  const party = await clientName(client, file.client_id);
  return teamTasks.give(client, {
    ...TASK, entityId: file.dossier_id, dossierId: file.dossier_id,
    title: ownTitles.write("NEW_FILE", { file: file.ref, party }),
    facts: { ref: ref(file.dossier_id), company: party, number: file.ref, lines },
  });
}

/**
 * The file was saved. Its task closes when nothing is missing any more, and its
 * list says what still is until then. Never throws: the file is saved.
 */
async function settle(client, { file, actor = {} }) {
  if (!file) return null;
  try {
    const [task] = await teamTasks.openOn(client, { ...TASK, entityId: file.dossier_id });
    if (!task) return null;
    const of = { ...TASK, entityId: file.dossier_id, actor };
    if (file.status === "CANCELLED") return await teamTasks.closeFor(client, { ...of, how: "CLOSED", status: "CANCELLED" });
    const left = isTerminal(file.status) ? { to_pin: [], to_fill: [] } : await details.leftOn(client, { file });
    const unknown = left.to_fill.some((f) => f.is_origin) && (await clientDoesNotKnow(client, file.dossier_id));
    const lines = missing(left, { unknown });
    if (!lines.length) return await teamTasks.closeFor(client, { ...of, how: isTerminal(file.status) ? "CLOSED" : "FILE_COMPLETE" });
    await teamTasks.restate(client, task, { ...(task.auto_facts || {}), lines });
    return null;
  } catch (err) {
    logger.warn({ err, dossierId: file.dossier_id }, "[operations] the file is saved; the task to complete it could not be brought up to date");
    return null;
  }
}

module.exports = { ask, settle, missing };
