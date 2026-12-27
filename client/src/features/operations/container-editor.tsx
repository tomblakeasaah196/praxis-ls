/**
 * The containers of an operations file: "2 × 20' Flat Rack, 3 × 40' HC".
 *
 * WHY IT LOOKS LIKE THE EXPENSE-RATE GEAR MODAL. It reads the same registry:
 * `dictionary_ref` kind CONTAINER_TYPE, the rows expense rates are already
 * priced against per carrier (0634). A file's equipment and its rate card
 * therefore cannot disagree about what a 40' HC is, and a tenant who adds a
 * container type from the rate screen gets it here with no further work.
 *
 * TWO LEVELS OF DETAIL, and the file never waits for the second.
 *
 *   GROUPED  how many of each type. This is what is known at booking, and it is
 *            enough for anything charged per type or per TEU.
 *   PER_BOX  additionally the container numbers, seals and dates, which are what
 *            make anything charged per container per day exact rather than
 *            estimated. They arrive with the Bill of Lading, days later, so they
 *            are never required to save.
 *
 * Which one a file offers is a per-service-type setting (Service Types, Details
 * tab), not a choice made here.
 *
 * WHOLE-LIST SAVE. The window PUTs every line at once, each line and box with the
 * id it came with, so a box stays the same box and keeps the delivery notes that
 * hand it over. One already on a note is locked here, because the save refuses to
 * take it off.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { XIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { groupTypes, searchWords, teuOf, typeLabel } from "@/lib/container-types";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { num } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import { listDictRefs, type DictRef } from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";
import { useCan } from "@/lib/route-access";
import { useCloseGuard } from "@/lib/use-close-guard";
import { errMsg, useResource } from "@/lib/use-resource";
import { ContainerBox } from "./container-box";
import {
  at, blankBox, blankLine, draftOf, errorsOf, linesToSend, pasteInto, withRoom,
  type BoxDraft, type LineDraft,
} from "./container-draft";

type Props = {
  dossierId: string;
  mode: "GROUPED" | "PER_BOX";
  onClose: () => void;
  onSaved?: () => void;
};

/** Opens once the file's containers are read, so what it shows is what the file holds. */
export function ContainerEditor(props: Props) {
  // Saving is PUT /operations/:id/containers, MOD-29 `edit`.
  const can = useCan("MOD-29");
  const loaded = useResource(() => api.getDossierContainers(props.dossierId), [props.dossierId], { fresh: true });
  const types = useResource<DictRef[]>(() => listDictRefs("CONTAINER_TYPE"), []);
  const modes = useResource<DictRef[]>(() => listDictRefs("LOAD_MODE"), []);
  const problem = loaded.error || types.error || modes.error;

  if (!can("edit")) return null;
  if (loaded.data && types.data && modes.data && !problem) {
    return <EditorWindow {...props} lines={loaded.data.lines} types={types.data} modes={modes.data} />;
  }
  return (
    <Dialog open onClose={props.onClose} size="lg" title={tr("Containers on This File")}>
      {problem ? (
        <ErrorState
          message={problem}
          action={
            <Button size="sm" variant="outline" onClick={() => [loaded, types, modes].forEach((r) => r.reload())}>
              {tr("Try Again")}
            </Button>
          }
        />
      ) : (
        <Skeleton className="h-40 w-full" />
      )}
    </Dialog>
  );
}

function EditorWindow({
  dossierId,
  mode,
  lines,
  types,
  modes,
  onClose,
  onSaved,
}: Props & { lines: api.ContainerLine[]; types: DictRef[]; modes: DictRef[] }) {
  const toast = useToast();
  const formId = React.useId();
  const formRef = React.useRef<HTMLFormElement>(null);
  /** The row to take the person to next, once it is drawn. */
  const next = React.useRef<string | null>(null);
  const [rows, setRows] = React.useState<LineDraft[]>(() => draftOf(lines));
  const [started] = React.useState(() => JSON.stringify(linesToSend(rows)));
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [close, closeDialog] = useCloseGuard(JSON.stringify(linesToSend(rows)) !== started && !busy, onClose);
  const wrong = errorsOf(rows);
  const errors = tried ? wrong : new Map<string, string>();

  React.useEffect(() => {
    const el = next.current && formRef.current?.querySelector<HTMLElement>(`[data-box="${next.current}"]`);
    next.current = null;
    if (el) (el.matches("button") ? el : el.querySelector<HTMLElement>("input, button[role='combobox']"))?.focus();
  });

  const setLine = (key: string, change: (l: LineDraft) => LineDraft) =>
    setRows((all) => all.map((l) => (l.key === key ? change(l) : l)));
  const setBox = (line: string, box: string, patch: Partial<BoxDraft>) =>
    setLine(line, (l) => ({ ...l, units: l.units.map((u) => (u.key === box ? { ...u, ...patch } : u)) }));

  // A type archived since still names the line it is on, and only there.
  const offered = (line: LineDraft) => {
    const held = lines.find((l) => l.dossier_container_line_id === line.id);
    const live = types.filter((t) => t.is_active !== false);
    return held && !live.some((t) => t.ref_id === held.container_type_ref_id)
      ? [...live, {
          ref_id: held.container_type_ref_id, code: held.container_type_code || "",
          name_en: held.container_type_en, name_fr: held.container_type_fr, extra: held.container_type_extra,
        } as DictRef]
      : live;
  };
  const teu = rows.reduce((n, r) => n + teuOf(offered(r).find((t) => t.ref_id === r.container_type_ref_id)) * (Number(r.qty) || 0), 0);
  const boxes = rows.reduce((n, r) => n + (Number(r.qty) || 0), 0);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    // This window can sit on top of New Operations File, which is a form too.
    e.stopPropagation();
    if (wrong.size) {
      setTried(true);
      // A mistake under a closed More Details has to be seen to be put right.
      setRows((all) => all.map((l) => ({
        ...l,
        units: l.units.map((u) => ([...wrong.keys()].some((k) => k.startsWith(`${u.key}.`) && !/\.(container|seal)_no$/.test(k)) ? { ...u, open: true } : u)),
      })));
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.putDossierContainers(dossierId, linesToSend(rows));
      toast.success(tr("Containers saved."));
      onSaved?.();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        open
        onClose={close}
        size="lg"
        title={tr("Containers on This File")}
        description={tr("What is moving, by type and quantity. The container numbers can follow later, when the Bill of Lading arrives.")}
        footer={
          <>
            <p className="num mr-auto basis-full text-sm text-foreground sm:basis-auto" aria-live="polite">
              {[tv("Boxes: {{n}}", { n: num(boxes) }), tv("TEU: {{n}}", { n: num(Math.round(teu * 100) / 100) })].join(" · ")}
            </p>
            <Button type="button" variant="outline" onClick={close} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" form={formId} loading={busy}>
              {tr("Save Containers")}
            </Button>
          </>
        }
      >
        <form id={formId} ref={formRef} onSubmit={save} noValidate className="space-y-4">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("No containers on this file. Add a line for each type.")}</p>
          ) : null}

          {rows.map((r, i) => {
            const said = (field: string) => {
              const message = errors.get(at(r.key, field));
              return message ? tr(message) : undefined;
            };
            const locked = r.handedOver > 0 || r.units.some((u) => u.note);
            return (
              <section
                key={r.key}
                data-box={r.key}
                aria-label={tv("Line {{n}}", { n: i + 1 })}
                className="space-y-3 rounded-md border border-border p-3"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <Field label={tr("Container Type")} required error={said("container_type_ref_id")} className="sm:col-span-5">
                    <Select
                      value={r.container_type_ref_id}
                      onChange={(e) => setLine(r.key, (l) => ({ ...l, container_type_ref_id: e.target.value }))}
                    >
                      <option value="">{tr("Choose…")}</option>
                      {groupTypes(offered(r)).map(([family, list]) => (
                        <optgroup key={family} label={family}>
                          {list.map((t) => (
                            <option key={t.ref_id} value={t.ref_id} data-keywords={searchWords(t)}>
                              {typeLabel(t)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </Select>
                  </Field>
                  <Field label={tr("Quantity")} required error={said("qty")} className="sm:col-span-3">
                    <Input
                      className="num"
                      inputMode="numeric"
                      maxLength={4}
                      value={r.qty}
                      onChange={(e) => setLine(r.key, (l) => ({ ...l, qty: e.target.value.replace(/\D/g, "") }))}
                    />
                  </Field>
                  <Field label={tr("Load Mode")} error={said("load_mode_ref_id")} className="sm:col-span-4">
                    <Select
                      value={r.load_mode_ref_id}
                      onChange={(e) => setLine(r.key, (l) => ({ ...l, load_mode_ref_id: e.target.value }))}
                    >
                      <option value="">{tr("Not Set")}</option>
                      {modes.filter((m) => m.is_active !== false || m.ref_id === r.load_mode_ref_id).map((m) => (
                        <option key={m.ref_id} value={m.ref_id}>
                          {localName(m.name_en, m.name_fr) || m.code}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>

                {mode === "PER_BOX" ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        <span>
                          {tv("Container numbers: {{n}} of {{total}}", {
                            n: r.units.filter((u) => u.container_no.trim()).length,
                            total: Number(r.qty) || 0,
                          })}
                        </span>
                        <InfoHint label={tr("About container numbers")}>
                          {tr("Add them when you have them: the file does not wait for them. Paste a list of numbers into one box to fill several at once.")}
                        </InfoHint>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-box={`${r.key}.add`}
                        onClick={() => {
                          const box = blankBox();
                          next.current = box.key;
                          setLine(r.key, (l) => withRoom({ ...l, units: [...l.units, box] }));
                        }}
                      >
                        {tr("Add Container Number")}
                      </Button>
                    </div>
                    {r.units.map((u, ux) => (
                      <ContainerBox
                        key={u.key}
                        box={u}
                        n={ux + 1}
                        errors={errors}
                        onChange={(patch) => setBox(r.key, u.key, patch)}
                        onPasteNumbers={(numbers) => setLine(r.key, (l) => pasteInto(l, u.key, numbers))}
                        onRemove={() => {
                          next.current = `${r.key}.add`;
                          setLine(r.key, (l) => ({ ...l, units: l.units.filter((x) => x.key !== u.key) }));
                        }}
                      />
                    ))}
                  </div>
                ) : null}

                {locked ? (
                  <p className="micro text-muted-foreground">
                    {r.handedOver
                      ? tv("Already on a delivery note without a number: {{n}}", { n: r.handedOver })
                      : tr("This line stays on the file: a delivery note hands part of it over.")}
                  </p>
                ) : (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        next.current = "add-line";
                        setRows((all) => all.filter((l) => l.key !== r.key));
                      }}
                    >
                      <XIcon width={14} height={14} aria-hidden />
                      {tr("Remove Line")}
                    </Button>
                  </div>
                )}
              </section>
            );
          })}

          <Button
            type="button"
            size="sm"
            variant="outline"
            data-box="add-line"
            onClick={() => {
              const line = blankLine();
              next.current = line.key;
              setRows((all) => [...all, line]);
            }}
          >
            {tr("Add Line")}
          </Button>

          {error ? <Callout tone="bad">{error}</Callout> : null}
        </form>
      </Dialog>
      {closeDialog}
    </>
  );
}
