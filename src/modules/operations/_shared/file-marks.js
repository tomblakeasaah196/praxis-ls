/**
 * Marks & Numbers on an operations file: filled by the system, never typed
 * (OPS-02).
 *
 * THE RULE, IN ONE PLACE
 *
 *   the file has containers     01*20'RF, 02*40'HC
 *   it has none, but packages   24*PKG
 *   it has neither yet          blank, until one of the two is recorded
 *
 * It used to be true on the services that move containers and nowhere else: an
 * air, rail or warehousing file still offered a box to type in, so five printed
 * documents said whatever the last person wrote. Everything that changes the
 * containers or the package count now ends here, and nothing else writes
 * `dossier.marks_numbers`:
 *
 *   fillMarks              a file being drafted, created, promoted, won, edited
 *   refreshMarks           its container list was replaced, or came with a win
 *   refreshMarksOfService  "This service moves containers" was switched
 *
 * The TEXT is `@praxis/shared` rules/marks, because the browser previews the
 * same answer while the form is still open. Which FIELD of a form this is, and
 * that nobody may write it, is `shipment_details.rules.isSystemFilled`.
 */
"use strict";

const detailRepo = require("../shipment_details/shipment_details.repo");
const { marks } = require("@praxis/shared");

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** Does this service record containers? A file whose service does not shows no
 *  container list, so its marks cannot be read from one either. */
async function capturesContainers(client, serviceTypeId) {
  if (!serviceTypeId) return false;
  const { rows } = await client.query(
    "SELECT captures_containers FROM service_type WHERE service_type_id = $1",
    [serviceTypeId],
  );
  return !!rows[0] && rows[0].captures_containers === true;
}

/** The marks for a set of container lines and a package count, or null. */
function textFor(lines, packages) {
  // `containersFor` joins the registry and rides `extra` along, so the token
  // comes from the same row the picker showed and needs no second query.
  const typesById = new Map(
    lines
      .filter((l) => l.container_type_ref_id)
      .map((l) => [l.container_type_ref_id, { code: l.container_type_code, extra: l.container_type_extra || {} }]),
  );
  return marks.marksForFile({ lines, typesById, packages }) || null;
}

/**
 * A file's write, with its marks filled in.
 *
 * Whatever the caller sent for marks is dropped first, on every path: a form
 * echoing what it was shown, an in-process caller, the AI. Then the answer is
 * worked out only when something it is read from has moved (a new file, another
 * package count, another service), so an unrelated save costs no query.
 *
 * @param {object} p.write     the columns about to be written
 * @param {object|null} p.existing the file as it stands; null when it is new,
 *                             and a file that does not exist yet has no containers
 */
async function fillMarks(client, { write, existing = null }) {
  const out = { ...write };
  delete out.marks_numbers;

  const serviceTypeId = out.service_type_id || (existing && existing.service_type_id) || null;
  const moved = !existing || has(out, "package_count") || serviceTypeId !== (existing.service_type_id || null);
  if (!moved) return out;

  const packages = has(out, "package_count") ? out.package_count : existing && existing.package_count;
  const lines = existing && (await capturesContainers(client, serviceTypeId))
    ? await detailRepo.containersFor(client, existing.dossier_id)
    : [];
  out.marks_numbers = textFor(lines, packages);
  return out;
}

/** Work a saved file's marks out again, and store them if they changed. */
async function refreshMarks(client, dossierId) {
  const { rows } = await client.query(
    "SELECT service_type_id, package_count, marks_numbers FROM dossier WHERE dossier_id = $1",
    [dossierId],
  );
  const file = rows[0];
  if (!file) return null;
  const lines = (await capturesContainers(client, file.service_type_id))
    ? await detailRepo.containersFor(client, dossierId)
    : [];
  const next = textFor(lines, file.package_count);
  if (next !== (file.marks_numbers || null)) {
    await client.query("UPDATE dossier SET marks_numbers = $2 WHERE dossier_id = $1", [dossierId, next]);
  }
  return next;
}

/**
 * Every open file of a service, after its container switch was turned: with it
 * off the files stop showing a container list, so their marks must stop quoting
 * one. A finished or cancelled file keeps what its documents were printed with.
 */
async function refreshMarksOfService(client, serviceTypeId) {
  const { rows } = await client.query(
    "SELECT dossier_id FROM dossier WHERE service_type_id = $1 AND status NOT IN ('COMPLETED', 'CANCELLED')",
    [serviceTypeId],
  );
  for (const { dossier_id: dossierId } of rows) await refreshMarks(client, dossierId);
  return rows.length;
}

module.exports = { fillMarks, refreshMarks, refreshMarksOfService, capturesContainers };
