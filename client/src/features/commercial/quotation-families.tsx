/**
 * View by Family (launch review, QUO-01): the worksheet as one row a family,
 * opened on demand.
 *
 * A quotation is priced and read by family; its thirty lines are what the
 * families are made of. Each row says what the family costs, what it is sold at,
 * what is left, and how it prints. Opening one shows its lines, the very rows of
 * View by Line, so there is one way to edit a line and not two.
 *
 * The worksheet hands in what a row holds (`price`, `prints`, `body`): this file
 * only lays the rows out, as a table where the columns fit and as cards where
 * they do not.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { ChevronIcon } from "@/components/ui/icons";
import { headingLabel } from "@/lib/client-headings";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { amount } from "@/lib/format";
import { cn } from "@/lib/cn";
import { figuresOf, pct, type FamilyBlock, type Figures } from "./quotation-worksheet-model";

type Parts = {
  /** The family's price, or the box it is typed in. */
  price: (block: FamilyBlock, f: Figures) => React.ReactNode;
  /** How it prints. */
  prints: (block: FamilyBlock) => React.ReactNode;
  /** Why its price cannot stand, under its name. */
  note: (block: FamilyBlock) => React.ReactNode;
  /** Moving it up or down the page, once opened. */
  move: (block: FamilyBlock) => React.ReactNode;
  /** Its lines, once opened. */
  body: (block: FamilyBlock) => React.ReactNode;
};

export function FamilyRows({ blocks, currency, wide, open, onToggle, ...parts }: Parts & {
  blocks: FamilyBlock[];
  currency: string;
  wide: boolean;
  /** The keys of the families that are open. */
  open: ReadonlySet<string>;
  onToggle: (key: string) => void;
}) {
  const row = (b: FamilyBlock) => (
    <Row key={b.heading.key} block={b} currency={currency} wide={wide} open={open.has(b.heading.key)} onToggle={() => onToggle(b.heading.key)} {...parts} />
  );
  if (!wide) return <ul className="divide-y rounded-lg border">{blocks.map(row)}</ul>;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[46rem] text-sm">
        <thead className="bg-muted/40">
          <tr className="whitespace-nowrap text-xs text-muted-foreground">
            <th scope="col" className="px-3 py-1.5 text-left font-medium">{tr("Family")}</th>
            <th scope="col" className="w-32 px-2 py-1.5 text-right font-medium">{tr("Cost")}</th>
            <th scope="col" className="w-40 px-2 py-1.5 text-right font-medium">{`${tr("Price")} (${currency})`}</th>
            <th scope="col" className="w-32 px-2 py-1.5 text-right font-medium">{tr("Margin")}</th>
            <th scope="col" className="w-16 px-2 py-1.5 text-right font-medium">%</th>
            <th scope="col" className="w-40 px-3 py-1.5 text-left font-medium">{tr("Prints As")}</th>
          </tr>
        </thead>
        {blocks.map(row)}
      </table>
    </div>
  );
}

function Row({ block, currency, wide, open, onToggle, price, prints, note, move, body }: Parts & {
  block: FamilyBlock;
  currency: string;
  wide: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const id = React.useId();
  const decimals = useDecimalsOf()(currency);
  const name = headingLabel(block.heading);
  const f = figuresOf(block.rows.map((r) => r.line), decimals);
  const fig = (v: unknown) => amount(v, currency);
  const count = block.rows.length;
  const many = count === 1 ? tr("1 line") : tv("{{count}} lines", { count });
  const loss = f.margin < 0 ? "text-warn-ink" : "";
  const box = price(block, f);
  const toggle = (
    <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle} className={cn("flex min-w-0 items-center gap-2 text-left", wide ? "min-h-9" : "min-h-11 flex-1")}>
      <ChevronIcon className={cn("shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open ? "" : "-rotate-90")} />
      <span className="min-w-0">
        <span className="font-semibold text-foreground">{name}</span> <span className="whitespace-nowrap text-xs font-normal text-muted-foreground">{many}</span>
      </span>
    </button>
  );

  if (!wide)
    return (
      <li className="px-3 py-1.5 text-sm">
        <div className="flex items-center justify-between gap-3">
          {toggle}
          {box ? null : <span className="num whitespace-nowrap font-semibold">{fig(f.price)}</span>}
        </div>
        <p className="flex items-baseline justify-between gap-3 pb-1.5 pl-[1.375rem] text-xs text-muted-foreground">
          <span>
            {tr("Cost")} <span className="num">{fig(f.cost)}</span>
          </span>
          <span className={cn("whitespace-nowrap", loss)}>
            {tr("Margin")} <span className="num">{`${fig(f.margin)}${f.percent === null ? "" : ` (${pct(f.percent)})`}`}</span>
          </span>
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2 pb-1.5">
          {open ? <span className="mr-auto">{move(block)}</span> : null}
          {prints(block)}
          {box}
        </div>
        {note(block)}
        {open ? (
          <div id={id} className="-mx-3 border-t bg-muted/20">
            {body(block)}
          </div>
        ) : null}
      </li>
    );

  return (
    <tbody className="border-t">
      <tr className="whitespace-nowrap">
        <th scope="row" className="whitespace-normal px-3 py-1.5 text-left">
          <span className="flex items-center gap-2">
            {toggle}
            {open ? move(block) : null}
          </span>
          {note(block)}
        </th>
        <td className="num px-2 py-1.5 text-right text-muted-foreground">{fig(f.cost)}</td>
        <td className="num px-2 py-1.5 text-right font-semibold">{box ?? fig(f.price)}</td>
        <td className={cn("num px-2 py-1.5 text-right", loss)}>{fig(f.margin)}</td>
        <td className="num px-2 py-1.5 text-right">{pct(f.percent)}</td>
        <td className="px-3 py-1.5">{prints(block)}</td>
      </tr>
      {open ? (
        <tr id={id}>
          <td colSpan={6} className="border-t bg-muted/20 p-0">{body(block)}</td>
        </tr>
      ) : null}
    </tbody>
  );
}
