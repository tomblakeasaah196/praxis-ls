/**
 * Compliance Checker (MOD-65). Runs the rule scans (repo) and raises
 * compliance_flag rows for offenders — idempotently: each run clears the prior
 * *unresolved* flags for a rule and re-raises current violations, so resolving
 * the underlying data clears the flag on the next run. Read: list open flags +
 * a severity summary. All SQL is in the repo; the rule catalogue is pure.
 */
"use strict";

const repo = require("./compliance_flag.repo");
const events = require("./compliance_flag.events");
const { ruleKeys, severityOf, describeOf, summarize } = require("./compliance_flag.rules");
const labels = require("./compliance_flag.labels");
const requestRepo = require("./compliance_request.repo");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { page } = require("../../../shared/db/query-helpers");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

const requestService = () => require("./compliance_request.service");
// The party engine is required lazily: it requires the client master, whose
// module graph reaches back into the vault.
const partyCompliance = () => require("../../master/compliance/compliance.service");
const PARTY = /^(client|supplier):(.+)$/;
// Required when used, like the party engine: the papers service reaches the
// vault and mail, which reach back here.
const staffPapers = () => require("../../master/employees/employees.papers.service");
const EMPLOYEE = /^employee:(.+)$/;

/** Run the checker (all rules or a subset). Returns { summary, flags }. */
/**
 * Recheck every client and supplier through the party engine, each behind a
 * savepoint: one record that cannot be evaluated is counted and logged, and
 * does not stop the other few hundred.
 */
async function recheckParties(client) {
  const out = { parties: 0, party_failures: 0 };
  for (const kind of ["client", "supplier"]) {
    const ids = await repo.partyIds(client, kind);
    for (const partyId of ids) {
      await client.query("SAVEPOINT party_recheck");
      try {
        await partyCompliance().sync(client, { kind, partyId });
        await client.query("RELEASE SAVEPOINT party_recheck");
        out.parties += 1;
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT party_recheck");
        out.party_failures += 1;
        logger.warn({ err: err && err.message, kind, partyId }, "[compliance] party not rechecked");
      }
    }
  }
  // A party off the books is not rechecked, so its flags are closed here.
  out.parties_gone = (await repo.closeGoneParties(client)) || 0;
  return out;
}

/**
 * Run Checks, and the morning run. The batch rules below, then every client,
 * supplier and employee: their flags were only ever recomputed when somebody
 * opened or changed the record, so a licence that expired on a quiet record
 * never reached this screen. `everyone: false` runs the batch rules alone
 * (an AI call naming rules, a test).
 */
async function run(client, { rules = null, actor = {}, everyone = null } = {}) {
  const named = Array.isArray(rules) && rules.length;
  const keys = named ? rules.filter((k) => ruleKeys().includes(k)) : ruleKeys();
  const wide = everyone === null ? !named : everyone === true;
  const raised = [];
  let rechecked = null;
  await client.query("BEGIN");
  try {
    for (const ruleKey of keys) {
       
      await repo.clearOpenByRule(client, ruleKey);
       
      const offenders = await repo.scan(client, ruleKey);
      // A record a person waived for this rule, with a reason, is not raised
      // again. Without this a waived flag came back at the next run.
      const waived = new Set((await repo.liveWaiversByRule(client, ruleKey)).map((w) => w.entity_ref));
      for (const o of offenders) {
        if (waived.has(o.entity_ref)) continue;
         
        const flag = await repo.insertFlag(client, {
          rule_key: ruleKey, entity_ref: o.entity_ref, severity: severityOf(ruleKey), message: o.message,
          // 0631's advisory dimensions, when the scan can supply them: which
          // catalogue line demanded the proof and who owes it. NULL for every
          // rule that is not about a dictionary item, which is most of them.
          dictionary_item_id: o.dictionary_item_id || null,
          subject_user_id: o.subject_user_id || null,
        });
        raised.push(flag);
      }
    }
    if (wide) {
      rechecked = await recheckParties(client);
      const staff = await staffPapers().syncAll(client);
      rechecked.employees = staff.people;
    }
    const red = raised.filter((f) => f.severity === "RED");
    if (red.length) {
      await emitEvent(client, {
        eventTypeKey: events.RAISED, moduleKey: events.MODULE, entityRef: "compliance:run", actorUserId: actor.user_id || null, priority: "HIGH",
        // What was found, so the email names it (notify-events.js).
        payload: { count: red.length, flags: red.slice(0, 6).map((f) => f.message) },
      });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.RAISED, moduleKey: events.MODULE, entityRef: "compliance:run", after: summarize(raised) });
    await client.query("COMMIT");
    return { checked: keys, summary: summarize(raised), flags: raised, rechecked };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

const catalogue = () => ruleKeys().map((k) => ({ rule_key: k, severity: severityOf(k), describe: describeOf(k) }));
function listFilters(q = {}) {
  return {
    severity: q.severity || null,
    includeResolved: q.include_resolved === "true" || q.include_resolved === true,
  };
}

const list = (client, q) => repo.listFlags(client, listFilters(q));
const listPaged = (client, q = {}) => repo.listFlagsPaged(client, { ...q, ...listFilters(q) });

/* ── The board ──────────────────────────────────────────────────────────── */

/** A flag's document type: its own column, else the type its message names. */
function typeOf(flag, types) {
  if (flag.document_type_id) return types.byId.get(flag.document_type_id) || null;
  if (!labels.DOCUMENT_RULES.has(flag.rule_key)) return null;
  const name = labels.documentNameFrom(flag.message);
  return name ? types.byName.get(name) || null : null;
}

function indexTypes(rows) {
  return {
    byId: new Map(rows.map((t) => [t.document_type_id, t])),
    byName: new Map(rows.map((t) => [t.name, t])),
  };
}

const severityOfRank = (r) => Object.keys(labels.SEVERITY_RANK).find((k) => labels.SEVERITY_RANK[k] === Number(r)) || "INFO";

/** Open flags per area and in all, for the filter's counts. */
function areaCounts(rows) {
  const counts = { all: 0 };
  for (const a of labels.AREAS) counts[a] = 0;
  for (const r of rows) {
    const area = (labels.RULES[r.rule_key] || { area: "finance" }).area;
    counts[area] += r.n;
    counts.all += r.n;
  }
  return counts;
}

/**
 * The Compliance Flags screen: one card per record with open flags, worst
 * first, each flag in words and with the action that fixes it, plus what has
 * been asked of the party and what came back.
 */
async function board(client, q = {}, { canSeeStaff = true } = {}) {
  const { limit, offset } = page({ limit: q.limit || 20, offset: q.offset });
  const area = labels.AREAS.includes(q.area) ? q.area : null;
  const search = q.q ? String(q.q).trim().slice(0, 100) : "";
  const hideRuleKeys = canSeeStaff ? null : labels.rulesInArea("staff");
  const filters = { severity: q.severity || null, ruleKeys: area ? labels.rulesInArea(area) : null, hideRuleKeys, q: search || null };

  const { rows: groups, total } = await repo.boardGroups(client, { limit, offset, ...filters });
  const refs = groups.map((g) => g.entity_ref);
  const flags = await repo.boardFlags(client, refs, filters);
  const typeRows = await repo.documentTypes(client);
  const types = indexTypes(typeRows);
  const who = await repo.describeRefs(client, refs);
  const requests = await requestRepo.openRequestsFor(client, refs);
  const received = await requestRepo.pendingReceivedFor(client, refs);
  const clientIds = refs.map((r) => PARTY.exec(r)).filter((m) => m && m[1] === "client").map((m) => m[2]);
  const portal = await requestRepo.portalSubmittedFor(client, clientIds);
  const hidden = new Set(hideRuleKeys || []);
  const counts = areaCounts((await repo.openCountsByRule(client)).filter((r) => !hidden.has(r.rule_key)));
  if (!canSeeStaff) delete counts.staff;

  const cards = groups.map((g) => {
    const party = PARTY.exec(g.entity_ref);
    const mine = requests.filter((r) => r.entity_ref === g.entity_ref);
    const requested = new Set(mine.flatMap((r) => r.document_type_ids || []));
    const describedAs = who[g.entity_ref] || { kind: g.entity_ref.split(":")[0], name: g.entity_ref, sub: null, url: null };
    return {
      entity_ref: g.entity_ref,
      kind: describedAs.kind,
      name: describedAs.name,
      sub: describedAs.sub || null,
      url: describedAs.url || null,
      party_kind: party ? party[1] : null,
      party_id: party ? party[2] : null,
      worst_severity: severityOfRank(g.worst_rank),
      flag_count: g.flag_count,
      flags: flags.filter((f) => f.entity_ref === g.entity_ref).map((f) => {
        const type = typeOf(f, types);
        const shown = labels.present(f, { documentName: type ? type.name : null });
        return {
          flag_id: f.flag_id,
          rule_key: f.rule_key,
          severity: f.severity,
          created_at: f.created_at,
          document_type_id: type ? type.document_type_id : null,
          requested: !!(type && requested.has(type.document_type_id)),
          charge: f.charge || null,
          ...shown,
          // A document flag on a record that is not a party has nothing to
          // upload to; it is fixed on its record like any other.
          action: shown.action === "document" && !party ? "record" : shown.action,
        };
      }),
      requests: mine.map((r) => ({
        request_id: r.request_id,
        status: r.status,
        from_address: r.from_address,
        to_addresses: r.to_addresses || [],
        document_type_ids: r.document_type_ids || [],
        other_documents: r.other_documents || [],
        due_on: r.due_on || null,
        chase_count: r.chase_count,
        last_sent_at: r.last_sent_at,
        // Once a day (MAI-41): the moment Chase Again can be used, or null when it can be now.
        chase_from: requestService().nextChaseAt(r.last_sent_at),
        last_reply_at: r.last_reply_at,
        created_at: r.created_at,
      })),
      received: received.filter((r) => r.entity_ref === g.entity_ref).map((r) => ({
        received_id: r.received_id,
        request_id: r.request_id,
        filename: r.filename,
        vault_id: r.vault_id,
        from_address: r.from_address,
        suggested_document_type_id: r.suggested_document_type_id,
        created_at: r.created_at,
      })),
      portal_submitted: party && party[1] === "client" ? portal[party[2]] || 0 : 0,
    };
  });
  // The party document types, so a received file can be re-typed and the
  // approve step knows what it must ask, without a second grant to read them.
  const document_types = typeRows
    .filter((t) => t.is_active !== false && ["CLIENT", "SUPPLIER", "BOTH", "ALL"].includes(t.applies_to))
    .map((t) => ({
      document_type_id: t.document_type_id,
      name: t.name,
      applies_to: t.applies_to,
      requires_expiry: !!t.requires_expiry,
      requires_issuing_authority: !!t.requires_issuing_authority,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { cards, total, counts, document_types, can_see_staff: canSeeStaff };
}

/* ── Waivers ───────────────────────────────────────────────────────────── */

/**
 * Close a flag BY A PERSON, with the reason. Replaces Resolve, which stamped
 * resolved_at with no reason and was undone by the next sync or checker run. A
 * waiver is recorded against the record, the rule and (for a document flag)
 * the document type, and both the party engine and the batch checker skip
 * what it covers, so the flag stays closed until someone revokes it.
 */
async function waive(client, { id, reason, actor = {}, canSeeStaff = true }) {
  const why = String(reason || "").trim();
  if (!why) throw new AppError("REASON_REQUIRED", "Say why this is being waived", 422, { reason: ["Required"] });
  const flag = await repo.flagById(client, id);
  // A staff flag the reader cannot see is answered like one that is not there.
  if (!flag || (!canSeeStaff && EMPLOYEE.test(flag.entity_ref))) throw new AppError("NOT_FOUND", "Flag not found", 404);
  if (flag.resolved_at) throw new AppError("FLAG_CLOSED", "This flag is already closed", 409);
  const types = indexTypes(await repo.documentTypes(client));
  const type = typeOf(flag, types);
  const documentTypeId = type ? type.document_type_id : null;
  const waivedBy = await resolveActorId(client, actor.user_id);

  return atomically(client, async () => {
    const waiver = await repo.insertWaiver(client, {
      entityRef: flag.entity_ref, ruleKey: flag.rule_key, documentTypeId, reason: why, waivedBy,
    });
    const closed = await repo.resolveCovered(client, { entityRef: flag.entity_ref, ruleKey: flag.rule_key, documentTypeId });
    const party = PARTY.exec(flag.entity_ref);
    // The party's rolled-up state moves with its flags, in the same request.
    if (party) await partyCompliance().sync(client, { kind: party[1], partyId: party[2] });
    const person = EMPLOYEE.exec(flag.entity_ref);
    // A waived paper reads Waived on the employee and counts as done.
    if (person) await staffPapers().sync(client, person[1]);
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.WAIVED, moduleKey: events.MODULE,
      entityRef: flag.entity_ref, isSensitive: true,
      after: { waiver_id: waiver && waiver.waiver_id, rule_key: flag.rule_key, document_type_id: documentTypeId, reason: why },
    });
    return { waiver, closed };
  });
}

const waivers = async (client, q = {}, { canSeeStaff = true } = {}) => {
  const { rows, total } = await repo.listWaivers(client, { ...page(q), hideStaff: !canSeeStaff });
  const who = await repo.describeRefs(client, [...new Set(rows.map((r) => r.entity_ref))]);
  return {
    rows: rows.map((r) => {
      const shown = labels.present({ rule_key: r.rule_key, message: null }, { documentName: r.document_name });
      const d = who[r.entity_ref] || {};
      return { ...r, title: shown.title, problem: shown.problem, name: d.name || r.entity_ref, url: d.url || null };
    }),
    total,
  };
};

/** Undo a waiver: the flag comes back at the next sync or checker run. */
async function revokeWaiver(client, { id, actor = {} }) {
  const revokedBy = await resolveActorId(client, actor.user_id);
  const row = await repo.revokeWaiver(client, { id, revokedBy });
  if (!row) throw new AppError("NOT_FOUND", "Waiver not found", 404);
  const party = PARTY.exec(row.entity_ref);
  if (party) await partyCompliance().sync(client, { kind: party[1], partyId: party[2] });
  const person = EMPLOYEE.exec(row.entity_ref);
  if (person) await staffPapers().sync(client, person[1]);
  await audit(client, { actorUserId: actor.user_id || null, action: events.WAIVER_REVOKED, moduleKey: events.MODULE, entityRef: row.entity_ref, after: row });
  return row;
}

/** Recompute one party's flags now, after an upload made on the flags screen. */
async function syncParty(client, { kind, partyId }) {
  if (kind !== "client" && kind !== "supplier") throw new AppError("BAD_PARTY_KIND", "kind must be client or supplier", 422);
  const out = await partyCompliance().sync(client, { kind, partyId });
  return { compliance_state: out.compliance_state, open_flags: out.flags.length };
}

module.exports = { run, catalogue, list, listPaged, board, waive, waivers, revokeWaiver, syncParty };
