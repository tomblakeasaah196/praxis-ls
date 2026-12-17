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
import { Segmented } from "@/components/ui/segmented";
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
import { tr } from "@/lib/i18n";
import { priceCostingLine } from "@/lib/costing-api";
import { useIsDesktop } from "@/lib/use-media-query";
import { Checkbox } from "@/components/ui/checkbox";
import type { LineSelection } from "@/lib/client-families-state";
import {
  BLANK_LINE,
  NO_VAT,
  STD_RATE,
  computeTotals,
  defaultVatCode,
  deboursVatChoice,
  deboursVatFromRate,
  lineKey,
  lineVat,
  parseTyped,
  pct,
  priceNote,
  qtyText,
  rateOf,
  vatWords,
  withVatDefault,
  type LineDraft,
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
}: {
  value: number | null | undefined;
  onValue: (next: number | null) => void;
  ariaLabel: string;
  placeholder?: string;
  maxDecimals: number;
  className?: string;
}) {
  // Null while the box is not being edited: it then shows the formatted value.
  const [text, setText] = React.useState<string | null>(null);
  const shown = text ?? qtyText(value, maxDecimals);
  return (
    <Input
      type="text"
      inputMode="decimal"
      className={`num text-right ${className ?? ""}`}
      aria-label={ariaLabel}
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

/* ── The grid ──────────────────────────────────────────────────────────────── */

export function LineGrid({
  lines,
  dossierId,
  serviceTypeId,
  currency,
  exchangeRate = 1,
  vatCodes,
  readOnly,
  onChange,
  familyCell,
  selection,
  fulfilment,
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
  readOnly: boolean;
  onChange: (next: LineDraft[]) => void;
  /** Meeting 6, G2: each line's client family, changed without leaving this
   *  view (client-families.tsx `FamilyPicker`). */
  familyCell?: (l: LineDraft, i: number) => React.ReactNode;
  /** Ticked lines, shared with the By-family view, for "Move to family…". */
  selection?: LineSelection;
}) {
  const isDesktop = useIsDesktop();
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
            !Number(l.unit_cost),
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
          tr("Could not look up a price for this line — enter the unit cost."),
        ),
      );
  };
  const replaceLine = (i: number, line: LineDraft) =>
    onChange(lines.map((l, j) => (j === i ? line : l)));

  /** The VAT control's default — TVA_STD (12768). Every VAT box a new line is
   *  born with lands here unless the catalogue or the user says otherwise. */
  const defaultTax = defaultVatCode(vatCodes);

  /** Patch a line and, if it is a rate-priced débours, re-derive its VAT from
   *  the new net — so changing a quantity or unit cost keeps the VAT honest. */
  const setLineCalc = (i: number, patch: Partial<LineDraft>) => {
    const merged = { ...lines[i], ...patch };
    const rate = rateOf(merged.upstream_vat_rate_percent);
    if (merged.is_disbursement && merged.vat_mode !== "AMOUNT" && rate !== null) {
      merged.upstream_vat_amount = deboursVatFromRate(merged, rate);
    }
    replaceLine(i, merged);
  };

  /** Box 1: pick a tax code (or No VAT); the amount follows from the net.
   *  Keyed by CODE (E2E-10): "No VAT" and TVA_EXPORT are both 0%, and a box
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
      upstream_vat_amount: deboursVatFromRate(lines[i], rate),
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
          deboursVatFromRate(l, rateOf(l.upstream_vat_rate_percent) ?? fallback),
      });
    } else {
      const rate = rateOf(l.upstream_vat_rate_percent) ?? fallback;
      setLine(i, {
        vat_mode: "RATE",
        upstream_vat_rate_percent: rate,
        upstream_vat_tax_code_id:
          l.upstream_vat_tax_code_id ??
          (rateOf(defaultTax?.rate_percent) === rate ? (defaultTax?.tax_code_id ?? null) : null),
        upstream_vat_amount: deboursVatFromRate(l, rate),
      });
    }
  };

  const move = (i: number, delta: number) => {
    const j = i + delta;
    if (j < 0 || j >= lines.length) return;
    const next = [...lines];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  /** One pick of an equipment-varying charge becomes one line PER container
   *  type — the reason 0632 moved equipment off the catalogue and onto the
   *  rate, and why our sheet has 14 lines where legacy's had 18. */
  const pickMulti =
    (at: number) =>
    (id: string, label: string, hit: DictSearchHit, picks: EquipmentPick[]) => {
      const made: LineDraft[] = picks.map((p) =>
        // A picked line is born here, so it gets the TVA_STD default (12768) —
        // rate mode for a débours, the standard code for a service line.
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
          defaultTax,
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
              ? { unit_cost: 0, price_note: null, client_heading: null }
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
          defaultTax,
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
        defaultTax,
      ),
    );
    if (!Number(l.unit_cost))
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
          placeholder={tr("Search a charge…")}
        />
      )}
      <p className="micro mt-0.5 flex flex-wrap items-center gap-1.5">
        {l.item_code && <span className="num">{l.item_code}</span>}
        {l.is_disbursement && <Pill tone="mute">{tr("Débours")}</Pill>}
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
          ariaLabel={`${tr("Quantity")} — ${l.label || tr("line")} ${i + 1}`}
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
  const unitCell = (l: LineDraft, i: number) => (
    <>
      {readOnly ? (
        <span className="num">{amount(l.unit_cost ?? 0)}</span>
      ) : (
        <NumberBox
          ariaLabel={`${tr("Unit cost")} — ${l.label || tr("line")} ${i + 1}`}
          value={l.unit_cost}
          maxDecimals={2}
          // Wide enough for 4,500,000.00 (E2E-33).
          className="min-w-[9.5rem]"
          placeholder={tr("Needs a price")}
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
  /*
   * The VAT cell. Read-only, every line says the same two things the same way
   * (E2E-10): the VAT amount, and in words which VAT it is ("TVA_STD 19.25%",
   * "Supplier VAT TVA_STD 19.25%", "No VAT"). No dashes, no blanks, no mix of
   * amounts on some lines and rates on others.
   */
  const vatReadOnly = (l: LineDraft) => (
    <span className="block text-right">
      <span className="num">{amount(lineVat(l))}</span>
      <span className="micro block">{vatWords(l, vatCodes)}</span>
    </span>
  );
  const vatCell = (l: LineDraft, i: number) => {
    if (readOnly) return vatReadOnly(l);
    if (!l.is_disbursement)
      return (
        <Select
          value={l.tax_code_id || ""}
          aria-label={`${tr("VAT code")} — ${l.label || tr("line")} ${i + 1}`}
          onChange={(e) => {
            const code = vatCodes.find((c) => c.tax_code_id === e.target.value);
            setLine(i, {
              tax_code_id: e.target.value || null,
              tax_rate_percent: rateOf(code?.rate_percent),
            });
          }}
        >
          <option value="">{tr("No VAT")}</option>
          {vatCodes.map((c) => (
            <option key={c.tax_code_id} value={c.tax_code_id}>
              {c.code}
              {rateOf(c.rate_percent) !== null ? ` (${pct(c.rate_percent)})` : ""}
            </option>
          ))}
        </Select>
      );
    // A disbursement: the supplier's own VAT, BUDGETED into the total (12768).
    // It defaults to the standard rate for now (owner, 17/12/2026; the
    // accountant decides later), and the cell SAYS so: "Supplier VAT
    // TVA_STD 19.25%: 19,250.00" (E2E-07).
    const choice = deboursVatChoice(l, vatCodes);
    return (
      <div className="space-y-1">
        <Segmented
          label={`${tr("VAT entry")} — ${l.label || tr("line")} ${i + 1}`}
          value={l.vat_mode || "RATE"}
          options={[
            { value: "RATE", label: tr("Rate") },
            { value: "AMOUNT", label: tr("Amount") },
          ]}
          onChange={(m) => switchDeboursMode(i, m as "RATE" | "AMOUNT")}
        />
        {(l.vat_mode || "RATE") === "RATE" ? (
          <Select
            value={choice}
            aria-label={`${tr("VAT rate")} — ${l.label || tr("line")} ${i + 1}`}
            onChange={(e) => setDeboursRate(i, e.target.value)}
          >
            <option value={NO_VAT}>{tr("No VAT")}</option>
            {vatCodes.map((c) => (
              <option key={c.tax_code_id} value={c.tax_code_id}>
                {c.code}
                {rateOf(c.rate_percent) !== null ? ` (${pct(c.rate_percent)})` : ""}
              </option>
            ))}
            {choice.startsWith("rate:") && (
              <option value={choice}>{pct(l.upstream_vat_rate_percent)}</option>
            )}
          </Select>
        ) : (
          <NumberBox
            ariaLabel={`${tr("VAT amount")} — ${l.label || tr("line")} ${i + 1}`}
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
        )}
        <span className="micro block text-muted-foreground">
          {vatWords(l, vatCodes)}
          {Number(l.upstream_vat_amount) > 0 ? `: ${amount(l.upstream_vat_amount)}` : ""}
        </span>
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
        label={<span className="sr-only">{`${tr("Tick")} ${tr("line")} ${i + 1}`}</span>}
      />
    ) : null;
  const rowActions = (i: number) => (
    <div className="flex gap-1">
      <Button
        size="sm"
        variant="ghost"
        aria-label={`${tr("Move up")} — ${tr("line")} ${i + 1}`}
        disabled={i === 0}
        onClick={() => move(i, -1)}
      >
        ↑
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`${tr("Move down")} — ${tr("line")} ${i + 1}`}
        disabled={i === lines.length - 1}
        onClick={() => move(i, 1)}
      >
        ↓
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`${tr("Remove")} — ${tr("line")} ${i + 1}`}
        onClick={() => onChange(lines.filter((_, j) => j !== i))}
      >
        ✕
      </Button>
    </div>
  );

  if (!isDesktop) {
    /*
     * A PHONE EDITS LINES AS CARDS (owner decision, 28 Sep 2026: full editing
     * on the phone). Seven columns do not fit 390px — the table scrolled
     * sideways, and a quantity typed off-screen is a quantity nobody checks.
     * One card per line: the charge, then quantity and cost side by side, the
     * VAT, and the line's amount where the thumb ends.
     */
    return (
      <ol className="space-y-3" aria-label={tr("Lines")}>
        {lines.map((l, i) => {
          const lineAmount = (Number(l.qty) || 0) * (Number(l.unit_cost) || 0);
          return (
            <li
              key={`${lineKey(l)}-${i}`}
              className="rounded-xl border bg-card p-3 shadow-[var(--shadow-s)]"
            >
              <div className="flex items-start gap-2">
                {selection ? <span className="mt-2">{tickCell(i)}</span> : null}
                <span className="num mt-2 w-5 shrink-0 text-xs text-muted-foreground">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">{chargeCell(l, i)}</div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="micro mb-1 block">{tr("Qty")}</span>
                  {qtyCell(l, i)}
                </label>
                <label className="block">
                  <span className="micro mb-1 block">{tr("Unit cost")}</span>
                  {unitCell(l, i)}
                </label>
              </div>
              <div className="mt-2">
                <span className="micro mb-1 block">{tr("VAT")}</span>
                {vatCell(l, i)}
              </div>
              {familyCell ? (
                <div className="mt-2">
                  <span className="micro mb-1 block">{tr("Family")}</span>
                  {familyCell(l, i)}
                </div>
              ) : null}
              <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2">
                {!readOnly ? rowActions(i) : <span />}
                <span className="num text-base font-semibold text-foreground">
                  {amount(lineAmount)}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <Table>
          <THead>
            <TR>
              {selection && <TH className="w-8"><span className="sr-only">{tr("Ticked")}</span></TH>}
              <TH className="w-10">#</TH>
              <TH>{tr("Charge")}</TH>
              <TH className="w-24 text-right">{tr("Qty")}</TH>
              <TH className="w-40 text-right">{tr("Unit cost")}</TH>
              <TH className="w-52">{tr("VAT")}</TH>
              {familyCell && <TH className="w-52">{tr("Family")}</TH>}
              <TH className="w-32 text-right">{tr("Amount")}</TH>
              {!readOnly && <TH className="w-24" />}
            </TR>
          </THead>
          <TBody>
            {lines.map((l, i) => {
              const lineAmount =
                (Number(l.qty) || 0) * (Number(l.unit_cost) || 0);
              return (
                <TR key={`${lineKey(l)}-${i}`}>
                  {selection && <TD>{tickCell(i)}</TD>}
                  <TD className="num text-muted-foreground">{i + 1}</TD>
                  <TD>{chargeCell(l, i)}</TD>
                  <TD className="text-right">{qtyCell(l, i)}</TD>
                  <TD className="text-right">{unitCell(l, i)}</TD>
                  <TD>{vatCell(l, i)}</TD>
                  {familyCell && <TD>{familyCell(l, i)}</TD>}
                  <TD className="num text-right">{amount(lineAmount)}</TD>
                  {!readOnly && <TD>{rowActions(i)}</TD>}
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
  for (const l of lines) {
    const amt = (Number(l.qty) || 0) * (Number(l.unit_cost) || 0);
    if (l.is_disbursement) {
      passThrough += amt;
      // 12768: a disbursement carries its supplier's VAT, and it is in the
      // total. Kept in its own row rather than folded into the rate bands so a
      // reader can see how much of the VAT is the suppliers', re-billed at cost.
      passThroughVat += Number(l.upstream_vat_amount) || 0;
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
    b.vat += (amt * rate) / 100;
    bands.set(k, b);
  }
  const r = (n: number) => Math.round(n * 100) / 100;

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
                <TD className="num text-right">{amount(r(b.base))}</TD>
                <TD className="num text-right">{amount(r(b.vat))}</TD>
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
              <TD className="num text-right">{amount(r(noCode))}</TD>
              <TD className="num text-right">{amount(0)}</TD>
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
              <TD className="num text-right">{amount(r(passThrough))}</TD>
              <TD className="num text-right">{amount(r(passThroughVat))}</TD>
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
  lines,
  currency,
}: {
  lines: LineDraft[];
  currency: string;
}) {
  const t = computeTotals(lines);
  return (
    <KpiRow stack>
      <KpiTile
        label={tr("Subtotal (HT)")}
        value={amount(t.total_ht)}
        hint={
          t.disbursement_total > 0
            ? `${tr("of which disbursements")} ${amount(t.disbursement_total)}`
            : undefined
        }
      />
      <KpiTile
        label={tr("VAT")}
        value={amount(t.vat_total)}
        hint={
          t.upstream_vat_total > 0
            ? `${tr("of which supplier VAT")} ${amount(t.upstream_vat_total)}`
            : undefined
        }
      />
      <KpiTile
        label={tr("Total estimate")}
        value={money(t.total_ttc, currency)}
      />
    </KpiRow>
  );
}
