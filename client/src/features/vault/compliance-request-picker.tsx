/**
 * What is asked for in Request Documents: every document type this client or
 * supplier can be asked for (the ones in question first, each with where it
 * stands), "Other", described, and the day they are wanted by.
 */
import * as React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { dateFmt, todayISO } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { documentTypeName } from "@/lib/names";
import { serverWords } from "@/lib/server-words";
import type { RequestableDocument } from "@/lib/compliance-api";
import type { Asked } from "./use-asked";

/** Past this many types the list gets a search box. */
const MANY = 8;

/** Where one type stands: what is wrong with it, asked for already, or held. */
function Standing({ d }: { d: RequestableDocument }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {d.problem ? <Pill tone="warn">{serverWords(d.problem)}</Pill> : null}
      {d.requested ? <Pill tone="blue">{tr("Already requested")}</Pill> : null}
      {d.on_file && !d.problem ? (
        <Pill tone={d.on_file.verified ? "ok" : "mute"}>
          {d.on_file.until ? tv("On file · valid until {{date}}", { date: dateFmt(d.on_file.until) }) : tr("On file")}
        </Pill>
      ) : null}
    </span>
  );
}

export function DocumentPicker({ documents, asked, errors }: { documents: RequestableDocument[]; asked: Asked; errors: Record<string, string> }) {
  const id = React.useId();
  const [q, setQ] = React.useState("");
  const words = q.trim().toLowerCase();
  // What is ticked stays in sight while something else is searched for.
  const shown = documents.filter(
    (d) => !words || asked.picked.has(d.document_type_id) || `${documentTypeName(d.name)} ${d.name}`.toLowerCase().includes(words),
  );
  return (
    <>
      <fieldset className="space-y-2" data-invalid={errors.document_type_ids ? "" : undefined}>
        <legend className="mb-1.5 text-sm font-medium text-foreground">{tr("Documents")}</legend>
        {documents.length > MANY ? (
          <Input
            type="search"
            aria-label={tr("Find a Document Type")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr("RCCM, taxpayer card, attestation…")}
          />
        ) : null}
        <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {shown.map((d) => (
            <li key={d.document_type_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <Checkbox
                checked={asked.picked.has(d.document_type_id)}
                onCheckedChange={(on) => asked.toggle(d.document_type_id, on)}
                label={documentTypeName(d.name)}
              />
              <Standing d={d} />
            </li>
          ))}
          {!shown.length ? <li className="px-3 py-4 text-sm text-muted-foreground">{tr("No document type matches.")}</li> : null}
        </ul>
        <Checkbox
          checked={asked.describing}
          onCheckedChange={asked.setDescribing}
          label={tr("Other: describe it")}
          hint={tr("A document with no type yet. It is filed under Other when you accept it.")}
        />
        {errors.document_type_ids ? <p className="text-xs text-destructive">{tr("Pick at least one document.")}</p> : null}
      </fieldset>
      {asked.describing ? (
        <Field label={tr("What You Need")} htmlFor={`${id}-other`} required error={errors.others}>
          <Input
            id={`${id}-other`}
            value={asked.described}
            maxLength={200}
            onChange={(e) => asked.setDescribed(e.target.value)}
            placeholder={tr("Lease of the warehouse")}
          />
        </Field>
      ) : null}
      <Field label={tr("Due by (Optional)")} htmlFor={`${id}-due`} error={errors.due_on}>
        <DateField id={`${id}-due`} value={asked.dueOn} onChange={asked.setDueOn} min={todayISO()} />
      </Field>
    </>
  );
}
