/**
 * Transit order (MOD-30) — pure lifecycle and pure arithmetic. No SQL, no HTTP.
 *
 * WHY THIS FILE EXISTS AT ALL. The legacy transit order had no lifecycle: the
 * PHP endpoint INSERTed a row and the operator hit Print. Nothing recorded
 * whether the client ever signed the thing, which matters because the signature
 * is the authorisation — a declaration lodged against an unsigned order is one
 * we cannot defend if the declared value is later disputed. So the states below
 * are not decoration; SIGNED is a gate, and `assertCanLodge` is the reason.
 *
 * Everything here is a pure function so it can be tested without a database,
 * and so the service reads as a sequence of decisions rather than a wall of
 * conditionals. Same split as quotation.rules.js.
 */
"use strict";

const { currencies, rounding } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

/**
 * DRAFT      being prepared; no number burned yet.
 * ISSUED     numbered, printed, out for the client's signature.
 * SIGNED     returned stamped — the state that authorises a declaration.
 * LODGED     declaration filed, reference recorded.
 * CANCELLED  withdrawn. Terminal from anywhere except LODGED.
 *
 * LODGED IS TERMINAL AND CANCELLED IS NOT REACHABLE FROM IT, on purpose. Once a
 * declaration cites this order, the order is part of a customs record we do not
 * own and cannot retract by editing a row. Withdrawing it is a new customs act
 * with its own paperwork, not a status change here.
 */
const NEXT = {
  DRAFT: ["ISSUED", "CANCELLED"],
  ISSUED: ["SIGNED", "CANCELLED"],
  SIGNED: ["LODGED", "CANCELLED"],
  LODGED: [],
  CANCELLED: [],
};

/**
 * The lifecycle in words, FR and EN.
 *
 * A PAIR, never a pre-joined string. The printed document is monolingual — a
 * French client's copy says "Émis" and an English client's says "Issued" — and
 * the projection that feeds it used to hand the renderer "Émis / Issued" as one
 * value, so `cfg.language` could not do anything about it. Every label that
 * reaches a template leaves here as {fr, en} and the template picks a side.
 *
 * It lives with the lifecycle rather than with the document because the screen
 * and the sheet must call the same state the same thing.
 */
const STATUS_WORDS = {
  DRAFT: { fr: "Brouillon", en: "Draft" },
  ISSUED: { fr: "Émis", en: "Issued" },
  SIGNED: { fr: "Signé", en: "Signed" },
  LODGED: { fr: "Déclaré", en: "Lodged" },
  CANCELLED: { fr: "Annulé", en: "Cancelled" },
};
const statusWords = (status) => STATUS_WORDS[String(status || "").toUpperCase()]
  || { fr: String(status || ""), en: String(status || "") };

/** What a locked order says to somebody who tries to change it, or to open it again. */
const LOCKED = {
  approved: "This transit order is approved, so it is locked. Unlock it first, and say why.",
  signed: "The client has signed this transit order, so it can no longer be changed.",
  open: "This transit order is not locked: it can be changed as it is.",
  meanwhile: "Somebody else opened this transit order in the meantime, so your correction is not saved. Reload the page to see it as it is now, then make your correction.",
  numbered: "This transit order has its number, so its file and its company no longer change. For another file, cancel this order and write a new one.",
};

const CUSTOMS_REGIMES = ["IM4", "IM7", "IM8", "EX1", "EX2"];
/** What each regime means, said beside its code: the client who signs is not a customs clerk. */
const REGIME_WORDS = {
  IM4: { fr: "Mise à la consommation", en: "Home use" },
  IM7: { fr: "Entrepôt douanier", en: "Customs warehouse" },
  IM8: { fr: "Transit", en: "Transit" },
  EX1: { fr: "Exportation définitive", en: "Permanent export" },
  EX2: { fr: "Exportation temporaire", en: "Temporary export" },
};
const INSURANCE_TYPES = ["CLIENT", "COMPANY"];
const SURVEYOR_PARTIES = ["CLIENT", "COMPANY"];
const DIRECTIONS = ["IMPORT", "EXPORT"];

/**
 * The document checklist, as codes rather than the legacy's free strings.
 *
 * Legacy stored whatever the checkbox `value` attribute happened to be
 * ("INVOICE", "PACKING", "BL", "EXONERATION", "OTHER") in a JSON blob, and the
 * PRINT template checked for a sixth one the form never offered — `p-doc-co`,
 * Certificat d'Origine (transit-order.php:737) — so the certificate of origin
 * box could never be ticked. It is in the list here.
 *
 * Codes, not labels, because the printed document is bilingual and the stored
 * value must not be. `label_fr`/`label_en` are what the renderer prints.
 */
const SUBMITTED_DOC_TYPES = [
  { code: "INVOICE", label_fr: "Facture", label_en: "Invoice" },
  { code: "PACKING_LIST", label_fr: "Liste de colisage", label_en: "Packing list" },
  { code: "BL_AWB", label_fr: "Original BL/LTA", label_en: "Original BL/AWB" },
  { code: "EXONERATION", label_fr: "Lettre d'exonération", label_en: "Exoneration letter" },
  { code: "CERTIFICATE_OF_ORIGIN", label_fr: "Certificat d'origine", label_en: "Certificate of origin" },
  { code: "PHYTOSANITARY", label_fr: "Certificat phytosanitaire", label_en: "Phytosanitary certificate" },
  { code: "INSURANCE_CERTIFICATE", label_fr: "Attestation d'assurance", label_en: "Insurance certificate" },
  { code: "OTHER", label_fr: "Autres", label_en: "Other" },
];
const SUBMITTED_DOC_CODES = new Set(SUBMITTED_DOC_TYPES.map((d) => d.code));

/**
 * Legacy payloads used the short codes. A tenant migrating mid-flight (or an AI
 * action written against the old vocabulary) should not get a 422 for saying
 * "BL" — it is unambiguous. Unknown codes still fail; this maps the five that
 * existed, and nothing else.
 */
const LEGACY_DOC_ALIASES = {
  PACKING: "PACKING_LIST",
  BL: "BL_AWB",
  AWB: "BL_AWB",
  CO: "CERTIFICATE_OF_ORIGIN",
};

function assertTransition(from, to) {
  const allowed = NEXT[from];
  if (!allowed) throw new AppError("BAD_STATE", `Unknown transit order state "${from}"`, 422);
  if (!allowed.includes(to)) {
    throw new AppError(
      "BAD_STATE",
      allowed.length
        ? `Cannot move transit order ${from} -> ${to}. From ${from} it can only go to: ${allowed.join(", ")}.`
        : `A ${from} transit order is final and cannot be moved to ${to}.`,
      422,
    );
  }
  return true;
}

/**
 * What an ISSUE requires. Checked here rather than by NOT NULL columns because
 * a DRAFT is explicitly allowed to be incomplete — that is the point of having
 * a draft state — so the completeness rule belongs to the transition, not the
 * table.
 *
 * Returns the list of what is missing rather than throwing on the first one, so
 * the operator fixes the form once instead of five times.
 *
 * The CARGO is on it: the client authorises us to declare something, and an
 * order without a line was approved, signed and lodged with nothing on it.
 */
function issueBlockers(to, lines = []) {
  const missing = [];
  if (!to.entity_id) missing.push("issuing entity");
  if (!to.dossier_id) missing.push("operations file");
  if (!to.customs_regime && !to.customs_regime_other) missing.push("customs regime");
  if (!to.service_direction) missing.push("direction (import/export)");
  if (to.declared_value === null || to.declared_value === undefined) missing.push("declared value");
  if (!(lines || []).some((l) => l && String(l.label || "").trim())) missing.push("at least one cargo line with a description");
  // "Other" alone tells the declarant nothing: it says which paper it is (TRO-06).
  if ((Array.isArray(to.submitted_docs) ? to.submitted_docs : []).some((d) => d && d.code === "OTHER" && !String(d.note || "").trim())) {
    missing.push("name of the other document");
  }
  return missing;
}

function assertCanIssue(to, lines) {
  const missing = issueBlockers(to, lines);
  if (missing.length) {
    throw new AppError(
      "INCOMPLETE",
      `A transit order cannot be issued without: ${missing.join(", ")}.`,
      422,
      { missing },
    );
  }
  return true;
}

/**
 * Lodging a declaration is the act the client's signature authorises, so the
 * signature has to exist. The evidence of it, rather than merely
 * `status = SIGNED`: a status is something we set. The scan of a paper they
 * signed (`signature_vault_id`), or the chain they signed online through
 * (`signature_request_id`, 15754): both are what somebody else produced.
 */
function assertCanLodge(to) {
  if (!to.signature_vault_id && !to.signature_request_id) {
    throw new AppError(
      "NO_SIGNED_COPY",
      "Attach the client-signed copy before recording the declaration: the signature is the authorisation to declare.",
      422,
    );
  }
  return true;
}

/**
 * Only an order nobody has approved yet may change (owner decision, 26/12/2026:
 * "once approved it is locked"). Until then three fields of an order the client
 * already held could still move, so the copy they signed and ours could differ.
 */
function assertEditable(to) {
  if (to.status === "CANCELLED" || to.status === "LODGED") {
    throw new AppError("LOCKED", `A ${to.status} transit order cannot be edited.`, 422);
  }
  if (to.status === "SIGNED") throw new AppError("LOCKED", LOCKED.signed, 422, { status: to.status });
  if (to.status !== "DRAFT" || to.approval_state === "APPROVED") {
    throw new AppError("LOCKED", LOCKED.approved, 422, { status: to.status });
  }
  return true;
}

/**
 * A correction was written on an approved order. Is it still one? A colleague
 * may have opened it while the form was filled in, and what they wrote on it
 * since is not overwritten by a page that never saw it.
 */
function assertStillLocked(to) {
  if (to.status === "CANCELLED") return assertEditable(to);
  if (to.status === "DRAFT" && !["PENDING", "APPROVED"].includes(to.approval_state)) {
    throw new AppError("PAPER_NOT_LOCKED", LOCKED.meanwhile, 422, { status: to.status });
  }
  return true;
}

/**
 * A NUMBERED ORDER STAYS ON ITS FILE AND ITS COMPANY. It keeps its number when
 * it is opened again to be corrected, and the client knows that number: moved
 * to another file, one client's order became another's, and with another
 * company its letterhead no longer matched the prefix of its number. A wrong
 * file is a wrong order: it is cancelled, and another is written.
 */
function assertSameFile(to, patch = {}) {
  if (!to.ot_number) return true;
  const moved = ["dossier_id", "entity_id"].filter((k) => patch[k] !== undefined && patch[k] !== to[k]);
  if (moved.length) throw new AppError("LOCKED", LOCKED.numbered, 422, { fields: moved });
  return true;
}

/**
 * The day the client signed on paper. The paper prints it beside their name, so
 * it is the day they signed and not the day somebody filed the copy: never one
 * that is still to come, nor one before the order they signed existed.
 * Days are compared as `YYYY-MM-DD`, in the company's own time zone.
 */
function assertSignedOn(day, { today, issued = null }) {
  const refuse = (message) => {
    throw new AppError("VALIDATION_ERROR", message, 422, { signed_at: [message] });
  };
  if (day > today) refuse("The client cannot have signed on a day that is still to come.");
  if (issued && day < issued) refuse("The client cannot have signed before the day this order was issued.");
  return true;
}

/**
 * Normalise + validate the submitted-document checklist. Throws on unknowns.
 *
 * A paper of the list is ticked once. "Other" is there once for each paper that
 * was named (TO-1, 26/12/2026): the same name twice is one paper.
 */
function normaliseDocs(docs) {
  if (docs === null || docs === undefined) return [];
  if (!Array.isArray(docs)) throw new AppError("VALIDATION_ERROR", "submitted_docs must be a list", 422);
  const out = [];
  for (const raw of docs) {
    // Accept both "INVOICE" and { code: "INVOICE", note: "…" }.
    const code0 = String((raw && typeof raw === "object" ? raw.code : raw) || "").toUpperCase().trim();
    if (!code0) continue;
    const code = LEGACY_DOC_ALIASES[code0] || code0;
    if (!SUBMITTED_DOC_CODES.has(code)) {
      throw new AppError("VALIDATION_ERROR", `"${code0}" is not a known document type`, 422, {
        submitted_docs: [`unknown document type "${code0}"`],
      });
    }
    const note = raw && typeof raw === "object" && raw.note ? String(raw.note).trim().slice(0, 200) : null;
    const same = (d) => d.code === code && (code !== "OTHER" || String(d.note || "").toLowerCase() === String(note || "").toLowerCase());
    if (!out.some(same)) out.push(note ? { code, note } : { code });
  }
  return out;
}

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** The two CFA francs are worth the same. For any other currency a rate of 1 is the "no rate on file" of the row's default. */
const AT_PAR = new Set(["XAF", "XOF"]);
const hasRate = (head) => AT_PAR.has(String(head.declared_currency || "XAF").trim().toUpperCase())
  || (Number(head.declared_fx_to_xaf) > 0 && Number(head.declared_fx_to_xaf) !== 1);

/**
 * Line values roll up to the declared value, and the XAF equivalent is derived
 * once here rather than in three renderers.
 *
 * `declared_value` stays authoritative when it is set — the figure on a customs
 * declaration is the one the operator commits to, not one we compute behind
 * them — but `lines_total` is returned alongside so the UI and the API can say
 * "your lines sum to 4.2M and you declared 4.0M" instead of silently
 * disagreeing. That reconciliation is the whole reason lines got a value column.
 *
 * `declared_value_xaf` is null when nobody has a rate for the currency. The row
 * then holds 1, and 47,250 dollars printed as 47,250 XAF on a customs document.
 */
function computeValues(head = {}, lines = []) {
  const linesTotal = round2(
    (lines || []).reduce((s, l) => s + Number(l.value_amount || 0), 0),
  );
  const declared = head.declared_value === null || head.declared_value === undefined
    ? null
    : round2(head.declared_value);
  const fx = Number(head.declared_fx_to_xaf || 1) || 1;
  return {
    lines_total: linesTotal,
    declared_value: declared,
    declared_value_xaf: declared === null || !hasRate(head) ? null : rounding.round(declared * fx, currencies.decimalsFor("XAF")),
    // Tolerance of one minor unit absorbs rounding on a per-line FX split; a
    // real mismatch is a data-entry error worth surfacing.
    reconciles: declared === null || linesTotal === 0 || Math.abs(linesTotal - declared) <= 0.01,
  };
}

/**
 * The weight of the whole order, from weights a person typed ("48 000 KG",
 * "2,4 t"). Null unless every line gives one, in one same unit, that can only
 * be read one way: "1.250 kg" is a ton and a quarter to one reader and a kilo
 * and a quarter to the next, and a guess has no place on a signed order.
 */
function totalWeight(lines = []) {
  let total = 0;
  let unit = null;
  for (const l of lines || []) {
    const m = /^([\d\s\u00a0\u202f.,]*\d)\s*([a-z]+)$/i.exec(String((l && l.weight) || "").trim());
    if (!m || (unit && unit.toUpperCase() !== m[2].toUpperCase())) return null;
    unit = unit || m[2];
    const figure = m[1].replace(/[\s\u00a0\u202f]/g, "");
    const marks = figure.match(/[.,]/g) || [];
    if (marks.length > 1 || (marks.length === 1 && /[.,]\d{3}$/.test(figure))) return null;
    total += Number(figure.replace(",", "."));
  }
  if (!unit || !(total > 0)) return null;
  const shown = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 }).format(Math.round(total * 1000) / 1000);
  return `${shown} ${unit}`;
}

module.exports = {
  NEXT,
  STATUS_WORDS,
  statusWords,
  LOCKED,
  CUSTOMS_REGIMES,
  REGIME_WORDS,
  INSURANCE_TYPES,
  SURVEYOR_PARTIES,
  DIRECTIONS,
  SUBMITTED_DOC_TYPES,
  SUBMITTED_DOC_CODES,
  LEGACY_DOC_ALIASES,
  assertTransition,
  issueBlockers,
  assertCanIssue,
  assertCanLodge,
  assertEditable,
  assertStillLocked,
  assertSameFile,
  assertSignedOn,
  normaliseDocs,
  computeValues,
  totalWeight,
};
