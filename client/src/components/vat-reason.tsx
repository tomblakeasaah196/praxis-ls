import * as React from "react";
import { lineMoney } from "@shared";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";

/**
 * Why a service is sold without VAT (owner, 23/12/2026), asked under its line
 * as soon as it has none (`asksVatReason`), on the quotation and on the invoice
 * alike. A draft is saved without it; an approval is not asked for without it.
 */
export function VatReasonField({ name, value, onChange, asked = false, className }: {
  /** The line, as a screen reader names it. */
  name: string;
  value?: string | null;
  onChange: (reason: string) => void;
  /** Approval was asked for without it: marked before the box has been left. */
  asked?: boolean;
  className?: string;
}) {
  const id = React.useId();
  const [left, setLeft] = React.useState(false);
  const wanted = (asked || left) && !lineMoney.vatReasonGiven(value);
  return (
    // Marked as `<Field>` marks itself, so useRevealInvalid finds it.
    <div className={cn("space-y-1 text-xs text-muted-foreground", className)} data-invalid={wanted ? "" : undefined}>
      <span className="flex items-center gap-1" data-field-label="">
        <span aria-hidden="true">
          {tr("Reason for No VAT")}
          <span className="text-destructive"> *</span>
        </span>
        <InfoHint label={tv("About the reason for no VAT on {{name}}", { name })}>
          {tr("Whoever approves it reads the reason. It is not printed for the client. At least 10 characters.")}
        </InfoHint>
      </span>
      <Input
        className="h-8 text-xs"
        maxLength={500}
        aria-label={tv("Reason for no VAT on {{name}}", { name })}
        aria-required
        aria-invalid={wanted || undefined}
        aria-describedby={wanted ? id : undefined}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setLeft(true)}
      />
      {wanted ? (
        <span id={id} className="block text-bad">
          {tr("At least 10 characters.")}
        </span>
      ) : null}
    </div>
  );
}
