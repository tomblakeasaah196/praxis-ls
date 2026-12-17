/**
 * One KPI line, as HR types it (15460): on a template, or added to one person
 * in an open round.
 *
 * A line is a NUMBER (a target in a unit, perhaps scored from evidence) or
 * WORDS (what good looks like, rated by hand by the reviewer). Both carry a
 * weight. Switching a line to words hides the figure, unit and source rather
 * than clearing them, so switching back by mistake loses nothing; only what
 * the visible kind uses is sent.
 */
import { tr, trc } from "@/lib/i18n";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import type * as api from "@/lib/hr-api";
import { KIND_LABEL, SOURCE_LABEL, SOURCES, UNIT_LABEL, UNITS } from "./appraisal-sources";

export type LineDraft = {
  kind: api.KpiKind;
  metric: string;
  target: string;
  unit: string;
  text: string;
  weight: string;
  source: string;
  scale?: number;
};

export const blankLine = (): LineDraft => ({
  kind: "numeric",
  metric: "",
  target: "",
  unit: "",
  text: "",
  weight: "",
  source: "",
});

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** A saved or proposed line, as the editor holds it. */
export function toDraft(l: api.KpiLineInput): LineDraft {
  return {
    kind: l.kind === "text" ? "text" : "numeric",
    metric: l.metric || "",
    target: str(l.target_value),
    unit: l.target_unit || "",
    text: l.target_text || "",
    weight: str(l.weight),
    source: l.auto_source || "",
    scale: l.scale_max == null ? undefined : Number(l.scale_max),
  };
}

/** What the editor sends: only what the line's kind uses. */
export function toInput(d: LineDraft): api.KpiLineInput {
  const weight = d.weight.trim() === "" ? null : Number(d.weight);
  const base = {
    metric: d.metric.trim(),
    kind: d.kind,
    weight: Number.isFinite(weight) ? weight : null,
    ...(d.scale ? { scale_max: d.scale } : {}),
  };
  if (d.kind === "text") {
    return { ...base, target_value: null, target_unit: null, target_text: d.text.trim() || null, auto_source: null };
  }
  const target = d.target.trim() === "" ? null : Number(d.target);
  return {
    ...base,
    target_value: Number.isFinite(target) ? target : null,
    target_unit: (d.unit || null) as api.KpiUnit | null,
    target_text: null,
    auto_source: (d.source || null) as api.KpiSource | null,
  };
}

/** The weights of the lines that have a metric, added up. */
export function weightTotal(lines: LineDraft[]): number {
  const sum = lines.filter((l) => l.metric.trim()).reduce((n, l) => n + (Number(l.weight) || 0), 0);
  return Math.round(sum * 100) / 100;
}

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
