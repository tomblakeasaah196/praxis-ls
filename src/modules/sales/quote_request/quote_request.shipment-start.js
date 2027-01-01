/**
 * The client's shipment answers at acceptance (end-to-end test 17/12/2026,
 * row E2E-37; owner answer 12; migration 15580).
 *
 * On the quotation link, after signing, the client may say when the cargo is
 * ready and who to call at pickup and at delivery. Every answer is optional
 * and the file opens whether or not they give any.
 *
 * ── TWO ORDERS, ONE RESULT ──────────────────────────────────────────────────
 *
 * The file is opened by the win, which runs from the outbox a moment after
 * the acceptance; the answers come from the page a moment after that, or
 * before it. So the answers are kept on the REQUEST (`shipment_start`), and:
 *
 *   answers first   the win copies them onto the file as it opens it
 *                   (`applyToFile`, called from quote_request.win.js);
 *   file first      `save` finds the file on the request and writes them now.
 *
 * Either way the file ends with the same five values, and a second delivery
 * of either step writes the same values again.
 *
 * ── THE PORT THE GOODS LEAVE FROM (OPS-13, owner decision D15) ──────────────
 *
 * It stays optional in the costing, so a request can be won without it, and the
 * file opened with nothing there while only Operations were told. The client is
 * asked as they accept, and only when the service needs one and nobody has it
 * (`originAsked`). They name it, or say they do not know it yet, once: an answer
 * of either kind is not asked for again.
 *
 * Answers first, the win opens the file with the port (`routeOf`); file first,
 * `save` gives it to the file, which takes it only while it has none.
 */
"use strict";

const { shipmentStart, quotePorts } = require("@praxis/shared");
const { originWantedSql } = require("../../operations/_shared/origin-missing.sql");
const { audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");

/** The answers as the file's columns: only the ones given. */
function columnsOf(answers) {
  const out = {};
  for (const k of shipmentStart.FIELDS) {
    const v = answers ? answers[k] : undefined;
    if (v !== undefined && v !== null && v !== "") out[k] = v;
  }
  return out;
}

const blank = (v) => !String(v ?? "").trim();

/**
 * Where the goods leave from, as the answers keep it: nothing when it was not
 * answered. A port picked from the library is linked only when it is one the
 * public may pick, and then reads the library's own name.
 */
async function originOf(client, answers) {
  if (answers && answers.origin_unknown) return { origin_unknown: true };
  if (!answers || blank(answers.origin_port)) return {};
  const text = { origin_port: String(answers.origin_port).trim() };
  if (!answers.origin_place_id) return text;
  const placeId = await require("../public_intake/public_intake.service")
    .resolvePlace(client, { geo_place_id: answers.origin_place_id }, "origin");
  const [place] = placeId ? await require("../../operations/geo_place/geo_place.repo").findByIds(client, [placeId]) : [];
  return place ? { origin_port: place.name, origin_place_id: place.geo_place_id } : text;
}

/**
 * What to ask the client of where their goods leave from, or null when there is
 * nothing to ask. `label` is the service's own question ("Port of Loading (POL)",
 * "Origin Airport"); `kind` the library it is picked from, null for a station or
 * a place, which is typed.
 *
 * Asked of the file once there is one, since Operations may have filled it.
 */
async function originAsked(client, { quoteRequestId, lang = "en" }) {
  if (!quoteRequestId) return null;
  const { rows } = await client.query(
    `SELECT f.label_en, f.label_fr, st.transport_mode
       FROM quote_request qr
       LEFT JOIN dossier_visible d ON d.dossier_id = qr.dossier_id
       JOIN service_type st ON st.service_type_id = COALESCE(d.service_type_id, qr.service_type_id)
       JOIN service_type_field f
         ON f.column_name = 'pol' AND f.is_active AND f.is_required
        AND f.service_type_field_set_id = COALESCE(d.service_type_field_set_id, (
              SELECT s.service_type_field_set_id FROM service_type_field_set s
               WHERE s.service_type_id = st.service_type_id AND s.is_active))
      WHERE qr.quote_request_id = $1
        AND NOT (COALESCE(qr.shipment_start, '{}'::jsonb) ?| ARRAY['origin_port','origin_unknown'])
        AND CASE WHEN d.dossier_id IS NOT NULL THEN ${originWantedSql("d")}
                 ELSE NULLIF(btrim(qr.origin_location), '') IS NULL AND qr.origin_place_id IS NULL
                  AND NULLIF(btrim(qr.file_details ->> f.key), '') IS NULL END
      LIMIT 1`,
    [quoteRequestId],
  );
  const asked = rows[0];
  if (!asked) return null;
  const french = String(lang).toLowerCase().startsWith("fr");
  return { label: (french && asked.label_fr) || asked.label_en, kind: quotePorts.kindOfCard(asked.transport_mode) };
}

/** Write the answers onto an open file. Returns the columns written. `outsider`: the client is giving them now. */
async function applyToFile(client, { dossierId, answers, actor = {}, outsider = false }) {
  const cols = columnsOf(answers);
  if (dossierId && answers && (answers.origin_port || answers.origin_unknown)) {
    await require("../../operations/operations_file/operations_file.service").originFromClient(client, {
      id: dossierId, port: answers.origin_port || null, placeId: answers.origin_place_id || null, actor,
    });
  }
  if (!dossierId || !Object.keys(cols).length) return {};
  const fileRepo = require("../../operations/operations_file/operations_file.repo");
  await fileRepo.update(client, dossierId, cols);
  await audit(client, {
    actorUserId: actor.user_id || null, outsider, action: "dossier.shipment_start", moduleKey: "MOD-29",
    entityRef: `dossier:${dossierId}`, after: cols,
  });
  return cols;
}

/**
 * Keep the client's answers on the request, and on its file when the file is
 * already open. `answers` has been parsed by @praxis/shared shipmentStart.
 */
async function save(client, { quoteRequestId, answers, actor = {} }) {
  const origin = await originOf(client, answers);
  const given = { ...columnsOf(answers), ...origin };
  if (!quoteRequestId || !Object.keys(given).length) return { saved: false, on_file: false };
  const kept = { ...given, answered_at: new Date().toISOString() };
  // Added to what they said before; a port takes the place of "not known yet".
  const { rows } = await client.query(
    `UPDATE quote_request
        SET shipment_start = (COALESCE(shipment_start, '{}'::jsonb) - $3::text[]) || $2::jsonb, updated_at = now()
      WHERE quote_request_id = $1 RETURNING dossier_id`,
    [quoteRequestId, JSON.stringify(kept), Object.keys(origin).length ? shipmentStart.ORIGIN_FIELDS : []],
  );
  const dossierId = rows[0] ? rows[0].dossier_id : null;
  if (!dossierId) return { saved: Boolean(rows[0]), on_file: false };
  try {
    await applyToFile(client, { dossierId, answers: given, actor, outsider: !actor.user_id });
    return { saved: true, on_file: true };
  } catch (err) {
    // The answers stay on the request, where the file's panel can still be
    // filled from them; the client is never told their answers failed.
    logger.warn({ err, quoteRequestId, dossierId }, "[quote-request] shipment answers kept on the request, not yet on the file");
    return { saved: true, on_file: false };
  }
}

module.exports = { save, applyToFile, originAsked, columnsOf };
