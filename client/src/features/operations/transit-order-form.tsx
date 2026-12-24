/**
 * Create / edit a transit order: the client's written authorisation to declare
 * their cargo with customs.
 *
 * The form starts with the file and fills from it. What the order itself
 * decides is short: the regime, the direction, the declared value, who carries
 * the insurance and who calls the surveyor. It has no number here: that is given
 * when the order is issued.
 */
import * as React from "react";
import { currentLocale, localName, tr, tv } from "@/lib/i18n";
import { AmountInput } from "@/components/amount-input";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { XIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api-client";
import { dateFmt, money } from "@/lib/format";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { DossierDocuments } from "./components";
import { directionLabel, partyLabel, regimeLabel } from "./paper-words";
import { ShipmentDetailsPanel } from "./shipment-details";
import { SuggestedMark } from "./suggested-mark";
import { OTHER_REGIME, regimeBody, regimeChoice, transitOrderSaveBody } from "./transit-order-model";

type CargoLine = {
  inventory_item_id: string | null;
  label: string;
  marks: string;
  packages: string;
  weight: string;
  hs_code: string;
  value_amount: string;
};
const blankCargo = (): CargoLine => ({
  inventory_item_id: null,
  label: "",
  marks: "",
  packages: "1",
  weight: "",
  hs_code: "",
  value_amount: "",
});
/** The lines the form opens with: what is there, or one empty line to type in. */
const cargoFrom = (lines: api.TransitOrderLine[] | undefined): CargoLine[] =>
  lines?.length
    ? lines.map((l) => ({
        inventory_item_id: l.inventory_item_id ?? null,
        label: l.label || "",
        marks: l.marks || "",
        packages: String(l.packages ?? 1),
        weight: l.weight || "",
        hs_code: l.hs_code || "",
        value_amount: l.value_amount == null ? "" : String(l.value_amount),
      }))
    : [blankCargo()];

/** One line of cargo: labelled fields, two to a row on a phone. */
function CargoRow({
  line,
  index,
  onChange,
  onRemove,
}: {
  line: CargoLine;
  index: number;
  onChange: (patch: Partial<CargoLine>) => void;
  onRemove?: () => void;
}) {
  return (
    <li className="space-y-3 rounded-lg border p-3">
      <div className="flex items-start gap-2">
        <Field label={tr("Description")} className="min-w-0 flex-1">
          <Input
            value={line.label}
            maxLength={500}
            onChange={(e) => onChange({ label: e.target.value })}
            placeholder={tr("e.g. 30 bags of cement")}
          />
        </Field>
        {onRemove && (
          /* @access:open takes a line out of this form; nothing is written until it is saved */
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="mt-6 shrink-0"
            aria-label={tv("Remove line {{n}}", { n: index + 1 })}
            onClick={onRemove}
          >
            <XIcon width={16} height={16} />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label={tr("Marks & Numbers")} className="col-span-2">
          <Input value={line.marks} maxLength={200} onChange={(e) => onChange({ marks: e.target.value })} />
        </Field>
        <Field label={tr("Packages")}>
          <AmountInput className="num text-right" value={line.packages} onChange={(v) => onChange({ packages: v })} />
        </Field>
        <Field label={tr("Weight")}>
          <Input
            value={line.weight}
            maxLength={60}
            onChange={(e) => onChange({ weight: e.target.value })}
            placeholder={tr("e.g. 48 000 KG")}
          />
        </Field>
        <Field label={tr("HS Code")} className="sm:col-span-2">
          <Input value={line.hs_code} maxLength={30} className="num" onChange={(e) => onChange({ hs_code: e.target.value })} />
        </Field>
        <Field label={tr("Value")} className="sm:col-span-2">
          <AmountInput
            className="num text-right"
            value={line.value_amount}
            onChange={(v) => onChange({ value_amount: v })}
          />
        </Field>
      </div>
    </li>
  );
}

export function TransitForm({
  row,
  dossierId,
  onClose,
  onSaved,
}: {
  row: api.TransitOrder | null;
  /** The file a new order is for, when it is started from that file. */
  dossierId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = row === null;
  /** Issued: the client has signed for the rest, so three fields stay open. */
  const locked = row !== null && row.status !== "DRAFT";

  const { rows: entities } = useList<Entity>(locked ? null : "/entities");
  const { data: docTypes } = useResource(() => api.transitDocTypes(), []);
  const { data: currencies } = useResource(() => api.transitOrderCurrencies(), []);

  const [f, setF] = React.useState({
    entity_id: row?.entity_id ?? "",
    dossier_id: row?.dossier_id ?? "",
    customs_regime: regimeChoice(row),
    customs_regime_other: row?.customs_regime_other ?? "",
    service_direction: row?.service_direction ?? "IMPORT",
    declared_value: row?.declared_value != null ? String(row.declared_value) : "",
    declared_currency: row?.declared_currency ?? "XAF",
    insurance_type: row?.insurance_type ?? "CLIENT",
    surveyor_party: row?.surveyor_party ?? "CLIENT",
    departure_date: row?.departure_date ?? "",
    instructions: row?.instructions ?? "",
  });
  /** Worked out from the file rather than read on it. */
  const [suggested, setSuggested] = React.useState<Set<string>>(new Set());
  const set = (k: keyof typeof f, v: string) => {
    setF((s) => ({ ...s, [k]: v }));
    setSuggested((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : s));
  };

  const [docs, setDocs] = React.useState<Set<string>>(() => new Set((row?.submitted_docs || []).map((d) => d.code)));
  const tickDoc = (code: string, on: boolean) =>
    setDocs((s) => new Set(on ? [...s, code] : [...s].filter((x) => x !== code)));

  const [lines, setLines] = React.useState<CargoLine[]>(() => cargoFrom(row?.lines));
  const setLine = (i: number, patch: Partial<CargoLine>) =>
    setLines((s) => s.map((l, at) => (at === i ? { ...l, ...patch } : l)));

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** The orders this file already has, when it was refused for that. */
  const [existing, setExisting] = React.useState<string[] | null>(null);

  const linesTotal = lines.reduce((sum, l) => sum + (Number(l.value_amount) || 0), 0);
  const declared = f.declared_value === "" ? null : Number(f.declared_value);
  const mismatch = declared !== null && linesTotal > 0 && Math.abs(linesTotal - declared) > 0.01;

  const currency = (currencies || []).find((c) => c.code === f.declared_currency);
  const rateLine = () => {
    if (f.declared_currency === "XAF" || !currency) return undefined;
    if (currency.rate_to_xaf == null) return tr("This currency has no exchange rate yet. Add it under Currencies.");
    return [
      `1 ${currency.code} = ${currency.rate_to_xaf.toLocaleString(currentLocale(), { maximumFractionDigits: 6 })} XAF`,
      declared !== null && money(declared * currency.rate_to_xaf),
      currency.rate_as_of_date && tv("Rate of {{date}}", { date: dateFmt(currency.rate_as_of_date) }),
    ]
      .filter(Boolean)
      .join(" · ");
  };

  /**
   * Picking the file fills what the file knows. A second pick replaces it, so
   * the first file's regime and cargo never stay behind on an order that now
   * points at another one. What only the operator can know (the declared value,
   * the departure, the instructions) is left alone.
   */
  async function pickFile(id: string) {
    setExisting(null);
    setError(null);
    setSuggested(new Set());
    setLines([blankCargo()]);
    const fromFile = {
      dossier_id: id,
      entity_id: "",
      customs_regime: "",
      customs_regime_other: "",
      service_direction: "IMPORT",
      declared_currency: "XAF",
    };
    setF((s) => ({ ...s, ...fromFile }));
    if (!id) return;
    try {
      const { body, inferred } = await api.transitOrderPrefill(id);
      setF((s) => ({
        ...s,
        entity_id: body.entity_id || "",
        customs_regime: regimeChoice(body),
        customs_regime_other: body.customs_regime_other || "",
        service_direction: body.service_direction || fromFile.service_direction,
        declared_currency: body.declared_currency || fromFile.declared_currency,
      }));
      setSuggested(new Set(inferred));
      setLines(cargoFrom(body.lines));
    } catch (e) {
      setError(errMsg(e));
    }
  }

  // Once, as the form opens: the file it was started from is already chosen.
  React.useEffect(() => {
    if (isNew && dossierId) void pickFile(dossierId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(allowDuplicate: boolean) {
    setBusy(true);
    setError(null);
    setExisting(null);
    const body: api.TransitOrderInput = {
      entity_id: f.entity_id || undefined,
      dossier_id: f.dossier_id || undefined,
      ...regimeBody(f.customs_regime, f.customs_regime_other),
      service_direction: f.service_direction || null,
      declared_value: declared,
      declared_currency: f.declared_currency || "XAF",
      insurance_type: f.insurance_type,
      surveyor_party: f.surveyor_party,
      departure_date: f.departure_date || null,
      instructions: f.instructions.trim() || null,
      submitted_docs: [...docs],
      lines: lines
        .filter((l) => l.label.trim())
        .map((l) => ({
          inventory_item_id: l.inventory_item_id,
          label: l.label.trim(),
          marks: l.marks.trim() || null,
          hs_code: l.hs_code.trim() || null,
          packages: Number(l.packages) || 1,
          weight: l.weight.trim() || null,
          value_amount: l.value_amount === "" ? null : Number(l.value_amount),
        })),
      ...(allowDuplicate ? { allow_duplicate: true } : {}),
    };
    try {
      if (isNew) await api.createTransitOrder(body);
      else await api.updateTransitOrder(row.transit_order_id, transitOrderSaveBody(body, { isNew, locked }));
      onSaved();
      onClose();
    } catch (err) {
      // Not a failure but a question: does this file need a second order?
      if (err instanceof ApiError && err.code === "DUPLICATE_ORDER") {
        const found = (err.details as { existing?: { ot_number?: string | null }[] } | undefined)?.existing || [];
        setExisting(found.map((o) => o.ot_number || tr("Draft")));
      } else setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={isNew ? tr("New Transit Order") : row.ref ? tv("Edit {{ref}}", { ref: row.ref }) : tr("Edit Transit Order")}
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        {locked && (
          <Callout tone="warn" title={tr("Already issued.")}>
            {tr("Only the departure date, the documents attached and the special instructions can still change.")}
          </Callout>
        )}
        {row?.status === "DRAFT" && row.approval_state === "APPROVED" && (
          <Callout tone="warn" title={tr("Already approved.")}>
            {tr("If you change it, it needs to be approved again.")}
          </Callout>
        )}

        {!locked && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <OperationsFilePicker
                label={tr("Operations File")}
                path="/operations?open=true"
                required
                value={f.dossier_id || null}
                onSelect={(picked) => void pickFile(picked.dossier_id)}
                onClear={() => void pickFile("")}
              />
              <Field label={tr("Issuing Entity")} about={tr("The company whose letterhead the order is printed on.")}>
                <Select value={f.entity_id} onChange={(e) => set("entity_id", e.target.value)}>
                  <option value="">{tr("The entity of the file")}</option>
                  {(entities || []).map((en) => (
                    <option key={en.entity_id} value={en.entity_id}>
                      {en.legal_name || en.code}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            {f.dossier_id && (
              <ShipmentDetailsPanel
                dossierId={f.dossier_id}
                variant="summary"
                title={tr("Shipment")}
                about={tr("From the operations file. Change it there and every document follows.")}
              />
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={<SuggestedMark on={suggested.has("service_direction")}>{tr("Direction")}</SuggestedMark>} required>
                <Select value={f.service_direction} onChange={(e) => set("service_direction", e.target.value)}>
                  <option value="IMPORT">{directionLabel("IMPORT")}</option>
                  <option value="EXPORT">{directionLabel("EXPORT")}</option>
                </Select>
              </Field>
              <Field label={tr("Customs Regime")} required>
                <Select value={f.customs_regime} onChange={(e) => set("customs_regime", e.target.value)}>
                  <option value="">{tr("Choose…")}</option>
                  {api.CUSTOMS_REGIMES.map((c) => (
                    <option key={c} value={c}>
                      {regimeLabel(c)}
                    </option>
                  ))}
                  <option value={OTHER_REGIME}>{tr("Another regime")}</option>
                </Select>
              </Field>
              {f.customs_regime === OTHER_REGIME && (
                <Field label={tr("Other Regime")} about={tr("Printed on the order as you write it.")} required>
                  <Input
                    value={f.customs_regime_other}
                    maxLength={60}
                    onChange={(e) => set("customs_regime_other", e.target.value)}
                  />
                </Field>
              )}
              <Field
                label={tr("Declared Value")}
                required
                hint={rateLine()}
                about={tr("The customs value of the cargo, on which the duties are worked out. Usually the value on the supplier's invoice.")}
              >
                <AmountInput
                  className="num text-right"
                  value={f.declared_value}
                  onChange={(v) => set("declared_value", v)}
                />
              </Field>
              <Field label={tr("Currency")}>
                <Select value={f.declared_currency} onChange={(e) => set("declared_currency", e.target.value)}>
                  {(currencies || [{ code: f.declared_currency, name: null }]).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name ? `${c.code} · ${c.name}` : c.code}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={tr("Insurance Carried By")} about={tr("Printed as a clause the client signs under.")}>
                <Select value={f.insurance_type} onChange={(e) => set("insurance_type", e.target.value)}>
                  <option value="CLIENT">{partyLabel("CLIENT")}</option>
                  <option value="COMPANY">{partyLabel("COMPANY")}</option>
                </Select>
              </Field>
              <Field label={tr("Surveyor Called By")} about={tr("Who calls the expert if the cargo arrives damaged.")}>
                <Select value={f.surveyor_party} onChange={(e) => set("surveyor_party", e.target.value)}>
                  <option value="CLIENT">{partyLabel("CLIENT")}</option>
                  <option value="COMPANY">{partyLabel("COMPANY")}</option>
                </Select>
              </Field>
            </div>

            <Panel
              title={tr("Cargo")}
              titleAs="h3"
              action={
                <Button type="button" size="sm" variant="outline" onClick={() => setLines((s) => [...s, blankCargo()])}>
                  {tr("Add Line")}
                </Button>
              }
            >
              <ul className="space-y-3">
                {lines.map((l, i) => (
                  <CargoRow
                    key={i}
                    line={l}
                    index={i}
                    onChange={(patch) => setLine(i, patch)}
                    onRemove={lines.length > 1 ? () => setLines((s) => s.filter((_, at) => at !== i)) : undefined}
                  />
                ))}
              </ul>
              {mismatch && (
                <Callout tone="warn" className="mt-3" title={tr("The cargo does not match the declared value.")}>
                  {tv("The lines add up to {{total}}. The declared value is {{declared}}.", {
                    total: money(linesTotal, f.declared_currency),
                    declared: money(declared, f.declared_currency),
                  })}
                </Callout>
              )}
            </Panel>
          </>
        )}

        <Field label={tr("Departure Date")} className="sm:max-w-xs">
          <DateField value={f.departure_date} onChange={(iso) => set("departure_date", iso)} />
        </Field>

        <Panel title={tr("Documents Attached")} titleAs="h3" about={tr("What goes with the order. The documents already on the file are listed below, so you can check them.")}>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(docTypes || []).map((d) => (
                <Checkbox
                  key={d.code}
                  checked={docs.has(d.code)}
                  onCheckedChange={(on) => tickDoc(d.code, on)}
                  label={localName(d.label_en, d.label_fr)}
                />
              ))}
            </div>
            {f.dossier_id && <DossierDocuments dossierId={f.dossier_id} />}
          </div>
        </Panel>

        <Field label={tr("Special Instructions")}>
          <Textarea
            rows={3}
            value={f.instructions}
            maxLength={4000}
            onChange={(e) => set("instructions", e.target.value)}
            placeholder={tr("Anything the declarant or the driver must know.")}
          />
        </Field>

        {error && <ErrorState message={error} />}
        {existing && (
          <Callout
            tone="warn"
            title={tr("This file already has a transit order.")}
            action={
              <Button type="button" size="sm" variant="outline" loading={busy} onClick={() => void save(true)}>
                {tr("Create Another")}
              </Button>
            }
          >
            {existing.length ? `${existing.join(", ")}. ` : ""}
            {tr("Send that one again, unless this shipment needs several.")}
          </Callout>
        )}

        <FormButtons
          busy={busy}
          disabled={!f.dossier_id || busy}
          onCancel={onClose}
          saveLabel={isNew ? tr("Save Draft") : tr("Save Changes")}
        />
      </form>
    </Dialog>
  );
}
