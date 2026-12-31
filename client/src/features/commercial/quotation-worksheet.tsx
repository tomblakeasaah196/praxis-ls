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
 * Worksheet  by family, one row each and its lines on demand, or by line
 *            (QUO-01; a person's choice is remembered). A line has what it costs
 *            us, the price Sales types, the amount and the margin; the rest is
 *            behind Details (QUO-06). Each family prints one of
 *            three ways: its lines, one total, or one price Sales types. That
 *            price is kept on the family and shared over its services; what we
 *            pay for the client is not touched (QUO-07).
 * Margin     by family, large totals, and bars drawn from the lines on screen,
 *            so they move as a price is typed, before anything is saved.
 *
 * How many, and at what price for one (owner, 31/12/2026): a family's row takes
 * its quantity, its price for one or its total, and the other follows. VAT is a
 * tick on a line and an amount on its family, and one reason says why a family
 * has lines without it.
 *
 * Everything here reads the page's lines in memory; nothing waits on the server.
 */
import * as React from "react";
import { lineMoney, quotation as shared, rounding, type QuotationFamilyMode, type QuotationFamilyPriceRefusal } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { SearchSelect } from "@/components/ui/search-select";
import { Stat } from "@/components/ui/stat";
import { MeterGroup } from "@/components/ui/meter";
import { CheckIcon, ChevronIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { Segmented } from "@/components/ui/segmented";
import { FamilyPicker } from "@/components/client-families";
import { FigureBox } from "@/components/figure-box";
import { SupplierVatField } from "@/components/supplier-vat";
import { VatReasonField } from "@/components/vat-reason";
import { customFamilies, useFamilyRegistry, useNewFamily } from "@/lib/client-families-state";
import { headingLabel, resolveHeading, type HeadingRef } from "@/lib/client-headings";
import type { WorksheetView } from "@/lib/preferences";
import { useShell } from "@/app/layout/shell-context";
import { type TaxCode } from "@/lib/masterdata-api";
import { asksVatReason, defaultVat, hasVat, vatChoices, vatOfCharge, vatWhenTicked, type CompanyVat } from "@/lib/vat";
import { startingRate } from "@/lib/supplier-vat";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { dictLabel } from "@/lib/dict-label";
import { amount, money, num as figure } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useMediaQuery } from "@/lib/use-media-query";
import type { OwnCost } from "@/lib/quotation-api";
import { leftOutText } from "@/lib/left-out";
import { blankLine, editLine, type QLine } from "./quotation-model";
import { FamilyRows } from "./quotation-families";
import {
  FAMILY_MODE_LABEL,
  countFamily,
  familyBlocks,
  figuresOf,
  hasCost,
  modeOf,
  pct,
  priceTotal,
  priceUnit,
  printFamily,
  reasonOf,
  refusedIn,
  round2,
  settle,
  unitOf,
  vatOf,
  type FamilyBlock,
  type Refusals,
  type Sheet,
} from "./quotation-worksheet-model";

/* ── the worksheet ────────────────────────────────────────────────────────── */

/** Where the columns fit with every figure on one line. Below it, a card a line,
 *  as on the costing sheet: a price typed off-screen is a price nobody checks. */
const COLUMNS_QUERY = "(min-width: 900px)";
/** A family's row has more of them: its quantity, its unit cost and its unit price too. */
const FAMILY_COLUMNS_QUERY = "(min-width: 1160px)";

const VIEW_OPTIONS: { value: WorksheetView; label: string }[] = [
  { value: "FAMILY", label: "By Family" },
  { value: "LINE", label: "By Line" },
];

/** A loss reads in the warning colour: it may be meant, and nothing refuses it. */
const LOSS = "text-warn";

export function Worksheet({
  sheet,
  onSheet,
  registry,
  currency,
  readOnly,
  taxCodes,
  taxCodesDegraded,
  companyVat,
  open,
  onOpen: setOpen,
  asked: reasonsAsked,
}: {
  sheet: Sheet;
  onSheet: (change: (prev: Sheet) => Sheet) => void;
  registry: HeadingRef[];
  currency: string;
  readOnly: boolean;
  taxCodes: TaxCode[];
  taxCodesDegraded: boolean;
  /** What this company charges when a charge's own rule names no VAT. */
  companyVat?: CompanyVat | null;
  /** The keys of the families that are open. */
  open: ReadonlySet<string>;
  onOpen: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>;
  /** Approval was asked for: a service without VAT that does not say why is marked. */
  asked: boolean;
}) {
  const { lines, billing, prices } = sheet;
  const [askFamily, askFamilyDialog] = useNewFamily();
  const blocks = familyBlocks(lines, registry, sheet.familyOrder);
  const customs = customFamilies(lines, registry);
  const decimals = useDecimalsOf()(currency);
  const starting = { vatRate: startingRate(taxCodes, companyVat), decimals };
  const rules = { registry, taxCodes, decimals };
  // Why a family's price cannot stand: with the lines as they are now, or as it was just asked.
  const [asked, setAsked] = React.useState<Refusals>({});
  const refused = readOnly ? {} : { ...asked, ...refusedIn(sheet, rules) };
  /** Every change goes through here, so a family's price is shared again over what it now holds. */
  function change(next: (prev: Sheet) => Sheet) {
    setAsked({});
    onSheet((prev) => settle(next(prev), rules));
  }
  const changeLines = (next: (prev: QLine[]) => QLine[]) => change((s) => ({ ...s, lines: next(s.lines) }));
  const { prefs, setPrefs } = useShell();
  const view = prefs.quotationView ?? "FAMILY";
  const wide = useMediaQuery(view === "FAMILY" ? FAMILY_COLUMNS_QUERY : COLUMNS_QUERY, true);
  const keyOf = (l: QLine) => resolveHeading(l, registry).key;
  const asks = (l: QLine) => asksVatReason(l, taxCodes, companyVat);
  const show = (key: string) => setOpen((now) => new Set(now).add(key));

  function setLine(i: number, patch: Partial<QLine>) {
    // A line that changes family takes its reader along: it would vanish into a closed one.
    const from = keyOf(lines[i]);
    const to = keyOf(editLine(lines[i], patch, starting));
    if (to !== from) show(to);
    // A line that loses its VAT takes the reason its family already gives.
    const after = editLine(lines[i], patch, starting);
    if (asks(after) && !asks(lines[i]) && !after.vat_reason) {
      const given = reasonOf(lines.filter((l) => keyOf(l) === to && asks(l)));
      if (given) patch = { ...patch, vat_reason: given };
    }
    change((s) => ({
      ...s,
      // A price typed on a line of a family whose own price was refused: it is
      // sold line by line now, and prints one total as it would have.
      billing: patch.unit_price !== undefined && refused[from] && s.prices[from] !== undefined ? { ...s.billing, [from]: "TOTAL" } : s.billing,
      lines: s.lines.map((r, idx) => (idx === i ? editLine(r, patch, starting) : r)),
    }));
  }

  function addLine() {
    const line = blankLine(defaultVat(taxCodes, companyVat)?.tax_code_id);
    show(keyOf(line));
    changeLines((l) => [...l, line]);
  }

  function toggle(key: string) {
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  function moveFamily(key: string, step: -1 | 1) {
    const keys = blocks.map((b) => b.heading.key);
    const at = keys.indexOf(key);
    const to = at + step;
    if (at < 0 || to < 0 || to >= keys.length) return;
    [keys[at], keys[to]] = [keys[to], keys[at]];
    change((s) => ({ ...s, familyOrder: keys }));
  }

  /** Take what a family was asked, or keep the sheet and say why it cannot be. */
  function take(asks: { key: string; out: (s: Sheet) => { sheet: Sheet } | { refused: QuotationFamilyPriceRefusal } }[]) {
    let next = sheet;
    const no: Refusals = {};
    for (const { key, out } of asks) {
      const got = out(next);
      if ("sheet" in got) next = got.sheet;
      else no[key] = got.refused;
    }
    if (next !== sheet) onSheet(() => next);
    setAsked(no);
  }
  const setPrice = (key: string, price: number) => take([{ key, out: (s) => priceTotal(s, key, price, rules) }]);
  const setUnit = (key: string, unit: number) => take([{ key, out: (s) => priceUnit(s, key, unit, rules) }]);
  const setCount = (key: string, qty: number | null) => take([{ key, out: (s) => countFamily(s, key, qty, rules) }]);
  const setMode = (key: string, mode: QuotationFamilyMode) => take([{ key, out: (s) => printFamily(s, key, mode, rules) }]);
  // A family of what we pay for the client has no price of its own: its one total says the same.
  const setAll = (mode: QuotationFamilyMode) =>
    take(blocks.map((b) => ({ key: b.heading.key, out: (s) => printFamily(s, b.heading.key, mode === "PRICE" && !hasService(b) ? "TOTAL" : mode, rules) })));

  const nameOf = (b: FamilyBlock) => headingLabel(b.heading);
  const modeFor = (b: FamilyBlock) => modeOf(billing, b.heading.key);
  const hasService = (b: FamilyBlock) => b.rows.some((r) => !r.line.is_disbursement);
  const allId = React.useId();
  /** How they all print, or empty when they differ: read the way `setAll` writes it. */
  const allMode = shared.FAMILY_MODES.find((m) => blocks.every((b) => modeFor(b) === (m === "PRICE" && !hasService(b) ? "TOTAL" : m))) || "";
  /** Sold at the price typed for it: its lines have none of their own to show. */
  const isHeld = (b: FamilyBlock) => modeFor(b) === "PRICE" && prices[b.heading.key] !== undefined && !refused[b.heading.key];

  const prints = (b: FamilyBlock) => (
    <FamilyPrints name={nameOf(b)} mode={modeFor(b)} priced={hasService(b)} readOnly={readOnly} onMode={(m) => setMode(b.heading.key, m)} />
  );
  const each = (b: FamilyBlock) => unitOf(b.rows.map((r) => r.line), (sheet.units || {})[b.heading.key] ?? null, decimals);
  /** What a family's row lets one type; null where there is nothing of ours to price. */
  const box = (b: FamilyBlock, label: string, now: number, places: number, onFigure: (typed: number) => void, more?: { onBlank?: () => void; least?: number }) =>
    readOnly || !hasService(b) ? null : (
      <FamilyFigure label={tv(label, { name: nameOf(b) })} now={now} decimals={places} refused={refused[b.heading.key] !== undefined} onFigure={onFigure} {...more} />
    );
  const price = (b: FamilyBlock) =>
    box(b, "Price of {{name}}", prices[b.heading.key] ?? figuresOf(b.rows.map((r) => r.line), decimals).price, decimals, (typed) => setPrice(b.heading.key, typed));
  const unit = (b: FamilyBlock) => box(b, "Unit price of {{name}}", each(b).unit, 2, (typed) => setUnit(b.heading.key, typed));
  const count = (b: FamilyBlock) =>
    box(b, "Quantity of {{name}}", each(b).qty, 4, (typed) => setCount(b.heading.key, typed), { least: 0.0001, onBlank: () => setCount(b.heading.key, null) });
  /** The lines of a family that owe a reason for having no VAT, and the one they all give. */
  const owing = (b: FamilyBlock) => (readOnly ? [] : b.rows.filter((r) => asks(r.line)));
  const givesOne = (b: FamilyBlock) => reasonOf(owing(b).map((r) => r.line)) !== null;
  const note = (b: FamilyBlock) => {
    const why = refused[b.heading.key];
    const { qty, exact } = each(b);
    const owed = owing(b);
    const parts = [
      why ? <p key="refused" role="alert" className="text-xs font-normal text-bad">{tr(shared.FAMILY_PRICE_REFUSALS[why])}</p> : null,
      exact || readOnly ? null : (
        <p key="inexact" className="text-xs font-normal text-muted-foreground">
          {tv("No unit price times {{qty}} comes to this total, so it prints as 1. Type a unit price to change the total.", { qty: figure(qty) })}
        </p>
      ),
      givesOne(b) ? (
        <VatReasonField
          key="reason"
          className="max-w-xl font-normal"
          name={nameOf(b)}
          value={reasonOf(owed.map((r) => r.line))}
          asked={reasonsAsked}
          onChange={(vat_reason) => {
            const at = new Set(owed.map((r) => r.index));
            changeLines((ls) => ls.map((l, i) => (at.has(i) ? { ...l, vat_reason } : l)));
          }}
        />
      ) : null,
    ].filter(Boolean);
    return parts.length > 0 ? <div className="space-y-1.5">{parts}</div> : null;
  };
  const move = (b: FamilyBlock) => {
    const at = blocks.indexOf(b);
    return readOnly || blocks.length < 2 ? null : <MoveFamily name={nameOf(b)} first={at === 0} last={at === blocks.length - 1} onMove={(step) => moveFamily(b.heading.key, step)} />;
  };
  const linesOf = (b: FamilyBlock, total: boolean) => (
    <FamilyLines
      block={b}
      currency={currency}
      wide={wide}
      readOnly={readOnly}
      total={total}
      taxCodes={taxCodes}
      renderLine={(line, index) => (
        <LineRow
          key={index}
          wide={wide}
          line={line}
          index={index}
          currency={currency}
          readOnly={readOnly}
          held={isHeld(b)}
          taxCodes={taxCodes}
          companyVat={companyVat}
          asked={reasonsAsked}
          reasonAbove={givesOne(b)}
          registry={registry}
          customs={customs}
          onNew={askFamily}
          onPatch={(patch) => setLine(index, patch)}
          onRemove={() => changeLines((rs) => rs.filter((_, idx) => idx !== index))}
        />
      )}
    />
  );

  return (
    <div className="space-y-3">
      {askFamilyDialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label={tr("Worksheet View")} value={view} options={VIEW_OPTIONS.map((o) => ({ ...o, label: tr(o.label) }))} onChange={(v) => setPrefs({ quotationView: v })} />
          {!readOnly ? (
            <Button size="sm" variant="ghost" onClick={addLine}>
              {tr("Add Line")}
            </Button>
          ) : null}
        </div>
        {/* Named, and over the column it sets: as a list that only read "Set All Families" among the views, nobody saw it (QUO-9). */}
        {!readOnly && blocks.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={allId} className="text-sm font-medium">{tr("Print All Families As")}</label>
            <Select id={allId} value={allMode} onChange={(e) => e.target.value && setAll(e.target.value as QuotationFamilyMode)} className="h-8 w-44 py-0 text-sm">
              {allMode ? null : <option value="">{tr("Not All the Same")}</option>}
              {shared.FAMILY_MODES.map((m) => (
                <option key={m} value={m}>
                  {tr(FAMILY_MODE_LABEL[m])}
                </option>
              ))}
            </Select>
            <InfoHint label={tr("About how families print")}>
              {tr("Show Lines prints each line. One Total prints the family as one line with its total. One Price lets you type the family's price: it is shared over its services, and what we pay for the client does not change.")}
            </InfoHint>
          </div>
        ) : null}
      </div>

      {blocks.length === 0 ? <p className="text-sm text-muted-foreground">{tr("No lines yet. Add a line or import a costing.")}</p> : null}

      {view === "FAMILY" && blocks.length > 0 ? (
        <FamilyRows
          blocks={blocks}
          currency={currency}
          wide={wide}
          open={open}
          onToggle={toggle}
          each={each}
          count={count}
          unit={unit}
          price={price}
          vat={(b) => vatOf(b.rows.map((r) => r.line), taxCodes, decimals)}
          prints={prints}
          note={note}
          move={move}
          body={(b) => linesOf(b, false)}
        />
      ) : null}
      {view === "LINE"
        ? blocks.map((b) => (
            <section key={b.heading.key} className="rounded-lg border" aria-label={nameOf(b)}>
              <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2">
                <h3 className="text-sm font-semibold">{nameOf(b)}</h3>
                {move(b)}
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  {prints(b)}
                  {modeFor(b) === "PRICE" ? price(b) : null}
                </span>
                {note(b) ? <div className="basis-full">{note(b)}</div> : null}
              </div>
              {linesOf(b, true)}
            </section>
          ))
        : null}
      {taxCodesDegraded && !readOnly ? <p className="text-right text-xs text-warn">{tr("Some VAT codes could not load; the picker is partial.")}</p> : null}
    </div>
  );
}

/** How a family prints: its lines, one total, or one price where it has a service to price. */
function FamilyPrints({ name, mode, priced, readOnly, onMode }: { name: string; mode: QuotationFamilyMode; priced: boolean; readOnly: boolean; onMode: (m: QuotationFamilyMode) => void }) {
  return (
    <Select aria-label={tv("How {{name}} prints", { name })} value={mode} disabled={readOnly} onChange={(e) => onMode(e.target.value as QuotationFamilyMode)} className="h-8 w-36 py-0 text-sm">
      {shared.FAMILY_MODES.filter((m) => priced || m !== "PRICE" || m === mode).map((m) => (
        <option key={m} value={m}>
          {tr(FAMILY_MODE_LABEL[m])}
        </option>
      ))}
    </Select>
  );
}

/**
 * A figure of a family: how many, the price for one, or its price. Typing a
 * price sells the family at it, whatever it was sold at before. Left blank, or
 * under `least`, it is what it was, or what `onBlank` makes it.
 */
function FamilyFigure({ label, now, decimals, refused, onFigure, onBlank, least = 0 }: {
  label: string;
  now: number;
  decimals: number;
  refused: boolean;
  onFigure: (typed: number) => void;
  onBlank?: () => void;
  least?: number;
}) {
  const [typed, setTyped] = React.useState(String(now));
  // A refused price stays in the box, marked, until something else is changed.
  React.useEffect(() => {
    if (!refused) setTyped(String(now));
  }, [now, refused]);

  function apply() {
    const target = typed.trim() === "" ? NaN : rounding.round(typed, decimals);
    if (!Number.isFinite(target) || target < least) {
      setTyped(String(now));
      onBlank?.();
    } else if (target !== now) onFigure(target);
  }
  return <FigureBox ariaLabel={label} className="ml-auto h-8 w-full min-w-0 px-2" value={typed} invalid={refused} onText={setTyped} onDone={apply} />;
}

function MoveFamily({ name, first, last, onMove }: { name: string; first: boolean; last: boolean; onMove: (step: -1 | 1) => void }) {
  return (
    <span className="flex items-center">
      <Button size="sm" variant="ghost" disabled={first} aria-label={tv("Move {{name}} up", { name })} onClick={() => onMove(-1)}>
        ↑
      </Button>
      <Button size="sm" variant="ghost" disabled={last} aria-label={tv("Move {{name}} down", { name })} onClick={() => onMove(1)}>
        ↓
      </Button>
    </span>
  );
}

/** A family's lines: a table where the columns fit, a card a line where they do not. `total` adds them up under it. */
function FamilyLines({ block, currency, wide, readOnly, total, taxCodes, renderLine }: {
  block: FamilyBlock;
  currency: string;
  wide: boolean;
  readOnly: boolean;
  total: boolean;
  taxCodes: TaxCode[];
  renderLine: (line: QLine, index: number) => React.ReactNode;
}) {
  // The sheet has one currency, said once: lines and sub-totals carry none.
  const fig = (v: unknown) => amount(v, currency);
  const name = headingLabel(block.heading);
  const decimals = useDecimalsOf()(currency);
  const f = figuresOf(block.rows.map((r) => r.line), decimals);
  const vat = vatOf(block.rows.map((r) => r.line), taxCodes, decimals);
  const rows = block.rows.map((r) => renderLine(r.line, r.index));
  if (!wide)
    return (
      <>
        <ul className="divide-y">{rows}</ul>
        {total ? (
          <div className="border-t px-3 py-2 text-sm">
            <p className="flex items-baseline justify-between gap-3 font-semibold">
              <span>{tv("{{name}} Total", { name })}</span>
              <span className="num whitespace-nowrap">{fig(f.price)}</span>
            </p>
            <p className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
              <span>
                {tr("Cost")} <span className="num">{fig(f.cost)}</span>
              </span>
              <span>
                {tr("VAT")} <span className="num">{fig(vat)}</span>
              </span>
              <MarginWords margin={f.margin} percent={f.percent} fig={fig} />
            </p>
          </div>
        ) : null}
      </>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[46rem] text-sm">
        <thead>
          <tr className="whitespace-nowrap text-xs text-muted-foreground">
            <th scope="col" className="px-3 py-1.5 text-left font-medium">{tr("Description")}</th>
            <th scope="col" className="w-20 px-2 py-1.5 text-right font-medium">{tr("Qty")}</th>
            <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Unit Cost")}</th>
            <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Unit Price")}</th>
            <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{`${tr("Amount")} (${currency})`}</th>
            <th scope="col" className="w-14 px-2 py-1.5 text-center font-medium">{tr("VAT")}</th>
            <th scope="col" className="w-28 px-2 py-1.5 text-right font-medium">{tr("Margin")}</th>
            <th scope="col" className="w-16 px-2 py-1.5 text-right font-medium">%</th>
            {readOnly ? null : <th scope="col" className="w-28 px-3 py-1.5"><span className="sr-only">{tr("Details")}</span></th>}
          </tr>
        </thead>
        <tbody>{rows}</tbody>
        {total ? (
          <tfoot>
            <tr className="whitespace-nowrap border-t font-semibold">
              <th scope="row" className="px-3 py-1.5 text-left">{tv("{{name}} Total", { name })}</th>
              <td />
              <td className="num px-2 py-1.5 text-right">{fig(f.cost)}</td>
              <td />
              <td className="num px-2 py-1.5 text-right">{fig(f.price)}</td>
              <td className="num px-2 py-1.5 text-right">{fig(vat)}</td>
              <td className={`num px-2 py-1.5 text-right ${f.margin < 0 ? LOSS : ""}`}>{fig(f.margin)}</td>
              <td className="num px-2 py-1.5 text-right">{pct(f.percent)}</td>
              {readOnly ? null : <td />}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

/** "Margin 457,000 (10.9%)", in the warning colour below zero. */
function MarginWords({ margin, percent, fig }: { margin: number; percent: number | null; fig: (v: unknown) => string }) {
  return (
    <span className={`whitespace-nowrap ${margin < 0 ? LOSS : ""}`}>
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
  held,
  taxCodes,
  companyVat,
  asked,
  reasonAbove,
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
  /** In a family sold at one price: a service shows no price or margin of its own. */
  held: boolean;
  taxCodes: TaxCode[];
  companyVat?: CompanyVat | null;
  asked: boolean;
  /** Its family gives the reason for no VAT, once for all its lines. */
  reasonAbove: boolean;
  registry: HeadingRef[];
  customs: string[];
  onNew: () => Promise<string | null>;
  onPatch: (patch: Partial<QLine>) => void;
  onRemove: () => void;
}) {
  const decimals = useDecimalsOf()(currency);
  const f = figuresOf([l], decimals);
  const fig = (v: unknown) => amount(v, currency);
  const costed = hasCost(l);
  // The family's row carries the price and the margin (QUO-07). What we pay for
  // the client keeps its own.
  const shares = held && !l.is_disbursement;
  const earns = costed && !shares;
  const name = l.label || tv("line {{n}}", { n: i + 1 });
  const standardVat = defaultVat(taxCodes, companyVat)?.tax_code_id ?? null;
  const marginCls = `num whitespace-nowrap px-2 py-1.5 text-right ${f.margin < 0 ? LOSS : "text-muted-foreground"}`;
  const box = l.container ? <Pill tone="blue">{l.container}</Pill> : null;
  const supplierVat = lineMoney.supplierVatOf(l, decimals);
  const taxed = hasVat(l, taxCodes);
  const [open, setOpen] = React.useState(false);
  const detailsId = React.useId();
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
        {l.vat_reason ? <span className="block text-xs text-muted-foreground">{tv("No VAT: {{reason}}", { reason: l.vat_reason })}</span> : null}
      </>
    );
    if (!wide)
      return (
        <li className="space-y-0.5 px-3 py-2 text-sm">
          <p className="flex items-baseline justify-between gap-3">
            <span className="min-w-0">{label}</span>
            {shares ? null : <span className="num whitespace-nowrap font-medium">{fig(f.price)}</span>}
          </p>
          <p className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
            <span className="num">{shares ? `${tr("Qty")} ${figure(l.qty)}` : `${figure(l.qty)} × ${fig(l.unit_price)}`}</span>
            {earns ? <MarginWords margin={f.margin} percent={f.percent} fig={fig} /> : null}
          </p>
        </li>
      );
    return (
      <tr className="border-t">
        <td className="px-3 py-1.5">{label}</td>
        <td className="num whitespace-nowrap px-2 py-1.5 text-right">{figure(l.qty)}</td>
        <td className="num whitespace-nowrap px-2 py-1.5 text-right text-muted-foreground">{costed ? fig(l.unit_cost) : ""}</td>
        <td className="num whitespace-nowrap px-2 py-1.5 text-right">{shares ? "" : fig(l.unit_price)}</td>
        <td className="num whitespace-nowrap px-2 py-1.5 text-right">{shares ? "" : fig(f.price)}</td>
        <td className="px-2 py-1.5 text-center">
          {taxed ? <CheckIcon aria-hidden className="mx-auto text-muted-foreground" /> : null}
          <span className="sr-only">{taxed ? tr("VAT") : tr("No VAT")}</span>
        </td>
        <td className={marginCls}>{earns ? fig(f.margin) : ""}</td>
        <td className="num px-2 py-1.5 text-right text-muted-foreground">{earns ? pct(f.percent) : ""}</td>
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
      onSelect={(r) => {
        // Paid for the client, it is billed at its cost: that is the figure to type next.
        if (r.is_disbursement === true && !costed && !wide) setOpen(true);
        onPatch({
          // Another charge than the costing's: its cost is for Sales to say.
          cost_from_costing: false,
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
          sale_tax_rate_percent: r.sale_tax_rate_percent == null ? null : String(r.sale_tax_rate_percent),
          vat_reason: null,
        });
      }}
      allowFreeText
      onFreeText={(t) => onPatch({ label: t, dictionary_item_id: null })}
    />
  );
  const qty = <FigureBox ariaLabel={tv("Quantity of {{name}}", { name })} className={wide ? "w-20" : ""} value={l.qty} onText={(v) => onPatch({ qty: v })} />;
  const cost = <FigureBox ariaLabel={tv("Unit cost of {{name}}", { name })} className={wide ? "w-32" : ""} value={l.unit_cost} onText={(v) => onPatch({ unit_cost: v })} />;
  // On a computer the costing's cost is read in its column and changed in
  // Details; one the costing did not say is typed in the row.
  const costBeside = wide && !l.cost_from_costing;
  const price = l.is_disbursement ? (
    // Its price is its cost, on screen as on the server (QUO-04).
    <span className={`num gap-1 ${BESIDE_BOX}`}>
      {costed ? fig(l.unit_cost) : ""}
      <InfoHint label={tv("About the price of {{name}}", { name })}>{tr("We pay this for the client, so it is billed at what it costs us. To change the price, change the cost.")}</InfoHint>
    </span>
  ) : shares ? null : (
    <FigureBox ariaLabel={tv("Unit price of {{name}}", { name })} className={wide ? "w-32" : ""} value={l.unit_price} onText={(v) => onPatch({ unit_price: v })} />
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
      aria-label={tv("VAT rate on {{name}}", { name })}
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
  /* A tick, on every line and never opened for (owner, 31/12/2026). Another rate
     than the charge's own is chosen in Details. */
  const ticked = vatWhenTicked(l, taxCodes, companyVat);
  const tick = (
    <Checkbox
      className={wide ? "justify-center" : "items-center"}
      checked={taxed}
      disabled={l.is_disbursement || (!taxed && !ticked)}
      onCheckedChange={(on) => onPatch({ tax_code_id: on ? (ticked?.tax_code_id ?? null) : null })}
      label={wide ? <span className="sr-only">{tv("VAT on {{name}}", { name })}</span> : <>{tr("VAT")} <span className="sr-only">{name}</span></>}
    />
  );
  const remove = (
    <Button size="sm" variant="ghost" className={wide ? "ml-auto" : "-ml-2"} aria-label={tv("Remove {{name}}", { name })} onClick={onRemove}>
      {tr("Remove")}
    </Button>
  );
  /* What a line rarely needs changed waits behind one button (QUO-06): its cost,
     its VAT, the family it prints in, its nature, and taking it away. */
  const details = (
    <Button size="sm" variant="ghost" className={wide ? "" : "-ml-2"} aria-label={tv("Details of {{name}}", { name })} aria-expanded={open} aria-controls={open ? detailsId : undefined} onClick={() => setOpen(!open)}>
      {tr("Details")}
      <ChevronIcon className={cn("transition-transform motion-reduce:transition-none", open ? "" : "-rotate-90")} />
    </Button>
  );
  // Under the charge, not in Details: a reason still owed is seen without opening anything.
  const notes = (
    <>
      {box || supplierVat > 0 ? (
        <span className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
          {box}
          {supplierVat > 0 ? (
            <span>
              {tr("Supplier VAT")} <span className="num">{fig(supplierVat)}</span>
            </span>
          ) : null}
        </span>
      ) : null}
      {!reasonAbove && asksVatReason(l, taxCodes, companyVat) ? (
        <VatReasonField className="pt-1" name={name} value={l.vat_reason} asked={asked} onChange={(vat_reason) => onPatch({ vat_reason })} />
      ) : null}
    </>
  );

  if (!wide)
    return (
      <li className="space-y-2 px-3 py-3">
        {charge}
        <div className="grid grid-cols-2 gap-2">
          <Labelled label={tr("Qty")}>{qty}</Labelled>
          {price ? <Labelled label={tr("Unit Price")}>{price}</Labelled> : null}
        </div>
        {notes}
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-3">
            {details}
            {tick}
          </span>
          <span className="text-right">
            {shares ? null : <span className="num block font-semibold">{fig(f.price)}</span>}
            {earns ? (
              <span className="block text-xs text-muted-foreground"><MarginWords margin={f.margin} percent={f.percent} fig={fig} /></span>
            ) : null}
          </span>
        </div>
        {open ? (
          <div id={detailsId} className="space-y-2 border-t pt-2">
            <div className="grid grid-cols-2 gap-2">
              <Labelled label={tr("Unit Cost")}>{cost}</Labelled>
              <Labelled label={vatLabel}>
                {vat}
                {vatFigure ? <span className="mt-1 block text-right">{vatFigure}</span> : null}
              </Labelled>
            </div>
            <Labelled label={tr("Family")}>{family}</Labelled>
            <div className="flex items-center justify-between gap-3">
              {remove}
              {nature}
            </div>
          </div>
        ) : null}
      </li>
    );
  return (
    <>
      <tr className="border-t align-top">
        <td className="min-w-[14rem] px-3 py-2">
          {charge}
          {notes}
        </td>
        <td className="px-2 py-2">{qty}</td>
        <td className="num px-2 py-2 text-right text-muted-foreground">{costBeside ? cost : <span className={BESIDE_BOX}>{costed ? fig(l.unit_cost) : ""}</span>}</td>
        <td className="px-2 py-2">{price}</td>
        <td className="num px-2 py-2"><span className={BESIDE_BOX}>{shares ? "" : fig(f.price)}</span></td>
        <td className="px-2 py-2"><span className="flex h-10 items-center justify-center">{tick}</span></td>
        <td className={`${marginCls} py-2`}><span className={BESIDE_BOX}>{earns ? fig(f.margin) : ""}</span></td>
        <td className="num px-2 py-2 text-muted-foreground"><span className={BESIDE_BOX}>{earns ? pct(f.percent) : ""}</span></td>
        <td className="px-1 py-2">{details}</td>
      </tr>
      {open ? (
        <tr id={detailsId}>
          <td colSpan={9} className="px-3 pb-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {costBeside ? null : (
                <span className="flex items-center gap-1">
                  <span className="whitespace-nowrap text-xs text-muted-foreground">{tr("Unit Cost")}</span>
                  {cost}
                </span>
              )}
              <span className="flex items-center gap-1">
                <span className="whitespace-nowrap text-xs text-muted-foreground">{vatLabel}</span>
                {vat}
                {vatFigure}
              </span>
              <span className="flex min-w-[14rem] items-center gap-1">
                <span className="text-xs text-muted-foreground">{tr("Family")}</span>
                {family}
              </span>
              {nature}
              {remove}
            </div>
          </td>
        </tr>
      ) : null}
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
        <Stat label={tr("Margin")} value={<span className={size}>{money(f.margin, currency)}</span>} tone={f.margin < 0 ? "warn" : "ok"} />
        <Stat label={tr("Margin %")} value={<span className={size}>{pct(f.percent) || pct(0)}</span>} tone={f.margin < 0 ? "warn" : "ok"} />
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
      <td className={`${cls} ${f.margin < 0 ? LOSS : ""}`}>{fig(f.margin)}</td>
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
              { label: tr("Margin"), value: all.margin, display: money(all.margin, currency), tone: all.margin < 0 ? "warn" : "ok" },
            ]}
          />
          {blocks.length > 1 ? (
            <MeterGroup
              ariaLabel={tr("Margin of each family")}
              rows={blocks.map((b) => ({ label: b.name, value: b.f.margin, display: `${money(b.f.margin, currency)}${b.f.percent === null ? "" : ` · ${pct(b.f.percent)}`}`, tone: b.f.margin < 0 ? "warn" : "ok" }))}
            />
          ) : null}
        </section>
      </div>
    </div>
  );
}
