/**
 * The cash-request worksheet's line grid and its footer.
 *
 * ── WHAT MAKES THIS GRID DIFFERENT FROM THE COSTING'S ──────────────────────
 *
 * Four amounts, not one. A costing line answers "what will this cost";
 * a cash-request line answers "how much of that am I taking now, and how much
 * is left" — so every row carries its budget, what is already claimed against
 * it, what this request wants, and what remains. That last figure is the whole
 * point of the module and it has to be on the row, next to the input, not in a
 * panel somewhere the person editing the number will not look.
 *
 * Lines are TICKED, not deleted. The request is seeded with every claimable
 * budget line, and the ordinary act is to untick the ones this request is not
 * for — deleting them would lose the budget context and make adding one back a
 * hunt. An unticked line is simply not sent.
 *
 * ── WHAT THE CATALOGUE DECIDES ─────────────────────────────────────────────
 *
 * An imported line's identity belongs to the budget line: its description and
 * its charge are locked, because `costing_line_id` is what says they are the
 * same thing. Its AMOUNT stays editable — a partial claim is the normal case —
 * and so does its justification tick, which may be raised above the catalogue's
 * requirement but never lowered below it.
 */
import type * as React from "react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/tooltip";
import { money, num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useIsCompact } from "@/lib/use-media-query";
import {
  lineField,
  isOverBudget,
  lineAmount,
  lineClaim,
  lineRemainingAfter,
  type LineDraft,
  type RequestTotals,
} from "./cash-request-model";

/* ── The grid ──────────────────────────────────────────────────────────────── */

export function CashLineGrid({
  lines,
  currency,
  readOnly,
  onChange,
}: {
  lines: LineDraft[];
  currency: string;
  readOnly: boolean;
  onChange: (next: LineDraft[]) => void;
}) {
  const decimals = useDecimalsOf()(currency);
  const setLine = (i: number, patch: Partial<LineDraft>) =>
    onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  // A budgeted line shows its balance; a manual overhead line has none, so the
  // budget columns are omitted entirely rather than printed as dashes.
  const budgeted = lines.some((l) => l.remaining !== undefined);
  const compact = useIsCompact();

  // Each field once, for the row of the table and for the card of a phone.
  const figure = (v: number | undefined | null) => (v === undefined || v === null ? "—" : money(v, currency));
  const pick = (l: LineDraft, i: number) => (
    <Checkbox
      // Same trade `DataList` makes for its selection column: a visible label
      // would cost a column's width to say what the control already says, and
      // `tap-24` is the WCAG 2.2 §2.5.8 floor for a 16px box in a compact row.
      className="[&>button]:mt-0 [&>button]:tap-24"
      checked={l.picked}
      onCheckedChange={(v) => setLine(i, { picked: v === true })}
      label={<span className="sr-only">{lineField("Include this line in the request", l.label, i)}</span>}
    />
  );
  const charge = (l: LineDraft, i: number) => (
    <>
      {/* Locked to the budget line: `costing_line_id` is what says the claim
          and the budget are the same thing. */}
      {l.costing_line_id || readOnly ? (
        <span className="text-sm font-medium text-foreground">{l.label || "—"}</span>
      ) : (
        <Input
          value={l.label}
          onChange={(e) => setLine(i, { label: e.target.value })}
          placeholder={tr("What the money is for")}
          aria-label={lineField("Description", "", i)}
        />
      )}
      <div className="micro mt-0.5 flex flex-wrap items-center gap-1.5">
        {l.is_disbursement && <Pill tone="mute">{tr("Disbursement")}</Pill>}
        {l.costing_line_id && <Pill tone="blue">{tr("From the budget")}</Pill>}
        {isOverBudget(l, decimals) && <Pill tone="bad">{tr("Over budget")}</Pill>}
      </div>
    </>
  );
  const typed = (l: LineDraft, i: number, key: "qty" | "unit_cost", name: string) => (
    <Input
      type="number"
      min="0"
      step="0.01"
      className="num text-right"
      value={String(l[key])}
      onChange={(e) => setLine(i, { [key]: Number(e.target.value) })}
      aria-label={lineField(name, l.label, i)}
    />
  );
  const qty = (l: LineDraft, i: number) =>
    readOnly ? <span className="num">{num(l.qty)}</span> : typed(l, i, "qty", "Quantity");
  const unitCost = (l: LineDraft, i: number) =>
    readOnly ? <span className="num">{money(l.unit_cost, currency)}</span> : typed(l, i, "unit_cost", "Unit cost (TTC)");
  const asked = (l: LineDraft) => (
    <>
      {money(lineClaim(l, decimals), currency)}
      {l.vat_percent ? (
        <span className="micro block">{tv("net {{amount}}", { amount: money(lineAmount(l, decimals), currency) })}</span>
      ) : null}
    </>
  );
  const receipt = (l: LineDraft, i: number, words: React.ReactNode, className: string) => (
    <Checkbox
      className={`${className} [&>button]:mt-0 [&>button]:tap-24`}
      checked={l.justification_required}
      disabled={readOnly}
      onCheckedChange={(v) => setLine(i, { justification_required: v === true })}
      label={words ?? (
        <span className="sr-only">
          {tr("A receipt must come back for this line")} — {l.label || `${tr("line")} ${i + 1}`}
        </span>
      )}
    />
  );
  const keyOf = (l: LineDraft, i: number) => l.cash_request_line_id || l.costing_line_id || `new-${i}`;
  const leftTone = (l: LineDraft) => (isOverBudget(l, decimals) ? "font-medium text-[rgb(var(--bad))]" : "text-muted-foreground");

  // A phone has no room for nine columns: the boxes looked empty, and the
  // amounts and the receipt tick were off the right edge (31/12/2026).
  if (compact) {
    return (
      <ul className="divide-y divide-border">
        {lines.map((l, i) => {
          const fact = (name: string, value: React.ReactNode, tone = "text-muted-foreground") => (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="micro">{tr(name)}</dt>
              <dd className={`num text-right tabular-nums ${tone}`}>{value}</dd>
            </div>
          );
          return (
            <li key={keyOf(l, i)} className={`space-y-3 p-3 ${!l.picked ? "opacity-45" : ""}`}>
              <div className="flex items-start gap-3">
                {!readOnly && pick(l, i)}
                <div className="min-w-0 flex-1">{charge(l, i)}</div>
              </div>
              {!readOnly && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1"><p className="micro">{tr("Qty")}</p>{qty(l, i)}</div>
                  <div className="space-y-1"><p className="micro">{tr("Unit cost (TTC)")}</p>{unitCost(l, i)}</div>
                </div>
              )}
              <dl className="space-y-1 text-sm">
                {readOnly && fact("Qty", qty(l, i))}
                {readOnly && fact("Unit cost (TTC)", unitCost(l, i))}
                {budgeted && fact("Budget", figure(l.budget))}
                {budgeted && fact("Available", figure(l.remaining))}
                {fact("This request", asked(l), "font-medium text-foreground")}
                {budgeted && fact("Remaining", figure(lineRemainingAfter(l, decimals)), leftTone(l))}
              </dl>
              {receipt(l, i, <>{tr("A receipt must come back for this line")}</>, "")}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    // Whole at 1280 px and up, beside the cards: the budget is under what is left
    // of it, and the cells are close. Narrower than its boxes it scrolls, where the
    // description used to shrink to two letters and the quantity to nothing.
    <div className="overflow-x-auto">
      <Table className="min-w-[46rem] [&_td]:px-1.5 [&_th]:px-1.5">
        <THead>
          <TR>
            {!readOnly && <TH className="w-10" />}
            <TH className="min-w-[7.25rem]">{tr("Charge")}</TH>
            <TH className="min-w-[5.5rem] text-right">{tr("Qty")}</TH>
            <TH className="min-w-[8rem] whitespace-normal text-right">{tr("Unit cost (TTC)")}</TH>
            {budgeted && <TH className="text-right">{tr("Available")}</TH>}
            <TH className="whitespace-normal text-right">{tr("This request")}</TH>
            {budgeted && <TH className="text-right">{tr("Remaining")}</TH>}
            <TH className="w-16 !px-0 text-center">
              <Tooltip content={tr("A receipt must come back for this line")}>
                <span>{trc("Receipt", "proof")}</span>
              </Tooltip>
            </TH>
          </TR>
        </THead>
        <TBody>
          {lines.map((l, i) => (
            <TR key={keyOf(l, i)} className={!l.picked ? "opacity-45" : ""}>
              {!readOnly && <TD>{pick(l, i)}</TD>}
              <TD>{charge(l, i)}</TD>
              <TD className="text-right">{qty(l, i)}</TD>
              <TD className="text-right">{unitCost(l, i)}</TD>
              {budgeted && (
                <TD className="num whitespace-nowrap text-right text-muted-foreground">
                  {figure(l.remaining)}
                  {l.budget !== undefined && l.budget !== null && <span className="micro block">{tv("of {{amount}}", { amount: figure(l.budget) })}</span>}
                </TD>
              )}
              <TD className="num whitespace-nowrap text-right font-medium tabular-nums">{asked(l)}</TD>
              {budgeted && (
                <TD className={`num whitespace-nowrap text-right tabular-nums ${leftTone(l)}`}>{figure(lineRemainingAfter(l, decimals))}</TD>
              )}
              <TD className="text-center">{receipt(l, i, null, "justify-center")}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

/* ── The footer ────────────────────────────────────────────────────────────── */

/**
 * What this request adds up to, over the TICKED lines only. An unticked line is
 * not part of this request, so counting it would make the footer disagree with
 * what is about to be submitted.
 *
 * Subtotal and VAT appear only when there IS one. The amounts a cash request
 * claims are the costing's own TTC figures, so on every request raised since
 * that changed the VAT row is zero and the subtotal restates the total — three
 * rows saying one thing, which is how a reader learns to skip a footer. A
 * request approved before it still shows its breakdown, because that is what
 * was approved.
 */
export function CashTotalsFooter({
  totals: t,
  currency,
}: {
  totals: RequestTotals;
  currency: string;
}) {
  const row = (label: string, value: number, grand = false) => (
    <div className={`flex items-baseline justify-between ${grand ? "border-t border-border pt-2" : ""}`}>
      <span className={grand ? "text-sm font-medium text-foreground" : "micro"}>{label}</span>
      <span className={`num tabular-nums ${grand ? "text-lg font-semibold text-foreground" : "text-sm"}`}>
        {money(value, currency)}
      </span>
    </div>
  );
  return (
    <Panel title={tr("Amount Requested")}>
      <div className="space-y-2">
        {t.vat_total > 0 && row(tr("Subtotal"), t.subtotal)}
        {t.vat_total > 0 && row(tr("VAT"), t.vat_total)}
        {row(tr("TOTAL PAYABLE"), t.total_payable, true)}
      </div>
    </Panel>
  );
}
