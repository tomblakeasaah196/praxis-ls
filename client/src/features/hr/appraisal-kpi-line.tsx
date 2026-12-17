/**
 * One KPI line, as HR types it (15470): on a template, or added to one person
 * in an open round.
 *
 * A line is a NUMBER (a target in a unit, perhaps scored from evidence) or
 * WORDS (what good looks like, rated by hand by the reviewer). Both carry a
 * weight. Switching a line to words hides the figure, unit and source rather
 * than clearing them, so switching back by mistake loses nothing; only what
 * the visible kind uses is sent (`toInput` in appraisal-sources.ts).
 */
import { tr, trc } from "@/lib/i18n";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import type * as api from "@/lib/hr-api";
import { KIND_LABEL, SOURCE_LABEL, SOURCES, UNIT_LABEL, UNITS, type LineDraft } from "./appraisal-sources";

export function KpiLineRow({
  line,
  index,
  onChange,
  onRemove,
}: {
  line: LineDraft;
  index: number;
  onChange: (patch: Partial<LineDraft>) => void;
  onRemove?: () => void;
}) {
  const n = index + 1;
  return (
    <div className="space-y-2 rounded-lg border p-2" data-kpi-line={n}>
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem_auto] items-center gap-2">
        <Select
          aria-label={`${tr("KPI Type")} ${n}`}
          value={line.kind}
          onChange={(e) => onChange({ kind: e.target.value as api.KpiKind })}
        >
          {(Object.keys(KIND_LABEL) as api.KpiKind[]).map((k) => (
            <option key={k} value={k}>
              {trc(KIND_LABEL[k], "kind")}
            </option>
          ))}
        </Select>
        <Input
          aria-label={`${tr("KPI")} ${n}`}
          value={line.metric}
          onChange={(e) => onChange({ metric: e.target.value })}
          placeholder={tr("Metric")}
        />
        <Input
          aria-label={`${tr("Weight")} ${n}`}
          type="number"
          min="0"
          max="100"
          className="num text-right"
          value={line.weight}
          onChange={(e) => onChange({ weight: e.target.value })}
          placeholder="%"
        />
        {onRemove ? (
          <button
            type="button"
            className="px-1 text-muted-foreground hover:text-foreground"
            aria-label={`${tr("Remove")} ${tr("KPI")} ${n}`}
            onClick={onRemove}
          >
            ✕
          </button>
        ) : (
          <span />
        )}
      </div>
      {line.kind === "text" ? (
        <Input
          aria-label={`${tr("What Good Looks Like")} ${n}`}
          value={line.text}
          onChange={(e) => onChange({ text: e.target.value })}
          placeholder={tr("Keeps clients informed of every delay")}
        />
      ) : (
        <div className="grid grid-cols-[6.5rem_7rem_minmax(0,1fr)] items-center gap-2">
          <Input
            aria-label={`${tr("Target")} ${n}`}
            type="number"
            className="num text-right"
            value={line.target}
            onChange={(e) => onChange({ target: e.target.value })}
            placeholder={tr("Target")}
          />
          <Select aria-label={`${tr("Unit")} ${n}`} value={line.unit} onChange={(e) => onChange({ unit: e.target.value })}>
            <option value="">{tr("No unit")}</option>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {tr(UNIT_LABEL[u])}
              </option>
            ))}
          </Select>
          <Select
            aria-label={`${tr("Scored From")} ${n}`}
            value={line.source}
            onChange={(e) => onChange({ source: e.target.value })}
          >
            <option value="">{tr("Set by hand")}</option>
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {tr(SOURCE_LABEL[s])}
              </option>
            ))}
          </Select>
        </div>
      )}
    </div>
  );
}
