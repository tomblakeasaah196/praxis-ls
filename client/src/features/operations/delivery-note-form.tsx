/**
 * Create / edit a delivery note.
 *
 * ── THE NOTE IS DERIVED FROM ITS FILE ───────────────────────────────────────
 * The form asks for the operations file and derives the rest: the consignee,
 * the address, the gate contact, the date and the cargo all fill from it. And it
 * takes its SHAPE from what the file moves: containers for a service that moves
 * containers, packages (description, count, weight, marks) for one that does
 * not, and neither for a service that hands nothing over.
 */
import * as React from "react";
import { localName, tr, tv } from "@/lib/i18n";
import { AmountInput } from "@/components/amount-input";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { doorPlace } from "@shared";
import { DoorPicker } from "@/components/operations/door-picker";
import { useKnownDoors } from "@/components/operations/use-door-places";
import type { Door } from "@/lib/door-places-api";
import { StockItemSelect } from "@/components/record-select";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { XIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { dateFmt, num } from "@/lib/format";
import * as api from "@/lib/operations-api";
import { errMsg } from "@/lib/use-resource";
import { pickedOf, type Picked } from "@/lib/picked";
import { Fact } from "./components";
import { ContainerPicker } from "./container-picker";
import { becomesNextVersion, boxCount, deliveryNotePatch, pickedContainers } from "./delivery-note-model";
import { noteCorrectionEffect } from "./paper-words";
import { DeliveryProgressPanel } from "./delivery-progress";
import { routeLabel } from "./shared";
import { SuggestedMark } from "./suggested-mark";
import { useDeliveryProgress } from "./use-delivery-progress";

type GoodsLine = {
  stock: Picked;
  label: string;
  qty: string;
  gross_weight_kg: string;
  marks: string;
};
const blankGoods = (): GoodsLine => ({ stock: null, label: "", qty: "1", gross_weight_kg: "", marks: "" });
/** The lines the form opens with: what is there, or one empty line to type in. */
const goodsFrom = (lines: api.DeliveryNoteLine[] | undefined): GoodsLine[] =>
  lines?.length
    ? lines.map((l) => ({
        stock: pickedOf(l.inventory_item_id, l.stock_item_name || l.label),
        label: l.label || "",
        qty: String(l.qty ?? 1),
        gross_weight_kg: l.gross_weight_kg == null ? "" : String(l.gross_weight_kg),
        marks: l.marks || "",
      }))
    : [blankGoods()];

/** What the file says about itself, shown back rather than asked for. */
function FileFacts({ file }: { file: api.PrefillFile }) {
  const arrival = file.ata || file.eta;
  return (
    <div className="rounded-lg border bg-muted/20 p-3">
      <div className="mb-2 flex items-center gap-1.5">
        <h3 className="min-w-0 truncate text-sm font-medium text-foreground">{file.title || file.ref}</h3>
        <InfoHint label={tr("About the operations file")}>
          {tr("From the operations file. Change it there and every document follows.")}
        </InfoHint>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <Fact label={tr("Issued By")} value={file.entity_name} />
        <Fact label={tr("Client")} value={file.client_name} />
        <Fact label={tr("Service")} value={localName(file.service_name_en, file.service_name_fr)} />
        <Fact label={file.bl_mawb ? tr("B/L or AWB") : tr("Vessel / Flight")} value={file.bl_mawb || file.vessel_flight} />
        <Fact label={tr("Route")} value={routeLabel(file)} />
        <Fact label={tr("Arrival")} value={arrival ? dateFmt(arrival) : null} />
      </dl>
    </div>
  );
}

/** One line of goods: a labelled card on a phone, a row of fields on a desk. */
function GoodsRow({
  line,
  index,
  packages,
  onChange,
  onRemove,
}: {
  line: GoodsLine;
  index: number;
  /** The goods travel as packages, so the weight and the marks are what the client checks. */
  packages: boolean;
  onChange: (patch: Partial<GoodsLine>) => void;
  onRemove?: () => void;
}) {
  return (
    <li className="space-y-3 rounded-lg border p-3">
      <div className="flex items-start gap-2">
        <Field label={tr("Description")} className="min-w-0 flex-1">
          <Input
            value={line.label}
            onChange={(e) => onChange({ label: e.target.value })}
            placeholder={tr("e.g. 2 pallets of spare parts")}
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
        <Field label={tr("Quantity")}>
          <AmountInput className="num text-right" value={line.qty} onChange={(v) => onChange({ qty: v })} />
        </Field>
        {packages && (
          <>
            {/* @prose:keep a unit's symbol is written in lower case */}
            <Field label={tr("Weight (kg)")}>
              <AmountInput
                className="num text-right"
                value={line.gross_weight_kg}
                onChange={(v) => onChange({ gross_weight_kg: v })}
              />
            </Field>
            <Field label={tr("Marks & Numbers")} className="col-span-2">
              <Input value={line.marks} maxLength={200} onChange={(e) => onChange({ marks: e.target.value })} />
            </Field>
          </>
        )}
        <Field
          label={tr("Stock Item")}
          about={tr("Only for goods that leave one of our warehouses.")}
          className={packages ? "col-span-2 sm:col-span-4" : "sm:col-span-3"}
        >
          <StockItemSelect
            value={line.stock}
            placeholder={tr("Not from stock")}
            onChange={(stock) => onChange({ stock, ...(stock && { label: stock.name }) })}
            clearable
          />
        </Field>
      </div>
    </li>
  );
}

export function DeliveryForm({
  note,
  dossierId,
  unlock,
  onClose,
  onSaved,
}: {
  note?: api.DeliveryNote;
  /** Why an approved or signed note is corrected: saving opens it again and changes it, in one move. */
  unlock?: string;
  /** The file a new note is for, when it is started from that file. */
  dossierId?: string;
  onClose: () => void;
  onSaved: (saved: api.DeliveryNote) => void;
}) {
  /** What the picked file says, and whether it moves containers, packages or nothing. */
  const [file, setFile] = React.useState<api.PrefillFile | null>(null);
  /** Taken from the file's client, so right most of the time and worth a look. */
  const [suggested, setSuggested] = React.useState<Set<string>>(new Set());

  const [f, setF] = React.useState({
    entity_id: note?.entity_id || "",
    dossier_id: note?.dossier_id || "",
    consignee: note?.consignee || "",
    city_zone: note?.city_zone || "",
    contact_person: note?.contact_person || "",
    address: note?.address || "",
    phone: note?.phone || "",
    gate_note: note?.gate_note || "",
    delivery_date: note?.delivery_date || "",
  });
  const set = (k: keyof typeof f, v: string) => {
    setF((s) => ({ ...s, [k]: v }));
    setSuggested((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : s));
  };

  /** The place, its address, and who is known there. Nobody known leaves what was written. */
  const { known } = useKnownDoors({ dossierId: f.dossier_id || null });
  function pickDoor(door: Door) {
    const at = known.file_contacts[door.key] || known.places.find((p) => p.key === door.key)?.contact;
    const there = doorPlace.hasContact(at) ? doorPlace.contactOf(at) : null;
    setF((s) => ({
      ...s,
      city_zone: door.name,
      address: door.point?.formatted || door.name,
      ...(there ? { contact_person: there.contact_name || "", phone: there.contact_phone || "", gate_note: there.gate_note || "" } : {}),
    }));
    if (there) setSuggested((s) => new Set([...s].filter((x) => x !== "contact_person" && x !== "phone")));
  }

  const [lines, setLines] = React.useState<GoodsLine[]>(() => goodsFrom(note?.lines));
  const [containers, setContainers] = React.useState<api.DeliveryNoteContainer[]>(() => pickedContainers(note));

  /** What the file has already sent: needed here, while the boxes are being
   *  chosen, or the same container goes out twice. */
  const { data: progress, reload: countAgain } = useDeliveryProgress(f.dossier_id);

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  /**
   * Picking the file fills the form. A second pick REPLACES everything rather
   * than filling only the empty boxes: the first file's consignee and address
   * left on a note that now points elsewhere is how goods go to the wrong place,
   * and it cannot be seen, because the boxes look filled.
   */
  async function pickFile(id: string) {
    setFile(null);
    setSuggested(new Set());
    setF({
      entity_id: "",
      dossier_id: id,
      consignee: "",
      city_zone: "",
      contact_person: "",
      address: "",
      phone: "",
      gate_note: "",
      delivery_date: "",
    });
    setLines([blankGoods()]);
    setContainers([]);
    if (!id) return;
    try {
      const { body, inferred, file: facts } = await api.deliveryNotePrefill(id);
      setFile(facts);
      setSuggested(new Set(inferred));
      setF({
        dossier_id: id,
        entity_id: body.entity_id || "",
        consignee: body.consignee || "",
        city_zone: body.city_zone || "",
        address: body.address || "",
        contact_person: body.contact_person || "",
        phone: body.phone || "",
        gate_note: body.gate_note || "",
        delivery_date: body.delivery_date || "",
      });
      setLines(goodsFrom(body.lines));
      // A box another note already carries is offered by the picker and never
      // ticked here: sending it twice has to be somebody's decision.
      const free = ((body.containers || []) as (api.DeliveryNoteContainer & { already_on?: string[] })[]).filter(
        (c) => !c.already_on?.length,
      );
      setContainers(pickedContainers({ containers: free } as api.DeliveryNote));
    } catch (e) {
      setError(errMsg(e));
    }
  }

  // Once, as the form opens: the file it was started from is already chosen.
  React.useEffect(() => {
    if (!note && dossierId) void pickFile(dossierId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* A note that exists loads its file for what it says, never to fill the form
     again: somebody may have corrected those values on purpose. */
  const fileId = note?.dossier_id;
  React.useEffect(() => {
    if (!fileId) return;
    let live = true;
    api
      .deliveryNotePrefill(fileId)
      .then((r) => live && setFile(r.file))
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, [fileId]);

  const setLine = (i: number, patch: Partial<GoodsLine>) =>
    setLines((s) => s.map((l, at) => (at === i ? { ...l, ...patch } : l)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const goods = lines
        .filter((l) => l.stock || l.label.trim())
        .map((l) => ({
          inventory_item_id: l.stock?.id ?? null,
          label: l.label.trim(),
          qty: Number(l.qty) || 1,
          // An empty box is absent, not zero: "0 kg" is a claim about the goods.
          gross_weight_kg: l.gross_weight_kg.trim() ? Number(l.gross_weight_kg) : null,
          marks: l.marks.trim() || null,
        }));
      const body: api.DeliveryNoteInput = {
        entity_id: f.entity_id || undefined,
        dossier_id: f.dossier_id || undefined,
        consignee: f.consignee.trim() || undefined,
        city_zone: f.city_zone || undefined,
        contact_person: f.contact_person.trim() || undefined,
        address: f.address.trim() || undefined,
        phone: f.phone.trim() || undefined,
        gate_note: f.gate_note.trim() || undefined,
        delivery_date: f.delivery_date || undefined,
        lines: goods.length ? goods : undefined,
        containers,
      };
      const changes = note ? deliveryNotePatch(note, body) : body;
      onSaved(
        !note
          ? await api.createDeliveryNote(changes)
          : unlock && becomesNextVersion(note)
            ? await api.correctDeliveryNote(note.delivery_note_id, { ...changes, reason: unlock })
            : await api.updateDeliveryNote(note.delivery_note_id, { ...changes, unlock_reason: unlock }),
      );
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const withContainers = file?.captures_containers === true;
  const withGoods = !file || file.captures_cargo || file.captures_containers;

  return (
    <Dialog
      open
      onClose={onClose}
      title={!note ? tr("New Delivery Note") : note.ref ? tv("Edit {{ref}}", { ref: note.ref }) : tr("Edit Delivery Note")}
      size="lg"
    >
      <form onSubmit={submit} className="space-y-5">
        {unlock ? (
          <Callout tone="warn" title={tr("Nothing changes until you save your correction.")}>
            {note ? noteCorrectionEffect(note) : null}
          </Callout>
        ) : null}

            {/* The file first and alone: everything below is derived from it. */}
            <OperationsFilePicker
              label={tr("Operations File")}
              path="/operations?open=true"
              required
              value={f.dossier_id || null}
              disabled={!!note}
              onSelect={(picked) => void pickFile(picked.dossier_id)}
              onClear={note ? undefined : () => void pickFile("")}
            />
            {file && <FileFacts file={file} />}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label={<SuggestedMark on={suggested.has("consignee")}>{tr("Consignee")}</SuggestedMark>}
              about={tr("Who receives the goods. It is the client of the file unless you change it.")}
              aboutLabel={tr("About the consignee")}
            >
              <Input value={f.consignee} maxLength={200} onChange={(e) => set("consignee", e.target.value)} />
            </Field>
          <Field label={tr("Planned Date")} about={tr("When the goods should arrive. The real date is recorded when the client signs.")}>
            <DateField value={f.delivery_date} onChange={(v) => set("delivery_date", v)} />
          </Field>
          <Field
            label={tr("Place of Delivery")}
            about={tr("This client's places come first. The address and the driver's details below are filled from the place you choose.")}
          >
            <DoorPicker
              value={f.city_zone || null}
              label={tr("Place of Delivery")}
              dossierId={f.dossier_id || null}
              onSelect={pickDoor}
              onClear={() => set("city_zone", "")}
            />
          </Field>
          <Field label={tr("Delivery Address")}>
            <Input
              value={f.address}
              maxLength={500}
              onChange={(e) => set("address", e.target.value)}
              placeholder={tr("e.g. Zone Industrielle, Rue 4321, Douala")}
            />
          </Field>
          <Field label={<SuggestedMark on={suggested.has("contact_person")}>{tr("Contact")}</SuggestedMark>}>
            <Input autoComplete="on" name="contact_name" value={f.contact_person} maxLength={120} onChange={(e) => set("contact_person", e.target.value)} />
          </Field>
          <Field label={<SuggestedMark on={suggested.has("phone")}>{tr("Phone")}</SuggestedMark>}>
            <Input
              type="tel"
              value={f.phone}
              maxLength={60}
              onChange={(e) => set("phone", e.target.value)}
              placeholder="+237 6 99 00 11 22"
            />
          </Field>
          <Field label={tr("Gate or Landmark")} about={tr("What the driver looks for when the address is not enough. It is printed on the note.")}>
            <Input
              value={f.gate_note}
              maxLength={200}
              onChange={(e) => set("gate_note", e.target.value)}
              placeholder={tr("e.g. blue gate, behind the market")}
            />
          </Field>
        </div>

            <DeliveryProgressPanel progress={progress} highlightNoteRef={note?.ref || null} />

            {/* Only where there are containers to list: a shipment in the hold
                of an aeroplane is not asked for a container number. */}
            {withContainers && (
              <Panel
                title={tr("Containers")}
                titleAs="h3"
                about={tr("Tick the containers this note hands over. Their number, seal and type are copied onto it, so a later change to the file never alters what the client signed for.")}
                action={<Pill tone="mute">{tv("On this note: {{n}}", { n: num(boxCount(containers)) })}</Pill>}
              >
                <ContainerPicker
                  key={f.dossier_id}
                  dossierId={f.dossier_id}
                  noteId={note?.delivery_note_id}
                  selected={containers}
                  onChange={setContainers}
                  onAddedToFile={countAgain}
                />
              </Panel>
            )}

            {withGoods ? (
              <Panel
                title={withContainers ? tr("Other Cargo") : tr("Cargo")}
                titleAs="h3"
                about={
                  withContainers
                    ? tr("Anything that travels beside the containers.")
                    : tr("What is handed over: its description, the quantity, the weight and the marks.")
                }
                action={
                  <Button type="button" size="sm" variant="outline" onClick={() => setLines((s) => [...s, blankGoods()])}>
                    {tr("Add Line")}
                  </Button>
                }
              >
                <ul className="space-y-3">
                  {lines.map((l, i) => (
                    <GoodsRow
                      key={i}
                      line={l}
                      index={i}
                      packages={!withContainers}
                      onChange={(patch) => setLine(i, patch)}
                      onRemove={lines.length > 1 ? () => setLines((s) => s.filter((_, at) => at !== i)) : undefined}
                    />
                  ))}
                </ul>
              </Panel>
            ) : (
              <Callout tone="info" title={tr("No goods to list.")}>
                {tr("This service does not move goods. The note still records who received what, and when.")}
              </Callout>
            )}

        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={!f.dossier_id || busy}
          onCancel={onClose}
          saveLabel={note ? tr("Save Changes") : tr("Save Draft")}
        />
      </form>
    </Dialog>
  );
}
