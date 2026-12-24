/** The two pieces every answer of the verification page is built from. */
import * as React from "react";

const NOTICE_TONE = {
  ok: "st-ok",
  warn: "st-warn",
  bad: "st-bad",
} as const;

export function Notice({
  tone,
  title,
  children,
}: {
  tone: keyof typeof NOTICE_TONE;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`rounded-[var(--radius)] border p-4 ${NOTICE_TONE[tone]}`}>
      <p className="font-semibold">{title}</p>
      {children ? <p className="mt-1 text-sm">{children}</p> : null}
    </div>
  );
}

export function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 border-b border-border/60 py-2 last:border-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{value}</dd>
    </div>
  );
}
