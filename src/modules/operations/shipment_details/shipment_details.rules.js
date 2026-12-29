/**
 * The Shared Shipment/Service Detail Component — pure projection rules.
 *
 * WHAT THIS FILE IS FOR. Every consumer of an operations file — costing,
 * quotation, proforma, final invoice, transit order, delivery note, the client
 * portal, and whatever is built next year — needs to print the same header
 * block: what is moving, under which reference, on what, from where to where,
 * arriving when. The fields that answer those questions are DIFFERENT on every
 * service type (a Bill of Lading on sea, a MAWB on air, a warehouse and a
 * bonded status on storage), and in the legacy system every consumer solved
 * that for itself. There were three copies of this logic — `smartTransportRef`
 * / `smartConveyance` / `smartRoute` in browser JavaScript, and two more in PHP
 * — and they had already drifted apart.
 *
 * So it is written ONCE, here, as pure functions over a dossier row and its
 * field definitions. No SQL, no HTTP, no formatting decisions that belong to a
 * template. The repo fetches, the service composes, this decides MEANING.
 *
 * HOW IT KNOWS WHAT A FIELD MEANS. Not by key — keys are per service type and a
 * tenant invents their own. By `facet_role`, the tag the service-type owner puts
 * on a field when they define it (0660). "Bill of Lading" on Sea and "MAWB" on
 * Air are both TRANSPORT_REF; the panel asks for TRANSPORT_REF and gets the
 * right one without knowing either service type exists.
 *
 * A FACET WITH NO FIELDS IS ABSENT, NOT EMPTY. A warehousing file has no
 * conveyance and no route, and the panel must not render "Vessel: —" on it.
 * `facets` only contains what the service type actually defines, which is what
 * lets one component serve twelve service types without a single conditional.
 */
"use strict";

const { incoterms } = require("@praxis/shared");
const { quantityText } = require("../../../shared/text/figures");

/**
 * How several fields carrying the SAME role combine into one displayed value.
 *
 *   JOIN  — genuinely multi-part. Vessel + voyage is "MSC ARUSHI / 128W"; MAWB +
 *           HAWB is one reference pair. Legacy joined these with "/" and it read
 *           well, so it is kept.
 *   FIRST — single-valued; extra fields with the role are a definition mistake,
 *           and taking the first (by seq) is the predictable answer.
 *   LAST  — the later value SUPERSEDES the earlier. This is how ETA and ATA
 *           relate: both are tagged ARRIVAL_DATE, ATA sits after ETA in the
 *           form, and once an actual arrival is recorded every document should
 *           print it instead of the estimate. Legacy expressed the same rule as
 *           `d.ata || d.eta`; ordering by seq generalises it to any service type
 *           without naming those two fields anywhere.
 */
const COMBINE = {
  TRANSPORT_REF: { how: "JOIN", sep: " / " },
  CONVEYANCE: { how: "JOIN", sep: " / " },
  ROUTE_VIA: { how: "JOIN", sep: " · " },
  DEPARTURE_DATE: { how: "LAST" },
  ARRIVAL_DATE: { how: "LAST" },
};
const DEFAULT_COMBINE = { how: "FIRST" };

/**
 * The order facets are presented in. A consumer that just wants "the header
 * block" iterates this and gets a sensible reading order for ANY service type;
 * one that wants a specific fact looks it up by role.
 *
 * Movement first, then what is moving, then custody, then the paperwork, then
 * the non-movement services' own vocabulary. Roles a service type does not use
 * simply never appear.
 *
 * Every role a field may carry (0660, 0678, 0679) stands here: one that does not
 * is composed and then shown nowhere, as the two door legs and the estimated
 * delivery were.
 */
const FACET_ORDER = [
  "TRANSPORT_REF", "CARRIER", "CONVEYANCE",
  "COLLECTION", "ORIGIN", "ROUTE_VIA", "DESTINATION", "FINAL_DELIVERY",
  "DEPARTURE_DATE", "ARRIVAL_DATE", "DELIVERY_DATE",
  "CARGO_DESC", "CARGO_WEIGHT", "CARGO_VOLUME", "CARGO_PACKAGES", "CARGO_MARKS",
  "CUSTODY_LOCATION", "CUSTODY_STATUS", "CUSTODY_IN", "CUSTODY_OUT",
  "INCOTERM", "CUSTOMS_REGIME", "CUSTOMS_REF",
  "SCOPE_SUMMARY", "COUNTERPARTY", "PERIOD_START", "PERIOD_END",
];

/** English/French display names for a facet, used when a consumer renders the
 *  canonical strip rather than the service type's own field labels. */
const FACET_LABEL = {
  TRANSPORT_REF: { en: "Transport Reference", fr: "Référence de transport" },
  CARRIER: { en: "Carrier", fr: "Transporteur" },
  CONVEYANCE: { en: "Conveyance", fr: "Moyen de transport" },
  COLLECTION: { en: "Place of Collection", fr: "Lieu d'enlèvement" },
  ORIGIN: { en: "Origin", fr: "Origine" },
  ROUTE_VIA: { en: "Via", fr: "Via" },
  DESTINATION: { en: "Destination", fr: "Destination" },
  FINAL_DELIVERY: { en: "Delivered To", fr: "Livraison" },
  DEPARTURE_DATE: { en: "Departure", fr: "Départ" },
  ARRIVAL_DATE: { en: "Arrival", fr: "Arrivée" },
  DELIVERY_DATE: { en: "Estimated Delivery", fr: "Livraison estimée" },
  CARGO_DESC: { en: "Commodity", fr: "Marchandise" },
  CARGO_WEIGHT: { en: "Weight", fr: "Poids" },
  CARGO_VOLUME: { en: "Volume", fr: "Volume" },
  CARGO_PACKAGES: { en: "Packages", fr: "Colis" },
  CARGO_MARKS: { en: "Marks & Numbers", fr: "Marques & numéros" },
  CUSTODY_LOCATION: { en: "Location", fr: "Emplacement" },
  CUSTODY_STATUS: { en: "Customs Status", fr: "Statut douanier" },
  CUSTODY_IN: { en: "In", fr: "Entrée" },
  CUSTODY_OUT: { en: "Out", fr: "Sortie" },
  INCOTERM: { en: "Incoterm", fr: "Incoterm" },
  CUSTOMS_REGIME: { en: "Customs Regime", fr: "Régime douanier" },
  CUSTOMS_REF: { en: "Declaration", fr: "Déclaration" },
  SCOPE_SUMMARY: { en: "Scope", fr: "Objet" },
  COUNTERPARTY: { en: "Contact", fr: "Interlocuteur" },
  PERIOD_START: { en: "From", fr: "Du" },
  PERIOD_END: { en: "To", fr: "Au" },
};

const isBlank = (v) =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "");

const isSame = (a, b) => !isBlank(a) && !isBlank(b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/**
 * Goods collected where the journey starts, or delivered where it ends, are not a
 * place of their own: it is said once, on a screen as on a paper. `valueOf(role)`
 * is what is said of a role.
 */
const ENDS = { COLLECTION: ["ORIGIN"], FINAL_DELIVERY: ["ORIGIN", "DESTINATION"] };
const isAnEnd = (role, valueOf) => (ENDS[role] || []).some((end) => isSame(valueOf(end), valueOf(role)));

/** The facts a screen shows as tiles, in their order. */
function shownFacets(facets) {
  const valueOf = (role) => facets[role] && facets[role].value;
  return FACET_ORDER.filter((role) => facets[role] && !isAnEnd(role, valueOf));
}

/**
 * Is this the marks & numbers field? By column or by role, so a service whose
 * form a tenant wrote is covered as well as the ones we ship.
 */
const isMarksField = (field) =>
  !!field && (field.column_name === "marks_numbers" || field.facet_role === "CARGO_MARKS");

/**
 * A field the system fills in (OPS-02): marks & numbers, on EVERY service. It is
 * read from the containers, or from the packages where there is no container.
 *
 * Decided here from what the field MEANS, not only from its `is_readonly` flag:
 * the flag is data, and data is how air, rail and warehousing files came to
 * offer a box to type in while sea did not. Nobody can type into such a field,
 * so it cannot be required at opening and is not something left to fill in.
 */
const isSystemFilled = (field) => !!field && (field.is_readonly === true || isMarksField(field));

/**
 * A date column comes back from pg as a Date; a date inside details_json comes
 * back as the string it was written as. Both must print identically, and
 * neither should acquire a timezone on the way — a `date` has no time of day,
 * and rendering one in the reader's zone is how an ETA moves a day backwards.
 */
function asDateString(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "string") return v.slice(0, 10);
  return String(v);
}

/**
 * The stored value of one field, wherever it lives.
 *
 * `column_name` set → the field IS that dossier column (the hybrid: pol, pod,
 * bl_mawb… keep their columns and their foreign keys). Otherwise the value is a
 * property of `details_json` under the field's key. Marks & numbers is the
 * file's own column whichever way a form declares it, because that is where the
 * system writes it.
 */
function rawValue(field, dossier, details) {
  if (isMarksField(field)) return dossier ? dossier.marks_numbers : null;
  if (field.column_name) return dossier ? dossier[field.column_name] : null;
  return details ? details[field.key] : null;
}

/**
 * A field's choices as a person reads them: "FCA (Free Carrier)", "IM4 (Home
 * use)". The seeded forms stored a long dash between the code and its name, and
 * named the Incoterms a second way; the ICC's names come from the one list.
 */
function optionsOf(field) {
  if (!Array.isArray(field.options_json)) return field.options_json;
  const named = (label) => (label ? String(label).replace(/^(\S+) [—–] (.+)$/, "$1 ($2)") : label);
  return field.options_json.map((o) =>
    field.facet_role === "INCOTERM" && incoterms.isCode(o.value)
      ? { ...o, label_en: incoterms.label(o.value, "en"), label_fr: incoterms.label(o.value, "fr") }
      : { ...o, label_en: named(o.label_en), label_fr: named(o.label_fr) },
  );
}

/** What a form offers: a choice put away since still reads on the files that have it. */
const offeredOptions = (field) => {
  const all = optionsOf(field);
  return Array.isArray(all) ? all.filter((o) => !o.retired) : all;
};

/** How the units we ship are written after a figure. */
const WEIGHT_UNIT = { KG: "kg", TON: "t", LB: "lb" };
/** How this one is: as the company's list says (Operating Standards), read from the form's own unit field. */
function unitWords(fields, unit) {
  const field = fields.find((f) => f.column_name === "weight_unit" && Array.isArray(f.options_json));
  const own = field && field.options_json.find((o) => String(o.value) === String(unit));
  return (own && own.symbol) || WEIGHT_UNIT[unit] || unit;
}

/**
 * The name behind the id a carrier field holds, or null when nobody looked it up.
 *
 * By its own id (`resolved.carriers`, a Map): a corridor file asks for the
 * shipping line AND the haulier, and with one name for the whole file the
 * haulier read as the shipping line. `rate_provider_name` is for a caller that
 * resolved this one value.
 */
const carrierName = (value, resolved = {}) =>
  (resolved.carriers && resolved.carriers.get(String(value))) || resolved.rate_provider_name || null;

/**
 * Turn a stored value into something printable, using the field's own
 * definition — a SELECT shows its label, not its code; a boolean shows Yes/No;
 * a reference shows the name the caller resolved for it.
 *
 * `resolved` carries lookups the repo did (currently the carriers' names): a
 * pure function cannot query, and a projection that printed a raw uuid for the
 * carrier would be worse than useless on an invoice.
 */
function displayValue(field, value, { lang = "en", resolved = {} } = {}) {
  if (isBlank(value)) return null;
  const pick = (fr, en) => (lang === "fr" ? fr || en : en || fr);

  switch (field.data_type) {
    case "BOOLEAN":
      return value === true || value === "true"
        ? pick("Oui", "Yes")
        : pick("Non", "No");
    case "DATE":
    case "DATETIME":
      return asDateString(value);
    case "SELECT":
    case "MULTISELECT": {
      const opts = optionsOf(field) || [];
      const one = (v) => {
        const o = opts.find((x) => String(x.value) === String(v));
        return o ? pick(o.label_fr, o.label_en) : String(v);
      };
      return Array.isArray(value) ? value.map(one).join(", ") : one(value);
    }
    case "RATE_PROVIDER":
      // The uuid is the truth; the name is what a human reads. Falling back to
      // the id rather than to null keeps a mis-seeded reference visible instead
      // of making the carrier silently vanish from every document.
      return carrierName(value, resolved) || String(value);
    case "NUMBER":
    case "INTEGER": {
      const n = Number(value);
      return Number.isFinite(n) ? quantityText(n, lang) : String(value);
    }
    default:
      return String(value);
  }
}

/**
 * Group the active fields of a set into the sections the form renders, in
 * order. Used by the dossier form AND by the detail panel's "everything else"
 * section, so the two can never disagree about what belongs where.
 */
function toGroups(fields, { lang = "en" } = {}) {
  const out = [];
  const byCode = new Map();
  for (const f of fields) {
    if (f.is_active === false) continue;
    let g = byCode.get(f.group_code);
    if (!g) {
      g = {
        code: f.group_code,
        label: lang === "fr"
          ? f.group_label_fr || f.group_label_en || f.group_code
          : f.group_label_en || f.group_label_fr || f.group_code,
        seq: f.group_seq,
        fields: [],
      };
      byCode.set(f.group_code, g);
      out.push(g);
    }
    g.fields.push(f);
  }
  out.sort((a, b) => a.seq - b.seq || a.code.localeCompare(b.code));
  for (const g of out) g.fields.sort((a, b) => Number(a.seq) - Number(b.seq));
  return out;
}

/**
 * Build the canonical facet map for one dossier.
 *
 * Returns `{ ROLE: { role, label, value, parts:[…] } }` containing ONLY the
 * roles this service type actually defines AND has a value for. `parts` keeps
 * the contributing fields so a consumer can show provenance ("Vessel" and
 * "Voyage No" behind one Conveyance line) without re-deriving anything.
 */
function toFacets(fields, dossier, details, opts = {}) {
  const { lang = "en", resolved = {} } = opts;
  const byRole = new Map();

  for (const f of fields) {
    if (f.is_active === false || !f.facet_role) continue;
    const shown = displayValue(f, rawValue(f, dossier, details), { lang, resolved });
    if (shown === null) continue;
    if (!byRole.has(f.facet_role)) byRole.set(f.facet_role, []);
    byRole.get(f.facet_role).push({
      key: f.key,
      label: lang === "fr" ? f.label_fr : f.label_en || f.label_fr,
      value: shown,
      group_seq: Number(f.group_seq) || 0,
      seq: Number(f.seq),
    });
  }

  const facets = {};
  for (const [role, parts] of byRole) {
    // In the order of the form. `seq` alone counts inside a group, and put the
    // border post of a hinterland file before its port of entry.
    parts.sort((a, b) => a.group_seq - b.group_seq || a.seq - b.seq);
    const rule = COMBINE[role] || DEFAULT_COMBINE;
    let value;
    if (rule.how === "JOIN") value = parts.map((p) => p.value).join(rule.sep);
    else if (rule.how === "LAST") value = parts[parts.length - 1].value;
    else value = parts[0].value;

    // The weight facet is the one place a second field is a MODIFIER rather
    // than a part: "12,500" and "kg" are one fact. The unit is deliberately not
    // given a facet role of its own (it would render as a meaningless row), so
    // it is appended here from the dossier column the seed binds it to.
    if (role === "CARGO_WEIGHT" && dossier && dossier.weight_unit) {
      value = `${value} ${unitWords(fields, dossier.weight_unit)}`;
    }
    if (role === "CARGO_VOLUME") value = `${value} m³`;

    const lbl = FACET_LABEL[role] || { en: role, fr: role };
    facets[role] = {
      role,
      label: lang === "fr" ? lbl.fr : lbl.en,
      value,
      parts: parts.map(({ key, label, value: v }) => ({ key, label, value: v })),
    };
  }
  return facets;
}

/**
 * "SHANGHAI → DOUALA", or with every stop the file names on the way and after
 * it, "SHANGHAI → DOUALA → N'DJAMENA". It starts where the goods are collected, when
 * the file says so (OPS-4). A collection at the port, or a delivery to the port itself is not a
 * stop of its own.
 *
 * The list of files and a file's header draw the same line from the file's own
 * columns: `routeLabel` in client/src/features/operations/shared.ts. Change both.
 *
 * Returns null rather than a placeholder when the service type has no route at
 * all: a warehousing or representation file has no origin and no destination,
 * and printing an arrow between two blanks is exactly the noise the legacy
 * panel produced.
 */
function routeLabel(facets) {
  const at = (role) => facets[role] && facets[role].value;
  const via = facets.ROUTE_VIA ? facets.ROUTE_VIA.parts.map((p) => p.value) : [];
  const onward = [...via, at("DESTINATION"), at("FINAL_DELIVERY")].filter(Boolean).filter((v, i, all) => v !== all[i - 1]);
  const start = [at("COLLECTION"), at("ORIGIN")].filter((v, i, all) => v && v !== all[i - 1]);
  const stops = [...start, ...onward];
  return stops.length >= 2 ? stops.join(" → ") : null;
}

/**
 * How much of the form is filled in — the honest alternative to blocking a file
 * at creation over an ETA nobody can know yet.
 *
 * `required` counts only the fields the service-type owner marked required (and
 * which are therefore enforced on write); `overall` counts every active field,
 * which is what the "78% complete" badge on the file reads from. Fields that
 * are required are reported separately when missing so the UI can name them.
 *
 * A field the system fills in is not counted either way: it is not something a
 * person can complete, and counting it would hold a file with no package count
 * back twice for one missing number.
 */
function completeness(fields, dossier, details) {
  const active = fields.filter((f) => f.is_active !== false && !isSystemFilled(f));
  const filled = (f) => !isBlank(rawValue(f, dossier, details));
  const required = active.filter((f) => f.is_required);
  const missingRequired = required.filter((f) => !filled(f)).map((f) => f.key);
  const filledCount = active.filter(filled).length;
  return {
    total: active.length,
    filled: filledCount,
    percent: active.length ? Math.round((filledCount / active.length) * 100) : 100,
    required_total: required.length,
    required_filled: required.length - missingRequired.length,
    missing_required: missingRequired,
    is_complete: active.length > 0 && filledCount === active.length,
  };
}

/** What a set of facets calls one role: "Vessel / Voyage No", "MAWB / HAWB". */
function nameOf(facets, role) {
  const parts = facets && facets[role] && Array.isArray(facets[role].parts) ? facets[role].parts : [];
  // Several fields behind one fact: each by its abbreviation, when its label gives one.
  const short = (label) => {
    const found = parts.length > 1 ? /\(([^()]+)\)\s*$/.exec(label) : null;
    return found ? found[1] : label;
  };
  return parts.map((p) => p && p.label).filter(Boolean).map((l) => short(String(l))).join(" / ") || null;
}

/**
 * A frozen copy in the reader's language. The facts are the same; only their
 * names and the labels of a choice change. A copy frozen before the French rode
 * along answers in English.
 */
function inLanguage(snapshot, lang) {
  if (!snapshot || lang !== "fr") return snapshot || null;
  const facets = snapshot.facets_fr || snapshot.facets || {};
  return {
    ...snapshot,
    facets,
    groups: snapshot.groups_fr || snapshot.groups || [],
    route_label: routeLabel(facets),
    dossier: snapshot.dossier && {
      ...snapshot.dossier,
      service_type_name: snapshot.service_type_name_fr || snapshot.dossier.service_type_name,
    },
  };
}

module.exports = {
  COMBINE,
  FACET_ORDER,
  FACET_LABEL,
  nameOf,
  inLanguage,
  rawValue,
  displayValue,
  optionsOf,
  offeredOptions,
  unitWords,
  toGroups,
  toFacets,
  shownFacets,
  routeLabel,
  completeness,
  isBlank,
  isSame,
  isAnEnd,
  isMarksField,
  isSystemFilled,
  asDateString,
};
