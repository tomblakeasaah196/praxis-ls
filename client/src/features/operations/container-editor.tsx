/**
 * The equipment on an operations file — "2 × 20' Flat Rack, 3 × 40' HC".
 *
 * WHY IT LOOKS LIKE THE EXPENSE-RATE GEAR MODAL. It reads the same registry:
 * `dictionary_ref` kind CONTAINER_TYPE, the rows expense rates are already
 * priced against per carrier (0634). A file's equipment and its rate card
 * therefore cannot disagree about what a 40' HC is, and a tenant who adds a
 * container type from the rate screen gets it here with no further work.
 *
 * TWO LEVELS OF DETAIL, and the file never waits for the second.
 *
 *   GROUPED  — how many of each type. This is what is known at booking, and it
 *              is enough for anything charged per type or per TEU.
 *   PER_BOX  — additionally the container numbers, seals and dates, which are
 *              what make anything charged per container per day exact rather
 *              than estimated. They arrive with the Bill of Lading, days later,
 *              so they are never required to save.
 *
 * Which one a file offers is a per-service-type setting (Service types →
 * Details), not a choice made here.
 *
 * WHOLE-COLLECTION SAVE. The dialog PUTs every line at once. Per-row requests
 * would leave the file half-edited if one failed, and would make "3 × 40HC"
 * briefly read as "0 × 40HC" between two calls. Per-box detail already recorded
 * survives a quantity correction — the server re-attaches units by container
 * number.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { num } from "@/lib/format";
import { readerName } from "@/lib/dict-label";
import { containerCount } from "./container-headline";
import { Dialog } from "@/components/ui/dialog";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, Field } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { errMsg, useResource } from "@/lib/use-resource";
import { listDictRefs, type DictRef } from "@/lib/masterdata-api";
import { familyName, groupTypes, teuOf, typeLabel } from "@/lib/container-types";
import * as api from "@/lib/operations-api";
import { useCan } from "@/lib/route-access";

/**
 * One box. `container_no` and `seal_no` are what a delivery note is signed
 * against; the rest — weights, the reefer temperature, the hazmat class and the
 * three port dates — are the per-box detail that makes a per-container-per-day
 * charge exact rather than estimated. They live behind a disclosure because a
 * booking rarely knows them and a file that only knows the number is complete.
 * `open` is UI state and is never sent.
 */
type UnitDraft = {
  container_no: string;
  seal_no: string;
  gross_weight_kg: string;
  tare_kg: string;
  temperature_c: string;
  imdg_class: string;
  out_of_port_on: string;
  discharged_on: string;
  returned_on: string;
  notes: string;
  open: boolean;
};

type Draft = {
  container_type_ref_id: string;
  load_mode_ref_id: string;
  qty: string;
  units: UnitDraft[];
};

const blankUnit = (): UnitDraft => ({
  container_no: "",
  seal_no: "",
  gross_weight_kg: "",
  tare_kg: "",
  temperature_c: "",
  imdg_class: "",
  out_of_port_on: "",
  discharged_on: "",
  returned_on: "",
  notes: "",
  open: false,
});

/** A box carries data worth saving the moment ANY field is set — not only its
 *  number. The server caps units at the line quantity, so the same predicate
 *  decides which units are sent AND which count toward the over-fill guard. */
const unitFilled = (u: UnitDraft) =>
  Boolean(
    u.container_no.trim() ||
      u.seal_no.trim() ||
      u.gross_weight_kg.trim() ||
      u.tare_kg.trim() ||
      u.temperature_c.trim() ||
      u.imdg_class.trim() ||
      u.out_of_port_on.trim() ||
      u.discharged_on.trim() ||
      u.returned_on.trim() ||
      u.notes.trim(),
  );

/** A numeric field to send, or null when blank. A non-numeric entry (e.g. a
 *  stray letter) also collapses to null rather than reaching the API as NaN —
 *  the input already constrains this, so this is the belt to that suspenders. */
const numOrNull = (s: string): number | null => {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

const blank = (): Draft => ({
  container_type_ref_id: "",
  load_mode_ref_id: "",
  qty: "1",
  units: [],
});

export function ContainerEditor({
  dossierId,
  mode,
  onClose,
  onSaved,
}: {
  dossierId: string;
  mode: "GROUPED" | "PER_BOX";
  onClose: () => void;
  onSaved?: () => void;
}) {
  // Saving is PUT /operations/:id/containers, MOD-29 `edit`.
  const can = useCan("MOD-29");
  const types = useResource<DictRef[]>(
    () => listDictRefs("CONTAINER_TYPE"),
    [],
  );
  const modes = useResource<DictRef[]>(() => listDictRefs("LOAD_MODE"), []);
  const loaded = useResource<api.ContainerBlock>(
    () => api.getDossierContainers(dossierId),
    [dossierId],
  );

  const [rows, setRows] = React.useState<Draft[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!loaded.data) return;
    setRows(
      loaded.data.lines.map((l) => ({
        container_type_ref_id: l.container_type_ref_id,
        load_mode_ref_id: l.load_mode_ref_id || "",
        qty: String(l.qty),
        units: (l.units || []).map((u) => ({
          ...blankUnit(),
          container_no: u.container_no || "",
          seal_no: u.seal_no || "",
          gross_weight_kg: u.gross_weight_kg != null ? String(u.gross_weight_kg) : "",
          tare_kg: u.tare_kg != null ? String(u.tare_kg) : "",
          temperature_c: u.temperature_c != null ? String(u.temperature_c) : "",
          imdg_class: u.imdg_class || "",
          out_of_port_on: (u.out_of_port_on || "").slice(0, 10),
          discharged_on: (u.discharged_on || "").slice(0, 10),
          returned_on: (u.returned_on || "").slice(0, 10),
          notes: u.notes || "",
        })),
      })),
    );
  }, [loaded.data]);

  if (!can("edit")) return null;
  if (loaded.error) return <ErrorState message={loaded.error} />;

  const set = (i: number, patch: Partial<Draft>) =>
    setRows((s) =>
      (s || []).map((r, ix) => (ix === i ? { ...r, ...patch } : r)),
    );
  const setUnit = (
    i: number,
    u: number,
    patch: Partial<UnitDraft>,
  ) =>
    setRows((s) =>
      (s || []).map((r, ix) =>
        ix === i
          ? {
              ...r,
              units: r.units.map((x, ux) =>
                ux === u ? { ...x, ...patch } : x,
              ),
            }
          : r,
      ),
    );

  const typeList = (types.data || []).filter((t) => t.is_active !== false);
  const byId = new Map(typeList.map((t) => [t.ref_id, t]));

  const totals = (rows || []).reduce(
    (acc, r) => {
      const n = Number(r.qty) || 0;
      const teu = teuOf(byId.get(r.container_type_ref_id));
      return { boxes: acc.boxes + n, teu: acc.teu + teu * n };
    },
    { boxes: 0, teu: 0 },
  );

  const complete = (rows || []).every(
    (r) => r.container_type_ref_id && Number(r.qty) > 0,
  );
  // A row may carry at most `qty` boxes — the server refuses more, and catching
  // it here says which row rather than failing the whole save. Counts every box
  // that will be sent (a box may hold weights or dates but no number yet), which
  // is the same set the server measures.
  const overfilled = (rows || []).findIndex(
    (r) => r.units.filter(unitFilled).length > Number(r.qty),
  );

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.putDossierContainers(
        dossierId,
        (rows || []).map((r, i) => ({
          seq: (i + 1) * 10,
          container_type_ref_id: r.container_type_ref_id,
          load_mode_ref_id: r.load_mode_ref_id || null,
          qty: Number(r.qty),
          units: r.units.filter(unitFilled).map((u) => ({
            container_no: u.container_no.trim() || null,
            seal_no: u.seal_no.trim() || null,
            gross_weight_kg: numOrNull(u.gross_weight_kg),
            tare_kg: numOrNull(u.tare_kg),
            temperature_c: numOrNull(u.temperature_c),
            imdg_class: u.imdg_class.trim() || null,
            out_of_port_on: u.out_of_port_on.trim() || null,
            discharged_on: u.discharged_on.trim() || null,
            returned_on: u.returned_on.trim() || null,
            notes: u.notes.trim() || null,
          })),
        })),
      );
      onSaved?.();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Containers on This File")}
      description={tr("What is moving, by type and count. Container numbers can be added later, when the Bill of Lading arrives.")}
    >
      {!rows ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="space-y-4">
          {rows.length === 0 && (
            <p className="micro text-muted-foreground">
              {tr("No equipment recorded yet. Add a line for each type on the file.")}
            </p>
          )}

          {rows.map((r, i) => {
            const t = byId.get(r.container_type_ref_id);
            return (
              <div
                key={i}
                className="space-y-2 rounded-md border border-border p-3"
              >
                <div className="grid gap-3 sm:grid-cols-12">
                  <Field
                    label={tr("Container Type")}
                    required
                    className="sm:col-span-6"
                  >
                    <Select
                      value={r.container_type_ref_id}
                      onChange={(e) =>
                        set(i, { container_type_ref_id: e.target.value })
                      }
                    >
                      <option value="">{tr("Choose…")}</option>
                      {groupTypes(typeList).map(([family, list]) => (
                        <optgroup key={family} label={familyName(family)}>
                          {list.map((x) => (
                            <option key={x.ref_id} value={x.ref_id}>
                              {typeLabel(x)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </Select>
                  </Field>
                  <Field label={tr("Quantity")} required className="sm:col-span-3">
                    <Input
                      inputMode="numeric"
                      value={r.qty}
                      onChange={(e) =>
                        set(i, { qty: e.target.value.replace(/[^\d]/g, "") })
                      }
                    />
                  </Field>
                  <Field label={tr("Load Mode")} className="sm:col-span-3">
                    <Select
                      value={r.load_mode_ref_id}
                      onChange={(e) =>
                        set(i, { load_mode_ref_id: e.target.value })
                      }
                    >
                      <option value="">{tr("Choose…")}</option>
                      {(modes.data || []).map((m) => (
                        <option key={m.ref_id} value={m.ref_id}>
                          {readerName(m.name_en, m.name_fr)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>

                {mode === "PER_BOX" && (
                  <div className="space-y-2 border-t border-border pt-2">
                    <div className="flex items-center justify-between">
                      <p className="micro text-muted-foreground">
                        {tv("Container numbers: {{n}} of {{total}}", {
                          n: r.units.filter((u) => u.container_no.trim()).length,
                          total: r.qty || 0,
                        })}
                      </p>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          set(i, { units: [...r.units, blankUnit()] })
                        }
                      >
                        + {tr("Container")}
                      </Button>
                    </div>
                    {r.units.map((u, ux) => (
                      <div
                        key={ux}
                        className="space-y-2 rounded-md border border-border/60 bg-background p-2"
                      >
                        <div className="grid gap-2 sm:grid-cols-12">
                          <Input
                            className="sm:col-span-5"
                            placeholder="MSKU1234567"
                            aria-label={tv("Container number {{n}}", { n: ux + 1 })}
                            value={u.container_no}
                            onChange={(e) =>
                              setUnit(i, ux, {
                                container_no: e.target.value.toUpperCase(),
                              })
                            }
                          />
                          <Input
                            className="sm:col-span-5"
                            placeholder={tr("Seal")}
                            aria-label={tv("Seal number {{n}}", { n: ux + 1 })}
                            value={u.seal_no}
                            onChange={(e) =>
                              setUnit(i, ux, { seal_no: e.target.value })
                            }
                          />
                          <Button
                            className="sm:col-span-2"
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              set(i, {
                                units: r.units.filter((_, x) => x !== ux),
                              })
                            }
                          >
                            {tr("Remove")}
                          </Button>
                        </div>

                        <Button
                          size="sm"
                          variant="ghost"
                          aria-expanded={u.open}
                          onClick={() => setUnit(i, ux, { open: !u.open })}
                        >
                          {u.open ? tr("Hide Detail") : tr("More Detail")}
                        </Button>

                        {u.open && (
                          <div className="grid gap-3 border-t border-border pt-2 sm:grid-cols-12">
                            <Field
                              label={tr("Gross Weight (Kg)")}
                              className="sm:col-span-3"
                            >
                              <Input
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="any"
                                aria-label={tv("Gross weight in kg, container {{n}}", { n: ux + 1 })}
                                value={u.gross_weight_kg}
                                onChange={(e) =>
                                  setUnit(i, ux, { gross_weight_kg: e.target.value })
                                }
                              />
                            </Field>
                            <Field
                              label={tr("Tare (Kg)")}
                              className="sm:col-span-3"
                            >
                              <Input
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="any"
                                aria-label={tv("Tare in kg, container {{n}}", { n: ux + 1 })}
                                value={u.tare_kg}
                                onChange={(e) =>
                                  setUnit(i, ux, { tare_kg: e.target.value })
                                }
                              />
                            </Field>
                            <Field
                              label={tr("Temperature (°C)")}
                              className="sm:col-span-3"
                            >
                              <Input
                                type="number"
                                inputMode="decimal"
                                step="any"
                                aria-label={tv("Temperature in °C, container {{n}}", { n: ux + 1 })}
                                value={u.temperature_c}
                                onChange={(e) =>
                                  setUnit(i, ux, { temperature_c: e.target.value })
                                }
                              />
                            </Field>
                            <Field
                              label={tr("IMDG Class")}
                              className="sm:col-span-3"
                            >
                              <Input
                                maxLength={10}
                                placeholder="e.g. 3"
                                aria-label={tv("IMDG class, container {{n}}", { n: ux + 1 })}
                                value={u.imdg_class}
                                onChange={(e) =>
                                  setUnit(i, ux, { imdg_class: e.target.value })
                                }
                              />
                            </Field>
                            <Field
                              label={tr("Out of Port")}
                              className="sm:col-span-4"
                            >
                              <DateField
                                aria-label={tv("Out of port date, container {{n}}", { n: ux + 1 })}
                                value={u.out_of_port_on}
                                onChange={(iso) =>
                                  setUnit(i, ux, { out_of_port_on: iso })
                                }
                              />
                            </Field>
                            <Field
                              label={tr("Discharged")}
                              className="sm:col-span-4"
                            >
                              <DateField
                                aria-label={tv("Discharged date, container {{n}}", { n: ux + 1 })}
                                value={u.discharged_on}
                                onChange={(iso) =>
                                  setUnit(i, ux, { discharged_on: iso })
                                }
                              />
                            </Field>
                            <Field
                              label={tr("Returned")}
                              className="sm:col-span-4"
                            >
                              <DateField
                                aria-label={tv("Returned date, container {{n}}", { n: ux + 1 })}
                                value={u.returned_on}
                                onChange={(iso) =>
                                  setUnit(i, ux, { returned_on: iso })
                                }
                              />
                            </Field>
                            <Field label={tr("Notes")} className="sm:col-span-12">
                              <Input
                                maxLength={400}
                                aria-label={tv("Notes, container {{n}}", { n: ux + 1 })}
                                value={u.notes}
                                onChange={(e) =>
                                  setUnit(i, ux, { notes: e.target.value })
                                }
                              />
                            </Field>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <p className="micro text-muted-foreground">
                    {t?.extra?.teu
                      ? `${(Number(r.qty) || 0) * Number(t.extra.teu)} TEU`
                      : ""}
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setRows(rows.filter((_, x) => x !== i))}
                  >
                    {tr("Remove Line")}
                  </Button>
                </div>
              </div>
            );
          })}

          <Button
            size="sm"
            variant="outline"
            onClick={() => setRows([...rows, blank()])}
          >
            + {tr("Line")}
          </Button>

          {overfilled >= 0 && (
            <Callout
              tone="warn"
              title={tr("More container numbers than the quantity allows")}
            >
              {tv("Line {{n}} lists more numbers than its quantity. Raise the quantity or remove a number.", { n: overfilled + 1 })}
            </Callout>
          )}

          <p className="text-sm text-foreground">
            <span className="num font-medium">{containerCount(totals.boxes)}</span>
            {" · "}
            <span className="num font-medium">{num(Math.round(totals.teu * 100) / 100)} TEU</span>
          </p>

          {error && <ErrorState message={error} />}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button
              onClick={save}
              loading={busy}
              disabled={busy || !complete || overfilled >= 0}
            >
              {tr("Save Containers")}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
