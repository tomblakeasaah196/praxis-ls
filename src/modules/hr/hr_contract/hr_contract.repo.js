/**
 * HR-contract repository (MOD-12). Factory base + a bespoke joined/filtered list
 * (employee name, filter by employee/status/kind).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

/** The steps of a contract, in order: what the totals above the list count. */
const STATUSES = ["DRAFT", "ISSUED", "SIGNED", "ENDED"];

const base = makeRepo({ table: "hr_contract",pk: "hr_contract_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

/** Sorted on the current term of each engagement: the day it takes effect, and the day it ends or ended, as the screen says them. */
const ORDER = sortable("hr_contract", "hc", {
  effective_on: "effective_on",
  ends_on: "CASE WHEN status = 'ENDED' THEN COALESCE(ended_on, end_on) ELSE end_on END",
});

module.exports = {
  ...base,

  /** One contract with everything a draft needs: the employee, their entity,
   *  and the vacancy it came from. One query, because the drafter is called
   *  outside a transaction and should not hold a connection across three. */
  async context(client, id) {
    const { rows } = await client.query(
      `SELECT hc.*, e.full_name AS employee_name, e.department, e.job_title AS employee_job_title,
              e.base_salary, e.hired_on,
              -- The employee's own CNPS affiliation number. It belongs in the
              -- parties clause: a Cameroonian contract names both sides of the
              -- social-security relationship, not just the employer's side.
              e.cnps_number AS employee_cnps,
              -- country_code, not country: 0100 named it that, and 0515 built
              -- payroll_country / incorporation_country on top of it. The alias
              -- stays entity_country -- hr_contract.draft prints it beside the
              -- employer name, and a two-letter code is what that line has
              -- always shown.
              ce.legal_name AS entity_name, ce.country_code AS entity_country,
              ce.default_language AS entity_language,
              v.title AS vacancy_title
         FROM hr_contract hc
         LEFT JOIN employee e ON e.employee_id = hc.employee_id
         LEFT JOIN corporate_entity ce ON ce.entity_id = coalesce(hc.entity_id, e.entity_id)
         LEFT JOIN vacancy v ON v.vacancy_id = hc.vacancy_id
        WHERE hc.hr_contract_id = $1`,
      [id],
    );
    return rows[0] || null;
  },

  /**
   * The chain this contract sits in, and the employee's other contracts.
   *
   * `renews` is the one it supersedes and `supersededBy` is the one that
   * supersedes IT — the reverse of the same column, which nothing has ever
   * read. A renewal was visible only from the new contract looking back, so an
   * HR officer opening last year's contract had no way to see it had been
   * replaced, and the obvious mistake was to amend the superseded one.
   *
   * `siblings` is everything else on file for this employee, newest first, so
   * drafting a renewal does not mean leaving the page to check what the last
   * one said. Capped: an employee with a long history is a list to scroll, not
   * a reason to load every contract they have ever had.
   */
  async chain(client, id) {
    const { rows } = await client.query(
      `WITH me AS (SELECT employee_id, renews_contract_id FROM hr_contract WHERE hr_contract_id = $1)
       SELECT c.hr_contract_id, c.kind, c.status, c.doc_number, c.title,
              c.effective_on, c.end_on, c.signed_on, c.gross_salary, c.salary_currency,
              c.job_title, c.created_at,
              CASE
                WHEN c.hr_contract_id = (SELECT renews_contract_id FROM me) THEN 'renews'
                WHEN c.renews_contract_id = $1 THEN 'superseded_by'
                ELSE 'sibling'
              END AS relation
         FROM hr_contract c, me
        WHERE c.hr_contract_id <> $1
          AND (c.employee_id = me.employee_id
               OR c.hr_contract_id = me.renews_contract_id
               OR c.renews_contract_id = $1)
        ORDER BY coalesce(c.effective_on, c.created_at::date) DESC
        LIMIT 25`,
      [id],
    );
    return rows;
  },

  /** The handbook, by title. Titles only — see hr_contract.draft for why. */
  async sopTitles(client) {
    const { rows } = await client.query(
      "SELECT title FROM sop_document WHERE is_active ORDER BY title LIMIT 12",
    );
    return rows.map((r) => r.title);
  },

  /**
   * Contracts whose term or probation lapses within `days`.
   *
   * ISSUED and SIGNED only: a DRAFT has not been given to anybody, and an ENDED
   * one has already lapsed.
   *
   * `unwarned` is the daily job's, and only the job's (PEO-04). It leaves out
   * the contracts an event was already emitted for inside the same window, so
   * the job warns once per contract rather than every morning. The page used to
   * share that exclusion, so a contract left the "ending soon" list on the day
   * it was warned about, which is the day it starts to matter.
   */
  async lapsingWithin(client, { days = 30, kind = "expiry", unwarned = false } = {}) {
    const column = kind === "probation" ? "probation_ends_on" : "end_on";
    const eventKey = kind === "probation" ? "hr_contract.probation_ending" : "hr_contract.expiring";
    const { rows } = await client.query(
      `SELECT hc.hr_contract_id, hc.employee_id, hc.kind, hc.status, hc.effective_on,
              hc.end_on, hc.probation_ends_on, hc.title, e.full_name AS employee_name,
              (hc.${column} - (SELECT company_today()))::int AS days_left
         FROM hr_contract hc
         LEFT JOIN employee e ON e.employee_id = hc.employee_id
        WHERE hc.status IN ('ISSUED','SIGNED')
          AND hc.${column} IS NOT NULL
          AND hc.${column} >= (SELECT company_today())
          AND hc.${column} <= (SELECT company_today()) + ($1 || ' days')::interval
${unwarned ? `          AND NOT EXISTS (
            SELECT 1 FROM event_log o
             WHERE o.entity_ref = 'hr_contract:' || hc.hr_contract_id
               AND o.event_type_key = $2
               AND o.created_at > now() - ($1 || ' days')::interval
          )` : ""}
        ORDER BY hc.${column}`,
      unwarned ? [String(days), eventKey] : [String(days)],
    );
    return rows;
  },

  /**
   * Contracts whose end date has gone by and that nobody has renewed or ended
   * (PEO-15). They still say Signed and are still what the person works under,
   * so they are listed until HR decides: nothing ends a contract by itself
   * (owner decision, 22/12/2026).
   */
  async pastEnd(client) {
    const { rows } = await client.query(
      `SELECT hc.hr_contract_id, hc.employee_id, hc.kind, hc.status, hc.effective_on,
              hc.end_on, hc.title, hc.doc_number, e.full_name AS employee_name,
              (hc.end_on - (SELECT company_today()))::int AS days_left
         FROM hr_contract hc
         LEFT JOIN employee e ON e.employee_id = hc.employee_id
        WHERE hc.status IN ('ISSUED','SIGNED')
          AND hc.end_on < (SELECT company_today())
        ORDER BY hc.end_on`,
    );
    return rows;
  },

  /** The row, locked for the rest of the transaction, so two presses of Renew take turns. */
  async lockOne(client, id) {
    const { rows } = await client.query("SELECT hr_contract_id FROM hr_contract WHERE hr_contract_id = $1 FOR UPDATE", [id]);
    return rows[0] || null;
  },

  /** The renewal of this contract that is still open: its draft, or the one already issued. */
  async openRenewalOf(client, id) {
    const { rows } = await client.query(
      `SELECT * FROM hr_contract
        WHERE renews_contract_id = $1 AND status <> 'ENDED'
        ORDER BY created_at DESC LIMIT 1`,
      [id],
    );
    return rows[0] || null;
  },

  /** Has this person ever been given a contract or a letter? A draft is not one. */
  async hasAny(client, employeeId) {
    const { rows } = await client.query(
      "SELECT 1 FROM hr_contract WHERE employee_id = $1 AND status <> 'DRAFT' LIMIT 1",
      [employeeId],
    );
    return rows.length > 0;
  },

  /**
   * The addresses a contract can be sent to: the one printed on it, then the
   * ones on the employee's file (PEO-27, PEO-39).
   */
  async addressesFor(client, id) {
    const { rows } = await client.query(
      `SELECT hc.employee_id, hc.fields->>'employee_email' AS on_contract,
              e.full_name, e.email AS work, e.personal_email AS personal
         FROM hr_contract hc
         LEFT JOIN employee e ON e.employee_id = hc.employee_id
        WHERE hc.hr_contract_id = $1`,
      [id],
    );
    return rows[0] || null;
  },

  /** Is external signing on for this company? The link is not served when it is off (PEO-13). */
  async externalSigningOn(client) {
    const { rows } = await client.query("SELECT state FROM feature_state WHERE feature_key = 'signatures.external'");
    return Boolean(rows[0] && rows[0].state === "on");
  },

  /**
   * The staff record's salary beside the one a contract signed in the last
   * ninety days agreed, when they differ (PEO-16). Payroll reads the staff
   * record, so until somebody carries the figure across, the raise is on paper
   * only. Ninety days, because an old contract differs from today's salary by
   * every raise since and has nothing to say about it.
   */
  async salaryBehind(client, id) {
    const { rows } = await client.query(
      `SELECT hc.employee_id, hc.effective_on, hc.signed_on,
              COALESCE(hc.gross_salary, (hc.fields->>'gross_salary')::numeric) AS on_contract,
              e.base_salary AS on_file,
              COALESCE(hc.salary_currency, e.salary_currency) AS currency
         FROM hr_contract hc
         JOIN employee e ON e.employee_id = hc.employee_id
        WHERE hc.hr_contract_id = $1
          AND hc.status = 'SIGNED'
          AND hc.kind IN ('EMPLOYMENT', 'INTERNSHIP', 'AMENDMENT')
          AND hc.signed_on >= (SELECT company_today()) - 90
          AND e.status <> 'TERMINATED'`,
      [id],
    );
    const r = rows[0];
    if (!r || r.on_contract === null || Number(r.on_contract) <= 0) return null;
    if (r.on_file !== null && Number(r.on_file) === Number(r.on_contract)) return null;
    return { ...r, on_contract: Number(r.on_contract), on_file: r.on_file === null ? null : Number(r.on_file) };
  },
  /**
   * A page of ENGAGEMENTS, each with every term it has had.
   *
   * The screen shows one row per person and kind, the current term on top and
   * the superseded ones behind it (contracts-grouping.ts). Paging the raw rows
   * would cut a renewal away from the term it replaced: page 1 would show an
   * old term as the head and page 2 the current one. So the page is counted in
   * engagements, and all the terms of each engagement on it come back together.
   *
   * The head is the latest `effective_on` (undated last, then the larger id),
   * the same rule the screen applies, and the list is sorted by what the head
   * shows. `total` is the number of engagements.
   * `q` matches the person, the kind, the title and the document number.
   *
   * `figures` counts CONTRACTS, every term of every engagement, so a total says
   * what the rows and the terms folded behind them add up to. Asked for one
   * `status`, the page is those very contracts, one row each and none folded: a
   * total is then the number of rows it leaves.
   */
  async listGroupsPage(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const text = String(q.q || "").trim();
    // The same words for both questions; only the number of their parameters differs.
    const terms = (n, status) => `SELECT hc.*, e.full_name AS employee_name, ${ORDER.changed},
                CASE WHEN hc.employee_id IS NOT NULL AND ${!status}
                     THEN hc.employee_id::text || '::' || COALESCE(hc.kind, '')
                     ELSE 'solo::' || hc.hr_contract_id::text END AS engagement_key
           FROM hr_contract hc
           LEFT JOIN employee e ON e.employee_id = hc.employee_id
          WHERE ${text ? `(e.full_name ILIKE $${n} OR hc.kind ILIKE $${n} OR hc.title ILIKE $${n} OR hc.doc_number ILIKE $${n})` : "true"}
            ${status ? `AND hc.status = $${status}` : ""}`;
    const like = text ? ["%" + text + "%"] : [];
    params.push(...like);
    const at = params.length;
    const status = q.status ? params.push(String(q.status)) : 0;
    const { rows } = await client.query(
      `WITH base AS (
         ${terms(at, status)}
       ),
       heads AS (
         SELECT DISTINCT ON (engagement_key) engagement_key, effective_on, end_on, ended_on, status, created_at, changed_at
           FROM base
          ORDER BY engagement_key, effective_on DESC NULLS LAST, hr_contract_id DESC
       ),
       paged AS (
         SELECT engagement_key, COUNT(*) OVER() AS _total,
                row_number() OVER (ORDER BY ${ORDER.by(q, "effective_on DESC NULLS LAST, created_at DESC")}, engagement_key) AS _place
           FROM heads
          ORDER BY _place
          LIMIT $1 OFFSET $2
       )
       SELECT b.*, p._total
         FROM base b
         JOIN paged p ON p.engagement_key = b.engagement_key
        ORDER BY p._place, b.effective_on DESC NULLS LAST, b.hr_contract_id DESC`,
      params,
    );
    const total = rows.length ? Number(rows[0]._total) : 0;
    return {
      total,
      figures: await countByStatus(client, {
        column: "c.status", from: `(${terms(1)}) c`, params: like, statuses: STATUSES,
      }),
      // The helper columns (the count, the grouping key) are the query's, not the row's.
      rows: rows.map((r) => {
        const out = { ...r };
        delete out._total;
        delete out.engagement_key;
        return out;
      }),
    };
  },
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const wh = [];
    if (q.employee_id) { params.push(q.employee_id); wh.push("hc.employee_id = $" + params.length); }
    if (q.status) { params.push(q.status); wh.push("hc.status = $" + params.length); }
    if (q.kind) { params.push(q.kind); wh.push("hc.kind = $" + params.length); }
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const { rows } = await client.query(
      `SELECT hc.*, e.full_name AS employee_name
         FROM hr_contract hc
         LEFT JOIN employee e ON e.employee_id = hc.employee_id
         ${where}
        ORDER BY hc.effective_on DESC NULLS LAST, hc.created_at DESC
        LIMIT $1 OFFSET $2`,
      params,
    );
    return rows;
  },

  /**
   * The corporate entity a contract numbers under. `hr_contract.entity_id` is
   * nullable and older rows leave it unset, so fall back to the employee's —
   * the same COALESCE the document template already does when it resolves the
   * letterhead. Returns null when neither has one, and the caller then issues
   * without a number rather than failing the transition.
   */
  async entityIdFor(client, { contractId, employeeId }) {
    const { rows } = await client.query(
      `SELECT COALESCE(hc.entity_id, e.entity_id) AS entity_id
         FROM hr_contract hc
         LEFT JOIN employee e ON e.employee_id = hc.employee_id
        WHERE hc.hr_contract_id = $1 AND ($2::uuid IS NULL OR hc.employee_id = $2)`,
      [contractId, employeeId || null],
    );
    return (rows[0] && rows[0].entity_id) || null;
  },

  /* ── the contract engine (14830) ─────────────────────────────────────── */

  /**
   * Everything the employee file says that a contract can print.
   *
   * The manager's job title is read here because "reports to the Sales
   * Manager" names a POSITION, not a person: the person changes, the contract
   * does not. Their name is kept for the internship supervisor, which is a
   * person.
   */
  async employeeFacts(client, employeeId) {
    if (!employeeId) return null;
    const { rows } = await client.query(
      `SELECT e.employee_id, e.entity_id, e.full_name, e.department, e.job_title, e.cnps_number,
              e.base_salary, e.salary_currency, e.bank_block, e.payment_method, e.staff_no,
              e.civility, e.gender, e.date_of_birth, e.place_of_birth, e.nationality,
              e.marital_status, e.dependent_children, e.id_document_type, e.id_document_number,
              e.phone_mobile, e.email, e.personal_email, e.residence_address, e.residence_city,
              e.place_of_work, e.probation_months, e.hired_on,
              m.job_title AS manager_job_title, m.full_name AS manager_name
         FROM employee e
         LEFT JOIN employee m ON m.employee_id = e.reports_to
        WHERE e.employee_id = $1`,
      [employeeId],
    );
    return rows[0] || null;
  },

  /**
   * The corporate entity, as the parties block introduces it.
   *
   * Its numbers, CNPS and registered office come from Registrations and
   * Addresses (EMP-02, EMP-03): the entity's one home for them. The old
   * `rccm`/`niu`/`address` columns were empty on LIVE while both tabs were
   * filled, so contracts asked for numbers the tenant had already entered.
   */
  async entityFacts(client, entityId) {
    const { rows } = entityId
      ? await client.query(
        `SELECT entity_id, legal_name, legal_form, country_code, default_language
           FROM corporate_entity WHERE entity_id = $1`,
        [entityId],
      )
      : await client.query(
        `SELECT entity_id, legal_name, legal_form, country_code, default_language
           FROM corporate_entity WHERE is_active ORDER BY created_at LIMIT 1`,
      );
    const facts = require("../../master/entity-facts");
    const entity = await facts.withFacts(client, rows[0] || null);
    if (!entity) return entity;
    // The registered office as a row, so the contract prints it in its own
    // language with the country's name (PEO-42).
    const { registeredAddressRow } = require("../../master/entity-letterhead.service");
    return { ...entity, registered_office: registeredAddressRow(await facts.addressesFor(client, [entity.entity_id])) || null };
  },

  /**
   * Who signs for the company: the current legal representative, else a
   * current director, else an authorised signatory (owner decision Q26,
   * 16/12/2026). EVERY role a person holds counts, the main one and the tags:
   * a Directeur General recorded as a Shareholder with Director and Authorised
   * Signatory among their tags is the signer, and was never found while only
   * the main role was read. "Current" is effective_to unset; an appointment
   * that ended last year is not who signs today's contracts.
   */
  async representative(client, entityId) {
    if (!entityId) return null;
    const { rows } = await client.query(
      `WITH held AS (
         SELECT p.full_name, p.title, p.role, p.effective_from, p.created_at,
                array_append(COALESCE(p.role_tags, '{}'::text[]), p.role) AS roles
           FROM entity_person p
          WHERE p.entity_id = $1 AND p.is_active AND p.holder_type = 'PERSON'
            AND (p.effective_to IS NULL OR p.effective_to >= (SELECT company_today()))
       )
       SELECT full_name, title, role,
              CASE WHEN 'LEGAL_REPRESENTATIVE' = ANY(roles) THEN 'LEGAL_REPRESENTATIVE'
                   WHEN 'DIRECTOR' = ANY(roles) THEN 'DIRECTOR'
                   ELSE 'AUTHORISED_SIGNATORY' END AS signs_as
         FROM held
        WHERE roles && ARRAY['LEGAL_REPRESENTATIVE', 'DIRECTOR', 'AUTHORISED_SIGNATORY']::text[]
        ORDER BY CASE WHEN 'LEGAL_REPRESENTATIVE' = ANY(roles) THEN 0
                      WHEN 'DIRECTOR' = ANY(roles) THEN 1 ELSE 2 END,
                 effective_from DESC NULLS LAST, created_at
        LIMIT 1`,
      [entityId],
    );
    return rows[0] || null;
  },

  /** The tenant's own wording of a kind in a language, or null for the standard. */
  async templateFor(client, kind, language) {
    const { rows } = await client.query(
      "SELECT * FROM hr_contract_template WHERE kind = $1 AND language = $2",
      [kind, language],
    );
    return rows[0] || null;
  },

  /** Every customised template, with who last changed it. */
  async listTemplates(client) {
    const { rows } = await client.query(
      `SELECT t.kind, t.language, t.version, t.updated_at, u.full_name AS updated_by_name
         FROM hr_contract_template t
         LEFT JOIN app_user u ON u.user_id = t.updated_by
        ORDER BY t.kind, t.language`,
    );
    return rows;
  },

  /** Save a tenant's wording. The version counts saves, so a contract records which one it started from. */
  async saveTemplate(client, { kind, language, clauses, acceptance, userId }) {
    const { rows } = await client.query(
      `INSERT INTO hr_contract_template (kind, language, clauses, acceptance, updated_by)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (kind, language) DO UPDATE SET
         clauses = EXCLUDED.clauses, acceptance = EXCLUDED.acceptance,
         version = hr_contract_template.version + 1,
         updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [kind, language, JSON.stringify(clauses || []), acceptance ?? null, userId || null],
    );
    return rows[0];
  },

  /** Restore the standard: the tenant's copy is deleted, not blanked. */
  async deleteTemplate(client, { kind, language }) {
    const { rowCount } = await client.query(
      "DELETE FROM hr_contract_template WHERE kind = $1 AND language = $2",
      [kind, language],
    );
    return rowCount > 0;
  },

  /** The employee a contract belongs to, for the self-service routes. */
  async ownedBy(client, id, employeeId) {
    if (!employeeId) return null;
    const { rows } = await client.query(
      "SELECT * FROM hr_contract WHERE hr_contract_id = $1 AND employee_id = $2",
      [id, employeeId],
    );
    return rows[0] || null;
  },
};
