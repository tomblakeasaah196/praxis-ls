"use strict";
/**
 * The forms the app gives its own services, read out of the seed that writes
 * them (9092), so a test of what a file says asks the real questions and not a
 * copy that would drift. No database: the seed's rows as they stand, in the
 * shape of `service_type_field`, one list of fields for each service.
 */
const fs = require("fs");
const path = require("path");

const SEED = path.join(__dirname, "../../migrations/seeds/9092_seed_service_type_fields.sql");
const sql = fs.readFileSync(SEED, "utf8").replace(/\r\n/g, "\n");

const LITERAL = /'((?:[^']|'')*)'|\b(NULL|true|false)\b|(\d+(?:\.\d+)?)/g;
const WORDS = { NULL: null, true: true, false: false };
const literal = ([, text, word, number]) =>
  (text !== undefined ? text.replace(/''/g, "'") : word !== undefined ? WORDS[word] : Number(number));

/** Every row the seed writes into one of its staging tables, one a line, as an object by column. */
function rowsOf(table) {
  const inserts = [...sql.matchAll(new RegExp(`INSERT INTO ${table} \\(([^)]*)\\) VALUES\\n([\\s\\S]*?);\\n`, "g"))];
  return inserts.flatMap(([, columns, body]) => {
    const names = columns.split(",").map((c) => c.trim());
    return body.split("\n").filter((line) => /^\s*\('/.test(line))
      .map((line) => Object.fromEntries([...line.matchAll(LITERAL)].map((m, i) => [names[i], literal(m)])));
  });
}

/** The choices of each list, by the key of its field. */
const options = Object.fromEntries(
  [...sql.matchAll(/SET options = '(\[[\s\S]*?\])'::jsonb WHERE key = '(\w+)'/g)].map(([, list, key]) => [key, JSON.parse(list.replace(/''/g, "'"))]),
);

/** The boxes a new workspace keeps from its clients, as the seed says. */
const ours = new Set(
  [...sql.matchAll(/SET client_vis = false WHERE key IN \(([^)]*)\)/g)].flatMap(([, list]) => [...list.matchAll(/'(\w+)'/g)].map((m) => m[1])),
);

const groups = new Map(rowsOf("_stf_group").map((g) => [`${g.profile}.${g.code}`, g]));
const DOOR_TO_DOOR = ["END_TO_END_SEA_FREIGHT", "END_TO_END_AIR_FREIGHT"];

const asField = (f) => {
  const group = groups.get(`${f.profile}.${f.group_code}`);
  return {
    service_type_field_id: `${f.profile}.${f.key}`, key: f.key, label_en: f.label_en, label_fr: f.label_fr,
    group_code: f.group_code, group_label_en: group.label_en, group_label_fr: group.label_fr, group_seq: group.seq, seq: f.seq,
    data_type: f.data_type, options_json: options[f.key] || [], validation_json: {}, ref_kind: null,
    is_required: f.is_required, is_client_visible: !ours.has(f.key), is_readonly: f.facet_role === "CARGO_MARKS", is_active: true, is_system: true,
    facet_role: f.facet_role, column_name: f.column_name, width: f.width,
  };
};

/** What the seed changes for a door-to-door service: it starts at the shipper's door, and the port is a stop on the way. */
const doorToDoor = (fields) => [
  ...fields.map((f) => {
    if (f.key === "pod" || f.key === "dest_airport") return { ...f, facet_role: "ROUTE_VIA" };
    return f.key === "place_delivery" ? { ...f, facet_role: "DESTINATION", is_required: true, seq: f.seq < 85 ? 85 : f.seq } : f;
  }),
  asField({
    profile: "SEA", group_code: "TRANSPORT", seq: 45, key: "place_receipt", label_fr: "Lieu d'enlèvement", label_en: "Place of Collection",
    data_type: "GEO_PLACE", is_required: true, facet_role: "COLLECTION", column_name: "place_receipt", width: "HALF",
  }),
];

/** `{ SEA_FREIGHT_IMPORT: [field, …], … }`: a new copy each time, so a test may change its own. */
function serviceForms() {
  const byProfile = {};
  for (const f of rowsOf("_stf_field")) (byProfile[f.profile] = byProfile[f.profile] || []).push(f);
  return Object.fromEntries(rowsOf("_stf_profile").map(({ svc, profile }) => {
    const fields = byProfile[profile].map(asField);
    const all = DOOR_TO_DOOR.includes(svc) ? doorToDoor(fields) : fields;
    return [svc, all.sort((a, b) => a.group_seq - b.group_seq || a.seq - b.seq || a.key.localeCompare(b.key))];
  }));
}

module.exports = { serviceForms };
