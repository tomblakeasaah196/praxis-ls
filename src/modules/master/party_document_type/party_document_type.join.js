"use strict";
/**
 * Two lines of the document list that are one paper become one (PPL-07), for a
 * company that had both before the list started refusing the second: "Procuration"
 * beside "Power of Attorney", an "Attestation de conformité fiscale" beside the
 * ACF. Everything filed or asked under the second line moves to the first, and
 * the second is switched off. No paper, file or line is deleted, and the ledger
 * keeps the id of everything that moved, so that a join can be taken back.
 *
 * Run by scripts/ops/one-line-per-paper.js, which shows the plan before anybody
 * applies it.
 *
 * ── WHO IS ASKED WHAT ──────────────────────────────────────────────────────
 *
 * Joining never asks somebody for a paper they were not asked for:
 *
 *   · a line for clients AND suppliers, joined into one for clients only, moves
 *     the clients' papers. It stays, for suppliers alone, when they use it;
 *   · a second line that was required makes the first one required, only when
 *     both are about the same people. Otherwise the plan says it, and the
 *     company chooses in Settings;
 *   · a waiver ("this client does not have to send it") was given for the second
 *     line. It moves only where the first was not asked for: a waiver of the
 *     repeat is not a waiver of the paper.
 */
const { plain, paperOf } = require("@praxis/shared/rules/same-paper");
const { withStandard, DOCUMENT_BY_KEY } = require("@praxis/shared/rules/account-opening-form");
const { audit } = require("../../../shared/events/emit");
const { sidesOf, shareASide, isSamePaper } = require("./party_document_type.twins");

const SOURCE = "scripts/ops/one-line-per-paper.js";

/** Where each side's papers are filed. Code-provided names, never input. */
const FILED = {
  CLIENT: { table: "client_document", party: "client_id", kind: "client", one: "client", many: "clients" },
  SUPPLIER: { table: "supplier_document", party: "supplier_id", kind: "supplier", one: "supplier", many: "suppliers" },
  ENTITY: { table: "entity_document", party: "entity_id", kind: "entity", one: "company of the group", many: "companies of the group" },
  EMPLOYEE: { table: "employee_document", party: "employee_id", kind: "employee", one: "employee", many: "employees" },
};

/** The ACF's name before 15982, which kept it where the company already had the new one on a line of its own. */
const OFFICIAL = { "Attestation of Fiscal Compliance (Attestation de conformité fiscale)": "Tax Compliance Certificate (ACF)" };

/* ── Reading ──────────────────────────────────────────────────────────────── */

/** Every line, with what is filed under it on each side and what is still asked under it. */
async function readLines(c) {
  const { rows } = await c.query("SELECT * FROM party_document_type ORDER BY is_system DESC, created_at, code");
  const lines = new Map(rows.map((r) => [r.document_type_id, { ...r, filed: {}, asked: 0 }]));
  for (const [side, f] of Object.entries(FILED)) {
    const { rows: used } = await c.query(
      `SELECT document_type_id, count(*)::int AS papers, count(DISTINCT ${f.party})::int AS people
         FROM ${f.table} WHERE document_type_id IS NOT NULL GROUP BY 1`,
    );
    for (const u of used) lines.get(u.document_type_id).filed[side] = { papers: u.papers, people: u.people };
  }
  const { rows: asked } = await c.query(
    `SELECT id, count(*)::int AS n FROM (
       SELECT party_document_type_id AS id FROM client_request WHERE status IN ('OPEN','SUBMITTED','REJECTED') AND party_document_type_id IS NOT NULL
       UNION ALL
       SELECT document_type_id FROM employee_document_request WHERE status IN ('OPEN','SUBMITTED','REJECTED')
     ) x GROUP BY id`,
  );
  for (const a of asked) if (lines.has(a.id)) lines.get(a.id).asked = a.n;
  return [...lines.values()];
}

/**
 * The types of file a shipment and the Library use are another list, with both
 * names on each line. Two lines that say the same are only pointed out: rules and
 * milestones name them by code, and the company changes them in its own settings.
 */
async function fileTypesTwice(c) {
  const { rows } = await c.query(
    "SELECT code::text AS code, name_en, name_fr FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE' AND is_active ORDER BY sort_order, code",
  );
  const says = (t) => [t.name_en, t.name_fr].flatMap((n) => [plain(n), paperOf(n)]).filter(Boolean);
  return rows.flatMap((a, i) => rows.slice(i + 1).filter((b) => says(a).some((x) => says(b).includes(x))).map((b) => [a, b]));
}

/* ── Planning: no database below, so every rule is tested on its own ───────── */

const isRequired = (l) => l.is_active !== false && (l.is_required === true || l.required_for_activation === true);
const papersOf = (l) => Object.values(l.filed || {}).reduce((n, f) => n + f.papers, 0);
const inUse = (l) => l.is_active !== false || papersOf(l) > 0 || (l.asked || 0) > 0;

/** Which of a paper's lines is kept: one in use, then the one Praxis ships, then the one with most filed under it. */
function firstOf(lines) {
  const shipped = (l) => l.is_system === true || paperOf(l.name) === l.code || l.code === "ACF";
  return [...lines].sort((a, b) =>
    Number(b.is_active !== false) - Number(a.is_active !== false)
    || Number(shipped(b)) - Number(shipped(a))
    || papersOf(b) - papersOf(a))[0];
}

/**
 * One join: what happens to `off` when `kept` is the line that stays.
 * `moves` are the sides whose papers change line, `stays` the side `off` goes on
 * for, and `takes` what `kept` learns from it.
 */
function join(kept, off) {
  const has = sidesOf(kept);
  const moves = sidesOf(off).filter((s) => has.includes(s));
  const elsewhere = sidesOf(off).filter((s) => !has.includes(s));
  const stays = elsewhere.find((s) => (off.filed || {})[s] || isRequired(off)) || null;

  const takes = {};
  const choose = [];
  for (const key of ["is_required", "required_for_activation"]) {
    if (off.is_active === false || off[key] !== true || kept[key] === true) continue;
    if (has.every((s) => moves.includes(s))) takes[key] = true;
    else choose.push(key);
  }
  // Asked for the first time on this line: of the same people as before.
  if (Object.keys(takes).length && !isRequired(kept)) {
    for (const key of ["applies_to_categories", "applies_to_countries", "kyc_tier", "employee_scope", "exempt_outside_country"]) {
      if (off[key] !== undefined && off[key] !== null) takes[key] = off[key];
    }
  }
  if (off.portal_doc_code && !kept.portal_doc_code) takes.portal_doc_code = off.portal_doc_code;
  if (OFFICIAL[kept.name]) takes.name = OFFICIAL[kept.name];
  return { kept, off, moves, stays, takes, choose, waivers: !isRequired(kept) };
}

/** Is there anything to do? A line already switched off with nothing under it is done. */
const undone = (j) => j.off.is_active !== false || j.moves.some((s) => (j.off.filed || {})[s]) || (j.off.asked || 0) > 0;

/**
 * Every line that is another one's paper. Without `pairs`, the ones Praxis
 * recognises; with it, exactly the ones named: `[["OUR_ACF", "FISCAL_COMPLIANCE"]]`
 * joins the first into the second, whether Praxis recognises them or not.
 */
function planJoins(lines, pairs = null) {
  if (pairs) {
    const byCode = new Map(lines.map((l) => [String(l.code).toLowerCase(), l]));
    return pairs.map(([from, into]) => {
      const off = byCode.get(String(from).toLowerCase());
      const kept = byCode.get(String(into).toLowerCase());
      if (!off || !kept) throw new Error(`${off ? into : from} is not on this company's document list`);
      if (off === kept) throw new Error(`${from} cannot be joined into itself`);
      if (kept.is_active === false) throw new Error(`${into} is switched off: join into a line that is in use`);
      if (!shareASide(off, kept)) throw new Error(`${from} and ${into} are not about the same people`);
      return join(kept, off);
    });
  }
  const left = lines.filter(inUse);
  const out = [];
  while (left.length) {
    const group = [left.shift()];
    for (let i = 0; i < group.length; i += 1) {
      for (let k = left.length - 1; k >= 0; k -= 1) {
        if (shareASide(group[i], left[k]) && isSamePaper(group[i], left[k])) group.push(...left.splice(k, 1));
      }
    }
    const kept = firstOf(group);
    if (kept.is_active === false) continue;
    out.push(...group.filter((l) => l !== kept && shareASide(l, kept)).map((l) => join(kept, l)).filter(undone));
  }
  return out;
}

/**
 * A company's Account Opening Form after a join: a paper of its own filed under
 * the line that goes is filed under the one that stays, and a form that then asks
 * for one paper twice asks once. The standard paper is the one that goes on being
 * asked, required if either was; the company's own is taken off, and can be put
 * back in the form's editor. A standard paper asked in some cases only (the power
 * of attorney, when somebody else signs) gives way to one asked of everybody.
 * Null: nothing to change.
 */
function formAfter(layout, { kept, off }) {
  const listed = layout && Array.isArray(layout.documents) ? layout.documents : null;
  if (!listed) return null;
  const moved = listed.map((d) => (d.type_id === off.document_type_id ? { ...d, type_id: kept.document_type_id } : d));
  const paper = paperOf(kept.name);
  const isIt = (d) => {
    const std = DOCUMENT_BY_KEY.get(d.key);
    if (std) return std.type === kept.code || (Boolean(paper) && std.type === paper);
    return d.type_id === kept.document_type_id
      || (Boolean(paper) && !d.type_id && Object.values(d.label || {}).some((name) => paperOf(name) === paper));
  };
  const twice = withStandard(moved).filter((d) => !d.off && isIt(d));
  let documents = moved;
  if (twice.length > 1) {
    const standard = (d) => DOCUMENT_BY_KEY.get(d.key) || null;
    const stays = twice.find((d) => standard(d) && !standard(d).when) || twice.find((d) => !standard(d)) || twice[0];
    const must = (d) => (typeof d.required === "boolean" ? d.required : standard(d) ? standard(d).required : true);
    const needed = !must(stays) && twice.some((d) => must(d) && !(standard(d) || {}).when);
    documents = moved.map((d) => {
      if (d.key === stays.key) return needed ? { ...d, required: true } : d;
      return twice.some((t) => t.key === d.key) ? { ...d, off: true } : d;
    });
  }
  return JSON.stringify(documents) === JSON.stringify(listed) ? null : { ...layout, documents };
}

/* ── Doing ────────────────────────────────────────────────────────────────── */

const LIVE = ["OPEN", "SUBMITTED", "REJECTED"];
/** Which of two questions about one paper goes on: the one that was answered, then the one a person has to correct. */
const FURTHEST = { SUBMITTED: 3, REJECTED: 2, OPEN: 1 };
const further = (a, b) => (FURTHEST[a.status] || 0) > (FURTHEST[b.status] || 0);

/**
 * The portal's questions. A client asked twice is asked once: the question that
 * got further goes on, the other is cancelled. One rule question per client and
 * line is all the database allows, so when both came from the rule and the second
 * goes on, the two change places.
 */
async function moveClientRequests(c, { keptId, offId, holders }) {
  const { rows } = await c.query(
    `SELECT client_request_id AS id, client_id, source, status, party_document_type_id AS type_id
       FROM client_request
      WHERE dossier_id IS NULL AND party_document_type_id = ANY($1::uuid[])
        AND client_id IN (SELECT client_id FROM client_request WHERE party_document_type_id = $2)
      ORDER BY created_at, client_request_id FOR UPDATE`,
    [[keptId, offId], offId],
  );
  const done = { moved: [], cancelled: [] };
  const cancel = async (id) => {
    await c.query("UPDATE client_request SET status = 'CANCELLED' WHERE client_request_id = $1", [id]);
    done.cancelled.push(id);
  };
  const file = (id, typeId) => c.query("UPDATE client_request SET party_document_type_id = $2 WHERE client_request_id = $1", [id, typeId]);
  const kept = rows.filter((r) => r.type_id === keptId);
  for (const r of rows.filter((x) => x.type_id === offId)) {
    const theirs = kept.filter((k) => k.client_id === r.client_id);
    const rule = r.source === "RULE" ? theirs.find((k) => k.source === "RULE") : null;
    const live = theirs.filter((k) => LIVE.includes(k.status));
    let goesOn = LIVE.includes(r.status);
    if (goesOn && ((live.length && !live.every((k) => further(r, k))) || (!live.length && rule && rule.status === "ACCEPTED" && r.status !== "SUBMITTED"))) {
      await cancel(r.id);
      goesOn = false;
    } else if (goesOn) {
      for (const k of live) { await cancel(k.id); k.status = "CANCELLED"; }
    }
    if (rule && !goesOn) continue;
    if (rule) await file(rule.id, null);
    await file(r.id, keptId);
    if (rule) { await file(rule.id, offId); rule.type_id = offId; kept.splice(kept.indexOf(rule), 1); }
    kept.push({ ...r, type_id: keptId, status: goesOn ? r.status : "CANCELLED" });
    done.moved.push(r.id);
  }
  // The paper was already in, checked and valid, under the other line.
  const { rows: held } = await c.query(
    `UPDATE client_request r SET status = 'ACCEPTED'
      WHERE r.party_document_type_id = $1 AND r.dossier_id IS NULL AND r.status IN ('OPEN','REJECTED')
        AND r.client_id = ANY($2::uuid[])
        AND EXISTS (SELECT 1 FROM client_document d
                     WHERE d.client_id = r.client_id AND d.document_type_id = $1 AND d.verification_status = 'VERIFIED'
                       AND (d.expires_on IS NULL OR d.expires_on >= (SELECT company_today())))
      RETURNING r.client_request_id AS id`,
    [keptId, [...holders, ...rows.map((r) => r.client_id)]],
  );
  return { ...done, answered: held.map((r) => r.id) };
}

/** HR's questions: one live one per person and paper, the same way. */
async function moveStaffRequests(c, { keptId, offId }) {
  const { rows: cancelled } = await c.query(
    `WITH both_live AS (
       SELECT o.request_id AS off_id, k.request_id AS kept_id,
              (CASE o.status WHEN 'SUBMITTED' THEN 3 WHEN 'REJECTED' THEN 2 ELSE 1 END)
              > (CASE k.status WHEN 'SUBMITTED' THEN 3 WHEN 'REJECTED' THEN 2 ELSE 1 END) AS off_goes_on
         FROM employee_document_request o
         JOIN employee_document_request k ON k.employee_id = o.employee_id AND k.document_type_id = $1 AND k.status IN ('OPEN','SUBMITTED','REJECTED')
        WHERE o.document_type_id = $2 AND o.status IN ('OPEN','SUBMITTED','REJECTED')
     )
     UPDATE employee_document_request r SET status = 'CANCELLED'
       FROM both_live b WHERE r.request_id = CASE WHEN b.off_goes_on THEN b.kept_id ELSE b.off_id END
     RETURNING r.request_id AS id`,
    [keptId, offId],
  );
  const { rows: moved } = await c.query(
    "UPDATE employee_document_request SET document_type_id = $1 WHERE document_type_id = $2 RETURNING request_id AS id", [keptId, offId],
  );
  return { moved: moved.map((r) => r.id), cancelled: cancelled.map((r) => r.id) };
}

/** Everything of one side that names the line. Returns the ids that changed, and whose they are. */
async function moveSide(c, side, { kept, off, waivers }) {
  const f = FILED[side];
  const [keptId, offId] = [kept.document_type_id, off.document_type_id];
  const did = {};
  const { rows: papers } = await c.query(
    `UPDATE ${f.table} SET document_type_id = $1 WHERE document_type_id = $2 RETURNING document_id AS id, ${f.party} AS party_id`, [keptId, offId],
  );
  did[f.table] = papers.map((r) => r.id);
  if (side === "CLIENT") did.client_request = await moveClientRequests(c, { keptId, offId, holders: papers.map((r) => r.party_id) });
  if (side === "EMPLOYEE") did.employee_document_request = await moveStaffRequests(c, { keptId, offId });

  // A paper in the Trash comes back under the line that is in use.
  const { rows: trashed } = await c.query(
    `UPDATE document_vault SET trash_payload = jsonb_set(trash_payload, '{row,document_type_id}', to_jsonb($1::text))
      WHERE trash_payload->>'kind' = $3 AND trash_payload->'row'->>'document_type_id' = $2::text RETURNING doc_id AS id`,
    [keptId, offId, f.kind],
  );
  did.document_vault = trashed.map((r) => r.id);

  const { rows: flags } = await c.query(
    `UPDATE compliance_flag SET resolved_at = now()
      WHERE document_type_id = $1 AND resolved_at IS NULL AND split_part(entity_ref, ':', 1) = $2 RETURNING flag_id AS id, entity_ref`,
    [offId, f.kind],
  );
  did.compliance_flag = flags.map((r) => r.id);
  if (waivers) {
    const { rows } = await c.query(
      `UPDATE compliance_waiver w SET document_type_id = $1
        WHERE w.document_type_id = $2 AND w.revoked_at IS NULL AND split_part(w.entity_ref, ':', 1) = $3
          AND NOT EXISTS (SELECT 1 FROM compliance_waiver k WHERE k.entity_ref = w.entity_ref AND k.rule_key = w.rule_key AND k.document_type_id = $1 AND k.revoked_at IS NULL)
        RETURNING w.waiver_id AS id`,
      [keptId, offId, f.kind],
    );
    did.compliance_waiver = rows.map((r) => r.id);
  }
  const { rows: [excused] } = await c.query(
    "SELECT count(*)::int AS n FROM compliance_waiver WHERE document_type_id = $1 AND revoked_at IS NULL AND split_part(entity_ref, ':', 1) = $2", [offId, f.kind],
  );
  if (side === "CLIENT" || side === "SUPPLIER") {
    // An email that asked for both asks for one, and its answers are filed under the one in use.
    const { rows: asked } = await c.query(
      `UPDATE compliance_doc_request SET document_type_ids = CASE WHEN $1 = ANY(document_type_ids)
              THEN array_remove(document_type_ids, $2) ELSE array_replace(document_type_ids, $2, $1) END
        WHERE party_kind = $3 AND $2 = ANY(document_type_ids) RETURNING request_id AS id`,
      [keptId, offId, f.kind],
    );
    did.compliance_doc_request = asked.map((r) => r.id);
    const { rows: answers } = await c.query(
      `UPDATE compliance_doc_received a
          SET suggested_document_type_id = CASE WHEN suggested_document_type_id = $2 THEN $1 ELSE suggested_document_type_id END,
              document_type_id = CASE WHEN document_type_id = $2 THEN $1 ELSE document_type_id END
        WHERE (suggested_document_type_id = $2 OR document_type_id = $2)
          AND EXISTS (SELECT 1 FROM compliance_doc_request q WHERE q.request_id = a.request_id AND q.party_kind = $3)
        RETURNING received_id AS id`,
      [keptId, offId, f.kind],
    );
    did.compliance_doc_received = answers.map((r) => r.id);
  }
  const people = new Set([...papers.map((r) => String(r.party_id)), ...flags.map((r) => r.entity_ref.split(":")[1])]);
  return { did, papers: papers.length, holders: new Set(papers.map((r) => String(r.party_id))).size, excused: excused.n, people: [...people] };
}

async function moveForms(c, j) {
  const { rows } = await c.query("SELECT entity_id, layout, layout_version FROM client_application_form FOR UPDATE");
  const changed = [];
  for (const form of rows) {
    const after = formAfter(form.layout, j);
    if (!after) continue;
    const wasAsked = new Set((form.layout.documents || []).filter((d) => !d.off).map((d) => d.key));
    // A new version, so that somebody editing the form at this moment is told and does not put the old one back.
    await c.query(
      "UPDATE client_application_form SET layout = $2::jsonb, layout_version = layout_version + 1, layout_updated_at = now() WHERE entity_id = $1",
      [form.entity_id, JSON.stringify(after)],
    );
    changed.push({ entity_id: form.entity_id, before: form.layout, asked_twice: after.documents.some((d) => d.off && wasAsked.has(d.key)) });
  }
  return changed;
}

/** The line as it is from now on, written down with what moved. `fields` is this file's own, never input. */
async function changeLine(c, line, fields, metadata) {
  const before = { ...line };
  delete before.filed;
  delete before.asked;
  const keys = Object.keys(fields).filter((k) => fields[k] !== before[k]);
  const { rows: [after] } = keys.length
    ? await c.query(
      `UPDATE party_document_type SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE document_type_id = $1 RETURNING *`,
      [line.document_type_id, ...keys.map((k) => fields[k])],
    )
    : { rows: [before] };
  await audit(c, {
    action: "party_document_type.updated", moduleKey: "MOD-03", entityRef: `party_document_type:${line.document_type_id}`,
    before, after, metadata: { source: SOURCE, ...metadata },
  });
}

/** Their flags and their state, worked out again: once, on the list as every join left it. */
async function recheck(c, side, people) {
  const service = side === "EMPLOYEE" ? require("../employees/employees.papers.service") : require("../compliance/compliance.service");
  for (const id of people) {
    if (side === "EMPLOYEE") await service.sync(c, id);
    else await service.sync(c, { kind: FILED[side].kind, partyId: id });
  }
}

/** One join, done. Inside the caller's transaction. */
async function joinLines(c, j) {
  const { kept, off, stays, takes } = j;
  const sides = {};
  const moved = {};
  for (const side of j.moves) {
    const { did, ...count } = await moveSide(c, side, j);
    sides[side] = count;
    for (const [table, ids] of Object.entries(did)) {
      if (Array.isArray(ids)) moved[table] = [...(moved[table] || []), ...ids];
      else moved[table] = ids;
    }
  }
  const forms = j.moves.includes("CLIENT") ? await moveForms(c, j) : [];
  const names = { joined: { from: off.code, into: kept.code } };
  await changeLine(c, off, {
    ...(stays ? { applies_to: stays } : { is_active: false }), ...(takes.portal_doc_code ? { portal_doc_code: null } : {}),
  }, { ...names, moved, forms });
  if (Object.keys(takes).length) await changeLine(c, kept, takes, names);
  return { ...j, sides, moved, forms };
}

/**
 * Somebody with two papers on the line now: the valid one is on top again. A
 * paper counts as touched when it moves, and "the newest" is what the portal and
 * a renewal read. On its own, after the join, because within one transaction
 * everything is touched at the same moment.
 */
async function putValidOnTop(c, { kept, moves, touched }) {
  for (const side of moves) {
    const f = FILED[side];
    await c.query(
      `UPDATE ${f.table} SET updated_at = now()
        WHERE document_id IN (
          SELECT DISTINCT ON (${f.party}) document_id FROM ${f.table}
           WHERE document_type_id = $1 AND ${f.party} IN (SELECT ${f.party} FROM ${f.table} WHERE document_id = ANY($2::uuid[]))
           ORDER BY ${f.party}, (verification_status = 'VERIFIED' AND (expires_on IS NULL OR expires_on >= (SELECT company_today()))) DESC, created_at DESC)`,
      [kept.document_type_id, touched[f.table] || []],
    );
  }
}

/**
 * The plan, and what each join does. Without `apply` all of it is done inside a
 * transaction, counted, and taken back: what is said is what would happen.
 *
 * @param {Array<[string, string]>|null} [o.pairs] the joins to do, `[from, into]` by code
 * @param {boolean} [o.apply] keep the work
 */
async function run(c, { pairs = null, apply = false } = {}) {
  if (apply && !(pairs && pairs.length)) throw new Error("Name the lines to join: nothing is joined that nobody read");
  await c.query("BEGIN");
  try {
    // A colleague saving at this moment is waited for, not for long.
    await c.query("SET LOCAL lock_timeout = '5s'");
    await c.query("LOCK TABLE party_document_type IN SHARE ROW EXCLUSIVE MODE");
    const lines = await readLines(c);
    const files = await fileTypesTwice(c);
    const joins = [];
    // Read again for each: a second line joined into the same one finds it as the first left it.
    for (const { kept, off } of planJoins(lines, pairs)) {
      const [j] = planJoins(await readLines(c), [[off.code, kept.code]]);
      joins.push(await joinLines(c, j));
    }
    for (const side of ["CLIENT", "SUPPLIER", "EMPLOYEE"]) {
      await recheck(c, side, new Set(joins.flatMap((j) => (j.sides[side] ? j.sides[side].people : []))));
    }
    await c.query(apply ? "COMMIT" : "ROLLBACK");
    if (apply) for (const j of joins) await putValidOnTop(c, { kept: j.kept, moves: j.moves, touched: j.moved });
    return { lines, joins, files };
  } catch (err) {
    await c.query("ROLLBACK").catch(() => { /* @silent:expected the connection is already gone */ });
    throw err;
  }
}

module.exports = { run, planJoins, formAfter, FILED };
