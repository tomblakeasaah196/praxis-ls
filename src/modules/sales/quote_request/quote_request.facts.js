/**
 * What a quote request says, in words, for whoever reads it off the screen: the
 * costing's print, a notice, an email.
 *
 * One reader, so a request never says "Shanghai, China" in the email and a
 * place's id on the paper. Only what the client gave: a fact nobody filled in
 * is left out, never printed as a blank or a dash. Each value comes in English
 * and in French, because the paper and the reader each have their language.
 *
 * The papers read the same row as the file it will open (quote_request.paper.js).
 */
"use strict";

const { quantityText, langOf } = require("../../../shared/text/figures");
const incoterms = require("@praxis/shared/data/incoterms");
const { unitSymbol } = require("../../operations/_shared/standard-fields");
const packageSizes = require("@praxis/shared/rules/packages");

const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const text = (v) => String(v ?? "").trim();
const same = (a, b) => text(a).toLowerCase() === text(b).toLowerCase();

/** A figure typed on the file's own form wins over the request's column. */
const typed = (key, column) =>
  `COALESCE(CASE WHEN btrim(q.file_details->>'${key}') ~ '^[0-9]+(\\.[0-9]+)?$' THEN btrim(q.file_details->>'${key}')::numeric END, ${column})`;

/** The unit typed beside that weight. The request's own weight is always in kg. */
const WEIGHT_UNIT = `CASE WHEN btrim(q.file_details->>'gross_weight') ~ '^[0-9]+(\\.[0-9]+)?$'
                 THEN COALESCE(NULLIF(q.file_details->>'weight_unit', ''), 'KG') ELSE 'KG' END`;

/** The request with every name it points at, or null. */
async function load(client, quoteRequestId) {
  const { rows } = await client.query(
    `SELECT q.quote_request_id, q.public_ref, q.lead_id, q.client_id, q.entity_id, q.owner_user_id, q.intake_channel,
            q.requester_name, q.requester_company, q.requester_email, q.requester_phone, q.requester_language,
            q.origin_location, q.destination_location, q.collection_location, q.delivery_location,
            q.origin_place_id, q.destination_place_id, po.name AS origin_place, pd.name AS destination_place,
            q.warehouse_location, q.warehouse_duration, q.file_details, q.quote_routing,
            q.estimated_weight, q.package_count, q.volume_cbm,
            q.incoterm, q.cargo_description, q.additional_notes, q.service_category, q.created_at,
            COALESCE(cm.name, l.company_name, q.requester_company) AS company_name,
            COALESCE(st.name_en, st.name_fr) AS service_en, COALESCE(st.name_fr, st.name_en) AS service_fr,
            q.service_type_id, st.key AS service_key, st.transport_mode AS service_mode, st.enquiry_shape AS service_shape, st.captures_containers,
            ${typed("gross_weight", "q.estimated_weight")} AS weight,
            ${WEIGHT_UNIT} AS weight_unit, ${unitSymbol(WEIGHT_UNIT)} AS weight_unit_symbol,
            ${typed("package_count", "q.package_count")} AS packages, q.package_sizes,
            ${typed("volume_cbm", "q.volume_cbm")} AS volume,
            (SELECT count(*)::int FROM quote_request_attachment a WHERE a.quote_request_id = q.quote_request_id) AS attachments,
            (SELECT COALESCE(jsonb_agg(jsonb_build_object('qty', x.item->>'qty', 'en', dr.name_en, 'fr', dr.name_fr, 'code', dr.code, 'ref_id', dr.ref_id, 'extra', dr.extra) ORDER BY x.n), '[]'::jsonb)
               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(q.containers) = 'array' THEN q.containers ELSE '[]'::jsonb END) WITH ORDINALITY AS x(item, n)
               JOIN dictionary_ref dr ON dr.kind = 'CONTAINER_TYPE' AND dr.ref_id::text = x.item->>'container_type_ref_id') AS containers
       FROM quote_request q
       LEFT JOIN lead l ON l.lead_id = q.lead_id
       LEFT JOIN client_master cm ON cm.client_id = COALESCE(q.client_id, l.client_id)
       LEFT JOIN service_type st ON st.service_type_id = q.service_type_id
       LEFT JOIN geo_place po ON po.geo_place_id = q.origin_place_id
       LEFT JOIN geo_place pd ON pd.geo_place_id = q.destination_place_id
      WHERE q.quote_request_id = $1`,
    [quoteRequestId],
  );
  return rows[0] || null;
}

const UNIT = { KG: "kg", TON: "t", LB: "lb" };

function containersText(list, lang) {
  return (Array.isArray(list) ? list : [])
    .filter((c) => Number(c.qty) > 0)
    .map((c) => `${quantityText(c.qty, lang)} × ${(lang === "fr" ? c.fr || c.en : c.en || c.fr) || c.code}`)
    .join(", ");
}

const LABELS = {
  SERVICE: { en: "Service", fr: "Service" },
  INCOTERM: { en: "Incoterm", fr: "Incoterm" },
  COLLECTION: { en: "Collected From", fr: "Enlèvement" },
  ORIGIN: { en: "Origin", fr: "Origine" },
  DESTINATION: { en: "Destination", fr: "Destination" },
  DELIVERY: { en: "Delivered To", fr: "Livraison" },
  GOODS: { en: "Goods", fr: "Marchandise" },
  WEIGHT: { en: "Weight", fr: "Poids" },
  PACKAGES: { en: "Packages", fr: "Colis" },
  VOLUME: { en: "Volume", fr: "Volume" },
  CONTAINERS: { en: "Containers", fr: "Conteneurs" },
};

/** The value of each fact in one language, "" where the request does not say. */
function values(row, language) {
  const lang = langOf(language);
  const weight = quantityText(row.weight, lang);
  const volume = quantityText(row.volume, lang);
  return {
    SERVICE: text(lang === "fr" ? row.service_fr : row.service_en) || text(row.service_category),
    INCOTERM: has(row.incoterm) ? incoterms.label(row.incoterm, lang) : "",
    COLLECTION: same(row.collection_location, row.origin_location) ? "" : text(row.collection_location),
    ORIGIN: text(row.origin_location),
    DESTINATION: text(row.destination_location),
    DELIVERY: same(row.delivery_location, row.destination_location) ? "" : text(row.delivery_location),
    GOODS: text(row.cargo_description),
    WEIGHT: weight && Number(row.weight) > 0 ? `${weight}\u00a0${row.weight_unit_symbol || UNIT[row.weight_unit] || "kg"}` : "",
    PACKAGES: packageSizes.describe(row.packages, row.package_sizes, lang, (n) => quantityText(n, lang)),
    VOLUME: volume && Number(row.volume) > 0 ? `${volume}\u00a0m³` : "",
    CONTAINERS: containersText(row.containers, lang),
  };
}

/** `[{ role, label: {en, fr}, value }]` in one language, only what is known. */
function facts(row, language) {
  if (!row) return [];
  const v = values(row, language);
  return Object.keys(LABELS).filter((role) => v[role]).map((role) => ({ role, label: LABELS[role], value: v[role] }));
}

/** "Shanghai, China → Douala, Cameroon"; one end alone when only one is known. */
const route = (row) => [row.origin_location, row.destination_location].map(text).filter(Boolean).join(" → ");

/** "Air Freight Import", in the reader's language. */
const service = (row, language) => values(row, language).SERVICE;

/** What the task that answers a request says about it (workspace/team-task.words.js), in both languages. */
function taskFacts(row) {
  const fr = new Map(facts(row, "fr").map((f) => [f.role, f]));
  const said = new Set(["SERVICE", "ORIGIN", "DESTINATION"]);
  const asked = service(row, "en");
  return {
    contact: text(row.requester_name) || null,
    phone: text(row.requester_phone) || null,
    email: text(row.requester_email) || null,
    number: text(row.public_ref) || null,
    service: asked ? { en: asked, fr: service(row, "fr") } : null,
    route: route(row) || null,
    lines: facts(row, "en").filter((f) => !said.has(f.role)).map((f) => ({
      en: [f.label.en, f.value],
      fr: [f.label.fr, (fr.get(f.role) || f).value],
    })),
    note: text(row.additional_notes) || null,
  };
}

module.exports = { load, facts, values, route, service, taskFacts, containersText, LABELS };
