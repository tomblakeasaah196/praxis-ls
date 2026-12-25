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
import { lineMoney, quotation as shared, rounding, type QuotationFamilyMode } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { SearchSelect } from "@/components/ui/search-select";
import { Stat } from "@/components/ui/stat";
import { MeterGroup } from "@/components/ui/meter";
import { InfoHint } from "@/components/ui/info-hint";
import { FamilyPicker } from "@/components/client-families";
import { FigureBox } from "@/components/figure-box";
import { SupplierVatField } from "@/components/supplier-vat";
import { customFamilies, useFamilyRegistry, useNewFamily } from "@/lib/client-families-state";
import { headingLabel } from "@/lib/client-headings";
import { type TaxCode } from "@/lib/masterdata-api";
import { defaultVat, vatChoices, vatOfCharge, type CompanyVat } from "@/lib/vat";
import { startingRate } from "@/lib/supplier-vat";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { dictLabel } from "@/lib/dict-label";
import { amount, money, num as figure } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useMediaQuery } from "@/lib/use-media-query";
import type { OwnCost } from "@/lib/quotation-api";
import { leftOutText } from "@/lib/left-out";
import { blankLine, editLine, type QLine } from "./quotation-model";
import { FAMILY_MODE_LABEL, familyBlocks, figuresOf, hasCost, modeOf, pct, round2, vatOf, type FamilyBlock } from "./quotation-worksheet-model";

/* ── the worksheet ────────────────────────────────────────────────────────── */

/** Where the columns fit with every figure on one line. Below it, a card a line,
 *  as on the costing sheet: a price typed off-screen is a price nobody checks. */
const COLUMNS_QUERY = "(min-width: 900px)";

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
  companyVat,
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
  /** What this company charges when a charge's own rule names no VAT. */
  companyVat?: CompanyVat | null;
}) {
  const registry = useFamilyRegistry();
  const [askFamily, askFamilyDialog] = useNewFamily();
  const blocks = familyBlocks(lines, registry, familyOrder);
  const customs = customFamilies(lines, registry);
  const starting = { vatRate: startingRate(taxCodes, companyVat), decimals: useDecimalsOf()(currency) };
  const setLine = (i: number, patch: Partial<QLine>) => onChange((rs) => rs.map((r, idx) => (idx === i ? editLine(r, patch, starting) : r)));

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
            <Select aria-label={tr("Set All Families")} value="" onChange={(e) => e.target.value && setAll(e.target.value as QuotationFamilyMode)} className="h-8 w-56 py-0 text-sm">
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
          <Button size="sm" variant="ghost" onClick={() => onChange((l) => [...l, blankLine(defaultVat(taxCodes, companyVat)?.tax_code_id)])}>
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
          renderLine={(line, index, priceLocked, wide) => (
            <LineRow
              key={index}
              wide={wide}
              line={line}
              index={index}
              currency={currency}
              readOnly={readOnly}
              priceLocked={priceLocked}
              taxCodes={taxCodes}
              companyVat={companyVat}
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
  renderLine: (line: QLine, index: number, priceLocked: boolean, wide: boolean) => React.ReactNode;
}) {
  const wide = useMediaQuery(COLUMNS_QUERY, true);
  // The sheet has one currency, said once: lines and sub-totals carry none.
  const fig = (v: unknown) => amount(v, currency);
  const name = headingLabel(block.heading);
  const lines = block.rows.map((r) => r.line);
  const decimals = useDecimalsOf()(currency);
  const f = figuresOf(lines, decimals);
  const [typed, setTyped] = React.useState<string>("");
  const [refused, setRefused] = React.useState<string | null>(null);
  React.useEffect(() => {
    setTyped(String(f.price));
  }, [f.price]);

  function applyPrice() {
    const target = rounding.round(typed, decimals);
    if (!Number.isFinite(target) || target === f.price) return;
    const out = shared.spreadFamilyPrice(lines, target, decimals);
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
            <FigureBox
              ariaLabel={tv("Price of {{name}}", { name })}
              className="h-8 w-36"
              value={typed}
              readOnly={readOnly}
              onText={setTyped}
              onDone={applyPrice}
            />
          ) : null}
        </span>
      </div>
      {refused ? <p className="px-3 pt-2 text-xs text-bad">{refused}</p> : null}
      {wide ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm">
            <thead>
              <tr className="whitespace-nowrap text-xs text-muted-foreground">
                <th scope="col" className="px-3 py-1.5 text-left font-medium">{tr("Description")}</th>
                <th scope="col" className="w-20 px-2 py-1.5 text-right font-medium">{tr("Qty")}</th>
                <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Unit Cost")}</th>
                <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Unit Price")}</th>
                <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{`${tr("Amount")} (${currency})`}</th>
                <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Margin")}</th>
                <th scope="col" className="w-16 px-2 py-1.5 text-right font-medium">%</th>
              </tr>
            </thead>
            <tbody>{block.rows.map((r) => renderLine(r.line, r.index, mode === "PRICE", true))}</tbody>
            <tfoot>
              <tr className="whitespace-nowrap border-t font-semibold">
                <th scope="row" className="px-3 py-1.5 text-left">{tv("{{name}} Total", { name })}</th>
                <td />
                <td className="num px-2 py-1.5 text-right">{fig(f.cost)}</td>
                <td />
                <td className="num px-2 py-1.5 text-right">{fig(f.price)}</td>
                <td className={`num px-2 py-1.5 text-right ${f.margin < 0 ? "text-bad" : ""}`}>{fig(f.margin)}</td>
                <td className="num px-2 py-1.5 text-right">{pct(f.percent)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <>
          <ul className="divide-y">{block.rows.map((r) => renderLine(r.line, r.index, mode === "PRICE", false))}</ul>
          <div className="border-t px-3 py-2 text-sm">
            <p className="flex items-baseline justify-between gap-3 font-semibold">
              <span>{tv("{{name}} Total", { name })}</span>
              <span className="num whitespace-nowrap">{fig(f.price)}</span>
            </p>
            <p className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
              <span>
                {tr("Cost")} <span className="num">{fig(f.cost)}</span>
              </span>
              <MarginWords margin={f.margin} percent={f.percent} fig={fig} />
            </p>
          </div>
        </>
      )}
    </section>
  );
}

/** "Margin 457,000 (10.9%)", in red below zero. */
function MarginWords({ margin, percent, fig }: { margin: number; percent: number | null; fig: (v: unknown) => string }) {
  return (
    <span className={`whitespace-nowrap ${margin < 0 ? "text-bad" : ""}`}>
      {tr("Margin")} <span className="num">{`${fig(margin)}${percent === null ? "" : ` (${pct(percent)})`}`}</span>
    </span>
  );
}

/** A figure beside the row's boxes: on their middle line, not above it. */
const BESIDE_BOX = "flex h-10 items-center justify-end whitespace-nowrap";
const Labelled = ({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) => (
  <div className={cn("min-w-0", className)}>
    <span className="micro mb-1 block" aria-hidden="true">{label}</span>
    {children}
  </div>
);

/** A dictionary row's name in the reader's language. */
const chargeName = (r: Record<string, unknown>) =>
  dictLabel({
    label_en: r.label_en == null ? null : String(r.label_en),
    label_fr: r.label_fr == null ? null : String(r.label_fr),
    code: r.code == null ? null : String(r.code),
  });

function LineRow({
  line: l,
  index: i,
  wide,
  currency,
  readOnly,
  priceLocked,
  taxCodes,
  companyVat,
  registry,
  customs,
  onNew,
  onPatch,
  onRemove,
}: {
  line: QLine;
  index: number;
  /** A row of the table, or a card of its own where the columns do not fit. */
  wide: boolean;
  currency: string;
  readOnly: boolean;
  priceLocked: boolean;
  taxCodes: TaxCode[];
  companyVat?: CompanyVat | null;
  registry: ReturnType<typeof useFamilyRegistry>;
  customs: string[];
  onNew: () => Promise<string | null>;
  onPatch: (patch: Partial<QLine>) => void;
  onRemove: () => void;
}) {
  const decimals = useDecimalsOf()(currency);
  const f = figuresOf([l], decimals);
  const fig = (v: unknown) => amount(v, currency);
  const costed = hasCost(l);
  const name = l.label || tv("line {{n}}", { n: i + 1 });
  const standardVat = defaultVat(taxCodes, companyVat)?.tax_code_id ?? null;
  const marginCls = `num whitespace-nowrap px-2 py-1.5 text-right ${f.margin < 0 ? "text-bad" : "text-muted-foreground"}`;
  const box = l.container ? <Pill tone="blue">{l.container}</Pill> : null;
  const supplierVat = lineMoney.supplierVatOf(l, decimals);
  // Billed at what it cost us: it has no margin to show, and none to type.
  const atCost = l.is_disbursement && !lineMoney.pricedOffCost(l);
  if (readOnly) {
    const label = (
      <>
        {l.label}
        {l.is_disbursement ? <span className="ml-1 text-xs text-muted-foreground">({tr("disbursement")})</span> : null}
        {box ? <span className="ml-2">{box}</span> : null}
        {supplierVat > 0 ? (
          <span className="block text-xs text-muted-foreground">
            {tr("Supplier VAT")} <span className="num">{fig(supplierVat)}</span>
          </span>
        ) : null}
      </>
    );
    if (!wide)
      return (
        <li className="space-y-0.5 px-3 py-2 text-sm">
          <p className="flex items-baseline justify-between gap-3">
            <span className="min-w-0">{label}</span>
            <span className="num whitespace-nowrap font-medium">{fig(f.price)}</span>
          </p>
          <p className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
            <span className="num">{`${figure(l.qty)} × ${fig(l.unit_price)}`}</span>
            {atCost ? <span>{tr("At Cost")}</span> : costed ? <MarginWords margin={f.margin} percent={f.percent} fig={fig} /> : null}
          </p>
        </li>
      );
    return (
      <tr className="border-t">
        <td className="px-3 py-1.5">{label}</td>
        <td className="num whitespace-nowrap px-2 py-1.5 text-right">{figure(l.qty)}</td>
        <td className="num whitespace-nowrap px-2 py-1.5 text-right text-muted-foreground">{costed ? fig(l.unit_cost) : ""}</td>
        <td className="num whitespace-nowrap px-2 py-1.5 text-right">{fig(l.unit_price)}</td>
        <td className="num whitespace-nowrap px-2 py-1.5 text-right">{fig(f.price)}</td>
        {atCost ? (
          <td colSpan={2} className="whitespace-nowrap px-2 py-1.5 text-right text-xs text-muted-foreground">{tr("At Cost")}</td>
        ) : (
          <>
            <td className={marginCls}>{costed ? fig(f.margin) : ""}</td>
            <td className="num px-2 py-1.5 text-right text-muted-foreground">{costed ? pct(f.percent) : ""}</td>
          </>
        )}
      </tr>
    );
  }

  /* Each control once: the table and the card render the same ones. */
  const charge = (
    <SearchSelect
      // Only what a client may be billed (E2E-75); the server refuses the rest.
      path="/financial-dictionary?billed=true"
      value={l.label || null}
      placeholder={tr("Pick from the dictionary or type a description")}
      getLabel={(r) => [r.code, chargeName(r)].filter(Boolean).join(" · ")}
      getKey={(r) => String(r.dictionary_item_id)}
      onSelect={(r) =>
        onPatch({
          dictionary_item_id: String(r.dictionary_item_id),
          label: chargeName(r),
          // Another charge is not the one priced for that container.
          container_type_ref_id: null,
          container: "",
          client_heading: null,
          client_heading_code: r.client_heading_code == null ? null : String(r.client_heading_code),
          client_heading_fr: r.client_heading_fr == null ? null : String(r.client_heading_fr),
          client_heading_en: r.client_heading_en == null ? null : String(r.client_heading_en),
          is_disbursement: r.is_disbursement === true,
          // The charge's own VAT, as on the costing (E2E-10): it used to
          // stay at "No VAT" until somebody noticed.
          tax_code_id:
            r.is_disbursement === true
              ? null
              : (vatOfCharge({ sale_tax_code_id: r.sale_tax_code_id == null ? null : String(r.sale_tax_code_id) }, taxCodes, companyVat)?.tax_code_id ?? null),
        })
      }
      allowFreeText
      onFreeText={(t) => onPatch({ label: t, dictionary_item_id: null })}
    />
  );
  const qty = <FigureBox ariaLabel={tv("Quantity of {{name}}", { name })} className={wide ? "w-20" : ""} value={l.qty} onText={(v) => onPatch({ qty: v })} />;
  const cost = <FigureBox ariaLabel={tv("Unit cost of {{name}}", { name })} className={wide ? "w-32" : ""} value={l.unit_cost} onText={(v) => onPatch({ unit_cost: v })} />;
  const price = l.is_disbursement ? (
    // Its price is its cost, on screen as on the server (QUO-04).
    <span className={`num ${BESIDE_BOX}`} title={tr("Billed at what it cost us")}>
      {costed ? fig(l.unit_cost) : ""}
    </span>
  ) : (
    <FigureBox
      ariaLabel={tv("Unit price of {{name}}", { name })}
      className={wide ? "w-32" : ""}
      value={l.unit_price}
      readOnly={priceLocked}
      title={priceLocked ? tr("Set by the family's price") : undefined}
      onText={(v) => onPatch({ unit_price: v })}
    />
  );
  // A catalogue charge keeps the catalogue's nature, as on the costing sheet
  // (E2E-09); only a line typed freely chooses.
  const nature = l.dictionary_item_id ? (
    <span className="text-xs text-muted-foreground">{l.is_disbursement ? tr("Disbursement") : tr("Service")}</span>
  ) : (
    <Checkbox
      checked={l.is_disbursement}
      onCheckedChange={(v) => onPatch({ is_disbursement: v, tax_code_id: v ? null : (l.tax_code_id ?? standardVat) })}
      label={<span className="text-xs text-muted-foreground">{tr("Disbursement")}</span>}
    />
  );
  const family = <FamilyPicker line={l} index={i} registry={registry} customs={customs} onNew={onNew} onPick={(heading) => onPatch({ client_heading: heading })} />;
  const vat = l.is_disbursement ? (
    <SupplierVatField name={name} vat={l} net={l} codes={taxCodes} prefer={standardVat} currency={currency} onChange={onPatch} compact={wide} />
  ) : (
    <Select
      value={l.tax_code_id ?? ""}
      aria-label={tv("VAT on {{name}}", { name })}
      onChange={(e) => onPatch({ tax_code_id: e.target.value || null })}
      className={wide ? "h-8 py-0 text-xs" : ""}
    >
      <option value="">{tr("No VAT")}</option>
      {vatChoices(taxCodes, { keep: l.tax_code_id, prefer: standardVat }).map((c) => (
        <option key={c.tax_code_id} value={c.tax_code_id}>
          {c.label}
        </option>
      ))}
    </Select>
  );
  // The rate is the choice; the VAT is an amount, as it prints. A charge paid
  // for the client carries its supplier's, which says its own amount.
  const vatFigure = l.is_disbursement ? null : <span className="num whitespace-nowrap text-xs text-foreground">{fig(vatOf([l], taxCodes, decimals))}</span>;
  const vatLabel = l.is_disbursement ? tr("Supplier VAT") : tr("VAT");
  const remove = (
    <Button size="sm" variant="ghost" className={wide ? "ml-auto" : "-ml-2"} aria-label={tv("Remove {{name}}", { name })} onClick={onRemove}>
      {tr("Remove")}
    </Button>
  );

  if (!wide)
    return (
      <li className="space-y-2 px-3 py-3">
        {charge}
        <div className="grid grid-cols-2 gap-2">
          <Labelled label={tr("Qty")}>{qty}</Labelled>
          <Labelled label={tr("Unit Cost")}>{cost}</Labelled>
          {/* What is paid for the client is billed at its cost, just above. */}
          {l.is_disbursement ? null : <Labelled label={tr("Unit Price")}>{price}</Labelled>}
          <Labelled label={vatLabel} className={l.is_disbursement ? "col-span-2" : ""}>
            {vat}
            {vatFigure ? <span className="mt-1 block text-right">{vatFigure}</span> : null}
          </Labelled>
        </div>
        <Labelled label={tr("Family")}>{family}</Labelled>
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            {remove}
            {nature}
            {box}
          </span>
          <span className="text-right">
            <span className="num block font-semibold">{fig(f.price)}</span>
            {atCost ? (
              <span className="block text-xs text-muted-foreground">{tr("At Cost")}</span>
            ) : costed ? (
              <span className="block text-xs text-muted-foreground"><MarginWords margin={f.margin} percent={f.percent} fig={fig} /></span>
            ) : null}
          </span>
        </div>
      </li>
    );
  return (
    <>
      <tr className="border-t align-top">
        <td className="min-w-[14rem] px-3 pt-2">{charge}</td>
        <td className="px-2 pt-2">{qty}</td>
        <td className="px-2 pt-2">{cost}</td>
        <td className="px-2 pt-2">{price}</td>
        <td className="num px-2 pt-2"><span className={BESIDE_BOX}>{fig(f.price)}</span></td>
        {atCost ? (
          <td colSpan={2} className="px-2 pt-2 text-xs text-muted-foreground"><span className={BESIDE_BOX}>{tr("At Cost")}</span></td>
        ) : (
          <>
            <td className={`${marginCls} pt-2`}><span className={BESIDE_BOX}>{costed ? fig(f.margin) : ""}</span></td>
            <td className="num px-2 pt-2 text-muted-foreground"><span className={BESIDE_BOX}>{costed ? pct(f.percent) : ""}</span></td>
          </>
        )}
      </tr>
      <tr>
        <td colSpan={7} className="px-3 pb-2 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            {nature}
            {box}
            <span className="flex min-w-[14rem] items-center gap-1">
              <span className="text-xs text-muted-foreground">{tr("Family")}</span>
              {family}
            </span>
            <span className="flex items-center gap-1">
              <span className="whitespace-nowrap text-xs text-muted-foreground">{vatLabel}</span>
              {vat}
              {vatFigure}
            </span>
            {remove}
          </div>
        </td>
      </tr>
    </>
  );
}

/* ── the totals, under the worksheet and on the margin tab ────────────────── */

export function Totals({ lines, currency, taxCodes, ownCost = 0, large = false }: {
  lines: QLine[];
  currency: string;
  taxCodes: TaxCode[];
  /** What the costing counted and nobody is billed: our cost all the same. */
  ownCost?: number;
  large?: boolean;
}) {
  const decimals = useDecimalsOf()(currency);
  const f = figuresOf(lines, decimals, ownCost);
  const vat = vatOf(lines, taxCodes, decimals);
  // Large is for reading across a desk; two on a phone, three on a laptop, so
  // an amount never breaks from its currency.
  const size = `whitespace-nowrap ${large ? "text-base sm:text-lg lg:text-2xl" : ""}`;
  return (
    <div className="space-y-1">
      <div className={`grid grid-cols-2 gap-2 sm:grid-cols-3 ${large ? "2xl:grid-cols-6" : "xl:grid-cols-6"}`}>
        <Stat label={tr("Cost")} value={<span className={size}>{money(f.cost, currency)}</span>} />
        <Stat label={tr("Price (HT)")} value={<span className={size}>{money(f.price, currency)}</span>} tone="accent" />
        <Stat label={tr("Margin")} value={<span className={size}>{money(f.margin, currency)}</span>} tone={f.margin < 0 ? "bad" : "ok"} />
        <Stat label={tr("Margin %")} value={<span className={size}>{pct(f.percent) || pct(0)}</span>} tone={f.margin < 0 ? "bad" : "ok"} />
        <Stat label={tr("VAT")} value={<span className={size}>{money(vat, currency)}</span>} />
        <Stat label={tr("Total (TTC)")} value={<span className={size}>{money(round2(f.price + vat), currency)}</span>} />
      </div>
      {ownCost > 0 ? (
        <p className="text-xs text-muted-foreground">{tv("The cost counts {{amount}} of our own costs, not billed.", { amount: money(ownCost, currency) })}</p>
      ) : null}
      {f.uncosted > 0 ? (
        <p className="text-xs text-muted-foreground">
          {f.uncosted === 1
            ? tr("1 line has no cost yet; it counts as costing nothing.")
            : tv("{{count}} lines have no cost yet; they count as costing nothing.", { count: f.uncosted })}
        </p>
      ) : null}
    </div>
  );
}

function FamilyFigures({ name, f, fig, total = false }: { name: string; f: ReturnType<typeof figuresOf>; fig: (v: unknown) => string; total?: boolean }) {
  const cls = "num whitespace-nowrap py-1.5 pl-3 text-right";
  return (
    <tr className={total ? "border-t font-semibold" : "border-t"}>
      <th scope="row" className={`py-1.5 text-left ${total ? "" : "font-normal"}`}>{name}</th>
      <td className={cls}>{fig(f.cost)}</td>
      <td className={cls}>{fig(f.price)}</td>
      <td className={`${cls} ${f.margin < 0 ? "text-bad" : ""}`}>{fig(f.margin)}</td>
      <td className={cls}>{pct(f.percent)}</td>
    </tr>
  );
}

/** The Margin tab: by family, the totals large, and bars that move as prices are typed. */
export function MarginView({ lines, currency, taxCodes, familyOrder, ownCost = 0, ownCosts = null }: {
  lines: QLine[];
  currency: string;
  taxCodes: TaxCode[];
  familyOrder: string[] | null;
  /** What the costing counted and nobody is billed, and which charges those are. */
  ownCost?: number;
  ownCosts?: OwnCost[] | null;
}) {
  const registry = useFamilyRegistry();
  const decimals = useDecimalsOf()(currency);
  const blocks = familyBlocks(lines, registry, familyOrder).map((b) => ({ name: headingLabel(b.heading), f: figuresOf(b.rows.map((r) => r.line), decimals) }));
  const all = figuresOf(lines, decimals, ownCost);
  const rows = ownCost > 0 ? [...blocks, { name: tr("Our Own Costs, Not Billed"), f: figuresOf([], decimals, ownCost) }] : blocks;
  const wide = useMediaQuery("(min-width: 640px)", true);
  const fig = (v: unknown) => amount(v, currency);
  return (
    <div className="space-y-4">
      <Totals lines={lines} currency={currency} taxCodes={taxCodes} ownCost={ownCost} large />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="lux-card min-w-0 p-4" aria-labelledby="m-family">
          <h3 id="m-family" className="mb-2 text-sm font-semibold">{tr("Margin by Family")}</h3>
          {wide ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="py-1.5 text-left font-medium">{`${tr("Family")} (${currency})`}</th>
                  <th scope="col" className="py-1.5 text-right font-medium">{tr("Cost")}</th>
                  <th scope="col" className="py-1.5 text-right font-medium">{tr("Price")}</th>
                  <th scope="col" className="py-1.5 text-right font-medium">{tr("Margin")}</th>
                  <th scope="col" className="py-1.5 text-right font-medium">%</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <FamilyFigures key={b.name} name={b.name} f={b.f} fig={fig} />
                ))}
              </tbody>
              <tfoot>
                <FamilyFigures name={tr("Total")} f={all} fig={fig} total />
              </tfoot>
            </table>
          ) : (
            <ul className="divide-y text-sm">
              {[...rows, { name: tr("Total"), f: all }].map((b, i) => (
                <li key={b.name} className={`py-2 ${i === rows.length ? "font-semibold" : ""}`}>
                  <p className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0">{b.name}</span>
                    <MarginWords margin={b.f.margin} percent={b.f.percent} fig={fig} />
                  </p>
                  <p className="num text-xs font-normal text-muted-foreground">{`${tr("Cost")} ${fig(b.f.cost)} · ${tr("Price")} ${fig(b.f.price)}`}</p>
                </li>
              ))}
            </ul>
          )}
          {ownCosts && ownCosts.length > 0 ? <p className="mt-2 text-xs text-muted-foreground">{leftOutText(ownCosts, currency)}</p> : null}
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
