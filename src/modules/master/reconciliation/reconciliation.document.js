/**
 * The two papers of a closed month, as their records say them: the bank
 * reconciliation and the cash count. The page, the signature over it and the
 * Library's copy all read this one (template.service `loadRecord`).
 */
"use strict";

const repo = require("./reconciliation.repo");

/** A person's name for a signature block, from a user id. Never fails the render. */
async function userName(client, userId) {
  if (!userId) return null;
  try {
    const { rows } = await client.query("SELECT full_name, email FROM person_seen WHERE user_id = $1", [userId]);
    return rows[0] ? (rows[0].full_name || rows[0].email) : null;
  } catch {
    /* @silent:parse — a signature block is presentation. A name we cannot look
       up prints blank; failing the whole document over it would be worse. */
    return null;
  }
}

/** The account as the paper names it. */
const accountOf = async (client, row) => (await repo.accountContext(client, row.treasury_account_id)) || {};

async function bankReconciliation(client, reconciliationId) {
  const row = await repo.getReconciliation(client, reconciliationId);
  if (!row) return null;
  const account = await accountOf(client, row);

  // The working papers behind the totals: the same query the screen uses, so
  // the document and the screen cannot disagree.
  const unmatchedLedger = await repo.unmatchedLedgerLines(client, {
    accountCode: account.coa_code, from: row.period_start, to: row.period_end,
  });
  const statementLines = row.statement_id ? await repo.listLines(client, { statementId: row.statement_id, limit: 5000 }) : [];
  const outstandingStatement = statementLines.filter(
    (l) => l.duplicate_of === null && (l.match_status === "UNMATCHED" || l.match_status === "SUGGESTED"),
  );

  const ledgerItem = (l) => ({
    date: l.entry_date,
    label: [l.journal_code && `${l.journal_code}-${l.entry_no}`, l.description || l.source_doc_ref].filter(Boolean).join(" · "),
    amount: Math.abs(Number(l.debit || 0) - Number(l.credit || 0)),
  });
  const stmtItem = (l) => ({
    date: l.booking_date,
    label: l.description || l.counterparty || l.external_ref || "",
    amount: Math.abs(Number(l.amount)),
  });

  return {
    entity_id: row.entity_id,
    data: {
      number: row.doc_number || null,
      status: row.status,
      currency: row.currency,
      account: account.label,
      account_code: account.coa_code,
      period_start: row.period_start,
      period_end: row.period_end,
      matched_count: row.matched_count,
      balances: {
        ledger_balance: row.ledger_balance,
        deposits_in_transit: row.deposits_in_transit,
        outstanding_payments: row.outstanding_payments,
        unrecorded_credits: row.unrecorded_credits,
        unrecorded_debits: row.unrecorded_debits,
        statement_balance: row.statement_balance,
        unexplained_difference: row.unexplained_difference,
      },
      outstanding: {
        deposits_in_transit: unmatchedLedger.filter((l) => Number(l.debit || 0) > 0).map(ledgerItem),
        outstanding_payments: unmatchedLedger.filter((l) => Number(l.credit || 0) > 0).map(ledgerItem),
        unrecorded_credits: outstandingStatement.filter((l) => Number(l.amount) > 0).map(stmtItem),
        unrecorded_debits: outstandingStatement.filter((l) => Number(l.amount) < 0).map(stmtItem),
      },
      prepared_by_name: await userName(client, row.prepared_by),
      prepared_at: row.prepared_at,
      approved_by_name: await userName(client, row.approved_by),
      approved_at: row.approved_at,
    },
  };
}

async function cashCount(client, cashCountId) {
  const row = await repo.getCashCount(client, cashCountId);
  if (!row) return null;
  const account = await accountOf(client, row);
  return {
    entity_id: row.entity_id,
    data: {
      number: row.doc_number || null,
      status: row.status,
      currency: row.currency,
      account: account.label,
      account_code: account.coa_code,
      counted_on: row.counted_on,
      attested_at: row.attested_at,
      denominations: Array.isArray(row.denominations) ? row.denominations : [],
      counted_total: row.counted_total,
      ledger_balance: row.ledger_balance,
      difference: row.difference,
      variance_reason: row.variance_reason,
      custodian_name: await userName(client, row.custodian_user_id),
      witness_name: await userName(client, row.witness_user_id),
      approved_by_name: await userName(client, row.approved_by),
      approved_at: row.approved_at,
    },
  };
}

module.exports = { bankReconciliation, cashCount };
