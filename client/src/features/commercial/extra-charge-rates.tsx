/**
 * The rates the extra charges are counted from: one card per port, one per
 * shipping line.
 *
 * RED UNTIL IT IS ITS OWN. A line or a port without rates of its own borrows
 * those of another, and one whose rates nobody confirmed is not certain either:
 * both are red and say Estimate. Saving its rates here turns it green, on every
 * file at once.
 *
 * Whoever holds Approve on this module changes them. Nothing is overwritten: a
 * change is a new version from its date, and older files keep their own.
 */
import * as React from "react";
import { useFieldArray, type FieldValues, type Path, type UseFormReturn } from "react-hook-form";
import { extraCharge } from "@shared";
import { DataList, type Column } from "@/components/data-list";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { Form, FormError, FormField } from "@/components/ui/form";
import { FormButtons } from "@/components/ui/form-buttons";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { numberIn, priceIn, saveLineRates, savePortRates, type LineRates, type PortRates, type Rates } from "@/lib/extra-charges";
import { dateFmt, todayISO } from "@/lib/format";
import { localName, tr, trc, tv } from "@/lib/i18n";
import { listCurrencies } from "@/lib/masterdata-api";
import { countryName } from "@/lib/names";
import { useCan } from "@/lib/route-access";
import { serverWords } from "@/lib/server-words";
import { useZodForm } from "@/lib/use-zod-form";
import { useResource } from "@/lib/use-resource";

type Editing = { line: LineRates } | { port: PortRates } | null;

/* ── The two lists ────────────────────────────────────────────────────────── */

export function ExtraChargeRates({
  rates,
  error,
  onSaved,
}: {
  rates: Rates | null;
  error: string | null;
  onSaved: (next: Rates) => void;
}) {
  const [editing, setEditing] = React.useState<Editing>(null);
  const countries = new Set((rates?.lines ?? []).map((l) => l.country));
  const columns = <T extends LineRates | PortRates>(): Column<T & Record<string, unknown>>[] => [
    {
      key: "name",
      label: tr("Name"),
      render: (r) => (
        <span className="font-medium">{countries.size > 1 ? `${r.name}, ${countryName(r.country)}` : r.name}</span>
      ),
    },
    {
      key: "status",
      label: trc("Rates", "price"),
      render: (r) => <Pill tone={r.status === "OWN" ? "ok" : "bad"}>{r.status === "OWN" ? tr("Own Rates") : tr("Estimate")}</Pill>,
    },
    {
      key: "from",
      label: tr("Where They Come From"),
      render: (r) => (
        <span className="text-muted-foreground">
          {r.borrowed_from
            ? tv("Borrowed from {{name}}", { name: r.borrowed_from })
            : r.own
              ? r.source_name || tv("Entered by {{name}}", { name: r.saved_by || tr("someone") })
              : tr("Nothing entered yet")}
        </span>
      ),
    },
    {
      key: "since",
      label: tr("Since"),
      className: "hidden md:table-cell",
      render: (r) => (
        <span className="num">
          {r.own && r.effective_from ? dateFmt(r.effective_from) : ""}
          {r.next && <span className="block text-micro text-muted-foreground">{tv("New ones from {{date}}", { date: dateFmt(r.next.effective_from) })}</span>}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <Panel
        title={tr("Ports")}
        about={tr("Storage, Yard Occupancy and Reefer Plugging, as each port bills them.")}
        className="p-4"
      >
        <DataList
          columns={columns<PortRates>()}
          rows={rates ? (rates.ports as (PortRates & Record<string, unknown>)[]) : null}
          error={error}
          loading={!rates}
          rowKey={(r) => r.port_place_id}
          onRowClick={(r) => setEditing({ port: r })}
          empty={{ title: tr("No ports yet"), hint: tr("A port appears here once a file with containers arrives at it.") }}
        />
      </Panel>
      <Panel
        title={tr("Shipping Lines")}
        about={tr("Demurrage, Detention and the free days, as each shipping line gives them.")}
        className="p-4"
      >
        <DataList
          columns={columns<LineRates>()}
          rows={rates ? (rates.lines as (LineRates & Record<string, unknown>)[]) : null}
          error={error}
          loading={!rates}
          rowKey={(r) => `${r.rate_provider_id}-${r.country}`}
          onRowClick={(r) => setEditing({ line: r })}
          empty={{ title: tr("No shipping lines yet"), hint: tr("They are added in Master Data, with your carriers.") }}
        />
      </Panel>
      {editing && "line" in editing && (
        <LineWindow row={editing.line} zones={(rates?.zones ?? []).filter((z) => z.port_country === editing.line.country)} onClose={() => setEditing(null)} onSaved={onSaved} />
      )}
      {editing && "port" in editing && (
        <PortWindow row={editing.port} zones={(rates?.zones ?? []).filter((z) => z.port_country === editing.port.country)} onClose={() => setEditing(null)} onSaved={onSaved} />
      )}
    </div>
  );
}

/* ── Parts of both windows ────────────────────────────────────────────────── */

/** One number of a table of rates. Its name is what a screen reader says, since the headings are far away. */
function Cell<T extends FieldValues>({ form, name, label, optional, count, inField }: { form: UseFormReturn<T>; name: Path<T>; label: string; optional?: boolean; /** A number of days or a percentage, not a price. The shared rule says how far it goes. */ count?: boolean; /** Its field already says what is wrong. */ inField?: boolean }) {
  const { error } = form.getFieldState(name, form.formState);
  const field = form.register(name, {
    setValueAs: (v: unknown) => {
      if (typeof v === "number" || v === null) return v;
      const text = String(v ?? "");
      const n = count ? numberIn(text) : priceIn(text);
      // Letters stay as they are, so the rule can refuse them instead of losing them.
      return n === null ? (text.trim() === "" && optional ? null : undefined) : n;
    },
  });
  return (
    <span className="block min-w-20">
      <Input {...field} inputMode="decimal" aria-label={label} aria-invalid={error ? true : undefined} className={cn("num h-9 text-right", error && "border-bad")} />
      {error?.message && !inField && <span className="mt-0.5 block text-left text-micro text-bad">{serverWords(error.message)}</span>}
    </span>
  );
}

/** What a window says before its figures: whose they are now, and where they were read. */
function Provenance({ row }: { row: LineRates | PortRates }) {
  if (row.next) {
    return <Callout tone="info">{tv("These rates start on {{date}}. Until then the ones before them are used.", { date: dateFmt(row.next.effective_from) })}</Callout>;
  }
  if (row.borrowed_from) {
    return (
      <Callout tone="warn">
        {tv("{{name}} has no rates of its own yet. These are the rates of {{other}}: change what differs, then save.", { name: row.name, other: row.borrowed_from })}
      </Callout>
    );
  }
  if (row.own && row.status === "ESTIMATE") {
    return <Callout tone="warn">{tr("Nobody has confirmed these rates yet. Check them against the official list, then save.")}</Callout>;
  }
  return null;
}

function Origin<T extends FieldValues>({ form, row }: { form: UseFormReturn<T>; row: LineRates | PortRates }) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          form={form}
          name={"effective_from" as Path<T>}
          label={tr("Applies From")}
          required
          about={tr("A file whose first container was unloaded before this day keeps the rates before it.")}
          aboutLabel={tr("About the date")}
        >
          {(f) => <DateField {...f} value={String(f.value ?? "")} />}
        </FormField>
        <FormField form={form} name={"source_name" as Path<T>} label={tr("Where You Read Them")}>
          {(f) => <Input {...f} value={String(f.value ?? "")} placeholder={tr("Price list of 01/01/2027")} />}
        </FormField>
      </div>
      <FormField form={form} name={"source_url" as Path<T>} label={tr("Web Address")}>
        {(f) => <Input {...f} value={String(f.value ?? "")} placeholder="https://" />}
      </FormField>
      {(row.next ?? row).source_url && (
        <a className="text-sm text-primary-ink underline underline-offset-4" href={(row.next ?? row).source_url as string} target="_blank" rel="noreferrer">
          {tr("Open that page")}
        </a>
      )}
      <Checkbox
        checked={form.watch("is_estimate" as Path<T>) === true}
        onCheckedChange={(v) => form.setValue("is_estimate" as Path<T>, (v === true) as never)}
        label={tr("Still an estimate")}
      />
    </div>
  );
}

function CurrencyField<T extends FieldValues>({ form }: { form: UseFormReturn<T> }) {
  const list = useResource(() => listCurrencies(), []);
  return (
    <FormField form={form} name={"body.currency" as Path<T>} label={tr("Currency")} required>
      {(f) => (
        <Select
          value={String(f.value ?? "")}
          onValueChange={f.onChange}
          options={(list.data ?? [])
            .filter((c) => c.is_active !== false || c.code === f.value)
            .map((c) => ({ value: c.code, label: c.code, hint: c.name || undefined }))}
        />
      )}
    </FormField>
  );
}

/** What a saved form sends: an empty address is no address. */
const originOf = (v: { effective_from: string; is_estimate?: boolean; source_name?: string | null; source_url?: string | null }) => ({
  effective_from: v.effective_from,
  is_estimate: v.is_estimate === true,
  source_name: v.source_name || null,
  source_url: v.source_url || null,
});

/** A card of its own starts from its own date and source; a borrowed one starts today,
 *  with none. One entered for later is the one being corrected. */
const originFrom = (row: LineRates | PortRates) => row.next ? {
  effective_from: row.next.effective_from, is_estimate: false, source_name: row.next.source_name ?? "", source_url: row.next.source_url ?? "",
} : ({
  effective_from: row.own && row.status === "ESTIMATE" && row.effective_from ? row.effective_from : todayISO(),
  is_estimate: false,
  source_name: row.own ? row.source_name ?? "" : "",
  source_url: row.own ? row.source_url ?? "" : "",
});

type ZoneName = { zone_code: string; name: string; name_fr: string };
const zoneName = (zones: ZoneName[], code: string) => {
  const z = zones.find((x) => x.zone_code === code);
  return z ? localName(z.name, z.name_fr) : code;
};

function NothingToStartFrom({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title={name} size="md">
      <Callout tone="info">{tr("No rates exist for this country yet, so there is nothing to start from. Ask Praxis support to add the first card.")}</Callout>
    </Dialog>
  );
}

/* ── A shipping line's rates ──────────────────────────────────────────────── */

const KIND: Record<extraCharge.Kind, string> = { DRY: "Dry", SPECIAL: "Special", REEFER: "Reefer" };

type LineForm = { rate_provider_id: string; country: string; body: extraCharge.LineBody } & extraCharge.Origin;
type PortForm = { port_place_id: string; body: extraCharge.PortBody } & extraCharge.Origin;

type WindowProps<R> = { row: R; zones: ZoneName[]; onClose: () => void; onSaved: (next: Rates) => void };

function LineWindow(props: WindowProps<LineRates>) {
  const body = props.row.next?.body ?? props.row.body;
  return body ? <LineEditor {...props} body={body} /> : <NothingToStartFrom name={props.row.name} onClose={props.onClose} />;
}

function LineEditor({ row, body, zones, onClose, onSaved }: WindowProps<LineRates> & { body: extraCharge.LineBody }) {
  const can = useCan("MOD-28");
  const toast = useToast();
  // A destination added since the card was saved starts from the first one's days.
  const free = zones.map((z) => body.free.find((f) => f.zone === z.zone_code) ?? { ...body.free[0], zone: z.zone_code });
  const form = useZodForm(extraCharge.saveLine as never, {
    defaultValues: { rate_provider_id: row.rate_provider_id, country: row.country, body: { ...body, free: free.length ? free : body.free }, ...originFrom(row) } as never,
  }) as unknown as UseFormReturn<LineForm>;
  const zoneRows = form.getValues("body.free");
  const readOnly = !can("approve");

  return (
    <Dialog open onClose={onClose} title={tv("Rates of {{name}}", { name: row.name })} size="wide">
      <Form
        form={form}
        onSubmit={async (v) => {
          onSaved(await saveLineRates({ rate_provider_id: v.rate_provider_id, country: v.country, body: v.body, ...originOf(v) }));
          toast.success(tv("Rates of {{name}} saved.", { name: row.name }));
          onClose();
        }}
      >
        <fieldset disabled={readOnly} className="space-y-6">
          <Provenance row={row} />
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{tr("Free Days")}</h3>
            <Table density="compact">
              <THead>
                <TR>
                  <TH rowSpan={2}>{tr("Destination")}</TH>
                  <TH colSpan={3} className="text-center">{tr("In the Port")}</TH>
                  <TH colSpan={3} className="text-center">{tr("To Return the Empty")}</TH>
                </TR>
                <TR>
                  {(["port", "empty"] as const).flatMap((side) => extraCharge.KINDS.map((k) => <TH key={side + k} className="text-right">{tr(KIND[k])}</TH>))}
                </TR>
              </THead>
              <TBody>
                {zoneRows.map((z, i) => (
                  <TR key={z.zone}>
                    <TD className="whitespace-nowrap font-medium">{zoneName(zones, z.zone)}</TD>
                    {(["port", "empty"] as const).flatMap((side) =>
                      extraCharge.KINDS.map((k) => (
                        <TD key={side + k}>
                          <Cell
                            form={form}
                            name={`body.free.${i}.${side}.${k}` as Path<LineForm>}
                            count
                            label={`${zoneName(zones, z.zone)}, ${side === "port" ? tr("In the Port") : tr("To Return the Empty")}, ${tr(KIND[k])}`}
                          />
                        </TD>
                      )),
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{tr("Price per Day")}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <CurrencyField form={form} />
              <FormField
                form={form}
                name="body.first_days"
                label={tr("Days at the First Price")}
                required
                about={tr("Counted after the free days. From the next day, demurrage is billed at the second price.")}
                aboutLabel={tr("About the first price")}
              >
                {() => <Cell inField form={form} name="body.first_days" count label={tr("Days at the First Price")} />}
              </FormField>
            </div>
            <Table density="compact">
              <THead>
                <TR>
                  <TH>{tr("Container")}</TH>
                  <TH className="text-right">{tr("Demurrage, First Price")}</TH>
                  <TH className="text-right">{tr("Demurrage, Second Price")}</TH>
                  <TH className="text-right">{tr("Detention")}</TH>
                </TR>
              </THead>
              <TBody>
                {extraCharge.KINDS.flatMap((k) =>
                  extraCharge.SIZES.map((s) => {
                    const box = `${s}' ${tr(KIND[k])}`;
                    return (
                      <TR key={k + s}>
                        <TD className="whitespace-nowrap font-medium">{box}</TD>
                        {(["first", "then", "empty"] as const).map((p) => (
                          <TD key={p}>
                            <Cell
                              form={form}
                              name={`body.prices.${k}.${s}.${p}` as Path<LineForm>}
                              label={`${box}, ${p === "first" ? tr("Demurrage, First Price") : p === "then" ? tr("Demurrage, Second Price") : tr("Detention")}`}
                            />
                          </TD>
                        ))}
                      </TR>
                    );
                  }),
                )}
              </TBody>
            </Table>
          </section>
          <Origin form={form} row={row} />
        </fieldset>
        <FormError form={form} />
        {can("approve") && <FormButtons busy={form.formState.isSubmitting} onCancel={onClose} saveLabel={tr("Save Rates")} />}
      </Form>
    </Dialog>
  );
}

/* ── A port's rates ───────────────────────────────────────────────────────── */

function PortWindow(props: WindowProps<PortRates>) {
  const body = props.row.next?.body ?? props.row.body;
  return body ? <PortEditor {...props} body={body} /> : <NothingToStartFrom name={props.row.name} onClose={props.onClose} />;
}

function PortEditor({ row, body, zones, onClose, onSaved }: WindowProps<PortRates> & { body: extraCharge.PortBody }) {
  const can = useCan("MOD-28");
  const toast = useToast();
  const form = useZodForm(extraCharge.savePort as never, {
    defaultValues: { port_place_id: row.port_place_id, body, ...originFrom(row) } as never,
  }) as unknown as UseFormReturn<PortForm>;
  const bands = useFieldArray({ control: form.control, name: "body.storage.bands" });
  const shares = useFieldArray({ control: form.control, name: "body.storage.shares" });
  const transit = form.watch("body.storage.transit_zones");
  const readOnly = !can("approve");
  /** A new step goes before the open-ended one, at its price. */
  const addBand = () => {
    const all = form.getValues("body.storage.bands");
    const last = all[all.length - 1];
    bands.insert(all.length - 1, { ...structuredClone(last), to: undefined as unknown as number });
  };
  const bandError = form.formState.errors.body?.storage?.shares;
  const sharesMessage = bandError && "message" in bandError ? (bandError.message as string | undefined) : bandError?.root?.message;

  return (
    <Dialog open onClose={onClose} title={tv("Rates of {{name}}", { name: row.name })} size="wide">
      <Form
        form={form}
        onSubmit={async (v) => {
          onSaved(await savePortRates({ port_place_id: v.port_place_id, body: v.body, ...originOf(v) }));
          toast.success(tv("Rates of {{name}} saved.", { name: row.name }));
          onClose();
        }}
      >
        <fieldset disabled={readOnly} className="space-y-6">
          <Provenance row={row} />
          <section className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">
              {tr("Storage per Day")}
              <InfoHint label={tr("About the storage")}>{tr("Days are counted from the day after unloading, the free days included.")}</InfoHint>
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <CurrencyField form={form} />
              <FormField form={form} name="body.storage.free_days" label={tr("Free Days")} required>
                {() => <Cell inField form={form} name="body.storage.free_days" count label={tr("Free Days")} />}
              </FormField>
            </div>
            <Checkbox
              checked={form.watch("body.storage.working_days")}
              onCheckedChange={(v) => form.setValue("body.storage.working_days", v === true)}
              label={tr("Count working days only")}
              about={tr("Sundays and public holidays are then not counted.")}
            />
            <Table density="compact">
              <THead>
                <TR>
                  <TH rowSpan={2}>{tr("Up to Day")}</TH>
                  <TH colSpan={2} className="text-center">{tr("Normal Price")}</TH>
                  <TH colSpan={2} className="text-center">{tr("Transit Price")}</TH>
                  <TH rowSpan={2}><span className="sr-only">{tr("Remove")}</span></TH>
                </TR>
                <TR>
                  {(["local", "transit"] as const).flatMap((side) => extraCharge.PORT_SIZES.map((s) => <TH key={side + s} className="text-right">{`${s}'`}</TH>))}
                </TR>
              </THead>
              <TBody>
                {bands.fields.map((b, i) => {
                  const last = i === bands.fields.length - 1;
                  return (
                    <TR key={b.id}>
                      <TD>
                        {last ? (
                          <span className="text-muted-foreground">{tr("After that")}</span>
                        ) : (
                          <Cell form={form} name={`body.storage.bands.${i}.to` as Path<PortForm>} count label={tv("Step {{n}}, up to day", { n: i + 1 })} />
                        )}
                      </TD>
                      {(["local", "transit"] as const).flatMap((side) =>
                        extraCharge.PORT_SIZES.map((s) => (
                          <TD key={side + s}>
                            <Cell
                              form={form}
                              name={`body.storage.bands.${i}.${side}.${s}` as Path<PortForm>}
                              label={`${trc("Step {{n}}", "price", { n: i + 1 })}, ${side === "local" ? tr("Normal Price") : tr("Transit Price")}, ${s}'`}
                            />
                          </TD>
                        )),
                      )}
                      <TD>
                        {!last && !readOnly && (
                          <Button type="button" variant="ghost" size="sm" aria-label={trc("Remove step {{n}}", "price", { n: i + 1 })} onClick={() => bands.remove(i)}>
                            {tr("Remove")}
                          </Button>
                        )}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            {!readOnly && <Button type="button" variant="outline" size="sm" onClick={addBand}>{trc("Add a Step", "price")}</Button>}
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{tr("Destinations at the Transit Price")}</h3>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {zones.map((z) => (
                <Checkbox
                  key={z.zone_code}
                  checked={transit.includes(z.zone_code)}
                  onCheckedChange={(v) =>
                    form.setValue("body.storage.transit_zones", v === true ? [...transit, z.zone_code] : transit.filter((c) => c !== z.zone_code))
                  }
                  label={localName(z.name, z.name_fr)}
                />
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{tr("Who Gets the Storage")}</h3>
            {shares.fields.map((s, i) => (
              <div key={s.id} className="flex items-start gap-2">
                <Input {...form.register(`body.storage.shares.${i}.name`)} aria-label={tv("Name {{n}}", { n: i + 1 })} className="max-w-48" />
                <div className="w-24">
                  <Cell form={form} name={`body.storage.shares.${i}.percent` as Path<PortForm>} count label={tv("Share {{n}}, in percent", { n: i + 1 })} />
                </div>
                <span className="pt-2 text-sm text-muted-foreground">%</span>
                {shares.fields.length > 1 && !readOnly && (
                  <Button type="button" variant="ghost" size="sm" aria-label={tv("Remove name {{n}}", { n: i + 1 })} onClick={() => shares.remove(i)}>
                    {tr("Remove")}
                  </Button>
                )}
              </div>
            ))}
            {sharesMessage && <p className="text-micro text-bad">{serverWords(sharesMessage)}</p>}
            {!readOnly && <Button type="button" variant="outline" size="sm" onClick={() => shares.append({ name: "", percent: 0 })}>{tr("Add a Name")}</Button>}
          </section>

          <section className="grid gap-6 sm:grid-cols-2">
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{tr("Yard Occupancy, Once per Container")}</h3>
              <div className="grid grid-cols-3 gap-2">
                <FormField form={form} name="body.yard.after_days" label={tr("After (Days)")}>
                  {() => <Cell inField form={form} name="body.yard.after_days" count label={tr("After (Days)")} />}
                </FormField>
                {extraCharge.PORT_SIZES.map((s) => (
                  <FormField key={s} form={form} name={`body.yard.amount.${s}`} label={`${s}'`}>
                    {() => <Cell inField form={form} name={`body.yard.amount.${s}`} label={`${tr("Yard Occupancy")}, ${s}'`} />}
                  </FormField>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{tr("Reefer Plugging per Day")}</h3>
              <div className="grid grid-cols-2 gap-2">
                {extraCharge.PORT_SIZES.map((s) => (
                  <FormField key={s} form={form} name={`body.plugging.per_day.${s}`} label={`${s}'`}>
                    {() => <Cell inField form={form} name={`body.plugging.per_day.${s}`} label={`${tr("Reefer Plugging")}, ${s}'`} />}
                  </FormField>
                ))}
              </div>
            </div>
          </section>
          <Origin form={form} row={row} />
        </fieldset>
        <FormError form={form} />
        {can("approve") && <FormButtons busy={form.formState.isSubmitting} onCancel={onClose} saveLabel={tr("Save Rates")} />}
      </Form>
    </Dialog>
  );
}
