/**
 * Adding one of the company's own reference documents, and changing it.
 *
 * What it is comes first (its name, topic and region), then its files: each PDF
 * says its language, which the app reads from the file's own words, and where it
 * comes from, without which it is not published. What is typed is kept when the
 * box is left. Everyone in the company reads it from Publish, and a new edition
 * takes the old one's place at once.
 */
import * as React from "react";
import { countries, reference as rules } from "@shared";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { fileSizeFmt, todayISO } from "@/lib/format";
import { errMsg, useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { useUpload } from "@/lib/use-upload";
import {
  editionName,
  nameOf,
  referenceApi,
  regionName,
  topicName,
  waits,
  working,
  type ReferenceDetails,
  type ReferenceDocument,
  type ReferenceFile,
  type ReferenceLanguage,
  type ReferenceMissing,
} from "@/lib/reference-api";
import { nextWeek, readingAsksApi } from "@/lib/reading-asks-api";
import { countryName } from "@/lib/names";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { reportFailure } from "@/lib/fault-capture";
import { ScanNote } from "./scan";

const MB = 1024 * 1024;
const MAX_MB = Math.round(rules.MAX_BYTES / MB);
/** How often a file whose words are being read is asked about. */
const ASK_EVERY_MS = 2500;
/** And one whose pages are, which takes minutes. */
const SCAN_EVERY_MS = 8000;

const topicOptions = () => rules.TOPICS.map((t) => ({ value: t.key, label: topicName(t.key) }));
const regionOptions = () => [
  ...rules.BLOCS.map((b) => ({ value: b.code, label: regionName(b.code), group: tr("Regions") })),
  ...countries.COUNTRIES.map((c) => ({ value: c.code, label: countryName(c.code), group: tr("Countries") })).sort((a, b) => a.label.localeCompare(b.label)),
];

const needs = (m: ReferenceMissing): string =>
  ({
    file: tr("A PDF file"),
    reading: tr("The words of a file, which are still being read"),
    locked: tr("A copy of the file that opens without a password"),
    language: tr("The language of each file"),
    source: tr("Where each file comes from"),
    both_alone: tr("One file only, as the first one holds both languages"),
    twice: tr("A different language for each file"),
    // Asked of the included ones only, by whoever keeps those.
    label: tr("The edition of the text"), // @prose:keep an entry of a list of what is needed, not a label
    text_date: tr("The date of the text"),
    right: "",
    permission: "",
  })[m];

const wordsOf = ({ words_state: state, scan }: ReferenceFile): { label: string; tone: Tone } =>
  scan?.state === "reading" ? { label: tr("Making It Searchable"), tone: "blue" } : ({
    reading: { label: tr("Reading Its Words"), tone: "blue" as const },
    ready: { label: tr("Words Read"), tone: "ok" as const },
    scan: { label: tr("Scan"), tone: "warn" as const },
    locked: { label: tr("Needs a Password"), tone: "bad" as const },
    failed: { label: tr("Words Not Read"), tone: "bad" as const },
  })[state];

/** Its name in one language or both, its topic and its region. The files come next. */
export function AddReferenceDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (d: ReferenceDocument) => void }) {
  const toast = useToast();
  const [v, setV] = React.useState<ReferenceDetails>({ title_en: "", title_fr: "", topic: "", region: "" });
  const [busy, setBusy] = React.useState(false);
  const ready = Boolean((v.title_en?.trim() || v.title_fr?.trim()) && v.topic && v.region);
  const add = async () => {
    setBusy(true);
    try {
      onAdded(await referenceApi.create(v));
    } catch (e) {
      toast.error(errMsg(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Add a Document")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>{tr("Cancel")}</Button>
          <Button onClick={() => void add()} loading={busy} disabled={!ready}>{tr("Continue")}</Button>
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Name in English")} about={tr("One language is enough. Write the text's own name, as it is printed.")}>
          <Input value={v.title_en || ""} maxLength={200} onChange={(e) => setV({ ...v, title_en: e.target.value })} />
        </Field>
        <Field label={tr("Name in French")}>
          <Input value={v.title_fr || ""} maxLength={200} onChange={(e) => setV({ ...v, title_fr: e.target.value })} />
        </Field>
        <Field label={tr("Topic")}>
          <Select value={v.topic} placeholder={tr("Choose a Topic")} options={topicOptions()} onValueChange={(topic) => setV({ ...v, topic })} />
        </Field>
        <Field label={tr("Region")}>
          <Select value={v.region} placeholder={tr("Choose a Region")} options={regionOptions()} onValueChange={(region) => setV({ ...v, region })} />
        </Field>
      </div>
    </Dialog>
  );
}

/** A box that keeps what was typed when it is left. */
function KeptInput({ value, onKeep, ...rest }: { value: string | null; onKeep: (v: string) => void } & Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "onBlur">) {
  const [text, setText] = React.useState(value || "");
  React.useEffect(() => setText(value || ""), [value]);
  return <Input {...rest} data-saved-in-place value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() !== (value || "") && onKeep(text)} />;
}

function FileCard({ file: f, notYet, onChange, onReadAgain, onScan, onRemove }: {
  file: ReferenceFile;
  /** Added to what people already read: they get it at the next Publish. */
  notYet: boolean;
  onChange: (facts: Parameters<typeof referenceApi.changeFile>[1]) => void;
  onReadAgain: () => void;
  onScan: (on: boolean) => void;
  onRemove: () => void;
}) {
  const canAdd = useCan("MOD-64")("create");
  const words = wordsOf(f);
  const found = f.language && f.language === f.language_found;
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{f.file_name}</p>
          <p className="text-xs text-muted-foreground">
            {[f.pages ? tn(f.pages, "{{n}} page", "{{n}} pages") : "", fileSizeFmt(f.bytes), found ? tr("language found in the text") : ""].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          {notYet && <Pill tone="warn"><span>{tr("Not Published")}</span></Pill>}
          <Pill tone={words.tone}><span>{words.label}</span></Pill>
        </div>
      </div>
      <ScanNote file={f} onSet={onScan} />
      {!f.language && (f.words_state === "scan" || f.words_state === "ready") && (
        <p className="text-xs text-muted-foreground">
          {f.scan?.state === "reading" ? tr("Its language is found as its first pages are read. You can also choose it now.") : tr("Its language could not be told from its words. Choose it.")}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Language")} about={tr("Read from the file's own words. Correct it if it is wrong.")}>
          <Select
            value={f.language || ""}
            disabled={f.words_state === "reading"}
            placeholder={f.words_state === "reading" ? tr("Being Read") : tr("Choose the Language")}
            options={[
              { value: "fr", label: tr("French") },
              { value: "en", label: tr("English") },
              { value: "both", label: tr("Both in This File") },
            ]}
            onValueChange={(l) => onChange({ language: l as ReferenceLanguage })}
          />
        </Field>
        <Field label={tr("Source")} about={tr("Who published it: a ministry, a gazette, an organisation, or your own company. Readers see it.")}>
          <KeptInput value={f.source_name} maxLength={200} onKeep={(t) => onChange({ source_name: t })} />
        </Field>
        <Field label={tr("Link to the Source")}>
          <KeptInput value={f.source_url} maxLength={500} type="url" inputMode="url" placeholder="https://" onKeep={(t) => onChange({ source_url: t })} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        {(f.words_state === "failed" || f.words_state === "reading") && (
          <Button size="sm" variant="outline" onClick={onReadAgain}>{tr("Read Its Words Again")}</Button>
        )}
        {canAdd && <Button size="sm" variant="ghost" onClick={onRemove}>{tr("Remove File")}</Button>}
      </div>
    </div>
  );
}

/** One of the company's own documents, open to change. */
export function EditReferenceDialog({ first, onClose, onPublished }: { first: ReferenceDocument; onClose: () => void; onPublished: () => void }) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [doc, setDoc] = React.useState(first);
  const [publishing, setPublishing] = React.useState(false);
  const ed = working(doc);
  // Whoever had to read the edition it replaces is asked again only if this is ticked (Ask to Read).
  const [again, setAgain] = React.useState(false);
  const [againBy, setAgainBy] = React.useState(nextWeek);
  const asked = useResource(async () => (first.edition ? readingAsksApi.count(first.document_id) : { people: 0 }), [first.document_id], { fresh: true });
  const hadToRead = asked.data?.people ?? 0;
  const reading = Boolean(ed?.files.some((f) => f.words_state === "reading"));
  const scanning = Boolean(ed?.files.some((f) => f.scan?.state === "reading"));

  /** Send a change and show the document as the server now has it. */
  const keep = async (send: Promise<ReferenceDocument>) => {
    try {
      setDoc(await send);
    } catch (e) {
      toast.error(errMsg(e));
      setDoc((d) => ({ ...d }));
    }
  };

  const id = first.document_id;
  React.useEffect(() => {
    if (!reading && !scanning) return;
    const t = setInterval(() => {
      referenceApi.get("own", id).then(setDoc).catch((e) => reportFailure(e, { where: "learning words" })); // asked again in a moment
    }, reading ? ASK_EVERY_MS : SCAN_EVERY_MS);
    return () => clearInterval(t);
  }, [reading, scanning, id]);

  const upload = useUpload<ReferenceDocument>({
    multiple: true,
    maxBytes: rules.MAX_BYTES,
    send: async (file, ctx) => {
      if (!ed) throw new Error(tr("There is no edition to add this file to."));
      const next = await referenceApi.upload(ed.edition_id, file, ctx);
      setDoc(next);
      return next;
    },
  });
  // A file that has arrived is among the cards; only what is on its way, or failed, stays in the list.
  const onTheWay = upload.items.filter((it) => it.state !== "success");

  if (!ed) return null;
  /** Said at once, not sent and refused: only PDFs are read here. */
  const pick = (files: FileList | null) => {
    const all = Array.from(files ?? []);
    const pdfs = all.filter((f) => /\.pdf$/i.test(f.name));
    if (pdfs.length < all.length) toast.error(tr("Only PDF files can be added."));
    void upload.pick(pdfs);
  };
  const missing = rules.missing(ed);
  const replaces = Boolean(doc.draft && doc.edition);

  const publish = async () => {
    setPublishing(true);
    try {
      await referenceApi.publish(ed.edition_id, replaces && hadToRead && again ? againBy : null);
      toast.success(replaces ? tr("Published. Everyone now reads the new edition.") : tr("Published. Everyone in the company can read it."));
      onPublished();
    } catch (e) {
      toast.error(errMsg(e));
      setPublishing(false);
    }
  };
  const removeFile = async (f: ReferenceFile) => {
    const ok = await confirm({
      title: tr("Remove this file?"),
      body: (
        <div className="space-y-2">
          <p>{f.file_name}</p>
          <p>{f.live && ed.state === "published" ? tr("People stop reading it at once. The file is deleted.") : tr("The file is deleted.")}</p>
        </div>
      ),
      confirmLabel: tr("Remove File"),
      destructive: true,
    });
    if (ok) await keep(referenceApi.removeFile(f.file_id));
  };

  return (
    <Dialog
      open
      onClose={() => !upload.busy && !publishing && onClose()}
      dirty={upload.busy || publishing ? false : undefined}
      placement="right"
      size="lg"
      title={replaces ? tv("{{name}}: New Edition", { name: nameOf(doc) }) : nameOf(doc)}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={upload.busy || publishing}>{tr("Close")}</Button>
          {waits(doc) && (
            <Button onClick={() => void publish()} loading={publishing} disabled={missing.length > 0 || upload.busy}>
              {replaces ? tr("Publish and Replace") : tr("Publish")}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Name in English")}>
            <KeptInput value={doc.title_en} maxLength={200} onKeep={(t) => void keep(referenceApi.change(id, { title_en: t, title_fr: doc.title_fr }))} />
          </Field>
          <Field label={tr("Name in French")}>
            <KeptInput value={doc.title_fr} maxLength={200} onKeep={(t) => void keep(referenceApi.change(id, { title_en: doc.title_en, title_fr: t }))} />
          </Field>
          <Field label={tr("Topic")}>
            <Select value={doc.topic} options={topicOptions()} onValueChange={(topic) => void keep(referenceApi.change(id, { topic }))} />
          </Field>
          <Field label={tr("Region")}>
            <Select value={doc.region} options={regionOptions()} onValueChange={(region) => void keep(referenceApi.change(id, { region }))} />
          </Field>
          <Field label={trc("Edition", "document")} about={tr("As the text calls itself: 2026, Revised 2017, Law 92/007. A year alone reads as 2026 Edition.")}>
            <KeptInput value={ed.label} maxLength={60} onKeep={(t) => void keep(referenceApi.changeEdition(ed.edition_id, { label: t }))} />
          </Field>
          <Field label={tr("Date of the Text")} about={tr("The day it was signed or published, as printed on it.")}>
            <DateField
              value={ed.text_date || ""}
              onChange={(iso) => iso && iso !== ed.text_date && void keep(referenceApi.changeEdition(ed.edition_id, { text_date: iso }))}
            />
          </Field>
        </div>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{tr("French and English")}</h3>
          {ed.files.map((f) => (
            <FileCard
              key={f.file_id}
              file={f}
              notYet={!f.live && ed.state === "published"}
              onChange={(facts) => void keep(referenceApi.changeFile(f.file_id, facts))}
              onReadAgain={() => void keep(referenceApi.readAgain(f.file_id))}
              onScan={(on) => void keep(referenceApi.setScan(f.file_id, on))}
              onRemove={() => void removeFile(f)}
            />
          ))}
          <FilePicker
            label={ed.files.length ? tr("Add the Other Language, or a Better Copy") : tr("Drop the PDF Here")}
            hint={tv("PDF, {{n}} MB at most", { n: MAX_MB })}
            accept=".pdf,application/pdf"
            multiple
            disabled={upload.busy || publishing}
            onPick={pick}
          />
          <UploadList items={onTheWay} onRemove={upload.remove} onRetry={upload.retry} />
        </section>

        {waits(doc) && missing.length > 0 && (
          <Callout tone="info" title={tr("Before Publishing")}>
            <ul className="list-disc space-y-0.5 pl-4">
              {missing.map((m) => (
                <li key={m}>{needs(m)}</li>
              ))}
            </ul>
          </Callout>
        )}
        {replaces && missing.length === 0 && (
          <Callout tone="warn">
            {editionName(doc.edition)
              ? tv("Publishing replaces {{edition}} for everyone at once. It stays under Earlier Editions.", { edition: editionName(doc.edition) })
              : tr("Publishing replaces the edition people read now. It stays under Earlier Editions.")}
          </Callout>
        )}
        {replaces && hadToRead > 0 && (
          <div className="space-y-3 rounded-lg border px-3 py-3">
            <Checkbox
              checked={again}
              onCheckedChange={setAgain}
              label={tn(hadToRead, "Ask {{n}} person who had to read it to read the new edition", "Ask the {{n}} people who had to read it to read the new edition")}
            />
            {again && (
              <Field label={tr("To Read By")}>
                <DateField value={againBy} onChange={(iso) => iso && setAgainBy(iso)} min={todayISO()} />
              </Field>
            )}
          </div>
        )}
        {doc.moved_from_doc_id && waits(doc) && (
          <Callout tone="info">{tr("When you publish, the document it came from goes to the Trash, where it waits 30 days.")}</Callout>
        )}
      </div>
      {confirmDialog}
    </Dialog>
  );
}
