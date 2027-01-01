/**
 * Who the driver asks for at a place: contact, phone, gate or landmark.
 *
 * Filled in with what was said the last time goods went there. What is changed
 * here is changed on this file alone, unless the person ticks that the client's
 * place has changed too. All of it is printed on the delivery note.
 */
import { doorPlace } from "@shared";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import type { DoorContact } from "@/lib/door-places-api";
import { tr, tv } from "@/lib/i18n";
import type { DoorContacts } from "./use-door-places";

export function DoorContactFields({ name, contacts, disabled }: { name: string; contacts: DoorContacts; disabled?: boolean }) {
  const { contact, forClient } = contacts.of(name);
  const kept = contacts.keptOf(name);
  const set = (k: keyof DoorContact, v: string) => contacts.edit(name, { contact: { ...contact, [k]: v } });
  const asks = doorPlace.hasContact(kept) && !doorPlace.sameContact(kept, contact);
  return (
    <div role="group" aria-label={tv("For the driver at {{place}}", { place: name })} className="mt-2 space-y-3 rounded-lg border bg-muted/30 p-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(12rem,100%),1fr))] gap-3">
        <Field label={tr("Contact")} about={tr("Who the driver asks for there. It is printed on the delivery note and filled in again next time.")}>
          <Input autoComplete="off" disabled={disabled} value={contact.contact_name || ""} maxLength={doorPlace.CONTACT_MAX.contact_name} onChange={(e) => set("contact_name", e.target.value)} />
        </Field>
        <Field label={tr("Phone")}>
          <Input type="tel" autoComplete="off" disabled={disabled} value={contact.contact_phone || ""} maxLength={doorPlace.CONTACT_MAX.contact_phone} onChange={(e) => set("contact_phone", e.target.value)} />
        </Field>
        <Field label={tr("Gate or Landmark")} className="col-span-full">
          <Input autoComplete="off" disabled={disabled} value={contact.gate_note || ""} maxLength={doorPlace.CONTACT_MAX.gate_note} onChange={(e) => set("gate_note", e.target.value)} placeholder={tr("e.g. blue gate, behind the market")} />
        </Field>
      </div>
      {asks ? (
        <Checkbox
          checked={forClient}
          disabled={disabled}
          onCheckedChange={(c: boolean) => contacts.edit(name, { forClient: c === true })}
          label={tr("Also change it for this client's next files")}
        />
      ) : null}
    </div>
  );
}
