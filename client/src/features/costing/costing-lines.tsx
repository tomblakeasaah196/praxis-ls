/**
 * The costing worksheet's line grid, its VAT panel and its footer.
 *
 * Split out of the sheet because the sheet is already the largest screen in the
 * module and these three are one concern: what the file will cost, line by
 * line, and what that adds up to.
 *
 * ── WHAT THE CATALOGUE DECIDES, AND WHAT THE USER DECIDES ──────────────────
 *
 * The legacy sheet asked the user to tick a VAT box per line, and it defaulted
 * to ticked. The supplied sample sheet shows the result: `#-1047 Customs Duties
 * & Taxes` charged 19.25% VAT, on a customs duty, which is a disbursement and
 * can never carry our output tax. So nature and VAT are DERIVED here — from the
 * dictionary item the line was picked from — and the controls that would let
 * you contradict the catalogue are disabled with the reason shown, not hidden.
 * The database agrees: `chk_disbursement_no_tax` refuses a pass-through line
 * carrying a tax code.
 *
 * ── FLAT, NOT GROUPED ──────────────────────────────────────────────────────
 *
 * Lines render in `line_no` order and nothing else. Grouping by the dictionary
 * `subcategory` was considered and dropped (Q14): a costing is read as a total,
 * and sub-headings turn a fourteen-row sheet into five sections of three.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Panel } from "@/components/ui/panel";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { InfoHint } from "@/components/ui/info-hint";
import { DictionaryFinder } from "@/components/dictionary-finder";
import type { DictSearchHit, Fulfilment } from "@/lib/masterdata-api";
import { dictLabel } from "@/lib/dict-label";
import type { EquipmentPick } from "@/components/equipment-step";
// Lines and sub-totals carry NO currency: the sheet has one, named in its
// header and printed on the grand total (meeting 5). `money` is for that total.
import { money, amount } from "@/lib/format";
import { cn } from "@/lib/cn";
import { tn, tr, tv } from "@/lib/i18n";
import { priceCostingLine } from "@/lib/costing-api";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useMediaQuery } from "@/lib/use-media-query";
import { useSelectOnEntry } from "@/lib/use-select-on-entry";
import { Checkbox } from "@/components/ui/checkbox";
import { STD_RATE } from "@/lib/supplier-vat";
import { defaultVat, vatChoices, vatOfCharge, type CompanyVat } from "@/lib/vat";
import type { LineSelection } from "@/lib/client-families-state";
import {
  BLANK_LINE,
  NO_VAT,
  deboursVatChoice,
  deboursVatFromRate,
  lineKey,
  lineNet,
  lineVat,
  moveTo,
  noPrice,
  parseTyped,
  pct,
  priceNote,
  qtyText,
  rateOf,
  vatWords,
  withVatDefault,
  type LineDraft,
  type SheetTotals,
  type VatCode,
} from "./costing-model";

/* ── Numbers as the house writes them (E2E-33) ─────────────────────────────── */

/**
 * A number box that READS in the house format and EDITS as typed: grouped
 * ("4,500,000") while you look at it, the plain figure while you type in it.
 * A `type="number"` box can show neither grouping nor a figure that wide
 * (E2E-33: "254866.0000", a unit cost box too narrow for 4,500,000).
 */
function NumberBox({
  value,
  onValue,
  ariaLabel,
  placeholder,
  maxDecimals,
  className,
  invalid,
}: {
  value: number | null | undefined;
  onValue: (next: number | null) => void;
  ariaLabel: string;
  placeholder?: string;
  maxDecimals: number;
  className?: string;
  /** Something is missing here: what, is said above the sheet. */
  invalid?: boolean;
}) {
  // Null while the box is not being edited: it then shows the formatted value.
  const [text, setText] = React.useState<string | null>(null);
  const shown = text ?? qtyText(value, maxDecimals);
  const box = useSelectOnEntry(text !== null);
  return (
    <Input
      ref={box}
      type="text"
      inputMode="decimal"
      className={cn("num text-right", invalid && "border-bad", className)}
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      value={shown}
      placeholder={placeholder}
      onFocus={() => setText(value === null || value === undefined ? "" : String(value))}
      onBlur={() => setText(null)}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseTyped(e.target.value);
        if (n !== undefined) onValue(n);
      }}
    />
  );
}

/**
 * A line's number, which can be typed (COST-4): "2" sends the line to the second
 * place and the others shift. Enter or Tab moves it and stays on it, so the next
 * number can follow; leaving the box moves it too; Escape changes nothing.
 */
function PositionBox({ at, count, label, onMove }: { at: number; count: number; label: string; onMove: (to: number, stay: boolean) => void }) {
  const [text, setText] = React.useState<string | null>(null);
  const box = useSelectOnEntry(text !== null);
  const typed = () => {
    const n = text !== null && /^\d+$/.test(text.trim()) ? Number(text) : NaN;
    const to = Math.min(Math.max(n, 1), count) - 1;
    return Number.isNaN(to) || to === at ? null : to;
  };
  /** True when the line moved. Said once: the blur that follows finds nothing typed. */
  const commit = (stay: boolean) => {
    const to = typed();
    setText(stay && to === null ? String(at + 1) : null);
    if (to !== null) onMove(to, stay);
    return to !== null;
  };
  return (
    <Input
      ref={box}
      type="text"
      inputMode="numeric"
      enterKeyHint="done"
      autoComplete="off"
      data-line-position={at + 1}
      className="num w-11 px-1 text-center"
      aria-label={label}
      value={text ?? String(at + 1)}
      onFocus={() => setText(String(at + 1))}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => commit(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && text !== String(at + 1)) {
          e.stopPropagation();
          setText(String(at + 1));
        } else if (e.key === "Enter") {
          e.preventDefault();
          commit(true);
        } else if (e.key === "Tab" && typed() !== null) {
          e.preventDefault();
          commit(true);
        }
      }}
    />
  );
}

/* ── The grid ──────────────────────────────────────────────────────────────── */

/** Where eight columns fit with every figure readable. Below it, a card a line. */
const GRID_QUERY = "(min-width: 1280px)";
/** The choice that turns a supplier's VAT from a rate into an amount off the bill. */
const TYPED_VAT = "typed";

export function LineGrid({
  lines,
  dossierId,
  serviceTypeId,
  currency,
  exchangeRate = 1,
  vatCodes,
  companyVat,
  readOnly,
  onChange,
  familyCell,
  selection,
  fulfilment,
  markUnpriced = false,
}: {
  lines: LineDraft[];
  /** Who this costing charges (meeting 6, F2) — a client's file is "billed":
   *  the picker presets the débours row of a service and the guard flags our
   *  own cost on it. */
  fulfilment?: Fulfilment | null;
  dossierId?: string | null;
  /** Scopes the charge picker to this file's service. Without it the finder
   *  offers all 165 catalogue items instead of the ~20 mapped to this service —
   *  which is what it did before this screen passed it. */
  serviceTypeId?: string | null;
  currency: string;
  /** The sheet's ONE rate: 1 <currency> = exchangeRate XAF. Prices fetched for
   *  a hand-picked line arrive already converted at it. */
  exchangeRate?: number;
  vatCodes: VatCode[];
  /** What this company charges when a charge's own rule names no VAT. */
  companyVat?: CompanyVat | null;
  readOnly: boolean;
  onChange: (next: LineDraft[]) => void;
  /** Meeting 6, G2: each line's client family, changed without leaving this
   *  view (client-families.tsx `FamilyPicker`). */
  familyCell?: (l: LineDraft, i: number) => React.ReactNode;
  /** Ticked lines, shared with the By-family view, for "Move to family…". */
  selection?: LineSelection;
  /** The sheet was not submitted for want of a price: mark the boxes that are empty. */
  markUnpriced?: boolean;
}) {
  const wide = useMediaQuery(GRID_QUERY, true);
  const decimals = useDecimalsOf()(currency);
  const fig = (v: unknown) => amount(v, currency);
  const setLine = (i: number, patch: Partial<LineDraft>) =>
    onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  // The price arrives AFTER the pick has already been applied, so the patch
  // must land on the grid as it is THEN, not on the `lines` this render closed
  // over — otherwise a quantity typed while the request was in flight is lost.
  const toast = useToast();
  const latest = React.useRef({ lines, onChange });
  latest.current = { lines, onChange };

  /**
   * Price a hand-picked line (meeting 5, 01:01:49 — "it doesn't give the
   * cost"). Same server cascade as Suggest: the file's carrier, then the
   * item's standard rate — converted server-side into THIS sheet's currency at
   * THIS sheet's rate, so a rate card in XAF lands in an EUR sheet as EUR. The
   * line is found again by identity, and only a line nobody has priced by hand
   * yet is filled — a person's number always wins.
   *
   * A rate in a currency with no quote on file (NO_FX) is not guessed: the
   * line stays unpriced and its note says what the rate card said.
   */
  const fillPrice = (id: string, containerTypeRefId: string | null) => {
    priceCostingLine({
      dictionaryItemId: id,
      dossierId: dossierId || null,
      containerTypeRefId,
      sheet: { currency, exchangeRateToXaf: exchangeRate },
    })
      .then((p) => {
        if (p.price_source === "NONE") return;
        const { lines: now, onChange: emit } = latest.current;
        const at = now.findIndex(
          (l) =>
            l.dictionary_item_id === id &&
            (l.container_type_ref_id || null) === containerTypeRefId &&
            noPrice(l),
        );
        if (at < 0) return;
        const next = [...now];
        next[at] =
          p.unit_cost === null
            ? { ...now[at], price_note: priceNote(p) }
            : {
                ...now[at],
                unit_cost: p.unit_cost,
                base_unit_cost: p.unit_cost_xaf ?? null,
                price_note: priceNote(p),
              };
        emit(next);
      })
      // Pricing is a convenience: on failure the line stays as picked and the
      // person types the cost — but they are TOLD, so a 0 is never mistaken
      // for "this charge has no rate".
      .catch(() =>
        toast.info(
          tr("Could not look up a price for this line. Enter the unit cost."),
        ),
      );
  };
  const replaceLine = (i: number, line: LineDraft) =>
    onChange(lines.map((l, j) => (j === i ? line : l)));

  /** The VAT a new line starts with (12768): the company's standard rate, unless
   *  the charge's own sale rule or the user says otherwise (E2E-10). */
  const defaultTax = defaultVat(vatCodes, companyVat);

  /** Patch a line and, if it is a rate-priced débours, re-derive its VAT from
   *  the new net — so changing a quantity or unit cost keeps the VAT honest. */
  const setLineCalc = (i: number, patch: Partial<LineDraft>) => {
    const merged = { ...lines[i], ...patch };
    const rate = rateOf(merged.upstream_vat_rate_percent);
    if (merged.is_disbursement && merged.vat_mode !== "AMOUNT" && rate !== null) {
      merged.upstream_vat_amount = deboursVatFromRate(merged, rate, decimals);
    }
    replaceLine(i, merged);
  };

  /** Box 1: pick a tax code (or No VAT); the amount follows from the net.
   *  Keyed by CODE (E2E-10): "No VAT" and the export rate are both 0%, and a box
   *  keyed by rate reloaded one as the other. */
  const setDeboursRate = (i: number, choice: string) => {
    const code = vatCodes.find((c) => c.tax_code_id === choice);
    const rate =
      choice === NO_VAT
        ? 0
        : code
          ? (rateOf(code.rate_percent) ?? 0)
          : (rateOf(choice.replace(/^rate:/, "")) ?? 0);
    setLine(i, {
      vat_mode: "RATE",
      upstream_vat_rate_percent: rate,
      upstream_vat_tax_code_id: code ? code.tax_code_id : null,
      upstream_vat_amount: deboursVatFromRate(lines[i], rate, decimals),
    });
  };

  /** Toggle a débours between the rate box (default) and the free-text amount. */
  const switchDeboursMode = (i: number, mode: "RATE" | "AMOUNT") => {
    const l = lines[i];
    const fallback = rateOf(defaultTax?.rate_percent) ?? STD_RATE;
    if (mode === "AMOUNT") {
      setLine(i, {
        vat_mode: "AMOUNT",
        upstream_vat_rate_percent: null,
        upstream_vat_tax_code_id: null,
        // Carry the current figure across so switching does not blank it.
        upstream_vat_amount:
          l.upstream_vat_amount ??
          deboursVatFromRate(l, rateOf(l.upstream_vat_rate_percent) ?? fallback, decimals),
      });
    } else {
      const rate = rateOf(l.upstream_vat_rate_percent) ?? fallback;
      setLine(i, {
        vat_mode: "RATE",
        upstream_vat_rate_percent: rate,
        upstream_vat_tax_code_id:
          l.upstream_vat_tax_code_id ??
          (rateOf(defaultTax?.rate_percent) === rate ? (defaultTax?.tax_code_id ?? null) : null),
        upstream_vat_amount: deboursVatFromRate(l, rate, decimals),
      });
    }
  };

  // Where the caret goes once the lines are redrawn in their new order.
  const root = React.useRef<HTMLElement | null>(null);
  const holdRoot = (el: HTMLElement | null) => {
    root.current = el;
  };
  const follow = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (follow.current === null) return;
    root.current?.querySelector<HTMLInputElement>(`[data-line-position="${follow.current + 1}"]`)?.focus();
    follow.current = null;
  });

  const move = (i: number, to: number, stay = false) => {
    if (to < 0 || to >= lines.length) return;
    // Ticks are kept by place: they go with their lines.
    if (selection?.selected.size) {
      const ticks = moveTo(lines.map((_, j) => selection.selected.has(j)), i, to);
      const on = ticks.flatMap((ticked, j) => (ticked ? [j] : []));
      selection.clear();
      selection.setMany(on, true);
    }
    if (stay) follow.current = to;
    onChange(moveTo(lines, i, to));
  };
  /** The number of a line: typed to move it, or only read. */
  const placeCell = (l: LineDraft, i: number) =>
    readOnly || lines.length < 2 ? (
      i + 1
    ) : (
      <PositionBox
        at={i}
        count={lines.length}
        label={tv("Position of {{line}}, line {{n}} of {{count}}", { line: l.label || tr("line"), n: i + 1, count: lines.length })}
        onMove={(to, stay) => move(i, to, stay)}
      />
    );

  /** One pick of an equipment-varying charge becomes one line PER container
   *  type — the reason 0632 moved equipment off the catalogue and onto the
   *  rate, and why our sheet has 14 lines where legacy's had 18. */
  const pickMulti =
    (at: number) =>
    (id: string, label: string, hit: DictSearchHit, picks: EquipmentPick[]) => {
      const made: LineDraft[] = picks.map((p) =>
        // A picked line is born here, so it gets its default VAT (12768): rate
        // mode for a débours, the charge's own sale VAT for a service line.
        withVatDefault(
          {
            ...BLANK_LINE,
            dictionary_item_id: id,
            label,
            is_disbursement: hit.is_disbursement === true,
            container_type_ref_id: p.container_type_ref_id,
            container_type_label: p.label,
            qty: p.qty || 1,
            client_heading_code: hit.client_heading_code ?? null,
            client_heading_fr: hit.client_heading_fr ?? null,
            client_heading_en: hit.client_heading_en ?? null,
          },
          vatOfCharge(hit, vatCodes, companyVat),
          decimals,
        ),
      );
      if (!made.length) return;
      onChange([...lines.slice(0, at), ...made, ...lines.slice(at + 1)]);
      for (const p of picks) fillPrice(id, p.container_type_ref_id || null);
    };

  const pickOne =
    (i: number) => (id: string, label: string, hit?: DictSearchHit) => {
      // A DIFFERENT charge on this row: the old charge's price is not this one's.
      const changed = (lines[i].dictionary_item_id || "") !== (id || "");
      replaceLine(
        i,
        withVatDefault(
          {
            ...lines[i],
            ...(changed
              ? { unit_cost: null, price_note: null, client_heading: null }
              : {}),
            dictionary_item_id: id || undefined,
            label: id ? label : "",
            client_heading_code: id ? (hit?.client_heading_code ?? null) : null,
            client_heading_fr: id ? (hit?.client_heading_fr ?? null) : null,
            client_heading_en: id ? (hit?.client_heading_en ?? null) : null,
            // Nature comes from the catalogue, not from a checkbox the user ticks.
            is_disbursement: id ? hit?.is_disbursement === true : false,
            container_type_ref_id: undefined,
            container_type_label: undefined,
            // Clear the previous VAT decision so the default re-applies for the
            // line's new nature (a service line just turned débours, or back).
            tax_code_id: undefined,
            tax_rate_percent: undefined,
            upstream_vat_rate_percent: undefined,
            upstream_vat_tax_code_id: undefined,
            upstream_vat_amount: undefined,
            vat_mode: undefined,
          },
          vatOfCharge(id ? hit : null, vatCodes, companyVat),
          decimals,
        ),
      );
      if (id && changed) fillPrice(id, null);
    };

  /**
   * The guard's one-tap switch (F2): the same service in its other fulfilment
   * mode. Quantity and container type stay — the work is the same, only who
   * pays for it changes — while the nature, the VAT decision and the heading
   * follow the new row, and an unpriced line is priced for it.
   */
  const switchSibling = (i: number) => (to: DictSearchHit) => {
    const l = lines[i];
    replaceLine(
      i,
      withVatDefault(
        {
          ...l,
          dictionary_item_id: to.dictionary_item_id,
          label: dictLabel(to),
          item_code: to.code,
          client_heading: null,
          client_heading_code: to.client_heading_code ?? null,
          client_heading_fr: to.client_heading_fr ?? null,
          client_heading_en: to.client_heading_en ?? null,
          is_disbursement: to.is_disbursement === true,
          tax_code_id: undefined,
          tax_rate_percent: undefined,
          upstream_vat_rate_percent: undefined,
          upstream_vat_tax_code_id: undefined,
          upstream_vat_amount: undefined,
          vat_mode: undefined,
        },
        vatOfCharge(to, vatCodes, companyVat),
        decimals,
      ),
    );
    if (noPrice(l))
      fillPrice(to.dictionary_item_id, l.container_type_ref_id || null);
  };

  /*
   * Each cell's control, once. The desktop table and the phone cards below
   * render the SAME controls — a second copy of the VAT boxes for the phone
   * would be the copy that drifts from the one the total is built from.
   */
  const chargeCell = (l: LineDraft, i: number) => (
    <>
      {readOnly ? (
        <span className="text-sm font-medium text-foreground">
          {l.label}
          {l.container_type_label && (
            <Pill tone="blue" className="ml-2">
              {l.container_type_label}
            </Pill>
          )}
        </span>
      ) : (
        <DictionaryFinder
          value={l.dictionary_item_id}
          valueLabel={l.label}
          dossierId={dossierId || null}
          serviceTypeId={serviceTypeId || null}
          onPick={pickOne(i)}
          onPickMulti={pickMulti(i)}
          fulfilment={fulfilment}
          onSwitchSibling={switchSibling(i)}
          // A line can hold a name and no charge (an import, the assistant): it says which it is.
          placeholder={l.label ? tv("Pick the charge: {{line}}", { line: l.label }) : tr("Search a charge…")}
        />
      )}
      <p className="micro mt-0.5 flex flex-wrap items-center gap-1.5">
        {l.item_code && <span className="num">{l.item_code}</span>}
        {l.is_disbursement && <Pill tone="mute">{tr("Disbursement")}</Pill>}
        {l.container_type_label && !readOnly && (
          <Pill tone="blue">{l.container_type_label}</Pill>
        )}
        {l.price_note && <span>{l.price_note}</span>}
      </p>
    </>
  );
  const qtyCell = (l: LineDraft, i: number) => (
    <>
      {readOnly ? (
        <span className="num">{qtyText(l.qty)}</span>
      ) : (
        <NumberBox
          ariaLabel={`${tr("Quantity")}, ${l.label || tr("line")} ${i + 1}`}
          value={l.qty}
          maxDecimals={4}
          // Blank is a real state: a per-day charge has no
          // quantity anything on the file can supply, and a
          // plausible wrong number gets approved.
          placeholder={tr("Qty")}
          onValue={(qty) => setLineCalc(i, { qty })}
        />
      )}
    </>
  );
  // Nobody has priced it: the box says so, and the line comes to nothing yet.
  const unitCell = (l: LineDraft, i: number) => (
    <>
      {readOnly ? (
        noPrice(l) ? <span className="micro">{tr("No price yet")}</span> : <span className="num">{fig(l.unit_cost)}</span>
      ) : (
        <NumberBox
          ariaLabel={`${tr("Unit cost")}, ${l.label || tr("line")} ${i + 1}`}
          value={l.unit_cost}
          maxDecimals={2}
          // Wide enough for 4,500,000.00 (E2E-33).
          className="min-w-[9.5rem]"
          placeholder={tr("No price yet")}
          invalid={markUnpriced && noPrice(l) && Boolean(l.label || l.dictionary_item_id)}
          onValue={(unit_cost) =>
            setLineCalc(i, {
              unit_cost,
              // A typed price is in the sheet's currency now;
              // the next conversion starts from it.
              base_unit_cost: null,
            })
          }
        />
      )}
    </>
  );
  const net = (l: LineDraft) => (noPrice(l) ? "" : fig(lineNet(l, decimals)));
  /** A supplier's VAT typed off its bill stands without a price; one worked out from a rate does not. */
  const vat = (l: LineDraft) =>
    noPrice(l) && !(l.is_disbursement && l.vat_mode === "AMOUNT") ? "" : fig(lineVat(l, decimals));
  /*
   * The VAT cell. Read-only, every line says the same two things the same way
   * (E2E-10): the VAT amount, and in words which VAT it is ("VAT 19.25%",
   * "Supplier VAT 19.25%", "No VAT"). No dashes, no blanks, no codes, no mix of
   * amounts on some lines and rates on others.
   */
  const vatReadOnly = (l: LineDraft) => (
    <span className="block text-right">
      <span className="num">{vat(l)}</span>
      <span className="micro block">{vatWords(l, vatCodes)}</span>
    </span>
  );
  /** What the rate chosen above comes to. The VAT itself is an amount, always
      shown (owner, 23/12/2026), as it prints; a disbursement says whose it is. */
  const vatAmount = (l: LineDraft) => (
    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
      <span className="micro text-muted-foreground">{l.is_disbursement ? tr("Supplier VAT") : tr("VAT")}</span>
      <span className="num ml-auto text-sm text-foreground">{vat(l)}</span>
    </span>
  );
  const vatCell = (l: LineDraft, i: number) => {
    if (readOnly) return vatReadOnly(l);
    if (!l.is_disbursement)
      return (
        <div className="space-y-1">
          <Select
            value={l.tax_code_id || ""}
            aria-label={tv("VAT code, {{line}} {{n}}", { line: l.label || tr("line"), n: i + 1 })}
            onChange={(e) => {
              const code = vatCodes.find((c) => c.tax_code_id === e.target.value);
              setLine(i, {
                tax_code_id: e.target.value || null,
                tax_rate_percent: rateOf(code?.rate_percent),
              });
            }}
          >
            <option value="">{tr("No VAT")}</option>
            {vatChoices(vatCodes, { keep: l.tax_code_id, prefer: defaultTax?.tax_code_id }).map((c) => (
              <option key={c.tax_code_id} value={c.tax_code_id}>
                {c.label}
              </option>
            ))}
          </Select>
          {vatAmount(l)}
        </div>
      );
    // A disbursement: the supplier's own VAT, BUDGETED into the total (12768).
    // It defaults to the standard rate for now (owner, 17/12/2026; the
    // accountant decides later), and the cell SAYS whose it is and how much:
    // "Supplier VAT 19,250" (E2E-07). A supplier's zero rate is "No VAT", said
    // once. The rare bill whose VAT is no clean rate is one more choice in the
    // same list, not a second control on every line.
    const choice = deboursVatChoice(l, vatCodes);
    const typed = l.vat_mode === "AMOUNT";
    return (
      <div className="space-y-1">
        <Select
          value={typed ? TYPED_VAT : choice}
          aria-label={tv("VAT rate, {{line}} {{n}}", { line: l.label || tr("line"), n: i + 1 })}
          onChange={(e) =>
            e.target.value === TYPED_VAT ? switchDeboursMode(i, "AMOUNT") : setDeboursRate(i, e.target.value)
          }
        >
          <option value={NO_VAT}>{tr("No VAT")}</option>
          {vatChoices(vatCodes, { keep: choice, prefer: defaultTax?.tax_code_id, zero: false }).map((c) => (
            <option key={c.tax_code_id} value={c.tax_code_id}>
              {c.label}
            </option>
          ))}
          {!typed && choice.startsWith("rate:") && (
            <option value={choice}>{`${tr("VAT")} ${pct(l.upstream_vat_rate_percent)}`}</option>
          )}
          <option value={TYPED_VAT}>{tr("Type the Amount")}</option>
        </Select>
        {typed ? (
          <NumberBox
            ariaLabel={`${tr("VAT amount")}, ${l.label || tr("line")} ${i + 1}`}
            placeholder={tr("VAT amount")}
            value={l.upstream_vat_amount}
            maxDecimals={2}
            onValue={(v) =>
              setLine(i, {
                vat_mode: "AMOUNT",
                upstream_vat_rate_percent: null,
                upstream_vat_tax_code_id: null,
                upstream_vat_amount: v,
                base_upstream_vat: null,
              })
            }
          />
        ) : null}
        {typed ? <span className="micro block text-muted-foreground">{tr("Supplier VAT")}</span> : vatAmount(l)}
      </div>
    );
  };
  const tickCell = (i: number) =>
    selection ? (
      <Checkbox
        checked={selection.selected.has(i)}
        onCheckedChange={() => selection.toggle(i)}
        // The name is beside it in the row; the label says which ROW, so the
        // line's own words are not printed twice (a screen reader reads both).
        label={<span className="sr-only">{tv("Tick line {{n}}", { n: i + 1 })}</span>}
      />
    ) : null;
  const rowActions = (i: number) => (
    <div className="flex gap-1">
      <Button
        size="sm"
        variant="ghost"
        aria-label={tv("Move up, line {{n}}", { n: i + 1 })}
        disabled={i === 0}
        onClick={() => move(i, i - 1)}
      >
        ↑
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={tv("Move down, line {{n}}", { n: i + 1 })}
        disabled={i === lines.length - 1}
        onClick={() => move(i, i + 1)}
      >
        ↓
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={tv("Remove, line {{n}}", { n: i + 1 })}
        onClick={() => onChange(lines.filter((_, j) => j !== i))}
      >
        ✕
      </Button>
    </div>
  );

  if (!wide) {
    /*
     * A PHONE EDITS LINES AS CARDS (owner decision, 28 Sep 2026: full editing
     * on the phone), and so does a tablet. The columns do not fit — the table
     * scrolled sideways, or squeezed a quantity until it could not be read, and
     * a quantity nobody can read is a quantity nobody checks.
     * One card per line: the charge, then quantity and cost side by side, the
     * VAT, and the line's amount where the thumb ends.
     */
    return (
      <ol ref={holdRoot} className="space-y-3" aria-label={tr("Lines")}>
        {lines.map((l, i) => {
          return (
            <li
              key={`${lineKey(l)}-${i}`}
              className="rounded-xl border bg-card p-3 shadow-[var(--shadow-s)]"
            >
              <div className="flex items-start gap-2">
                {selection ? <span className="mt-2">{tickCell(i)}</span> : null}
                <span className={cn("num shrink-0 text-xs text-muted-foreground", (readOnly || lines.length < 2) && "mt-2 w-5")}>
                  {placeCell(l, i)}
                </span>
                <div className="min-w-0 flex-1">{chargeCell(l, i)}</div>
              </div>
              {/* The price keeps the room it needs; the quantity takes the rest. */}
              <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(9.5rem,1.4fr)] gap-2">
                <label className="block min-w-0">
                  <span className="micro mb-1 block">{tr("Qty")}</span>
                  {qtyCell(l, i)}
                </label>
                <label className="block min-w-0">
                  <span className="micro mb-1 block">{tr("Unit cost")}</span>
                  {unitCell(l, i)}
                </label>
              </div>
              {readOnly ? (
                // Read, not edited: which VAT, and its amount, on one line.
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="micro">{vatWords(l, vatCodes)}</span>
                  <span className="num text-sm">{vat(l)}</span>
                </div>
              ) : (
                <div className="mt-2">
                  <span className="micro mb-1 block">{tr("VAT")}</span>
                  {vatCell(l, i)}
                </div>
              )}
              {familyCell ? (
                <div className={cn("mt-2", readOnly && "flex items-baseline justify-between gap-2")}>
                  <span className={cn("micro", !readOnly && "mb-1 block")}>{tr("Family")}</span>
                  {familyCell(l, i)}
                </div>
              ) : null}
              <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2">
                {!readOnly ? rowActions(i) : <span className="micro">{noPrice(l) ? tr("No price yet") : tr("Amount")}</span>}
                <span className="num text-base font-semibold text-foreground">{net(l)}</span>
              </div>
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <div className="space-y-2" ref={holdRoot}>
      <div className="overflow-x-auto">
        <Table>
          <THead>
            <TR>
              {selection && <TH className="w-8 pr-0"><span className="sr-only">{tr("Ticked")}</span></TH>}
              <TH className={cn("px-2", readOnly ? "w-8" : "w-14")}>#</TH>
              <TH className="px-2">{tr("Charge")}</TH>
              <TH className="w-24 px-2 text-right">{tr("Qty")}</TH>
              <TH className="w-36 px-2 text-right">{tr("Unit Cost")}</TH>
              <TH className={cn("w-40 px-2", readOnly && "text-right")}>{tr("VAT")}</TH>
              {familyCell && <TH className="w-48 px-2">{tr("Family")}</TH>}
              <TH className="w-28 px-2 text-right">{tr("Amount")}</TH>
              {!readOnly && <TH className="w-24 pl-0" />}
            </TR>
          </THead>
          <TBody>
            {lines.map((l, i) => {
              return (
                <TR key={`${lineKey(l)}-${i}`}>
                  {selection && <TD className="pr-0">{tickCell(i)}</TD>}
                  <TD className="num px-2 text-muted-foreground">{placeCell(l, i)}</TD>
                  <TD className="min-w-[12.5rem] px-2">{chargeCell(l, i)}</TD>
                  <TD className="min-w-[5.25rem] px-2 text-right">{qtyCell(l, i)}</TD>
                  <TD className="min-w-[8.25rem] px-2 text-right">{unitCell(l, i)}</TD>
                  <TD className="min-w-[9.75rem] px-2">{vatCell(l, i)}</TD>
                  {familyCell && <TD className="min-w-[10rem] px-2">{familyCell(l, i)}</TD>}
                  <TD className="num px-2 text-right">{net(l)}</TD>
                  {!readOnly && <TD className="pl-0">{rowActions(i)}</TD>}
                </TR>
              );
            })}
          </TBody>
        </Table>
      </div>
      {/* 12768: the upstream-VAT figures used to live in a separate panel below
          the grid. They are now the two boxes in each débours line's VAT cell,
          so what a reader sees on the line is what the total is built from. */}
    </div>
  );
}

/* ── The VAT panel and the footer ──────────────────────────────────────────── */

/**
 * VAT, grouped by rate, with the suppliers' own VAT on disbursements in a row
 * of its own.
 *
 * A single "VAT: 192,500" line cannot be checked. Grouped by rate against the
 * base it was charged on, it can be, and the untaxed bucket is where a
 * mis-classified line shows up. No "(PT)" and no dashes (owner, 17/12/2026):
 * every row says what it is in words and shows a figure, zero included.
 */
export function VatPanel({
  lines,
  currency,
}: {
  lines: LineDraft[];
  currency: string;
}) {
  const bands = new Map<string, { rate: number; base: number; vat: number }>();
  let passThrough = 0;
  let passThroughVat = 0;
  let noCode = 0;
  const decimals = useDecimalsOf()(currency);
  for (const l of lines) {
    const amt = lineNet(l, decimals);
    if (l.is_disbursement) {
      passThrough += amt;
      // 12768: a disbursement carries its supplier's VAT, and it is in the
      // total. Kept in its own row rather than folded into the rate bands so a
      // reader can see how much of the VAT is the suppliers', re-billed at cost.
      passThroughVat += lineVat(l, decimals);
      continue;
    }
    const rate = rateOf(l.tax_rate_percent) ?? 0;
    if (!l.tax_code_id) {
      noCode += amt;
      continue;
    }
    const k = String(rate);
    const b = bands.get(k) || { rate, base: 0, vat: 0 };
    b.base += amt;
    b.vat += lineVat(l, decimals);
    bands.set(k, b);
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  const fig = (v: unknown) => amount(v, currency);

  return (
    <Panel title={`${tr("VAT")} · ${currency}`}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Rate")}</TH>
            <TH className="text-right">{tr("Base")}</TH>
            <TH className="text-right">{tr("VAT")}</TH>
          </TR>
        </THead>
        <TBody>
          {[...bands.values()]
            .sort((a, b) => b.rate - a.rate)
            .map((b) => (
              <TR key={b.rate}>
                <TD>{pct(b.rate)}</TD>
                <TD className="num text-right">{fig(r(b.base))}</TD>
                <TD className="num text-right">{fig(r(b.vat))}</TD>
              </TR>
            ))}
          {noCode > 0 && (
            <TR>
              <TD>
                <span className="inline-flex items-center gap-1">
                  {tr("No VAT")}
                  <InfoHint label={tr("About No VAT")}>
                    {tr("No tax code picked on these lines.")}
                  </InfoHint>
                </span>
              </TD>
              <TD className="num text-right">{fig(r(noCode))}</TD>
              <TD className="num text-right">{fig(0)}</TD>
            </TR>
          )}
          {passThrough > 0 && (
            <TR>
              <TD>
                <span className="inline-flex items-center gap-1">
                  {tr("Supplier VAT on disbursements")}
                  <InfoHint label={tr("About supplier VAT on disbursements")}>
                    {tr(
                      "Disbursements are re-billed at cost. The VAT on them is the supplier's, paid on the client's behalf, and it is budgeted into the total. Each line shows its rate.",
                    )}
                  </InfoHint>
                </span>
              </TD>
              <TD className="num text-right">{fig(r(passThrough))}</TD>
              <TD className="num text-right">{fig(r(passThroughVat))}</TD>
            </TR>
          )}
        </TBody>
      </Table>
    </Panel>
  );
}

/** The footer: the legacy sheet's three figures, with the suppliers' VAT on
 *  disbursements inside them and named in the VAT tile (12768). */
export function TotalsFooter({
  totals: t,
  currency,
  unpriced = 0,
}: {
  totals: SheetTotals;
  currency: string;
  /** Charges nobody has priced yet: the total is short of them, and says so. */
  unpriced?: number;
}) {
  const fig = (v: unknown) => amount(v, currency);
  return (
    <KpiRow stack>
      <KpiTile
        label={tr("Subtotal (HT)")}
        value={fig(t.total_ht)}
        hint={
          t.disbursement_total > 0
            ? `${tr("of which disbursements")} ${fig(t.disbursement_total)}`
            : undefined
        }
      />
      <KpiTile
        label={tr("VAT")}
        value={fig(t.vat_total)}
        hint={
          t.upstream_vat_total > 0
            ? `${tr("of which supplier VAT")} ${fig(t.upstream_vat_total)}`
            : undefined
        }
      />
      <KpiTile
        label={tr("Total Estimate")}
        value={money(t.total_ttc, currency)}
        hint={unpriced > 0 ? tn(unpriced, "1 charge without a price", "{{n}} charges without a price") : undefined}
        tone={unpriced > 0 ? "warn" : "accent"}
      />
    </KpiRow>
  );
}
