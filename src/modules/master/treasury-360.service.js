/**
 * Treasury account dossier (MOD-09).
 *
 * One call returns everything /master/treasury-accounts/:id renders: the
 * account (joined with its category and its CoA leaf), a KPI band with the
 * live balance and last debit/credit + this-month-vs-last, the last N
 * journal lines that hit its CoA leaf, a 12-month movement series, the
 * custodian card for petty cash, sub-account information (a treasury account
 * OWNS ONE leaf, not many, so this is the leaf's own record plus any drilled
 * children a treasurer added by hand under the same code), a documents stub,
 * and a timeline of audit-log events keyed on this account.
 *
 * Modelled on entity-360.service.js — same top-level `dossier(c, id)` shape,
 * so the frontend can reuse the same fetch/render loop pattern.
 *
 * READ-ONLY. Everything here computes from journal_line + treasury_account +
 * audit_log; it never writes. Actions (record deposit, transfer, verify) go
 * through the treasury_account service.
 */
"use strict";
const { page, TOTAL_COL, splitTotal } = require("../../shared/db/query-helpers");
const { identityPrefix } = require("../../shared/db/identity-schema");
const companyLetter = require("../../services/documents/company-letter");
const { overdraftLimits } = require("../../shared/finance/overdraft-limit");
// treasury_account.repo is loaded lazily from load() so that the require graph
// stays a DAG (this file lives in master/, its consumer is treasury_account/
// two levels down, and pre-loading would circle).

/** Return the raw balance metrics: all-time, MTD, and YTD in one query (Audit #17). */
async function _balances(client, accountCode, mtdDate, ytdDate) {
  const { rows } = await client.query(
    "SELECT COALESCE(SUM(jl.debit),0)::numeric AS debit_all, " +
    "       COALESCE(SUM(jl.credit),0)::numeric AS credit_all, " +
    "       COALESCE(SUM(CASE WHEN je.entry_date >= $2 THEN jl.debit ELSE 0 END),0)::numeric AS debit_mtd, " +
    "       COALESCE(SUM(CASE WHEN je.entry_date >= $2 THEN jl.credit ELSE 0 END),0)::numeric AS credit_mtd, " +
    "       COALESCE(SUM(CASE WHEN je.entry_date >= $3 THEN jl.debit ELSE 0 END),0)::numeric AS debit_ytd, " +
    "       COALESCE(SUM(CASE WHEN je.entry_date >= $3 THEN jl.credit ELSE 0 END),0)::numeric AS credit_ytd " +
    "  FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id " +
    " WHERE jl.account_code = $1 AND je.status = 'validated'",
    [accountCode, mtdDate, ytdDate],
  );
  const r = rows[0] || {};
  return {
    all: { debit: Number(r.debit_all || 0), credit: Number(r.credit_all || 0) },
    mtd: { debit: Number(r.debit_mtd || 0), credit: Number(r.credit_mtd || 0) },
    ytd: { debit: Number(r.debit_ytd || 0), credit: Number(r.credit_ytd || 0) },
  };
}



/**
 * Where "This month" and "This year" start. One function for the tiles' sums
 * (`load`) and for the lines behind them (`movementLines`), so a drill-in opened on the
 * 1st of the month cannot list a different month from the one its tile added.
 *
 * Written from the calendar fields, not via `toISOString()`. The inline version
 * this replaced built LOCAL midnight on the 1st and then printed it in UTC — on
 * a server east of Greenwich (Douala is UTC+1) that is 23:00 the day before, so
 * "this month" quietly began on the last day of the previous one.
 */
function periodStarts(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  // An ISO day for a SQL parameter — never displayed.
  return { mtd: `${y}-${m}-01`, ytd: `${y}-01-01` };
}

/**
 * One page of the ledger lines behind a movement tile, and the true total.
 *
 * The filter is `_balances`' filter, nothing added: this account's CoA leaf,
 * validated entries only. `side` keeps the lines that carry that side (the
 * Debits tile sums `debit` over every line, and a line with a zero debit adds
 * nothing to it); `period` starts where the tile's MTD / YTD sum starts. So the
 * rows listed are exactly the rows the figure was added up from.
 *
 * null when the account does not exist. An account with no CoA leaf has posted
 * nothing, and says so as an empty page rather than an error.
 */
async function movementLines(client, { id, side = null, period = "all", q = {} }) {
  const accRepo = require("./treasury_account/treasury_account.repo");
  const acc = await accRepo.getWithCategory(client, id);
  if (!acc) return null;
  if (!acc.coa_code) return { rows: [], total: 0 };
  const { limit, offset } = page(q);
  const starts = periodStarts();
  const from = period === "mtd" ? starts.mtd : period === "ytd" ? starts.ytd : null;
  const { rows } = await client.query(
    "SELECT jl.line_id, jl.entry_id, jl.debit, jl.credit, jl.currency, jl.dossier_id, " +
    "       je.entry_date, je.entry_no, je.description, je.source_doc_ref, " +
    "       j.code AS journal_code, d.ref AS dossier_ref, " + TOTAL_COL + " " +
    "  FROM journal_line jl " +
    "  JOIN journal_entry je ON je.entry_id = jl.entry_id " +
    "  JOIN journal j ON j.journal_id = je.journal_id " +
    "  LEFT JOIN dossier_visible d ON d.dossier_id = jl.dossier_id " +
    " WHERE jl.account_code = $1 AND je.status = 'validated' " +
    "   AND ($2::text IS NULL OR ($2::text = 'debit' AND jl.debit > 0) OR ($2::text = 'credit' AND jl.credit > 0)) " +
    "   AND ($3::date IS NULL OR je.entry_date >= $3::date) " +
    " ORDER BY je.entry_date DESC, je.entry_no DESC, jl.line_id " +
    " LIMIT $4 OFFSET $5",
    [acc.coa_code, side, from, limit, offset],
  );
  return splitTotal(rows);
}

/** Recent journal lines that hit this account with reversal links (Audit #5, #16). */
async function _recentLines(client, accountCode, limit = 50) {
  const { rows } = await client.query(
    "SELECT jl.line_id, jl.entry_id, jl.debit, jl.credit, jl.currency, jl.dossier_id, " +
    "       je.entry_date, je.entry_no, je.description, je.source_doc_ref, je.status, " +
    "       je.corrects_entry_id, " +
    "       rev.entry_no AS reversed_by_entry_no, rev.entry_id AS reversed_by_entry_id, " +
    "       orig.entry_no AS reverses_entry_no, " +
    "       j.code AS journal_code " +
    "  FROM journal_line jl " +
    "  JOIN journal_entry je ON je.entry_id = jl.entry_id " +
    "  JOIN journal j ON j.journal_id = je.journal_id " +
    "  LEFT JOIN journal_entry rev ON rev.corrects_entry_id = je.entry_id AND rev.status = 'validated' " +
    "  LEFT JOIN journal_entry orig ON orig.entry_id = je.corrects_entry_id " +
    " WHERE jl.account_code = $1 " +
    " ORDER BY je.entry_date DESC, je.entry_no DESC " +
    " LIMIT $2",
    [accountCode, Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200)],
  );
  return rows;
}

/** The single most recent debit and credit on this account. Filtered to validated status (Audit #16). */
async function _lastMovements(client, accountCode) {
  const { rows } = await client.query(
    "(SELECT jl.debit AS amount, je.entry_date, je.description, je.entry_no, j.code AS journal_code, 'D' AS side " +
    "   FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id " +
    "   JOIN journal j ON j.journal_id = je.journal_id " +
    "  WHERE jl.account_code = $1 AND jl.debit > 0 AND je.status = 'validated' " +
    "  ORDER BY je.entry_date DESC, je.entry_no DESC LIMIT 1) " +
    "UNION ALL " +
    "(SELECT jl.credit AS amount, je.entry_date, je.description, je.entry_no, j.code AS journal_code, 'C' AS side " +
    "   FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id " +
    "   JOIN journal j ON j.journal_id = je.journal_id " +
    "  WHERE jl.account_code = $1 AND jl.credit > 0 AND je.status = 'validated' " +
    "  ORDER BY je.entry_date DESC, je.entry_no DESC LIMIT 1)",
    [accountCode],
  );
  const deb = rows.find((r) => r.side === "D") || null;
  const cr = rows.find((r) => r.side === "C") || null;
  return { last_debit: deb, last_credit: cr };
}

/** Unreconciled count: unmatched statement lines + open reconciliations (Audit #14). */
async function _unreconciledCount(client, accountId) {
  try {
    const { rows: lines } = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM bank_statement_line WHERE treasury_account_id = $1 AND match_status = 'UNMATCHED'",
      [accountId],
    );
    const { rows: recons } = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM reconciliation WHERE treasury_account_id = $1 AND status <> 'APPROVED_LOCKED'",
      [accountId],
    );
    return Number(lines[0]?.cnt || 0) + Number(recons[0]?.cnt || 0);
  } catch {
    return 0;
  }
}

/** 12-month movement series (calendar month, per side). */
async function _monthlySeries(client, accountCode) {
  const { rows } = await client.query(
    "SELECT to_char(date_trunc('month', je.entry_date), 'YYYY-MM') AS period_code, " +
    "       COALESCE(SUM(jl.debit),0)::numeric  AS debit_sum, " +
    "       COALESCE(SUM(jl.credit),0)::numeric AS credit_sum " +
    "  FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id " +
    " WHERE jl.account_code = $1 AND je.status = 'validated' " +
    "   AND je.entry_date >= (CURRENT_DATE - INTERVAL '12 months') " +
    " GROUP BY 1 ORDER BY 1",
    [accountCode],
  );
  return rows.map((r) => ({
    period_code: r.period_code,
    debit: Number(r.debit_sum),
    credit: Number(r.credit_sum),
    net: Number(r.debit_sum) - Number(r.credit_sum),
  }));
}

/** The custodian card for petty cash: who holds it, and how to reach them. */
async function _custodian(client, userId) {
  if (!userId) return null;
  const { rows } = await client.query(
    "SELECT user_id, full_name, email, whatsapp_number AS phone, (behind_wall OR (status = 'ACTIVE' AND archived_at IS NULL)) AS is_active " +
    `  FROM ${await identityPrefix(client)}person_seen WHERE user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

/** The verifier stamp — same shape as the custodian card. */
async function _verifier(client, userId) {
  if (!userId) return null;
  const { rows } = await client.query(
    `SELECT user_id, full_name, email FROM ${await identityPrefix(client)}person_seen WHERE user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

/** The CoA leaf record — includes label_fr, is_active, is_postable so the
 *  Sub-accounts tab can show it. */
async function _leaf(client, code) {
  if (!code) return null;
  const { rows } = await client.query(
    "SELECT code, parent_code, label_fr, label_en, class, is_postable, is_active, entity_id " +
    "  FROM chart_of_accounts WHERE code = $1",
    [code],
  );
  return rows[0] || null;
}

/**
 * Audit entries scoped to this treasury account, from `immutable_ledger`.
 *
 * THIS QUERIED `audit_log`, WHICH HAS NEVER EXISTED — no tenant migration has
 * ever created it. And because `load()` awaits this unconditionally while ONE
 * 360 call feeds every tab, `relation "audit_log" does not exist` 500'd the
 * entire dossier for every treasury account, every time.
 *
 * `immutable_ledger` (0130) is what `audit_log` was meant to be, and the match
 * is near-exact — which is the evidence that this is the right table rather
 * than a convenient one:
 *
 *   audit_log (never built)   immutable_ledger (real)
 *   ───────────────────────   ────────────────────────
 *   audit_id                  ledger_id
 *   action                    action            ← same name, same meaning
 *   actor_user_id             actor_user_id     ← same
 *   before_snapshot           before_json
 *   after_snapshot            after_json
 *   occurred_at               created_at
 *   entity_ref                entity_ref        ← same, and INDEXED
 *
 * NOT `event_log`, which was the first choice and the wrong one. Both tables
 * carry `entity_ref` and both are written on every treasury mutation, but
 * `event_log` is the workflow/notification stream — `event_type_key`, no
 * before/after — whereas `audit()` in emit.js writes the actual audit trail
 * here, with `before`/`after` payloads. `treasury_account.service.js` calls
 * BOTH; the
 * one this tab means by "every change to this account" is the ledger.
 *
 * `ix_ledger_entity` indexes `entity_ref`, and `trg_ledger_ro` forbids UPDATE
 * and DELETE — so this is append-only history, which is what a timeline wants.
 *
 * Aliased to the shape the client already reads (`client/src/lib/treasury-api.ts`),
 * so nothing downstream changes.
 */
async function _timeline(client, id, limit = 25) {
  const { rows } = await client.query(
    "SELECT il.ledger_id AS audit_id, il.action, il.actor_user_id, " +
    "       COALESCE(u.full_name, u.email, CASE WHEN il.behind_wall THEN il.actor_name_snapshot END, 'System') AS actor_name, u.email AS actor_email, " +
    "       il.before_json AS before_snapshot, il.after_json AS after_snapshot, " +
    "       il.created_at AS occurred_at " +
    "  FROM ledger_seen il " +
    "  LEFT JOIN person_seen u ON u.user_id = il.actor_user_id " +
    " WHERE il.entity_ref = $1 " +
    " ORDER BY il.created_at DESC LIMIT $2",
    ["treasury_account:" + id, Math.min(Math.max(parseInt(limit, 10) || 25, 1), 200)],
  );
  return rows;
}

/**
 * Return the account (joined with category and leaf) plus every rollup the
 * dossier page renders.
 */
async function load(client, { id, viewer = null }) {
  const accRepo = require("./treasury_account/treasury_account.repo");
  const acc = await accRepo.getWithCategory(client, id);
  if (!acc) return null;

  const code = acc.coa_code;

  const { mtd: mtdDate, ytd: ytdDate } = periodStarts();

  // Consolidated balances in one query (Audit #17)
  const balances = code ? await _balances(client, code, mtdDate, ytdDate) : {
    all: { debit: 0, credit: 0 },
    mtd: { debit: 0, credit: 0 },
    ytd: { debit: 0, credit: 0 },
  };

  const lastMovements = code ? await _lastMovements(client, code) : { last_debit: null, last_credit: null };
  const monthly = code ? await _monthlySeries(client, code) : [];
  const recentLines = code ? await _recentLines(client, code, 50) : [];
  const leaf = code ? await _leaf(client, code) : null;
  const custodian = await _custodian(client, acc.custodian_user_id);
  const verifier = await _verifier(client, acc.verified_by);
  const documents = withRenewal(await accRepo.listDocuments(client, id));
  const signatories = await accRepo.listSignatories(client, id);
  const timeline = await _timeline(client, id, 25);
  const unreconciledCount = await _unreconciledCount(client, id);

  const opening = Number(acc.opening_balance || 0);
  const posted = balances.all.debit - balances.all.credit;
  const balance = opening + posted;

  return {
    account: acc,
    category: acc.category_id ? {
      treasury_category_id: acc.category_id,
      code: acc.category_code,
      label: acc.category_label,
      requires_custodian: acc.category_requires_custodian,
      is_bank_identity: acc.category_is_bank_identity,
      is_momo_identity: acc.category_is_momo_identity,
      coa_parent_code: acc.category_coa_parent_code,
    } : null,
    coa_leaf: leaf,
    custodian, verifier,
    kpis: {
      opening_balance: opening,
      posted_net: posted,
      balance,
      currency: acc.currency,
      debit_total: balances.all.debit,
      credit_total: balances.all.credit,
      mtd: { debit: balances.mtd.debit, credit: balances.mtd.credit, net: balances.mtd.debit - balances.mtd.credit },
      ytd: { debit: balances.ytd.debit, credit: balances.ytd.credit, net: balances.ytd.debit - balances.ytd.credit },
      unreconciled_count: unreconciledCount,
    },
    last_debit: lastMovements.last_debit,
    last_credit: lastMovements.last_credit,
    monthly_series: monthly,
    recent_lines: recentLines,
    documents,
    // The letter to the bank that waits for its approver, or was refused last (SIG-08).
    letters: [...(await companyLetter.latest(client, "BANK_AUTHORISATION", "treasury_account_id", [id])).values()].filter((l) => l.status !== "APPROVED"),
    signatories,
    timeline,
    readiness: buildReadiness(acc, documents),
    // TD-02: what Verify would ask for, by the form's labels, so the 360 can
    // say it before anyone presses the button.
    verify_missing: require("./treasury_account/treasury_account.rules").verificationMissing(acc),
    // D2: what waits on the Treasury chain, and who decides it.
    pending_changes: await require("./_shared/change-request.service").pendingFor(client, {
      kind: "treasury_account", partyId: id, viewer,
    }),
  };
}

/**
 * The Treasury › Accounts position board (Transact restructure §7.1, TRX-61).
 *
 * READ-ONLY, and the same arithmetic as each account's 360 (`load`): the
 * ledger balance is the opening balance plus the validated lines on the
 * account's own leaf, summed by `_balances`. Nothing is stored beside the
 * ledger, so the board, the 360 and the trial balance cannot disagree.
 *
 * Per active account: its balance, its float limit (a cash box), and when it
 * was last reconciled with the gap left at that date. That is the latest
 * approved reconciliation against a statement, or for a cash box the latest
 * attested or approved count, whichever is later.
 *
 * Beside the accounts, the two class 5 holdings that are not an account
 * (OHADA_KB, §2.2 of the guide): cash handed to people as advances (581) and
 * money between two accounts (585). Both are still the company's cash.
 */
async function positions(client) {
  const { rows: accounts } = await client.query(
    "SELECT t.treasury_account_id, t.label, t.kind, t.coa_code, t.currency, " +
    "       t.opening_balance, t.float_limit, t.is_primary, t.bank_name, t.momo_network, " +
    "       c.label AS category_label, " +
    "       r.period_end AS reconciled_on, r.unexplained_difference AS reconciled_gap, " +
    "       cc.counted_on AS counted_on, cc.difference AS counted_gap " +
    "  FROM treasury_account t " +
    "  LEFT JOIN treasury_category c ON c.treasury_category_id = t.category_id " +
    "  LEFT JOIN LATERAL (SELECT period_end, unexplained_difference FROM reconciliation " +
    "                      WHERE treasury_account_id = t.treasury_account_id AND status = 'APPROVED_LOCKED' " +
    "                      ORDER BY period_end DESC LIMIT 1) r ON true " +
    "  LEFT JOIN LATERAL (SELECT counted_on, difference FROM cash_count " +
    "                      WHERE treasury_account_id = t.treasury_account_id AND status IN ('ATTESTED','APPROVED_LOCKED') " +
    "                      ORDER BY counted_on DESC LIMIT 1) cc ON true " +
    " WHERE t.is_active = true " +
    " ORDER BY t.kind, t.is_primary DESC, t.label",
  );
  const { mtd, ytd } = periodStarts();
  // What each account has on its way out and in (Treasury transfers, 15550).
  const transit = await require("../treasury/treasury_transfer/treasury_transfer.repo").inTransitByAccount(client);
  const overdrafts = await overdraftLimits(client);
  const out = [];
  for (const a of accounts) {
    const b = a.coa_code ? await _balances(client, a.coa_code, mtd, ytd) : null;
    const posted = b ? b.all.debit - b.all.credit : 0;
    const day = (d) => (d ? new Date(d).getTime() : -Infinity);
    const byCount = day(a.counted_on) > day(a.reconciled_on);
    out.push({
      treasury_account_id: a.treasury_account_id,
      label: a.label,
      kind: a.kind,
      category_label: a.category_label,
      coa_code: a.coa_code,
      currency: a.currency,
      bank_name: a.bank_name,
      momo_network: a.momo_network,
      is_primary: a.is_primary === true,
      float_limit: a.float_limit === null || a.float_limit === undefined ? null : Number(a.float_limit),
      balance: Number(a.opening_balance || 0) + posted,
      overdraft_limit: overdrafts.get(a.treasury_account_id) || 0,
      in_transit_out: (transit.get(a.treasury_account_id) || { out: 0 }).out,
      in_transit_in: (transit.get(a.treasury_account_id) || { in: 0 }).in,
      last_reconciled_on: byCount ? a.counted_on : a.reconciled_on || null,
      reconciled_gap: byCount
        ? Number(a.counted_gap || 0)
        : a.reconciled_on ? Number(a.reconciled_gap || 0) : null,
    });
  }
  const { rows: held } = await client.query(
    "SELECT COALESCE(SUM(CASE WHEN jl.account_code LIKE '581%' THEN jl.debit_base - jl.credit_base ELSE 0 END),0)::numeric AS advances, " +
    "       COALESCE(SUM(CASE WHEN jl.account_code LIKE '585%' THEN jl.debit_base - jl.credit_base ELSE 0 END),0)::numeric AS in_transit " +
    "  FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id " +
    " WHERE je.status = 'validated' AND (jl.account_code LIKE '581%' OR jl.account_code LIKE '585%')",
  );
  return {
    accounts: out,
    held_in_advances: Number(held[0]?.advances || 0),
    in_transit: Number(held[0]?.in_transit || 0),
  };
}

/**
 * Stamp each document with where its expiry sits — the same ladder the entity
 * register uses (corporate_entity.renewals: OK → APPROACHING → DUE → EXPIRED,
 * 60-day default lead). A bank mandate or signature card that lapses unnoticed
 * is a payment the bank refuses; the dossier and the list both read this.
 */
function withRenewal(docs = [], today = null) {
  const { stateOf, isoDate, DEFAULT_LEAD_DAYS } = require("./corporate_entity/corporate_entity.renewals");
  const on = today || new Date().toISOString().slice(0, 10);
  return (docs || []).map((d) => {
    const expires = isoDate(d.expiry_date);
    const { state, days_remaining } = stateOf(expires, on, DEFAULT_LEAD_DAYS);
    return { ...d, renewal_state: expires ? state : null, days_remaining };
  });
}

/**
 * A per-account readiness checklist, same idea as entity-360: an empty
 * account renders it as its empty state, and it explains what to do next
 * rather than showing "—".
 */
function buildReadiness(acc, docs = []) {
  const items = [];
  const push = (key, label, ok, hint) => items.push({ key, label, ok: ok === true, hint: hint || null });
  // Which identity this account carries: its category's flags, or its kind
  // when it has no category (TD-02, the same answer Verify uses).
  const need = require("./treasury_account/treasury_account.rules").identityOf(acc);

  push("label", "Label", !!acc.label);
  // D8: a category can be picked once, in Edit, on an account that has none.
  // Never asked for on an account that has one, which cannot change it.
  if (!acc.category_id) push("category", "Category", false, "Pick a category in Edit. It is set once and then fixed.");
  push("coa_code", "Ledger account", !!acc.coa_code);
  push("currency", "Currency", !!acc.currency);

  if (need.bank) {
    push("bank_name", "Bank Name", !!acc.bank_name);
    push("account_number", "Account Number", !!acc.account_number);
    push("iban", "IBAN", !!acc.iban, "Some banks give an account number without an IBAN");
    push("swift_bic", "SWIFT / BIC", !!acc.swift_bic);
    const hasRib = (docs || []).some(
      (d) => d.document_type === "BANK_RIB" && (!d.expiry_date || new Date(d.expiry_date) >= new Date())
    );
    push("bank_rib", "Bank RIB or attestation", hasRib, "Attach the bank's letter or RIB in Documents");
  }
  if (need.momo) {
    push("momo_number", "MoMo Number", !!acc.momo_number);
    push("momo_network", "MoMo Network", !!acc.momo_network);
  }
  if (need.custodian) {
    push("custodian", "Custodian", !!acc.custodian_user_id);
    push("float_limit", "Float Limit", acc.float_limit !== null && acc.float_limit !== undefined);
  }
  const lapsing = (docs || []).filter((d) => d.renewal_state === "EXPIRED" || d.renewal_state === "DUE");
  if ((docs || []).some((d) => d.expiry_date)) {
    push(
      "documents_current",
      "Documents in date",
      lapsing.length === 0,
      lapsing.length
        ? `Renew ${lapsing.map((d) => d.title).join(", ")} and attach the new copy in Documents`
        : null,
    );
  }
  // TD-05: an opening balance of 0 is a balance. What is missing is the date
  // it was taken on, which is what makes 0 a recorded figure.
  push(
    "opening_balance",
    "Opening balance recorded",
    acc.opening_date !== null && acc.opening_date !== undefined && acc.opening_date !== "",
    "Set the Opening Date in Edit. An opening balance of 0 is fine.",
  );
  push("verified", "Verified against the bank letter", acc.is_verified === true, "Check the details against the bank's letter, then Verify");

  const total = items.length;
  const done = items.filter((i) => i.ok).length;
  return { items, done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100) };
}

// `_timeline` is exported for tests only. It queried `audit_log` — a table no
// tenant migration has ever created — and because `load()` awaits it
// unconditionally and one 360 call feeds every tab, that 500'd the whole
// dossier for every treasury account. Reachable only through `load`, it could
// not be asserted without standing up the other nine sub-queries; exporting it
// is cheaper than leaving the regression untested.
module.exports = { load, positions, movementLines, periodStarts, buildReadiness, withRenewal, _timeline };
