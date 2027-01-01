import * as React from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/field";
import { NO_ORIGIN, originAnswer, type OriginAsked, type OriginValue } from "@/lib/origin";
import type { PortChoice } from "@/lib/port-search";
import { Skeleton } from "@/components/ui/skeleton";
import { withChunkReload } from "@/lib/report";
import "@/components/ui/port-i18n";

/* The list of ports, fetched once it is asked for: nobody who is still reading
   the offer waits for it. */
const PortInput = React.lazy(withChunkReload(() => import("@/components/ui/port-input")));

/**
 * Where do your goods leave from? (OPS-13, owner decision D15)
 *
 * Asked of a client who has just accepted, on the quotation's link and in the
 * portal, and only when their service needs the place and nobody has it: the
 * server says so (`asks_origin`), in the words of the service's own form.
 *
 * "I do not know it yet" is an answer like the other. Ticking it empties the
 * field and typing in the field unticks it, so the two never disagree.
 */
export function OriginQuestion({
  id,
  asked,
  value,
  onChange,
  missing = false,
}: {
  id: string;
  asked: OriginAsked;
  value: OriginValue;
  onChange: (v: OriginValue) => void;
  /** They pressed Send without an answer. */
  missing?: boolean;
}) {
  const { t } = useTranslation();
  const error = missing && !originAnswer(value) ? t("site.port.unanswered") : undefined;
  const typed = (text: string, choice: PortChoice | null = null) => onChange({ text, choice, unknown: false });
  return (
    <div className="grid gap-2">
      {asked.kind ? (
        <React.Suspense fallback={<Skeleton className="h-16" />}>
          <PortInput id={id} label={asked.label} kind={asked.kind} value={value.text} choice={value.choice} onChange={typed} error={error} />
        </React.Suspense>
      ) : (
        <Input id={id} label={asked.label} value={value.text} onChange={(e) => typed(e.target.value)} maxLength={200} autoComplete="off" error={error} />
      )}
      <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
        <input
          type="checkbox"
          checked={value.unknown}
          onChange={(e) => onChange({ ...NO_ORIGIN, unknown: e.target.checked })}
          className="h-4 w-4 shrink-0 accent-[rgb(var(--brand-orange))]"
        />
        <span>{t("site.port.unknown")}</span>
      </label>
    </div>
  );
}
