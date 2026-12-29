/**
 * Create / edit a transit order: the client's written authorisation to declare
 * their cargo with customs.
 *
 * The form starts with the file and fills from it. What the order itself
 * decides is short: the regime, the direction, the declared value, who carries
 * the insurance and who calls the surveyor. It has no number here: that is given
 * when the order is issued.
 *
 * An order that has its number stays on its file and its company: both are shown
 * and neither can be changed. When it was approved already, `unlock` says why it
 * is corrected, and saving this form is what opens it again.
 */
import * as React from "react";
import { currentLocale, localName, tr, tv } from "@/lib/i18n";
import { AmountInput } from "@/components/amount-input";
import { AccessLink } from "@/components/ui/access-link";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { PlusIcon, XIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api-client";
import { dateFmt, money } from "@/lib/format";
import { listDictRefs, type Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { DossierDocuments } from "./components";
import { regimeChoices } from "./standard-choices";
import { StandardSelect } from "./standard-select";
import { PaperPills } from "./paper-approval";
import { correctionEffect, directionLabel, partyLabel, regimeLabel } from "./paper-words";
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

/** The box of the checklist that says nothing until it is named, for as many papers as there are (TRO-06, TO-1). */
const OTHER_DOC = "OTHER";

/** A file has one transit order. This one has it: here it is, instead of a form nobody could save. */
function FileHasItsOrder({ order, onOpen }: { order: api.OrderOfFile; onOpen: () => void }) {
  return (
    <Callout
      title={tr("This file already has its transit order.")}
      action={
        <AccessLink
          to={`/operations/transit-orders/${order.transit_order_id}`}
          onClick={onOpen}
          className="btn-surface inline-flex h-9 items-center rounded-lg px-3 text-[13px] no-underline"
        >
          {tr("Open It")}
        </AccessLink>
      }
    >
      <span className="flex flex-wrap items-center gap-2">
        {order.ot_number ? <span className="num font-medium">{order.ot_number}</span> : null}
        <PaperPills kind="TRANSIT_ORDER" paper={order} />
      </span>
      <span className="mt-1 block">{tr("A file has one transit order, so a second one cannot be written.")}</span>
    </Callout>
  );
}

export function TransitForm({
  row,
  dossierId,
  unlock,
  onClose,
  onSaved,
}: {
  row: api.TransitOrder | null;
  /** The file a new order is for, when it is started from that file. */
  dossierId?: string;
  /** Why an approved order is corrected. It is opened again by this form's save, not by its opening. */
  unlock?: string;
  onClose: () => void;
  onSaved: (saved: api.TransitOrder) => void;
}) {
  const isNew = row === null;
  // The client knows its number: the order stays on that file, for that company.
  const numbered = Boolean(row?.ref);

  const { rows: entities } = useList<Entity>("/entities");
  const { data: docTypes } = useResource(() => api.transitDocTypes(), []);
  const { data: currencies } = useResource(() => api.transitOrderCurrencies(), []);
  const { data: regimes } = useResource(() => listDictRefs("CUSTOMS_REGIME"), []);
  const regimeList = regimeChoices(
    regimes,
    row?.customs_regime
      ? { value: row.customs_regime, label: regimeLabel(row.customs_regime, row.customs_regime_name_en, row.customs_regime_name_fr, row.customs_regime_camcis) }
      : null,
  );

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
  const [otherDocs, setOtherDocs] = React.useState<string[]>(() => {
    const named = (row?.submitted_docs || []).filter((d) => d.code === OTHER_DOC).map((d) => d.note ?? "");
    return named.length ? named : [""];
  });
  const tickDoc = (code: string, on: boolean) =>
    setDocs((s) => new Set(on ? [...s, code] : [...s].filter((x) => x !== code)));

  const [lines, setLines] = React.useState<CargoLine[]>(() => cargoFrom(row?.lines));
  const setLine = (i: number, patch: Partial<CargoLine>) =>
    setLines((s) => s.map((l, at) => (at === i ? { ...l, ...patch } : l)));

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** The order the chosen file already has: a file has one, so there is nothing to fill in. */
  const [taken, setTaken] = React.useState<api.OrderOfFile | null>(null);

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

  /** The file chosen last: a late answer about the one before is not for this form. */
  const asked = React.useRef("");

  /**
   * Picking the file fills what the file knows. A second pick replaces it, so
   * the first file's regime and cargo never stay behind on an order that now
   * points at another one. What only the operator can know (the declared value,
   * the departure, the instructions) is left alone.
   */
  async function pickFile(id: string) {
    asked.current = id;
    setTaken(null);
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
      const { body, inferred, existing } = await api.transitOrderPrefill(id);
      // Another file was chosen while this one was being read.
      if (asked.current !== id) return;
      if (existing && existing.transit_order_id !== row?.transit_order_id) setTaken(existing);
      setF((s) => ({
        ...s,
        entity_id: body.entity_id || "",
        customs_regime: regimeChoice(body),
        customs_regime_other: body.customs_regime_other || "",
        service_direction: body.service_direction || fromFile.service_direction,
        declared_currency: body.declared_currency || fromFile.declared_currency,
      }));
      // Neither the service nor the regime says it: Import is only this form's start.
      setSuggested(new Set(body.service_direction ? inferred : [...inferred, "service_direction"]));
      setLines(cargoFrom(body.lines));
    } catch (e) {
      if (asked.current === id) setError(errMsg(e));
    }
  }

  // Once, as the form opens: the file it was started from is already chosen.
  React.useEffect(() => {
    if (isNew && dossierId) void pickFile(dossierId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    setBusy(true);
    setError(null);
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
      submitted_docs: [...docs].flatMap((code) => {
        const names = code === OTHER_DOC ? otherDocs.map((n) => n.trim()).filter(Boolean) : [];
        return names.length ? names.map((note) => ({ code, note })) : [{ code }];
      }),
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
    };
    try {
      const changes = transitOrderSaveBody(body, { isNew, numbered });
      const saved = isNew
        ? await api.createTransitOrder(body)
        : unlock && row.status === "SIGNED"
          ? await api.correctTransitOrder(row.transit_order_id, { ...changes, reason: unlock })
          : await api.updateTransitOrder(row.transit_order_id, { ...changes, unlock_reason: unlock });
      onSaved(saved);
      onClose();
    } catch (err) {
      // Somebody gave the file its order while this one was being written.
      const found = err instanceof ApiError && err.code === "DUPLICATE_ORDER"
        ? (err.details as { existing?: api.OrderOfFile } | undefined)?.existing
        : null;
      if (found) setTaken(found);
      else setError(errMsg(err));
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
          void save();
        }}
      >
        {unlock ? (
          <Callout tone="warn" title={tr("Nothing changes until you save your correction.")}>
            {row ? correctionEffect(row) : null}
          </Callout>
        ) : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {numbered ? (
            <>
              <Field
                label={tr("Operations File")}
                about={tr("An order that has its number stays on its file and its company. For another file, cancel this order and write a new one.")}
              >
                <Input readOnly className="bg-muted/40" value={[row?.dossier_ref, row?.client_name].filter(Boolean).join(" · ")} />
              </Field>
              <Field label={tr("Issuing Entity")} about={tr("The company whose letterhead the order is printed on.")}>
                <Input readOnly className="bg-muted/40" value={row?.entity_name || ""} />
              </Field>
            </>
          ) : (
            <OperationsFilePicker
              label={tr("Operations File")}
              path="/operations?open=true"
              required
              value={f.dossier_id || null}
              onSelect={(picked) => void pickFile(picked.dossier_id)}
              onClear={() => void pickFile("")}
            />
          )}
          {taken || numbered ? null : (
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
          )}
        </div>

        {taken ? (
          <FileHasItsOrder order={taken} onOpen={onClose} />
        ) : (
          <>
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
                <StandardSelect
                  kind="CUSTOMS_REGIME"
                  choices={regimeList}
                  value={f.customs_regime}
                  onChange={(code) => set("customs_regime", code)}
                  blank={tr("Choose…")}
                  more={[{ value: OTHER_REGIME, label: tr("Another regime") }]} // @prose:keep a sentence among the choices
                />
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
                {docs.has(OTHER_DOC) ? (
                  <div className="space-y-3 sm:max-w-sm">
                    {otherDocs.map((name, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <Field
                          label={otherDocs.length > 1 ? tv("Name of the Other Document {{n}}", { n: i + 1 }) : tr("Name of the Other Document")}
                          required
                          className="min-w-0 flex-1"
                        >
                          <Input
                            value={name}
                            maxLength={200}
                            onChange={(e) => setOtherDocs((s) => s.map((x, at) => (at === i ? e.target.value : x)))}
                            placeholder={tr("e.g. Fumigation certificate")}
                          />
                        </Field>
                        {otherDocs.length > 1 ? (
                          /* @access:open takes a name out of this form; nothing is written until it is saved */
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="mt-6 shrink-0"
                            aria-label={tv("Remove document {{n}}", { n: i + 1 })}
                            onClick={() => setOtherDocs((s) => s.filter((_, at) => at !== i))}
                          >
                            <XIcon width={16} height={16} />
                          </Button>
                        ) : null}
                      </div>
                    ))}
                    {/* @access:open adds an empty name to this form; nothing is written until it is saved */}
                    <Button type="button" size="sm" variant="outline" onClick={() => setOtherDocs((s) => [...s, ""])}>
                      <PlusIcon width={14} height={14} />
                      {tr("Add Another Document")}
                    </Button>
                  </div>
                ) : null}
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

            <FormButtons
              busy={busy}
              disabled={!f.dossier_id || busy}
              onCancel={onClose}
              saveLabel={isNew ? tr("Save Draft") : tr("Save Changes")}
            />
          </>
        )}
      </form>
    </Dialog>
  );
}
