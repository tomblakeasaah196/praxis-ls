/**
 * Suggest — the standard charge set for an operations file, offered for picking.
 *
 * WHY IT IS A PREVIEW AND NOT AN INSERT. The legacy sheet had a Suggest button
 * that loaded every line for the service straight onto the worksheet
 * (costing-module.php:1896-1975), and the sample sheet it produced has eighteen
 * rows of which several were deleted by hand afterwards. The lines that need a
 * human — the ones with no rate on file, and the per-day charges nothing can
 * count — are exactly the ones you want to see BEFORE they are on your sheet,
 * not after.
 *
 * CORE, THEN "MORE CHARGES" (meeting 5, 01:36:48 → 01:42:48). The dialog used
 * to open on a Basic / Advanced / Full choice; the tenant found that one more
 * decision than the job needs. It now opens with the service's CORE charges
 * ticked, and every other charge mapped to the service sits unticked in one
 * collapsed, searchable "More charges for this service" section. There is no
 * tier vocabulary left on this screen; the dictionary's "Core for this
 * service" tick decides which list a charge is in.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { InfoHint } from "@/components/ui/info-hint";
import { EmptyState } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { SkeletonTable } from "@/components/ui/skeleton";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { amount, dateFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { regimeLabel } from "@/features/masterdata/entity-labels";
import { cn } from "@/lib/cn";
import { defaultVat, type CompanyVat } from "@/lib/vat";
import * as api from "@/lib/costing-api";
import {
  suggestionKey as keyOf,
  fromSuggestion,
  qtyText,
  vatWords,
  withVatDefault,
  type VatCode,
} from "./costing-model";
import { boxName } from "@/lib/container-types";
import { dictLabel, readerName } from "@/lib/dict-label";
import { Segmented } from "@/components/ui/segmented";
import { answerLabel } from "@/lib/dictionary-sibling";

/** The line's name in the reader's language (lib/dict-label). */
const labelOf = (l: api.SuggestedLine) =>
  dictLabel({ label_en: l.label_en ?? l.label, label_fr: l.label_fr }) ||
  l.label;

/** Why this quantity, in words a person can check. */
const BASIS_NOTE: Record<api.SuggestedLine["qty_basis"], string> = {
  CONTAINERS: "one line per container type on the file",
  GROSS_WEIGHT: "from the file's gross weight",
  CHARGEABLE_WEIGHT:
    "from the file's chargeable weight, else the higher of gross and volume weight",
  VOLUME: "from the file's volume",
  PACKAGES: "from the file's package count",
  DEFAULT: "once per file",
  TYPED: "nothing on the file can tell us, so type it",
};

/** Where the price came from. A rate scoped to no carrier is the item's
 *  fallback, NOT this carrier's price, and saying so stops "MSC rate card"
 *  appearing beside a number MSC never quoted. */
function priceNote(
  l: api.SuggestedLine,
  carrier: string | null,
): string | null {
  // Converted into the sheet's currency: say from what, so an EUR figure on an
  // XAF rate card is never a mystery to the approver.
  const from =
    l.source_unit_cost != null && l.source_currency
      ? ` · ${amount(l.source_unit_cost, l.source_currency)} ${l.source_currency}`
      : "";
  return withFrom(scopeNote(l, carrier), from);
}
const withFrom = (note: string | null, from: string) =>
  note ? note + from : from ? from.slice(3) : null;

function scopeNote(
  l: api.SuggestedLine,
  carrier: string | null,
): string | null {
  if (l.price_source === "NONE") return null;
  if (l.price_source === "NO_FX")
    return tr("No exchange rate on file to convert this rate");
  if (l.price_source === "CATALOGUE_DEFAULT") return tr("Catalogue default");
  const eff = l.effective_from
    ? `, ${tr("from")} ${dateFmt(l.effective_from)}`
    : "";
  if (l.rate_scope === "CARRIER_AND_TYPE")
    return `${carrier || tr("Carrier")} · ${boxName(l)}${eff}`;
  if (l.rate_scope === "CARRIER") return `${carrier || tr("Carrier")}${eff}`;
  if (l.rate_scope === "TYPE") return `${boxName(l)}${eff}`;
  return tr("Default rate") + eff;
}

function LineRow({
  line,
  checked,
  onToggle,
  carrier,
  onSwitch,
  vatCodes,
  companyVat,
  currency,
}: {
  line: api.SuggestedLine;
  checked: boolean;
  onToggle: (next: boolean) => void;
  carrier: string | null;
  /** A service in several fulfilment modes: switch the suggestion to another. */
  onSwitch?: (siblingId: string) => void;
  /** The sheet's tax codes: the VAT shown is what the line WILL carry. */
  vatCodes: VatCode[];
  currency: string;
  companyVat?: CompanyVat | null;
}) {
  const decimals = useDecimalsOf()(currency);
  const note = priceNote(line, carrier);
  const siblings = line.siblings || [];
  // E2E-07: say the VAT the imported line will actually carry, worked out by
  // the very function the import uses, so the dialog and the sheet cannot
  // disagree (it used to say "No VAT" on lines that arrived at 19.25%).
  const carried = vatWords(
    withVatDefault(fromSuggestion(line), defaultVat(vatCodes, companyVat), decimals),
    vatCodes,
  );
  return (
    <div
      className={cn(
        "grid grid-cols-[auto_1fr_auto] items-start gap-3 rounded-lg border px-3 py-2",
        checked ? "bg-card" : "bg-muted/30 opacity-70",
      )}
    >
      <Checkbox
        checked={checked}
        onCheckedChange={onToggle}
        // The accessible name has to identify WHICH line, because a screen
        // reader hearing "Demurrage" twice on one file cannot tell the 45' from
        // the 40'. The visible label is the row body beside it.
        label={
          <span className="sr-only">
            {labelOf(line)}
            {line.container_type_label ? `, ${boxName(line)}` : ""}
          </span>
        }
      />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="num micro text-muted-foreground">
            {line.item_code}
          </span>
          <span className="text-sm font-medium text-foreground">
            {labelOf(line)}
          </span>
          {line.container_type_label && (
            <Pill tone="blue">{boxName(line)}</Pill>
          )}
          {line.is_disbursement && <Pill tone="mute">{tr("Disbursement")}</Pill>}
          {/* A span, so the Pill keeps the words as written ("VAT 19.25%"). */}
          <Pill tone="mute"><span>{carried}</span></Pill>
        </div>
        <p className="micro mt-0.5">
          {line.qty === null
            ? `${tr("Quantity")}: ${tr(BASIS_NOTE.TYPED)}`
            : `${tr("Qty")} ${qtyText(line.qty)}, ${tr(BASIS_NOTE[line.qty_basis])}`}
          {note ? ` · ${note}` : ""}
        </p>
        {/* One row per service (meeting 6, F2): the file presets how it is
            charged, and one tap moves the suggestion to the other mode. */}
        {siblings.length > 1 && onSwitch && (
          <div className="mt-1.5">
            <Segmented
              // Whole sentences: on a phone each one wraps instead of leaving the screen.
              className="max-w-full [&>button]:whitespace-normal [&>button]:text-left"
              label={tv("How is {{line}} charged on this file?", { line: labelOf(line) })}
              value={line.dictionary_item_id}
              onChange={(id) => onSwitch(id)}
              options={siblings.map((s) => ({
                value: s.dictionary_item_id,
                label: answerLabel(s.mode),
              }))}
            />
          </div>
        )}
      </div>
      <div className="text-right">
        {line.unit_cost === null ? (
          <Pill tone="warn">{tr("Needs a price")}</Pill>
        ) : (
          // No currency on the line: the dialog's heading names the sheet's.
          <span className="num text-sm text-foreground">
            {amount(line.unit_cost, currency)}
          </span>
        )}
      </div>
    </div>
  );
}

export function SuggestDialog({
  dossierId,
  quoteRequestId = null,
  currency,
  exchangeRate = 1,
  /** Codes already on the sheet. Suggest TOPS UP: a charge you have already is
   *  offered unticked with its state named, never silently re-added and never
   *  overwriting what you typed into it. */
  existingKeys,
  vatCodes = [],
  companyVat = null,
  onImport,
  onClose,
}: {
  /** The file whose service the charges come from, or null for a sheet priced
   *  for a request before any file (ENG-04), which reads the request's. */
  dossierId: string | null;
  quoteRequestId?: string | null;
  currency: string;
  /** The sheet's one rate (1 <currency> = rate XAF); prices arrive converted. */
  exchangeRate?: number;
  existingKeys: Set<string>;
  /** The sheet's tax codes, so each line shows the VAT it will arrive with. */
  vatCodes?: VatCode[];
  /** What the sheet's company charges: a franchise company charges none. */
  companyVat?: CompanyVat | null;
  onImport: (lines: api.SuggestedLine[]) => void;
  onClose: () => void;
}) {
  // Importing fills the sheet, which only saves with `edit` on MOD-46. The
  // sheet opens this dialog only when it is editable; this asks again so the
  // dialog never offers an import it could not keep.
  const can = useCan("MOD-46");
  // Always the whole mapped set: CORE lines are offered ticked, everything else
  // sits unticked under "More charges" (meeting 5 — no Basic/Advanced/Full
  // choice to make before you can see anything).
  const res = useResource(
    () =>
      api.suggestCostingLines(
        dossierId,
        "FULL",
        { currency, exchangeRateToXaf: exchangeRate },
        quoteRequestId,
      ),
    [dossierId, quoteRequestId, currency, exchangeRate],
  );
  const d = res.data;

  const core = React.useMemo(
    () =>
      d
        ? d.bands.filter((b) => b.tier === "BASIC").flatMap((b) => b.lines)
        : [],
    [d],
  );
  const extras = React.useMemo(
    () =>
      d
        ? d.bands.filter((b) => b.tier !== "BASIC").flatMap((b) => b.lines)
        : [],
    [d],
  );

  /*
   * THE UNSELECT BUG (meeting 5, 01:40:51 — "unselect all doesn't work, and
   * unselecting a line does not even go"). The sheet hands in a NEW Set of
   * existing keys on every render, and the effect that ticks the default lines
   * depended on it — so every click re-rendered the sheet, re-ran the effect,
   * and ticked everything again. The keys are read through a ref now, and the
   * default ticking runs once per suggestion, when it arrives.
   */
  const existingRef = React.useRef(existingKeys);
  existingRef.current = existingKeys;
  // A service is on the sheet in whichever of its modes it was added.
  const onSheet = (l: api.SuggestedLine) =>
    [
      l.dictionary_item_id,
      ...(l.siblings || []).map((s) => s.dictionary_item_id),
    ].some((id) =>
      existingRef.current.has(keyOf({ ...l, dictionary_item_id: id })),
    );

  /*
   * The fulfilment mode a person switched a suggestion to (F2), keyed by the
   * suggestion's ORIGINAL key so ticking and the "already on the sheet" check
   * keep their identity. The switched line is priced for its own row.
   */
  const [swapped, setSwapped] = React.useState<
    Record<string, api.SuggestedLine>
  >({});
  React.useEffect(() => setSwapped({}), [d]);
  const effective = (l: api.SuggestedLine) => swapped[keyOf(l)] ?? l;
  const switchLine = (l: api.SuggestedLine, siblingId: string) => {
    const k = keyOf(l);
    const sib = (l.siblings || []).find(
      (s) => s.dictionary_item_id === siblingId,
    );
    if (!sib) return;
    if (sib.dictionary_item_id === l.dictionary_item_id) {
      setSwapped((prev) => {
        const next = { ...prev };
        delete next[k];
        return next;
      });
      return;
    }
    const disb = sib.is_disbursement === true;
    const moved: api.SuggestedLine = {
      ...l,
      dictionary_item_id: sib.dictionary_item_id,
      item_code: sib.code,
      label: dictLabel(sib),
      label_en: sib.label_en,
      label_fr: sib.label_fr,
      direction: sib.direction,
      mode: sib.mode,
      is_disbursement: disb,
      disbursement_vat_transparent: disb,
      // Pass-through is never taxed; a service of ours has a VAT of its own.
      tax_code_id: sib.tax_code_id ?? null,
      tax_code: sib.tax_code ?? null,
      tax_rate_percent: sib.tax_rate_percent ?? null,
      unit_cost: null,
      price_source: "NONE",
      price_note: null,
    };
    setSwapped((prev) => ({ ...prev, [k]: moved }));
    api
      .priceCostingLine({
        dictionaryItemId: sib.dictionary_item_id,
        dossierId,
        containerTypeRefId: l.container_type_ref_id,
        sheet: { currency, exchangeRateToXaf: exchangeRate },
      })
      .then((p) =>
        setSwapped((prev) =>
          prev[k]?.dictionary_item_id === sib.dictionary_item_id
            ? {
                ...prev,
                [k]: {
                  ...prev[k],
                  ...p,
                  dictionary_item_id: sib.dictionary_item_id,
                },
              }
            : prev,
        ),
      )
      .catch(() => {
        /* @silent:parse — a defined fallback: the switched line stays "needs
           a price", which is what the dialog already says for a charge with
           no rate on file. */
      });
  };

  const [picked, setPicked] = React.useState<Set<string> | null>(null);
  React.useEffect(() => {
    if (!d) return;
    const next = new Set<string>();
    for (const l of d.bands
      .filter((b) => b.tier === "BASIC")
      .flatMap((b) => b.lines))
      if (!existingRef.current.has(keyOf(l))) next.add(keyOf(l));
    setPicked(next);
  }, [d]);

  const sel = picked ?? new Set<string>();
  const toggle = (k: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev ?? []);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });

  // In the order of the journey, so a charge ticked under More Charges arrives in
  // its place on the sheet and not after the others (COST-6).
  const allLines = React.useMemo(
    () => [...core, ...extras].sort((a, b) => a.sort_order - b.sort_order),
    [core, extras],
  );
  const chosen = allLines.filter((l) => sel.has(keyOf(l))).map(effective);
  // Said of the ticked lines: the others are not this person's to price.
  const needsPrice = chosen.filter((l) => l.unit_cost === null).length;
  const needsQuantity = chosen.filter((l) => l.qty === null).length;

  const toggleMany = (lines: api.SuggestedLine[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev ?? []);
      for (const l of lines) {
        // An already-present charge stays out of a bulk tick — "select all"
        // must not quietly re-add the line you edited an hour ago.
        if (onSheet(l)) continue;
        if (on) next.add(keyOf(l));
        else next.delete(keyOf(l));
      }
      return next;
    });

  // "More charges" is closed until asked for — or open from the start when the
  // service has no core lines at all, so the dialog is never an empty box.
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const showMore = moreOpen || (!!d && core.length === 0) || q.trim() !== "";
  const needle = q.trim().toLowerCase();
  const shownExtras = needle
    ? extras.filter((l) =>
        [
          labelOf(l),
          l.label_fr,
          l.label_en,
          l.item_code,
          l.container_type_label,
          l.container_type_fr,
        ]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(needle)),
      )
    : extras;

  const group = (title: string, lines: api.SuggestedLine[], id: string, about?: string) => {
    const selectable = lines.filter((l) => !onSheet(l));
    const on = selectable.filter((l) => sel.has(keyOf(l))).length;
    return (
      <section className="space-y-2" aria-labelledby={id}>
        <div className="flex items-center justify-between gap-3 border-b pb-1">
          <Checkbox
            checked={
              on === 0
                ? false
                : on === selectable.length
                  ? true
                  : "indeterminate"
            }
            onCheckedChange={(next) => toggleMany(lines, next)}
            disabled={!selectable.length}
            label={
              <span id={id} className="text-sm font-semibold">
                {title}
              </span>
            }
          />
          {about && <InfoHint label={`${tr("About")} ${title}`}>{about}</InfoHint>}
          <span className="micro ml-auto">
            {on}/{selectable.length} {trc("selected", "charges")}
          </span>
        </div>
        <div className="space-y-1.5">
          {lines.map((l) => {
            const k = keyOf(l);
            return onSheet(l) ? (
              <div
                key={k}
                className="flex items-center justify-between gap-3 rounded-lg border border-dashed px-3 py-2"
              >
                <span className="text-sm text-muted-foreground">
                  {labelOf(l)}
                  {l.container_type_label ? ` · ${boxName(l)}` : ""}
                </span>
                <Pill tone="ok">{tr("Already on the sheet")}</Pill>
              </div>
            ) : (
              <LineRow
                key={k}
                line={effective(l)}
                checked={sel.has(k)}
                onToggle={(next) => toggle(k, next)}
                carrier={d?.file.rate_provider_name ?? null}
                onSwitch={(id) => switchLine(l, id)}
                vatCodes={vatCodes}
                companyVat={companyVat}
                currency={currency}
              />
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      // The sheet's one currency, named once — the lines below carry none.
      title={`${tr("Suggest Charges")} · ${currency}`}
      description={
        d
          ? `${readerName(d.file.service_name_en, d.file.service_name_fr, d.file.service_type_key)}${
              d.file.rate_provider_name ? ` · ${d.file.rate_provider_name}` : ""
            }${
              d.file.containers.length
                ? ` · ${d.file.containers.map((c) => `${c.qty} × ${readerName(c.container_type_en, c.container_type_fr, c.label || c.code)}`).join(", ")}`
                : ""
            }`
          : tr("The standard charge set for this file's service.")
      }
    >
      <div className="space-y-4">
        {res.loading && <SkeletonTable rows={6} cols={3} />}
        {res.error && (
          <ScreenError
            message={res.error}
            what={tr("Suggested charges")}
            onRetry={res.reload}
          />
        )}

        {d && !allLines.length && (
          <EmptyState
            title={tr("No charges mapped to this service yet")}
            hint={tr("Map charges to this service type in Configure, Master Data, Financial Dictionary, and they will be offered here.")}
          />
        )}

        {d && core.length > 0 &&
          group(
            tr("Core Charges"),
            core,
            "suggest-core",
            tr("The core charges for this service are ticked. Untick what this file does not need."),
          )}

        {d && extras.length > 0 && (
          <div className="space-y-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={showMore}
              aria-controls="suggest-more"
              onClick={() => setMoreOpen((o) => !o)}
            >
              {showMore ? "▾" : "▸"} {tr("More Charges for This Service")} (
              {extras.length})
            </Button>
            {showMore && (
              <div id="suggest-more" className="space-y-2">
                <Input
                  aria-label={tr("Search more charges")}
                  placeholder={tr("Search a charge…")}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
                {shownExtras.length ? (
                  group(tr("More Charges"), shownExtras, "suggest-more-title")
                ) : (
                  <p className="micro">
                    {tr("No charge matches that search.")}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {d && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <div className="micro space-y-0.5">
              {needsPrice > 0 && (
                <p>
                  {needsPrice === 1
                    ? tr("1 line has no rate on file. You will price it.")
                    : tv("{{n}} lines have no rate on file. You will price them.", { n: needsPrice })}
                </p>
              )}
              {needsQuantity > 0 && (
                <p>
                  {needsQuantity === 1
                    ? tr("1 line needs a quantity only you can know.")
                    : tv("{{n}} lines need a quantity only you can know.", { n: needsQuantity })}
                </p>
              )}
              {/* E2E-07: said only when it is TRUE of the lines. Each line
                  above shows the VAT it will carry. */}
              {!defaultVat(vatCodes, companyVat) && (
                <p>
                  {d.defaults.vat_regime
                    ? tv("No VAT: this company is on the {{regime}} regime.", { regime: regimeLabel(d.defaults.vat_regime) })
                    : tr("No VAT: no sales VAT is in force for this company.")}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onClose}>
                {tr("Cancel")}
              </Button>
              {can("edit") && (
                <Button
                  disabled={!chosen.length}
                  onClick={() => {
                    onImport(chosen);
                    onClose();
                  }}
                >
                  {chosen.length === 1
                    ? tr("Import 1 Line")
                    : tv("Import {{n}} Lines", { n: chosen.length })}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
