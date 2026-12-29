/**
 * Learning: the official texts every company reads in its own app,
 * under Library, Learning (doc/DOCUMENT_LIBRARY.md §12).
 *
 * One document is one text, in French, in English or in both. It is added as a
 * draft, given its files, and published to every company at once. A new edition
 * is prepared beside the one people read and takes its place at Publish; the old
 * one stays under Earlier Editions, marked replaced.
 *
 * What is typed is kept when the box is left, so there is nothing to save. What
 * still stands before Publish is worked out by the server and listed here in
 * words; Publish is refused there too.
 */
import { useCallback, useEffect, useState } from "react";
import { BookOpenText, CopyPlus, EyeOff, RefreshCw, Search, Trash2 } from "lucide-react";
import {
  can,
  referenceLibrary,
  type ReferenceDetails,
  type ReferenceDocument,
  type ReferenceFile,
  type ReferenceFileFacts,
  type ReferenceLanguage,
  type ReferenceShelf,
} from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { useUpload } from "@/lib/use-upload";
import { fuzzyMatches } from "@/lib/fuzzy-match";
import { LANGUAGE_LABEL, MAKING_SEARCHABLE, NEEDS, STATES, WORDS, editionName, languagesOf, nameOf, publishable, size, stateOf, working, type ReferenceState } from "@/lib/reference";
import { Button, ConfirmModal, Empty, Field, Loading, Modal, PageHeader, Pill } from "@/components/ui";
import { Callout, Segmented } from "@/components/blocks";
import { FilePicker, UploadList } from "@/components/ui/file-upload";
import { Select } from "@/components/ui/select";
import { DateField } from "@/components/DateField";
import { useToast } from "@/components/Toast";
import { ReferenceScan } from "./ReferenceScan";

const MB = 1024 * 1024;
/** How often a file whose words are being read is asked about. */
const ASK_EVERY_MS = 2500;
/** And one whose pages are, which takes minutes. */
const SCAN_EVERY_MS = 8000;

/** The day this many days from now, as the server reads one. */
function isoDay(n: number): string {
  const d = new Date(Date.now() + n * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const FILTERS: ReadonlyArray<readonly ["all" | ReferenceState, string]> = [
  ["all", "All"],
  ["published", "Published"],
  ["changes", "Changes Not Published"],
  ["draft", "Draft"],
];

type Shelf = Pick<ReferenceShelf, "topics" | "regions" | "max_bytes">;
type Asking = { what: "unpublish" | "remove" | "drop"; doc: ReferenceDocument };

export function ReferenceLibrary() {
  const shelf = useAsync<ReferenceShelf>(() => referenceLibrary.list());
  const { toast, fail } = useToast();
  const writable = can("reference.write");
  const [filter, setFilter] = useState<"all" | ReferenceState>("all");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<ReferenceDocument | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);

  if (shelf.loading && !shelf.data) return <Loading />;
  if (shelf.error || !shelf.data) return <Empty title="Could not load the documents">{shelf.error?.message}</Empty>;
  const { documents, topics, regions } = shelf.data;
  const topicOf = (d: ReferenceDocument) => topics.find((t) => t.key === d.topic)?.name || "";
  const regionOf = (d: ReferenceDocument) => regions.find((r) => r.code === d.region)?.name || d.region;
  const shown = documents.filter(
    (d) => (filter === "all" || stateOf(d) === filter) && (!query.trim() || fuzzyMatches(query, [d.title_en, d.title_fr, topicOf(d), regionOf(d), working(d)?.label])),
  );

  const newEdition = async (d: ReferenceDocument) => {
    try {
      setOpen(await referenceLibrary.newEdition(d.document_id));
      shelf.reload();
    } catch (e) {
      fail(e);
    }
  };

  /** One or two buttons, not a menu: a menu opened in a short table is cut off by the table's own edge. */
  const actions = (d: ReferenceDocument) => (
    <>
      {d.edition && !d.draft && <Button size="sm" onClick={() => void newEdition(d)}><CopyPlus size={14} aria-hidden="true" /> New Edition</Button>}
      {d.edition && d.draft && <Button size="sm" variant="ghost" onClick={() => setAsking({ what: "drop", doc: d })}><Trash2 size={14} aria-hidden="true" /> Delete the Draft</Button>}
      {d.edition && !d.draft && <Button size="sm" variant="ghost" onClick={() => setAsking({ what: "unpublish", doc: d })}><EyeOff size={14} aria-hidden="true" /> Unpublish</Button>}
      {!d.edition && <Button size="sm" variant="ghost" onClick={() => setAsking({ what: "remove", doc: d })}><Trash2 size={14} aria-hidden="true" /> Delete</Button>}
    </>
  );

  return (
    <>
      <PageHeader
        title="Learning"
        desc="Official texts every company reads in its own app, under Library, Learning: laws, regulations, court decisions and their official translations. Anything else needs written permission. A document reaches every company as soon as it is published, and a new edition takes the place of the old one everywhere."
        actions={writable && <Button variant="primary" onClick={() => setAdding(true)}>Add a Document</Button>}
      />
      <div className="toolbar" style={{ justifyContent: "space-between" }}>
        <Segmented
          label="State"
          value={filter}
          onChange={setFilter}
          options={FILTERS.map(([k, text]) => [k, `${text} ${k === "all" ? documents.length : documents.filter((d) => stateOf(d) === k).length}`] as const)}
        />
        <div className="searchbox">
          <Search size={18} aria-hidden="true" />
          <input type="search" aria-label="Search Documents" placeholder="Search Documents" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {!documents.length ? (
        <Empty title="No Documents Yet" action={writable && <Button variant="primary" onClick={() => setAdding(true)}>Add a Document</Button>}>
          The first one you publish shows in every company's Library.
        </Empty>
      ) : !shown.length ? (
        <Empty title="No document matches." action={<Button onClick={() => { setQuery(""); setFilter("all"); }}>Show All</Button>} />
      ) : (
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Document</th>
                <th>Topic</th>
                <th>Region</th>
                <th>Languages</th>
                <th>State</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => {
                const st = STATES[stateOf(d)];
                const next = d.edition && d.draft ? `${editionName(d.draft) || "New edition"} being prepared` : "";
                return (
                  <tr key={d.document_id}>
                    <td>
                      <button type="button" className="btn-link" style={{ fontSize: 14, textAlign: "left" }} onClick={() => setOpen(d)}>{nameOf(d)}</button>
                      <div className="muted" style={{ fontSize: 12 }}>{[editionName(d.edition || d.draft), next].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="dim">{topicOf(d)}</td>
                    <td className="dim">{regionOf(d)}</td>
                    <td className="dim">{languagesOf((d.edition || d.draft)?.files || [])}</td>
                    <td><Pill tone={st.tone}>{st.label}</Pill></td>
                    <td><div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>{writable && actions(d)}</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {adding && (
        <AddDocument
          shelf={shelf.data}
          onClose={() => setAdding(false)}
          onAdded={(d) => {
            setAdding(false);
            setOpen(d);
            shelf.reload();
          }}
        />
      )}
      {open && (
        <DocumentPanel
          key={open.document_id}
          first={open}
          shelf={shelf.data}
          writable={writable}
          onClose={() => {
            setOpen(null);
            shelf.reload();
          }}
        />
      )}
      {asking && (
        <ConfirmModal
          title={asking.what === "unpublish" ? `Unpublish ${nameOf(asking.doc)}?` : asking.what === "drop" ? `Delete the draft of ${nameOf(asking.doc)}?` : `Delete ${nameOf(asking.doc)}?`}
          danger={asking.what !== "unpublish"}
          confirmLabel={asking.what === "unpublish" ? "Unpublish" : asking.what === "drop" ? "Delete the Draft" : "Delete"}
          body={
            asking.what === "unpublish"
              ? "No company can read it from this moment. It stays here as a draft, and you can publish it again."
              : asking.what === "drop"
                ? "The new edition and its files are deleted. Companies keep reading the published one."
                : "Its files are deleted for good."
          }
          onConfirm={async () => {
            const { what, doc } = asking;
            try {
              if (what === "unpublish") await referenceLibrary.unpublish(doc.document_id);
              else if (what === "drop" && doc.draft) await referenceLibrary.dropDraft(doc.draft.edition_id);
              else await referenceLibrary.remove(doc.document_id);
              toast(what === "unpublish" ? "Unpublished. No company reads it now." : what === "drop" ? "Draft deleted." : "Document deleted.");
              shelf.reload();
            } catch (e) {
              fail(e);
            }
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}

const regionOptions = (shelf: Shelf) => shelf.regions.map((r) => ({ value: r.code, label: r.name, group: r.group }));
const topicOptions = (shelf: Shelf) => shelf.topics.map((t) => ({ value: t.key, label: t.name }));

/** What it is: its name in one language or two, its topic and its region. The files come next. */
function AddDocument({ shelf, onClose, onAdded }: { shelf: Shelf; onClose: () => void; onAdded: (d: ReferenceDocument) => void }) {
  const { fail } = useToast();
  const [v, setV] = useState<ReferenceDetails>({ title_en: "", title_fr: "", topic: "", region: "" });
  const [busy, setBusy] = useState(false);
  const ready = Boolean((v.title_en?.trim() || v.title_fr?.trim()) && v.topic && v.region);
  const add = async () => {
    setBusy(true);
    try {
      onAdded(await referenceLibrary.create(v));
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Add a Document"
      maxWidth={620}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={add} loading={busy} disabled={!ready}>Continue</Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Name in English" hint="One language is enough. Write the text's own name, as it is printed.">
          <input value={v.title_en || ""} maxLength={200} onChange={(e) => setV({ ...v, title_en: e.target.value })} />
        </Field>
        <Field label="Name in French">
          <input value={v.title_fr || ""} maxLength={200} onChange={(e) => setV({ ...v, title_fr: e.target.value })} />
        </Field>
        <Field label="Topic">
          <Select value={v.topic} placeholder="Choose a Topic" options={topicOptions(shelf)} onChange={(e) => setV({ ...v, topic: e.target.value })} />
        </Field>
        <Field label="Region">
          <Select value={v.region} placeholder="Choose a Region" options={regionOptions(shelf)} onChange={(e) => setV({ ...v, region: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

/** A box that keeps what was typed when it is left. */
function KeptText({ value, onKeep, ...rest }: { value: string | null; onKeep: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "onBlur">) {
  const [text, setText] = useState(value || "");
  useEffect(() => setText(value || ""), [value]);
  return <input {...rest} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() !== (value || "") && onKeep(text)} />;
}

/** One document: what it is, the edition being worked on, its files, and what Publish still waits for. */
function DocumentPanel({ first, shelf, writable, onClose }: { first: ReferenceDocument; shelf: Shelf; writable: boolean; onClose: () => void }) {
  const { toast, fail } = useToast();
  const [doc, setDoc] = useState(first);
  const [publishing, setPublishing] = useState(false);
  // Whoever had to read the edition it replaces, in any company, is asked again only if this is ticked.
  const [again, setAgain] = useState(false);
  const [againBy, setAgainBy] = useState(() => isoDay(7));
  const [removing, setRemoving] = useState<ReferenceFile | null>(null);
  const ed = working(doc);
  const reading = Boolean(ed?.files.some((f) => f.words_state === "reading"));
  const scanning = Boolean(ed?.files.some((f) => f.scan?.state === "reading"));

  /** Send a change and show the document as the server now has it. */
  const keep = useCallback(
    async (send: Promise<ReferenceDocument>) => {
      try {
        setDoc(await send);
      } catch (e) {
        fail(e);
        // Put back what the server has: the box must not show what was refused.
        setDoc((d) => ({ ...d }));
      }
    },
    [fail],
  );

  useEffect(() => {
    if (!reading && !scanning) return;
    const t = setInterval(() => {
      // @silent:poll asked again in a moment; a real failure shows on the next action.
      referenceLibrary.get(first.document_id).then(setDoc).catch(() => undefined);
    }, reading ? ASK_EVERY_MS : SCAN_EVERY_MS);
    return () => clearInterval(t);
  }, [reading, scanning, first.document_id]);

  const upload = useUpload<ReferenceDocument>({
    multiple: true,
    autoStart: true,
    check: (file) => {
      if (!/\.pdf$/i.test(file.name)) return "Only PDF files can be added.";
      return file.size > shelf.max_bytes ? `A file is limited to ${Math.round(shelf.max_bytes / MB)} MB.` : null;
    },
    send: async (file, ctx) => {
      if (!ed) throw new Error("There is no edition to add this file to.");
      const next = await referenceLibrary.uploadFile(ed.edition_id, file, ctx);
      setDoc(next);
      return next;
    },
  });
  // A file that has arrived is in the list below; only what is on its way, or failed, stays here.
  const onTheWay = upload.items.filter((it) => it.state !== "success");

  if (!ed) return null;
  const replaces = Boolean(doc.draft && doc.edition);
  const waiting = publishable(doc);

  const publish = async () => {
    setPublishing(true);
    try {
      await referenceLibrary.publish(ed.edition_id, replaces && again ? againBy : null);
      toast(replaces ? "Published. Every company now reads the new edition." : "Published. Every company can read it now.");
      onClose();
    } catch (e) {
      fail(e);
      setPublishing(false);
    }
  };

  return (
    <Modal
      title={replaces ? `${nameOf(doc)}: New Edition` : nameOf(doc)}
      maxWidth={760}
      onClose={() => {
        if (!upload.busy && !publishing && !removing) onClose();
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={upload.busy || publishing}>Close</Button>
          {writable && waiting && (
            <Button variant="primary" onClick={publish} loading={publishing} disabled={doc.missing.length > 0 || upload.busy}>
              {replaces ? "Publish and Replace" : "Publish"}
            </Button>
          )}
        </>
      }
    >
      <fieldset disabled={!writable} style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
        <div className="stack">
          <div className="form-grid">
            <Field label="Name in English">
              <KeptText value={doc.title_en} maxLength={200} onKeep={(t) => keep(referenceLibrary.change(doc.document_id, { title_en: t, title_fr: doc.title_fr }))} />
            </Field>
            <Field label="Name in French">
              <KeptText value={doc.title_fr} maxLength={200} onKeep={(t) => keep(referenceLibrary.change(doc.document_id, { title_en: doc.title_en, title_fr: t }))} />
            </Field>
            <Field label="Topic">
              <Select disabled={!writable} value={doc.topic} options={topicOptions(shelf)} onChange={(e) => keep(referenceLibrary.change(doc.document_id, { topic: e.target.value }))} />
            </Field>
            <Field label="Region">
              <Select disabled={!writable} value={doc.region} options={regionOptions(shelf)} onChange={(e) => keep(referenceLibrary.change(doc.document_id, { region: e.target.value }))} />
            </Field>
            <Field label="Edition" hint="As the text calls itself: 2026, Revised 2017, Law 92/007. A year alone reads as 2026 Edition.">
              <KeptText value={ed.label} maxLength={60} onKeep={(t) => keep(referenceLibrary.changeEdition(ed.edition_id, { label: t }))} />
            </Field>
            <Field label="Date of the Text" hint="The day it was signed or published, as printed on it.">
              <DateField aria-label="Date of the Text" value={ed.text_date || ""} onChange={(iso) => iso && iso !== ed.text_date && void keep(referenceLibrary.changeEdition(ed.edition_id, { text_date: iso }))} />
            </Field>
          </div>

          <section className="stack" style={{ gap: 12 }} aria-label="Files">
            <h3 style={{ margin: 0, fontSize: 15 }}>French and English</h3>
            {ed.files.map((f) => (
              <FileCard
                key={f.file_id}
                file={f}
                writable={writable}
                waits={!f.live && ed.state === "published"}
                onChange={(facts) => keep(referenceLibrary.changeFile(f.file_id, facts))}
                onReadAgain={() => keep(referenceLibrary.readAgain(f.file_id))}
                onScan={(on) => keep(referenceLibrary.setScan(f.file_id, on))}
                onRemove={() => setRemoving(f)}
              />
            ))}
            {writable && (
              <>
                <FilePicker
                  label={ed.files.length ? "Add the Other Language, or a Better Copy" : "Drop the PDF Here"}
                  hint={`PDF, ${Math.round(shelf.max_bytes / MB)} MB at most`}
                  accept=".pdf,application/pdf"
                  multiple
                  disabled={upload.busy || publishing}
                  onPick={(files) => void upload.pick(Array.from(files || []))}
                />
                {onTheWay.length > 0 && <UploadList items={onTheWay} onRemove={upload.remove} onRetry={upload.retry} />}
              </>
            )}
          </section>

          {doc.earlier.length > 0 && (
            <section aria-label="Earlier Editions">
              <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>Earlier Editions</h3>
              {doc.earlier.map((e) => (
                <div key={e.edition_id} className="row" style={{ justifyContent: "space-between", padding: "6px 0" }}>
                  <span>{editionName(e)}</span>
                  <Pill>Replaced</Pill>
                </div>
              ))}
            </section>
          )}

          {writable && waiting && doc.missing.length > 0 && (
            <Callout tone="info">
              <strong>Before Publishing</strong>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {doc.missing.map((m) => <li key={m}>{NEEDS[m]}</li>)}
              </ul>
            </Callout>
          )}
          {writable && replaces && doc.missing.length === 0 && (
            <Callout tone="warn">Publishing replaces {editionName(doc.edition) || "the published edition"} for every company at once. It stays under Earlier Editions.</Callout>
          )}
          {writable && replaces && (
            <div className="stack" style={{ gap: 10 }}>
              <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
                <input type="checkbox" style={{ width: 16, height: 16, flex: "0 0 auto", margin: "2px 0 0" }} checked={again} onChange={(e) => setAgain(e.target.checked)} />
                <span>Ask everyone who had to read it, in every company, to read the new edition</span>
              </label>
              {again && (
                <Field label="To Read By" hint="Each of them gets a task for this day. Leave it unticked for a small correction.">
                  <DateField aria-label="To Read By" value={againBy} min={isoDay(0)} onChange={(iso) => iso && setAgainBy(iso)} />
                </Field>
              )}
            </div>
          )}
        </div>
      </fieldset>
      {removing && (
        <ConfirmModal
          title={`Remove ${removing.file_name}?`}
          danger
          confirmLabel="Remove File"
          body={removing.live && ed.state === "published" ? "Companies stop reading this file at once." : "The file is deleted from this edition."}
          onConfirm={() => keep(referenceLibrary.removeFile(removing.file_id))}
          onClose={() => setRemoving(null)}
        />
      )}
    </Modal>
  );
}

function FileCard({ file: f, writable, waits, onChange, onReadAgain, onScan, onRemove }: {
  file: ReferenceFile;
  writable: boolean;
  /** Added to a published edition: people read it from the next Publish. */
  waits: boolean;
  onChange: (facts: ReferenceFileFacts) => void;
  onReadAgain: () => void;
  onScan: (on: boolean) => void;
  onRemove: () => void;
}) {
  const { fail } = useToast();
  const [opening, setOpening] = useState(false);
  const words = f.scan?.state === "reading" ? MAKING_SEARCHABLE : WORDS[f.words_state];
  const view = async () => {
    // Opened now, on the click: a window opened after the file arrives is blocked as a pop-up.
    const tab = window.open("", "_blank");
    setOpening(true);
    try {
      const url = await referenceLibrary.fileUrl(f.file_id);
      if (tab) tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      tab?.close();
      fail(e);
    } finally {
      setOpening(false);
    }
  };
  const facts = [f.pages ? `${f.pages} ${f.pages === 1 ? "page" : "pages"}` : "", size(f.bytes), f.language && f.language === f.language_found ? "language found in the text" : ""];
  return (
    <div className="card" style={{ padding: 16 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
        <div className="row" style={{ minWidth: 0, alignItems: "flex-start" }}>
          <BookOpenText size={18} aria-hidden="true" style={{ flex: "none", marginTop: 2 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{f.file_name}</div>
            <div className="muted" style={{ fontSize: 12 }}>{facts.filter(Boolean).join(" · ")}</div>
          </div>
        </div>
        <div className="row" style={{ flex: "none", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
          {waits && <Pill tone="warn">Not Published</Pill>}
          <Pill tone={words.tone}>{words.label}</Pill>
        </div>
      </div>
      <ReferenceScan file={f} writable={writable} onSet={onScan} />
      <div className="form-grid">
        <Field label="Language" hint="Read from the file's own words. Correct it if it is wrong.">
          <Select
            disabled={!writable || f.words_state === "reading"}
            value={f.language || ""}
            placeholder={f.words_state === "reading" ? "Being Read" : "Choose the Language"}
            options={(["fr", "en", "both"] as ReferenceLanguage[]).map((l) => ({ value: l, label: LANGUAGE_LABEL[l] }))}
            onChange={(e) => onChange({ language: e.target.value as ReferenceLanguage })}
          />
        </Field>
        <Field label="Source" hint="Who published it: the gazette, the ministry or the organisation. Readers see it.">
          <KeptText value={f.source_name} maxLength={200} onKeep={(t) => onChange({ source_name: t })} />
        </Field>
        <Field label="Link to the Source">
          <KeptText value={f.source_url} maxLength={500} type="url" inputMode="url" placeholder="https://" onKeep={(t) => onChange({ source_url: t })} />
        </Field>
        <Field label="Right to Share" hint="The official text of a law, a regulation or a court is free to share, and so is its official translation. Anything else needs a written permission.">
          <Select
            disabled={!writable}
            value={f.right_to_share || ""}
            placeholder="Choose Why We May"
            options={[
              { value: "official", label: "Official Text or Translation" },
              { value: "permission", label: "Written Permission" },
            ]}
            onChange={(e) => onChange({ right_to_share: e.target.value as "official" | "permission" })}
          />
        </Field>
        {f.right_to_share === "permission" && (
          <Field label="Who Gave It, and When">
            <KeptText value={f.permission_note} maxLength={500} onKeep={(t) => onChange({ permission_note: t })} />
          </Field>
        )}
      </div>
      <div className="row" style={{ marginTop: 12, flexWrap: "wrap" }}>
        <Button size="sm" onClick={view} loading={opening}>Open File</Button>
        {writable && (f.words_state === "failed" || f.words_state === "reading") && (
          <Button size="sm" variant="ghost" onClick={onReadAgain}><RefreshCw size={14} aria-hidden="true" /> Read Its Words Again</Button>
        )}
        {writable && <Button size="sm" variant="ghost" onClick={onRemove}><Trash2 size={14} aria-hidden="true" /> Remove File</Button>}
      </div>
    </div>
  );
}
