/**
 * An approver sent the costing of a request back: who, when, and why in their
 * own words (E2E-112). Operations read it in their queue and Sales on the
 * company's request, each with what comes next for them.
 */
import * as React from "react";
import { Callout } from "@/components/ui/callout";
import type { CostingRequest } from "@/lib/costing-request-api";
import { dateFmt } from "@/lib/format";
import { tv } from "@/lib/i18n";

export function SentBackCallout({ ask, tone, className, children }: {
  ask: Pick<CostingRequest, "costing_sent_back_at" | "costing_sent_back_by_name" | "costing_sent_back_reason">;
  tone: "warn" | "info";
  className?: string;
  children: React.ReactNode;
}) {
  const date = dateFmt(ask.costing_sent_back_at);
  const name = ask.costing_sent_back_by_name;
  return (
    <Callout
      tone={tone}
      className={className}
      title={name ? tv("{{name}} sent the costing back on {{date}}", { name, date }) : tv("An approver sent the costing back on {{date}}", { date })}
    >
      {ask.costing_sent_back_reason && <span className="block whitespace-pre-wrap break-words py-1">{ask.costing_sent_back_reason}</span>}
      <span className="block text-muted-foreground">{children}</span>
    </Callout>
  );
}
