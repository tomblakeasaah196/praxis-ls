/**
 * Which of the file's containers a delivery note hands over.
 *
 * Two facts about a box look alike and are not. On another ISSUED note it is a
 * split load: routine, said quietly. On a DELIVERED note somebody has signed for
 * it, and sending it again is nearly always the wrong row: so it is loud, and
 * ticking it asks why, which the API requires.
 */
import * as React from "react";
import { containerNumber } from "@shared";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { XIcon } from "@/components/ui/icons";
import { groupTypes, typeLabel } from "@/lib/container-types";
import { tr, tv } from "@/lib/i18n";
import { listDictRefs, type DictRef } from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import { CheckThisNumber } from "./check-this-number";
import { useBoxLeft } from "./use-box-left";

type Box = api.DeliveryNoteContainer;

/** Typed by hand: there is no row on the file behind it. */
const isTyped = (c: Box) => !c.dossier_container_unit_id && !c.dossier_container_line_id;

const keyOf = (c: { dossier_container_unit_id?: string | null; dossier_container_line_id?: string | null }) =>
  c.dossier_container_line_id ? `line:${c.dossier_container_line_id}` : `unit:${c.dossier_container_unit_id}`;

function BoxRow({
  box,
  picked,
  onChange,
}: {
  box: api.AvailableContainer;
  picked: Box | undefined;
  /** The box as it now goes on the note, or null to leave it off. */
  onChange: (next: Box | null) => void;
}) {
  const grouped = box.kind === "line";
  const left = Number(box.qty) || 1;
  const signedOn = (box.delivered_on || []).join(", ");
  const outOn = (box.issued_on || []).join(", ");
  const facts = [box.container_type, box.seal_no && tv("Seal {{no}}", { no: box.seal_no })].filter(Boolean);

  return (
    <li className="space-y-2 p-3">
      <Checkbox
        checked={!!picked}
        onCheckedChange={(on) =>
          onChange(
            !on
              ? null
              : grouped
                ? { dossier_container_line_id: box.dossier_container_line_id, qty: left }
                : { dossier_container_unit_id: box.dossier_container_unit_id },
          )
        }
        label={
          grouped ? (
            <>
              <span className="num font-medium">{`${left} × ${box.container_type || ""}`}</span>
              <span className="text-muted-foreground">{` · ${tr("No number on the file yet")}`}</span>
            </>
          ) : (
            <>
              <span className="num font-medium">{box.container_no || tr("No number yet")}</span>
              <span className="text-muted-foreground">{facts.map((x) => ` · ${x}`).join("")}</span>
            </>
          )
        }
      />
      {(signedOn || outOn || (picked && grouped && left > 1)) && (
        <div className="space-y-2 pl-6">
          {signedOn && (
            <p className="text-xs font-medium text-[rgb(var(--bad))]">{tv("Already signed for on {{notes}}.", { notes: signedOn })}</p>
          )}
          {outOn && (
            <p className="text-xs text-warn">{tv("Already out on {{notes}}. Tick it only for a split load.", { notes: outOn })}</p>
          )}
          {picked && signedOn && (
            <Field label={tr("Why It Goes Out Again")} required>
              <Input
                value={picked.redelivery_reason || ""}
                maxLength={500}
                onChange={(e) => onChange({ ...picked, redelivery_reason: e.target.value })}
                placeholder={tr("e.g. Returned damaged on 12/07, delivered again")}
              />
            </Field>
          )}
          {picked && grouped && left > 1 && (
            <Field label={tr("How Many on This Note")} className="w-48">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={left}
                step={1}
                className="num text-right"
                value={picked.qty ?? ""}
                onChange={(e) => onChange({ ...picked, qty: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </Field>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * A number typed by hand, which the file does not have (DEL-06). It can go out on
 * the note as it is, but the file would not count it: whoever may change the file
 * adds it from here, as the type it is.
 */
function TypedBox({
  box,
  dossierId,
  usual,
  onAdded,
  onRemove,
}: {
  box: Box;
  dossierId: string;
  /** The code of the only type this file has, when it has one. */
  usual: string | null;
  onAdded: (unitId: string) => void;
  onRemove: () => void;
}) {
  const mayAdd = useCan("MOD-29")("edit");
  const types = useResource<DictRef[]>(() => (mayAdd ? listDictRefs("CONTAINER_TYPE") : Promise.resolve([])), [mayAdd]);
  const [picked, setPicked] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const no = box.container_no || "";
  const offered = types.data || [];
  const type = picked || offered.find((t) => t.code === usual)?.ref_id || "";

  async function add() {
    if (!containerNumber.isContainerNumber(no)) {
      setError(tr(containerNumber.NOT_A_NUMBER));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onAdded((await api.addDossierContainer(dossierId, { container_no: no, container_type_ref_id: type })).dossier_container_unit_id);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <li className="space-y-2 rounded-md border px-3 py-1.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="num">
          <span className="font-medium">{no}</span>
          <span className="text-muted-foreground">{` · ${tr("Not on the file")}`}</span>
        </span>
        {/* @access:open takes a container off this form's selection; nothing is written until the note is saved */}
        <Button type="button" variant="ghost" size="icon" aria-label={tv("Remove {{name}}", { name: no })} onClick={onRemove}>
          <XIcon width={16} height={16} />
        </Button>
      </div>
      {mayAdd && offered.length ? (
        <div className="flex flex-wrap items-end gap-2 pb-1.5">
          <Field label={tr("Container Type")} className="min-w-0 flex-1">
            <Select value={type} onChange={(e) => setPicked(e.target.value)}>
              <option value="">{tr("Choose…")}</option>
              {groupTypes(offered).map(([family, list]) => (
                <optgroup key={family} label={family}>
                  {list.map((t) => (
                    <option key={t.ref_id} value={t.ref_id}>
                      {typeLabel(t)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Field>
          <Button type="button" variant="outline" disabled={!type} loading={busy} onClick={() => void add()}>
            {tr("Add to the File")}
          </Button>
        </div>
      ) : null}
      <CheckThisNumber value={no} />
      {error ? <p className="pb-1.5 text-sm text-destructive">{error}</p> : null}
    </li>
  );
}

export function ContainerPicker({
  dossierId,
  noteId,
  selected,
  onChange,
  onAddedToFile,
}: {
  dossierId: string;
  /** The note being edited: its own boxes are not "already out". */
  noteId?: string;
  selected: Box[];
  onChange: (next: Box[]) => void;
  /** The file has one more container now: whoever counts them counts again. */
  onAddedToFile?: () => void;
}) {
  const { data, error, loading, reload } = useResource(() => api.availableContainers(dossierId, noteId), [dossierId, noteId]);
  const [typing, setTyping] = React.useState("");
  const [refused, setRefused] = React.useState(false);
  const refusedId = React.useId();
  const left = useBoxLeft(() => setRefused(Boolean(typing.trim()) && !containerNumber.isContainerNumber(typing)));

  if (error) return <ErrorState message={error} />;
  const rows = data || [];
  const typed = selected.filter(isTyped);
  const kinds = new Set(rows.map((r) => r.container_type_code));
  const usual = kinds.size === 1 ? [...kinds][0] || null : null;

  const same = (box: api.AvailableContainer) => (c: Box) => !isTyped(c) && keyOf(c) === keyOf(box);
  const put = (box: api.AvailableContainer, next: Box | null) => {
    const is = same(box);
    if (!next) onChange(selected.filter((c) => !is(c)));
    else if (selected.some(is)) onChange(selected.map((c) => (is(c) ? next : c)));
    else onChange([...selected, next]);
  };

  function addTyped() {
    if (!typing.trim()) return;
    if (!containerNumber.isContainerNumber(typing)) return setRefused(true);
    const no = containerNumber.clean(typing);
    if (!typed.some((c) => containerNumber.clean(c.container_no) === no)) onChange([...selected, { container_no: no }]);
    setTyping("");
  }

  return (
    <div className="space-y-4">
      {loading ? (
        <p className="text-sm text-muted-foreground">{tr("Loading the containers of this file…")}</p>
      ) : rows.length ? (
        <ul className="divide-y rounded-md border">
          {rows.map((box) => (
            <BoxRow
              key={keyOf(box)}
              box={box}
              picked={selected.find(same(box))}
              onChange={(next) => put(box, next)}
            />
          ))}
        </ul>
      ) : (
        <Callout tone="info" title={tr("No container left on this file.")}>
          {tr("Add its containers on the operations file, or type a number below.")}
        </Callout>
      )}

      {typed.length > 0 && (
        <ul className="space-y-1">
          {typed.map((c) => (
            <TypedBox
              key={c.container_no}
              box={c}
              dossierId={dossierId}
              usual={usual}
              onAdded={(unitId) => {
                // It is one of the file's own now, and stays ticked.
                onChange(selected.map((x) => (x === c ? { dossier_container_unit_id: unitId } : x)));
                reload();
                onAddedToFile?.();
              }}
              onRemove={() => onChange(selected.filter((x) => x !== c))}
            />
          ))}
        </ul>
      )}

      <div className="flex items-end gap-2">
        <Field
          label={tr("Container Not on the File")}
          className="min-w-0 flex-1"
          about={tr("Only for a container nobody has added to the operations file. Tick the others above.")}
        >
          <Input
            value={typing}
            maxLength={40}
            className="num uppercase placeholder:normal-case"
            onChange={(e) => {
              setTyping(e.target.value);
              setRefused(false);
            }}
            onBlur={left}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              addTyped();
            }}
            placeholder="MSKU1234565"
            aria-invalid={refused || undefined}
            aria-describedby={refused ? refusedId : undefined}
          />
        </Field>
        {/* @access:open adds a container to this form's selection; nothing is written until the note is saved */}
        <Button type="button" variant="outline" disabled={!typing.trim()} onClick={addTyped}>
          {tr("Add")}
        </Button>
      </div>
      {refused ? (
        <p id={refusedId} role="alert" className="text-sm text-destructive">
          {tr(containerNumber.NOT_A_NUMBER)}
        </p>
      ) : null}
    </div>
  );
}
