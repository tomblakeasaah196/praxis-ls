/**
 * Shared helpers for the Finance screens.
 *
 * Extracted in Phase 3 when `features/finance/pages.tsx` was split one screen
 * per file. That file was 2,581 lines holding 34 components behind 4 exports,
 * with `useOptions`, a local `errMessage`, a local `money` and a local `cell`
 * all private to it — the audit's worst single instance of F7, and the reason
 * the Finance area could not share anything with Operations or Sales except by
 * copy.
 *
 * The local `errMessage` and `money` are already gone: they were folded into
 * `lib/use-resource.errMsg` and `lib/format.amount` during Phase 2 (F6), and
 * the consolidation kept Finance's better 422-`details` unpacking rather than
 * flattening to the lowest common version.
 */
import * as React from "react";
import type { Option } from "@/lib/finance-api";
import { tr } from "@/lib/i18n";
import { enumLabel } from "@/lib/format";
import { followSupplierVat, type SupplierVat } from "@/lib/supplier-vat";

/**
 * Load a set of select options once, when `enabled` flips true — i.e. when a
 * form opens rather than when its screen mounts.
 *
 * Deliberately NOT a `useQuery`: these loaders are `lib/finance-api` functions
 * that map an API list into `{value,label,extra}` for a `<Select>`, and half of
 * them read the SAME endpoints the surrounding screen already has cached. The
 * shim is here so the forms keep working unchanged; a form migrating to
 * `<Form>` + a shared schema (Phase 4) should take its options from `useList`
 * and drop this.
 */
export function useOptions(loader: () => Promise<Option[]>, enabled: boolean) {
  const [opts, setOpts] = React.useState<Option[]>([]);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    loader()
      .then((o) => live && setOpts(o))
      .catch(() => live && setErr("Couldn't load options."));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return { opts, err };
}

/**
 * The options, with the one already chosen added when the list does not hold
 * it: a list stops at its first page, and a choice it does not hold shows as an
 * empty field while the form keeps it.
 */
export const withChosen = (opts: Option[], chosen: Option | null) =>
  chosen && !opts.some((o) => o.id === chosen.id) ? [...opts, chosen] : opts;

/** "706100 · Sea freight income", when the option carries an account code. */
export function optionLabel(o: Option) {
  return o.extra ? `${o.extra} · ${o.label}` : o.label;
}

/** Where an invoice stands, as a person says it: its code would read "Posted locked". */
const INVOICE_STATUS: Record<string, string> = {
  DRAFT: "Draft",
  SUBMITTED_FOR_VALIDATION: "Waiting for approval",
  SUBMITTED_FOR_APPROVAL: "Waiting for approval",
  ISSUED_LOCKED: "Issued",
  APPROVED_LOCKED: "Approved",
  POSTED_LOCKED: "Posted",
  CANCELLED: "Cancelled",
  REVERSED: "Reversed",
};
export const invoiceStatus = (s: string) => tr(INVOICE_STATUS[s.toUpperCase()] ?? enumLabel(s));

/**
 * A document line under edit.
 *
 * Shared by the final-invoice forms and the credit-note forms because they post
 * the same shape — amounts are held as STRINGS while typing so a half-entered
 * "1200." is not coerced to a number mid-keystroke.
 */
export type InvLine = Partial<SupplierVat> & {
  dictionary_item_id: string;
  /** The UNIT price on an invoice line (qty × this is the extension); the
   *  amount itself on a credit-note line. */
  amount: string;
  /** Invoice lines: how many units. Absent/blank = 1. */
  qty?: string;
  /** Paid for the client, and billed at what it cost us. The charge says so
   *  (its row in the Financial Dictionary), never the person typing. */
  is_disbursement: boolean;
  label: string;
  /** Which container type this charge was for (0663). Empty for the great
   *  majority of lines, which have no equipment dimension at all. */
  container_type_ref_id?: string;
  /** Display snapshot of that type, so the row reads correctly without the
   *  form holding the container registry. */
  container_type_label?: string;
  /** 14130: the family this line prints under, when moved on this document.
   *  Read back and re-sent so a re-save does not strip it. */
  client_heading?: string | null;
  /** The VAT the client accepted on the quotation, kept the same way. Cleared
   *  when another charge is picked: that charge brings its own. */
  tax_code_id?: string | null;
};

/** What a line's supplier VAT is charged on: its quantity at its unit price. */
export const netOf = (l: InvLine) => ({ qty: l.qty ?? "1", unit_cost: l.amount });

/** An invoice's line once something on it has changed: the supplier's VAT follows its figures. */
export function editInvLine(l: InvLine, patch: Partial<InvLine>): InvLine {
  const next = { ...l, ...patch };
  return { ...next, ...followSupplierVat(next.is_disbursement ? next : {}, netOf(next)) };
}

export const blankInvLine = (): InvLine => ({
  dictionary_item_id: "",
  amount: "",
  is_disbursement: false,
  label: "",
});

/**
 * One pick of an equipment-varying charge becomes one line per container type.
 *
 * Amounts are deliberately NOT split across the new lines: an invoice line is a
 * sum, not a quantity × rate, so dividing one would be a guess dressed up as a
 * calculation. Each new line arrives with the original's amount and the operator
 * prices it — the point of the expansion is that the equipment is recorded, not
 * that the money is inferred. The charge picked says whether they are paid for
 * the client.
 */
export function expandInvLines(
  lines: InvLine[],
  at: number,
  id: string,
  label: string,
  picks: { container_type_ref_id: string; label: string }[],
  isDisbursement: boolean,
): InvLine[] {
  if (!picks.length) return lines;
  const base = editInvLine(lines[at], { is_disbursement: isDisbursement });
  const made: InvLine[] = picks.map((p) => ({
    ...base,
    dictionary_item_id: id,
    label,
    container_type_ref_id: p.container_type_ref_id,
    container_type_label: p.label,
  }));
  return [...lines.slice(0, at), ...made, ...lines.slice(at + 1)];
}
