/**
 * The quotation worksheet and its margin (owner, 17/12/2026).
 *
 *   "We were supposed to get just the quotation worksheet here. And a tab that
 *    shows the projected/estimated margin."
 *   "Default to same as costing then the price column as we enter values there
 *    it totals and shows us the margin. So we are seeing as we work."
 *   "Show only by family and then totals large and clearly visible. With a small
 *    dynamic chart as we change values it changes at the same second."
 *
 * Worksheet  the lines grouped by family, each with what it costs us, the price
 *            Sales types, the amount and the margin. Each family prints one of
 *            three ways: its lines, one total, or one price Sales types (spread
 *            over its service lines, disbursements kept at cost).
 * Margin     by family, large totals, and bars drawn from the lines on screen,
 *            so they move as a price is typed, before anything is saved.
 *
 * Everything here reads the page's lines in memory; nothing waits on the server.
 */
import * as React from "react";
import { quotation as shared, type QuotationFamilyMode } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchSelect } from "@/components/ui/search-select";
import { Stat } from "@/components/ui/stat";
import { MeterGroup } from "@/components/ui/meter";
import { InfoHint } from "@/components/ui/info-hint";
import { FamilyPicker } from "@/components/client-families";
import { customFamilies, useFamilyRegistry, useNewFamily } from "@/lib/client-families-state";
import { familyKeysInOrder, headingLabel, resolveHeading, type Heading } from "@/lib/client-headings";
import { listSalesTaxCodes, type TaxCode } from "@/lib/masterdata-api";
import { dictLabel } from "@/lib/dict-label";
import { cell, money, num as figure } from "@/lib/format";
import { blankLine, type QLine } from "./quotation-model";

/* ── the numbers ──────────────────────────────────────────────────────────── */

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const hasCost = (l: QLine) => String(l.unit_cost ?? "").trim() !== "";

export type Figures = { cost: number; price: number; margin: number; percent: number | null; uncosted: number };

/** Cost, price, margin and margin on the price, of some lines. A line nobody costed counts at 0 and is counted. */
export function figuresOf(lines: QLine[]): Figures {
  let cost = 0;
  let price = 0;
  let uncosted = 0;
  for (const l of lines) {
    const q = num(l.qty);
    price += q * num(l.unit_price);
    cost += q * num(l.unit_cost);
    if (!hasCost(l) && l.label.trim()) uncosted += 1;
  }
  const margin = round2(price - cost);
  return { cost: round2(cost), price: round2(price), margin, percent: price > 0 ? Math.round((margin / price) * 1000) / 10 : null, uncosted };
}

/** VAT as the server computes it: each taxed, non-disbursement line at its tax code's rate. */
export function vatOf(lines: QLine[], taxCodes: TaxCode[]): number {
  const rate = new Map(taxCodes.map((c) => [c.tax_code_id, num(c.rate_percent)]));
  return round2(
    lines.reduce((a, l) => (l.is_disbursement || !l.tax_code_id ? a : a + num(l.qty) * num(l.unit_price) * ((rate.get(l.tax_code_id) ?? 0) / 100)), 0),
  );
}

const pct = (p: number | null) => (p === null ? "" : `${p.toLocaleString(undefined, { maximumFractionDigits: 1 })} %`);

/** The sales tax codes, once per page. A partial list says so (class E). */
export function useSalesTaxCodes(enabled = true) {
  const [codes, setCodes] = React.useState<TaxCode[]>([]);
  const [degraded, setDegraded] = React.useState(false);
  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    listSalesTaxCodes()
      .then((r) => {
        if (!live) return;
        setCodes(r.codes);
        setDegraded(r.degraded);
      })
      .catch(() => {
        // Degraded read (class E): the note under the lines says the picker is partial.
        if (!live) return;
        setCodes([]);
        setDegraded(true);
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  return { codes, degraded };
}

/* ── the families ─────────────────────────────────────────────────────────── */

export const FAMILY_MODE_LABEL: Record<QuotationFamilyMode, string> = {
  LINES: "Show Lines",
  TOTAL: "One Total",
  PRICE: "One Price",
};
export const modeOf = (billing: Record<string, QuotationFamilyMode> | null | undefined, key: string): QuotationFamilyMode =>
  (billing && billing[key]) || shared.DEFAULT_FAMILY_MODE;

type FamilyBlock = { heading: Heading; rows: { line: QLine; index: number }[] };

/**
 * A figure box that READS in the house format ("3,500,000") and EDITS as
 * typed, the plain figure while you type in it (E2E-33, E2E-41). Separators
 * typed with the figure are dropped.
 */
function FigureBox({ value, onText, ariaLabel, className, readOnly, title }: {
  value: string;
  onText: (next: string) => void;
  ariaLabel: string;
  className?: string;
  readOnly?: boolean;
  title?: string;
}) {
  const [editing, setEditing] = React.useState(false);
  const n = Number(value);
  const shown = editing || value.trim() === "" || !Number.isFinite(n) ? value : figure(n);
  return (
    <Input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      className={`num text-right ${className ?? ""}`}
      value={shown}
      readOnly={readOnly}
      title={title}
      onFocus={() => setEditing(true)}
      onBlur={() => setEditing(false)}
      onChange={(e) => onText(e.target.value.replace(/[,\s\u00a0\u202f]/g, ""))}
    />
  );
}

/** One block per family, in print order; a family's fees and disbursements together. */
export function familyBlocks(lines: QLine[], registry: ReturnType<typeof useFamilyRegistry>, order: string[] | null): FamilyBlock[] {
  const headings = familyKeysInOrder(lines, registry, order);
  return headings.map((heading) => ({
    heading,
    rows: lines.map((line, index) => ({ line, index })).filter((x) => resolveHeading(x.line, registry).key === heading.key),
  }));
}

/* ── the worksheet ────────────────────────────────────────────────────────── */

const taxCodeLabel = (c: TaxCode) => `${c.code}${c.rate_percent != null ? ` · ${c.rate_percent}%` : ""}`;

export function Worksheet({
  lines,
  onChange,
  currency,
  readOnly,
  familyOrder,
  onFamilyOrder,
  billing,
  onBilling,
  taxCodes,
  taxCodesDegraded,
}: {
  lines: QLine[];
  onChange: (next: QLine[] | ((prev: QLine[]) => QLine[])) => void;
  currency: string;
  readOnly: boolean;
  familyOrder: string[] | null;
  onFamilyOrder: (order: string[] | null) => void;
  billing: Record<string, QuotationFamilyMode>;
  onBilling: (next: Record<string, QuotationFamilyMode>) => void;
  taxCodes: TaxCode[];
  taxCodesDegraded: boolean;
}) {
  const registry = useFamilyRegistry();
  const [askFamily, askFamilyDialog] = useNewFamily();
  const blocks = familyBlocks(lines, registry, familyOrder);
  const customs = customFamilies(lines, registry);
  const setLine = (i: number, patch: Partial<QLine>) => onChange((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  function moveFamily(key: string, step: -1 | 1) {
    const keys = blocks.map((b) => b.heading.key);
    const at = keys.indexOf(key);
    const to = at + step;
    if (at < 0 || to < 0 || to >= keys.length) return;
    [keys[at], keys[to]] = [keys[to], keys[at]];
    onFamilyOrder(keys);
  }

  function setAll(mode: QuotationFamilyMode) {
    const next: Record<string, QuotationFamilyMode> = {};
    for (const b of blocks) next[b.heading.key] = mode;
    onBilling(next);
  }

  return (
    <div className="space-y-3">
      {askFamilyDialog}
      {!readOnly ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Select aria-label={tr("Set All Families")} value="" onChange={(e) => e.target.value && setAll(e.target.value as QuotationFamilyMode)} className="h-8 w-48 py-0 text-sm">
              <option value="">{tr("Set All Families")}</option>
              {shared.FAMILY_MODES.map((m) => (
                <option key={m} value={m}>
                  {tr(FAMILY_MODE_LABEL[m])}
                </option>
              ))}
            </Select>
            <InfoHint label={tr("About how families print")}>
              {tr("Show Lines prints each line. One Total prints the family as one line with its total. One Price lets you type the family's price: it is spread over its service lines, and disbursements stay at cost.")}
            </InfoHint>
          </div>
          <Button size="sm" variant="ghost" onClick={() => onChange((l) => [...l, blankLine()])}>
            {tr("Add Line")}
          </Button>
        </div>
      ) : null}

      {blocks.length === 0 ? <p className="text-sm text-muted-foreground">{tr("No lines yet. Add a line or import a costing.")}</p> : null}

      {blocks.map((b, bi) => (
        <FamilySection
          key={b.heading.key}
          block={b}
          first={bi === 0}
          last={bi === blocks.length - 1}
          mode={modeOf(billing, b.heading.key)}
          onMode={(m) => onBilling({ ...billing, [b.heading.key]: m })}
          onMove={(step) => moveFamily(b.heading.key, step)}
          currency={currency}
          readOnly={readOnly}
          onSpread={(prices) => onChange((rs) => rs.map((r, idx) => {
            const k = b.rows.findIndex((x) => x.index === idx);
            return k >= 0 ? { ...r, unit_price: String(prices[k]) } : r;
          }))}
          renderLine={(line, index, priceLocked) => (
            <LineRow
              key={index}
              line={line}
              index={index}
              currency={currency}
              readOnly={readOnly}
              priceLocked={priceLocked}
              taxCodes={taxCodes}
              registry={registry}
              customs={customs}
              onNew={askFamily}
              onPatch={(patch) => setLine(index, patch)}
              onRemove={() => onChange((rs) => rs.filter((_, idx) => idx !== index))}
            />
          )}
        />
      ))}
      {taxCodesDegraded && !readOnly ? <p className="text-right text-xs text-warn-ink">{tr("Some VAT codes could not load; the picker is partial.")}</p> : null}
    </div>
  );
}

function FamilySection({
  block,
  first,
  last,
  mode,
  onMode,
  onMove,
  currency,
  readOnly,
  onSpread,
  renderLine,
}: {
  block: FamilyBlock;
  first: boolean;
  last: boolean;
  mode: QuotationFamilyMode;
  onMode: (m: QuotationFamilyMode) => void;
  onMove: (step: -1 | 1) => void;
  currency: string;
  readOnly: boolean;
  onSpread: (prices: number[]) => void;
  renderLine: (line: QLine, index: number, priceLocked: boolean) => React.ReactNode;
}) {
  const name = headingLabel(block.heading);
  const lines = block.rows.map((r) => r.line);
  const f = figuresOf(lines);
  const [typed, setTyped] = React.useState<string>("");
  const [refused, setRefused] = React.useState<string | null>(null);
  React.useEffect(() => {
    setTyped(String(f.price));
  }, [f.price]);

  function applyPrice() {
    const target = Number(typed);
    if (!Number.isFinite(target) || target === f.price) return;
    const out = shared.spreadFamilyPrice(lines, target);
    if (!out) {
      setRefused(tr("The price cannot be below the family's disbursements, and the family needs at least one service line."));
      return;
    }
    setRefused(null);
    onSpread(out);
  }

  return (
    <section className="rounded-lg border" aria-label={name}>
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2">
        <h3 className="text-sm font-semibold">{name}</h3>
        {!readOnly ? (
          <span className="flex items-center">
            <Button size="sm" variant="ghost" disabled={first} aria-label={tv("Move {{name}} up", { name })} onClick={() => onMove(-1)}>
              ↑
            </Button>
            <Button size="sm" variant="ghost" disabled={last} aria-label={tv("Move {{name}} down", { name })} onClick={() => onMove(1)}>
              ↓
            </Button>
          </span>
        ) : null}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <Select aria-label={tv("How {{name}} prints", { name })} value={mode} disabled={readOnly} onChange={(e) => onMode(e.target.value as QuotationFamilyMode)} className="h-8 w-36 py-0 text-sm">
            {shared.FAMILY_MODES.map((m) => (
              <option key={m} value={m}>
                {tr(FAMILY_MODE_LABEL[m])}
              </option>
            ))}
          </Select>
          {mode === "PRICE" ? (
            <Input
              type="number"
              min="0"
              step="1"
              aria-label={tv("Price of {{name}}", { name })}
              className="num h-8 w-36 text-right"
              value={typed}
              readOnly={readOnly}
              onChange={(e) => setTyped(e.target.value)}
              onBlur={applyPrice}
              onKeyDown={(e) => {
                if (e.key === "Enter") applyPrice();
              }}
            />
          ) : null}
        </span>
      </div>
      {refused ? <p className="px-3 pt-2 text-xs text-bad">{refused}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="px-3 py-1.5 text-left font-medium">{tr("Description")}</th>
              <th scope="col" className="w-16 px-2 py-1.5 text-right font-medium">{tr("Qty")}</th>
              <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Unit Cost")}</th>
              <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Unit Price")}</th>
              <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Amount")}</th>
              <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Margin")}</th>
              <th scope="col" className="w-16 px-2 py-1.5 text-right font-medium">%</th>
            </tr>
          </thead>
          <tbody>{block.rows.map((r) => renderLine(r.line, r.index, mode === "PRICE"))}</tbody>
          <tfoot>
            <tr className="border-t font-semibold">
              <th scope="row" className="px-3 py-1.5 text-left">{tv("{{name}} total", { name })}</th>
              <td />
              <td className="num px-2 py-1.5 text-right">{money(f.cost, currency)}</td>
              <td />
              <td className="num px-2 py-1.5 text-right">{money(f.price, currency)}</td>
              <td className={`num px-2 py-1.5 text-right ${f.margin < 0 ? "text-bad" : ""}`}>{money(f.margin, currency)}</td>
              <td className="num px-2 py-1.5 text-right">{pct(f.percent)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function LineRow({
  line: l,
  index: i,
  currency,
  readOnly,
  priceLocked,
  taxCodes,
  registry,
  customs,
  onNew,
  onPatch,
  onRemove,
}: {
  line: QLine;
  index: number;
  currency: string;
  readOnly: boolean;
  priceLocked: boolean;
  taxCodes: TaxCode[];
  registry: ReturnType<typeof useFamilyRegistry>;
  customs: string[];
  onNew: () => Promise<string | null>;
  onPatch: (patch: Partial<QLine>) => void;
  onRemove: () => void;
}) {
  const f = figuresOf([l]);
  const name = l.label || tv("line {{n}}", { n: i + 1 });
  const marginCls = `num px-2 py-1.5 text-right ${f.margin < 0 ? "text-bad" : "text-muted-foreground"}`;
  if (readOnly) {
    return (
      <tr className="border-t border-border/50">
        <td className="px-3 py-1.5">
          {cell(l.label)}
          {l.is_disbursement ? <span className="ml-1 text-xs text-muted-foreground">({tr("débours")})</span> : null}
        </td>
        <td className="num px-2 py-1.5 text-right">{cell(l.qty)}</td>
        <td className="num px-2 py-1.5 text-right text-muted-foreground">{hasCost(l) ? money(l.unit_cost, currency) : ""}</td>
        <td className="num px-2 py-1.5 text-right">{money(l.unit_price, currency)}</td>
        <td className="num px-2 py-1.5 text-right">{money(f.price, currency)}</td>
        <td className={marginCls}>{hasCost(l) ? money(f.margin, currency) : ""}</td>
        <td className="num px-2 py-1.5 text-right text-muted-foreground">{hasCost(l) ? pct(f.percent) : ""}</td>
      </tr>
    );
  }
  return (
    <>
      <tr className="border-t border-border/50 align-top">
        <td className="px-3 pt-2">
          <SearchSelect
            path="/financial-dictionary"
            value={l.label || null}
            placeholder={tr("Pick from the dictionary or type a description")}
            getLabel={(r) => `${cell(r.code)} · ${cell(r.label_fr ?? r.label_en)}`}
            getKey={(r) => String(r.dictionary_item_id)}
            onSelect={(r) =>
              onPatch({
                dictionary_item_id: String(r.dictionary_item_id),
                label: dictLabel({
                  label_en: r.label_en == null ? null : String(r.label_en),
                  label_fr: r.label_fr == null ? null : String(r.label_fr),
                  code: r.code == null ? null : String(r.code),
                }),
                client_heading: null,
                client_heading_code: r.client_heading_code == null ? null : String(r.client_heading_code),
                client_heading_fr: r.client_heading_fr == null ? null : String(r.client_heading_fr),
                client_heading_en: r.client_heading_en == null ? null : String(r.client_heading_en),
                is_disbursement: r.is_disbursement === true,
              })
            }
            allowFreeText
            onFreeText={(t) => onPatch({ label: t, dictionary_item_id: null })}
          />
        </td>
        <td className="px-2 pt-2">
          <FigureBox ariaLabel={tv("Quantity of {{name}}", { name })} className="w-16" value={l.qty} onText={(qty) => onPatch({ qty })} />
        </td>
        <td className="px-2 pt-2">
          <FigureBox ariaLabel={tv("Unit cost of {{name}}", { name })} className="w-32" value={l.unit_cost} onText={(unit_cost) => onPatch({ unit_cost })} />
        </td>
        <td className="px-2 pt-2">
          <FigureBox
            ariaLabel={tv("Unit price of {{name}}", { name })}
            className="w-32"
            value={l.unit_price}
            readOnly={priceLocked}
            title={priceLocked ? tr("Set by the family's price") : undefined}
            onText={(unit_price) => onPatch({ unit_price })}
          />
        </td>
        <td className="num px-2 pt-3.5 text-right">{money(f.price, currency)}</td>
        <td className={`${marginCls} pt-3.5`}>{hasCost(l) ? money(f.margin, currency) : ""}</td>
        <td className="num px-2 pt-3.5 text-right text-muted-foreground">{hasCost(l) ? pct(f.percent) : ""}</td>
      </tr>
      <tr>
        <td colSpan={7} className="px-3 pb-2 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            {/* A catalogue charge keeps the catalogue's nature, as on the
                costing sheet (E2E-09); only a line typed freely chooses. */}
            {l.dictionary_item_id ? (
              <span className="text-xs text-muted-foreground">{l.is_disbursement ? tr("Débours") : tr("Service")}</span>
            ) : (
              <Checkbox
                checked={l.is_disbursement}
                onCheckedChange={(v) => onPatch({ is_disbursement: v, tax_code_id: v ? null : l.tax_code_id })}
                label={<span className="text-xs text-muted-foreground">{tr("Débours")}</span>}
              />
            )}
            <span className="flex min-w-[14rem] items-center gap-1">
              <span className="text-xs text-muted-foreground">{tr("Family")}</span>
              <FamilyPicker line={l} index={i} registry={registry} customs={customs} onNew={onNew} onPick={(heading) => onPatch({ client_heading: heading })} />
            </span>
            <span className="flex items-center gap-1">
              <span className="text-xs text-muted-foreground">{tr("VAT")}</span>
              <Select
                value={l.tax_code_id ?? ""}
                disabled={l.is_disbursement}
                aria-label={tv("VAT on {{name}}", { name })}
                onChange={(e) => onPatch({ tax_code_id: e.target.value || null })}
                className="h-8 py-0 text-xs"
              >
                <option value="">{l.is_disbursement ? tr("Untaxed") : tr("No VAT")}</option>
                {taxCodes.map((c) => (
                  <option key={c.tax_code_id} value={c.tax_code_id}>
                    {taxCodeLabel(c)}
                  </option>
                ))}
              </Select>
            </span>
            <Button size="sm" variant="ghost" className="ml-auto" aria-label={tv("Remove {{name}}", { name })} onClick={onRemove}>
              {tr("Remove")}
            </Button>
          </div>
        </td>
      </tr>
    </>
  );
}

/* ── the totals, under the worksheet and on the margin tab ────────────────── */

export function Totals({ lines, currency, taxCodes, large = false }: { lines: QLine[]; currency: string; taxCodes: TaxCode[]; large?: boolean }) {
  const f = figuresOf(lines);
  const vat = vatOf(lines, taxCodes);
  const size = large ? "text-2xl" : "";
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label={tr("Cost")} value={<span className={size}>{money(f.cost, currency)}</span>} />
        <Stat label={tr("Price (HT)")} value={<span className={size}>{money(f.price, currency)}</span>} tone="accent" />
        <Stat label={tr("Margin")} value={<span className={size}>{money(f.margin, currency)}</span>} tone={f.margin < 0 ? "bad" : "ok"} />
        <Stat label={tr("Margin %")} value={<span className={size}>{pct(f.percent) || "0 %"}</span>} tone={f.margin < 0 ? "bad" : "ok"} />
        <Stat label={tr("VAT")} value={<span className={size}>{money(vat, currency)}</span>} />
        <Stat label={tr("Total (TTC)")} value={<span className={size}>{money(round2(f.price + vat), currency)}</span>} />
      </div>
      {f.uncosted > 0 ? (
        <p className="text-xs text-muted-foreground">{tv("{{count}} lines have no cost yet; they count as costing nothing.", { count: f.uncosted })}</p>
      ) : null}
    </div>
  );
}

/** The Margin tab: by family, the totals large, and bars that move as prices are typed. */
export function MarginView({ lines, currency, taxCodes, familyOrder }: { lines: QLine[]; currency: string; taxCodes: TaxCode[]; familyOrder: string[] | null }) {
  const registry = useFamilyRegistry();
  const blocks = familyBlocks(lines, registry, familyOrder).map((b) => ({ name: headingLabel(b.heading), f: figuresOf(b.rows.map((r) => r.line)) }));
  const all = figuresOf(lines);
  return (
    <div className="space-y-4">
      <Totals lines={lines} currency={currency} taxCodes={taxCodes} large />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="lux-card p-4" aria-labelledby="m-family">
          <h3 id="m-family" className="mb-2 text-sm font-semibold">{tr("Margin by Family")}</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="py-1.5 text-left font-medium">{tr("Family")}</th>
                  <th scope="col" className="py-1.5 text-right font-medium">{tr("Cost")}</th>
                  <th scope="col" className="py-1.5 text-right font-medium">{tr("Price")}</th>
                  <th scope="col" className="py-1.5 text-right font-medium">{tr("Margin")}</th>
                  <th scope="col" className="py-1.5 text-right font-medium">%</th>
                </tr>
              </thead>
              <tbody>
                {blocks.map((b) => (
                  <tr key={b.name} className="border-t border-border/50">
                    <th scope="row" className="py-1.5 text-left font-normal">{b.name}</th>
                    <td className="num py-1.5 text-right">{money(b.f.cost, currency)}</td>
                    <td className="num py-1.5 text-right">{money(b.f.price, currency)}</td>
                    <td className={`num py-1.5 text-right ${b.f.margin < 0 ? "text-bad" : ""}`}>{money(b.f.margin, currency)}</td>
                    <td className="num py-1.5 text-right">{pct(b.f.percent)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <th scope="row" className="py-1.5 text-left">{tr("Total")}</th>
                  <td className="num py-1.5 text-right">{money(all.cost, currency)}</td>
                  <td className="num py-1.5 text-right">{money(all.price, currency)}</td>
                  <td className={`num py-1.5 text-right ${all.margin < 0 ? "text-bad" : ""}`}>{money(all.margin, currency)}</td>
                  <td className="num py-1.5 text-right">{pct(all.percent)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
        <section className="lux-card space-y-4 p-4" aria-labelledby="m-chart">
          <h3 id="m-chart" className="text-sm font-semibold">{tr("Where the Margin Comes From")}</h3>
          <MeterGroup
            ariaLabel={tr("Cost, price and margin of this quotation")}
            rows={[
              { label: tr("Cost"), value: all.cost, display: money(all.cost, currency), tone: "neutral" },
              { label: tr("Price"), value: all.price, display: money(all.price, currency), tone: "accent" },
              { label: tr("Margin"), value: all.margin, display: money(all.margin, currency), tone: all.margin < 0 ? "bad" : "ok" },
            ]}
          />
          {blocks.length > 1 ? (
            <MeterGroup
              ariaLabel={tr("Margin of each family")}
              rows={blocks.map((b) => ({ label: b.name, value: b.f.margin, display: `${money(b.f.margin, currency)}${b.f.percent === null ? "" : ` · ${pct(b.f.percent)}`}`, tone: b.f.margin < 0 ? "bad" : "ok" }))}
            />
          ) : null}
        </section>
      </div>
    </div>
  );
}
