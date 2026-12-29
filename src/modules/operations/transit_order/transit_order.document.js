/**
 * What a transit order prints (templates/transit-order-document.js): the one
 * document of a file whose facts come from three places.
 *
 *   · the order itself: the decisions (regime, insurance, surveyor, value)
 *   · its lines: the cargo
 *   · the file: client, conveyance, transport document, places and dates, frozen
 *     onto the order when it issued (_shared/file-facts.js)
 *
 * ── WHAT A SIGNATURE COVERS ────────────────────────────────────────────────
 *
 * canonical.js hashes `number`, `date`, `dossier_ref`, `party`, `origin`,
 * `destination`, `vehicle` and the lines' labels. Changing how one of those is
 * written makes every signed order read as amended; everything else here only
 * prints. That is why the client's address stands in `client_lines`, not in
 * `party.lines`.
 */
"use strict";

const rules = require("./transit_order.rules");
const customsRegimes = require("../_shared/customs-regimes");
const fileFacts = require("../_shared/file-facts");

const given = (v) => v !== null && v !== undefined && String(v).trim() !== "";

/** `{ entity_id, data }` of one order, or null when there is none. */
async function data(client, id) {
  const { rows } = await client.query(
    `SELECT t.*, d.ref AS dossier_ref, d.client_id, cm.name AS client_name, cm.address AS client_address, cm.city AS client_city, cm.niu AS client_niu
       FROM transit_order t
       LEFT JOIN dossier d ON d.dossier_id = t.dossier_id
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
      WHERE t.transit_order_id = $1`,
    [id],
  );
  const to = rows[0];
  if (!to) return null;
  const { rows: lines } = await client.query(
    "SELECT * FROM transit_order_line WHERE transit_order_id = $1 ORDER BY line_no NULLS LAST, transit_order_line_id",
    [id],
  );
  const regimes = await customsRegimes.list(client);
  const file = await fileFacts.forDocument(client, { snapshot: to.shipment_details_snapshot, dossierId: to.dossier_id, what: "transit order" });

  const ccy = String(to.declared_currency || "XAF").trim() || "XAF";
  const values = rules.computeValues(to, lines);
  const declared = values.declared_value;
  // Each paper ticked, with the name it was given where it has one. "Other" is
  // there once for each paper named (TO-1).
  const ticked = (Array.isArray(to.submitted_docs) ? to.submitted_docs : [])
    .map((d) => ({ code: String(d && d.code ? d.code : d).toUpperCase(), name: (d && d.note) || null }));
  const packages = lines.reduce((n, l) => n + Number(l.packages || 0), 0);

  return {
    entity_id: to.entity_id || null,
    data: {
      // A draft has no number yet: it prints "Draft", never a slice of its id.
      number: to.ot_number || null,
      date: to.issued_at || to.created_at,
      status: to.status,
      status_words: rules.statusWords(to.status),
      cancel_reason: to.cancel_reason || null,
      direction: to.service_direction || "",

      client: to.client_name || null,
      party: { name: to.client_name || "", lines: [] },
      party_ref: to.client_id,
      client_lines: [[to.client_address, to.client_city].filter(given).join(", "), to.client_niu && `NIU ${to.client_niu}`].filter(given),
      dossier_ref: to.dossier_ref || null,

      // The conveyance under the key canonical.js reads for a movement document.
      vehicle: file.value("CONVEYANCE") || "",
      conveyance: file.value("CONVEYANCE"),
      conveyance_label: file.label("CONVEYANCE"),
      transport_ref: file.value("TRANSPORT_REF"),
      transport_ref_label: file.label("TRANSPORT_REF"),
      origin: file.value("ORIGIN"),
      destination: file.value("DESTINATION"),
      arrival_date: file.value("ARRIVAL_DATE"),
      // The order's own departure date is the one the client agreed to; the
      // file's is only a fallback for an order raised before it was set.
      departure_date: to.departure_date || file.value("DEPARTURE_DATE"),
      place_of_delivery: file.value("FINAL_DELIVERY") || file.value("DESTINATION"),

      lines: lines.map((l) => ({
        label: l.label,
        marks: l.marks || "",
        // Bulk cargo has no packages: an empty cell, never a 0 to sign for.
        packages: Number(l.packages) ? String(Number(l.packages)) : "",
        weight: l.weight || "",
        hs_code: l.hs_code || null,
        value_amount: given(l.value_amount) ? Number(l.value_amount) : null,
      })),
      packages_total: packages || null,
      gross_weight: rules.totalWeight(lines),

      declared_value: declared,
      // Only when it says something the declared value does not.
      declared_value_xaf: ccy === "XAF" ? null : values.declared_value_xaf,

      ...customsRegimes.forPrint(regimes, to.customs_regime, to.regimes_as_signed),
      customs_regime_other: to.customs_regime_other || null,
      insurance_type: to.insurance_type || "CLIENT",
      surveyor_party: to.surveyor_party || "CLIENT",
      documents: rules.SUBMITTED_DOC_TYPES.flatMap((d) => {
        const named = ticked.filter((x) => x.code === d.code);
        return (named.length ? named : [null]).map((x) => ({
          code: d.code, label: { fr: d.label_fr, en: d.label_en }, on: Boolean(x), name: (x && x.name) || null,
        }));
      }),
      instructions: to.instructions || null,

      declaration_ref: to.declaration_ref || null,
      lodged_date: to.lodged_at || null,
      issued_date: to.issued_at || null,
      signed_date: to.signed_at || null,
      signed_by_name: to.signed_by_name || null,
      currency: ccy,
    },
  };
}

module.exports = { data };
