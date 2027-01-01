/**
 * Numbering-scheme settings (MOD-70, BUILD_CONVENTIONS §3/§6). Lets a tenant
 * read and edit the numbering scheme per document series. Stored in
 * setting(section='numbering', key=<module_key>); consumed by
 * services/documents/numbering.service at allocation time.
 *
 * Settings & Admin audit, 15/12/2026:
 *   - D4: the scheme is Code, Padding, Reset, Separator and how the year
 *     prints (NUM-01, 22/12/2026). Each company's Document Prefix leads its
 *     numbers and a scheme cannot replace it, so the read is per company
 *     (DN-02, DN-03).
 *   - D5: the read shows each company's next number (DN-09), and a series
 *     may be given a starting number while it has issued nothing that year.
 *   - A save MERGES into what is stored (DN-14): "set padding to 5" from the
 *     AI no longer wipes the code. It is audited with before and after.
 *   - Two series may not share a code (DN-08): with the company's prefix in
 *     front, the code is all that tells SLAS-INV-2026-0001 from another
 *     series' SLAS-INV-2026-0001.
 * Renumbering codes already given (NUM-02) is in numbering_setting.renumber.js.
 */
"use strict";
const { getSetting, getSection, putSetting } = require("../../../shared/config/settings");
const numbering = require("../../../services/documents/numbering.service");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const renumber = require("./numbering_setting.renumber");

const SECTION = "numbering";
const RESETS = ["yearly", "never"];

const keyOf = (moduleKey) => String(moduleKey || "").trim().toUpperCase();

function assertConfigurable(moduleKey) {
  if (keyOf(moduleKey) === "MOD-29") {
    throw new AppError("NOT_NUMBERED", "Operations files take a random reference, so they have no numbering scheme.", 422);
  }
  if (!numbering.isConfigurable(moduleKey)) {
    throw new AppError("UNKNOWN_SERIES", "There is no numbered document type " + moduleKey + ".", 404);
  }
}

/** Has this doc_sequence row issued a number? (a start alone is not an issue) */
const hasIssued = (row) => !!row && Number(row.seq) > (row.start_seq !== null && row.start_seq !== undefined ? Number(row.start_seq) - 1 : 0);

async function activeEntities(client) {
  const { rows } = await client.query(
    "SELECT entity_id, code, legal_name, doc_prefix, timezone FROM corporate_entity WHERE is_active ORDER BY legal_name",
  );
  return rows;
}

/**
 * The scheme for a series plus, for every company, the number its next
 * document will take under each reset, so the screen previews an edit with
 * the server's own numbers.
 */
async function get(client, moduleKey) {
  const key = keyOf(moduleKey);
  assertConfigurable(key);
  const stored = await getSetting(client, SECTION, key, null);
  const scheme = numbering.tenantScheme(key, stored);
  const [entities, seqRows] = await Promise.all([
    activeEntities(client),
    client.query("SELECT entity_id, year, seq, start_seq FROM doc_sequence WHERE module_key = $1", [key]).then((r) => r.rows),
  ]);

  const out = [];
  for (const e of entities) {
    const info = await numbering.entityInfo(client, e.entity_id);
    const calendarYear = await numbering.yearFor(client, null, e.entity_id, info);
    const mine = seqRows.filter((r) => r.entity_id === e.entity_id);
    const rowFor = (reset) => mine.find((r) => Number(r.year) === (reset === "never" ? 0 : calendarYear)) || null;
    const current = rowFor(scheme.reset);
    const prefix = info.doc_prefix || numbering.fallbackPrefix(key);
    const next = {};
    for (const reset of RESETS) next[reset] = (rowFor(reset) ? Number(rowFor(reset).seq) : 0) + 1;
    out.push({
      entity_id: e.entity_id,
      code: e.code,
      name: e.legal_name,
      prefix,
      calendar_year: calendarYear,
      next,
      next_number: numbering.formatNumber({ ...scheme, prefix }, {
        year: scheme.reset === "never" ? 0 : calendarYear,
        seq: next[scheme.reset],
      }),
      start_seq: current && current.start_seq !== null && current.start_seq !== undefined ? Number(current.start_seq) : null,
      issued_this_period: hasIssued(current),
      issued_ever: mine.some(hasIssued),
    });
  }

  return {
    module_key: key,
    scheme,
    default_code: numbering.tokenFor(key),
    is_default: stored === null,
    // Codes already given in this series may be renumbered (NUM-02).
    can_renumber: renumber.isRenumberable(key),
    preview: out[0]
      ? out[0].next_number
      : numbering.formatNumber({ ...scheme, prefix: numbering.fallbackPrefix(key) }, { year: Number((await numbering.companyToday(client)).slice(0, 4)), seq: 1 }),
    entities: out,
  };
}

/**
 * Could two series print the same number? Their codes are the same, or one
 * joins its year to its code and then reads like the other's: code CL with a
 * two-digit year prints CL26, which is another series' whole code.
 */
function printAlike(a, b) {
  const codeOf = (s) => String(s.code || "").trim().toUpperCase();
  const joinsInto = (s, other) => {
    const [mine, theirs] = [codeOf(s), codeOf(other)];
    if (!s.year_joined || s.reset === "never" || !mine || !theirs.startsWith(mine)) return false;
    const rest = theirs.slice(mine.length);
    return rest.length === Number(s.year_digits) && /^\d+$/.test(rest);
  };
  return codeOf(a) === codeOf(b) || joinsInto(a, b) || joinsInto(b, a);
}

/** Refuse a code another series already prints (DN-08). */
async function assertCodeFree(client, key, scheme) {
  const all = await getSection(client, SECTION);
  const keys = new Set([...Object.keys(numbering.MODULE_TOKENS), ...Object.keys(all)].map(keyOf));
  keys.delete(key);
  const want = String(scheme.code || "").trim().toUpperCase();
  for (const other of keys) {
    if (printAlike(scheme, numbering.tenantScheme(other, all[other] || null))) {
      throw new AppError(
        "CODE_IN_USE",
        want
          ? `The code ${want} is already used by another document type, so their numbers could be the same.`
          : "Another document type already has no code, so their numbers could be the same.",
        409,
        { code: ["In use by " + other], module_key: other },
      );
    }
  }
}

/** Merge a partial scheme into the stored one, and audit what changed. */
async function put(client, { moduleKey, scheme = {}, actor = {}, ip = null }) {
  const key = keyOf(moduleKey);
  assertConfigurable(key);
  // Joins the caller's transaction when there is one: a COMMIT of its own would end that one early.
  await atomically(client, async () => {
    // Two saves at once must not both pass the code check.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('numbering_scheme'))");
    const stored = await getSetting(client, SECTION, key, null);
    const before = numbering.foldStored(key, stored);
    const value = { ...before };
    for (const k of numbering.SCHEME_KEYS) {
      if (scheme[k] !== undefined) value[k] = scheme[k];
    }
    const effective = numbering.tenantScheme(key, value);
    await assertCodeFree(client, key, effective);
    const row = await putSetting(client, { section: SECTION, key, value, actor });
    await emitEvent(client, { eventTypeKey: "numbering.scheme.updated", moduleKey: "MOD-70", entityRef: "numbering:" + key, actorUserId: actor.user_id || null });
    await audit(client, {
      actorUserId: actor.user_id || null, action: "numbering.scheme.updated", moduleKey: "MOD-70", entityRef: "numbering:" + key,
      before: stored === null ? null : { stored, effective: numbering.tenantScheme(key, stored) },
      after: { stored: row ? row.value : value, effective },
      ip,
    });
  });
  return get(client, key);
}

/**
 * Set a series' starting number for one company (D5). Only while the series
 * has issued nothing in its current period (this year, or ever for a series
 * that never resets), in the schema the request runs in: LIVE for a live
 * session. The write is conditional, so an allocation that lands first wins
 * and this is refused rather than rewinding a counter.
 */
async function setStart(client, { moduleKey, entityId, start, actor = {}, ip = null }) {
  const key = keyOf(moduleKey);
  assertConfigurable(key);
  const { rows: ent } = await client.query("SELECT entity_id FROM corporate_entity WHERE entity_id = $1 AND is_active", [entityId]);
  if (!ent[0]) throw new AppError("NOT_FOUND", "Company not found", 404, { entity_id: ["Choose a company."] });
  const info = await numbering.entityInfo(client, entityId);
  const cfg = await numbering.schemeFor(client, key, entityId, info);
  const year = cfg.reset === "never" ? 0 : await numbering.yearFor(client, null, entityId, info);

  await client.query("BEGIN");
  try {
    const { rows: beforeRows } = await client.query(
      "SELECT seq, start_seq FROM doc_sequence WHERE module_key = $1 AND year = $2 AND entity_id = $3 FOR UPDATE",
      [key, year, entityId],
    );
    const beforeRow = beforeRows[0] || null;
    const refused = () => new AppError(
      "SERIES_STARTED",
      "This series has already issued a number this year, so its starting number can no longer change.",
      409,
    );
    if (hasIssued(beforeRow)) throw refused();
    const res = await client.query(
      "INSERT INTO doc_sequence (module_key, year, entity_id, seq, start_seq) VALUES ($1, $2, $3, $4, $5) " +
        "ON CONFLICT (module_key, year, entity_id) DO UPDATE SET seq = EXCLUDED.seq, start_seq = EXCLUDED.start_seq " +
        "WHERE doc_sequence.seq = COALESCE(doc_sequence.start_seq - 1, 0) RETURNING seq, start_seq",
      [key, year, entityId, start - 1, start],
    );
    if (!res.rows[0]) throw refused();
    const first = numbering.formatNumber(cfg, { year, seq: start });
    await emitEvent(client, { eventTypeKey: "numbering.scheme.updated", moduleKey: "MOD-70", entityRef: "numbering:" + key, actorUserId: actor.user_id || null });
    await audit(client, {
      actorUserId: actor.user_id || null, action: "numbering.start.set", moduleKey: "MOD-70", entityRef: "numbering:" + key,
      before: beforeRow ? { entity_id: entityId, year, seq: Number(beforeRow.seq), start_seq: beforeRow.start_seq } : null,
      after: { entity_id: entityId, year, seq: start - 1, start_seq: start, first_number: first },
      ip,
    });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
  return get(client, key);
}

/** The list a person reads before any code changes (NUM-02). */
async function renumberPreview(client, moduleKey) {
  const key = keyOf(moduleKey);
  assertConfigurable(key);
  return renumber.preview(client, key);
}

/** Renumber the codes of the list the person read, and answer the new state. */
async function renumberApply(client, { moduleKey, plan, actor = {}, ip = null }) {
  const key = keyOf(moduleKey);
  assertConfigurable(key);
  const done = await renumber.apply(client, { key, plan, actor, ip });
  return { ...(await get(client, key)), renumbered: done.renumbered };
}

module.exports = { get, put, setStart, renumberPreview, renumberApply, hasIssued, printAlike };
