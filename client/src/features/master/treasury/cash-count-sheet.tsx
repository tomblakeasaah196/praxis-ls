/**
 * Petty-cash count sheet — reconciliation for the accounts nobody issues a
 * statement for.
 *
 * A bank tells you what it holds. Nobody tells you what is in the tin, so the
 * external truth has to be manufactured: someone opens the box, counts it, and
 * puts their name to the number. This screen is that act.
 *
 * WHY A DENOMINATION GRID AND NOT A TOTAL BOX. Because a total is an assertion
 * and a breakdown is evidence. "There is 155,000 in the drawer" cannot be
 * checked by anyone who was not standing there; "fourteen 10,000 notes, three
 * 5,000s" can be re-performed tomorrow, and a recount either reproduces the
 * tally or does not. It is also harder to write down a number you wish were
 * true when you have to say which notes make it up.
 *
 * The total is COMPUTED from the grid and is not typable. That is deliberate
 * and matches the server, which rejects a sheet whose stated total disagrees
 * with its own denominations: a count sheet whose arithmetic is done by the
 * person being counted is not a control.
 *
 * TF-02 (15/12/2026): the witness is a PERSON picked by name, not a database
 * id typed by hand, and never the custodian (the server's CHECK refuses that
 * too: a witness to your own count is no witness). A-06 / TF-08: no dashes,
 * and the explanations sit behind the ⓘ.
 */
import * as React from "react";
import { tr, tv, trc } from "@/lib/i18n";
import { InfoHint } from "@/components/ui/info-hint";
import { SearchSelect } from "@/components/ui/search-select";
import { cell } from "@/lib/format";
import type { Row } from "@/lib/use-resource";
import { Pill, type Tone } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import { money, dateFmt } from "@/lib/format";
import * as recon from "@/lib/reconciliation-api";
import { sendSigning } from "@/lib/signing-proof";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { usePrompt } from "@/components/ui/use-prompt";
import { useReconCan } from "./recon-access";
import { AccessLink } from "@/components/ui/access-link";

/**
 * BEAC notes and coins, largest first.
 *
 * Denomination grids configured per currency. Defaults to CEMAC / BEAC (XAF).
 */
const CURRENCY_DENOMINATIONS: Record<string, number[]> = {
  XAF: [10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5, 2, 1],
  XOF: [10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5],
  EUR: [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01],
  USD: [100, 50, 20, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.01],
};
const DEFAULT_DENOMINATIONS = [10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5];

function getDenominationsForCurrency(curr: string): number[] {
  const upper = (curr || "").toUpperCase();
  return CURRENCY_DENOMINATIONS[upper] || DEFAULT_DENOMINATIONS;
}

const num = (v: unknown) => Number(v ?? 0);

/** A cash count's status in words, never the stored code. */
const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  ATTESTED: "Attested",
  APPROVED_LOCKED: "Approved",
  CANCELLED: "Cancelled",
};

const userText = (u: Row) => cell(u.full_name ?? u.name ?? u.email ?? u.user_id);

export function CashCountSheet({
  accountId, currency, floatLimit, custodianUserId = null,
}: {
  accountId: string;
  currency: string;
  /** From treasury_account.float_limit — the ceiling this float is meant to stay under. */
  floatLimit?: number | null;
  /** The custodian, who cannot witness their own count. */
  custodianUserId?: string | null;
}) {
  const [counts, setCounts] = React.useState<Record<number, string>>({});
  const [history, setHistory] = React.useState<recon.CashCount[] | null>(null);
  const [reason, setReason] = React.useState("");
  const [witnessUserId, setWitnessUserId] = React.useState("");
  const [witnessName, setWitnessName] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [prompt, promptDialog] = usePrompt();
  const [confirmSign, signUi] = useSigningProof();
  // MOD-83: recording a count is `create`; attesting and cancelling are `edit`;
  // approving is `approve`. Issuing the sheet only renders the record (`view`).
  const can = useReconCan();
  const canCreate = can("create");
  const canEdit = can("edit");
  const canApprove = can("approve");

  const activeDenominations = React.useMemo(() => getDenominationsForCurrency(currency), [currency]);

  /** DRAFT only offers Attest and Cancel (`edit`); the rest always carry Issue sheet. */
  const hasRowActions = (row: recon.CashCount) =>
    row.status === "DRAFT" ? canEdit : row.status === "ATTESTED" || row.status === "APPROVED_LOCKED";

  const load = React.useCallback(async () => {
    try {
      setHistory(await recon.listCashCounts(accountId));
    } catch (e) {
      setError(errMsg(e));
    }
  }, [accountId]);

  React.useEffect(() => { void load(); }, [load]);

  const denominations = activeDenominations
    .map((note) => ({ note, qty: Math.max(0, Math.floor(Number(counts[note] || 0))) }))
    .filter((d) => Number.isFinite(d.qty));

  const countedTotal = denominations.reduce((sum, d) => sum + d.note * d.qty, 0);
  const anyCounted = denominations.some((d) => d.qty > 0);
  const overFloat = floatLimit != null && countedTotal > Number(floatLimit);

  // The most recent count carries the ledger balance the server computed, which
  // is what a new count will be measured against. Shown so the person counting
  // knows what the books expect BEFORE they finish — hiding it would be worse
  // (it invites a count that quietly matches) but so would making them find it.
  const latest = history && history.length ? history[0] : null;

  const save = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const row = await recon.recordCashCount({
        treasury_account_id: accountId,
        denominations: denominations.filter((d) => d.qty > 0),
        witness_user_id: witnessUserId || null,
        variance_reason: reason || null,
      });
      const diff = num(row.difference);
      setNotice(
        diff === 0
          ? tr("Count recorded and it agrees with the ledger.")
          : diff > 0
            ? tv("Count recorded. Over by {{amount}}. The custodian explains the difference before attesting.", { amount: money(diff, currency) })
            : tv("Count recorded. Short by {{amount}}. The custodian explains the difference before attesting.", { amount: money(-diff, currency) }),
      );
      setCounts({});
      setReason("");
      setWitnessUserId("");
      setWitnessName(null);
      await load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  /** `null` from `fn`: they backed out of confirming it, and nothing was done. */
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      if ((await fn()) === null) return;
      setNotice(ok);
      await load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {canCreate && (
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-medium">{tr("Count the Cash")}</h3>
          <InfoHint label={tr("About counting the cash")}>
            {tr("Nobody issues a statement for petty cash, so the count is the external truth. Enter the notes and coins you can see; the total is worked out from them.")}
          </InfoHint>
        </div>

        {latest && (
          <p className="micro text-muted-foreground">
            {tv("Last counted {{date}} · ledger balance then {{amount}}", { date: dateFmt(latest.counted_on), amount: money(num(latest.ledger_balance), currency) })}
          </p>
        )}

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-3 py-2 text-right font-medium">{tr("Denomination")}</th>
                <th className="px-3 py-2 text-right font-medium">{tr("Quantity")}</th>
                <th className="px-3 py-2 text-right font-medium">{tr("Amount")}</th>
              </tr>
            </thead>
            <tbody>
              {activeDenominations.map((note) => {
                const qty = Math.max(0, Math.floor(Number(counts[note] || 0)));
                return (
                  <tr key={note} className="border-t">
                    <td className="px-3 py-1 text-right tabular-nums">{money(note, currency)}</td>
                    <td className="px-3 py-1 text-right">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        aria-label={tv("Quantity of {{note}}", { note: money(note, currency) })}
                        value={counts[note] ?? ""}
                        onChange={(e) => setCounts({ ...counts, [note]: e.target.value })}
                        className="w-24 rounded-md border bg-background px-2 py-1 text-right text-sm text-foreground"
                      />
                    </td>
                    <td className="px-3 py-1 text-right tabular-nums text-muted-foreground">
                      {qty > 0 ? money(note * qty, currency) : ""}
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t bg-muted/30">
                <td className="px-3 py-2 text-right font-medium" colSpan={2}>{tr("Counted Total")}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{money(countedTotal, currency)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {overFloat && (
          <Callout tone="warn" title={tr("Over the float limit")}>
            {tv("The float limit is {{limit}}. Bank the excess or have the limit raised.", { limit: money(Number(floatLimit), currency) })}
          </Callout>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div className="flex items-center gap-1.5">
              <label className="micro text-muted-foreground" htmlFor="cash-witness">
                {tr("Witness")}
              </label>
              <InfoHint label={tr("About the witness")}>
                {tr("Optional. Someone other than the custodian who watched the count.")}
              </InfoHint>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <div className="flex-1">
                <SearchSelect
                  id="cash-witness"
                  path="/users"
                  label={tr("Witness")}
                  value={witnessName}
                  placeholder={tr("Search people…")}
                  getLabel={userText}
                  getKey={(u) => String(u.user_id)}
                  filter={(u) => String(u.user_id) !== String(custodianUserId ?? "")}
                  onSelect={(u) => {
                    setWitnessUserId(String(u.user_id));
                    setWitnessName(userText(u));
                  }}
                />
              </div>
              {witnessUserId && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setWitnessUserId("");
                    setWitnessName(null);
                  }}
                >
                  {tr("Clear")}
                </Button>
              )}
            </div>
          </div>
          <div>
            <label className="micro text-muted-foreground" htmlFor="cash-variance">
              {tr("Explanation, if the count will not agree with the books")}
            </label>
            <textarea
              id="cash-variance"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={tr("For example: 5,000 advanced to the driver, receipt not yet filed")}
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground"
            />
          </div>
        </div>

        {error && <ErrorState message={error} />}
        {notice && <Callout tone="ok">{notice}</Callout>}

        <Button onClick={save} disabled={busy || !anyCounted}>
          {busy ? tr("Saving…") : tr("Record This Count")}
        </Button>
      </section>
      )}

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-medium">{tr("Counts")}</h3>
          <InfoHint label={tr("About attesting a count")}>
            {tr("Attesting is the custodian saying the money was there. A count that disagrees with the books cannot be attested until the difference is explained.")}
          </InfoHint>
        </div>
        {history === null ? (
          <LoadingRow />
        ) : history.length === 0 ? (
          <EmptyState
            title={tr("No counts recorded yet")}
            hint={canCreate ? tr("The first count establishes what the drawer actually holds against what the books say.") : undefined}
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{tr("Date")}</th>
                  <th className="px-3 py-2 text-right font-medium">{trc("Counted", "amount")}</th>
                  <th className="px-3 py-2 text-right font-medium">{trc("Ledger", "balance")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("Difference")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Status")}</th>
                  {history.some(hasRowActions) && (
                    <th className="px-3 py-2 text-right font-medium">{tr("Actions")}</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {history.map((row) => {
                  const diff = num(row.difference);
                  const tone: Tone =
                    row.status === "APPROVED_LOCKED" ? "ok" :
                    row.status === "ATTESTED" ? "blue" :
                    row.status === "CANCELLED" ? "mute" : "warn";
                  return (
                    <tr key={row.cash_count_id} className="border-t">
                      <td className="px-3 py-1.5 whitespace-nowrap">{dateFmt(row.counted_on)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{money(num(row.counted_total), row.currency)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{money(num(row.ledger_balance), row.currency)}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums ${diff === 0 ? "" : "text-bad"}`}>
                        {money(diff, row.currency)}
                      </td>
                      <td className="px-3 py-1.5">
                        <Pill tone={tone}>{tr(STATUS_LABEL[row.status] || "Draft")}</Pill>
                        {row.over_float_limit && <span className="micro ml-2 text-muted-foreground">{tr("Over the float limit")}</span>}
                        {row.adjustment_entry_id && (
                          <span className="micro ml-2 text-primary-ink font-medium">
                            {tr("Surplus posted")}
                          </span>
                        )}
                        {/* A shortfall leaves through a payment request, recorded
                            after the fact on approval (15550, one exit). */}
                        {row.shortfall_request_id && (
                          <AccessLink
                            to={`/payments/requests/${row.shortfall_request_id}`}
                            className="micro ml-2 font-medium text-primary-ink hover:underline"
                          >
                            {tr("Shortfall Payment Request")}
                          </AccessLink>
                        )}
                      </td>
                      {history.some(hasRowActions) && (
                      <td className="px-3 py-1.5 text-right">
                        {hasRowActions(row) && (
                        <div className="flex items-center justify-end gap-1.5">
                          {row.status === "DRAFT" && canEdit && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => void act(
                                  () => recon.attestCashCount(row.cash_count_id, row.variance_reason || reason || undefined),
                                  tr("Count attested."),
                                )}
                              >
                                {tr("Attest")}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={async () => {
                                  const cancelReason = await prompt({
                                    title: tr("Cancel Cash Count"),
                                    label: tr("Reason for Cancelling Count"),
                                    description: tr("Cancelling lets the count be taken again."),
                                    placeholder: tr("For example: difference explained, recount requested"),
                                  });
                                  if (cancelReason !== null) {
                                    void act(
                                      () => recon.cancelCashCount(row.cash_count_id, cancelReason || undefined),
                                      tr("Count cancelled."),
                                    );
                                  }
                                }}
                              >
                                {tr("Cancel")}
                              </Button>
                            </>
                          )}
                          {row.status === "ATTESTED" && (
                            <>
                              {canApprove && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => void act(
                                  () => sendSigning((proof) => recon.approveCashCount(row.cash_count_id, proof), confirmSign),
                                  tr("Cash count approved and locked."),
                                )}
                              >
                                {tr("Approve")}
                              </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => void act(
                                  () => recon.renderCashCountDocument(row.cash_count_id),
                                  tr("Count sheet issued and filed in the vault."),
                                )}
                              >
                                {tr("Issue Sheet")}
                              </Button>
                              {canEdit && (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={async () => {
                                  const cancelReason = await prompt({
                                    title: tr("Cancel Cash Count"),
                                    label: tr("Reason for Cancelling Count"),
                                    description: tr("Cancelling lets the count be taken again."),
                                    placeholder: tr("For example: difference explained, recount requested"),
                                  });
                                  if (cancelReason !== null) {
                                    void act(
                                      () => recon.cancelCashCount(row.cash_count_id, cancelReason || undefined),
                                      tr("Count cancelled."),
                                    );
                                  }
                                }}
                              >
                                {tr("Cancel")}
                              </Button>
                              )}
                            </>
                          )}
                          {row.status === "APPROVED_LOCKED" && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => void act(
                                () => recon.renderCashCountDocument(row.cash_count_id),
                                tr("Count sheet issued and filed in the vault."),
                              )}
                            >
                              {tr("Issue Sheet")}
                            </Button>
                          )}
                        </div>
                        )}
                      </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {promptDialog}
      {signUi}
    </div>
  );
}
