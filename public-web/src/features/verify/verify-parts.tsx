/**
 * What the three answers of the verification page are drawn with: the page of a
 * signed document (verify-page.tsx), the proof of a certified conversation
 * (conversation-proof.tsx) and a certified copy of emails (mail-copy-view.tsx).
 */
import * as React from "react";

/** `site.verify.*`, bound by the page so the key prefix is written once. */
export type Copy = (key: string) => string;
export type Lang = "fr" | "en";

const NOTICE_TONE = {
  ok: "st-ok",
  warn: "st-warn",
  bad: "st-bad",
} as const;

/**
 * Day-first, always, and never `toLocaleDateString()` with no locale.
 *
 * An undefined locale means "whatever this machine is set to", which is
 * month-first on a US workstation. This page states when a document was signed
 * and is read by people who will act on that date, so the one reading it must
 * not depend on where the reader bought their laptop. CLAUDE.md, second rule.
 *
 * `timeZone` for a paper that prints its times in one: a certified conversation
 * must read the same hour on the page as in the PDF beside it.
 */
export function formatWhen(iso: string, lang: Lang, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone,
  }).format(d);
}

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
