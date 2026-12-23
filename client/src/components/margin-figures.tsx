/**
 * The pieces every margin table is made of: a percentage with its amount, and a
 * column heading that can explain itself. Their words are in `lib/margin-words`.
 *
 * Shared by Costing, Reconciliation (Variance Over Time) and Sales & CRM,
 * Margins, so the same figure looks the same on both.
 */
import * as React from "react";
import { InfoHint } from "@/components/ui/info-hint";
import { TH } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import { money } from "@/lib/format";
import { tv } from "@/lib/i18n";
import { lossInk, pct } from "@/lib/margin-words";

/** A margin as its percentage, with the amount beneath. */
export function MarginFigure({ percent, amount, currency }: { percent: number | null; amount: number; currency?: string }) {
  return (
    <span className="block">
      <span className={cn("num block tabular-nums", lossInk(amount))}>{pct(percent)}</span>
      <span className="micro num tabular-nums">{money(amount, currency)}</span>
    </span>
  );
}

/** A figure's column heading with its meaning behind an ⓘ, beside it and never inside. */
export function FigureHead({ label, about }: { label: string; about?: React.ReactNode }) {
  return (
    <TH className="text-right">
      <span className="inline-flex items-center gap-1">
        {label}
        {about ? <InfoHint label={tv("About {{name}}", { name: label })}>{about}</InfoHint> : null}
      </span>
    </TH>
  );
}
